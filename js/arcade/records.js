// Arcade records, achievements, head-to-head and daily streaks, kept on the
// same local profiles as Line to Gain (one profile per player name).

import { store, profileFor } from '../store.js';
import { norm, todayKey } from '../util.js';
import { GAME } from './catalog.js';

export const ACHIEVEMENTS = [
  { id: 'sicko', name: 'Sicko', blurb: 'Identify a Sicko-level mystery player on the first clue.' },
  { id: 'encyclopedia', name: 'Walking Encyclopedia', blurb: 'Name 25 qualifying players in one category.' },
  { id: 'bluff', name: 'Called Your Bluff', blurb: 'Call “Prove it” in Call Your Shot and watch the bidder come up short.' },
  { id: 'deep-cut', name: 'Deep Cut', blurb: 'Submit the optimal Blind Spot answer.' },
  { id: 'perfect-board', name: 'Perfect Board', blurb: 'Clear a Stat Feud board without a strike.' },
  { id: 'dynasty', name: 'Dynasty', blurb: 'Win five multiplayer games in a row.' },
  { id: 'knows-ball', name: 'Knows Ball', blurb: 'Win a full NFL Gauntlet (every game).' },
  { id: 'undefeated', name: 'Undefeated', blurb: 'Win every game in a Gauntlet of three or more.' },
  { id: 'last-one', name: 'Last One Standing', blurb: 'Win Last Man Standing with one life left.' },
  { id: 'first-read', name: 'First Read', blurb: 'Identify any mystery player on the first clue.' },
  { id: 'connector', name: 'Connector', blurb: 'Find the rarest answer in a Connection round.' },
  { id: 'sweep', name: 'Clean Sweep', blurb: 'Win every battle in a Stat Battles matchup.' },
  { id: 'streak-7', name: 'Week of Dailies', blurb: 'Finish a daily challenge seven days running.' },
  { id: 'globetrotter', name: 'Globetrotter', blurb: 'Win a game in every arcade mode.' },
];
const BY_ID = Object.fromEntries(ACHIEVEMENTS.map(a => [a.id, a]));

function arcadeOf(prof) {
  if (!prof.arcade) {
    prof.arcade = { games: {}, streak: 0, bestStreak: 0, achievements: [], gauntlets: 0, gauntletWins: 0, bests: {}, h2h: {}, dailies: {} };
  }
  return prof.arcade;
}

// Award an achievement once. Returns its name when it's new.
export function unlock(name, id) {
  const prof = profileFor(name);
  if (!prof) return null;
  const A = arcadeOf(prof);
  if (A.achievements.includes(id)) return null;
  A.achievements.push(id);
  store.saveProfiles();
  return BY_ID[id]?.name || id;
}

// Track a "best" (higher is better unless lower: true). Returns true on a new best.
export function best(name, key, value, { lower = false, label = '' } = {}) {
  const prof = profileFor(name);
  if (!prof || value === null || value === undefined) return false;
  const A = arcadeOf(prof);
  const cur = A.bests[key];
  if (cur && (lower ? value >= cur.value : value <= cur.value)) return false;
  A.bests[key] = { value, label, date: todayKey() };
  store.saveProfiles();
  return true;
}

// A finished arcade game. result: { winners: [i], places: [n], points: [0-100], solo }
// Returns { [i]: [achievement names] } for anything unlocked by the totals.
export function recordGame(gameId, players, result) {
  const unlocked = {};
  const multi = players.length > 1;
  players.forEach((pl, i) => {
    const prof = profileFor(pl.name);
    if (!prof) return;
    const A = arcadeOf(prof);
    const g = A.games[gameId] || (A.games[gameId] = { played: 0, won: 0, points: 0 });
    g.played++;
    g.points += result.points?.[i] || 0;
    const won = multi ? result.winners.length === 1 && result.winners[0] === i : (result.points?.[i] || 0) >= 60;
    if (won) g.won++;
    if (multi) {
      A.streak = won ? A.streak + 1 : 0;
      A.bestStreak = Math.max(A.bestStreak, A.streak);
      players.forEach((o, j) => {
        if (j === i || !norm(o.name)) return;
        const key = norm(o.name);
        const rec = A.h2h[key] || (A.h2h[key] = { name: o.name, w: 0, l: 0, t: 0 });
        const a = result.places[i];
        const b = result.places[j];
        if (a < b) rec.w++; else if (a > b) rec.l++; else rec.t++;
      });
    }
    prof.games = (prof.games || 0) + 1;
    const fresh = [];
    if (A.streak >= 5 && !A.achievements.includes('dynasty')) { A.achievements.push('dynasty'); fresh.push('Dynasty'); }
    const modes = Object.keys(GAME).filter(id => id !== 'gauntlet');
    if (!A.achievements.includes('globetrotter') && modes.every(id => (A.games[id]?.won || 0) > 0 || (id === 'line' && prof.wins > 0) || (id === 'rank' && prof.modeWins?.blindrank > 0))) {
      A.achievements.push('globetrotter');
      fresh.push('Globetrotter');
    }
    unlocked[i] = fresh;
  });
  store.saveProfiles();
  return unlocked;
}

export function recordGauntlet(players, standings, perGame) {
  players.forEach((pl, i) => {
    const prof = profileFor(pl.name);
    if (!prof) return;
    const A = arcadeOf(prof);
    A.gauntlets++;
    if (standings.winners.length === 1 && standings.winners[0] === i) A.gauntletWins++;
  });
  store.saveProfiles();
  return perGame;
}

// Daily challenges: one result per type per date, and the running streak.
export function recordDaily(name, type, key, result) {
  const prof = profileFor(name);
  if (!prof) return { streak: 0 };
  const A = arcadeOf(prof);
  const D = A.dailies[type] || (A.dailies[type] = {});
  if (!D[key]) D[key] = result;
  const streak = dailyStreak(D, key);
  const any = Object.values(A.dailies).reduce((s, d) => Math.max(s, dailyStreak(d, key)), 0);
  let fresh = null;
  if (any >= 7 && !A.achievements.includes('streak-7')) { A.achievements.push('streak-7'); fresh = 'Week of Dailies'; }
  store.saveProfiles();
  return { streak, fresh, first: D[key] === result };
}

export function dailyStreak(byDate, key = todayKey()) {
  let n = 0;
  const d = new Date(`${key}T12:00:00`);
  while (byDate[todayKey(d)]) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

export function dailyResult(name, type, key = todayKey()) {
  const prof = store.profiles[norm(name)];
  return prof?.arcade?.dailies?.[type]?.[key] || null;
}

export function arcadeProfile(name) {
  const prof = store.profiles[norm(name)];
  return prof ? arcadeOf(prof) : null;
}

// ---------------------------------------------------------------- export / import

export function exportProfiles() {
  return JSON.stringify({ app: 'line-to-gain', kind: 'profiles', v: 1, exported: new Date().toISOString(), profiles: store.profiles }, null, 1);
}

// Merge another device's profiles in. Counts add up; bests and lists keep the better or the union.
export function importProfiles(text) {
  const data = JSON.parse(text);
  if (data.app !== 'line-to-gain' || data.kind !== 'profiles' || typeof data.profiles !== 'object') throw new Error('That file isn’t a Line to Gain profile export.');
  let added = 0;
  let merged = 0;
  for (const [key, inc] of Object.entries(data.profiles)) {
    if (!inc || typeof inc !== 'object' || !inc.name) continue;
    const cur = store.profiles[key];
    if (!cur) { store.profiles[key] = inc; added++; continue; }
    merged++;
    for (const k of ['rounds', 'wins', 'losses', 'ties', 'games', 'exact', 'gauntletWins', 'seriesWins', 'pctTotal']) cur[k] = (cur[k] || 0) + (inc[k] || 0);
    cur.bestPct = Math.min(cur.bestPct ?? Infinity, inc.bestPct ?? Infinity);
    cur.bestStreak = Math.max(cur.bestStreak || 0, inc.bestStreak || 0);
    cur.titles = [...new Set([...(cur.titles || []), ...(inc.titles || [])])];
    cur.history = [...(cur.history || []), ...(inc.history || [])].slice(0, 40);
    cur.dailies = { ...(inc.dailies || {}), ...(cur.dailies || {}) };
    if (inc.arcade) {
      const A = arcadeOf(cur);
      const B = inc.arcade;
      for (const [g, rec] of Object.entries(B.games || {})) {
        const mine = A.games[g] || (A.games[g] = { played: 0, won: 0, points: 0 });
        mine.played += rec.played || 0; mine.won += rec.won || 0; mine.points += rec.points || 0;
      }
      A.achievements = [...new Set([...A.achievements, ...(B.achievements || [])])];
      A.bestStreak = Math.max(A.bestStreak, B.bestStreak || 0);
      A.gauntlets += B.gauntlets || 0;
      A.gauntletWins += B.gauntletWins || 0;
      for (const [k, b] of Object.entries(B.bests || {})) if (!A.bests[k] || b.value > A.bests[k].value) A.bests[k] = b;
      for (const [k, r] of Object.entries(B.h2h || {})) {
        const m = A.h2h[k] || (A.h2h[k] = { name: r.name, w: 0, l: 0, t: 0 });
        m.w += r.w || 0; m.l += r.l || 0; m.t += r.t || 0;
      }
      for (const [t, byDate] of Object.entries(B.dailies || {})) A.dailies[t] = { ...byDate, ...(A.dailies[t] || {}) };
    }
  }
  store.saveProfiles();
  return { added, merged };
}
