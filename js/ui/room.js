// Own-phone Blind Rank: joining a room, inviting friends and sending boards.
// Everything travels as short codes or links; there is no server.

import { joinRoom, cleanCode, prettyCode } from '../engine.js';
import { esc } from '../util.js';
import { modal, toast, copyText } from './components.js';
import { store } from '../store.js';
import { newMatch, nextRound, addFriendBoard, boardFull, myBoardCode } from '../game.js';

export function roomUrl(code, k, board) {
  const q = new URLSearchParams({ room: code, r: String(k) });
  if (board) { q.set('n', board.name); q.set('b', board.code); }
  return `${location.origin}${location.pathname}?${q}`;
}

// Share sheet on phones, otherwise copy and show it.
async function send(text, url, title, body) {
  if (navigator.share) {
    try {
      await navigator.share({ text: `${text} ${url}` });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const ok = await copyText(`${text} ${url}`);
  modal(`<h2>${esc(title)}</h2>${body}<p>${ok ? 'Copied, ready to paste.' : 'Copy the link below.'}</p>
    <input type="text" readonly value="${esc(url)}" onclick="this.select()">`, { label: title });
}

export function roomInvite(match) {
  const code = prettyCode(match.room.code);
  const url = roomUrl(match.room.code, match.roundNo);
  send(`Join my Blind Rank game on Line to Gain. Room code ${code} (round ${match.roundNo}).`, url, 'Invite friends',
    `<p class="room-code-big">${esc(code)}</p><p>Friends tap <b>Join a game</b> on the home screen and enter this code, or open the link. Everyone gets the same list in the same order, round ${match.roundNo}.</p>`);
}

export function sendBoard(match) {
  const me = match.players[0];
  const code = myBoardCode(match);
  const url = roomUrl(match.room.code, match.roundNo, { name: me.name, code });
  send(`My Blind Rank board for round ${match.roundNo}: ${prettyCode(code)}. Add it in Line to Gain, or tap:`, url, 'Send your board',
    `<p class="room-code-big">${esc(prettyCode(code))}</p><p>Your friend adds this under <b>Friends’ boards</b> once their own board is locked.</p>`);
}

// Join a friend's room on this phone.
export function joinModal(ctx, prefill = {}) {
  const L = store.state.lobby;
  const me = L.players[0] || { name: '', color: '#5cb3ff', team: '' };
  const live = store.state.match && !store.state.match.finished;
  const m = modal(`<h2>Join a game</h2>
    <p>Everyone ranks the same list at the same time, each on their own phone. Get the room code from whoever started the game.</p>
    <form class="join-form" id="join" autocomplete="off">
      <label>Your name<input name="name" maxlength="14" value="${esc(me.name)}" placeholder="Your name" required></label>
      <label>Room code<input name="code" maxlength="9" value="${esc(prefill.code ? prettyCode(cleanCode(prefill.code)) : '')}" placeholder="K7F2-QM8" autocapitalize="characters" spellcheck="false" required ${prefill.code ? '' : 'autofocus'}></label>
      <label>Round<input name="round" type="number" min="1" max="15" value="${prefill.round || 1}" inputmode="numeric"></label>
      ${live ? '<p class="search-help">This replaces the game in progress on this phone.</p>' : ''}
      <p class="warn" id="joinErr" role="alert"></p>
      <button class="btn" type="submit" ${prefill.code ? 'autofocus' : ''}>Join</button>
    </form>`, { label: 'Join a game' });
  const form = m.el.querySelector('#join');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    const err = form.querySelector('#joinErr');
    const name = form.name.value.trim().slice(0, 14);
    if (!name) { err.textContent = 'Add your name, so friends know whose board is whose.'; return; }
    btn.disabled = true;
    btn.textContent = 'Joining…';
    err.textContent = '';
    try {
      const room = await joinRoom(ctx.D, form.code.value);
      L.players[0] = { ...me, name };
      const match = newMatch({ ...L, players: [{ ...me, name }], difficulty: room.difficulty, packs: room.packs, series: room.series, rankSize: room.size }, { mode: 'blindrank', room });
      match.roundNo = Math.max(1, Math.min(15, Number(form.round.value) || 1)) - 1;
      await nextRound(ctx.D, match);
      if (prefill.board) match.round.pending = [prefill.board];
      store.state.match = match;
      store.save();
      m.close();
      ctx.sfx.whistle();
      ctx.go('reveal');
    } catch (ex) {
      btn.disabled = false;
      btn.textContent = 'Join';
      err.textContent = ex?.message || 'Couldn’t join that game.';
    }
  });
}

// A link with ?room= (and maybe a board). Returns true if it handled navigation.
export function openRoomLink(ctx, params, resumeScreen) {
  const code = cleanCode(params.get('room'));
  const k = Math.max(1, parseInt(params.get('r'), 10) || 1);
  const board = params.get('b') ? { name: (params.get('n') || 'Friend').slice(0, 14), code: params.get('b') } : null;
  const m = store.state.match;
  if (m?.room?.code === code && !m.finished && m.round) {
    if (board && m.roundNo === k) {
      const r = m.round;
      if (r.done) toast('That round is already revealed on this phone.');
      else if (boardFull(r, 0)) {
        const res = addFriendBoard(m, board.name, board.code);
        toast(res.error || `Added ${board.name}’s board.`);
      } else {
        (r.pending || (r.pending = [])).push(board);
        toast(`${board.name}’s board is saved. It counts once you lock yours.`);
      }
      store.save();
    } else if (board) toast(`That board is for round ${k}. You’re on round ${m.roundNo}.`);
    ctx.go(resumeScreen(m.round));
    return;
  }
  ctx.go('home');
  joinModal(ctx, { code, round: k, board });
}
