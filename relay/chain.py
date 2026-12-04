"""Contract reads shared by the relay, indexer and tools."""

from dataclasses import dataclass

from .abi import address, calldata, words
from .config import ABORT, DAY, MARKETS

PHASES = ("LOADING", "RUNNING", "SETTLED", "VOIDED", "UNMATCHED")


ACTIVE = {"LOADING", "RUNNING", "UNMATCHED"}


def required(epochs, day, now):
    return sorted({ep.index for ep in epochs if ep.phase in ACTIVE and ep.day <= day <= ep.day + 7
                   and (now < ep.timestamp or ep.matched != 0) and ep.prices[day - ep.day] == 0})


@dataclass(frozen=True)
class Epoch:
    id: int
    market: int
    timestamp: int
    day: int
    index: int
    phase: str
    prices: tuple
    matched: int
    row: dict

    def missing(self, now):
        for step, price in enumerate(self.prices):
            if price == 0 and now > self.timestamp + step * DAY + ABORT:
                return step
        return None


class Vault:
    def __init__(self, rpc, contracts, block="latest"):
        if not contracts.deployed:
            raise ValueError("Contracts not deployed")
        self.rpc = rpc
        self.contracts = contracts
        self.block = block

    def _call(self, target, signature, *args, count=None):
        return words(self.rpc.call(target, calldata(signature, *args), self.block), count)

    def vault(self, signature, *args, count=None):
        return self._call(self.contracts.vault, signature, *args, count=count)

    def lens(self, signature, *args, count=None):
        return self._call(self.contracts.lens, signature, *args, count=count)

    def daily(self, index, day):
        return self.vault("dailyPx(uint32,uint256)", index, day, count=1)[0]

    def next_t0(self, timestamp):
        return self.vault("nextT0(uint256)", timestamp, count=1)[0]

    def epoch_of(self, market, t0):
        return self.vault("epochOf(uint256,uint256)", market, t0, count=1)[0]

    def opened(self, market, t0):
        epoch = self.epoch_of(market, t0)
        return epoch if epoch and self.epoch(epoch).timestamp == t0 else None

    def can_open(self, market, t0, now, margin):
        return now < t0 - 3600 - margin and self.next_t0(now) == t0 and not self.epoch_of(market, t0)

    def market(self, market):
        index, leverage, permanent, _ = self.vault("markets(uint256)", market, count=4)
        latest, = self.lens("latestEpoch(uint256)", market, count=1)
        return {"marketId": market, "name": MARKETS.get(index), "index": index,
                "leverage": leverage, "permanent": bool(permanent), "latestEpoch": latest}

    def markets(self):
        count, = self.lens("marketCount()", count=1)
        return [self.market(i) for i in range(1, count + 1)]

    def epoch(self, epoch):
        fields = self.lens("epochView(uint256)", epoch, count=22)
        return self.decode_epoch(epoch, fields)

    @staticmethod
    def decode_epoch(epoch, fields):
        market, t0, day, index, _, phase, *rest = fields
        prices = tuple(rest[:8])
        vd, vt, hd, ht, m, w, house, next_void = rest[8:]
        row = dict(epochId=epoch, marketId=market, t0=t0 * 1000, day0=day, phase=PHASES[phase],
                   stamps=[str(p) if p else None for p in prices], vDecay=str(vd), vTrend=str(vt),
                   hDecay=str(hd), hTrend=str(ht), matched=str(m), wDecay=str(w), houseSeeded=bool(house),
                   nextVoidAt=next_void * 1000 if next_void else None)
        return Epoch(epoch, market, t0, day, index, PHASES[phase], prices, m, row)

    def epochs(self):
        count, = self.lens("epochCount()", count=1)
        if count == 0:
            return []
        requests = [{"to": self.contracts.lens, "data": calldata("epochView(uint256)", i)}
                    for i in range(1, count + 1)]
        return [self.decode_epoch(i, words(data, 22))
                for i, data in enumerate(self.rpc.calls(requests, self.block), 1)]

    def settings(self):
        return {
            "slotThreshold": str(self.vault("slotThreshold()", count=1)[0]),
            "marketBond": str(self.vault("marketBond()", count=1)[0]),
            "epochOffset": self.vault("epochOffset()", count=1)[0],
            "house": address(self.vault("houseAddress()", count=1)[0]),
        }

    def position(self, epoch, user, side):
        fields = self.lens("userView(uint256,address,uint8)", epoch, address(user), side, count=9)
        keys = ("pri", "reg", "matched", "excess", "claimableExcess", "claimablePayout", "claimableRefund",
                "slotLocked", "slotUnlockTime")
        result = dict(zip(keys, map(str, fields)))
        result["slotUnlockTime"] = fields[-1] * 1000
        return result

    def slot(self, user):
        user = address(user)
        amount, = self.vault("slotLocked(address)", user, count=1)
        until, = self.vault("slotUnlockTime(address)", user, count=1)
        return {"slotLocked": str(amount), "slotUnlockTime": until * 1000}
