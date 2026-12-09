// The daily hub: today's six challenges, streaks and spoiler-free sharing.

import { store, PLAYER_COLORS } from '../store.js';
import { esc, todayKey } from '../util.js';
import { toast, modal } from '../ui/components.js';
import { GAME, CORE_GAMES } from './catalog.js';
import { arcade, newSession, namedPlayers } from './session.js';
import { DAILY_TYPES, DAILY, mixFor, dailySeedFor, dailyDone, streakFor, dailyRngFor } from './dailies.js';
import { dailyResult } from './records.js';
import { gauntletLegs } from './logic.js';
import { startLegacy } from './bridge.js';
import { newGauntlet } from './gauntlet.js';
import { gameBadge, loadGame } from '../ui/arcade.js';
import { GAME_ICONS } from './icons.js';

export function render(ctx, opts = {}) {
  const A = arcade();
  const root = ctx.root;
  const key = todayKey();
  if (!A.players[0]) A.players.push({ name: '', color: PLAYER_COLORS[0] });
  const paint = () => {
    const me = A.players[0].name.trim();
    const mix = mixFor(key);
    root.innerHTML = `<div class="wrap screen ac-screen" style="--ac:var(--first-down)">
      <header class="ac-title">${gameBadge({ accent: 'var(--first-down)', icon: 'daily' })}<div><p class="kicker">${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</p><h1>Daily challenges</h1>
        <p class="ac-tag">Same puzzles for everyone today, seeded by the date. Solo, and saved on this device under your name.</p></div></header>
      <div class="ac-card" style="max-width:520px"><label class="ac-h" for="me">Your name</label>
        <div class="ac-player" style="--c:${A.players[0].color}"><span class="ac-swatch"></span><input id="me" type="text" maxlength="18" value="${esc(me)}" placeholder="Name for your streaks" autocomplete="off"></div></div>
      <div class="sec-title"><h2>Today</h2></div>
      <div class="ac-daily-strip">${DAILY_TYPES.map(t => {
        const done = me && dailyDone(me, t.id, key);
        const streak = me ? streakFor(me, t.id, key) : 0;
        const r = me && t.id !== 'line' ? dailyResult(me, t.id, key) : null;
        const sub = t.id === 'mix' ? `Today: ${GAME[mix.game].name}` : t.blurb;
        return `<div class="ac-daily ${done ? 'done' : ''}">
          <span class="st">${done ? `Done${r ? ` · ${r.points} pts` : ''}` : 'Not played'}${streak ? ` · ${streak}-day streak` : ''}</span>
          <b>${esc(t.name)}</b><span>${esc(sub)}</span>
          <div class="ac-actions" style="margin-top:6px">${done && r?.share ? `<button class="btn-quiet" data-share="${t.id}">Share</button>` : ''}<button class="${done ? 'btn-quiet' : 'btn-ghost'}" data-play="${t.id}">${done ? 'Play again (not scored)' : 'Play'}</button></div>
        </div>`;
      }).join('')}</div>
      <p class="ac-note" style="margin-top:14px">Only your first run each day counts for streaks and records. Share text never names players or stats, so it won’t spoil the puzzle.</p>
    </div>`;
  };
  paint();
  root.addEventListener('input', e => {
    if (e.target.id === 'me') { A.players[0].name = e.target.value; store.save(); }
  });
  root.addEventListener('change', e => { if (e.target.id === 'me') paint(); });
  root.addEventListener('click', async e => {
    const sh = e.target.closest('[data-share]');
    if (sh) {
      const r = dailyResult(A.players[0].name.trim(), sh.dataset.share, key);
      const text = r?.share || '';
      try { await navigator.clipboard.writeText(text); toast('Copied. Paste it anywhere.'); } catch { modal(`<h2>Share</h2><textarea rows="8" readonly>${esc(text)}</textarea>`); }
      return;
    }
    const b = e.target.closest('[data-play]');
    if (!b) return;
    const me = A.players[0].name.trim();
    if (!me) { toast('Add your name first, so your streak has somewhere to live'); root.querySelector('#me')?.focus(); return; }
    b.disabled = true;
    try { await playDaily(ctx, b.dataset.play, key); } catch (err) { b.disabled = false; ctx.fail(err); }
  });
  if (opts.pick && A.players[0].name.trim() && !dailyDone(A.players[0].name.trim(), opts.pick, key)) {
    const b = root.querySelector(`[data-play="${opts.pick}"]`);
    b?.focus();
  }
  return null;
}

export async function playDaily(ctx, type, key) {
  const A = arcade();
  const me = namedPlayers([A.players[0]]);
  const t = DAILY[type];
  const ref = { daily: { type, key } };
  if (type === 'line') {
    // The original Daily Drive: Line to Gain's own daily mode.
    ctx.go('lobby', { mode: 'daily' });
    return;
  }
  if (type === 'rank') {
    await startLegacy(ctx, 'rank', { players: me, level: 'pro', seed: dailySeedFor('rank', key), ref });
    return;
  }
  if (type === 'gauntlet') {
    const legs = gauntletLegs('daily', dailyRngFor('gauntlet', key), { games: CORE_GAMES.filter(g => g !== 'line' && g !== 'rank') });
    A.gauntlet = newGauntlet({ format: 'daily', players: me, level: 'pro', filters: { era: null, positions: null, season: 'any', teams: null, activeOnly: false, includeCurrent: false }, legs, seed: dailySeedFor('gauntlet', key), daily: { key } });
    A.session = null;
    store.save();
    ctx.go('arcade', { view: 'gauntlet' });
    return;
  }
  const pick = type === 'mix' ? mixFor(key) : { game: t.game, settings: t.settings };
  const mod = await loadGame(pick.game);
  const defaults = Object.fromEntries(mod.SETTINGS.map(s => [s.id, s.def]));
  newSession(pick.game, {
    players: me, level: 'pro',
    // Dailies ignore the in-progress season so a mid-week stat update can't change the puzzle.
    filters: { era: null, positions: null, season: 'any', teams: null, activeOnly: false, includeCurrent: false },
    settings: { ...defaults, ...(mod.GAUNTLET_SOLO || {}), ...(pick.settings || {}) },
    seed: dailySeedFor(type, key), daily: { type, key },
  });
  ctx.go('arcade', { view: 'play' });
}

export { GAME_ICONS };
