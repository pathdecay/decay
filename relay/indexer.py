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

from .abi import address, calldata, uint, words
from .chain import Vault
from .config import ABORT, Contracts, DAY, MARKETS, networks
from .marketdata import Hyperliquid, oracle_prices, price, utc
from .rpc import Head, RpcError

MS_DAY = DAY * 1000
DEPLOYMENT = Path(__file__).resolve().parents[1] / "contracts/script/deployment.json"
MONDAY_OFFSET = 4 * DAY
CACHE_VERSION = 1
FINALIZATION_MARGIN = 300
_DEFAULT_CACHE = object()


def data_view(history, chain, replacement=None, *, epoch_offset=None):
    """Project candle and chain prices into the weekly and current series."""
    replacement = replacement or {}
    if epoch_offset is None:
        try:
            epoch_offset = json.loads(DEPLOYMENT.read_text())["epochOffset"]
        except FileNotFoundError:
            epoch_offset = MONDAY_OFFSET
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


def load_price_cache(path, vault, start_block, end_head):
    try:
        cache = json.loads(Path(path).read_text())
        if (type(cache["version"]) is not int or cache["version"] != CACHE_VERSION
                or address(cache["vault"].lower()) != vault or type(cache["startBlock"]) is not int
                or cache["startBlock"] != start_block or type(cache["startTimestamp"]) is not int
                or not 0 <= cache["startTimestamp"] <= end_head.timestamp):
            raise ValueError("cache identity differs")
        # A cached positive stamp may be newer than a requested historical block.
        observed_block = cache.get("endBlock", start_block)
        if type(observed_block) is not int or not start_block <= observed_block <= end_head.number:
            raise ValueError("cache is ahead of the requested block")
        for index, days in cache["finalized"].items():
            if str(uint(index, 32)) != index:
                raise ValueError("invalid cached index")
            for day, raw in days.items():
                day_number = uint(day)
                if (str(day_number) != day or type(raw) is not int or not 0 <= raw < 2**64
                        or (raw == 0 and not zero_finalized(day_number, end_head.timestamp))):
                    raise ValueError("invalid finalized price")
        return cache
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        logging.warning("Rebuilding chain price cache %s (%s)", path, type(error).__name__)
        return None


def zero_finalized(day, timestamp):
    return day * DAY + ABORT + FINALIZATION_MARGIN < timestamp


def chain_prices(elysium, contracts, end, metadata, history, start=None, *, cache_path=None):
    if not contracts.deployed:
        return {}
    end_head = end if isinstance(end, Head) else block_header(elysium, end)
    vault = address(contracts.vault)
    start_block = start if start is not None else deployment_block(elysium, vault, end_head.number)
    if not 0 <= start_block <= end_head.number:
        raise ValueError("Invalid vault start block")
    saved = load_price_cache(cache_path, vault, start_block, end_head) if cache_path is not None else None
    start_ts = saved["startTimestamp"] if saved else block_header(elysium, start_block).timestamp
    candle_days = [row["t"] // MS_DAY for rows in history["daily"].values() for row in rows]
    start_day = max(min(candle_days), max(0, start_ts - ABORT) // DAY)
    end_day = max(end_head.timestamp // DAY, max(candle_days))
    if start_day > end_day:
        return {}

    finalized = saved["finalized"] if saved else {}
    pairs = [(index, day) for index in MARKETS for day in range(start_day, end_day + 1)]
    pending = [(index, day) for index, day in pairs if str(day) not in finalized.get(str(index), {})]
    requests = [{"to": vault, "data": calldata("dailyPx(uint32,uint256)", index, day)} for index, day in pending]
    outputs = elysium.calls(requests, end_head.tag) if requests else []
    fresh = {pair: uint(words(output, 1)[0], 64) for pair, output in zip(pending, outputs, strict=True)}

    result = {}
    changed = False
    for index, day in pairs:
        cached_days = finalized.get(str(index), {})
        if str(day) in cached_days:
            raw = cached_days[str(day)]
        else:
            raw = fresh[index, day]
            if raw or zero_finalized(day, end_head.timestamp):
                finalized.setdefault(str(index), {})[str(day)] = raw
                changed = True
        if raw:
            result.setdefault(MARKETS[index], {})[day * MS_DAY] = price(raw, metadata[index]["szDecimals"])

    if cache_path is not None and (saved is None or changed):
        try:
            atomic_json(cache_path, {"version": CACHE_VERSION, "vault": vault, "startBlock": start_block,
                                     "startTimestamp": start_ts, "endBlock": end_head.number, "finalized": finalized})
        except OSError as error:
            logging.warning("Could not save chain price cache %s (%s)", cache_path, type(error).__name__)
    return result


def build_snapshot(hyper, elysium, contracts=Contracts(), *, source=None, history=None, metadata=None,
                   vault_start=None, cache_path=None):
    source = source or Hyperliquid()
    chain, h, e = chain_view(hyper, elysium, contracts)
    if history is None:
        history = source.snapshot(h.timestamp)
    if metadata is None and contracts.deployed:
        metadata = source.metadata
    replacement = chain_prices(elysium, contracts, e, metadata, history, vault_start, cache_path=cache_path)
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


def publish(path, hyper, elysium, contracts=Contracts(), *, cache_path=_DEFAULT_CACHE, **kwargs):
    if cache_path is _DEFAULT_CACHE:
        cache_path = Path(path).with_name("chain-prices-cache.json")
    snapshot = build_snapshot(hyper, elysium, contracts, cache_path=cache_path, **kwargs)
    atomic_json(path, snapshot)
    return snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default=".runtime/decay/snapshot.json", help="snapshot file to write")
    parser.add_argument("--vault-start-block", type=int, help="Elysium vault deployment block (default: discover it)")
    args = parser.parse_args()
    try:
        publish(args.out, *networks(), Contracts.from_env(), vault_start=args.vault_start_block)
    except (RuntimeError, ValueError, OSError, KeyError) as error:
        logging.error("%s", error)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
