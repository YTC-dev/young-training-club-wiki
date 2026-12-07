#!/usr/bin/env python3
"""Check GoatCounter event data without writing files or MongoDB.

Required environment variables:
  GOATCOUNTER_SITE       Example: ytc-dev.goatcounter.com
  GOATCOUNTER_API_TOKEN  GoatCounter API token

Examples:
  PowerShell:
    $env:GOATCOUNTER_SITE = 'ytc-dev.goatcounter.com'
    $env:GOATCOUNTER_API_TOKEN = '...'
    python .\\check_goatcounter_events.py --days 30
    python .\\check_goatcounter_events.py --days 30 --json

The script accepts both the current GoatCounter event format
`event/article/<id>` and the legacy `/event/article/<id>` format.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

EVENT_PATTERN = re.compile(
    r"^/?event/(article|mv)/([a-z0-9][a-z0-9-]*)/?$", re.IGNORECASE
)


def api_get(base: str, token: str, path: str, params: dict[str, str | int]) -> dict:
    url = f"{base.rstrip('/')}{path}?{urlencode(params)}"
    request = Request(
        url,
        headers={
            "Accept": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "YTC-Wiki-GoatCounter-Event-Check/1.0",
        },
    )
    try:
        with urlopen(request, timeout=20) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"GoatCounter API HTTP {exc.code}: {body}") from exc
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"GoatCounter API request failed: {exc}") from exc
    if not isinstance(payload, dict):
        raise RuntimeError(f"Unexpected GoatCounter response for {path}")
    return payload


def pageviews(item: dict) -> int:
    for key in ("pageviews", "views", "count", "total"):
        try:
            value = int(item.get(key, 0))
            return max(value, 0)
        except (TypeError, ValueError):
            continue
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", type=int, default=30, help="Lookback period, 1-3650 days")
    parser.add_argument("--limit", type=int, default=100, help="Maximum GoatCounter hit rows")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON")
    parser.add_argument("--fail-if-empty", action="store_true", help="Exit 1 when no YTC event is found")
    args = parser.parse_args()

    site = os.environ.get("GOATCOUNTER_SITE", "").strip()
    token = os.environ.get("GOATCOUNTER_API_TOKEN", "").strip()
    if not site or not token:
        print("ERROR: set GOATCOUNTER_SITE and GOATCOUNTER_API_TOKEN", file=sys.stderr)
        return 2
    if not 1 <= args.days <= 3650:
        print("ERROR: --days must be between 1 and 3650", file=sys.stderr)
        return 2
    if not 1 <= args.limit <= 100:
        print("ERROR: --limit must be between 1 and 100", file=sys.stderr)
        return 2

    end = datetime.now(timezone.utc)
    start = end - timedelta(days=args.days)
    base = f"https://{site}/api/v0"
    params = {
        "start": start.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "end": end.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "limit": args.limit,
        "path_by_name": "true",
    }

    try:
        api_get(base, token, "/me", {})
        payload = api_get(base, token, "/stats/hits", params)
    except RuntimeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    hits = payload.get("stats") or payload.get("hits") or []
    if not isinstance(hits, list):
        hits = []

    events: dict[tuple[str, str], dict] = {}
    ignored_event_like: list[str] = []
    for item in hits:
        if not isinstance(item, dict):
            continue
        path = str(item.get("path") or item.get("name") or "")
        match = EVENT_PATTERN.fullmatch(path)
        if not match:
            if path.lstrip("/").startswith("event/"):
                ignored_event_like.append(path)
            continue
        event_type, event_id = match.group(1).lower(), match.group(2).lower()
        record = events.setdefault(
            (event_type, event_id),
            {"type": event_type, "id": event_id, "clicks": 0, "paths": []},
        )
        record["clicks"] += pageviews(item)
        if path not in record["paths"]:
            record["paths"].append(path)

    ranked = sorted(events.values(), key=lambda item: (-item["clicks"], item["type"], item["id"]))
    result = {
        "site": site,
        "period": {"from": params["start"], "to": params["end"]},
        "hitRows": len(hits),
        "eventRows": len(ranked),
        "events": ranked,
        "ignoredEventLikePaths": ignored_event_like,
    }

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(f"GoatCounter site: {site}")
        print(f"Period: {params['start']} -> {params['end']}")
        print(f"Hit rows: {len(hits)}; YTC event rows: {len(ranked)}")
        if ranked:
            for index, event in enumerate(ranked, 1):
                print(f"#{index} {event['type']}/{event['id']}: {event['clicks']} clicks ({', '.join(event['paths'])})")
        else:
            print("No event/article/<id> or event/mv/<id> rows found.")
        if ignored_event_like:
            print("Event-like paths rejected by the parser:")
            for path in ignored_event_like:
                print(f"  - {path}")

    if args.fail_if_empty and not ranked:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
