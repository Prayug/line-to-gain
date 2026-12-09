// Relationship indexes for the arcade: who played with whom, who threw to
// whom, franchise season lines and per-player season lines. Each file loads
// lazily, once, and the indexes are built once per session.
//
// Teammates are players who appeared in the same game for the same team:
// rosters.json keeps a week mask per player, team and season (regular season
// and playoffs, 1999 on), so overlapping masks mean shared game days.

import { FRANCHISES } from './data.js';

export const popcount = m => {
  let n = 0;
  for (let x = m >>> 0; x; x &= x - 1) n++;
  return n;
};

// Historical names and abbreviations people actually type.
export const TEAM_ALIASES = {
  ARI: ['Cardinals', 'Arizona', 'Phoenix Cardinals', 'St. Louis Cardinals', 'ARZ', 'Cards'],
  ATL: ['Falcons', 'Atlanta'], BAL: ['Ravens', 'Baltimore'], BUF: ['Bills', 'Buffalo'],
  CAR: ['Panthers', 'Carolina'], CHI: ['Bears', 'Chicago'], CIN: ['Bengals', 'Cincinnati'],
  CLE: ['Browns', 'Cleveland'], DAL: ['Cowboys', 'Dallas'], DEN: ['Broncos', 'Denver'],
  DET: ['Lions', 'Detroit'], GB: ['Packers', 'Green Bay', 'GNB'], HOU: ['Texans', 'Houston'],
  IND: ['Colts', 'Indianapolis', 'Baltimore Colts'], JAX: ['Jaguars', 'Jacksonville', 'Jags', 'JAC'],
  KC: ['Chiefs', 'Kansas City', 'KAN'],
  LA: ['Rams', 'Los Angeles Rams', 'St. Louis Rams', 'LAR', 'STL'],
  LAC: ['Chargers', 'Los Angeles Chargers', 'San Diego Chargers', 'SD', 'SDG'],
  LV: ['Raiders', 'Las Vegas Raiders', 'Oakland Raiders', 'Los Angeles Raiders', 'OAK', 'LVR'],
  MIA: ['Dolphins', 'Miami', 'Fins'], MIN: ['Vikings', 'Minnesota', 'Vikes'],
  NE: ['Patriots', 'New England', 'Boston Patriots', 'Pats', 'NWE'], NO: ['Saints', 'New Orleans', 'NOR'],
  NYG: ['Giants', 'New York Giants', 'G-Men'], NYJ: ['Jets', 'New York Jets'],
  PHI: ['Eagles', 'Philadelphia', 'Philly'], PIT: ['Steelers', 'Pittsburgh'],
  SEA: ['Seahawks', 'Seattle', 'Hawks'], SF: ['49ers', 'Niners', 'San Francisco', 'SFO'],
  TB: ['Buccaneers', 'Bucs', 'Tampa Bay', 'TAM'], TEN: ['Titans', 'Tennessee', 'Houston Oilers', 'Oilers', 'Tennessee Oilers'],
  WAS: ['Commanders', 'Washington', 'Redskins', 'Football Team', 'WSH'],
};

export function facts(D) {
  if (!D._facts) D._facts = makeFacts(D);
  return D._facts;
}

function makeFacts(D) {
  let rosterP = null;
  let passP = null;
  const fran = new Map();
  const shards = new Map();
  const mates = new Map();

  async function rosters() {
    if (!rosterP) {
      rosterP = D.json('rosters.json').then(raw => {
        const stints = new Map();
        const teams = raw.teams;
        for (const fr of Object.keys(teams)) {
          for (const [season, flat] of Object.entries(teams[fr])) {
            const y = Number(season);
            for (let k = 0; k < flat.length; k += 2) {
              const i = flat[k];
              if (!stints.has(i)) stints.set(i, []);
              stints.get(i).push({ fr, season: y, mask: flat[k + 1] });
            }
          }
        }
        for (const list of stints.values()) list.sort((a, b) => a.season - b.season || lowBit(a.mask) - lowBit(b.mask));
        return {
          first: raw.first,
          stints: i => stints.get(i) || [],
          team: (fr, season) => {
            const flat = teams[fr]?.[String(season)] || [];
            const out = [];
            for (let k = 0; k < flat.length; k += 2) out.push([flat[k], flat[k + 1]]);
            return out;
          },
          players: () => stints.keys(),
        };
      });
      rosterP.catch(() => { rosterP = null; });
    }
    return rosterP;
  }

  // Map(other -> { games, spans: [{ fr, season, games }] }), games played together.
  async function teammates(i) {
    if (mates.has(i)) return mates.get(i);
    const R = await rosters();
    const out = new Map();
    for (const { fr, season, mask } of R.stints(i)) {
      for (const [j, m] of R.team(fr, season)) {
        if (j === i) continue;
        const g = popcount(m & mask);
        if (!g) continue;
        let rec = out.get(j);
        if (!rec) out.set(j, (rec = { games: 0, spans: [] }));
        rec.games += g;
        rec.spans.push({ fr, season, games: g });
      }
    }
    mates.set(i, out);
    return out;
  }

  async function passing() {
    if (!passP) {
      passP = D.json('passing.json').then(raw => {
        const from = new Map();
        const to = new Map();
        for (const [qb, flat] of Object.entries(raw.by)) {
          const q = Number(qb);
          const m = new Map();
          for (let k = 0; k < flat.length; k += 9) {
            const r = flat[k];
            const row = { qb: q, to: r, rec: flat[k + 1], yds: flat[k + 2], td: flat[k + 3], prec: flat[k + 4], pyds: flat[k + 5], ptd: flat[k + 6], first: flat[k + 7], last: flat[k + 8] };
            m.set(r, row);
            if (!to.has(r)) to.set(r, new Map());
            to.get(r).set(q, row);
          }
          from.set(q, m);
        }
        return { from: q => from.get(q) || new Map(), to: r => to.get(r) || new Map(), passers: () => from.keys() };
      });
      passP.catch(() => { passP = null; });
    }
    return passP;
  }

  // Regular-season lines for one franchise: Map(season -> [{ i, v }]).
  async function franchise(fr) {
    if (!FRANCHISES.includes(fr)) throw new Error(`unknown franchise ${fr}`);
    if (!fran.has(fr)) {
      const p = D.json(`franchise/${fr}.json`).then(raw => {
        const seasons = new Map();
        for (const [season, rows] of Object.entries(raw.seasons)) {
          seasons.set(Number(season), rows.map(r => ({ i: r[0], v: Object.fromEntries(raw.keys.map((k, n) => [k, r[n + 1] || 0])) })));
        }
        return { keys: raw.keys, seasons };
      });
      p.catch(() => fran.delete(fr));
      fran.set(fr, p);
    }
    return fran.get(fr);
  }

  // Season lines for one player, oldest first: { season, teams, type, v }.
  // type: reg | post | roster (on a roster that season, no stat line here).
  async function lines(i) {
    const n = i % (D.meta.shards || 32);
    if (!shards.has(n)) {
      const p = D.json(`lines/${n}.json`);
      p.catch(() => shards.delete(n));
      shards.set(n, p);
    }
    const raw = await shards.get(n);
    const TYPES = ['reg', 'post', 'roster'];
    return (raw.p[String(i)] || []).map(r => ({
      season: r[0], teams: r[1] ? r[1].split('|') : [], type: TYPES[r[2]],
      v: Object.fromEntries(raw.keys.map((k, n2) => [k, r[n2 + 3] || 0])),
    }));
  }

  return { rosters, teammates, passing, franchise, lines };
}

function lowBit(m) {
  return m ? Math.log2(m & -m) : 99;
}

// First and last season, and games, of a player's 1999+ stints by franchise.
export function stintSummary(stints) {
  const by = new Map();
  for (const s of stints) {
    const rec = by.get(s.fr) || { fr: s.fr, from: s.season, to: s.season, games: 0 };
    rec.from = Math.min(rec.from, s.season);
    rec.to = Math.max(rec.to, s.season);
    rec.games += popcount(s.mask);
    by.set(s.fr, rec);
  }
  return [...by.values()].sort((a, b) => a.from - b.from);
}

export function seasonSpan(list) {
  const years = [...new Set(list.map(s => s.season))].sort((a, b) => a - b);
  if (!years.length) return '';
  const parts = [];
  let start = years[0];
  let prev = years[0];
  for (const y of years.slice(1).concat([Infinity])) {
    if (y !== prev + 1) {
      parts.push(start === prev ? String(start) : `${start}–${String(prev).slice(-2)}`);
      start = y;
    }
    prev = y;
  }
  return parts.join(', ');
}
