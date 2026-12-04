"""Chain and application configuration."""

from dataclasses import dataclass
import os

from .abi import address
from .rpc import RPC

INBOX = "0xce59f8b65ad41c9dae4c07a0571a39824bd92cff"
USDC = "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65"
BRIDGE = "0x503d572157113faaad4dbed2647bb10b949216b6"
RETRYABLE = address(0x6E)
HYPER_RPC = "https://rpc.hyperliquid.xyz/evm"
ELYSIUM_RPC = "https://rpc.elysium.kinetiq.xyz"
INFO_URL = "https://api.hyperliquid.xyz/info"
DAY = 86400
WINDOW = 600
ABORT = 7200
HYPER_CAP = 3_000_000_000
ELYSIUM_CAP = 1_500_000_000
MARKETS = {
    0: "BTC", 1: "ETH", 5: "SOL", 159: "HYPE", 10001: "xyz:TSLA", 10002: "xyz:NVDA",
    10003: "xyz:GOLD", 10017: "xyz:MSTR", 10052: "xyz:SP500", 10138: "xyz:ANT",
}


@dataclass(frozen=True)
class Contracts:
    vault: str | None = None
    lens: str | None = None
    relay: str | None = None
    inbox: str = INBOX
    usdc: str = USDC
    decay: str | None = None

    @property
    def deployed(self):
        return self.vault is not None and self.lens is not None and self.relay is not None

    @classmethod
    def from_env(cls):
        def read(name, default=None):
            value = os.environ.get("DECAY_" + name) or default
            return address(value) if value else None

        contracts = cls(read("VAULT"), read("LENS"), read("RELAY"), read("INBOX", INBOX),
                        read("USDC", USDC), read("TOKEN"))
        if any((contracts.vault, contracts.lens, contracts.relay)) and not contracts.deployed:
            raise ValueError("Set vault, lens and relay addresses together")
        return contracts


@dataclass(frozen=True)
class Timing:
    start: int = 5
    confirmation: int = 120
    cutoff: int = 6900
    l2_gas_cap: int = 1_000_000
    poll: float = 2.0
    first_retry: int = 20
    open_margin: int = 1800

    def __post_init__(self):
        if not (5 <= self.start < WINDOW <= self.cutoff < ABORT and self.confirmation > 0
                and self.l2_gas_cap > 0 and self.poll > 0 and 0 < self.first_retry < WINDOW
                and 0 <= self.open_margin < DAY):
            raise ValueError("Invalid relay timing or gas limit")


def networks():
    return (RPC(os.environ.get("HYPEREVM_RPC_URL") or HYPER_RPC, os.environ.get("HYPEREVM_RPC_FALLBACK", "")),
            RPC(os.environ.get("ELYSIUM_RPC_URL") or ELYSIUM_RPC, os.environ.get("ELYSIUM_RPC_FALLBACK", "")))
