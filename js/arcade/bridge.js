// Line to Gain and Blind Rank are their own screens. Inside a Gauntlet or a
// daily they run as a one-round match tagged with where to report back.

import { store } from '../store.js';
import { newMatch, nextRound } from '../game.js';
import { standings, rankStandings } from '../engine.js';
import { LEVELS } from './catalog.js';
import { arcade } from './session.js';
import { gameResult } from './logic.js';
import { recordGame, recordDaily } from './records.js';
import { shareText } from './dailies.js';

export async function startLegacy(ctx, game, { players, level, seed = null, ref }) {
  const L = {
    ...store.state.lobby,
    players: players.map(p => ({ name: p.name, color: p.color, team: '' })),
    difficulty: LEVELS[level]?.ltg || 'pro', series: 1, rankSize: 5, custom: false,
  };
  const match = newMatch(L, { mode: game === 'rank' ? 'blindrank' : 'classic' });
  match.length = 1;
  match.arcade = ref;
  if (seed !== null) match.seed = seed;
  store.state.match = match;
  await nextRound(ctx.D, match);
  store.save();
  ctx.go('reveal');
}

// The round is over: turn its standings into an arcade result and file it.
export function legacyDone(match) {
  const ref = match.arcade;
  if (!ref || ref.filed) return;
  const r = match.round;
  const P = match.players.length;
  let result;
  if (r.kind === 'rank') {
    const st = rankStandings(r);
    const score = Array(P).fill(0);
    st.rows.forEach(row => { score[r.seats ? r.seats[row.i] : row.i] = row.correct * 1000 - row.spotsOff; });
    const correct = Array(P).fill(0);
    st.rows.forEach(row => { correct[r.seats ? r.seats[row.i] : row.i] = row.correct; });
    result = gameResult(score, correct.map(c => (100 * c) / r.n), {
      stats: correct.map(c => ({ correct: c, attempts: r.n })),
      summary: P === 1 ? `${correct[0]}/${r.n} in the right spot` : '',
    });
    result.share = `${'🟩'.repeat(correct[0])}${'⬜'.repeat(r.n - correct[0])}`;
  } else {
    const st = standings(r, r.scoring);
    const off = st.rows.map(row => (row.bust ? Infinity : row.off));
    const pts = st.rows.map(row => (row.bust ? 0 : Math.max(0, 100 - (100 * row.off) / Math.max(1, r.target) * 2)));
    result = gameResult(off.map(o => (o === Infinity ? 1e12 : o)), pts, { higherBetter: false, summary: P === 1 ? `${Math.round((100 * st.rows[0].off) / Math.max(1, r.target))}% off the line` : '' });
    const pct = Math.round((100 * st.rows[0].off) / Math.max(1, r.target));
    result.share = pct === 0 ? '🎯 Exact' : `${pct}% off the line`;
  }
  ref.filed = true;
  const A = arcade();
  const game = r.kind === 'rank' ? 'rank' : 'line';
  if (ref.gauntlet) {
    const G = A.gauntlet;
    if (G && G.id === ref.gauntlet && G.legs[ref.leg]) G.legs[ref.leg].result = result;
  }
  if (ref.daily) {
    recordDaily(match.players[0].name, ref.daily.type, ref.daily.key, { points: result.points[0], summary: result.summary, share: shareText(ref.daily.type, ref.daily.key, [result.share], '') });
  }
  recordGame(game, match.players, result);
  store.save();
}

export const backLabel = match => (match.arcade?.gauntlet ? 'Gauntlet standings' : 'Daily challenges');
export const backView = match => (match.arcade?.gauntlet ? 'gauntlet' : 'daily');
