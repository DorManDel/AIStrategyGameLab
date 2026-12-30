// 2.5D view of the board (UI layer only): an isometric projection with a camera that turns in 90-degree steps
// and zooms. The ground (terrain, routes, highlights) is the 2D board drawn into an offscreen canvas and laid flat
// with one affine transform; obstacles, nodes, structures and units stand on it, drawn back to front.
// All shapes are drawn in code (original art). Clicks map back to cells through the inverse projection.

import { T } from '../core/map.js';
import { COLORS } from './dom.js';
import { drawStatus, rr } from './board.js';

export const GROUND_CELL = 40;          // pixels per cell of the offscreen ground
const TILT = 0.58;                      // vertical squash of the ground plane in the normal view
const ZS = 0.78;                        // screen pixels per height unit, as a share of a cell, in the normal view

/**
 * Camera: the shown values (angle, tilt, zoom, centre u, v in cells) ease toward the target ones, so turning,
 * zooming, panning and the top view animate. Free rotation and dragging set both at once.
 */
export function makeCamera(turns = 0) {
  const a = Math.PI / 4 + turns * Math.PI / 2;
  const v = { angle: a, tilt: TILT, zoom: 1, u: null, v: null };
  return { ...v, target: { ...v } };
}
const QUARTER = Math.PI / 2;
/** Turn by 90 degrees to the next diagonal view (after a free turn, it snaps to the nearest one first). */
export function turnCamera(cam, dir) {
  const k = Math.round((cam.target.angle - Math.PI / 4) / QUARTER);
  const snapped = Math.PI / 4 + k * QUARTER;
  cam.target.angle = Math.abs(snapped - cam.target.angle) > 1e-6 ? snapped : snapped + dir * QUARTER;
}
export function rotateCamera(cam, da) { cam.angle += da; cam.target.angle = cam.angle; }
export const clampZoom = z => Math.max(0.6, Math.min(4, z));
export function zoomCamera(cam, f) { cam.target.zoom = clampZoom(cam.target.zoom * f); }
export function toggleTopView(cam) { cam.target.tilt = cam.target.tilt > 0.9 ? TILT : 1; return cam.target.tilt > 0.9; }
export function resetCamera(cam, W, H) { Object.assign(cam.target, { angle: Math.PI / 4, tilt: TILT, zoom: 1, u: W / 2, v: H / 2 }); }
/** Look at the cells (u, v) at the given zoom. */
export function focusCamera(cam, u, v, zoom) { Object.assign(cam.target, { u, v, zoom: clampZoom(zoom) }); }

/** Moves the shown values toward the targets; returns true while anything is still moving. */
export function stepCamera(cam, dt, W = 16, H = W) {
  if (cam.u == null) { cam.u = cam.target.u ?? W / 2; cam.v = cam.target.v ?? H / 2; }
  if (cam.target.u == null) { cam.target.u = cam.u; cam.target.v = cam.v; }
  const f = Math.min(1, dt / 90);
  let moving = false;
  for (const key of ['angle', 'tilt', 'zoom', 'u', 'v']) {
    const d = cam.target[key] - cam[key], eps = key === 'u' || key === 'v' ? 1e-3 : 1e-4;
    if (Math.abs(d) < eps) cam[key] = cam.target[key]; else { cam[key] += d * f; moving = true; }
  }
  return moving;
}
/** Set shown and target values at once (dragging, pinching). */
export function setCamera(cam, values) { Object.assign(cam, values); Object.assign(cam.target, values); }

/** The projection for one frame: cells (u, v) and height z to screen pixels. */
export function layout(cam, w, h, W, H) {
  const c = Math.cos(cam.angle), s = Math.sin(cam.angle), tilt = cam.tilt ?? TILT;
  const zs = ZS * (1 - tilt) / (1 - TILT);                       // heights flatten out in the top view
  const k = Math.min(w * 0.96 / (W * Math.SQRT2), h * 0.9 / (H * Math.SQRT2 * tilt + 2 * zs / ZS)) * cam.zoom;
  return { c, s, k, W, H, tilt, zs, u0: cam.u ?? W / 2, v0: cam.v ?? H / 2, cx: w / 2, cy: h / 2 + k * 0.45 * zs / ZS };
}
export function project(L, u, v, z = 0) {
  const gx = u - L.u0, gy = v - L.v0;
  const rx = gx * L.c - gy * L.s, ry = gx * L.s + gy * L.c;
  return [L.cx + rx * L.k, L.cy + ry * L.k * L.tilt - z * L.k * L.zs];
}
/** Depth of a point: larger is nearer the viewer, so it is drawn later. */
export const depth = (L, u, v) => (u - L.u0) * L.s + (v - L.v0) * L.c;
export function unproject(L, sx, sy) {
  const rx = (sx - L.cx) / L.k, ry = (sy - L.cy) / (L.k * L.tilt);
  return [rx * L.c + ry * L.s + L.u0, -rx * L.s + ry * L.c + L.v0];
}
export function cellAt(L, sx, sy) {
  const [u, v] = unproject(L, sx, sy), x = Math.floor(u), y = Math.floor(v);
  return x < 0 || y < 0 || x >= L.W || y >= L.H ? -1 : y * L.W + x;
}

/** Sky, the slab under the board, and the ground laid flat. */
export function drawGround(ctx, L, ground, w, h, dpr) {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#171b2e'); sky.addColorStop(1, '#0a0c15');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
  prism(ctx, L, 0, 0, L.W, L.H, -0.55, 0, { top: '#1a1f30', side: ['#262c40', '#1b2032'], edge: 'rgba(255,255,255,0.05)' });
  const g = GROUND_CELL, f = L.k / g;
  const [ox, oy] = project(L, 0, 0);
  ctx.save();
  ctx.setTransform(dpr * f * L.c, dpr * f * L.s * L.tilt, dpr * -f * L.s, dpr * f * L.c * L.tilt, dpr * ox, dpr * oy);
  ctx.drawImage(ground, 0, 0);
  ctx.restore();
}

/** A box over the cells [x0, x1) x [y0, y1) from height z0 to z1: the faces turned to the viewer, then the top. */
export function prism(ctx, L, x0, y0, x1, y1, z0, z1, { top, side, edge = 'rgba(0,0,0,0.25)' }) {
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const normals = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  for (let i = 0; i < 4; i++) {
    const [nx, ny] = normals[i];
    if (nx * L.s + ny * L.c <= 0) continue;                    // faces away from the camera
    const a = corners[i], b = corners[(i + 1) % 4];
    const p = [project(L, a[0], a[1], z0), project(L, b[0], b[1], z0), project(L, b[0], b[1], z1), project(L, a[0], a[1], z1)];
    ctx.beginPath(); p.forEach(([x, y], j) => j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath();
    // light from the upper left of the board: faces whose screen normal points right are darker
    ctx.fillStyle = (nx * L.c - ny * L.s) > 0 ? side[1] : side[0]; ctx.fill();
    ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();
  }
  ctx.beginPath(); corners.forEach(([u, v], j) => { const [x, y] = project(L, u, v, z1); j ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath();
  ctx.fillStyle = top; ctx.fill(); ctx.strokeStyle = edge; ctx.stroke();
}

function shadow(ctx, L, u, v, r) {
  const [x, y] = project(L, u, v);
  ctx.save(); ctx.fillStyle = 'rgba(0,0,0,0.38)';
  ctx.beginPath(); ctx.ellipse(x, y, r * L.k, r * L.k * L.tilt, 0, 0, 7); ctx.fill(); ctx.restore();
}

const hash2 = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const LETTER = { worker: 'W', soldier: 'S', base: 'B', barracks: 'K', tower: 'T' };

/** The 2.5D ground: grass in a few shades, trodden earth around Gold nodes, a faint grid. Drawn flat, laid flat later. */
export function drawIsoTerrain(ctx, size, map) {
  const W = map.width, H = map.height, cs = size / W;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, n = hash2(x, y);
    const g = 52 + Math.round(n * 14), r = 34 + Math.round(n * 8);
    ctx.fillStyle = `rgb(${r},${g + 26},${r - 4})`;
    ctx.fillRect(x * cs, y * cs, cs + 0.5, cs + 0.5);
    if (n > 0.72) {                                                      // tufts
      ctx.fillStyle = `rgba(150,200,110,0.18)`;
      for (let k = 0; k < 3; k++) ctx.fillRect(x * cs + cs * hash2(x + k, y * 3), y * cs + cs * hash2(x * 3, y + k), cs * 0.12, cs * 0.05);
    }
    if (map.terrain[i] === T.RESOURCE) {
      const gr = ctx.createRadialGradient((x + 0.5) * cs, (y + 0.5) * cs, 0, (x + 0.5) * cs, (y + 0.5) * cs, cs * 1.1);
      gr.addColorStop(0, 'rgba(140,105,60,0.9)'); gr.addColorStop(1, 'rgba(140,105,60,0)');
      ctx.fillStyle = gr; ctx.fillRect((x - 0.6) * cs, (y - 0.6) * cs, cs * 2.2, cs * 2.2);
    }
    if (map.terrain[i] === T.OBSTACLE) { ctx.fillStyle = 'rgba(20,25,20,0.45)'; ctx.fillRect(x * cs, y * cs, cs, cs); }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1; ctx.beginPath();
  for (let k = 0; k <= W; k++) { ctx.moveTo(k * cs + 0.5, 0); ctx.lineTo(k * cs + 0.5, size); }
  for (let k = 0; k <= H; k++) { ctx.moveTo(0, k * cs + 0.5); ctx.lineTo(size, k * cs + 0.5); }
  ctx.stroke();
}

/** An obstacle: a faceted rock, or a small grove of trees (both block the cell the same way). */
function drawObstacle(ctx, L, x, y, t) {
  const n = hash2(x, y);
  if (n < 0.38) return drawTrees(ctx, L, x, y, n, t);
  const h = 0.45 + n * 0.3;
  prism(ctx, L, x + 0.07, y + 0.07, x + 0.93, y + 0.93, 0, h, { top: '#7d8494', side: ['#5b6172', '#424757'] });
  prism(ctx, L, x + 0.22, y + 0.2, x + 0.78, y + 0.74, h, h + 0.18, { top: '#9198a8', side: ['#6b7182', '#4f5465'] });
}
function drawTrees(ctx, L, x, y, n, t) {
  const spots = [[0.32, 0.35], [0.68, 0.42], [0.45, 0.72]].sort((a, b) => depth(L, x + a[0], y + a[1]) - depth(L, x + b[0], y + b[1]));
  for (const [du, dv] of spots) {
    const u = x + du, v = y + dv, sway = Math.sin(t / 900 + u * 3) * L.k * 0.015;
    shadow(ctx, L, u, v, 0.16);
    const [bx, by] = project(L, u, v, 0), [tx, ty] = project(L, u, v, 0.32);
    ctx.strokeStyle = '#6b4a2b'; ctx.lineWidth = Math.max(2, L.k * 0.06); ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
    const greens = ['#2f6b3a', '#3d8447', '#4f9c55'];
    for (let k = 0; k < 3; k++) {
      const [cx, cy] = project(L, u, v, 0.38 + k * 0.17), w = L.k * (0.24 - k * 0.055);
      ctx.fillStyle = greens[k]; ctx.beginPath();
      ctx.moveTo(cx + sway * (k + 1), cy - w * 1.25); ctx.lineTo(cx + w, cy + w * 0.35); ctx.lineTo(cx - w, cy + w * 0.35); ctx.closePath(); ctx.fill();
    }
  }
}

/** Gold: a cluster of crystals, its height the share of Gold left, with a slow sparkle. */
function drawGold(ctx, L, x, y, frac, t) {
  const f = Math.max(0, Math.min(1, frac));
  const parts = [[0.5, 0.5, 1], [0.32, 0.6, 0.65], [0.66, 0.36, 0.55]];
  shadow(ctx, L, x + 0.5, y + 0.5, 0.32);
  for (const [du, dv, s] of parts) {
    const u = x + du, v = y + dv, hgt = (0.18 + 0.5 * f) * s;
    const [bx, by] = project(L, u, v, 0.02), [tx, ty] = project(L, u, v, hgt), r = L.k * 0.11 * (0.6 + s * 0.5);
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(bx + r, (by + ty) / 2 + r * 0.4); ctx.lineTo(bx, by); ctx.lineTo(bx - r, (by + ty) / 2 + r * 0.4); ctx.closePath();
    const g = ctx.createLinearGradient(bx - r, 0, bx + r, 0);
    g.addColorStop(0, '#fff1bf'); g.addColorStop(0.5, '#f5c451'); g.addColorStop(1, '#b97b12');
    ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(90,55,0,0.55)'; ctx.lineWidth = 1; ctx.stroke();
  }
  const ph = (t / 1400 + hash2(x, y)) % 1;                               // a star that flashes now and then
  if (ph < 0.18 && f > 0) {
    const [sx, sy] = project(L, x + 0.45, y + 0.45, 0.2 + 0.5 * f), a = Math.sin(ph / 0.18 * Math.PI), r = L.k * 0.12 * a;
    ctx.save(); ctx.strokeStyle = `rgba(255,255,255,${a})`; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(sx - r, sy); ctx.lineTo(sx + r, sy); ctx.moveTo(sx, sy - r); ctx.lineTo(sx, sy + r); ctx.stroke(); ctx.restore();
  }
}

const STONE = { top: '#8a8f9c', side: ['#6c7180', '#535866'] };
/** Structures: a walled keep with turrets and a flag, a barracks with a pitched roof, a tower with battlements. */
function drawStructure(ctx, L, e, x, y, o) {
  const col = COLORS.p[e.owner], deep = COLORS.pDeep[e.owner], team = { top: col, side: [deep, shade(deep)], edge: 'rgba(255,255,255,0.25)' };
  if (e.building) return drawScaffold(ctx, L, e, x, y, o);
  if (e.kind === 'base') {
    prism(ctx, L, x + 0.05, y + 0.05, x + 0.95, y + 0.95, 0, 0.45, STONE);
    for (const [cu, cv] of [[0.05, 0.05], [0.73, 0.05], [0.05, 0.73], [0.73, 0.73]].sort((a, b) => depth(L, x + a[0], y + a[1]) - depth(L, x + b[0], y + b[1])))
      prism(ctx, L, x + cu, y + cv, x + cu + 0.22, y + cv + 0.22, 0.45, 0.7, team);
    prism(ctx, L, x + 0.3, y + 0.3, x + 0.7, y + 0.7, 0.45, 1.0, STONE);
    prism(ctx, L, x + 0.3, y + 0.3, x + 0.7, y + 0.7, 1.0, 1.08, team);
    flag(ctx, L, e, x + 0.5, y + 0.5, 1.08, 0.55, o.t);
  } else if (e.kind === 'barracks') {
    prism(ctx, L, x + 0.12, y + 0.18, x + 0.88, y + 0.82, 0, 0.42, { top: '#a08060', side: ['#8a6a4c', '#6e543c'] });
    roof(ctx, L, x + 0.08, y + 0.14, x + 0.92, y + 0.86, 0.42, 0.78, col, deep);
    sign(ctx, L, e, x + 0.5, y + 0.5, 0.95);
  } else if (e.kind === 'tower') {
    prism(ctx, L, x + 0.28, y + 0.28, x + 0.72, y + 0.72, 0, 1.25, STONE);
    for (const [cu, cv] of [[0.24, 0.24], [0.62, 0.24], [0.24, 0.62], [0.62, 0.62]].sort((a, b) => depth(L, x + a[0], y + a[1]) - depth(L, x + b[0], y + b[1])))
      prism(ctx, L, x + cu, y + cv, x + cu + 0.14, y + cv + 0.14, 1.25, 1.42, team);
    flag(ctx, L, e, x + 0.5, y + 0.5, 1.3, 0.4, o.t);
  }
  if (o.selected) ring(ctx, L, x + 0.5, y + 0.5, 0.62);
  hpBar(ctx, L, e, x + 0.5, y + 0.5, e.kind === 'base' ? 1.75 : e.kind === 'tower' ? 1.85 : 1.15);
  if (e.training) { const [sx, sy] = project(L, x + 0.5, y + 0.5, 0.5); ctx.fillStyle = COLORS.purple; ctx.beginPath(); ctx.arc(sx + L.k * 0.35, sy, L.k * 0.09, 0, 7); ctx.fill(); }
}
function drawScaffold(ctx, L, e, x, y, o) {
  const m = e.kind === 'tower' ? 0.28 : 0.12, h = e.kind === 'tower' ? 1.0 : 0.6;
  ctx.save(); ctx.globalAlpha *= 0.85;
  prism(ctx, L, x + m, y + m, x + 1 - m, y + 1 - m, 0, h * 0.35, { top: '#a08060', side: ['#8a6a4c', '#6e543c'] });
  ctx.strokeStyle = '#c9a36b'; ctx.lineWidth = Math.max(1, L.k * 0.03);
  const cs = [[x + m, y + m], [x + 1 - m, y + m], [x + 1 - m, y + 1 - m], [x + m, y + 1 - m]];
  ctx.beginPath();
  for (const [u, v] of cs) { const a = project(L, u, v, 0), b = project(L, u, v, h); ctx.moveTo(...a); ctx.lineTo(...b); }
  cs.forEach(([u, v], i) => { const [u2, v2] = cs[(i + 1) % 4]; for (const z of [h * 0.6, h]) { ctx.moveTo(...project(L, u, v, z)); ctx.lineTo(...project(L, u2, v2, z)); } });
  ctx.stroke(); ctx.restore();
  sign(ctx, L, e, x + 0.5, y + 0.5, h + 0.2);
}
function roof(ctx, L, x0, y0, x1, y1, z0, z1, col, deep) {
  const ym = (y0 + y1) / 2, P = (u, v, z) => project(L, u, v, z);
  const faces = [
    { pts: [P(x0, y0, z0), P(x1, y0, z0), P(x1, ym, z1), P(x0, ym, z1)], n: [0, -1], fill: deep },
    { pts: [P(x0, y1, z0), P(x1, y1, z0), P(x1, ym, z1), P(x0, ym, z1)], n: [0, 1], fill: col },
    { pts: [P(x0, y0, z0), P(x0, y1, z0), P(x0, ym, z1)], n: [-1, 0], fill: '#7a5c40' },
    { pts: [P(x1, y0, z0), P(x1, y1, z0), P(x1, ym, z1)], n: [1, 0], fill: '#7a5c40' },
  ].sort((a, b) => (a.n[0] * L.s + a.n[1] * L.c) - (b.n[0] * L.s + b.n[1] * L.c));
  for (const f of faces) {
    ctx.beginPath(); f.pts.forEach(([px, py], j) => j ? ctx.lineTo(px, py) : ctx.moveTo(px, py)); ctx.closePath();
    ctx.fillStyle = f.fill; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1; ctx.stroke();
  }
}
function flag(ctx, L, e, u, v, z, len, t) {
  const [bx, by] = project(L, u, v, z), [tx, ty] = project(L, u, v, z + len);
  ctx.strokeStyle = '#d8dbe3'; ctx.lineWidth = Math.max(1.2, L.k * 0.025); ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
  const w = L.k * 0.42, hgt = L.k * 0.24, wave = Math.sin(t / 260 + e.id) * hgt * 0.18, dir = e.owner === 0 ? 1 : -1;
  ctx.fillStyle = COLORS.p[e.owner]; ctx.beginPath();
  ctx.moveTo(tx, ty); ctx.quadraticCurveTo(tx + dir * w * 0.5, ty + wave, tx + dir * w, ty + hgt * 0.15 - wave * 0.5);
  ctx.lineTo(tx + dir * w, ty + hgt * 0.85 - wave * 0.5); ctx.quadraticCurveTo(tx + dir * w * 0.5, ty + hgt + wave, tx, ty + hgt); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.round(hgt * 0.7)}px Heebo, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(LETTER[e.kind], tx + dir * w * 0.5, ty + hgt * 0.5 + wave * 0.2);
}
function sign(ctx, L, e, u, v, z) {
  const [sx, sy] = project(L, u, v, z), r = L.k * 0.16;
  ctx.fillStyle = COLORS.pDeep[e.owner]; rr(ctx, sx - r, sy - r * 0.8, r * 2, r * 1.6, r * 0.3); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.round(r * 1.2)}px Heebo, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(LETTER[e.kind], sx, sy + 0.5);
}
function ring(ctx, L, u, v, r) {
  const [x, y] = project(L, u, v);
  ctx.save(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.ellipse(x, y, r * L.k, r * L.k * L.tilt, 0, 0, 7); ctx.stroke(); ctx.restore();
}
function hpBar(ctx, L, e, u, v, z) {
  if (e.hp >= e.maxHp) return;
  const [x, y] = project(L, u, v, z), w = L.k * 0.7, h = Math.max(3, L.k * 0.07), f = e.hp / e.maxHp;
  ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(x - w / 2, y, w, h);
  ctx.fillStyle = f > 0.5 ? COLORS.green : f > 0.25 ? COLORS.gold : '#f87171'; ctx.fillRect(x - w / 2, y, w * f, h);
}

/**
 * A unit as a small figure: legs that step while it walks, a body in its player's colour with its letter,
 * a head; a Worker carries a pick that swings while harvesting, a Soldier a shield and a spear that thrusts
 * while attacking. dir: +1 or -1, the side it faces.
 */
function drawFigure(ctx, L, e, u, v, o) {
  const sink = o.dying ? (1 - (o.alpha ?? 1)) * 0.3 : 0;
  shadow(ctx, L, u, v, 0.22);
  const [bx, by0] = project(L, u, v, -sink), k = L.k, by = by0;
  const walk = o.moving ? Math.sin(o.t / 90 + e.id) : 0, bob = o.moving ? Math.abs(walk) * k * 0.03 : (o.status === 'idle' ? Math.sin(o.t / 300 + e.id) * k * 0.02 : 0);
  const dir = o.dir || (e.owner === 0 ? 1 : -1), col = COLORS.p[e.owner], deep = COLORS.pDeep[e.owner];
  const H = k * (e.kind === 'soldier' ? 0.62 : 0.55), y0 = by - bob;
  // legs
  ctx.strokeStyle = '#2b2f3a'; ctx.lineWidth = Math.max(2, k * 0.07); ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(bx - k * 0.05, y0 - H * 0.32); ctx.lineTo(bx - k * 0.06 + walk * k * 0.06, y0 - 1);
  ctx.moveTo(bx + k * 0.05, y0 - H * 0.32); ctx.lineTo(bx + k * 0.06 - walk * k * 0.06, y0 - 1);
  ctx.stroke();
  // body
  const g = ctx.createLinearGradient(bx - k * 0.15, 0, bx + k * 0.15, 0); g.addColorStop(0, col); g.addColorStop(1, deep);
  ctx.fillStyle = g; ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(bx - k * 0.15, y0 - H * 0.3); ctx.lineTo(bx - k * 0.11, y0 - H * 0.78); ctx.lineTo(bx + k * 0.11, y0 - H * 0.78); ctx.lineTo(bx + k * 0.15, y0 - H * 0.3); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.max(8, Math.round(k * 0.16))}px Heebo, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(LETTER[e.kind], bx, y0 - H * 0.54);
  // head
  ctx.fillStyle = '#f0c8a0'; ctx.beginPath(); ctx.arc(bx, y0 - H * 0.92, k * 0.1, 0, 7); ctx.fill();
  if (e.kind === 'soldier') {
    ctx.fillStyle = '#a7adbb'; ctx.beginPath(); ctx.arc(bx, y0 - H * 0.95, k * 0.105, Math.PI, 0); ctx.fill();          // helmet
    const thrust = o.status === 'attack' ? Math.max(0, Math.sin(o.t / 160 + e.id)) * k * 0.12 : 0;
    ctx.strokeStyle = '#8a6a4c'; ctx.lineWidth = Math.max(1.5, k * 0.035);
    ctx.beginPath(); ctx.moveTo(bx + dir * (k * 0.2 + thrust * 0.3), y0 - H * 0.2); ctx.lineTo(bx + dir * (k * 0.26 + thrust), y0 - H * 1.25); ctx.stroke();
    ctx.fillStyle = '#d8dbe3'; ctx.beginPath(); const sx = bx + dir * (k * 0.26 + thrust), sy = y0 - H * 1.25;
    ctx.moveTo(sx, sy - k * 0.1); ctx.lineTo(sx + k * 0.04, sy + k * 0.02); ctx.lineTo(sx - k * 0.04, sy + k * 0.02); ctx.closePath(); ctx.fill();
    ctx.fillStyle = deep; ctx.strokeStyle = '#e5e7eb'; ctx.lineWidth = 1.2;                                               // shield
    ctx.beginPath(); ctx.ellipse(bx - dir * k * 0.16, y0 - H * 0.52, k * 0.09, k * 0.13, 0, 0, 7); ctx.fill(); ctx.stroke();
  } else {
    const swing = o.status === 'harvest' || o.status === 'build' ? Math.sin(o.t / 180 + e.id) * 0.9 : 0.3;
    const hx = bx + dir * k * 0.14, hy = y0 - H * 0.6, a = -Math.PI / 2 + dir * (0.6 + swing * 0.6), L2 = k * 0.3;
    const ex = hx + Math.cos(a) * L2 * dir, ey = hy + Math.sin(a) * L2;
    ctx.strokeStyle = '#8a6a4c'; ctx.lineWidth = Math.max(1.5, k * 0.035); ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.strokeStyle = '#b8bcc6'; ctx.lineWidth = Math.max(2, k * 0.045); ctx.beginPath();
    ctx.moveTo(ex - Math.sin(a) * k * 0.09, ey + Math.cos(a) * k * 0.09 * dir); ctx.lineTo(ex + Math.sin(a) * k * 0.09, ey - Math.cos(a) * k * 0.09 * dir); ctx.stroke();
    ctx.fillStyle = '#c99a5b'; ctx.beginPath(); ctx.arc(bx, y0 - H * 0.98, k * 0.1, Math.PI, 0); ctx.fill();               // cap
  }
  if (o.selected) ring(ctx, L, u, v, 0.34);
  hpBar(ctx, L, e, u, v, 1.0);
  if (o.status) { const [sx, sy] = project(L, u, v, 1.0), sc = k * 0.6; ctx.save(); ctx.translate(sx - sc * 0.5, sy - sc * 0.5); drawStatus(ctx, sc, 0, 0, o.status, o.t); ctx.restore(); }
}
const isStructureKind = k => k === 'base' || k === 'barracks' || k === 'tower';
function shade(hex) {
  const n = parseInt(hex.slice(1), 16), f = 0.72;
  return `rgb(${Math.round((n >> 16 & 255) * f)},${Math.round((n >> 8 & 255) * f)},${Math.round((n & 255) * f)})`;
}

/** Shots of the last combat as arrows on an arc, from the attacker to its target, with a flash on impact. */
function drawShots(ctx, L, W, shots, p) {
  for (const s of shots) {
    const [x0, y0] = [s.from % W + 0.5, Math.floor(s.from / W) + 0.5], [x1, y1] = [s.to % W + 0.5, Math.floor(s.to / W) + 0.5];
    const f = Math.min(1, p * 1.6), u = x0 + (x1 - x0) * f, v = y0 + (y1 - y0) * f, z = 0.55 + Math.sin(f * Math.PI) * 0.6;
    if (f < 1) {
      const [ax, ay] = project(L, u, v, z), [bx, by] = project(L, x0 + (x1 - x0) * Math.max(0, f - 0.08), y0 + (y1 - y0) * Math.max(0, f - 0.08), 0.55 + Math.sin(Math.max(0, f - 0.08) * Math.PI) * 0.6);
      ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(ax, ay); ctx.stroke();
    } else {
      const [hx, hy] = project(L, x1, y1, 0.45), a = 1 - (p * 1.6 - 1) / 0.6;
      if (a > 0) { ctx.fillStyle = `rgba(253,230,138,${a * 0.7})`; ctx.beginPath(); ctx.arc(hx, hy, L.k * 0.25 * (1.2 - a * 0.5), 0, 7); ctx.fill(); }
    }
  }
}

/**
 * Everything that stands on the ground, back to front.
 * items: [{ e, x, y, alpha, selected, status, moving, dir, dying }] (x, y fractional while units move)
 * shots: { list, p } with p from 0 to 1 over the combat animation
 */
export function drawStanding(ctx, L, map, items, { goldPerNode = 3000, t = 0, tag = null, shots = null } = {}) {
  const list = [];
  for (let i = 0; i < map.width * map.height; i++) {
    const x = i % map.width, y = Math.floor(i / map.width);
    if (map.terrain[i] === T.OBSTACLE) list.push({ d: depth(L, x + 0.5, y + 0.5), f: () => drawObstacle(ctx, L, x, y, t) });
    else if (map.terrain[i] === T.RESOURCE) list.push({ d: depth(L, x + 0.5, y + 0.5), f: () => drawGold(ctx, L, x, y, map.gold[i] / goldPerNode, t) });
  }
  for (const it of items) {
    list.push({ d: depth(L, it.x + 0.5, it.y + 0.5) + 0.01, f: () => {
      ctx.save(); if (it.alpha != null) ctx.globalAlpha = it.alpha;
      const dir = it.mv && (it.mv[0] || it.mv[1]) ? Math.sign(it.mv[0] * L.c - it.mv[1] * L.s) || 1 : 0;
      const o = { selected: it.selected, t, status: it.status, moving: it.moving, dir, dying: it.dying, alpha: it.alpha };
      isStructureKind(it.e.kind) ? drawStructure(ctx, L, it.e, it.x, it.y, o) : drawFigure(ctx, L, it.e, it.x + 0.5, it.y + 0.5, o);
      ctx.restore();
    } });
  }
  list.sort((a, b) => a.d - b.d);
  for (const it of list) it.f();
  if (shots?.list?.length) drawShots(ctx, L, map.width, shots.list, shots.p);
  if (tag) {
    const [sx, sy] = project(L, (tag.cell % map.width) + 0.5, Math.floor(tag.cell / map.width) + 0.5, 1.1);
    ctx.save();
    ctx.font = '600 12px Heebo, system-ui, sans-serif';
    const w = ctx.measureText(tag.text).width + 12, hgt = 19, x = Math.max(2, sx - w / 2), y = Math.max(2, sy - hgt);
    ctx.fillStyle = 'rgba(10,11,18,0.9)'; rr(ctx, x, y, w, hgt, 5); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(tag.text, x + w / 2, y + hgt / 2);
    ctx.restore();
  }
}

/** Compass in the corner: which way the board's top edge (y = 0) faces now. */
export function drawCompass(ctx, L, w) {
  const x = w - 30, y = 30, r = 16;
  ctx.save();
  ctx.fillStyle = 'rgba(10,11,18,0.7)'; ctx.beginPath(); ctx.arc(x, y, r + 6, 0, 7); ctx.fill();
  const a = Math.atan2(-L.c * L.tilt, L.s);                       // screen direction of -v (the top edge)
  ctx.translate(x, y); ctx.rotate(a + Math.PI / 2);
  ctx.fillStyle = '#a78bfa'; ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(5, 0); ctx.lineTo(-5, 0); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#4b5164'; ctx.beginPath(); ctx.moveTo(0, r); ctx.lineTo(5, 0); ctx.lineTo(-5, 0); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.save(); ctx.fillStyle = '#cbd2e3'; ctx.font = '600 10px Heebo, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('row 0', x, y + r + 16); ctx.restore();
}
