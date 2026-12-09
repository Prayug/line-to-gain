// Blind Rank: players are dealt one at a time and locked into a slot before
// the next appears. Each person ranks the same list in turn, out of sight of
// the others, then the real order comes out on the results screen.

import { esc, plural } from '../util.js';
import { avatar, headshot, teamChip, years, badgeFor, replay } from './components.js';
import { store } from '../store.js';
import { placeItem, boardFull } from '../game.js';
import { themeOf } from './reveal.js';

export function render(ctx) {
  const { D } = ctx;
  const root = ctx.root;
  const match = store.state.match;
  const r = match.round;
  const team = r.entity === 'team';
  const P = match.players.length;
  const timers = [];
  let busy = false; // ignores taps while the last card auto-places

  root.innerHTML = `
    <div class="wrap rk" style="--theme:${themeOf(r)}">
      <header class="d-bug rk-bug">
        <div class="tag" aria-label="Players to rank">TOP ${r.n}</div>
        <div class="title">
          <strong>${esc(r.stat.label)}</strong>
          <span>${esc(r.scope.label)} ${badgeFor(r)} ${r.rules.map(x => `<span class="rule-chip">${esc(x.label)}</span>`).join('')}</span>
        </div>
        <div class="d-meta">${P > 1 ? match.players.map((p, i) => `<span class="badge" style="background:${p.color}">${esc(p.name)} ${match.wins[i]}</span>`).join('') : ''}<span class="badge">Blind Rank · R${match.roundNo}</span></div>
        <div class="d-progress"><i id="prog"></i></div>
      </header>
      <section class="rk-stage" id="stage" aria-live="polite"></section>
      <section class="rk-board-wrap">
        <div class="rk-whose" id="whose"></div>
        <ol class="rk-board" id="board" aria-label="Your ranking"></ol>
        <p class="search-help" id="keys">Tap a spot, or press its number. No take-backs.</p>
      </section>
    </div>
    <div class="handoff rk-cover" id="cover" hidden></div>`;

  const $ = s => root.querySelector(s);

  const nextIndex = () => r.boards[r.turn].filter(x => x !== null).length;
  const item = i => r.items[i];
  const person = it => (team ? null : D.byId.get(it.id));

  function cardHtml(it, n) {
    const p = person(it);
    const t = team ? D.team(it.id) : null;
    const face = team
      ? `<span class="headshot rk-face" style="background:${t?.color};color:#fff">${esc(it.id)}</span>`
      : `<span class="rk-face-wrap">${headshot(p || { name: it.name }, 240)}</span>`;
    const sub = team ? esc(t?.name || '') : `${esc(it.pos)} · ${esc(years(p || {}))} ${(p?.teams || []).slice(0, 4).map(c => teamChip(c, D)).join('')}`;
    return `<div class="rk-card" style="--c:${match.players[r.turn].color}">
      <p class="kicker">Player ${n + 1} of ${r.n}</p>
      ${face}
      <h2>${esc(it.name)}</h2>
      <p class="rk-sub">${sub}</p>
      <p class="rk-ask">Where ${team ? 'do they' : 'does he'} rank?</p>
    </div>`;
  }

  function renderBoard(fresh = -1) {
    const board = r.boards[r.turn];
    const full = boardFull(r);
    $('#board').innerHTML = board.map((itemIdx, slot) => {
      const it = itemIdx === null ? null : item(itemIdx);
      const label = slot === 0 ? `<em>most ${esc(r.stat.many)}</em>` : slot === r.n - 1 ? `<em>fewest</em>` : '';
      if (!it) {
        return `<li><button class="rk-slot open" data-slot="${slot}" ${full || busy ? 'disabled' : ''} aria-label="Put at number ${slot + 1}"><b>${slot + 1}</b><span>Open spot</span>${label}</button></li>`;
      }
      const p = person(it);
      return `<li><div class="rk-slot filled ${slot === fresh ? 'fresh' : ''}"><b>${slot + 1}</b>${team ? teamChip(it.id, D) : headshot(p || { name: it.name }, 80)}<span>${esc(it.name)}</span>${label}</div></li>`;
    }).join('');
  }

  function renderStage() {
    const n = nextIndex();
    const p = match.players[r.turn];
    $('#whose').innerHTML = `${avatar(p, D, 'sm')}<b style="color:${p.color}">${esc(p.name)}’s board</b>${P > 1 ? `<small>${r.turn + 1} of ${P}</small>` : ''}`;
    $('#prog').style.width = `${((r.turn * r.n + n) / (P * r.n)) * 100}%`;
    if (n < r.n) {
      $('#stage').innerHTML = cardHtml(item(n), n);
      replay($('#stage .rk-card'), 'deal');
      $('#keys').hidden = false;
      return;
    }
    // Board complete.
    $('#keys').hidden = true;
    const last = r.turn === P - 1;
    $('#stage').innerHTML = `<div class="rk-card rk-done" style="--c:${p.color}">
      <p class="kicker">Board locked</p>
      <h2>${esc(p.name)} is in</h2>
      <p class="rk-sub">${last ? 'Every board is locked. Time for the real order.' : `Hide this board and pass to ${esc(match.players[r.turn + 1].name)}.`}</p>
      <button class="btn btn-xl ${last ? 'btn-yellow' : ''}" id="advance">${last ? 'Reveal the real order' : `Pass to ${esc(match.players[r.turn + 1].name)}`}</button>
    </div>`;
    $('#advance').focus({ preventScroll: true });
  }

  function render(fresh) {
    renderBoard(fresh);
    renderStage();
  }

  function place(slot) {
    if (busy || !placeItem(match, slot)) return;
    ctx.sfx.lock();
    store.save();
    const open = r.boards[r.turn].map((x, s) => (x === null ? s : -1)).filter(s => s >= 0);
    render(slot);
    // One card and one spot left: it goes there, no decision to make.
    if (open.length === 1 && nextIndex() === r.n - 1) {
      busy = true;
      renderBoard(slot);
      const card = $('#stage .rk-card');
      if (card) card.querySelector('.rk-ask').textContent = `Only #${open[0] + 1} is left`;
      timers.push(setTimeout(() => {
        busy = false;
        placeItem(match, open[0]);
        ctx.sfx.lock();
        store.save();
        render(open[0]);
      }, 900));
    }
  }

  function showCover(label, sub) {
    const p = match.players[r.turn];
    const el = $('#cover');
    el.style.setProperty('--c', p.color);
    el.innerHTML = `${avatar(p, D, 'lg')}<p class="pass">${label}</p><p class="who">${esc(p.name)}</p>
      <p class="tap">${sub}</p><button class="btn" id="ready">I’m ready</button>`;
    el.hidden = false;
    replay(el, 'in');
    $('#ready').focus({ preventScroll: true });
  }

  function hideCover() {
    $('#cover').hidden = true;
    r.coverShown = false;
    store.save();
  }

  root.addEventListener('click', e => {
    const slot = e.target.closest('button[data-slot]');
    if (slot && !slot.disabled) { place(Number(slot.dataset.slot)); return; }
    if (e.target.closest('#ready')) { hideCover(); return; }
    if (e.target.closest('#advance')) {
      if (r.turn < P - 1) {
        r.turn++;
        r.coverShown = true;
        store.save();
        render();
        showCover('Pass to', 'Everyone else look away. Your board starts empty.');
        ctx.sfx.whistle();
      } else {
        ctx.sfx.whistle();
        ctx.go('rankresults');
      }
    }
  });

  const onKey = e => {
    if (!$('#cover').hidden || e.target.closest?.('input, textarea')) return;
    const k = e.key === '0' ? 10 : Number(e.key);
    if (k >= 1 && k <= r.n) {
      const btn = root.querySelector(`button[data-slot="${k - 1}"]`);
      if (btn && !btn.disabled) { e.preventDefault(); place(k - 1); }
    }
  };
  document.addEventListener('keydown', onKey);

  render();
  if ((r.intro && P > 1) || r.coverShown) showCover(r.intro ? 'You’re up' : 'Pass to', 'Everyone else look away. Your board starts empty.');
  if (r.intro) { r.intro = false; r.coverShown = P > 1; store.save(); }

  return () => {
    timers.forEach(clearTimeout);
    document.removeEventListener('keydown', onKey);
  };
}

