#!/usr/bin/env python3
"""Validate YTC GoatCounter article/MV click events.

Local fixture validation (no credentials/network):
    python test_goatcounter_click_events.py --fixture

Live GoatCounter validation:
    $env:GOATCOUNTER_SITE = 'ytc-dev.goatcounter.com'
    $env:GOATCOUNTER_API_TOKEN = '...'
    python test_goatcounter_click_events.py --days 30

Optional strict checks:
    python test_goatcounter_click_events.py --days 30 \
      --require article:nexus-2026 --require mv:one-take-2026
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

CLICK_EVENT_PATTERN = re.compile(
    r"^/event/(article|mv)/([a-z0-9][a-z0-9-]*)$", re.IGNORECASE
)


def parse_click_path(path: str) -> tuple[str, str] | None:
    match = CLICK_EVENT_PATTERN.fullmatch(str(path).rstrip("/"))
    return (match.group(1).lower(), match.group(2).lower()) if match else None


def pageviews(item: dict) -> int:
    for key in ("pageviews", "views", "count", "total"):
        if key not in item:
            continue
        try:
            value = int(item[key])
            return value if value >= 0 else 0
        except (TypeError, ValueError):
            continue
    return 0


def validate_hits(hits: list[dict]) -> tuple[Counter, list[str]]:
    counts: Counter = Counter()
    invalid_click_paths: list[str] = []
    for item in hits:
        path = str(item.get("path") or item.get("name") or "")
        if not path.startswith("/event/"):
            continue
        parsed = parse_click_path(path)
        if not parsed:
            invalid_click_paths.append(path)
            continue
        counts[parsed] += pageviews(item)
    return counts, invalid_click_paths


def fixture() -> list[dict]:
    return [
        {"path": "/event/article/nexus-2026", "pageviews": 7},
        {"path": "/event/article/nexus-2026", "pageviews": 3},
        {"name": "/event/mv/one-take-2026", "count": 5},
        {"path": "/event/article/a-b", "views": 0},
        {"path": "/article/nexus-2026", "pageviews": 100},
    ]


def fetch_live_hits(site: str, token: str, days: int) -> list[dict]:
    end = datetime.now(timezone.utc)
    start = end - timedelta(days=days)
    params = urlencode({
        "start": start.replace(minute=0, second=0, microsecond=0).isoformat().replace("+00:00", "Z"),
        "end": end.replace(minute=0, second=0, microsecond=0).isoformat().replace("+00:00", "Z"),
        # GoatCounter stats/hits accepts at most 100 pages.
        "limit": 100,
        "path_by_name": "true",
    })
    url = f"https://{site.rstrip('/')}/api/v0/stats/hits?{params}"
    request = Request(url, headers={
        "Accept": "application/json",
        "Authorization": f"Bearer {token}",
        "User-Agent": "YTC-GoatCounter-Click-Test/1.0",
    })
    try:
        with urlopen(request, timeout=20) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"GoatCounter API HTTP {exc.code}: {body}") from exc
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"GoatCounter API request failed: {exc}") from exc
    hits = payload.get("stats") or payload.get("hits") or []
    return hits if isinstance(hits, list) else []


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", action="store_true", help="validate deterministic local fixture")
    parser.add_argument("--days", type=int, default=30)
    parser.add_argument(
        "--require", action="append", default=[], metavar="TYPE:ID",
        help="require a live event to have at least one click; repeatable",
    )
    args = parser.parse_args()

    if args.days < 1 or args.days > 3650:
        print("FAIL: --days must be between 1 and 3650", file=sys.stderr)
        return 2

    if args.fixture:
        hits = fixture()
    else:
        site = os.environ.get("GOATCOUNTER_SITE", "").strip()
        token = os.environ.get("GOATCOUNTER_API_TOKEN", "").strip()
        if not site or not token:
            print("FAIL: set GOATCOUNTER_SITE and GOATCOUNTER_API_TOKEN, or use --fixture", file=sys.stderr)
            return 2
        try:
            hits = fetch_live_hits(site, token, args.days)
        except RuntimeError as exc:
            print(f"FAIL: {exc}", file=sys.stderr)
            return 1

    counts, invalid_paths = validate_hits([item for item in hits if isinstance(item, dict)])
    print(f"Scanned {len(hits)} GoatCounter hit rows")
    print(f"Valid click events: {sum(counts.values())} clicks across {len(counts)} content items")
    for (kind, content_id), total in sorted(counts.items(), key=lambda pair: (-pair[1], pair[0])):
        print(f"  {kind:7} {content_id:40} {total:>8} clicks")

    if invalid_paths:
        print("FAIL: invalid /event/* paths found:")
        for path in sorted(set(invalid_paths)):
            print(f"  {path}")
        return 1

    if args.fixture:
        expected = {("article", "nexus-2026"): 10, ("mv", "one-take-2026"): 5}
        if any(counts.get(key, 0) != value for key, value in expected.items()):
            print(f"FAIL: fixture aggregation mismatch; expected {expected}, got {dict(counts)}")
            return 1
        print("PASS: fixture classification and aggregation are correct")
        return 0

    for requirement in args.require:
        try:
            kind, content_id = requirement.split(":", 1)
            key = (kind.lower(), content_id.lower())
        except ValueError:
            print(f"FAIL: invalid --require value: {requirement}", file=sys.stderr)
            return 2
        if counts.get(key, 0) < 1:
            print(f"FAIL: no recorded click for /event/{key[0]}/{key[1]}", file=sys.stderr)
            return 1

    if not counts:
        print("WARN: no valid article/MV click events were returned for this period")
        return 1
    print("PASS: GoatCounter returned valid article/MV click events")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
