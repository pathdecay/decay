#!/usr/bin/env python3
"""Deploy the linked contracts on two local Anvil nodes using impersonation."""

import argparse
import json
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "script/deployment.json"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class LocalAnvil:
    def __init__(self, url, chain_id):
        parsed = urlsplit(url)
        if (parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or parsed.port is None
                or parsed.username or parsed.password or parsed.path not in ("", "/")
                or parsed.query or parsed.fragment):
            raise ValueError("Anvil URL must be an IPv4 loopback endpoint")
        self.url = url
        self.opener = build_opener(ProxyHandler({}), NoRedirect())
        if not self.rpc("web3_clientVersion").lower().startswith("anvil/"):
            raise ValueError("Endpoint is not an Anvil node")
        if int(self.rpc("eth_chainId"), 16) != chain_id:
            raise ValueError(f"Expected chain {chain_id}")

    def rpc(self, method, *params):
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        with self.opener.open(Request(self.url, body, {"Content-Type": "application/json"}), timeout=30) as reply:
            result = json.load(reply)
        if "error" in result:
            raise RuntimeError(f"{method}: {result['error']}")
        return result["result"]

    def nonce(self, address):
        return int(self.rpc("eth_getTransactionCount", address, "pending"), 16)

    def estimate_create(self, sender, init):
        return int(self.rpc("eth_estimateGas", {"from": sender, "data": init}), 16)

    def deploy(self, sender, nonce, predicted, init, gas):
        current = self.nonce(sender)
        if current != nonce or create_address(sender, current) != predicted:
            raise ValueError(f"Deployment nonce changed from {nonce} to {current}")
        tx = {"from": sender, "nonce": hex(nonce), "data": init, "gas": hex(gas)}
        tx_hash = self.rpc("eth_sendTransaction", tx)
        receipt = self.rpc("eth_getTransactionReceipt", tx_hash)
        deadline = time.monotonic() + 10
        while receipt is None and time.monotonic() < deadline:
            time.sleep(0.1)
            receipt = self.rpc("eth_getTransactionReceipt", tx_hash)
        if receipt is None:
            raise RuntimeError(f"Missing deployment receipt: {tx_hash}")
        actual = (receipt["contractAddress"] or "").lower()
        if int(receipt["status"], 16) != 1 or actual != predicted:
            raise RuntimeError(
                f"Deployment failed for {predicted}: {tx_hash}, status {receipt['status']}, "
                f"contract {actual}, gas used {int(receipt['gasUsed'], 16)} of {gas}"
            )
        return {"predicted": predicted, "actual": actual, "nonce": nonce,
                "transaction_hash": tx_hash, "gas_used": int(receipt["gasUsed"], 16)}

    def read_word(self, address, signature):
        data = cast("sig", signature)
        return int(self.rpc("eth_call", {"to": address, "data": data}, "latest"), 16)


def cast(*argv):
    return subprocess.check_output(["cast", *map(str, argv)], text=True).strip()


def create_address(sender, nonce):
    result = cast("compute-address", "--nonce", nonce, sender)
    address = re.search(r"0x[0-9a-fA-F]{40}", result)
    if address is None:
        raise ValueError("CREATE address missing from cast output")
    return address.group(0).lower()


def creation(name, signature, *args):
    artifact = ROOT / "out" / f"{name}.sol" / f"{name}.json"
    code = json.loads(artifact.read_text())["bytecode"]["object"]
    return code + cast("abi-encode", signature, *args).removeprefix("0x")


def deploy(hyper, elysium, deployer, config_path=CONFIG):
    config = json.loads(config_path.read_text())
    e_nonce = elysium.nonce(deployer)
    h_nonce = hyper.nonce(deployer)
    vault_address = create_address(deployer, e_nonce)
    relay_address = create_address(deployer, h_nonce)
    lens_address = create_address(deployer, e_nonce + 1)

    for node in (hyper, elysium):
        node.rpc("anvil_impersonateAccount", deployer)
    indices = "[" + ",".join(map(str, config["initialIndices"])) + "]"
    markets = "[" + ",".join(f"({index},{leverage})" for index, leverage in config["permanentMarkets"]) + "]"
    vault_init = creation(
        "DecayVault", "f(address,address,address,address,uint256,uint256,uint256,uint32[],(uint32,uint8)[])",
        config["usdc"].lower(), config["decayToken"].lower(), relay_address, config["houseAddress"].lower(),
        config["slotThreshold"], config["marketBond"], config["epochOffset"], indices, markets,
    )
    relay_init = creation("RelayOracle", "f(address,address)", config["inbox"], vault_address)
    lens_init = creation("DecayLens", "f(address)", vault_address)

    relay_gas = hyper.estimate_create(deployer, relay_init)
    if relay_gas >= 3_000_000:
        raise ValueError(f"RelayOracle creation gas exceeds the limit: {relay_gas}")
    deployed = {}
    for name, node, nonce, predicted, init, estimate in (
        ("DecayVault", elysium, e_nonce, vault_address, vault_init, None),
        ("RelayOracle", hyper, h_nonce, relay_address, relay_init, relay_gas),
        ("DecayLens", elysium, e_nonce + 1, lens_address, lens_init, None),
    ):
        estimate = estimate if estimate is not None else node.estimate_create(deployer, init)
        deployed[name] = node.deploy(deployer, nonce, predicted, init, estimate * 6 // 5)
        deployed[name]["gas_estimate"] = estimate

    alias_offset = 0x1111000000000000000000000000000000001111
    bindings = (
        (elysium, vault_address, "tokenSetter()", int(deployer, 16)),
        (elysium, vault_address, "relayOracle()", int(relay_address, 16)),
        (elysium, vault_address, "relayAlias()", (int(relay_address, 16) + alias_offset) % (1 << 160)),
        (elysium, vault_address, "usdc()", int(config["usdc"], 16)),
        (elysium, vault_address, "decayToken()", int(config["decayToken"], 16)),
        (elysium, vault_address, "houseAddress()", int(config["houseAddress"], 16)),
        (elysium, vault_address, "slotThreshold()", int(config["slotThreshold"])),
        (elysium, vault_address, "marketBond()", int(config["marketBond"])),
        (elysium, vault_address, "epochOffset()", config["epochOffset"]),
        (hyper, relay_address, "l2Vault()", int(vault_address, 16)),
        (hyper, relay_address, "inbox()", int(config["inbox"], 16)),
        (elysium, lens_address, "vault()", int(vault_address, 16)),
    )
    immutables = {}
    for node, target, signature, expected in bindings:
        value = node.read_word(target, signature)
        if value != expected:
            raise ValueError(f"Immutable mismatch: {signature} at {target}")
        immutables[signature] = hex(value)
    return {"deployer": deployer.lower(), "deployments": deployed, "immutables": immutables}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hyper", required=True)
    parser.add_argument("--elysium", required=True)
    parser.add_argument("--deployer", required=True)
    parser.add_argument("--config", type=Path, default=CONFIG)
    args = parser.parse_args()
    if not re.fullmatch(r"0x[0-9a-fA-F]{40}", args.deployer):
        parser.error("Provide a deployer address")
    hyper = LocalAnvil(args.hyper, 999)
    elysium = LocalAnvil(args.elysium, 99901)
    print(json.dumps(deploy(hyper, elysium, args.deployer, args.config), indent=2))


if __name__ == "__main__":
    main()
