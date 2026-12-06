#!/usr/bin/env python3
"""Local contract test for wiki-stats click-event ranking rendering.

This is dependency-free: it loads wiki-stats.html, checks the rendering hooks,
and simulates the same sort/normalisation contract with fixture events.
"""

from __future__ import annotations

import argparse
import html
import json
from pathlib import Path


FIXTURE_EVENTS = [
    {
        "id": "recap-alpha",
        "name": "RECAP Alpha",
        "meta": "Xem chi tiết + MV Recap",
        "clicks": 8,
        "url": "news.html#global-search-activity-recap-alpha",
    },
    {
        "id": "activity-beta",
        "name": "Hoạt động Beta",
        "meta": "Xem chi tiết",
        "clicks": 12,
        "url": "news.html#global-search-activity-activity-beta",
    },
    {
        "id": "recap-gamma",
        "name": "RECAP Gamma",
        "meta": "MV Recap",
        "clicks": 5,
        "url": "news.html#global-search-activity-recap-gamma",
    },
    {
        "id": "activity-delta",
        "name": "Hoạt động Delta",
        "meta": "Xem chi tiết",
        "clicks": 10,
        "url": "news.html#global-search-activity-activity-delta",
    },
    {
        "id": "recap-epsilon",
        "name": "RECAP Epsilon",
        "meta": "Xem chi tiết + MV Recap",
        "clicks": 7,
        "url": "news.html#global-search-activity-recap-epsilon",
    },
    {
        "id": "activity-zeta",
        "name": "Hoạt động Zeta",
        "meta": "Xem chi tiết",
        "clicks": 2,
        "url": "news.html#global-search-activity-activity-zeta",
    },
]


def simulate_rows(events: list[dict]) -> list[dict]:
    ranked = sorted(events, key=lambda item: (-int(item.get("clicks", 0)), item["id"]))
    return [
        {
            "rank": index + 1,
            "name": str(item["name"]),
            "meta": str(item["meta"]),
            "clicks": int(item["clicks"]),
            "url": str(item["url"]),
        }
        for index, item in enumerate(ranked[:5])
    ]


def load_fixture_events(path: Path | None) -> tuple[list[dict], list[dict]]:
    if path is None:
        return FIXTURE_EVENTS, []
    payload = json.loads(path.read_text(encoding="utf-8"))
    events = payload.get("clickRankings", {}).get("events", [])
    articles = payload.get("rankings", {}).get("articles", [])
    if not isinstance(events, list) or not isinstance(articles, list):
        raise SystemExit("FAIL fixture must contain clickRankings.events and rankings.articles arrays")
    return events, articles


def render_fixture_html(rows: list[dict]) -> str:
    body = "\n".join(
        f'<tr><th>#{row["rank"]}</th><td>{html.escape(row["name"])}</td>'
        f'<td>{html.escape(row["meta"])}</td><td>{row["clicks"]} click</td>'
        f'<td><a href="{html.escape(row["url"])}">Xem chi tiết →</a></td></tr>'
        for row in rows
    )
    return (
        '<table><caption>Top 5 Sự kiện có nút liên kết được click nhiều nhất</caption>'
        '<thead><tr><th>Hạng</th><th>Sự kiện</th><th>Nút được click</th>'
        '<th>Lượt click</th><th>Liên kết</th></tr></thead>'
        f'<tbody id="tbody-events">{body}</tbody></table>'
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, default=Path("wiki-stats.html"))
    parser.add_argument("--fixture-json", type=Path, help="full analytics fixture JSON")
    parser.add_argument("--json", action="store_true", help="Print simulated rows as JSON")
    args = parser.parse_args()

    source = args.html.read_text(encoding="utf-8")
    required_markers = {
        "clickRankings.events": "current?.clickRankings?.events",
        "event table body": 'id="tbody-events"',
        "click caption": "Top 5 Sự kiện có nút liên kết được click nhiều nhất",
        "click metric": "Lượt click",
        "article filter": "!path.startsWith('member/') && !path.startsWith('contest/')",
    }
    missing = [name for name, marker in required_markers.items() if marker not in source]
    if missing:
        raise SystemExit(f"FAIL missing wiki-stats hooks: {', '.join(missing)}")

    fixture_events, fixture_articles = load_fixture_events(args.fixture_json)
    rows = simulate_rows(fixture_events)
    assert len(rows) == 5
    assert [row["clicks"] for row in rows] == sorted(
        (int(item.get("clicks", 0)) for item in fixture_events), reverse=True
    )[:5]
    assert rows[0]["url"].startswith("news.html#global-search-activity-")
    assert any(row["meta"] == "Xem chi tiết + MV Recap" for row in rows)

    if fixture_articles:
        filtered_articles = [
            item for item in fixture_articles
            if not str(item.get("url", "")).lower().startswith(("member/", "contest/"))
        ]
        assert len(filtered_articles) == 3, filtered_articles
        assert all("Member/" not in item.get("url", "") for item in filtered_articles)
        assert all("Contest/" not in item.get("url", "") for item in filtered_articles)

    rendered = render_fixture_html(rows)
    # The table contains one header row plus one row for each rendered event.
    assert rendered.count('<tr>') == len(rows) + 1
    assert 'id="tbody-events"' in rendered
    assert "12 click" in rendered and "5 click" in rendered

    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
    print(f"PASS: {args.html} event ranking hooks and fixture rendering")
    print("PASS: Top 5 click order = " + ", ".join(str(row["clicks"]) for row in rows))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
