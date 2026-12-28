#!/usr/bin/env python3
"""youyou news 本地防缓存预览服务器（端口 3102，提供公开配置、Vault 同步数据与管理员写入收口 API 框架）。"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
from pathlib import Path
from urllib.parse import urlparse

SITE_DIR = Path(__file__).resolve().parent
SRC_DIR = SITE_DIR / "src"
ENV_LOCAL_PATH = SITE_DIR / ".env.local"
SYNCED_SKILLS_PATH = SITE_DIR / "data" / "synced-skills.json"
SYNCED_QUOTES_PATH = SITE_DIR / "data" / "synced-quotes.json"

PUBLIC_ENV_MAP = {
    "FIREBASE_API_KEY": "apiKey",
    "FIREBASE_AUTH_DOMAIN": "authDomain",
    "FIREBASE_PROJECT_ID": "projectId",
    "FIREBASE_STORAGE_BUCKET": "storageBucket",
    "FIREBASE_MESSAGING_SENDER_ID": "messagingSenderId",
    "FIREBASE_APP_ID": "appId",
}

VALID_NEWS_CATEGORIES = {"model", "agent", "product", "industry"}


def load_public_firebase_config() -> dict:
    if not ENV_LOCAL_PATH.exists():
        return {"enabled": False, "config": {}}
    values: dict[str, str] = {}
    for raw_line in ENV_LOCAL_PATH.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k in PUBLIC_ENV_MAP and v:
            values[PUBLIC_ENV_MAP[k]] = v
    enabled = bool(values.get("apiKey") and values.get("projectId"))
    return {"enabled": enabled, "config": values if enabled else {}}


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def _send_json(self, payload: dict, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if length <= 0 or length > 64 * 1024:
            return None
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
            return parsed if isinstance(parsed, dict) else None
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None

    def _require_bearer_token(self) -> str | None:
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            self._send_json({"error": "缺少管理员 Bearer Token"}, status=401)
            return None
        token = auth[len("Bearer ") :].strip()
        if not token:
            self._send_json({"error": "管理员 Token 不能为空"}, status=401)
            return None
        return token

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/public-config":
            self._send_json(load_public_firebase_config())
            return
        if path == "/api/synced-skills":
            if SYNCED_SKILLS_PATH.exists():
                try:
                    data = json.loads(SYNCED_SKILLS_PATH.read_text(encoding="utf-8"))
                    self._send_json(data)
                    return
                except (json.JSONDecodeError, OSError):
                    pass
            self._send_json({"synced": False, "skills": []})
            return
        if path == "/api/synced-quotes":
            if SYNCED_QUOTES_PATH.exists():
                try:
                    data = json.loads(SYNCED_QUOTES_PATH.read_text(encoding="utf-8"))
                    self._send_json(data)
                    return
                except (json.JSONDecodeError, OSError):
                    pass
            self._send_json({"synced": False, "quotes": [], "entries": [], "thinkers": []})
            return
        super().do_GET()

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        if path != "/api/admin/news":
            self._send_json({"error": "Not Found"}, status=404)
            return
        if not self._require_bearer_token():
            return
        body = self._read_json_body()
        if not body:
            self._send_json({"error": "请求体必须是合法 JSON"}, status=400)
            return
        title = str(body.get("title", "")).strip()
        summary = str(body.get("summary", "")).strip()
        category = str(body.get("category", "")).strip()
        if not title or len(title) > 160 or not summary or category not in VALID_NEWS_CATEGORIES:
            self._send_json({"error": "新闻字段校验失败（请检查标题、摘要与分类枚举）"}, status=400)
            return
        # 本地预览服务器不持有 Firebase Admin 私钥；线上由 Cloud Run / Cloud Functions 验证 ID Token 并写入 Firestore
        self._send_json(
            {"error": "本地静态预览服务未挂载 Firebase Admin SDK，请通过已部署的后端 API 执行生产写入"},
            status=501,
        )

    def do_PATCH(self) -> None:
        path = urlparse(self.path).path
        if path != "/api/admin/news/featured":
            self._send_json({"error": "Not Found"}, status=404)
            return
        if not self._require_bearer_token():
            return
        body = self._read_json_body()
        if not body or not str(body.get("id", "")).strip() or not isinstance(body.get("featured"), bool):
            self._send_json({"error": "参数错误：需要合法的 id 与布尔值 featured"}, status=400)
            return
        self._send_json(
            {"error": "本地静态预览服务未挂载 Firebase Admin SDK，请通过已部署的后端 API 执行生产写入"},
            status=501,
        )

    def log_message(self, format: str, *args) -> None:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description="youyou news 本地预览服务器")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=3102)
    args = parser.parse_args()

    handler = functools.partial(NoCacheHandler, directory=str(SRC_DIR))
    with http.server.ThreadingHTTPServer((args.host, args.port), handler) as httpd:
        print(f"youyou news preview serving at http://{args.host}:{args.port} (no-cache, threaded)", flush=True)
        httpd.serve_forever()


if __name__ == "__main__":
    main()
