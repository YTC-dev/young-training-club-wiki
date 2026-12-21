#!/usr/bin/env python3
"""Quick health check for the YTC Render API.

Default mode is read-only. It checks the production page-views endpoint and
validates the JSON response without exposing credentials or mutating counters.
Use --write-check only when an explicit POST smoke test is desired; it records
one page view and should not be used by an uptime monitor.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

DEFAULT_BASE_URL = "https://young-training-club-wiki-pmuy.onrender.com"
DEFAULT_TIMEOUT = 15


def request_json(url: str, method: str = "GET", body: dict | None = None, timeout: int = DEFAULT_TIMEOUT):
    payload = None if body is None else json.dumps(body).encode("utf-8")
    headers = {
        "Accept": "application/json",
        "User-Agent": "YTC-Render-Health-Check/1.0",
    }
    if payload is not None:
        headers["Content-Type"] = "application/json"
    request = Request(url, data=payload, headers=headers, method=method)
    started = time.perf_counter()
    try:
        with urlopen(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8")
            elapsed_ms = round((time.perf_counter() - started) * 1000)
            return response.status, json.loads(raw), elapsed_ms
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:160].replace("\n", " ")
        raise RuntimeError(f"HTTP {exc.code}: {detail}") from exc
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise RuntimeError(str(exc)) from exc


def check_read_endpoint(base_url: str, timeout: int) -> None:
    url = f"{base_url.rstrip('/')}/api/page-views?all=1"
    status, data, elapsed_ms = request_json(url, timeout=timeout)
    total_hits = data.get("total_hits") if isinstance(data, dict) else None
    if status != 200 or not isinstance(total_hits, (int, float)) or total_hits < 0:
        raise RuntimeError(f"unexpected response: status={status}, payload={data!r}")
    print(f"PASS GET /api/page-views?all=1 status={status} total_hits={int(total_hits)} latency_ms={elapsed_ms}")


def check_write_endpoint(base_url: str, timeout: int) -> None:
    url = f"{base_url.rstrip('/')}/api/page-views"
    status, data, elapsed_ms = request_json(
        url,
        method="POST",
        body={"page": "_health-check"},
        timeout=timeout,
    )
    if status < 200 or status >= 300:
        raise RuntimeError(f"unexpected POST status={status}, payload={data!r}")
    print(f"PASS POST /api/page-views status={status} latency_ms={elapsed_ms} (counter mutated)")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="Render API base URL")
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT, help="Request timeout in seconds")
    parser.add_argument(
        "--write-check",
        action="store_true",
        help="Also POST a smoke-test page view; this increments the counter",
    )
    args = parser.parse_args()

    try:
        check_read_endpoint(args.base_url, args.timeout)
        if args.write_check:
            check_write_endpoint(args.base_url, args.timeout)
    except RuntimeError as exc:
        print(f"FAIL Render API health check: {exc}", file=sys.stderr)
        return 1
    print("HEALTHY")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
