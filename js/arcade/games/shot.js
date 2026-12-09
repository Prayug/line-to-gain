// Call Your Shot: bid how many answers you can name; get called; prove it.

import { esc, fmt, plural, clamp } from '../../util.js';
import { listQuestionFor } from '../questions.js';
import { shotNew, shotMinBid, shotNextBid, shotBid, shotCall, shotAnswer, shotTimeUp, shotOutcome, gameResult } from '../logic.js';
import { answerBox, makeClock, clockHTML, paintClock, questionCard, strikesHTML, scoreboard, wireProfiles } from '../kit.js';
import { questionFor, feedbackHTML, revealHTML, standingsHTML, LIST_SIZE } from './common.js';

export const SETTINGS = [
  { id: 'rounds', label: 'Rounds', options: [[1, '1'], [3, '3'], [5, '5'], [7, '7']], def: 3 },
  { id: 'seconds', label: 'Clock to prove it', options: [[45, '45s'], [60, '60s'], [90, '90s'], [120, '2 min'], [180, '3 min']], def: 90 },
  { id: 'strikes', label: 'Wrong answers allowed', options: [[0, 'None'], [1, '1'], [2, '2'], [3, '3'], [99, 'Unlimited']], def: 2 },
  { id: 'minBid', label: 'Opening bid', help: 'Climbs by 2 each round', options: [[3, '3'], [5, '5'], [8, '8']], def: 3 },
];
export const HOW = [
  'Everyone sees the category and how many answers exist.',
  'Take turns raising the bid: “I can name 9.” The opening bid climbs every round.',
  'Don’t believe the last bid? Call “Prove it.”',
  'The bidder then names that many on the clock. Repeats don’t count; wrong answers are strikes.',
  'Make it and the bidder scores the bid. Miss and the caller scores it. Solo: set your own bid and beat the clock.',
];
export const BESTS = [{ key: 'bid', label: 'Biggest bid made' }];
export const soloNote = 'Solo challenge: bid on yourself each round, then prove it.';
export const GAUNTLET = { rounds: 1 };

const qOpts = (view, k) => {
  const { level, filters } = view.filtersFor(k);
  const size = [...LIST_SIZE[level]];
  size[0] = Math.max(size[0], (view.settings.minBid || 3) + 2 * (view.settings.rounds || 1) + 6);
  return { level, filters, size, avoid: new Set(view.s.data?.avoid || []) };
};

export async function render(view) {
  const { D, s, P, players, root } = view;
  const set = view.settings;
  if (!s.data) {
    s.data = { round: 1, scores: Array(P).fill(0), named: Array(P).fill(0), wrong: Array(P).fill(0), avoid: [], log: [], ui: 'intro', qid: null, st: null, left: null };
  }
  const d = s.data;
  let q = null;
  let clock = null;
  let box = null;
  const off = wireProfiles(root, D);
  view.onCleanup(() => { off(); clock?.stop(); });

  async function loadRound() {
    const got = await questionFor(view, d.round, rng => listQuestionFor(D, rng, qOpts(view, d.round)), d.qid);
    q = got.q;
    if (!d.qid || got.changed) {
      d.qid = q.id;
      const first = (d.round - 1) % P;
      d.st = shotNew({ P, first, minBid: shotMinBid(set.minBid, d.round, q.answers.length), pool: q.answers.length, strikes: set.strikes });
      d.ui = 'intro';
      d.left = null;
      view.save();
    }
  }

  const score = () => (P > 1 ? scoreboard(players, d.scores.map((v, i) => ({ main: v, turn: d.st && (d.ui === 'bid' ? d.st.turn === i : d.ui === 'prove' && d.st.bidder === i) }))) : `<span class="ac-solo-score">${fmt(d.scores[0])} pts</span>`);
  const frame = body => {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">
      ${view.head({ round: `Round ${Math.min(d.round, set.rounds)} of ${set.rounds}`, score: score() })}
      ${body}
    </div>`;
  };

  // ---------------------------------------------------------------- intro
  function intro() {
    const st = d.st;
    frame(`${questionCard(q, { kicker: `${q.answers.length} answers on the list`, extra: `<p class="ac-q-sub">${P > 1 ? `Bidding opens at <b>${st.minBid}</b>. ${esc(players[st.turn].name)} bids first.` : `How many can you name? Minimum bid: <b>${st.minBid}</b>.`}</p>` })}
      <div class="ac-actions"><button class="btn" id="go">${P > 1 ? 'Open the bidding' : 'Place your bid'}</button></div>`);
    root.querySelector('#go').onclick = () => { d.ui = 'bid'; view.save(); bidding(); };
  }

  // ---------------------------------------------------------------- bidding
  let raise = 0;
  function bidding() {
    const st = d.st;
    const solo = P === 1;
    const who = solo ? 0 : st.turn;
    const lo = solo ? st.minBid : shotNextBid(st);
    raise = clamp(raise || lo, lo, st.maxBid);
    const canCall = !solo && st.bid > 0 && st.bidder !== who;
    const mustCall = !solo && lo > st.maxBid;
    frame(`${questionCard(q, { kicker: `${q.answers.length} answers on the list` })}
      <section class="ac-stage" style="--c:${players[who].color}">
        <div class="ac-bidline">
          ${st.bid ? `<p class="ac-big"><small>Current bid</small>${st.bid}<small>${esc(players[st.bidder].name)}</small></p>` : `<p class="ac-big"><small>No bids yet</small>—</p>`}
          <div class="ac-turn"><small>${solo ? 'Your call' : 'On the clock'}</small><b>${esc(players[who].name)}</b></div>
        </div>
        ${mustCall ? '<p class="ac-q-sub">Nobody can bid higher than the list. Time to call it.</p>' : `<div class="ac-stepper" role="group" aria-label="Bid">
          <button class="btn-quiet" data-step="-5" aria-label="Five fewer">−5</button><button class="btn-quiet" data-step="-1" aria-label="One fewer">−</button>
          <output id="raise">${raise}</output>
          <button class="btn-quiet" data-step="1" aria-label="One more">+</button><button class="btn-quiet" data-step="5" aria-label="Five more">+5</button>
        </div>`}
        <div class="ac-actions">
          ${mustCall ? '' : `<button class="btn" id="bid">${solo ? `I can name ${raise}` : `Bid ${raise}`}</button>`}
          ${canCall ? `<button class="btn btn-yellow" id="call">Prove it!</button>` : ''}
        </div>
        ${st.log.length ? `<p class="ac-log">${st.log.map(l => (l.call ? `<b>${esc(players[l.by].name)}</b>: Prove it` : `${esc(players[l.by].name)} ${l.bid}`)).join(' · ')}</p>` : ''}
      </section>`);
    root.querySelectorAll('[data-step]').forEach(b => {
      b.onclick = () => {
        raise = clamp(raise + +b.dataset.step, lo, st.maxBid);
        const o = root.querySelector('#raise');
        if (o) o.textContent = raise;
        const bb = root.querySelector('#bid');
        if (bb) bb.textContent = solo ? `I can name ${raise}` : `Bid ${raise}`;
      };
    });
    const bb = root.querySelector('#bid');
    if (bb) bb.onclick = () => {
      const r = shotBid(st, who, raise);
      if (!r.ok) return;
      view.sfx.tick();
      raise = 0;
      view.save();
      if (st.phase === 'prove') startProof(); else bidding();
    };
    const cb = root.querySelector('#call');
    if (cb) cb.onclick = () => { shotCall(st, who); view.sfx.whistle(); view.save(); startProof(); };
    if (mustCall) {
      shotCall(st, who);
      view.save();
      view.later(startProof, 1400);
    }
  }

  // ---------------------------------------------------------------- proof
  function startProof() {
    d.ui = 'prove';
    if (d.left === null) d.left = set.seconds * 1000;
    view.save();
    proof();
  }

  function proof() {
    const st = d.st;
    const by = st.bidder;
    frame(`${questionCard(q, { kicker: P > 1 ? `${players[st.caller].name} called it` : 'Prove it' })}
      <section class="ac-stage" style="--c:${players[by].color}">
        <div class="ac-bidline">
          <p class="ac-big"><small>${esc(players[by].name)}</small><span id="prog">${st.named.length}</span> / ${st.bid}</p>
          ${clockHTML('left')}
        </div>
        <div class="ac-meter"><span style="width:${(100 * st.named.length) / st.bid}%"></span></div>
        <div class="ac-entry" id="entry"></div>
        <div id="fb" aria-live="polite"></div>
        <p class="ac-strk">${set.strikes >= 99 ? 'Unlimited wrong answers' : `Strikes ${strikesHTML(st.misses.length, set.strikes + 1)}`} <button class="btn-quiet" id="quit">Give up</button></p>
        <div class="ac-chips">${st.named.map(i => `<button class="ac-chip on" data-profile="${i}">${esc(D.players[i].name)}</button>`).join('')}</div>
      </section>`);
    box = answerBox(root.querySelector('#entry'), D, { placeholder: 'Name a player…', onPick: i => answer(i) });
    box.focus();
    const el = root.querySelector('.ac-clock');
    clock?.stop();
    clock = makeClock({
      seconds: set.seconds,
      onTick: (left, total) => { d.left = left; paintClock(el, left, total); view.saveSoon(); },
      onEnd: () => { shotTimeUp(st); d.left = 0; view.sfx.bust(); done(); },
    });
    clock.reset(set.seconds);
    clock.add(-(set.seconds * 1000 - d.left) / 1000);
    paintClock(el, clock.left(), clock.total());
    clock.start();
    root.querySelector('#quit').onclick = () => { clock.stop(); st.misses.push(-1); st.phase = 'failed'; done(); };
  }

  function answer(i) {
    const st = d.st;
    const res = st.named.includes(i) ? { ok: false, dup: true } : q.check(i);
    const r = shotAnswer(st, i, res);
    const fb = root.querySelector('#fb');
    if (r.ok) { d.named[st.bidder]++; view.sfx.lock(); } else if (r.counted) { d.wrong[st.bidder]++; view.sfx.bust(); }
    if (fb) fb.innerHTML = feedbackHTML(D, i, res);
    view.save();
    if (st.phase !== 'prove') { clock.stop(); view.later(done, 600); return; }
    root.querySelector('#prog').textContent = st.named.length;
    root.querySelector('.ac-meter span').style.width = `${(100 * st.named.length) / st.bid}%`;
    root.querySelector('.ac-chips').innerHTML = st.named.map(j => `<button class="ac-chip on" data-profile="${j}">${esc(D.players[j].name)}</button>`).join('');
    const sk = root.querySelector('.ac-strk .ac-strikes');
    if (sk) sk.outerHTML = strikesHTML(st.misses.length, set.strikes + 1);
  }

  // ---------------------------------------------------------------- result
  function done() {
    clock?.stop();
    const st = d.st;
    if (d.ui !== 'result') {
      const out = shotOutcome(st);
      if (out.winner !== null) d.scores[out.winner] += out.points;
      d.log.push({ prompt: q.prompt, bid: st.bid, bidder: st.bidder, caller: st.caller, made: out.made, named: st.named.length, pool: q.answers.length });
      d.avoid.push(q.id);
      d.ui = 'result';
      view.save();
      if (out.made) view.best(st.bidder, 'bid', st.bid, { label: 'Biggest Call Your Shot bid made' });
      if (st.named.length >= 25) view.unlock(st.bidder, 'encyclopedia');
      if (!out.made && P > 1 && st.caller !== null) view.unlock(st.caller, 'bluff');
    }
    result();
  }

  function result() {
    const st = d.st;
    const out = shotOutcome(st);
    const named = new Map(st.named.map(i => [i, players[st.bidder]]));
    const last = d.round >= set.rounds;
    const head = P > 1
      ? (out.made ? `${esc(players[st.bidder].name)} named ${st.bid}. +${st.bid}` : `${esc(players[st.bidder].name)} came up short. ${esc(players[st.caller].name)} +${st.bid}`)
      : (out.made ? `Made it: ${st.bid} for ${st.bid}` : `${st.named.length} of ${st.bid}. Missed`);
    frame(`<section class="ac-verdict ${out.made ? 'good' : 'bad'}" style="--c:${players[st.bidder].color}">
        <p class="kicker">${esc(q.prompt)}</p><h2>${head}</h2>
        <p class="ac-cover">${esc(q.coverage || '')}</p>
      </section>
      <h3 class="ac-sub">All ${q.answers.length} answers</h3>
      ${revealHTML(D, q, named)}
      <div class="ac-actions"><button class="btn" id="next">${last ? 'Final standings' : 'Next round'}</button></div>`);
    root.querySelector('#next').onclick = () => {
      if (last) { d.ui = 'final'; view.save(); final(); return; }
      d.round++;
      d.qid = null;
      d.ui = 'intro';
      view.save();
      start();
    };
  }

  function final() {
    let result;
    if (P === 1) {
      const per = d.log.map(l => {
        const par = clamp(Math.round(l.pool * 0.2), 8, 25);
        return l.made ? 100 * Math.min(1, l.bid / par) : (50 * l.named) / l.bid;
      });
      const pts = per.reduce((a, b) => a + b, 0) / Math.max(1, per.length);
      result = gameResult(d.scores, [pts], { stats: [{ correct: d.named[0], attempts: d.named[0] + d.wrong[0] }], summary: `${fmt(d.scores[0])} points from ${d.log.filter(l => l.made).length}/${d.log.length} bids` });
    } else {
      const top = Math.max(1, ...d.scores);
      result = gameResult(d.scores, d.scores.map(v => (100 * v) / top), { stats: players.map((_, i) => ({ correct: d.named[i], attempts: d.named[i] + d.wrong[i] })), summary: d.log.map(l => `${players[l.bidder].name} ${l.bid}${l.made ? '✓' : '✗'}`).join(', ') });
    }
    view.finish(result);
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}">
      ${view.head({ round: 'Final' })}
      ${standingsHTML(players, d.scores, { fmtScore: v => `${fmt(v)} ${plural(v, 'pt', 'pts')}`, sub: i => `${d.named[i]} named · ${d.log.filter(l => l.bidder === i && l.made).length} bids made` })}
      <ol class="ac-log-list">${d.log.map((l, k) => `<li><b>Round ${k + 1}</b> ${esc(l.prompt)}: ${esc(players[l.bidder].name)} bid ${l.bid}, ${l.made ? 'made it' : `named ${l.named}`}</li>`).join('')}</ol>
      ${view.endActions()}
    </div>`;
  }

  async function start() {
    root.innerHTML = `<div class="wrap screen ac-screen ac-play" style="--ac:${view.g.accent}"><p class="kicker">Finding a category…</p></div>`;
    if (d.ui === 'final') { final(); return; }
    await loadRound();
    if (view.gone()) return;
    if (d.ui === 'intro') intro();
    else if (d.ui === 'bid') bidding();
    else if (d.ui === 'prove') proof();
    else if (d.ui === 'result') result();
  }
  await start();
}
