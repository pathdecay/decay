"""Tool definitions and handlers for the decay MCP server: reads, and unsigned transactions."""

from dataclasses import dataclass
import json
from pathlib import Path

from relay.abi import address, calldata, uint
from relay.chain import Vault, required
from relay.config import DAY, MARKETS, Timing
from relay.indexer import data_view
from relay.marketdata import Hyperliquid, market_indices, oracle_prices, price, utc
from relay.plan import build_plan, plan_indices

ADDRESS = {"type": "string", "pattern": "^0x[0-9a-fA-F]{40}$"}
INTEGER = {"type": "integer", "minimum": 0}
RAW = {"anyOf": [INTEGER, {"type": "string", "pattern": "^(0|[1-9][0-9]*)$"}]}
INDICES = {"type": "array", "items": INTEGER, "uniqueItems": True, "minItems": 1, "maxItems": 256}
SIDE = {"type": "integer", "enum": [0, 1]}
MARKET = {"type": "string", "enum": list(MARKETS.values())}
BOOLEAN = {"type": "boolean"}
EPOCH = {"type": "integer", "minimum": 1}
PHASE = {"type": "integer", "minimum": 0, "maximum": 7}


def shape(properties, required=None):
    return {"type": "object", "properties": properties, "required": list(properties) if required is None else required,
            "additionalProperties": False}


@dataclass(frozen=True)
class Action:
    fn: str
    fields: dict


POSITION = {"epochId": EPOCH, "side": SIDE}
EPOCH_ID = {"epochId": EPOCH}
TX_ACTIONS = {
    "approve": Action("approve(address,uint256)", {"token": {"type": "string", "enum": ["USDC", "DECAY"]}, "amount": RAW}),
    "deposit": Action("deposit(uint256,uint8,uint256,bool)", {**POSITION, "amount": RAW, "priority": BOOLEAN}),
    "upgradeToPriority": Action("upgradeToPriority(uint256,uint8)", POSITION),
    "registerSlot": Action("registerSlot(uint256)", {"amount": RAW}),
    "unlockSlot": Action("unlockSlot(uint256)", {"amount": RAW}),
    "claimExcess": Action("claimExcess(uint256,uint8)", POSITION),
    "claimPayout": Action("claimPayout(uint256,uint8)", POSITION),
    "claimRefund": Action("claimRefund(uint256,uint8)", POSITION),
    "claimBond": Action("claimBond(uint256)", EPOCH_ID),
    "createMarket": Action("createMarket(uint32,uint8,bool)", {
        "index": INTEGER, "leverage": {"type": "integer", "enum": [2, 3, 5]}, "permanent": BOOLEAN}),
    "openNextEpoch": Action("openNextEpoch(uint256)", {"marketId": EPOCH}),
    "settle": Action("settle(uint256)", EPOCH_ID),
    "voidEpoch": Action("voidEpoch(uint256,uint8)", {**EPOCH_ID, "step": PHASE}),
    "stamp": Action("", {"sender": ADDRESS, "index": INTEGER}),
    "stampBatch": Action("", {"sender": ADDRESS, "indices": INDICES}),
    "verifyIndex": Action("", {"sender": ADDRESS, "index": INTEGER}),
}

BUILD_SCHEMA = shape({"action": {"type": "string", "enum": list(TX_ACTIONS)}, "params": {"type": "object"}})
BUILD_SCHEMA["oneOf"] = [shape({"action": {"const": name}, "params": shape(action.fields)})
                         for name, action in TX_ACTIONS.items()]


DEFINITIONS = {
    "oracle_prices": ("Read up to 256 indexes from the HyperEVM 0x0807 oracle at one block: the raw word, with name and szDecimals from Hyperliquid's public info API, and the price.",
                      shape({"indices": INDICES})),
    "markets": ("Read every DecayVault market on Elysium: index, leverage, permanent listing and latest epoch.", shape({})),
    "epoch": ("Read one epoch from DecayLens: phase, the eight stamps, side totals, matched size, split and house label.",
              shape({"epochId": EPOCH})),
    "position": ("Read one wallet's side of an epoch: deposits, matched and excess amounts, and what it can claim now.",
                 shape({"epochId": EPOCH, "user": ADDRESS, "side": SIDE})),
    "slot": ("Read a wallet's registered $DECAY and the time it unlocks.", shape({"user": ADDRESS})),
    "history": ("Read a market's weekly 00:00 UTC price paths from the snapshot, or from Hyperliquid candles, with the source.",
                shape({"market": MARKET})),
    "relay_plan": ("Price a stamp relay: indexes due now, Elysium gas limit, fee and the HYPE to send. Needs sender once the contracts are deployed. Nothing is sent.",
                   shape({"sender": ADDRESS, "indices": INDICES}, [])),
    "build_tx": ("Build an unsigned transaction (chainId, to, data, value) for one vault or relay action. Nothing is signed or sent.",
                 BUILD_SCHEMA),
}


def catalog():
    return [{"name": name, "description": desc, "inputSchema": schema, "annotations": {"readOnlyHint": True}}
            for name, (desc, schema) in DEFINITIONS.items()]


def keyset(value, schema):
    if (not isinstance(value, dict) or set(value) - schema["properties"].keys()
            or set(schema["required"]) - value.keys()):
        raise ValueError("Invalid tool arguments")


def typed(value, field):
    if field == ADDRESS:
        return address(value)
    if field == BOOLEAN:
        if not isinstance(value, bool):
            raise ValueError("Expected a boolean")
        return int(value)
    if field == INDICES:
        if not isinstance(value, list):
            raise ValueError("Expected an index array")
        return market_indices(value)
    if field == RAW:
        return uint(value)
    if field["type"] == "integer":
        if type(value) is not int:
            raise ValueError("Expected an integer")
        if value < field.get("minimum", 0) or value > field.get("maximum", (1 << 256) - 1):
            raise ValueError("Integer outside tool range")
        uint(value)
    if "enum" in field and value not in field["enum"]:
        raise ValueError("Argument outside the supported values")
    return value


class Tools:
    def __init__(self, h, e, contracts, *, snapshot, simulation=None):
        self.h, self.e, self.contracts = h, e, contracts
        self.snapshot = Path(snapshot)
        self.simulation = simulation
        self.source = Hyperliquid()

    def call(self, name, args):
        if name not in DEFINITIONS:
            raise ValueError("Unknown tool")
        schema = DEFINITIONS[name][1]
        keyset(args, schema)
        if name != "build_tx":
            args = {key: typed(value, schema["properties"][key]) for key, value in args.items()}
        return getattr(self, name)(**args)

    def oracle_prices(self, indices):
        block, timestamp, result = oracle_prices(self.h, indices)
        items = []
        for index, raw in result.items():
            meta = self.source.metadata.get(index)
            size = None if meta is None else meta["szDecimals"]
            items.append({"index": index, "name": None if meta is None else meta["name"],
                          "raw": None if raw is None else str(raw), "szDecimals": size,
                          "price": None if raw is None or size is None else price(raw, size)})
        return {"source": "HyperEVM 0x0807", "block": block, "timestamp": utc(timestamp), "prices": items}

    def vault(self):
        return Vault(self.e, self.contracts, self.e.head().tag)

    def markets(self):
        if not self.contracts.deployed:
            return {"status": "not deployed"}
        view = self.vault()
        return {"block": int(view.block, 16), "markets": view.markets()}

    def epoch(self, epochId):
        if not self.contracts.deployed:
            return {"status": "not deployed"}
        view = self.vault()
        return {"block": int(view.block, 16), **view.epoch(epochId).row}

    def position(self, epochId, user, side):
        if not self.contracts.deployed:
            return {"status": "not deployed"}
        view = self.vault()
        return {"block": int(view.block, 16), **view.position(epochId, user, side)}

    def slot(self, user):
        if not self.contracts.deployed:
            return {"status": "not deployed"}
        view = self.vault()
        return {"block": int(view.block, 16), **view.slot(user)}

    def history(self, market):
        if self.snapshot.is_file():
            saved = json.loads(self.snapshot.read_text())
            provenance = saved.get("provenance", {})
            return {"market": market, "source": "snapshot", "fetched": saved["fetched"],
                    "weeks": saved["markets"][market]["weeks"],
                    "historySource": provenance.get("history", "Hyperliquid"),
                    "chainPriceDays": provenance.get("chainPriceDays", {}).get(market, [])}
        head = self.h.head()
        view = data_view(self.source.snapshot(head.timestamp, (market,)), {})
        return {"market": market, "source": "Hyperliquid", "fetched": view["fetched"],
                "weeks": view["markets"][market]["weeks"]}

    def relay_plan(self, sender=None, indices=None):
        if not self.contracts.deployed and self.simulation is None:
            return {"status": "not deployed"}
        if self.contracts.deployed and self.simulation is None:
            if not sender:
                raise ValueError("Provide the sender address")
            if indices is None:
                timestamp = self.h.head().timestamp
                indices = required(self.vault().epochs(), timestamp // DAY, timestamp)
                if not indices:
                    return {"indices": [], "reason": "No stamps needed"}
        return build_plan(self.h, self.e, self.contracts, sender, plan_indices(indices),
                          Timing(), simulation=self.simulation)

    def build_tx(self, action, params):
        if not isinstance(action, str) or action not in TX_ACTIONS:
            raise ValueError("Unknown transaction action")
        spec = TX_ACTIONS[action]
        keyset(params, shape(spec.fields))
        args = {key: typed(params[key], field) for key, field in spec.fields.items()}
        if not self.contracts.deployed:
            return {"status": "not deployed"}
        if not spec.fn:
            indices = args["indices"] if "indices" in args else (uint(args["index"], 32),)
            prep = build_plan(self.h, self.e, self.contracts, args["sender"], indices, action=action, estimate_l1=False)
            return prep["tx"] | {"retryParams": {"gasLimit": prep["gasLimit"], "maxFeePerGas": prep["maxFeePerGas"],
                                                  "refundTo": prep["refundTo"]}}
        target = self.contracts.vault
        token = None
        if action in {"registerSlot", "createMarket"} or (action == "approve" and args["token"] == "DECAY"):
            token_word, = self.vault().vault("decayToken()", count=1)
            if not token_word:
                raise ValueError("$DECAY not set")
            token = address(token_word)
        if action == "approve":
            if args["token"] == "USDC":
                target = self.contracts.usdc
            else:
                target = token
            data = calldata(spec.fn, self.contracts.vault, args["amount"])
        else:
            if action == "createMarket":
                uint(args["index"], 32)
            data = calldata(spec.fn, *args.values())
        return {"chainId": 99901, "to": target, "data": data, "value": "0"}
