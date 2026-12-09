// The arcade screen: game setup, the host every game plays inside, records.
// Game modules (js/arcade/games/*.js) load on demand and only see the `view`
// object built here, so the host owns saving, records and navigation.

import { store, PLAYER_COLORS } from '../store.js';
import { esc, fmt, plural, todayKey } from '../util.js';
import { modal, toast, confetti, avatar } from './components.js';
import { GAME, GAMES, LEVELS, LEVEL_IDS, PRESETS, POS_GROUPS, defaultFilters } from '../arcade/catalog.js';
import { GAME_ICONS } from '../arcade/icons.js';
import { arcade, newSession, namedPlayers, effectiveFilters, rngFor, rememberResult } from '../arcade/session.js';
import { recordGame, unlock, best, recordDaily, arcadeProfile, ACHIEVEMENTS, exportProfiles, importProfiles } from '../arcade/records.js';
import { FRANCHISES } from '../data.js';
import { shareText } from '../arcade/dailies.js';

const loaders = {
  shot: () => import('../arcade/games/shot.js'),
  lms: () => import('../arcade/games/lms.js'),
  feud: () => import('../arcade/games/feud.js'),
  spot: () => import('../arcade/games/spot.js'),
  whoami: () => import('../arcade/games/whoami.js'),
  battles: () => import('../arcade/games/battles.js'),
  connect: () => import('../arcade/games/connect.js'),
};
export const loadGame = id => loaders[id]();

export function render(ctx, opts = {}) {
  const view = opts.view || 'setup';
  if (view === 'play') return renderPlay(ctx);
  if (view === 'records') return renderRecords(ctx);
  if (view === 'gauntlet' || (view === 'setup' && opts.game === 'gauntlet')) {
    let off = null;
    import('../arcade/gauntlet.js').then(m => { off = m.render(ctx, opts); }).catch(ctx.fail);
    return () => off?.();
  }
  if (view === 'daily') {
    let off = null;
    import('../arcade/daily.js').then(m => { off = m.render(ctx, opts); }).catch(ctx.fail);
    return () => off?.();
  }
  return renderSetup(ctx, opts.game);
}

// ---------------------------------------------------------------- pieces

export const pips = n => `<span class="ac-pips" aria-label="Difficulty ${n} of 4">${[1, 2, 3, 4].map(k => `<i class="${k <= n ? 'on' : ''}"></i>`).join('')}</span>`;

export function gameBadge(g) {
  return `<span class="ac-gicon" style="--ac:${g.accent}">${GAME_ICONS[g.icon]}</span>`;
}

function settingsDefaults(list) {
  return Object.fromEntries((list || []).map(s => [s.id, s.def]));
}

// Settings rows: [{ id, label, options: [[value, label]], def, when?(settings, P) }]
export function settingsHTML(list, values, P) {
  return list.filter(s => !s.when || s.when(values, P)).map(s => `
    <div class="ac-set" data-set="${s.id}">
      <span class="ac-set-label">${esc(s.label)}${s.help ? `<small>${esc(s.help)}</small>` : ''}</span>
      <div class="seg" role="radiogroup" aria-label="${esc(s.label)}">
        ${s.options.map(([v, label]) => `<button role="radio" aria-checked="${values[s.id] === v}" data-v="${esc(JSON.stringify(v))}">${esc(label)}</button>`).join('')}
      </div>
    </div>`).join('');
}

export function wireSettings(root, list, values, onChange) {
  root.addEventListener('click', e => {
    const b = e.target.closest('.ac-set .seg button');
    if (!b) return;
    const id = b.closest('.ac-set').dataset.set;
    values[id] = JSON.parse(b.dataset.v);
    onChange?.(id);
  });
}

export function playersHTML(list, max, { min = 1 } = {}) {
  return `<div class="ac-players">${list.map((p, i) => `
      <div class="ac-player" style="--c:${p.color}">
        <button class="ac-swatch" data-color="${i}" aria-label="Change color for player ${i + 1}"></button>
        <input type="text" maxlength="18" value="${esc(p.name)}" placeholder="Player ${i + 1}" data-name="${i}" aria-label="Player ${i + 1} name" autocomplete="off">
        ${list.length > min ? `<button class="ac-x-btn" data-drop="${i}" aria-label="Remove player ${i + 1}">×</button>` : ''}
      </div>`).join('')}
      ${list.length < max ? `<button class="btn-quiet ac-add" data-add>+ Add player</button>` : ''}
    </div>`;
}

export function wirePlayers(host, list, max, repaint) {
  host.addEventListener('input', e => {
    const k = e.target.dataset.name;
    if (k !== undefined) { list[+k].name = e.target.value; store.save(); }
  });
  host.addEventListener('click', e => {
    const b = e.target.closest('[data-color],[data-drop],[data-add]');
    if (!b) return;
    if (b.dataset.color !== undefined) {
      const p = list[+b.dataset.color];
      const used = new Set(list.map(x => x.color));
      const start = PLAYER_COLORS.indexOf(p.color);
      for (let k = 1; k <= PLAYER_COLORS.length; k++) {
        const c = PLAYER_COLORS[(start + k) % PLAYER_COLORS.length];
        if (!used.has(c)) { p.color = c; break; }
      }
    } else if (b.dataset.drop !== undefined) list.splice(+b.dataset.drop, 1);
    else if (list.length < max) {
      const used = new Set(list.map(x => x.color));
      list.push({ name: '', color: PLAYER_COLORS.find(c => !used.has(c)) || PLAYER_COLORS[list.length % PLAYER_COLORS.length] });
    }
    store.save();
    repaint();
  });
}

export function levelHTML(level) {
  return `<div class="ac-levels" role="radiogroup" aria-label="Difficulty">${LEVEL_IDS.map(id => `
    <button class="ac-level ${id === level ? 'on' : ''}" role="radio" aria-checked="${id === level}" data-level="${id}">
      <b>${esc(LEVELS[id].name)}</b>${pips(LEVELS[id].pips)}<small>${esc(LEVELS[id].blurb)}</small>
    </button>`).join('')}</div>`;
}

export function filtersHTML(A, D) {
  const F = A.filters;
  const now = D.meta.current;
  const years = [];
  for (let y = 1999; y <= now; y++) years.push(y);
  const opt = (v, cur) => `<option value="${v}" ${String(cur ?? '') === String(v) ? 'selected' : ''}>${v || 'Any'}</option>`;
  return `<div class="ac-presets" role="radiogroup" aria-label="Preset">${Object.entries(PRESETS).map(([id, p]) => `
      <button class="ac-chip ${A.preset === id && !A.custom ? 'on' : ''}" data-preset="${id}" title="${esc(p.blurb)}">${esc(p.name)}</button>`).join('')}
      <button class="ac-chip ${A.custom ? 'on' : ''}" data-custom>Custom…</button>
    </div>
    ${A.custom ? `<div class="ac-custom">
      <label>From <select data-f="from">${opt('', F.era?.[0])}${years.map(y => opt(y, F.era?.[0])).join('')}</select></label>
      <label>Through <select data-f="to">${opt('', F.era?.[1])}${years.map(y => opt(y, F.era?.[1])).join('')}</select></label>
      <div class="ac-pos">${Object.keys(POS_GROUPS).map(g => `<label><input type="checkbox" data-pos="${g}" ${!F.positions || F.positions.includes(g) ? 'checked' : ''}> ${g}</label>`).join('')}</div>
      <div class="seg" role="radiogroup" aria-label="Games">${[['any', 'All games'], ['reg', 'Regular season'], ['post', 'Playoffs']].map(([v, l]) => `<button role="radio" aria-checked="${F.season === v}" data-season="${v}">${l}</button>`).join('')}</div>
      <label><input type="checkbox" data-f="active" ${F.activeOnly ? 'checked' : ''}> Active players only</label>
      <label><input type="checkbox" data-f="current" ${F.includeCurrent !== false ? 'checked' : ''}> Include ${now} season so far</label>
      <details class="ac-teams"><summary>Franchises${F.teams?.length ? ` (${F.teams.length})` : ': all'}</summary>
        <div>${FRANCHISES.map(t => `<label><input type="checkbox" data-team="${t}" ${F.teams?.includes(t) ? 'checked' : ''}> ${t}</label>`).join('')}</div>
      </details>
      <p class="ac-note">Stats by season run from 1999. Rosters, drafts and all-time career totals reach further back.</p>
    </div>` : ''}`;
}

export function wireFilters(host, A, repaint) {
  host.addEventListener('click', e => {
    const p = e.target.closest('[data-preset]');
    if (p) {
      A.preset = p.dataset.preset;
      A.custom = false;
      if (PRESETS[A.preset].level) A.level = PRESETS[A.preset].level;
      store.save();
      repaint();
      return;
    }
    if (e.target.closest('[data-custom]')) {
      A.custom = !A.custom;
      if (A.custom) A.filters = { ...defaultFilters(), ...(PRESETS[A.preset]?.filters || {}) };
      store.save();
      repaint();
      return;
    }
    const s = e.target.closest('[data-season]');
    if (s) { A.filters.season = s.dataset.season; store.save(); repaint(); }
  });
  host.addEventListener('change', e => {
    const t = e.target;
    const F = A.filters;
    if (t.dataset.f === 'from' || t.dataset.f === 'to') {
      const from = host.querySelector('[data-f="from"]').value;
      const to = host.querySelector('[data-f="to"]').value;
      F.era = from || to ? [from ? +from : 1999, to ? +to : null] : null;
      if (F.era && F.era[1] && F.era[1] < F.era[0]) F.era = [F.era[1], F.era[0]];
    } else if (t.dataset.f === 'active') F.activeOnly = t.checked;
    else if (t.dataset.f === 'current') F.includeCurrent = t.checked;
    else if (t.dataset.pos) {
      const on = [...host.querySelectorAll('[data-pos]')].filter(x => x.checked).map(x => x.dataset.pos);
      F.positions = on.length === Object.keys(POS_GROUPS).length || !on.length ? null : on;
    } else if (t.dataset.team) {
      const on = [...host.querySelectorAll('[data-team]')].filter(x => x.checked).map(x => x.dataset.team);
      F.teams = on.length ? on : null;
    }
    store.save();
  });
}

// ---------------------------------------------------------------- setup

function renderSetup(ctx, gameId) {
  const g = GAME[gameId];
  if (!g) { ctx.go('home'); return null; }
  if (g.legacy) { ctx.go('lobby', { mode: g.legacy }); return null; }
  const A = arcade();
  const root = ctx.root;
  root.innerHTML = `<div class="wrap screen ac-screen" style="--ac:${g.accent}"><p class="kicker">Loading ${esc(g.name)}…</p></div>`;
  let mod = null;
  let alive = true;
  loadGame(gameId).then(m => { if (alive) { mod = m; paint(); } }).catch(ctx.fail);

  function paint() {
    const settings = { ...settingsDefaults(mod.SETTINGS), ...(A.settings[gameId] || {}) };
    A.settings[gameId] = settings;
    const [lo, hi] = g.players;
    if (A.players.length > hi) A.players.length = hi;
    while (A.players.length < lo) A.players.push({ name: '', color: PLAYER_COLORS[A.players.length] });
    const P = A.players.length;
    const named = A.players.map(p => p.name.trim()).filter(Boolean);
    const bests = named.map(n => [n, arcadeProfile(n)]).filter(([, a]) => a && (a.games[gameId]?.played || Object.keys(a.bests).some(k => k.startsWith(gameId))));
    root.innerHTML = `<div class="wrap screen ac-screen" style="--ac:${g.accent}">
      <header class="ac-title">
        ${gameBadge(g)}
        <div><p class="kicker">NFL Trivia Arcade</p><h1>${esc(g.name)}</h1><p class="ac-tag">${esc(g.tag)} ${esc(g.blurb)}</p>
        <p class="ac-meta">${g.players[0]}–${g.players[1]} players · ${g.minutes} min · ${pips(g.level)}</p></div>
      </header>
      <div class="ac-setup">
        <section class="ac-card">
          <h2 class="ac-h">Players</h2>
          <div id="players">${playersHTML(A.players, hi, { min: lo })}</div>
          ${mod.soloNote ? `<p class="ac-note">${esc(P === 1 ? mod.soloNote : mod.multiNote || '')}</p>` : ''}
          <h2 class="ac-h">Difficulty</h2>
          <div id="level">${levelHTML(A.level)}</div>
          ${g.filters === false ? '' : `<h2 class="ac-h">Players and eras</h2><div id="filters">${filtersHTML(A, ctx.D)}</div>`}
        </section>
        <section class="ac-card">
          <h2 class="ac-h">Game settings</h2>
          <div id="settings">${settingsHTML(mod.SETTINGS, settings, P)}</div>
          <h2 class="ac-h">How to play</h2>
          <ol class="ac-how">${mod.HOW.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
          ${bests.length ? `<h2 class="ac-h">Records</h2><div class="ac-bests">${bests.map(([n, a]) => {
            const gg = a.games[gameId] || { played: 0, won: 0 };
            const bs = (mod.BESTS || []).filter(b => a.bests[b.key]).map(b => `${b.label}: <b>${esc(b.fmt ? b.fmt(a.bests[b.key].value) : a.bests[b.key].value)}</b>`);
            return `<p><b>${esc(n)}</b> · ${gg.played} ${plural(gg.played, 'game', 'games')}, ${gg.won} ${plural(gg.won, 'win', 'wins')}${bs.length ? ` · ${bs.join(' · ')}` : ''}</p>`;
          }).join('')}</div>` : ''}
        </section>
      </div>
      <div class="ac-go">
        <button class="btn btn-xl" id="start">${P === 1 ? 'Start solo' : `Start · ${P} players`}</button>
        <button class="btn-quiet" id="back">Back to the arcade</button>
      </div>
    </div>`;
  }

  root.addEventListener('click', e => {
    if (!mod) return;
    const lv = e.target.closest('[data-level]');
    if (lv) { A.level = lv.dataset.level; store.save(); paint(); return; }
    if (e.target.closest('#back')) { ctx.go('home'); return; }
    if (e.target.closest('#start')) { start(); }
  });
  // Players, filters and settings each repaint the whole card: cheap, and keeps conditional rows right.
  const host = root;
  wirePlayers(host, A.players, g.players[1], () => paint());
  wireFilters(host, A, () => paint());
  host.addEventListener('click', e => {
    const b = e.target.closest('.ac-set .seg button');
    if (!b || !mod) return;
    const id = b.closest('.ac-set').dataset.set;
    A.settings[gameId][id] = JSON.parse(b.dataset.v);
    store.save();
    paint();
  });

  function start() {
    const players = namedPlayers(A.players);
    newSession(gameId, {
      players, level: A.level, filters: effectiveFilters(A), settings: { ...A.settings[gameId] },
    });
    ctx.sfx.whistle();
    ctx.go('arcade', { view: 'play' });
  }
  return () => { alive = false; };
}

// ---------------------------------------------------------------- play host

function renderPlay(ctx) {
  const A = arcade();
  const s = A.session;
  if (!s) { ctx.go('home'); return null; }
  const g = GAME[s.game];
  const root = ctx.root;
  root.innerHTML = `<div class="wrap screen ac-screen" style="--ac:${g.accent}"><p class="kicker">Loading ${esc(g.name)}…</p></div>`;
  const timers = new Set();
  const cleanups = [];
  let gone = false;
  const view = makeView(ctx, s, timers, cleanups, () => gone);
  loadGame(s.game).then(async mod => {
    if (gone) return;
    view.mod = mod;
    const off = await mod.render(view);
    if (typeof off === 'function') cleanups.push(off);
  }).catch(err => ctx.fail(err));

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-arcade]');
    if (!b) return;
    const act = b.dataset.arcade;
    if (act === 'again') {
      const fresh = newSession(s.game, { players: s.players, level: s.level, filters: s.filters, settings: s.settings });
      ctx.go('arcade', { view: 'play', id: fresh.id });
    } else if (act === 'setup') {
      A.session = null;
      store.save();
      ctx.go('arcade', { view: 'setup', game: s.game });
    } else if (act === 'home') {
      if (s.done) A.session = null;
      store.save();
      ctx.go('home');
    } else if (act === 'next-leg') {
      A.session = null;
      store.save();
      ctx.go('arcade', { view: 'gauntlet' });
    } else if (act === 'daily') {
      A.session = null;
      store.save();
      ctx.go('arcade', { view: 'daily' });
    } else if (act === 'quit') {
      const m = modal(`<h2>Leave this game?</h2><p>${s.gauntlet ? 'You’ll go back to the Gauntlet and can replay this game from the start.' : 'This game won’t be saved.'}</p>
        <div class="actions"><button class="btn" data-ok>Leave</button><button class="btn-quiet" data-no>Keep playing</button></div>`, { label: 'Leave game' });
      m.el.addEventListener('click', ev => {
        if (ev.target.closest('[data-no]')) m.close();
        if (ev.target.closest('[data-ok]')) {
          m.close();
          A.session = null;
          store.save();
          ctx.go(s.gauntlet ? 'arcade' : 'home', s.gauntlet ? { view: 'gauntlet' } : {});
        }
      });
    } else if (act === 'how') {
      modal(`<h2>${esc(g.name)}</h2><ol class="ac-how">${(view.mod?.HOW || []).map(x => `<li>${esc(x)}</li>`).join('')}</ol>`, { label: 'How to play' });
    }
  });

  return () => {
    gone = true;
    timers.forEach(clearTimeout);
    cleanups.forEach(f => { try { f(); } catch { /* screen gone */ } });
  };
}

function makeView(ctx, s, timers, cleanups, isGone) {
  const g = GAME[s.game];
  let lastTickSave = 0;
  return {
    D: ctx.D, ctx, root: ctx.root, s, g, players: s.players, P: s.players.length, level: s.level, settings: s.settings,
    sfx: ctx.sfx,
    gone: isGone,
    save: () => store.save(),
    // Clocks call this every tick; it writes at most once a second so a
    // reload can't hand back time.
    saveSoon: () => { const now = Date.now(); if (now - lastTickSave >= 1000) { lastTickSave = now; store.save(); } },
    rng: (k = 0, salt = '') => rngFor(s, k, salt),
    later(fn, ms) {
      const t = setTimeout(() => { timers.delete(t); if (!isGone()) fn(); }, ms);
      timers.add(t);
      return t;
    },
    onCleanup: fn => cleanups.push(fn),
    fail: ctx.fail,
    // Filters and level for round k. Complete chaos rolls them per round.
    filtersFor(k) {
      if (!s.filters.chaos) return { level: s.level, filters: s.filters };
      const rng = rngFor(s, k, 'chaos');
      const pid = rng.pick(Object.keys(PRESETS).filter(x => x !== 'chaos'));
      return { level: rng.pick(LEVEL_IDS), filters: { ...defaultFilters(), ...PRESETS[pid].filters }, preset: PRESETS[pid].name };
    },
    head({ round = '', score = '' } = {}) {
      const lvl = LEVELS[s.level]?.name || '';
      return `<header class="ac-bar">
        <span class="ac-bar-id">${gameBadge(g)}<span><b>${esc(g.name)}</b><small>${esc([s.daily ? 'Daily' : '', s.gauntlet ? 'Gauntlet' : '', lvl, round].filter(Boolean).join(' · '))}</small></span></span>
        <span class="ac-bar-score">${score}</span>
        <span class="ac-bar-act"><button class="btn-quiet" data-arcade="how" aria-label="How to play">?</button>${s.done ? '' : '<button class="btn-quiet" data-arcade="quit">Leave</button>'}</span>
      </header>`;
    },
    // Called once when the game ends: records, achievements, Gauntlet, daily.
    finish(result) {
      if (s.done) return s.unlocked || {};
      s.done = true;
      s.result = result;
      const unlocked = recordGame(s.game, s.players, result);
      rememberResult(s, { summary: result.summary, winners: result.winners.map(i => s.players[i].name) });
      if (s.gauntlet) {
        const G = arcade().gauntlet;
        if (G && G.id === s.gauntlet.id && G.legs[s.gauntlet.leg]) G.legs[s.gauntlet.leg].result = result;
      }
      if (s.daily) {
        const out = recordDaily(s.players[0].name, s.daily.type, s.daily.key, { points: result.points[0], summary: result.summary, share: shareText(s.daily.type, s.daily.key, [GAME[s.game].name, result.share || result.summary], '') });
        s.daily.streak = out.streak;
        if (out.fresh) toast(`Unlocked: ${out.fresh}`, 3200);
      }
      s.unlocked = unlocked;
      store.save();
      const names = Object.entries(unlocked).flatMap(([i, list]) => list.map(n => `${s.players[i].name}: ${n}`));
      if (names.length) toast(`Unlocked · ${names.join(' · ')}`, 3600);
      if (result.winners.length === 1 && (s.players.length > 1 || result.points[0] >= 60)) {
        setTimeout(() => { if (!isGone()) { confetti([s.players[result.winners[0]].color, g.accent]); ctx.sfx.win(); } }, 250);
      }
      return unlocked;
    },
    unlock(i, id) {
      const name = unlock(s.players[i].name, id);
      if (name) toast(`${s.players[i].name} unlocked ${name}`, 3200);
    },
    best: (i, key, value, opts) => best(s.players[i].name, `${s.game}:${key}`, value, opts),
    endActions(extra = '') {
      if (s.gauntlet) return `<div class="ac-end">${extra}<button class="btn" data-arcade="next-leg">Gauntlet standings</button></div>`;
      if (s.daily) return `<div class="ac-end">${extra}<button class="btn" data-arcade="daily">Daily challenges</button><button class="btn-quiet" data-arcade="home">Arcade</button></div>`;
      return `<div class="ac-end">${extra}<button class="btn" data-arcade="again">Play again</button><button class="btn-ghost" data-arcade="setup">Change settings</button><button class="btn-quiet" data-arcade="home">Arcade</button></div>`;
    },
  };
}

// ---------------------------------------------------------------- records

function renderRecords(ctx) {
  const root = ctx.root;
  const paint = () => {
    const profs = Object.values(store.profiles).filter(p => p && p.name).sort((a, b) => (b.games || 0) - (a.games || 0));
    root.innerHTML = `<div class="wrap screen ac-screen" style="--ac:var(--first-down)">
      <header class="ac-title">${gameBadge({ accent: 'var(--first-down)', icon: 'trophy' })}<div><p class="kicker">Saved on this device</p><h1>Arcade records</h1>
        <p class="ac-tag">One profile per player name. Export to move them to another phone, or import a friend’s.</p></div></header>
      <div class="row ac-io"><button class="btn-ghost" id="exp">Export profiles</button><label class="btn-quiet ac-file">Import profiles<input type="file" accept="application/json,.json" id="imp" hidden></label></div>
      ${profs.length ? profs.map(p => profileCard(p)).join('') : '<p class="empty">No profiles yet. Name your players in any game and their records start here.</p>'}
      <div class="sec-title"><h2>Achievements</h2></div>
      <div class="ac-achieve">${ACHIEVEMENTS.map(a => {
        const who = profs.filter(p => p.arcade?.achievements?.includes(a.id)).map(p => p.name);
        return `<div class="ac-badge ${who.length ? 'on' : ''}"><b>${esc(a.name)}</b><small>${esc(a.blurb)}</small>${who.length ? `<span>${who.map(esc).join(', ')}</span>` : ''}</div>`;
      }).join('')}</div>
    </div>`;
  };
  paint();
  root.addEventListener('click', e => {
    if (e.target.closest('#exp')) {
      const blob = new Blob([exportProfiles()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `line-to-gain-profiles-${todayKey()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
  });
  root.addEventListener('change', async e => {
    if (e.target.id !== 'imp' || !e.target.files[0]) return;
    try {
      const out = importProfiles(await e.target.files[0].text());
      toast(`Imported: ${out.added} new, ${out.merged} merged`);
      paint();
    } catch (err) {
      toast(err.message || 'That file couldn’t be read');
    }
  });
  return null;
}

function profileCard(p) {
  const A = p.arcade || { games: {}, achievements: [], bests: {}, h2h: {}, bestStreak: 0, gauntlets: 0, gauntletWins: 0 };
  const rows = GAMES.filter(g => g.id !== 'gauntlet').map(g => {
    let played;
    let won;
    if (g.id === 'line') { played = (p.rounds || 0) - (p.modeRounds?.blindrank || 0); won = (p.wins || 0) - (p.modeWins?.blindrank || 0); }
    else if (g.id === 'rank') { played = Math.max(p.modeRounds?.blindrank || 0, p.modeWins?.blindrank || 0); won = p.modeWins?.blindrank || 0; }
    else { played = A.games[g.id]?.played || 0; won = A.games[g.id]?.won || 0; }
    return { g, played: Math.max(0, played || 0), won: Math.max(0, won || 0) };
  }).filter(r => r.played);
  const total = rows.reduce((s, r) => s + r.played, 0);
  const wins = rows.reduce((s, r) => s + r.won, 0);
  const h2h = Object.values(A.h2h || {}).sort((a, b) => (b.w + b.l + b.t) - (a.w + a.l + a.t)).slice(0, 6);
  const bests = Object.entries(A.bests || {}).slice(0, 10);
  return `<section class="ac-card ac-prof-card">
    <h2 class="ac-h">${esc(p.name)}</h2>
    <p class="ac-kpis"><span><b>${total}</b> ${plural(total, 'game', 'games')}</span><span><b>${wins}</b> ${plural(wins, 'win', 'wins')}</span><span><b>${total ? Math.round((100 * wins) / total) : 0}%</b> win rate</span>
      <span><b>${Math.max(A.bestStreak || 0, p.bestStreak || 0)}</b> best streak</span><span><b>${A.gauntletWins || 0}/${A.gauntlets || 0}</b> Gauntlets won</span>
      <span><b>${A.achievements.length}</b> ${plural(A.achievements.length, 'achievement', 'achievements')}</span></p>
    ${rows.length ? `<div class="ac-modes">${rows.map(r => `<span style="--ac:${r.g.accent}">${GAME_ICONS[r.g.icon]}<b>${esc(r.g.name)}</b> ${r.won} of ${r.played} won</span>`).join('')}</div>` : ''}
    ${bests.length ? `<p class="ac-small">${bests.map(([k, b]) => `${esc(b.label || k)}: <b>${esc(fmt(b.value))}</b>`).join(' · ')}</p>` : ''}
    ${h2h.length ? `<p class="ac-small">Head to head: ${h2h.map(r => `vs ${esc(r.name)} ${r.w}-${r.l}${r.t ? `-${r.t}` : ''}`).join(' · ')}</p>` : ''}
  </section>`;
}

export { avatar, fmt };
