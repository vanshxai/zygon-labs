"""The game on this PC: serves public/ at http://127.0.0.1:8765
By default in test mode (logins and changes stay in your browser). `python local.py --live` uses Supabase."""
import os, re, sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "public")


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

    def do_GET(self):
        if self.path.split("?")[0] == "/config.js" and "--live" not in sys.argv:
            body = re.sub(rb"(url|key): '[^']*'", rb"\1: ''", open(os.path.join(ROOT, "config.js"), "rb").read())
            self.send_response(200); self.send_header("Content-Type", "text/javascript"); self.send_header("Content-Length", str(len(body))); self.send_header("Cache-Control", "no-store")
            self.end_headers(); return self.wfile.write(body)
        super().do_GET()


ThreadingHTTPServer(("127.0.0.1", 8765), partial(Handler, directory=ROOT)).serve_forever()
