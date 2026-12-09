// Round generation, eligibility and scoring. Pure functions over the data
// object from data.js, so the same code runs in the browser and in tests.

import { STATS, TEAM_STATS, ALL_TIME_STATS, SCOPE_KINDS, RESTRICTIONS, PACKS, DIFFICULTIES, MODES, RANK_SIZES } from './catalog.js';
import { FRANCHISES } from './data.js';
import { r1, makeRng, hashSeed, b64urlEncode, b64urlDecode, uid } from './util.js';

// A round needs this many players with a nonzero value per pick, so the last
// picks of a big draft aren't forced onto players with nothing.
export const SLACK = 1.3;
export const MAX_EACH = 20;

// ---------------------------------------------------------------- basics

export function draftOrder(playerCount, picksEach, style, first) {
  const base = Array.from({ length: playerCount }, (_, i) => (i + first) % playerCount);
  const order = [];
  for (let round = 0; round < picksEach; round++) {
    order.push(...(style === 'snake' && round % 2 ? [...base].reverse() : base));
  }
  return order;
}

export function niceTarget(v) {
  const step = v >= 100000 ? 1000 : v >= 20000 ? 250 : v >= 5000 ? 50 : v >= 1000 ? 25 : v >= 300 ? 10 : v >= 100 ? 5 : 1;
  return Math.max(step, Math.round(v / step) * step);
}

export function statValue(scope, statId, idx) {
  const parts = STATS[statId]?.parts;
  return r1(parts ? parts.reduce((s, k) => s + scope.raw(k, idx), 0) : scope.raw(statId, idx));
}

// False when the stat (or any part of it) is a total we don't have for this
// player: some pre-1999 careers are only partly on record.
export function statKnown(scope, statId, idx) {
  const u = scope.unknown?.get(idx);
  if (!u) return true;
  const parts = STATS[statId]?.parts || [statId];
  return !parts.some(k => u.has(k));
}
export const UNKNOWN_WHY = 'Can’t check: that total isn’t fully on record for this older career';

const teamLabel = (D, f) => D.team(f)?.name || f;

// ---------------------------------------------------------------- scopes

function scopeSeasons(D) {
  const m = D.meta;
  const live = !m.seasonOver && m.weekDone >= 4; // a few weeks in, "so far" is a real stat
  return { first: 1999, lastDone: m.lastDone, current: m.current, live, lastPost: m.lastPost };
}

// Turn a pack rule's scope form into a concrete scope with labels.
export function resolveScope(form, D, rng, opts = {}) {
  const S = scopeSeasons(D);
  const [kind, flavor] = form.split(':');
  const season = y => {
    const now = y === S.current && !D.meta.seasonOver;
    return {
      id: `season-${y}`, kind: 'season', param: y,
      label: now ? `${y} season so far` : `${y} season`,
      sub: now ? `Regular season, ${D.meta.progress}` : 'Regular season',
    };
  };
  switch (kind) {
    case 'season': {
      let y;
      if (flavor === 'recent') y = S.live && !opts.stable && rng.chance(0.5) ? S.current : S.lastDone;
      else if (flavor === 'old') y = rng.int(1999, 2015);
      else y = rng.int(1999, S.lastDone);
      return season(y);
    }
    case 'post': {
      const y = flavor === 'last' ? S.lastPost : rng.int(1999, S.lastPost);
      return { id: `post-${y}`, kind: 'post', param: y, label: `${y} playoffs`, sub: `Postseason games of the ${y} season` };
    }
    case 'decade': {
      const d = rng.pick(opts.stable ? ['2000s', '2010s'] : ['2000s', '2010s', '2020s']);
      const end = d === '2020s' ? S.current : Number(d.slice(0, 4)) + 9;
      return { id: `decade-${d}`, kind: 'decade', param: d, label: `The ${d}`, sub: `${d.slice(0, 4)}–${end} regular seasons` };
    }
    case 'franchise': {
      const f = rng.pick(FRANCHISES);
      return { id: `franchise-${f}`, kind: 'franchise', param: f, label: `With the ${teamLabel(D, f)}`, sub: 'Regular-season games for them since 1999' };
    }
    case 'career': return { id: 'career', kind: 'career', label: 'Career', sub: 'Regular season, all-time' };
    case 'postcareer': return { id: 'postcareer', kind: 'postcareer', label: 'Playoff career', sub: 'Postseason games since 1999' };
    case 'superbowl': return { id: 'superbowl', kind: 'superbowl', label: 'Super Bowls', sub: `Every Super Bowl from the 1999 season to ${S.lastPost}` };
    case 'rookie': return { id: 'rookie', kind: 'rookie', label: 'Rookie season', sub: 'Rookies from 1999 on' };
    case 'final': return { id: 'final', kind: 'final', label: 'Final season', sub: `Last season played, 1999–${S.lastDone}` };
    case 'peak': return { id: 'peak', kind: 'peak', label: 'Best single season', sub: 'Regular seasons since 1999' };
    case 'bestgame': return { id: 'bestgame', kind: 'bestgame', label: 'Best single game', sub: 'Regular-season games since 1999' };
    case 'honors': return { id: 'honors', kind: 'honors', label: 'Career honors', sub: '' };
    case 'team': {
      if (flavor === 'season') {
        const y = rng.int(1999, S.lastDone);
        return { id: `team-${y}`, kind: 'team', param: y, label: `${y} season`, sub: 'Regular season' };
      }
      return { id: 'team', kind: 'team', label: 'Franchise history', sub: '' };
    }
    default: throw new Error(`unknown scope form ${form}`);
  }
}

// Career-scope stats beyond the classic set count games since 1999; the
// round says so instead of calling it a career total.
export function relabelForStat(scope, statId) {
  if (scope.kind === 'career' && !ALL_TIME_STATS.has(statId)) {
    const post = STATS[statId]?.badge === 'Postseason';
    return { ...scope, label: 'Since 1999', sub: post ? 'Playoff games since 1999' : 'Regular-season games since 1999' };
  }
  if (scope.kind === 'honors') {
    const sub = statId === 'rings' ? 'Titles won from the 1999 season on' : 'Players drafted since 1980';
    return { ...scope, sub };
  }
  return scope;
}

// Who a stat can honestly be counted for, beyond appearing in the scope.
export const COVERAGE = {
  probowls: { test: p => p.probowls >= 0, why: 'Pro Bowl records cover players drafted since 1980' },
  allpro: { test: p => p.allpro >= 0, why: 'All-Pro records cover players drafted since 1980' },
  rec_yds_30: { test: p => p.birthYear >= 1969, why: 'Turned 30 before 1999, outside our game logs' },
  rush_yds_30: { test: p => p.birthYear >= 1969, why: 'Turned 30 before 1999, outside our game logs' },
  seasons: { test: p => p.from >= 1999, why: 'Career began before 1999' },
  franchises: { test: p => p.from >= 1999, why: 'Career began before 1999' },
};

const NOT_IN_SCOPE = {
  season: s => `Didn’t play in the ${s.param} season`,
  post: s => `Didn’t play in the ${s.param} playoffs`,
  decade: s => `Didn’t play in the ${s.param}`,
  franchise: s => `Never played for them since 1999`,
  career: () => 'No verified career totals',
  postcareer: () => 'No playoff games since 1999',
  superbowl: () => 'No Super Bowl appearance since 1999',
  rookie: () => 'Rookie season before 1999',
  final: () => 'Still active, or retired before 1999',
  peak: () => 'No seasons since 1999',
  bestgame: () => 'No games since 1999',
  honors: () => 'No record',
};

export function ruleText(rule, D, key = 'label') {
  const R = RESTRICTIONS[rule.id];
  const p = R.param === 'team' ? teamLabel(D, rule.param) : rule.param;
  return R[key].replace('{P}', p);
}

// ---------------------------------------------------------------- rules

function compatibleRules(scopeKind, statId) {
  const group = STATS[statId]?.group;
  return Object.entries(RESTRICTIONS).filter(([, R]) =>
    (!R.scopes || R.scopes.includes(scopeKind)) && (!R.groups || R.groups.includes(group))).map(([id]) => id);
}

function ruleParam(id, D, rng) {
  const R = RESTRICTIONS[id];
  if (R.param === 'draftClass') return rng.int(2000, D.meta.lastDone - 4);
  if (R.param === 'team') return rng.pick(FRANCHISES);
  return undefined;
}

// ---------------------------------------------------------------- building

// Build a round from a fully specified spec. Returns null when the pool can't
// support the draft (too few players with the stat).
// Everyone eligible for a spec with a positive value, best first.
// unrestricted counts the pool before eligibility rules narrow it.
export async function playerPool(D, spec) {
  const statDef = STATS[spec.stat];
  const scope = await D.scope(spec.scope.id);
  if (!scope.has(statDef.parts ? statDef.parts[0] : spec.stat)) return null;
  const cover = COVERAGE[spec.stat];
  const tests = spec.rules.map(r => ({ test: RESTRICTIONS[r.id].test, param: r.param }));
  const pool = [];
  let unrestricted = 0;
  for (const idx of scope.members) {
    const p = D.players[idx];
    if (cover && !cover.test(p)) continue;
    if (!statKnown(scope, spec.stat, idx)) continue;
    const v = statValue(scope, spec.stat, idx);
    if (v <= 0) continue;
    unrestricted++;
    if (tests.every(t => t.test(p, t.param))) pool.push([p, v]);
  }
  pool.sort((a, b) => b[1] - a[1]);
  return { pool, unrestricted, statDef, cover };
}

function playerLabels(D, spec, statDef, cover) {
  return {
    stat: { id: spec.stat, label: statDef.label, one: statDef.one, many: statDef.many, note: statDef.note || '' },
    scope: relabelForStat(spec.scope, spec.stat),
    badge: statDef.badge || SCOPE_KINDS[spec.scope.kind].badge,
    rules: spec.rules.map(r => ({ ...r, label: ruleText(r, D), fail: ruleText(r, D, 'fail'), note: RESTRICTIONS[r.id].note || '' })),
    coverage: cover ? cover.why : '',
  };
}

function teamValues(D, spec) {
  const def = TEAM_STATS[spec.stat];
  const y = spec.scope.param;
  return D.teams.map(t => {
    let v;
    if (def.season) {
      const rec = D.teamSeasons[String(y)]?.[t.id];
      v = rec ? { season_wins: rec[0], season_pf: rec[1], season_pa: rec[2] }[spec.stat] : 0;
    } else v = D.teamStats[spec.stat]?.[t.id] || 0;
    return [t, v];
  });
}

function teamLabels(spec) {
  const def = TEAM_STATS[spec.stat];
  return {
    stat: { id: spec.stat, label: def.label.replace('{Y}', spec.scope.param), one: def.one, many: def.many, note: def.note || '' },
    scope: { ...spec.scope, sub: spec.scope.sub || 'Regular-season and playoff games from 1999 on, plus Super Bowl and playoff history from Wikipedia' },
    badge: SCOPE_KINDS.team.badge,
    rules: [],
    coverage: '',
  };
}

export async function buildRound(D, spec, rng) {
  if (spec.entity === 'team') return buildTeamRound(D, spec, rng);
  const found = await playerPool(D, spec);
  if (!found) return null;
  const { pool, unrestricted, statDef, cover } = found;
  const banned = pool.slice(0, spec.ban || 0);
  const open = pool.slice(banned.length);
  const need = Math.ceil(spec.n * (spec.capacityFor || spec.P) * SLACK);
  if (open.length < need || open.length < 2) return null;

  let target = spec.target;
  if (!target) {
    // Draw from the players a fan would call "good" at this: the stat's usual
    // depth, scaled by timeframe and difficulty, and shrunk in proportion when
    // a rule narrows the pool (so "Saints only" doesn't reach into scrubs).
    const kindDepth = SCOPE_KINDS[spec.scope.kind]?.depth || 1;
    const share = Math.min(1, pool.length / Math.max(1, unrestricted));
    const K = Math.min(open.length, Math.max(need, spec.n + 2, Math.round(statDef.depth * kindDepth * (spec.depthMult || 1) * share)));
    const total = rng.shuffle(open.slice(0, K)).slice(0, spec.n).reduce((s, [, v]) => s + v, 0);
    target = niceTarget(total);
  }
  return finish(D, spec, rng, {
    ...playerLabels(D, spec, statDef, cover),
    target,
    values: Object.fromEntries(open.map(([p, v]) => [p.id, v])),
    banned: banned.map(([p]) => ({ id: p.id, name: p.name, pos: p.pos })),
    depth: open.length,
  });
}

function buildTeamRound(D, spec, rng) {
  const vals = teamValues(D, spec);
  const pool = vals.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const banned = pool.slice(0, spec.ban ? Math.min(spec.ban, 4) : 0);
  const open = pool.slice(banned.length);
  const need = Math.ceil(spec.n * (spec.capacityFor || spec.P) * SLACK);
  if (open.length < need) return null;
  const target = spec.target || niceTarget(rng.shuffle(open).slice(0, spec.n).reduce((s, [, v]) => s + v, 0));
  return finish(D, spec, rng, {
    ...teamLabels(spec),
    target,
    values: Object.fromEntries(vals.map(([t, v]) => [t.id, v])), // every franchise is eligible, zeros included
    banned: banned.map(([t]) => ({ id: t.id, name: t.name, pos: 'TEAM' })),
    depth: open.length,
  });
}

// ---------------------------------------------------------------- blind rank

// How far apart neighbouring values must be, by difficulty: a Rookie list is
// clearly spread out, a Hall of Fame list can be separated by a hair.
const RANK_GAP = { rookie: 0.08, pro: 0.04, allpro: 0.025, hof: 0.012 };

function spacedEnough(sorted, gap) {
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i][1];
    const b = sorted[i + 1][1];
    if (a === b || a - b < gap * a) return false;
  }
  return true;
}

// Pick N players from the "decently gettable" band (the same depth targets
// are drawn from, so a mix of stars and solid starters, not just the top N),
// with no ties and enough room between neighbours to know the order.
export function pickRankSet(open, N, K, gap, rng) {
  const band = open.slice(0, Math.min(open.length, K));
  if (band.length < N) return null;
  // Lean toward the top of the band (names people know) without locking
  // the list to the leaders: rank r is drawn with weight 1/sqrt(r + 3).
  const draw = () => {
    const left = band.map((x, r) => ({ x, w: 1 / Math.sqrt(r + 3) }));
    const out = [];
    while (out.length < N) {
      const pick = rng.weighted(left, c => c.w);
      out.push(pick.x);
      left.splice(left.indexOf(pick), 1);
    }
    return out.sort((a, b) => b[1] - a[1]);
  };
  for (let t = 0; t < 400; t++) {
    const set = draw();
    if (spacedEnough(set, gap)) return set;
  }
  for (let t = 0; t < 200; t++) { // tight band: settle for no ties
    const set = draw();
    if (spacedEnough(set, 0)) return set;
  }
  return null;
}

function rankRound(D, spec, rng, labels, set, depth) {
  const items = (spec.order ? spec.order.map(id => set.find(([p]) => p.id === id)) : rng.shuffle(set))
    .map(([p, v]) => ({ id: p.id, name: p.name, pos: spec.entity === 'team' ? 'TEAM' : p.pos, value: v }));
  return finish(D, spec, rng, {
    ...labels,
    kind: 'rank',
    target: 0,
    values: Object.fromEntries(set.map(([p, v]) => [p.id, v])),
    banned: [],
    depth,
    items, // reveal order, the same for every player
    actual: [...set].sort((a, b) => b[1] - a[1]).map(([p]) => p.id),
    boards: Array.from({ length: spec.P }, () => Array(spec.n).fill(null)), // slot -> item index
    turn: 0,
  });
}

export async function buildRankRound(D, spec, rng) {
  let open;
  let labels;
  let share = 1;
  let statDepth;
  if (spec.entity === 'team') {
    open = teamValues(D, spec).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    labels = teamLabels(spec);
    statDepth = 32;
  } else {
    const found = await playerPool(D, spec);
    if (!found) return null;
    open = found.pool;
    share = Math.min(1, open.length / Math.max(1, found.unrestricted));
    labels = playerLabels(D, spec, found.statDef, found.cover);
    statDepth = found.statDef.depth * (SCOPE_KINDS[spec.scope.kind]?.depth || 1);
  }
  const N = spec.n;
  if (open.length < N + 2) return null;
  if (spec.order) {
    const set = spec.order.map(id => open.find(([p]) => p.id === id)).filter(Boolean);
    return set.length === spec.order.length ? rankRound(D, spec, rng, labels, set, open.length) : null;
  }
  const K = Math.min(open.length, Math.max(N * 2, N + 3, Math.round(statDepth * (spec.depthMult || 1) * share)));
  const set = pickRankSet(open, N, K, RANK_GAP[spec.difficulty] ?? RANK_GAP.pro, rng);
  return set ? rankRound(D, spec, rng, labels, set, open.length) : null;
}

// Points: a player in the exact right slot. Tiebreak: fewer total spots off.
export function rankStandings(round) {
  const N = round.n;
  const rows = round.boards.map((board, i) => {
    let correct = 0;
    let spotsOff = 0;
    board.forEach((itemIdx, slot) => {
      if (itemIdx === null || itemIdx === undefined) return;
      const real = round.actual.indexOf(round.items[itemIdx].id);
      if (real === slot) correct++;
      spotsOff += Math.abs(real - slot);
    });
    return { i, correct, spotsOff, board };
  });
  const key = r => (N - r.correct) * 1000 + r.spotsOff;
  const ranked = [...rows].sort((a, b) => key(a) - key(b));
  const top = key(ranked[0]);
  const winners = ranked.filter(r => key(r) === top).map(r => r.i);
  let place = 0;
  ranked.forEach((r, n) => { if (n === 0 || key(r) !== key(ranked[n - 1])) place = n + 1; r.place = place; });
  const tiebreak = ranked.length > 1 && ranked[0].correct === ranked[1].correct && key(ranked[0]) !== key(ranked[1]);
  return { rows, ranked, winners, tiebreak };
}

function finish(D, spec, rng, built) {
  const order = draftOrder(spec.P, spec.n, spec.style || 'snake', spec.first || 0);
  return {
    id: uid(), v: 2, created: Date.now(), dataVersion: D.version,
    mode: spec.mode, pack: spec.pack, tier: spec.tier, difficulty: spec.difficulty,
    entity: spec.entity, seed: rng.seed,
    spec: {
      entity: spec.entity, scope: spec.scope, stat: spec.stat,
      rules: spec.rules.map(r => ({ id: r.id, param: r.param })), ban: spec.ban || 0,
    },
    ...built,
    n: spec.n, P: spec.P, style: spec.style || 'snake', first: spec.first || 0, order,
    picks: [], revealed: 0, done: false,
  };
}

// ---------------------------------------------------------------- generation

function rollCount([lo, hi], previous, rng) {
  let n = rng.int(lo, hi);
  // A range should feel random: don't serve the same size twice running.
  for (let i = 0; i < 6 && hi > lo && previous && n === previous.n; i++) n = rng.int(lo, hi);
  return n;
}

const STABLE_KINDS = new Set(['season', 'post', 'decade', 'superbowl', 'team']);

// cfg: { mode, difficulty, packs, P, each:[lo,hi], style, first, tierCap?, restrictChance?, daily? }
export async function generateRound(D, cfg, rng, previous) {
  const mode = MODES[cfg.mode] || MODES.classic;
  const diff = DIFFICULTIES[cfg.difficulty] || DIFFICULTIES.pro;
  const packIds = mode.packs || cfg.packs;
  const tierCap = cfg.tierCap || diff.tier;
  // Blind Rank lists stay gettable: rules that thin the pool show up less.
  const restrictChance = (cfg.restrictChance ?? diff.restrict) * (mode.rank ? 0.5 : 1);
  const rules = [];
  for (const pack of PACKS) {
    if (!packIds.includes(pack.id)) continue;
    for (const rule of pack.rules) {
      if (rule.tier > tierCap && !(mode.packs && rule.tier <= 5)) continue;
      if (cfg.daily && !STABLE_KINDS.has(rule.scope.split(':')[0])) continue;
      rules.push({ ...rule, pack: pack.id, entity: pack.entity || 'player' });
    }
  }
  if (!rules.length) throw new Error('No round types match these settings');

  for (let attempt = 0; attempt < 40; attempt++) {
    const n = Math.min(MAX_EACH, Math.max(1, attempt > 25 ? Math.max(1, cfg.each[0] - 1) : rollCount(cfg.each, previous, rng)));
    const rule = rng.weighted(rules, r => r.weight);
    const stat = rng.pick(rule.stats);
    const scope = resolveScope(rule.scope, D, rng, { stable: !!cfg.daily });
    let chosen = [];
    if (rule.restrict) {
      chosen = [rng.pick(rule.restrict), ...(rule.extra || [])];
    } else if (rule.entity === 'player' && rng.chance(restrictChance)) {
      const fits = compatibleRules(scope.kind, stat);
      if (fits.length) chosen = [rng.pick(fits)];
    }
    const ruleSpecs = chosen.map(id => ({ id, param: ruleParam(id, D, rng) }));
    const key = `${rule.entity}|${scope.id}|${stat}|${ruleSpecs.map(r => r.id).join('+')}`;
    if (previous && previous.key === key) continue;
    const spec = {
      entity: rule.entity, scope, stat, rules: ruleSpecs, n, P: cfg.P,
      capacityFor: cfg.daily ? 6 : cfg.P, // the Daily is identical for any group size
      mode: cfg.mode, difficulty: cfg.difficulty, pack: rule.pack, tier: rule.tier,
      ban: mode.ban ? Math.max(3, Math.min(8, n + 2)) : 0,
      depthMult: diff.depth, style: cfg.style, first: cfg.first || 0,
    };
    const round = mode.rank ? await buildRankRound(D, spec, rng) : await buildRound(D, spec, rng);
    if (round) {
      round.key = key;
      return round;
    }
  }
  throw new Error(mode.rank ? 'Couldn’t find a list that size for these settings. Try a shorter list.' : 'Couldn’t find a round deep enough for this many picks. Try fewer players each.');
}

export function dailyRng(dateKey) {
  return makeRng(hashSeed(`line-to-gain/daily/${dateKey}`));
}

export async function dailyRound(D, dateKey, P, style) {
  const rng = dailyRng(dateKey);
  const each = rng.int(3, 4);
  return generateRound(D, {
    mode: 'daily', difficulty: 'pro', packs: ['classic', 'deep', 'playoffs', 'history', 'teams'],
    P, each: [each, each], style, daily: true, restrictChance: 0.2,
  }, rng, null);
}

// Gridiron Gauntlet: round k (1..5) climbs in tier, size and rule odds.
export function gauntletConfig(base, k) {
  return {
    ...base, mode: 'gauntlet', tierCap: Math.min(5, k + 1),
    each: [[2, 3], [3, 4], [3, 5], [4, 6], [5, 7]][k - 1],
    restrictChance: [0.05, 0.2, 0.35, 0.5, 0.7][k - 1],
    difficulty: ['rookie', 'pro', 'pro', 'allpro', 'hof'][k - 1],
  };
}

// ---------------------------------------------------------------- eligibility

// Why a player can or can't be drafted this round. Never reveals a value.
export function eligibility(D, round, scope, player, takenBy) {
  if (takenBy !== undefined) return { ok: false, reason: 'taken', by: takenBy };
  if (round.banned.some(b => b.id === player.id)) return { ok: false, reason: 'Banned this round' };
  if (round.entity === 'team') return { ok: true };
  if (player.id in round.values) return { ok: true };
  if (!scope.members.has(player.i)) {
    const why = NOT_IN_SCOPE[round.scope.kind];
    return { ok: false, reason: why ? why(round.scope) : 'Not eligible' };
  }
  const cover = COVERAGE[round.stat.id];
  if (cover && !cover.test(player)) return { ok: false, reason: cover.why };
  if (!statKnown(scope, round.stat.id, player.i)) return { ok: false, reason: 'Total not on record' };
  for (const r of round.rules) {
    if (!RESTRICTIONS[r.id].test(player, r.param)) return { ok: false, reason: r.fail };
  }
  return { ok: true }; // eligible with 0
}

export function valueOf(round, id) {
  return round.values[id] || 0;
}

// ---------------------------------------------------------------- scoring

// scoring: closest | under (Price Is Right) | points (Gauntlet, closest per round)
export function standings(round, scoring = 'closest') {
  const totals = Array.from({ length: round.P }, () => 0);
  const best = Array.from({ length: round.P }, () => null);
  for (const pk of round.picks) {
    totals[pk.by] = r1(totals[pk.by] + pk.value);
    if (!best[pk.by] || pk.value > best[pk.by].value) best[pk.by] = pk;
  }
  const rows = totals.map((total, i) => {
    const diff = r1(total - round.target);
    return { i, total, diff, off: Math.abs(diff), bust: scoring === 'under' && diff > 0, best: best[i] };
  });
  const key = r => (r.bust ? 1e12 : 0) + r.off;
  const ranked = [...rows].sort((a, b) => key(a) - key(b));
  const top = key(ranked[0]);
  const winners = ranked.filter(r => key(r) === top).map(r => r.i);
  const allBust = rows.every(r => r.bust);
  const next = ranked.find(r => key(r) !== top);
  const margin = next ? r1(next.off - ranked[0].off) : 0;
  let place = 0;
  ranked.forEach((r, n) => { if (n === 0 || key(r) !== key(ranked[n - 1])) place = n + 1; r.place = place; });
  const mvp = [...round.picks].sort((a, b) => b.value - a.value)[0] || null;
  return { rows, ranked, winners, margin, allBust, mvp, pct: ranked.map(r => (round.target ? (100 * r.off) / round.target : 0)) };
}

export function gauntletPoints(off, target, won) {
  const accuracy = target > 0 ? Math.max(0, Math.round(100 - (100 * off) / target)) : 0;
  return accuracy + (won ? 25 : 0) + (off === 0 ? 50 : 0);
}

// ---------------------------------------------------------------- challenge codes

export function encodeChallenge(round) {
  const s = round.spec;
  const scope = s.scope;
  const o = {
    v: 1, m: round.mode, e: s.entity, k: scope.kind, sc: scope.id, sp: scope.param, st: s.stat,
    r: s.rules.map(r => [r.id, r.param ?? null]), b: s.ban, n: round.n, T: round.target,
  };
  if (round.kind === 'rank') o.rk = round.items.map(x => x.id); // same players, same reveal order
  return b64urlEncode(JSON.stringify(o));
}

export function decodeChallenge(code) {
  const o = JSON.parse(b64urlDecode(code.trim()));
  if (o.v !== 1 || !o.sc || !o.st || !(o.T || o.rk)) throw new Error('Not a Line to Gain challenge code');
  return o;
}

// Rebuild a shared round: same stat, timeframe, rules, size and line.
export async function roundFromChallenge(D, code, P, style, first = 0) {
  const o = decodeChallenge(code);
  const rng = makeRng(hashSeed(code));
  let scope;
  if (o.e === 'team') scope = o.k === 'team' && o.sp ? { id: o.sc, kind: 'team', param: o.sp, label: `${o.sp} season`, sub: 'Regular season' } : { id: 'team', kind: 'team', label: 'Franchise history', sub: '' };
  else scope = rebuildScope(D, o);
  const spec = {
    entity: o.e, scope, stat: o.st, rules: o.r.map(([id, param]) => ({ id, param: param ?? undefined })),
    n: o.n, P, capacityFor: 1, mode: o.m, ban: o.b, target: o.T, style, first, order: o.rk,
  };
  const round = o.rk ? await buildRankRound(D, spec, rng) : await buildRound(D, spec, rng);
  if (!round) throw new Error('That challenge doesn’t fit the current data');
  round.key = `challenge|${code}`;
  round.challenge = code;
  return round;
}

function rebuildScope(D, o) {
  const fake = { int: () => o.sp, pick: () => o.sp, chance: () => false };
  const form = { season: 'season:any', post: 'post:any', decade: 'decade', franchise: 'franchise' }[o.k] || o.k;
  const s = resolveScope(form, D, fake);
  return { ...s, id: o.sc };
}

// ---------------------------------------------------------------- own-phone rooms
// Blind Rank with everyone on their own phone, no server. A short room code
// rebuilds the same lists on every phone (same seed, same stats), and once a
// board is locked its board code carries it to the other phones. A board
// code is scrambled with the round's players, so it can't be read by eye,
// and it only fits the round it came from.

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I, L, O or U
const ROOM_SIZES = [...RANK_SIZES, 'random'];
const DIFF_IDS = Object.keys(DIFFICULTIES);
const ROOM_SERIES = [1, 3, 5, 7];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800];

function toB32(v, len) {
  let out = '';
  for (let i = 0; i < len; i++) { out = B32[v % 32] + out; v = Math.floor(v / 32); }
  return out;
}

function fromB32(text) {
  let v = 0;
  for (const ch of text) {
    const d = B32.indexOf(ch);
    if (d < 0) return null;
    v = v * 32 + d;
  }
  return v;
}

// Forgiving input: lower case, dashes and spaces, I/L for 1 and O for 0.
export function cleanCode(text) {
  return String(text || '').toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0').replace(/[^0-9A-Z]/g, '');
}

export function prettyCode(code) {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)}-${code.slice(half)}`;
}

const itemKey = round => round.items.map(x => x.id).join(',');

// Six bits that tie a room code to the list it makes, so a typo or a phone
// on different stats is caught instead of dealing a different list.
export function roomCheck(round) {
  return hashSeed(`room|${itemKey(round)}`) % 64;
}

export function encodeRoom(room, check) {
  const size = ROOM_SIZES.indexOf(room.size);
  const diff = DIFF_IDS.indexOf(room.difficulty);
  const series = ROOM_SERIES.indexOf(room.series);
  if (size < 0 || diff < 0 || series < 0) throw new Error('These settings can’t make a room');
  const packs = PACKS.reduce((m, p, i) => m + (room.packs.includes(p.id) ? 2 ** i : 0), 0);
  let v = room.seed % 65536;
  v = v * 8 + size;
  v = v * 4 + diff;
  v = v * 64 + packs;
  v = v * 4 + series;
  v = v * 64 + check;
  return toB32(v, 7);
}

export function decodeRoom(text) {
  const code = cleanCode(text);
  const bad = new Error('That isn’t a room code. Room codes are 7 letters and numbers, like K7F2-QM8.');
  if (code.length !== 7) throw bad;
  let v = fromB32(code);
  if (v === null) throw bad;
  const take = k => { const x = v % k; v = Math.floor(v / k); return x; };
  const check = take(64);
  const series = ROOM_SERIES[take(4)];
  const mask = take(64);
  const difficulty = DIFF_IDS[take(4)];
  const size = ROOM_SIZES[take(8)];
  const seed = v;
  const packs = PACKS.filter((_, i) => Math.floor(mask / 2 ** i) % 2).map(p => p.id);
  if (size === undefined || !difficulty || !packs.length) throw bad;
  return { code, seed, size, difficulty, packs, series, check };
}

export function roomConfig(room) {
  return {
    mode: 'blindrank', difficulty: room.difficulty, packs: room.packs, P: 1,
    each: room.size === 'random' ? [4, 7] : [room.size, room.size], style: 'snake', first: 0,
  };
}

// Round k of a room: the same list, in the same order, on every phone.
export async function roomRound(D, room, k) {
  return generateRound(D, roomConfig(room), makeRng(hashSeed(`line-to-gain/room/${room.seed}/${k}`)), null);
}

export async function createRoom(D, settings, seed = Math.floor(Math.random() * 65536)) {
  const room = { ...settings, seed };
  const first = await roomRound(D, room, 1);
  room.code = encodeRoom(room, roomCheck(first));
  return room;
}

export async function joinRoom(D, text) {
  const room = decodeRoom(text);
  let first = null;
  try { first = await roomRound(D, room, 1); } catch { /* checked below */ }
  if (!first || roomCheck(first) !== room.check) {
    throw new Error('That code doesn’t match a game. Check it, and make sure both phones have today’s stats (reload the page).');
  }
  const { check, ...rest } = room;
  return rest;
}

function permIndex(perm) {
  const left = perm.map((_, i) => i);
  let idx = 0;
  perm.forEach((x, i) => {
    const k = left.indexOf(x);
    idx += k * FACT[perm.length - 1 - i];
    left.splice(k, 1);
  });
  return idx;
}

function permAt(idx, n) {
  const left = Array.from({ length: n }, (_, i) => i);
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    out.push(left.splice(Math.floor(idx / f), 1)[0]);
    idx %= f;
  }
  return out;
}

// A locked board as six characters (spot -> item index, a permutation).
export function boardCode(round, board) {
  const total = FACT[round.n];
  const key = itemKey(round);
  const idx = permIndex(board);
  const enc = (idx + (hashSeed(`mask|${key}`) % total)) % total;
  const base = total * 256;
  // Spread short lists over the whole code space, so codes don't start 000.
  const pad = hashSeed(`pad|${key}|${idx}`) % Math.floor(32 ** 6 / base);
  return toB32(enc * 256 + (hashSeed(`board|${key}|${idx}`) % 256) + base * pad, 6);
}

// The board behind a code, or null when it doesn't fit this round.
export function readBoardCode(round, text) {
  const code = cleanCode(text);
  if (code.length !== 6) return null;
  const raw = fromB32(code);
  if (raw === null) return null;
  const total = FACT[round.n];
  const key = itemKey(round);
  const v = raw % (total * 256);
  const enc = Math.floor(v / 256);
  const idx = (enc - (hashSeed(`mask|${key}`) % total) + total) % total;
  if (hashSeed(`board|${key}|${idx}`) % 256 !== v % 256) return null;
  return permAt(idx, round.n);
}
