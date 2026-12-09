import unittest
from unittest.mock import patch

from relay.config import RETRYABLE
from relay.tickets import CREATED, SCHEDULED, ticket_status


TICKET = "0x" + "ab" * 32
AUTO = "0x" + "12" * 32
MANUAL = "0x" + "34" * 32
CREATED_TOPIC = "0x" + "cd" * 32
SCHEDULED_TOPIC = "0x" + "ed" * 32


def event(block, tx=None, *, ticket=TICKET, sender=RETRYABLE):
    topics = [CREATED_TOPIC, ticket] if tx is None else [SCHEDULED_TOPIC, ticket, tx]
    return {"address": sender, "topics": topics, "blockNumber": hex(block)}


def receipt(status, block=None, logs=()):
    result = {"status": hex(status), "logs": list(logs)}
    if block is not None:
        result["blockNumber"] = hex(block)
    return result


class TicketRPC:
    def __init__(self, receipts, logs=()):
        self.receipts = receipts
        self.logs = logs
        self.receipt_reads = []
        self.log_ranges = []

    def read(self, method, arg):
        if method == "eth_getTransactionReceipt":
            self.receipt_reads.append(arg)
            return self.receipts.get(arg)
        assert method == "eth_getLogs"
        assert arg["address"] == RETRYABLE
        assert arg["topics"] == [[CREATED_TOPIC, SCHEDULED_TOPIC], TICKET]
        first, last = int(arg["fromBlock"], 16), int(arg["toBlock"], 16)
        self.log_ranges.append((first, last))
        return [entry for entry in self.logs if first <= int(entry["blockNumber"], 16) <= last]


class TicketStatusTests(unittest.TestCase):
    def setUp(self):
        topics = {CREATED: CREATED_TOPIC, SCHEDULED: SCHEDULED_TOPIC}
        patcher = patch("relay.tickets.topic", side_effect=topics.__getitem__)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_submit_receipt_redeem_succeeds_without_log_scan(self):
        unrelated = "0x" + "ff" * 32
        good = event(100, MANUAL, ticket=TICKET.upper(), sender=RETRYABLE.upper())
        good["topics"][0] = SCHEDULED_TOPIC.upper()
        logs = [event(100, AUTO), good, event(100, unrelated, sender="0x" + "43" * 20),
                event(100, unrelated, ticket=unrelated), {"address": RETRYABLE, "topics": [SCHEDULED_TOPIC]}]
        rpc = TicketRPC({TICKET: receipt(1, 100, logs), AUTO: receipt(1, 101), MANUAL: receipt(1, 101)})
        self.assertEqual(ticket_status(rpc, TICKET, 90, 101), "executed")
        self.assertEqual(rpc.receipt_reads, [TICKET, MANUAL])
        self.assertEqual(rpc.log_ranges, [])

    def test_reverted_or_pending_auto_redeem_finds_a_later_manual_redeem(self):
        auto = event(100, AUTO)
        manual = event(2200, MANUAL)
        for since, attempted in ((90, receipt(0, 101)), (150, None)):
            with self.subTest(since=since, attempted=attempted):
                rpc = TicketRPC({TICKET: receipt(1, 100, [auto]), AUTO: attempted, MANUAL: receipt(1, 2201)},
                                [auto, manual])
                self.assertEqual(ticket_status(rpc, TICKET, since, 10_000), "executed")
                first = max(since, 100)
                self.assertEqual(rpc.log_ranges, [(first, first + 1999), (first + 2000, first + 3999)])
                self.assertEqual(rpc.receipt_reads, [TICKET, AUTO, MANUAL])

    def test_missing_failed_and_available_submit_statuses(self):
        for submit, logs, status in ((None, [], "missing"), (receipt(0, 100), [], "reverted"),
                                     (receipt(1, 100), [], "available"), (None, [event(100)], "available")):
            with self.subTest(status=status, submit=submit, logs=logs):
                rpc = TicketRPC({TICKET: submit}, logs)
                self.assertEqual(ticket_status(rpc, TICKET, 90, 2199), status)
                first = 100 if submit and submit["status"] == "0x1" else 90
                self.assertEqual(rpc.log_ranges, [(first, first + 1999), (first + 2000, 2199)])

    def test_redeem_fallback_preserves_executing_and_reverted(self):
        auto = event(100, AUTO)
        for redeem, status in ((None, "executing"), (receipt(0, 101), "reverted"),
                               (receipt(1, 102), "executing")):
            with self.subTest(redeem=redeem):
                rpc = TicketRPC({TICKET: receipt(1, 100, [auto]), AUTO: redeem}, [auto])
                self.assertEqual(ticket_status(rpc, TICKET, 90, 101), status)
                self.assertEqual(rpc.receipt_reads, [TICKET, AUTO])
                self.assertEqual(rpc.log_ranges, [(100, 101)])

    def test_future_submit_receipt_is_not_evidence_at_end_block(self):
        rpc = TicketRPC({TICKET: receipt(1, 102, [event(102, AUTO)]), AUTO: receipt(1, 103)})
        self.assertEqual(ticket_status(rpc, TICKET, 90, 101), "missing")
        self.assertEqual(rpc.receipt_reads, [TICKET])
        self.assertEqual(rpc.log_ranges, [(90, 101)])

    def test_fast_path_accepts_receipts_without_block_numbers(self):
        rpc = TicketRPC({TICKET: receipt(1, logs=[event(100, AUTO)]), AUTO: receipt(1)})
        self.assertEqual(ticket_status(rpc, TICKET, 90, 101), "executed")
        self.assertEqual(rpc.log_ranges, [])
