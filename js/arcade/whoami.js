// Who Am I? mystery players and their clues.
//
// Every clue is a fact from the data, and every clue that can be checked
// against other players carries a test. Clues run from the most widely
// shared to the most specific, and the tests together must point at exactly
// one player in the whole database, or the player isn't used.
//
// Mystery players come from careers that began in 1999 or later, so team
// years, stat lines and title counts are complete for them.

import { facts } from '../facts.js';
import { statValue, statKnown } from '../engine.js';
import { TRUSTED_FROM } from '../catalog.js';
import { fmt, plural } from '../util.js';
import { FAME, defaultFilters } from './catalog.js';
import { teamNick, nameIn, nameDuring, filterRules, judge, AWARD_NAMES, stintSeasons, seasonRuns } from './questions.js';

const POS_FULL = {
  QB: 'Quarterback', RB: 'Running back', FB: 'Fullback', WR: 'Wide receiver', TE: 'Tight end', OL: 'Offensive lineman',
  DE: 'Defensive end', DT: 'Defensive tackle', LB: 'Linebacker', CB: 'Cornerback', S: 'Safety', K: 'Kicker', P: 'Punter', LS: 'Long snapper',
};
const SKIP_POS = new Set(['OL', 'LS', '—', '']);
export const WHO_CLUES = { casual: 7, pro: 8, expert: 8, sicko: 9 };

// The headline stats for each position: [stat, words].
const MAIN = {
  QB: [['pass_yds', 'passing yards'], ['pass_td', 'passing TDs'], ['pass_int', 'interceptions']],
  RB: [['rush_yds', 'rushing yards'], ['rush_td', 'rushing TDs'], ['rec', 'catches']],
  FB: [['rush_yds', 'rushing yards'], ['rec', 'catches'], ['total_td', 'touchdowns']],
  WR: [['rec_yds', 'receiving yards'], ['rec', 'catches'], ['rec_td', 'receiving TDs']],
  TE: [['rec_yds', 'receiving yards'], ['rec', 'catches'], ['rec_td', 'receiving TDs']],
  DE: [['sacks', 'sacks'], ['tackles', 'tackles'], ['ff', 'forced fumbles']],
  DT: [['sacks', 'sacks'], ['tackles', 'tackles'], ['ff', 'forced fumbles']],
  LB: [['tackles', 'tackles'], ['sacks', 'sacks'], ['ints', 'interceptions']],
  CB: [['ints', 'interceptions'], ['tackles', 'tackles'], ['def_td', 'defensive TDs']],
  S: [['tackles', 'tackles'], ['ints', 'interceptions'], ['sacks', 'sacks']],
  K: [['fg', 'field goals'], ['games', 'games with a stat']],
  P: [['games', 'games with a stat']],
};
const BUCKETS = [0, 1, 10, 25, 50, 100, 250, 500, 1000, 2000, 3000, 5000, 7500, 10000, 15000, 20000, 30000, 40000, 50000, 60000, 80000, 1e9];
const ord = n => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
const ht = h => `${Math.floor(h / 12)}-${h % 12}`;
const initials = name => name.replace(/\b(Jr|Sr|II|III|IV|V)\.?$/i, '').trim().split(/[\s-]+/).filter(Boolean).map(w => w[0].toUpperCase()).join('. ') + '.';
const span = (a, b) => (a === b ? `${a}` : `${a} to ${b}`);
const lineVal = (v, k) => (k === 'total_td' ? (v.rush_td || 0) + (v.rec_td || 0) : v[k] || 0);

// Everyone the mystery could be: the level's fame band, the table's filters.
export function whoPool(D, { level = 'pro', filters } = {}) {
  const F = { ...defaultFilters(), ...(filters || {}) };
  const [lo, hi] = FAME[level] || FAME.pro;
  const fail = judge(filterRules(D, F));
  return D.players.filter(p => p.from >= 1999 && !SKIP_POS.has(p.pos) && p.fame >= lo && p.fame <= hi && !fail(p)
    && (!F.teams?.length || p.teams.some(t => F.teams.includes(t))));
}

export async function whoFor(D, rng, { level = 'pro', filters, avoid = new Set() } = {}) {
  const pool = whoPool(D, { level, filters }).filter(p => !avoid.has(`who|${p.id}`));
  if (!pool.length) throw new Error('No mystery players fit these settings. Try a wider era or more positions.');
  const K = WHO_CLUES[level] || 8;
  for (let attempt = 0; attempt < 30; attempt++) {
    const m = rng.pick(pool);
    const q = await buildWho(D, m, rng, K);
    if (q) return q;
  }
  throw new Error('Couldn’t build a fair set of clues for these settings. Try another difficulty.');
}

export async function buildWho(D, m, rng, K) {
  const F = facts(D);
  const [R, career, lines, passing] = await Promise.all([F.rosters(), D.scope('career'), F.lines(m.i), F.passing()]);
  const all = D.players;
  const clues = [];
  // test(p): could p be the mystery, given this clue? When the data can't
  // tell for an older career, the answer is yes (so uniqueness stays honest).
  const add = (kind, keep, text, why, test) => clues.push({ kind, keep, text, why, test });

  add('pos', 7, `Position: ${POS_FULL[m.pos] || m.pos}`, 'Listed position in nflverse player data', p => p.pos === m.pos);
  const dec = Math.floor(m.from / 10) * 10;
  add('decade', 3, `Rookie season came in the ${dec}s`, 'First season on an NFL roster or stat sheet', p => Math.floor(p.from / 10) * 10 === dec);
  if (m.active) add('span', 5, `Rookie season: ${m.from}. Still active.`, 'Seasons on record through the current season', p => p.from === m.from && p.active);
  else add('span', 5, `Played from ${span(m.from, m.to)}`, 'First and last seasons on record', p => p.from === m.from && p.to === m.to);

  const n = m.teams.length;
  add('nteams', 5, n === 1 ? 'Spent the whole career with one franchise' : `Was on ${n} franchises’ rosters`, 'Team rosters, regular season (practice squad not counted)', p => p.teams.length === n);
  const yrs = stintSeasons(R, m.i);
  const stints = [...yrs].sort((a, b) => b[1].length - a[1].length || a[1][0] - b[1][0]);
  for (const [fr] of stints.slice(0, 2)) {
    add('team', 6, `Spent time with the ${teamNick(D, fr)}`, 'Team rosters since 1999', p => p.teams.includes(fr));
  }
  if (stints.length) {
    const [fr, ys] = stints[0];
    const key = ys.join();
    const runs = seasonRuns(ys);
    add('teamyears', 9, `On the ${nameDuring(D, fr, ys[0], ys.at(-1))} roster in ${runs.replace(/–(\d\d)\b/g, (x, t) => `–${t}`)}`, 'Weekly team rosters since 1999', p => {
      const r = stintSeasons(R, p.i).get(fr);
      // Before 1999 the rosters aren't itemized: an older career might match.
      return !!r && (r.join() === key || (p.from < 1999 && ys[0] === 1999 && key.endsWith(r.join())));
    });
  }

  if (m.college) {
    const cs = m.college.split(/;\s*/);
    add('college', 7, `College: ${cs.length > 1 ? `${cs.slice(0, -1).join(', ')} and ${cs.at(-1)}` : cs[0]}`, 'College listed in nflverse player data', p => p.college === m.college || !p.college);
  }
  if (m.draftYear > 0) {
    add('round', 6, `Drafted in the ${ord(m.draftRound)} round`, 'nflverse draft records', p => (p.draftYear > 0 && p.draftRound === m.draftRound) || p.draftYear === 0);
    add('draft', 8, `Picked ${ord(m.draftPick)} overall in the ${m.draftYear} draft by the ${nameIn(D, m.draftTeam, m.draftYear)}`, 'nflverse draft records', p => p.draftYear === m.draftYear && p.draftPick === m.draftPick);
  } else if (m.draftYear === -1) {
    add('round', 6, 'Went undrafted', 'Not in any draft class from 1980 on', p => p.draftYear === -1 || p.draftYear === 0);
  }
  if (m.ht > 0 && m.wt > 0) add('size', 4, `Listed at ${ht(m.ht)}, ${m.wt} pounds`, 'Listed height and weight', p => (p.ht === m.ht && p.wt === m.wt) || !p.ht || !p.wt);
  if (m.birthYear > 0) add('born', 4, `Born in ${m.birthYear}`, 'Birth year in nflverse player data', p => p.birthYear === m.birthYear || !(p.birthYear > 0));
  if (m.probowls > 0) add('probowl', 6, `Made ${m.probowls} Pro ${plural(m.probowls, 'Bowl', 'Bowls')}`, 'Pro Bowl count from nflverse draft records', p => p.probowls === m.probowls || p.probowls < 0);
  else if (m.probowls === 0) add('probowl', 6, 'Never made a Pro Bowl', 'Pro Bowl count from nflverse draft records', p => p.probowls <= 0);
  if (m.allpro > 0) add('allpro', 6, `First-team All-Pro ${m.allpro} ${plural(m.allpro, 'time', 'times')}`, 'All-Pro count from nflverse draft records', p => p.allpro === m.allpro || p.allpro < 0);
  for (const [a, ys] of Object.entries(m.awards)) {
    if (!AWARD_NAMES[a]) continue;
    add('award', 7, `Won ${AWARD_NAMES[a]} (${ys.join(', ')})`, 'Wikipedia’s award lists', p => (p.awards[a] || []).join() === ys.join());
  }
  if (m.rings > 0) {
    add('rings', 6, `Won ${m.rings === 1 ? 'a Super Bowl' : `${m.rings} Super Bowls`}`, 'On a champion’s roster, 1999 season on',
      p => (p.from >= 1999 ? p.rings === m.rings : p.rings <= m.rings));
  }

  // Stats: a career range (checkable against everyone), then the best season.
  const main = MAIN[m.pos] || [];
  const reg = lines.filter(l => l.type === 'reg');
  if (main.length && reg.length) {
    const [k, words] = main[0];
    const v = statKnown(career, k, m.i) ? statValue(career, k, m.i) : 0;
    // Unknown totals (older sacks) could be anything: they always "fit".
    const sure = (p, f) => p.from < 1999 || !statKnown(career, k, p.i) || f(statValue(career, k, p.i));
    if (v > 0) {
      const b = BUCKETS.findIndex(x => x > v);
      const lo = BUCKETS[b - 1];
      const hi = BUCKETS[b];
      const so = m.active ? ' so far' : '';
      add('range', 8, hi - lo <= 1 ? `${fmt(lo)} career ${words}${so} (regular season)` : `Between ${fmt(lo)} and ${fmt(hi - 1)} career ${words}${so} (regular season)`,
        'Regular-season totals since 1999', p => sure(p, x => x >= lo && x < hi));
      const extra = main.slice(1).filter(([k2]) => statKnown(career, k2, m.i)).map(([k2, w2]) => [statValue(career, k2, m.i), w2]).filter(([x]) => x > 0);
      add('career', 5, `Career${so}: ${[[v, words], ...extra].map(([x, w]) => `${fmt(x)} ${w}`).join(', ')}`, 'Regular-season totals since 1999',
        p => sure(p, x => x === v));
    }
    // A best season needs every season's number to be right.
    const trusted = (k2, season) => !TRUSTED_FROM[k2] || season >= TRUSTED_FROM[k2];
    const best = reg.every(l => trusted(k, l.season)) ? reg.reduce((a, l) => (lineVal(l.v, k) > lineVal(a.v, k) ? l : a), reg[0]) : null;
    if (best && lineVal(best.v, k) > 0) {
      const parts = main.filter(([k2]) => trusted(k2, best.season)).map(([k2, w2]) => [lineVal(best.v, k2), w2]).filter(([x]) => x > 0);
      add('best', 9, `Best season (${best.season}${best.teams.length ? `, ${best.teams.map(t => teamNick(D, t)).join('/')}` : ''}): ${parts.map(([x, w]) => `${fmt(x)} ${w}`).join(', ')}`,
        'Regular-season game logs', null);
    }
  }

  // Quarterback links from play-by-play.
  if (['WR', 'TE', 'RB', 'FB'].includes(m.pos)) {
    const top = topOf(passing.to(m.i));
    if (top !== null && passing.to(m.i).get(top).rec + passing.to(m.i).get(top).prec >= 10) {
      const topCache = new Map();
      add('link', 7, `Caught more passes from ${D.players[top].name} than from any other quarterback`, 'Play-by-play since 1999, regular season and playoffs',
        p => p.from < 1999 || (topCache.has(p.i) ? topCache.get(p.i) : topCache.set(p.i, topOf(passing.to(p.i))).get(p.i)) === top);
    }
  } else if (m.pos === 'QB') {
    const top = topOf(passing.from(m.i));
    if (top !== null && passing.from(m.i).get(top).rec + passing.from(m.i).get(top).prec >= 10) {
      add('link', 7, `Completed more passes to ${D.players[top].name} than to anyone else`, 'Play-by-play since 1999, regular season and playoffs',
        p => p.from < 1999 || topOf(passing.from(p.i)) === top);
    }
  }

  // Count who else fits each clue, then keep a set that still names one player.
  // Counts (for the order) are over careers since 1999, the same footing as
  // the mystery; the uniqueness check is over everyone.
  const modern = all.filter(p => p.from >= 1999);
  for (const c of clues) {
    c.count = c.test ? modern.reduce((s, p) => s + (c.test(p) ? 1 : 0), 0) : 1;
    c.r = rng.int(0, 999);
  }
  const fits = list => {
    let left = all;
    for (const c of [...list].sort((a, b) => a.count - b.count)) if (c.test) left = left.filter(c.test);
    return left;
  };
  if (fits(clues).length !== 1) return null;
  const init = { kind: 'initials', keep: 10, text: `Initials: ${initials(m.name)}`, why: 'The last clue', test: p => initials(p.name) === initials(m.name), count: 0 };
  let keep = [...clues];
  const room = K - 1;
  while (keep.length > room) {
    // Drop the least useful clue that the rest can do without.
    const order = [...keep].sort((a, b) => a.keep - b.keep || a.r - b.r);
    const drop = order.find(c => fits(keep.filter(x => x !== c)).length === 1);
    if (!drop) break;
    keep = keep.filter(x => x !== drop);
  }
  if (keep.length > room) return null;
  keep.sort((a, b) => b.count - a.count || a.keep - b.keep);
  const list = [...keep, init].map(({ kind, text, why, count }) => ({ kind, text, why, count }));
  return {
    id: `who|${m.id}`, kind: 'who', star: m.i, name: m.name, K: list.length, clues: list, fit: fits(keep).length,
    check: i => (i === m.i ? { ok: true } : { ok: false, why: 'Not the mystery player' }),
  };
}

function topOf(map) {
  let best = null;
  let n = -1;
  for (const [j, r] of map) {
    const c = r.rec + r.prec;
    if (c > n || (c === n && j < best)) { n = c; best = j; }
  }
  return best;
}
