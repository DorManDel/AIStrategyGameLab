// Game Core: state, commands, phase sequence, combat and victory (FR-GC, SRS 4.2 and 4.2.1).
// This module has no DOM or UI dependency (FR-GC-15, NFR-M-01) and runs under Node for tests.

import { REASONS } from '../config.js';
import { Rng, hashSeed, stableHash } from './rng.js';
import { GameMap, T, generateMap, basesConnected, mapChangeCandidates } from './map.js';
import { astar, distanceField, neighbours, manhattan } from '../pathfinding/astar.js';

export const UNIT_KINDS = ['worker', 'soldier'];
export const STRUCTURE_KINDS = ['base', 'barracks', 'tower'];
export const isUnit = e => e.kind === 'worker' || e.kind === 'soldier';
export const isStructure = e => !isUnit(e);

// ---------------------------------------------------------------------------
// Match creation
// ---------------------------------------------------------------------------

/**
 * @param cfg  configuration (see config.js)
 * @param seed map seed
 * @param opts { controllers: ['human'|'ai', 'human'|'ai'] }
 */
export function createMatch(cfg, seed, opts = {}) {
  const gen = generateMap(cfg, seed);
  const s = {
    cfg, seed, map: gen.map,
    entities: [], nextId: 1,
    players: [0, 1].map(p => ({
      index: p,
      gold: cfg.match.startingGold + (p === 1 ? cfg.match.secondMoverBonusGold : 0),
      lastIncome: 0,
      commandsUsed: 0,
      controller: (opts.controllers || ['human', 'ai'])[p],
      memory: {},
      stats: { goldHarvested: 0, unitsTrained: 0, structuresBuilt: 0, kills: 0 },
    })),
    turn: 1,
    active: 0,
    result: null,
    events: [],
    mapChanges: [],
    lastCombat: [],
    phaseCount: 0,
  };
  s.baseIds = gen.bases.map((cell, p) => spawn(s, 'base', p, cell).id);
  gen.workers.forEach((cells, p) => cells.forEach(c => spawn(s, 'worker', p, c)));
  log(s, 'match', `Match started on a ${cfg.map.width}x${cfg.map.height} map, seed ${seed}.`, -1);
  startPhase(s);
  return s;
}

function spawn(s, kind, owner, cell, extra = {}) {
  const spec = s.cfg.units[kind] || s.cfg.structures[kind];
  const e = { id: s.nextId++, kind, owner, cell, hp: spec.hp, maxHp: spec.hp, order: null, route: [], ...extra };
  if (isStructure(e)) { e.building = !!extra.building; e.training = null; e.queue = 0; }
  else { e.waitCount = 0; e.replanned = false; }
  s.entities.push(e);
  if (isStructure(e)) s.map.version++;
  return e;
}

export function log(s, type, text, player = s.active) {
  s.events.push({ turn: s.turn, player, type, text });
  if (s.events.length > 400) s.events.splice(0, s.events.length - 400);
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const entityById = (s, id) => s.entities.find(e => e.id === id) || null;
export const entityAt = (s, cell) => s.entities.find(e => e.cell === cell && e.hp > 0) || null;
export const own = (s, p, kind) => s.entities.filter(e => e.owner === p && e.hp > 0 && (!kind || e.kind === kind));
export const baseOf = (s, p) => entityById(s, s.baseIds[p]);
export const opponent = p => 1 - p;

/** Cells occupied by structures or units. */
export function occupancy(s) {
  const occ = new Int32Array(s.map.width * s.map.height);
  for (const e of s.entities) if (e.hp > 0) occ[e.cell] = e.id;
  return occ;
}

/** Grid for A*: obstacles and structures block (FR-PF-03). Optionally units too. */
export function pathGrid(s, { avoidUnits = false, ignoreId = 0 } = {}) {
  const occ = new Int32Array(s.map.width * s.map.height);
  const structureAt = new Uint8Array(s.map.width * s.map.height);
  for (const e of s.entities) if (e.hp > 0) { occ[e.cell] = e.id; if (isStructure(e)) structureAt[e.cell] = 1; }
  return {
    width: s.map.width, height: s.map.height,
    isBlocked: i => s.map.terrain[i] === T.OBSTACLE || structureAt[i] === 1 ||
      (avoidUnits && occ[i] !== 0 && occ[i] !== ignoreId),
  };
}

/** SRS 4.2.1: a cell is free when it is open terrain without a unit or structure. */
export function isFree(s, cell, occ = occupancy(s)) {
  return s.map.terrain[cell] === T.OPEN && occ[cell] === 0;
}
/** A unit may stand on open or resource terrain without another entity. */
export function isStandable(s, cell, occ = occupancy(s), selfId = 0) {
  return s.map.terrain[cell] !== T.OBSTACLE && (occ[cell] === 0 || occ[cell] === selfId);
}

export function countKind(s, p, kind) {
  // Counts include pending training and accepted build orders (they count towards limits).
  let c = own(s, p, kind).length;
  for (const e of own(s, p)) {
    if (isStructure(e) && e.training === kind) c += e.queue;
    if (e.kind === 'worker' && e.order?.type === 'build' && e.order.structure === kind) c++;
  }
  return c;
}

export function isIdleWorker(e) {
  return e.kind === 'worker' && e.hp > 0 && !e.order;
}

export const basesAreConnected = (s, extraBlocked = -1) => {
  const g = pathGrid(s);
  const blk = i => i === extraBlocked || g.isBlocked(i);
  return basesConnected(s.map, blk, s.baseIds.map(id => entityById(s, id)?.cell ?? -1)[0],
    s.baseIds.map(id => entityById(s, id)?.cell ?? -1)[1]);
};

/** Score (FR-GC-29): Base HP + 0.5 x (unit value + structure value) + 0.02 x Gold. */
export function score(s, p) {
  const w = s.cfg.score;
  let units = 0, structs = 0;
  for (const e of own(s, p)) {
    const spec = s.cfg.units[e.kind] || s.cfg.structures[e.kind];
    const v = spec.cost * e.hp / e.maxHp;
    if (isUnit(e)) units += v; else if (e.kind !== 'base') structs += v;
  }
  const base = baseOf(s, p);
  return w.baseWeight * (base ? base.hp : 0) + w.valueWeight * (units + structs) + w.goldWeight * s.players[p].gold;
}

export function commandLimit(s, p) {
  return s.players[p].controller === 'human' ? s.cfg.match.humanCommandsPerPhase : s.cfg.match.aiActionsPerPhase;
}
export const commandsLeft = (s, p) => commandLimit(s, p) - s.players[p].commandsUsed;

export function stateHash(s) {
  return stableHash({
    map: s.map.toJSON(), turn: s.turn, active: s.active, result: s.result,
    players: s.players.map(p => ({ gold: p.gold, income: p.lastIncome })),
    entities: s.entities.map(e => ({ id: e.id, k: e.kind, o: e.owner, c: e.cell, hp: e.hp, b: e.building || false, t: e.training || null, q: e.queue || 0, ord: e.order })),
  });
}

// ---------------------------------------------------------------------------
// Route planning (M5 integration, FR-PF-04..06, FR-PF-11, SRS 4.4)
// ---------------------------------------------------------------------------

/**
 * Choose the nearest standable cell among `candidates` measured by A* route length from `from`
 * (ties by lowest cell index, SRS 4.2.1), excluding reserved cells. Returns -1 if none reachable.
 */
export function nearestReachable(s, from, candidates, { reserved = new Set(), selfId = 0, grid = pathGrid(s) } = {}) {
  const occ = occupancy(s);
  const dist = distanceField(grid, [from]);
  let best = -1, bestD = Infinity;
  for (const c of candidates) {
    if (reserved.has(c) || !isStandable(s, c, occ, selfId)) continue;
    const d = dist[c];
    if (d < 0) continue;
    if (d < bestD || (d === bestD && c < best)) { best = c; bestD = d; }
  }
  return best;
}

/** Cells from which `target` can be attacked with the given range (Manhattan). */
export function attackCells(s, target, range) {
  const W = s.map.width, H = s.map.height, [tx, ty] = s.map.xy(target.cell), out = [];
  for (let dy = -range; dy <= range; dy++) for (let dx = -range; dx <= range; dx++) {
    const d = Math.abs(dx) + Math.abs(dy);
    if (d === 0 || d > range) continue;
    const x = tx + dx, y = ty + dy;
    if (x >= 0 && y >= 0 && x < W && y < H) out.push(y * W + x);
  }
  return out.sort((a, b) => a - b);
}

function routeTo(s, unit, goal, grid) {
  if (goal < 0) return null;
  if (goal === unit.cell) return [];
  const r = astar(grid, unit.cell, goal);
  return r.found ? r.path.slice(1) : null;
}

function reservedGoals(s, unit) {
  const set = new Set();
  for (const e of own(s, unit.owner)) {
    if (e.id === unit.id || !isUnit(e)) continue;
    if (e.route.length) set.add(e.route[e.route.length - 1]);
    else if (e.order) set.add(e.cell);
  }
  return set;
}

function enemyUnits(s, p) { return own(s, opponent(p)).filter(isUnit); }

/** Determine the goal cell for a unit's current order. Returns { goal, done } or null for "no route". */
function orderGoal(s, u, grid) {
  const o = u.order, reserved = reservedGoals(s, u);
  const range = s.cfg.units[u.kind].range;
  switch (o.type) {
    case 'move': {
      if (u.cell === o.dest) return { done: true };
      const occ = occupancy(s);
      if (isStandable(s, o.dest, occ, u.id) && !reserved.has(o.dest)) return { goal: o.dest };
      // Destination taken: nearest standable cell around it, then a little further out.
      const ring = neighbours(o.dest, s.map.width, s.map.height).concat(o.dest);
      let g = nearestReachable(s, u.cell, ring, { reserved, selfId: u.id, grid });
      if (!crowdRules(s)) return { goal: g };
      if (g < 0) g = nearestToCell(s, o.dest, u, reserved, grid, 3);
      // Already as close as the crowd allows: the order is done. Otherwise wait (the order is kept):
      // a full destination is not "no route" (FR-PF-05 makes a unit idle only when no route exists).
      if (g < 0) return manhattan(u.cell, o.dest, s.map.width) <= 3 ? { done: true } : { wait: true };
      if (g === u.cell) return { done: true };      // standing on the nearest free cell already: arrived
      return { goal: g };
    }
    case 'harvest': {
      if (s.map.terrain[o.node] !== T.RESOURCE || s.map.gold[o.node] <= 0) return { done: true };
      if (manhattan(u.cell, o.node, s.map.width) <= 1) return { goal: u.cell };
      const cand = [o.node, ...neighbours(o.node, s.map.width, s.map.height)];
      return { goal: nearestReachable(s, u.cell, cand, { reserved, selfId: u.id, grid }) };
    }
    case 'build': {
      if (manhattan(u.cell, o.site, s.map.width) === 1) return { goal: u.cell };
      const cand = neighbours(o.site, s.map.width, s.map.height);
      return { goal: nearestReachable(s, u.cell, cand, { reserved, selfId: u.id, grid }) };
    }
    case 'attack': {
      let t = entityById(s, o.targetId);
      if (!t || t.hp <= 0) {
        if (o.mode === 'units') {
          t = nearestEnemyUnit(s, u, grid);
          if (!t) return { done: true };
          o.targetId = t.id;
        } else return { done: true };
      }
      if (manhattan(u.cell, t.cell, s.map.width) <= range) return { goal: u.cell };
      const g = nearestReachable(s, u.cell, attackCells(s, t, range), { reserved, selfId: u.id, grid });
      if (g >= 0 || !crowdRules(s)) return { goal: g };
      // v2: all attack cells taken (by friends or foes): wait close to the target instead of dropping the order
      const near = nearestToCell(s, t.cell, u, reserved, grid, range + 3);
      return near >= 0 && near !== u.cell ? { goal: near } : { wait: true };
    }
    case 'defend': {
      const base = baseOf(s, u.owner);
      const threats = enemyUnits(s, u.owner).filter(e => manhattan(e.cell, base.cell, s.map.width) <= 3);
      if (threats.length) {
        threats.sort((a, b) => manhattan(a.cell, u.cell, s.map.width) - manhattan(b.cell, u.cell, s.map.width) || a.id - b.id);
        const t = threats[0];
        if (manhattan(u.cell, t.cell, s.map.width) <= range) return { goal: u.cell };
        return { goal: nearestReachable(s, u.cell, attackCells(s, t, range), { reserved, selfId: u.id, grid }) };
      }
      // Gather on the free cells nearest to the Base.
      if (manhattan(u.cell, base.cell, s.map.width) <= 3) return { goal: u.cell };
      return { goal: nearestToCell(s, base.cell, u, reserved, grid, 3) };
    }
    case 'retreat': {
      const base = baseOf(s, u.owner);
      if (manhattan(u.cell, base.cell, s.map.width) === 1) return { done: true };
      const adj = neighbours(base.cell, s.map.width, s.map.height);
      let g = nearestReachable(s, u.cell, adj, { reserved, selfId: u.id, grid });
      if (g < 0) g = nearestToCell(s, base.cell, u, reserved, grid, 4);
      return { goal: g };
    }
  }
  return { done: true };
}

/** Standable cell nearest to `center` (by route length from center) within maxDist, reachable by u. */
function nearestToCell(s, center, u, reserved, grid, maxDist) {
  const fromCenter = distanceField(grid, [center]);
  const fromUnit = distanceField(grid, [u.cell]);
  const occ = occupancy(s);
  let best = -1, bd = Infinity;
  for (let i = 0; i < fromCenter.length; i++) {
    const d = fromCenter[i];
    if (d <= 0 || d > maxDist || fromUnit[i] < 0 || reserved.has(i) || !isStandable(s, i, occ, u.id)) continue;
    if (d < bd || (d === bd && i < best)) { bd = d; best = i; }
  }
  return best;
}

export function nearestEnemyUnit(s, u, grid = pathGrid(s)) {
  const dist = distanceField(grid, [u.cell]);
  let best = null, bd = Infinity;
  for (const e of enemyUnits(s, u.owner)) {
    // distance to the closest attack cell (enemy cells themselves are not blocked for units)
    const d = dist[e.cell];
    if (d < 0) continue;
    if (d < bd || (d === bd && e.cell < best.cell)) { bd = d; best = e; }
  }
  return best;
}

/**
 * Re-validate and, when needed, re-plan a unit's route (FR-PF-05, SRS 9.4).
 * Returns 'ok' | 'replanned' | 'done' | 'no_route'.
 */
export function planUnit(s, u) {
  if (!u.order) { u.route = []; return 'done'; }
  const grid = pathGrid(s, { avoidUnits: u.waitCount > 0, ignoreId: u.id });
  const goalInfo = orderGoal(s, u, grid);
  if (goalInfo.done) { finishOrder(s, u); return 'done'; }
  if (goalInfo.wait) { u.route = []; return 'ok'; }
  const goal = goalInfo.goal;
  if (goal === u.cell) { u.route = []; u.routeVersion = s.map.version; return 'ok'; }
  const base = pathGrid(s);
  const stillValid = u.route.length > 0 && u.route[u.route.length - 1] === goal &&
    u.route.every(c => !base.isBlocked(c)) && u.waitCount === 0 && neighbours(u.cell, s.map.width, s.map.height).includes(u.route[0]);
  if (stillValid) { u.routeVersion = s.map.version; return 'ok'; }
  const hadRoute = u.route.length > 0;
  const r = routeTo(s, u, goal, grid);
  if (!r && crowdRules(s) && u.order.type === 'move' && u.waitCount >= 6) {
    // Blocked by other units for 6 phases with no way around them: go to the nearest free cell that can be
    // reached around the crowd, or stop here if that is where the unit already is (the order is not lost).
    const near = nearestToCell(s, u.order.dest, u, reservedGoals(s, u), grid, 5);
    const r3 = near >= 0 && near !== u.cell ? routeTo(s, u, near, grid) : null;
    if (!r3) { log(s, 'route', `${label(u)} stopped near its destination: the cells ahead are taken.`, u.owner); finishOrder(s, u); return 'done'; }
    u.order.dest = near; u.route = r3; u.routeVersion = s.map.version; u.replanned = true; u.waitCount = 0;
    return 'replanned';
  }
  if (!r) {
    // Retry without avoiding units before declaring no route.
    const r2 = goal >= 0 ? routeTo(s, u, goal, base) : null;
    if (!r2) {
      // A Worker whose node is reachable but has no free cell keeps its order and waits. If it became idle,
      // EXPAND would stay valid and Turtle would repeat it in every phase.
      if (u.order.type === 'harvest' && distanceField(base, [u.cell])[u.order.node] >= 0) { u.route = []; u.waitCount = 0; return 'ok'; }
      u.route = []; u.order = null; u.waitCount = 0;
      log(s, 'route', `${label(u)} has no route; it is now idle.`, u.owner);
      return 'no_route';
    }
    u.route = r2;           // the way is only through other units: keep counting the wait (see above)
  } else { u.route = r; u.waitCount = 0; }
  if (!crowdRules(s)) u.waitCount = 0;      // version 1 reset the wait after any re-plan
  u.routeVersion = s.map.version;
  u.replanned = hadRoute;
  return hadRoute ? 'replanned' : 'ok';
}

function finishOrder(s, u) {
  u.order = null; u.route = []; u.waitCount = 0;
}

export function label(e) {
  const n = { worker: 'Worker', soldier: 'Soldier', base: 'Base', barracks: 'Barracks', tower: 'Tower' }[e.kind];
  return `P${e.owner + 1} ${n} #${e.id}`;
}

// ---------------------------------------------------------------------------
// Phase sequence (SRS 4.2.1)
// ---------------------------------------------------------------------------

/** Steps 1-2: complete pending construction and training, re-validate routes, harvest. */
export function startPhase(s) {
  const p = s.active, pl = s.players[p];
  pl.commandsUsed = 0;
  s.phaseCount++;
  for (const e of own(s, p)) if (isUnit(e)) e.replanned = false;

  // 1a. Construction ordered in the owner's previous phase completes (FR-GC-10).
  for (const e of own(s, p)) {
    if (isStructure(e) && e.building) {
      e.building = false;
      pl.stats.structuresBuilt++;
      log(s, 'build', `${label(e)} completed.`, p);
    }
  }
  // 1b. Training completes: unit appears on a free adjacent cell (FR-GC-09, FR-GC-21, FR-GC-17).
  for (const e of own(s, p)) {
    if (!isStructure(e) || !e.training) continue;
    const occ = occupancy(s);
    let cell = neighbours(e.cell, s.map.width, s.map.height).filter(c => isFree(s, c, occ)).sort((a, b) => a - b)[0];
    if (cell === undefined) {
      // Web deviation W-03: when every adjacent cell is taken, use the nearest free cell within
      // route distance 2 of the structure; only if none exists is training delayed (FR-GC-17).
      const d = distanceField(pathGrid(s), [e.cell]);
      let bd = Infinity;
      for (let i = 0; i < d.length; i++) if (d[i] > 0 && d[i] <= 2 && isFree(s, i, occ) && (d[i] < bd || (d[i] === bd && i < cell))) { bd = d[i]; cell = i; }
    }
    if (cell === undefined) { log(s, 'delay', `${label(e)}: no free cell, training delayed.`, p); continue; }
    const u = spawn(s, e.training, p, cell);
    pl.stats.unitsTrained++;
    log(s, 'train', `${label(u)} trained.`, p);
    e.queue--;
    if (e.queue <= 0) e.training = null;   // one unit per owner phase, the rest stays queued
  }
  // Route re-validation at the start of the owner's phase (FR-PF-05).
  for (const u of own(s, p).filter(isUnit).sort((a, b) => a.id - b.id)) {
    if (!u.order) continue;
    const r = planUnit(s, u);
    if (r === 'replanned') log(s, 'route', `${label(u)} re-planned its route.`, p);
  }
  // 2. Harvest (FR-GC-08): Workers on or next to a node, at most 2 per node.
  harvest(s, p);
}

function harvest(s, p) {
  const pl = s.players[p], W = s.map.width, H = s.map.height;
  const perNode = new Map();
  let total = 0;
  for (const w of own(s, p, 'worker').sort((a, b) => a.id - b.id)) {
    const cand = [w.cell, ...neighbours(w.cell, W, H)].filter(c => s.map.terrain[c] === T.RESOURCE && s.map.gold[c] > 0).sort((a, b) => a - b);
    if (w.order?.type === 'harvest' && cand.includes(w.order.node)) { cand.splice(cand.indexOf(w.order.node), 1); cand.unshift(w.order.node); }
    const node = cand.find(c => (perNode.get(c) || 0) < s.cfg.map.maxHarvestersPerNode);
    if (node === undefined) continue;
    perNode.set(node, (perNode.get(node) || 0) + 1);
    const amount = Math.min(s.cfg.units.worker.harvest, s.map.gold[node]);
    s.map.gold[node] -= amount;
    total += amount;
    w.harvesting = node;
    if (s.map.gold[node] <= 0) {
      s.map.terrain[node] = T.OPEN; s.map.version++;
      log(s, 'resource', `Resource node at ${fmtCell(s, node)} is empty and becomes open terrain.`, -1);
    }
  }
  pl.gold += total;
  pl.lastIncome = total;
  pl.stats.goldHarvested += total;
}

export function fmtCell(s, i) { const [x, y] = s.map.xy(i); return `(${x},${y})`; }

// ---------------------------------------------------------------------------
// Commands (step 3): validated, Gold deducted on acceptance (FR-GC-16, FR-GC-24)
// ---------------------------------------------------------------------------

const reject = (reason, detail) => ({ ok: false, reason, detail });

/**
 * Human command. Shapes:
 *  { type:'move', unitIds:[...], dest }       { type:'attack', unitIds:[...], targetId }
 *  { type:'gather', unitIds:[...], node }     { type:'build', unitId, structure:'barracks'|'tower', site }
 *  { type:'train', structureId }
 */
export function issueCommand(s, p, cmd) {
  if (s.result) return reject(REASONS.NOT_YOUR_PHASE, 'The match has ended.');
  if (p !== s.active) return reject(REASONS.NOT_YOUR_PHASE, `It is Player ${s.active + 1}'s phase.`);
  if (commandsLeft(s, p) <= 0) return reject(REASONS.BUDGET_USED_UP, `All ${commandLimit(s, p)} commands for this phase are used.`);
  const res = validateAndApply(s, p, cmd);
  if (res.ok) {
    s.players[p].commandsUsed++;
    log(s, 'command', res.text, p);
  } else {
    log(s, 'reject', `Rejected ${cmd.type}: ${res.reason}${res.detail ? ' — ' + res.detail : ''}`, p);
  }
  return res;
}

function ownUnits(s, p, ids, kinds) {
  const list = ids.map(id => entityById(s, id)).filter(Boolean);
  if (!list.length || list.some(e => e.owner !== p || e.hp <= 0 || !isUnit(e) || (kinds && !kinds.includes(e.kind)))) return null;
  return list.sort((a, b) => a.id - b.id);
}

function validateAndApply(s, p, cmd) {
  const pl = s.players[p];
  const W = s.map.width, H = s.map.height;
  switch (cmd.type) {
    case 'move': {
      const units = ownUnits(s, p, cmd.unitIds);
      if (!units) return reject(REASONS.INVALID_TARGET, 'Select your own units.');
      if (!(cmd.dest >= 0 && cmd.dest < W * H) || s.map.terrain[cmd.dest] === T.OBSTACLE) return reject(REASONS.INVALID_TARGET, 'Destination is an obstacle.');
      const occ = occupancy(s);
      const t = entityAt(s, cmd.dest);
      if (t && isStructure(t)) return reject(REASONS.NO_FREE_CELL, 'Destination holds a structure.');
      // Group: distinct destinations nearest to the clicked cell.
      const grid = pathGrid(s);
      const around = distanceField(grid, [cmd.dest]);
      const cells = [];
      for (let i = 0; i < around.length; i++) if (around[i] >= 0 && isStandable(s, i, occ)) cells.push(i);
      cells.sort((a, b) => around[a] - around[b] || a - b);
      const plans = [];
      const used = new Set();
      for (const u of units) {
        const dest = u.cell === cmd.dest ? u.cell : cells.find(c => !used.has(c) && (c !== cmd.dest || !occ[c] || occ[c] === u.id) && (occ[c] === 0 || occ[c] === u.id));
        if (dest === undefined) return reject(REASONS.NO_FREE_CELL, 'Not enough free cells near the destination.');
        used.add(dest);
        const r = astar(grid, u.cell, dest);
        if (!r.found) return reject(REASONS.NO_ROUTE, `${label(u)} cannot reach the destination.`);
        plans.push([u, dest, r.path.slice(1)]);
      }
      for (const [u, dest, route] of plans) setOrder(s, u, { type: 'move', dest }, route);
      return { ok: true, text: `Move ${units.length} unit(s) to ${fmtCell(s, cmd.dest)}.` };
    }
    case 'attack': {
      const units = ownUnits(s, p, cmd.unitIds);
      if (!units) return reject(REASONS.INVALID_TARGET, 'Select your own units.');
      const t = entityById(s, cmd.targetId);
      if (!t || t.hp <= 0 || t.owner === p) return reject(REASONS.INVALID_TARGET, 'Choose an enemy unit or structure.');
      const plans = [];
      const reserved = new Set();
      const grid = pathGrid(s);
      for (const u of units) {
        const range = s.cfg.units[u.kind].range;
        let goal = manhattan(u.cell, t.cell, W) <= range ? u.cell
          : nearestReachable(s, u.cell, attackCells(s, t, range), { reserved, selfId: u.id, grid });
        // v2: when every cell next to the target is taken, the extra units wait close by and step in later
        if (goal < 0 && crowdRules(s)) goal = nearestToCell(s, t.cell, u, reserved, grid, range + 3);
        if (goal < 0) return reject(REASONS.NO_ROUTE, `${label(u)} cannot reach a cell next to the target.`);
        reserved.add(goal);
        const r = goal === u.cell ? { found: true, path: [u.cell] } : astar(grid, u.cell, goal);
        if (!r.found) return reject(REASONS.NO_ROUTE, `${label(u)} cannot reach the target.`);
        plans.push([u, r.path.slice(1)]);
      }
      const mode = t.kind === 'base' ? 'base' : 'manual';
      for (const [u, route] of plans) setOrder(s, u, { type: 'attack', targetId: t.id, mode }, route);
      return { ok: true, text: `${units.length} unit(s) attack ${label(t)}.` };
    }
    case 'gather': {
      const units = ownUnits(s, p, cmd.unitIds, ['worker']);
      if (!units) return reject(REASONS.INVALID_TARGET, 'Only Workers can gather.');
      if (s.map.terrain[cmd.node] !== T.RESOURCE || s.map.gold[cmd.node] <= 0) return reject(REASONS.INVALID_TARGET, 'Choose a resource node with Gold.');
      const assigned = own(s, p, 'worker').filter(w => w.order?.type === 'harvest' && w.order.node === cmd.node && !units.includes(w)).length;
      if (assigned + units.length > s.cfg.map.maxHarvestersPerNode) return reject(REASONS.LIMIT_REACHED, `At most ${s.cfg.map.maxHarvestersPerNode} Workers per node.`);
      const plans = [];
      const reserved = new Set();
      const grid = pathGrid(s);
      for (const u of units) {
        const goal = manhattan(u.cell, cmd.node, W) <= 1 ? u.cell
          : nearestReachable(s, u.cell, [cmd.node, ...neighbours(cmd.node, W, H)], { reserved, selfId: u.id, grid });
        if (goal < 0) return reject(REASONS.NO_ROUTE, `${label(u)} cannot reach the node.`);
        reserved.add(goal);
        const r = goal === u.cell ? { found: true, path: [u.cell] } : astar(grid, u.cell, goal);
        if (!r.found) return reject(REASONS.NO_ROUTE, `${label(u)} cannot reach the node.`);
        plans.push([u, r.path.slice(1)]);
      }
      for (const [u, route] of plans) setOrder(s, u, { type: 'harvest', node: cmd.node }, route);
      return { ok: true, text: `${units.length} Worker(s) gather at ${fmtCell(s, cmd.node)}.` };
    }
    case 'build': {
      const units = ownUnits(s, p, [cmd.unitId], ['worker']);
      if (!units) return reject(REASONS.INVALID_TARGET, 'Only Workers can build.');
      const kind = cmd.structure;
      const spec = s.cfg.structures[kind];
      if (!spec || kind === 'base') return reject(REASONS.INVALID_TARGET, 'Unknown structure.');
      const check = checkBuild(s, p, units[0], kind, cmd.site);
      if (!check.ok) return check;
      pl.gold -= spec.cost;
      setOrder(s, units[0], { type: 'build', structure: kind, site: cmd.site }, check.route);
      return { ok: true, text: `${label(units[0])} will build a ${kind} at ${fmtCell(s, cmd.site)} (-${spec.cost} Gold).` };
    }
    case 'train': {
      const st = entityById(s, cmd.structureId);
      return trainAt(s, p, st);
    }
  }
  return reject(REASONS.INVALID_TARGET, 'Unknown command.');
}

/** Shared validation for build orders (human and Action Executor). */
export function checkBuild(s, p, worker, kind, site) {
  const spec = s.cfg.structures[kind];
  const W = s.map.width, H = s.map.height;
  if (s.players[p].gold < spec.cost) return reject(REASONS.NOT_ENOUGH_GOLD, `${kind} costs ${spec.cost} Gold.`);
  if (countKind(s, p, kind) >= spec.limit) return reject(REASONS.LIMIT_REACHED, `At most ${spec.limit} ${kind}.`);
  if (!(site >= 0 && site < W * H) || !isFree(s, site)) return reject(REASONS.NO_FREE_CELL, 'The site must be a free open cell.');
  const pending = own(s, p, 'worker').some(w => w.order?.type === 'build' && w.order.site === site);
  if (pending) return reject(REASONS.NO_FREE_CELL, 'Another Worker is already building there.');
  if (!basesAreConnected(s, site)) return reject(REASONS.NO_ROUTE, 'A structure here would disconnect the Bases (FR-MP-08).');
  const grid = pathGrid(s);
  if (manhattan(worker.cell, site, W) === 1) return { ok: true, route: [] };
  const goal = nearestReachable(s, worker.cell, neighbours(site, W, H), { selfId: worker.id, grid, reserved: new Set([site]) });
  if (goal < 0) return reject(REASONS.NO_ROUTE, 'The Worker cannot reach the site.');
  const r = astar(grid, worker.cell, goal);
  if (!r.found) return reject(REASONS.NO_ROUTE, 'The Worker cannot reach the site.');
  return { ok: true, route: r.path.slice(1) };
}

export function trainAt(s, p, st) {
  if (!st || st.owner !== p || st.hp <= 0 || !isStructure(st)) return reject(REASONS.INVALID_TARGET, 'Select your own structure.');
  const kind = st.kind === 'base' ? 'worker' : st.kind === 'barracks' ? 'soldier' : null;
  if (!kind) return reject(REASONS.INVALID_TARGET, 'Towers cannot train units.');
  if (st.building) return reject(REASONS.INVALID_TARGET, 'The structure is still under construction.');
  const spec = s.cfg.units[kind];
  if (s.players[p].gold < spec.cost) return reject(REASONS.NOT_ENOUGH_GOLD, `A ${kind} costs ${spec.cost} Gold.`);
  if (countKind(s, p, kind) >= spec.limit) return reject(REASONS.LIMIT_REACHED, `At most ${spec.limit} ${kind}s.`);
  s.players[p].gold -= spec.cost;
  st.training = kind;
  st.queue++;
  return { ok: true, text: `${label(st)} trains a ${kind} (-${spec.cost} Gold), ${st.queue > 1 ? `${st.queue} in the queue` : 'ready next phase'}.` };
}

export function setOrder(s, u, order, route) {
  // Replacing a build order refunds its cost (deviation note: the SRS does not specify cancellation).
  if (u.order?.type === 'build' && order?.type !== 'build') refundBuild(s, u, 'order replaced');
  u.order = order;
  u.route = route || [];
  u.routeVersion = s.map.version;
  u.waitCount = 0;
}

function refundBuild(s, u, why) {
  const cost = s.cfg.structures[u.order.structure].cost;
  s.players[u.owner].gold += cost;
  log(s, 'build', `${label(u)}: ${u.order.structure} cancelled (${why}), ${cost} Gold refunded.`, u.owner);
}

// ---------------------------------------------------------------------------
// End of phase: steps 4-8
// ---------------------------------------------------------------------------

export function endPhase(s) {
  if (s.result) return;
  const p = s.active;
  processConstructionAndMovement(s, p);    // step 4
  resolveCombat(s, p);                     // step 5
  removeDestroyed(s);                      // step 6
  const enemyBase = baseOf(s, opponent(p));
  if (!enemyBase || enemyBase.hp <= 0) {
    s.result = { winner: p, reason: 'base_destroyed', turn: s.turn };
    log(s, 'result', `Player ${p + 1} destroyed the enemy Base and wins.`, p);
    return;
  }
  // step 7: pass control; step 8: increment turn after both players
  if (p === 1) {
    if (s.cfg.dynamicObstacles.enabled && s.turn % s.cfg.dynamicObstacles.everyNTurns === 0) applyMapChange(s);
    if (s.turn >= s.cfg.match.turnLimit) {
      const a = score(s, 0), b = score(s, 1);
      s.result = { winner: a > b ? 0 : b > a ? 1 : -1, reason: 'score', turn: s.turn, scores: [a, b] };
      log(s, 'result', s.result.winner < 0 ? `Turn limit reached: draw (${a.toFixed(1)} : ${b.toFixed(1)}).`
        : `Turn limit reached: Player ${s.result.winner + 1} wins on score (${a.toFixed(1)} : ${b.toFixed(1)}).`, -1);
      return;
    }
    s.turn++;
  }
  s.active = opponent(p);
  startPhase(s);
}

function processConstructionAndMovement(s, p) {
  const units = own(s, p).filter(isUnit).sort((a, b) => a.id - b.id);
  for (const u of units) {
    tryStartConstruction(s, u);
    if (!u.order || !u.route.length) continue;
    const move = s.cfg.units[u.kind].move;
    let steps = 0;
    while (steps < move && u.route.length) {
      const next = u.route[0];
      const occ = entityAt(s, next);
      if (s.map.terrain[next] === T.OBSTACLE || (occ && isStructure(occ))) { break; } // re-planned next phase
      if (occ && occ.owner === u.owner && isUnit(occ) && !occ.route.length && crowdRules(s) && stepAside(s, occ, u)) { /* an idle unit of the same player made room */ }
      else if (occ) { u.waitCount++; break; }                                         // FR-PF-06: lower ID moved first; wait
      u.cell = next; u.route.shift(); steps++;
      if (u.order?.type === 'attack') {
        const t = entityById(s, u.order.targetId);
        if (t && t.hp > 0 && manhattan(u.cell, t.cell, s.map.width) <= s.cfg.units[u.kind].range) { u.route = []; break; }
      }
    }
    if (steps > 0) u.waitCount = 0;
    tryStartConstruction(s, u);
    if (u.order?.type === 'move' && u.cell === u.order.dest) finishOrder(s, u);
    if (u.order?.type === 'retreat' && manhattan(u.cell, baseOf(s, p).cell, s.map.width) === 1) finishOrder(s, u);
  }
}

/**
 * A unit of the same player that is not travelling (idle, harvesting, defending) and stands on the mover's next cell steps to a free neighbouring cell that is
 * not on the mover's route (a Worker next to Gold prefers a cell next to Gold), so groups do not get stuck behind
 * their own idle units. Returns false when there is no such cell (then the mover waits).
 */
const crowdRules = s => (s.cfg.movement?.version ?? 1) >= 2;

function stepAside(s, idle, mover) {
  const W = s.map.width, H = s.map.height, occ = occupancy(s), onRoute = new Set([mover.cell, ...mover.route]);
  const nearGold = c => [c, ...neighbours(c, W, H)].some(n => s.map.terrain[n] === T.RESOURCE && s.map.gold[n] > 0);
  const wasNearGold = idle.kind === 'worker' && nearGold(idle.cell);
  const free = neighbours(idle.cell, W, H).filter(c => !onRoute.has(c) && isStandable(s, c, occ)).sort((a, b) => (wasNearGold ? nearGold(b) - nearGold(a) : 0) || a - b);
  if (!free.length) return false;
  idle.cell = free[0];
  return true;
}

function tryStartConstruction(s, u) {
  if (u.order?.type !== 'build') return;
  const o = u.order;
  if (manhattan(u.cell, o.site, s.map.width) !== 1) return;
  if (!isFree(s, o.site) || !basesAreConnected(s, o.site)) {
    refundBuild(s, u, 'site no longer valid');
    finishOrder(s, u);
    return;
  }
  const st = spawn(s, o.structure, u.owner, o.site, { building: true });
  log(s, 'build', `${label(u)} started a ${o.structure} at ${fmtCell(s, o.site)}; complete next phase.`, u.owner);
  finishOrder(s, u);
  return st;
}

const TARGET_RANK = { soldier: 0, worker: 1, base: 2, barracks: 2, tower: 2 };

/** Combat (FR-GC-11, FR-GC-22, FR-GC-30): attackers act only in their owner's phase. */
function resolveCombat(s, p) {
  const attackers = own(s, p).filter(e =>
    (isUnit(e) && e.order?.type !== 'retreat') || (e.kind === 'tower' && !e.building)).sort((a, b) => a.id - b.id);
  const enemyBaseId = s.baseIds[opponent(p)];
  s.lastCombat = [];
  for (const a of attackers) {
    if (a.hp <= 0) continue;
    const spec = s.cfg.units[a.kind] || s.cfg.structures[a.kind];
    const inRange = own(s, opponent(p)).filter(e => e.hp > 0 && manhattan(a.cell, e.cell, s.map.width) <= spec.range);
    if (!inRange.length) continue;
    const wantsBase = a.order?.type === 'attack' && a.order.mode === 'base';
    inRange.sort((x, y) => {
      if (wantsBase) { const bx = x.id === enemyBaseId ? 0 : 1, by = y.id === enemyBaseId ? 0 : 1; if (bx !== by) return bx - by; }
      return TARGET_RANK[x.kind] - TARGET_RANK[y.kind] || x.hp - y.hp || x.id - y.id;
    });
    const t = inRange[0];
    t.hp = Math.max(0, t.hp - spec.attack);
    s.lastCombat.push({ from: a.cell, to: t.cell, attacker: a.id, target: t.id, damage: spec.attack });
    if (t.hp === 0) { s.players[p].stats.kills++; log(s, 'combat', `${label(a)} destroyed ${label(t)}.`, p); }
  }
}

function removeDestroyed(s) {
  const dead = s.entities.filter(e => e.hp <= 0);
  if (!dead.length) return;
  for (const e of dead) {
    if (isStructure(e)) s.map.version++;
    if (e.kind === 'worker' && e.order?.type === 'build') { /* cost is lost with the Worker */ }
  }
  s.entities = s.entities.filter(e => e.hp > 0);
}

/** Dynamic obstacles (FR-MP-03..05, SRS 9.4). */
export function applyMapChange(s) {
  const cand = mapChangeCandidates(s.map, s.seed, s.turn, s.cfg.dynamicObstacles.maxToggles);
  const occ = occupancy(s);
  const cells = cand.filter(c => occ[c] === 0);                        // occupied cells are skipped
  const record = { turn: s.turn, candidates: cand, toggled: [], skipped: cand.filter(c => occ[c] !== 0), discarded: false };
  if (!cells.length) { s.mapChanges.push(record); return record; }
  const before = cells.map(c => s.map.terrain[c]);
  for (const c of cells) s.map.terrain[c] = s.map.terrain[c] === T.OBSTACLE ? T.OPEN : T.OBSTACLE;
  if (!basesAreConnected(s)) {
    cells.forEach((c, k) => { s.map.terrain[c] = before[k]; });
    record.discarded = true;
    log(s, 'map', `Map change discarded: it would disconnect the Bases.`, -1);
  } else {
    s.map.version++;
    record.toggled = cells;
    log(s, 'map', `Map change: ${cells.map(c => fmtCell(s, c) + (s.map.terrain[c] === T.OBSTACLE ? ' blocked' : ' opened')).join(', ')}.`, -1);
  }
  s.mapChanges.push(record);
  return record;
}

/** Clone a state deeply (used by tests and the AI inspector). */
export function cloneState(s) {
  const c = { ...s, map: s.map.clone() };
  c.entities = s.entities.map(e => ({ ...e, order: e.order ? { ...e.order } : null, route: e.route.slice() }));
  c.players = s.players.map(p => ({ ...p, memory: { ...p.memory }, stats: { ...p.stats } }));
  c.events = s.events.slice();
  c.mapChanges = s.mapChanges.slice();
  c.baseIds = s.baseIds.slice();
  return c;
}

export { GameMap, T, Rng, hashSeed };
