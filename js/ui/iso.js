// 2.5D view of the board (UI layer only): an isometric projection with a camera that turns in 90-degree steps
// and zooms. The ground (terrain, routes, highlights) is the 2D board drawn into an offscreen canvas and laid flat
// with one affine transform; obstacles, nodes, structures and units stand on it, drawn back to front.
// All shapes are drawn in code (original art). Clicks map back to cells through the inverse projection.

import { T } from '../core/map.js';
import { COLORS } from './dom.js';
import { drawEntity, drawStatus, rr } from './board.js';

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

/** Rocks: a block per obstacle cell, a little lower at the edges so the field does not look like a wall. */
function drawRock(ctx, L, x, y) {
  const h = 0.55 + ((x * 7 + y * 13) % 5) * 0.06;
  prism(ctx, L, x + 0.06, y + 0.06, x + 0.94, y + 0.94, 0, h, { top: '#6a7186', side: ['#4b5164', '#363b4b'] });
}

/** Gold: a crystal on the node, its height the share of Gold left. */
function drawGold(ctx, L, x, y, frac, t) {
  const u = x + 0.5, v = y + 0.5, hgt = 0.25 + 0.55 * Math.max(0, Math.min(1, frac));
  shadow(ctx, L, u, v, 0.28);
  const [bx, by] = project(L, u, v, 0.05), [tx, ty] = project(L, u, v, hgt + 0.06 * Math.sin(t / 500 + x));
  const r = L.k * 0.22;
  const glow = ctx.createRadialGradient(tx, (by + ty) / 2, 0, tx, (by + ty) / 2, L.k * 0.7);
  glow.addColorStop(0, 'rgba(245,196,81,0.35)'); glow.addColorStop(1, 'rgba(245,196,81,0)');
  ctx.fillStyle = glow; ctx.fillRect(tx - L.k, ty - L.k, L.k * 2, by - ty + L.k * 2);
  ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(bx + r, (by + ty) / 2 + r * 0.2); ctx.lineTo(bx, by); ctx.lineTo(bx - r, (by + ty) / 2 + r * 0.2); ctx.closePath();
  const g = ctx.createLinearGradient(bx - r, 0, bx + r, 0);
  g.addColorStop(0, '#ffe9a8'); g.addColorStop(0.5, '#f5c451'); g.addColorStop(1, '#b97b12');
  ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(80,50,0,0.5)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(bx, by); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.stroke();
}

const HEIGHT = { base: 1.0, barracks: 0.7, tower: 1.35 };
/** A structure: a coloured block with a roof, its letter on a plate above it. */
function drawStructure(ctx, L, e, x, y, opts) {
  const col = COLORS.p[e.owner], deep = COLORS.pDeep[e.owner], h = HEIGHT[e.kind] || 0.8;
  const m = e.kind === 'tower' ? 0.28 : e.kind === 'base' ? 0.06 : 0.14;
  ctx.save();
  if (e.building) ctx.globalAlpha = 0.5;
  prism(ctx, L, x + m, y + m, x + 1 - m, y + 1 - m, 0, h * (e.building ? 0.4 : 1), { top: col, side: [deep, shade(deep)], edge: 'rgba(255,255,255,0.25)' });
  if (e.kind === 'tower' && !e.building) prism(ctx, L, x + m - 0.06, y + m - 0.06, x + 1.06 - m, y + 1.06 - m, h, h + 0.18, { top: col, side: [deep, shade(deep)], edge: 'rgba(255,255,255,0.3)' });
  if (e.kind === 'base' && !e.building) prism(ctx, L, x + 0.3, y + 0.3, x + 0.7, y + 0.7, h, h + 0.35, { top: '#ffffff', side: [col, deep] });
  ctx.restore();
  plate(ctx, L, e, x + 0.5, y + 0.5, h + (e.kind === 'base' ? 0.6 : 0.35), opts);
}

/** A unit: a token standing on its shadow, drawn with the 2D board's own sprite so it looks the same in both views. */
function drawUnit(ctx, L, e, x, y, opts) {
  shadow(ctx, L, x + 0.5, y + 0.5, 0.3);
  const lift = 0.35 + (opts.bob ? 0.04 * Math.sin(opts.t / 300 + e.id) : 0);
  plate(ctx, L, e, x + 0.5, y + 0.5, lift, opts);
}
function plate(ctx, L, e, u, v, z, { selected, t, status }) {
  const [sx, sy] = project(L, u, v, z), sc = L.k * 0.95;
  ctx.save(); ctx.translate(sx - sc / 2, sy - sc / 2);
  drawEntity(ctx, sc, e, 0, 0, { selected });
  if (status) drawStatus(ctx, sc, 0, 0, status, t);
  ctx.restore();
}
const isStructureKind = k => k === 'base' || k === 'barracks' || k === 'tower';
function shade(hex) {
  const n = parseInt(hex.slice(1), 16), f = 0.72;
  return `rgb(${Math.round((n >> 16 & 255) * f)},${Math.round((n >> 8 & 255) * f)},${Math.round((n & 255) * f)})`;
}

/**
 * Everything that stands on the ground, back to front.
 * items: [{ e, x, y, alpha, selected, status }] for entities (x, y may be fractional while units move)
 */
export function drawStanding(ctx, L, map, items, { goldPerNode = 3000, t = 0, tag = null } = {}) {
  const list = [];
  for (let i = 0; i < map.width * map.height; i++) {
    const x = i % map.width, y = Math.floor(i / map.width);
    if (map.terrain[i] === T.OBSTACLE) list.push({ d: depth(L, x + 0.5, y + 0.5), f: () => drawRock(ctx, L, x, y) });
    else if (map.terrain[i] === T.RESOURCE) list.push({ d: depth(L, x + 0.5, y + 0.5), f: () => drawGold(ctx, L, x, y, map.gold[i] / goldPerNode, t) });
  }
  for (const it of items) {
    list.push({ d: depth(L, it.x + 0.5, it.y + 0.5) + 0.01, f: () => {
      ctx.save(); if (it.alpha != null) ctx.globalAlpha = it.alpha;
      const o = { selected: it.selected, t, status: it.status, bob: it.status === 'idle' };
      isStructureKind(it.e.kind) ? drawStructure(ctx, L, it.e, it.x, it.y, o) : drawUnit(ctx, L, it.e, it.x, it.y, o);
      ctx.restore();
    } });
  }
  list.sort((a, b) => a.d - b.d);
  for (const it of list) it.f();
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
