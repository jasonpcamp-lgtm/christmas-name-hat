# Local preview: serves the page and fakes Supabase's /rest/v1/rpc/<fn>
# against a local Postgres (as the restricted anon role).
# Usage: python3 test/dev_server.py  →  http://localhost:8888
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from rpc import connect, rpc, ALLOWED

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get("PORT", 8888))
LOCAL_CONFIG = b'window.HAT_CONFIG = { supabaseUrl: "http://localhost:%d", supabaseKey: "local-dev" };' % PORT


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("content-type", ctype)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/config.js"):
            return self.send(200, LOCAL_CONFIG, "text/javascript")
        with open(os.path.join(ROOT, "index.html"), "rb") as f:
            self.send(200, f.read(), "text/html")

    def do_POST(self):
        fn = self.path.rsplit("/", 1)[-1]
        if not self.path.startswith("/rest/v1/rpc/") or fn not in ALLOWED:
            return self.send(404, b'{"message":"not found"}', "application/json")
        args = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
        conn = connect()
        try:
            self.send(200, json.dumps(rpc(conn, fn, args)).encode(), "application/json")
        except Exception as e:
            self.send(400, json.dumps({"message": str(e)}).encode(), "application/json")
        finally:
            conn.close()


print(f"Christmas Name Hat preview on http://localhost:{PORT}")
ThreadingHTTPServer(("", PORT), H).serve_forever()
