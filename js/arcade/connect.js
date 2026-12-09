// The Connection: two or three anchors, name a player who links them.
// Every link is a real relationship in the data, with the evidence shown:
//   teammates   played in a game alongside each anchor (1999 on)
//   franchises  on every anchor franchise's roster (1966 on)
//   qbs         caught a touchdown pass from each anchor quarterback (1999 on)
//   college     from the anchor college and on the anchor franchise's roster
//   draft       in the anchor draft class and on the anchor franchise's roster
// Rarer answers (less famous players) score more.

import { facts } from '../facts.js';
import { FRANCHISES } from '../data.js';
import { plural } from '../util.js';
import { FAME, defaultFilters } from './catalog.js';
import { teamNick, teamName, nameDuring, filterRules, judge, stintSeasons, seasonRuns } from './questions.js';

const SIZE = { casual: [4, 400], pro: [3, 250], expert: [2, 150], sicko: [1, 80] };
const range = (a, b) => (a === b ? `${a}` : `${a}–${String(b).slice(-2)}`);
const TEAMMATE_COVER = 'Same team, same game, regular season or playoffs, 1999 on. Linemen and others without a stat line in a game aren’t tracked for it.';

export async function connectFor(D, rng, { level = 'pro', filters, anchors = 2, avoid = new Set() } = {}) {
  const F = { ...defaultFilters(), ...(filters || {}) };
  const ctx = { rng, F, level, size: SIZE[level] || SIZE.pro, band: FAME[level] || FAME.pro, fail: judge(filterRules(D, F)), data: facts(D) };
  const kinds = anchors >= 3
    ? [['teammates', 3], ['franchises', 2]]
    : [['teammates', 4], ['qbs', 2], ['franchises', 2], ['college', 2], ['draft', 2]];
  for (let attempt = 0; attempt < 60; attempt++) {
    const kind = rng.weighted(kinds, k => k[1])[0];
    const q = await MAKERS[kind](D, ctx, anchors);
    if (!q || avoid.has(q.id)) continue;
    if (q.answers.length < ctx.size[0] || q.answers.length > ctx.size[1]) continue;
    return finish(D, q);
  }
  throw new Error('Couldn’t find a connection for these settings. Try another difficulty or fewer filters.');
}

// Points by rarity within the answer set: the best-known answer 30, the
// least-known 100.
function finish(D, q) {
  q.answers.sort((a, b) => D.players[b.i].fame - D.players[a.i].fame || a.name.localeCompare(b.name));
  const n = q.answers.length;
  q.answers.forEach((a, r) => { a.points = n === 1 ? 100 : Math.round(30 + (70 * r) / (n - 1)); a.rank = r + 1; });
  const by = new Map(q.answers.map(a => [a.i, a]));
  q.kind = 'connect';
  q.rarest = q.answers[n - 1].i;
  const why = q.why;
  q.check = i => {
    const a = by.get(i);
    if (a) return { ok: true, answer: a, text: a.evidence.join(' · ') };
    return { ok: false, why: why(i) };
  };
  return q;
}

const pickBand = (D, ctx, list) => {
  const [lo, hi] = ctx.band;
  const ok = list.filter(p => p.fame >= lo - 60 && p.fame <= Math.min(999, hi + 20));
  return ok.length ? ctx.rng.pick(ok) : null;
};

const MAKERS = {
  async teammates(D, ctx, anchors) {
    const { rng, data } = ctx;
    const cands = D.players.filter(p => p.from >= 1997 && p.to >= 2001 && p.fame >= ctx.band[0] - 60 && p.fame <= ctx.band[1] + 20 && !['K', 'P', 'LS', 'OL'].includes(p.pos));
    if (!cands.length) return null;
    const inPool = new Set(cands.map(p => p.i));
    const A = rng.pick(cands);
    const mA = await data.teammates(A.i);
    if (mA.size < 20) return null;
    // Anchors who never shared a field: the link has to go through someone.
    const bridges = [...mA.keys()].filter(j => D.players[j].fame >= 500);
    if (!bridges.length) return null;
    const via = await data.teammates(rng.pick(bridges));
    const others = [...via.keys()].map(j => D.players[j]).filter(p => p.i !== A.i && !mA.has(p.i) && inPool.has(p.i));
    const B = pickBand(D, ctx, others);
    if (!B) return null;
    const list = [A, B];
    const mates = [mA, await data.teammates(B.i)];
    if (anchors >= 3) {
      const third = [...mates[1].keys()].map(j => D.players[j]).filter(p => !list.includes(p) && inPool.has(p.i) && !mA.has(p.i) && !mates[1].has(p.i));
      const C = pickBand(D, ctx, third.length ? third : [...mA.keys()].map(j => D.players[j]).filter(p => inPool.has(p.i) && !list.includes(p)));
      if (!C) return null;
      list.push(C);
      mates.push(await data.teammates(C.i));
    }
    const ids = list.map(p => p.i);
    const answers = [];
    for (const [j] of mates[0]) {
      if (ids.includes(j) || ctx.fail(D.players[j])) continue;
      if (!mates.every(m => m.has(j))) continue;
      answers.push({
        i: j, name: D.players[j].name,
        evidence: mates.map((m, k) => {
          const r = m.get(j);
          const frs = [...new Set(r.spans.map(s => s.fr))];
          const ys = [...new Set(r.spans.map(s => s.season))].sort((a, b) => a - b);
          return `${list[k].name}: ${r.games} ${plural(r.games, 'game', 'games')} (${frs.map(f => teamNick(D, f)).join('/')}, ${seasonRuns(ys)})`;
        }),
      });
    }
    return {
      id: `cx|mates|${ids.sort((a, b) => a - b).join('-')}`,
      type: 'teammates', anchors: list.map(p => ({ kind: 'player', i: p.i, label: p.name })),
      prompt: `Name a player who played in a game alongside ${list.map(p => p.name).join(list.length > 2 ? ', ' : ' and ').replace(/, ([^,]*)$/, ' and $1')}`,
      coverage: TEAMMATE_COVER, badge: 'Teammates', answers,
      why: i => {
        const miss = list.filter((p, k) => !mates[k].has(i) && p.i !== i);
        return list.some(p => p.i === i) ? 'That’s one of the anchors' : `Never in a game with ${miss.map(p => p.name).join(' or ')} (1999 on)`;
      },
    };
  },

  async franchises(D, ctx, anchors) {
    const { rng } = ctx;
    const n = Math.max(2, anchors);
    const frs = F => (F.teams?.length ? [rng.pick(F.teams)] : []);
    const set = new Set(frs(ctx.F));
    while (set.size < n) set.add(rng.pick(FRANCHISES));
    const list = [...set].sort();
    const R = await ctx.data.rosters();
    const answers = [];
    for (const p of D.players) {
      if (!list.every(f => p.teams.includes(f)) || ctx.fail(p)) continue;
      const yrs = stintSeasons(R, p.i);
      answers.push({
        i: p.i, name: p.name,
        evidence: list.map(f => (yrs.has(f) ? `${teamNick(D, f)} ${seasonRuns(yrs.get(f))}${p.from < 1999 ? ' (rosters before 1999 not itemized)' : ''}` : `${teamNick(D, f)} (before 1999)`)),
      });
    }
    // Two franchises is a lot of answers; keep the set to the level's size.
    return {
      id: `cx|fr|${list.join('-')}`,
      type: 'franchises', anchors: list.map(f => ({ kind: 'team', fr: f, label: teamNick(D, f) })),
      prompt: `Name a player who was on the ${list.map(f => teamName(D, f)).join(list.length > 2 ? ', ' : ' and ').replace(/, ([^,]*)$/, ' and $1')} rosters`,
      coverage: 'Team rosters since 1966; practice squad only doesn’t count', badge: 'Franchises', answers,
      why: i => {
        const p = D.players[i];
        const miss = list.filter(f => !p.teams.includes(f));
        return `Never on the ${miss.map(f => teamNick(D, f)).join(' or ')} roster`;
      },
    };
  },

  async qbs(D, ctx) {
    const { rng, data } = ctx;
    const P = await data.passing();
    const qbs = [...P.passers()].map(i => D.players[i]).filter(p => p.pos === 'QB' && p.fame >= ctx.band[0] - 80 && [...P.from(p.i).values()].some(r => r.td + r.ptd > 0));
    if (qbs.length < 2) return null;
    const A = rng.pick(qbs);
    const tdTo = q => new Set([...P.from(q).values()].filter(r => r.td + r.ptd > 0).map(r => r.to));
    const sa = tdTo(A.i);
    // A second quarterback who threw a touchdown to someone A also hit.
    const pool = qbs.filter(q => q.i !== A.i && [...tdTo(q.i)].some(r => sa.has(r)));
    if (!pool.length) return null;
    const B = rng.pick(pool);
    const sb = tdTo(B.i);
    const answers = [];
    for (const r of sa) {
      if (!sb.has(r) || ctx.fail(D.players[r])) continue;
      const ev = [A, B].map(q => {
        const row = P.from(q.i).get(r);
        const td = row.td + row.ptd;
        return `${q.name}: ${td} TD ${plural(td, 'catch', 'catches')} (${range(row.first, row.last)})`;
      });
      answers.push({ i: r, name: D.players[r].name, evidence: ev });
    }
    const [x, y] = [A, B].sort((a, b) => a.i - b.i);
    return {
      id: `cx|qb|${x.i}-${y.i}`,
      type: 'qbs', anchors: [A, B].map(p => ({ kind: 'player', i: p.i, label: p.name })),
      prompt: `Name a player who caught a touchdown pass from both ${A.name} and ${B.name}`,
      coverage: 'Play-by-play, regular season and playoffs, 1999 on', badge: 'QB to receiver', answers,
      why: i => {
        const miss = [A, B].filter(q => !(P.from(q.i).get(i) && P.from(q.i).get(i).td + P.from(q.i).get(i).ptd > 0));
        return `No touchdown catches from ${miss.map(q => q.name).join(' or ')} on record (1999 on)`;
      },
    };
  },

  async college(D, ctx) {
    const { rng } = ctx;
    const famous = D.players.filter(p => p.college && !p.college.includes(';') && p.fame >= ctx.band[0]);
    if (!famous.length) return null;
    const seed = rng.pick(famous);
    const col = seed.college;
    const fr = rng.pick(seed.teams.length ? seed.teams : FRANCHISES);
    const R = await ctx.data.rosters();
    const answers = D.players.filter(p => p.college.split(/;\s*/).includes(col) && p.teams.includes(fr) && !ctx.fail(p)).map(p => {
      const y = stintSeasons(R, p.i).get(fr);
      return { i: p.i, name: p.name, evidence: [`College: ${p.college}`, y ? `${nameDuring(D, fr, y[0], y.at(-1))} ${seasonRuns(y)}` : `${teamNick(D, fr)} (before 1999)`] };
    });
    return {
      id: `cx|col|${col}|${fr}`,
      type: 'college', anchors: [{ kind: 'college', label: col }, { kind: 'team', fr, label: teamNick(D, fr) }],
      prompt: `Name a ${col} player who was on the ${teamName(D, fr)} roster`,
      coverage: 'College from nflverse player data; team rosters since 1966', badge: 'College', answers,
      why: i => {
        const p = D.players[i];
        if (!p.college.split(/;\s*/).includes(col)) return p.college ? `Went to ${p.college}` : 'No college on record';
        return `Never on the ${teamNick(D, fr)} roster`;
      },
    };
  },

  async draft(D, ctx) {
    const { rng } = ctx;
    const famous = D.players.filter(p => p.draftYear >= 1980 && p.fame >= ctx.band[0] && p.teams.length > 1);
    if (!famous.length) return null;
    const seed = rng.pick(famous);
    const Y = seed.draftYear;
    // A team the class star played for, but not the one that drafted them.
    const later = seed.teams.filter(f => f !== seed.draftTeam);
    if (!later.length) return null;
    const fr = rng.pick(later);
    const R = await ctx.data.rosters();
    const answers = D.players.filter(p => p.draftYear === Y && p.teams.includes(fr) && !ctx.fail(p)).map(p => {
      const y = stintSeasons(R, p.i).get(fr);
      return { i: p.i, name: p.name, evidence: [`${Y} draft: round ${p.draftRound}, pick ${p.draftPick} (${teamNick(D, p.draftTeam)})`, y ? `${nameDuring(D, fr, y[0], y.at(-1))} ${seasonRuns(y)}` : `On the ${teamNick(D, fr)} roster (before 1999)`] };
    });
    return {
      id: `cx|draft|${Y}|${fr}`,
      type: 'draft', anchors: [{ kind: 'draft', label: `${Y} draft` }, { kind: 'team', fr, label: teamNick(D, fr) }],
      prompt: `Name a player from the ${Y} draft class who was on the ${teamName(D, fr)} roster`,
      coverage: 'nflverse draft records (1980 on) and team rosters since 1966. Drafted by them or joined later both count.', badge: 'Draft class', answers,
      why: i => {
        const p = D.players[i];
        if (p.draftYear !== Y) return p.draftYear > 0 ? `Drafted in ${p.draftYear}` : p.draftYear === -1 ? 'Went undrafted' : 'Draft year not on record';
        return `Never on the ${teamNick(D, fr)} roster`;
      },
    };
  },
};
