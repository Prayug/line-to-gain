// Stat Battles: draft a roster from a shared pool (values hidden), then for
// each category everyone secretly plays one unused player. Best value takes
// the battle. Solo plays a computer manager.

import { esc, fmt, plural } from '../../util.js';
import { battleSetup, CAT, showValue, worthOf } from '../battles.js';
import { battleRound, battleAIPick, gameResult } from '../logic.js';
import { passDevice, scoreboard, wireProfiles } from '../kit.js';
import { questionFor, standingsHTML } from './common.js';

export const SETTINGS = [
  { id: 'roster', label: 'Roster size', help: 'Also the number of battles', options: [[4, '4'], [5, '5'], [6, '6']], def: 5 },
  { id: 'format', label: 'Draft', options: [['snake', 'Snake draft'], ['random', 'Random rosters']], def: 'snake' },
  { id: 'reveal', label: 'Categories', options: [['preview', 'Shown before the draft'], ['blind', 'Revealed one at a time']], def: 'preview' },
  { id: 'series', label: 'Matchups', options: [[1, 'One'], [3, 'Best of three']], def: 1 },
];
export const HOW = [
  'A shared pool of real players. Stats stay hidden: draft on what you know.',
  'Snake draft (or random rosters). Each roster has one player per battle.',
  'Each battle names a stat. Everyone secretly plays one player they haven’t used. Highest value wins the battle; ties split it.',
  'Spend a star early or save him for the category he owns. Most battles won takes the matchup.',
  'Solo: you face a computer manager that drafts and plays by the numbers, with mistakes that depend on the difficulty.',
  'Every pool player’s career began in 1999 or later, so every career total is complete.',
];
export const BESTS = [{ key: 'won', label: 'Most battles won in a matchup' }];
export const GAUNTLET = { roster: 4, format: 'snake', reveal: 'preview', series: 1 };
const MISTAKE = { casual: 0.35, pro: 0.2, expert: 0.1, sicko: 0.04 };
const BOT = { name: 'Coach Bot', color: '#8a96a3', bot: true };

export async function render(view) {
  const { D, s, players, root } = view;
  const set = view.settings;
  const solo = players.length === 1;
  const M = solo ? [players[0], BOT] : players;
  const N = M.length;
  const R = set.roster;
  if (!s.data) s.data = { m: 1, qid: null, ui: 'intro', rosters: [], order: [], pickNo: 0, b: 0, played: [], hand: [], bpts: Array(N).fill(0), won: Array(N).fill(0), log: [] };
  const d = s.data;
  let setup = null;
  const off = wireProfiles(root, D);
  view.onCleanup(off);
  const ai = () => view.rng(d.m * 100 + d.pickNo + d.b * 7, 'ai');

  async function load() {
    const { level, filters } = view.filtersFor(d.m);
    const got = await questionFor(view, d.m, rng => battleSetup(D, rng, { level, filters, managers: N, roster: R }), d.qid);
    setup = got.q;
    setup.level = level;
    if (!d.qid || got.changed) {
      d.qid = setup.id;
      d.rosters = M.map(() => []);
      d.order = snake(N, R, (d.m - 1) % N);
      d.pickNo = 0;
      d.b = 0;
      d.played = [];
      d.hand = Array(N).fill(null);
      d.ui = 'intro';
      if (set.format === 'random') {
        const deal = view.rng(d.m, 'deal').shuffle(setup.pool).slice(0, N * R);
        d.rosters = M.map((_, k) => deal.filter((_, n) => n % N === k));
        d.pickNo = N * R;
      }
      view.save();
    }
  }

  const taken = () => new Set(d.rosters.flat());
  const score = () => scoreboard(M, M.map((_, k) => ({ main: `${fmt(d.bpts[k])}`, sub: set.series > 1 ? `${d.won[k]} ${plural(d.won[k], 'matchup', 'matchups')}` : '', turn: d.ui === 'draft' && d.order[d.pickNo] === k })));
  const frame = body => {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: `${set.series > 1 ? `Matchup ${d.m} · ` : ''}${d.ui === 'draft' || d.ui === 'intro' ? 'Draft' : `Battle ${Math.min(d.b + 1, R)} of ${R}`}`, score: score() })}${body}</div>`;
  };
  const catsHTML = (upTo = R) => `<ol class="ac-log-list ac-cats">${setup.cats.map((c, k) => `<li class="${k === d.b && d.ui === 'battle' ? 'now' : ''}"><b>${k + 1}.</b> ${k < upTo ? esc(CAT[c].label) : '<i>Revealed at battle time</i>'}</li>`).join('')}</ol>`;
  const card = (i, extra = '', attrs = '', cls = '') => {
    const p = D.players[i];
    return `<button class="ac-card-pl ${cls}" ${attrs}><b>${esc(p.name)}</b><span>${esc(p.pos)} · ${p.from}${p.to !== p.from || p.active ? `–${p.active ? 'now' : String(p.to).slice(-2)}` : ''} · ${p.teams.map(t => esc(D.team(t)?.nick || t)).slice(0, 4).join(', ')}${p.teams.length > 4 ? '…' : ''}</span>${extra}</button>`;
  };

  function intro() {
    frame(`<section class="ac-q"><p class="kicker">${setup.pool.length} players in the pool · ${R} ${plural(R, 'battle', 'battles')}</p>
        <h2>${set.format === 'random' ? 'Rosters are dealt' : 'Snake draft'}${solo ? ' vs Coach Bot' : ''}</h2>
        <p class="ac-q-sub">${set.reveal === 'preview' ? 'The categories are known. Draft for them.' : 'Categories stay hidden until each battle.'}</p>
        ${catsHTML(set.reveal === 'preview' ? R : 0)}</section>
      <div class="ac-actions"><button class="btn" id="go">${set.format === 'random' ? 'See the rosters' : 'Start the draft'}</button></div>`);
    root.querySelector('#go').onclick = () => { d.ui = d.pickNo >= N * R ? 'battle' : 'draft'; view.save(); d.ui === 'draft' ? draft() : rostersThenBattle(); };
  }

  function draft() {
    if (d.pickNo >= N * R) { d.ui = 'battle'; view.save(); rostersThenBattle(); return; }
    const k = d.order[d.pickNo];
    const T = taken();
    frame(`<section class="ac-stage" style="--c:${M[k].color}">
        <div class="ac-bidline"><div><small class="kicker">Pick ${d.pickNo + 1} of ${N * R}</small><p class="ac-big" style="font-size:clamp(34px,6vw,60px);color:var(--c)">${esc(M[k].name)}</p></div></div>
        ${set.reveal === 'preview' ? catsHTML() : ''}
      </section>
      <div class="ac-roster">${setup.pool.map(i => card(i, '', T.has(i) ? 'disabled' : `data-pick="${i}"`)).join('')}</div>
      <h3 class="ac-sub">Rosters</h3>
      <div class="ac-roster">${M.map((m, j) => `<div class="ac-card-pl" style="--c:${m.color}"><b>${esc(m.name)}</b>${d.rosters[j].map(i => `<span>${esc(D.players[i].name)}</span>`).join('') || '<span>—</span>'}</div>`).join('')}</div>`);
    if (M[k].bot) {
      view.later(() => {
        const worth = worthOf(setup);
        const open = setup.pool.filter(i => !T.has(i));
        const rng = ai();
        const i = rng.chance(MISTAKE[setup.level] ?? 0.2) ? rng.pick(open) : open.sort((a, b) => worth.get(b) - worth.get(a))[0];
        take(k, i);
      }, 700);
      return;
    }
    root.querySelectorAll('[data-pick]').forEach(b => { b.onclick = () => take(k, +b.dataset.pick); });
  }

  function take(k, i) {
    d.rosters[k].push(i);
    d.pickNo++;
    view.sfx.lock();
    view.save();
    draft();
  }

  function rostersThenBattle() {
    if (d.b >= R) { matchupDone(); return; }
    battle();
  }

  async function battle() {
    const c = setup.cats[d.b];
    const used = k => new Set(d.played.map(row => row[k]));
    // Secret picks, one manager at a time.
    for (let k = 0; k < N; k++) {
      if (d.hand[k] !== null) continue;
      if (M[k].bot) {
        const mine = d.rosters[k].filter(i => !used(k).has(i)).map(i => ({ i, value: setup.values[c][i] }));
        const theirs = d.rosters[0].filter(i => !used(0).has(i)).map(i => setup.values[c][i]).filter(v => v !== null);
        const rest = setup.cats.slice(d.b + 1);
        d.hand[k] = battleAIPick(mine, theirs.length ? Math.max(...theirs) : null, false, worthOf(setup, rest.length ? rest : setup.cats), ai(), MISTAKE[setup.level] ?? 0.2);
        view.save();
        continue;
      }
      if (!solo) {
        root.innerHTML = '';
        await passDevice(D, M[k], { sub: 'Pick your player where nobody else can see' });
        if (view.gone()) return;
      }
      const i = await choose(k, c, used(k));
      if (view.gone()) return;
      d.hand[k] = i;
      view.sfx.lock();
      view.save();
    }
    if (!solo) {
      frame(`<section class="ac-q"><p class="kicker">Battle ${d.b + 1}</p><h2>${esc(CAT[c].label)}</h2><p class="ac-q-sub">Everyone’s locked in. Put the phone where everyone can see it.</p></section>
        <div class="ac-actions"><button class="btn" id="rv">Reveal</button></div>`);
      await new Promise(r => { root.querySelector('#rv').onclick = r; });
      if (view.gone()) return;
    }
    duel();
  }

  function choose(k, c, used) {
    return new Promise(resolve => {
      frame(`<section class="ac-q"><p class="kicker">Battle ${d.b + 1} of ${R} · ${esc(M[k].name)}</p><h2>${esc(CAT[c].label)}</h2><p class="ac-q-sub">Highest wins. Play one player you haven’t used.</p></section>
        <div class="ac-roster">${d.rosters[k].map(i => card(i, used.has(i) ? '<small>Used</small>' : '', used.has(i) ? 'disabled' : `data-play="${i}"`, used.has(i) ? 'used' : '')).join('')}</div>
        ${set.reveal === 'preview' ? `<h3 class="ac-sub">Still to come</h3>${catsHTML()}` : ''}`);
      root.querySelectorAll('[data-play]').forEach(b => { b.onclick = () => resolve(+b.dataset.play); });
    });
  }

  function duel() {
    const c = setup.cats[d.b];
    const vals = d.hand.map(i => setup.values[c][i]);
    const r = battleRound(vals);
    if (d.ui !== 'duel') {
      d.ui = 'duel';
      r.share.forEach((x, k) => { d.bpts[k] += x; });
      d.played.push([...d.hand]);
      d.log.push({ m: d.m, cat: c, hand: [...d.hand], vals, winners: r.winners });
      view.save();
      view.sfx.reel();
    }
    const last = d.b + 1 >= R;
    frame(`<section class="ac-q"><p class="kicker">Battle ${d.b + 1} of ${R}</p><h2>${esc(CAT[c].label)}</h2></section>
      <div class="ac-duel">${M.map((m, k) => `<div class="ac-pick ${r.winners.includes(k) ? 'best' : ''}" style="--c:${m.color}; animation-delay:${k * 0.25}s">
          <p class="who">${esc(m.name)}</p><button class="ac-pl nm" data-profile="${d.hand[k]}">${esc(D.players[d.hand[k]].name)}</button>
          <p class="pts">${esc(showValue(CAT[c], vals[k]))}</p>${r.winners.includes(k) ? `<p class="val">${r.winners.length > 1 ? 'Tie' : 'Wins'}</p>` : ''}</div>`).join('')}</div>
      <div class="ac-actions"><button class="btn" id="next">${last ? 'Matchup result' : 'Next battle'}</button></div>`);
    root.querySelector('#next').onclick = () => {
      d.b++;
      d.hand = Array(N).fill(null);
      d.ui = d.b >= R ? 'matchup' : 'battle';
      view.save();
      if (d.b >= R) matchupDone(); else battle();
    };
  }

  function matchupDone() {
    const rows = d.log.filter(l => l.m === d.m);
    const tally = M.map((_, k) => rows.reduce((s, l) => s + (l.winners.includes(k) ? 1 / l.winners.length : 0), 0));
    const top = Math.max(...tally);
    const winners = M.flatMap((_, k) => (tally[k] === top ? [k] : []));
    if (d.ui !== 'matchup-done') {
      d.ui = 'matchup-done';
      if (winners.length === 1) d.won[winners[0]]++;
      M.forEach((m, k) => {
        if (m.bot) return;
        view.best(k, 'won', tally[k], { label: 'Most battles won in a Stat Battles matchup' });
        if (rows.every(l => l.winners.length === 1 && l.winners[0] === k)) view.unlock(k, 'sweep');
      });
      view.save();
    }
    const over = d.m >= set.series || Math.max(...d.won) > set.series / 2;
    frame(`<section class="ac-verdict ${winners.includes(0) ? 'good' : ''}" style="--c:${M[winners[0]].color}">
        <p class="kicker">${set.series > 1 ? `Matchup ${d.m}` : 'Matchup'}</p>
        <h2>${winners.length > 1 ? 'A split' : `${esc(M[winners[0]].name)} wins it`}</h2>
        <div class="ac-kpis">${M.map((m, k) => `<span style="color:${m.color}"><b>${fmt(tally[k])}</b>${esc(m.name)}</span>`).join('')}</div>
      </section>
      <ol class="ac-log-list">${rows.map(l => `<li><b>${esc(CAT[l.cat].label)}</b> ${M.map((m, k) => `${esc(m.name)}: ${esc(D.players[l.hand[k]].name)} (${esc(showValue(CAT[l.cat], l.vals[k]))})`).join(' · ')}</li>`).join('')}</ol>
      <div class="ac-actions"><button class="btn" id="next">${over ? 'Final' : 'Next matchup'}</button></div>`);
    root.querySelector('#next').onclick = () => {
      if (over) { d.ui = 'final'; view.save(); final(); return; }
      d.m++;
      d.qid = null;
      view.save();
      start();
    };
  }

  function final() {
    const humans = players.map((_, k) => k);
    const totalBattles = d.log.length || 1;
    const scores = humans.map(k => d.won[k] * 1000 + d.bpts[k]);
    const pts = solo ? [(100 * d.bpts[0]) / totalBattles] : humans.map(k => (100 * d.bpts[k]) / Math.max(1, ...humans.map(j => d.bpts[j])));
    const result = gameResult(scores, pts, {
      stats: humans.map(k => ({ correct: d.bpts[k], attempts: totalBattles })),
      summary: solo ? `${fmt(d.bpts[0])}–${fmt(d.bpts[1])} vs Coach Bot` : '',
    });
    if (solo) {
      // Solo wins only count if you beat the computer.
      result.winners = d.bpts[0] > d.bpts[1] ? [0] : [];
      result.share = d.log.map(l => (l.winners.includes(0) ? (l.winners.length > 1 ? '🟨' : '🟩') : '🟥')).join('');
    }
    view.finish(result);
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">${view.head({ round: 'Final' })}
      ${standingsHTML(M, M.map((_, k) => d.won[k] * 1000 + d.bpts[k]), { fmtScore: v => `${fmt(v % 1000)} ${plural(v % 1000, 'battle', 'battles')}`, sub: k => (set.series > 1 ? `${d.won[k]} ${plural(d.won[k], 'matchup', 'matchups')} won` : d.rosters[k].map(i => esc(D.players[i].name)).join(', ')) })}
      ${view.endActions()}</div>`;
  }

  async function start() {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}"><p class="kicker">Filling the draft pool…</p></div>`;
    if (d.ui === 'final') { final(); return; }
    await load();
    if (view.gone()) return;
    if (d.ui === 'intro') intro();
    else if (d.ui === 'draft') draft();
    else if (d.ui === 'duel') duel();
    else if (d.ui === 'matchup' || d.ui === 'matchup-done') matchupDone();
    else rostersThenBattle();
  }
  await start();
}

// Snake order: 0 1 2 2 1 0 0 1 2 ... starting from `first`.
function snake(N, R, first) {
  const out = [];
  for (let r = 0; r < R; r++) {
    const row = Array.from({ length: N }, (_, k) => (first + k) % N);
    out.push(...(r % 2 ? row.reverse() : row));
  }
  return out;
}
