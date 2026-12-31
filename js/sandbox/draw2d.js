// 2D drawing of a Sandbox state (used by the Sandbox tab and by Friends).
import { T } from './sim.js';

export function background(s, c, width, height) {
    const bg = document.createElement('canvas'); bg.width = width; bg.height = height;
    const g = bg.getContext('2d');
    for (let y = 0; y < s.H; y++) for (let x = 0; x < s.W; x++) {
      const t = s.terrain[y * s.W + x], h = ((x * 73856093) ^ (y * 19349663)) % 7;
      g.fillStyle = t === T.WATER ? `hsl(205,60%,${36 + h}%)` : `hsl(${95 + h * 2},38%,${30 + h}%)`;
      g.fillRect(x * c, y * c, c + 1, c + 1);
      if (t === T.FOREST) { for (let k = 0; k < 3; k++) { g.fillStyle = `hsl(${120 + k * 8},45%,${20 + k * 4}%)`; g.beginPath(); g.arc(x * c + c * (0.3 + 0.2 * k), y * c + c * (0.35 + 0.15 * ((k + h) % 3)), c * 0.28, 0, 7); g.fill(); } }
      if (t === T.ROCK) { g.fillStyle = '#7d8590'; g.beginPath(); g.moveTo(x * c + c * 0.15, y * c + c * 0.85); g.lineTo(x * c + c * 0.45, y * c + c * 0.15); g.lineTo(x * c + c * 0.9, y * c + c * 0.8); g.fill(); g.fillStyle = '#a3abb5'; g.beginPath(); g.moveTo(x * c + c * 0.45, y * c + c * 0.15); g.lineTo(x * c + c * 0.6, y * c + c * 0.5); g.lineTo(x * c + c * 0.35, y * c + c * 0.55); g.fill(); }
    }
    return bg;
  }
/** Draws the state on a 2D context with cell size c (device pixels).
 *  opt: { bg, selected: Set of ids, avatars: { factionId: image }, fog: Uint8Array of visible cells (fog of war) } */
export function drawSandbox(ctx, s, c, now, opt = {}) {
    if (opt.bg) ctx.drawImage(opt.bg, 0, 0);
    // water shimmer
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let i = 0; i < s.W * s.H; i++) if (s.terrain[i] === T.WATER && ((i * 7 + Math.floor(now / 400)) % 11 === 0)) ctx.fillRect((i % s.W) * c + c * 0.2, Math.floor(i / s.W) * c + c * 0.45, c * 0.6, c * 0.08);
    for (let i = 0; i < s.W * s.H; i++) if (s.terrain[i] === T.GOLD) {
      const x = (i % s.W) * c, y = Math.floor(i / s.W) * c;
      ctx.fillStyle = '#5b4a2a'; ctx.fillRect(x + c * 0.1, y + c * 0.55, c * 0.8, c * 0.35);
      ctx.fillStyle = '#ffcc33'; ctx.beginPath(); ctx.moveTo(x + c * 0.5, y + c * 0.1); ctx.lineTo(x + c * 0.8, y + c * 0.55); ctx.lineTo(x + c * 0.5, y + c * 0.8); ctx.lineTo(x + c * 0.2, y + c * 0.55); ctx.fill();
    }
    const col = e => e.owner < 0 ? '#2b2b2b' : s.factions[e.owner].color;
    const fog = opt.fog, seen = e => !fog || fog[e.y * s.W + e.x] || (e.kind === 'base');   // castles are known places
    for (const e of s.entities) {
      if (!seen(e)) continue;
      const x = e.x * c, y = e.y * c, k = col(e);
      ctx.fillStyle = k; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = Math.max(1, c * 0.06);
      if (e.kind === 'base') {
        ctx.fillRect(x - c * 0.35, y - c * 0.35, c * 1.7, c * 1.7); ctx.strokeRect(x - c * 0.35, y - c * 0.35, c * 1.7, c * 1.7);
        ctx.fillStyle = 'rgba(255,255,255,.85)'; for (let t = 0; t < 4; t++) ctx.fillRect(x - c * 0.35 + t * c * 0.45, y - c * 0.55, c * 0.3, c * 0.3);
      } else if (e.kind === 'tower') { ctx.beginPath(); ctx.arc(x + c / 2, y + c / 2, c * 0.42, 0, 7); ctx.fill(); ctx.stroke(); ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.fillRect(x + c * 0.4, y + c * 0.2, c * 0.2, c * 0.6); }
      else if (e.kind === 'worker') { ctx.beginPath(); ctx.arc(x + c / 2, y + c / 2, c * 0.22, 0, 7); ctx.fill(); ctx.stroke(); if (e.carry) { ctx.fillStyle = '#ffcc33'; ctx.fillRect(x + c * 0.6, y + c * 0.15, c * 0.2, c * 0.2); } }
      else if (e.kind === 'archer') { ctx.beginPath(); ctx.moveTo(x + c / 2, y + c * 0.12); ctx.lineTo(x + c * 0.88, y + c * 0.85); ctx.lineTo(x + c * 0.12, y + c * 0.85); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      else if (e.kind === 'knight') { ctx.beginPath(); ctx.moveTo(x + c / 2, y + c * 0.05); ctx.lineTo(x + c * 0.95, y + c / 2); ctx.lineTo(x + c / 2, y + c * 0.95); ctx.lineTo(x + c * 0.05, y + c / 2); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(x + c * 0.42, y + c * 0.3, c * 0.16, c * 0.4); }
      else if (e.kind === 'catapult') { ctx.fillRect(x + c * 0.12, y + c * 0.3, c * 0.76, c * 0.38); ctx.strokeRect(x + c * 0.12, y + c * 0.3, c * 0.76, c * 0.38); ctx.fillStyle = '#3b2a1a'; for (const wx of [0.28, 0.72]) { ctx.beginPath(); ctx.arc(x + c * wx, y + c * 0.75, c * 0.14, 0, 7); ctx.fill(); } ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = Math.max(1, c * 0.08); ctx.beginPath(); ctx.moveTo(x + c * 0.5, y + c * 0.45); ctx.lineTo(x + c * 0.85, y + c * 0.08); ctx.stroke(); }
      else if (e.kind === 'monster') { ctx.fillStyle = '#3a1f2e'; ctx.beginPath(); ctx.arc(x + c / 2, y + c / 2, c * 0.38, 0, 7); ctx.fill(); ctx.fillStyle = '#ff4d4d'; ctx.fillRect(x + c * 0.3, y + c * 0.38, c * 0.12, c * 0.12); ctx.fillRect(x + c * 0.58, y + c * 0.38, c * 0.12, c * 0.12); }
      else { ctx.fillRect(x + c * 0.18, y + c * 0.18, c * 0.64, c * 0.64); ctx.strokeRect(x + c * 0.18, y + c * 0.18, c * 0.64, c * 0.64); }
      if (e.hp < e.maxHp && e.kind !== 'worker') {
        const w = e.kind === 'base' ? c * 1.7 : c * 0.8, bx = e.kind === 'base' ? x - c * 0.35 : x + c * 0.1, by = e.kind === 'base' ? y - c * 0.8 : y - c * 0.05;
        ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(bx, by, w, c * 0.1); ctx.fillStyle = e.hp / e.maxHp > 0.5 ? '#4ade80' : e.hp / e.maxHp > 0.25 ? '#facc15' : '#f87171'; ctx.fillRect(bx, by, w * e.hp / e.maxHp, c * 0.1);
      }
    }
    if (opt.selected?.size) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, c * 0.08);
      for (const e of s.entities) if (opt.selected.has(e.id)) { ctx.beginPath(); ctx.arc(e.x * c + c / 2, e.y * c + c / 2, c * 0.58, 0, 7); ctx.stroke(); }
    }
    for (const f of s.factions) {               // a player's picture on a banner over the castle
      const img = opt.avatars?.[f.id], b = s.entities.find(e => e.kind === 'base' && e.owner === f.id);
      if (!img || !b || !img.complete) continue;
      const r = c * 0.9, x = b.x * c + c / 2, y = b.y * c - c * 1.1;
      ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.closePath(); ctx.fillStyle = f.color; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, r * 0.86, 0, 7); ctx.clip(); ctx.drawImage(img, x - r, y - r, r * 2, r * 2); ctx.restore();
    }
    if (fog) {                                   // the fog: cells no unit of yours can see are darkened
      ctx.fillStyle = 'rgba(6,8,16,.62)';
      for (let y = 0; y < s.H; y++) { let x0 = -1; for (let x = 0; x <= s.W; x++) { const dark = x < s.W && !fog[y * s.W + x]; if (dark && x0 < 0) x0 = x; if (!dark && x0 >= 0) { ctx.fillRect(x0 * c, y * c, (x - x0) * c, c); x0 = -1; } } }
    }
    ctx.lineWidth = Math.max(1, c * 0.05);
    for (const sh of s.shots || []) {
      if (fog && !fog[sh.from[1] * s.W + sh.from[0]] && !fog[sh.to[1] * s.W + sh.to[0]]) continue;
      ctx.strokeStyle = sh.owner < 0 ? 'rgba(255,80,80,.8)' : sh.ranged ? 'rgba(255,255,255,.75)' : 'rgba(255,230,120,.7)';
      ctx.beginPath(); ctx.moveTo(sh.from[0] * c + c / 2, sh.from[1] * c + c / 2); ctx.lineTo(sh.to[0] * c + c / 2, sh.to[1] * c + c / 2); ctx.stroke();
    }
  }
