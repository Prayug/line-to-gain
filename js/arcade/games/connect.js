// The Connection: name a player who links the anchors. Everyone answers in
// secret; rarer links score more.

import { esc, fmt, plural } from '../../util.js';
import { connectFor } from '../connect.js';
import { gameResult } from '../logic.js';
import { answerBox, makeClock, clockHTML, paintClock, passDevice, scoreboard, wireProfiles } from '../kit.js';
import { questionFor, revealHTML, standingsHTML } from './common.js';

export const SETTINGS = [
  { id: 'rounds', label: 'Rounds', options: [[3, '3'], [4, '4'], [5, '5'], [7, '7']], def: 5 },
  { id: 'anchors', label: 'Anchors', options: [[2, 'Two'], [3, 'Three']], def: 2 },
  { id: 'answers', label: 'Answers each', options: [[1, '1'], [2, '2'], [3, '3']], def: 1 },
  { id: 'seconds', label: 'Answer clock', options: [[0, 'None'], [30, '30s'], [60, '60s'], [90, '90s']], def: 0 },
];
export const HOW = [
  'Two or three anchors: players, franchises, a college or a draft class.',
  'Name a player who links them all: played in a game with both, caught touchdowns from both quarterbacks, was on every franchise’s roster, and so on.',
  'Everyone answers in secret. Each valid link scores by rarity: the best-known answer 30, the least-known 100.',
  'The reveal shows the evidence for each link and every valid answer.',
];
export const BESTS = [{ key: 'pts', label: 'Best Connection total' }];
export const GAUNTLET = { rounds: 3, anchors: 2, answers: 1, seconds: 0 };

export async function render(view) {
  const { D, s, P, players, root } = view;
  const set = view.settings;
  if (!s.data) s.data = { k: 1, qid: null, picks: players.map(() => []), locked: Array(P).fill(false), ui: 'intro', scores: Array(P).fill(0), log: [], left: null };
  const d = s.data;
  let q = null;
  let clock = null;
  const off = wireProfiles(root, D);
  view.onCleanup(() => { off(); clock?.stop(); });

  async function load() {
    const { level, filters } = view.filtersFor(d.k);
    const got = await questionFor(view, d.k, rng => connectFor(D, rng, { level, filters, anchors: set.anchors, avoid: new Set(d.log.map(l => l.id)) }), d.qid);
    q = got.q;
    if (!d.qid || got.changed) {
      d.qid = q.id;
      d.picks = players.map(() => []);
      d.locked = Array(P).fill(false);
      d.ui = 'intro';
      d.left = null;
      view.save();
    }
  }

  const score = () => (P > 1 ? scoreboard(players, d.scores.map(v => ({ main: fmt(v) }))) : `<span class="ac-solo-score">${fmt(d.scores[0])} pts</span>`);
  const frame = body => {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: `Round ${d.k} of ${set.rounds}`, score: score() })}${body}</div>`;
  };

  // Anchors around a center node; the reveal lights the edges.
  function net(center = '?', lit = false) {
    const A = q.anchors;
    const pos = A.length === 2 ? [[95, 110], [505, 110]] : [[95, 55], [505, 55], [300, 205]];
    const c = A.length === 2 ? [300, 110] : [300, 100];
    const label = a => (a.kind === 'player' ? a.label : a.label);
    const sub = a => ({ player: 'Player', team: 'Franchise', college: 'College', draft: 'Draft class' }[a.kind]);
    return `<svg class="ac-net" viewBox="0 0 600 ${A.length === 2 ? 220 : 250}" role="img" aria-label="${esc(A.map(label).join(', '))}">
      ${A.map((a, k) => `<line class="edge ${lit ? 'on' : ''}" x1="${c[0]}" y1="${c[1]}" x2="${pos[k][0]}" y2="${pos[k][1]}" style="animation-delay:${k * 0.2}s"/>`).join('')}
      ${A.map((a, k) => `<g class="node" transform="translate(${pos[k][0]} ${pos[k][1]})"><rect x="-92" y="-30" width="184" height="60" rx="4"/>
        <text class="lbl" y="-6">${esc(label(a).length > 22 ? `${label(a).slice(0, 21)}…` : label(a))}</text><text class="sub" y="16">${esc(sub(a))}</text></g>`).join('')}
      <g class="node mid" transform="translate(${c[0]} ${c[1]})"><circle r="${lit ? 54 : 34}"/><text class="lbl" y="${lit ? 2 : 10}">${esc(center.length > 16 ? `${center.slice(0, 15)}…` : center)}</text></g>
    </svg>`;
  }
  const card = () => `<section class="ac-q"><p class="kicker">${esc(q.badge)} · ${q.answers.length} valid ${plural(q.answers.length, 'answer', 'answers')}</p><h2>${esc(q.prompt)}</h2>
    ${net()}<p class="ac-cover">${esc(q.coverage)}</p></section>`;

  function intro() {
    frame(`${card()}
      ${P > 1 ? `<div class="ac-locked">${players.map((p, i) => `<span style="--c:${p.color}" class="${d.locked[i] ? 'done' : ''}">${esc(p.name)}</span>`).join('')}</div>` : ''}
      <div class="ac-actions"><button class="btn" id="go">${P > 1 ? 'Answer in secret' : 'Answer'}</button></div>`);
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
    const mine = d.picks[i];
    const paint = () => {
      const pk = root.querySelector('#mine');
      pk.innerHTML = `${mine.map((j, n) => `<span class="ac-chip on">${esc(D.players[j].name)} <button class="ac-x-btn" data-drop="${n}" aria-label="Remove ${esc(D.players[j].name)}">×</button></span>`).join('')}
        <p class="ac-note">${mine.length} of ${set.answers} · nobody sees whether they count until the reveal</p>`;
      pk.querySelectorAll('[data-drop]').forEach(b => { b.onclick = () => { mine.splice(+b.dataset.drop, 1); view.save(); paint(); }; });
      root.querySelector('#lock').disabled = !mine.length;
    };
    frame(`${card()}
      <section class="ac-stage" style="--c:${players[i].color}">
        <div class="ac-bidline"><div><small class="kicker">Secret ${plural(set.answers, 'answer', 'answers')}</small><p class="ac-big" style="font-size:clamp(34px,6vw,60px);color:var(--c)">${esc(players[i].name)}</p></div>${set.seconds ? clockHTML('sec') : ''}</div>
        <div class="ac-entry" id="entry"></div>
        <div id="mine" class="ac-chips"></div>
        <div class="ac-actions"><button class="btn" id="lock">Lock in</button></div>
      </section>`);
    const box = answerBox(root.querySelector('#entry'), D, {
      placeholder: 'Name the link…',
      onPick: j => {
        if (mine.includes(j)) return;
        if (mine.length >= set.answers) mine.pop();
        mine.push(j);
        view.save();
        paint();
        box.clear();
        box.focus();
      },
    });
    box.focus();
    paint();
    root.querySelector('#lock').onclick = () => lock(i);
    if (set.seconds) {
      const el = root.querySelector('.ac-clock');
      if (d.left == null) d.left = set.seconds * 1000;
      clock?.stop();
      clock = makeClock({ seconds: set.seconds, onTick: (l, t) => { d.left = l; paintClock(el, l, t); view.saveSoon(); }, onEnd: () => lock(i) });
      clock.reset(set.seconds);
      clock.add(-(set.seconds * 1000 - d.left) / 1000);
      clock.start();
    }
  }

  function lock(i) {
    clock?.stop();
    d.left = null;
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
    const res = d.picks.map(list => list.map(j => ({ j, r: q.check(j) })));
    const gained = res.map(list => list.reduce((s, x) => s + (x.r.ok ? x.r.answer.points : 0), 0));
    if (d.ui !== 'reveal') {
      d.ui = 'reveal';
      gained.forEach((g, i) => { d.scores[i] += g; });
      res.forEach((list, i) => { if (list.some(x => x.j === q.rarest && x.r.ok)) view.unlock(i, 'connector'); });
      d.log.push({ id: q.id, prompt: q.prompt, picks: d.picks.map(l => [...l]), gained, valid: res.map(l => l.filter(x => x.r.ok).length) });
      view.save();
      view.sfx.reel();
    }
    const best = q.answers[q.answers.length - 1];
    const named = new Map(d.picks.flatMap((l, i) => l.map(j => [j, players[i]])));
    const last = d.k >= set.rounds;
    frame(`<section class="ac-q"><p class="kicker">${esc(q.badge)}</p><h2>${esc(q.prompt)}</h2>${net(best.name, true)}<p class="ac-cover">Rarest link: <b>${esc(best.name)}</b> · ${esc(best.evidence.join(' · '))}</p></section>
      <div class="ac-picks">${players.map((p, i) => `<div class="ac-pick ${gained[i] ? '' : 'bad'}" style="--c:${p.color}; animation-delay:${i * 0.3}s">
          <p class="who">${esc(p.name)}</p>
          ${res[i].length ? res[i].map(({ j, r }) => `<div class="ac-evidence ${r.ok ? 'ok' : 'no'}"><button class="ac-pl nm" data-profile="${j}">${esc(D.players[j].name)}</button>
            <small>${r.ok ? `${esc(r.answer.evidence.join(' · '))} · <b>+${r.answer.points}</b>` : esc(r.why)}</small></div>`).join('') : '<p class="nm hidden">No answer</p>'}
          <p class="pts">+${gained[i]}</p></div>`).join('')}</div>
      <h3 class="ac-sub">Every valid link, best-known first (${q.answers.length})</h3>
      ${revealHTML(D, { answers: q.answers.map(a => ({ ...a, text: `${a.points} pts` })), unranked: true }, named, { limit: 24 })}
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
    const n = d.log.length || 1;
    const pts = P === 1 ? [Math.min(100, d.scores[0] / (n * set.answers))] : d.scores.map(v => (100 * v) / Math.max(1, ...d.scores));
    const result = gameResult(d.scores, pts, {
      stats: players.map((_, i) => ({ correct: d.log.reduce((s, l) => s + l.valid[i], 0), attempts: d.log.reduce((s, l) => s + Math.max(1, l.picks[i].length), 0) })),
      summary: P === 1 ? `${fmt(d.scores[0])} points in ${n} rounds` : '',
    });
    result.share = d.log.map(l => (l.gained[0] >= 80 ? '🟪' : l.gained[0] > 0 ? '🟦' : '⬜')).join('') + ` ${fmt(d.scores[0])}`;
    if (!s.done) players.forEach((_, i) => view.best(i, 'pts', d.scores[i], { label: 'Best Connection total' }));
    view.finish(result);
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: 'Final' })}
      ${standingsHTML(players, d.scores, { fmtScore: v => `${fmt(v)} pts`, sub: i => `${d.log.reduce((s, l) => s + l.valid[i], 0)} valid links` })}
      <ol class="ac-log-list">${d.log.map((l, k) => `<li><b>Round ${k + 1}</b> ${esc(l.prompt)}: ${players.map((p, i) => `${esc(p.name)} +${l.gained[i]}`).join(' · ')}</li>`).join('')}</ol>
      ${view.endActions()}</div>`;
  }

  async function start() {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}"><p class="kicker">Finding a connection…</p></div>`;
    if (d.ui === 'final') { final(); return; }
    await load();
    if (view.gone()) return;
    if (d.ui === 'reveal') reveal();
    else if (d.ui === 'answer') nextAnswer();
    else intro();
  }
  await start();
}
