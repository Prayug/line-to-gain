// Shareable result graphic, drawn on a canvas in the game's broadcast style,
// plus a plain-text summary and challenge links.

import { fmt, plural } from './util.js';
import { encodeChallenge } from './engine.js';

export function challengeUrl(round) {
  const base = location.origin + location.pathname;
  return `${base}?c=${encodeChallenge(round)}`;
}

export function resultText(match, round, st) {
  const lines = [`LINE TO GAIN · ${round.stat.label} · ${round.scope.label}`, `The line: ${fmt(round.target)} · ${round.n} each`];
  if (round.rules.length) lines.push(`Rule: ${round.rules.map(r => r.label).join(' + ')}`);
  for (const r of st.ranked) {
    const p = match.players[r.i];
    const pct = round.target ? ((100 * r.off) / round.target).toFixed(1) : '0';
    const tag = r.bust ? 'BUST' : r.off === 0 ? 'DEAD ON' : `${r.diff > 0 ? '+' : '−'}${fmt(r.off)}`;
    lines.push(`${r.place}. ${p.name}: ${fmt(r.total)} (${tag}, ${pct}% off)`);
  }
  lines.push(challengeUrl(round));
  return lines.join('\n');
}

const W = 1080;
const H = 1350;

export async function resultImage(match, round, st) {
  try { await document.fonts?.ready; } catch { /* draw with fallbacks */ }
  // Drawn tall, then cropped to the content (long titles and big groups need the room).
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H + 700;
  const g = cv.getContext('2d');
  const display = '"Big Shoulders Display", Impact, sans-serif';
  const cond = '"Barlow Condensed", "Arial Narrow", sans-serif';

  // Night stadium background
  g.fillStyle = '#06110d';
  g.fillRect(0, 0, W, cv.height);
  const glow = g.createRadialGradient(150, -80, 10, 150, -80, 900);
  glow.addColorStop(0, 'rgba(255,244,214,.20)');
  glow.addColorStop(1, 'rgba(255,244,214,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, cv.height);

  // Header
  g.fillStyle = '#ff6a1a';
  g.fillRect(70, 70, 54, 40);
  g.fillStyle = '#c64b0a';
  g.fillRect(93, 110, 9, 44);
  g.fillStyle = '#f4f1e8';
  g.font = `900 64px ${display}`;
  g.fillText('LINE TO GAIN', 148, 128);
  g.fillStyle = '#a8bcb1';
  g.font = `700 28px ${cond}`;
  g.fillText(new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase(), 150, 166);

  // Category
  g.fillStyle = '#ffd23a';
  g.font = `800 28px ${cond}`;
  g.fillText(`${round.scope.label.toUpperCase()} · ${round.badge.toUpperCase()}`, 70, 250);
  g.fillStyle = '#f4f1e8';
  g.font = `900 ${round.stat.label.length > 22 ? 64 : 84}px ${display}`;
  const titleEnd = wrapText(g, round.stat.label.toUpperCase(), 70, 330, W - 140, 80);
  let y = Math.max(round.stat.label.length > 22 ? 420 : 400, titleEnd + 64);
  if (round.rules.length) {
    g.fillStyle = '#ff4d5e';
    g.font = `800 30px ${cond}`;
    g.fillText(`RULE: ${round.rules.map(r => r.label.toUpperCase()).join(' + ')}`, 70, y);
    y += 50;
  }

  // The line (down marker)
  g.fillStyle = '#ff6a1a';
  roundRect(g, 70, y, 420, 170, 12);
  g.fill();
  g.fillStyle = '#0a0c0b';
  g.font = `800 26px ${cond}`;
  g.fillText('THE LINE', 100, y + 46);
  g.font = `900 ${fmt(round.target).length > 7 ? 92 : 116}px ${display}`;
  g.fillText(fmt(round.target), 98, y + 150);
  g.fillStyle = '#f4f1e8';
  g.font = `800 34px ${cond}`;
  g.fillText(`${round.n} ${plural(round.n, 'PLAYER', 'PLAYERS')} EACH`, 530, y + 70);
  g.fillStyle = '#a8bcb1';
  g.font = `700 28px ${cond}`;
  g.fillText(`${round.mode === 'pir' ? 'CLOSEST WITHOUT GOING OVER' : 'CLOSEST TO THE LINE WINS'}`, 530, y + 114);
  y += 230;

  // Field strip with drives
  const fx = 70;
  const fw = W - 140;
  const rowH = Math.min(84, Math.floor(520 / Math.max(1, st.rows.length)));
  const fh = rowH * st.rows.length + 40;
  g.fillStyle = '#0f3a2a';
  g.fillRect(fx, y, fw, fh);
  for (let k = 0; k <= 10; k++) {
    g.fillStyle = k % 5 === 0 ? 'rgba(244,241,232,.45)' : 'rgba(244,241,232,.2)';
    g.fillRect(fx + (fw * k) / 10, y, 2, fh);
  }
  const max = Math.max(round.target / 0.72, ...st.rows.map(r => Math.max(0, r.total) / 0.95));
  const lineX = fx + (fw * round.target) / max;
  st.ranked.forEach((r, n) => {
    const p = match.players[r.i];
    const cy = y + 20 + n * rowH + rowH / 2;
    const ex = fx + (fw * Math.max(0, r.total)) / max;
    g.fillStyle = p.color;
    g.fillRect(fx, cy - 7, Math.max(4, Math.min(ex, lineX) - fx), 14);
    if (ex > lineX) {
      g.save();
      g.globalAlpha = 0.55;
      g.fillRect(lineX, cy - 7, ex - lineX, 14);
      g.restore();
    }
    g.beginPath();
    g.arc(ex, cy, 16, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f4f1e8';
    g.font = `900 30px ${display}`;
    g.fillText(p.name.toUpperCase().slice(0, 14), fx + 14, cy - 14);
  });
  g.fillStyle = '#ffd23a';
  g.fillRect(lineX - 4, y - 10, 8, fh + 20);
  y += fh + 60;

  // Leaderboard
  st.ranked.slice(0, 6).forEach((r, n) => {
    const p = match.players[r.i];
    const rowY = y + n * 62;
    g.fillStyle = n === 0 ? p.color : '#11241b';
    g.fillRect(70, rowY, W - 140, 52);
    g.fillStyle = n === 0 ? '#0a0c0b' : '#f4f1e8';
    g.font = `900 34px ${display}`;
    g.fillText(`${r.place}. ${p.name.toUpperCase().slice(0, 16)}`, 90, rowY + 38);
    const tag = r.bust ? 'BUST' : r.off === 0 ? 'DEAD ON' : `${r.diff > 0 ? '+' : '−'}${fmt(r.off)}`;
    g.font = `800 30px ${cond}`;
    const txt = `${fmt(r.total)}  ·  ${tag}`;
    g.fillText(txt, W - 90 - g.measureText(txt).width, rowY + 37);
  });

  // Crop to the content so small groups don't leave a blank card.
  const endY = Math.min(cv.height, y + Math.min(6, st.ranked.length) * 62 + 70);
  g.fillStyle = '#6f857a';
  g.font = `700 24px ${cond}`;
  g.fillText(location.host + location.pathname.replace(/\/$/, ''), 70, endY - 24);
  const out = document.createElement('canvas');
  out.width = W;
  out.height = endY;
  out.getContext('2d').drawImage(cv, 0, 0);
  return new Promise(res => out.toBlob(res, 'image/png'));
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function wrapLines(g, text, maxW) {
  const out = [];
  let line = '';
  for (const w of text.split(' ')) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxW && line) { out.push(line); line = w; } else line = test;
  }
  out.push(line);
  return out;
}

// Draws wrapped text and returns the baseline of the last line.
function wrapText(g, text, x, y, maxW, lineH) {
  const lines = wrapLines(g, text, maxW);
  lines.forEach((l, k) => g.fillText(l, x, y + k * lineH));
  return y + (lines.length - 1) * lineH;
}

export async function shareResult(match, round, st) {
  return shareBlob(resultText(match, round, st), await resultImage(match, round, st));
}

export async function shareRank(match, round, st) {
  return shareBlob(rankText(match, round, st), await rankImage(match, round, st));
}

async function shareBlob(text, blob) {
  const file = blob ? new File([blob], 'line-to-gain.png', { type: 'image/png' }) : null;
  if (file && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text, title: 'Line to Gain' });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
    }
  }
  if (blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'line-to-gain.png';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return 'downloaded';
  }
  return 'failed';
}

// ---------------------------------------------------------------- blind rank

export function rankText(match, round, st) {
  const lines = [`LINE TO GAIN · BLIND RANK · ${round.stat.label} · ${round.scope.label}`];
  if (round.rules.length) lines.push(`Rule: ${round.rules.map(r => r.label).join(' + ')}`);
  lines.push('The real order:');
  round.actual.forEach((id, k) => {
    const it = round.items.find(x => x.id === id);
    lines.push(`${k + 1}. ${it.name} (${fmt(it.value)})`);
  });
  for (const row of st.ranked) lines.push(`${row.place}. ${match.players[row.i].name}: ${row.correct}/${round.n} in the right spot`);
  lines.push(challengeUrl(round));
  return lines.join('\n');
}

export async function rankImage(match, round, st) {
  try { await document.fonts?.ready; } catch { /* draw with fallbacks */ }
  const display = '"Big Shoulders Display", Impact, sans-serif';
  const cond = '"Barlow Condensed", "Arial Narrow", sans-serif';
  const rowH = 74;
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d');
  const titleFont = `900 ${round.stat.label.length > 22 ? 62 : 80}px ${display}`;
  g.font = titleFont;
  const titleLines = wrapLines(g, round.stat.label.toUpperCase(), W - 140).length;
  const H2 = 400 + (titleLines - 1) * 76 + (round.rules.length ? 44 : 0) + round.n * rowH + st.ranked.length * 62 + 150;
  cv.width = W;
  cv.height = H2;
  g.fillStyle = '#06110d';
  g.fillRect(0, 0, W, H2);
  g.fillStyle = '#ff6a1a';
  g.fillRect(70, 70, 54, 40);
  g.fillStyle = '#c64b0a';
  g.fillRect(93, 110, 9, 44);
  g.fillStyle = '#f4f1e8';
  g.font = `900 64px ${display}`;
  g.fillText('LINE TO GAIN', 148, 128);
  g.fillStyle = '#ffd23a';
  g.font = `800 28px ${cond}`;
  g.fillText(`BLIND RANK · ${round.scope.label.toUpperCase()} · ${round.badge.toUpperCase()}`, 70, 230);
  g.fillStyle = '#f4f1e8';
  g.font = titleFont;
  let y = wrapText(g, round.stat.label.toUpperCase(), 70, 310, W - 140, 76) + 56;
  if (round.rules.length) {
    g.fillStyle = '#ff4d5e';
    g.font = `800 28px ${cond}`;
    g.fillText(`RULE: ${round.rules.map(r => r.label.toUpperCase()).join(' + ')}`, 70, y);
    y += 44;
  }
  y += 20;
  // The real order, with a dot per player: filled when they had it right.
  round.actual.forEach((id, k) => {
    const it = round.items.find(x => x.id === id);
    const rowY = y + k * rowH;
    g.fillStyle = k % 2 ? '#0c1913' : '#11241b';
    g.fillRect(70, rowY, W - 140, rowH - 8);
    g.fillStyle = '#ff6a1a';
    g.font = `900 40px ${display}`;
    g.fillText(String(k + 1), 92, rowY + 48);
    g.fillStyle = '#f4f1e8';
    g.font = `900 34px ${display}`;
    g.fillText(it.name.toUpperCase().slice(0, 24), 150, rowY + 46);
    g.fillStyle = '#a8bcb1';
    g.font = `700 26px ${cond}`;
    const v = fmt(it.value);
    g.fillText(v, W - 90 - match.players.length * 34 - g.measureText(v).width - 16, rowY + 44);
    match.players.forEach((p, i) => {
      const placed = round.boards[i][k];
      const right = placed !== null && round.items[placed].id === id;
      const cx = W - 90 - (match.players.length - 1 - i) * 34;
      g.beginPath();
      g.arc(cx, rowY + 33, 12, 0, Math.PI * 2);
      if (right) { g.fillStyle = p.color; g.fill(); } else { g.strokeStyle = p.color; g.lineWidth = 3; g.stroke(); }
    });
  });
  y += round.n * rowH + 30;
  st.ranked.forEach((row, n) => {
    const p = match.players[row.i];
    const rowY = y + n * 62;
    g.fillStyle = n === 0 ? p.color : '#11241b';
    g.fillRect(70, rowY, W - 140, 52);
    g.fillStyle = n === 0 ? '#0a0c0b' : '#f4f1e8';
    g.font = `900 34px ${display}`;
    g.fillText(`${row.place}. ${p.name.toUpperCase().slice(0, 16)}`, 90, rowY + 38);
    g.font = `800 30px ${cond}`;
    const txt = `${row.correct}/${round.n} RIGHT`;
    g.fillText(txt, W - 90 - g.measureText(txt).width, rowY + 37);
  });
  g.fillStyle = '#6f857a';
  g.font = `700 24px ${cond}`;
  g.fillText(location.host + location.pathname.replace(/\/$/, ''), 70, H2 - 40);
  return new Promise(res => cv.toBlob(res, 'image/png'));
}
