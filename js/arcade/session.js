// Arcade sessions: one game being played, saved after every move so a
// reload picks up where it stopped. A Gauntlet is a list of sessions.

import { store, PLAYER_COLORS } from '../store.js';
import { makeRng, hashSeed, uid, todayKey } from '../util.js';
import { defaultFilters, PRESETS, GAME } from './catalog.js';

export function arcade() {
  const S = store.state;
  if (!S.arcade) {
    S.arcade = {
      players: [{ name: '', color: PLAYER_COLORS[0] }, { name: '', color: PLAYER_COLORS[1] }],
      level: 'pro', preset: 'open', filters: defaultFilters(), settings: {}, session: null, gauntlet: null, history: [],
    };
  }
  const A = S.arcade;
  A.filters = { ...defaultFilters(), ...(A.filters || {}) };
  A.settings ||= {};
  A.history ||= [];
  return A;
}

// Filters for a session: the preset, then anything set by hand on top.
export function effectiveFilters(A) {
  const preset = PRESETS[A.preset] || PRESETS.open;
  return { ...defaultFilters(), ...(preset.filters || {}), ...(A.custom ? A.filters : {}) };
}

export function namedPlayers(list) {
  return list.map((p, i) => ({ name: (p.name || '').trim() || `Player ${i + 1}`, color: p.color || PLAYER_COLORS[i % PLAYER_COLORS.length] }));
}

export function newSession(game, { players, level, filters, settings, seed, gauntlet = null, daily = null }) {
  const A = arcade();
  const s = {
    id: uid(), game, players, level, filters, settings, seed: seed ?? Math.floor(Math.random() * 2 ** 31),
    created: Date.now(), data: null, done: false, result: null, gauntlet, daily,
  };
  A.session = s;
  store.save();
  return s;
}

// A game's own random stream: round k of a session always deals the same.
export function rngFor(session, k = 0, salt = '') {
  return makeRng(hashSeed(`ltg-arcade/${session.game}/${session.seed}/${k}/${salt}`));
}

export function dailySeed(type, key = todayKey()) {
  return hashSeed(`ltg-daily/${type}/${key}`);
}

export function saveSession() {
  store.save();
}

export function rememberResult(session, summary) {
  const A = arcade();
  A.history.unshift({ game: session.game, name: GAME[session.game]?.name, when: Date.now(), players: session.players.map(p => p.name), ...summary });
  A.history = A.history.slice(0, 30);
  store.save();
}
