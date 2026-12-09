# Line to Gain

An NFL trivia arcade built on real stats. Ten games, one phone or many: draft players toward a line, rank them blind, bid on how many you can name, outlast your friends, and settle it all in the NFL Gauntlet.

Play it at **https://prayug.github.io/line-to-gain/**. Pass one phone around, or play solo. No accounts, no server: everything runs in the browser.

## The games

| Game | Players | What you do |
| --- | --- | --- |
| **Line to Gain** | 1–8 | The original. A stat, a timeframe and a line; draft real players so your combined total lands closest. Eight variants (below). |
| **Blind Rank** | 1–8 | Players revealed one at a time; lock each into your top 3–10 before seeing the next. Pass one phone or play on everyone's own phone. |
| **Call Your Shot** | 1–8 | A category with a known answer count. Bid how many you can name; the next player raises or calls "Prove it". Make the bid or the caller takes the points. Solo: bid against yourself. |
| **Last Man Standing** | 1–8 | Take turns naming answers to one category. Repeats and wrong answers are strikes; strikes or the clock cost a life. Optional shrinking clock, team mode and category swaps. |
| **Stat Battles** | 1–8 | Snake-draft a roster from a pool with hidden numbers, then play one player per category in secret. Solo plays Coach Bot. |
| **Who Am I?** | 1–8 | A mystery player, clues from vague to specific. Fewer clues, more points. Buzz-in or turns. Every clue set points to exactly one player in the data. |
| **The Connection** | 1–8 | Two or three anchors (players, teams, a college, a draft class). Name a player who links them all; rarer links score more. Every answer shows its evidence. |
| **Stat Feud** | 1–8 | A hidden top-10 (or 5–20) leaderboard. Uncover it with three strikes; with control mode, the other side can steal the bank. |
| **The Blind Spot** | 1–8 | Name a player who qualifies; the one with the lowest (or highest) secondary stat wins. Answers are entered in secret, then revealed together with the optimal answer. |
| **NFL Gauntlet** | 1–8 | The flagship: a tournament across the games with one scoreboard. Quick (3–4 games), Standard (all nine), Marathon, Random, Custom, and a Daily Gauntlet. |

**Line to Gain variants:** Classic, Daily Drive, Price Is Right, RedZone, No Easy Answers, Gridiron Gauntlet, Two-Minute Drill and Sicko Bowl.

**Difficulty:** Casual, Pro, Expert and Sicko set the fame band players are drawn from. **Presets** narrow the pool: Modern NFL, 2010s, 2000s, Quarterbacks only, Skill positions, Playoff football, Franchise legends, Forgotten players, Hardcore and Complete chaos, or a custom era, position and team filter.

**Dailies:** Daily Drive, Daily Rank, Daily Who Am I?, Daily Feud, Daily Mix (rotates through the games) and the Daily Gauntlet. The same puzzles for everyone on a date, seeded by the date. Only the first run counts. Share text shows results as squares and never names a player or stat.

**Records:** one profile per player name on this device: games, wins, streaks, head-to-head, bests and achievements. Profiles export to a file and import on another phone (imports merge).

Every game in progress is saved after each move and resumes after a reload, including clocks.

## Data and coverage

Built daily by `scripts/build_data.py` from [nflverse](https://github.com/nflverse/nflverse-data), plus committed Wikipedia snapshots (`data/legends.json`, `data/wiki_teams.json`, `data/awards.json`).

- Game logs, seasons, playoffs, team records, play-by-play links and QB starts begin with the **1999** season. Questions built on them say so.
- **All-time careers** (passing, rushing and receiving yards and TDs, receptions, sacks, interceptions) are complete, merged from season files, nflverse draft records (Pro-Football-Reference career lines) and Wikipedia. Sacks became official in 1982 and questions say so. Every other career stat counts games since 1999 only and is labeled that way.
- **Sacks before 2011:** play-by-play sack credit for 1999–2010 often misses or misplaces a sack. Checked against official career lines, a third of careers that start before 2010 are off, by a median of one sack; careers starting in 2011 or later match. Those seasons are left out of sack questions, and any total that includes them is treated as unknown unless an official career line exists. A sack question is only asked when none of those unknown totals could reach its cutoff, so its answer list is complete.
- **Tackles** aren't an official NFL stat. These are play-by-play credits, which usually run a few below gamebook totals, and questions say so.
- **Yardage before 2010** can differ from official totals by a few yards (median 4 over a whole career) where the play-by-play differs from later stat corrections. Career totals use the official lines where they exist.
- Rosters (franchises a player was on) go back to 1966. Super Bowl titles count from the 1999 season. Pro Bowls and All-Pros cover players drafted since 1980. Awards (MVP, OPOY, DPOY, rookie awards, Comeback, Super Bowl MVP) come from Wikipedia's lists.
- Unknown is never zero: a player whose total can't be checked "could fit" for uniqueness and isn't counted wrong as an answer.

Not included, because no reliable free source covers them: game-winning drives, fourth-quarter comebacks, non-QB games started and longest touchdowns.

## How it's built

Static ES modules with no build step, served by GitHub Pages.

- `js/engine.js`, `js/catalog.js`: the Line to Gain and Blind Rank round engine and stat catalog.
- `js/arcade/questions.js`: the shared question engine (list questions, leaderboards, Blind Spot questions) with coverage labels and conservative checks.
- `js/arcade/whoami.js`, `connect.js`, `battles.js`: generators for Who Am I?, The Connection and Stat Battles.
- `js/arcade/logic.js`: every game's rules as plain state machines with no DOM, which is what the simulations drive.
- `js/arcade/games/*.js`: one screen per game, loaded only when played. `js/ui/arcade.js` is the shared frame (setup, header, save/resume, results).
- `js/arcade/gauntlet.js`, `daily.js`, `dailies.js`, `records.js`, `bridge.js`: the Gauntlet, dailies, profiles and the bridge to the original Line to Gain and Blind Rank screens.
- `js/facts.js`: lazily loaded rosters, play-by-play pass links, franchise and season lines.

## Development

```bash
python3 -m http.server 8123
```

```bash
python3 scripts/build_data.py /tmp/nflverse data/legends.json data/wiki_teams.json data
```

```bash
node --test tests/*.test.js
```

```bash
python3 -m unittest discover -s scripts -p 'test_*.py'
```

`LTG_SIM=10 node --test tests/*.test.js` runs the game simulations ten times longer.

The built stat files (`data/meta.json`, `players.json`, `teams.json`, `rosters.json`, `passing.json`, `scopes/`, `lines/`, `franchise/`) are generated by the daily workflow, tested and deployed, not committed. `scripts/fetch_legends.py`, `fetch_wiki_teams.py` and `fetch_awards.py` refresh the Wikipedia snapshots and rarely need to run.

Progress, profiles and saved games live in the browser's local storage. Fan-made; not affiliated with the NFL.
