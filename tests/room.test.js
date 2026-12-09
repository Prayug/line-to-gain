// Own-phone Blind Rank: room codes rebuild the same list on every phone, and
// board codes carry a locked board between phones without revealing it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDiskData } from './helpers.js';
import { createRoom, joinRoom, decodeRoom, encodeRoom, roomRound, roomCheck, boardCode, readBoardCode, cleanCode, prettyCode } from '../js/engine.js';
import { RANK_SIZES } from '../js/catalog.js';

const D = loadDiskData();
const settings = { size: 5, difficulty: 'pro', packs: ['classic', 'deep', 'playoffs', 'history'], series: 3 };

test('a room code rebuilds the same lists on another phone', async () => {
  const host = await createRoom(D, settings, 4242);
  assert.equal(host.code.length, 7);
  const guest = await joinRoom(D, prettyCode(host.code).toLowerCase());
  assert.deepEqual({ ...guest }, { ...host });
  for (const k of [1, 2, 3]) {
    const a = await roomRound(D, host, k);
    const b = await roomRound(D, guest, k);
    assert.deepEqual(a.items.map(x => x.id), b.items.map(x => x.id), `round ${k} matches`);
    assert.deepEqual(a.actual, b.actual);
    assert.equal(a.n, 5);
    assert.equal(a.boards.length, 1);
  }
  const r1 = await roomRound(D, host, 1);
  const r2 = await roomRound(D, host, 2);
  assert.notDeepEqual(r1.items.map(x => x.id), r2.items.map(x => x.id), 'rounds differ');
});

test('room codes carry every setting and catch typos', async () => {
  for (const size of [...RANK_SIZES, 'random']) {
    for (const series of [1, 3, 5, 7]) {
      const room = { seed: 65535, size, difficulty: 'hof', packs: ['classic', 'sicko'], series };
      const back = decodeRoom(encodeRoom(room, 63));
      assert.equal(back.size, size);
      assert.equal(back.series, series);
      assert.equal(back.seed, 65535);
      assert.equal(back.difficulty, 'hof');
      assert.deepEqual(back.packs, ['classic', 'sicko']);
      assert.equal(back.check, 63);
    }
  }
  assert.throws(() => decodeRoom('ABC'));
  assert.throws(() => decodeRoom('UUUUUUU'));
  assert.equal(cleanCode('k7f2-qmo'), 'K7F2QM0');
  // Change one character: the list no longer matches its check.
  const host = await createRoom(D, settings, 777);
  let caught = 0;
  for (let pos = 0; pos < 7; pos++) {
    const chars = host.code.split('');
    chars[pos] = chars[pos] === 'A' ? 'B' : 'A';
    try { await joinRoom(D, chars.join('')); } catch { caught++; }
  }
  assert.ok(caught >= 6, `typos caught: ${caught} of 7`);
});

test('board codes round-trip and only fit their own round', async () => {
  const room = await createRoom(D, { ...settings, size: 10 }, 99);
  const round = await roomRound(D, room, 1);
  const other = await roomRound(D, room, 2);
  const boards = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
    [3, 0, 9, 1, 8, 2, 7, 4, 6, 5],
  ];
  for (const b of boards) {
    const code = boardCode(round, b);
    assert.equal(code.length, 6);
    assert.deepEqual(readBoardCode(round, code), b);
    assert.deepEqual(readBoardCode(round, prettyCode(code).toLowerCase()), b);
    assert.equal(readBoardCode(other, code), null, 'a code from another round is refused');
  }
  // The same board looks unrelated from round to round.
  assert.notEqual(boardCode(round, boards[0]), boardCode(other, boards[0]));
  // Short lists still get codes that use the whole space.
  const small = await roomRound(D, await createRoom(D, { ...settings, size: 3 }, 5), 1);
  for (const b of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
    const code = boardCode(small, b);
    assert.ok(!code.startsWith('00'), code);
    assert.deepEqual(readBoardCode(small, code), b);
  }
  // Random strings almost never pass the check.
  let passed = 0;
  for (let k = 0; k < 2000; k++) if (readBoardCode(round, Math.random().toString(32).slice(2, 8).toUpperCase().padEnd(6, '7'))) passed++;
  assert.ok(passed < 30, `random codes accepted: ${passed}`);
  assert.equal(readBoardCode(round, '12345'), null);
});

test('room lists are dealt for every size', async () => {
  for (const size of [3, 4, 6, 8, 10, 'random']) {
    const room = await createRoom(D, { ...settings, size }, 1234);
    const round = await roomRound(D, room, 1);
    if (size === 'random') assert.ok(round.n >= 4 && round.n <= 7);
    else assert.equal(round.n, size);
    assert.equal(roomCheck(round), decodeRoom(room.code).check);
  }
});
