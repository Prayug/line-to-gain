// Shared pieces every arcade game is built from: answer search, clocks,
// pass-the-device screens, scoreboards, strikes, category cards and the
// player profile panel. All DOM helpers; game rules live in the game modules.

import { buildIndex, search, nameAliases } from '../search.js';
import { esc, fmt, plural, norm } from '../util.js';
import { STATS, ALL_TIME_STATS } from '../catalog.js';
import { statValue } from '../engine.js';
import { facts, TEAM_ALIASES, seasonSpan } from '../facts.js';
import { headshot, teamChip, years, avatar, modal, REDUCED } from '../ui/components.js';
import { groupOf } from './catalog.js';
import { AWARD_NAMES } from './questions.js';

// ---------------------------------------------------------------- search

let P_INDEX = null;
let P_VERSION = null;
export function playerIndex(D) {
  if (!P_INDEX || P_VERSION !== D.version) {
    P_INDEX = buildIndex(D.players.map(p => ({ i: p.i, name: p.name, aliases: nameAliases(p.name), tie: p.fame })));
    P_VERSION = D.version;
  }
  return P_INDEX;
}

let T_INDEX = null;
export function teamIndex(D) {
  if (!T_INDEX) {
    T_INDEX = D.teams.map(t => ({ id: t.id, name: t.name, keys: [t.name, t.nick, t.id, ...(TEAM_ALIASES[t.id] || [])].map(norm) }));
  }
  return T_INDEX;
}

export function searchTeams(D, raw) {
  const q = norm(raw);
  if (!q) return [];
  const hits = [];
  for (const t of teamIndex(D)) {
    let r = -1;
    if (t.keys.includes(q)) r = 0;
    else if (t.keys.some(k => k.startsWith(q))) r = 1;
    else if (t.keys.some(k => k.split(' ').some(w => w.startsWith(q)))) r = 2;
    if (r >= 0) hits.push({ id: t.id, r, name: t.name });
  }
  return hits.sort((a, b) => a.r - b.r || a.name.localeCompare(b.name));
}

// The answer box: type, arrow through suggestions, Enter to submit. The list
// is every player in the data ranked by how well the name matches, then
// alphabetically, so it never hints at who's on the list.
export function answerBox(host, D, { entity = 'player', placeholder = 'Type a name…', onPick, max = 8, label = 'Answer' } = {}) {
  host.innerHTML = `<div class="ac-box">
      <input type="search" autocomplete="off" autocorrect="off" autocapitalize="words" spellcheck="false"
        placeholder="${esc(placeholder)}" aria-label="${esc(label)}" role="combobox" aria-expanded="false" aria-autocomplete="list">
      <ul class="ac-suggest" role="listbox" hidden></ul>
    </div>`;
  const input = host.querySelector('input');
  const list = host.querySelector('ul');
  let hits = [];
  let active = 0;
  let disabled = false;

  const sub = p => `${esc(p.pos)} · ${esc(years(p) || '—')}${p.teams.length ? ` · ${p.teams.slice(0, 4).join(', ')}${p.teams.length > 4 ? ` +${p.teams.length - 4}` : ''}` : ''}`;
  function paint() {
    if (!hits.length) {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    list.innerHTML = hits.map((h, n) => {
      if (entity === 'team') {
        return `<li role="option" aria-selected="${n === active}" class="${n === active ? 'on' : ''}" data-n="${n}">${teamChip(h.id, D)}<b>${esc(h.name)}</b></li>`;
      }
      const p = D.players[h.i];
      return `<li role="option" aria-selected="${n === active}" class="${n === active ? 'on' : ''}" data-n="${n}"><b>${esc(p.name)}</b><small>${sub(p)}</small></li>`;
    }).join('');
  }
  function update() {
    const raw = input.value;
    if (entity === 'team') hits = searchTeams(D, raw).slice(0, max);
    else hits = raw.trim().length < 2 ? [] : search(playerIndex(D), raw).slice(0, max);
    active = 0;
    paint();
  }
  function choose(n) {
    const h = hits[n];
    if (!h || disabled) return;
    const val = entity === 'team' ? h.id : h.i;
    input.value = '';
    hits = [];
    paint();
    onPick?.(val);
  }
  input.addEventListener('input', update);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(hits.length - 1, active + 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (hits.length) choose(active); }
    else if (e.key === 'Escape') { input.value = ''; hits = []; paint(); }
  });
  list.addEventListener('pointerdown', e => {
    const li = e.target.closest('li[data-n]');
    if (li) { e.preventDefault(); choose(+li.dataset.n); }
  });
  return {
    input,
    focus: () => { if (!REDUCED || true) input.focus({ preventScroll: true }); },
    clear: () => { input.value = ''; hits = []; paint(); },
    setDisabled(v) { disabled = v; input.disabled = v; if (v) { hits = []; paint(); } },
  };
}

// ---------------------------------------------------------------- clocks

// A countdown that survives re-renders: it owns time, the UI just asks.
export function makeClock({ seconds, onEnd, onTick }) {
  let total = seconds * 1000;
  let left = total;
  let last = 0;
  let running = false;
  let raf = 0;
  let timer = 0;
  const loop = () => {
    if (!running) return;
    const now = performance.now();
    left = Math.max(0, left - (now - last));
    last = now;
    onTick?.(left, total);
    if (left <= 0) { running = false; onEnd?.(); return; }
    raf = requestAnimationFrame(loop);
  };
  // Frames stop in a background tab; a coarse timer keeps the clock honest.
  const backup = () => { if (running) { clearTimeout(timer); timer = setTimeout(() => { loop(); backup(); }, 250); } };
  return {
    start() { if (running) return; running = true; last = performance.now(); raf = requestAnimationFrame(loop); backup(); },
    pause() { if (!running) return; loop(); running = false; cancelAnimationFrame(raf); clearTimeout(timer); },
    stop() { running = false; cancelAnimationFrame(raf); clearTimeout(timer); },
    reset(sec = seconds) { total = sec * 1000; left = total; onTick?.(left, total); },
    add(sec) { left = Math.min(total, left + sec * 1000); },
    left: () => left,
    total: () => total,
    running: () => running,
  };
}

export function clockHTML(label = '') {
  return `<div class="ac-clock" role="timer" aria-live="off"><span class="ac-clock-fill"></span><b class="ac-clock-num">—</b>${label ? `<small>${esc(label)}</small>` : ''}</div>`;
}

export function paintClock(el, left, total) {
  if (!el) return;
  const pct = total ? Math.max(0, left / total) : 0;
  el.style.setProperty('--pct', pct.toFixed(4));
  el.classList.toggle('low', left <= 5000 && left > 0);
  const num = el.querySelector('.ac-clock-num');
  const s = Math.ceil(left / 1000);
  if (num && num.textContent !== String(s)) num.textContent = s;
}

// ---------------------------------------------------------------- pass the device

// Full-screen cover between private turns. Resolves when the named player taps.
export function passDevice(D, player, { label = 'Pass to', sub = 'Tap when you’re holding it', locked = '' } = {}) {
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'handoff ac-handoff in';
    el.style.setProperty('--c', player.color);
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.innerHTML = `${locked ? `<p class="locked">Locked in<span>${esc(locked)}</span></p>` : ''}
      ${avatar(player, D, 'lg')}
      <p class="pass">${esc(label)}</p>
      <p class="who">${esc(player.name)}</p>
      <p class="tap">${esc(sub)}</p>`;
    document.getElementById('layer').append(el);
    setTimeout(() => el.focus(), 30);
    const done = () => {
      el.classList.add('out');
      document.removeEventListener('keydown', onKey);
      setTimeout(() => el.remove(), 220);
      resolve();
    };
    const onKey = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); done(); } };
    // Ignore taps in the first moment so the previous player's tap can't skip it.
    setTimeout(() => {
      el.addEventListener('click', done, { once: true });
      document.addEventListener('keydown', onKey);
    }, 450);
  });
}

// ---------------------------------------------------------------- scoreboard

// players: [{ name, color }]; cells: [{ main, sub?, out?, turn? }]
export function scoreboard(players, cells, { label = '' } = {}) {
  return `<div class="ac-score" role="list">${label ? `<span class="ac-score-label">${esc(label)}</span>` : ''}
    ${players.map((p, i) => {
      const c = cells[i] || {};
      return `<span class="ac-score-team ${c.turn ? 'turn' : ''} ${c.out ? 'out' : ''}" role="listitem" style="--c:${p.color}">
        <b>${esc(p.name)}</b><span class="ac-score-num">${c.main ?? ''}</span>${c.sub ? `<small>${c.sub}</small>` : ''}
      </span>`;
    }).join('')}
  </div>`;
}

export function strikesHTML(n, max, { lives = false } = {}) {
  if (!max) return '';
  const marks = Array.from({ length: max }, (_, k) => {
    const used = lives ? k >= max - n : k < n;
    return `<span class="ac-x ${used ? 'on' : ''} ${lives ? 'life' : ''}" aria-hidden="true">${lives ? '♥' : '✕'}</span>`;
  }).join('');
  return `<span class="ac-strikes" aria-label="${lives ? `${max - n} of ${max} lives left` : `${n} of ${max} strikes`}">${marks}</span>`;
}

// ---------------------------------------------------------------- category card

export function questionCard(q, { kicker = '', extra = '' } = {}) {
  const chips = (q.rules || []).map(r => `<span class="rule-chip">${esc(r)}</span>`).join('');
  return `<div class="ac-q">
      ${kicker ? `<p class="kicker">${esc(kicker)}</p>` : ''}
      <h2 class="ac-q-text">${esc(q.prompt)}</h2>
      <div class="ac-q-meta"><span class="badge ${q.badge === 'Postseason' ? 'post' : q.badge === 'Super Bowl' ? 'sb' : ''}">${esc(q.badge || 'Stats')}</span>${chips}</div>
      ${q.coverage ? `<p class="ac-q-cover">${esc(q.coverage)}</p>` : ''}
      ${extra}
    </div>`;
}

export function playerLine(D, i, text = '', { by } = {}) {
  const p = D.players[i];
  return `<button class="ac-pl" data-profile="${i}" style="${by ? `--c:${by.color}` : ''}">
      <span class="ac-pl-name">${esc(p.name)}</span>
      <span class="ac-pl-sub">${esc(p.pos)} · ${esc(years(p) || '—')}</span>
      ${text ? `<span class="ac-pl-val">${esc(text)}</span>` : ''}
      ${by ? `<span class="ac-pl-by">${esc(by.name)}</span>` : ''}
    </button>`;
}

// Tap any [data-profile] inside root to open that player's profile.
export function wireProfiles(root, D, whyFor) {
  const onClick = e => {
    const b = e.target.closest('[data-profile]');
    if (!b) return;
    const i = +b.dataset.profile;
    openProfile(D, i, { why: whyFor?.(i) });
  };
  root.addEventListener('click', onClick);
  return () => root.removeEventListener('click', onClick);
}

// ---------------------------------------------------------------- profile

const COLS = {
  QB: ['games', 'cmp', 'pass_yds', 'pass_td', 'pass_int', 'rush_yds', 'rush_td'],
  RB: ['games', 'carries', 'rush_yds', 'rush_td', 'rec', 'rec_yds', 'rec_td'],
  WR: ['games', 'targets', 'rec', 'rec_yds', 'rec_td', 'rush_yds'],
  TE: ['games', 'targets', 'rec', 'rec_yds', 'rec_td'],
  DEF: ['games', 'tackles', 'sacks', 'ints', 'ff', 'def_td'],
  K: ['games', 'fg', 'ret_yds'],
  OTHER: ['games', 'tackles', 'ret_yds'],
};
const SHORT = {
  games: 'G', cmp: 'Cmp', pass_yds: 'Pass yds', pass_td: 'Pass TD', pass_int: 'INT', rush_yds: 'Rush yds', rush_td: 'Rush TD',
  carries: 'Car', rec: 'Rec', targets: 'Tgt', rec_yds: 'Rec yds', rec_td: 'Rec TD', tackles: 'Tkl', sacks: 'Sacks', ints: 'INT',
  ff: 'FF', def_td: 'Def TD', fg: 'FG', ret_yds: 'Ret yds', ppr: 'PPR',
};

function draftText(D, p) {
  if (p.draftYear > 0 && p.draftRound) return `${p.draftYear} draft, round ${p.draftRound}, pick ${p.draftPick}${p.draftTeam ? ` (${p.draftTeam})` : ''}`;
  if (p.draftYear === -1) return 'Undrafted';
  return 'Draft record not in the data';
}
const ht = inches => (inches ? `${Math.floor(inches / 12)}-${inches % 12}` : '');

export async function openProfile(D, i, { why } = {}) {
  const p = D.players[i];
  const m = modal(`<div class="ac-prof"><p class="kicker">Loading ${esc(p.name)}…</p></div>`, { label: `${p.name} profile` });
  try {
    const [lines, career] = await Promise.all([facts(D).lines(i), D.scope('career')]);
    m.el.querySelector('.ac-prof').outerHTML = profileHTML(D, p, lines, career, why);
  } catch (err) {
    m.el.querySelector('.ac-prof').innerHTML = `<p>Couldn’t load the profile (${esc(err.message)}).</p>`;
  }
}

function profileHTML(D, p, lines, career, why) {
  const g = groupOf(p.pos);
  const cols = (COLS[g] || COLS.OTHER).filter(c => lines.some(l => l.v[c]));
  const reg = lines.filter(l => l.type === 'reg');
  const post = lines.filter(l => l.type === 'post');
  const roster = lines.filter(l => l.type === 'roster');
  const timeline = [...reg, ...roster].sort((a, b) => a.season - b.season);
  const awards = Object.entries(p.awards).flatMap(([a, ys]) => ys.map(y => `${AWARD_NAMES[a] || a} (${y})`));
  const honors = [
    p.hof ? 'Hall of Fame' : '',
    p.probowls > 0 ? `${p.probowls} Pro ${plural(p.probowls, 'Bowl', 'Bowls')}` : '',
    p.allpro > 0 ? `${p.allpro}× first-team All-Pro` : '',
    p.rings > 0 ? `${p.rings} Super Bowl ${plural(p.rings, 'title', 'titles')} (1999 on)` : '',
  ].filter(Boolean);
  const careerVals = ['pass_yds', 'pass_td', 'rush_yds', 'rush_td', 'rec', 'rec_yds', 'rec_td', 'sacks', 'ints']
    .map(k => [k, career.members.has(p.i) ? statValue(career, k, p.i) : 0]).filter(([, v]) => v > 0);
  const best = bestSeasons(reg, g);
  const row = (l, cs) => `<tr><td>${l.season}</td><td>${l.teams.join('/')}</td>${cs.map(c => `<td>${l.v[c] ? fmt(l.v[c]) : ''}</td>`).join('')}</tr>`;
  const table = (rows, cs, title) => (rows.length ? `<h4>${title}</h4><div class="ac-table-wrap"><table class="ac-table"><thead><tr><th>Season</th><th>Team</th>${cs.map(c => `<th>${SHORT[c] || c}</th>`).join('')}</tr></thead><tbody>${rows.map(l => row(l, cs)).join('')}</tbody></table></div>` : '');
  return `<div class="ac-prof">
    <header class="ac-prof-head">${headshot(p, 160)}<div>
      <h3>${esc(p.name)}</h3>
      <p>${esc(p.pos)} · ${esc(years(p) || '—')}${p.active ? ' · active' : ''}</p>
      <p class="ac-prof-facts">${[p.college && `College: ${esc(p.college)}`, esc(draftText(D, p)), p.ht && `${ht(p.ht)}, ${p.wt} lbs`, p.birthYear && `Born ${p.birthYear}`].filter(Boolean).join(' · ')}</p>
      <div class="ac-prof-teams">${p.teams.map(t => teamChip(t, D)).join('')}</div>
    </div></header>
    ${why ? `<div class="ac-why"><p class="kicker">Why it counted</p><p>${esc(why)}</p></div>` : ''}
    ${honors.length || awards.length ? `<p class="ac-prof-honors">${[...honors, ...awards].map(esc).join(' · ')}</p>` : ''}
    ${careerVals.length ? `<h4>Career, regular season${p.from < 1999 ? '' : ''}</h4><div class="ac-totals">${careerVals.map(([k, v]) => `<span><b>${fmt(v)}</b>${esc(STATS[k].label)}${ALL_TIME_STATS.has(k) ? '' : ' (since 1999)'}</span>`).join('')}</div>` : ''}
    ${timeline.length ? `<h4>Timeline</h4><div class="ac-timeline">${timelineHTML(D, timeline)}</div>` : ''}
    ${best.length ? `<h4>Best seasons</h4><p class="ac-best">${best.map(esc).join(' · ')}</p>` : ''}
    ${table(reg, cols, 'Season by season, regular season')}
    ${table(post, cols, 'Playoffs')}
    <p class="ac-prof-note">Season lines from nflverse game logs, 1999 on. ${p.from < 1999 ? 'Earlier seasons show the team from rosters (1966 on) without stats. ' : ''}Career totals for yards, touchdowns, catches, sacks and interceptions are all-time.</p>
  </div>`;
}

function timelineHTML(D, rows) {
  const seasons = new Map();
  for (const r of rows) {
    if (!seasons.has(r.season)) seasons.set(r.season, new Set());
    r.teams.forEach(t => seasons.get(r.season).add(t));
  }
  return [...seasons].map(([y, ts]) => `<span class="ac-tl" title="${y}: ${[...ts].join(', ')}"><small>${String(y).slice(-2)}</small>${[...ts].map(t => {
    const team = D.team(t);
    return `<i style="--tc:${team?.color || '#888'}">${esc(t)}</i>`;
  }).join('')}</span>`).join('');
}

function bestSeasons(reg, g) {
  const key = { QB: 'pass_yds', RB: 'rush_yds', WR: 'rec_yds', TE: 'rec_yds', DEF: 'tackles', K: 'fg' }[g] || 'games';
  return [...reg].sort((a, b) => b.v[key] - a.v[key]).slice(0, 3).filter(l => l.v[key] > 0)
    .map(l => `${l.season} ${l.teams.join('/')}: ${fmt(l.v[key])} ${SHORT[key] || key}`.replace('Rec yds', 'rec yds').replace('Rush yds', 'rush yds').replace('Pass yds', 'pass yds'));
}

export { seasonSpan };
