#!/usr/bin/env python3
"""youyou news 交互式 Firebase 环境变量配置脚本（保留已有非目标变量 + 备份 + chmod 600 + 准确探测）。"""

from __future__ import annotations

import json
import os
import re
import shutil
import stat
import sys
import urllib.error
import urllib.request
from pathlib import Path

SITE_DIR = Path(__file__).resolve().parent.parent
ENV_LOCAL_PATH = SITE_DIR / ".env.local"
ENV_BACKUP_PATH = SITE_DIR / ".env.local.bak"
FIREBASERC_PATH = SITE_DIR / ".firebaserc"

FIELDS = [
    ("FIREBASE_API_KEY", "Firebase Web API Key（必填，用于前端初始化）", True),
    ("FIREBASE_AUTH_DOMAIN", "Firebase Auth Domain（如 xxx.firebaseapp.com）", False),
    ("FIREBASE_PROJECT_ID", "Firebase Project ID（必填，如 my-youyou-news）", False),
    ("FIREBASE_STORAGE_BUCKET", "Firebase Storage Bucket（可选）", False),
    ("FIREBASE_MESSAGING_SENDER_ID", "Messaging Sender ID（可选）", False),
    ("FIREBASE_APP_ID", "Firebase App ID（可选）", False),
]

TARGET_KEYS = {k for k, _, _ in FIELDS}


def mask_value(val: str, sensitive: bool) -> str:
    if not val:
        return "（未设置）"
    if not sensitive or len(val) <= 8:
        return val
    return f"{val[:4]}****{val[-4:]}"


def read_existing_env() -> tuple[list[str], dict[str, str]]:
    if not ENV_LOCAL_PATH.exists():
        return [], {}
    raw_lines = ENV_LOCAL_PATH.read_text(encoding="utf-8").splitlines()
    existing: dict[str, str] = {}
    for raw in raw_lines:
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        existing[k.strip()] = v.strip().strip('"').strip("'")
    return raw_lines, existing


def merge_env_lines(orig_lines: list[str], updated: dict[str, str]) -> list[str]:
    """仅更新目标 Firebase 键，完整保留原文件中的注释与其他自定义环境变量。"""
    seen: set[str] = set()
    out_lines: list[str] = []

    if not orig_lines:
        out_lines.append("# 由 setup_firebase_env.py 生成（严禁提交到 Git）")

    for raw in orig_lines:
        stripped = raw.strip()
        if stripped and not stripped.startswith("#") and "=" in stripped:
            k = stripped.split("=", 1)[0].strip()
            if k in TARGET_KEYS:
                out_lines.append(f"{k}={updated.get(k, '')}")
                seen.add(k)
                continue
        out_lines.append(raw)

    missing_keys = [k for k, _, _ in FIELDS if k not in seen]
    if missing_keys:
        if out_lines and out_lines[-1].strip() != "":
            out_lines.append("")
        for k in missing_keys:
            out_lines.append(f"{k}={updated.get(k, '')}")

    return out_lines


def verify_firebase_setup(project_id: str, api_key: str) -> list[tuple[str, str]]:
    """分开报告 API Key 格式、Firestore 端点可达性与鉴权/规则状态，避免误判。"""
    results: list[tuple[str, str]] = []

    if re.fullmatch(r"[A-Za-z0-9_\-]{20,}", api_key):
        results.append(("OK", "API Key 格式校验通过"))
    else:
        results.append(("WARN", "API Key 格式看起来异常，请核对 Firebase 控制台中的 Web API Key"))

    if not re.fullmatch(r"[a-z0-9\-]{4,63}", project_id):
        results.append(("WARN", f"Project ID `{project_id}` 格式不符合 GCP 项目命名规范"))
        return results

    url = (
        f"https://firestore.googleapis.com/v1/projects/{project_id}"
        f"/databases/(default)/documents:runQuery?key={api_key}"
    )
    probe_queries = [
        (
            "news",
            {
                "from": [{"collectionId": "news"}],
                "where": {
                    "fieldFilter": {
                        "field": {"fieldPath": "status"},
                        "op": "EQUAL",
                        "value": {"stringValue": "published"},
                    }
                },
                "orderBy": [
                    {"field": {"fieldPath": "featured"}, "direction": "DESCENDING"},
                    {"field": {"fieldPath": "publishedAt"}, "direction": "DESCENDING"},
                ],
                "limit": 1,
            },
        ),
        (
            "companies",
            {
                "from": [{"collectionId": "companies"}],
                "where": {
                    "fieldFilter": {
                        "field": {"fieldPath": "status"},
                        "op": "EQUAL",
                        "value": {"stringValue": "published"},
                    }
                },
                "orderBy": [{"field": {"fieldPath": "sortOrder"}, "direction": "ASCENDING"}],
                "limit": 1,
            },
        ),
        (
            "skills",
            {
                "from": [{"collectionId": "skills"}],
                "where": {
                    "fieldFilter": {
                        "field": {"fieldPath": "status"},
                        "op": "EQUAL",
                        "value": {"stringValue": "published"},
                    }
                },
                "orderBy": [{"field": {"fieldPath": "addedWeek"}, "direction": "DESCENDING"}],
                "limit": 1,
            },
        ),
    ]

    for col_name, structured_query in probe_queries:
        query_payload = json.dumps({"structuredQuery": structured_query}).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=query_payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                results.append(("OK", f"集合 `{col_name}` 实时订阅查询与复合索引校验通过（HTTP {resp.status}）"))
        except urllib.error.HTTPError as exc:
            if exc.code == 400:
                results.append(
                    ("WARN", f"集合 `{col_name}` 返回 HTTP 400（可能缺少 firestore.indexes.json 复合索引或 API Key 无效）")
                )
            elif exc.code in (401, 403):
                results.append(
                    ("INFO", f"集合 `{col_name}` 返回 HTTP {exc.code}（可能尚未部署 firestore.rules 或 Firestore API 未启用）")
                )
            elif exc.code == 404:
                results.append(("WARN", f"未找到项目 {project_id} 的默认 Firestore 数据库（HTTP 404）"))
                break
            else:
                results.append(("WARN", f"集合 `{col_name}` 返回异常状态码 HTTP {exc.code}"))
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            results.append(("WARN", f"网络连接失败: {exc}"))
            break

    return results


def main() -> int:
    print("=== youyou news — Firebase 实时库配置向导 ===")
    print(f"目标文件: {ENV_LOCAL_PATH}")
    print("提示: 直接回车可保留当前值；已有其他环境变量将被完整保留；输入前后多余空格和引号会自动清理。\n")

    orig_lines, current = read_existing_env()
    updated: dict[str, str] = {}

    for key, desc, sensitive in FIELDS:
        prev = current.get(key, "")
        shown = mask_value(prev, sensitive)
        try:
            raw = input(f"{key} — {desc}\n  当前值: {shown}\n  新值(回车保留): ")
        except (KeyboardInterrupt, EOFError):
            print("\n已取消配置，未修改文件。")
            return 1
        cleaned = raw.strip().strip('"').strip("'")
        updated[key] = cleaned if cleaned else prev
        print()

    ENV_LOCAL_PATH.parent.mkdir(parents=True, exist_ok=True)
    if ENV_LOCAL_PATH.exists():
        shutil.copy2(ENV_LOCAL_PATH, ENV_BACKUP_PATH)
        os.chmod(ENV_BACKUP_PATH, stat.S_IRUSR | stat.S_IWUSR)

    merged_lines = merge_env_lines(orig_lines, updated)
    ENV_LOCAL_PATH.write_text("\n".join(merged_lines).rstrip("\n") + "\n", encoding="utf-8")
    os.chmod(ENV_LOCAL_PATH, stat.S_IRUSR | stat.S_IWUSR)

    print(f"[OK] 已增量更新 {ENV_LOCAL_PATH} 并设置权限为 600（原文件如有其他变量已保留）")

    api_key = updated.get("FIREBASE_API_KEY", "")
    project_id = updated.get("FIREBASE_PROJECT_ID", "")
    if project_id:
        FIREBASERC_PATH.write_text(
            json.dumps({"projects": {"default": project_id}}, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"[OK] 已同步写入 Firebase 项目绑定文件: {FIREBASERC_PATH}")
    if not api_key or not project_id:
        print("[WARN] FIREBASE_API_KEY 或 FIREBASE_PROJECT_ID 为空，前端将保持本地降级模式。")
        return 0

    checks = verify_firebase_setup(project_id, api_key)
    for level, msg in checks:
        print(f"[{level}] {msg}")

    has_warn = any(level == "WARN" for level, _ in checks)
    has_info = any(level == "INFO" for level, _ in checks)
    if not has_warn and not has_info:
        print("[OK] 配置文件与远端公开查询均已验证通过，刷新 http://127.0.0.1:3102/ 即可切换至 FIRESTORE 实时模式。")
        return 0
    if has_warn:
        print("[WARN] 配置文件已保存，但远端 Firestore 校验未通过，请核对 Project ID / API Key / 数据库状态后重试。")
        return 2
    print("[INFO] 配置文件已保存，远端端点可达但公开查询被规则或 API 策略拒绝；部署 firestore.rules 后刷新即可使用。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
