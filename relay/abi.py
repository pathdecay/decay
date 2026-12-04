"""ABI words and local selector or Keccak calculation."""

from functools import cache
import re
import subprocess


def cast(*argv):
    process = subprocess.run(["cast", *map(str, argv)], capture_output=True, text=True, check=False)
    if process.returncode:
        raise ValueError(f"Local cast {argv[0]} failed")
    return process.stdout.strip()


def address(value):
    if isinstance(value, int):
        if not 0 <= value < 2**160:
            raise ValueError("Address outside uint160")
        return f"0x{value:040x}"
    if not isinstance(value, str) or not re.fullmatch(r"0x[0-9a-fA-F]{40}", value):
        raise ValueError("Expected an Ethereum address")
    return value.lower()


def uint(value, bits=256):
    if isinstance(value, bool):
        raise ValueError("Expected an unsigned integer")
    if isinstance(value, str) and value.isascii() and value.isdecimal():
        value = int(value)
    if not isinstance(value, int) or not 0 <= value < 2**bits:
        raise ValueError(f"Expected a uint{bits}")
    return value


def word(value):
    if isinstance(value, str) and value.startswith("0x"):
        value = int(value, 16)
    return f"{uint(value):064x}"


def words(data, count=None):
    raw = bytes.fromhex(data.removeprefix("0x"))
    if len(raw) % 32 or (count is not None and len(raw) != count * 32):
        raise ValueError("Invalid ABI word count")
    return [int.from_bytes(raw[i:i + 32], "big") for i in range(0, len(raw), 32)]


def array(values):
    return word(len(values)) + "".join(map(word, values))


@cache
def selector(signature):
    return cast("sig", signature)


@cache
def topic(signature):
    return cast("keccak", signature)


def calldata(signature, *values):
    return selector(signature) + "".join(map(word, values))


def alias(relay):
    return address((int(relay, 16) + 0x1111000000000000000000000000000000001111) % (1 << 160))
