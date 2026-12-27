#!/usr/bin/env python3
"""从本机 content-vault 只读同步 Skill / Hook / 脚本 / 候选提案到 youyou news（全字段递归脱敏本机路径）。"""

from __future__ import annotations

import argparse
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SITE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_VAULT_MANIFEST = Path.home() / ".gemini/antigravity/scratch/content-vault/site/manifest.json"
OUT_SYNCED_FILE = SITE_DIR / "data" / "synced-skills.json"
OUT_STATIC_SYNCED_FILE = SITE_DIR / "src" / "synced-skills.json"


def desensitize_str(text: str) -> str:
    if not text:
        return ""
    home = str(Path.home())
    cleaned = text.replace(home, "~")
    cleaned = re.sub(r"/Users/[^/\s\"']+", "~", cleaned)
    cleaned = re.sub(r"/home/[^/\s\"']+", "~", cleaned)
    return cleaned


def desensitize_recursive(obj: Any) -> Any:
    if isinstance(obj, str):
        return desensitize_str(obj)
    if isinstance(obj, list):
        return [desensitize_recursive(v) for v in obj]
    if isinstance(obj, dict):
        return {k: desensitize_recursive(v) for k, v in obj.items()}
    return obj


def convert_manifest(raw: dict) -> list[dict]:
    items: list[dict] = []

    for s in raw.get("skills", []):
        slug = s.get("id") or s.get("name", "").lstrip("/")
        items.append(
            {
                "id": f"skill-{slug}",
                "slug": slug,
                "name": s.get("name", slug),
                "title": s.get("title", slug),
                "kind": "skill",
                "category": s.get("category", "能力工作流"),
                "trigger": s.get("trigger", ""),
                "summary": s.get("summary") or f"已沉淀全局 Skill（触发方式：{s.get('trigger', s.get('name', ''))}）。",
                "workflowSteps": s.get("workflowSteps") or [],
                "installPrompt": s.get("install_prompt") or s.get("trigger") or s.get("name", ""),
                "sourceNote": s.get("path", "content-vault"),
                "featured": bool(s.get("featured", False)),
                "status": "published",
                "addedWeek": s.get("added_week", ""),
            }
        )

    for h in raw.get("hooks", []):
        slug = h.get("id") or h.get("name", "hook")
        items.append(
            {
                "id": f"hook-{slug}",
                "slug": slug,
                "name": h.get("name", slug),
                "title": h.get("title", slug),
                "kind": "hook",
                "category": h.get("category", "安全防护"),
                "trigger": h.get("config_path", ".agents/hooks.json"),
                "summary": h.get("summary", ""),
                "workflowSteps": [],
                "installPrompt": f"检查并核对 Hook 配置：{h.get('config_path', '.agents/hooks.json')}",
                "sourceNote": h.get("script_path", "content-vault"),
                "featured": True,
                "status": "published",
                "addedWeek": h.get("added_week", ""),
            }
        )

    for sc in raw.get("scripts", []):
        slug = sc.get("id") or sc.get("name", "script")
        usage = sc.get("usage", "")
        items.append(
            {
                "id": f"script-{slug}",
                "slug": slug,
                "name": sc.get("name", slug),
                "title": sc.get("title", slug),
                "kind": "script",
                "category": sc.get("category", "自动化脚本"),
                "trigger": usage or sc.get("path", ""),
                "summary": f"自动化执行脚本，用于 {sc.get('title', slug)}。",
                "workflowSteps": [],
                "installPrompt": usage or sc.get("path", ""),
                "sourceNote": sc.get("path", "content-vault"),
                "featured": False,
                "status": "published",
                "addedWeek": sc.get("added_week", ""),
            }
        )

    for c in raw.get("candidates", []):
        slug = c.get("id") or c.get("name", "candidate")
        items.append(
            {
                "id": f"cand-{slug}",
                "slug": slug,
                "name": c.get("name", slug),
                "title": c.get("title", slug),
                "kind": "candidate",
                "category": c.get("category", "待评估 Skill"),
                "trigger": f"候选提案 · {c.get('priority', '待评估')}",
                "summary": c.get("summary", ""),
                "workflowSteps": [],
                "installPrompt": c.get("install_prompt", ""),
                "sourceNote": c.get("source_note", "content-vault"),
                "featured": False,
                "status": "published",
                "addedWeek": c.get("added_week", ""),
            }
        )

    return desensitize_recursive(items)


def main() -> int:
    parser = argparse.ArgumentParser(description="从 content-vault 同步 Skill 资产到 youyou news")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_VAULT_MANIFEST)
    parser.add_argument("--out", type=Path, default=OUT_SYNCED_FILE)
    args = parser.parse_args()

    if not args.manifest.exists():
        print(f"[SKIP] 未找到 content-vault manifest: {args.manifest}")
        return 1

    raw = json.loads(args.manifest.read_text(encoding="utf-8"))
    skills = convert_manifest(raw)
    payload = {
        "synced": True,
        "syncedAt": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "source": "content-vault",
        "count": len(skills),
        "skills": skills,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    args.out.write_text(rendered, encoding="utf-8")
    if args.out.resolve() == OUT_SYNCED_FILE.resolve():
        OUT_STATIC_SYNCED_FILE.parent.mkdir(parents=True, exist_ok=True)
        OUT_STATIC_SYNCED_FILE.write_text(rendered, encoding="utf-8")
    print(f"[OK] 已从 content-vault 同步 {len(skills)} 条 Skill/Hook/脚本/候选提案 -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
