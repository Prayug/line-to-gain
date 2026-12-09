// Blind Rank results: the real order comes out from the bottom of the list up.
// Each row shows what every player put in that spot, then turns green or red.

import { rankStandings } from '../engine.js';
import { legacyDone, backLabel, backView } from '../arcade/bridge.js';
import { esc, fmt, plural } from '../util.js';
import { avatar, headshot, teamChip, years, scorebug, badgeFor, countUp, confetti, toast, copyText, modal } from './components.js';
import { store } from '../store.js';
import { finishRankRound, nextRound, seriesOver, endMatch, boardFull, seatedPlayers, seatsOf } from '../game.js';
import { shareRank, challengeUrl, rankText } from '../share.js';
import { seriesModal } from './results.js';
import { themeOf } from './reveal.js';

export function render(ctx) {
  const { D } = ctx;
  const root = ctx.root;
  const match = store.state.match;
  const r = match.round;
  // Only measure once every board is locked.
  if (!r.boards.every((_, i) => boardFull(r, i))) {
    queueMicrotask(() => ctx.go('rank'));
    return;
  }
  const team = r.entity === 'team';
  // Everyone with a board this round (own phones: whoever's code came in).
  const people = seatedPlayers(match, r);
  const P = people.length;
  const series = store.state.match.players.length > 1; // scorebug for the whole match
  const N = r.n;
  const timers = [];
  const byId = id => r.items.find(x => x.id === id);
  const unit = v => plural(v, r.stat.one, r.stat.many);
  const short = name => name.split(' ').slice(-1)[0];
  const shownFrom = () => N - r.revealed; // rows at or below this index are revealed

  root.innerHTML = `
    <div class="wrap rr" style="--theme:${themeOf(r)}">
      <header class="res-head">
        <div>
          <h1>The real order</h1>
          <div class="what"><span class="tag">TOP ${N}</span><strong>${esc(r.stat.label)}</strong>${badgeFor(r)}<span class="badge">${esc(r.scope.label)}</span>${r.rules.map(x => `<span class="rule-chip">${esc(x.label)}</span>`).join('')}</div>
        </div>
        ${series ? `<div id="bug">${scorebug(match)}</div>` : ''}
      </header>
      <section class="stage rr-stage" id="stage" aria-live="polite"></section>
      <section class="rr-list" id="list" aria-label="The real order"></section>
      <aside class="lb" id="lb"></aside>
      <section class="res-picks" id="boards"></section>
      <div class="res-actions" id="actions" style="grid-column:1/-1"></div>
    </div>`;

  const $ = s => root.querySelector(s);

  function face(it, size = 96) {
    if (team) {
      const t = D.team(it.id);
      return `<span class="headshot" style="background:${t?.color};color:#fff">${esc(it.id)}</span>`;
    }
    return headshot(D.byId.get(it.id) || { name: it.name }, size);
  }

  function renderList(fresh) {
    const from = shownFrom();
    $('#list').innerHTML = r.actual.map((id, k) => {
      const it = byId(id);
      const open = k >= from;
      const p = team ? null : D.byId.get(id);
      const sub = team ? esc(D.team(id)?.name || '') : `${esc(it.pos)} · ${esc(years(p || {}))}`;
      const chips = people.map((pl, i) => {
        const placed = r.items[r.boards[i][k]];
        const right = placed.id === id;
        return `<span class="rr-chip ${open ? (right ? 'right' : 'wrong') : ''}" style="--c:${pl.color}" title="${esc(pl.name)} put ${esc(placed.name)} here">
          <i>${esc(pl.name.slice(0, 1).toUpperCase())}</i>${esc(short(placed.name))}${open ? (right ? ' ✓' : ' ✗') : ''}</span>`;
      }).join('');
      return `<div class="rr-row ${open ? 'open' : ''} ${open && fresh && k === from ? 'fresh' : ''}">
        <b class="rr-num">${k + 1}</b>
        ${open ? face(it, 96) : '<span class="headshot rr-q">?</span>'}
        <span class="rr-who">${open ? `<span class="nm">${esc(it.name)}</span><span class="sub">${sub}</span>` : '<span class="nm rr-hidden">Who’s really here?</span><span class="sub">Players’ picks for this spot →</span>'}</span>
        <span class="rr-val">${open ? `<span data-val="${k}">${fresh && k === from ? '0' : fmt(it.value)}</span> <small>${esc(unit(it.value))}</small>` : ''}</span>
        <span class="rr-chips">${chips}</span>
      </div>`;
    }).join('');
    if (fresh && from < N) countUp(root.querySelector(`[data-val="${from}"]`), 0, byId(r.actual[from]).value, 700);
  }

  // Correct answers among the revealed rows only, so the tally builds up.
  function tally() {
    const from = shownFrom();
    return people.map((_, i) => r.actual.reduce((n, id, k) => n + (k >= from && r.items[r.boards[i][k]].id === id ? 1 : 0), 0));
  }

  function renderBoardPanel(final, st) {
    const t = tally();
    const rows = final ? st.ranked.map(x => ({ i: x.i, place: x.place, correct: x.correct, spotsOff: x.spotsOff }))
      : people.map((_, i) => ({ i, correct: t[i] })).sort((a, b) => b.correct - a.correct);
    $('#lb').innerHTML = `<h3>${final ? 'Final standings' : `Live tally · ${r.revealed} of ${N} revealed`}</h3>${rows.map((row, n) => {
      const p = people[row.i];
      return `<div class="lb-row ${final && n === 0 ? 'lead' : ''}" style="--c:${p.color}">
        <span class="pl">${final ? row.place : n + 1}</span>${avatar(p, D, 'sm')}
        <span class="nm"><b>${esc(p.name)}</b><small>${final ? `${row.spotsOff} ${plural(row.spotsOff, 'spot', 'spots')} off in total` : 'in the right spot so far'}</small></span>
        <span class="tot">${row.correct}<small>of ${N}</small></span>
      </div>`;
    }).join('')}`;
  }

  function renderBoards() {
    $('#boards').innerHTML = people.map((p, i) => `
      <div class="board-col" style="--c:${p.color}">
        <header>${avatar(p, D, 'sm')}<b>${esc(p.name)}’s board</b></header>
        <ol>${r.boards[i].map((itemIdx, k) => {
          const it = r.items[itemIdx];
          const real = r.actual.indexOf(it.id);
          const right = real === k;
          return `<li class="${right ? 'rr-right' : 'rr-wrong'}"><small>${k + 1}</small>${team ? teamChip(it.id, D) : headshot(D.byId.get(it.id) || { name: it.name }, 80)}<span>${esc(it.name)}</span><b>${right ? '✓' : `#${real + 1}`}</b></li>`;
        }).join('')}</ol>
      </div>`).join('');
  }

  function renderStage() {
    const from = shownFrom();
    if (r.revealed === 0) {
      $('#stage').innerHTML = `<div class="stage-note"><p class="kicker">All ${P > 1 ? `${P} boards are` : 'your board is'} locked</p>
        <h3>Bottom of the list first</h3><p class="reveal-sub">Each spot shows who ${P > 1 ? 'everyone' : 'you'} put there. Then the real answer comes out.</p></div>`;
      return;
    }
    const id = r.actual[from];
    const it = byId(id);
    const right = people.filter((_, i) => r.items[r.boards[i][from]].id === id);
    const wrong = people.map((p, i) => ({ p, put: r.items[r.boards[i][from]] })).filter(x => x.put.id !== id);
    $('#stage').innerHTML = `<div class="face rr-face" style="--c:${right[0]?.color || 'var(--danger)'}">
      ${face(it, 200)}
      <div><span class="by">Number ${from + 1}</span><p class="player">${esc(it.name)}</p>
        <p class="value"><span id="sval">${fmt(it.value)}</span> <small>${esc(unit(it.value))}</small></p>
        <p class="after">${right.length ? `Right: ${right.map(p => esc(p.name)).join(', ')}` : 'Nobody had it right.'}${wrong.length && P > 1 ? ` · Had someone else: ${wrong.map(x => `${esc(x.p.name)} (${esc(short(x.put.name))})`).join(', ')}` : ''}</p></div>
    </div>`;
  }

  function renderVerdict(st, unlocked) {
    const titles = Object.entries(unlocked || {}).flatMap(([i, names]) => names.map(n => `${people[i].name}: ${n}`));
    const titleHtml = titles.length ? `<div class="titles">${titles.map(t => `<span>Unlocked · ${esc(t)}</span>`).join('')}</div>` : '';
    let html;
    if (P === 1) {
      const row = st.rows[0];
      const head = row.correct === N ? 'Perfect board' : row.correct >= Math.ceil(N * 0.6) ? 'Ball knower' : row.correct >= 1 ? 'Back to the film' : 'Blanked';
      html = `<div class="verdict ${row.correct ? '' : 'tie'}" style="--c:${people[0].color}"><h2>${head}</h2>
        <p>${row.correct} of ${N} in the right spot · ${row.spotsOff} ${plural(row.spotsOff, 'spot', 'spots')} off in total.</p>${titleHtml}</div>`;
    } else if (st.winners.length === 1) {
      const w = st.rows[st.winners[0]];
      const p = people[w.i];
      const second = st.ranked[1];
      const why = st.tiebreak
        ? `Tied on ${w.correct} right; wins the tiebreak with ${w.spotsOff} ${plural(w.spotsOff, 'spot', 'spots')} off to ${second.spotsOff}.`
        : `${w.correct} of ${N} in the right spot${second ? `, ${second.correct} for ${esc(people[second.i].name)}` : ''}.`;
      html = `<div class="verdict" style="--c:${p.color}"><h2>${esc(p.name)} wins</h2><p>${why}</p>${titleHtml}</div>`;
    } else {
      const w = st.rows[st.winners[0]];
      html = `<div class="verdict tie"><h2>Dead heat</h2><p>${st.winners.map(i => esc(people[i].name)).join(' and ')} each got ${w.correct} right with ${w.spotsOff} ${plural(w.spotsOff, 'spot', 'spots')} off. No point awarded.</p>${titleHtml}</div>`;
    }
    $('#stage').innerHTML = html;
  }

  function renderActions(final) {
    const a = $('#actions');
    if (!final) {
      const next = shownFrom() - 1;
      a.innerHTML = `<button class="btn" id="next">${next === 0 ? 'Reveal number 1' : `Reveal number ${next + 1}`}</button><button class="btn-quiet" id="all">Show everything</button>`;
      return;
    }
    if (match.arcade) {
      a.innerHTML = `<button class="btn" id="arcade-back">${backLabel(match)}</button><button class="btn-ghost" id="share">Share result</button>`;
      return;
    }
    a.innerHTML = `
      ${seriesOver(match) ? '<button class="btn" id="series">See final results</button>' : `<button class="btn" id="again">${match.room ? `Next round · tell friends to tap it too` : 'Next round'}</button>`}
      <button class="btn-ghost" id="share">Share result</button>
      <button class="btn-quiet" id="code">Challenge a friend</button>
      <button class="btn-quiet" id="home">Home</button>`;
  }

  function step(fresh) {
    renderList(fresh);
    if (r.revealed < N) {
      renderBoardPanel(false);
      renderStage();
      renderActions(false);
      if (fresh) ctx.sfx.flip();
      return;
    }
    const already = r.done;
    const { st, unlocked } = finishRankRound(match);
    let seriesUnlocked = {};
    if (seriesOver(match) && !match.finished) seriesUnlocked = endMatch(match);
    if (match.arcade) legacyDone(match);
    if (!already) {
      store.state.recent = [{
        when: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), kind: 'rank',
        headline: P === 1 ? `${people[0].name}: ${st.rows[0].correct}/${N} right` : st.winners.length === 1 ? `${people[st.winners[0]].name} won` : 'Dead heat',
        winner: people[st.winners[0]], stat: r.stat.label, scope: r.scope.label, target: N,
      }, ...(store.state.recent || [])].slice(0, 8);
    }
    store.save();
    const merged = { ...unlocked };
    for (const [i, names] of Object.entries(seriesUnlocked)) merged[i] = [...(merged[i] || []), ...names];
    renderBoardPanel(true, st);
    renderBoards();
    renderVerdict(st, merged);
    renderActions(true);
    if (series) {
      const bug = $('#bug');
      if (bug) bug.innerHTML = scorebug(match, !already && st.winners.length === 1 && P > 1 ? seatsOf(r)[st.winners[0]] : -1);
    }
    if (fresh && !already) {
      const good = P === 1 ? st.rows[0].correct >= Math.ceil(N * 0.6) : st.winners.length === 1;
      if (good) {
        timers.push(setTimeout(() => { confetti([people[st.winners[0]].color]); ctx.sfx.win(); }, 300));
      } else ctx.sfx.crowd();
    }
  }

  root.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'next') {
      r.revealed = Math.min(N, r.revealed + 1);
      store.save();
      step(true);
    } else if (b.id === 'all') {
      r.revealed = N;
      store.save();
      step(true);
    } else if (b.id === 'again') {
      b.disabled = true;
      b.textContent = 'Dealing the next list…';
      try { await nextRound(D, match); store.save(); ctx.go('reveal'); } catch (err) { b.disabled = false; b.textContent = 'Next round'; ctx.fail(err); }
    } else if (b.id === 'arcade-back') ctx.go('arcade', { view: backView(match) });
    else if (b.id === 'series') seriesModal(ctx, match);
    else if (b.id === 'share') {
      const how = await shareRank({ ...match, players: people }, r, rankStandings(r));
      if (how === 'downloaded') toast('Result image saved');
    } else if (b.id === 'code') {
      const url = challengeUrl(r);
      const ok = await copyText(url);
      modal(`<h2>Challenge a friend</h2><p>The same ${N} players, revealed in the same order. ${ok ? 'The link is copied.' : 'Copy the link below.'}</p>
        <input type="text" readonly value="${esc(url)}" onclick="this.select()"><p>Or share the text summary:</p><textarea rows="7" readonly onclick="this.select()">${esc(rankText({ ...match, players: people }, r, rankStandings(r)))}</textarea>`, { label: 'Challenge link' });
    } else if (b.id === 'home') ctx.go('home');
  });

  step(false);
  return () => timers.forEach(clearTimeout);
}
