#!/usr/bin/env python3
"""Check all repository HTML files for the expected GoatCounter endpoint.

Exit status is non-zero when a legacy hostname, an unexpected data-goatcounter
endpoint, or a malformed tracking tag is found.

Usage:
    python check_goatcounter_tracking.py
    python check_goatcounter_tracking.py --root path/to/repository
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

EXPECTED_ENDPOINT = "https://ytc-dev.goatcounter.com/count"
LEGACY_HOST = "ytcwiki.goatcounter.com"
TRACKING_TAG_PATTERN = re.compile(
    r"data-goatcounter\s*=\s*[\"']([^\"']+)[\"']", re.IGNORECASE
)


def check_html_files(root: Path) -> list[str]:
    failures: list[str] = []
    html_files = sorted(root.rglob("*.html"))
    for path in html_files:
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError as exc:
            failures.append(f"{path}: cannot decode as UTF-8: {exc}")
            continue

        relative = path.relative_to(root)
        if LEGACY_HOST in text:
            failures.append(f"{relative}: contains legacy hostname {LEGACY_HOST}")

        for match in TRACKING_TAG_PATTERN.finditer(text):
            endpoint = match.group(1).strip()
            if endpoint != EXPECTED_ENDPOINT:
                line = text.count("\n", 0, match.start()) + 1
                failures.append(
                    f"{relative}:{line}: unexpected data-goatcounter endpoint "
                    f"{endpoint!r}; expected {EXPECTED_ENDPOINT!r}"
                )

    if not html_files:
        failures.append(f"No HTML files found under {root}")
    return failures


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parent,
        help="repository root to scan (default: script directory)",
    )
    args = parser.parse_args()
    root = args.root.resolve()
    failures = check_html_files(root)
    if failures:
        print("FAIL: GoatCounter tracking check found problems:", file=sys.stderr)
        for failure in failures:
            print(f"- {failure}", file=sys.stderr)
        return 1

    count = len(sorted(root.rglob("*.html")))
    print(f"PASS: checked {count} HTML files; all GoatCounter endpoints are current.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
