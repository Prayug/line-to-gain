// The shared question engine: every generated question must judge its own
// answers right, refuse everything else with a reason, and say what it does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDiskData } from './helpers.js';
import { listQuestionFor, boardFor, spotFor, judgeAnswer, pickThreshold } from '../js/arcade/questions.js';
import { PRESETS, LEVEL_IDS, defaultFilters } from '../js/arcade/catalog.js';
import { statKnown } from '../js/engine.js';
import { makeRng } from '../js/util.js';

const D = loadDiskData();
const N = +(process.env.LTG_SIM || 1);
const BAD_TEXT = /undefined|NaN|null|\[object|\bnull\b|  /;
const filtersOf = id => ({ ...defaultFilters(), ...(PRESETS[id].filters || {}) });
const SETUPS = [];
for (const level of LEVEL_IDS) for (const preset of ['open', 'modern', 'tens', 'aughts', 'qbs', 'skill', 'playoffs', 'legends', 'forgotten']) SETUPS.push({ level, preset });

function outsiders(q, rng, k = 40) {
  const inside = new Set(q.answers.map(a => a.i));
  const out = [];
  while (out.length < k) {
    const i = rng.int(0, D.players.length - 1);
    if (!inside.has(i)) out.push(i);
  }
  return out;
}

function checkCommon(q, rng, where) {
  assert.ok(q.id && typeof q.id === 'string', `${where}: id`);
  assert.ok(q.prompt && !BAD_TEXT.test(q.prompt), `${where}: prompt "${q.prompt}"`);
  assert.ok(!BAD_TEXT.test(q.coverage || ''), `${where}: coverage "${q.coverage}"`);
  for (const r of q.rules || []) assert.ok(typeof r === 'string' && !BAD_TEXT.test(r), `${where}: rule "${r}"`);
  const seen = new Set();
  for (const a of q.answers) {
    assert.ok(!seen.has(a.i), `${where}: duplicate answer ${a.name}`);
    seen.add(a.i);
    const c = q.check(a.i);
    assert.equal(c.ok, true, `${where}: ${a.name} should count (${c.why})`);
    assert.ok(a.text && !BAD_TEXT.test(a.text), `${where}: answer text "${a.text}"`);
    assert.equal(judgeAnswer(q, a.i, new Set([a.i])).dup, true);
  }
  for (const i of outsiders(q, rng)) {
    const c = q.check(i);
    assert.equal(c.ok, false, `${where}: ${D.players[i].name} shouldn't count`);
    assert.ok(c.why && !BAD_TEXT.test(c.why), `${where}: reason "${c.why}" for ${D.players[i].name}`);
  }
}

test('thresholds land inside the size window on round numbers', () => {
  const rng = makeRng(5);
  const vals = Array.from({ length: 500 }, (_, k) => 3000 - k * 5);
  for (let n = 0; n < 50; n++) {
    const T = pickThreshold(vals, [30, 120], rng, 100);
    const count = vals.filter(v => v >= T).length;
    assert.ok(count >= 30 && count <= 120, `T=${T} gives ${count}`);
  }
  assert.equal(pickThreshold([5, 4, 3], [20, 50], rng, 1), null);
});

test('list questions (Call Your Shot, Last Man Standing) judge every answer', async () => {
  let made = 0;
  const families = new Map();
  for (const [k, { level, preset }] of SETUPS.entries()) {
    for (let s = 0; s < 4 * N; s++) {
      const rng = makeRng(1000 + k * 97 + s);
      const size = s % 2 ? [20, 300] : [12, 150];
      let q;
      try {
        q = await listQuestionFor(D, rng, { level, filters: filtersOf(preset), size });
      } catch (err) {
        assert.match(err.message, /Couldn’t find a category/);
        continue;
      }
      made++;
      families.set(q.family, (families.get(q.family) || 0) + 1);
      assert.ok(q.answers.length >= size[0] && q.answers.length <= size[1], `${q.prompt}: ${q.answers.length} answers`);
      checkCommon(q, rng, `${level}/${preset} ${q.prompt}`);
      // Starting-QB lists go by who started at quarterback, so a QB who later
      // moved (Terrelle Pryor, now listed WR) is a right answer.
      if (preset === 'qbs' && !['awards', 'franchise-qb'].includes(q.family)) {
        for (const a of q.answers) assert.equal(D.players[a.i].pos, 'QB', `${q.prompt}: ${a.name}`);
      }
    }
  }
  assert.ok(made > SETUPS.length * 3 * N, `made ${made}`);
  assert.ok(families.size >= 6, `families ${[...families.keys()]}`);
});

test('list questions never repeat inside a session', async () => {
  const rng = makeRng(77);
  const avoid = new Set();
  for (let n = 0; n < 40; n++) {
    const q = await listQuestionFor(D, rng, { level: 'pro', size: [15, 250], avoid });
    assert.ok(!avoid.has(q.id));
    avoid.add(q.id);
  }
});

test('boards (Stat Feud) are real leaderboards with ties kept together', async () => {
  for (const [k, { level, preset }] of SETUPS.entries()) {
    for (let s = 0; s < 2 * N; s++) {
      const rng = makeRng(5000 + k * 31 + s);
      const n = [5, 10, 15, 20][(k + s) % 4];
      let q;
      try {
        q = await boardFor(D, rng, { level, filters: filtersOf(preset), n });
      } catch (err) {
        assert.match(err.message, /Couldn’t build a leaderboard/);
        continue;
      }
      const where = `${level}/${preset} ${q.prompt}`;
      assert.ok(q.answers.length >= n && q.answers.length <= n + 3, `${where}: ${q.answers.length}`);
      for (let j = 1; j < q.answers.length; j++) {
        const a = q.answers[j - 1];
        const b = q.answers[j];
        assert.ok(a.value >= b.value, `${where}: sorted`);
        assert.equal(b.rank, a.value === b.value ? a.rank : j + 1, `${where}: rank of ${b.name}`);
      }
      assert.equal(q.answers[0].rank, 1);
      checkCommon(q, rng, where);
    }
  }
});

test('blind spot rounds rank the edge correctly and pay the best answer in full', async () => {
  const types = new Map();
  for (const [k, { level, preset }] of SETUPS.entries()) {
    for (let s = 0; s < 2 * N; s++) {
      const rng = makeRng(9000 + k * 13 + s);
      let q;
      try {
        q = await spotFor(D, rng, { level, filters: filtersOf(preset) });
      } catch (err) {
        assert.match(err.message, /Couldn’t build a Blind Spot/);
        continue;
      }
      types.set(q.family, (types.get(q.family) || 0) + 1);
      const where = `${level}/${preset} ${q.prompt}`;
      assert.ok(q.answers.length >= 8, where);
      assert.ok(q.goal && q.rule, where);
      let last = -Infinity;
      for (const a of q.answers) {
        assert.ok(a.obj >= last, `${where}: objective order`);
        last = a.obj;
        assert.equal(a.points === 100, a.obj === q.best, `${where}: full points only for the best`);
        assert.ok(a.points >= 5 && a.points <= 100);
      }
      for (let j = 1; j < q.answers.length; j++) assert.ok(q.answers[j].points <= q.answers[j - 1].points);
      checkCommon(q, rng, where);
      if (q.family === 'spot-pair') {
        // the paired stat must be on record for every answer
        for (const a of q.answers) assert.ok(a.other > 0 || q.goal.startsWith('Most'), `${where}: ${a.name} has ${a.other}`);
      }
    }
  }
  assert.ok(types.size >= 4, [...types.keys()].join());
});

test('older careers with partial records are unknown, not zero', async () => {
  const career = await D.scope('career');
  const brodie = D.players.find(p => p.name === 'John Brodie');
  assert.ok(brodie && career.members.has(brodie.i));
  assert.equal(statKnown(career, 'pass_td', brodie.i), true);
  assert.equal(statKnown(career, 'pass_yds', brodie.i), false);
  const fitz = D.players.find(p => p.name === 'Larry Fitzgerald');
  assert.equal(statKnown(career, 'targets', fitz.i), false, 'targets are missing 2003-2008 in the source');
  assert.equal(statKnown(career, 'rec_yds', fitz.i), true);
  const s2005 = await D.scope('season-2005');
  assert.equal(s2005.has('targets'), false);
});
