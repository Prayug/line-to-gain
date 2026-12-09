// Stat Feud: a hidden leaderboard. Name who's on it; three strikes and the
// board closes (or, in control mode, the next player can steal the bank).

import { esc, fmt, plural } from '../../util.js';
import { boardFor } from '../questions.js';
import { feudNew, feudGuess, feudSteal, feudTimeUp, feudValue, feudMax, gameResult } from '../logic.js';
import { answerBox, makeClock, clockHTML, paintClock, questionCard, strikesHTML, scoreboard, wireProfiles } from '../kit.js';
import { questionFor, feedbackHTML, standingsHTML } from './common.js';

export const SETTINGS = [
  { id: 'size', label: 'Board', options: [[5, 'Top 5'], [10, 'Top 10'], [15, 'Top 15'], [20, 'Top 20']], def: 10 },
  { id: 'rounds', label: 'Boards', options: [[1, '1'], [2, '2'], [3, '3'], [5, '5']], def: 3 },
  { id: 'style', label: 'Play', options: [['turns', 'Take turns'], ['control', 'Control and steal']], def: 'turns', when: (s, P) => P > 1 },
  { id: 'scoring', label: 'Scoring', options: [['rank', 'Top spots worth most'], ['flat', 'Every spot equal'], ['reverse', 'Deep cuts worth most']], def: 'rank' },
  { id: 'clock', label: 'Clock', options: [[0, 'None'], [15, '15s a guess'], [30, '30s a guess'], [-90, '90s a board'], [-150, '2:30 a board']], def: 0 },
];
export const HOW = [
  'A leaderboard is hidden behind the board. Name anyone on it to flip their spot.',
  'Each spot is worth points: by default the higher the rank, the more it pays.',
  'Wrong guesses are strikes. Three strikes and the board closes.',
  'Take turns: everyone guesses in order and keeps what they flip. Control and steal: one player runs the board and banks points; after three strikes the next player gets one guess to steal the whole bank.',
  'Ties at the cut are all on the board, so a top 10 can have 11 spots.',
];
export const BESTS = [{ key: 'pts', label: 'Best Feud score' }];
export const GAUNTLET = { rounds: 1, size: 10, style: 'turns', clock: 0 };

export async function render(view) {
  const { D, s, P, players, root } = view;
  const set = view.settings;
  const style = P === 1 ? 'solo' : set.style;
  if (!s.data) s.data = { k: 1, qid: null, st: null, ui: 'intro', scores: Array(P).fill(0), max: 0, log: [], right: Array(P).fill(0), wrong: Array(P).fill(0), left: null };
  const d = s.data;
  let q = null;
  let clock = null;
  const off = wireProfiles(root, D);
  view.onCleanup(() => { off(); clock?.stop(); });

  async function loadBoard() {
    const { level, filters } = view.filtersFor(d.k);
    const got = await questionFor(view, d.k, rng => boardFor(D, rng, { level, filters, n: set.size, avoid: new Set(d.log.map(l => l.id)) }), d.qid);
    q = got.q;
    if (!d.qid || got.changed) {
      d.qid = q.id;
      d.st = feudNew({ P, first: (d.k - 1) % P, style, steal: true });
      d.ui = 'intro';
      d.left = set.clock < 0 ? -set.clock * 1000 : null;
      view.save();
    }
  }

  const score = () => (P > 1 ? scoreboard(players, d.scores.map((v, i) => ({ main: fmt(v + (d.ui === 'play' || d.ui === 'steal' ? d.st.gained[i] : 0)), turn: d.st && d.st.turn === i && d.ui !== 'done' }))) : `<span class="ac-solo-score">${fmt(d.scores[0] + (d.st && d.ui !== 'done' ? d.st.gained[0] : 0))} pts</span>`);
  const frame = body => {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: `Board ${d.k} of ${set.rounds}`, score: score() })}${body}</div>`;
  };

  const slotHTML = (a, open, missed) => {
    const by = d.st.by[a.i];
    const pts = feudValue(a.rank, q.n, set.scoring);
    if (!open && !missed) return `<div class="ac-slot hidden"><span class="rk">${a.rank}</span><span class="nm">&nbsp;</span><span class="val">${pts}</span></div>`;
    const fresh = open && d.st.found[d.st.found.length - 1] === a.i && d.ui === 'play';
    return `<div class="ac-slot ${open ? 'open' : 'missed'} ${fresh ? 'fresh' : ''}" style="${by !== undefined ? `--c:${players[by].color}` : ''}"><span class="rk">${a.rank}</span>
      <button class="ac-pl nm" data-profile="${a.i}">${esc(a.name)}</button><span class="val">${esc(a.text)}<small>${open ? `${pts} pts${by !== undefined && P > 1 ? ` · ${esc(players[by].name)}` : ''}` : `${pts} pts`}</small></span></div>`;
  };
  const boardHTML = (showAll = false) => `<div class="ac-board">${q.answers.map(a => slotHTML(a, d.st.found.includes(a.i), showAll && !d.st.found.includes(a.i))).join('')}</div>`;

  function intro() {
    frame(`${questionCard(q, { kicker: q.title })}
      <p class="ac-q-sub">${q.answers.length} spots${q.answers.length > q.n ? ` (a tie at the cut)` : ''} · ${set.scoring === 'rank' ? 'higher spots pay more' : set.scoring === 'flat' ? 'every spot pays 50' : 'deeper spots pay more'} · 3 strikes${style === 'control' ? ` · ${esc(players[d.st.control].name)} has control` : ''}</p>
      ${boardHTML()}
      <div class="ac-actions"><button class="btn" id="go">Start the board</button></div>`);
    root.querySelector('#go').onclick = () => { d.ui = 'play'; view.save(); play(); };
  }

  function play() {
    const st = d.st;
    if (st.phase === 'done') { boardDone(); return; }
    const who = st.turn;
    const stealing = st.phase === 'steal';
    frame(`${questionCard(q, { kicker: q.title })}
      <section class="ac-stage" style="--c:${players[who].color}">
        <div class="ac-bidline">
          <div><small class="kicker">${stealing ? `Steal for ${fmt(st.bank)}` : P > 1 ? 'Guessing' : 'Your board'}</small><p class="ac-big" style="font-size:clamp(36px,6vw,64px);color:var(--c)">${esc(players[who].name)}</p></div>
          ${style === 'control' && !stealing ? `<p class="ac-big"><small>Bank</small>${fmt(st.bank)}</p>` : ''}
          ${set.clock ? clockHTML(set.clock < 0 ? 'board' : 'sec') : ''}
        </div>
        <div class="ac-entry" id="entry"></div>
        <div id="fb" aria-live="polite">${d.fb || ''}</div>
        <p class="ac-strk">Strikes ${strikesHTML(st.misses, 3)} ${stealing ? '<span>One guess to steal it all</span>' : ''}<button class="btn-quiet" id="pass">${stealing ? 'No guess' : 'End the board'}</button></p>
      </section>
      ${boardHTML()}`);
    answerBox(root.querySelector('#entry'), D, { placeholder: 'Name a player on the board…', onPick: i => guess(i) }).focus();
    root.querySelector('#pass').onclick = () => {
      clock?.stop();
      if (stealing) feudSteal(st, q, -1, { ok: false }, set.scoring); else feudTimeUp(st);
      view.save();
      boardDone();
    };
    startClock();
  }

  function startClock() {
    clock?.stop();
    if (!set.clock) return;
    const el = root.querySelector('.ac-clock');
    const perBoard = set.clock < 0;
    const secs = Math.abs(set.clock);
    clock = makeClock({
      seconds: secs,
      onTick: (l, t) => { paintClock(el, l, t); d.left = l; view.saveSoon(); },
      onEnd: () => {
        if (perBoard) { feudTimeUp(d.st); view.save(); boardDone(); return; }
        // A guess clock running out is a strike (or a failed steal).
        if (d.st.phase === 'steal') { feudSteal(d.st, q, -1, { ok: false }, set.scoring); d.fb = `<p class="ac-fb no">No steal in time. ${esc(players[d.st.control].name)} keeps the bank.</p>`; view.save(); boardDone(); return; }
        miss(null, { ok: false, why: 'Out of time' });
      },
    });
    clock.reset(secs);
    // Resume where the clock was (a reload doesn't reset it).
    if (d.left !== null) clock.add(-(secs * 1000 - d.left) / 1000);
    clock.start();
  }

  function guess(i) {
    const st = d.st;
    if (set.clock > 0) d.left = null;
    const res = st.found.includes(i) ? { ok: false, dup: true } : q.check(i);
    if (st.phase === 'steal') {
      if (res.unknown) { root.querySelector('#fb').innerHTML = feedbackHTML(D, i, res); return; }
      clock?.stop();
      const r = feudSteal(st, q, i, res, set.scoring);
      d.fb = r.ok ? `<p class="ac-fb ok"><b>${esc(players[st.stealer].name)}</b> steals it with ${esc(D.players[i].name)}!</p>` : `${feedbackHTML(D, i, res.ok ? { ok: false, why: 'Already on the board' } : res)}<p class="ac-fb no">${esc(players[st.control].name)} keeps the bank.</p>`;
      if (r.ok) { view.sfx.win(); d.right[st.stealer]++; } else { view.sfx.bust(); d.wrong[st.stealer]++; }
      view.save();
      boardDone();
      return;
    }
    const by = st.turn;
    const r = feudGuess(st, q, i, res, set.scoring);
    if (r.unknown || r.dup) { root.querySelector('#fb').innerHTML = feedbackHTML(D, i, res); return; }
    if (r.ok) {
      d.right[by]++;
      d.fb = `<p class="ac-fb ok"><b>${esc(D.players[i].name)}</b> is number ${q.answers.find(a => a.i === i).rank} · +${r.pts}</p>`;
      view.sfx.flip();
      view.save();
      if (st.phase === 'done') { clock?.stop(); view.later(boardDone, 700); return; }
      if (set.clock > 0 || style === 'turns') play(); else refresh();
      return;
    }
    afterMiss(by, i, res, r);
  }

  // A guess clock running out: a strike for whoever was guessing.
  function miss(i, res) {
    const by = d.st.turn;
    d.left = null;
    const r = feudGuess(d.st, q, -1, { ok: false, why: res.why }, set.scoring);
    afterMiss(by, i, res, r);
  }

  function afterMiss(by, i, res, r) {
    const st = d.st;
    d.wrong[by]++;
    d.fb = i === null ? `<p class="ac-fb no"><b>${esc(players[by].name)}</b> ran out of time. Strike.</p>` : feedbackHTML(D, i, res);
    view.sfx.bust();
    view.save();
    if (st.phase === 'done') { clock?.stop(); view.later(boardDone, 700); return; }
    if (r.out && st.phase === 'steal') { view.later(play, 500); return; }
    play();
  }

  // Same player keeps going: update in place so the box keeps focus and the board animates.
  function refresh() {
    root.querySelector('.ac-board').outerHTML = boardHTML();
    root.querySelector('#fb').innerHTML = d.fb;
    const sb = root.querySelector('.ac-bar-score');
    if (sb) sb.innerHTML = score();
    const bank = root.querySelectorAll('.ac-bidline .ac-big')[1];
    if (bank) bank.innerHTML = `<small>Bank</small>${fmt(d.st.bank)}`;
  }

  function boardDone() {
    clock?.stop();
    const st = d.st;
    if (st.phase !== 'done') feudTimeUp(st);
    if (d.ui !== 'done') {
      d.ui = 'done';
      st.gained.forEach((g, i) => { d.scores[i] += g; });
      const max = feudMax(q, set.scoring);
      d.max += max;
      d.log.push({ id: q.id, title: q.title, found: st.found.length, n: q.answers.length, strikes: st.misses, gained: [...st.gained], max });
      if (st.found.length === q.answers.length && st.misses === 0) {
        if (P === 1) view.unlock(0, 'perfect-board');
        else if (style === 'control') view.unlock(st.control, 'perfect-board');
      }
      view.save();
    }
    const cleared = st.found.length === q.answers.length;
    const last = d.k >= set.rounds;
    frame(`<section class="ac-verdict ${cleared ? 'good' : ''}">
        <p class="kicker">${esc(q.title)}</p>
        <h2>${cleared ? 'Board cleared' : `${st.found.length} of ${q.answers.length} found`}</h2>
        <p class="ac-cover">${esc(q.coverage || '')}${q.rules.length ? ` · ${esc(q.rules.join(' · '))}` : ''}</p>
        ${d.fb || ''}
        <div class="ac-kpis">${players.map((p, i) => `<span style="color:${p.color}"><b>+${fmt(st.gained[i])}</b>${esc(p.name)}</span>`).join('')}</div>
      </section>
      ${boardHTML(true)}
      <div class="ac-actions"><button class="btn" id="next">${last ? 'Final standings' : 'Next board'}</button></div>`);
    d.fb = '';
    root.querySelector('#next').onclick = () => {
      if (last) { d.ui = 'final'; view.save(); final(); return; }
      d.k++;
      d.qid = null;
      view.save();
      start();
    };
  }

  function final() {
    const pts = P === 1 ? [(100 * d.scores[0]) / Math.max(1, d.max)] : d.scores.map(v => (100 * v) / Math.max(1, ...d.scores));
    const result = gameResult(d.scores, pts, {
      stats: players.map((_, i) => ({ correct: d.right[i], attempts: d.right[i] + d.wrong[i] })),
      summary: P === 1 ? `${fmt(d.scores[0])} of ${fmt(d.max)} points` : `${d.log.length} ${plural(d.log.length, 'board', 'boards')}`,
    });
    result.share = d.log.map(l => `${'🟧'.repeat(l.found)}${'⬛'.repeat(l.n - l.found)} ${'❌'.repeat(l.strikes)}`).join('\n');
    if (!s.done) players.forEach((_, i) => view.best(i, 'pts', d.scores[i], { label: 'Best Stat Feud score' }));
    view.finish(result);
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: 'Final' })}
      ${standingsHTML(players, d.scores, { fmtScore: v => `${fmt(v)} pts`, sub: i => `${d.right[i]} found · ${d.wrong[i]} strikes` })}
      <ol class="ac-log-list">${d.log.map((l, k) => `<li><b>Board ${k + 1}</b> ${esc(l.title)}: ${l.found}/${l.n} found</li>`).join('')}</ol>
      ${view.endActions()}</div>`;
  }

  async function start() {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}"><p class="kicker">Building the board…</p></div>`;
    if (d.ui === 'final') { final(); return; }
    await loadBoard();
    if (view.gone()) return;
    if (d.ui === 'intro') intro();
    else if (d.ui === 'play') play();
    else boardDone();
  }
  await start();
}
