"""IPv4 JSON transport and a read-only Ethereum RPC client."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import ipaddress
import json
import subprocess
from urllib.parse import urlsplit

USER_AGENT = "decay-relay/1.0"
READ_METHODS = frozenset({
    "eth_chainId", "eth_blockNumber", "eth_getBlockByNumber", "eth_getTransactionByHash",
    "eth_getTransactionReceipt", "eth_getTransactionCount", "eth_getCode", "eth_getBalance",
    "eth_gasPrice", "eth_call", "eth_estimateGas", "eth_getLogs",
})
SEND_METHODS = frozenset({"eth_sendTransaction", "eth_sendRawTransaction"})


class RpcError(RuntimeError):
    def __init__(self, source, method, code, message, data=None):
        super().__init__(f"{source} {method}: {code}: {message}")
        self.code = code
        self.data = data


def loopback(url):
    endpoint = urlsplit(url)
    try:
        host = ipaddress.IPv4Address(endpoint.hostname)
    except ipaddress.AddressValueError:
        return False
    return (host.is_loopback and endpoint.scheme == "http" and endpoint.port is not None
            and not endpoint.username and not endpoint.password and not endpoint.query
            and not endpoint.fragment and endpoint.path in {"", "/"})


def post(url, payload, method, timeout=20):
    endpoint = urlsplit(url)
    if endpoint.scheme not in {"https", "http"} or not endpoint.hostname or endpoint.username or endpoint.password:
        raise ValueError("Invalid HTTP endpoint")
    cmd = ["curl", "-q", "-4", "-fsS", "--max-time", str(timeout), "-A", USER_AGENT,
           "-H", "Content-Type: application/json", "--config", "-"]
    if loopback(url):
        cmd.extend(["--noproxy", "*"])
    # The endpoint and request body are passed through stdin.
    encoded = f"url = {json.dumps(url)}\ndata = {json.dumps(json.dumps(payload, allow_nan=False))}\n"
    result = subprocess.run(cmd, input=encoded, text=True, capture_output=True)
    if result.returncode:
        last = result.stderr.rsplit("error: ", 1)[-1].strip()
        http_status = f" HTTP {last}" if len(last) == 3 and last.isdigit() else ""
        raise RpcError(endpoint.hostname, method, result.returncode, "transport failure" + http_status)
    try:
        return json.loads(result.stdout)
    except ValueError as exc:
        raise RpcError(endpoint.hostname, method, "decode", "invalid JSON response") from exc


@dataclass(frozen=True)
class Head:
    number: int
    timestamp: int
    base_fee: int

    @property
    def tag(self):
        return hex(self.number)


class RPC:
    def __init__(self, url, fallback=""):
        self.url = url
        self.urls = tuple(dict.fromkeys(filter(None, (url, fallback))))

    def _result(self, method, response, url):
        if "error" in response:
            err = response["error"]
            message = str(err.get("message", "RPC error")).replace(url, "<endpoint>")
            raise RpcError(urlsplit(url).hostname, method, err.get("code"), message, err.get("data"))
        return response["result"]

    def read(self, method, *params):
        if method not in READ_METHODS:
            raise ValueError("RPC method is outside the read-only interface")
        for url in self.urls:
            try:
                payload = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
                return self._result(method, post(url, payload, method), url)
            except RpcError as exc:
                if url == self.urls[-1] or exc.code == 3:
                    raise

    def calls(self, requests, block="latest", workers=6):
        with ThreadPoolExecutor(max_workers=workers) as pool:
            return list(pool.map(lambda tx: self.read("eth_call", tx, block), requests))

    def head(self, block="latest"):
        item = self.read("eth_getBlockByNumber", block, False)
        return Head(int(item["number"], 16), int(item["timestamp"], 16), int(item["baseFeePerGas"], 16))

    def call(self, to, data, block="latest", overrides=None, block_overrides=None, **fields):
        args = [{"to": to, "data": data, **fields}, block]
        if overrides is not None or block_overrides is not None:
            args.append(overrides or {})
        if block_overrides is not None:
            args.append(block_overrides)
        return self.read("eth_call", *args)

    def estimate(self, tx, block="latest", overrides=None, block_overrides=None):
        args = [tx, block]
        if overrides is not None or block_overrides is not None:
            args.append(overrides or {})
        if block_overrides is not None:
            args.append(block_overrides)
        return int(self.read("eth_estimateGas", *args), 16)

    def send_local(self, method, item):
        if method not in SEND_METHODS or not loopback(self.url):
            raise ValueError("Transaction submission requires an IPv4 loopback endpoint")
        payload = {"jsonrpc": "2.0", "id": 1, "method": method, "params": [item]}
        return self._result(method, post(self.url, payload, method), self.url)
