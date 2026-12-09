// Original pictograms for each arcade game. Single color: they take the
// game's accent from CSS (currentColor).

const S = (body, vb = '0 0 48 48') => `<svg viewBox="${vb}" aria-hidden="true" class="gicon">${body}</svg>`;
const st = 'fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"';

export const GAME_ICONS = {
  line: S(`<rect x="10" y="4" width="20" height="14" rx="2" fill="currentColor"/><path d="M20 18v26" ${st}/><path d="M4 34h40" stroke="currentColor" stroke-width="3.4" stroke-dasharray="2 5"/>`),
  rank: S(`<path d="M8 10h6M8 24h6M8 38h6" ${st}/><path d="M20 10h20M20 24h14M20 38h8" ${st}/>`),
  shot: S(`<circle cx="24" cy="24" r="17" ${st}/><circle cx="24" cy="24" r="8" ${st}/><path d="M24 2v10M24 36v10M2 24h10M36 24h10" ${st}/>`),
  lms: S(`<path d="M24 6v4M24 38v4" ${st}/><path d="M17 44h14M24 10c-6 0-9 5-9 11s4 9 4 13h10c0-4 4-7 4-13s-3-11-9-11z" ${st}/>`),
  battles: S(`<path d="M8 40L30 18M30 18l4-10 6 6-10 4M40 40L18 18M18 18L14 8 8 14l10 4" ${st}/><path d="M6 34l8 8M42 34l-8 8" ${st}/>`),
  whoami: S(`<circle cx="24" cy="17" r="9" ${st}/><path d="M8 44c2-9 8-14 16-14s14 5 16 14" ${st}/><path d="M21 14c0-2 1.5-3 3-3s3 1 3 2.6c0 2-3 2.2-3 4.4M24 21.5v.2" stroke="currentColor" stroke-width="2.6" fill="none" stroke-linecap="round"/>`),
  connect: S(`<circle cx="10" cy="12" r="5" ${st}/><circle cx="38" cy="12" r="5" ${st}/><circle cx="24" cy="38" r="5" ${st}/><path d="M14 15l7 18M34 15l-7 18M15 12h18" ${st}/>`),
  feud: S(`<rect x="6" y="6" width="36" height="36" rx="3" ${st}/><path d="M6 18h36M6 30h36" ${st}/><path d="M12 12h10M12 24h16M12 36h7" ${st}/>`),
  spot: S(`<path d="M6 36h36" ${st}/><path d="M24 36V12" stroke="currentColor" stroke-width="3.4" stroke-dasharray="3 4"/><path d="M10 36c4-14 8-20 14-20s10 6 14 20" ${st}/><circle cx="31" cy="21" r="3.5" fill="currentColor"/>`),
  gauntlet: S(`<path d="M14 6h20v8c0 7-4 12-10 12s-10-5-10-12z" fill="currentColor"/><path d="M14 9H7c0 6 3 9 7 9M34 9h7c0 6-3 9-7 9" ${st}/><path d="M24 26v8M15 42h18l-3-8H18z" fill="currentColor"/>`),
  daily: S(`<rect x="6" y="9" width="36" height="33" rx="3" ${st}/><path d="M6 19h36M15 4v9M33 4v9" ${st}/><path d="M16 30l5 5 10-10" ${st}/>`),
  trophy: S(`<path d="M14 6h20v8c0 7-4 12-10 12s-10-5-10-12z" fill="currentColor"/><path d="M24 26v8M15 42h18l-3-8H18z" fill="currentColor"/>`),
};
