"""Serve the decay MCP tools over stdio as newline-delimited JSON-RPC.

The tools read HyperEVM, Elysium, a saved snapshot or Hyperliquid's public info API, or build an unsigned transaction.
None of them signs or sends.
"""

import argparse
import json
import sys

from relay.config import Contracts, networks
from relay.plan import Simulation
from .tools import Tools, catalog

VERSION = "2025-11-25"
SUPPORTED = {VERSION, "2025-06-18", "2025-03-26", "2024-11-05"}


class Server:
    def __init__(self, tools):
        self.tools = tools
        self.negotiated = False
        self.ready = False

    def request(self, msg):
        req_id = msg.get("id") if isinstance(msg, dict) else None

        def error(code, message):
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}

        if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
            return error(-32600, "Invalid Request")
        method = msg["method"]
        params = msg.get("params", {})
        if "id" not in msg:
            if method == "notifications/initialized" and self.negotiated:
                self.ready = True
            return None
        if not isinstance(params, dict):
            return error(-32602, "Invalid params")
        if method == "initialize":
            if self.negotiated or not isinstance(params.get("protocolVersion"), str):
                return error(-32602, "Invalid initialization")
            version = params["protocolVersion"]
            self.negotiated = True
            result = {"protocolVersion": version if version in SUPPORTED else VERSION,
                      "serverInfo": {"name": "decay", "version": "1.0.0"}, "capabilities": {"tools": {}}}
        elif method == "ping":
            result = {}
        elif not self.ready:
            return error(-32002, "Server has not been initialized")
        elif method == "tools/list":
            result = {"tools": catalog()}
        elif method == "tools/call":
            if not isinstance(params.get("name"), str):
                return error(-32602, "Invalid tool call")
            try:
                value = self.tools.call(params["name"], params.get("arguments", {}))
                result = {"content": [{"type": "text", "text": json.dumps(value, allow_nan=False)}],
                          "structuredContent": value, "isError": False}
            except (ValueError, KeyError, RuntimeError, OSError) as exc:
                result = {"content": [{"type": "text", "text": str(exc)}], "isError": True}
        else:
            return error(-32601, "Method not found")
        return {"jsonrpc": "2.0", "id": req_id, "result": result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", default=".runtime/decay/snapshot.json", help="snapshot file the history tool reads first")
    parser.add_argument("--simulation", help="simulation file that stands in for contracts that are not deployed")
    args = parser.parse_args()
    sim = Simulation.load(args.simulation) if args.simulation else None
    server = Server(Tools(*networks(), Contracts.from_env(), snapshot=args.snapshot, simulation=sim))
    for line in sys.stdin:
        try:
            request = json.loads(line)
        except ValueError:
            result = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        else:
            result = server.request(request)
        if result is not None:
            print(json.dumps(result, allow_nan=False), flush=True)


if __name__ == "__main__":
    main()
