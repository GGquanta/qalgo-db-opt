"""驾驶舱。落地页只读静态文件；容器内另外提供 /api。"""

from __future__ import annotations

import json
import os
import re
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from qaiadb.console import (
    ConsoleError,
    cancel_backend,
    compare_plans,
    execute_sql,
    prepare_compare,
    prepare_request,
    service_status,
)

STATIC = Path(os.environ.get("COCKPIT_ROOT", "/opt/qalgo/cockpit"))
LIVE = Path(os.environ.get("LIVE_DIR", "/var/qalgo/live")) / "live.json"
MAX_BODY = 256_000


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/api/status":
            self._send(200, service_status(LIVE))
            return
        if path.startswith("/api/"):
            self._send(404, {"error": "没有这个接口"})
            return
        if path == "/data/live.json":
            if not LIVE.is_file():
                self.send_error(404)
                return
            body = LIVE.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        try:
            if path == "/api/sql":
                prepared = prepare_request(self._body())
                self._send(200, execute_sql(**prepared))
                return
            if path == "/api/compare":
                prepared = prepare_compare(self._body())
                self._send(200, compare_plans(**prepared))
                return
            match = re.fullmatch(r"/api/sessions/(\d+)/cancel", path)
            if match:
                cancelled = cancel_backend(int(match.group(1)))
                if not cancelled:
                    self._send(404, {"error": "没有取消这条会话"})
                    return
                self._send(200, {"cancelled": True})
                return
            self._send(404, {"error": "没有这个接口"})
        except ConsoleError as exc:
            self._send(exc.status, {"error": str(exc)})
        except Exception as exc:
            self._send(500, {"error": str(exc).strip().splitlines()[0][:500] or "执行失败"})

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length < 0 or length > MAX_BODY:
            raise ConsoleError("请求体太大", 413)
        raw = self.rfile.read(length) if length else b""
        if not raw:
            raise ConsoleError("请求体是空的")
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ConsoleError("请求体不是 JSON") from exc
        if not isinstance(data, dict):
            raise ConsoleError("请求体要是对象")
        return data

    def _send(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


def main() -> None:
    port = int(os.environ.get("PORT", "8080"))
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
