// Canvas renderer for the game board (UI layer). Draws terrain, entities, routes and overlays.

import { T } from '../core/map.js';
import { COLORS } from './dom.js';

const LETTER = { worker: 'W', soldier: 'S', base: 'B', barracks: 'K', tower: 'T' };

export function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/** Base layer: background, grid, obstacles and resource nodes. */
export function drawTerrain(ctx, size, map, opts = {}) {
  const W = map.width, H = map.height, cs = size / W;
  ctx.fillStyle = COLORS.bg; ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, t = map.terrain[i];
    const px = x * cs, py = y * cs;
    if (t === T.OBSTACLE) {
      const g = ctx.createLinearGradient(px, py, px, py + cs);
      g.addColorStop(0, '#585f72'); g.addColorStop(1, '#3d4352');
      ctx.fillStyle = g; rr(ctx, px + 1, py + 1, cs - 2, cs - 2, cs * 0.16); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(px + cs * 0.18, py + cs * 0.14, cs * 0.64, 1);
    } else {
      ctx.fillStyle = (x + y) % 2 ? '#10131e' : '#121624';
      ctx.fillRect(px, py, cs, cs);
    }
  }
  ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = 0; k <= W; k++) { ctx.moveTo(k * cs + 0.5, 0); ctx.lineTo(k * cs + 0.5, size); }
  for (let k = 0; k <= H; k++) { ctx.moveTo(0, k * cs + 0.5); ctx.lineTo(size, k * cs + 0.5); }
  ctx.stroke();
  for (let i = 0; i < W * H; i++) if (map.terrain[i] === T.RESOURCE) drawNode(ctx, cs, i % W, Math.floor(i / W), map.gold[i] / (opts.goldPerNode || 3000));
}

function drawNode(ctx, cs, x, y, frac) {
  const cx = (x + 0.5) * cs, cy = (y + 0.5) * cs, r = cs * 0.3;
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, cs * 0.6);
  glow.addColorStop(0, 'rgba(245,196,81,0.28)'); glow.addColorStop(1, 'rgba(245,196,81,0)');
  ctx.fillStyle = glow; ctx.fillRect(x * cs, y * cs, cs, cs);
  ctx.beginPath();
  ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 0.86, cy - r * 0.2); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r * 0.86, cy - r * 0.2); ctx.closePath();
  const g = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  g.addColorStop(0, '#ffe08a'); g.addColorStop(1, '#d99a1e');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1; ctx.stroke();
  // remaining Gold ring
  ctx.beginPath(); ctx.arc(cx, cy, cs * 0.42, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, frac)));
  ctx.strokeStyle = 'rgba(245,196,81,0.55)'; ctx.lineWidth = Math.max(1.5, cs * 0.05); ctx.stroke();
}

export function cellCenter(cs, W, i) { return [((i % W) + 0.5) * cs, (Math.floor(i / W) + 0.5) * cs]; }

export function drawPath(ctx, cs, W, cells, { color = COLORS.purple, width = 3, dash = [], alpha = 1, dots = false } = {}) {
  if (!cells || cells.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.setLineDash(dash);
  ctx.beginPath();
  cells.forEach((c, k) => { const [x, y] = cellCenter(cs, W, c); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
  ctx.setLineDash([]);
  if (dots) {
    ctx.fillStyle = color;
    for (const c of cells.slice(1)) { const [x, y] = cellCenter(cs, W, c); ctx.beginPath(); ctx.arc(x, y, width * 0.9, 0, 7); ctx.fill(); }
  }
  const [ex, ey] = cellCenter(cs, W, cells[cells.length - 1]);
  ctx.beginPath(); ctx.arc(ex, ey, cs * 0.16, 0, 7); ctx.fillStyle = color; ctx.fill();
  ctx.restore();
}

/** Small text label above a cell, kept inside the board. */
export function drawTag(ctx, cs, W, cell, text, size) {
  const [cx, cy] = cellCenter(cs, W, cell);
  ctx.save();
  ctx.font = `600 ${Math.max(11, Math.round(cs * 0.26))}px Heebo, system-ui, sans-serif`;
  const w = ctx.measureText(text).width + 12, hgt = Math.max(17, cs * 0.4);
  const x = Math.min(Math.max(2, cx - w / 2), size - w - 2), y = cy - cs * 0.6 - hgt < 2 ? cy + cs * 0.6 : cy - cs * 0.6 - hgt;
  ctx.fillStyle = 'rgba(10,11,18,0.9)'; rr(ctx, x, y, w, hgt, 5); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + w / 2, y + hgt / 2);
  ctx.restore();
}

export function highlightCells(ctx, cs, W, cells, color, alpha = 0.22, inset = 2) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = color;
  for (const c of cells) { rr(ctx, (c % W) * cs + inset, Math.floor(c / W) * cs + inset, cs - inset * 2, cs - inset * 2, cs * 0.15); ctx.fill(); }
  ctx.restore();
}

export function outlineCell(ctx, cs, W, c, color, width = 2, dash = []) {
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
  rr(ctx, (c % W) * cs + 1.5, Math.floor(c / W) * cs + 1.5, cs - 3, cs - 3, cs * 0.18); ctx.stroke(); ctx.restore();
}

/** Draw one entity at fractional cell position (fx, fy). */
export function drawEntity(ctx, cs, e, fx, fy, { selected = false, cfg } = {}) {
  const cx = (fx + 0.5) * cs, cy = (fy + 0.5) * cs;
  const col = COLORS.p[e.owner], deep = COLORS.pDeep[e.owner];
  ctx.save();
  if (e.building) ctx.globalAlpha = 0.55;
  if (selected) {
    ctx.beginPath(); ctx.arc(cx, cy, cs * 0.54, 0, 7);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
    ctx.shadowColor = COLORS.purple; ctx.shadowBlur = 14;
  }
  const grad = ctx.createLinearGradient(cx, cy - cs / 2, cx, cy + cs / 2);
  grad.addColorStop(0, col); grad.addColorStop(1, deep);
  ctx.fillStyle = grad; ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.2;
  const r = cs * 0.5;
  switch (e.kind) {
    case 'worker':
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.56, 0, 7); ctx.fill(); ctx.stroke(); break;
    case 'soldier':
      ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.78); ctx.lineTo(cx + r * 0.7, cy - r * 0.42); ctx.lineTo(cx + r * 0.55, cy + r * 0.38);
      ctx.lineTo(cx, cy + r * 0.78); ctx.lineTo(cx - r * 0.55, cy + r * 0.38); ctx.lineTo(cx - r * 0.7, cy - r * 0.42); ctx.closePath();
      ctx.fill(); ctx.stroke(); break;
    case 'base':
      rr(ctx, cx - r * 0.9, cy - r * 0.9, r * 1.8, r * 1.8, r * 0.3); ctx.fill(); ctx.lineWidth = 2; ctx.stroke(); break;
    case 'barracks':
      rr(ctx, cx - r * 0.78, cy - r * 0.62, r * 1.56, r * 1.4, r * 0.18); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - r * 0.85, cy - r * 0.55); ctx.lineTo(cx, cy - r * 0.95); ctx.lineTo(cx + r * 0.85, cy - r * 0.55); ctx.stroke(); break;
    case 'tower':
      ctx.beginPath(); ctx.moveTo(cx - r * 0.5, cy + r * 0.8); ctx.lineTo(cx - r * 0.38, cy - r * 0.5); ctx.lineTo(cx - r * 0.62, cy - r * 0.5);
      ctx.lineTo(cx - r * 0.62, cy - r * 0.85); ctx.lineTo(cx + r * 0.62, cy - r * 0.85); ctx.lineTo(cx + r * 0.62, cy - r * 0.5);
      ctx.lineTo(cx + r * 0.38, cy - r * 0.5); ctx.lineTo(cx + r * 0.5, cy + r * 0.8); ctx.closePath(); ctx.fill(); ctx.stroke(); break;
  }
  ctx.shadowBlur = 0;
  if (e.building) {
    ctx.globalAlpha = 1;
    ctx.setLineDash([3, 3]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2;
    rr(ctx, cx - r * 0.92, cy - r * 0.92, r * 1.84, r * 1.84, r * 0.22); ctx.stroke(); ctx.setLineDash([]);
  }
  // letter label (shape + label so information does not depend on colour alone, NFR-U-05)
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#fff';
  ctx.font = `700 ${Math.round(cs * (e.kind === 'base' ? 0.42 : 0.34))}px Heebo, system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(LETTER[e.kind], cx, cy + cs * 0.02);
  // HP bar
  if (e.hp < e.maxHp) {
    const bw = cs * 0.76, bx = cx - bw / 2, by = (fy + 1) * cs - cs * 0.13;
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(bx, by, bw, Math.max(2, cs * 0.08));
    const f = e.hp / e.maxHp;
    ctx.fillStyle = f > 0.5 ? COLORS.green : f > 0.25 ? COLORS.gold : '#f87171';
    ctx.fillRect(bx, by, bw * f, Math.max(2, cs * 0.08));
  }
  // training indicator
  if (e.training) {
    ctx.beginPath(); ctx.arc(cx + r * 0.75, cy - r * 0.75, cs * 0.11, 0, 7);
    ctx.fillStyle = COLORS.purple; ctx.fill(); ctx.strokeStyle = '#0b0c14'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  ctx.restore();
}

export function drawCombat(ctx, cs, W, shots, alpha) {
  if (!shots?.length || alpha <= 0) return;
  ctx.save(); ctx.globalAlpha = alpha;
  for (const s of shots) {
    const [x1, y1] = cellCenter(cs, W, s.from), [x2, y2] = cellCenter(cs, W, s.to);
    ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 2; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(x2, y2, cs * 0.22, 0, 7); ctx.strokeStyle = 'rgba(253,230,138,0.8)'; ctx.stroke();
  }
  ctx.restore();
}

export { LETTER };

/**
 * Small status badge in the top-right corner of a unit: what it is doing right now.
 * kind: 'idle' | 'harvest' | 'build' | 'move' | 'attack' | 'defend' | 'retreat'
 */
export function drawStatus(ctx, cs, fx, fy, kind, t = 0) {
  if (!kind) return;
  const cx = (fx + 0.86) * cs, cy = (fy + 0.16) * cs, r = Math.max(5, cs * 0.17);
  ctx.save();
  if (kind === 'idle') {
    // pulsing ring around the unit: "I need an order"
    const a = 0.55 + 0.45 * Math.sin(t / 260);
    ctx.beginPath(); ctx.arc((fx + 0.5) * cs, (fy + 0.5) * cs, cs * 0.44, 0, 7);
    ctx.strokeStyle = `rgba(245,196,81,${a})`; ctx.lineWidth = Math.max(1.5, cs * 0.06); ctx.setLineDash([cs * 0.12, cs * 0.08]); ctx.stroke();
    ctx.setLineDash([]);
  }
  const col = { idle: '#f5c451', harvest: '#f5c451', build: '#34d399', move: '#a78bfa', attack: '#f87171', defend: '#60a5fa', retreat: '#9aa3b8' }[kind];
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7);
  ctx.fillStyle = '#0b0d16'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = Math.max(1.2, r * 0.22); ctx.lineCap = 'round';
  const k = r * 0.5;
  ctx.beginPath();
  switch (kind) {
    case 'idle': ctx.font = `700 ${Math.round(r * 1.25)}px Heebo, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('!', cx, cy + 0.5); break;
    case 'harvest': ctx.moveTo(cx, cy - k); ctx.lineTo(cx + k, cy); ctx.lineTo(cx, cy + k); ctx.lineTo(cx - k, cy); ctx.closePath(); ctx.fill(); break;
    case 'build': ctx.moveTo(cx - k, cy + k); ctx.lineTo(cx + k * 0.4, cy - k * 0.4); ctx.moveTo(cx, cy - k); ctx.lineTo(cx + k, cy); ctx.stroke(); break;
    case 'move': ctx.moveTo(cx - k, cy); ctx.lineTo(cx + k, cy); ctx.moveTo(cx + k * 0.2, cy - k * 0.7); ctx.lineTo(cx + k, cy); ctx.lineTo(cx + k * 0.2, cy + k * 0.7); ctx.stroke(); break;
    case 'attack': ctx.moveTo(cx - k, cy + k); ctx.lineTo(cx + k, cy - k); ctx.moveTo(cx - k, cy - k); ctx.lineTo(cx + k, cy + k); ctx.stroke(); break;
    case 'defend': ctx.arc(cx, cy, k * 0.8, 0, 7); ctx.stroke(); break;
    case 'retreat': ctx.moveTo(cx + k, cy); ctx.lineTo(cx - k, cy); ctx.moveTo(cx - k * 0.2, cy - k * 0.7); ctx.lineTo(cx - k, cy); ctx.lineTo(cx - k * 0.2, cy + k * 0.7); ctx.stroke(); break;
  }
  ctx.restore();
}
