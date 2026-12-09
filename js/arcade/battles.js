// Stat Battles: the draft pool and the categories.
//
// Pool players' careers all began in 1999 or later, so career totals are
// complete, except sacks before 2011 (see TRUSTED_FROM): a player whose total
// includes those leaves the pool when sacks are in play. Values stay hidden
// during the draft.

import { statValue, statKnown } from '../engine.js';
import { fmt } from '../util.js';
import { FAME, defaultFilters } from './catalog.js';
import { filterRules, judge } from './questions.js';

const ht = h => `${Math.floor(h / 12)}′${h % 12}″`;
export const CATEGORIES = [
  { id: 'scrim', label: 'Career scrimmage yards', scope: 'career', stat: 'scrim_yds', unit: 'yds', one: 'yd' },
  { id: 'td', label: 'Career rushing + receiving TDs', scope: 'career', stat: 'total_td', unit: 'TDs', one: 'TD' },
  { id: 'pass', label: 'Career passing yards', scope: 'career', stat: 'pass_yds', unit: 'yds', one: 'yd' },
  { id: 'rec', label: 'Career receptions', scope: 'career', stat: 'rec', unit: 'catches', one: 'catch' },
  { id: 'sacks', label: 'Career sacks', scope: 'career', stat: 'sacks', unit: 'sacks', one: 'sack' },
  { id: 'ints', label: 'Career interceptions (as a defender)', scope: 'career', stat: 'ints', unit: 'INTs', one: 'INT' },
  { id: 'tackles', label: 'Career tackles (play-by-play credits)', scope: 'career', stat: 'tackles', unit: 'tackles', one: 'tackle' },
  { id: 'ppr', label: 'Career fantasy points (PPR)', scope: 'career', stat: 'ppr', unit: 'pts', one: 'pt' },
  { id: 'peak', label: 'Best single fantasy season (PPR)', scope: 'peak', stat: 'ppr', unit: 'pts', one: 'pt' },
  { id: 'rookie', label: 'Rookie-season scrimmage yards', scope: 'rookie', stat: 'scrim_yds', unit: 'yds', one: 'yd' },
  { id: 'post', label: 'Playoff touchdowns (rushing + receiving)', scope: 'postcareer', stat: 'total_td', unit: 'TDs', one: 'TD' },
  { id: 'games', label: 'Games with a stat line', scope: 'career', stat: 'games', unit: 'games', one: 'game' },
  { id: 'teams', label: 'Franchises played for', field: p => p.teams.length, unit: 'teams', one: 'team' },
  { id: 'pick', label: 'Latest draft pick (undrafted beats everyone)', field: p => (p.draftYear === -1 ? 1000 : p.draftYear > 0 ? p.draftPick : null), show: v => (v === 1000 ? 'Undrafted' : `Pick ${v}`) },
  { id: 'ht', label: 'Height', field: p => p.ht || null, show: ht },
  { id: 'wt', label: 'Weight', field: p => p.wt || null, unit: 'lbs' },
];
export const CAT = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));
export const showValue = (c, v) => (v === null || v === undefined ? 'No record' : c.show ? c.show(v) : `${fmt(v)} ${(v === 1 && c.one) || c.unit || ''}`.trim());

const SKIP = new Set(['OL', 'LS', 'K', 'P', '—', '']);

export async function battleSetup(D, rng, { level = 'pro', filters, managers = 2, roster = 5 } = {}) {
  const F = { ...defaultFilters(), ...(filters || {}) };
  const [lo, hi] = FAME[level] || FAME.pro;
  const fail = judge(filterRules(D, F));
  let pool = D.players.filter(p => p.from >= 1999 && !SKIP.has(p.pos) && p.fame >= lo && p.fame <= hi && !fail(p)
    && (!F.teams?.length || p.teams.some(t => F.teams.includes(t))));
  const size = Math.max(10, Math.ceil(managers * roster * 2.5));
  if (pool.length < size) {
    // Too few in the band: widen it downward rather than shrink the draft.
    pool = D.players.filter(p => p.from >= 1999 && !SKIP.has(p.pos) && p.fame >= lo - 150 && p.fame <= hi && !fail(p)
      && (!F.teams?.length || p.teams.some(t => F.teams.includes(t))));
  }
  if (pool.length < managers * roster + 2) throw new Error('Not enough players for a draft with these settings. Try a wider era or more positions.');
  let picked = rng.shuffle(pool).slice(0, size).map(p => p.i).sort((a, b) => D.players[b].fame - D.players[a].fame);
  const scopes = Object.fromEntries(await Promise.all(['career', 'peak', 'rookie', 'postcareer'].map(async id => [id, await D.scope(id)])));
  const valueOf = (c, i) => (c.field ? c.field(D.players[i]) : statValue(scopes[c.scope], c.stat, i));
  // A total we can't vouch for (older sacks) would decide a battle wrongly,
  // so a player with one leaves the pool when that category is in play.
  const known = (c, i) => !!c.field || statKnown(scopes[c.scope], c.stat, i);
  // Categories where the pool has a real spread.
  const usable = CATEGORIES.filter(c => {
    const vals = picked.filter(i => known(c, i)).map(i => valueOf(c, i)).filter(v => v !== null && v > 0);
    return vals.length >= Math.min(picked.length, managers * 3) && new Set(vals).size >= 3;
  });
  const need = managers * roster + 2;
  const chosen = [];
  for (const c of rng.shuffle(usable)) {
    if (chosen.length === roster) break;
    if (picked.filter(i => [...chosen, c].every(x => known(x, i))).length >= need) chosen.push(c);
  }
  if (chosen.length < roster) throw new Error('Not enough categories for this pool. Try more positions.');
  picked = picked.filter(i => chosen.every(c => known(c, i)));
  const cats = chosen.map(c => c.id);
  const values = Object.fromEntries(cats.map(id => [id, Object.fromEntries(picked.map(i => [i, valueOf(CAT[id], i)]))]));
  return { id: `bt|${level}|${cats.join('+')}|${picked.slice(0, 6).join('-')}`, pool: picked, cats, values };
}

// How useful a player is across categories: average share of the pool's best.
export function worthOf(setup, cats = setup.cats) {
  const out = new Map();
  for (const i of setup.pool) {
    let w = 0;
    for (const c of cats) {
      const vals = setup.pool.map(j => setup.values[c][j] || 0);
      const top = Math.max(1, ...vals);
      w += (setup.values[c][i] || 0) / top;
    }
    out.set(i, w / Math.max(1, cats.length));
  }
  return out;
}
