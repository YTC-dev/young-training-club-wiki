#!/usr/bin/env python3
"""Synchronize GoatCounter analytics into Asset/analytics-current.json.

This is the user-facing entry point for the scheduled/local sync. The actual
API fetching, ranking aggregation, validation and atomic file replacement live
in fetch_goatcounter_analytics.py so there is only one implementation.

Required environment variables:
  GOATCOUNTER_SITE       Example: ytc-dev.goatcounter.com
  GOATCOUNTER_API_TOKEN  GoatCounter API token

Examples:
  PowerShell:
    $env:GOATCOUNTER_SITE = 'ytc-dev.goatcounter.com'
    $env:GOATCOUNTER_API_TOKEN = '...'
    python .\sync_goatcounter_analytics.py

  Custom range/output:
    python .\sync_goatcounter_analytics.py --days 30 \
      --legacy Asset/analytics-legacy.json \
      --output Asset/analytics-current.json

The token is read from the environment and is never written to the snapshot.
"""

from __future__ import annotations

from fetch_goatcounter_analytics import main


if __name__ == "__main__":
    raise SystemExit(main())
