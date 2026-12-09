// Screen pieces several games share: rebuilding a round's question after a
// reload, answer feedback, the full answer reveal and final standings.

import { esc, fmt } from '../../util.js';
import { toast } from '../../ui/components.js';
import { placesOf } from '../logic.js';

// Questions hold functions, so a saved game keeps only how to rebuild them:
// the round's seed. If the stats updated in between, the rebuilt question
// differs and the round restarts with it.
export async function questionFor(view, k, make, savedId) {
  const q = await make(view.rng(k, 'q'));
  if (savedId && q.id !== savedId) {
    toast('The stats updated since this round started, so it has a fresh category.');
    return { q, changed: true };
  }
  return { q, changed: false };
}

// Two players can share a name: say which one was picked.
function whoName(D, i) {
  const p = D.players[i];
  D._sameName ||= D.players.reduce((m, x) => m.set(x.name, (m.get(x.name) || 0) + 1), new Map());
  return D._sameName.get(p.name) > 1 ? `${p.name} (${p.pos}, ${p.from}–${String(p.to).slice(-2)})` : p.name;
}

export function feedbackHTML(D, i, res) {
  const name = i === null || i === undefined ? '' : esc(whoName(D, i));
  if (res.ok) return `<p class="ac-fb ok" role="status"><b>${name}</b> ${esc(res.text || res.answer?.text || 'counts')}</p>`;
  if (res.unknown) return `<p class="ac-fb unk" role="status"><b>${name}</b> ${esc(res.why)}. No strike.</p>`;
  if (res.dup) return `<p class="ac-fb dup" role="status"><b>${name}</b> was already named. No strike.</p>`;
  return `<p class="ac-fb no" role="status"><b>${name}</b> ${esc(res.why || 'doesn’t count')}</p>`;
}

// Every answer, best first. named: Map(i -> player who said it).
export function revealHTML(D, q, named = new Map(), { limit = 40, extra } = {}) {
  const rows = q.answers;
  const shown = rows.length > limit ? rows.slice(0, limit) : rows;
  const li = a => {
    const by = named.get(a.i);
    return `<li class="${by ? 'hit' : ''}" style="${by ? `--c:${by.color}` : ''}"><button data-profile="${a.i}">
      <span class="nm">${esc(a.name)}</span><span class="val">${esc(a.text)}</span>${by ? `<span class="by">${esc(by.name)}</span>` : ''}${extra ? extra(a) : ''}</button></li>`;
  };
  // Lists with no natural order (two franchises) aren't numbered.
  const tag = q.unranked ? 'ul' : 'ol';
  return `<${tag} class="ac-reveal">${shown.map(li).join('')}</${tag}>
    ${rows.length > limit ? `<details class="ac-more"><summary>Show all ${rows.length}</summary><${tag} class="ac-reveal" start="${limit + 1}">${rows.slice(limit).map(li).join('')}</${tag}></details>` : ''}`;
}

// Final table. scores: numbers; fmtScore formats one; sub(i) adds a detail line.
export function standingsHTML(players, scores, { fmtScore = v => fmt(v), sub, higherBetter = true, title = 'Final' } = {}) {
  const places = placesOf(scores, higherBetter);
  const order = players.map((p, i) => i).sort((a, b) => places[a] - places[b]);
  return `<div class="ac-final">
    <p class="kicker">${esc(title)}</p>
    <ol class="ac-stand">${order.map(i => `<li class="${places[i] === 1 ? 'win' : ''}" style="--c:${players[i].color}">
      <span class="pl">${places[i]}</span><b>${esc(players[i].name)}</b><span class="sc">${fmtScore(scores[i])}</span>${sub ? `<small>${sub(i)}</small>` : ''}</li>`).join('')}</ol>
  </div>`;
}

export const nameOf = (D, i) => D.players[i]?.name || '';

// Size windows for list games by level: deeper lists for harder levels
// would make them easier, so harder levels get shorter, rarer lists.
export const LIST_SIZE = {
  casual: [25, 160], pro: [20, 220], expert: [15, 200], sicko: [12, 160],
};
