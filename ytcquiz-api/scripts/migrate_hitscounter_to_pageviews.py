#!/usr/bin/env python3
"""Migrate hitscounter.dev totals into MongoDB collection page_views.

The script scans HTML files for data-hits-endpoint URLs, reads each URL's
hitscounter.dev history JSON, converts the tracked URL to a Wiki-relative page
path, and upserts {page, hits, lastViewedAt} into the page_views collection.

Safe defaults:
- --dry-run is the default; no MongoDB write is performed.
- MongoDB writes use $max, so re-running cannot lower an existing counter.
- Requests are retried and throttled.
- No MongoDB URI is written to disk or passed to the frontend.

Examples:
    python scripts/migrate_hitscounter_to_pageviews.py --dry-run
    python scripts/migrate_hitscounter_to_pageviews.py --apply
    python scripts/migrate_hitscounter_to_pageviews.py --apply --html-root ..

Required for --apply:
    PAGE_VIEWS_MONGO_URI=mongodb+srv://...

Optional:
    PAGE_VIEWS_DB=ytcwiki_pageviews_production
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, unquote, urlparse
from urllib.request import Request, urlopen

try:
    from pymongo import MongoClient
except ImportError:  # pragma: no cover - friendly CLI error
    MongoClient = None  # type: ignore[assignment]

HITSCOUNTER_HOST = "hitscounter.dev"
DEFAULT_SITE_HOST = "ytc-dev.github.io"
DEFAULT_SITE_PREFIX = "/young-training-club-wiki/"


def load_dotenv_file(path: Path) -> None:
    """Load simple KEY=value lines without overriding existing environment variables."""
    if not path.exists():
        return
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        print(f"WARN cannot read env file {path}: {exc}", file=sys.stderr)
        return
    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if key.startswith("export "):
            key = key[7:].strip()
        if not key or key in os.environ:
            continue
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        os.environ[key] = value


@dataclass(frozen=True)
class Candidate:
    source_file: str
    tracked_url: str
    page: str


class HitsEndpointParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.urls: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        value = attributes.get("data-hits-endpoint")
        if value and HITSCOUNTER_HOST in value:
            self.urls.append(value)


def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html-root", type=Path, default=Path("."), help="Wiki root to scan")
    parser.add_argument("--site-host", default=DEFAULT_SITE_HOST)
    parser.add_argument("--site-prefix", default=DEFAULT_SITE_PREFIX)
    parser.add_argument("--db", default=os.getenv("PAGE_VIEWS_DB", "ytcwiki_pageviews_production"))
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--retries", type=int, default=3)
    parser.add_argument("--timeout", type=float, default=15.0)
    parser.add_argument("--delay", type=float, default=0.25, help="Minimum delay between requests per worker")
    parser.add_argument("--apply", action="store_true", help="Write to MongoDB; otherwise dry-run")
    parser.add_argument("--allow-external", action="store_true", help="Allow scanning URLs outside site-host")
    return parser.parse_args()


def decode_tracked_url(endpoint: str) -> str | None:
    parsed = urlparse(endpoint)
    query = parse_qs(parsed.query)
    values = query.get("url")
    if not values:
        return None
    value = unquote(values[0]).strip()
    parsed_value = urlparse(value)
    if parsed_value.scheme not in {"http", "https"} or not parsed_value.netloc:
        return None
    return value


def to_page_path(tracked_url: str, site_host: str, site_prefix: str, allow_external: bool) -> str | None:
    parsed = urlparse(tracked_url)
    if not allow_external and parsed.hostname != site_host:
        return None
    path = unquote(parsed.path or "/")
    prefix = "/" + site_prefix.strip("/") + "/"
    if path.startswith(prefix):
        path = path[len(prefix):]
    else:
        path = path.lstrip("/")
    if not path:
        path = "index.html"
    if ".." in path.split("/"):
        return None
    return path


def discover_candidates(args: argparse.Namespace) -> list[Candidate]:
    found: dict[str, Candidate] = {}
    for html_file in args.html_root.rglob("*.html"):
        if any(part in {"node_modules", ".git"} for part in html_file.parts):
            continue
        try:
            parser = HitsEndpointParser()
            parser.feed(html_file.read_text(encoding="utf-8", errors="replace"))
        except OSError as exc:
            print(f"WARN cannot read {html_file}: {exc}", file=sys.stderr)
            continue
        for endpoint in parser.urls:
            tracked_url = decode_tracked_url(endpoint)
            if not tracked_url:
                print(f"WARN cannot decode URL in {html_file}: {endpoint}", file=sys.stderr)
                continue
            page = to_page_path(tracked_url, args.site_host, args.site_prefix, args.allow_external)
            if not page:
                print(f"WARN skipped external or unsafe URL: {tracked_url}", file=sys.stderr)
                continue
            found[tracked_url] = Candidate(str(html_file), tracked_url, page)
    return sorted(found.values(), key=lambda item: item.page)


def http_json(url: str, timeout: float) -> Any:
    request = Request(url, headers={"User-Agent": "YTC-Wiki-PageViews-Migrator/1.0"})
    with urlopen(request, timeout=timeout) as response:
        if response.status < 200 or response.status >= 300:
            raise RuntimeError(f"HTTP {response.status}")
        return json.loads(response.read().decode("utf-8"))


def fetch_counter(candidate: Candidate, args: argparse.Namespace) -> tuple[Candidate, int | None, datetime | None, str | None]:
    history_url = f"https://{HITSCOUNTER_HOST}/api/history?url={quote(candidate.tracked_url, safe='')}"
    error: str | None = None
    for attempt in range(args.retries + 1):
        try:
            payload = http_json(history_url, args.timeout)
            if not isinstance(payload, dict):
                raise ValueError("response is not an object")
            hits = int(payload["total_hits"])
            if hits < 0:
                raise ValueError("total_hits is negative")
            latest: datetime | None = None
            history = payload.get("history")
            if isinstance(history, list):
                dates = [str(row.get("hit_date")) for row in history if isinstance(row, dict) and row.get("hit_date")]
                if dates:
                    latest = datetime.fromisoformat(max(dates)).replace(tzinfo=timezone.utc)
            return candidate, hits, latest, None
        except (HTTPError, URLError, TimeoutError, KeyError, TypeError, ValueError, json.JSONDecodeError, RuntimeError) as exc:
            error = str(exc)
            if attempt < args.retries:
                time.sleep(args.delay * (attempt + 1))
    return candidate, None, None, error or "unknown error"


def fetch_all(candidates: list[Candidate], args: argparse.Namespace) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    workers = max(1, min(args.workers, 16))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(fetch_counter, item, args): item for item in candidates}
        for future in as_completed(futures):
            candidate, hits, latest, error = future.result()
            row = {
                "page": candidate.page,
                "tracked_url": candidate.tracked_url,
                "source_file": candidate.source_file,
                "hits": hits,
                "lastViewedAt": latest.isoformat() if latest else None,
                "error": error,
            }
            rows.append(row)
            status = f"OK {hits:>8}" if hits is not None else f"ERR {'-':>8}"
            print(f"{status} {candidate.page} <- {candidate.tracked_url}")
    return sorted(rows, key=lambda row: row["page"])


def write_mongodb(rows: list[dict[str, Any]], args: argparse.Namespace) -> int:
    if MongoClient is None:
        print("ERROR missing dependency: pip install pymongo", file=sys.stderr)
        return 2
    uri = os.getenv("PAGE_VIEWS_MONGO_URI")
    if not uri:
        print("ERROR set PAGE_VIEWS_MONGO_URI before --apply", file=sys.stderr)
        return 2

    client = MongoClient(uri, serverSelectionTimeoutMS=10000)
    try:
        client.admin.command("ping")
        collection = client[args.db]["page_views"]
        collection.create_index("page", unique=True)
        collection.create_index(
            [("hits", -1), ("lastViewedAt", -1), ("page", 1)],
            name="page_views_top_hits",
        )
        applied = 0
        for row in rows:
            if row["hits"] is None:
                continue
            last_viewed = row["lastViewedAt"]
            last_viewed_value = datetime.fromisoformat(last_viewed) if last_viewed else datetime.now(timezone.utc)
            # $max makes the migration idempotent and protects newer live data.
            result = collection.update_one(
                {"page": row["page"]},
                {
                    "$max": {"hits": int(row["hits"]), "lastViewedAt": last_viewed_value},
                    "$setOnInsert": {"page": row["page"]},
                },
                upsert=True,
            )
            if result.upserted_id is not None or result.modified_count:
                applied += 1
        print(f"MongoDB upsert complete: {applied} document(s) inserted/updated in {args.db}.page_views")
        return 0
    finally:
        client.close()


def main() -> int:
    # The script lives in ytcquiz-api/scripts, so the project .env is its parent.
    # Existing PowerShell/CI variables win because load_dotenv_file uses set-if-missing.
    load_dotenv_file(Path(__file__).resolve().parents[1] / ".env")
    args = parse_args()
    if not args.html_root.exists():
        print(f"ERROR html root does not exist: {args.html_root}", file=sys.stderr)
        return 2
    candidates = discover_candidates(args)
    print(f"Discovered {len(candidates)} unique hitscounter.dev URL(s). Captured at {iso_now()}.")
    if not candidates:
        print("Nothing to migrate. Check data-hits-endpoint attributes and --html-root.")
        return 0
    rows = fetch_all(candidates, args)
    successful = [row for row in rows if row["hits"] is not None]
    failed = [row for row in rows if row["hits"] is None]
    print(f"Fetched successfully: {len(successful)}; failed: {len(failed)}.")
    if failed:
        print("Failed rows are not written. Re-run after checking the endpoint or rate limit.", file=sys.stderr)
    if not args.apply:
        print("DRY-RUN: no MongoDB write performed. Add --apply to write using $max.")
        return 0 if not failed else 1
    if failed:
        print("ABORT: --apply requires every discovered counter to be fetched successfully.", file=sys.stderr)
        return 1
    return write_mongodb(rows, args)


if __name__ == "__main__":
    raise SystemExit(main())
