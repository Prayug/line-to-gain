#!/usr/bin/env python3
"""One-time snapshot of the AP awards and Super Bowl MVPs from Wikipedia.

nflverse has no awards table, so the winner lists come from Wikipedia's award
pages. Past winners never change; re-run once a year after the awards (and
the Super Bowl) and commit data/awards.json. The daily build matches each
winner to a player by name and season, and drops anyone it can't match.

Usage: fetch_awards.py <cache_dir> <out.json>     (needs beautifulsoup4)
"""
import json
import os
import re
import sys

from fetch_wiki_teams import get, grid, text

# award id -> (page, which table: index among wikitables whose header starts
# with a season/year column, season offset). The Super Bowl table lists the
# calendar year of the game, one after the season it ends.
AWARDS = {
    "MVP": ("AP NFL Most Valuable Player", 0, 0),
    "OPOY": ("AP NFL Offensive Player of the Year", 0, 0),
    "DPOY": ("AP NFL Defensive Player of the Year", 0, 0),
    "OROY": ("AP NFL Rookie of the Year", 0, 0),
    "DROY": ("AP NFL Rookie of the Year", 1, 0),
    "CPOY": ("AP NFL Comeback Player of the Year", 0, 0),
    "SBMVP": ("Super Bowl Most Valuable Player", 0, -1),
}


def clean_name(s):
    s = re.sub(r"\(\d+\)", "", s)
    s = re.sub(r"[†‡*^§#¤¶]", "", s)
    return re.sub(r"\s+", " ", s).strip()


def links(cell):
    """Names of the links in a cell, skipping footnotes."""
    out = []
    for a in cell.find_all("a"):
        if a.find_parent("sup") or not a.get("href", "").startswith("/wiki/"):
            continue
        name = clean_name(a.get_text(" ", strip=True))
        if name and not re.fullmatch(r"[\d\W]+", name):
            out.append(name)
    return out


def winners(soup, which, offset):
    found = []
    for t in soup.select("table.wikitable"):
        head = [text(c) for c in t.find("tr").find_all(["th", "td"])]
        if not head or not re.match(r"(Season|Year)", head[0]):
            continue
        if not any(h.startswith(("Player", "Winner")) for h in head):
            continue
        found.append((t, head))
    t, head = found[which]
    pi = next(i for i, h in enumerate(head) if h.startswith(("Player", "Winner")))
    ti = next((i for i, h in enumerate(head) if h.startswith("Team")), None)
    pos_i = next((i for i, h in enumerate(head) if h.startswith("Position")), None)
    out = []
    for row in grid(t)[1:]:
        cells = [text(c) for c in row]
        if len(cells) <= pi:
            continue
        m = re.match(r"(\d{4})", cells[0])
        if not m:
            continue
        # Shared awards list both winners in one cell, one link each.
        names = links(row[pi]) or [clean_name(cells[pi])]
        teams = links(row[ti]) if ti is not None and ti < len(row) else []
        if len(teams) != len(names):
            teams = [clean_name(cells[ti]) if ti is not None and ti < len(cells) else ""] * len(names)
        pos = cells[pos_i] if pos_i is not None and pos_i < len(cells) else ""
        for name, team in zip(names, teams):
            if name and name.lower() not in ("none", "no award"):
                out.append([int(m.group(1)) + offset, name, team, pos])
    # A co-award shares one season cell; the same row can't repeat.
    seen, uniq = set(), []
    for r in out:
        if (r[0], r[1]) not in seen:
            seen.add((r[0], r[1]))
            uniq.append(r)
    return uniq


def main():
    cache_dir, out = sys.argv[1:3]
    os.makedirs(cache_dir, exist_ok=True)
    snap = {"source": "Wikipedia award pages: " + "; ".join(sorted({p for p, _, _ in AWARDS.values()}))}
    for aid, (page, which, offset) in AWARDS.items():
        rows = winners(get(cache_dir, page), which, offset)
        if len(rows) < 20:
            raise SystemExit(f"{aid}: only {len(rows)} winners parsed from {page}")
        snap[aid] = rows
        print(f"{aid}: {len(rows)} winners, {rows[0][0]}–{rows[-1][0]}")
    with open(out, "w", encoding="utf8") as f:
        json.dump(snap, f, indent=0, ensure_ascii=False)


if __name__ == "__main__":
    main()
