// The arcade: rules for every game, simulated tables of random players,
// generators checked against the real data, dailies, save/resume and records.
// LTG_SIM=N multiplies the simulation counts.

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDiskData } from './helpers.js';
import { makeRng, hashSeed, norm } from '../js/util.js';
import { statValue, statKnown } from '../js/engine.js';
import { TRUSTED_FROM } from '../js/catalog.js';
import {
  placesOf, gameResult, shotNew, shotBid, shotCall, shotAnswer, shotTimeUp, shotOutcome, shotMinBid,
  lmsNew, lmsAnswer, lmsTimeout, lmsGiveUp, lmsNewCategory, lmsResult, lmsSeconds, lmsAliveCount,
  feudNew, feudGuess, feudSteal, feudTimeUp, feudMax, feudValue, spotScore,
  whoNew, whoGuess, whoNextClue, whoPoints, battleRound, battleAIPick,
  gauntletTable, gauntletLegs, placePoints,
} from '../js/arcade/logic.js';
import { whoFor, WHO_CLUES } from '../js/arcade/whoami.js';
import { connectFor } from '../js/arcade/connect.js';
import { battleSetup, CAT } from '../js/arcade/battles.js';
import { listQuestionFor, boardFor, spotFor, statNote, shaky } from '../js/arcade/questions.js';
import { CORE_GAMES, PRESETS, LEVEL_IDS, GAME } from '../js/arcade/catalog.js';
import { mixFor, dailySeedFor, DAILY_TYPES } from '../js/arcade/dailies.js';
import { store } from '../js/store.js';
import { recordGame, unlock, recordDaily, dailyStreak, exportProfiles, importProfiles, arcadeProfile } from '../js/arcade/records.js';

const SIM = Math.max(1, Number(process.env.LTG_SIM || 1));
const D = loadDiskData();
const clone = x => JSON.parse(JSON.stringify(x));

// ---------------------------------------------------------------- Call Your Shot

test('Call Your Shot: bids climb, a call starts the proof, strikes and repeats behave', () => {
  const st = shotNew({ P: 2, first: 0, minBid: 3, pool: 10, strikes: 1 });
  assert.equal(shotBid(st, 1, 4).ok, false, 'out of turn');
  assert.equal(shotBid(st, 0, 2).ok, false, 'under the opening bid');
  assert.ok(shotBid(st, 0, 3).ok);
  assert.equal(shotBid(st, 1, 3).ok, false, 'must raise');
  assert.equal(shotBid(st, 1, 11).ok, false, 'more than exist');
  assert.ok(shotBid(st, 1, 5).ok);
  assert.equal(shotCall(st, 1).ok, false, 'not your turn');
  assert.ok(shotCall(st, 0).ok);
  assert.equal(st.phase, 'prove');
  assert.deepEqual(shotAnswer(st, 7, { ok: false, unknown: true }), { counted: false, unknown: true });
  shotAnswer(st, 1, { ok: true });
  assert.deepEqual(shotAnswer(st, 1, { ok: true }), { counted: false, dup: true }, 'a repeat is free');
  shotAnswer(st, 9, { ok: false });
  assert.equal(st.phase, 'prove', 'one strike allowed');
  for (const i of [2, 3, 4, 5]) shotAnswer(st, i, { ok: true });
  assert.equal(st.phase, 'made');
  assert.deepEqual(shotOutcome(st), { made: true, winner: 1, points: 5 });

  const st2 = shotNew({ P: 3, first: 2, minBid: 3, pool: 6, strikes: 0 });
  shotBid(st2, 2, 6);
  assert.equal(st2.phase, 'prove', 'bidding the whole list forces a call');
  assert.equal(st2.caller, 0);
  shotAnswer(st2, 1, { ok: false });
  assert.equal(st2.phase, 'failed');
  assert.deepEqual(shotOutcome(st2), { made: false, winner: 0, points: 6 });

  const solo = shotNew({ P: 1, first: 0, minBid: 3, pool: 40, strikes: 2 });
  assert.ok(shotBid(solo, 0, 2).ok, 'solo can bid anything from 1');
  shotTimeUp(solo);
  assert.deepEqual(shotOutcome(solo), { made: false, winner: null, points: 0 });
  assert.equal(shotMinBid(3, 3, 20), 7);
  assert.equal(shotMinBid(8, 5, 10), 5, 'never more than half the list');
});

test(`Call Your Shot: ${2000 * SIM} random tables always finish cleanly`, () => {
  const rng = makeRng(11);
  for (let n = 0; n < 2000 * SIM; n++) {
    const P = rng.int(1, 6);
    const pool = rng.int(4, 60);
    const st = shotNew({ P, first: rng.int(0, P - 1), minBid: shotMinBid(rng.pick([3, 5, 8]), rng.int(1, 5), pool), pool, strikes: rng.pick([0, 1, 2, 3, 99]) });
    let guard = 0;
    while ((st.phase === 'bidding' || st.phase === 'solo-bid') && guard++ < 200) {
      if (st.phase === 'bidding' && st.bid && rng.chance(0.35)) assert.ok(shotCall(st, st.turn).ok);
      else {
        const lo = st.phase === 'solo-bid' ? 1 : st.bid ? st.bid + 1 : st.minBid;
        assert.ok(shotBid(st, st.turn, Math.min(pool, lo + rng.int(0, 3))).ok);
      }
    }
    assert.equal(st.phase, 'prove');
    if (P > 1) assert.notEqual(st.bidder, st.caller);
    const saved = clone(st);
    const steps = [];
    guard = 0;
    while (st.phase === 'prove' && guard++ < 500) {
      const r = rng.next();
      const i = rng.int(0, pool + 10);
      const res = r < 0.05 ? { ok: false, unknown: true } : i < pool && r < 0.75 ? { ok: true } : { ok: false };
      steps.push([i, res]);
      shotAnswer(st, i, res);
      if (rng.chance(0.01)) { steps.push(['time']); shotTimeUp(st); }
    }
    assert.ok(['made', 'failed'].includes(st.phase));
    assert.equal(new Set(st.named).size, st.named.length, 'no repeats counted');
    assert.ok(st.named.length <= st.bid);
    // Resume from a JSON save: the same moves give the same game.
    for (const [i, res] of steps) (i === 'time' ? shotTimeUp(saved) : shotAnswer(saved, i, res));
    assert.deepEqual(saved, st);
    const o = shotOutcome(st);
    if (P > 1) assert.ok(o.winner === st.bidder || o.winner === st.caller);
  }
});

// ---------------------------------------------------------------- Last Man Standing

test('Last Man Standing: strikes and the clock cost lives; the last one standing wins', () => {
  const st = lmsNew({ P: 3, lives: 2, strikes: 2 });
  assert.ok(lmsAnswer(st, 1, { ok: true }, 50).ok);
  assert.equal(st.turn, 1);
  assert.equal(lmsAnswer(st, 1, { ok: true }, 50).ok, false, 'already used: a strike');
  assert.ok(lmsAnswer(st, 1, { ok: false }, 50).lost, 'second strike loses a life');
  assert.equal(st.lives[1], 1);
  assert.deepEqual(lmsAnswer(st, 2, { ok: false, unknown: true }, 50), { unknown: true }, 'no strike for an uncheckable total');
  lmsTimeout(st); // player 2
  lmsGiveUp(st); // player 0
  lmsTimeout(st); // player 1: out
  assert.equal(st.alive[1], false);
  lmsTimeout(st); // player 2: out
  assert.ok(st.over);
  const r = lmsResult(st, 50);
  assert.deepEqual(r.winners, [0]);
  assert.deepEqual(r.places, [1, 3, 2], 'out first finishes last');
  assert.equal(lmsSeconds({ turnNo: 9, alive: [true, true, true] }, 15, true), 12);
  assert.equal(lmsSeconds({ turnNo: 90, alive: [true, true] }, 15, true), 5, 'never under the floor');
});

test(`Last Man Standing: ${2000 * SIM} random games end with a fair result`, () => {
  const rng = makeRng(12);
  for (let n = 0; n < 2000 * SIM; n++) {
    const P = rng.int(1, 8);
    const pool = rng.int(10, 120);
    const st = lmsNew({ P, lives: rng.pick([1, 2, 3]), strikes: rng.pick([1, 2, 3]), first: rng.int(0, P - 1) });
    let guard = 0;
    while (!st.over && guard++ < 5000) {
      const r = rng.next();
      if (r < 0.05) lmsTimeout(st);
      else if (r < 0.07) lmsGiveUp(st);
      else lmsAnswer(st, rng.int(0, pool * 2), r < 0.6 ? { ok: true } : r < 0.62 ? { ok: false, unknown: true } : { ok: false }, pool);
      if (!st.over && P > 2 && rng.chance(0.002)) lmsNewCategory(st);
      assert.ok(st.lives.every(l => l >= 0));
      assert.ok(st.alive[st.turn] || st.over);
    }
    assert.ok(st.over, 'every game ends');
    if (P > 1 && !st.exhausted) assert.ok(lmsAliveCount(st) <= 1);
    const res = lmsResult(st, pool);
    assert.ok(res.points.every(p => p >= 0 && p <= 100));
    for (const w of res.winners) if (lmsAliveCount(st)) assert.ok(st.alive[w], 'a survivor wins');
  }
});

// ---------------------------------------------------------------- Stat Feud

const fakeBoard = n => ({ n, answers: Array.from({ length: n }, (_, k) => ({ i: 100 + k, rank: k + 1 })) });

test('Stat Feud: spots pay by scoring style; three strikes close or open a steal', () => {
  assert.equal(feudValue(1, 10, 'rank'), 100);
  assert.equal(feudValue(10, 10, 'rank'), 10);
  assert.equal(feudValue(10, 10, 'reverse'), 100);
  assert.equal(feudValue(4, 10, 'flat'), 50);
  const q = fakeBoard(5);
  const st = feudNew({ P: 2, first: 0, style: 'control', steal: true });
  feudGuess(st, q, 100, { ok: true }, 'rank');
  feudGuess(st, q, 101, { ok: true }, 'rank');
  assert.equal(st.bank, 180);
  for (const i of [1, 2, 3]) feudGuess(st, q, i, { ok: false }, 'rank');
  assert.equal(st.phase, 'steal');
  assert.equal(st.turn, 1);
  feudSteal(st, q, 104, { ok: true }, 'rank');
  assert.deepEqual(st.gained, [0, 200], 'the steal takes the bank plus the spot');
  const t = feudNew({ P: 3, first: 0, style: 'turns' });
  for (const a of q.answers) feudGuess(t, q, a.i, { ok: true }, 'rank');
  assert.equal(t.phase, 'done');
  assert.equal(t.gained.reduce((a, b) => a + b, 0), feudMax(q, 'rank'), 'a cleared board pays every spot once');
});

test(`Stat Feud: ${2000 * SIM} random boards never pay more than the board is worth`, () => {
  const rng = makeRng(13);
  for (let n = 0; n < 2000 * SIM; n++) {
    const P = rng.int(1, 6);
    const q = fakeBoard(rng.pick([5, 10, 11, 15, 20]));
    const scoring = rng.pick(['rank', 'flat', 'reverse']);
    const st = feudNew({ P, first: rng.int(0, P - 1), style: rng.pick(['turns', 'control']), steal: true });
    let guard = 0;
    while (st.phase !== 'done' && guard++ < 500) {
      const i = 100 + rng.int(-5, q.n + 5);
      const res = q.answers.some(a => a.i === i) ? { ok: true } : { ok: false };
      if (st.phase === 'steal') feudSteal(st, q, i, res, scoring);
      else if (rng.chance(0.01)) feudTimeUp(st);
      else feudGuess(st, q, i, res, scoring);
      assert.ok(st.misses <= 3);
    }
    assert.equal(st.phase, 'done');
    const paid = st.gained.reduce((a, b) => a + b, 0);
    assert.ok(paid <= feudMax(q, scoring), 'never more than the board');
    assert.equal(new Set(st.found).size, st.found.length);
  }
});

// ---------------------------------------------------------------- Blind Spot

test('Blind Spot: best answer 100, misses lose the penalty, shared answers can cancel', () => {
  const answers = [{ i: 1, obj: 0, points: 100 }, { i: 2, obj: 5, points: 60 }];
  const q = { best: 0, check: i => (i === 1 || i === 2 ? { ok: true, answer: answers[i - 1] } : i === 9 ? { ok: false, unknown: true, why: 'x' } : { ok: false, why: 'no' }) };
  const r = spotScore(q, [1, 2, 3, null, 9], { penalty: 20 });
  assert.deepEqual(r.map(x => x.points), [100, 60, -20, -20, 0]);
  assert.ok(r[0].best);
  const d = spotScore(q, [1, 1, 2], { noDup: true });
  assert.deepEqual(d.map(x => x.points), [0, 0, 60]);
});

// ---------------------------------------------------------------- Who Am I

test('Who Am I: earlier is worth more; a wrong guess locks you out until the next clue', () => {
  assert.equal(whoPoints(0, 5), 500);
  assert.equal(whoPoints(4, 5), 100);
  assert.ok(whoPoints(0, 9) > whoPoints(8, 9));
  const st = whoNew({ P: 3, K: 6, penalty: 50 });
  assert.equal(whoGuess(st, 0, false, 5).pts, -50);
  assert.ok(whoGuess(st, 0, true, 7).locked, 'locked out');
  whoGuess(st, 1, false, 5);
  whoGuess(st, 2, false, 5);
  assert.equal(st.clue, 1, 'everyone missed: next clue');
  const ok = whoGuess(st, 2, true, 7);
  assert.equal(ok.pts, whoPoints(1, 6));
  assert.ok(st.over);
  assert.deepEqual(st.gained, [-50, -50, -50 + whoPoints(1, 6)]);
});

test(`Who Am I: ${3000 * SIM} random rounds end and pay at most once`, () => {
  const rng = makeRng(14);
  for (let n = 0; n < 3000 * SIM; n++) {
    const P = rng.int(1, 8);
    const st = whoNew({ P, K: rng.int(5, 10), penalty: rng.pick([0, 50, 100]) });
    let guard = 0;
    while (!st.over && guard++ < 500) {
      if (rng.chance(0.3)) whoNextClue(st);
      else whoGuess(st, rng.int(0, P - 1), rng.chance(0.08), 1);
    }
    assert.ok(st.over);
    assert.ok(st.clue < st.K);
    const solved = st.guesses.filter(g => g.ok).length;
    assert.ok(solved <= 1);
  }
});

// ---------------------------------------------------------------- Stat Battles

test('Stat Battles: higher wins, ties split, missing values lose; the computer picks its own player', () => {
  assert.deepEqual(battleRound([5, 9, 9]), { winners: [1, 2], share: [0, 0.5, 0.5] });
  assert.deepEqual(battleRound([null, 3]).winners, [1]);
  assert.deepEqual(battleRound([3, 1], true).winners, [1]);
  const rng = makeRng(3);
  for (let n = 0; n < 500 * SIM; n++) {
    const mine = Array.from({ length: rng.int(1, 6) }, (_, k) => ({ i: k, value: rng.chance(0.1) ? null : rng.int(0, 2000) }));
    const worth = new Map(mine.map(m => [m.i, rng.next()]));
    const pick = battleAIPick(mine, rng.chance(0.2) ? null : rng.int(0, 2000), false, worth, rng, 0.1);
    assert.ok(mine.some(m => m.i === pick));
  }
  // With no mistakes it plays the cheapest winner.
  const mine = [{ i: 1, value: 100 }, { i: 2, value: 50 }, { i: 3, value: 10 }];
  const worth = new Map([[1, 0.9], [2, 0.2], [3, 0.1]]);
  assert.equal(battleAIPick(mine, 40, false, worth, null, 0), 2);
  assert.equal(battleAIPick(mine, 500, false, worth, null, 0), 3, 'can’t win: throw the least useful');
});

// ---------------------------------------------------------------- Gauntlet

test('Gauntlet: placement points, tiebreaks, comebacks and formats', () => {
  const r = (scores, pts) => gameResult(scores, pts);
  const legs = [
    { game: 'shot', result: r([9, 5, 1], [90, 50, 10]) },
    { game: 'feud', result: r([1, 5, 9], [10, 50, 90]) },
    { game: 'spot', result: r([0, 2, 8], [0, 20, 80]) },
  ];
  const T = gauntletTable(3, legs);
  assert.deepEqual(T.totals, [10 + 5 + 5, 7 + 7 + 7, 5 + 10 + 10]);
  assert.deepEqual(T.winners, [2]);
  assert.equal(T.comeback.by, 2);
  assert.equal(T.comeback.gap, 5);
  assert.equal(T.h2h[2][0], 2);
  assert.equal(placePoints(1, 1), 0, 'solo uses raw points');
  const solo = gauntletTable(1, legs.map(l => ({ ...l, result: gameResult([1], [l.result.points[0]]) })));
  assert.deepEqual(solo.totals, [100]);
  const tie = gauntletTable(2, [{ game: 'a', result: r([5, 5], [70, 40]) }]);
  assert.deepEqual(tie.winners, [0], 'tied placement: raw score breaks it');
  const rng = makeRng(5);
  for (let n = 0; n < 200 * SIM; n++) {
    const q = gauntletLegs('quick', rng, { games: CORE_GAMES });
    assert.ok(q.length >= 3 && q.length <= 4 && new Set(q).size === q.length);
    assert.deepEqual([...gauntletLegs('standard', rng, { games: CORE_GAMES })].sort(), [...CORE_GAMES].sort());
    assert.equal(gauntletLegs('marathon', rng, { games: CORE_GAMES }).length, CORE_GAMES.length + 3);
    assert.equal(gauntletLegs('random', rng, { games: CORE_GAMES }).length, 5);
    const daily = gauntletLegs('daily', rng, { games: CORE_GAMES });
    assert.ok(daily.length === 4 && !daily.includes('battles'));
  }
  assert.deepEqual(gauntletLegs('custom', rng, { custom: ['feud', 'line'], games: CORE_GAMES }), ['feud', 'line']);
  assert.equal(CORE_GAMES.length, 9);
});

// ---------------------------------------------------------------- generators on the real data

const LEVELS = LEVEL_IDS.filter(l => l !== 'chaos');
const presetFilters = id => ({ ...(PRESETS[id]?.filters || {}) });

test(`Who Am I clues: ${40 * SIM} per level point at exactly one player, and say true things`, async () => {
  const POS = { QB: 'Quarterback', RB: 'Running back', WR: 'Wide receiver', TE: 'Tight end' };
  for (const level of LEVELS) {
    for (let s = 0; s < 40 * SIM; s++) {
      const q = await whoFor(D, makeRng(hashSeed(`who/${level}/${s}`)), { level });
      const p = D.players[q.star];
      assert.equal(q.fit, 1, `${p.name}: clues fit one player`);
      assert.ok(q.K <= WHO_CLUES[level]);
      assert.ok(p.from >= 1999, 'complete careers only');
      assert.ok(q.check(q.star).ok);
      assert.equal(q.check((q.star + 1) % D.players.length).ok, false);
      assert.equal(q.clues.at(-1).kind, 'initials');
      const best = q.clues.find(c => c.kind === 'best');
      if (best && /sacks/.test(best.text)) assert.ok(Number(best.text.match(/\((\d{4})/)[1]) >= TRUSTED_FROM.sacks, best.text);
      const counts = q.clues.slice(0, -1).map(c => c.count);
      assert.deepEqual(counts, [...counts].sort((a, b) => b - a), 'vaguest first');
      for (const c of q.clues) {
        if (c.kind === 'pos' && POS[p.pos]) assert.equal(c.text, `Position: ${POS[p.pos]}`);
        if (c.kind === 'draft') assert.ok(c.text.includes(`${p.draftYear} draft`) && c.text.includes(`${p.draftPick}`));
        if (c.kind === 'born') assert.equal(c.text, `Born in ${p.birthYear}`);
        if (c.kind === 'college') assert.ok(p.college.split(/;\s*/).every(x => c.text.includes(x)));
      }
    }
  }
});

test('Who Am I: the Sicko examples from the brief build fair clue sets', async () => {
  const { buildWho } = await import('../js/arcade/whoami.js');
  for (const name of ['Thomas Rawls', 'Bishop Sankey', 'Donte Moncrief', 'Christine Michael']) {
    const p = D.players.find(x => x.name === name);
    const q = await buildWho(D, p, makeRng(1), 9);
    assert.ok(q, name);
    assert.equal(q.fit, 1);
  }
  const rawls = await buildWho(D, D.players.find(x => x.name === 'Thomas Rawls'), makeRng(1), 9);
  const best = rawls.clues.find(c => c.kind === 'best');
  assert.match(best.text, /2015.*830 rushing yards/, 'Rawls’ 2015: 830 yards');
});

test(`Connection: ${30 * SIM} per level and anchor count, every answer is a real link`, async () => {
  for (const level of LEVELS) {
    for (const anchors of [2, 3]) {
      for (let s = 0; s < 30 * SIM; s++) {
        const q = await connectFor(D, makeRng(hashSeed(`cx/${level}/${anchors}/${s}`)), { level, anchors });
        assert.ok(q.answers.length >= 1);
        for (const a of q.answers) {
          assert.ok(q.check(a.i).ok);
          assert.ok(a.points >= 30 && a.points <= 100);
          assert.equal(a.evidence.length, q.anchors.length, 'evidence for every anchor');
        }
        if (q.answers.length > 1) assert.equal(q.answers.at(-1).points, 100, 'the rarest pays 100');
        for (const an of q.anchors.filter(x => x.kind === 'player')) assert.equal(q.check(an.i).ok, false, 'an anchor is not its own link');
        const outsider = D.players.find(p => !q.answers.some(a => a.i === p.i) && !q.anchors.some(x => x.i === p.i));
        const miss = q.check(outsider.i);
        assert.equal(miss.ok, false);
        assert.ok(miss.why);
      }
    }
  }
});

test('Connection: teammate links agree with the game logs', async () => {
  const { facts } = await import('../js/facts.js');
  for (let s = 0; s < 15 * SIM; s++) {
    let q;
    for (let t = 0; t < 30 && (!q || q.type !== 'teammates'); t++) q = await connectFor(D, makeRng(hashSeed(`cxm/${s}/${t}`)), { level: 'pro' });
    if (q.type !== 'teammates') continue;
    const mates = await Promise.all(q.anchors.map(a => facts(D).teammates(a.i)));
    for (const a of q.answers) for (const m of mates) assert.ok(m.get(a.i)?.games > 0);
  }
});

test(`Stat Battles: ${20 * SIM} pools per level have complete values for every category`, async () => {
  const career = await D.scope('career');
  for (const level of LEVELS) {
    for (let s = 0; s < 20 * SIM; s++) {
      const managers = 2 + (s % 3);
      const roster = 4 + (s % 3);
      const b = await battleSetup(D, makeRng(hashSeed(`bt/${level}/${s}`)), { level, managers, roster });
      assert.equal(b.cats.length, roster);
      assert.ok(b.pool.length >= managers * roster);
      for (const i of b.pool) assert.ok(D.players[i].from >= 1999);
      for (const c of b.cats) {
        const cat = CAT[c];
        for (const i of b.pool) {
          const v = b.values[c][i];
          if (cat.scope) assert.ok(statKnown(await D.scope(cat.scope), cat.stat, i), `${D.players[i].name}: ${c} is on record`);
          if (cat.scope === 'career') assert.equal(v, statValue(career, cat.stat, i));
          if (cat.id === 'teams') assert.equal(v, D.players[i].teams.length);
        }
      }
    }
  }
});

test(`Question engine: list, board and spot questions hold up for ${8 * SIM} seeds per preset`, async () => {
  for (const preset of Object.keys(PRESETS)) {
    if (preset === 'chaos') continue;
    for (let s = 0; s < 8 * SIM; s++) {
      const rng = makeRng(hashSeed(`qe/${preset}/${s}`));
      const level = LEVELS[s % LEVELS.length];
      const filters = presetFilters(preset);
      const q = await listQuestionFor(D, rng, { level, filters, size: [10, 400] });
      for (const a of q.answers.slice(0, 30)) assert.ok(q.check(a.i).ok);
      const b = await boardFor(D, rng, { level, filters, n: 10 });
      assert.ok(b.answers.length >= 10);
      const sp = await spotFor(D, rng, { level, filters });
      assert.ok(sp.answers.some(a => a.points === 100));
    }
  }
});

// ---------------------------------------------------------------- dailies

test('Dailies: the same date gives everyone the same game; different dates differ', async () => {
  assert.equal(dailySeedFor('feud', '2026-12-09'), dailySeedFor('feud', '2026-12-09'));
  assert.notEqual(dailySeedFor('feud', '2026-12-09'), dailySeedFor('feud', '2026-12-10'));
  assert.notEqual(dailySeedFor('feud', '2026-12-09'), dailySeedFor('whoami', '2026-12-09'));
  assert.deepEqual(mixFor('2026-12-09'), mixFor('2026-12-09'));
  const games = new Set(Array.from({ length: 30 }, (_, k) => mixFor(`2026-11-${String(k + 1).padStart(2, '0')}`).game));
  assert.ok(games.size >= 3, 'the mix rotates');
  for (const t of DAILY_TYPES) if (t.game) assert.ok(GAME[t.game]);
  // Same seed, same question: what makes a daily fair and a saved game resumable.
  const a = await whoFor(D, makeRng(dailySeedFor('whoami', '2026-12-09')), { level: 'pro' });
  const b = await whoFor(D, makeRng(dailySeedFor('whoami', '2026-12-09')), { level: 'pro' });
  assert.equal(a.id, b.id);
  assert.deepEqual(a.clues, b.clues);
  const c = await connectFor(D, makeRng(77), { level: 'pro' });
  const d = await connectFor(D, makeRng(77), { level: 'pro' });
  assert.equal(c.id, d.id);
});

test('Daily streaks count consecutive days, today back', () => {
  assert.equal(dailyStreak({ '2026-12-09': 1, '2026-12-08': 1, '2026-12-06': 1 }, '2026-12-09'), 2);
  assert.equal(dailyStreak({ '2026-12-08': 1 }, '2026-12-09'), 0);
  assert.equal(dailyStreak({ '2026-01-01': 1, '2025-12-31': 1 }, '2026-01-01'), 2, 'across a year');
});

// ---------------------------------------------------------------- records

test('Records: names match however they’re typed; head-to-head, Dynasty and export/import', () => {
  store.profiles = {};
  const players = [{ name: 'Ann' }, { name: 'ben ' }];
  for (let k = 0; k < 5; k++) recordGame('feud', [{ name: 'ann' }, { name: 'Ben' }], gameResult([10, 5], [100, 50]));
  const A = arcadeProfile('ANN');
  assert.equal(A.games.feud.played, 5);
  assert.equal(A.games.feud.won, 5);
  assert.ok(A.achievements.includes('dynasty'));
  assert.equal(A.h2h[norm('Ben')].w, 5);
  assert.equal(arcadeProfile('Ben').h2h[norm('Ann')].l, 5);
  recordGame('feud', players, gameResult([5, 5], [50, 50]));
  assert.equal(arcadeProfile('Ann').streak, 0, 'a shared win ends the streak');
  assert.equal(unlock('Ann', 'deep-cut'), 'Deep Cut');
  assert.equal(unlock('Ann', 'deep-cut'), null, 'once');
  recordDaily('Ann', 'feud', '2026-12-09', { points: 70 });
  recordDaily('Ann', 'feud', '2026-12-09', { points: 10 });
  assert.equal(arcadeProfile('Ann').dailies.feud['2026-12-09'].points, 70, 'first run of the day counts');
  const text = exportProfiles();
  store.profiles = {};
  importProfiles(text);
  assert.equal(arcadeProfile('Ann').games.feud.played, 6);
  importProfiles(text);
  assert.equal(arcadeProfile('Ann').games.feud.played, 12, 'importing again merges');
  assert.throws(() => importProfiles('{"app":"other"}'));
  store.profiles = {};
});

// ---------------------------------------------------------------- accuracy rules

test('Sacks before 2011 never reach a game; official career lines still do', async () => {
  const matthews = D.players.find(p => p.name === 'Clay Matthews' && p.from === 2009);
  const harrison = D.players.find(p => p.name === 'James Harrison' && p.pos === 'LB');
  for (let y = 1999; y < TRUSTED_FROM.sacks; y++) {
    assert.equal((await D.scope(`season-${y}`)).has('sacks'), false, `season ${y}`);
  }
  assert.equal((await D.scope('decade-2000s')).has('sacks'), false);
  assert.ok((await D.scope('season-2011')).has('sacks'));
  const career = await D.scope('career');
  assert.ok(statKnown(career, 'sacks', matthews.i), 'retired with an official line');
  assert.equal(statValue(career, 'sacks', matthews.i), 91.5);
  const peak = await D.scope('peak');
  assert.equal(statKnown(peak, 'sacks', matthews.i), false, 'his best season was 2010, which play-by-play gets wrong');
  if (harrison && !statKnown(career, 'sacks', harrison.i)) assert.ok(harrison.draftYear === -1, 'undrafted, no official line');
  // An unknown total that could reach the cutoff sinks the question.
  const peakGot = { id: 'peak', scope: peak, unknown: new Set([matthews.i]) };
  assert.equal(shaky(D, peakGot, 'sacks', 14), true, 'his 12.5 could really be 14');
  assert.equal(shaky(D, peakGot, 'sacks', 16), false);
  assert.equal(shaky(D, peakGot, 'rec_yds', 14), false, 'only untrusted stats');
  const careerUnknown = [...career.members].filter(i => D.players[i].from >= 1999 && !statKnown(career, 'sacks', i));
  for (let s = 0; s < 60 * SIM; s++) {
    const rng = makeRng(hashSeed(`sk/${s}`));
    const level = LEVELS[s % 4];
    const filters = { positions: ['DEF'] };
    for (const q of [
      await listQuestionFor(D, rng, { level, filters, size: [10, 300] }).catch(() => null),
      await boardFor(D, rng, { level, filters, n: 10 }).catch(() => null),
      await spotFor(D, rng, { level, filters }).catch(() => null),
    ]) {
      if (!q || q.stat?.id !== 'sacks') continue;
      assert.doesNotMatch(q.prompt.replace(/\b\d{4} draft/g, 'draft'), /\b(199\d|200\d|2010)\b|since 1999/, q.prompt);
      // A career question never counts a player whose career total is untrusted.
      if (/career/i.test(q.prompt)) for (const a of q.answers) assert.ok(!careerUnknown.includes(a.i), `${q.prompt}: ${a.name}`);
    }
  }
});

test('Tackle questions say the numbers are play-by-play credits', () => {
  assert.match(statNote('2014 regular season', 'tackles'), /play-by-play/);
  assert.equal(statNote('2014 regular season', 'sacks'), '2014 regular season');
});
