// Match flow: series length, rounds, timers and scoring. No DOM here.

import { MODES, DIFFICULTIES } from './catalog.js';
import { generateRound, dailyRound, roundFromChallenge, gauntletConfig, standings, gauntletPoints, valueOf, rankStandings, roomRound, readBoardCode, boardCode } from './engine.js';
import { makeRng, randomSeed, uid, todayKey, r1, norm } from './util.js';
import { store, recordRound, recordMatchEnd, PLAYER_COLORS } from './store.js';

export function scoringFor(match) {
  const mode = MODES[match.mode];
  if (mode.scoring === 'under' || match.cfg.scoring === 'under') return 'under';
  return 'closest';
}

export function newMatch(lobby, extra = {}) {
  const players = lobby.players.map((p, i) => ({ name: p.name.trim() || `Player ${i + 1}`, color: p.color, team: p.team }));
  const mode = extra.mode || lobby.mode;
  const length = mode === 'gauntlet' ? 5 : (mode === 'daily' || extra.challenge) ? 1 : lobby.series;
  const diff = DIFFICULTIES[lobby.difficulty] || DIFFICULTIES.pro;
  return {
    id: uid(), mode, players, length, roundNo: 0,
    wins: players.map(() => 0), points: players.map(() => 0),
    cfg: {
      difficulty: lobby.difficulty, packs: lobby.packs, style: lobby.style,
      each: lobby.custom ? lobby.each : diff.each, scoring: lobby.scoring,
      pickSeconds: lobby.pickSeconds, bankSeconds: lobby.bankSeconds, handoff: lobby.handoff,
      rankSize: lobby.rankSize ?? 5,
    },
    challenge: extra.challenge || null,
    // Own-phone Blind Rank: the room this phone is in. Player 0 is this phone's owner.
    room: extra.room || null,
    dailyKey: mode === 'daily' ? (extra.dailyKey || todayKey()) : null,
    round: null, history: [], finished: false, winners: [],
  };
}

export async function nextRound(D, match) {
  const prev = match.round;
  match.roundNo++;
  const P = match.players.length;
  const first = (match.roundNo - 1) % P;
  let round;
  if (match.dailyKey) {
    round = await dailyRound(D, match.dailyKey, P, match.cfg.style);
    round.dailyKey = match.dailyKey;
  } else if (match.room) {
    round = await roomRound(D, match.room, match.roundNo);
    // Already played this round on this phone: the board stays as it was locked.
    const done = store.state.roomLog?.[roomKey(match)];
    if (done && done.length === round.n) round.boards[0] = [...done];
  } else if (match.challenge && match.roundNo === 1) {
    round = await roundFromChallenge(D, match.challenge, P, match.cfg.style, first);
  } else {
    let cfg = { mode: match.mode, difficulty: match.cfg.difficulty, packs: match.cfg.packs, P, each: match.cfg.each, style: match.cfg.style, first };
    if (MODES[match.mode].rank) {
      const size = match.cfg.rankSize;
      cfg.each = size === 'random' ? [4, 7] : [size, size];
    }
    if (match.mode === 'gauntlet') cfg = gauntletConfig(cfg, match.roundNo);
    // Arcade dailies fix the seed so everyone gets the same round.
    round = await generateRound(D, cfg, makeRng(match.seed ? match.seed + match.roundNo : randomSeed()), match.seed ? null : prev);
  }
  round.mode = match.mode;
  round.scoring = scoringFor(match);
  round.roundNo = match.roundNo;
  // Which match player owns each board. Pass the phone: everyone, in order.
  // Own phones: this phone's owner, then friends as their codes come in.
  if (round.kind === 'rank') round.seats = round.boards.map((_, i) => i);
  const mode = MODES[match.mode];
  if (mode.timer === 'pick') round.timer = { kind: 'pick', seconds: match.cfg.pickSeconds, left: match.cfg.pickSeconds * 1000 };
  if (mode.timer === 'bank') round.timer = { kind: 'bank', banks: match.players.map(() => match.cfg.bankSeconds * 1000) };
  match.round = round;
  return round;
}

// Draft a player (or franchise). Returns false if the pick isn't allowed.
export function makePick(match, id, name, pos, auto = false) {
  const r = match.round;
  if (r.picks.length >= r.order.length) return false;
  if (r.picks.some(p => p.id === id)) return false;
  const by = r.order[r.picks.length];
  // Copy the value now: the round is frozen, whatever the data does later.
  r.picks.push({ by, id, name, pos, value: valueOf(r, id), auto });
  if (r.timer?.kind === 'pick') r.timer.left = r.timer.seconds * 1000;
  return true;
}

export function undoPick(match) {
  const r = match.round;
  const p = r.picks.pop();
  if (r.timer?.kind === 'pick') r.timer.left = r.timer.seconds * 1000;
  return p;
}

// Delay of game: the commish picks a random player who has the stat.
export function autoPick(match, D) {
  const r = match.round;
  const taken = new Set(r.picks.map(p => p.id));
  const open = Object.keys(r.values).filter(id => !taken.has(id) && r.values[id] > 0);
  if (!open.length) return null;
  const id = open[Math.floor(Math.random() * open.length)];
  const p = r.entity === 'team' ? D.team(id) : D.byId.get(id);
  const name = p ? p.name : id;
  makePick(match, id, name, r.entity === 'team' ? 'TEAM' : p?.pos || '', true);
  return name;
}

export function finishRound(match) {
  const r = match.round;
  const st = standings(r, r.scoring);
  if (r.done) return { st, unlocked: {} };
  r.done = true;
  if (st.winners.length === 1 && match.players.length > 1) match.wins[st.winners[0]]++;
  if (match.mode === 'gauntlet') {
    st.rows.forEach(row => {
      const won = st.winners.length === 1 && st.winners[0] === row.i;
      match.points[row.i] += row.bust ? 0 : gauntletPoints(row.off, r.target, won);
    });
  }
  match.history.push({
    roundNo: r.roundNo, stat: r.stat.label, scope: r.scope.label, target: r.target,
    totals: st.rows.map(x => x.total), winners: st.winners,
  });
  const unlocked = recordRound(match, r, st);
  return { st, unlocked };
}

// ---------------------------------------------------------------- blind rank

// Lock the current item into a slot on the current player's board.
// Returns the slot the last item was auto-placed in, if the board filled up.
export function placeItem(match, slot) {
  const r = match.round;
  const board = r.boards[r.turn];
  const next = board.filter(x => x !== null).length;
  if (next >= r.n || board[slot] !== null) return false;
  board[slot] = next;
  return true;
}

export function boardFull(round, i = round.turn) {
  return round.boards[i].every(x => x !== null);
}

// The players with a board this round, in board order.
export function seatsOf(round) {
  return round.seats || round.boards.map((_, i) => i);
}

export function seatedPlayers(match, round = match.round) {
  return seatsOf(round).map(i => match.players[i]);
}

export function finishRankRound(match) {
  const r = match.round;
  const st = rankStandings(r);
  if (r.done) return { st, unlocked: {} };
  r.done = true;
  const seats = seatsOf(r);
  if (st.winners.length === 1 && seats.length > 1) match.wins[seats[st.winners[0]]]++;
  match.history.push({
    roundNo: r.roundNo, stat: r.stat.label, scope: r.scope.label, target: r.n,
    totals: st.rows.map(x => x.correct), winners: st.winners.map(i => seats[i]),
  });
  // Shape the rows like line rounds so records, streaks and head-to-head work:
  // "off" is how many were out of place, plus a sliver for the tiebreak.
  const rows = st.rows.map(x => ({
    i: x.i, total: x.correct, diff: 0, bust: false,
    off: (r.n - x.correct) + x.spotsOff / 1000, pct: r1((100 * (r.n - x.correct)) / r.n),
  }));
  // Records only count the people who had a board this round.
  const unlocked = recordRound({ ...match, players: seatedPlayers(match, r) }, r, { rows, winners: st.winners });
  return { st, unlocked };
}

// ---------------------------------------------------------------- own phones

const roomKey = match => `${match.room.code}/${match.roundNo}`;

// Called once this phone's board is locked: remembers it, so re-joining the
// room on this phone can't deal a fresh board for the same round.
export function lockRoomBoard(match) {
  const log = store.state.roomLog || (store.state.roomLog = {});
  log[roomKey(match)] = [...match.round.boards[0]];
  const keys = Object.keys(log);
  for (const k of keys.slice(0, Math.max(0, keys.length - 40))) delete log[k];
}

export function myBoardCode(match) {
  return boardCode(match.round, match.round.boards[0]);
}

// Add a friend's locked board from their code. Only once this phone's own
// board is locked, so nobody's board can be seen before you commit to yours.
export function addFriendBoard(match, name, code) {
  const r = match.round;
  if (!boardFull(r, 0)) return { error: 'Lock your own board first.' };
  const clean = String(name || '').trim().slice(0, 14);
  if (!clean) return { error: 'Add your friend’s name.' };
  const board = readBoardCode(r, code);
  if (!board) return { error: 'That code doesn’t fit this round. Check it, and make sure you’re both on the same round.' };
  let idx = match.players.findIndex(p => norm(p.name) === norm(clean));
  if (idx === 0) return { error: 'That’s your name. Use your friend’s.' };
  if (idx < 0) {
    const used = new Set(match.players.map(p => p.color));
    idx = match.players.length;
    match.players.push({ name: clean, color: PLAYER_COLORS.find(c => !used.has(c)) || PLAYER_COLORS[idx % PLAYER_COLORS.length], team: '', remote: true });
    match.wins.push(0);
    match.points.push(0);
  }
  const seats = r.seats || (r.seats = r.boards.map((_, i) => i));
  const at = seats.indexOf(idx);
  if (at >= 0) {
    r.boards[at] = board;
    return { idx, replaced: true };
  }
  seats.push(idx);
  r.boards.push(board);
  return { idx };
}

export function removeFriendBoard(match, idx) {
  const r = match.round;
  const at = seatsOf(r).indexOf(idx);
  if (at <= 0) return;
  r.seats.splice(at, 1);
  r.boards.splice(at, 1);
}

export function seriesOver(match) {
  if (match.mode === 'gauntlet') return match.roundNo >= 5;
  if (match.length <= 1) return true;
  if (match.players.length === 1) return match.roundNo >= match.length;
  const need = Math.ceil(match.length / 2);
  return match.wins.some(w => w >= need) || match.roundNo >= match.length + 3;
}

export function seriesWinners(match) {
  const nums = match.mode === 'gauntlet' ? match.points : match.wins;
  const best = Math.max(...nums);
  return nums.flatMap((n, i) => (n === best ? [i] : []));
}

export function endMatch(match) {
  if (match.finished) return {};
  match.finished = true;
  match.winners = seriesWinners(match);
  const kind = match.mode === 'gauntlet' ? 'gauntlet' : match.length > 1 ? 'series' : 'single';
  return recordMatchEnd(match, match.winners, kind);
}

export function persist() {
  store.save();
}
