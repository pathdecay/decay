import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from relay.abi import address, selector, word, words
from relay.config import ABORT, Contracts, DAY, MARKETS
from relay.indexer import MS_DAY, build_snapshot, chain_prices, publish
from relay.rpc import Head, RpcError


VAULT = Contracts(vault=address(0xABCD), lens=address(2), relay=address(3))
DAY0 = 20794
METADATA = {index: {"szDecimals": 3} for index in MARKETS}


def candles(*days):
    return {"fetched_utc": "2026-12-07T00:00:00Z",
            "daily": {name: [{"t": day * MS_DAY, "o": 1.0} for day in days] for name in MARKETS.values()},
            "hourly_today": {name: [] for name in MARKETS.values()},
            "oracle_now": {name: {"oraclePx": 1.0} for name in MARKETS.values()}}


class StampRPC:
    def __init__(self, deployed_at=DAY0 * DAY + 1):
        self.headers = {10: Head(10, deployed_at, 0)}
        self.header_reads = []
        self.batches = []
        self.values = {}
        self.vault = VAULT.vault

    def read(self, method, block, full):
        assert method == "eth_getBlockByNumber" and full is False
        number = int(block, 16)
        self.header_reads.append(number)
        head = self.headers[number]
        return {"number": head.tag, "timestamp": hex(head.timestamp), "baseFeePerGas": hex(head.base_fee)}

    def calls(self, requests, block):
        pairs = []
        for request in requests:
            assert request["to"] == self.vault
            data = request["data"]
            assert data[:10] == selector("dailyPx(uint32,uint256)")
            pairs.append(tuple(words(data[10:], 2)))
        self.batches.append((block, pairs))
        return ["0x" + word(self.values.get(pair, 0)) for pair in pairs]


class FastIndexerTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.cache = self.directory / "chain-prices-cache.json"

    def load_cache(self):
        return json.loads(self.cache.read_text())

    def project(self, node, head, *, contracts=VAULT):
        return chain_prices(node, contracts, head, METADATA, candles(DAY0), 10, cache_path=self.cache)

    def test_pinned_conversion_and_snapshot_provenance_match_stamp_events(self):
        node = StampRPC(DAY0 * DAY + 100)
        head = Head(12, DAY0 * DAY + 600, 0)
        node.headers[head.number] = head
        node.values.update({(0, DAY0 - 1): 12345, (159, DAY0): 6789, (10002, DAY0 + 1): 425,
                            (0, DAY0 - 2): 800, (1, DAY0 + 2): 900})
        history = candles(DAY0 - 2, DAY0 - 1, DAY0, DAY0 + 1)
        expected = {"BTC": {(DAY0 - 1) * MS_DAY: 12.345}, "HYPE": {DAY0 * MS_DAY: 6.789},
                    "xyz:NVDA": {(DAY0 + 1) * MS_DAY: 0.425}}
        actual = chain_prices(node, VAULT, head.number, METADATA, history, 10)
        self.assertEqual(actual, expected)
        self.assertEqual(node.header_reads, [12, 10])
        self.assertEqual(node.batches, [(head.tag, [(idx, day) for idx in MARKETS
                                                  for day in range(DAY0 - 1, DAY0 + 2)])])
        # A synthetic relay stamp may reach the fork before its L2 clock reaches the candle day.
        with patch("relay.indexer.chain_view", return_value=({}, head, head)), patch(
                "relay.indexer.epochs_view", return_value={"deployed": True, "params": {"epochOffset": 4 * DAY}}):
            snapshot = build_snapshot(None, node, VAULT, history=history, metadata=METADATA, vault_start=10)
        self.assertEqual(snapshot["provenance"]["chainPriceDays"], {name: sorted(values) for name, values in expected.items()})
        self.assertEqual(snapshot["markets"]["HYPE"]["currentWeek"],
                         {"t0": DAY0 * MS_DAY, "S0": 6.789, "source": "dailyPx"})
        self.assertFalse(self.cache.exists())

    def test_zeros_are_requeried_until_strict_deadline_and_cached_nonzero_is_reused(self):
        node = StampRPC()
        first = Head(11, DAY0 * DAY + 3600, 0)
        second = Head(12, DAY0 * DAY + 4000, 0)
        third = Head(13, (DAY0 + 1) * DAY + 8000, 0)
        fourth = Head(14, third.timestamp + 1, 0)
        with self.assertLogs(level="WARNING"):
            self.assertEqual(self.project(node, first), {})
        self.assertEqual(self.load_cache()["finalized"], {})
        node.values[0, DAY0] = 1234
        expected = {"BTC": {DAY0 * MS_DAY: 1.234}}
        self.assertEqual(self.project(node, second), expected)
        self.assertEqual(self.load_cache()["finalized"], {"0": {str(DAY0): 1234}})
        self.assertEqual(self.project(node, third), expected)
        self.assertEqual(self.load_cache()["finalized"]["0"], {str(DAY0): 1234, str(DAY0 + 1): 0})
        self.assertEqual(self.project(node, fourth), expected)
        self.assertEqual([len(pairs) for _, pairs in node.batches], [len(MARKETS), len(MARKETS), 2 * len(MARKETS) - 1])
        self.assertNotIn((0, DAY0), node.batches[2][1])
        self.assertEqual(node.header_reads, [10])

    def test_zero_on_exact_margin_is_still_open(self):
        node = StampRPC()
        boundary = DAY0 * DAY + ABORT + 300
        with self.assertLogs(level="WARNING"):
            self.project(node, Head(11, boundary, 0))
        self.assertEqual(self.load_cache()["finalized"], {})
        self.project(node, Head(12, boundary + 1, 0))
        self.assertEqual(self.load_cache()["finalized"]["0"][str(DAY0)], 0)
        self.assertEqual([len(pairs) for _, pairs in node.batches], [len(MARKETS)] * 2)

    def test_invalid_cache_is_atomically_replaced(self):
        node = StampRPC()
        head = Head(12, DAY0 * DAY + 8000, 0)
        valid = {"version": 1, "vault": VAULT.vault, "startBlock": 10, "startTimestamp": node.headers[10].timestamp,
                 "finalized": {"0": {str(DAY0): 9999}}}
        cases = ("{broken", json.dumps(valid | {"vault": address(7)}), json.dumps(valid | {"startBlock": 9}),
                 json.dumps(valid | {"version": 2}), json.dumps(valid | {"finalized": {"0": {str(DAY0): False}}}))
        for payload in cases:
            with self.subTest(payload=payload):
                self.cache.write_text(payload)
                node.values[0, DAY0] = 1000
                with self.cache.open() as old_file, self.assertLogs(level="WARNING"):
                    self.assertEqual(self.project(node, head), {"BTC": {DAY0 * MS_DAY: 1.0}})
                    self.assertEqual(old_file.read(), payload)
                self.assertEqual(self.load_cache()["finalized"]["0"][str(DAY0)], 1000)
        self.assertEqual(node.header_reads, [10] * len(cases))

    def test_backward_read_rebuilds_and_failed_batch_preserves_cache(self):
        node = StampRPC()
        later = Head(20, DAY0 * DAY + 8000, 0)
        with self.assertLogs(level="WARNING"):
            node.values[0, DAY0] = 1000
            self.project(node, later)
        saved = self.cache.read_bytes()
        with patch.object(node, "calls", side_effect=RpcError("fixture", "eth_call", 22, "unavailable")):
            with self.assertRaises(RpcError):
                self.project(node, Head(22, (DAY0 + 1) * DAY, 0))
        self.assertEqual(self.cache.read_bytes(), saved)
        node.values.clear()
        with self.assertLogs(level="WARNING"):
            self.assertEqual(self.project(node, Head(15, DAY0 * DAY + 2000, 0)), {})
        self.assertEqual(self.load_cache()["finalized"], {})

    def test_unreadable_cache_does_not_block_chain_prices(self):
        node = StampRPC()
        self.cache.mkdir()
        with self.assertLogs(level="WARNING"):
            self.assertEqual(self.project(node, Head(12, DAY0 * DAY + 8000, 0)), {})
        self.assertEqual(len(node.batches[0][1]), len(MARKETS))

    def test_publish_defaults_to_sibling_cache_and_allows_explicit_override(self):
        snapshot = self.directory / "snapshot.json"
        node = StampRPC()
        head = Head(12, DAY0 * DAY + 8000, 0)
        variants = (({"cache_path": None}, None), ({"cache_path": self.directory / "custom.json"}, "custom.json"),
                    ({}, self.cache.name))
        for kwargs, expected_path in variants:
            logs = self.assertLogs(level="WARNING") if expected_path else self.assertNoLogs(level="WARNING")
            with self.subTest(kwargs=kwargs), patch("relay.indexer.chain_view", return_value=({}, head, head)), patch(
                    "relay.indexer.epochs_view", return_value={"deployed": True, "params": {"epochOffset": 4 * DAY}}), logs:
                publish(snapshot, None, node, VAULT, history=candles(DAY0), metadata=METADATA, vault_start=10, **kwargs)
                self.assertTrue(snapshot.exists())
                if expected_path:
                    self.assertTrue((self.directory / expected_path).is_file())
                else:
                    self.assertFalse(self.cache.exists())
