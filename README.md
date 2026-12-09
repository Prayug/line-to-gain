# Line to Gain

The NFL stat draft party game. Every round deals a stat, a timeframe and a target number. Players take turns drafting real players, and whoever's combined total lands closest to the line wins. Nobody sees a stat until the chains come out.

Play it at **https://prayug.github.io/line-to-gain/**. Pass one phone around, or play solo.

## Modes

| Mode | What changes |
| --- | --- |
| Classic | Closest to the line wins, over or under |
| Blind Rank | No line, no draft. Players are revealed one at a time and each one gets locked into a spot on your top 3 to 10 before you see the next. Everyone ranks the same players in the same order; most in the right spot wins, fewest total spots off breaks ties. Pass one phone, or play on everyone's own phone at the same time (below) |
| Daily Drive | One fixed challenge a day, identical for everyone |
| Price Is Right | Closest without going over; overshoot and you bust |
| RedZone | A 15 to 30 second shot clock on every pick; time out and the commish picks for you |
| No Easy Answers | The obvious top players are banned each round |
| Gridiron Gauntlet | Five rounds that climb in difficulty, with cumulative points |
| Two-Minute Drill | Each player gets one chess clock for their whole draft |
| Sicko Bowl | Obscure categories and eligibility rules only |

Series can be one round or best of 3, 5 or 7. Every round can be shared as a challenge link that rebuilds the same stat, timeframe, rules and line (in Blind Rank, the same players in the same order).

### Blind Rank on everyone's own phone

Still no server. The host picks **Own phones** and gets a 7-character room code. Friends tap **Join a friend's game** and enter it (or open the invite link), and every phone deals the same lists in the same order from the shared seed. A check digit catches typos and phones on different days' stats. Everyone ranks at once. Locking your board shows a 6-character board code. Friends' codes can only be entered once your own board is locked, a code can't be read as a ranking, and it only fits its own round. Re-joining a round you already played on that phone brings back your locked board.

## Rounds

A round combines a **stat**, a **timeframe** and sometimes an **eligibility rule**, all defined as configuration in `js/catalog.js`:

- **Stats (47 player, 15 team):** passing, rushing, receiving, scrimmage and fantasy totals; defense, kicking and returns; 100-yard and 300/400-yard games; 1,000-yard and 10-sack seasons; best single games and seasons; QB starts, wins and playoff wins; Super Bowl and conference title appearances; Pro Bowls, All-Pros and titles; franchise wins, titles, droughts and season scoring.
- **Timeframes:** any season since 1999, this season so far, decades, any postseason, playoff careers, Super Bowls, careers, rookie and final seasons, and a player's games with one franchise.
- **Rules:** undrafted, first-round, outside the first round, seventh-rounders, a draft class, a franchise, active or retired, never won a ring, never made a Pro Bowl, journeymen, and positions.
- **Packs:** Classic, Deep Cuts, Playoff Football, Historical, Team Knowledge and Sicko. **Difficulties:** Rookie, Pro, All-Pro and Hall of Fame.

The engine (`js/engine.js`) only deals a combination when enough players have a nonzero value for every pick. Targets come from the real totals of a random group of strong players, so every line is reachable. Blind Rank draws its list from the stat's gettable band rather than only the leaders: weighted toward well-known names, with no ties and enough of a gap between neighbours that the order is knowable (the gap shrinks with difficulty). Each round is frozen when it's created, including its labels, target and every eligible player's value, so a data refresh mid-game can't change it.

## Data and coverage

Built daily by `scripts/build_data.py` from [nflverse](https://github.com/nflverse/nflverse-data), plus two committed Wikipedia snapshots (`data/legends.json`, `data/wiki_teams.json`).

- Game logs, seasons, playoffs, team records and QB starts begin with the **1999** season, and rounds built on them say "since 1999".
- All-time careers for the classic stats (yards, TDs, receptions, sacks, INTs) are complete, merged from season files, nflverse draft records and Wikipedia.
- Pro Bowls and All-Pros cover players drafted since 1980. Super Bowl titles count from the 1999 season, from rosters.
- Every round shows whether it counts regular-season or postseason games.

Not included, because no reliable free source covers them: game-winning drives, fourth-quarter comebacks, non-QB games started and longest touchdowns.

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

The built stat files (`data/meta.json`, `data/players.json`, `data/teams.json`, `data/scopes/`) are generated by the daily workflow and deployed, not committed. `scripts/fetch_legends.py` and `scripts/fetch_wiki_teams.py` refresh the Wikipedia snapshots and rarely need to run (after each Super Bowl for the team one).

Progress, profiles and match history live in the browser's local storage. Fan-made; not affiliated with the NFL.
