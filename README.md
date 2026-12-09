<p align="center">
  <img src=".github/readme/decay.png" width="880" alt="decay. Ownerless weekly path-decay vaults on Elysium. A brushed titanium plate: the stamp path runs from the 0x0807 oracle through RelayOracle and the inbox on HyperEVM to DecayVault on Elysium, and beside it two recorded weeks leave the same pin and split to opposite sides.">
</p>

<h3 align="center">Take a side on how a week moves, not the close alone.</h3>

<p align="center">
  <a href="https://elysium.kinetiq.xyz/explorer"><img alt="Elysium 99901" src="https://img.shields.io/badge/Elysium-99901-3d7bff?style=flat&labelColor=14171a"></a>
  <a href="https://hyperevmscan.io"><img alt="HyperEVM 999" src="https://img.shields.io/badge/HyperEVM-999-3d7bff?style=flat&labelColor=14171a"></a>
  <a href="https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/interacting-with-hypercore"><img alt="oracle 0x0807" src="https://img.shields.io/badge/oracle-0x0807-ff4d00?style=flat&labelColor=14171a"></a>
  <a href="contracts/foundry.toml"><img alt="solc 0.8.30" src="https://img.shields.io/badge/solc-0.8.30-262c32?style=flat&labelColor=14171a"></a>
  <a href="#agent-tools"><img alt="MCP 8 tools" src="https://img.shields.io/badge/MCP-8%20tools-262c32?style=flat&labelColor=14171a"></a>
  <a href="#run-a-backup-relayer"><img alt="relay Python 3, standard library" src="https://img.shields.io/badge/relay-Python%203%20stdlib-262c32?style=flat&labelColor=14171a"></a>
  <a href="LICENSE"><img alt="license MIT" src="https://img.shields.io/badge/license-MIT-262c32?style=flat&labelColor=14171a"></a>
</p>

<p align="center">
  <a href="https://pathdecay.org">Site</a> ·
  <a href="https://pathdecay.org/#epochs">Epochs</a> ·
  <a href="https://pathdecay.org/#record">Record</a> ·
  <a href="https://pathdecay.org/#docs">Docs · DCY-1</a> ·
  <a href="#verify-the-bytes">Verify the bytes</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<!-- mcp-name: org.pathdecay/decay -->

decay is a weekly contract on Elysium that pays on how a price got where it went.

Every week of one market is counted twice at the same leverage: once from the first and last 00:00 UTC price only, and once with the leverage reset at every midnight. A week that swings back and forth leaves the daily count behind and pays the DECAY side. A week that runs one way puts the daily count ahead and pays the TREND side. Both sides deposit USDC before the week starts, only the matched amount plays, and nothing is borrowed or liquidated.

Prices come from Hyperliquid's own oracle, read on HyperEVM through the `0x0807` precompile and carried into Elysium as retryable tickets. No API key or off-chain feed sits in that path, and anyone can send the stamp.

```sh
rpc=https://rpc.elysium.kinetiq.xyz
# the settings fixed at deployment: the SLOT-30 threshold and the market bond in $DECAY base units,
# and where the week starts, in seconds after Thursday 00:00 UTC
cast call 0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903 'slotThreshold()(uint256)' --rpc-url $rpc
cast call 0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903 'marketBond()(uint256)' --rpc-url $rpc
cast call 0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903 'epochOffset()(uint256)' --rpc-url $rpc
# one epoch: market, t0, day0, index, leverage, phase, the eight stamps, side totals, priority totals,
# matched size, DECAY weight, the house label and when it can be voided
cast call 0x32bea2c906554518c86583901812cfac72b6e9cf 'epochView(uint256)((uint256,uint256,uint256,uint32,uint8,uint8,uint64[8],uint128,uint128,uint128,uint128,uint128,uint256,bool,uint256))' 1 --rpc-url $rpc
```

## Contracts

| Contract | Chain | Address | Source |
|---|---|---|---|
| `RelayOracle` | HyperEVM 999 | `0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903` | [`RelayOracle.sol`](contracts/src/RelayOracle.sol) |
| `DecayVault` | Elysium 99901 | `0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903` | [`DecayVault.sol`](contracts/src/DecayVault.sol) |
| `DecayLens` | Elysium 99901 | `0x32bea2c906554518c86583901812cfac72b6e9cf` | [`DecayLens.sol`](contracts/src/DecayLens.sol) |
| `$DECAY` | Elysium 99901 | `0xe0dd37c58bcc44ea9d61ce4428de8caec06615ba` | [Elysium explorer](https://elysium.kinetiq.xyz/explorer/address/0xe0dd37c58bcc44ea9d61ce4428de8caec06615ba) · [Link transaction](https://elysium.kinetiq.xyz/explorer/tx/0x5eedb55849dff1dcb77f9e058a839cc6939a4611bdfa0a374d6c6a49318af81e) |

Official Uniswap v4 DECAY/HYPE pool on Elysium is `0xc54aff1266fab9452b665919fff8230b8eca8632bb82d2dd91b1ec84a08aab7b`. Check the token address and pool ID before trading. [Verify the deployment](SECURITY.md).

Deployed in HyperEVM block `52928621` and Elysium block `16388467`. The contracts also talk to addresses that are already there:

| Address | Chain | Used for |
|---|---|---|
| `0x0000000000000000000000000000000000000807` | HyperEVM 999 | Hyperliquid's oracle price precompile, read by `RelayOracle` |
| `0xce59f8b65ad41c9dae4c07a0571a39824bd92cff` | HyperEVM 999 | The canonical inbox that opens retryable tickets to Elysium |
| `0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65` | Elysium 99901 | USDC, the deposit token |
| `0x000000000000000000000000000000000000006E` | Elysium 99901 | `ArbRetryableTx`, where a ticket that did not execute is redeemed |

`RelayOracle` reads the oracle and sends each price to the vault. `DecayVault` holds the deposits, the registered $DECAY and the bonds; it stores the stamps, matches the two sides, settles, voids and pays. `DecayLens` only reads: [`epochView`](contracts/src/DecayLens.sol#L56-L81) and [`userView`](contracts/src/DecayLens.sol#L83-L107) gather what a page or an agent needs about one epoch or one position into one call. [`DecayMath`](contracts/src/libraries/DecayMath.sol) is the rule and [`Matching`](contracts/src/libraries/Matching.sol) the matched size and the SLOT-30 priority. The three contracts have fixed code.

## The rule

Eight stamps $S_0 \dots S_7$, one per 00:00 UTC, on one market at leverage $L \in \{2, 3, 5\}$:

$$r_k = \frac{S_k}{S_{k-1}} - 1 \qquad R_{\text{lin}} = L\left(\frac{S_7}{S_0} - 1\right) \qquad R_{\text{comp}} = \prod_{k=1}^{7} \max(1 + L r_k,\ 0.05) - 1$$

$$D = R_{\text{lin}} - R_{\text{comp}} \qquad w_{\text{decay}} = \text{clamp}\left(0.5 + \frac{D}{0.10},\ 0,\ 1\right)$$

With $M = \min(V_{\text{DECAY}}, V_{\text{TREND}})$ matched on each side, DECAY receives $2M \cdot w_{\text{decay}}$ and TREND receives $2M \cdot (1 - w_{\text{decay}})$. At $|D| \ge 5$ percentage points one side takes the whole pool.

[`DecayMath.weight`](contracts/src/libraries/DecayMath.sol#L13-L36) computes it in 18-decimal fixed point:

```solidity
int256 comp = WAD;
int256 l = int256(uint256(leverage));
for (uint256 k = 1; k < p.length; ++k) {
    if (p[k] == 0) revert MissingPrice();
    int256 previous = int256(uint256(p[k - 1]));
    int256 current = int256(uint256(p[k]));
    int256 factor = (previous + l * (current - previous)) * WAD / previous;
    if (factor < FLOOR) factor = FLOOR;
    comp = comp * factor / WAD;
    if (comp > COMP_CAP) comp = COMP_CAP;
}

int256 first = int256(uint256(p[0]));
int256 rLin = l * (int256(uint256(p[7])) - first) * WAD / first;
int256 w = WAD / 2 + 10 * (rLin - (comp - WAD));
```

- Each day's factor is floored at `FLOOR` (0.05), and the running product is capped at `COMP_CAP` (1e30) after every step, so it cannot overflow.
- The weight is clamped to 0…1 and a payout is `matched × 2 × weight` ([`payout`](contracts/src/libraries/DecayMath.sol#L38-L40)).
- The full rule book, DCY-1, is the [Docs](https://pathdecay.org/#docs) page of the site, with a worked example and every recorded week plotted. The method's limits are in its clause 10.

## The stamp

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/fig1-stamp-dark.svg">
    <img src=".github/readme/fig1-stamp-light.svg" width="880" alt="FIG. 1. One stamp, one index, one UTC day, as a timing diagram with four rows: the HyperCore oracle at 0x0807, RelayOracle on HyperEVM, DecayVault on Elysium, and anyone. The axis marks 00:00, 00:10 and 02:00 UTC; the 10-minute WINDOW from 00:00 is drawn wide and the rest compressed. The first stamp() call inside the window reads the oracle once and stores recordedPx[index][day]; later sends that day reuse the stored price, and sends after 02:00 revert with StampDeadlinePassed. Each send opens a retryable ticket to Elysium. DecayVault stores the first price to arrive as dailyPx[index][day]; another value for the same day reverts with InvalidStamp, and anything arriving after 02:00 reverts with StampDeadlinePassed. If a day stays empty past 02:00, anyone calls voidEpoch(epochId, k), the epoch becomes VOIDED and every deposit is refundable with claimRefund.">
  </picture>
</p>

<sub>FIG. 1. One stamp, from `RelayOracle.sol` and `DecayVault.sol`. A diagram of the rules: the spacing is not to scale.</sub>

[`stamp`](contracts/src/RelayOracle.sol#L43-L48) and [`stampBatch`](contracts/src/RelayOracle.sol#L50-L65) on HyperEVM decide the day and the price ([`L73-L87`](contracts/src/RelayOracle.sol#L73-L87)):

```solidity
function _stampDay() private view returns (uint256 day) {
    // forge-lint: disable-next-line(block-timestamp)
    if (block.timestamp % 1 days >= ABORT) revert StampDeadlinePassed();
    return block.timestamp / 1 days;
}

function _record(uint32 index, uint256 day) private returns (uint64 px, bool initialized) {
    px = recordedPx[index][day];
    if (px != 0) return (px, false);
    // forge-lint: disable-next-line(block-timestamp)
    if (block.timestamp % 1 days >= WINDOW) revert StampWindowClosed();
    px = _price(index);
    recordedPx[index][day] = px;
    return (px, true);
}
```

- `WINDOW` is 10 minutes and `ABORT` 2 hours ([`L8-L9`](contracts/src/RelayOracle.sol#L8-L9)). The first send of an index between 00:00 and 00:10 UTC reads `0x0807` and keeps that price for the day; every later send repeats it, until 02:00.
- [`_price`](contracts/src/RelayOracle.sol#L89-L102) takes what the precompile returns and only checks that it is a nonzero 64-bit word.
- [`_send`](contracts/src/RelayOracle.sol#L104-L114) accepts a sender that is an account with no code sending for itself, passes the whole `msg.value` to the inbox as one retryable ticket, and names the sender for refunds.
- On Elysium, [`_record`](contracts/src/DecayVault.sol#L203-L210) stores the first price of an index and day as `dailyPx[index][day]` if it arrives by 02:00. A second value reverts with `InvalidStamp()`, and a batch is stored whole or not at all. Only `RelayOracle`'s L1 alias can call it ([`onlyRelayAlias`](contracts/src/DecayVault.sol#L164-L167)).
- An epoch reads `dailyPx` for its eight days, `day0` to `day0 + 7`. If a day is still empty two hours after its midnight, anyone can call [`voidEpoch`](contracts/src/DecayVault.sol#L371-L380), and every position can take back its deposits with [`claimRefund`](contracts/src/DecayVault.sol#L393-L401).

## A week

- **Loading.** [`deposit(epochId, side, amount, priority)`](contracts/src/DecayVault.sol#L294-L320) takes USDC on either side until the epoch's `t0`, at least 1 USDC (`MIN_DEPOSIT`). Each week starts at [`nextT0`](contracts/src/DecayVault.sol#L218-L222): the next `epochOffset` boundary at least an hour away.
- **Matching.** The smaller side sets $M$. From `t0`, [`claimExcess`](contracts/src/DecayVault.sol#L344-L354) returns whatever did not match.
- **SLOT-30.** A wallet that has registered at least `slotThreshold` $DECAY with [`registerSlot`](contracts/src/DecayVault.sol#L273-L278) can deposit as priority, or move a deposit there with [`upgradeToPriority`](contracts/src/DecayVault.sol#L322-L332). Priority fills first, up to 30% of $M$ ([`Matching.sol` L13](contracts/src/libraries/Matching.sol#L13)), and a priority deposit keeps the slot locked until that epoch's `t0` ([`_lockFor`](contracts/src/DecayVault.sol#L289-L292)). The rest fills pro rata.
- **Settling.** Once all eight stamps are stored and $M$ is above zero, anyone can call [`settle`](contracts/src/DecayVault.sol#L356-L369); [`claimPayout`](contracts/src/DecayVault.sol#L382-L391) then pays each side its share.
- **New markets.** [`createMarket(index, leverage, permanent)`](contracts/src/DecayVault.sol#L234-L244) opens any index that has been verified, by a stamp or by [`verifyIndex`](contracts/src/RelayOracle.sol#L67-L71) on HyperEVM, at 2×, 3× or 5×, for `marketBond` $DECAY. A one-run market's bond goes back to its opener through [`claimBond`](contracts/src/DecayVault.sol#L403-L413) once the epoch is settled, voided, or left unmatched after `t0`. A permanent listing sends the bond to `0x…dEaD` at once, and anyone opens each next week with [`openNextEpoch`](contracts/src/DecayVault.sol#L246-L249).

## Who moves what

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/fig2-funds-dark.svg">
    <img src=".github/readme/fig2-funds-light.svg" width="880" alt="FIG. 2. Who can move what in DecayVault on Elysium. On the left, wallets that put tokens in and take only their own out: a depositor deposits USDC and upgrades to priority, and claims excess, payout or refund, always paid to msg.sender; a $DECAY holder registers a SLOT-30 slot and unlocks it, and a priority deposit locks the slot until that epoch starts; a market opener posts the bond with createMarket and, for a one-run market, gets it back with claimBond after the epoch is settled, voided or left unmatched. In the vault: USDC per epoch on the DECAY and TREND sides, with the matched size M the smaller side and priority filling first up to 30% of M; $DECAY slots; $DECAY bonds of one-run epochs; and the settings fixed at deployment. On the right: RelayOracle, through its L1 alias, is the only caller of recordStep, recordStepBatch and markIndexVerified; anyone can call openNextEpoch, settle, voidEpoch and claimBond, and none of them pays the caller; a permanent listing sends marketBond $DECAY to the burn address 0x…dEaD at once. DecayLens only reads. There is no owner, admin role, pause or upgrade path.">
  </picture>
</p>

<sub>FIG. 2. From the access checks and token transfers in `DecayVault.sol` and `RelayOracle.sol`: thick arrows move tokens, thin arrows call, the dashed arrow reads.</sub>

- **Depositors**: `deposit`, `upgradeToPriority`, `claimExcess`, `claimPayout` and `claimRefund`, each on their own position. USDC leaves the vault only to the position's owner.
- **$DECAY holders**: `registerSlot`, and `unlockSlot` once the slot's unlock time has passed.
- **Market openers**: `createMarket`. A one-run bond is paid back to its opener, whoever calls `claimBond`.
- **`RelayOracle`**, through its L1 alias on Elysium: `recordStep`, `recordStepBatch` and `markIndexVerified`. These three accept only that alias, and they move no funds.
- **Anyone**: `openNextEpoch`, `settle`, `voidEpoch` and `claimBond`. None of them pays the caller.
- **The house address**: a depositor like any other. When it has deposited on both sides of an epoch, the epoch carries the `HOUSE-SEEDED` label ([`L313-L316`](contracts/src/DecayVault.sol#L313-L316)). It has no other role.

None of the three contracts has an owner, an admin role, a pause switch or an upgrade path. The vault fixes these settings at deployment ([`L129-L162`](contracts/src/DecayVault.sol#L129-L162)): the USDC address, the relay, the house address, the SLOT-30 threshold, the market bond and the epoch start offset. Only the vault deployer can link $DECAY with [`setDecayToken`](contracts/src/DecayVault.sol#L224-L232). Once set, the address is permanent. Every token transfer checks both balances before and after ([`L440-L457`](contracts/src/DecayVault.sol#L440-L457)).

## Requirements

- Python 3.10 or newer, standard library only (tested with 3.14)
- `curl`, which the relay and `mcp.server` use for every RPC call
- [Foundry](https://getfoundry.sh) for `forge` and `cast`; the relay and `mcp.server` call `cast` for selectors and hashes, and the relayer signs with `cast wallet`
- A Unix-like system for `relay.relayer`, which locks its journal with `fcntl`

Run the commands below from the repository root unless a step says otherwise.

## Run a backup relayer

Anyone can send the daily stamps. The vault keeps whichever valid stamp arrives first, so a second relayer only adds coverage. Set the deployed addresses:

```sh
export DECAY_VAULT=0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903 DECAY_LENS=0x32bea2c906554518c86583901812cfac72b6e9cf DECAY_RELAY=0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903
```

Price what today's stamps would cost, without sending anything. `plan` reads the public endpoints unless `HYPEREVM_RPC_URL` and `ELYSIUM_RPC_URL` name others:

```sh
python3 -m relay.relayer plan --from <your address>
```

Run the loop. `run` reads and sends only through HTTP endpoints on `127.0.0.1` with a port, such as your own HyperEVM and Elysium nodes, and refuses to start otherwise. It sends the stamp in the first minutes after 00:00 UTC, replays the recorded price if a ticket fails before 02:00, redeems tickets that did not execute, and settles or voids epochs when they are due. With `--open-next`, it also opens the next epoch for permanent markets. The sending account needs HYPE on HyperEVM for the tickets and on Elysium for redeem, settle, void and any enabled openings.

```sh
export HYPEREVM_RPC_URL=http://127.0.0.1:<port> ELYSIUM_RPC_URL=http://127.0.0.1:<port>
python3 -m relay.relayer run --from <your address> --keystore <keystore file> --password-file <password file>
```

```text
$ python3 -m relay.relayer run --help
usage: python3 -m relay.relayer run [-h] --from SENDER [--state STATE]
                                    [--once] [--open-next] (--impersonate |
                                    --keystore KEYSTORE)
                                    [--password-file PASSWORD_FILE]
                                    [--start START]
                                    [--confirmation CONFIRMATION]
                                    [--cutoff CUTOFF]
                                    [--l2-gas-cap L2_GAS_CAP]
                                    [--first-retry FIRST_RETRY]
                                    [--open-margin OPEN_MARGIN] [--poll POLL]

options:
  -h, --help            show this help message and exit
  --from SENDER         the sending account
  --state STATE         journal of nonces and tickets kept across restarts
  --once                do one pass and exit
  --open-next           open the next epoch for permanent markets
  --impersonate         let the RPC sign as --from (local forks)
  --keystore KEYSTORE   encrypted keystore of the sending account
  --password-file PASSWORD_FILE
                        file holding the keystore password
  --start START         seconds after 00:00 UTC before the first send
  --confirmation CONFIRMATION
                        seconds to wait on a ticket before retrying or
                        redeeming it
  --cutoff CUTOFF       seconds after 00:00 UTC after which no new send starts
  --l2-gas-cap L2_GAS_CAP
                        largest Elysium gas limit a ticket may use
  --first-retry FIRST_RETRY
                        seconds between attempts to record the first price
  --open-margin OPEN_MARGIN
                        extra seconds required before the one-hour epoch
                        opening cutoff
  --poll POLL           seconds between passes
```

The relay reads over IPv4 and sends a User-Agent header to Elysium's public RPC, which refuses requests without one.

## Agent tools

`mcp.server` speaks MCP as newline-delimited JSON-RPC on stdio. The tools read HyperEVM, Elysium, a saved snapshot or Hyperliquid's public info API, or build an unsigned transaction for a wallet you control to sign. No tool takes a key, signs or sends.

| Tool | Input | Returns |
|---|---|---|
| `oracle_prices` | `indices`: 1 to 256 oracle indexes | The raw word of each, read from `0x0807` at one HyperEVM block, with its name and `szDecimals` from Hyperliquid's public info API and the price they give |
| `markets` | | Every market: index, leverage, permanent listing and latest epoch |
| `epoch` | `epochId` | Phase, the eight stamps, side totals, matched size, split and house label, from `DecayLens` |
| `position` | `epochId`, `user`, `side` (0 DECAY, 1 TREND) | Deposits, matched and excess amounts, and what the position can claim now |
| `slot` | `user` | Registered $DECAY and when it unlocks |
| `history` | `market`: one of the ten listed names | Weekly 00:00 UTC price paths from the snapshot, or from Hyperliquid candles, with the source |
| `relay_plan` | `sender`, needed once the contracts are deployed; `indices`, optional | The indexes due now, Elysium gas limit, fee and the HYPE to send. Nothing is sent |
| `build_tx` | `action`, `params` | `chainId`, `to`, `data`, `value` for one of 16 actions, from `approve` and `deposit` to `stampBatch` and `verifyIndex` |

Install from the repository root with Python 3.11 or newer. Keep `curl` and Foundry's `cast` on `PATH` for chain reads. Set `DECAY_VAULT=0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903`, `DECAY_LENS=0x32bea2c906554518c86583901812cfac72b6e9cf`, and `DECAY_RELAY=0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903` in your MCP client's environment to enable the deployed contract tools.

```sh
pip install .
decay-mcp
```

When the three contract addresses are unset, the deployed contract tools answer `{"status": "not deployed"}`. To run directly from source, configure a stdio client such as Claude Code or Claude Desktop with:

```json
{
  "mcpServers": {
    "decay": {
      "command": "python3",
      "args": ["-m", "mcp.server"],
      "env": {
        "PYTHONPATH": "<path to this repository>",
        "DECAY_VAULT": "0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903",
        "DECAY_LENS": "0x32bea2c906554518c86583901812cfac72b6e9cf",
        "DECAY_RELAY": "0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903"
      }
    }
  }
}
```

`--snapshot <file>` points `history` at a snapshot written by `python3 -m relay.indexer --out <file>`; without one it reads Hyperliquid candles. `HYPEREVM_RPC_URL` and `ELYSIUM_RPC_URL` replace the public endpoints. A read of three oracle indexes, run on 2026-12-01 against HyperEVM:

```text
→ {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"oracle_prices","arguments":{"indices":[10002,159,0]}}}
← {"source": "HyperEVM 0x0807", "block": 52752600, "timestamp": "2026-12-01T17:07:53Z", "prices": [
     {"index": 10002, "name": "xyz:NVDA", "raw": "156900", "szDecimals": 3, "price": 156.9},
     {"index": 159, "name": "HYPE", "raw": "686505", "szDecimals": 2, "price": 68.6505},
     {"index": 0, "name": "BTC", "raw": "607702", "szDecimals": 5, "price": 60770.2}]}
```

## Tests

Contract tests, without network access:

```sh
cd contracts
forge test --no-match-path test/Forks.t.sol
```

The invariant suite runs 10,000 random sequences and takes several minutes. A run on 2026-12-01 ended:

```text
Ran 4 test suites in 484.74s (517.70s CPU time): 18 tests passed, 0 failed, 0 skipped (18 total tests)
```

The fork tests deploy the contracts on copies of HyperEVM and Elysium at fixed blocks and run a stamp through the real canonical inbox. They only read from the RPCs you give them:

```sh
cd contracts
DECAY_FORK_HYPEREVM_RPC=<HyperEVM RPC> DECAY_FORK_HYPEREVM_BLOCK=<block> \
DECAY_FORK_ELYSIUM_RPC=<Elysium RPC> DECAY_FORK_ELYSIUM_BLOCK=<block> \
forge test --match-path test/Forks.t.sol
```

Relay and MCP tests:

```text
$ python3 -m unittest relay.tests.test_network mcp.tests.test_stdio -v
test_http_ipv4_and_headers (relay.tests.test_network.NetworkTests.test_http_ipv4_and_headers) ... ok
test_rejects_nonloopback_before_http (relay.tests.test_network.NetworkTests.test_rejects_nonloopback_before_http) ... ok
test_initialize_list_and_invalid_input (mcp.tests.test_stdio.ProtocolTests.test_initialize_list_and_invalid_input) ... ok

----------------------------------------------------------------------
Ran 3 tests in 0.708s

OK
```

## Verify the bytes

Build with `forge build --ast`. The verification reads the creation transaction and the runtime code with `cast` over public RPC. It compares the full creation input with the local initcode followed by the constructor bytes, then fills every immutable reference from the constructor values and the creation transaction sender, which supplies the vault’s `tokenSetter`. It compares every runtime byte and reports the current `decayToken` from storage. A mismatch exits with status 1.

| Contract | Creation transaction | ABI-encoded constructor |
|---|---|---|
| `RelayOracle` | `0x603645aa8ac243210be60842820f887716189cadb4b8a1cf631119013cea1cfa` | `0x000000000000000000000000ce59f8b65ad41c9dae4c07a0571a39824bd92cff0000000000000000000000008ba1ab5c86aa160d24e2bd9400a001c6b6700903` |
| `DecayVault` | `0x81ef46aeda01f1a2d01aefe0bf0fd73856d3db0acb2b104cc9cb21488a72abd0` | `0x000000000000000000000000b47c4c8f73f009cc0c0d3f92b388d13e293f0b6500000000000000000000000000000000000000000000000000000000000000000000000000000000000000008ba1ab5c86aa160d24e2bd9400a001c6b67009030000000000000000000000009336e055c015d4d84b6fd40ee4130924f5ac332000000000000000000000000000000000000000000000d3c21bcecceda10000000000000000000000000000000000000000000000000422ca8b0a00a425000000000000000000000000000000000000000000000000000000000000000005460000000000000000000000000000000000000000000000000000000000000001200000000000000000000000000000000000000000000000000000000000000280000000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000005000000000000000000000000000000000000000000000000000000000000009f00000000000000000000000000000000000000000000000000000000000027110000000000000000000000000000000000000000000000000000000000002712000000000000000000000000000000000000000000000000000000000000271300000000000000000000000000000000000000000000000000000000000027210000000000000000000000000000000000000000000000000000000000002744000000000000000000000000000000000000000000000000000000000000279a000000000000000000000000000000000000000000000000000000000000000300000000000000000000000000000000000000000000000000000000000027120000000000000000000000000000000000000000000000000000000000000003000000000000000000000000000000000000000000000000000000000000009f000000000000000000000000000000000000000000000000000000000000000300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003` |
| `DecayLens` | `0x8382c91994d02c1dbd5490469f8f1ae96d78f06783cca69d5176ef6f03405677` | `0x0000000000000000000000008ba1ab5c86aa160d24e2bd9400a001c6b6700903` |

```sh
cd contracts
forge build --ast
python3 script/verify_bytes.py RelayOracle 0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903 0x603645aa8ac243210be60842820f887716189cadb4b8a1cf631119013cea1cfa 0x000000000000000000000000ce59f8b65ad41c9dae4c07a0571a39824bd92cff0000000000000000000000008ba1ab5c86aa160d24e2bd9400a001c6b6700903 --rpc-url https://rpc.hyperliquid.xyz/evm
python3 script/verify_bytes.py DecayVault 0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903 0x81ef46aeda01f1a2d01aefe0bf0fd73856d3db0acb2b104cc9cb21488a72abd0 0x000000000000000000000000b47c4c8f73f009cc0c0d3f92b388d13e293f0b6500000000000000000000000000000000000000000000000000000000000000000000000000000000000000008ba1ab5c86aa160d24e2bd9400a001c6b67009030000000000000000000000009336e055c015d4d84b6fd40ee4130924f5ac332000000000000000000000000000000000000000000000d3c21bcecceda10000000000000000000000000000000000000000000000000422ca8b0a00a425000000000000000000000000000000000000000000000000000000000000000005460000000000000000000000000000000000000000000000000000000000000001200000000000000000000000000000000000000000000000000000000000000280000000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000005000000000000000000000000000000000000000000000000000000000000009f00000000000000000000000000000000000000000000000000000000000027110000000000000000000000000000000000000000000000000000000000002712000000000000000000000000000000000000000000000000000000000000271300000000000000000000000000000000000000000000000000000000000027210000000000000000000000000000000000000000000000000000000000002744000000000000000000000000000000000000000000000000000000000000279a000000000000000000000000000000000000000000000000000000000000000300000000000000000000000000000000000000000000000000000000000027120000000000000000000000000000000000000000000000000000000000000003000000000000000000000000000000000000000000000000000000000000009f000000000000000000000000000000000000000000000000000000000000000300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003 --rpc-url https://rpc.elysium.kinetiq.xyz
python3 script/verify_bytes.py DecayLens 0x32bea2c906554518c86583901812cfac72b6e9cf 0x8382c91994d02c1dbd5490469f8f1ae96d78f06783cca69d5176ef6f03405677 0x0000000000000000000000008ba1ab5c86aa160d24e2bd9400a001c6b6700903 --rpc-url https://rpc.elysium.kinetiq.xyz
```

## What it relies on

| You rely on | For |
|---|---|
| Hyperliquid's oracle at `0x0807` | The price in every stamp. `RelayOracle` stores what the precompile returns. How trade[XYZ] prices its markets while their reference market is closed is in clause 10 of DCY-1. |
| The HyperEVM inbox and Elysium's retryable tickets | Carrying each stamp to the vault. A ticket that did not execute can be redeemed on Elysium; the vault takes it only until 02:00 UTC. |
| HyperEVM and Elysium block time | The 00:00 to 00:10 window and the 02:00 deadline, `t0`, and when an epoch can be voided |
| Someone sending the stamp | Any account can. If no stamp of a day arrives by 02:00, the epoch can be voided and every position takes its deposits back. |
| USDC and $DECAY on Elysium | Deposits, payouts, slots and bonds. Each transfer checks both balances. |
| The house address | Seeding both sides of an epoch and the `HOUSE-SEEDED` label that marks it. It has no other role. |

## License

MIT
