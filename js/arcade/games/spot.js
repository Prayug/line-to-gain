// The Blind Spot: one rule, one direction. Everyone answers in secret; the
// answer nearest the edge (or best on the second stat) scores the most.

import { esc, fmt, plural } from '../../util.js';
import { spotFor } from '../questions.js';
import { spotScore, gameResult } from '../logic.js';
import { answerBox, makeClock, clockHTML, paintClock, questionCard, passDevice, scoreboard, wireProfiles } from '../kit.js';
import { questionFor, revealHTML, standingsHTML } from './common.js';

export const SETTINGS = [
  { id: 'rounds', label: 'Rounds', options: [[3, '3'], [4, '4'], [5, '5'], [7, '7']], def: 5 },
  { id: 'seconds', label: 'Answer clock', options: [[0, 'None'], [30, '30s'], [60, '60s'], [90, '90s']], def: 0 },
  { id: 'noDup', label: 'Same answer twice', options: [[false, 'Both score'], [true, 'Both score zero']], def: false, when: (s, P) => P > 1 },
  { id: 'penalty', label: 'Answer that doesn’t qualify', options: [[0, '0 points'], [20, '−20'], [50, '−50']], def: 20 },
];
export const HOW = [
  'Each round has a rule and a goal, like “at least 1,000 rushing yards in a season, closest to 1,000 wins.”',
  'Everyone answers in secret: pass the phone, type a name, lock it in. Nobody sees whether it counts until the reveal.',
  'The best possible answer scores 100. Others score by how close they got, down to 5.',
  'An answer that doesn’t meet the rule loses points. Optional: if two people give the same answer, neither scores.',
  'After each reveal you see the optimal answer and the whole qualifying list.',
];
export const BESTS = [{ key: 'pts', label: 'Best Blind Spot total' }];
export const GAUNTLET = { rounds: 3, seconds: 0 };

export async function render(view) {
  const { D, s, P, players, root } = view;
  const set = view.settings;
  if (!s.data) s.data = { k: 1, qid: null, picks: Array(P).fill(null), locked: Array(P).fill(false), ui: 'intro', scores: Array(P).fill(0), log: [], right: Array(P).fill(0) };
  const d = s.data;
  let q = null;
  let clock = null;
  const off = wireProfiles(root, D);
  view.onCleanup(() => { off(); clock?.stop(); });

  async function load() {
    const { level, filters } = view.filtersFor(d.k);
    const got = await questionFor(view, d.k, rng => spotFor(D, rng, { level, filters, avoid: new Set(d.log.map(l => l.id)), min: Math.max(8, P * 2) }), d.qid);
    q = got.q;
    if (!d.qid || got.changed) {
      d.qid = q.id;
      d.picks = Array(P).fill(null);
      d.locked = Array(P).fill(false);
      d.ui = 'intro';
      view.save();
    }
  }

  const score = () => (P > 1 ? scoreboard(players, d.scores.map((v, i) => ({ main: fmt(v) }))) : `<span class="ac-solo-score">${fmt(d.scores[0])} pts</span>`);
  const frame = body => {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: `Round ${d.k} of ${set.rounds}`, score: score() })}${body}</div>`;
  };
  const card = () => questionCard({ ...q, prompt: q.prompt }, { kicker: `Goal: ${q.goal}`, extra: `<p class="ac-q-sub">Qualifies: <b>${esc(q.rule)}</b>${q.rules.length ? ` · ${esc(q.rules.join(' · '))}` : ''}</p>` });

  function intro() {
    frame(`${card()}
      <div class="ac-locked">${players.map((p, i) => `<span style="--c:${p.color}" class="${d.locked[i] ? 'done' : ''}">${esc(p.name)}</span>`).join('')}</div>
      <div class="ac-actions"><button class="btn" id="go">${P > 1 ? (d.locked.some(Boolean) ? 'Keep answering' : 'Answer in secret') : 'Answer'}</button></div>`);
    root.querySelector('#go').onclick = () => { d.ui = 'answer'; view.save(); nextAnswer(); };
  }

  async function nextAnswer() {
    const i = d.locked.indexOf(false);
    if (i < 0) { reveal(); return; }
    if (P > 1) {
      root.innerHTML = '';
      await passDevice(D, players[i], { sub: 'Answer where nobody else can see' });
      if (view.gone()) return;
    }
    entry(i);
  }

  function entry(i) {
    let chosen = null;
    frame(`${card()}
      <section class="ac-stage" style="--c:${players[i].color}">
        <div class="ac-bidline"><div><small class="kicker">Secret answer</small><p class="ac-big" style="font-size:clamp(36px,6vw,64px);color:var(--c)">${esc(players[i].name)}</p></div>${set.seconds ? clockHTML('sec') : ''}</div>
        <div class="ac-entry" id="entry"></div>
        <div id="pick"></div>
      </section>`);
    const show = () => {
      root.querySelector('#pick').innerHTML = chosen === null ? '' : `<div class="ac-pick" style="--c:${players[i].color}"><p class="who">Your answer</p><p class="nm">${esc(D.players[chosen].name)}</p>
        <div class="ac-actions"><button class="btn" id="lock">Lock it in</button><button class="btn-quiet" id="change">Change</button></div></div>`;
      const lb = root.querySelector('#lock');
      if (lb) lb.onclick = () => lock(i, chosen);
      const cb = root.querySelector('#change');
      if (cb) cb.onclick = () => { chosen = null; show(); box.focus(); };
    };
    const box = answerBox(root.querySelector('#entry'), D, { placeholder: 'Name your player…', onPick: j => { chosen = j; show(); } });
    box.focus();
    if (set.seconds) {
      const el = root.querySelector('.ac-clock');
      clock?.stop();
      if (d.left == null) d.left = set.seconds * 1000;
      clock = makeClock({ seconds: set.seconds, onTick: (l, t) => { d.left = l; paintClock(el, l, t); view.saveSoon(); }, onEnd: () => lock(i, chosen) });
      clock.reset(set.seconds);
      clock.add(-(set.seconds * 1000 - d.left) / 1000);
      clock.start();
    }
  }

  function lock(i, j) {
    clock?.stop();
    d.left = null;
    d.picks[i] = j;
    d.locked[i] = true;
    view.sfx.lock();
    view.save();
    if (d.locked.every(Boolean)) {
      if (P > 1) {
        frame(`${card()}<section class="ac-stage"><h2 class="ac-sub">Everyone’s locked in</h2><p class="ac-q-sub">Put the phone where everyone can see it.</p>
          <div class="ac-actions"><button class="btn" id="rv">Reveal</button></div></section>`);
        root.querySelector('#rv').onclick = () => reveal();
      } else reveal();
      return;
    }
    nextAnswer();
  }

  function reveal() {
    const res = spotScore(q, d.picks, { noDup: set.noDup && P > 1, penalty: set.penalty });
    if (d.ui !== 'reveal') {
      d.ui = 'reveal';
      res.forEach((r, i) => {
        d.scores[i] += r.points;
        if (r.ok && !r.dup) d.right[i]++;
        if (r.best) view.unlock(i, 'deep-cut');
      });
      d.log.push({ id: q.id, prompt: q.prompt, picks: [...d.picks], points: res.map(r => r.points), best: res.map(r => !!r.best) });
      view.save();
      view.sfx.reel();
    }
    const order = players.map((_, i) => i).sort((a, b) => res[a].points - res[b].points);
    const best = q.answers.filter(a => a.obj === q.best);
    const named = new Map(d.picks.map((j, i) => [j, players[i]]).filter(([j]) => j !== null));
    const last = d.k >= set.rounds;
    frame(`${card()}
      <div class="ac-picks">${order.map((i, n) => {
        const r = res[i];
        const j = d.picks[i];
        return `<div class="ac-pick ${r.best ? 'best' : ''} ${r.ok ? '' : 'bad'}" style="--c:${players[i].color}; animation-delay:${n * 0.35}s">
          <p class="who">${esc(players[i].name)}</p>
          ${j === null ? '<p class="nm hidden">No answer</p>' : `<button class="ac-pl nm" data-profile="${j}">${esc(D.players[j].name)}</button>`}
          <p class="val">${r.ok ? `${esc(r.answer.text)} · #${r.answer.rank} of ${q.answers.length}${r.dup ? ' · shared answer' : ''}` : esc(r.why || '')}</p>
          <p class="pts">${r.points > 0 ? '+' : ''}${r.points}${r.best ? ' · optimal' : ''}</p>
        </div>`;
      }).join('')}</div>
      <section class="ac-verdict" style="margin-top:14px"><p class="kicker">Optimal ${plural(best.length, 'answer', 'answers')}</p>
        <h2>${best.map(a => esc(a.name)).join(', ')}</h2><p class="ac-cover">${esc(best[0].text)} · ${esc(q.coverage || '')}</p></section>
      <h3 class="ac-sub">Every qualifying answer, best first (${q.answers.length})</h3>
      ${revealHTML(D, q, named, { limit: 20, extra: a => `<span class="by" style="color:var(--chalk-faint)">${a.points} pts</span>` })}
      <div class="ac-actions"><button class="btn" id="next">${last ? 'Final standings' : 'Next round'}</button></div>`);
    root.querySelector('#next').onclick = () => {
      if (last) { d.ui = 'final'; view.save(); final(); return; }
      d.k++;
      d.qid = null;
      view.save();
      start();
    };
  }

  function final() {
    const rounds = d.log.length || 1;
    const pts = P === 1 ? [d.scores[0] / rounds] : d.scores.map(v => (100 * Math.max(0, v)) / Math.max(1, ...d.scores));
    const result = gameResult(d.scores, pts, { stats: players.map((_, i) => ({ correct: d.right[i], attempts: rounds })), summary: P === 1 ? `${fmt(d.scores[0])} points in ${rounds} rounds` : '' });
    result.share = d.log.map(l => (l.best[0] ? '🎯' : l.points[0] >= 70 ? '🟩' : l.points[0] > 0 ? '🟨' : '🟥')).join('') + ` ${fmt(d.scores[0])}`;
    if (!s.done) players.forEach((_, i) => view.best(i, 'pts', d.scores[i], { label: 'Best Blind Spot total' }));
    view.finish(result);
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: 'Final' })}
      ${standingsHTML(players, d.scores, { fmtScore: v => `${fmt(v)} pts`, sub: i => `${d.log.filter(l => l.best[i]).length} optimal · ${d.right[i]} of ${rounds} qualified` })}
      <ol class="ac-log-list">${d.log.map((l, k) => `<li><b>Round ${k + 1}</b> ${esc(l.prompt)} ${players.map((p, i) => `${esc(p.name)} ${l.picks[i] === null ? '—' : esc(D.players[l.picks[i]].name)} (${l.points[i]})`).join(' · ')}</li>`).join('')}</ol>
      ${view.endActions()}</div>`;
  }

  async function start() {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}"><p class="kicker">Drawing the line…</p></div>`;
    if (d.ui === 'final') { final(); return; }
    await load();
    if (view.gone()) return;
    if (d.ui === 'reveal') reveal();
    else if (d.ui === 'answer') nextAnswer();
    else intro();
  }
  await start();
}
