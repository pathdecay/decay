"""Build the site snapshot and replace the file atomically.

The snapshot holds each market's weekly 00:00 UTC prices, the live 0x0807 oracle words and, once the
contracts are deployed, every market and epoch read from Elysium.
"""

import argparse
import json
import logging
import os
from pathlib import Path
import tempfile
import time

from .abi import address, calldata, topic, words
from .chain import Vault
from .config import Contracts, DAY, MARKETS, networks
from .marketdata import Hyperliquid, oracle_prices, price, utc
from .rpc import Head, RpcError

MS_DAY = DAY * 1000
DEPLOYMENT = Path(__file__).resolve().parents[1] / "contracts/script/deployment.json"


def data_view(history, chain, replacement=None, *, epoch_offset=None):
    """Project candle and chain prices into the weekly and current series."""
    replacement = replacement or {}
    if epoch_offset is None:
        epoch_offset = json.loads(DEPLOYMENT.read_text())["epochOffset"]
    week_length, offset = 7 * MS_DAY, epoch_offset * 1000
    markets = {}
    for name, rows in history["daily"].items():
        opens = {row["t"]: row["o"] for row in rows}
        if not opens:
            raise ValueError(f"No daily prices for {name}")
        used = opens | replacement.get(name, {})
        weeks = []
        for start in sorted(used):
            if (start - offset) % week_length:
                continue
            series = [used.get(start + k * MS_DAY) for k in range(8)]
            if None not in series:
                weeks.append({"t0": start, "S": [round(x, 6) for x in series]})
        today = max(opens)
        current = {"t0": today, "S0": opens[today], "now": float(history["oracle_now"][name]["oraclePx"]),
                   "hourly": [[h["t"], h["c"]] for h in history["hourly_today"][name]]}
        start = today - (today - offset) % week_length
        chain_open = replacement.get(name, {}).get(start)
        current_week = {"t0": start, "S0": chain_open if chain_open is not None else opens.get(start),
                        "source": "dailyPx" if chain_open is not None else "Hyperliquid" if start in opens else None}
        markets[name] = {"weeks": weeks, "cur": current, "currentWeek": current_week}
    return {"fetched": history["fetched_utc"], "chain": chain, "markets": markets}


def block_header(node, number, attempts=20, pause=0.5):
    """Wait for the header of a block an eth_call has just reported.

    HyperEVM runs eth_call in the context of the next block, so that block's header appears about a second later.
    """
    for _ in range(attempts):
        try:
            item = node.read("eth_getBlockByNumber", hex(number), False)
        except RpcError:
            item = None
        if item:
            return Head(int(item["number"], 16), int(item["timestamp"], 16), int(item["baseFeePerGas"], 16))
        time.sleep(pause)
    raise ValueError(f"Header for block {number} is not available")


def chain_view(hyper, elysium, contracts):
    block, timestamp, raw = oracle_prices(hyper, MARKETS)
    h, e = block_header(hyper, block), elysium.head()
    if any(value is None for value in raw.values()):
        missing = [index for index, value in raw.items() if value is None]
        raise ValueError(f"Incomplete oracle snapshot for indices {missing}")
    paused = hyper.call(contracts.inbox, calldata("paused()"), h.tag)
    words(paused, 1)
    report = {"utc": utc(h.timestamp), "hyperevm_block": block, "elysium_block": e.number,
              "oracle_0807": {MARKETS[i]: {"idx": i, "raw": f"0x{value:064x}",
                                           "err": None, "read_utc": utc(timestamp)} for i, value in raw.items()},
              "inbox_paused": paused}
    return report, h, e


def epochs_view(elysium, contracts, block):
    if not contracts.deployed:
        return {"deployed": False, "contracts": None, "params": None, "markets": [], "items": []}
    view = Vault(elysium, contracts, block)
    return {
        "deployed": True, "contracts": {"vault": contracts.vault, "lens": contracts.lens, "relay": contracts.relay},
        "params": view.settings() | {"decayToken": address(view.vault("decayToken()", count=1)[0])},
        "markets": view.markets(), "items": [ep.row for ep in view.epochs()],
    }


def deployment_block(elysium, vault, end):
    lo, hi = 0, end
    while lo < hi:
        mid = (lo + hi) // 2
        if elysium.read("eth_getCode", vault, hex(mid)) == "0x":
            lo = mid + 1
        else:
            hi = mid
    return lo


def chain_prices(elysium, contracts, end, metadata, history, start=None):
    if not contracts.deployed:
        return {}
    if start is None:
        start = deployment_block(elysium, contracts.vault, end)
    if not 0 <= start <= end:
        raise ValueError("Invalid vault start block")
    key = topic("StepReceived(uint32,uint256,uint64,address)")
    minimum = min(row["t"] for rows in history["daily"].values() for row in rows) // MS_DAY
    result = {}
    for block in range(start, end + 1, 2000):
        logs = elysium.read("eth_getLogs", {
            "fromBlock": hex(block), "toBlock": hex(min(end, block + 1999)),
            "address": contracts.vault, "topics": [key],
        })
        for log in logs:
            index, day = (int(value, 16) for value in log["topics"][1:])
            if index not in MARKETS or day < minimum:
                continue
            raw, _ = words(log["data"], 2)
            result.setdefault(MARKETS[index], {})[day * MS_DAY] = price(raw, metadata[index]["szDecimals"])
    return result


def build_snapshot(hyper, elysium, contracts=Contracts(), *, source=None, history=None, metadata=None, vault_start=None):
    source = source or Hyperliquid()
    chain, h, e = chain_view(hyper, elysium, contracts)
    if history is None:
        history = source.snapshot(h.timestamp)
    if metadata is None and contracts.deployed:
        metadata = source.metadata
    replacement = chain_prices(elysium, contracts, e.number, metadata, history, vault_start)
    epochs = epochs_view(elysium, contracts, e.tag)
    result = data_view(history, chain, replacement, epoch_offset=epochs["params"]["epochOffset"] if epochs["deployed"] else None)
    result["epochs"] = epochs
    days = {name: sorted(values) for name, values in replacement.items()}
    result["provenance"] = {"history": "Hyperliquid", "prices": "HyperEVM 0x0807",
                            "contractHistory": "Elysium dailyPx", "chainPriceDays": days,
                            "blocks": {"hyperevm": h.number, "elysium": e.number}, "errors": []}
    return result


def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    location = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
            location = Path(handle.name)
            json.dump(value, handle, indent=2, allow_nan=False)
            handle.write("\n")
            handle.flush()
            # Ensure the contents are durable before the name switch.
            os.fsync(handle.fileno())
        location.replace(path)
        # A durable rename is needed by the relay journal as well.
        fd = os.open(path.parent, os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        if location:
            location.unlink(missing_ok=True)


def publish(path, hyper, elysium, contracts=Contracts(), **kwargs):
    snapshot = build_snapshot(hyper, elysium, contracts, **kwargs)
    atomic_json(path, snapshot)
    return snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default=".runtime/decay/snapshot.json", help="snapshot file to write")
    parser.add_argument("--vault-start-block", type=int, help="Elysium block to read stamp logs from (default: the vault's deployment block)")
    args = parser.parse_args()
    try:
        publish(args.out, *networks(), Contracts.from_env(), vault_start=args.vault_start_block)
    except (RuntimeError, ValueError, OSError, KeyError) as error:
        logging.error("%s", error)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
