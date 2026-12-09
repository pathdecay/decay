# Security

RelayOracle, DecayVault, and DecayLens are deployed directly. The three contracts have no owner, admin role, pause switch, proxy, upgrade function, `delegatecall`, or `selfdestruct`. DecayVault's deployer had one permission to link the token through `setDecayToken`. After the link, the function always reverts for that deployer.

## Deployed contracts

| Contract | Chain | Address | Deployment block | Source |
|---|---|---|---:|---|
| `RelayOracle` | HyperEVM 999 | `0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903` | 52928621 | [Sourcify](https://repo.sourcify.dev/999/0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903) |
| `DecayVault` | Elysium 99901 | `0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903` | 16388467 | [Sourcify](https://repo.sourcify.dev/99901/0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903), [Elysium Explorer](https://elysium.kinetiq.xyz/explorer/address/0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903?tab=contract) |
| `DecayLens` | Elysium 99901 | `0x32bea2c906554518c86583901812cfac72b6e9cf` | 16388589 | [Sourcify](https://repo.sourcify.dev/99901/0x32bea2c906554518c86583901812cfac72b6e9cf), [Elysium Explorer](https://elysium.kinetiq.xyz/explorer/address/0x32bea2c906554518c86583901812cfac72b6e9cf?tab=contract) |

Sourcify API v2 reports `exact_match` for creation and runtime bytecode on all three contracts. Elysium Explorer also displays the source for DecayVault and DecayLens. The [byte checks](#check-deployment-bytes) below verify the deployments against a local build.

## Official asset

| Asset on Elysium 99901 | Identifier |
|---|---|
| `$DECAY` token | `0xe0dd37c58bcc44ea9d61ce4428de8caec06615ba` |
| Uniswap v4 DECAY/HYPE pool ID | `0xc54aff1266fab9452b665919fff8230b8eca8632bb82d2dd91b1ec84a08aab7b` |

Confirm the chain ID and full token address before using a pool. Verify the pool by its full ID. The vault's `decayToken()` getter is the on-chain source for the linked token address.

## Check the live vault and proxy slots

Run this in Bash with Foundry and Python 3 available. The contract checks use read-only RPC calls.

```bash
set -euo pipefail
hyper=https://rpc.hyperliquid.xyz/evm
elysium=https://rpc.elysium.kinetiq.xyz
relay=0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903
vault=0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903
lens=0x32bea2c906554518c86583901812cfac72b6e9cf
token=0xe0dd37c58bcc44ea9d61ce4428de8caec06615ba
header=User-Agent:decay-verify/1.0
vault_read=(cast call --rpc-url "$elysium" --rpc-headers "$header" "$vault")

linked=$("${vault_read[@]}" 'decayToken()(address)')
test "${linked,,}" = "$token"
test "$(cast to-dec "$("${vault_read[@]}" 'slotThreshold()')")" = 1000000000000000000000000
test "$(cast to-dec "$("${vault_read[@]}" 'marketBond()')")" = 5000000000000000000000000
test "$(cast to-dec "$("${vault_read[@]}" 'epochOffset()')")" = 345600

setter=$("${vault_read[@]}" 'tokenSetter()(address)')
if repeat=$("${vault_read[@]}" --from "$setter" 'setDecayToken(address)' "$token" 2>&1); then
  echo 'Expected TokenAlreadySet()' >&2
  exit 1
fi
grep -F "$(cast sig 'TokenAlreadySet()')" <<<"$repeat"

zero="0x$(printf '%064x' 0)"
for kind in implementation admin beacon; do
  hash=$(cast keccak "eip1967.proxy.$kind")
  slot=$(python3 -c 'import sys; print(f"0x{int(sys.argv[1], 16) - 1:064x}")' "$hash")
  test "$(cast storage "$relay" "$slot" --rpc-url "$hyper" --rpc-headers "$header")" = "$zero"
  for contract in "$vault" "$lens"; do
    test "$(cast storage "$contract" "$slot" --rpc-url "$elysium" --rpc-headers "$header")" = "$zero"
  done
  printf '%s slot is zero on all three contracts\n' "$kind"
done
```

The expected threshold is 1,000,000 DECAY, the bond is 5,000,000 DECAY, and the epoch offset is 345,600 seconds. The `setDecayToken` simulation uses `tokenSetter()` as the caller to reach the one-time link check. It requires no key.

## Check deployment bytes

From the repository root, run this Bash block with Foundry, Python 3, `curl`, and `jq`. It reads the creation transaction hash and constructor bytes from Sourcify, then compares the local build against the full on-chain creation input and runtime bytecode.

```bash
set -euo pipefail
cd contracts
forge build --ast

check_bytes() {
  local name=$1 chain=$2 address=$3 rpc=$4 record tx args
  record=$(curl --ipv4 --fail --silent --show-error --user-agent decay-verify/1.0 \
    "https://sourcify.dev/server/v2/contract/$chain/$address?fields=deployment.transactionHash,creationBytecode.transformationValues")
  jq -e '.creationMatch == "exact_match" and .runtimeMatch == "exact_match"' <<<"$record"
  tx=$(jq -er '.deployment.transactionHash' <<<"$record")
  args=$(jq -er '.creationBytecode.transformationValues.constructorArguments // "0x"' <<<"$record")
  python3 script/verify_bytes.py "$name" "$address" "$tx" "$args" --rpc-url "$rpc"
}

check_bytes RelayOracle 999 0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903 https://rpc.hyperliquid.xyz/evm
check_bytes DecayVault 99901 0x8ba1ab5c86aa160d24e2bd9400a001c6b6700903 https://rpc.elysium.kinetiq.xyz
check_bytes DecayLens 99901 0x32bea2c906554518c86583901812cfac72b6e9cf https://rpc.elysium.kinetiq.xyz
```

## Run the tests and report a vulnerability

Run the local Foundry unit, fuzz, and invariant suite from the repository root:

```sh
forge test --root contracts --no-match-path test/Forks.t.sol
```

The security design uses a small immutable Solidity 0.8.30 codebase, public tests, and fail-closed settlement. If a required stamp is still missing at the cutoff, the epoch enters `VOIDED` through `voidEpoch`. Each position can then recover its USDC deposit through `claimRefund`, accounting for any excess already withdrawn. The contracts depend on both chains, timely stamp delivery, and the tokens they hold.

Report vulnerabilities privately to [contact@pathdecay.org](mailto:contact@pathdecay.org). Include the chain, affected contract, and steps to reproduce the issue without exposing keys or user data.
