"""Relationship and career-line files for the arcade games.

Everything here is derived from the same nflverse files build_data.py
already reads (plus play-by-play for passer-to-receiver links and the
committed Wikipedia awards snapshot). Outputs, all versioned like the rest:

  rosters.json          team -> season -> [player, week mask, ...]
                        A player is on a team's line for a season when they
                        recorded a stat for that team in at least one game.
                        The week mask has bit (week-1) set for every game,
                        regular season and playoffs, so two players were
                        teammates exactly when their masks overlap.
  franchise/<FR>.json   regular-season stats each player put up for that
                        franchise, season by season, plus QB starts and wins
  passing.json          passer -> receivers with catches, yards and TDs,
                        regular season and playoffs kept apart (play-by-play)
  lines/<n>.json        season-by-season lines per player (sharded by index)
"""
import csv
import gzip
import os
import re
import unicodedata
from collections import defaultdict

PBP_BASE = "https://github.com/nflverse/nflverse-data/releases/download/pbp"

# Columns kept in season lines and franchise files.
LINE_KEYS = ["games", "cmp", "pass_yds", "pass_td", "pass_int", "carries", "rush_yds", "rush_td",
             "rec", "targets", "rec_yds", "rec_td", "tackles", "sacks", "ints", "ff", "def_td",
             "fg", "ret_yds", "ppr", "fum_lost"]
FRAN_KEYS = ["games", "pass_yds", "pass_td", "pass_int", "rush_yds", "rush_td", "rec", "rec_yds",
             "rec_td", "sacks", "ints", "tackles", "def_td", "ppr", "qb_starts", "qb_wins", "qb_po_starts", "qb_po_wins"]
QB_KEYS = 4  # the last four FRAN_KEYS come from starting-QB records, not stat lines
SHARDS = 32

AWARD_IDS = ["MVP", "OPOY", "DPOY", "OROY", "DROY", "CPOY", "SBMVP"]


def squash(name):
    s = unicodedata.normalize("NFKD", name or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = re.sub(r"\b(jr|sr|ii|iii|iv|v)\b\.?", "", s)
    return re.sub(r"[^a-z0-9]", "", s)


def college_name(text):
    """One spelling per school: draft records say "Ohio St.", player records
    "Ohio State"; player records call Miami (FL) just "Miami"."""
    out = []
    for part in (text or "").split(";"):
        c = part.strip()
        if not c:
            continue
        if c == "Miami":
            c = "Miami (FL)"
        if c.endswith(" State") and c != "N.C. State":
            c = c[:-len(" State")] + " St."
        if c not in out:
            out.append(c)
    return "; ".join(out)


def trim(vals):
    """Drop trailing zeros; the client pads rows back to full width."""
    out = list(vals)
    while out and not out[-1]:
        out.pop()
    return out


def tidy(v):
    v = round(v, 1)
    return int(v) if v == int(v) else v


# ---------------------------------------------------------------- play-by-play


def pbp_path(cache_dir, season, fresh, fetch_url):
    name = f"play_by_play_{season}.csv.gz"
    try:
        return fetch_url(cache_dir, f"{PBP_BASE}/{name}", name, fresh=fresh)
    except Exception as e:  # a missing current-season file shouldn't sink the build
        if getattr(e, "code", None) == 404:
            return None
        raise


def passing_pairs(paths):
    """(passer, receiver) -> [rec, yds, td, post_rec, post_yds, post_td, first, last].

    Counts completed passes on real pass plays (no two-point tries, no plays
    wiped out by penalty). A touchdown counts for the pair only when the
    receiver is the one who scored, so laterals go to whoever reached the end
    zone, as the official receiving touchdown does.
    """
    pairs = {}
    for season in sorted(paths):
        with gzip.open(paths[season], "rt", encoding="utf8", newline="") as f:
            rd = csv.reader(f)
            head = next(rd)
            ix = {c: i for i, c in enumerate(head)}
            need = ["play_type", "two_point_attempt", "complete_pass", "passer_player_id", "receiver_player_id",
                    "receiving_yards", "pass_touchdown", "td_player_id", "season_type"]
            missing = [c for c in need if c not in ix]
            if missing:
                raise SystemExit(f"play_by_play_{season} is missing columns: {missing}")
            pt, tp, cp, pa, re_, ry, ptd, tdp, st = (ix[c] for c in need)
            for r in rd:
                if r[pt] != "pass" or r[tp] == "1" or r[cp] != "1":
                    continue
                passer, rec = r[pa], r[re_]
                if not passer or not rec:
                    continue
                post = r[st] == "POST"
                row = pairs.get((passer, rec))
                if row is None:
                    row = pairs[(passer, rec)] = [0, 0, 0, 0, 0, 0, season, season]
                yds = float(r[ry] or 0)
                td = r[ptd] == "1" and r[tdp] == rec
                o = 3 if post else 0
                row[o] += 1
                row[o + 1] += yds
                row[o + 2] += td
                row[7] = season
    return pairs


# ---------------------------------------------------------------- games


def qb_starts(games, franchise):
    """(qb, franchise, season) -> [starts, wins, playoff starts, playoff wins]."""
    out = defaultdict(lambda: [0, 0, 0, 0])
    for g in games.values():
        if not g["done"]:
            continue
        s = g["season"]
        hs, as_ = int(g["home_score"]), int(g["away_score"])
        post = g["game_type"] != "REG"
        for qb, team, mine, theirs in ((g["home_qb_id"], g["home_team"], hs, as_), (g["away_qb_id"], g["away_team"], as_, hs)):
            if not qb:
                continue
            row = out[(qb, franchise(team, s), s)]
            row[2 if post else 0] += 1
            row[3 if post else 1] += mine > theirs
    return out


ROUND_ORDER = {"WC": 1, "DIV": 2, "CON": 3, "SB": 4}


def playoff_runs(games, franchise):
    """season -> franchise -> furthest round played (WC/DIV/CON/SB) or CH for the champion.

    A bye team's first game is the divisional round, so a top seed that lost
    there shows DIV like any other divisional loser.
    """
    out = defaultdict(dict)
    for g in games.values():
        if not g["done"] or g["game_type"] == "REG":
            continue
        s = g["season"]
        rnd = g["game_type"]
        hs, as_ = int(g["home_score"]), int(g["away_score"])
        for team, won in ((g["home_team"], hs > as_), (g["away_team"], as_ > hs)):
            fr = franchise(team, s)
            code = "CH" if rnd == "SB" and won else rnd
            prev = out[s].get(fr)
            rank = 5 if code == "CH" else ROUND_ORDER.get(code, 0)
            if prev is None or rank > (5 if prev == "CH" else ROUND_ORDER.get(prev, 0)):
                out[s][fr] = code
    return out


# ---------------------------------------------------------------- awards


FIRST_NAMES = {
    "mike": "michael", "matt": "matthew", "pat": "patrick", "chris": "christopher", "rob": "robert",
    "bob": "robert", "bobby": "robert", "tom": "thomas", "tommy": "thomas", "jim": "james", "jimmy": "james",
    "joe": "joseph", "dan": "daniel", "danny": "daniel", "nick": "nicholas", "ben": "benjamin",
    "will": "william", "bill": "william", "billy": "william", "steve": "steven", "dave": "david",
    "tony": "anthony", "andy": "andrew", "drew": "andrew", "ken": "kenneth", "kenny": "kenneth",
    "greg": "gregory", "jeff": "jeffrey", "ron": "ronald", "ronnie": "ronald", "don": "donald",
    "sam": "samuel", "zach": "zachary", "josh": "joshua", "jon": "jonathan", "johnny": "john",
    "cam": "cameron", "ed": "edward", "eddie": "edward", "fred": "frederick", "al": "albert",
}
POS_WORDS = {
    "QB": ("quarterback", "qb"), "RB": ("running back", "halfback", "fullback", "rb", "hb", "fb"),
    "WR": ("wide receiver", "wr", "flanker", "split end"), "TE": ("tight end", "te"),
    "DEF": ("defensive", "linebacker", "cornerback", "safety", "lb", "cb", "de", "dt", "olb", "ilb", "nt", "ss", "fs", "db"),
    "K": ("kicker", "punter", "pk"), "OL": ("tackle", "guard", "center", "offensive line"),
    "RET": ("return",),
}
POS_GROUP = {"QB": "QB", "RB": "RB", "FB": "RB", "WR": "WR", "TE": "TE", "K": "K", "P": "K", "OL": "OL",
             "DE": "DEF", "DT": "DEF", "LB": "DEF", "CB": "DEF", "S": "DEF", "DB": "DEF"}
CITY = {
    "arizona": "ARI", "phoenix": "ARI", "atlanta": "ATL", "baltimore": "BAL", "buffalo": "BUF",
    "carolina": "CAR", "chicago": "CHI", "cincinnati": "CIN", "cleveland": "CLE", "dallas": "DAL",
    "denver": "DEN", "detroit": "DET", "green bay": "GB", "houston": "HOU", "indianapolis": "IND",
    "jacksonville": "JAX", "kansas city": "KC", "oakland": "LV", "las vegas": "LV", "miami": "MIA",
    "minnesota": "MIN", "new england": "NE", "new orleans": "NO", "giants": "NYG", "jets": "NYJ",
    "philadelphia": "PHI", "pittsburgh": "PIT", "san diego": "LAC", "chargers": "LAC", "rams": "LA",
    "raiders": "LV", "san francisco": "SF", "seattle": "SEA", "tampa bay": "TB", "tennessee": "TEN",
    "washington": "WAS", "colts": "IND", "oilers": "TEN", "cardinals": "ARI",
}


def first_last(name):
    parts = re.sub(r"[^a-z ]", "", unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower())
    parts = [w for w in parts.split() if w not in ("jr", "sr", "ii", "iii", "iv", "v")]
    if len(parts) < 2:
        return None
    first = FIRST_NAMES.get(parts[0], parts[0])
    return first, "".join(parts[1:])


def team_code(text, season):
    t = (text or "").lower()
    if "baltimore colts" in t or ("baltimore" in t and season <= 1983):
        return "IND"
    if "houston" in t and (season <= 1996 or "oilers" in t):
        return "TEN"
    if "st. louis" in t or "st louis" in t:
        return "ARI" if season <= 1987 else "LA"
    for word in sorted(CITY, key=len, reverse=True):
        if word in t:
            return CITY[word]
    return None


def match_awards(snapshot, people, season_presence, season_teams=None):
    """Award winners -> {person key: [(award, season), ...]}.

    A winner matches a person with the same name (ignoring punctuation,
    suffixes and short first names like Mike/Michael) whose career covers the
    award season. Ties are broken by position, then by the team the award
    lists, then by who played that season. Anything still ambiguous, or not
    found, is dropped and reported, never guessed.
    """
    season_teams = season_teams or {}
    by_squash = defaultdict(list)
    by_fl = defaultdict(list)
    for p in people.values():
        by_squash[squash(p["name"])].append(p)
        fl = first_last(p["name"])
        if fl:
            by_fl[fl].append(p)
    out = defaultdict(list)
    missed = []
    for aid in AWARD_IDS:
        for season, name, team, pos in snapshot.get(aid, []):
            fits = lambda p: p["from"] - 1 <= season <= (p["to"] or p["from"]) + 1
            cands = [p for p in by_squash.get(squash(name), []) if fits(p)]
            if not cands and first_last(name):
                cands = [p for p in by_fl.get(first_last(name), []) if fits(p)]
            words = (pos or "").lower()
            groups = {g for g, ws in POS_WORDS.items() if any(re.search(rf"\b{re.escape(w)}\b", words) for w in ws)}
            if len(cands) > 1 and groups:
                narrowed = [p for p in cands if POS_GROUP.get(p["pos"], p["pos"]) in groups]
                cands = narrowed or cands
            code = team_code(team, season)
            if len(cands) > 1 and code:
                narrowed = [p for p in cands if code in season_teams.get(p["key"], {}).get(season, ())]
                cands = narrowed or cands
            if len(cands) > 1:
                played = [p for p in cands if season in season_presence.get(p["key"], ())]
                cands = played or cands
            if len(cands) != 1:
                missed.append(f"{aid} {season} {name}" + (" (ambiguous)" if cands else ""))
                continue
            out[cands[0]["key"]].append((aid, season))
    return out, missed


def awards_text(entries):
    by = defaultdict(list)
    for aid, season in entries:
        by[aid].append(season)
    return "|".join(f"{aid}:{','.join(str(s) for s in sorted(set(by[aid])))}" for aid in AWARD_IDS if aid in by)


# ---------------------------------------------------------------- fame


def fame_raw(classic, since99, honors):
    """A rough "how well known" score. It only orders players for difficulty;
    it is never shown as a stat."""
    c = classic
    fp = (c["pass_yds"] / 25 + c["pass_td"] * 4 + c["rush_yds"] / 10 + c["rush_td"] * 6 + c["rec"] * 0.5
          + c["rec_yds"] / 10 + c["rec_td"] * 6 + c["sacks"] * 6 + c["ints"] * 8)
    fp += since99.get("tackles", 0) * 0.4 + since99.get("qb_starts", 0) * 4 + since99.get("fg", 0) * 3
    fp += max(0, honors["probowls"]) * 35 + max(0, honors["allpro"]) * 50 + honors["hof"] * 400 + honors["awards"] * 80
    return fp


def percentiles(scores):
    """{key: raw} -> {key: 0..999} by rank."""
    order = sorted(scores, key=lambda k: scores[k])
    n = max(1, len(order) - 1)
    return {k: int(999 * i / n) for i, k in enumerate(order)}
