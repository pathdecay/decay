import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import socket
import threading
import unittest
from unittest.mock import patch

from relay.rpc import RPC, USER_AGENT, post
from relay.relayer import Relay


class NetworkTests(unittest.TestCase):
    def test_http_ipv4_and_headers(self):
        observations = []

        class Endpoint(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                content = self.rfile.read(int(self.headers["Content-Length"]))
                observations.append((self.request.family, self.headers["User-Agent"], self.path, json.loads(content)))
                result = {"jsonrpc": "2.0", "id": 1, "result": "0x1863d"}
                raw = json.dumps(result).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(raw)

        with ThreadingHTTPServer(("127.0.0.1", 0), Endpoint) as server:
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            base = f"http://127.0.0.1:{server.server_port}"
            try:
                self.assertEqual(RPC(base + "/elysium").read("eth_chainId"), "0x1863d")
                post(base + "/info", {"type": "meta"}, "meta")
            finally:
                server.shutdown()
                worker.join()
        self.assertEqual([(a, b, c) for a, b, c, _ in observations],
                         [(socket.AF_INET, USER_AGENT, "/elysium"), (socket.AF_INET, USER_AGENT, "/info")])
        self.assertEqual(observations[0][3]["method"], "eth_chainId")

    def test_rejects_nonloopback_before_http(self):
        with patch("relay.rpc.post") as transport:
            for endpoint in ("https://rpc.invalid", "http://192.0.2.1:8545", "http://localhost:8545",
                             "http://127.0.0.1:8545/forward"):
                with self.assertRaisesRegex(ValueError, "loopback"):
                    RPC(endpoint).send_local("eth_sendTransaction", {})
            with self.assertRaisesRegex(ValueError, "read-only"):
                RPC("https://rpc.invalid").read("eth_sendRawTransaction", "0x")
            with self.assertRaisesRegex(ValueError, "loopback"):
                Relay(RPC("http://127.0.0.1:1"), RPC("https://rpc.invalid"), None, None, None)
            transport.assert_not_called()
