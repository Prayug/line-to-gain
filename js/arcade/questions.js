// The shared question engine. Every arcade game asks one of three things:
//
//   list   "Name players who ..."         Call Your Shot, Last Man Standing
//   board  "Name the top N in ..."        Stat Feud
//   spot   "Name one who ..., closest to the edge wins"   The Blind Spot
//
// A question is built from the data first and only offered when its answer
// pool fits the game: the wording comes from the same rule objects that
// judge answers, so the prompt can't promise something the check doesn't do.

import { STATS, ALL_TIME_STATS, RESTRICTIONS, TRUSTED_FROM } from '../catalog.js';
import { playerPool, statValue, statKnown, COVERAGE, UNKNOWN_WHY } from '../engine.js';
import { facts } from '../facts.js';
import { FRANCHISES } from '../data.js';
import { POS_GROUPS, POS_NOUN, groupOf, defaultFilters } from './catalog.js';
import { fmt, plural, clamp } from '../util.js';

// ---------------------------------------------------------------- words

const CLASSIC = ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec_yds', 'rec_td', 'rec', 'scrim_yds', 'total_td', 'sacks', 'ints'];
const KEEP_CASE = /^(Super Bowl|Pro Bowl|AP )/;
export const low = label => (KEEP_CASE.test(label) ? label : label[0].toLowerCase() + label.slice(1));

// Franchises that moved or renamed: a question reaching back before the
// current name covers every city, so say so. [label, first season under the current name]
const FRANCHISE_LABEL = {
  LAC: ['Chargers (San Diego and LA)', 2017],
  LA: ['Rams (St. Louis and LA)', 2016],
  LV: ['Raiders (Oakland, LA and Las Vegas)', 2020],
  TEN: ['Titans (and Houston Oilers)', 1999],
  WAS: ['Washington franchise (Redskins, Football Team, Commanders)', 2022],
  ARI: ['Cardinals (St. Louis, Phoenix and Arizona)', 1994],
  IND: ['Colts (Baltimore and Indianapolis)', 1984],
};
export const teamName = (D, fr, from = 0) => {
  const L = FRANCHISE_LABEL[fr];
  return L && from < L[1] ? L[0] : D.team(fr)?.name || fr;
};
export const teamNick = (D, fr) => D.team(fr)?.nick || fr;

// Seasons with each franchise from 1999 rosters: Map(fr -> sorted seasons).
export function stintSeasons(R, i) {
  const by = new Map();
  for (const s of R.stints(i)) {
    if (!by.has(s.fr)) by.set(s.fr, new Set());
    by.get(s.fr).add(s.season);
  }
  return new Map([...by].map(([fr, set]) => [fr, [...set].sort((a, b) => a - b)]));
}
// [2020, 2021, 2022, 2026] -> "2020–22, 2026": separate stints stay separate.
export function seasonRuns(list) {
  const out = [];
  for (const y of list) {
    const last = out[out.length - 1];
    if (last && y === last[1] + 1) last[1] = y; else out.push([y, y]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${String(b).slice(-2)}`)).join(', ');
}

// The name a franchise went by in a given season (1999 on).
const OLD_NAMES = {
  LAC: [[2016, 'San Diego Chargers']],
  LA: [[2015, 'St. Louis Rams']],
  LV: [[2019, 'Oakland Raiders']],
  WAS: [[2019, 'Washington Redskins'], [2021, 'Washington Football Team']],
};
export function nameIn(D, fr, season) {
  for (const [until, name] of OLD_NAMES[fr] || []) if (season <= until) return name;
  return D.team(fr)?.name || fr;
}
// A stint's name: one name if it never changed, else the franchise label.
export const nameDuring = (D, fr, a, b) => (nameIn(D, fr, a) === nameIn(D, fr, b) ? nameIn(D, fr, a) : teamName(D, fr, a));

// "a 1,000-yard receiving season", for stats that make sense one season at a time.
const SEASON_WORDS = {
  pass_yds: T => `${fmt(T)}-yard passing season`, rush_yds: T => `${fmt(T)}-yard rushing season`,
  rec_yds: T => `${fmt(T)}-yard receiving season`, scrim_yds: T => `${fmt(T)}-yard scrimmage season`,
  pass_td: T => `${T}-touchdown passing season`, rush_td: T => `${T}-touchdown rushing season`,
  rec_td: T => `${T}-touchdown receiving season`, total_td: T => `${T}-touchdown season`,
  rec: T => `${T}-catch season`, sacks: T => `${fmt(T)}-sack season`, ints: T => `${T}-interception season`,
  ppr: T => `${fmt(T)}-point fantasy season (PPR)`, tackles: T => `${T}-tackle season`,
};
const article = phrase => (/^(8|11|18)\b|^8\d/.test(phrase.replace(/,/g, '')) ? 'an' : 'a');
const seasonPhrase = (stat, T) => {
  const words = SEASON_WORDS[stat](T);
  return `${article(words)} ${words}`;
};

function amount(stat, T) {
  const s = STATS[stat];
  if (T === 1 && s.label.endsWith(s.many)) return `at least one ${low(s.label.slice(0, -s.many.length) + s.one)}`;
  return `${fmt(T)}+ ${low(s.label)}`;
}

function nounFor(groups) {
  return groups && groups.length === 1 ? POS_NOUN[groups[0]] : POS_NOUN.any;
}
const cap = s => s[0].toUpperCase() + s.slice(1);

// ---------------------------------------------------------------- rules

// A rule: { id, label (shown as a chip), fail (why an answer misses), test(p) }.
function libraryRule(D, id, param) {
  const R = RESTRICTIONS[id];
  const p = R.param === 'team' ? teamName(D, param) : param;
  return { id, label: R.label.replace('{P}', p), fail: R.fail.replace('{P}', p), note: R.note || '', test: pl => R.test(pl, param) };
}
const positionRule = groups => ({
  id: `pos:${groups.join('+')}`,
  label: groups.length === 1 ? `${cap(POS_NOUN[groups[0]][1])} only` : `${groups.join(', ')} only`,
  fail: groups.length === 1 ? `Not a ${POS_NOUN[groups[0]][0]}` : `Not a ${groups.join('/')}`,
  test: p => groups.includes(groupOf(p.pos)),
});
const eraRule = (a, b) => ({
  id: `era:${a}-${b}`, label: `Played between ${a} and ${b}`, fail: `Didn’t play between ${a} and ${b}`,
  test: p => p.from <= b && (p.to || p.from) >= a,
});
const activeRule = () => ({ id: 'active', label: 'Active players only', fail: 'Not active', test: p => p.active });
const collegeRule = c => ({
  id: `college:${c}`, label: `Played college football at ${c}`, fail: `Didn’t play at ${c}`,
  test: p => p.college.split('; ').includes(c),
});

// Filters every list honors, as rules on the player.
export function filterRules(D, F, { careerScope = true } = {}) {
  const out = [];
  if (F.positions?.length && F.positions.length < Object.keys(POS_GROUPS).length) out.push(positionRule(F.positions));
  if (careerScope && F.era) {
    const { from, to } = seasonBounds(D, F);
    out.push(eraRule(from, to));
  }
  if (F.activeOnly) out.push(activeRule());
  return out;
}

export function seasonBounds(D, F = defaultFilters()) {
  const live = !D.meta.seasonOver && D.meta.weekDone >= 4;
  const last = F.includeCurrent !== false && live ? D.meta.current : D.meta.lastDone;
  const [a, b] = F.era || [1999, null];
  return { from: Math.max(1999, a || 1999), to: Math.min(last, b || last), last, lastPost: D.meta.lastPost };
}

// ---------------------------------------------------------------- thresholds

const NICE = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 35, 40, 50, 60, 75, 80, 100, 120, 125, 150, 200, 250, 300, 400, 500, 600,
  700, 750, 800, 1000, 1200, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 6000, 7000, 7500, 8000, 9000, 10000, 12000,
  12500, 15000, 17500, 20000, 25000, 30000, 35000, 40000, 45000, 50000, 60000, 70000];
const roundness = T => (T % 1000 === 0 ? 5 : T % 500 === 0 ? 4 : T % 100 === 0 ? 3 : T % 50 === 0 || T % 10 === 0 ? 2 : 1);

// The smallest threshold worth saying out loud, by timeframe and stat.
const SEASON_FLOOR = { pass_yds: 3000, pass_td: 20, pass_int: 10, rush_yds: 700, rush_td: 7, rec_yds: 700, rec_td: 6, rec: 60, sacks: 6, ints: 4, total_td: 7, scrim_yds: 1000, ppr: 150, tackles: 60 };
const FLOOR = {
  season: SEASON_FLOOR, peak: SEASON_FLOOR, range: SEASON_FLOOR, franchise_season: SEASON_FLOOR,
  career: { pass_yds: 10000, pass_td: 75, rush_yds: 3000, rush_td: 25, rec_yds: 3000, rec_td: 25, rec: 200, sacks: 25, ints: 15, total_td: 30, scrim_yds: 5000, rec_yds_30: 1000, rush_yds_30: 500 },
  decade: { pass_yds: 10000, pass_td: 60, rush_yds: 3000, rush_td: 20, rec_yds: 3000, rec_td: 20, rec: 200, sacks: 20, ints: 10, total_td: 25, scrim_yds: 4000, ppr: 500 },
  franchise: { pass_yds: 3000, pass_td: 20, rush_yds: 1000, rush_td: 10, rec_yds: 1000, rec_td: 10, rec: 75, sacks: 10, ints: 5, total_td: 10 },
  postcareer: { pass_yds: 1000, pass_td: 5, rush_yds: 200, rush_td: 2, rec_yds: 200, rec_td: 2, rec: 15, sacks: 2, ints: 2, total_td: 3 },
  post: { pass_yds: 300, rush_yds: 100, rec_yds: 100, rec: 8, total_td: 2, sacks: 1 },
  superbowl: { rec_yds: 50, rush_yds: 50, pass_yds: 200, rec: 5 },
  rookie: { pass_yds: 1500, pass_td: 10, rush_yds: 500, rec_yds: 500, rec: 40, sacks: 4, total_td: 5 },
  final: { pass_yds: 1500, rush_yds: 300, rec_yds: 300, scrim_yds: 500 },
  bestgame: { best_rec_yds: 150, best_rush_yds: 150, best_pass_yds: 350, best_td: 3 },
};
// Sacks became an official stat in 1982: say so wherever a list is all-time.
export const allTimeCover = stats => ([].concat(stats).includes('sacks') ? 'All-time regular-season careers (sacks official since 1982)' : 'All-time regular-season careers');

// Tackles aren't an official NFL stat; these are the play-by-play credits,
// which usually run a few below the gamebook totals sites quote.
export const statNote = (cover, ...stats) => (stats.includes('tackles') ? `${cover}. Tackles as credited in the play-by-play; gamebook totals often run a few higher` : cover);

export const floorFor = (kind, stat) => FLOOR[kind]?.[stat] ?? (/yds/.test(stat) ? 100 : 1);

// Pick a clean threshold T so that between lo and hi values clear it.
export function pickThreshold(values, [lo, hi], rng, min = 1) {
  const sorted = [...values].sort((a, b) => b - a);
  const count = T => {
    let n = 0;
    while (n < sorted.length && sorted[n] >= T) n++;
    return n;
  };
  const fits = NICE.filter(T => T >= min).map(T => ({ T, n: count(T) })).filter(x => x.n >= lo && x.n <= hi);
  if (!fits.length) return null;
  return rng.weighted(fits, x => roundness(x.T) ** 2).T;
}

// ---------------------------------------------------------------- building blocks

// Everyone with a positive, honestly-counted value for stat in scope.
async function scopeValues(D, scopeId, stat) {
  const scope = await D.scope(scopeId);
  const def = STATS[stat];
  if (!scope.has(def.parts ? def.parts[0] : stat)) return null;
  const cover = COVERAGE[stat];
  const out = new Map();
  const unknown = new Set();
  for (const i of scope.members) {
    const p = D.players[i];
    if (cover && !cover.test(p)) continue;
    if (!statKnown(scope, stat, i)) { unknown.add(i); continue; }
    const v = statValue(scope, stat, i);
    if (v > 0) out.set(i, v);
  }
  return { id: scopeId, values: out, scope, cover, unknown };
}

// Totals built on seasons we don't trust for a stat (TRUSTED_FROM) are kept
// as unknown, but their play-by-play value is still close: careers drift by
// about a sack, at most four in the checks. A question only stands when none
// of them could reach its cutoff, so its answer list is complete.
export function shaky(D, got, stat, cutoff, fail) {
  if (!TRUSTED_FROM[stat] || !got?.unknown?.size) return false;
  const kind = got.id.split('-')[0];
  const band = ['season', 'post', 'peak', 'rookie', 'final'].includes(kind) ? 2 : 5;
  for (const i of got.unknown) {
    const p = D.players[i];
    if (kind === 'career' && p.from < 1999) continue; // older partial careers: as before
    if (fail && fail(p)) continue;
    if (statValue(got.scope, stat, i) + band >= cutoff) return true;
  }
  return false;
}

export function judge(rules, extra) {
  return p => {
    for (const r of rules) if (!r.test(p)) return r.fail;
    return extra ? extra(p) : null;
  };
}

// Assemble a list question from a value map and a threshold.
function listQuestion(D, base, values, T, rules, { text, why, detail = v => v, unknown } = {}) {
  const fail = judge(rules);
  const answers = [];
  for (const [i, v] of values) {
    if (v >= T && !fail(D.players[i])) answers.push({ i, name: D.players[i].name, value: v, text: detail(v, i) });
  }
  answers.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const set = new Map(answers.map(a => [a.i, a]));
  return {
    entity: 'player', threshold: T, rules: rules.map(r => r.label), ...base, answers,
    check(i) {
      const hit = set.get(i);
      if (hit) return { ok: true, answer: hit, text: hit.text };
      const p = D.players[i];
      const f = fail(p);
      if (f) return { ok: false, why: f };
      if (unknown?.has(i)) return { ok: false, unknown: true, why: UNKNOWN_WHY };
      const v = values.get(i) || 0;
      return { ok: false, why: why ? why(v, i) : 'Not on the list' };
    },
    text,
  };
}

// ---------------------------------------------------------------- scopes for lists

function scopeFor(D, kind, rng, F) {
  const { from, to, lastPost } = seasonBounds(D, F);
  switch (kind) {
    case 'season': {
      const y = rng.int(from, to);
      const now = y === D.meta.current && !D.meta.seasonOver;
      return { id: `season-${y}`, kind, param: y, where: `in ${y}`, cover: now ? `${y} regular season, ${D.meta.progress}` : `${y} regular season` };
    }
    case 'post': {
      if (from > lastPost) return null;
      const y = rng.int(from, Math.min(to, lastPost));
      return { id: `post-${y}`, kind, param: y, where: `in the ${y} playoffs`, cover: `${y} postseason`, badge: 'Postseason' };
    }
    case 'decade': {
      const ds = ['2000s', '2010s', '2020s'].filter(d => +d.slice(0, 4) + 9 >= from && +d.slice(0, 4) <= to);
      if (!ds.length) return null;
      const d = rng.pick(ds);
      const end = d === '2020s' ? D.meta.current : +d.slice(0, 4) + 9;
      return { id: `decade-${d}`, kind, param: d, where: `in the ${d}`, cover: `${d.slice(0, 4)}–${end} regular seasons` };
    }
    case 'franchise': {
      const fr = F.teams?.length ? rng.pick(F.teams) : rng.pick(FRANCHISES);
      return { id: `franchise-${fr}`, kind, param: fr, where: `for the ${teamName(D, fr, from)}`, cover: `Regular-season games with the ${teamName(D, fr, from)}, ${from} on` };
    }
    case 'career': return { id: 'career', kind, where: '', cover: '' };
    case 'postcareer': return { id: 'postcareer', kind, where: 'in playoff games', cover: 'Playoff games since 1999', badge: 'Postseason' };
    case 'superbowl': return { id: 'superbowl', kind, where: 'in Super Bowls', cover: `Super Bowls from the 1999 season to ${lastPost}`, badge: 'Super Bowl' };
    case 'rookie': return { id: 'rookie', kind, where: 'as a rookie', cover: 'Rookie seasons, 1999 on' };
    case 'final': return { id: 'final', kind, where: 'in their final season', cover: `Final seasons, 1999–${D.meta.lastDone}` };
    case 'peak': return { id: 'peak', kind, where: '', cover: 'Single regular seasons since 1999' };
    case 'bestgame': return { id: 'bestgame', kind, where: '', cover: 'Single regular-season games since 1999' };
    case 'honors': return { id: 'honors', kind, where: '', cover: '' };
    default: return null;
  }
}

const BEST_GAME = { best_rec_yds: ['receiving yards', 'rec_yds'], best_rush_yds: ['rushing yards', 'rush_yds'], best_pass_yds: ['passing yards', 'pass_yds'], best_td: ['touchdowns', 'total_td'] };

function statPhrase(D, scope, stat, T) {
  const s = STATS[stat];
  switch (scope.kind) {
    case 'career':
      if (ALL_TIME_STATS.has(stat)) return { says: `${fmt(T)}+ career ${low(s.label)}`, cover: allTimeCover(stat) };
      return { says: `${amount(stat, T)} since 1999`, cover: s.badge === 'Postseason' ? 'Playoff games since 1999' : 'Regular-season games since 1999' };
    case 'peak': return { says: `${seasonPhrase(stat, T)} since 1999`, cover: scope.cover };
    case 'bestgame': return { says: `a ${stat === 'best_td' ? `${T}-touchdown` : `${fmt(T)}-yard ${BEST_GAME[stat][0].split(' ')[0]}`} game since 1999`, cover: scope.cover };
    case 'honors':
      return { says: amount(stat, T), cover: stat === 'rings' ? 'Titles from the 1999 season on' : 'Players drafted since 1980' };
    case 'postcareer': return { says: `${fmt(T)}+ career playoff ${low(s.label)}`, cover: scope.cover };
    default: return { says: `${fmt(T)}+ ${low(s.label)} ${scope.where}`, cover: scope.cover };
  }
}

// ---------------------------------------------------------------- list families

// Single scope, one stat, optional library rule.
const THRESH = [
  { form: 'career', stats: CLASSIC, w: [4, 3, 2, 1] },
  { form: 'career', stats: ['g100rec', 'g100rush', 'g300pass', 's1000rec', 's1000rush', 's4000pass', 's10sack', 'qb_wins', 'qb_starts'], w: [1, 3, 3, 2] },
  { form: 'career', stats: ['qb_po_wins', 'sb_games', 'cc_games'], w: [1, 2, 2, 1], post: true },
  { form: 'season', stats: [...CLASSIC, 'ppr'], w: [3, 3, 2, 2] },
  { form: 'decade', stats: CLASSIC, w: [2, 3, 3, 2] },
  { form: 'peak', stats: ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec_yds', 'rec_td', 'rec', 'sacks', 'ints', 'total_td'], w: [3, 3, 2, 1] },
  { form: 'bestgame', stats: ['best_rec_yds', 'best_rush_yds', 'best_pass_yds'], w: [0, 1, 2, 2] },
  { form: 'rookie', stats: ['pass_yds', 'pass_td', 'rush_yds', 'rec_yds', 'rec', 'sacks', 'total_td'], w: [0, 1, 2, 3] },
  { form: 'final', stats: ['pass_yds', 'rush_yds', 'rec_yds', 'scrim_yds'], w: [0, 0, 1, 3] },
  { form: 'franchise', stats: ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec_yds', 'rec_td', 'rec', 'sacks', 'total_td'], w: [1, 2, 3, 3] },
  { form: 'postcareer', stats: ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec_yds', 'rec_td', 'rec', 'sacks', 'ints', 'total_td'], w: [1, 2, 3, 2], post: true },
  { form: 'post', stats: ['pass_yds', 'rush_yds', 'rec_yds', 'rec', 'total_td', 'sacks'], w: [0, 1, 2, 2], post: true },
  { form: 'superbowl', stats: ['rec_yds', 'rush_yds', 'pass_yds', 'total_td', 'rec'], w: [0, 1, 2, 2], post: true },
  { form: 'honors', stats: ['probowls', 'allpro'], w: [2, 2, 1, 0] },
  { form: 'career', stats: ['rec_yds_30', 'rush_yds_30'], w: [0, 0, 1, 2] },
  { form: 'career', stats: ['rush_yds', 'rush_td'], rule: 'pos-qb', w: [0, 1, 2, 1] },
  { form: 'career', stats: ['rec_yds', 'rec_td', 'rec'], rule: 'pos-te', w: [1, 2, 2, 1] },
  { form: 'career', stats: ['rec_yds', 'rec'], rule: 'pos-rb', w: [0, 1, 2, 2] },
  { form: 'career', stats: ['rec_yds', 'rush_yds', 'total_td'], rule: 'undrafted', w: [0, 1, 2, 3] },
  { form: 'career', stats: ['rec_yds', 'rush_yds', 'pass_yds', 'rec_td'], rule: 'day-two-plus', w: [0, 1, 2, 2] },
  { form: 'career', stats: ['rush_yds', 'rec_yds'], rule: 'seventh-round', w: [0, 0, 1, 2] },
  { form: 'career', stats: ['rec_yds', 'rush_yds', 'pass_yds', 'total_td', 'sacks'], rule: 'class', w: [0, 1, 2, 2] },
  { form: 'career', stats: ['rec_yds', 'rush_yds', 'pass_yds', 'total_td', 'sacks', 'ints'], rule: 'college', w: [0, 1, 2, 2] },
  { form: 'career', stats: ['rec_yds', 'rush_yds', 'total_td'], rule: 'four-teams', w: [0, 0, 1, 2] },
];

const COLLEGES = ['Alabama', 'Ohio St.', 'LSU', 'Georgia', 'USC', 'Florida', 'Michigan', 'Notre Dame', 'Miami (FL)', 'Texas',
  'Oklahoma', 'Penn St.', 'Florida St.', 'Clemson', 'Tennessee', 'Auburn', 'Oregon', 'Wisconsin', 'Iowa', 'Stanford',
  'Nebraska', 'UCLA', 'Washington', 'Texas A&M', 'Pittsburgh', 'Virginia Tech', 'California', 'Purdue', 'Boston College', 'TCU'];

async function thresholdFamily(D, ctx, entry) {
  const { rng, F } = ctx;
  const stat = rng.pick(entry.stats);
  const scope = scopeFor(D, entry.form, rng, F);
  if (!scope) return null;
  const got = await scopeValues(D, scope.id, stat);
  if (!got) return null;
  const rules = filterRules(D, F, { careerScope: !['season', 'post', 'decade'].includes(scope.kind) });
  let ruleTag = '';
  if (entry.rule === 'class') {
    const y = rng.int(1990, D.meta.lastDone - 3);
    rules.push(libraryRule(D, 'class', y));
    ruleTag = `class${y}`;
  } else if (entry.rule === 'college') {
    const c = rng.pick(COLLEGES);
    rules.push(collegeRule(c));
    ruleTag = `college${c}`;
  } else if (entry.rule) {
    if (entry.rule.startsWith('pos-') && F.positions?.length) {
      const g = entry.rule.slice(4).toUpperCase();
      if (!F.positions.includes(g)) return null;
    }
    rules.push(libraryRule(D, entry.rule));
    ruleTag = entry.rule;
  }
  const fail = judge(rules);
  const vals = [...got.values].filter(([i]) => !fail(D.players[i])).map(([, v]) => v);
  const T = pickThreshold(vals, ctx.size, rng, floorFor(scope.kind, stat));
  if (T === null || shaky(D, got, stat, T, fail)) return null;
  const phrase = statPhrase(D, scope, stat, T);
  const pos = rules.find(r => r.id.startsWith('pos'));
  const groups = pos ? (pos.id.startsWith('pos:') ? pos.id.slice(4).split('+') : [pos.id.slice(4).toUpperCase()]) : null;
  const noun = nounFor(groups && groups.length === 1 ? groups : null);
  const shown = rules.filter(r => !r.id.startsWith('pos') || (groups && groups.length > 1));
  const lead = ruleLead(shown);
  const s = STATS[stat];
  const unit = v => `${fmt(v)} ${plural(v, s.one, s.many)}`;
  return listQuestion(D, {
    id: `thr|${scope.id}|${stat}|${T}|${ruleTag}|${rules.map(r => r.id).join('+')}`,
    family: 'threshold',
    prompt: `${cap(noun[1])}${lead} with ${phrase.says}`,
    stat: { id: stat, label: s.label, one: s.one, many: s.many },
    coverage: statNote(phrase.cover || scope.cover, stat),
    badge: s.badge || scope.badge || 'Regular season',
    rules: shown.filter(r => !r.lead).map(r => r.label),
  }, got.values, T, rules, {
    unknown: got.unknown,
    detail: v => unit(v),
    why: v => (v ? `Has ${unit(v)}` : `No ${low(s.label)} on record here`),
  });
}

// "Alabama players", "2014 draft picks": some rules read better at the front.
function ruleLead(rules) {
  const out = [];
  for (const r of rules) {
    if (r.id.startsWith('college:')) { out.push(` from ${r.id.slice(8)}`); r.lead = true; }
    if (r.id === 'class') { out.push(` from the ${r.label.match(/\d{4}/)[0]} draft`); r.lead = true; }
  }
  return out.join('');
}

// A season of T+ anywhere in a run of seasons ("a 4,000-yard passing season from 2010 through 2024").
const RANGE_STATS = ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec_yds', 'rec_td', 'rec', 'sacks', 'ints', 'total_td', 'scrim_yds'];
async function seasonRangeFamily(D, ctx) {
  const { rng, F } = ctx;
  const { from, to } = seasonBounds(D, F);
  const span = Math.min(to - from + 1, rng.int(5, 15));
  if (span < 3) return null;
  const a = rng.int(from, to - span + 1);
  const b = a + span - 1;
  const stat = rng.pick(RANGE_STATS);
  const best = new Map();
  const when = new Map();
  for (let y = a; y <= b; y++) {
    const got = await scopeValues(D, `season-${y}`, stat);
    if (!got) return null;
    for (const [i, v] of got.values) {
      if (v > (best.get(i) || 0)) { best.set(i, v); when.set(i, y); }
    }
  }
  const rules = filterRules(D, F, { careerScope: false });
  const fail = judge(rules);
  const T = pickThreshold([...best].filter(([i]) => !fail(D.players[i])).map(([, v]) => v), ctx.size, rng, floorFor('range', stat));
  if (T === null) return null;
  const groups = F.positions?.length === 1 ? F.positions : null;
  const s = STATS[stat];
  return listQuestion(D, {
    id: `range|${stat}|${a}-${b}|${T}|${rules.map(r => r.id).join('+')}`,
    family: 'range',
    prompt: `${cap(nounFor(groups)[1])} with ${seasonPhrase(stat, T)} from ${a} through ${b}`,
    stat: { id: stat, label: s.label, one: s.one, many: s.many },
    coverage: `Regular seasons ${a}–${b}${b === D.meta.current && !D.meta.seasonOver ? ` (${b} ${D.meta.progress})` : ''}`,
    badge: 'Regular season',
  }, best, T, rules, {
    detail: (v, i) => `${fmt(v)} ${plural(v, s.one, s.many)} in ${when.get(i)}`,
    why: (v, i) => (v ? `Best was ${fmt(v)} in ${when.get(i)}` : `No ${low(s.label)} from ${a} through ${b}`),
  });
}

// A season of T+ for one franchise, from that franchise's own stat lines.
const FRAN_STATS = ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec', 'rec_yds', 'rec_td', 'sacks', 'ints'];
async function franchiseSeasonFamily(D, ctx) {
  const { rng, F } = ctx;
  const fr = F.teams?.length ? rng.pick(F.teams) : rng.pick(FRANCHISES);
  const bounds = seasonBounds(D, F);
  const to = bounds.to;
  const lines = await facts(D).franchise(fr);
  const stat = rng.pick(FRAN_STATS);
  const from = Math.max(bounds.from, TRUSTED_FROM[stat] || 0);
  if (to - from < 2) return null;
  const best = new Map();
  const when = new Map();
  for (const [y, rows] of lines.seasons) {
    if (y < from || y > to) continue;
    for (const r of rows) {
      const v = r.v[stat];
      if (v > (best.get(r.i) || 0)) { best.set(r.i, v); when.set(r.i, y); }
    }
  }
  const rules = filterRules(D, F, { careerScope: false });
  const fail = judge(rules);
  const T = pickThreshold([...best].filter(([i]) => !fail(D.players[i])).map(([, v]) => v), ctx.size, rng, floorFor('franchise_season', stat));
  if (T === null) return null;
  const groups = F.positions?.length === 1 ? F.positions : null;
  const s = STATS[stat];
  const span = from === 1999 && to >= D.meta.lastDone ? 'since 1999' : `from ${from} through ${to}`;
  return listQuestion(D, {
    id: `fseason|${fr}|${stat}|${T}|${from}-${to}|${rules.map(r => r.id).join('+')}`,
    family: 'franchise-season',
    prompt: `${cap(nounFor(groups)[1])} with ${seasonPhrase(stat, T)} for the ${teamName(D, fr, from)} ${span}`,
    stat: { id: stat, label: s.label, one: s.one, many: s.many },
    coverage: `Regular-season games for the ${teamName(D, fr, from)}, ${from}–${to}. Stats with other teams don’t count.`,
    badge: 'Regular season',
  }, best, T, rules, {
    detail: (v, i) => `${fmt(v)} ${plural(v, s.one, s.many)} in ${when.get(i)}`,
    why: (v, i) => (v ? `Best for them was ${fmt(v)} in ${when.get(i)}` : `No ${low(s.label)} for the ${teamNick(D, fr)} in these seasons`),
  });
}

// Quarterbacks who started for a franchise (official starters, 1999 on).
async function franchiseQBFamily(D, ctx) {
  const { rng, F } = ctx;
  if (F.positions?.length && !F.positions.includes('QB')) return null;
  const fr = F.teams?.length ? rng.pick(F.teams) : rng.pick(FRANCHISES);
  const { from, to } = seasonBounds(D, F);
  const lines = await facts(D).franchise(fr);
  const kind = rng.weighted([{ k: 'qb_starts', w: 4 }, { k: 'qb_wins', w: 2 }, { k: 'qb_po_starts', w: 1 }], x => x.w).k;
  const tot = new Map();
  const span = new Map();
  for (const [y, rows] of lines.seasons) {
    if (y < from || y > to) continue;
    for (const r of rows) {
      if (!r.v[kind]) continue;
      tot.set(r.i, (tot.get(r.i) || 0) + r.v[kind]);
      const sp = span.get(r.i) || [y, y];
      span.set(r.i, [Math.min(sp[0], y), Math.max(sp[1], y)]);
    }
  }
  const T = 1;
  if (tot.size < ctx.size[0] || tot.size > ctx.size[1]) return null;
  const what = { qb_starts: ['started a regular-season game', 'start', 'starts'], qb_wins: ['won a regular-season start', 'win', 'wins'], qb_po_starts: ['started a playoff game', 'playoff start', 'playoff starts'] }[kind];
  const when = from === 1999 && to >= D.meta.lastDone ? 'since 1999' : `from ${from} through ${to}`;
  const range = sp => (sp[0] === sp[1] ? `${sp[0]}` : `${sp[0]}–${String(sp[1]).slice(-2)}`);
  return listQuestion(D, {
    id: `fqb|${fr}|${kind}|${from}-${to}`,
    family: 'franchise-qb',
    prompt: `Quarterbacks who ${what[0]} for the ${teamName(D, fr, from)} ${when}`,
    stat: null,
    coverage: `Starting quarterbacks from the official game records, ${from}–${to}`,
    badge: kind === 'qb_po_starts' ? 'Postseason' : 'Regular season',
  }, tot, T, [], {
    detail: (v, i) => `${v} ${plural(v, what[1], what[2])} (${range(span.get(i))})`,
    why: () => `Never ${what[0]} for them in these seasons`,
  });
}

// Teammates of a star: played in the same game for the same team.
async function teammatesFamily(D, ctx) {
  const { rng, F } = ctx;
  const R = await facts(D).rosters();
  const { from, to } = seasonBounds(D, F);
  const band = { casual: 985, pro: 960, expert: 920, sicko: 860 }[ctx.level] || 960;
  const stars = D.players.filter(p => p.fame >= band && p.to >= 2000 && R.stints(p.i).length >= 3
    && (!F.positions?.length || F.positions.includes(groupOf(p.pos))));
  if (!stars.length) return null;
  const star = rng.pick(stars);
  const onTeam = rng.chance(0.35) ? rng.pick([...new Set(R.stints(star.i).map(s => s.fr))]) : null;
  const mates = await facts(D).teammates(star.i);
  const rules = filterRules(D, F, { careerScope: false });
  const fail = judge(rules);
  const values = new Map();
  const spans = new Map();
  for (const [j, rec] of mates) {
    if (fail(D.players[j])) continue;
    const parts = rec.spans.filter(s => (!onTeam || s.fr === onTeam) && s.season >= from && s.season <= to);
    const g = parts.reduce((n, s) => n + s.games, 0);
    if (g) { values.set(j, g); spans.set(j, parts); }
  }
  if (values.size < ctx.size[0] || values.size > ctx.size[1]) return null;
  const range = from === 1999 && to >= D.meta.lastDone ? '1999 on' : `${from}–${to}`;
  const where = onTeam ? ` on the ${teamName(D, onTeam, from)}` : '';
  const groups = F.positions?.length === 1 ? F.positions : null;
  return listQuestion(D, {
    id: `mates|${star.i}|${onTeam || ''}|${from}-${to}|${rules.map(r => r.id).join('+')}`,
    family: 'teammates',
    prompt: `${cap(nounFor(groups)[1])} who played in a game alongside ${star.name}${where}`,
    stat: null, star: star.i,
    coverage: `Same team, same game, regular season or playoffs, ${range}. Linemen and others without a stat line in a game aren’t tracked for it.`,
    badge: 'Teammates',
  }, values, 1, rules, {
    detail: (v, i) => `${v} ${plural(v, 'game', 'games')} together (${[...new Set(spans.get(i).map(s => s.fr))].join(', ')})`,
    why: () => `Never played in a game with ${star.name}${where} (${range})`,
  });
}

// Pass catchers of a quarterback, from play-by-play.
async function catchersFamily(D, ctx) {
  const { rng, F } = ctx;
  const P = await facts(D).passing();
  const band = { casual: 975, pro: 940, expert: 880, sicko: 800 }[ctx.level] || 940;
  const qbs = D.players.filter(p => p.pos === 'QB' && p.fame >= band && P.from(p.i).size >= 15);
  if (!qbs.length) return null;
  const qb = rng.pick(qbs);
  const td = rng.chance(0.65);
  const rules = filterRules(D, F, { careerScope: false });
  const fail = judge(rules);
  const values = new Map();
  const rows = new Map();
  for (const [r, row] of P.from(qb.i)) {
    const v = td ? row.td + row.ptd : row.rec + row.prec;
    if (v > 0 && !fail(D.players[r])) { values.set(r, v); rows.set(r, row); }
  }
  if (values.size < ctx.size[0] || values.size > ctx.size[1]) return null;
  const span = row => (row.first === row.last ? `${row.first}` : `${row.first}–${String(row.last).slice(-2)}`);
  return listQuestion(D, {
    id: `catch|${qb.i}|${td ? 'td' : 'rec'}|${rules.map(r => r.id).join('+')}`,
    family: 'catchers',
    prompt: td ? `Players who caught a touchdown pass from ${qb.name}` : `Players who caught a pass from ${qb.name}`,
    stat: null, star: qb.i,
    coverage: 'Play-by-play, regular season and playoffs, 1999 on',
    badge: 'QB to receiver',
  }, values, 1, rules, {
    detail: (v, i) => (td ? `${v} TD ${plural(v, 'catch', 'catches')}` : `${v} ${plural(v, 'catch', 'catches')}`) + ` (${span(rows.get(i))})`,
    why: (v, i) => (td && P.from(qb.i).has(i) ? `${P.from(qb.i).get(i).rec + P.from(qb.i).get(i).prec} catches from ${qb.name}, no touchdowns` : `No ${td ? 'touchdown ' : ''}catches from ${qb.name} on record`),
  });
}

// Spent time with two franchises (rosters since 1966, game logs since 1999).
async function twoTeamsFamily(D, ctx) {
  const { rng, F } = ctx;
  const a = F.teams?.length ? rng.pick(F.teams) : rng.pick(FRANCHISES);
  const b = rng.pick(FRANCHISES.filter(f => f !== a));
  const rules = filterRules(D, F);
  const fail = judge(rules);
  const values = new Map();
  for (const p of D.players) {
    // No natural order: best-known first in the reveal.
    if (p.teams.includes(a) && p.teams.includes(b) && !fail(p)) values.set(p.i, p.fame);
  }
  if (values.size < ctx.size[0] || values.size > ctx.size[1]) return null;
  const [x, y] = [a, b].sort();
  const groups = F.positions?.length === 1 ? F.positions : null;
  return listQuestion(D, {
    id: `two|${x}|${y}|${rules.map(r => r.id).join('+')}`,
    family: 'two-teams',
    unranked: true,
    prompt: `${cap(nounFor(groups)[1])} who played for both the ${teamName(D, x)} and the ${teamName(D, y)}`,
    stat: null,
    coverage: 'Team rosters since 1966 and game logs since 1999; practice squad only doesn’t count',
    badge: 'Franchises',
  }, values, 1, rules, {
    detail: (v, i) => D.players[i].teams.join(', '),
    why: (v, i) => {
      const p = D.players[i];
      const missing = [x, y].filter(f => !p.teams.includes(f)).map(f => teamNick(D, f));
      return `Never on the ${missing.join(' or the ')} roster`;
    },
  });
}

// AP award winners, only over seasons where every winner is in the data.
const AWARD_NAMES = {
  MVP: 'AP MVP', OPOY: 'AP Offensive Player of the Year', DPOY: 'AP Defensive Player of the Year',
  OROY: 'AP Offensive Rookie of the Year', DROY: 'AP Defensive Rookie of the Year', CPOY: 'AP Comeback Player of the Year', SBMVP: 'Super Bowl MVP',
};
export { AWARD_NAMES };
async function awardsFamily(D, ctx) {
  const { rng } = ctx;
  const cover = D.meta.awards || {};
  const combos = [['MVP'], ['OPOY'], ['DPOY'], ['SBMVP'], ['OROY', 'DROY'], ['MVP', 'OPOY'], ['OPOY', 'DPOY'], ['CPOY'], ['OROY'], ['DROY'], ['MVP', 'SBMVP']];
  const ids = rng.pick(combos).filter(a => cover[a]);
  if (!ids.length) return null;
  const start = Math.max(...ids.map(a => cover[a][0]), rng.pick([1984, 1990, 2000, 2010]));
  const end = Math.min(...ids.map(a => cover[a][1]));
  if (end - start < 6) return null;
  const values = new Map();
  const years = new Map();
  for (const p of D.players) {
    const won = ids.flatMap(a => (p.awards[a] || []).filter(y => y >= start && y <= end).map(y => [a, y]));
    if (won.length) { values.set(p.i, won.length); years.set(p.i, won); }
  }
  if (values.size < ctx.size[0] || values.size > ctx.size[1]) return null;
  const names = ids.map(a => AWARD_NAMES[a]);
  return listQuestion(D, {
    id: `award|${ids.join('+')}|${start}`,
    family: 'awards',
    prompt: `${ids.length > 1 ? `Winners of the ${names.join(' or ')}` : `${names[0]} winners`} from ${start} through ${end}`,
    stat: null,
    coverage: `Award seasons ${start}–${end}, from Wikipedia’s award lists`,
    badge: 'Awards',
  }, values, 1, [], {
    detail: (v, i) => years.get(i).map(([a, y]) => `${a} ${y}`).join(', '),
    why: (v, i) => {
      const p = D.players[i];
      const other = ids.flatMap(a => (p.awards[a] || []).map(y => `${a} ${y}`));
      return other.length ? `Won it outside ${start}–${end} (${other.join(', ')})` : `Didn’t win it from ${start} through ${end}`;
    },
  });
}

// ---------------------------------------------------------------- list question

export const LIST_FAMILIES = [
  { id: 'threshold', w: [6, 6, 6, 5], make: async (D, ctx) => thresholdFamily(D, ctx, ctx.rng.weighted(THRESH.filter(e => fitsSeason(e, ctx.F) && e.w[ctx.li] > 0), e => e.w[ctx.li])) },
  { id: 'range', w: [3, 3, 2, 1], make: seasonRangeFamily, reg: true },
  { id: 'franchise-season', w: [1, 2, 3, 3], make: franchiseSeasonFamily, reg: true },
  { id: 'franchise-qb', w: [1, 2, 3, 4], make: franchiseQBFamily, reg: true },
  { id: 'teammates', w: [2, 2, 2, 2], make: teammatesFamily },
  { id: 'catchers', w: [2, 2, 2, 2], make: catchersFamily },
  { id: 'two-teams', w: [1, 2, 2, 2], make: twoTeamsFamily, reg: true },
  { id: 'awards', w: [2, 2, 1, 1], make: awardsFamily, reg: true, noFilters: true },
];
const LEVEL_INDEX = { casual: 0, pro: 1, expert: 2, sicko: 3 };

function fitsSeason(e, F) {
  if (F.season === 'post') return !!e.post;
  if (F.season === 'reg') return !e.post;
  return true;
}

// opts: { level, filters, size: [lo, hi], avoid: Set, families? }
export async function listQuestionFor(D, rng, opts) {
  const F = { ...defaultFilters(), ...(opts.filters || {}) };
  const ctx = { rng, F, level: opts.level || 'pro', li: LEVEL_INDEX[opts.level || 'pro'], size: opts.size || [20, 400] };
  let fams = LIST_FAMILIES.filter(f => (!opts.families || opts.families.includes(f.id)) && f.w[ctx.li] > 0);
  if (F.season === 'post') fams = fams.filter(f => f.id === 'threshold');
  if (F.franchise) fams = fams.filter(f => ['franchise-season', 'franchise-qb', 'teammates', 'two-teams', 'threshold'].includes(f.id));
  if (F.positions?.length || F.era || F.activeOnly) fams = fams.filter(f => !f.noFilters);
  for (let attempt = 0; attempt < 60; attempt++) {
    const fam = rng.weighted(fams, f => f.w[ctx.li]);
    const q = await fam.make(D, ctx);
    if (!q || (opts.avoid && opts.avoid.has(q.id))) continue;
    if (q.answers.length < ctx.size[0] || q.answers.length > ctx.size[1]) continue;
    q.level = ctx.level;
    return q;
  }
  throw new Error('Couldn’t find a category with enough answers for these settings. Try a wider era or more positions.');
}

// ---------------------------------------------------------------- boards (Stat Feud)

const BOARD_SPECS = [
  { form: 'career', stats: CLASSIC, w: [4, 2, 1, 0] },
  { form: 'decade', stats: [...CLASSIC, 'ppr', 'pass_int', 'fum_lost', 'sacks_taken'], w: [3, 4, 3, 2] },
  { form: 'season', stats: [...CLASSIC, 'ppr', 'targets', 'carries', 'tackles', 'pass_int'], w: [3, 3, 2, 2] },
  { form: 'postcareer', stats: ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec_yds', 'rec_td', 'rec', 'sacks', 'ints', 'total_td', 'pass_int'], w: [2, 3, 3, 2], post: true },
  { form: 'career', stats: ['qb_po_wins', 'sb_games', 'cc_games'], w: [1, 2, 2, 1], post: true },
  { form: 'superbowl', stats: ['rec_yds', 'rush_yds', 'pass_yds', 'total_td', 'rec', 'sacks'], w: [1, 2, 2, 2], post: true },
  { form: 'post', stats: ['pass_yds', 'rush_yds', 'rec_yds', 'total_td', 'sacks'], w: [0, 1, 2, 2], post: true },
  { form: 'franchise', stats: ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec_yds', 'rec_td', 'rec', 'sacks', 'ints', 'total_td'], w: [2, 3, 3, 3] },
  { form: 'career', stats: ['g100rec', 'g100rush', 'g300pass', 'g400pass', 's1000rec', 's1000rush', 's10sack', 'qb_wins', 'gmulti_td', 'rec_yds_30', 'rush_yds_30', 'franchises', 'seasons'], w: [1, 2, 3, 3] },
  { form: 'rookie', stats: ['pass_yds', 'pass_td', 'rush_yds', 'rec_yds', 'rec', 'sacks', 'scrim_yds'], w: [1, 2, 3, 3] },
  { form: 'final', stats: ['pass_yds', 'rush_yds', 'rec_yds', 'scrim_yds', 'pass_td'], w: [0, 1, 2, 3] },
  { form: 'peak', stats: ['pass_yds', 'rush_yds', 'rec_yds', 'sacks', 'ppr'], w: [1, 1, 1, 0] },
  { form: 'bestgame', stats: ['best_rec_yds', 'best_rush_yds', 'best_pass_yds', 'best_td'], w: [1, 2, 2, 2] },
  { form: 'honors', stats: ['probowls', 'allpro', 'rings'], w: [2, 2, 1, 1] },
  { form: 'career', stats: ['rush_yds', 'rush_td'], rule: 'pos-qb', w: [1, 2, 2, 1] },
  { form: 'career', stats: ['rec_yds', 'rec_td', 'rec'], rule: 'pos-te', w: [1, 2, 2, 1] },
  { form: 'career', stats: ['rec_yds', 'rec'], rule: 'pos-rb', w: [0, 1, 2, 2] },
  { form: 'career', stats: ['rec_yds', 'rec_td', 'rush_yds', 'total_td', 'sacks', 'ints'], rule: 'undrafted', w: [0, 1, 2, 3] },
  { form: 'career', stats: ['rec_yds', 'rec_td', 'pass_yds'], rule: 'day-two-plus', w: [0, 1, 2, 2] },
  { form: 'career', stats: ['rec_yds', 'rush_yds', 'pass_yds', 'sacks', 'total_td'], rule: 'college', w: [0, 1, 2, 3] },
  { form: 'career', stats: ['rec_yds', 'rush_yds', 'pass_yds', 'total_td', 'sacks'], rule: 'class', w: [0, 1, 2, 3] },
  { form: 'decade', stats: ['rec_yds', 'rec_td'], rule: 'pos-te', w: [0, 1, 2, 2] },
];

// A hidden top-N. Ties at the cut are all on the board, so N can grow.
export async function boardFor(D, rng, opts) {
  const F = { ...defaultFilters(), ...(opts.filters || {}) };
  const li = LEVEL_INDEX[opts.level || 'pro'];
  const N = opts.n || 10;
  const specs = BOARD_SPECS.filter(e => e.w[li] > 0 && fitsSeason(e, F) && (!F.franchise || e.form === 'franchise' || rng.chance(0.15)));
  for (let attempt = 0; attempt < 60; attempt++) {
    const e = rng.weighted(specs, x => x.w[li]);
    const stat = rng.pick(e.stats);
    const scope = scopeFor(D, e.form, rng, F);
    if (!scope) continue;
    const got = await scopeValues(D, scope.id, stat);
    if (!got) continue;
    const rules = filterRules(D, F, { careerScope: !['season', 'post', 'decade'].includes(scope.kind) });
    let tag = '';
    if (e.rule === 'college') { const c = rng.pick(COLLEGES); rules.push(collegeRule(c)); tag = c; }
    else if (e.rule === 'class') { const y = rng.int(1990, D.meta.lastDone - 3); rules.push(libraryRule(D, 'class', y)); tag = String(y); }
    else if (e.rule) {
      if (e.rule.startsWith('pos-') && F.positions?.length && !F.positions.includes(e.rule.slice(4).toUpperCase())) continue;
      rules.push(libraryRule(D, e.rule));
    }
    const fail = judge(rules);
    const pool = [...got.values].filter(([i]) => !fail(D.players[i])).sort((a, b) => b[1] - a[1]);
    if (pool.length < N + 3) continue;
    const cut = pool[N - 1][1];
    const rows = pool.filter(([, v]) => v >= cut);
    if (rows.length > N + 3 || cut <= 0) continue; // a 9-way tie at 1 isn't a leaderboard
    if (shaky(D, got, stat, cut, fail)) continue;
    const id = `board|${scope.id}|${stat}|${rules.map(r => r.id).join('+')}|${tag}|${N}`;
    if (opts.avoid?.has(id)) continue;
    const s = STATS[stat];
    let place = 0;
    const answers = rows.map(([i, v], n) => {
      if (n === 0 || v !== rows[n - 1][1]) place = n + 1;
      return { i, name: D.players[i].name, value: v, rank: place, text: `${fmt(v)} ${plural(v, s.one, s.many)}` };
    });
    const set = new Map(answers.map(a => [a.i, a]));
    const pos = rules.find(r => r.id.startsWith('pos'));
    const groups = pos ? (pos.id.startsWith('pos:') ? pos.id.slice(4).split('+') : [pos.id.slice(4).toUpperCase()]) : null;
    const noun = nounFor(groups && groups.length === 1 ? groups : null);
    const shown = rules.filter(r => !r.id.startsWith('pos') || (groups && groups.length > 1));
    const lead = ruleLead(shown);
    const what = boardWhat(D, scope, stat);
    return {
      id, kind: 'board', entity: 'player', family: 'board', level: opts.level || 'pro',
      prompt: `Most ${what.says} by ${noun[1]}${lead}`.replace(`by players${lead}`, lead ? `by players${lead}` : 'by any player'),
      title: `Top ${N}: ${cap(what.says)}`,
      stat: { id: stat, label: s.label, one: s.one, many: s.many },
      coverage: statNote(what.cover, stat), badge: s.badge || scope.badge || 'Regular season',
      rules: shown.filter(r => !r.lead).map(r => r.label).concat(pos && !(groups && groups.length > 1) ? [pos.label] : []),
      n: N, answers,
      check(i) {
        const hit = set.get(i);
        if (hit) return { ok: true, answer: hit };
        const p = D.players[i];
        const f = fail(p);
        if (f) return { ok: false, why: f };
        if (got.unknown.has(i)) return { ok: false, unknown: true, why: UNKNOWN_WHY };
        const v = got.values.get(i) || 0;
        return { ok: false, why: v ? `Has ${fmt(v)}, not top ${N}` : `No ${low(s.label)} here` };
      },
    };
  }
  throw new Error('Couldn’t build a leaderboard for these settings. Try a wider filter.');
}

function boardWhat(D, scope, stat) {
  const s = STATS[stat];
  const L = low(s.label);
  switch (scope.kind) {
    case 'career': return ALL_TIME_STATS.has(stat) ? { says: `career ${L}`, cover: allTimeCover(stat) } : { says: `${L} since 1999`, cover: s.badge === 'Postseason' ? 'Playoff games since 1999' : 'Regular-season games since 1999' };
    case 'peak': return { says: `${L} in a single season since 1999`, cover: scope.cover };
    case 'bestgame': return { says: `${BEST_GAME[stat][0]} in a single game since 1999`, cover: scope.cover };
    case 'postcareer': return { says: `career playoff ${L} since 1999`, cover: scope.cover };
    case 'honors': return { says: L, cover: stat === 'rings' ? 'Titles from the 1999 season on' : 'Players drafted since 1980' };
    default: return { says: `${L} ${scope.where}`, cover: scope.cover };
  }
}

// ---------------------------------------------------------------- the blind spot

// A spot round: a rule, and a direction. Everyone who meets the rule is a
// valid answer; the best answer is the one at the extreme of the objective.
//   above:  stat >= T, closest to T wins
//   below:  0 < stat < T, closest to T wins
//   min:    stat >= T, fewest of another stat wins
//   max:    stat >= T, most of another stat wins
//   pick:   stat >= T, latest draft pick wins (drafted players only)
const SPOT_PAIRS = {
  season: [
    ['rec_yds', 'rec', 'min', 'fewest catches'], ['rec_yds', 'targets', 'min', 'fewest targets'], ['rush_yds', 'carries', 'min', 'fewest carries'],
    ['pass_td', 'pass_yds', 'min', 'fewest passing yards'], ['pass_yds', 'pass_td', 'min', 'fewest touchdown passes'],
    ['rush_td', 'rush_yds', 'min', 'fewest rushing yards'], ['rec_td', 'rec', 'min', 'fewest catches'], ['pass_yds', 'pass_int', 'max', 'most interceptions'],
    ['rec', 'rec_yds', 'min', 'fewest receiving yards'], ['sacks', 'tackles', 'min', 'fewest tackles'],
  ],
  career: [
    ['rec_td', 'rec', 'min', 'fewest career catches'], ['pass_yds', 'pass_td', 'min', 'fewest career touchdown passes'],
    ['rec', 'rec_td', 'min', 'fewest career receiving touchdowns'], ['rush_yds', 'rush_td', 'min', 'fewest career rushing touchdowns'],
    ['pass_td', 'pass_yds', 'min', 'fewest career passing yards'],
  ],
};
const ABOVE_STATS = ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec_yds', 'rec_td', 'rec', 'sacks', 'total_td', 'scrim_yds'];
const MILESTONES = {
  pass_yds: { season: [3000, 3500, 4000, 4500], career: [10000, 20000, 30000, 40000], decade: [10000, 20000, 30000], postcareer: [1000, 2000, 3000, 5000], post: [600, 800, 1000] },
  pass_td: { season: [20, 25, 30, 35], career: [100, 150, 200, 250], decade: [100, 150], postcareer: [5, 10, 15, 20], post: [5, 6, 8] },
  rush_yds: { season: [1000, 1200, 1500], career: [5000, 7500, 10000], decade: [5000, 7500], postcareer: [250, 500, 750, 1000], post: [150, 200, 300] },
  rush_td: { season: [10, 12, 15], career: [50, 75, 100], decade: [40, 60], postcareer: [3, 5, 8] },
  rec_yds: { season: [1000, 1200, 1400], career: [5000, 7500, 10000], decade: [5000, 7500], postcareer: [250, 500, 750, 1000], post: [150, 200, 300] },
  rec_td: { season: [8, 10, 12], career: [40, 50, 75, 100], decade: [40, 50], postcareer: [3, 5, 8] },
  rec: { season: [80, 90, 100], career: [500, 600, 750, 1000], decade: [500, 600], postcareer: [20, 30, 50], post: [12, 15, 20] },
  sacks: { season: [8, 10, 12, 15], career: [50, 75, 100], decade: [50, 75], postcareer: [3, 5, 8] },
  total_td: { season: [10, 12, 15], career: [50, 75, 100], decade: [50, 75], postcareer: [4, 6, 10], post: [3, 4] },
  scrim_yds: { season: [1500, 1750, 2000], career: [10000, 12500, 15000], decade: [7500, 10000], postcareer: [500, 1000, 1500] },
};

export async function spotFor(D, rng, opts) {
  const F = { ...defaultFilters(), ...(opts.filters || {}) };
  const li = LEVEL_INDEX[opts.level || 'pro'];
  const types = [{ t: 'above', w: 4 }, { t: 'below', w: 2 }, { t: 'pair', w: 4 }, { t: 'pick', w: 2 }];
  for (let attempt = 0; attempt < 80; attempt++) {
    const type = rng.weighted(types, x => x.w).t;
    const q = await (type === 'pick' ? spotPick(D, rng, F, li) : type === 'pair' ? spotPair(D, rng, F) : spotEdge(D, rng, F, type));
    if (!q || opts.avoid?.has(q.id)) continue;
    if (q.answers.length < (opts.min || 8)) continue;
    q.level = opts.level || 'pro';
    return q;
  }
  throw new Error('Couldn’t build a Blind Spot round for these settings. Try a wider filter.');
}

function spotScope(D, rng, F, kinds) {
  const kind = F.season === 'post' ? rng.pick(['postcareer', 'postcareer', 'post']) : rng.pick(kinds);
  return kind ? scopeFor(D, kind, rng, F) : null;
}

// Rank answers by objective (lower is better), with tied places and points.
function spotQuestion(D, base, rows, fail, objective, describe, why, unknown) {
  const sorted = [...rows].sort((a, b) => objective(a) - objective(b) || a.name.localeCompare(b.name));
  let place = 0;
  sorted.forEach((r, n) => {
    if (n === 0 || objective(r) !== objective(sorted[n - 1])) place = n + 1;
    r.rank = place;
    r.obj = objective(r);
  });
  const best = sorted[0].obj;
  const ref = sorted[Math.min(14, sorted.length - 1)].obj;
  const scale = Math.max(1e-9, ref - best);
  for (const r of sorted) {
    r.points = r.obj === best ? 100 : Math.max(5, Math.round(100 * clamp(1 - (r.obj - best) / scale, 0, 1) * 0.9));
    r.text = describe(r);
  }
  const set = new Map(sorted.map(r => [r.i, r]));
  return {
    ...base, kind: 'spot', entity: 'player', answers: sorted, best,
    check(i) {
      const hit = set.get(i);
      if (hit) return { ok: true, answer: hit };
      const f = fail(D.players[i]);
      if (!f && unknown?.has(i)) return { ok: false, unknown: true, why: UNKNOWN_WHY };
      return { ok: false, why: f || why(i) };
    },
  };
}

async function spotEdge(D, rng, F, dir) {
  const stat = rng.pick(ABOVE_STATS);
  const scope = spotScope(D, rng, F, ['season', 'season', 'career', 'decade']);
  if (!scope) return null;
  const ms = MILESTONES[stat][scope.kind === 'season' ? 'season' : scope.kind];
  if (!ms) return null;
  if (scope.kind === 'career' && !ALL_TIME_STATS.has(stat)) return null;
  const T = rng.pick(ms);
  const got = await scopeValues(D, scope.id, stat);
  if (!got) return null;
  const rules = filterRules(D, F, { careerScope: ['career', 'postcareer'].includes(scope.kind) });
  const fail = judge(rules);
  const s = STATS[stat];
  const where = scope.kind === 'career' ? 'in their career' : scope.kind === 'postcareer' ? 'in playoff games since 1999' : scope.where;
  const rows = [];
  for (const [i, v] of got.values) {
    if (fail(D.players[i])) continue;
    if (dir === 'above' ? v >= T : v < T) rows.push({ i, name: D.players[i].name, value: v });
  }
  const near = rows.filter(r => Math.abs(r.value - T) <= T * 0.08).length;
  if (rows.length < 8 || near < 2) return null;
  if (shaky(D, got, stat, dir === 'above' ? T : Math.max(...rows.map(r => r.value)), fail)) return null;
  const groups = F.positions?.length === 1 ? F.positions : null;
  const noun = nounFor(groups);
  const label = low(s.label);
  const say = dir === 'above'
    ? `Name a ${noun[0]} with at least ${fmt(T)} ${label} ${where}. Closest to ${fmt(T)} wins.`
    : `Name a ${noun[0]} who fell short of ${fmt(T)} ${label} ${where}. Highest total under ${fmt(T)} wins.`;
  return spotQuestion(D, {
    id: `spot|${dir}|${scope.id}|${stat}|${T}|${rules.map(r => r.id).join('+')}`,
    family: `spot-${dir}`, prompt: say,
    rule: dir === 'above' ? `${fmt(T)}+ ${label} ${where}` : `1 to ${fmt(T - (Number.isInteger(T) ? 1 : 0.5))} ${label} ${where}`,
    goal: dir === 'above' ? `Closest to ${fmt(T)} without going under` : `Closest to ${fmt(T)} without reaching it`,
    stat: { id: stat, label: s.label, one: s.one, many: s.many },
    coverage: statNote(scope.kind === 'career' ? allTimeCover(stat) : scope.cover, stat),
    badge: scope.badge || 'Regular season', rules: rules.map(r => r.label),
  }, rows, judge(rules), r => (dir === 'above' ? r.value - T : T - r.value),
  r => `${fmt(r.value)} ${plural(r.value, s.one, s.many)}`,
  i => {
    const v = got.values.get(i) || 0;
    return dir === 'above' ? (v ? `Only ${fmt(v)}, under ${fmt(T)}` : `No ${label} ${where}`) : v >= T ? `${fmt(v)}: reached ${fmt(T)}` : `No ${label} ${where}`;
  }, got.unknown);
}

async function spotPair(D, rng, F) {
  const kind = rng.chance(0.65) ? 'season' : 'career';
  if (F.season === 'post') return null;
  const scope = scopeFor(D, kind, rng, F);
  if (!scope) return null;
  const [a, b, dir, goal] = rng.pick(SPOT_PAIRS[kind]);
  const T = rng.pick(MILESTONES[a]?.[kind] || [0]);
  if (!T) return null;
  const ga = await scopeValues(D, scope.id, a);
  const scopeObj = await D.scope(scope.id);
  if (!ga || !scopeObj.has(STATS[b].parts ? STATS[b].parts[0] : b)) return null;
  const rules = filterRules(D, F, { careerScope: kind === 'career' });
  const fail = judge(rules);
  const rows = [];
  const unknown = new Set(ga.unknown);
  for (const [i, v] of ga.values) {
    if (v < T || fail(D.players[i])) continue;
    if (!statKnown(scopeObj, b, i)) { unknown.add(i); continue; }
    rows.push({ i, name: D.players[i].name, value: v, other: statValue(scopeObj, b, i) });
  }
  if (rows.length < 8 || shaky(D, ga, a, T, fail)) return null;
  // A sure qualifier whose objective total is untrusted could be the answer.
  if (TRUSTED_FROM[b] && unknown.size > ga.unknown.size) return null;
  const sa = STATS[a];
  const sb = STATS[b];
  const where = kind === 'career' ? 'career' : scope.where;
  const groups = F.positions?.length === 1 ? F.positions : null;
  const noun = nounFor(groups);
  return spotQuestion(D, {
    id: `spot|pair|${scope.id}|${a}|${b}|${T}|${rules.map(r => r.id).join('+')}`,
    family: 'spot-pair',
    prompt: kind === 'career'
      ? `Name a ${noun[0]} with ${fmt(T)}+ career ${low(sa.label)}. The one with the ${goal} wins.`
      : `Name a ${noun[0]} with ${fmt(T)}+ ${low(sa.label)} ${where}. The one with the ${goal} that season wins.`,
    rule: kind === 'career' ? `${fmt(T)}+ career ${low(sa.label)}` : `${fmt(T)}+ ${low(sa.label)} ${where}`,
    goal: cap(goal),
    stat: { id: b, label: sb.label, one: sb.one, many: sb.many }, rule2: a,
    coverage: statNote(kind === 'career' ? allTimeCover([a, b]) : scope.cover, a, b),
    badge: 'Regular season', rules: rules.map(r => r.label),
  }, rows, fail, r => (dir === 'min' ? r.other : -r.other),
  r => `${fmt(r.other)} ${plural(r.other, sb.one, sb.many)} · ${fmt(r.value)} ${plural(r.value, sa.one, sa.many)}`,
  i => {
    const v = ga.values.get(i) || 0;
    return v ? `${fmt(v)} ${low(sa.label)}, under ${fmt(T)}` : `No ${low(sa.label)} ${kind === 'career' ? 'on record' : where}`;
  }, unknown);
}

async function spotPick(D, rng, F, li) {
  if (F.season === 'post') return null;
  const opts = [
    ['career', 'rush_yds', [5000, 7500, 10000]], ['career', 'rec_yds', [7500, 10000]], ['career', 'pass_yds', [20000, 30000, 40000]],
    ['career', 'rec_td', [50, 75]], ['career', 'sacks', [50, 75, 100]], ['career', 'rush_td', [50, 75]],
    ['honors', 'probowls', [3, 4, 5, 6]], ['career', 's1000rec', [3, 4, 5]], ['career', 's1000rush', [2, 3, 4]],
  ];
  const [kind, stat, ms] = rng.pick(opts);
  const T = rng.pick(ms);
  const scope = scopeFor(D, kind, rng, F);
  const got = await scopeValues(D, scope.id, stat);
  if (!got) return null;
  const drafted = { id: 'drafted', label: 'Drafted players only (1980 drafts on)', fail: 'Wasn’t drafted, or drafted before 1980', test: p => p.draftYear >= 1980 && p.draftPick > 0 };
  const rules = [...filterRules(D, F), drafted];
  const fail = judge(rules);
  const rows = [];
  for (const [i, v] of got.values) {
    if (v < T || fail(D.players[i])) continue;
    const p = D.players[i];
    rows.push({ i, name: p.name, value: v, pick: p.draftPick, round: p.draftRound, year: p.draftYear });
  }
  if (rows.length < 8 || shaky(D, got, stat, T, fail)) return null;
  const s = STATS[stat];
  const says = kind === 'honors' ? amount(stat, T) : ALL_TIME_STATS.has(stat) ? `${fmt(T)}+ career ${low(s.label)}` : `${amount(stat, T)} since 1999`;
  return spotQuestion(D, {
    id: `spot|pick|${stat}|${T}|${rules.map(r => r.id).join('+')}`,
    family: 'spot-pick',
    prompt: `Name a drafted player with ${says}. The latest draft pick wins.`,
    rule: says, goal: 'Latest overall draft pick',
    stat: { id: stat, label: s.label, one: s.one, many: s.many },
    coverage: kind === 'honors' ? 'Pro Bowls for players drafted since 1980' : ALL_TIME_STATS.has(stat) ? `${allTimeCover(stat)}; draft records from 1980 on` : 'Regular-season games since 1999; draft records from 1980 on',
    badge: 'Draft', rules: rules.map(r => r.label),
  }, rows, fail, r => -r.pick,
  r => `Pick ${r.pick} (round ${r.round}, ${r.year}) · ${fmt(r.value)} ${plural(r.value, s.one, s.many)}`,
  i => {
    const v = got.values.get(i) || 0;
    return v ? `${fmt(v)} ${low(s.label)}, under ${fmt(T)}` : `No ${low(s.label)} on record`;
  }, got.unknown);
}

// ---------------------------------------------------------------- answers

// Did this pick already get used? Duplicates are judged on the player, not the name text.
export function judgeAnswer(q, i, used) {
  if (used?.has(i)) return { ok: false, dup: true, why: 'Already named' };
  return q.check(i);
}
