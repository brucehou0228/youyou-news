#!/usr/bin/env python3
"""从本机 thinker-vault（/yulu）只读同步大佬语录与深度观点到 Youdian（全字段递归脱敏本机路径）。"""

from __future__ import annotations

import argparse
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SITE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_THINKER_DATA = Path.home() / ".gemini/antigravity/scratch/thinker-vault/site/data.json"
OUT_SYNCED_FILE = SITE_DIR / "data" / "synced-quotes.json"
OUT_STATIC_SYNCED_FILE = SITE_DIR / "src" / "synced-quotes.json"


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


def convert_thinker_data(raw: dict) -> dict:
    quotes = []
    for q in raw.get("quotes", []):
        quotes.append(
            {
                "id": str(q.get("id", "")),
                "entryId": str(q.get("entry_id", "")),
                "entryTitle": str(q.get("entry_title", "")),
                "thinker": str(q.get("thinker", "")),
                "thinkerSlug": str(q.get("thinker_slug", "")),
                "thinkerRole": str(q.get("thinker_role", "")),
                "category": str(q.get("category", "AI前沿与技术趋势")),
                "topics": q.get("topics") if isinstance(q.get("topics"), list) else [],
                "sourceType": str(q.get("source_type", "article")),
                "sourceUrl": str(q.get("source_url", "")),
                "date": str(q.get("date", "")),
                "zh": str(q.get("zh", "")),
                "en": str(q.get("en", "")),
                "context": str(q.get("context", "")),
                "status": "published",
            }
        )

    entries = []
    for e in raw.get("entries", []):
        entries.append(
            {
                "id": str(e.get("id", "")),
                "title": str(e.get("title", "")),
                "thinker": str(e.get("thinker", "")),
                "thinkerSlug": str(e.get("thinker_slug", "")),
                "thinkerRole": str(e.get("thinker_role", "")),
                "category": str(e.get("category", "AI前沿与技术趋势")),
                "topics": e.get("topics") if isinstance(e.get("topics"), list) else [],
                "sourceType": str(e.get("source_type", "article")),
                "sourceUrl": str(e.get("source_url", "")),
                "publishedAt": str(e.get("published_at") or e.get("date") or ""),
                "summary": str(e.get("summary", "")),
                "content": str(e.get("content", "")),
                "quoteCount": int(e.get("quote_count") or 0),
                "status": "published",
            }
        )

    thinkers = []
    for t in raw.get("thinkers", []):
        thinkers.append(
            {
                "slug": str(t.get("slug", "")),
                "name": str(t.get("name", "")),
                "role": str(t.get("role", "")),
                "categories": t.get("categories") if isinstance(t.get("categories"), list) else [],
                "topics": t.get("topics") if isinstance(t.get("topics"), list) else [],
                "entryCount": int(t.get("entry_count") or 0),
                "quoteCount": int(t.get("quote_count") or 0),
                "latestDate": str(t.get("latest_date", "")),
            }
        )

    return desensitize_recursive(
        {
            "synced": True,
            "syncedAt": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
            "source": "thinker-vault",
            "categories": raw.get("categories", []),
            "counts": {
                "quotes": len(quotes),
                "entries": len(entries),
                "thinkers": len(thinkers),
            },
            "quotes": quotes,
            "entries": entries,
            "thinkers": thinkers,
        }
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="从 thinker-vault 同步大佬语录到 Youdian")
    parser.add_argument("--source", type=Path, default=DEFAULT_THINKER_DATA)
    parser.add_argument("--out", type=Path, default=OUT_SYNCED_FILE)
    args = parser.parse_args()

    if not args.source.exists():
        print(f"[SKIP] 未找到 thinker-vault 数据文件: {args.source}")
        return 1

    raw = json.loads(args.source.read_text(encoding="utf-8"))
    payload = convert_thinker_data(raw)
    rendered = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(rendered, encoding="utf-8")
    if args.out.resolve() == OUT_SYNCED_FILE.resolve():
        OUT_STATIC_SYNCED_FILE.parent.mkdir(parents=True, exist_ok=True)
        OUT_STATIC_SYNCED_FILE.write_text(rendered, encoding="utf-8")

    c = payload["counts"]
    print(f"[OK] 已从 thinker-vault 同步 {c['quotes']} 条金句 / {c['entries']} 篇长文 / {c['thinkers']} 位大佬 -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
