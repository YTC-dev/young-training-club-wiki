#!/usr/bin/env python3
"""Fetch GoatCounter statistics and write Asset/analytics-current.json.

Required environment variables:
  GOATCOUNTER_SITE       Example: ytc-dev.goatcounter.com
  GOATCOUNTER_API_TOKEN  API key from GoatCounter account -> API

The token is never written to the output file.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

DEFAULT_OUTPUT = Path("Asset/analytics-current.json")
DEFAULT_LEGACY = Path("Asset/analytics-legacy.json")
CLICK_EVENT_PATTERN = re.compile(r"^/?event/(article|mv)/([a-z0-9][a-z0-9-]*)$", re.IGNORECASE)


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso_hour(value: datetime) -> str:
    return value.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0).isoformat().replace("+00:00", "Z")


def vietnam_yesterday_params() -> dict[str, str]:
    vietnam_now = now_utc().astimezone(ZoneInfo("Asia/Ho_Chi_Minh"))
    yesterday = (vietnam_now - timedelta(days=1)).date()
    start_local = datetime(yesterday.year, yesterday.month, yesterday.day, tzinfo=ZoneInfo("Asia/Ho_Chi_Minh"))
    end_local = start_local + timedelta(days=1)
    return {"start": iso_hour(start_local), "end": iso_hour(end_local)}


def number(value, default=0):
    try:
        result = int(value)
        return result if result >= 0 else default
    except (TypeError, ValueError):
        return default


def api_get(base: str, token: str, path: str, params: dict[str, str | int] | None = None) -> dict:
    query = urlencode(params or {})
    url = f"{base.rstrip('/')}{path}" + (f"?{query}" if query else "")
    request = Request(
        url,
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "YTC-Wiki-GoatCounter-Sync/1.0",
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


def api_post_snapshot(url: str, token: str, document: dict) -> dict:
    ingest_document = {
        "source": document.get("source"),
        "updatedAt": document.get("updatedAt"),
        "period": document.get("period"),
        "metrics": document.get("metrics"),
        "clickRankings": {"events": document.get("clickRankings", {}).get("events", [])},
    }
    request = Request(
        url.rstrip('/') + '/api/analytics/snapshot',
        data=json.dumps(ingest_document, ensure_ascii=False).encode('utf-8'),
        headers={
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'X-Analytics-Ingest-Token': token,
            'User-Agent': 'YTC-Wiki-GoatCounter-Sync/1.0',
        },
        method='POST',
    )
    try:
        with urlopen(request, timeout=20) as response:
            payload = json.loads(response.read().decode('utf-8'))
    except HTTPError as exc:
        body = exc.read().decode('utf-8', errors='replace')[:500]
        raise RuntimeError(f'Analytics ingest HTTP {exc.code}: {body}') from exc
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise RuntimeError(f'Analytics ingest request failed: {exc}') from exc
    if not isinstance(payload, dict):
        raise RuntimeError('Unexpected analytics ingest response')
    return payload


def relative_path(url: str) -> str:
    value = url.split("?", 1)[0].split("#", 1)[0]
    marker = "/young-training-club-wiki/"
    if marker in value:
        value = value.split(marker, 1)[1]
    return "/" + value.lstrip("/")


def hit_path(item: dict) -> str:
    return str(item.get("path") or item.get("name") or "")


def hit_pageviews(item: dict) -> int:
    return number(
        item.get("pageviews", item.get("views", item.get("count", item.get("total", 0))))
    )


def hit_visitors(item: dict) -> int:
    return number(item.get("visitors", item.get("unique_visitors", 0)))


def parse_click_event_path(path: str) -> tuple[str, str] | None:
    """Return (content_type, content_id) for a supported click event path."""
    match = CLICK_EVENT_PATTERN.fullmatch(path.rstrip("/"))
    if not match:
        return None
    return match.group(1).lower(), match.group(2).lower()


def build_click_rankings(hits: list[dict]) -> dict[str, list[dict]]:
    """Aggregate event/article/<id> and event/mv/<id> click paths."""
    grouped: dict[tuple[str, str], dict] = {}
    for item in hits:
        if not isinstance(item, dict):
            continue
        parsed = parse_click_event_path(hit_path(item))
        if not parsed:
            continue
        content_type, content_id = parsed
        key = (content_type, content_id)
        record = grouped.setdefault(key, {
            "name": str(item.get("title") or content_id),
            "meta": content_type.upper(),
            "id": content_id,
            "type": content_type,
            "eventPath": f"event/{content_type}/{content_id}",
            "clicks": 0,
            "views": 0,
            "source": "goatcounter-click",
        })
        record["clicks"] += hit_pageviews(item)
        record["views"] = record["clicks"]
        if item.get("title"):
            record["name"] = str(item["title"])

    ranked = sorted(
        grouped.values(),
        key=lambda value: (-value["clicks"], value["type"], value["id"]),
    )
    return {
        "all": ranked,
        "articles": [item for item in ranked if item["type"] == "article"],
        "mv": [item for item in ranked if item["type"] == "mv"],
    }


def build_event_click_rankings(hits: list[dict]) -> list[dict]:
    """Aggregate News button clicks by event, combining article and MV paths."""
    grouped: dict[str, dict] = {}
    for item in hits:
        if not isinstance(item, dict):
            continue
        parsed = parse_click_event_path(hit_path(item))
        if not parsed:
            continue
        content_type, content_id = parsed
        record = grouped.setdefault(content_id, {
            "name": str(item.get("title") or content_id),
            "meta": "",
            "id": content_id,
            "type": "event",
            "eventPath": f"event/{content_type}/{content_id}",
            "url": f"news.html#global-search-activity-{content_id}",
            "clicks": 0,
            "views": 0,
            "source": "goatcounter-click",
            "clickTypes": set(),
        })
        record["clicks"] += hit_pageviews(item)
        record["views"] = record["clicks"]
        record["clickTypes"].add(content_type)
        if item.get("title"):
            record["name"] = str(item["title"])

    ranked = []
    for record in grouped.values():
        types = record.pop("clickTypes")
        record["meta"] = "Xem chi tiết + MV Recap" if types == {"article", "mv"} else (
            "MV Recap" if types == {"mv"} else "Xem chi tiết"
        )
        ranked.append(record)
    return sorted(ranked, key=lambda value: (-value["clicks"], value["id"]))


def is_wiki_article_path(path: str) -> bool:
    """Return whether a path is a normal Wiki page for the articles ranking."""
    value = path.lstrip("/").lower()
    return (
        value.endswith(".html")
        and not value.startswith("member/")
        and not value.startswith("contest/")
        and not value.startswith("event/")
        and value != "member.html"
    )


def build_article_ranking(legacy: dict, hits: list[dict]) -> list[dict]:
    """Rank every tracked Wiki HTML page except profiles and Contest pages."""
    legacy_by_path = {
        relative_path(str(item.get("url", ""))).lstrip("/").lower(): item
        for item in legacy.get("rankings", {}).get("articles", [])
        if item.get("url")
    }
    output = []
    seen: set[str] = set()
    for item in hits:
        if not isinstance(item, dict):
            continue
        path = relative_path(hit_path(item)).lstrip("/")
        key = path.lower()
        if key in seen or not is_wiki_article_path(path):
            continue
        seen.add(key)
        legacy_item = legacy_by_path.get(key, {})
        is_knowledge_series = key.startswith("knowledge/") or key == "kienthucytc.html"
        meta = "Kiến thức YTC" if is_knowledge_series else str(legacy_item.get("meta") or "Wiki")
        output.append({
            "name": str(item.get("title") or legacy_item.get("name") or path),
            "meta": meta,
            "url": path,
            "trackUrl": legacy_item.get("trackUrl") or path,
            "views": hit_pageviews(item),
            "visitors": hit_visitors(item),
        })
    return sorted(output, key=lambda value: (-value["views"], value["name"].lower()))


def build_rankings(legacy: dict, hits: list[dict]) -> dict[str, list[dict]]:
    by_path = {}
    for item in hits:
        path = hit_path(item)
        if path:
            by_path[path.rstrip("/")] = item

    def map_group(group: str) -> list[dict]:
        output = []
        for item in legacy.get("rankings", {}).get(group, []):
            url = item.get("url", "")
            path = relative_path(url).rstrip("/")
            stat = by_path.get(path, {})
            output.append({
                key: item[key]
                for key in ("name", "meta", "url", "avatar", "trackUrl")
                if key in item
            })
            output[-1]["views"] = hit_pageviews(stat)
            output[-1]["visitors"] = hit_visitors(stat)
        return sorted(output, key=lambda value: value.get("views", 0), reverse=True)

    click_rankings = build_click_rankings(hits)
    event_click_rankings = build_event_click_rankings(hits)
    return {
        "profiles": map_group("profiles"),
        "contests": map_group("contests"),
        "events": map_group("events"),
        "articles": build_article_ranking(legacy, hits),
        "clickEvents": click_rankings["all"],
        "articleClicks": click_rankings["articles"],
        "mvClicks": click_rankings["mv"],
        "eventClicks": event_click_rankings,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--legacy", type=Path, default=DEFAULT_LEGACY)
    parser.add_argument("--days", type=int, default=30, help="GoatCounter date range; default: 30")
    parser.add_argument("--ingest-url", default=os.environ.get("ANALYTICS_API_URL", "").strip(), help="Optional backend base URL for MongoDB snapshot ingest")
    args = parser.parse_args()

    site = os.environ.get("GOATCOUNTER_SITE", "").strip()
    token = os.environ.get("GOATCOUNTER_API_TOKEN", "").strip()
    if not site or not token:
        print("ERROR: set GOATCOUNTER_SITE and GOATCOUNTER_API_TOKEN", file=sys.stderr)
        return 2
    if args.days < 1 or args.days > 3650:
        print("ERROR: --days must be between 1 and 3650", file=sys.stderr)
        return 2
    if not args.legacy.exists():
        print(f"ERROR: legacy file not found: {args.legacy}", file=sys.stderr)
        return 2

    try:
        legacy = json.loads(args.legacy.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"ERROR: cannot read legacy JSON: {exc}", file=sys.stderr)
        return 2

    end = now_utc()
    start = end - timedelta(days=args.days)
    total_params = {
        "start": iso_hour(start),
        "end": iso_hour(end),
    }
    yesterday_params = vietnam_yesterday_params()
    hits_params = {
        "start": iso_hour(start),
        "end": iso_hour(end),
        # GoatCounter API documents a maximum of 100 pages for this endpoint.
        "limit": 100,
        "path_by_name": "true",
    }
    base = f"https://{site}/api/v0"

    try:
        # Validate the credential before requesting the larger statistics payloads.
        api_get(base, token, "/me")
        total_payload = api_get(base, token, "/stats/total", total_params)
        yesterday_payload = api_get(base, token, "/stats/total", yesterday_params)
        hits_payload = api_get(base, token, "/stats/hits", hits_params)
    except RuntimeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    hits = hits_payload.get("stats") or hits_payload.get("hits") or []
    if not isinstance(hits, list):
        hits = []

    typed_hits = [item for item in hits if isinstance(item, dict)]
    click_rankings = build_click_rankings(typed_hits)
    event_click_rankings = build_event_click_rankings(typed_hits)
    total_pageviews = sum(hit_pageviews(item) for item in hits if isinstance(item, dict))
    total_visitors = number(yesterday_payload.get("total"))
    event_items = [
        item for item in hits
        if isinstance(item, dict) and parse_click_event_path(hit_path(item))
    ]
    events = {}
    for item in event_items:
        event_path = hit_path(item).lstrip("/")
        name = event_path.removeprefix("event/") or "unknown"
        events[name] = events.get(name, 0) + hit_pageviews(item)

    document = {
        "schemaVersion": 1,
        "source": "goatcounter",
        "updatedAt": now_utc().astimezone().isoformat(timespec="seconds"),
        "period": {"from": start.date().isoformat(), "to": end.date().isoformat()},
        "yesterday": {
            "date": yesterday_params["start"][:10],
            "from": yesterday_params["start"],
            "to": yesterday_params["end"],
        },
        "metrics": {
            "pageviews": total_pageviews,
            "visitors": total_visitors,
            "visitorsYesterday": total_visitors,
            "visitorsPeriod": number(total_payload.get("total")),
            "sourceTotal": total_payload.get("total"),
            "sourceTotalEvents": total_payload.get("total_events"),
        },
        "events": events,
        "rankings": build_rankings(legacy, typed_hits),
        "clickRankings": {
            **click_rankings,
            "events": event_click_rankings,
        },
        "notes": [
            "GoatCounter statistics for the configured date range.",
            "The visitors KPI is the GoatCounter total for the previous Vietnam calendar day.",
            "Click rankings include event/article/<id> and event/mv/<id> paths (with or without a legacy leading slash); event rankings combine both paths by event ID.",
            "Article rankings include tracked Wiki HTML pages except Member/ profiles and Contest/ pages.",
            "The API token is not stored in this file.",
        ],
    }

    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_name(f".{args.output.name}.tmp")
    temporary.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(args.output)
    print(f"Wrote {args.output} ({len(hits)} paths, {total_pageviews} pageviews)")
    if args.ingest_url:
        ingest_token = os.environ.get('ANALYTICS_INGEST_TOKEN', '').strip()
        if not ingest_token:
            print('ERROR: ANALYTICS_INGEST_TOKEN is required when --ingest-url is set', file=sys.stderr)
            return 2
        try:
            result = api_post_snapshot(args.ingest_url, ingest_token, document)
        except RuntimeError as exc:
            print(f'ERROR: {exc}', file=sys.stderr)
            return 1
        print(f"MongoDB analytics snapshot ingested ({result.get('events', 0)} events)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
