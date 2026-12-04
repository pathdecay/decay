"""Compare a creation transaction and every runtime byte with an independent build."""

import argparse
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
CONSTRUCTOR_WORDS = {
    "RelayOracle": ("inbox", "l2Vault"),
    "DecayVault": ("usdc", "decayToken", "relayOracle", "houseAddress", "slotThreshold", "marketBond", "epochOffset"),
    "DecayLens": ("vault",),
}


def cast(*args):
    result = subprocess.run(["cast", *args], capture_output=True, text=True, check=False)
    if result.returncode:
        raise ValueError(f"cast {args[0]} failed")
    return result.stdout.strip()


def bytes_of(hex_value):
    if not isinstance(hex_value, str) or not hex_value.startswith("0x"):
        raise ValueError("Expected hexadecimal bytes")
    return bytes.fromhex(hex_value[2:])


def runtime(name, artifact, args, sender):
    keys = CONSTRUCTOR_WORDS[name]
    if len(args) < len(keys)*32 or len(args)%32:
        raise ValueError("Constructor encoding has an invalid length")
    vals = {key: args[i*32:(i+1)*32] for i,key in enumerate(keys)}
    if name == "DecayVault":
        vals.pop("decayToken")
        origin = bytes_of(sender)
        if len(origin) != 20:
            raise ValueError("Invalid creation transaction sender")
        vals["tokenSetter"] = origin.rjust(32, b"\x00")
        relay = int.from_bytes(vals["relayOracle"],"big")
        vals["relayAlias"] = ((relay + 0x1111000000000000000000000000000000001111) % (1<<160)).to_bytes(32,"big")
    ast = next(n for n in artifact["ast"]["nodes"] if n.get("nodeType") == "ContractDefinition" and n["name"] == name)
    names = {str(n["id"]): n["name"] for n in ast["nodes"] if n.get("mutability") == "immutable"}
    compiled = artifact["deployedBytecode"]
    refs = compiled["immutableReferences"]
    if refs.keys() != names.keys() or set(names.values()) != vals.keys():
        raise ValueError("Immutable references do not match the constructor values")
    full = bytearray(bytes_of(compiled["object"]))
    occupied = set()
    for key, entries in refs.items():
        if not entries:
            raise ValueError("Unreferenced immutable")
        for ref in entries:
            start, length = ref["start"], ref["length"]
            end = start+length
            slots = set(range(start,end))
            if length != 32 or start < 0 or end > len(full) or slots & occupied:
                raise ValueError("Invalid immutable reference")
            occupied.update(slots)
            full[start:end] = vals[names[key]]
    return bytes(full), len(refs), sum(map(len, refs.values()))


def verify(name, address, tx_hash, constructor, endpoint):
    rpc = ["--rpc-url", endpoint, "--rpc-headers", "User-Agent:decay-byte-verification/1.0"]
    artifact = json.loads((ROOT / "out" / (name+".sol") / (name+".json")).read_bytes())
    suffix = bytes_of(constructor)
    tx = json.loads(cast("tx", tx_hash, "--json", *rpc))
    receipt = json.loads(cast("receipt", tx_hash, "--json", *rpc))
    if (tx.get("to") is not None or int(receipt["status"],16) != 1
            or (receipt.get("contractAddress") or "").lower() != address.lower()):
        raise ValueError("Creation receipt does not identify this contract")
    expected_creation = bytes_of(artifact["bytecode"]["object"]) + suffix
    if bytes_of(tx["input"]) != expected_creation:
        raise ValueError("Creation input differs from the build and approved constructor bytes")
    expected_runtime, immutables, refs = runtime(name,artifact,suffix,tx["from"])
    if bytes_of(cast("code",address,*rpc)) != expected_runtime:
        raise ValueError("Runtime bytecode differs from the build and approved constructor values")
    result = {"contract":name,"creationBytes":len(expected_creation),"runtimeBytes":len(expected_runtime),
              "immutables":immutables,"references":refs}
    if name == "DecayVault":
        result["decayToken"] = cast("call", address, "decayToken()(address)", *rpc)
    return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("contract",choices=CONSTRUCTOR_WORDS)
    parser.add_argument("address")
    parser.add_argument("transaction")
    parser.add_argument("constructor",help="ABI-encoded constructor from the deployment record")
    parser.add_argument("--rpc-url",required=True)
    args=parser.parse_args()
    try:
        print(json.dumps(verify(args.contract,args.address,args.transaction,args.constructor,args.rpc_url)))
    except (ValueError, KeyError, OSError) as exc:
        print(str(exc) if isinstance(exc, ValueError) else "Verification input is incomplete", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
