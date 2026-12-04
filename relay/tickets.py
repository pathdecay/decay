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
    submit = elysium.read("eth_getTransactionReceipt", ticket)
    created = bool(submit and int(submit["status"], 16) == 1)
    failed = bool(submit and not created)
    scheduled = []
    for start in range(since, end + 1, 200):
        entries = elysium.read("eth_getLogs", {
            "fromBlock": hex(start), "toBlock": hex(min(end, start + 199)), "address": RETRYABLE,
            "topics": [[topic(CREATED), topic(SCHEDULED)], ticket],
        })
        for entry in entries:
            if entry["topics"][0].lower() == topic(CREATED):
                created = True
            else:
                scheduled.append(entry["topics"][2])
    if scheduled:
        for tx in reversed(scheduled):
            receipt = elysium.read("eth_getTransactionReceipt", tx)
            if receipt is None:
                return "executing"
            if int(receipt["status"], 16) == 1:
                return "executed"
        return "reverted"
    if failed:
        return "reverted"
    return "available" if created else "missing"
