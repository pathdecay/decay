"""Market metadata, candle history and a single-call on-chain price read."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal
from functools import cached_property
from pathlib import Path
import math

from .abi import address, array, selector, uint, word, words
from .config import DAY, INFO_URL, MARKETS
from .rpc import post

PROBE = address(0xDECAB070)
PROBE_CODE = Path(__file__).with_name("oracle_probe.hex").read_text().strip()


def utc(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def price(raw, size):
    return float(Decimal(raw).scaleb(size - 6))


def market_indices(indices):
    result = tuple(uint(index, 32) for index in indices)
    if not result or len(result) > 256 or len(result) != len(set(result)):
        raise ValueError("Expected 1–256 distinct indices")
    return result


def oracle_prices(hyper, indices, block="latest"):
    indices = market_indices(indices)
    data = selector("snapshot(uint32[])") + word(32) + array(indices)
    output = hyper.call(PROBE, data, block, {PROBE: {"code": PROBE_CODE}})
    number, timestamp, valid, offset, length, *prices = words(output, 5 + len(indices))
    if (offset, length) != (128, len(indices)) or (block != "latest" and number != int(block, 16)):
        raise ValueError("Unexpected oracle snapshot block or layout")
    return number, timestamp, dict(zip(indices, (p if valid & (1 << i) else None for i, p in enumerate(prices))))


class Hyperliquid:
    def __init__(self, url=INFO_URL):
        self.url = url

    def info(self, kind, **params):
        reply = post(self.url, {"type": kind, **params}, kind)
        if isinstance(reply, dict) and ("error" in reply or reply.get("status") == "err"):
            raise ValueError(f"Hyperliquid {kind} request failed")
        return reply

    @cached_property
    def metadata(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            groups = pool.map(lambda args: self.info("meta", **args), ({}, {"dex": "xyz"}))
            result = {}
            for offset, group in zip((0, 10000), groups):
                for i, asset in enumerate(group["universe"]):
                    result[offset + i] = {"name": asset["name"], "szDecimals": uint(asset["szDecimals"], 8)}
        return result

    @cached_property
    def contexts(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            groups = pool.map(lambda args: self.info("metaAndAssetCtxs", **args), ({}, {"dex": "xyz"}))
            return {asset["name"]: ctx for meta, contexts in groups
                    for asset, ctx in zip(meta["universe"], contexts, strict=True)}

    def candles(self, name, interval, start, end):
        rows = self.info("candleSnapshot", req={"coin": name, "interval": interval, "startTime": start, "endTime": end})
        if not isinstance(rows, list) or not rows:
            raise ValueError(f"Empty {interval} history for {name}")
        return [{"t": uint(row["t"], 64), "o": number(row["o"]), "c": number(row["c"])} for row in rows]

    def snapshot(self, timestamp, names=MARKETS.values()):
        end = timestamp * 1000
        start = (timestamp - timestamp % DAY) * 1000
        contexts = self.contexts

        def candles(name):
            daily = self.candles(name, "1d", start - 744 * DAY * 1000, end)
            hourly = self.candles(name, "1h", start, end)
            return name, daily, hourly

        with ThreadPoolExecutor(max_workers=5) as pool:
            records = list(pool.map(candles, names))
        return {"fetched_utc": utc(timestamp),
                "daily": {name: daily for name, daily, _ in records},
                "hourly_today": {name: hourly for name, _, hourly in records},
                "oracle_now": {name: {"oraclePx": number(contexts[name]["oraclePx"])} for name, _, _ in records}}


def number(value):
    out = float(value)
    if not math.isfinite(out) or out <= 0:
        raise ValueError("Expected a finite positive price")
    return out
