// NFL Gauntlet: a tournament across the arcade. Setup, the standings between
// games, and the final reveal. Each leg is a normal game session (or a
// one-round Line to Gain / Blind Rank match) that reports back here.

import { store, PLAYER_COLORS } from '../store.js';
import { esc, fmt, plural, uid, makeRng, todayKey } from '../util.js';
import { modal, toast, confetti } from '../ui/components.js';
import { GAME, CORE_GAMES, LEVELS } from './catalog.js';
import { GAME_ICONS } from './icons.js';
import { arcade, newSession, namedPlayers, effectiveFilters } from './session.js';
import { gauntletTable, gauntletLegs, placePoints } from './logic.js';
import { recordGauntlet, unlock } from './records.js';
import { startLegacy } from './bridge.js';
import { dailySeedFor, shareText } from './dailies.js';
import { gameBadge, playersHTML, wirePlayers, levelHTML, filtersHTML, wireFilters, loadGame } from '../ui/arcade.js';

const FORMATS = [
  ['quick', 'Quick', '3 or 4 random games'],
  ['standard', 'Standard', 'All nine games'],
  ['marathon', 'Marathon', 'All nine, then three more'],
  ['random', 'Random', 'Five games, repeats allowed'],
  ['custom', 'Custom', 'You pick the games and order'],
];

export function render(ctx, opts = {}) {
  const A = arcade();
  const G = A.gauntlet;
  if (opts.view === 'setup' || !G) return setup(ctx);
  return standings(ctx);
}

// ---------------------------------------------------------------- setup

function setup(ctx) {
  const A = arcade();
  const root = ctx.root;
  A.gauntletSetup ||= { format: 'quick', custom: ['shot', 'feud', 'whoami'] };
  const S = A.gauntletSetup;
  const g = GAME.gauntlet;
  const paint = () => {
    if (A.players.length > g.players[1]) A.players.length = g.players[1];
    root.innerHTML = `<div class="wrap screen ac-screen" style="--ac:var(--first-down)">
      <header class="ac-title">${gameBadge({ ...g, accent: 'var(--first-down)' })}<div><p class="kicker">Flagship</p><h1>${esc(g.name)}</h1>
        <p class="ac-tag">${esc(g.blurb)} Multiplayer: 10 points for a game win, 7 for second, then 5, 3, 2, 1. Solo: every game scores 0–100.</p></div></header>
      ${A.gauntlet && !A.gauntlet.done ? '<div class="ac-resume" style="--ac:var(--danger)"><b>A Gauntlet is in progress</b><span>Starting a new one replaces it.</span><button class="btn-quiet" data-g="resume">Back to it</button></div>' : ''}
      <div class="ac-setup">
        <section class="ac-card">
          <h2 class="ac-h">Players</h2><div>${playersHTML(A.players, g.players[1])}</div>
          <h2 class="ac-h">Difficulty</h2>${levelHTML(A.level)}
          <h2 class="ac-h">Players and eras</h2>${filtersHTML(A, ctx.D)}
        </section>
        <section class="ac-card">
          <h2 class="ac-h">Format</h2>
          <div class="seg" role="radiogroup" aria-label="Format">${FORMATS.map(([id, name, blurb]) => `<button role="radio" aria-checked="${S.format === id}" data-format="${id}">${name}<small>${blurb}</small></button>`).join('')}</div>
          ${S.format === 'custom' ? `<h2 class="ac-h">Games, in order</h2><div class="ac-legs">${CORE_GAMES.map(id => {
            const k = S.custom.indexOf(id);
            return `<button class="ac-leg ${k >= 0 ? 'next' : ''}" data-pick="${id}" style="--ac:${GAME[id].accent}">${gameBadge(GAME[id])}${esc(GAME[id].name)}${k >= 0 ? ` <b>#${k + 1}</b>` : ''}</button>`;
          }).join('')}</div><p class="ac-note">Tap to add or remove. ${S.custom.length} chosen.</p>` : ''}
          <h2 class="ac-h">How it works</h2>
          <ol class="ac-how"><li>Every game uses short settings so a Gauntlet keeps moving.</li><li>Standings show after each game, with who’s climbing.</li><li>Leave any time: the Gauntlet waits on Home until you’re back.</li><li>The end shows game winners, the biggest comeback, accuracy and head-to-head records.</li></ol>
        </section>
      </div>
      <div class="ac-go"><button class="btn btn-xl" data-g="start">Start the Gauntlet</button><button class="btn-quiet" data-g="home">Back to the arcade</button></div>
    </div>`;
  };
  paint();
  wirePlayers(root, A.players, g.players[1], paint);
  wireFilters(root, A, paint);
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-format],[data-pick],[data-g],[data-level]');
    if (!b) return;
    if (b.dataset.level) A.level = b.dataset.level;
    else if (b.dataset.format) S.format = b.dataset.format;
    else if (b.dataset.pick) {
      const k = S.custom.indexOf(b.dataset.pick);
      if (k >= 0) S.custom.splice(k, 1); else S.custom.push(b.dataset.pick);
    } else if (b.dataset.g === 'home') { ctx.go('home'); return; }
    else if (b.dataset.g === 'resume') { ctx.go('arcade', { view: 'gauntlet' }); return; }
    else if (b.dataset.g === 'start') {
      if (S.format === 'custom' && !S.custom.length) { toast('Pick at least one game'); return; }
      const seed = Math.floor(Math.random() * 2 ** 31);
      // Games that can't seat this many players sit out.
      const P = namedPlayers(A.players).length;
      const fits = id => GAME[id].players[1] >= P;
      const custom = S.custom.filter(fits);
      if (S.format === 'custom' && !custom.length) { toast(`None of those games seat ${P} players`); return; }
      const legs = gauntletLegs(S.format, makeRng(seed), { custom, games: CORE_GAMES.filter(fits) });
      A.gauntlet = newGauntlet({ format: S.format, players: namedPlayers(A.players), level: A.level, filters: effectiveFilters(A), legs, seed });
      A.session = null;
      store.save();
      ctx.sfx.whistle();
      ctx.go('arcade', { view: 'gauntlet' });
      return;
    }
    store.save();
    paint();
  });
  return null;
}

export function newGauntlet({ format, players, level, filters, legs, seed, daily = null }) {
  return { id: uid(), format, players, level, filters, seed, daily, created: Date.now(), done: false, filed: false, legs: legs.map(game => ({ game, result: null })) };
}

// ---------------------------------------------------------------- standings

function standings(ctx) {
  const A = arcade();
  const G = A.gauntlet;
  const root = ctx.root;
  const P = G.players.length;
  const T = gauntletTable(P, G.legs);
  const next = G.legs.findIndex(l => !l.result);
  const over = next < 0;
  if (over && !G.done) finishGauntlet(G, T);
  const lastIdx = T.done - 1;
  const prevPlaces = T.after.length > 1 ? placesFromTotals(T.after[T.after.length - 2]) : null;
  const order = G.players.map((_, i) => i).sort((a, b) => T.places[a] - T.places[b]);
  const label = G.daily ? 'Daily Gauntlet' : `${FORMATS.find(f => f[0] === G.format)?.[1] || ''} Gauntlet`;

  root.innerHTML = `<div class="wrap screen ac-screen" style="--ac:var(--first-down)">
    <header class="ac-bar"><span class="ac-bar-id">${gameBadge({ accent: 'var(--first-down)', icon: 'gauntlet' })}<span><b>NFL Gauntlet</b><small>${esc(label)} · ${esc(LEVELS[G.level]?.name || '')} · ${T.done} of ${G.legs.length} played</small></span></span><span></span>
      <span class="ac-bar-act">${over ? '' : '<button class="btn-quiet" data-g="abandon">End it</button>'}</span></header>
    <div class="ac-legs">${G.legs.map((l, k) => {
      const w = l.result ? l.result.winners.map(i => G.players[i].name).join(' & ') : '';
      return `<span class="ac-leg ${l.result ? 'done' : k === next ? 'next' : ''}" style="--ac:${GAME[l.game].accent}">${gameBadge(GAME[l.game])}${esc(GAME[l.game].name)}${w ? ` <span class="w">${P > 1 ? esc(w) : `${l.result.points[0]}`}</span>` : ''}</span>`;
    }).join('')}</div>

    ${over ? finalHTML(G, T) : ''}

    <div class="sec-title"><h2>${over ? 'Final table' : T.done ? 'Standings' : 'The field'}</h2></div>
    <div class="ac-gtable-wrap"><table class="ac-gtable"><thead><tr><th>${P > 1 ? 'Player' : 'Game'}</th>${P > 1 ? G.legs.map((l, k) => `<th title="${esc(GAME[l.game].name)}">${k + 1}</th>`).join('') + '<th>Total</th>' : '<th>Score</th>'}</tr></thead><tbody>
      ${P > 1 ? order.map(i => {
        const move = prevPlaces && !over ? prevPlaces[i] - T.places[i] : 0;
        return `<tr><td style="border-left:4px solid ${G.players[i].color}"><b>${T.places[i]}. ${esc(G.players[i].name)}</b>${move > 0 ? ` <span style="color:var(--good)">▲${move}</span>` : move < 0 ? ` <span style="color:var(--danger)">▼${-move}</span>` : ''}</td>
          ${G.legs.map(l => (l.result ? `<td class="${l.result.places[i] === 1 ? 'p1' : ''}">${placePoints(l.result.places[i], P)}</td>` : '<td>·</td>')).join('')}<td class="tot">${T.totals[i]}</td></tr>`;
      }).join('') : G.legs.map(l => `<tr><td>${esc(GAME[l.game].name)}</td><td>${l.result ? `${l.result.points[0]}${l.result.summary ? ` <small style="color:var(--chalk-dim)">${esc(l.result.summary)}</small>` : ''}` : '·'}</td></tr>`).join('') + `<tr><td><b>Total</b></td><td class="tot">${T.totals[0]} / ${G.legs.length * 100}</td></tr>`}
    </tbody></table></div>

    <div class="ac-end">
      ${over ? `${G.daily ? '<button class="btn" data-g="share">Share</button><button class="btn-ghost" data-g="daily">Daily challenges</button>' : '<button class="btn" data-g="new">New Gauntlet</button>'}<button class="btn-quiet" data-g="home">Arcade</button>`
        : `<button class="btn btn-xl" data-g="play">${T.done ? 'Next' : 'First'}: ${esc(GAME[G.legs[next].game].name)}</button><button class="btn-quiet" data-g="home">Arcade</button>`}
    </div>
  </div>`;

  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-g]');
    if (!b) return;
    const act = b.dataset.g;
    if (act === 'home') ctx.go('home');
    else if (act === 'daily') ctx.go('arcade', { view: 'daily' });
    else if (act === 'new') ctx.go('arcade', { view: 'setup', game: 'gauntlet' });
    else if (act === 'share') {
      const text = G.shareText || '';
      try { await navigator.clipboard.writeText(text); toast('Copied. Paste it anywhere.'); } catch { modal(`<h2>Share</h2><textarea rows="8" readonly>${esc(text)}</textarea>`); }
    } else if (act === 'abandon') {
      const m = modal(`<h2>End this Gauntlet?</h2><p>Games played so far stay in your records. The Gauntlet itself won’t count.</p><div class="actions"><button class="btn" data-ok>End it</button><button class="btn-quiet" data-no>Keep going</button></div>`, { label: 'End Gauntlet' });
      m.el.addEventListener('click', ev => {
        if (ev.target.closest('[data-no]')) m.close();
        if (ev.target.closest('[data-ok]')) { m.close(); A.gauntlet = null; A.session = null; store.save(); ctx.go('home'); }
      });
    } else if (act === 'play') {
      b.disabled = true;
      await playLeg(ctx, G, next).catch(err => { b.disabled = false; ctx.fail(err); });
    }
  });
  if (over && !G.celebrated) {
    G.celebrated = true;
    store.save();
    setTimeout(() => { confetti(T.winners.map(i => G.players[i].color)); ctx.sfx.win(); }, 300);
  }
  return null;
}

function placesFromTotals(row) {
  const order = row.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
  const out = [];
  let place = 0;
  order.forEach(([v, i], n) => { if (n === 0 || v !== order[n - 1][0]) place = n + 1; out[i] = place; });
  return out;
}

async function playLeg(ctx, G, k) {
  const game = G.legs[k].game;
  const ref = { gauntlet: G.id, leg: k };
  const seed = G.daily ? dailySeedFor(`gauntlet-${k}`, G.daily.key) : null;
  if (game === 'line' || game === 'rank') {
    await startLegacy(ctx, game, { players: G.players, level: G.level, seed, ref });
    return;
  }
  const mod = await loadGame(game);
  const defaults = Object.fromEntries(mod.SETTINGS.map(s => [s.id, s.def]));
  const settings = { ...defaults, ...(mod.GAUNTLET || {}), ...(G.players.length === 1 ? mod.GAUNTLET_SOLO || {} : {}) };
  newSession(game, { players: G.players, level: G.level, filters: G.filters, settings, seed: seed ?? undefined, gauntlet: { id: G.id, leg: k }, daily: null });
  ctx.go('arcade', { view: 'play' });
}

function finishGauntlet(G, T) {
  G.done = true;
  const P = G.players.length;
  if (!G.filed) {
    G.filed = true;
    recordGauntlet(G.players, T, null);
    const allNine = CORE_GAMES.every(id => G.legs.some(l => l.game === id));
    for (const w of T.winners) {
      if (T.winners.length !== 1) break;
      if (P > 1 && allNine) unlock(G.players[w].name, 'knows-ball');
      if (P > 1 && G.legs.length >= 3 && G.legs.every(l => l.result.winners.length === 1 && l.result.winners[0] === w)) unlock(G.players[w].name, 'undefeated');
    }
    if (P === 1 && allNine && T.totals[0] >= G.legs.length * 60) unlock(G.players[0].name, 'knows-ball');
    if (G.daily) {
      const lines = G.legs.map(l => `${GAME[l.game].name}: ${bar(l.result.points[0])}`);
      G.shareText = shareText('gauntlet', G.daily.key, lines, `${T.totals[0]} / ${G.legs.length * 100}`);
      import('./records.js').then(m => m.recordDaily(G.players[0].name, 'gauntlet', G.daily.key, { points: Math.round(T.totals[0] / G.legs.length), summary: `${T.totals[0]} / ${G.legs.length * 100}`, share: G.shareText }));
    }
  }
  const A = arcade();
  A.history.unshift({ game: 'gauntlet', name: 'NFL Gauntlet', when: Date.now(), players: G.players.map(p => p.name), winners: T.winners.map(i => G.players[i].name), summary: `${G.legs.length} games` });
  A.history = A.history.slice(0, 30);
  store.save();
}

const bar = pts => '🟩'.repeat(Math.round(pts / 20)) + '⬜'.repeat(5 - Math.round(pts / 20));

function finalHTML(G, T) {
  const P = G.players.length;
  const names = T.winners.map(i => G.players[i].name);
  const c = T.comeback;
  const consist = P > 1 ? G.players.map((p, i) => [i, T.consistency[i]]).sort((a, b) => a[1] - b[1])[0] : null;
  const acc = G.players.map((p, i) => [i, T.accuracy[i]]).filter(([, a]) => a !== null).sort((a, b) => b[1] - a[1]);
  return `<section class="ac-verdict good" style="--c:${G.players[T.winners[0]].color}">
      <p class="kicker">${P > 1 ? 'Gauntlet champion' : 'Gauntlet complete'}</p>
      <h2>${P > 1 ? `${esc(names.join(' & '))}${names.length > 1 ? ' share it' : ''}` : `${T.totals[0]} of ${G.legs.length * 100}`}</h2>
      <div class="ac-kpis">
        ${P > 1 ? `<span><b>${T.totals[T.winners[0]]}</b>points</span>` : ''}
        ${c && P > 1 ? `<span><b>${c.gap}</b>point comeback by ${esc(G.players[c.by].name)}</span>` : ''}
        ${consist ? `<span><b>${esc(G.players[consist[0]].name)}</b>most consistent</span>` : ''}
        ${acc.length ? `<span><b>${Math.round(acc[0][1] * 100)}%</b>best accuracy (${esc(G.players[acc[0][0]].name)})</span>` : ''}
      </div>
    </section>
    <h3 class="ac-sub">${P > 1 ? 'Game winners' : 'Game by game'}</h3>
    <ol class="ac-log-list">${T.gameWinners.map((gw, k) => `<li><b>${esc(GAME[gw.game].name)}</b> · ${P > 1 ? esc(gw.winners.map(i => G.players[i].name).join(' & ')) : `${G.legs[k].result.points[0]} points`}</li>`).join('')}</ol>
    ${P > 1 ? `<h3 class="ac-sub">Head to head</h3><div class="ac-gtable-wrap"><table class="ac-gtable"><thead><tr><th></th>${G.players.map(p => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${G.players.map((p, i) => `<tr><td><b>${esc(p.name)}</b></td>${G.players.map((q, j) => `<td>${i === j ? '—' : `${T.h2h[i][j]}–${T.h2h[j][i]}`}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}`;
}

export { FORMATS };
