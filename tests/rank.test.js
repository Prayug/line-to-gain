import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDiskData } from './helpers.js';
import { PACKS, DIFFICULTIES } from '../js/catalog.js';
import { buildRankRound, generateRound, rankStandings, resolveScope, pickRankSet, encodeChallenge, roundFromChallenge } from '../js/engine.js';
import { makeRng } from '../js/util.js';

const D = loadDiskData();
const at = (form, param) => resolveScope(form, D, { int: () => param, pick: () => param, chance: () => false });
const board = (round, names) => names.map(n => round.items.findIndex(x => x.name === n));

test('the example: 2010s receiving yards, Calvin #2, Brown #1, Julio #3 scores zero', async () => {
  const scope = at('decade', '2010s');
  const pool = await D.scope(scope.id);
  // There are two receivers named Antonio Brown; take the one who played in the 2010s.
  const ids = ['Calvin Johnson', 'Antonio Brown', 'Julio Jones'].map(n => D.players.find(p => p.name === n && pool.members.has(p.i)).id);
  const round = await buildRankRound(D, { entity: 'player', scope, stat: 'rec_yds', rules: [], n: 3, P: 1, mode: 'blindrank', order: ids }, makeRng(1));
  assert.ok(pool.members.size > 0 && round);
  assert.deepEqual(round.items.map(x => x.name), ['Calvin Johnson', 'Antonio Brown', 'Julio Jones'], 'reveal order kept');
  assert.deepEqual(round.actual.map(id => D.byId.get(id).name), ['Julio Jones', 'Antonio Brown', 'Calvin Johnson']);
  round.boards[0] = board(round, ['Antonio Brown', 'Calvin Johnson', 'Julio Jones']);
  const st = rankStandings(round);
  assert.equal(st.rows[0].correct, 0);
  round.boards[0] = board(round, ['Julio Jones', 'Antonio Brown', 'Calvin Johnson']);
  assert.equal(rankStandings(round).rows[0].correct, 3);
});

test('scoring: most in the right spot wins, fewer spots off breaks ties', async () => {
  const round = { n: 4, actual: ['a', 'b', 'c', 'd'], items: ['a', 'b', 'c', 'd'].map(id => ({ id })), boards: [] };
  round.boards = [[0, 1, 3, 2], [1, 0, 2, 3], [3, 2, 1, 0]]; // 2 right (1 swap), 2 right (1 swap), 0 right
  let st = rankStandings(round);
  assert.deepEqual(st.winners, [0, 1], 'equal correct and equal spots off: dead heat');
  round.boards = [[0, 1, 3, 2], [0, 3, 2, 1]]; // both 2 right; spots off 2 vs 4
  st = rankStandings(round);
  assert.deepEqual([st.winners, st.tiebreak], [[0], true]);
  round.boards = [[0, 1, 2, 3], [0, 1, 3, 2]];
  st = rankStandings(round);
  assert.deepEqual([st.winners, st.rows[0].correct, st.tiebreak], [[0], 4, false]);
});

test('lists have no ties, enough spacing, and come from the gettable band', () => {
  const open = Array.from({ length: 100 }, (_, i) => [{ id: `p${i}` }, 2000 - i * 15]);
  const rng = makeRng(9);
  for (let k = 0; k < 50; k++) {
    const set = pickRankSet(open, 5, 40, 0.04, rng);
    for (let i = 0; i < 4; i++) assert.ok(set[i][1] - set[i + 1][1] >= 0.04 * set[i][1]);
    assert.ok(set.every(([p]) => Number(p.id.slice(1)) < 40), 'only the top 40');
  }
  const flat = Array.from({ length: 10 }, (_, i) => [{ id: `t${i}` }, 5]);
  assert.equal(pickRankSet(flat, 3, 10, 0.04, rng), null, 'all tied: no list');
});

test('generated Blind Rank rounds work across packs, sizes and difficulties', async () => {
  const rng = makeRng(77);
  const notTopOnly = [];
  let prev = null;
  for (const difficulty of Object.keys(DIFFICULTIES)) {
    for (const n of [3, 5, 8, 10]) {
      const r = await generateRound(D, { mode: 'blindrank', difficulty, packs: PACKS.map(p => p.id), P: 3, each: [n, n], style: 'snake' }, rng, prev);
      assert.equal(r.kind, 'rank');
      assert.equal(r.items.length, n);
      assert.equal(new Set(r.items.map(x => x.id)).size, n, 'no repeats');
      const vals = r.actual.map(id => r.values[id]);
      for (let i = 0; i < n - 1; i++) assert.ok(vals[i] > vals[i + 1], `${r.key}: no ties`);
      assert.deepEqual(r.boards.length, 3);
      notTopOnly.push(r.depth > n);
      prev = r;
    }
  }
  assert.ok(notTopOnly.every(Boolean));
});

test('a shared Blind Rank list replays the same players in the same order', async () => {
  const r = await generateRound(D, { mode: 'blindrank', difficulty: 'pro', packs: ['classic', 'history'], P: 2, each: [5, 5], style: 'snake' }, makeRng(4), null);
  const again = await roundFromChallenge(D, encodeChallenge(r), 4, 'snake');
  assert.equal(again.kind, 'rank');
  assert.deepEqual(again.items.map(x => x.id), r.items.map(x => x.id));
  assert.deepEqual(again.actual, r.actual);
  assert.equal(again.boards.length, 4);
});
