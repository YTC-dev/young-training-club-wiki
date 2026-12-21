#!/usr/bin/env python3
"""Fetch the latest GoatCounter analytics and ingest the snapshot into MongoDB.

Required environment variables:
  GOATCOUNTER_SITE
  GOATCOUNTER_API_TOKEN
  ANALYTICS_API_URL       Backend base URL, for example https://api.example.com
  ANALYTICS_INGEST_TOKEN  Token accepted by POST /api/analytics/snapshot

Examples:
  PowerShell:
    $env:GOATCOUNTER_SITE = 'ytc-dev.goatcounter.com'
    $env:GOATCOUNTER_API_TOKEN = '...'
    $env:ANALYTICS_API_URL = 'https://young-training-club-wiki-pmuy.onrender.com'
    $env:ANALYTICS_INGEST_TOKEN = '...'
    python .\refresh_analytics_snapshot.py

  Custom range:
    python .\refresh_analytics_snapshot.py --days 7
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent
FETCH_SCRIPT = ROOT / "fetch_goatcounter_analytics.py"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", type=int, default=30, help="GoatCounter date range; default: 30")
    parser.add_argument("--output", type=Path, default=ROOT / "Asset/analytics-current.json")
    parser.add_argument("--legacy", type=Path, default=ROOT / "Asset/analytics-legacy.json")
    parser.add_argument(
        "--api-url",
        default=os.environ.get("ANALYTICS_API_URL", "").strip(),
        help="Backend base URL; defaults to ANALYTICS_API_URL",
    )
    args = parser.parse_args()
    required = {
        "GOATCOUNTER_SITE": os.environ.get("GOATCOUNTER_SITE", "").strip(),
        "GOATCOUNTER_API_TOKEN": os.environ.get("GOATCOUNTER_API_TOKEN", "").strip(),
        "ANALYTICS_INGEST_TOKEN": os.environ.get("ANALYTICS_INGEST_TOKEN", "").strip(),
    }
    missing = [name for name, value in required.items() if not value]
    if not args.api_url:
        missing.append("ANALYTICS_API_URL or --api-url")
    if missing:
        print(f"ERROR: missing required configuration: {', '.join(missing)}", file=sys.stderr)
        return 2
    if not FETCH_SCRIPT.exists():
        print(f"ERROR: fetch script not found: {FETCH_SCRIPT}", file=sys.stderr)
        return 2

    command = [
        sys.executable,
        str(FETCH_SCRIPT),
        "--days",
        str(args.days),
        "--legacy",
        str(args.legacy),
        "--output",
        str(args.output),
        "--ingest-url",
        args.api_url,
    ]
    completed = subprocess.run(command, cwd=ROOT, env=os.environ.copy())
    if completed.returncode:
        return completed.returncode
    print("GoatCounter snapshot fetched and ingested into MongoDB successfully.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
