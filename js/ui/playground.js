// Playground view: playable turn-based prototype (UI layer only; rules live in js/core).

import { makeConfig, ACTIONS, REASONS } from '../config.js';
import {
  createMatch, endPhase, issueCommand, entityAt, entityById, own, baseOf, isUnit, isStructure, label,
  commandsLeft, commandLimit, score, countKind, pathGrid, occupancy, isStandable, isFree, attackCells,
  nearestReachable, fmtCell, opponent, checkBuild,
} from '../core/game.js';
import { T } from '../core/map.js';
import { astar, distanceField, neighbours, manhattan } from '../pathfinding/astar.js';
import { applyStrategicAction } from '../ai/actions.js';
import { POLICIES } from '../policies/scripted.js';
import { drawTerrain, drawEntity, drawPath, drawTag, highlightCells, outlineCell, drawCombat } from './board.js';
import { $, $$, h, icon, esc, fitCanvas, COLORS } from './dom.js';

const KIND_ICON = { worker: 'worker', soldier: 'soldier', base: 'base', barracks: 'barracks', tower: 'tower' };
const KIND_NAME = { worker: 'Worker', soldier: 'Soldier', base: 'Base', barracks: 'Barracks', tower: 'Tower' };
const REASON_TEXT = {
  NOT_ENOUGH_GOLD: 'Not enough Gold', NO_FREE_CELL: 'No free cell', NO_ROUTE: 'No route', OUT_OF_RANGE: 'Out of range',
  BUDGET_USED_UP: 'Command budget used up', LIMIT_REACHED: 'Limit reached', NOT_YOUR_PHASE: 'Not your phase', INVALID_TARGET: 'Invalid target',
};

export function initPlayground(root, app) {
  root.innerHTML = template();
  const canvas = $('#pg-canvas', root);
  const ui = {
    sel: [], mode: 'auto', hover: -1, touchPreview: -1, notice: null,
    anim: null, shots: [], shotT: 0, flash: [], flashT: 0, sites: new Set(), aiBusy: false, timer: null,
    running: false, lastAI: [null, null], showRoutes: true, pointerType: 'mouse',
  };
  app.pg = ui;

  // ------------------------------------------------------------------ match lifecycle
  function newMatch() {
    clearTimeout(ui.timer); ui.running = false;
    const st = app.settings;
    const cfg = makeConfig({ dynamicObstacles: { enabled: st.dynamic } });
    app.match = createMatch(cfg, st.seed, { controllers: st.spectator ? ['ai', 'ai'] : ['human', 'ai'] });
    app.policies = [st.spectator ? st.p1policy : null, st.opponent];
    ui.sel = []; ui.mode = 'auto'; ui.notice = null; ui.lastAI = [null, null]; ui.anim = null; ui.shots = []; ui.flash = [];
    app.bus.emit('match', app.match);
    if (st.spectator) { ui.running = true; scheduleAI(500); }
    refresh();
  }

  function snapshot() {
    const s = app.match;
    return {
      ents: new Map(s.entities.map(e => [e.id, { ...e, route: e.route.slice() }])),
      mapChanges: s.mapChanges.length,
    };
  }

  function afterPhase(snap) {
    const s = app.match;
    // traversed paths for tweening
    const paths = new Map();
    for (const e of s.entities) {
      const prev = snap.ents.get(e.id);
      if (!prev || prev.cell === e.cell) continue;
      const k = prev.route.indexOf(e.cell);
      paths.set(e.id, k >= 0 ? [prev.cell, ...prev.route.slice(0, k + 1)] : [prev.cell, e.cell]);
    }
    const ids = new Set(s.entities.map(e => e.id));
    const dead = [...snap.ents.values()].filter(e => !ids.has(e.id));
    const born = new Set(s.entities.filter(e => !snap.ents.has(e.id)).map(e => e.id));
    ui.anim = { paths, dead, born, t0: performance.now(), dur: app.settings.spectator ? Math.min(380, speedDelay()) : 700 };
    ui.shots = s.lastCombat.slice(); ui.shotT = performance.now();
    if (s.mapChanges.length > snap.mapChanges) {
      const rec = s.mapChanges[s.mapChanges.length - 1];
      ui.flash = rec.toggled; ui.flashT = performance.now();
    }
    // drop selections of destroyed entities
    ui.sel = ui.sel.filter(id => entityById(s, id));
    animate();
    refresh();
    if (s.result) { ui.running = false; app.bus.emit('result', s.result); }
  }

  function humanEndPhase() {
    const s = app.match;
    if (!s || s.result || ui.aiBusy || s.players[s.active].controller !== 'human') return;
    const snap = snapshot();
    endPhase(s);
    ui.notice = null; ui.mode = 'auto';
    afterPhase(snap);
    if (!s.result && s.players[s.active].controller === 'ai') scheduleAI(900);
  }

  function scheduleAI(delay) {
    clearTimeout(ui.timer);
    ui.aiBusy = true; refresh();
    ui.timer = setTimeout(aiTurn, delay);
  }

  function aiTurn() {
    const s = app.match;
    if (!s || s.result) { ui.aiBusy = false; refresh(); return; }
    if (s.players[s.active].controller !== 'ai') { ui.aiBusy = false; refresh(); return; }
    const p = s.active;
    const policyId = app.policies[p];
    const snap = snapshot();
    const action = POLICIES[policyId].choose(s, p);
    const res = applyStrategicAction(s, action, 'deploy');
    ui.lastAI[p] = { action: res.action, executed: res.executed, mask: res.mask, turn: s.turn, policy: POLICIES[policyId].name };
    app.bus.emit('decision', { player: p, ...ui.lastAI[p] });
    endPhase(s);
    ui.aiBusy = false;
    afterPhase(snap);
    if (s.result) return;
    if (app.settings.spectator) { if (ui.running) scheduleAI(speedDelay()); }
    else if (s.players[s.active].controller === 'ai') scheduleAI(520);
  }

  function speedDelay() { return [900, 520, 260, 110, 30][app.settings.speed] ?? 260; }


  // ------------------------------------------------------------------ geometry
  function cellFromEvent(ev) {
    const s = app.match, r = canvas.getBoundingClientRect();
    const x = Math.floor((ev.clientX - r.left) / r.width * s.map.width);
    const y = Math.floor((ev.clientY - r.top) / r.height * s.map.height);
    if (x < 0 || y < 0 || x >= s.map.width || y >= s.map.height) return -1;
    return y * s.map.width + x;
  }

  const humanSide = () => (app.settings.spectator ? -1 : 0);
  const canCommand = () => {
    const s = app.match;
    return s && !s.result && !ui.aiBusy && s.active === humanSide() && s.players[s.active].controller === 'human';
  };
  const selEntities = () => ui.sel.map(id => entityById(app.match, id)).filter(Boolean);
  const selUnits = () => selEntities().filter(e => isUnit(e) && e.owner === humanSide());

  // ------------------------------------------------------------------ commands
  function command(cmd) {
    const s = app.match;
    const res = issueCommand(s, s.active, cmd);
    ui.notice = res.ok ? { ok: true, text: res.text } : { ok: false, reason: res.reason, text: res.detail };
    ui.touchPreview = -1;
    // Deselect after an accepted order, so that the next click cannot replace it by accident.
    if (res.ok && cmd.type !== 'train') { ui.mode = 'auto'; ui.sel = []; }
    refresh();
    return res;
  }

  /** Workers for a build order: the selected ones, else the idle ones, else the harvesting ones. */
  function builderCandidates() {
    const s = app.match, sel = selUnits().filter(u => u.kind === 'worker');
    if (sel.length) return sel;
    const all = own(s, humanSide(), 'worker'), idle = all.filter(w => !w.order);
    return idle.length ? idle : all.filter(w => w.order.type === 'harvest');
  }
  function builderFor(kind, site) {
    const s = app.match;
    if (!isFree(s, site)) return null;
    const ok = builderCandidates().map(w => ({ w, c: checkBuild(s, s.active, w, kind, site) })).filter(x => x.c.ok);
    ok.sort((a, b) => a.c.route.length - b.c.route.length || a.w.id - b.w.id);
    return ok[0]?.w || null;
  }
  /** All valid build sites of the current mode, recomputed on refresh (empty outside build mode). */
  function updateSites() {
    ui.sites = new Set();
    if (!ui.mode.startsWith('build') || !canCommand()) return;
    const kind = ui.mode === 'build-barracks' ? 'barracks' : 'tower', s = app.match;
    for (let i = 0; i < s.map.terrain.length; i++) if (builderFor(kind, i)) ui.sites.add(i);
  }
  function trainUnit(kind) {
    const s = app.match;
    if (!canCommand()) return;
    const sel = selEntities()[0];
    const list = kind === 'worker' ? [baseOf(s, humanSide())] : own(s, humanSide(), 'barracks').filter(b => !b.building);
    const st = list.find(b => b.id === sel?.id) || list.sort((a, b) => a.queue - b.queue || a.id - b.id)[0];
    if (!st) { ui.notice = { ok: false, reason: REASONS.INVALID_TARGET, text: 'Build a Barracks first.' }; refresh(); return; }
    command({ type: 'train', structureId: st.id });
  }

  function onClick(ev) {
    const s = app.match; if (!s) return;
    const cell = cellFromEvent(ev); if (cell < 0) return;
    const e = entityAt(s, cell);
    const me = humanSide();
    if (!canCommand()) {
      ui.sel = e ? [e.id] : []; refresh(); return;   // inspection only
    }
    if (ui.mode === 'build-barracks' || ui.mode === 'build-tower') {
      const kind = ui.mode === 'build-barracks' ? 'barracks' : 'tower';
      const w = builderFor(kind, cell) || builderCandidates()[0];      // a rejected site reports its reason
      if (!w) { ui.mode = 'auto'; refresh(); return; }
      command({ type: 'build', unitId: w.id, structure: kind, site: cell });
      return;
    }
    if (e && e.owner === me) {
      if ((ev.shiftKey || ev.ctrlKey || ev.metaKey) && isUnit(e)) {
        ui.sel = ui.sel.includes(e.id) ? ui.sel.filter(x => x !== e.id) : [...ui.sel.filter(id => isUnit(entityById(s, id))), e.id];
      } else ui.sel = ui.sel.length === 1 && ui.sel[0] === e.id ? [] : [e.id];   // click again to deselect
      ui.mode = 'auto'; ui.touchPreview = -1; refresh(); return;
    }
    const units = selUnits();
    if (!units.length) { ui.sel = e ? [e.id] : []; refresh(); return; }
    // touch: first tap previews the route, second tap confirms
    if (ui.pointerType === 'touch' && ui.touchPreview !== cell) { ui.touchPreview = cell; ui.hover = cell; refresh(); return; }
    if (e && e.owner !== me) { command({ type: 'attack', unitIds: units.map(u => u.id), targetId: e.id }); return; }
    if (ui.mode === 'attack') { ui.notice = { ok: false, reason: REASONS.INVALID_TARGET, text: 'Click an enemy unit or structure to attack.' }; refresh(); return; }
    const workers = units.filter(u => u.kind === 'worker');
    if (s.map.terrain[cell] === T.RESOURCE && workers.length && ui.mode !== 'move') {
      command({ type: 'gather', unitIds: workers.map(u => u.id), node: cell }); return;
    }
    command({ type: 'move', unitIds: units.map(u => u.id), dest: cell });
  }

  // ------------------------------------------------------------------ preview
  function previewFor(cell) {
    const s = app.match, units = selUnits();
    if (!units.length || cell < 0 || !canCommand()) return null;
    const u = units[0];
    const grid = pathGrid(s);
    if (ui.mode.startsWith('build')) return null;
    const e = entityAt(s, cell);
    let goal = cell, kind = 'move';
    if (e && e.owner !== u.owner) {
      kind = 'attack';
      goal = manhattan(u.cell, e.cell, s.map.width) <= 1 ? u.cell : nearestReachable(s, u.cell, attackCells(s, e, 1), { selfId: u.id, grid });
    } else if (s.map.terrain[cell] === T.RESOURCE && u.kind === 'worker' && ui.mode !== 'move') {
      kind = 'gather';
      goal = manhattan(u.cell, cell, s.map.width) <= 1 ? u.cell : nearestReachable(s, u.cell, [cell, ...neighbours(cell, s.map.width, s.map.height)], { selfId: u.id, grid });
    } else if (s.map.terrain[cell] === T.OBSTACLE || (e && isStructure(e))) return { blocked: true, cell };
    if (goal < 0) return { blocked: true, cell };
    const r = goal === u.cell ? { found: true, path: [u.cell], cost: 0 } : astar(grid, u.cell, goal);
    if (!r.found) return { blocked: true, cell };
    return { path: r.path, cost: r.cost, kind, cell, move: s.cfg.units[u.kind].move };
  }

  // ------------------------------------------------------------------ rendering
  let raf = 0;
  function animate() {
    cancelAnimationFrame(raf);
    const loop = () => {
      draw();
      const now = performance.now();
      const busy = (ui.anim && now - ui.anim.t0 < ui.anim.dur) || now - ui.shotT < 700 || now - ui.flashT < 1600;
      if (busy) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }

  function draw() {
    const s = app.match; if (!s) return;
    const { ctx, w } = fitCanvas(canvas);
    const size = w, W = s.map.width, cs = size / W;
    drawTerrain(ctx, size, s.map, { goldPerNode: s.cfg.map.goldPerNode });
    const now = performance.now();

    // map change flash
    if (ui.flash.length && now - ui.flashT < 1600) {
      const a = 1 - (now - ui.flashT) / 1600;
      for (const c of ui.flash) outlineCell(ctx, cs, W, c, `rgba(52,211,153,${a})`, 2.5);
    }
    // reachable cells this phase for a single selected unit
    const units = selUnits();
    if (canCommand() && units.length === 1 && (ui.mode === 'auto' || ui.mode === 'move')) {
      const u = units[0];
      const d = distanceField(pathGrid(s, { avoidUnits: true, ignoreId: u.id }), [u.cell]);
      const cells = []; for (let i = 0; i < d.length; i++) if (d[i] > 0 && d[i] <= s.cfg.units[u.kind].move) cells.push(i);
      highlightCells(ctx, cs, W, cells, COLORS.green, 0.2, 3);
    }
    // build site preview
    if (canCommand() && ui.mode.startsWith('build')) highlightCells(ctx, cs, W, [...ui.sites], COLORS.green, 0.16, 3);
    if (canCommand() && ui.mode.startsWith('build') && ui.hover >= 0) {
      const kind = ui.mode === 'build-barracks' ? 'barracks' : 'tower';
      const ok = ui.sites.has(ui.hover);
      highlightCells(ctx, cs, W, [ui.hover], ok ? COLORS.green : '#f87171', 0.35);
      outlineCell(ctx, cs, W, ui.hover, ok ? COLORS.green : '#f87171', 2, [4, 3]);
      if (kind === 'tower' && ok) {
        const ring = []; for (let i = 0; i < W * W; i++) if (manhattan(i, ui.hover, W) <= 3 && i !== ui.hover) ring.push(i);
        highlightCells(ctx, cs, W, ring, COLORS.purple, 0.07, 4);
      }
    }
    // existing routes
    if (ui.showRoutes) {
      for (const e of s.entities) {
        if (!isUnit(e) || !e.route.length) continue;
        if (app.settings.spectator || e.owner === 0 || ui.sel.includes(e.id)) {
          const col = e.replanned ? COLORS.green : COLORS.p[e.owner];
          drawPath(ctx, cs, W, [e.cell, ...e.route], { color: col, width: 1.8, dash: [3, 4], alpha: ui.sel.includes(e.id) ? 0.95 : 0.45 });
        }
      }
    }
    // hover preview
    const pv = previewFor(ui.hover);
    if (pv) {
      if (pv.blocked) outlineCell(ctx, cs, W, pv.cell, '#f87171', 2, [3, 3]);
      else {
        const col = pv.kind === 'attack' ? '#f87171' : pv.kind === 'gather' ? COLORS.gold : COLORS.purple;
        // bright: the part walked at the end of this phase; faint: later turns
        drawPath(ctx, cs, W, pv.path, { color: col, width: 3, alpha: 0.3, dots: true });
        drawPath(ctx, cs, W, pv.path.slice(0, pv.move + 1), { color: col, width: 4, alpha: 0.95, dots: true });
        outlineCell(ctx, cs, W, pv.cell, col, 2);
        const turns = Math.max(1, Math.ceil(pv.cost / pv.move)), verb = { move: 'Move', attack: 'Attack', gather: 'Harvest' }[pv.kind];
        drawTag(ctx, cs, W, pv.cell, turns === 1 ? `${verb}: this turn` : `${verb}: ${turns} turns`, size);
      }
    } else if (ui.hover >= 0) outlineCell(ctx, cs, W, ui.hover, 'rgba(255,255,255,0.25)', 1.5);

    // planned structures: a ghost on the site until the Worker arrives
    for (const w of s.entities) if (w.order?.type === 'build' && (w.owner === 0 || app.settings.spectator)) {
      const [x, y] = s.map.xy(w.order.site);
      drawEntity(ctx, cs, { kind: w.order.structure, owner: w.owner, hp: 1, maxHp: 1, building: true }, x, y);
    }

    // entities with tweening
    const A = ui.anim, t = A ? Math.min(1, (now - A.t0) / A.dur) : 1, ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    if (A && t < 1) for (const e of A.dead) { ctx.save(); ctx.globalAlpha = 1 - t; const [x, y] = s.map.xy(e.cell); drawEntity(ctx, cs, e, x, y); ctx.restore(); }
    const sorted = s.entities.slice().sort((a, b) => (isStructure(b) ? 1 : 0) - (isStructure(a) ? 1 : 0));
    for (const e of sorted) {
      let [x, y] = s.map.xy(e.cell);
      const path = A && t < 1 ? A.paths.get(e.id) : null;
      if (path) {
        const f = ease * (path.length - 1), k = Math.min(path.length - 2, Math.floor(f)), r = f - k;
        const [x0, y0] = s.map.xy(path[k]), [x1, y1] = s.map.xy(path[k + 1]);
        x = x0 + (x1 - x0) * r; y = y0 + (y1 - y0) * r;
      }
      ctx.save();
      if (A && t < 1 && A.born.has(e.id)) ctx.globalAlpha = t;
      drawEntity(ctx, cs, e, x, y, { selected: ui.sel.includes(e.id) });
      ctx.restore();
    }
    if (now - ui.shotT < 700) drawCombat(ctx, cs, W, ui.shots, 1 - (now - ui.shotT) / 700);
  }

  // ------------------------------------------------------------------ panels
  function refresh() {
    const s = app.match; if (!s) return;
    updateSites();
    renderPlayers(s); renderTurn(s); renderSelection(s); renderCommands(s); renderAI(s); renderLog(s); renderResult(s); renderBar(s);
    draw();
  }

  function renderPlayers(s) {
    for (const p of [0, 1]) {
      const el = $(`#pg-p${p}`, root);
      const pl = s.players[p], base = baseOf(s, p);
      const ctrl = pl.controller === 'human' ? 'Human' : POLICIES[app.policies[p]]?.name || 'AI';
      el.classList.toggle('active', s.active === p && !s.result);
      el.innerHTML = `
        <div class="pname"><span class="dot"></span>Player ${p + 1}
          <span class="badge ${pl.controller === 'human' ? '' : 'purple'}" data-tip="${pl.controller === 'human' ? 'Human player: up to 3 commands per phase' : 'Scripted opponent (fixed rules, not a trained model): 1 strategic action per phase'}">${esc(ctrl)}${pl.controller === 'ai' ? ' · scripted' : ''}</span>
          ${s.active === p && !s.result ? '<span class="badge green" style="margin-left:auto">Active</span>' : ''}</div>
        <div class="stat-grid">
          <div class="stat" data-tip="Gold balance"><span class="k">Gold</span><span class="v gold">${pl.gold}</span></div>
          <div class="stat" data-tip="Gold harvested at the start of the last phase"><span class="k">Income</span><span class="v">+${pl.lastIncome}</span></div>
          <div class="stat" data-tip="Score = Base HP + 0.5 × (unit value + structure value) + 0.02 × Gold (FR-GC-29)"><span class="k">Score</span><span class="v">${score(s, p).toFixed(0)}</span></div>
          <div class="stat" data-tip="Workers (incl. training) / limit"><span class="k">Workers</span><span class="v">${countKind(s, p, 'worker')}<span class="dim small">/12</span></span></div>
          <div class="stat" data-tip="Soldiers (incl. training) / limit"><span class="k">Soldiers</span><span class="v">${countKind(s, p, 'soldier')}<span class="dim small">/12</span></span></div>
          <div class="stat" data-tip="Barracks (max 2) · Towers (max 3), including pending construction"><span class="k">K · T</span><span class="v">${countKind(s, p, 'barracks')} · ${countKind(s, p, 'tower')}</span></div>
        </div>
        <div class="row small" style="margin-top:8px;justify-content:space-between"><span class="dim">Base HP</span><span class="mono">${base ? base.hp : 0}/300</span></div>
        <div class="hpbar"><i style="width:${(base ? base.hp : 0) / 3}%"></i></div>`;
    }
  }

  function renderTurn(s) {
    const N = s.cfg.dynamicObstacles.everyNTurns;
    const next = s.cfg.dynamicObstacles.enabled ? (N - (s.turn % N)) % N : null;
    $('#pg-turn', root).innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:baseline">
        <div class="turn-big">${s.turn}<small> / ${s.cfg.match.turnLimit}</small></div>
        <span class="badge ${s.active ? 'red' : 'blue'}">Phase: Player ${s.active + 1}</span>
      </div>
      <div class="phase-pills" data-tip="A turn has two phases: Player 1 acts, then Player 2. The turn counter increases after both."><span class="on p0"></span><span class="${s.active === 1 ? 'on p1' : ''}"></span></div>
      <div class="row small" style="margin-top:8px;justify-content:space-between">
        <span class="dim">Map change</span>
        <span>${next === null ? '<span class="dim">off</span>' : next === 0 ? 'end of this turn' : `in ${next} turn${next > 1 ? 's' : ''}`}</span>
      </div>
      <div class="row small" style="justify-content:space-between"><span class="dim">Map version</span><span class="mono">v${s.map.version}</span></div>`;
  }

  function renderSelection(s) {
    const el = $('#pg-sel', root);
    const ents = selEntities();
    if (!ents.length) {
      el.innerHTML = `<h2>${icon('eye')} Selection</h2><p class="small">Click one of your units (blue) and then a target. Shift-click adds units to a group; a group command counts once.</p>`;
      return;
    }
    if (ents.length > 1) {
      el.innerHTML = `<h2>${icon('eye')} Group of ${ents.length}</h2>
        <div class="row">${ents.map(e => `<span class="badge ${e.owner ? 'red' : 'blue'}">${KIND_NAME[e.kind]} #${e.id} · ${e.hp}HP</span>`).join('')}</div>`;
      return;
    }
    const e = ents[0];
    const spec = s.cfg.units[e.kind] || s.cfg.structures[e.kind];
    const order = e.order ? describeOrder(s, e) : (isUnit(e) ? 'idle' : e.building ? 'under construction' : e.training ? `training ${e.training}${e.queue > 1 ? ` (${e.queue} in the queue)` : ''}` : '—');
    el.innerHTML = `
      <div class="sel-head" style="--c:${COLORS.p[e.owner]}">
        <div class="sel-icon">${icon(KIND_ICON[e.kind])}</div>
        <div><b>${KIND_NAME[e.kind]} #${e.id}</b><div class="small dim">Player ${e.owner + 1} · ${fmtCell(s, e.cell)}</div></div>
      </div>
      <div class="hpbar" style="--c:${e.hp / e.maxHp > 0.5 ? COLORS.green : COLORS.gold}"><i style="width:${100 * e.hp / e.maxHp}%"></i></div>
      <dl class="kv">
        <dt>HP</dt><dd>${e.hp} / ${e.maxHp}</dd>
        ${spec.attack ? `<dt>Attack</dt><dd>${spec.attack}</dd><dt>Range</dt><dd>${spec.range}</dd>` : ''}
        ${spec.move ? `<dt>Move</dt><dd>${spec.move} cells / phase</dd>` : ''}
        ${e.kind === 'worker' ? `<dt>Harvest</dt><dd>${spec.harvest} Gold / phase</dd>` : ''}
        <dt>Cost</dt><dd>${spec.cost || '—'}</dd>
        <dt>Status</dt><dd>${esc(order)}</dd>
        ${isUnit(e) && e.route.length ? `<dt>Route</dt><dd>${e.route.length} cells${e.replanned ? ' · <span style="color:var(--green)">re-planned</span>' : ''}</dd>` : ''}
      </dl>`;
  }

  function describeOrder(s, e) {
    const o = e.order;
    switch (o.type) {
      case 'move': return `moving to ${fmtCell(s, o.dest)}`;
      case 'harvest': return `harvesting ${fmtCell(s, o.node)}`;
      case 'build': return `building ${o.structure} at ${fmtCell(s, o.site)}`;
      case 'attack': { const t = entityById(s, o.targetId); return `attack ${t ? label(t) : 'target'}${o.mode === 'base' ? ' (ATTACK_BASE)' : o.mode === 'units' ? ' (ATTACK_UNITS)' : ''}`; }
      case 'defend': return 'DEFEND';
      case 'retreat': return 'RETREAT';
    }
    return o.type;
  }

  function renderCommands(s) {
    const el = $('#pg-cmd', root);
    const me = humanSide();
    if (me < 0) {
      el.innerHTML = `<h2>${icon('eye')} Spectator mode</h2><p class="small">Both sides are scripted opponents using the same action space and Action Executor as the agent. Use the controls above the board.</p>`;
      return;
    }
    const pl = s.players[me];
    const left = s.active === me ? commandsLeft(s, me) : 0;
    const limit = commandLimit(s, me);
    const ents = selEntities().filter(e => e.owner === me);
    const units = ents.filter(isUnit);
    const workers = units.filter(u => u.kind === 'worker');
    const btn = (attrs, ic, text, kbd, why, tip, active) =>
      `<button class="btn ${active ? 'active' : ''}" ${attrs} ${why ? 'disabled' : ''} data-tip="${esc(why || tip)}">${icon(ic)}${text}<span class="kbd">${kbd}</span></button>`;
    const none = !canCommand() ? 'Wait for your phase' : left <= 0 ? 'No commands left: press End Phase' : '';
    const U = s.cfg.units, B = s.cfg.structures;
    const buildWhy = k => none || (countKind(s, me, k) >= B[k].limit ? `limit of ${B[k].limit} reached`
      : pl.gold < B[k].cost ? `needs ${B[k].cost} Gold, you have ${pl.gold}`
      : !builderCandidates().length ? 'no free Worker' : '');
    const trainWhy = k => none || (k === 'soldier' && !own(s, me, 'barracks').some(x => !x.building) ? 'build a Barracks first'
      : countKind(s, me, k) >= U[k].limit ? `limit of ${U[k].limit} reached`
      : pl.gold < U[k].cost ? `needs ${U[k].cost} Gold, you have ${pl.gold}` : '');
    const why = { barracks: buildWhy('barracks'), tower: buildWhy('tower'), worker: trainWhy('worker'), soldier: trainWhy('soldier') };
    const buttons = [
      btn('data-mode="build-barracks"', 'barracks', `Barracks ${B.barracks.cost}`, 'B', why.barracks, 'Build a Barracks: click, then choose a green cell. The nearest Worker goes there.', ui.mode === 'build-barracks'),
      btn('data-mode="build-tower"', 'tower', `Tower ${B.tower.cost}`, 'T', why.tower, 'Build a Tower (attack 12, range 3): click, then choose a green cell. The nearest Worker goes there.', ui.mode === 'build-tower'),
      btn('data-act="train-worker"', 'worker', `Worker ${U.worker.cost}`, 'W', why.worker, 'The Base trains a Worker. Orders queue up; one unit appears per phase.'),
      btn('data-act="train-soldier"', 'soldier', `Soldier ${U.soldier.cost}`, 'S', why.soldier, 'A Barracks trains a Soldier. Orders queue up; one unit appears per phase.'),
    ].join('');
    const blocked = none ? [] : Object.entries(why).filter(([, w]) => w).map(([k, w]) => `${KIND_NAME[k]}: ${w}`);
    const whyHtml = blocked.length ? `<p class="tiny dim" style="margin:0">${blocked.map(esc).join('<br>')}</p>` : '';
    const unitHint = units.length && !ui.mode.startsWith('build') && !none ? `<div class="notice info">${icon('move')}<span>${units.length > 1 ? `${units.length} units` : KIND_NAME[units[0].kind]} selected. Click a cell to move${workers.length ? ', Gold to harvest' : ''}, an enemy to attack. <span class="kbd">Esc</span> cancels.</span></div>` : '';
    const n = ui.notice;
    const noticeHtml = n ? (n.ok
      ? `<div class="notice ok">${icon('check')}<span>${esc(n.text)}</span></div>`
      : `<div class="notice err">${icon('alert')}<span><code>${n.reason}</code> · ${REASON_TEXT[n.reason] || ''}${n.text ? `<br>${esc(n.text)}` : ''}</span></div>`) : '';
    const modeHint = ui.mode.startsWith('build') ? `<div class="notice info">${icon('info')}<span>Click a green cell for the ${ui.mode === 'build-tower' ? 'Tower' : 'Barracks'}. The nearest Worker walks there and builds it. <span class="kbd">Esc</span> cancels.</span></div>` : '';
    el.innerHTML = `
      <div class="card-head"><h2>${icon('cpu')} Commands</h2>
        <div class="budget" data-tip="Human command budget: ${limit} per phase. Rejected commands and End Phase do not count (FR-GC-20).">${Array.from({ length: limit }, (_, k) => `<i class="${k < limit - left ? 'used' : ''}"></i>`).join('')}<span class="small dim" style="margin-left:4px">${left}/${limit}</span></div>
      </div>
      <div class="cmd-grid">${buttons}</div>
      ${whyHtml}${modeHint}${unitHint}${noticeHtml}
      <p class="small" style="margin:0">${!canCommand() ? '' : left <= 0 ? '<b>All commands used.</b> Press End Phase: your units move now.' : left < limit ? 'Orders are planned. Units move when you press End Phase.' : 'Select a unit on the board, or build and train here. Units move when you press End Phase.'}</p>
      <button class="btn primary block" id="pg-end" ${canCommand() ? '' : 'disabled'} style="margin-top:2px${canCommand() && left <= 0 ? ';outline:2px solid var(--green);outline-offset:2px' : ''}">${ui.aiBusy ? 'Player 2 is acting…' : left < limit ? 'End Phase and move' : 'End Phase'}<span class="kbd" style="color:#e9e2ff;border-color:rgba(255,255,255,.35)">Enter</span></button>`;
  }

  function renderAI(s) {
    const el = $('#pg-ai', root);
    const rows = [0, 1].filter(p => ui.lastAI[p]).map(p => {
      const d = ui.lastAI[p];
      return `<div style="margin-top:6px"><div class="row small"><span class="badge ${p ? 'red' : 'blue'}">P${p + 1} · ${esc(d.policy)}</span><span class="mono">${ACTIONS[d.executed]}</span><span class="dim">turn ${d.turn}</span></div>
        <div class="ai-mini">${ACTIONS.map((a, i) => `<span class="${d.mask[i] ? 'valid' : ''} ${i === d.executed ? 'chosen' : ''}" data-tip="${i} ${a}: ${d.mask[i] ? 'valid' : 'invalid'} in that state">${i}</span>`).join('')}</div></div>`;
    }).join('');
    el.innerHTML = `<div class="card-head"><h2>${icon('brain')} Last strategic action</h2><a href="#ai" class="small">AI Lab →</a></div>
      ${rows || '<p class="small">The scripted opponent chooses one of 10 strategic actions per phase. Its validity mask appears here.</p>'}
      <p class="tiny dim" style="margin:8px 0 0">Scripted rule-based policy (SRS Table 11). No trained DQN model is used in this browser prototype.</p>`;
  }

  function renderLog(s) {
    const list = $('#pg-log-list', root);
    const items = s.events.slice(-80).reverse();
    list.innerHTML = items.map(e => `<div class="log-item ${e.player >= 0 ? 'p' + e.player : ''} ${e.type}"><span class="t">T${e.turn}</span><span>${esc(e.text)}</span></div>`).join('');
    $('#pg-log-count', root).textContent = s.events.length;
  }

  function renderResult(s) {
    const ov = $('#pg-overlay', root);
    if (!s.result) { ov.classList.remove('show'); return; }
    const r = s.result;
    const who = r.winner < 0 ? 'Draw' : `Player ${r.winner + 1} wins`;
    const why = r.reason === 'base_destroyed' ? 'Enemy Base destroyed' : `Turn limit reached — decided by score ${r.scores.map(x => x.toFixed(1)).join(' : ')}`;
    ov.innerHTML = `<div class="glass result-card">
      <h2 style="color:${r.winner < 0 ? 'var(--gold)' : COLORS.p[r.winner]}">${icon('flag')}${who}</h2>
      <p>${why} · turn ${r.turn}</p>
      <div class="kv" style="text-align:left">${[0, 1].map(p => `<dt>P${p + 1} Gold harvested</dt><dd>${s.players[p].stats.goldHarvested}</dd><dt>P${p + 1} units trained / kills</dt><dd>${s.players[p].stats.unitsTrained} / ${s.players[p].stats.kills}</dd>`).join('')}</div>
      <div class="row" style="justify-content:center;margin-top:12px"><button class="btn primary" data-act="restart">${icon('restart')}New match</button><button class="btn" data-act="dismiss">View board</button></div></div>`;
    ov.classList.add('show');
  }

  function renderBar(s) {
    const spec = app.settings.spectator;
    $('#pg-spec', root).style.display = spec ? 'flex' : 'none';
    $('#pg-play', root).innerHTML = ui.running ? icon('pause') + 'Pause' : icon('play') + 'Play';
    const banner = $('#pg-banner', root);
    banner.textContent = s.result ? 'Match over' : ui.aiBusy ? `Player ${s.active + 1} (${POLICIES[app.policies[s.active]]?.name}) is choosing a strategic action…` : spec ? 'Spectating' : s.active === 0 ? (n => n > 0 ? `Your phase: ${n} command${n > 1 ? 's' : ''} left` : 'No commands left: press End Phase to move')(commandsLeft(s, 0)) : '';
    banner.style.opacity = banner.textContent ? 1 : 0;
  }

  // ------------------------------------------------------------------ events
  canvas.addEventListener('pointermove', ev => {
    ui.pointerType = ev.pointerType || 'mouse';
    if (ui.pointerType === 'touch') return;
    const c = cellFromEvent(ev);
    if (c !== ui.hover) { ui.hover = c; draw(); }
  });
  canvas.addEventListener('pointerleave', () => { if (ui.pointerType !== 'touch') { ui.hover = -1; draw(); } });
  canvas.addEventListener('pointerdown', ev => { ui.pointerType = ev.pointerType || 'mouse'; });
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('contextmenu', ev => { ev.preventDefault(); ui.sel = []; ui.mode = 'auto'; refresh(); });

  function toggleMode(mode) { ui.mode = ui.mode === mode ? 'auto' : mode; ui.notice = null; refresh(); }

  root.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.id === 'pg-end') return humanEndPhase();
    if (b.dataset.mode) return toggleMode(b.dataset.mode);
    const act = b.dataset.act;
    if (act === 'train-worker') trainUnit('worker');
    if (act === 'train-soldier') trainUnit('soldier');
    if (act === 'restart') newMatch();
    if (act === 'dismiss') $('#pg-overlay', root).classList.remove('show');
    if (b.id === 'pg-dice') { $('#pg-seed', root).value = Math.floor(Math.random() * 100000); }
    if (b.id === 'pg-new') { readSetup(); newMatch(); }
    if (b.id === 'pg-play') { ui.running = !ui.running; if (ui.running && !app.match.result) scheduleAI(50); else clearTimeout(ui.timer), ui.aiBusy = false; refresh(); }
    if (b.id === 'pg-step') { ui.running = false; clearTimeout(ui.timer); ui.aiBusy = false; aiTurn(); }
    if (b.id === 'pg-routes') { ui.showRoutes = !ui.showRoutes; b.classList.toggle('active', ui.showRoutes); draw(); }
  });
  $('#pg-speed', root).addEventListener('input', e => { app.settings.speed = +e.target.value; });
  $('#pg-spectator', root).addEventListener('change', e => { $('#pg-p1pol-wrap', root).style.display = e.target.checked ? '' : 'none'; });

  function readSetup() {
    const st = app.settings;
    st.seed = Math.max(0, parseInt($('#pg-seed', root).value, 10) || 0);
    st.opponent = $('#pg-opp', root).value;
    st.dynamic = $('#pg-dyn', root).checked;
    st.spectator = $('#pg-spectator', root).checked;
    st.p1policy = $('#pg-p1pol', root).value;
  }

  document.addEventListener('keydown', ev => {
    if (app.view !== 'playground' || ev.target.closest('input,select,textarea')) return;
    const k = ev.key.toLowerCase();
    if (k === 'enter') { ev.preventDefault(); humanEndPhase(); }
    else if (k === 'escape') { ui.sel = []; ui.mode = 'auto'; ui.touchPreview = -1; refresh(); }
    else if (['m', 'a', 'g'].includes(k) && selUnits().length) { ui.mode = { m: 'move', a: 'attack', g: 'gather' }[k]; refresh(); }
    else if (k === 'b' || k === 't') $(`[data-mode="build-${k === 'b' ? 'barracks' : 'tower'}"]`, root)?.click();   // a disabled button ignores it
    else if (k === 'w') trainUnit('worker');
    else if (k === 's') trainUnit('soldier');
  });

  new ResizeObserver(() => draw()).observe($('.board-frame', root));
  newMatch();
  return { refresh, newMatch, draw };
}

function template() {
  const opts = Object.entries(POLICIES).map(([id, p]) => `<option value="${id}">${p.name}</option>`).join('');
  return `
  <div class="pg">
    <div class="pg-col pg-left scroll">
      <div class="glass player-card" id="pg-p0" style="--c:var(--blue)"></div>
      <div class="glass player-card" id="pg-p1" style="--c:var(--red)"></div>
      <div class="glass turn-card" id="pg-turn"></div>
      <div class="glass card setup">
        <h2>${icon('grid')} Match setup</h2>
        <div class="stack setup-grid" style="display:grid;grid-template-columns:1fr;gap:9px">
          <div class="field"><label for="pg-seed">Map seed</label>
            <div class="row" style="flex-wrap:nowrap"><input class="input mono" id="pg-seed" type="number" min="0" value="7"><button class="btn icon" id="pg-dice" data-tip="Random seed">${icon('dice')}</button></div></div>
          <div class="field"><label for="pg-opp">Opponent (Player 2)</label><select class="input" id="pg-opp">${opts}</select></div>
          <label class="toggle" data-tip="FR-MP-03: every 5th turn up to 3 cells toggle between open and obstacle"><input type="checkbox" id="pg-dyn" checked>Dynamic obstacles</label>
          <label class="toggle" data-tip="Watch two scripted opponents play each other"><input type="checkbox" id="pg-spectator">Spectator mode</label>
          <div class="field" id="pg-p1pol-wrap" style="display:none"><label for="pg-p1pol">Player 1 policy</label><select class="input" id="pg-p1pol">${opts}</select></div>
          <button class="btn primary" id="pg-new">${icon('restart')}Restart match</button>
        </div>
      </div>
    </div>
    <div class="pg-board">
      <div class="glass board-bar">
        <div class="legend">
          <span><i style="background:var(--blue)"></i>Player 1</span><span><i style="background:var(--red)"></i>Player 2</span>
          <span><i style="background:var(--gold);transform:rotate(45deg) scale(.8)"></i>Gold node</span><span><i style="background:#4b5263"></i>Obstacle</span>
          <span><i style="background:var(--purple)"></i>Route preview</span><span><i style="background:var(--green)"></i>Re-planned / reachable</span>
          <span class="dim letters">W Worker · S Soldier · B Base · K Barracks · T Tower</span>
        </div>
        <span class="spacer"></span>
        <div class="row" id="pg-spec" style="display:none">
          <button class="btn small" id="pg-play"></button>
          <button class="btn small" id="pg-step">${icon('step')}Step</button>
          <label class="small dim row" style="gap:6px">Speed<input type="range" id="pg-speed" min="0" max="4" value="2" style="width:80px"></label>
        </div>
        <button class="btn small active" id="pg-routes" data-tip="Show unit routes">${icon('route')}Routes</button>
      </div>
      <div class="board-wrap">
        <div class="board-frame glass">
          <canvas id="pg-canvas" aria-label="Game board"></canvas>
          <div class="phase-banner" id="pg-banner"></div>
          <div class="board-overlay" id="pg-overlay"></div>
        </div>
      </div>
    </div>
    <div class="pg-col scroll">
      <div class="glass card" id="pg-sel"></div>
      <div class="glass card stack" id="pg-cmd"></div>
      <div class="glass card" id="pg-ai"></div>
      <details class="glass log" id="pg-log"><summary>${icon('book')} Event log <span class="badge" id="pg-log-count">0</span>${icon('chev', 'chev')}</summary><div class="log-list" id="pg-log-list"></div></details>
    </div>
  </div>`;
}
