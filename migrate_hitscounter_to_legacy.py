#!/usr/bin/env python3
"""Migrate the current hitscounter.dev data used by wiki-stats.html.

Examples:
    python migrate_hitscounter_to_legacy.py --dry-run
    python migrate_hitscounter_to_legacy.py --fetch-live --force
    python migrate_hitscounter_to_legacy.py --fetch-live --output Asset/analytics-legacy.json

The script:
- reads tracking lists from wiki-stats.html;
- optionally fetches hitscounter.dev/api/history for every tracked URL;
- preserves the existing WIKI_STATS_DATA snapshot when available;
- writes one normalized legacy JSON file;
- creates a timestamped backup before replacing an existing output file.

No GoatCounter data is fetched or modified.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

DEFAULT_HTML = Path("wiki-stats.html")
DEFAULT_OUTPUT = Path("Asset/analytics-legacy.json")
API_TEMPLATE = "https://hitscounter.dev/api/history?url={}"
VISITOR_URL = "https://ytc-dev.github.io/young-training-club-wiki/?metric=unique_visitors"
CANONICAL_BASE = "https://ytc-dev.github.io/young-training-club-wiki"
EXPECTED_MINIMUMS = {
    "profiles": 1,
    "contests": 1,
    "articles": 1,
    "events": 1,
}


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def json_loads_or_none(value: str) -> Any:
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return None


def extract_balanced(text: str, start: int, opening: str = "[", closing: str = "]") -> str:
    """Return a balanced JS array/object, ignoring brackets inside quoted strings."""
    depth = 0
    quote_char: str | None = None
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if quote_char:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote_char:
                quote_char = None
            continue
        if char in ("'", '"', "`"):
            quote_char = char
            continue
        if char == opening:
            depth += 1
        elif char == closing:
            depth -= 1
            if depth == 0:
                return text[start : index + 1]
    raise ValueError(f"Unbalanced JavaScript structure starting at {start}")


def find_assignment(text: str, name: str, opening: str = "[", closing: str = "]") -> str | None:
    match = re.search(rf"\b{re.escape(name)}\s*=\s*", text)
    if not match:
        return None
    start = text.find(opening, match.end())
    if start < 0:
        return None
    return extract_balanced(text, start, opening, closing)


def parse_js_string(value: str) -> str:
    # The tracked arrays use simple single-quoted JS strings. json.loads handles
    # the converted double-quoted form for ordinary values.
    value = value.strip()
    if value.startswith("'") and value.endswith("'"):
        body = value[1:-1]
        # Decode only JavaScript escapes without round-tripping UTF-8 through
        # unicode_escape, which would corrupt Vietnamese characters.
        return re.sub(
            r"\\(['\\nrt])",
            lambda match: {"'": "'", "\\": "\\", "n": "\n", "r": "\r", "t": "\t"}[match.group(1)],
            body,
        )
    if value.startswith('"') and value.endswith('"'):
        parsed = json_loads_or_none(value)
        return parsed if isinstance(parsed, str) else value[1:-1]
    return value


def parse_object_fields(array_text: str) -> list[dict[str, str]]:
    """Parse the small tracking arrays used in this page without executing JS."""
    objects: list[dict[str, str]] = []
    object_pattern = re.compile(r"\{([^{}]*)\}")
    field_pattern = re.compile(r"([A-Za-z_$][\w$]*)\s*:\s*('(?:\\.|[^'])*'|\"(?:\\.|[^\"])*\")")
    for match in object_pattern.finditer(array_text):
        fields: dict[str, str] = {}
        for field_match in field_pattern.finditer(match.group(1)):
            fields[field_match.group(1)] = parse_js_string(field_match.group(2))
        if fields.get("url") or fields.get("trackUrl"):
            if fields.get("trackUrl"):
                fields["trackUrl"] = fields["trackUrl"]
            elif fields.get("url"):
                fields["trackUrl"] = f"{CANONICAL_BASE}/{fields['url'].lstrip('/')}"
            objects.append(fields)
    return objects


def parse_profile_list(text: str) -> list[dict[str, str]]:
    """PROFILE_TRACKING_LIST is valid JSON in the current wiki-stats.html."""
    raw = find_assignment(text, "PROFILE_TRACKING_LIST")
    if not raw:
        return []
    parsed = json_loads_or_none(raw)
    if not isinstance(parsed, list):
        return []
    return [item for item in parsed if isinstance(item, dict) and item.get("trackUrl")]


def parse_tracking_lists(text: str) -> dict[str, list[dict[str, str]]]:
    result = {"profiles": parse_profile_list(text)}
    for key, js_name in (
        ("contests", "CONTEST_TRACKING_LIST"),
        ("articles", "ARTICLE_TRACKING_LIST"),
        ("events", "EVENT_TRACKING_LIST"),
    ):
        raw = find_assignment(text, js_name)
        result[key] = parse_object_fields(raw or "[]")
    return result


def validate_tracking_lists(lists: dict[str, list[dict[str, str]]]) -> list[str]:
    """Return compatibility warnings instead of silently accepting missing lists."""
    warnings: list[str] = []
    for group, minimum in EXPECTED_MINIMUMS.items():
        count = len(lists.get(group, []))
        if count < minimum:
            warnings.append(
                f"{group}: found {count} item(s), expected at least {minimum}; "
                "check the JavaScript list name/format in wiki-stats.html"
            )

    seen: dict[str, list[str]] = {}
    for group, items in lists.items():
        for item in items:
            url = item.get("trackUrl")
            if url:
                seen.setdefault(url, []).append(group)
    duplicates = [url for url, groups in seen.items() if len(groups) > 1]
    if duplicates:
        warnings.append(
            f"{len(duplicates)} URL(s) occur in multiple groups; totalHits will count each URL once"
        )
    return warnings


def parse_existing_snapshot(text: str) -> dict[str, Any] | None:
    """Extract the JSON-compatible WIKI_STATS_DATA object before JS methods."""
    match = re.search(r"\bconst\s+WIKI_STATS_DATA\s*=\s*\{", text)
    if not match:
        return None
    start = text.find("{", match.start())
    try:
        raw = extract_balanced(text, start, "{", "}")
    except ValueError:
        return None

    # The object contains JavaScript expressions for some ranking groups, so
    # extract only the stable scalar fields and the literal profile snapshot.
    launch = re.search(r"launchDate\s*:\s*'([^']+)'", raw)
    total = re.search(r"totalViewsSnapshot\s*:\s*(\d+)", raw)
    visitors = re.search(r"visitorsSnapshot\s*:\s*(\d+)", raw)
    content = re.search(r"totalContent\s*:\s*(\d+)", raw)
    profiles_match = re.search(r"profiles\s*:\s*\[", raw)
    profiles: list[dict[str, Any]] = []
    if profiles_match:
        start_profiles = raw.find("[", profiles_match.start())
        try:
            profile_raw = extract_balanced(raw, start_profiles)
            parsed_profiles = json_loads_or_none(profile_raw)
            if isinstance(parsed_profiles, list):
                profiles = parsed_profiles
        except ValueError:
            pass

    return {
        "launchDate": launch.group(1) if launch else None,
        "totalViewsSnapshot": int(total.group(1)) if total else None,
        "visitorsSnapshot": int(visitors.group(1)) if visitors else None,
        "totalContent": int(content.group(1)) if content else None,
        "rankings": {"profiles": profiles},
    }


def http_json(url: str, timeout: float) -> Any:
    request = Request(url, headers={"User-Agent": "YTC-Wiki-Analytics-Migrator/1.0"})
    with urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def fetch_hits(track_url: str, retries: int, timeout: float, delay: float) -> tuple[int | None, str | None]:
    last_error: str | None = None
    for attempt in range(retries + 1):
        try:
            payload = http_json(API_TEMPLATE.format(quote(track_url, safe="")), timeout)
            value = payload.get("total_hits") if isinstance(payload, dict) else None
            hits = int(value)
            if hits >= 0:
                return hits, None
            last_error = "negative total_hits"
        except (HTTPError, URLError, TimeoutError, ValueError, json.JSONDecodeError) as exc:
            last_error = str(exc)
        if attempt < retries:
            time.sleep(delay * (attempt + 1))
    return None, last_error or "unknown error"


def fetch_all(items: Iterable[dict[str, str]], args: argparse.Namespace) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    unique: dict[str, dict[str, str]] = {}
    for item in items:
        url = item.get("trackUrl")
        if url:
            unique[url] = item

    results: list[dict[str, Any]] = []
    failures: list[dict[str, str]] = []
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {
            pool.submit(fetch_hits, url, args.retries, args.timeout, args.delay): (url, item)
            for url, item in unique.items()
        }
        for completed in as_completed(futures):
            url, item = futures[completed]
            hits, error = completed.result()
            record = dict(item)
            record["views"] = hits
            record["source"] = "hitscounter.dev"
            record["valueSource"] = "hitscounter-live" if hits is not None else "unavailable"
            if hits is None:
                failures.append({"trackUrl": url, "error": error or "request failed"})
            results.append(record)
            print(f"{'OK ' if hits is not None else 'ERR'} {hits if hits is not None else '-':>6} {url}")
    results.sort(key=lambda item: (-1 if item.get("views") is None else -int(item["views"]), item.get("name", "")))
    return results, failures


def group_records(records: list[dict[str, Any]], lists: dict[str, list[dict[str, str]]]) -> dict[str, list[dict[str, Any]]]:
    by_url = {item.get("trackUrl"): item for item in records}
    grouped: dict[str, list[dict[str, Any]]] = {}
    for group, items in lists.items():
        group_records_: list[dict[str, Any]] = []
        for item in items:
            value = by_url.get(item.get("trackUrl"), dict(item, views=None, source="hitscounter.dev"))
            group_records_.append(value)
        group_records_.sort(key=lambda item: (-1 if item.get("views") is None else -int(item["views"]), item.get("name", "")))
        grouped[group] = group_records_
    return grouped


def load_existing_output(output: Path) -> dict[str, Any] | None:
    if not output.exists():
        return None
    try:
        value = json.loads(output.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else None
    except (OSError, json.JSONDecodeError):
        return None


def merge_previous_views(
    groups: dict[str, list[dict[str, Any]]],
    previous: dict[str, Any] | None,
) -> dict[str, list[dict[str, Any]]]:
    """Keep the last known page value when today's read-only request fails."""
    if not previous:
        return groups
    previous_pages = previous.get("pages")
    if not isinstance(previous_pages, dict):
        return groups
    for items in groups.values():
        for item in items:
            url = item.get("trackUrl")
            if item.get("views") is None and url in previous_pages:
                old_value = previous_pages.get(url)
                if isinstance(old_value, int) and old_value >= 0:
                    item["views"] = old_value
                    item["valueSource"] = "previous-legacy-json"
    return groups


def update_daily_history(
    previous: dict[str, Any] | None,
    document: dict[str, Any],
) -> list[dict[str, Any]]:
    today = document["capturedAt"][:10]
    old_history = previous.get("dailyHistory", []) if previous else []
    history = [item for item in old_history if isinstance(item, dict) and item.get("date") != today]
    history.append({
        "date": today,
        "capturedAt": document["capturedAt"],
        "totalHits": document["metrics"].get("totalHits"),
        "fetchedUniqueHits": document["metrics"].get("fetchedUniqueHits"),
        "uniqueVisitors": document["metrics"].get("uniqueVisitors"),
        "fetchComplete": document["metrics"].get("fetchComplete", False),
        "failedRequests": len(document["migration"].get("failedRequests", [])),
    })
    return sorted(history, key=lambda item: item.get("date", ""))


def build_document(
    html_path: Path,
    fetch_live: bool,
    args: argparse.Namespace,
    previous: dict[str, Any] | None = None,
) -> dict[str, Any]:
    text = html_path.read_text(encoding="utf-8")
    lists = parse_tracking_lists(text)
    compatibility_warnings = validate_tracking_lists(lists)
    for warning in compatibility_warnings:
        print(f"WARNING: {warning}", file=sys.stderr)
    existing = parse_existing_snapshot(text)
    all_items = [item for group in lists.values() for item in group]

    if fetch_live:
        records, failures = fetch_all(all_items, args)
        groups = group_records(records, lists)
        visitor_hits, visitor_error = fetch_hits(VISITOR_URL, args.retries, args.timeout, args.delay)
    else:
        failures = []
        visitor_hits = None
        visitor_error = None
        groups = {
            group: [dict(item, views=None, source="hitscounter.dev") for item in items]
            for group, items in lists.items()
        }

    groups = merge_previous_views(groups, previous)

    # Some pages intentionally appear in more than one presentation group
    # (for example events/articles). Count each canonical URL once.
    unique_pages: dict[str, dict[str, Any]] = {}
    for group in groups.values():
        for item in group:
            url = item.get("trackUrl")
            if url and url not in unique_pages:
                unique_pages[url] = item
    fetched_total_hits = sum(
        int(item["views"])
        for item in unique_pages.values()
        if item.get("views") is not None and item.get("valueSource") == "hitscounter-live"
    )
    failed_requests = [item for item in unique_pages.values() if item.get("views") is None]
    fetch_complete = fetch_live and not failed_requests and not failures
    snapshot_total = (
        (previous or {}).get("metrics", {}).get("totalHits")
        if previous
        else (existing or {}).get("totalViewsSnapshot")
    )
    merged_total_hits = fetched_total_hits if not failed_requests else snapshot_total
    document: dict[str, Any] = {
        "schemaVersion": 1,
        "source": "hitscounter.dev",
        "capturedAt": now_iso(),
        "period": {
            "from": existing.get("launchDate") if existing else None,
            "to": datetime.now().astimezone().date().isoformat(),
        },
        "metrics": {
            # Do not label a partial fetch as a complete historical total.
            "totalHits": merged_total_hits,
            "fetchedUniqueHits": fetched_total_hits if fetch_live else None,
            "fetchComplete": fetch_complete,
            "uniqueVisitors": visitor_hits,
        },
        "pages": {
            item["trackUrl"]: item.get("views")
            for group in groups.values()
            for item in group
            if item.get("trackUrl")
        },
        "rankings": groups,
        "migration": {
            "htmlSource": str(html_path),
            "trackedItems": len(all_items),
            "uniqueTrackedUrls": len(unique_pages),
            "fetchLive": fetch_live,
            "failedRequests": failures,
            "visitorRequestError": visitor_error,
            "compatibilityWarnings": compatibility_warnings,
        },
        "legacySnapshotFromHtml": existing,
        "notes": [
            "Historical snapshot migrated from hitscounter.dev.",
            "Do not add these values to GoatCounter visitors; the measurement methods differ.",
            "A null views value means the live history request failed or was not fetched.",
        ],
    }
    document["dailyHistory"] = update_daily_history(previous, document)
    return document


def write_output(document: dict[str, Any], output: Path, force: bool, backup: bool = True) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists() and not force:
        raise FileExistsError(f"Output already exists: {output}. Use --force to replace it.")
    if output.exists() and backup:
        backup = output.with_name(f"{output.stem}.backup-{datetime.now().strftime('%Y%m%d-%H%M%S')}{output.suffix}")
        backup.write_bytes(output.read_bytes())
        print(f"Backup created: {backup}")
    temporary = output.with_name(f".{output.name}.tmp")
    temporary.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(output)
    print(f"Wrote: {output}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--html", type=Path, default=DEFAULT_HTML, help="Path to wiki-stats.html")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Output analytics-legacy.json path")
    parser.add_argument("--fetch-live", action="store_true", help="Fetch current values from hitscounter.dev")
    parser.add_argument("--daily", action="store_true", help="Fetch live values, merge prior JSON values, append dailyHistory, and replace output safely")
    parser.add_argument("--dry-run", action="store_true", help="Parse and report only; do not write output")
    parser.add_argument("--force", action="store_true", help="Replace an existing output after creating a backup")
    parser.add_argument("--no-backup", action="store_true", help="Do not create a timestamped backup when replacing output")
    parser.add_argument("--workers", type=int, default=2, help="Concurrent requests; default: 2")
    parser.add_argument("--retries", type=int, default=2, help="Retries per request; default: 2")
    parser.add_argument("--timeout", type=float, default=8.0, help="HTTP timeout in seconds; default: 8")
    parser.add_argument("--delay", type=float, default=0.5, help="Delay between retries in seconds; default: 0.5")
    args = parser.parse_args()

    if not args.html.exists():
        print(f"ERROR: HTML file not found: {args.html}", file=sys.stderr)
        return 2
    if args.workers < 1 or args.retries < 0:
        print("ERROR: --workers must be >= 1 and --retries must be >= 0", file=sys.stderr)
        return 2

    text = args.html.read_text(encoding="utf-8")
    lists = parse_tracking_lists(text)
    counts = ", ".join(f"{key}={len(value)}" for key, value in lists.items())
    print(f"Tracking lists found: {counts}")

    previous = load_existing_output(args.output)
    fetch_live = args.fetch_live or args.daily
    document = build_document(args.html, fetch_live, args, previous)
    if args.dry_run:
        print(json.dumps({
            "capturedAt": document["capturedAt"],
            "fetchLive": args.fetch_live,
            "trackedItems": document["migration"]["trackedItems"],
            "legacyTotalHits": document["metrics"]["totalHits"],
            "failedRequests": len(document["migration"]["failedRequests"]),
            "output": str(args.output),
        }, ensure_ascii=False, indent=2))
        return 0

    try:
        write_output(document, args.output, args.force or args.daily, backup=not args.no_backup)
    except FileExistsError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
