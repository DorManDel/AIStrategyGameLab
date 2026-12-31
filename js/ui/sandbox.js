// Sandbox tab: many armies on one map, no turn limit. OUTSIDE the SRS, with its own engine (js/sandbox/sim.js);
// the assignment's game in the Playground is not touched.

import { $, icon, esc } from './dom.js';
import { createSandbox, step, summary, T, PERSONALITIES } from '../sandbox/sim.js';
import { modelBrain } from '../sandbox/brain.js';
import { POLICIES } from '../policies/scripted.js';
import { MLP } from '../ai/nn.js';
import { initMultiplayer } from './sandbox-mp.js';

const SPEEDS = [[1, 'Slow'], [3, 'Normal'], [8, 'Fast'], [25, 'Very fast']];

export function initSandbox(root) {
  root.innerHTML = `<div class="page">
  <div class="page-head">
    <div><h1>Sandbox</h1>
    <p>A playground outside the assignment: 2–6 armies on one big map, every one for itself, in two teams, or all together against a growing horde, with <b>no turn limit</b>. It has its own small engine, so the assignment's game (2 players, 200 turns, 3 orders per phase) in the Playground is not changed.</p></div>
    <div class="row"><span class="tag" style="background:rgba(255,194,61,.15);color:var(--gold)">Outside the SRS</span></div>
  </div>
  <div class="sb-grid">
    <div class="glass sb-board-wrap"><button class="btn icon fs-btn" id="sb-fs" aria-label="Full screen" data-tip="Full screen. Esc to leave">${icon('expand')}</button><button class="btn small fs-btn sb-3d-btn" id="sb-3d" data-tip="3D view with knights, peasants and castles. Drag: move · Shift+drag or right-drag: turn · wheel: zoom · WASD/arrows · Q/E · double-click: reset">3D</button><button class="btn small fs-btn sb-top-btn" id="sb-top" hidden data-tip="Look straight down on the whole map, like the 2D board. Press again to go back to your view">Top view</button><canvas id="sb-canvas"></canvas><div class="sb-result" id="sb-result" hidden></div></div>
    <div class="sb-side">
      <div class="glass card">
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <label class="small">Armies <select class="input" id="sb-n">${[2, 3, 4, 5, 6].map(n => `<option${n === 4 ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="small">Mode <select class="input" id="sb-mode"><option value="ffa">Every one for itself</option><option value="teams">Two teams</option><option value="onevsall">All against one (Blue)</option><option value="coop">All together vs the horde</option></select></label>
          <label class="small">Speed <select class="input" id="sb-speed">${SPEEDS.map(([v, n], i) => `<option value="${v}"${i === 1 ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
        </div>
        <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
          <label class="small" data-tip="A model trained on the assignment's game commands armies here. It sees the closest version of its 41 features and its 10 actions become Sandbox decisions; it never trained in this world, so expect its style more than its full strength.">Trained model commands <select class="input" id="sb-brain"><option value="">no army</option></select></label>
          <label class="small">which <select class="input" id="sb-who"><option value="first">Blue</option><option value="half">every second army</option><option value="all">all armies</option></select></label>
        </div>
        <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
          <button class="btn primary" id="sb-play">${icon('pause')}Pause</button>
          <button class="btn" id="sb-new">${icon('restart')}New map</button>
          <label class="toggle tiny" data-tip="When a game ends, a new one starts on a new map, until you turn this off"><input type="checkbox" id="sb-loop" checked>Non-stop</label>
          <label class="toggle tiny" data-tip="With 2, 4 or 6 armies the map is turned 180° onto itself, so facing armies get the same ground and gold. The log shows how fair each map is."><input type="checkbox" id="sb-bal" checked>Balanced map</label>
        </div>
        <p class="small" id="sb-stat" style="margin:10px 0 0"></p>
      </div>
      <div class="glass card" id="sb-mp"></div>
      <div class="glass card"><h3 style="margin-top:0">Armies</h3><div class="scroll-box" style="max-height:260px"><table class="tbl" id="sb-table"></table></div></div>
      <div class="glass card"><h3 style="margin-top:0">What is happening</h3><div class="scroll-box sb-log" id="sb-log" style="max-height:240px"></div></div>
      <div class="glass card small"><b>Personalities:</b> ${Object.values(PERSONALITIES).map(p => `<b>${p.name}</b>: ${p.desc}`).join(' · ')}. Workers (small dots) carry gold from the mines to their castle; squares are soldiers, triangles are archers, towers shoot from 4 cells.</div>
    </div>
  </div></div>`;
  const canvas = $('#sb-canvas', root), ctx = canvas.getContext('2d');
  const st = { s: null, running: true, acc: 0, last: 0, games: 0, wins: {}, loopT: null, visible: false, seed: 1 + Math.floor(Math.random() * 99999) };

  function fillBrains() {
    const sel = $('#sb-brain', root), cur = sel.value;
    const models = Object.entries(POLICIES).filter(([, p]) => p.trained && p.json);
    sel.innerHTML = `<option value="">no army</option>` + models.map(([id, p]) => `<option value="${esc(id)}"${id === cur ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  }

  function start(opts = null) {
    clearTimeout(st.loopT);
    st.seed++;
    fillBrains();
    if (opts) {                                   // a multiplayer game, set up by sandbox-mp.js (this browser is the host)
      st.s = createSandbox({ balanced: true, ...opts, seed: st.seed });
      st.bg = null; $('#sb-result', root).hidden = true; st.running = true;
      render(); panels(); return;
    }
    const n = +$('#sb-n', root).value, id = $('#sb-brain', root).value, who = $('#sb-who', root).value, pol = POLICIES[id];
    let brains = null;
    if (pol?.json) {
      const net = MLP.fromJSON(pol.json), b = modelBrain(pol.name, f => net.predict(Float32Array.from(f)));
      brains = Array.from({ length: n }, (_, i) => (who === 'all' || (who === 'half' && i % 2 === 0) || i === 0 ? b : null));
    }
    st.s = createSandbox({ factions: n, mode: $('#sb-mode', root).value, seed: st.seed, brains, balanced: $('#sb-bal', root).checked });
    st.bg = null; $('#sb-result', root).hidden = true;
    render(); panels();
  }

  // ---- drawing
  function size() {
    const wrap = canvas.parentElement, w = wrap.clientWidth - 2, s = st.s;
    const full = document.fullscreenElement === wrap, cell = Math.max(6, Math.floor(Math.min(w / s.W, (innerHeight * (full ? 0.98 : 0.78)) / s.H)));
    if (canvas.width !== cell * s.W * devicePixelRatio) {
      canvas.width = cell * s.W * devicePixelRatio; canvas.height = cell * s.H * devicePixelRatio;
      canvas.style.width = cell * s.W + 'px'; canvas.style.height = cell * s.H + 'px'; st.bg = null;
    }
    return cell * devicePixelRatio;
  }
  function background(c) {
    const s = st.s, bg = document.createElement('canvas'); bg.width = canvas.width; bg.height = canvas.height;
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
  function render(now = performance.now()) {
    const s = st.s; if (!s) return;
    const c = size();
    if (!st.bg) st.bg = background(c);
    ctx.drawImage(st.bg, 0, 0);
    // water shimmer
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let i = 0; i < s.W * s.H; i++) if (s.terrain[i] === T.WATER && ((i * 7 + Math.floor(now / 400)) % 11 === 0)) ctx.fillRect((i % s.W) * c + c * 0.2, Math.floor(i / s.W) * c + c * 0.45, c * 0.6, c * 0.08);
    for (let i = 0; i < s.W * s.H; i++) if (s.terrain[i] === T.GOLD) {
      const x = (i % s.W) * c, y = Math.floor(i / s.W) * c;
      ctx.fillStyle = '#5b4a2a'; ctx.fillRect(x + c * 0.1, y + c * 0.55, c * 0.8, c * 0.35);
      ctx.fillStyle = '#ffcc33'; ctx.beginPath(); ctx.moveTo(x + c * 0.5, y + c * 0.1); ctx.lineTo(x + c * 0.8, y + c * 0.55); ctx.lineTo(x + c * 0.5, y + c * 0.8); ctx.lineTo(x + c * 0.2, y + c * 0.55); ctx.fill();
    }
    const col = e => e.owner < 0 ? '#2b2b2b' : s.factions[e.owner].color;
    for (const e of s.entities) {
      const x = e.x * c, y = e.y * c, k = col(e);
      ctx.fillStyle = k; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = Math.max(1, c * 0.06);
      if (e.kind === 'base') {
        ctx.fillRect(x - c * 0.35, y - c * 0.35, c * 1.7, c * 1.7); ctx.strokeRect(x - c * 0.35, y - c * 0.35, c * 1.7, c * 1.7);
        ctx.fillStyle = 'rgba(255,255,255,.85)'; for (let t = 0; t < 4; t++) ctx.fillRect(x - c * 0.35 + t * c * 0.45, y - c * 0.55, c * 0.3, c * 0.3);
      } else if (e.kind === 'tower') { ctx.beginPath(); ctx.arc(x + c / 2, y + c / 2, c * 0.42, 0, 7); ctx.fill(); ctx.stroke(); ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.fillRect(x + c * 0.4, y + c * 0.2, c * 0.2, c * 0.6); }
      else if (e.kind === 'worker') { ctx.beginPath(); ctx.arc(x + c / 2, y + c / 2, c * 0.22, 0, 7); ctx.fill(); ctx.stroke(); if (e.carry) { ctx.fillStyle = '#ffcc33'; ctx.fillRect(x + c * 0.6, y + c * 0.15, c * 0.2, c * 0.2); } }
      else if (e.kind === 'archer') { ctx.beginPath(); ctx.moveTo(x + c / 2, y + c * 0.12); ctx.lineTo(x + c * 0.88, y + c * 0.85); ctx.lineTo(x + c * 0.12, y + c * 0.85); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      else if (e.kind === 'monster') { ctx.fillStyle = '#3a1f2e'; ctx.beginPath(); ctx.arc(x + c / 2, y + c / 2, c * 0.38, 0, 7); ctx.fill(); ctx.fillStyle = '#ff4d4d'; ctx.fillRect(x + c * 0.3, y + c * 0.38, c * 0.12, c * 0.12); ctx.fillRect(x + c * 0.58, y + c * 0.38, c * 0.12, c * 0.12); }
      else { ctx.fillRect(x + c * 0.18, y + c * 0.18, c * 0.64, c * 0.64); ctx.strokeRect(x + c * 0.18, y + c * 0.18, c * 0.64, c * 0.64); }
      if (e.hp < e.maxHp && e.kind !== 'worker') {
        const w = e.kind === 'base' ? c * 1.7 : c * 0.8, bx = e.kind === 'base' ? x - c * 0.35 : x + c * 0.1, by = e.kind === 'base' ? y - c * 0.8 : y - c * 0.05;
        ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(bx, by, w, c * 0.1); ctx.fillStyle = e.hp / e.maxHp > 0.5 ? '#4ade80' : e.hp / e.maxHp > 0.25 ? '#facc15' : '#f87171'; ctx.fillRect(bx, by, w * e.hp / e.maxHp, c * 0.1);
      }
    }
    ctx.lineWidth = Math.max(1, c * 0.05);
    for (const sh of s.shots || []) {
      ctx.strokeStyle = sh.owner < 0 ? 'rgba(255,80,80,.8)' : sh.ranged ? 'rgba(255,255,255,.75)' : 'rgba(255,230,120,.7)';
      ctx.beginPath(); ctx.moveTo(sh.from[0] * c + c / 2, sh.from[1] * c + c / 2); ctx.lineTo(sh.to[0] * c + c / 2, sh.to[1] * c + c / 2); ctx.stroke();
    }
  }

  // ---- panels
  function panels() {
    const s = st.s, rows = summary(s);
    const mode = { ffa: 'every one for itself', teams: 'two teams', onevsall: 'all against one', coop: 'all together vs the horde' }[s.mode];
    $('#sb-stat', root).innerHTML = `Tick <b>${s.tick}</b> · ${mode}${s.horde ? ` · wave <b>${s.wave}</b> · ${s.entities.filter(e => e.owner < 0).length} monsters` : ''} · games watched: ${st.games}${Object.keys(st.wins).length ? ' · wins: ' + Object.entries(st.wins).map(([k, v]) => `${esc(k)} ${v}`).join(', ') : ''}`;
    $('#sb-table', root).innerHTML = `<tr><th>Army</th><th>Style</th>${s.mode === 'teams' || s.mode === 'onevsall' ? '<th>Team</th>' : ''}<th>Gold</th><th>Workers</th><th>Army</th><th>Kills</th><th>Castle</th></tr>` +
      rows.map(f => `<tr style="${f.alive ? '' : 'opacity:.45'}"><td><span style="color:${f.color}">■</span> ${f.name}</td><td>${f.brain ? (f.brain.human ? 'Player' : `${esc(f.brain.name)} <span class="dim">(model)</span>`) : PERSONALITIES[f.personality]?.name ?? ''}</td>${s.mode === 'teams' || s.mode === 'onevsall' ? `<td>${f.team + 1}</td>` : ''}<td>${f.gold}</td><td>${f.workers}</td><td>${f.army}${f.towers ? ` +${f.towers}T` : ''}</td><td>${f.kills}</td><td>${f.alive ? Math.max(0, Math.round(f.baseHp / 6)) + '%' : 'fallen'}</td></tr>`).join('');
    const log = $('#sb-log', root), stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
    log.innerHTML = s.log.slice(-120).map(l => `<div><span class="muted">${l.tick}</span> <span style="color:${l.color || 'inherit'}">${esc(l.text)}</span></div>`).join('');
    if (stick) log.scrollTop = log.scrollHeight;
    $('#sb-play', root).innerHTML = st.running ? icon('pause') + 'Pause' : icon('play') + 'Play';
    api.onPanels?.();
    if (st.mp?.client && s.result && $('#sb-result', root).hidden) showResult(s.result);
  }
  function showResult(r, next = '') {
    const el = $('#sb-result', root); el.hidden = false;
    el.innerHTML = `<b style="color:${r.color || 'var(--gold)'}">${esc(r.text)}</b><span class="small">tick ${r.tick}${next}</span>`;
  }
  function finished() {
    const r = st.s.result; st.games++;
    const key = r.team < 0 ? (st.s.horde ? 'Horde' : 'Nobody') : st.s.factions.filter(f => f.team === r.team).map(f => f.name).join('+');
    st.wins[key] = (st.wins[key] || 0) + 1;
    if (st.mp?.playing) { api.afterStep(Infinity); showResult(r, ' · the host can start the next game'); return; }   // send the end at once
    showResult(r, $('#sb-loop', root).checked ? ' · next map in a moment…' : '');
    if ($('#sb-loop', root).checked) st.loopT = setTimeout(() => { if ($('#sb-loop', root).checked) start(); }, 3000);
  }

  // ---- loop: ticks per second from the speed menu; runs only while the tab is visible
  function frame(now) {
    requestAnimationFrame(frame);
    if (!st.s || !root.offsetParent) { st.last = now; return; }
    const dt = Math.min(250, now - (st.last || now)); st.last = now;
    if (st.mp?.client) { /* a guest only draws the host's state */ }
    else if (st.running && !st.s.result) {
      st.acc += dt * (+$('#sb-speed', root).value) / 1000 * 4;
      let n = 0;
      while (st.acc >= 1 && n < 60) { step(st.s); st.acc -= 1; n++; if (st.s.result) { finished(); break; } }
      if (n) { panels(); api.afterStep?.(now); }
    }
    if (st.use3d && st.g3) st.g3.update(st.s); else render(now);
  }

  async function toggle3D() {
    st.use3d = !st.use3d;
    $('#sb-3d', root).classList.toggle('active', st.use3d);
    $('#sb-3d', root).textContent = st.use3d ? '2D' : '3D';
    if (st.use3d && !st.g3) {
      $('#sb-3d', root).disabled = true;
      try { st.g3 = await (await import('./sandbox-3d.js')).createSandbox3D(canvas.parentElement); }
      catch (err) { st.use3d = false; console.error(err); $('#sb-3d', root).textContent = '3D'; }
      $('#sb-3d', root).disabled = false;
    }
    canvas.style.display = st.use3d ? 'none' : '';
    st.g3?.show(st.use3d);
    $('#sb-top', root).hidden = !st.use3d;
  }

  root.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'sb-play') { st.running = !st.running; panels(); }
    if (b.id === 'sb-new') start();
    if (b.id === 'sb-3d') toggle3D();
    if (b.id === 'sb-top' && st.g3) b.classList.toggle('active', st.g3.top());
    if (b.id === 'sb-fs') { const w = canvas.parentElement; if (document.fullscreenElement) document.exitFullscreen?.(); else w.requestFullscreen?.(); }
  });
  root.addEventListener('change', e => { if (['sb-n', 'sb-mode', 'sb-brain', 'sb-who', 'sb-bal'].includes(e.target.id) && !st.mp?.room) start(); });
  root.addEventListener('focusin', e => { if (e.target.id === 'sb-brain') fillBrains(); });
  addEventListener('resize', () => { st.bg = null; });
  const api = { st, start, panels, newMap: () => { $('#sb-result', root).hidden = true; } };
  initMultiplayer($('#sb-mp', root), api);
  start();
  requestAnimationFrame(frame);
}
