// Last Man Standing: take turns naming answers. Run out of time, strike out
// or give up and you lose a life. Last one with a life left wins.

import { esc } from '../../util.js';
import { listQuestionFor } from '../questions.js';
import { lmsNew, lmsAnswer, lmsTimeout, lmsGiveUp, lmsNewCategory, lmsSeconds, lmsAliveCount, lmsResult, gameResult } from '../logic.js';
import { answerBox, makeClock, clockHTML, paintClock, questionCard, strikesHTML, scoreboard, wireProfiles } from '../kit.js';
import { questionFor, feedbackHTML, revealHTML, standingsHTML } from './common.js';

export const SETTINGS = [
  { id: 'lives', label: 'Lives', options: [[1, 'Sudden death'], [2, '2'], [3, '3']], def: 3 },
  { id: 'strikes', label: 'Wrong answers per turn', help: 'Hit it and you lose a life', options: [[1, '1'], [2, '2'], [3, '3']], def: 2 },
  { id: 'seconds', label: 'Turn clock', options: [[8, '8s'], [12, '12s'], [15, '15s'], [20, '20s'], [30, '30s']], def: 15 },
  { id: 'shrink', label: 'Clock', options: [[true, 'Shrinks each lap'], [false, 'Stays the same']], def: true },
  { id: 'swap', label: 'After a knockout', options: [[false, 'Same category'], [true, 'New category']], def: false, when: (s, P) => P > 2 },
  { id: 'teams', label: 'Teams', options: [[false, 'Everyone for themselves'], [true, 'Two teams']], def: false, when: (s, P) => P >= 4 },
];
export const HOW = [
  'One category with a long list of answers. Take turns naming one each.',
  'Repeats and wrong answers are strikes. Too many in one turn, run out of time, or give up: you lose a life.',
  'The clock can shrink every lap. Lose every life and you’re out.',
  'Last one standing wins. Solo: see how many you can name before your lives run out.',
  'Team mode splits players into two sides that alternate; teammates take turns answering.',
];
export const BESTS = [{ key: 'named', label: 'Most named in one game' }];
export const soloNote = 'Solo: one list, your lives, see how deep you can go.';
export const GAUNTLET = { lives: 2, swap: false, teams: false };

const SIZE = { casual: [40, 500], pro: [35, 500], expert: [30, 400], sicko: [25, 300] };

export async function render(view) {
  const { D, s, root } = view;
  const set = view.settings;
  const players = view.players;
  // Team mode: two sides, alternating. Each side answers in turn order.
  const teamMode = set.teams && players.length >= 4;
  const sides = teamMode
    ? [0, 1].map(t => {
      const members = players.filter((_, i) => i % 2 === t);
      return { name: `Team ${members[0].name}`, color: members[0].color, members };
    })
    : players;
  const P = sides.length;
  if (!s.data) s.data = { k: 1, qid: null, st: lmsNew({ P, lives: set.lives, strikes: set.strikes }), ui: 'intro', cats: [], spoke: Array(P).fill(0) };
  const d = s.data;
  let q = null;
  let clock = null;
  let box = null;
  const off = wireProfiles(root, D);
  view.onCleanup(() => { off(); clock?.stop(); });

  async function loadCat() {
    const { level, filters } = view.filtersFor(d.k);
    const size = [...SIZE[level]];
    size[0] = Math.max(size[0], P * 8);
    const got = await questionFor(view, d.k, rng => listQuestionFor(D, rng, { level, filters, size, avoid: new Set(d.cats.map(c => c.id)) }), d.qid);
    q = got.q;
    if (!d.qid || got.changed) {
      d.qid = q.id;
      if (got.changed) lmsNewCategory(d.st);
      d.ui = 'intro';
      view.save();
    }
  }

  const speaker = i => (teamMode ? sides[i].members[d.spoke[i] % sides[i].members.length] : sides[i]);
  const board = () => (P > 1
    ? scoreboard(sides, sides.map((_, i) => ({ main: strikesHTML(d.st.maxLives - d.st.lives[i], d.st.maxLives, { lives: true }), sub: `${d.st.answers[i]} named`, turn: d.st.turn === i && !d.st.over, out: !d.st.alive[i] })))
    : `<span class="ac-solo-score">${d.st.answers[0]} named</span> ${strikesHTML(d.st.maxLives - d.st.lives[0], d.st.maxLives, { lives: true })}`);
  const frame = body => {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">
      ${view.head({ round: `Category ${d.k}${P > 1 ? ` · ${lmsAliveCount(d.st)} left` : ''}`, score: board() })}${body}</div>`;
  };
  const histHTML = () => {
    // Mark OUT only on the life that ended a player's run.
    const lost = Array(P).fill(0);
    const rows = d.st.history.map(h => {
      const who = sides[h.by];
      if (h.life) {
        lost[h.by]++;
        const out = lost[h.by] >= d.st.maxLives;
        return `<li class="bad" style="--c:${who.color}"><span class="who">${esc(who.name)}</span><span>${h.why === 'time' ? 'Ran out of time' : h.why === 'gave up' ? 'Gave up' : 'Struck out'} · lost a life</span><span class="v">${out ? 'OUT' : ''}</span></li>`;
      }
      const a = h.ok ? q.answers.find(x => x.i === h.i) : null;
      return `<li class="${h.ok ? '' : 'bad'}" style="--c:${who.color}"><span class="who">${esc(who.name)}</span><button class="ac-pl" data-profile="${h.i}">${esc(D.players[h.i].name)}</button><span class="v">${h.ok ? esc(a?.text || '') : h.dup ? 'repeat' : '✗'}</span></li>`;
    });
    return `<ol class="ac-hist">${rows.reverse().slice(0, 40).join('')}</ol>`;
  };

  function intro() {
    const st = d.st;
    frame(`${questionCard(q, { kicker: `${q.answers.length} answers on the list`, extra: `<p class="ac-q-sub">${P > 1 ? `<b>${esc(sides[st.turn].name)}</b> goes first.` : 'Name one at a time before the clock runs out.'} ${set.lives === 1 ? 'Sudden death.' : `${set.lives} lives each.`}</p>` })}
      <div class="ac-actions"><button class="btn" id="go">Start</button></div>`);
    root.querySelector('#go').onclick = () => { d.ui = 'turn'; view.save(); turn(); };
  }

  function turn() {
    const st = d.st;
    if (st.over) { end(); return; }
    const who = sides[st.turn];
    const sp = speaker(st.turn);
    const secs = lmsSeconds(st, set.seconds, set.shrink, Math.min(5, set.seconds));
    frame(`${questionCard(q, { kicker: `${st.used.length} of ${q.answers.length} named` })}
      <section class="ac-stage" style="--c:${who.color}">
        <div class="ac-bidline">
          <div><small class="kicker">${P > 1 ? 'On the clock' : 'Your turn'}</small><p class="ac-big" style="font-size:clamp(40px,7vw,72px);color:var(--c)">${esc(teamMode ? `${sp.name}` : who.name)}</p>${teamMode ? `<small class="kicker">${esc(who.name)}</small>` : ''}</div>
          ${clockHTML('sec')}
        </div>
        <div class="ac-entry" id="entry"></div>
        <div id="fb" aria-live="polite">${d.lastFb || ''}</div>
        <p class="ac-strk">Strikes this turn ${strikesHTML(st.misses, set.strikes)} <button class="btn-quiet" id="give">Give up</button></p>
      </section>
      ${histHTML()}`);
    box = answerBox(root.querySelector('#entry'), D, { placeholder: 'Name a player…', onPick: i => answer(i) });
    box.focus();
    const el = root.querySelector('.ac-clock');
    clock?.stop();
    if (d.left == null) d.left = secs * 1000;
    clock = makeClock({ seconds: secs, onTick: (l, t) => { d.left = l; paintClock(el, l, t); view.saveSoon(); }, onEnd: () => lose('time') });
    clock.reset(secs);
    clock.add(-(secs * 1000 - d.left) / 1000);
    clock.start();
    root.querySelector('#give').onclick = () => lose('gave up');
  }

  function answer(i) {
    const st = d.st;
    const used = st.used.includes(i);
    const res = used ? { ok: false, dup: true } : q.check(i);
    const by = st.turn;
    const r = lmsAnswer(st, i, res, q.answers.length);
    d.lastFb = feedbackHTML(D, i, res);
    if (r.unknown) { root.querySelector('#fb').innerHTML = d.lastFb; view.save(); return; }
    if (r.ok) {
      view.sfx.lock();
      if (teamMode) d.spoke[by]++;
      clock.stop();
      d.left = null;
      view.save();
      after(by);
      return;
    }
    view.sfx.bust();
    if (r.lost) { clock.stop(); d.left = null; view.save(); after(by, true); return; }
    root.querySelector('#fb').innerHTML = d.lastFb;
    const sk = root.querySelector('.ac-strk .ac-strikes');
    if (sk) sk.outerHTML = strikesHTML(st.misses, set.strikes);
    view.save();
  }

  function lose(why) {
    clock?.stop();
    d.left = null;
    const by = d.st.turn;
    if (why === 'time') lmsTimeout(d.st); else lmsGiveUp(d.st);
    d.lastFb = `<p class="ac-fb no"><b>${esc(sides[by].name)}</b> ${why === 'time' ? 'ran out of time' : 'gave up'}. ${d.st.alive[by] ? 'Lost a life.' : 'Out.'}</p>`;
    if (teamMode) d.spoke[by]++;
    view.sfx.bust();
    view.save();
    after(by, true);
  }

  function after(by, lost) {
    const st = d.st;
    const out = lost && !st.alive[by];
    if (out && P > 1) {
      d.lastFb = `<p class="ac-fb no"><b>${esc(sides[by].name)}</b> is out.</p>`;
      view.sfx.thud();
    }
    // A knockout with players left: maybe a new category.
    if (out && set.swap && !st.over && P > 2) {
      d.cats.push({ id: q.id, prompt: q.prompt, used: st.used.length, pool: q.answers.length });
      d.k++;
      d.qid = null;
      lmsNewCategory(st);
      view.save();
      view.later(() => start(), 900);
      root.querySelector('#fb') && (root.querySelector('#fb').innerHTML = d.lastFb);
      return;
    }
    if (st.over) { view.later(end, out ? 900 : 300); return; }
    turn();
  }

  function end() {
    clock?.stop();
    const st = d.st;
    if (d.ui !== 'end') {
      d.ui = 'end';
      d.cats.push({ id: q.id, prompt: q.prompt, used: st.used.length, pool: q.answers.length });
      view.save();
    }
    const pool = q.answers.length;
    const sideResult = lmsResult(st, pool);
    // Team results go to every member.
    let result = sideResult;
    if (teamMode) {
      const map = players.map((_, i) => i % 2);
      result = gameResult(map.map(t => sideResult.scores[t]), map.map(t => sideResult.points[t]), { stats: map.map(t => sideResult.stats[t]) });
    }
    result.summary = P > 1 ? `${sideResult.winners.map(i => sides[i].name).join(' & ')} outlasted the field` : `${st.answers[0]} named`;
    if (P === 1) result.share = `${st.answers[0]} named`;
    if (!s.done) {
      sides.forEach((side, i) => {
        if (teamMode) return;
        view.best(i, 'named', st.answers[i], { label: 'Most named in Last Man Standing' });
        if (st.answers[i] >= 25 && d.cats.length === 1) view.unlock(i, 'encyclopedia');
        if (P > 1 && sideResult.winners.length === 1 && sideResult.winners[0] === i && st.lives[i] === 1 && set.lives > 1) view.unlock(i, 'last-one');
      });
    }
    view.finish(result);
    const named = new Map(st.history.filter(h => h.ok).map(h => [h.i, sides[h.by]]));
    const left = q.answers.filter(a => !named.has(a.i));
    const winners = sideResult.winners.map(i => sides[i].name);
    const top = (arr) => sides.map((sd, i) => [sd.name, arr[i]]).sort((a, b) => b[1] - a[1])[0];
    const [mostName, most] = top(st.answers);
    const [streakName, streak] = top(st.best);
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">
      ${view.head({ round: 'Final' })}
      <section class="ac-verdict good" style="--c:${sides[sideResult.winners[0]]?.color || view.g.accent}">
        <p class="kicker">${esc(q.prompt)}</p>
        <h2>${P > 1 ? `${esc(winners.join(' & '))} ${winners.length > 1 ? 'survive' : 'is the last one standing'}` : `${st.answers[0]} named`}</h2>
        <div class="ac-kpis"><span><b>${most}</b>most named (${esc(mostName)})</span><span><b>${streak}</b>longest streak (${esc(streakName)})</span><span><b>${st.used.length}/${pool}</b>of the list used</span></div>
      </section>
      ${P > 1 ? standingsHTML(sides, sideResult.scores, { fmtScore: v => (v > P ? 'Survived' : `Out ${ordinal(P + 1 - v)}`), sub: i => `${st.answers[i]} named · best streak ${st.best[i]} · ${st.wrong[i]} wrong` }) : ''}
      ${d.cats.length > 1 ? `<ol class="ac-log-list">${d.cats.map((c, k) => `<li><b>Category ${k + 1}</b> ${esc(c.prompt)} · ${c.used}/${c.pool} named</li>`).join('')}</ol>` : ''}
      <h3 class="ac-sub">Who said what</h3>${histHTML()}
      <h3 class="ac-sub">${left.length ? `Still on the board: ${left.length}` : 'Every answer was named'}</h3>
      ${left.length ? revealHTML(D, { answers: left, unranked: q.unranked }, new Map(), { limit: 30 }) : ''}
      ${view.endActions()}
    </div>`;
  }

  async function start() {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}"><p class="kicker">Finding a category…</p></div>`;
    await loadCat();
    if (view.gone()) return;
    if (d.ui === 'end' || d.st.over) end();
    else if (d.ui === 'turn') turn();
    else intro();
  }
  await start();
}

const ordinal = n => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
