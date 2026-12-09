# Changelog

## v1.0.0 (2026-12-09)

- Deployed RelayOracle on HyperEVM 999 and DecayVault and DecayLens on Elysium 99901. Linked `$DECAY` permanently. The xyz:NVDA, HYPE, and BTC markets run at 3×.
- The indexer reads `dailyPx(uint32,uint256)` at a fixed Elysium block. It caches nonzero values and leaves zeroes eligible for another read through `ABORT + 300` seconds. The retryable lookup checks redeem receipts first and uses zero `eth_getLogs` calls for auto-redeemed tickets. A full production refresh previously took about 33 minutes. Live measurements of the warm snapshot and status steps totaled about 14 seconds.
- The site shows the path through multiple stamps, including an unsettled mark preview, and displays `$DECAY` amounts in USD. Record links open a week at `#record/<slug>/<YYYY-Www>` or overlay two weeks at `#record/<slug>/<A>+<B>`. The load form states that deposits start at 1 USDC and ordinary deposits require no `$DECAY`.
- Added `decay-mcp`, `decay-relay`, and `decay-index` commands and a `server.json` MCP Registry manifest. The eight MCP tools perform reads or prepare unsigned calldata.
