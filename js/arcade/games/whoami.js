// Who Am I?: clues about one mystery player, vaguest first. Guess early for
// more points; a wrong guess costs points and sits you out until the next clue.

import { esc, fmt, plural } from '../../util.js';
import { headshot } from '../../ui/components.js';
import { whoFor } from '../whoami.js';
import { whoNew, whoGuess, whoNextClue, whoPoints, gameResult } from '../logic.js';
import { answerBox, makeClock, clockHTML, paintClock, scoreboard, wireProfiles } from '../kit.js';
import { questionFor, standingsHTML } from './common.js';

export const SETTINGS = [
  { id: 'rounds', label: 'Mystery players', options: [[3, '3'], [5, '5'], [7, '7'], [10, '10']], def: 5 },
  { id: 'mode', label: 'Guessing', options: [['buzz', 'Buzz in'], ['turns', 'Take turns']], def: 'buzz', when: (s, P) => P > 1 },
  { id: 'penalty', label: 'Wrong guess', options: [[0, 'No penalty'], [50, '−50'], [100, '−100']], def: 50 },
  { id: 'clock', label: 'Next clue', options: [[0, 'When you say'], [20, 'Every 20s'], [30, 'Every 30s']], def: 0 },
];
export const HOW = [
  'One mystery player per round. Clues appear one at a time, from facts many players share down to ones only this player fits.',
  'The first clue is worth 500 points; each new clue lowers the prize. The last clue is the player’s initials.',
  'Buzz in: anyone can tap their name and guess. Take turns: each player guesses or passes in order.',
  'A wrong guess costs the penalty and locks you out until the next clue.',
  'Every clue set is checked against the whole database: together the clues fit exactly one player. Mystery players are from careers that began in 1999 or later, so their records are complete.',
];
export const BESTS = [{ key: 'pts', label: 'Best Who Am I? score' }];
export const GAUNTLET = { rounds: 3, clock: 0 };
export const GAUNTLET_SOLO = { rounds: 3 };

export async function render(view) {
  const { D, s, P, players, root } = view;
  const set = view.settings;
  const mode = P === 1 ? 'solo' : set.mode;
  if (!s.data) s.data = { k: 1, qid: null, st: null, ui: 'play', scores: Array(P).fill(0), log: [], turn: 0, buzz: null, left: null, solvedAt: [] };
  const d = s.data;
  let q = null;
  let clock = null;
  const off = wireProfiles(root, D);
  view.onCleanup(() => { off(); clock?.stop(); });

  async function load() {
    const { level, filters } = view.filtersFor(d.k);
    const got = await questionFor(view, d.k, rng => whoFor(D, rng, { level, filters, avoid: new Set(d.log.map(l => l.id)) }), d.qid);
    q = got.q;
    q.level = level;
    if (!d.qid || got.changed) {
      d.qid = q.id;
      d.st = whoNew({ P, K: q.K, penalty: set.penalty });
      d.ui = 'play';
      d.turn = (d.k - 1) % P;
      d.buzz = null;
      d.left = null;
      d.fb = '';
      view.save();
    }
  }

  const score = () => (P > 1 ? scoreboard(players, d.scores.map((v, i) => ({ main: fmt(v + (d.st && d.ui === 'play' ? d.st.gained[i] : 0)), out: d.st?.locked.includes(i), turn: mode === 'turns' && d.turn === i && d.ui === 'play' })))
    : `<span class="ac-solo-score">${fmt(d.scores[0] + (d.st && d.ui === 'play' ? d.st.gained[0] : 0))} pts</span>`);
  const frame = body => {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: `Player ${d.k} of ${set.rounds}`, score: score() })}${body}</div>`;
  };
  const cluesHTML = (all = false) => `<ol class="ac-clues">${q.clues.map((c, n) => {
    if (n > d.st.clue && !all) return `<li class="ac-clue locked"><span class="n">${n + 1}</span><span>Clue ${n + 1} · ${whoPoints(n, q.K)} pts</span></li>`;
    return `<li class="ac-clue ${n === d.st.clue && !all ? 'now' : ''}"><span class="n">${n + 1}</span><span>${esc(c.text)}${all ? `<small>${esc(c.why)}${c.kind !== 'initials' && c.kind !== 'best' ? ` · ${fmt(c.count)} ${plural(c.count, 'player', 'players')} since 1999 fit this` : ''}</small>` : ''}</span></li>`;
  }).join('')}</ol>`;

  function play() {
    const st = d.st;
    if (st.over) { reveal(); return; }
    const prize = whoPoints(st.clue, q.K);
    const last = st.clue >= q.K - 1;
    let control = '';
    if (mode === 'solo') {
      control = `<div class="ac-entry" id="entry"></div>`;
    } else if (mode === 'turns') {
      control = `<p class="ac-turn" style="--c:${players[d.turn].color}"><b>${esc(players[d.turn].name)}</b>, guess or pass</p><div class="ac-entry" id="entry"></div>`;
    } else if (d.buzz !== null) {
      control = `<p class="ac-turn" style="--c:${players[d.buzz].color}"><b>${esc(players[d.buzz].name)}</b> buzzed in</p><div class="ac-entry" id="entry"></div>`;
    } else {
      control = `<div class="ac-buzz">${players.map((p, i) => `<button style="--c:${p.color}" data-buzz="${i}" ${st.locked.includes(i) ? 'disabled' : ''}>${esc(p.name)}${st.locked.includes(i) ? '<small>Locked out</small>' : '<small>Buzz in</small>'}</button>`).join('')}</div>`;
    }
    frame(`<section class="ac-mystery">
        <div class="ac-who-card"><span class="ac-who-q">?</span><p class="kicker">Mystery player</p><p class="ac-big"><small>Worth</small>${prize}</p>${set.clock ? clockHTML('next') : ''}</div>
        ${cluesHTML()}
      </section>
      <section class="ac-stage">
        ${control}
        <div id="fb" aria-live="polite">${d.fb || ''}</div>
        <div class="ac-actions">
          ${mode === 'turns' ? '<button class="btn-quiet" id="pass">Pass</button>' : ''}
          ${mode === 'buzz' && d.buzz !== null ? '<button class="btn-quiet" id="unbuzz">Never mind</button>' : ''}
          ${mode !== 'turns' && d.buzz === null ? `<button class="btn-ghost" id="next">${last ? 'Give up and reveal' : 'Next clue'}</button>` : ''}
        </div>
      </section>`);
    const entry = root.querySelector('#entry');
    if (entry) answerBox(entry, D, { placeholder: 'Who is it?', onPick: i => guess(i) }).focus();
    root.querySelectorAll('[data-buzz]').forEach(b => { b.onclick = () => { d.buzz = +b.dataset.buzz; view.sfx.tick(); view.save(); play(); }; });
    const nb = root.querySelector('#next');
    if (nb) nb.onclick = () => next();
    const ub = root.querySelector('#unbuzz');
    if (ub) ub.onclick = () => { d.buzz = null; view.save(); play(); };
    const pb = root.querySelector('#pass');
    if (pb) pb.onclick = () => pass();
    startClock();
  }

  function startClock() {
    clock?.stop();
    if (!set.clock || d.buzz !== null) return;
    const el = root.querySelector('.ac-clock');
    if (d.left == null) d.left = set.clock * 1000;
    clock = makeClock({ seconds: set.clock, onTick: (l, t) => { d.left = l; paintClock(el, l, t); view.saveSoon(); }, onEnd: () => next() });
    clock.reset(set.clock);
    clock.add(-(set.clock * 1000 - d.left) / 1000);
    clock.start();
  }

  function next() {
    clock?.stop();
    d.left = null;
    d.fb = '';
    whoNextClue(d.st);
    d.turn = (d.k - 1 + d.st.clue) % P;
    view.sfx.flip();
    view.save();
    play();
  }

  function pass() {
    const st = d.st;
    st.locked.push(d.turn);
    d.fb = `<p class="ac-fb">${esc(players[d.turn].name)} passed.</p>`;
    advanceTurn();
  }

  function advanceTurn() {
    const st = d.st;
    if (st.locked.length >= P) { next(); return; }
    let t = d.turn;
    for (let n = 0; n < P; n++) { t = (t + 1) % P; if (!st.locked.includes(t)) break; }
    d.turn = t;
    view.save();
    play();
  }

  function guess(i) {
    const st = d.st;
    const by = mode === 'solo' ? 0 : mode === 'turns' ? d.turn : d.buzz;
    const clueBefore = st.clue;
    const res = q.check(i);
    const r = whoGuess(st, by, res.ok, i);
    if (r.locked) return;
    d.buzz = null;
    if (r.ok) {
      clock?.stop();
      view.sfx.win();
      if (clueBefore === 0) {
        view.unlock(by, 'first-read');
        if (q.level === 'sicko') view.unlock(by, 'sicko');
      }
      view.save();
      reveal();
      return;
    }
    view.sfx.bust();
    d.fb = `<p class="ac-fb no"><b>${esc(D.players[i].name)}</b> isn’t it.${set.penalty ? ` −${set.penalty} for ${esc(players[by].name)}.` : ''}${P > 1 ? ` ${esc(players[by].name)} sits out this clue.` : ''}</p>`;
    // whoGuess already moved on if everyone is locked out.
    if (st.clue !== clueBefore || st.over) { d.left = null; d.turn = (d.k - 1 + st.clue) % P; view.save(); play(); return; }
    if (mode === 'turns') { advanceTurn(); return; }
    view.save();
    play();
  }

  function reveal() {
    clock?.stop();
    const st = d.st;
    if (d.ui !== 'reveal') {
      d.ui = 'reveal';
      st.over = true;
      st.gained.forEach((g, i) => { d.scores[i] += g; });
      d.log.push({ id: q.id, name: q.name, star: q.star, solved: st.solved, K: q.K });
      view.save();
    }
    const p = D.players[q.star];
    const sv = st.solved;
    const last = d.k >= set.rounds;
    frame(`<section class="ac-verdict ${sv ? 'good' : ''}" style="${sv ? `--c:${players[sv.by].color}` : ''}">
        <p class="kicker">${sv ? `${esc(players[sv.by].name)} got it on clue ${sv.clue + 1} · +${sv.pts}` : 'Nobody got it'}</p>
        <div class="ac-who-reveal">${headshot(p, 160)}<div><h2>${esc(p.name)}</h2><p class="ac-cover">${esc(p.pos)} · ${p.from}${p.to !== p.from ? `–${p.active ? 'now' : p.to}` : ''} · ${p.teams.map(t => esc(D.team(t)?.nick || t)).join(', ')}</p>
          <button class="btn-quiet" data-profile="${p.i}">Full profile</button></div></div>
      </section>
      <h3 class="ac-sub">The clues, and where each comes from</h3>
      ${cluesHTML(true)}
      <div class="ac-actions"><button class="btn" id="go">${last ? 'Final standings' : 'Next mystery player'}</button></div>`);
    root.querySelector('#go').onclick = () => {
      if (last) { d.ui = 'final'; view.save(); final(); return; }
      d.k++;
      d.qid = null;
      view.save();
      start();
    };
  }

  function final() {
    const n = d.log.length || 1;
    const solvedBy = i => d.log.filter(l => l.solved?.by === i);
    const pts = P === 1 ? [Math.max(0, d.scores[0]) / (5 * n)] : d.scores.map(v => (100 * Math.max(0, v)) / Math.max(1, ...d.scores));
    const result = gameResult(d.scores, pts, {
      stats: players.map((_, i) => ({ correct: solvedBy(i).length, attempts: n })),
      summary: P === 1 ? `${solvedBy(0).length} of ${n} identified, ${fmt(d.scores[0])} points` : '',
    });
    result.share = d.log.map(l => (l.solved ? `${l.solved.clue + 1}️⃣` : '❌')).join(' ') + ` · ${fmt(d.scores[0])} pts`;
    if (!s.done) players.forEach((_, i) => view.best(i, 'pts', d.scores[i], { label: 'Best Who Am I? score' }));
    view.finish(result);
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: 'Final' })}
      ${standingsHTML(players, d.scores, { fmtScore: v => `${fmt(v)} pts`, sub: i => `${solvedBy(i).length} identified` })}
      <ol class="ac-log-list">${d.log.map((l, k) => `<li><b>${k + 1}.</b> <button class="ac-pl" data-profile="${l.star}">${esc(l.name)}</button> · ${l.solved ? `${esc(players[l.solved.by].name)} on clue ${l.solved.clue + 1} of ${l.K}` : 'unsolved'}</li>`).join('')}</ol>
      ${view.endActions()}</div>`;
  }

  async function start() {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}"><p class="kicker">Picking a mystery player…</p></div>`;
    if (d.ui === 'final') { final(); return; }
    await load();
    if (view.gone()) return;
    if (d.ui === 'reveal') reveal(); else play();
  }
  await start();
}
