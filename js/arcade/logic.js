// Game rules for the arcade, with no DOM and no data loading. Every screen
// drives one of these state machines, and the tests simulate thousands of
// rounds against them. States are plain JSON so a reload can resume them.

// ---------------------------------------------------------------- shared

// Places from scores (1 = best, ties share a place).
export function placesOf(scores, higherBetter = true) {
  const order = scores.map((s, i) => [s, i]).sort((a, b) => (higherBetter ? b[0] - a[0] : a[0] - b[0]));
  const out = Array(scores.length).fill(0);
  let place = 0;
  order.forEach(([s, i], n) => {
    if (n === 0 || s !== order[n - 1][0]) place = n + 1;
    out[i] = place;
  });
  return out;
}

export function winnersOf(scores, higherBetter = true) {
  if (!scores.length) return [];
  const best = higherBetter ? Math.max(...scores) : Math.min(...scores);
  return scores.flatMap((s, i) => (s === best ? [i] : []));
}

const nextAlive = (alive, from) => {
  const P = alive.length;
  for (let k = 1; k <= P; k++) {
    const j = (from + k) % P;
    if (alive[j]) return j;
  }
  return from;
};

// A finished game in the shape every caller (records, Gauntlet) reads.
// points: 0-100 per player, how well they did on an absolute scale.
export function gameResult(scores, points, { higherBetter = true, stats = null, summary = '' } = {}) {
  return {
    scores,
    places: placesOf(scores, higherBetter),
    winners: winnersOf(scores, higherBetter),
    points: points.map(p => Math.max(0, Math.min(100, Math.round(p)))),
    stats: stats || scores.map(() => ({ correct: 0, attempts: 0 })),
    summary,
  };
}

// ---------------------------------------------------------------- Call Your Shot

// Opening bids climb each round, but never past what the list can hold.
export function shotMinBid(base, roundNo, pool) {
  return Math.max(1, Math.min(base + 2 * (roundNo - 1), Math.floor(pool * 0.5)));
}

export function shotNew({ P, first, minBid, pool, strikes }) {
  return {
    phase: P === 1 ? 'solo-bid' : 'bidding', P, turn: first, bid: 0, bidder: null, caller: null,
    minBid, maxBid: pool, strikes, named: [], misses: [], log: [],
  };
}

export function shotNextBid(st) {
  return st.bid ? st.bid + 1 : st.minBid;
}

// A raise. Raising to the size of the list leaves nothing to raise to, so it's called.
export function shotBid(st, by, amount) {
  if (st.phase !== 'bidding' && st.phase !== 'solo-bid') return { ok: false, why: 'Bidding is over' };
  if (st.phase === 'bidding' && by !== st.turn) return { ok: false, why: 'Not your turn' };
  amount = Math.floor(amount);
  const lo = st.phase === 'solo-bid' ? 1 : shotNextBid(st);
  if (!(amount >= lo)) return { ok: false, why: `Bid at least ${lo}` };
  if (amount > st.maxBid) return { ok: false, why: `Only ${st.maxBid} answers exist` };
  st.bid = amount;
  st.bidder = by;
  st.log.push({ by, bid: amount });
  if (st.phase === 'solo-bid') {
    st.phase = 'prove';
    return { ok: true };
  }
  st.turn = (by + 1) % st.P;
  if (amount === st.maxBid) {
    st.caller = st.turn;
    st.phase = 'prove';
    st.log.push({ by: st.turn, call: true, forced: true });
  }
  return { ok: true };
}

export function shotCall(st, by) {
  if (st.phase !== 'bidding') return { ok: false, why: 'Bidding is over' };
  if (by !== st.turn) return { ok: false, why: 'Not your turn' };
  if (!st.bid) return { ok: false, why: 'Someone has to bid first' };
  if (by === st.bidder) return { ok: false, why: 'You can’t call your own bid' };
  st.caller = by;
  st.phase = 'prove';
  st.log.push({ by, call: true });
  return { ok: true };
}

// res: the question's verdict on a named player.
export function shotAnswer(st, i, res) {
  if (st.phase !== 'prove') return { counted: false };
  if (res.ok && !st.named.includes(i)) {
    st.named.push(i);
    if (st.named.length >= st.bid) st.phase = 'made';
    return { counted: true, ok: true };
  }
  if (res.unknown) return { counted: false, unknown: true };
  if (res.dup || st.named.includes(i)) return { counted: false, dup: true };
  st.misses.push(i);
  if (st.misses.length > st.strikes) st.phase = 'failed';
  return { counted: true, ok: false };
}

export function shotTimeUp(st) {
  if (st.phase === 'prove') st.phase = 'failed';
}

// Who takes the round, and for how much. Solo: the bid if made.
export function shotOutcome(st) {
  const made = st.phase === 'made';
  if (st.P === 1) return { made, winner: made ? 0 : null, points: made ? st.bid : 0 };
  return { made, winner: made ? st.bidder : st.caller, points: st.bid };
}

// ---------------------------------------------------------------- Last Man Standing

export function lmsNew({ P, lives, strikes, first = 0 }) {
  return {
    P, turn: first, alive: Array(P).fill(true), lives: Array(P).fill(lives), maxLives: lives, strikes,
    misses: 0, turnNo: 0, used: [], history: [], out: [], answers: Array(P).fill(0), streak: Array(P).fill(0),
    best: Array(P).fill(0), wrong: Array(P).fill(0), over: false, exhausted: false,
  };
}

export const lmsAliveCount = st => st.alive.filter(Boolean).length;

// Seconds for this turn: one second less each full lap, never under the floor.
export function lmsSeconds(st, base, shrink, floor = 5) {
  if (!shrink) return base;
  const lap = Math.floor(st.turnNo / Math.max(1, lmsAliveCount(st)));
  return Math.max(floor, base - lap);
}

function lmsAdvance(st) {
  st.misses = 0;
  st.turnNo++;
  const left = lmsAliveCount(st);
  if ((st.P > 1 && left <= 1) || left === 0) {
    st.over = true;
    return;
  }
  st.turn = nextAlive(st.alive, st.turn);
}

function lmsLoseLife(st, by, why) {
  st.lives[by]--;
  st.streak[by] = 0;
  st.history.push({ by, why, life: true });
  if (st.lives[by] <= 0) {
    st.alive[by] = false;
    st.out.push({ by, why, turnNo: st.turnNo });
  }
  lmsAdvance(st);
  return { lost: true, out: !st.alive[by] };
}

export function lmsAnswer(st, i, res, poolSize) {
  if (st.over) return {};
  const by = st.turn;
  if (res.ok && !st.used.includes(i)) {
    st.used.push(i);
    st.answers[by]++;
    st.streak[by]++;
    st.best[by] = Math.max(st.best[by], st.streak[by]);
    st.history.push({ by, i, ok: true });
    if (st.used.length >= poolSize) {
      st.exhausted = true;
      st.over = true;
      return { ok: true, exhausted: true };
    }
    lmsAdvance(st);
    return { ok: true };
  }
  if (res.unknown) return { unknown: true };
  st.wrong[by]++;
  st.misses++;
  st.history.push({ by, i, ok: false, dup: !!(res.dup || st.used.includes(i)) });
  if (st.misses >= st.strikes) return { ok: false, ...lmsLoseLife(st, by, 'strikes') };
  return { ok: false, strike: st.misses };
}

export const lmsTimeout = st => (st.over ? {} : lmsLoseLife(st, st.turn, 'time'));
export const lmsGiveUp = st => (st.over ? {} : lmsLoseLife(st, st.turn, 'gave up'));

// A fresh category for whoever is left (used answers reset; lives carry).
export function lmsNewCategory(st) {
  st.used = [];
  st.exhausted = false;
  st.over = lmsAliveCount(st) <= (st.P > 1 ? 1 : 0);
  st.misses = 0;
  if (!st.alive[st.turn]) st.turn = nextAlive(st.alive, st.turn);
}

// Final order: survivors first, then the reverse order of elimination.
export function lmsResult(st, poolSize) {
  const P = st.P;
  const score = Array(P).fill(0);
  st.out.forEach((o, n) => { score[o.by] = n + 1; });
  st.alive.forEach((a, i) => { if (a) score[i] = P + 1; });
  const target = Math.max(5, Math.min(25, Math.round(poolSize * 0.25)));
  const points = st.answers.map((n, i) => (P > 1 ? Math.max(0, 100 - (placesOf(score)[i] - 1) * (100 / Math.max(1, P - 1))) * 0.6 + 40 * Math.min(1, n / target) : (100 * n) / target));
  return gameResult(score, points, { stats: st.answers.map((n, i) => ({ correct: n, attempts: n + st.wrong[i] })) });
}

// ---------------------------------------------------------------- Stat Feud

export function feudValue(rank, N, scoring) {
  if (scoring === 'flat') return 50;
  if (scoring === 'reverse') return Math.round((rank * 100) / N);
  return Math.round(((N + 1 - rank) * 100) / N);
}

// style 'turns': everyone takes turns, three shared strikes end the board.
// style 'control': one player keeps guessing; three strikes and the next may steal the bank.
export function feudNew({ P, first, style, steal, strikes = 3 }) {
  return {
    P, style: P === 1 ? 'solo' : style, steal: P > 1 && steal, turn: first, control: first, strikes, misses: 0,
    found: [], by: {}, bank: 0, phase: 'play', stealer: null, stolen: null, gained: Array(P).fill(0), wrong: Array(P).fill(0), log: [],
  };
}

// q.answers carry rank; one name can be one slot.
export function feudGuess(st, q, i, res, scoring) {
  if (st.phase !== 'play') return {};
  const by = st.turn;
  const N = q.answers.length;
  if (res.ok && !st.found.includes(i)) {
    const a = q.answers.find(x => x.i === i);
    const pts = feudValue(a.rank, q.n || N, scoring);
    st.found.push(i);
    st.by[i] = by;
    st.log.push({ by, i, ok: true, pts });
    if (st.style === 'control') st.bank += pts;
    else st.gained[by] += pts;
    if (st.found.length >= N) {
      if (st.style === 'control') st.gained[st.control] += st.bank;
      st.phase = 'done';
      return { ok: true, pts, cleared: true };
    }
    if (st.style === 'turns') st.turn = (by + 1) % st.P;
    return { ok: true, pts };
  }
  if (res.unknown) return { unknown: true };
  if (res.dup || st.found.includes(i)) return { dup: true };
  st.misses++;
  st.wrong[by]++;
  st.log.push({ by, i, ok: false });
  if (st.misses >= st.strikes) {
    if (st.style === 'control' && st.steal) {
      st.phase = 'steal';
      st.stealer = (st.control + 1) % st.P;
      st.turn = st.stealer;
    } else {
      if (st.style === 'control') st.gained[st.control] += st.bank;
      st.phase = 'done';
    }
    return { ok: false, out: true };
  }
  if (st.style === 'turns') st.turn = (by + 1) % st.P;
  return { ok: false, strike: st.misses };
}

// One guess to take the whole bank.
export function feudSteal(st, q, i, res, scoring) {
  if (st.phase !== 'steal') return {};
  const hit = res.ok && !st.found.includes(i);
  if (hit) {
    const a = q.answers.find(x => x.i === i);
    const pts = feudValue(a.rank, q.n || q.answers.length, scoring);
    st.found.push(i);
    st.by[i] = st.stealer;
    st.gained[st.stealer] += st.bank + pts;
    st.stolen = true;
    st.log.push({ by: st.stealer, i, ok: true, pts, steal: true });
  } else {
    st.gained[st.control] += st.bank;
    st.stolen = false;
    st.log.push({ by: st.stealer, i, ok: false, steal: true });
  }
  st.phase = 'done';
  return { ok: hit };
}

export function feudTimeUp(st) {
  if (st.phase === 'play' && st.style === 'control') st.gained[st.control] += st.bank;
  if (st.phase === 'steal') st.gained[st.control] += st.bank;
  st.phase = 'done';
}

export function feudMax(q, scoring) {
  return q.answers.reduce((s, a) => s + feudValue(a.rank, q.n || q.answers.length, scoring), 0);
}

// ---------------------------------------------------------------- The Blind Spot

// picks: per player, a player index or null. Duplicates: in no-duplicate
// mode, an answer two people gave scores nothing for either.
export function spotScore(q, picks, { noDup = false, penalty = 0 } = {}) {
  const count = new Map();
  for (const i of picks) if (i !== null && i !== undefined) count.set(i, (count.get(i) || 0) + 1);
  return picks.map(i => {
    if (i === null || i === undefined) return { i, ok: false, why: 'No answer', points: -penalty };
    const res = q.check(i);
    if (!res.ok) return { i, ok: false, why: res.why, unknown: !!res.unknown, points: res.unknown ? 0 : -penalty };
    const a = res.answer;
    if (noDup && count.get(i) > 1) return { i, ok: true, dup: true, why: 'Someone else said it too', answer: a, points: 0 };
    return { i, ok: true, answer: a, best: a.obj === q.best, points: a.points };
  });
}

// ---------------------------------------------------------------- Who Am I?

// 500/400/300/200/100 for five clues, scaled for any other count.
export function whoPoints(clue, K) {
  return Math.max(10, Math.round((500 * (K - clue)) / K / 10) * 10);
}

export function whoNew({ P, K, penalty }) {
  return { P, K, clue: 0, locked: [], solved: null, penalty, gained: Array(P).fill(0), wrong: Array(P).fill(0), guesses: [], over: false };
}

export function whoGuess(st, by, correct, i) {
  if (st.over || st.locked.includes(by)) return { ok: false, locked: true };
  st.guesses.push({ by, i, clue: st.clue, ok: correct });
  if (correct) {
    const pts = whoPoints(st.clue, st.K);
    st.gained[by] += pts;
    st.solved = { by, clue: st.clue, pts };
    st.over = true;
    return { ok: true, pts };
  }
  st.gained[by] -= st.penalty;
  st.wrong[by]++;
  st.locked.push(by);
  // Everyone's locked out of this clue: move on.
  if (st.locked.length >= st.P) whoNextClue(st);
  return { ok: false, pts: -st.penalty };
}

export function whoNextClue(st) {
  if (st.over) return;
  st.locked = [];
  if (st.clue >= st.K - 1) {
    st.over = true;
    return;
  }
  st.clue++;
}

// ---------------------------------------------------------------- Stat Battles

// vals: per manager, the played player's value (null = no valid value).
// Higher wins unless the category says lower. Ties split the point.
export function battleRound(vals, lowerWins = false) {
  const real = vals.map(v => (v === null || v === undefined || Number.isNaN(v) ? null : v));
  const live = real.filter(v => v !== null);
  if (!live.length) return { winners: [], share: vals.map(() => 0) };
  const best = lowerWins ? Math.min(...live) : Math.max(...live);
  const winners = real.flatMap((v, i) => (v === best ? [i] : []));
  return { winners, share: vals.map((_, i) => (winners.includes(i) ? 1 / winners.length : 0)) };
}

// The computer's pick: the cheapest player that still beats the other side's
// best remaining option; if nothing can, throw the least useful player.
// worth: how good each of its players is across the categories still to come.
export function battleAIPick(mine, theirsBest, lowerWins, worth, rng, mistake = 0) {
  const open = mine.filter(m => m.value !== null && m.value !== undefined);
  const pool = open.length ? open : mine;
  if (rng && rng.chance(mistake)) return rng.pick(mine).i;
  const beats = m => (theirsBest === null ? true : lowerWins ? m.value < theirsBest : m.value > theirsBest);
  const winners = pool.filter(beats);
  const cheapest = list => [...list].sort((a, b) => (worth.get(a.i) || 0) - (worth.get(b.i) || 0))[0];
  if (winners.length) return cheapest(winners).i;
  return cheapest(mine).i;
}

// ---------------------------------------------------------------- NFL Gauntlet

export const PLACE_POINTS = [10, 7, 5, 3, 2, 1];
export const placePoints = (place, P) => (P === 1 ? 0 : PLACE_POINTS[Math.min(place, PLACE_POINTS.length) - 1]);

// legs: [{ game, result? }]. Multiplayer totals are placement points with the
// game's own 0-100 score as the tiebreak; solo totals are the 0-100 scores.
export function gauntletTable(P, legs) {
  const totals = Array(P).fill(0);
  const perf = Array(P).fill(0);
  const placeLog = Array.from({ length: P }, () => []);
  const after = [];
  const correct = Array(P).fill(0);
  const attempts = Array(P).fill(0);
  const h2h = Array.from({ length: P }, () => Array(P).fill(0));
  const gameWinners = [];
  for (const leg of legs) {
    const r = leg.result;
    if (!r) continue;
    for (let i = 0; i < P; i++) {
      totals[i] += P === 1 ? r.points[i] : placePoints(r.places[i], P);
      perf[i] += r.points[i];
      placeLog[i].push(r.places[i]);
      correct[i] += r.stats?.[i]?.correct || 0;
      attempts[i] += r.stats?.[i]?.attempts || 0;
      for (let j = 0; j < P; j++) if (j !== i && r.places[i] < r.places[j]) h2h[i][j]++;
    }
    gameWinners.push({ game: leg.game, winners: r.winners });
    after.push([...totals]);
  }
  // Placement points first, then raw performance, decide the order.
  const key = totals.map((t, i) => t * 1000 + perf[i]);
  const places = placesOf(key);
  const winners = winnersOf(key);
  // Largest comeback: the biggest deficit an eventual winner climbed out of.
  let comeback = null;
  for (const w of winners) {
    after.forEach((row, k) => {
      const gap = Math.max(...row) - row[w];
      if (gap > 0 && (!comeback || gap > comeback.gap)) comeback = { by: w, gap, afterLeg: k };
    });
  }
  const consistency = placeLog.map(list => {
    if (list.length < 2) return 0;
    const m = list.reduce((a, b) => a + b, 0) / list.length;
    return Math.sqrt(list.reduce((s, x) => s + (x - m) ** 2, 0) / list.length);
  });
  const accuracy = correct.map((c, i) => (attempts[i] ? c / attempts[i] : null));
  return { totals, perf, places, winners, after, comeback, consistency, accuracy, h2h, gameWinners, done: legs.filter(l => l.result).length };
}

export function gauntletLegs(format, rng, { custom = [], games }) {
  const all = [...games];
  switch (format) {
    case 'quick': return rng.shuffle(all).slice(0, rng.int(3, 4));
    case 'standard': return rng.shuffle(all);
    case 'marathon': return [...rng.shuffle(all), ...rng.shuffle(all).slice(0, 3)];
    case 'random': return Array.from({ length: 5 }, () => rng.pick(all));
    case 'custom': return custom.length ? custom : all.slice(0, 3);
    case 'daily': return rng.shuffle(all.filter(g => g !== 'battles')).slice(0, 4);
    default: return all;
  }
}
