"""Plan or run the daily stamp relay.

Anyone can run it. It sends the 00:00 UTC stamps from HyperEVM to Elysium as retryable tickets, redeems
tickets that did not execute, and settles or voids epochs when they are due. With --open-next it also
opens the next epoch for permanent markets.
"""

import argparse
import json
import logging
import time

from .abi import address, alias, calldata, selector, words
from .chain import ACTIVE, Vault, required
from .config import ABORT, DAY, WINDOW, RETRYABLE, Contracts, Timing, networks
from .marketdata import oracle_prices
from .plan import RECORD, RECORD_BATCH, Simulation, build_plan, ceil_ratio, gas_price, plan_indices
from .rpc import RpcError, loopback
from .sender import Journal, NonceLane, OfflineSigner, locked_state
from .tickets import packed_message, ticket_id, ticket_status


def eligible(now, day, cutoff):
    return now // DAY == day and now % DAY < cutoff


def ticket_indices(data, day):
    vals = words("0x" + data[10:])
    if data[:10] == selector(RECORD) and len(vals) == 3 and vals[1] == day:
        return [vals[0]]
    if data[:10] == selector(RECORD_BATCH) and len(vals) >= 5 and vals[:2] == [96, day]:
        length = vals[3]
        offset = 4 + length
        if vals[2] == offset * 32 and len(vals) == 5 + 2 * length and vals[offset] == length:
            return vals[4:offset]
    raise ValueError("Included retryable has unexpected stamp calldata")


class Relay:
    def __init__(self, h, e, contracts, account, path, timing=Timing(), signer=None, open_next=False):
        if not loopback(h.url) or not loopback(e.url):
            raise ValueError("Transaction submission requires IPv4 loopback on both chains")
        if not contracts.deployed:
            raise ValueError("Contracts not deployed")
        self.h, self.e, self.contracts = h, e, contracts
        self.account, self.timing = address(account), timing
        self.open_next = open_next
        self.vault = Vault(e, contracts)
        bindings = ((h, contracts.relay, "l2Vault()", contracts.vault),
                    (h, contracts.relay, "inbox()", contracts.inbox),
                    (e, contracts.vault, "relayAlias()", alias(contracts.relay)),
                    (e, contracts.lens, "vault()", contracts.vault))
        for rpc, contract, fn, expected in bindings:
            actual, = words(rpc.call(contract, calldata(fn)), 1)
            if address(actual) != expected:
                raise ValueError(f"Incorrect deployed binding: {fn}")
        if h.read("eth_getCode", self.account, "latest") != "0x":
            raise ValueError("Relay sender must have no code")
        self.journal = Journal(path, self.account, contracts)
        self.hyper = NonceLane(h, 999, self.journal, signer)
        self.elysium = NonceLane(e, 99901, self.journal, signer)

    def day(self, day):
        return self.journal.state["days"].setdefault(str(day), {
            "initial": False, "tickets": [], "alerted": [], "failed": [],
        })

    def final_hyper(self, receipt, task, intent):
        row = self.day(task["day"])
        if self.hyper.is_cancellation(receipt):
            nonce = int(intent["tx"]["nonce"], 16)
            row["failed"].append({"kind": "cancelled", "hash": receipt["transactionHash"],
                                  "nonce": nonce, "indices": task["indices"]})
            logging.warning("expired stamp cancelled day=%s nonce=%s", task["day"], nonce)
            return
        if int(receipt["status"], 16) != 1:
            row["failed"].append({"kind": "stamp", "hash": receipt["transactionHash"]})
            row["initial"] = bool(row["tickets"])
            return
        message = packed_message(receipt, self.contracts)
        actual_day = message["timestamp"] // DAY
        if (message["refund"] != self.account or message["deposit"] != int(intent["tx"]["value"], 16)
                or ticket_indices(message["calldata"], actual_day) != task["indices"]):
            raise ValueError("Included message does not match the journaled stamp")
        ticket = ticket_id(message)
        if actual_day != task["day"]:
            row["failed"].append({"kind": "date-mismatch", "hash": receipt["transactionHash"],
                                  "actualDay": actual_day, "indices": task["indices"]})
            logging.warning("stamp included for day=%s instead of intended day=%s", actual_day, task["day"])
            row = self.day(actual_day)
            row["initial"] = True
        row["tickets"].append({"id": ticket, "indices": task["indices"], "sentAt": message["timestamp"],
                               "elysiumFrom": task["elysiumFrom"], "message": message,
                               "hash": receipt["transactionHash"], "redeemed": False})
        logging.info("stamp included day=%s indices=%s ticket=%s", actual_day, task["indices"], ticket)

    def final_elysium(self, receipt, task, *, cancelled=False):
        kind = task["kind"]
        status = int(receipt["status"], 16)
        if kind in {"open", "open-approved", "sweep"}:
            result = {"kind": kind, "hash": receipt["transactionHash"], "status": status}
            if kind != "sweep":
                market, t0 = task["market"], task["t0"]
                epoch = self.vault.opened(market, t0)
                actual_t0 = (self.vault.next_t0(self.e.head(receipt["blockNumber"]).timestamp)
                             if status == 1 and not cancelled else None)
                result.update(market=market, t0=t0, actualT0=actual_t0,
                              epoch=epoch,
                              wrongWeek=actual_t0 is not None and actual_t0 != t0)
                if cancelled:
                    result.update(result="opened-by-other" if epoch else "expired", cancelHash=receipt["transactionHash"])
                    logging.warning("open cancelled market=%s t0=%s result=%s hash=%s", market, t0, result["result"], result["cancelHash"])
                else:
                    result["result"] = ("wrong-week" if result["wrongWeek"] else
                                        ("opened" if status == 1 else "opened-by-other") if epoch else "failed")
                self.journal.state.setdefault("openTargets", {})[f"{market}:{t0}"] = (
                    "opened" if epoch and not result["wrongWeek"] else "failed")
            self.journal.state.setdefault("completedOperations", []).append(result)
            logging.info("operation result kind=%s hash=%s status=%s", kind, result["hash"], status)
        elif kind == "redeem":
            item = next(t for t in self.day(task["day"])["tickets"] if t["id"] == task["ticket"])
            item["redeemed"] = True
            item["redeemHash"] = receipt["transactionHash"]
            item["redeemStatus"] = int(receipt["status"], 16)
            item["redeemedAt"] = self.e.head(receipt["blockNumber"]).timestamp
        elif int(receipt["status"], 16) != 1:
            epoch = self.vault.epoch(task["epoch"])
            if epoch.phase in ACTIVE:
                raise ValueError(f"Keeper {task['kind']} reverted for active epoch {epoch.id}")
            logging.info("epoch %s already finalized", epoch.id)
        else:
            logging.info("keeper %s epoch=%s", task["kind"], task["epoch"])

    def reconcile(self, lane, head):
        receipt = lane.observe(head)
        intent = lane.intent
        if intent is None:
            return
        task = intent["task"]
        if receipt is not None:
            if lane is self.hyper:
                self.final_hyper(receipt, task, intent)
            else:
                self.final_elysium(receipt, task, cancelled=lane.is_cancellation(receipt))
            lane.finish()
            return
        now = head.timestamp
        kind = task["kind"]
        if kind in {"open", "open-approved", "sweep"}:
            if now < intent["lastAttempt"] + self.timing.confirmation:
                return
            if kind != "sweep" and "cancelTx" in intent:
                lane.replace(head, gas_price(lane.rpc, head, lane.chain))
                return
            if lane.pending():
                return
            if kind != "sweep" and not self.vault.can_open(task["market"], task["t0"], now, task["margin"]):
                lane.cancel(head, gas_price(lane.rpc, head, lane.chain))
                return
            lane.transmit(now)
            return
        if lane is self.hyper and task.get("first") and eligible(now, task["day"], WINDOW):
            if now >= intent["lastAttempt"] + self.timing.first_retry and not lane.pending():
                lane.transmit(now)
            return
        if (lane is self.hyper and "cancelTx" not in intent
                and now >= task["day"] * DAY + ABORT):
            lane.cancel(head, gas_price(lane.rpc, head, lane.chain))
            return
        can_replace = ("cancelTx" in intent or task["kind"] in {"settle", "voidEpoch", "redeem"}
                       or eligible(now, task["day"], ABORT))
        if can_replace and now >= intent["lastAttempt"] + self.timing.confirmation:
            lane.replace(head, gas_price(lane.rpc, head, lane.chain))

    def fixed_indices(self, indices, head, day):
        requests = [{"to": self.contracts.relay, "data": calldata("recordedPx(uint32,uint256)", index, day)}
                    for index in indices]
        results = self.h.calls(requests, head.tag)
        return {index for index, result in zip(indices, results, strict=True) if words(result, 1)[0]}

    def skipped(self, day, kind):
        return {index for failure in self.day(day)["failed"] if failure["kind"] == kind
                for index in failure["indices"]}

    def record_skip(self, day, kind, indices):
        fresh = sorted(set(indices) - self.skipped(day, kind))
        if fresh:
            self.day(day)["failed"].append({"kind": kind, "indices": fresh})
            self.journal.save()
            logging.warning("stamp indices skipped day=%s kind=%s indices=%s", day, kind, fresh)

    def plan_delayed(self, day, kind, indices, now, first=False):
        delay = self.timing.first_retry if first else self.timing.confirmation
        return any(failure["kind"] == kind and failure["indices"] == indices
                   and now < failure["timestamp"] + delay
                   for failure in reversed(self.day(day)["failed"]))

    def record_plan_failure(self, day, kind, indices, now, error):
        self.day(day)["failed"].append({"kind": kind, "indices": indices, "timestamp": now, "error": str(error)})
        self.journal.save()
        logging.warning("stamp plan deferred day=%s kind=%s indices=%s: %s", day, kind, indices, error)

    def submit_stamp(self, indices, h_head, e_head, day, first):
        if not indices:
            return
        now = h_head.timestamp
        fixed = self.fixed_indices(indices, h_head, day)
        unfixed = set(indices) - fixed
        if first:
            fresh = sorted(index for index in unfixed if not self.plan_delayed(day, "oracle-index", [index], now, True))
            if fresh:
                # Only first-time prices need a live oracle read. Replay uses the immutable price.
                if self.plan_delayed(day, "oracle-read", fresh, now, True):
                    return
                try:
                    _, _, observed = oracle_prices(self.h, fresh)
                except (RpcError, ValueError) as error:
                    self.record_plan_failure(day, "oracle-read", fresh, now, error)
                    return
                unavailable = [index for index, price in observed.items() if price is None]
                self.record_skip(day, "oracle", unavailable)
                for index in unavailable:
                    self.record_plan_failure(day, "oracle-index", [index], now, "No oracle price")
                fixed.update(index for index, price in observed.items() if price is not None)
        else:
            self.record_skip(day, "unfixed", unfixed)
        indices = sorted(fixed)
        needs_first = bool(set(indices) & unfixed)
        if not indices or self.plan_delayed(day, "estimate", indices, now, needs_first):
            return
        try:
            plan = build_plan(self.h, self.e, self.contracts, self.account, indices, self.timing)
        except (RpcError, ValueError) as error:
            self.record_plan_failure(day, "estimate", indices, now, error)
            return
        current = self.h.head()
        cutoff = WINDOW if first else self.timing.cutoff
        if plan["day"] != day or not eligible(current.timestamp, day, cutoff):
            return
        tx = {"to": self.contracts.relay, "data": plan["tx"]["data"], "value": hex(plan["msgValue"]),
              "gas": hex(min(3_000_000, ceil_ratio(plan["l1Gas"], 5, 4))), "gasPrice": hex(plan["l1GasPrice"])}
        self.day(day)["initial"] = True
        self.hyper.begin(tx, {"kind": "stamp", "day": day, "indices": list(indices), "elysiumFrom": e_head.number,
                              "first": needs_first},
                         current)

    def submit_elysium(self, head, to, data, task):
        signing = gas_price(self.e, head, 99901)
        tx = {"from": self.account, "to": to, "data": data, "value": "0x0"}
        try:
            estimate = self.e.estimate(tx)
        except RpcError:
            if task["kind"] == "open" and self.vault.opened(task["market"], task["t0"]):
                return
            if task["kind"] in {"settle", "voidEpoch"} and self.vault.epoch(task["epoch"]).phase not in ACTIVE:
                return
            raise
        if task["kind"] == "open":
            head = self.e.head()
            if not self.vault.can_open(task["market"], task["t0"], head.timestamp, task["margin"]):
                return
        self.elysium.begin({**tx, "gas": hex(ceil_ratio(estimate, 5, 4)), "gasPrice": hex(signing)}, task, head)

    def recover(self, needed, head, e_head, day):
        tickets = self.day(day)["tickets"]
        now = head.timestamp
        resend = set()
        remaining = set(needed)
        for t in reversed(tickets):
            missing = remaining.intersection(t["indices"])
            remaining.difference_update(missing)
            if not missing or now < t["sentAt"] + self.timing.confirmation:
                continue
            status = ticket_status(self.e, t["id"], t["elysiumFrom"], e_head.number)
            if status == "available" and not t["redeemed"]:
                if self.elysium.intent is None and eligible(e_head.timestamp, day, ABORT):
                    self.submit_elysium(e_head, RETRYABLE, calldata("redeem(bytes32)", t["id"]),
                                        {"kind": "redeem", "day": day, "ticket": t["id"]})
            elif status in {"missing", "reverted"}:
                resend.update(missing)
            elif status == "available" and t["redeemed"]:
                if t.get("redeemStatus") == 0 or e_head.timestamp >= t["redeemedAt"] + self.timing.confirmation:
                    resend.update(missing)
        if remaining and self.timing.start + self.timing.confirmation <= now % DAY < self.timing.cutoff:
            resend.update(remaining)
        return sorted(resend)

    def alert(self, day, missing):
        row = self.day(day)
        fresh = sorted(set(missing) - set(row["alerted"]))
        if fresh:
            row["alerted"].extend(fresh)
            self.journal.save()
            logging.warning("stamp deadline passed day=%s indices=%s", day, fresh)

    def maintain(self, epochs, e_head):
        if self.elysium.intent is not None:
            return
        for epoch in epochs:
            if epoch.phase not in ACTIVE:
                continue
            missing = epoch.missing(e_head.timestamp)
            if missing is not None:
                self.submit_elysium(e_head, self.contracts.vault, calldata("voidEpoch(uint256,uint8)", epoch.id, missing),
                                    {"kind": "voidEpoch", "epoch": epoch.id})
                return
            if epoch.matched and all(epoch.prices):
                self.submit_elysium(e_head, self.contracts.vault, calldata("settle(uint256)", epoch.id),
                                    {"kind": "settle", "epoch": epoch.id})
                return
        if self.open_next:
            self.open_permanent(epochs, e_head)

    def open_permanent(self, epochs, head):
        by_id = {epoch.id: epoch for epoch in epochs}
        entries = self.journal.state.setdefault("openTargets", {})
        now = head.timestamp
        margin = self.timing.open_margin
        for market in self.vault.markets():
            market_id = market["marketId"]
            if not market["permanent"]:
                continue
            latest = by_id.get(market["latestEpoch"])
            if latest and now < latest.timestamp:
                continue
            week = 7 * DAY
            target = latest.timestamp + week * ((now - latest.timestamp) // week + 1) if latest else self.vault.next_t0(now)
            key = f"{market_id}:{target}"
            if key in entries:
                continue
            if self.vault.opened(market_id, target):
                entries[key] = "opened"
            elif now >= target - 3600 - margin:
                entries[key] = "missed"
                logging.warning("epoch open missed market=%s t0=%s", market_id, target)
            elif self.vault.can_open(market_id, target, now, margin):
                self.submit_elysium(head, self.contracts.vault, calldata("openNextEpoch(uint256)", market_id),
                                    {"kind": "open", "market": market_id, "t0": target, "margin": margin})
                return
            else:
                continue
            self.journal.save()

    def tick(self):
        h_head, e_head = self.h.head(), self.e.head()
        now = h_head.timestamp
        day, offset = divmod(now, DAY)
        self.reconcile(self.hyper, h_head)
        epochs = Vault(self.e, self.contracts, self.e.head().tag).epochs()
        needed = required(epochs, day, now)
        if offset > ABORT:
            self.alert(day, needed)
        for date, row in self.journal.state["days"].items():
            if int(date) >= day:
                continue
            if not row.get("closed"):
                indices = {index for t in row["tickets"] for index in t["indices"]}
                self.alert(int(date), [index for index in indices if self.vault.daily(index, int(date)) == 0])
                row["closed"] = True
                self.journal.save()
        row = self.day(day)
        if self.timing.start <= offset < ABORT and needed:
            first = not row["initial"] and offset < WINDOW
            if self.hyper.intent is None and offset < self.timing.cutoff:
                fresh = sorted(set(needed) - self.fixed_indices(needed, h_head, day)) if not first and offset < WINDOW else []
                first = first or bool(fresh)
                candidates = (fresh or needed) if first else self.recover(needed, h_head, e_head, day)
                self.submit_stamp(candidates, h_head, e_head, day, first)
        self.reconcile(self.elysium, self.e.head())
        self.maintain(epochs, self.e.head())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    plan = sub.add_parser("plan", help="price a stamp relay and print it; nothing is sent")
    plan.add_argument("--from", dest="sender", help="address the plan is priced for")
    plan.add_argument("--indices", nargs="+", type=int, help="oracle indexes to stamp (default: what open epochs need today)")
    plan.add_argument("--simulation", help="simulation file that stands in for contracts that are not deployed")
    plan.add_argument("--l2-gas-cap", type=int, default=Timing().l2_gas_cap, help="largest Elysium gas limit a plan may use")
    run = sub.add_parser("run", help="run the relay and keeper loop")
    run.add_argument("--from", dest="sender", required=True, help="the sending account")
    run.add_argument("--state", default=".runtime/decay/relay.json", help="journal of nonces and tickets kept across restarts")
    run.add_argument("--once", action="store_true", help="do one pass and exit")
    run.add_argument("--open-next", action="store_true", help="open the next epoch for permanent markets")
    auth = run.add_mutually_exclusive_group(required=True)
    auth.add_argument("--impersonate", action="store_true", help="let the RPC sign as --from (local forks)")
    auth.add_argument("--keystore", help="encrypted keystore of the sending account")
    run.add_argument("--password-file", help="file holding the keystore password")
    for option, text in (("start", "seconds after 00:00 UTC before the first send"),
                         ("confirmation", "seconds to wait on a ticket before retrying or redeeming it"),
                         ("cutoff", "seconds after 00:00 UTC after which no new send starts"),
                         ("l2-gas-cap", "largest Elysium gas limit a ticket may use"),
                         ("first-retry", "seconds between attempts to record the first price"),
                         ("open-margin", "extra seconds required before the one-hour epoch opening cutoff")):
        run.add_argument("--" + option, type=int, default=getattr(Timing(), option.replace("-", "_")), help=text)
    run.add_argument("--poll", type=float, default=Timing().poll, help="seconds between passes")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        h, e = networks()
        contracts = Contracts.from_env()
        if args.command == "plan":
            simulation = Simulation.load(args.simulation) if args.simulation else None
            if not args.sender and not simulation:
                raise ValueError("Provide a sender for relay planning")
            indices = args.indices
            if indices is None and contracts.deployed and simulation is None:
                now = h.head().timestamp
                indices = required(Vault(e, contracts).epochs(), now // DAY, now)
                if not indices:
                    print(json.dumps({"indices": [], "reason": "No stamps needed"}))
                    return 0
            print(json.dumps(build_plan(h, e, contracts, args.sender, plan_indices(indices),
                                        Timing(l2_gas_cap=args.l2_gas_cap), simulation=simulation), indent=2))
            return 0
        if not loopback(h.url) or not loopback(e.url):
            raise ValueError("Transaction submission requires IPv4 loopback on both chains")
        if bool(args.keystore) != bool(args.password_file):
            raise ValueError("Provide both signer files")
        account = address(args.sender)
        signer = OfflineSigner(account, args.keystore, args.password_file) if args.keystore else None
        timing = Timing(args.start, args.confirmation, args.cutoff, args.l2_gas_cap, args.poll,
                        args.first_retry, args.open_margin)
        with locked_state(args.state):
            relay = Relay(h, e, contracts, account, args.state, timing, signer, args.open_next)
            while True:
                relay.tick()
                if args.once:
                    return 0
                time.sleep(timing.poll)
    except (RuntimeError, ValueError, OSError, KeyError) as error:
        logging.error("%s", error)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
