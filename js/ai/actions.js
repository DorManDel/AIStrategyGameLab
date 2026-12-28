// M6 ActionCatalog + ActionExecutor: 10 strategic actions (SRS 4.5.3, Table 9, FR-RL-03..05).

import { staticField } from './fields.js';
import { ACTIONS, A } from '../config.js';
import {
  own, baseOf, opponent, isUnit, isIdleWorker, countKind, pathGrid, occupancy, isFree,
  checkBuild, trainAt, setOrder, planUnit, nearestEnemyUnit, basesAreConnected, entityById, log, label,
} from '../core/game.js';
import { distanceField, astar, neighbours, manhattan } from '../pathfinding/astar.js';
import { T } from '../core/map.js';

export { ACTIONS, A };

export const ACTION_INFO = [
  { name: 'WAIT', effect: 'End the phase without a new order; existing routes continue.', valid: 'always valid', why: 'Saving Gold for something bigger, or letting orders that are already running finish.' },
  { name: 'TRAIN_WORKER', effect: 'Base trains one Worker.', valid: 'Gold ≥ cost; Worker limit (12) not reached', why: 'More Workers mean more income later.' },
  { name: 'TRAIN_SOLDIER', effect: 'A Barracks trains one Soldier.', valid: 'Barracks exists; Gold ≥ cost; Soldier limit (12) not reached', why: 'Soldiers are needed to attack and to defend.' },
  { name: 'BUILD_BARRACKS', effect: 'A Worker (idle first, else one harvesting at its node; never one still walking) builds a Barracks at the free cell nearest the Base.', valid: 'Gold ≥ cost; such a Worker; limit not reached; a site that keeps the Bases connected and is not already taken by a Build order', why: 'Without a Barracks there are no Soldiers.' },
  { name: 'BUILD_TOWER', effect: 'A Worker (idle first, else one harvesting at its node; never one still walking) builds a Tower on the approach to the Base.', valid: 'Gold ≥ cost; such a Worker; limit not reached; a free site that keeps the Bases connected', why: 'A Tower defends without needing orders.' },
  { name: 'EXPAND', effect: 'Idle Workers go to the nearest resource node with fewer than 2 Workers and harvest.', valid: 'such a reachable node exists', why: 'Idle Workers earn nothing; this puts them to work.' },
  { name: 'ATTACK_UNITS', effect: 'Soldiers move to and attack the nearest enemy unit.', valid: 'at least 1 Soldier; target reachable', why: 'Thin out the enemy army before it grows.' },
  { name: 'ATTACK_BASE', effect: 'Soldiers move to and attack the enemy Base.', valid: 'at least 1 Soldier; route exists', why: 'Destroying the enemy Base wins at once.' },
  { name: 'DEFEND', effect: 'Soldiers gather near the own Base and attack enemies within 3 cells.', valid: 'at least 1 Soldier', why: 'Enemy Soldiers are coming to your Base.' },
  { name: 'RETREAT', effect: 'All Soldiers return to the Base and stop attacking.', valid: 'at least 1 Soldier', why: 'Save a losing army so it can fight again.' },
];

// ---------------------------------------------------------------------------
// Target selection (executor rules, SRS 4.5.3)
// ---------------------------------------------------------------------------

/** Barracks: the free cell nearest to the Base that keeps the Bases connected and is reachable. */
export function barracksSite(s, p) {
  const base = baseOf(s, p);
  return siteByDistance(s, p, staticField(s, [base.cell]));
}

/** Tower: free cell nearest to the route of the closest enemy unit; else nearest own Base on the way to the enemy Base. */
export function towerSite(s, p) {
  const base = baseOf(s, p), enemyBase = baseOf(s, opponent(p));
  const grid = pathGrid(s);
  const fromBase = staticField(s, [base.cell]);
  const enemies = own(s, opponent(p)).filter(isUnit);
  let route = null;
  if (enemies.length) {
    enemies.sort((a, b) => (fromBase[a.cell] < 0 ? 1e9 : fromBase[a.cell]) - (fromBase[b.cell] < 0 ? 1e9 : fromBase[b.cell]) || a.id - b.id);
    const e = enemies[0];
    const goal = neighbours(base.cell, s.map.width, s.map.height).filter(c => !grid.isBlocked(c))
      .sort((a, b) => manhattan(a, e.cell, s.map.width) - manhattan(b, e.cell, s.map.width) || a - b)[0];
    if (goal !== undefined) { const r = astar(grid, e.cell, goal); if (r.found) route = r.path; }
  }
  if (!route) {
    // Fallback: own Base towards the enemy Base.
    const start = neighbours(base.cell, s.map.width, s.map.height).find(c => !grid.isBlocked(c));
    const goal = neighbours(enemyBase.cell, s.map.width, s.map.height).find(c => !grid.isBlocked(c));
    if (start !== undefined && goal !== undefined) { const r = astar(grid, start, goal); if (r.found) route = r.path; }
    if (!route) return -1;
    // "nearest to the own Base on the way": rank by distance to own Base among cells next to the route.
    const near = new Set();
    for (const c of route) for (const nb of [c, ...neighbours(c, s.map.width, s.map.height)]) near.add(nb);
    const rank = new Int32Array(fromBase.length).fill(-1);
    for (const c of near) if (fromBase[c] > 1) rank[c] = fromBase[c];
    return siteByDistance(s, p, rank);
  }
  // Distance of each cell to the enemy route (Manhattan), cells on the route itself excluded.
  const onRoute = new Set(route);
  const rank = new Int32Array(fromBase.length).fill(-1);
  for (let i = 0; i < rank.length; i++) {
    if (onRoute.has(i) || fromBase[i] < 0) continue;
    let d = Infinity;
    for (const c of route) d = Math.min(d, manhattan(i, c, s.map.width));
    rank[i] = d * 1000 + fromBase[i];       // nearest to the route, then nearest to own Base
  }
  return siteByDistance(s, p, rank);
}

/** Cells that a Build order already holds (C-05: can_build is False there). */
function pendingSites(s) {
  const out = new Set();
  for (const w of s.entities) if (w.kind === 'worker' && w.hp > 0 && w.order?.type === 'build') out.add(w.order.site);
  return out;
}

/**
 * Nearest valid site by `rank`, ties by cell index (A5, P-11). Every free cell is a candidate (no cap).
 * One distance field from the whole builder group answers "a builder reaches a cell next to c" for all
 * cells (LLD _reaches: STATIC distances are symmetric).
 */
function siteByDistance(s, p, rank) {
  const occ = occupancy(s);
  const pending = pendingSites(s);
  const workers = builders(s, p);
  if (!workers.length) return -1;
  const reach = staticField(s, workers.map(w => w.cell));
  const W = s.map.width, H = s.map.height;
  const order = [];
  for (let i = 0; i < rank.length; i++) if (rank[i] > 0 && isFree(s, i, occ) && !pending.has(i)) order.push(i);
  order.sort((a, b) => rank[a] - rank[b] || a - b);
  for (const c of order) {
    if (!neighbours(c, W, H).some(n => reach[n] >= 0)) continue;
    if (basesAreConnected(s, c)) return c;
  }
  return -1;
}

/** Harvesting: a Harvest order and standing on or next to its node (C-01 `harvesting`). */
export function isHarvesting(s, w) {
  return w.order?.type === 'harvest' && manhattan(w.cell, w.order.node, s.map.width) <= 1;
}

/** Builders (A5): the idle Workers or, if none is idle, the harvesting ones. A Worker still walking
 *  to its node is neither, so it never builds (P-07). */
function builders(s, p) {
  const all = own(s, p, 'worker'), idle = all.filter(isIdleWorker);
  return idle.length ? idle : all.filter(w => isHarvesting(s, w));
}

/** Builder nearest to a site by route length, ties by lowest ID. */
function workerFor(s, p, site) {
  const dist = staticField(s, [site]);
  const ws = builders(s, p).filter(w => dist[w.cell] > 0);
  ws.sort((a, b) => dist[a.cell] - dist[b.cell] || a.id - b.id);
  return ws[0] || null;
}

function expandPlan(s, p) {
  const idle = own(s, p, 'worker').filter(isIdleWorker).sort((a, b) => a.id - b.id);
  if (!idle.length) return [];
  const grid = pathGrid(s);
  const W = s.map.width;
  const counts = new Map();
  for (const w of own(s, p, 'worker')) if (w.order?.type === 'harvest') counts.set(w.order.node, (counts.get(w.order.node) || 0) + 1);
  const nodes = [];
  for (let i = 0; i < s.map.terrain.length; i++) if (s.map.terrain[i] === T.RESOURCE && s.map.gold[i] > 0) nodes.push(i);
  const plan = [];
  for (const w of idle) {
    const dist = staticField(s, [w.cell]);
    let best = -1, bd = Infinity;
    for (const n of nodes) {
      if ((counts.get(n) || 0) >= s.cfg.map.maxHarvestersPerNode) continue;
      // route length to the node itself (resource cells are passable)
      const d = manhattan(w.cell, n, W) <= 1 ? 0 : dist[n];
      if (d < 0) continue;
      if (d < bd || (d === bd && n < best)) { bd = d; best = n; }
    }
    if (best < 0) continue;
    counts.set(best, (counts.get(best) || 0) + 1);
    plan.push([w, best]);
  }
  return plan;
}

// ---------------------------------------------------------------------------
// Validity mask (Table 9 "Valid when")
// ---------------------------------------------------------------------------

export function actionMask(s, p) {
  const pl = s.players[p];
  const cfg = s.cfg;
  const soldiers = own(s, p, 'soldier');
  const builder = builders(s, p).length > 0;
  const base = baseOf(s, p);
  const barracks = own(s, p, 'barracks').filter(b => !b.building);
  const m = new Array(10).fill(0);
  m[A.WAIT] = 1;
  if (s.result || !base || !baseOf(s, opponent(p))) return m;
  m[A.TRAIN_WORKER] = +(pl.gold >= cfg.units.worker.cost && countKind(s, p, 'worker') < cfg.units.worker.limit);
  m[A.TRAIN_SOLDIER] = +(barracks.length > 0 && pl.gold >= cfg.units.soldier.cost && countKind(s, p, 'soldier') < cfg.units.soldier.limit);
  m[A.BUILD_BARRACKS] = +(pl.gold >= cfg.structures.barracks.cost && builder && countKind(s, p, 'barracks') < cfg.structures.barracks.limit && barracksSite(s, p) >= 0);
  m[A.BUILD_TOWER] = +(pl.gold >= cfg.structures.tower.cost && builder && countKind(s, p, 'tower') < cfg.structures.tower.limit && towerSite(s, p) >= 0);
  m[A.EXPAND] = +(expandPlan(s, p).length > 0);
  const grid = pathGrid(s);
  m[A.ATTACK_UNITS] = +(soldiers.length > 0 && soldiers.some(u => nearestEnemyUnit(s, u, grid)));
  const enemyBase = baseOf(s, opponent(p));
  const dist = enemyBase ? staticField(s, [enemyBase.cell]) : null;
  m[A.ATTACK_BASE] = +(soldiers.length > 0 && !!dist && soldiers.some(u => dist[u.cell] > 0));
  m[A.DEFEND] = +(soldiers.length > 0);
  m[A.RETREAT] = +(soldiers.length > 0);
  return m;
}

// ---------------------------------------------------------------------------
// Executor
// ---------------------------------------------------------------------------

/**
 * Apply one strategic action for the active player. Counts as one command (FR-GC-26).
 * mode 'training': an invalid action is executed as WAIT and flagged (FR-RL-05).
 * mode 'deploy': callers must pick from the mask; an invalid action is still executed as WAIT and flagged.
 * Returns { action, executed, invalid, text }.
 */
export function applyStrategicAction(s, action, mode = 'deploy') {
  const p = s.active;
  const mask = actionMask(s, p);
  const invalid = !mask[action];
  const executed = invalid ? A.WAIT : action;
  s.players[p].commandsUsed++;
  let text = '';
  switch (executed) {
    case A.WAIT: text = 'WAIT'; break;
    case A.TRAIN_WORKER: text = trainAt(s, p, baseOf(s, p)).text; break;
    case A.TRAIN_SOLDIER: {
      const b = own(s, p, 'barracks').filter(x => !x.building).sort((x, y) => x.id - y.id)[0];
      text = trainAt(s, p, b).text; break;
    }
    case A.BUILD_BARRACKS:
    case A.BUILD_TOWER: {
      const kind = executed === A.BUILD_BARRACKS ? 'barracks' : 'tower';
      const site = kind === 'barracks' ? barracksSite(s, p) : towerSite(s, p);
      const w = workerFor(s, p, site);
      const res = w ? checkBuild(s, p, w, kind, site) : { ok: false };
      if (res.ok) {
        s.players[p].gold -= s.cfg.structures[kind].cost;
        setOrder(s, w, { type: 'build', structure: kind, site }, res.route);
        text = `${label(w)} builds a ${kind}`;
      } else text = `${ACTIONS[executed]} could not be executed`;
      break;
    }
    case A.EXPAND: {
      const plan = expandPlan(s, p);
      for (const [w, node] of plan) { setOrder(s, w, { type: 'harvest', node }, []); planUnit(s, w); }
      text = `${plan.length} Worker(s) expand`;
      break;
    }
    case A.ATTACK_UNITS:
    case A.ATTACK_BASE:
    case A.DEFEND:
    case A.RETREAT: {
      const soldiers = own(s, p, 'soldier').sort((a, b) => a.id - b.id);
      const enemyBase = baseOf(s, opponent(p));
      for (const u of soldiers) {
        let order;
        if (executed === A.ATTACK_UNITS) {
          const t = nearestEnemyUnit(s, u);
          order = t ? { type: 'attack', targetId: t.id, mode: 'units' } : null;
        } else if (executed === A.ATTACK_BASE) order = { type: 'attack', targetId: enemyBase.id, mode: 'base' };
        else if (executed === A.DEFEND) order = { type: 'defend' };
        else order = { type: 'retreat' };
        setOrder(s, u, order, []);
        if (order) planUnit(s, u);
      }
      text = `${ACTIONS[executed]} with ${soldiers.length} Soldier(s)`;
      break;
    }
  }
  const tail = text && text !== 'WAIT' ? ' — ' + text.replace(/\.$/, '') : '';
  log(s, 'ai', `${invalid ? `Invalid ${ACTIONS[action]} executed as WAIT` : ACTIONS[executed]}${tail}.`, p);
  return { action, executed, invalid, text, mask };
}

export { entityById };
