import json
import subprocess
import sys
import unittest


class ProtocolTests(unittest.TestCase):
    def test_initialize_list_and_invalid_input(self):
        def message(method, identifier, **params):
            return {"jsonrpc": "2.0", "id": identifier, "method": method, "params": params}

        inputs = [
            message("initialize", 1, protocolVersion="2025-11-25", capabilities={},
                    clientInfo={"name": "test", "version": "1"}),
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            message("tools/list", 2),
            message("tools/call", 3, name="markets", arguments={}),
            message("tools/call", 4, name="build_tx", arguments={
                "action": "registerSlot", "params": {"amount": 1, "sign": True},
            }),
            message("eth_sendTransaction", 5),
        ]
        proc = subprocess.run([sys.executable, "-m", "mcp.server"], input="\n".join(map(json.dumps, inputs)),
                              text=True, capture_output=True, check=True)
        replies = [json.loads(line) for line in proc.stdout.splitlines()]
        self.assertEqual([msg["id"] for msg in replies], [1, 2, 3, 4, 5])
        self.assertEqual(replies[0]["result"]["protocolVersion"], "2025-11-25")
        tools = replies[1]["result"]["tools"]
        self.assertEqual({tool["name"] for tool in tools}, {
            "oracle_prices", "markets", "epoch", "position", "slot", "history", "relay_plan", "build_tx",
        })
        self.assertEqual(replies[2]["result"]["structuredContent"], {"status": "not deployed"})
        self.assertTrue(replies[3]["result"]["isError"])
        self.assertEqual(replies[4]["error"]["code"], -32601)
