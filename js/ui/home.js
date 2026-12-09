// The arcade home: every game as a tile, the Gauntlet, today's dailies,
// anything left mid-game, and recent results.

import { MODES } from '../catalog.js';
import { esc } from '../util.js';
import { avatar } from './components.js';
import { store } from '../store.js';
import { joinModal } from './room.js';
import { GAMES, GAME } from '../arcade/catalog.js';
import { GAME_ICONS } from '../arcade/icons.js';
import { arcade } from '../arcade/session.js';
import { arcadeProfile } from '../arcade/records.js';
import { DAILY_TYPES, dailyDone } from '../arcade/dailies.js';
import { todayKey } from '../util.js';

// Line to Gain's own variants keep their place under the arcade.
const VARIANTS = ['daily', 'pir', 'redzone', 'noeasy', 'gauntlet', 'twominute', 'sicko'];

// Where an unfinished game picks back up.
export function resumeScreen(r) {
  if (r.kind === 'rank') {
    const started = r.turn > 0 || r.boards[0].some(x => x !== null);
    const allFull = r.boards.every(b => b.every(x => x !== null));
    return r.done || (allFull && r.revealed) ? 'rankresults' : started ? (allFull ? 'rankresults' : 'rank') : 'reveal';
  }
  return r.done ? 'results' : r.picks.length ? 'draft' : 'reveal';
}

const pips = n => `<span class="ac-pips" aria-label="Difficulty ${n} of 4">${[1, 2, 3, 4].map(k => `<i class="${k <= n ? 'on' : ''}"></i>`).join('')}</span>`;

function recordLine(g, me) {
  if (!me) return '';
  const p = store.profiles[me.toLowerCase().replace(/\s+/g, ' ').trim()] || null;
  if (g.id === 'line' || g.id === 'rank') {
    if (!p) return '';
    const played = g.id === 'rank' ? p.modeRounds?.blindrank || 0 : (p.rounds || 0) - (p.modeRounds?.blindrank || 0);
    const won = g.id === 'rank' ? p.modeWins?.blindrank || 0 : (p.wins || 0) - (p.modeWins?.blindrank || 0);
    return played > 0 ? `${esc(me)}: ${won}–${Math.max(0, played - won)}` : '';
  }
  const A = arcadeProfile(me);
  const rec = A?.games?.[g.id];
  if (g.id === 'gauntlet') return A?.gauntlets ? `${esc(me)}: ${A.gauntletWins} of ${A.gauntlets} won` : '';
  return rec?.played ? `${esc(me)}: ${rec.won}–${rec.played - rec.won}` : '';
}

export function render(ctx) {
  const { D } = ctx;
  const root = ctx.root;
  const A = arcade();
  const m = store.state.match;
  const live = m && !m.finished && m.round;
  const s = A.session && !A.session.done ? A.session : null;
  const G = A.gauntlet && !A.gauntlet.done ? A.gauntlet : null;
  const me = A.players.map(p => p.name.trim()).find(Boolean) || store.state.lobby.players.map(p => p.name.trim()).find(Boolean) || '';
  const key = todayKey();
  const recent = [
    ...(store.state.recent || []).map(r => ({ when: r.when, text: r.headline, sub: `${r.stat} · ${r.scope}`, who: r.winner, game: r.kind === 'rank' ? GAME.rank : GAME.line })),
    ...A.history.map(h => ({ when: new Date(h.when).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), at: h.when, text: h.winners?.length === 1 ? `${h.winners[0]} won` : h.players.length === 1 ? h.players[0] : 'Shared win', sub: h.summary || '', game: GAME[h.game] })),
  ].slice(0, 6);

  const tile = (g, n) => `<button class="ac-tile ${g.id === 'gauntlet' ? 'flagship' : ''}" data-game="${g.id}" style="--ac:${g.accent}; animation: rise .4s ${0.03 * n}s both">
      <span class="ac-gicon">${GAME_ICONS[g.icon]}</span>
      <h3>${esc(g.name)}</h3>
      <span class="tag">${esc(g.tag)}</span>
      ${g.id === 'gauntlet' ? '<span class="btn go" aria-hidden="true">Run it</span>' : ''}
      <p class="blurb">${esc(g.blurb)}</p>
      <span class="foot"><span>${g.players[0] === g.players[1] ? g.players[0] : `${g.players[0]}–${g.players[1]}`} players</span><span>${g.minutes} min</span>${pips(g.level)}<span class="pb">${recordLine(g, me)}</span></span>
    </button>`;

  root.innerHTML = `<div class="wrap screen">
    <section class="ac-home-top">
      <div>
        <p class="kicker">NFL trivia arcade · one phone or many · real stats</p>
        <h1>Line to <span>Gain</span></h1>
        <p class="pitch">Ten games built on every NFL stat line since 1999, plus rosters, drafts and awards going back decades. Pass the phone, call your shot, and find out who knows ball.</p>
      </div>
      <div class="ac-home-cta">
        <button class="btn" data-game="gauntlet">NFL Gauntlet</button>
        <button class="btn-ghost" data-go="daily">Daily challenges</button>
        <button class="btn-quiet" data-go="join">Join a friend’s Blind Rank</button>
      </div>
    </section>
    ${live ? `<div class="ac-resume" style="--ac:var(--stick)"><b>${esc(MODES[m.mode]?.name || 'Line to Gain')}</b><span>Round ${m.roundNo} is waiting.</span><button class="btn-quiet" data-go="resume">Resume</button></div>` : ''}
    ${s ? `<div class="ac-resume" style="--ac:${GAME[s.game].accent}"><b>${esc(GAME[s.game].name)}</b><span>${esc(s.players.map(p => p.name).join(', '))}${s.gauntlet ? ' · Gauntlet' : ''}</span><button class="btn-quiet" data-go="arcade-resume">Resume</button></div>` : ''}
    ${G && !s ? `<div class="ac-resume" style="--ac:var(--first-down)"><b>NFL Gauntlet</b><span>${G.legs.filter(l => l.result).length} of ${G.legs.length} games played</span><button class="btn-quiet" data-go="gauntlet">Resume</button></div>` : ''}

    <div class="sec-title"><h2>The arcade</h2></div>
    <div class="ac-tiles">${[GAME.gauntlet, ...GAMES.filter(g => g.id !== 'gauntlet')].map(tile).join('')}</div>

    <div class="sec-title"><h2>Today</h2></div>
    <div class="ac-daily-strip">${DAILY_TYPES.map(t => {
      const done = me && dailyDone(me, t.id, key);
      return `<button class="ac-daily ${done ? 'done' : ''}" data-daily="${t.id}"><span class="st">${done ? 'Done today' : 'Daily'}</span><b>${esc(t.name)}</b><span>${esc(t.blurb)}</span></button>`;
    }).join('')}</div>

    <div class="sec-title"><h2>Line to Gain variants</h2></div>
    <div class="ac-variants">${VARIANTS.map(id => `<button data-mode="${id}">${esc(MODES[id].name)}<small>${esc(MODES[id].tag)}</small></button>`).join('')}</div>

    <div class="sec-title"><h2>Recent results</h2></div>
    <div class="recent">
      ${recent.length ? recent.map(r => `
        <div class="recent-item">
          ${r.who ? avatar(r.who, D, 'sm') : `<span class="ac-gicon" style="--ac:${r.game?.accent};width:34px;height:34px;padding:6px">${GAME_ICONS[r.game?.icon || 'trophy']}</span>`}
          <div><b>${esc(r.text)}</b><br><span>${esc(r.game?.name || '')}${r.sub ? ` · ${esc(r.sub)}` : ''}</span></div>
          <span>${esc(r.when)}</span>
        </div>`).join('') : '<p class="empty">No games yet. Results land here after your first one.</p>'}
    </div>
    <p class="foot-credit">Stats from <a href="https://github.com/nflverse" target="_blank" rel="noopener">nflverse</a> (game logs, play-by-play, rosters, drafts) and Wikipedia (older careers, awards), refreshed daily (${esc(D.meta.current)} ${esc(D.meta.progress)}). Fan-made; not affiliated with the NFL. Headshots load from the league’s public image CDN.</p>
  </div>`;

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-game],[data-go],[data-mode],[data-daily]');
    if (!b) return;
    ctx.sfx.whistle();
    if (b.dataset.game) {
      const g = GAME[b.dataset.game];
      if (g.legacy) ctx.go('lobby', { mode: g.legacy });
      else if (g.id === 'gauntlet') ctx.go('arcade', { view: G ? 'gauntlet' : 'setup', game: 'gauntlet' });
      else ctx.go('arcade', { view: 'setup', game: g.id });
    } else if (b.dataset.mode) ctx.go('lobby', { mode: b.dataset.mode });
    else if (b.dataset.daily) ctx.go('arcade', { view: 'daily', pick: b.dataset.daily });
    else if (b.dataset.go === 'resume') ctx.go(resumeScreen(store.state.match.round));
    else if (b.dataset.go === 'arcade-resume') ctx.go('arcade', { view: 'play' });
    else if (b.dataset.go === 'gauntlet') ctx.go('arcade', { view: 'gauntlet' });
    else if (b.dataset.go === 'daily') ctx.go('arcade', { view: 'daily' });
    else if (b.dataset.go === 'join') joinModal(ctx);
  });
  return null;
}
