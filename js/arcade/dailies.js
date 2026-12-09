// Daily challenges: the same seeded game for everyone on a date, solo.
// No backend: the seed is the date, results stay on this device.

import { store } from '../store.js';
import { norm, hashSeed, makeRng, todayKey } from '../util.js';
import { dailyResult, dailyStreak } from './records.js';

export const DAILY_TYPES = [
  { id: 'line', name: 'Daily Drive', blurb: 'Line to Gain: today’s line, same for everyone.', game: 'line' },
  { id: 'rank', name: 'Daily Rank', blurb: 'Blind Rank: today’s five, revealed in the same order.', game: 'rank' },
  { id: 'whoami', name: 'Daily Who Am I?', blurb: 'Three mystery players. Fewer clues, more points.', game: 'whoami', settings: { rounds: 3, mode: 'solo' } },
  { id: 'feud', name: 'Daily Feud', blurb: 'Two hidden top-10 boards, three strikes each.', game: 'feud', settings: { rounds: 2, size: 10, scoring: 'rank', timer: 0 } },
  { id: 'mix', name: 'Daily Mix', blurb: 'A different game every day.', game: null },
  { id: 'gauntlet', name: 'Daily Gauntlet', blurb: 'Four games back to back, one score.', game: 'gauntlet' },
];
export const DAILY = Object.fromEntries(DAILY_TYPES.map(t => [t.id, t]));

// The Daily Mix rotates through the games that play well solo.
const MIX = [
  ['shot', { rounds: 3, seconds: 90, strikes: 2, minBid: 3 }],
  ['spot', { rounds: 4, seconds: 0, noDup: false, penalty: 0 }],
  ['connect', { rounds: 4, anchors: 2, seconds: 0, answers: 1 }],
  ['lms', { lives: 3, strikes: 2, seconds: 20, shrink: true, swap: false }],
  ['battles', { roster: 5, format: 'snake', series: 1, reveal: 'preview' }],
];
export function mixFor(key = todayKey()) {
  const [game, settings] = MIX[hashSeed(`ltg-mix/${key}`) % MIX.length];
  return { game, settings };
}

export const dailySeedFor = (type, key = todayKey()) => hashSeed(`ltg-daily/${type}/${key}`);
export const dailyRngFor = (type, key) => makeRng(dailySeedFor(type, key));

export function dailyDone(name, type, key = todayKey()) {
  if (!name) return false;
  if (type === 'line') return !!store.profiles[norm(name)]?.dailies?.[key];
  return !!dailyResult(name, type, key);
}

export function streakFor(name, type, key = todayKey()) {
  if (type === 'line') return dailyStreak(store.profiles[norm(name)]?.dailies || {}, key);
  return dailyStreak(store.profiles[norm(name)]?.arcade?.dailies?.[type] || {}, key);
}

// Spoiler-free share text: no names, no stats, just how it went.
export function shareText(type, key, lines, total) {
  const t = DAILY[type];
  const date = new Date(`${key}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return [`Line to Gain · ${t.name} · ${date}`, ...lines, total, location.origin + location.pathname].filter(Boolean).join('\n');
}
