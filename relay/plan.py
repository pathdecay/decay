"""Read-only pricing and construction of retryable transactions."""

from dataclasses import dataclass
import json
from pathlib import Path

from .abi import address, alias, array, calldata, selector, word, words
from .config import ABORT, DAY, ELYSIUM_CAP, HYPER_CAP, WINDOW, MARKETS, Contracts, Timing
from .marketdata import market_indices, oracle_prices
from .rpc import RpcError

RECORD = "recordStep(uint32,uint256,uint64)"
RECORD_BATCH = "recordStepBatch(uint32[],uint256,uint64[])"
VERIFY = "markIndexVerified(uint32)"
STAMP = "stamp(uint32,(uint256,uint256,address))"
BATCH = "stampBatch(uint32[],(uint256,uint256,address))"
VERIFY_INDEX = "verifyIndex(uint32,(uint256,uint256,address))"
HYPER_GAS_LIMIT = 3_000_000


def ceil_ratio(value, numerator, denominator):
    return (value * numerator + denominator - 1) // denominator


def gas_price(rpc, head, chain):
    price = max(head.base_fee, int(rpc.read("eth_gasPrice"), 16))
    if chain == 999:
        return min(HYPER_CAP, 2 * price)
    return min(ELYSIUM_CAP, ceil_ratio(price, 6, 5))


def delivery_data(indices, day, prices, action):
    if action == "verifyIndex":
        return calldata(VERIFY, indices[0])
    if action == "stamp":
        return calldata(RECORD, indices[0], day, prices[0])
    return selector(RECORD_BATCH) + word(96) + word(day) + word(96 + 32 * (1 + len(indices))) + array(indices) + array(prices)


def stamp_data(indices, limit, price, sender, action):
    if action == "stampBatch":
        return selector(BATCH) + word(128) + word(limit) + word(price) + word(sender) + array(indices)
    return calldata(VERIFY_INDEX if action == "verifyIndex" else STAMP, indices[0], limit, price, sender)


@dataclass(frozen=True)
class Simulation:
    contracts: Contracts
    relay_init: str
    vault_init: str
    sender: str

    @classmethod
    def load(cls, path):
        supplied = json.loads(Path(path).read_text())
        contracts = Contracts(vault=address(supplied["vault"]), relay=address(supplied["relay"]),
                              lens=address(supplied.get("lens", address(0))))
        return cls(contracts, supplied["relayInit"], supplied["vaultInit"], address(supplied["sender"]))


def simulated_l1_gas(hyper, target, data, head, state, time_override, sender, value):
    fields = {"from": sender, "value": hex(value)}

    def call_with_gas(gas):
        return hyper.call(target, data, head.tag, state, time_override, **fields, gas=hex(gas))

    message, = words(call_with_gas(HYPER_GAS_LIMIT), 1)
    if message == 0:
        raise ValueError("Inbox returned an invalid message number")
    # Estimate the gas ceiling on the same eth_call path when the node cannot
    # estimate with a block timestamp override.
    low, high = 21_000, HYPER_GAS_LIMIT
    while low + 1 < high:
        middle = (low + high) // 2
        try:
            if words(call_with_gas(middle), 1)[0] == 0:
                raise ValueError("Inbox returned an invalid message number")
        except RpcError as exc:
            text = str(exc).lower()
            if exc.code not in {3, -32000, -32603} or not any(
                phrase in text for phrase in ("gas", "revert", "allowance")
            ):
                raise
            low = middle
        else:
            high = middle
    return high


def runtime(rpc, init, sender, block, balance):
    code = rpc.read("eth_call", {"from": sender, "data": init}, block, {sender: balance})
    if not code.startswith("0x") or len(code) < 4:
        raise ValueError("Contract constructor did not return runtime code")
    return code


def build_plan(hyper, elysium, contracts, sender, indices, timing=Timing(), action=None, simulation=None,
               *, estimate_l1=True):
    indices = market_indices(indices)
    sender = address(sender if sender else simulation.sender)
    if action is None:
        action = "stamp" if len(indices) == 1 else "stampBatch"
    if action not in {"stamp", "stampBatch", "verifyIndex"} or (action != "stampBatch" and len(indices) != 1):
        raise ValueError("Invalid retryable action or index list")
    h_head, e_head = hyper.head(), elysium.head()
    h_state = e_state = e_time = None
    h_block = h_head
    stamp_timestamp = h_head.timestamp
    prices = [1] * len(indices)
    if simulation:
        contracts = simulation.contracts
        price_block, price_time, observed = oracle_prices(hyper, indices)
        h_block = hyper.head(hex(price_block))
        offset = price_time % DAY
        stamp_timestamp = price_time if timing.start <= offset < WINDOW else price_time - offset + timing.start
        balance = {"balance": hex(10**20)}
        relay_code = runtime(hyper, simulation.relay_init, sender, h_block.tag, balance)
        vault_code = runtime(elysium, simulation.vault_init, sender, e_head.tag, balance)
        h_state = {sender: balance, contracts.relay: {"code": relay_code}}
        e_state = {alias(contracts.relay): balance, contracts.vault: {"code": vault_code}}
        if any(p is None for p in observed.values()):
            raise ValueError("Missing canonical oracle price in the simulation block")
        prices = list(observed.values())
        e_time = {"time": hex(stamp_timestamp)}
    if not contracts.deployed:
        raise ValueError("Contracts not deployed")
    day = stamp_timestamp // DAY
    inner = delivery_data(indices, day, prices, action)
    from_alias = alias(contracts.relay)
    e_tx = {"from": from_alias, "to": contracts.vault, "data": inner}
    if simulation:
        elysium.call(contracts.vault, inner, e_head.tag, e_state, e_time, **{"from": from_alias})
    l2_gas = elysium.estimate(e_tx, e_head.tag, e_state, e_time)
    gas_limit = ceil_ratio(l2_gas, 5, 4)
    if gas_limit > timing.l2_gas_cap:
        raise ValueError(f"L2 estimate with margin exceeds configured limit: {gas_limit}")
    execution_price = ceil_ratio(int(elysium.read("eth_gasPrice"), 16), 5, 2)
    if execution_price < 2:
        raise ValueError("Inbox execution price outside range")
    size = (len(inner) - 2) // 2
    fee_call = "calculateRetryableSubmissionFee(uint256,uint256)"
    submission, = words(hyper.call(contracts.inbox, calldata(fee_call, size, HYPER_CAP), h_block.tag), 1)
    max_submission = ceil_ratio(submission, 3, 2)
    value = max_submission + gas_limit * execution_price
    l1_price = gas_price(hyper, h_head, 999)
    l2_price = gas_price(elysium, e_head, 99901)
    data = stamp_data(indices, gas_limit, execution_price, sender, action)
    l1_call = {"from": sender, "to": contracts.relay, "data": data, "value": hex(value)}
    l1_gas = None
    if estimate_l1:
        if simulation:
            l1_gas = simulated_l1_gas(hyper, contracts.relay, data, h_block, h_state,
                                      {"time": hex(stamp_timestamp)}, sender, value)
        else:
            l1_gas = hyper.estimate(l1_call)
        if l1_gas > HYPER_GAS_LIMIT:
            raise ValueError(f"Relay gas exceeds the HyperEVM small block: {l1_gas}")
    return {
        "indices": list(indices), "action": action, "day": day, "sender": sender,
        "blocks": {"hyperevm": h_block.number, "hyperevm_fee_quote": h_head.number, "elysium": e_head.number},
        "stamp_timestamp": stamp_timestamp, "simulation": simulation is not None,
        "oracle_context_timestamp": price_time if simulation else None,
        "l1GasMethod": "eth_call gas search" if simulation else "eth_estimateGas",
        "l1Gas": l1_gas, "l2Gas": l2_gas, "gasLimit": gas_limit,
        "maxFeePerGas": execution_price, "maxSubmissionCost": max_submission, "payloadBytes": size,
        "l1GasPrice": l1_price, "l2GasPrice": l2_price, "msgValue": value,
        "estimatedL1Cost": l1_gas * l1_price if l1_gas is not None else None,
        "estimatedL2ExecutionCost": l2_gas * e_head.base_fee,
        "tx": {"chainId": 999, "to": contracts.relay, "data": data, "value": str(value)},
        "l2Data": inner, "refundTo": sender,
    }


def plan_indices(indices=None):
    if indices is None:
        return tuple(MARKETS)
    return market_indices(indices)
