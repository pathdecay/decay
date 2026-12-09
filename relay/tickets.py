"""Canonical Inbox message layout and Nitro ticket lookup."""

from .abi import address, alias, cast, topic, words
from .config import BRIDGE, RETRYABLE

INBOX_EVENT = "InboxMessageDelivered(uint256,bytes)"
BRIDGE_EVENT = "MessageDelivered(uint256,bytes32,address,uint8,address,bytes32,uint256,uint64)"
CREATED = "TicketCreated(bytes32)"
SCHEDULED = "RedeemScheduled(bytes32,bytes32,uint64,uint64,address,uint256,uint256)"


def logs(receipt, sender, event):
    sig = topic(event)
    return [entry for entry in receipt["logs"] if entry["address"].lower() == sender
            and entry["topics"] and entry["topics"][0].lower() == sig]


def packed_message(receipt, contracts):
    inbox, = logs(receipt, contracts.inbox, INBOX_EVENT)
    bridge, = logs(receipt, BRIDGE, BRIDGE_EVENT)
    number = int(inbox["topics"][1], 16)
    inbox_address, kind, sender, digest, base_fee, timestamp = words(bridge["data"], 6)
    blob = bytes.fromhex(inbox["data"][2:])
    offset, size = words("0x" + blob[:64].hex(), 2)
    packed = blob[64:64 + size]
    if (offset != 32 or len(packed) != size or len(packed) < 288 or int(bridge["topics"][1], 16) != number
            or address(inbox_address) != contracts.inbox or kind != 9 or address(sender) != alias(contracts.relay)
            or int(cast("keccak", "0x" + packed.hex()), 16) != digest):
        raise ValueError("Inbox and bridge events did not bind the same retryable")
    target, call_value, deposit, submission, excess, refund, gas, fee, length = words("0x" + packed[:288].hex(), 9)
    data = packed[288:]
    if (len(data) != length or address(target) != contracts.vault or call_value != 0
            or submission + gas * fee != deposit or excess != refund):
        raise ValueError("Invalid retryable payload or funding")
    return {"number": number, "senderAlias": address(sender), "target": address(target), "callValue": call_value,
            "deposit": deposit, "submission": submission, "refund": address(refund), "gasLimit": gas,
            "gasPrice": fee, "baseFee": base_fee, "timestamp": timestamp, "calldata": "0x" + data.hex()}


def binary(value):
    return value.to_bytes((value.bit_length() + 7) // 8, "big")


def prefix(data, offset):
    if len(data) < 56:
        return bytes([offset + len(data)]) + data
    size = binary(len(data))
    return bytes([offset + 55 + len(size)]) + size + data


def rlp(values):
    def item(value):
        raw = binary(value) if isinstance(value, int) else bytes.fromhex(value.removeprefix("0x"))
        return raw if len(raw) == 1 and raw[0] < 128 else prefix(raw, 128)
    return prefix(b"".join(map(item, values)), 192)


def ticket_id(message, chain=99901):
    m = message
    fields = [chain, f"{m['number']:064x}", m["senderAlias"], m["baseFee"], m["deposit"], m["gasPrice"],
              m["gasLimit"], m["target"], m["callValue"], m["refund"], m["submission"], m["refund"], m["calldata"]]
    return cast("keccak", "0x69" + rlp(fields).hex())


def ticket_status(elysium, ticket, since, end):
    ticket = ticket.lower()
    created_topic, scheduled_topic = topic(CREATED), topic(SCHEDULED)
    receipts = {}

    def receipt_at_end(tx):
        tx = tx.lower()
        if tx not in receipts:
            receipt = elysium.read("eth_getTransactionReceipt", tx)
            block = receipt.get("blockNumber") if receipt else None
            receipts[tx] = None if block is not None and int(block, 16) > end else receipt
        return receipts[tx]

    submit = receipt_at_end(ticket)
    created = submit is not None and int(submit["status"], 16) == 1
    failed = submit is not None and not created
    scan_from = since
    if created:
        for entry in reversed(submit.get("logs", [])):
            topics = entry.get("topics", [])
            if (entry["address"].lower() == RETRYABLE and len(topics) >= 3
                    and topics[0].lower() == scheduled_topic and topics[1].lower() == ticket):
                receipt = receipt_at_end(topics[2])
                if receipt is not None and int(receipt["status"], 16) == 1:
                    return "executed"
        if submit.get("blockNumber") is not None:
            scan_from = max(since, int(submit["blockNumber"], 16))

    scheduled = executing = False
    for start in range(scan_from, end + 1, 2000):
        entries = elysium.read("eth_getLogs", {
            "fromBlock": hex(start), "toBlock": hex(min(end, start + 1999)), "address": RETRYABLE,
            "topics": [[created_topic, scheduled_topic], ticket],
        })
        for entry in reversed(entries):
            topics = entry["topics"]
            if topics[0].lower() == created_topic:
                created = True
            elif topics[0].lower() == scheduled_topic and len(topics) >= 3:
                scheduled = True
                receipt = receipt_at_end(topics[2])
                if receipt is None:
                    executing = True
                elif int(receipt["status"], 16) == 1:
                    return "executed"
    if executing:
        return "executing"
    if scheduled or failed:
        return "reverted"
    return "available" if created else "missing"
