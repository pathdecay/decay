"""Local transaction submission with a durable nonce journal."""

from contextlib import contextmanager
import fcntl
import json
from pathlib import Path

from .abi import address, cast
from .config import ELYSIUM_CAP, HYPER_CAP
from .indexer import atomic_json
from .plan import ceil_ratio
from .rpc import RpcError, loopback
from .tickets import rlp


class OfflineSigner:
    def __init__(self, account, store, passfile):
        self.options = ("--keystore", store, "--password-file", passfile)
        if address(cast("wallet", "address", *self.options)) != account:
            raise ValueError("Configured signer does not match the relay account")

    def sign(self, tx, chain):
        def as_int(field):
            return int(tx[field], 16)

        fields = [as_int("nonce"), as_int("gasPrice"), as_int("gas"), tx["to"], as_int("value"), tx["data"]]
        digest = cast("keccak", "0x" + rlp(fields + [chain, 0, 0]).hex())
        sig = bytes.fromhex(cast("wallet", "sign", "--no-hash", *self.options, digest).removeprefix("0x"))
        if len(sig) != 65 or sig[64] not in {0, 1, 27, 28}:
            raise ValueError("Invalid offline signature")
        parity = sig[64] % 27
        r = int.from_bytes(sig[:32], "big")
        s = int.from_bytes(sig[32:64], "big")
        return "0x" + rlp(fields + [chain * 2 + 35 + parity, r, s]).hex()


@contextmanager
def locked_state(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_suffix(path.suffix + ".lock").open("a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


class Journal:
    def __init__(self, path, owner, contracts):
        self.path = Path(path)
        identity = {"account": owner, "vault": contracts.vault, "relay": contracts.relay}
        if self.path.exists():
            self.state = json.loads(self.path.read_text())
            if self.state["identity"] != identity or self.state["version"] != 1:
                raise ValueError("Relay journal identity mismatch")
        else:
            self.state = {"version": 1, "identity": identity, "networks": {}, "days": {}}

    def save(self):
        atomic_json(self.path, self.state)


class NonceLane:
    def __init__(self, rpc, chain, journal, signer):
        if not loopback(rpc.url):
            raise ValueError("Transaction submission requires IPv4 loopback on both chains")
        if int(rpc.read("eth_chainId"), 16) != chain:
            raise ValueError(f"Expected chain {chain}")
        self.rpc = rpc
        self.chain = chain
        self.journal = journal
        self.account = journal.state["identity"]["account"]
        self.signer = signer
        self.cap = HYPER_CAP if self.chain == 999 else ELYSIUM_CAP
        marker = str(chain)
        latest, pending = self.nonces()
        networks = journal.state["networks"]
        if marker not in networks:
            if latest != pending:
                raise ValueError(f"Unjournaled pending transaction on {chain}")
            networks[marker] = {"next": latest, "inflight": None}
            journal.save()
        self.state = networks[marker]

    @property
    def intent(self):
        return self.state["inflight"]

    def nonces(self):
        return tuple(int(self.rpc.read("eth_getTransactionCount", self.account, tag), 16)
                     for tag in ("latest", "pending"))

    def verify_nonce(self):
        actual = self.nonces()
        if actual != (self.state["next"], self.state["next"]):
            raise ValueError(f"Nonce mismatch on {self.chain}: journal {self.state['next']}, chain {actual}")

    def begin(self, tx, task, head):
        self.verify_nonce()
        if self.intent:
            raise ValueError("Another transaction is awaiting inclusion")
        nonce = self.state["next"]
        tx = {"from": self.account, "nonce": hex(nonce), **tx}
        self.state["inflight"] = {"tx": tx, "task": task, "hashes": [], "startedBlock": head.number,
                                  "lastAttempt": head.timestamp, "attempts": 0}
        self.journal.save()
        self.transmit(head.timestamp)

    def transmit(self, now):
        intent = self.intent
        tx = intent.get("cancelTx", intent["tx"])
        if self.signer:
            signed = intent.get("signed")
            if not signed or signed["tx"] != tx:
                signed = {"tx": dict(tx), "raw": self.signer.sign(tx, self.chain)}
                intent["signed"] = signed
            raw = signed["raw"]
            tx_hash = cast("keccak", raw)
            if tx_hash not in intent["hashes"]:
                intent["hashes"].append(tx_hash)
        intent["lastAttempt"] = now
        intent["attempts"] += 1
        self.journal.save()
        try:
            if self.signer:
                result = self.rpc.send_local("eth_sendRawTransaction", raw)
                if result != tx_hash:
                    raise ValueError("Node returned a different transaction hash")
            else:
                result = self.rpc.send_local("eth_sendTransaction", tx)
        except RpcError as exc:
            if any(term in str(exc).lower() for term in (
                "already known", "underpriced", "fee cap less", "base fee", "nonce too low",
            )):
                return
            raise
        if result not in intent["hashes"]:
            intent["hashes"].append(result)
            self.journal.save()

    def pending(self):
        return self.nonces()[1] > int(self.intent["tx"]["nonce"], 16)

    def matches(self, candidate, tx):
        return (candidate and candidate.get("from", "").lower() == self.account
                and int(candidate["nonce"], 16) == int(tx["nonce"], 16)
                and (candidate.get("to") or "").lower() == tx["to"]
                and candidate["input"].lower() == tx["data"]
                and int(candidate["value"], 16) == int(tx["value"], 16)
                and int(candidate["gas"], 16) == int(tx["gas"], 16))

    def matches_intent(self, candidate, intent):
        return (self.matches(candidate, intent["tx"])
                or ("cancelTx" in intent and self.matches(candidate, intent["cancelTx"])))

    def is_cancellation(self, receipt):
        cancel = self.intent.get("cancelTx")
        return cancel is not None and (receipt.get("to") or "").lower() == cancel["to"]

    def observe(self, head):
        intent = self.intent
        if intent is None:
            self.verify_nonce()
            return None
        latest, pending = self.nonces()
        nonce = int(intent["tx"]["nonce"], 16)
        if latest not in {nonce, nonce + 1} or pending not in {nonce, nonce + 1}:
            raise ValueError(f"Nonce drift while tracking transaction on {self.chain}")
        for tx_hash in reversed(intent["hashes"]):
            receipt = self.rpc.read("eth_getTransactionReceipt", tx_hash)
            if receipt:
                return receipt
        if latest == nonce + 1:
            tip = max(head.number, self.rpc.head().number)
            for n in range(tip, intent["startedBlock"] - 1, -1):
                block = self.rpc.read("eth_getBlockByNumber", hex(n), True)
                for tx in block["transactions"]:
                    if self.matches_intent(tx, intent):
                        return self.rpc.read("eth_getTransactionReceipt", tx["hash"])
            raise ValueError(f"Included nonce {nonce} does not match the journal on {self.chain}")
        if pending == nonce + 1:
            for tx_hash in reversed(intent["hashes"]):
                tx = self.rpc.read("eth_getTransactionByHash", tx_hash)
                if self.matches_intent(tx, intent):
                    return None
            block = self.rpc.read("eth_getBlockByNumber", "pending", True)
            if not any(self.matches_intent(tx, intent) for tx in block["transactions"]):
                raise ValueError(f"Pending nonce {nonce} does not match the journal on {self.chain}")
        return None

    def replacement_price(self, old, suggested):
        return min(self.cap, max(suggested, ceil_ratio(old, 9, 8), old + 1))

    def cancel(self, head, suggested):
        intent = self.intent
        stamp = intent["tx"]
        price = self.replacement_price(int(stamp["gasPrice"], 16), suggested)
        # Keep the original payload here in case it wins the inclusion race.
        intent["cancelTx"] = {
            "from": self.account, "nonce": stamp["nonce"], "to": self.account,
            "value": "0x0", "data": "0x", "gas": hex(21_000), "gasPrice": hex(price),
        }
        self.transmit(head.timestamp)

    def replace(self, head, suggested):
        intent = self.intent
        tx = intent.get("cancelTx", intent["tx"])
        old = int(tx["gasPrice"], 16)
        proposed = self.replacement_price(old, suggested)
        if proposed > old:
            tx["gasPrice"] = hex(proposed)
            self.transmit(head.timestamp)
        elif self.nonces()[1] == int(tx["nonce"], 16):
            # The node may have dropped the earlier price or rejected a capped replacement.
            self.transmit(head.timestamp)

    def finish(self):
        self.state["next"] += 1
        self.state["inflight"] = None
        self.journal.save()
