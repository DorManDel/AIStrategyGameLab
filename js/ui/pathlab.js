// M5 Pathfinding Lab: interactive A* with step-through, dynamic obstacles and route re-validation.

import { astar, astarSteps, distanceField, neighbours, manhattan } from '../pathfinding/astar.js';
import { Rng, hashSeed } from '../core/rng.js';
import { drawPath, highlightCells, outlineCell, rr, cellCenter } from './board.js';
import { $, h, icon, fitCanvas, COLORS, esc } from './dom.js';

export function initPathLab(root) {
  root.innerHTML = template();
  const canvas = $('#pl-canvas', root);
  const L = {
    W: 16, blocked: new Uint8Array(256), start: 0, goal: 255, unit: 0,
    version: 0, tool: 'wall', painting: null,
    gen: null, snap: null, result: null, playing: false, timer: null,
    original: null, current: null, originalVersion: 0, status: 'none', blockedAt: [],
    showScores: false, lastTime: null, flash: [], changeTurn: 0, log: [],
  };
  const grid = () => ({ width: L.W, height: L.W, isBlocked: i => L.blocked[i] === 1 });

  function randomMap(seed, density) {
    L.blocked = new Uint8Array(L.W * L.W);
    const r = new Rng(hashSeed('lab', seed, L.W));
    for (let i = 0; i < L.blocked.length; i++) L.blocked[i] = r.next() < density ? 1 : 0;
    L.start = L.unit = idx(1, 1); L.goal = idx(L.W - 2, L.W - 2);
    L.blocked[L.start] = 0; L.blocked[L.goal] = 0;
    L.version++; L.original = null; L.current = null; L.status = 'none';
    run(true);
  }
  const idx = (x, y) => y * L.W + x;

  // ------------------------------------------------------------------ search
  function measure() {
    // Batched timing: browsers coarsen performance.now(), so time many runs and divide.
    const g = grid(), N = L.W <= 16 ? 400 : 120;
    const t = performance.now();
    for (let k = 0; k < N; k++) astar(g, L.unit, L.goal);
    return (performance.now() - t) / N;
  }

  function run(asOriginal = false) {
    stop();
    const g = grid();
    let last; for (const s of astarSteps(g, L.unit, L.goal, { trace: false })) last = s;
    L.snap = last; L.result = last; L.gen = null;
    L.lastTime = measure();
    setRoute(last, asOriginal);
    render();
  }

  function setRoute(res, asOriginal) {
    if (!res.found) { L.current = null; L.status = 'no-route'; return; }
    if (asOriginal || !L.original) { L.original = res.path.slice(); L.originalVersion = L.version; L.status = 'valid'; L.current = res.path.slice(); }
    else { L.current = res.path.slice(); L.status = sameRoute(L.original, L.current) ? 'valid' : 'replanned'; }
  }
  const sameRoute = (a, b) => a && b && a.length === b.length && a.every((c, k) => c === b[k]);

  function stepOnce() {
    if (!L.gen) { L.gen = astarSteps(grid(), L.unit, L.goal, { trace: true }); L.result = null; }
    const n = L.gen.next();
    if (n.done) { L.gen = null; return false; }
    L.snap = n.value;
    if (n.value.done) { L.result = n.value; L.gen = null; L.lastTime = measure(); setRoute(n.value, !L.original); stop(); }
    render();
    return !n.value.done;
  }
  function play() {
    if (L.playing) { stop(); render(); return; }
    if (!L.gen) { L.gen = astarSteps(grid(), L.unit, L.goal, { trace: true }); L.result = null; }
    L.playing = true;
    const speed = +$('#pl-speed', root).value;
    const tick = () => { if (!L.playing) return; if (stepOnce()) L.timer = setTimeout(tick, [160, 80, 35, 12, 1][speed]); };
    tick(); render();
  }
  function stop() { L.playing = false; clearTimeout(L.timer); }

  // ------------------------------------------------------------------ dynamic obstacles (SRS 9.4)
  function revalidate() {
    if (!L.original) return;
    const remaining = routeFromUnit();
    const bad = remaining.filter(c => L.blocked[c] === 1);
    L.blockedAt = bad;
    if (!bad.length) { L.status = L.current && !sameRoute(L.original, L.current) ? 'replanned' : 'valid'; addLog(`Route re-validated at map v${L.version}: still valid.`); return; }
    const r = astar(grid(), L.unit, L.goal);
    L.snap = { ...L.snap, closed: new Uint8Array(L.W * L.W), inOpen: new Uint8Array(L.W * L.W), current: -1 };
    if (!r.found) { L.current = null; L.status = 'no-route'; addLog(`Route blocked at ${bad.map(fmt).join(', ')}; no route exists — unit becomes idle.`); return; }
    L.current = r.path; L.status = 'replanned';
    addLog(`Route blocked at ${bad.map(fmt).join(', ')}; re-planned from ${fmt(L.unit)} (${r.cost} steps).`);
  }

  function routeFromUnit() {
    const route = L.current || L.original || [];
    const k = route.indexOf(L.unit);
    return k >= 0 ? route.slice(k + 1) : route;
  }

  function mapChange() {
    L.changeTurn += 5;
    const r = new Rng(hashSeed('lab-change', L.version, L.changeTurn));
    const occupied = new Set([L.unit, L.goal, L.start]);
    const cand = [];
    let guard = 0;
    while (cand.length < 3 && guard++ < 100) { const c = r.int(L.W * L.W); if (!cand.includes(c)) cand.push(c); }
    // Bias one candidate onto the remaining route so re-planning is visible.
    const rem = routeFromUnit().filter(c => c !== L.goal);
    if (rem.length > 2) cand[0] = rem[Math.min(rem.length - 1, 1 + r.int(rem.length - 1))];
    const toggled = cand.filter(c => !occupied.has(c));
    const skipped = cand.filter(c => occupied.has(c));
    const before = toggled.map(c => L.blocked[c]);
    for (const c of toggled) L.blocked[c] ^= 1;
    if (distanceField(grid(), [L.start])[L.goal] < 0) {
      toggled.forEach((c, k) => { L.blocked[c] = before[k]; });
      addLog(`Map change at turn ${L.changeTurn} discarded: it would disconnect Start and Goal (the Bases).`);
      L.flash = [];
    } else {
      L.version++;
      L.flash = toggled;
      addLog(`Map change at turn ${L.changeTurn}: ${toggled.map(c => fmt(c) + (L.blocked[c] ? ' blocked' : ' opened')).join(', ') || 'no eligible cell'}${skipped.length ? `; skipped occupied ${skipped.map(fmt).join(', ')}` : ''}. Map v${L.version}.`);
      revalidate();
    }
    render();
  }

  function advanceUnit() {
    const route = L.current || L.original;
    if (!route) return;
    const k = route.indexOf(L.unit);
    // stop before a blocked cell (movement never enters a blocked cell)
    let pos = Math.max(0, k);
    for (let s = 0; s < 3 && pos + 1 < route.length && !L.blocked[route[pos + 1]]; s++) pos++;
    L.unit = route[pos];
    addLog(`Unit moved along its route to ${fmt(L.unit)} (move range 3).`);
    render();
  }

  const fmt = c => `(${c % L.W},${Math.floor(c / L.W)})`;
  function addLog(t) { L.log.unshift(t); L.log = L.log.slice(0, 12); }

  // ------------------------------------------------------------------ benchmark (NFR-P-01)
  function benchmark() {
    const out = $('#pl-bench-out', root);
    out.innerHTML = '<span class="dim">Running 1,000 queries…</span>';
    setTimeout(() => {
      const W = 32, r = new Rng(hashSeed('bench', Date.now() & 0xffff));
      const times = []; let found = 0, expanded = 0, b = null;
      for (let q = 0; q < 1000; q++) {
        if (q % 50 === 0) {
          b = new Uint8Array(W * W);
          for (let i = 0; i < b.length; i++) b[i] = r.next() < 0.2 ? 1 : 0;
        }
        const g = { width: W, height: W, isBlocked: i => b[i] === 1 };
        const s = r.int(W * W), t = r.int(W * W);
        b[s] = 0; b[t] = 0;
        // each query is repeated K times so the coarse browser timer still resolves it
        const K = 8, t0 = performance.now(); let res;
        for (let k = 0; k < K; k++) res = astar(g, s, t);
        times.push((performance.now() - t0) / K);
        if (res.found) found++; expanded += res.expanded;
      }
      times.sort((a, b2) => a - b2);
      const p = q => times[Math.min(times.length - 1, Math.floor(q * times.length))];
      out.innerHTML = `
        <div class="metric-grid">
          <div class="metric"><div class="k">p50</div><div class="v">${p(0.5).toFixed(3)}<small> ms</small></div></div>
          <div class="metric"><div class="k">p95</div><div class="v" style="color:${p(0.95) <= 10 ? 'var(--green)' : 'var(--red)'}">${p(0.95).toFixed(3)}<small> ms</small></div></div>
          <div class="metric"><div class="k">max</div><div class="v">${p(0.999).toFixed(2)}<small> ms</small></div></div>
          <div class="metric"><div class="k">routes found</div><div class="v">${found}<small> / 1000</small></div></div>
        </div>
        <p class="tiny dim" style="margin-top:8px"><span class="tag measured">measured</span> JavaScript A* in this browser, 32×32 maps with 20% random obstacles, mean ${Math.round(expanded / 1000)} expansions. NFR-P-01 (p95 ≤ 10 ms) is defined for the Python implementation on the reference machine, so this is an indication only.</p>`;
    }, 30);
  }

  // ------------------------------------------------------------------ rendering
  function render() {
    renderCanvas(); renderPanel();
  }

  function renderCanvas() {
    const { ctx, w } = fitCanvas(canvas);
    const W = L.W, cs = w / W;
    ctx.fillStyle = COLORS.bg; ctx.fillRect(0, 0, w, w);
    for (let i = 0; i < W * W; i++) {
      const x = i % W, y = Math.floor(i / W);
      if (L.blocked[i]) {
        const g = ctx.createLinearGradient(0, y * cs, 0, (y + 1) * cs); g.addColorStop(0, '#585f72'); g.addColorStop(1, '#3d4352');
        ctx.fillStyle = g; rr(ctx, x * cs + 1, y * cs + 1, cs - 2, cs - 2, cs * 0.16); ctx.fill();
      } else { ctx.fillStyle = (x + y) % 2 ? '#10131e' : '#121624'; ctx.fillRect(x * cs, y * cs, cs, cs); }
    }
    const s = L.snap;
    if (s) {
      const closed = [], open = [];
      for (let i = 0; i < W * W; i++) { if (s.closed?.[i]) closed.push(i); else if (s.inOpen?.[i]) open.push(i); }
      highlightCells(ctx, cs, W, closed, COLORS.purple2, 0.22, 1);
      highlightCells(ctx, cs, W, open, COLORS.purple, 0.12, 1);
      for (const c of open) outlineCell(ctx, cs, W, c, 'rgba(167,139,250,0.7)', 1.2);
      if (s.current >= 0 && !s.done) outlineCell(ctx, cs, W, s.current, '#fff', 2.2);
      if (L.showScores && s.g && cs > 22) {
        ctx.font = `${Math.round(cs * 0.26)}px ui-monospace, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (let i = 0; i < W * W; i++) if (Number.isFinite(s.g[i]) && !L.blocked[i]) {
          const hh = manhattan(i, L.goal, W);
          const [cx, cy] = cellCenter(cs, W, i);
          ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fillText(`${s.g[i] + hh}`, cx, cy - cs * 0.14);
          ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.fillText(`${s.g[i]}+${hh}`, cx, cy + cs * 0.18);
        }
      }
    }
    ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 1; ctx.beginPath();
    for (let k = 0; k <= W; k++) { ctx.moveTo(k * cs + 0.5, 0); ctx.lineTo(k * cs + 0.5, w); ctx.moveTo(0, k * cs + 0.5); ctx.lineTo(w, k * cs + 0.5); }
    ctx.stroke();
    if (L.original && L.status === 'replanned') drawPath(ctx, cs, W, L.original, { color: COLORS.p[0], width: 2.2, dash: [5, 5], alpha: 0.8 });
    if (L.current && !L.gen) drawPath(ctx, cs, W, L.current, { color: COLORS.green, width: 3.2, alpha: 0.95 });
    for (const c of L.blockedAt) outlineCell(ctx, cs, W, c, '#f87171', 2.5);
    for (const c of L.flash) outlineCell(ctx, cs, W, c, COLORS.gold, 2, [3, 3]);
    marker(ctx, cs, W, L.start, '#334155', 'A', 0.9);
    marker(ctx, cs, W, L.goal, COLORS.pDeep[1], 'G', 1);
    marker(ctx, cs, W, L.unit, COLORS.pDeep[0], 'U', 1, true);
  }

  function marker(ctx, cs, W, c, col, txt, alpha, round) {
    const [x, y] = cellCenter(cs, W, c);
    ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = col; ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.5;
    if (round) { ctx.beginPath(); ctx.arc(x, y, cs * 0.34, 0, 7); } else rr(ctx, x - cs * 0.36, y - cs * 0.36, cs * 0.72, cs * 0.72, cs * 0.14);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.round(cs * 0.36)}px Heebo, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(txt, x, y + 1); ctx.restore();
  }

  function renderPanel() {
    const s = L.snap, r = L.result;
    let closed = 0, open = 0;
    if (s) for (let i = 0; i < L.W * L.W; i++) { if (s.closed?.[i]) closed++; else if (s.inOpen?.[i]) open++; }
    const statusTag = {
      none: '<span class="badge">not computed</span>',
      valid: '<span class="badge green">route valid</span>',
      replanned: '<span class="badge green">re-planned</span>',
      'no-route': '<span class="badge red">no route</span>',
    }[r && !r.found ? 'no-route' : L.status];
    $('#pl-stats', root).innerHTML = `
      <div class="metric-grid">
        <div class="metric" data-tip="Number of moves on the computed route (uniform step cost 1)"><div class="k">Path length</div><div class="v">${r?.found ? r.cost : '—'}<small> steps</small></div></div>
        <div class="metric" data-tip="Cells expanded (closed set)"><div class="k">Visited</div><div class="v">${closed}<small> cells</small></div></div>
        <div class="metric" data-tip="Cells waiting in the open set (binary heap)"><div class="k">Open set</div><div class="v">${open}</div></div>
        <div class="metric" data-tip="Mean of repeated runs in this browser (JavaScript)"><div class="k">Time</div><div class="v">${L.lastTime != null ? (L.lastTime * 1000).toFixed(0) : '—'}<small> µs</small></div></div>
        <div class="metric" data-tip="Increases at every map change (FR-MP-05)"><div class="k">Map version</div><div class="v">v${L.version}</div></div>
        <div class="metric"><div class="k">Original / new</div><div class="v">${L.original ? L.original.length - 1 : '—'}<small> → </small>${L.current ? L.current.length - 1 : '—'}</div></div>
      </div>
      <div class="row" style="margin-top:8px">${statusTag}${L.gen ? '<span class="badge purple">stepping…</span>' : ''}${r && !r.found ? '<span class="small" style="color:var(--red)">Explicit NO_ROUTE result (FR-PF-02)</span>' : ''}</div>`;
    $('#pl-log', root).innerHTML = L.log.length ? L.log.map(t => `<div class="log-item"><span class="t">•</span><span>${esc(t)}</span></div>`).join('') : '<p class="small dim">Map changes and re-validation results appear here.</p>';
    for (const b of root.querySelectorAll('[data-tool]')) b.classList.toggle('active', b.dataset.tool === L.tool);
    $('#pl-play', root).innerHTML = L.playing ? icon('pause') + 'Pause' : icon('play') + 'Animate';
  }

  // ------------------------------------------------------------------ input
  const cellAt = ev => {
    const r = canvas.getBoundingClientRect();
    const x = Math.floor((ev.clientX - r.left) / r.width * L.W), y = Math.floor((ev.clientY - r.top) / r.height * L.W);
    return x < 0 || y < 0 || x >= L.W || y >= L.W ? -1 : idx(x, y);
  };
  canvas.addEventListener('pointerdown', ev => {
    const c = cellAt(ev); if (c < 0) return;
    canvas.setPointerCapture(ev.pointerId);
    if (L.tool === 'start') { if (!L.blocked[c] && c !== L.goal) { L.start = L.unit = c; L.original = null; run(true); } return; }
    if (L.tool === 'goal') { if (!L.blocked[c] && c !== L.start) { L.goal = c; L.original = null; run(true); } return; }
    if (c === L.start || c === L.goal || c === L.unit) return;
    L.painting = L.tool === 'erase' ? 0 : L.blocked[c] ? 0 : 1;
    paint(c);
  });
  canvas.addEventListener('pointermove', ev => { if (L.painting !== null) { const c = cellAt(ev); if (c >= 0) paint(c); } });
  const endPaint = () => {
    if (L.painting === null) return;
    L.painting = null; L.version++;
    if ($('#pl-auto', root).checked) { revalidateAndRun(); } else render();
  };
  canvas.addEventListener('pointerup', endPaint);
  canvas.addEventListener('pointercancel', endPaint);
  function paint(c) {
    if (c === L.start || c === L.goal || c === L.unit || L.blocked[c] === L.painting) return;
    L.blocked[c] = L.painting; renderCanvas();
  }
  function revalidateAndRun() {
    if (!L.original) { run(true); return; }
    const r = astar(grid(), L.unit, L.goal);
    L.snap = (() => { let last; for (const s of astarSteps(grid(), L.unit, L.goal)) last = s; return last; })();
    L.result = { ...r, found: r.found };
    L.lastTime = measure();
    if (!r.found) { L.current = null; L.status = 'no-route'; }
    else setRoute({ found: true, path: r.path }, false);
    L.blockedAt = (L.original || []).filter(c => L.blocked[c]);
    render();
  }

  root.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.tool) { L.tool = b.dataset.tool; renderPanel(); return; }
    const id = b.id;
    if (id === 'pl-run') { L.result = null; revalidateAndRun(); }
    if (id === 'pl-step') { stop(); stepOnce(); render(); }
    if (id === 'pl-play') play();
    if (id === 'pl-reset') { stop(); L.gen = null; L.snap = null; L.result = null; render(); }
    if (id === 'pl-random') { L.W = +$('#pl-size', root).value; randomMap(+$('#pl-seed', root).value || 0, +$('#pl-density', root).value / 100); L.log = []; L.blockedAt = []; L.flash = []; render(); }
    if (id === 'pl-clear') { L.blocked.fill(0); L.version++; L.original = null; L.blockedAt = []; run(true); }
    if (id === 'pl-pin') { if (L.current) { L.original = L.current.slice(); L.status = 'valid'; L.blockedAt = []; addLog('Current route stored as the original route.'); render(); } }
    if (id === 'pl-change') mapChange();
    if (id === 'pl-advance') advanceUnit();
    if (id === 'pl-revalidate') { revalidate(); render(); }
    if (id === 'pl-bench') benchmark();
  });
  $('#pl-scores', root).addEventListener('change', e => { L.showScores = e.target.checked; renderCanvas(); });
  new ResizeObserver(() => renderCanvas()).observe($('.board-frame', root));

  randomMap(3, 0.22);
  return { onShow: () => render() };
}

function template() {
  return `
  <div class="page">
    <div class="page-head">
      <div><h1>M5 · Pathfinding Lab</h1>
        <p>Real A* on a 4-connected grid with the Manhattan heuristic, a binary-heap open set and deterministic tie-breaking (lowest f, then lowest h, then lowest cell index). Paint obstacles, move Start and Goal, step through the search and watch routes re-plan after map changes.</p></div>
      <div class="row"><span class="chip-src">SRS 4.4</span><span class="chip-src">FR-PF-01..11</span><span class="chip-src">FR-MP-03..05</span><span class="chip-src">SRS 9.4</span><span class="chip-src">DR-06</span></div>
    </div>
    <div class="lab">
      <div class="stack">
        <div class="glass board-bar">
          <div class="btn-group">
            <button class="btn small" data-tool="wall" data-tip="Click or drag to toggle obstacles">${icon('wall')}Obstacle</button>
            <button class="btn small" data-tool="erase" data-tip="Drag to remove obstacles">${icon('erase')}Erase</button>
            <button class="btn small" data-tool="start" data-tip="Place the Start (unit) cell">${icon('worker')}Start</button>
            <button class="btn small" data-tool="goal" data-tip="Place the Goal cell">${icon('flag')}Goal</button>
          </div>
          <span class="spacer"></span>
          <label class="toggle small" data-tip="Recalculate the route after each edit"><input type="checkbox" id="pl-auto" checked>Auto recalc</label>
          <label class="toggle small" data-tip="Show f and g+h for expanded cells on small grids"><input type="checkbox" id="pl-scores">f / g+h</label>
        </div>
        <div class="lab-board"><div class="board-frame glass"><canvas id="pl-canvas" aria-label="Pathfinding grid"></canvas></div></div>
        <div class="legend" style="justify-content:center">
          <span><i style="background:#1d4ed8;border-radius:50%"></i>U unit (start of search)</span><span><i style="background:#334155"></i>A original start</span><span><i style="background:#dc2626"></i>G goal</span>
          <span><i style="background:rgba(139,92,246,.5)"></i>closed set</span><span><i style="border:1.5px solid #a78bfa"></i>open set</span>
          <span><i style="background:var(--green)"></i>current route</span><span><i style="background:var(--blue)"></i>original route (dashed)</span><span><i style="border:2px solid #f87171"></i>blocked route cell</span>
        </div>
      </div>
      <div class="stack">
        <div class="glass card stack">
          <h2>${icon('route')} Search</h2>
          <div class="row">
            <button class="btn primary small" id="pl-run">${icon('spark')}Recalculate</button>
            <button class="btn small" id="pl-step" data-tip="Expand one node of the open set">${icon('step')}Step</button>
            <button class="btn small" id="pl-play"></button>
            <button class="btn small ghost" id="pl-reset" data-tip="Clear the search visualisation">${icon('x')}Reset</button>
          </div>
          <label class="small dim row" style="gap:8px">Animation speed<input type="range" id="pl-speed" min="0" max="4" value="2" style="flex:1"></label>
          <div id="pl-stats"></div>
        </div>
        <div class="glass card stack">
          <h2>${icon('clock')} Dynamic obstacles</h2>
          <p class="small">Every 5th turn up to 3 cells toggle. Occupied cells (U, A, G) are skipped and a change that disconnects A and G (standing in for the two Bases) is discarded. Stored routes are re-validated before movement and re-planned from the unit's current cell.</p>
          <div class="row">
            <button class="btn" id="pl-advance" data-tip="Move the unit up to 3 cells along its route (one phase)">${icon('arrow')}Move unit 3</button>
            <button class="btn" id="pl-change" data-tip="Apply one seeded map change and re-validate">${icon('spark')}Map change</button>
            <button class="btn small ghost" id="pl-pin" data-tip="Store the current route as the original route">Pin route</button>
          </div>
          <div class="log-list" id="pl-log" style="max-height:150px;padding:0"></div>
        </div>
        <div class="glass card stack">
          <h2>${icon('grid')} Map</h2>
          <div class="calc-grid">
            <div class="field"><label>Size</label><select class="input" id="pl-size"><option>8</option><option>12</option><option selected>16</option><option>24</option><option>32</option></select></div>
            <div class="field"><label>Seed</label><input class="input mono" id="pl-seed" type="number" value="3"></div>
            <div class="field"><label>Obstacles %</label><input class="input mono" id="pl-density" type="number" min="0" max="45" value="22"></div>
          </div>
          <div class="row"><button class="btn" id="pl-random">${icon('dice')}Generate</button><button class="btn" id="pl-clear">${icon('erase')}Clear obstacles</button></div>
        </div>
        <div class="glass card stack">
          <h2>${icon('clock')} Benchmark</h2>
          <p class="small">1,000 random start–goal queries on 32 × 32 maps with 20% obstacles (the NFR-P-01 setup).</p>
          <button class="btn" id="pl-bench">${icon('play')}Run benchmark</button>
          <div id="pl-bench-out"></div>
        </div>
        <div class="glass card small">
          <h2>${icon('info')} Not in this release</h2>
          <p class="small" style="margin:0">Jump Point Search (FR-PF-08, Could) is intentionally not implemented in the initial release.</p>
        </div>
      </div>
    </div>
  </div>`;
}
