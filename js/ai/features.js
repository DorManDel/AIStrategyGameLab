// M6 FeatureExtractor: 41-value observation (SRS 4.5.2, Table 8, FR-RL-02, FR-RL-14).

import { own, baseOf, opponent, isUnit, isIdleWorker, pathGrid, countKind } from '../core/game.js';
import { distanceField, neighbours, manhattan } from '../pathfinding/astar.js';
import { T } from '../core/map.js';
import { actionMask, ACTIONS } from './actions.js';

export const FEATURE_GROUPS = [
  { name: 'Economy', color: 'gold', features: ['own Gold', 'enemy Gold', 'own income per turn', 'enemy income per turn', 'free resource nodes', 'Gold left in nodes'] },
  { name: 'Forces', color: 'blue', features: ['own Workers', 'own Soldiers', 'enemy Workers', 'enemy Soldiers', 'own army HP', 'enemy army HP', 'idle Workers', 'Soldiers in attack mode'] },
  { name: 'Structures', color: 'red', features: ['own Barracks', 'own Towers', 'enemy Barracks', 'enemy Towers', 'own Base HP', 'enemy Base HP'] },
  { name: 'Spatial', color: 'purple', features: ['path length between Bases', 'route exists', 'nearest enemy unit to own Base', 'nearest own Soldier to enemy Base', 'enemy Soldiers near own Base', 'spread of own Soldiers', 'own Soldiers near enemy Base'] },
  { name: 'Time and map', color: 'green', features: ['turn progress', 'turns until map change', 'obstacle density'] },
  { name: 'Context', color: 'gray', features: ['side flag', ...ACTIONS.map(a => `mask: ${a}`)] },
];

export const FEATURE_NAMES = FEATURE_GROUPS.flatMap(g => g.features);

export const NORMALISATION = [
  'Gold / 1,000', 'Gold / 1,000', 'Gold per turn / 1,000', 'Gold per turn / 1,000', 'count / 6 nodes', 'Gold / total initial node Gold',
  'count / 12', 'count / 12', 'count / 12', 'count / 12', 'HP / max army HP', 'HP / max army HP', 'count / 12', 'fraction',
  'count / 2', 'count / 3', 'count / 2', 'count / 3', 'HP / 300', 'HP / 300',
  'route length / (W + H); default 1.0', '0 or 1; default 0', 'route length / (W + H); default 1.0', 'route length / (W + H); default 1.0',
  'count / 12', 'mean distance / (W + H); default 0', 'fraction; default 0',
  't / turn limit', 'turns / N', 'obstacles / cells',
  '0 = first mover, 1 = second mover', ...ACTIONS.map(() => '0 or 1'),
];

const clip = v => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

function armyHp(s, p) { return own(s, p).filter(isUnit).reduce((a, e) => a + e.hp, 0); }

/** Route length from the cells around `fromCell` to `targetCell` using a distance field from the target. */
function routeLen(dist, cell) { return dist && dist[cell] > 0 ? dist[cell] : -1; }

export function extractFeatures(s, p) {
  const cfg = s.cfg, q = opponent(p);
  const W = s.map.width, H = s.map.height, WH = W + H;
  const G = cfg.observation.goldDivisor;
  const uMax = cfg.units.worker.limit;
  const maxArmy = cfg.units.worker.limit * cfg.units.worker.hp + cfg.units.soldier.limit * cfg.units.soldier.hp;
  const grid = pathGrid(s);
  const ownBase = baseOf(s, p), enemyBase = baseOf(s, q);

  let freeNodes = 0, goldLeft = 0, obstacles = 0;
  const totalNodeGold = cfg.map.resourceNodes * cfg.map.goldPerNode;
  const harvesters = new Map();
  for (const w of own(s, 0, 'worker').concat(own(s, 1, 'worker'))) if (w.order?.type === 'harvest') harvesters.set(w.order.node, (harvesters.get(w.order.node) || 0) + 1);
  for (let i = 0; i < s.map.terrain.length; i++) {
    if (s.map.terrain[i] === T.RESOURCE && s.map.gold[i] > 0) { goldLeft += s.map.gold[i]; if ((harvesters.get(i) || 0) < cfg.map.maxHarvestersPerNode) freeNodes++; }
    if (s.map.terrain[i] === T.OBSTACLE) obstacles++;
  }

  const soldiers = own(s, p, 'soldier');
  const enemySoldiers = own(s, q, 'soldier');
  const attackMode = soldiers.filter(u => u.order?.type === 'attack').length;

  const fromOwnBase = ownBase ? distanceField(grid, [ownBase.cell]) : null;
  const fromEnemyBase = enemyBase ? distanceField(grid, [enemyBase.cell]) : null;
  // Path between Bases: route length between base-adjacent cells (+2 for stepping into each base).
  let basePath = -1;
  if (ownBase && enemyBase) {
    let best = Infinity;
    for (const c of neighbours(enemyBase.cell, W, H)) if (fromOwnBase[c] > 0) best = Math.min(best, fromOwnBase[c] + 1);
    basePath = Number.isFinite(best) ? best : -1;
  }

  const nearestEnemy = own(s, q).filter(isUnit).map(e => routeLen(fromOwnBase, e.cell)).filter(d => d > 0);
  const nearestSoldier = soldiers.map(e => routeLen(fromEnemyBase, e.cell)).filter(d => d > 0);
  const R = cfg.observation.nearRadius;
  const enemyNear = enemySoldiers.filter(e => ownBase && manhattan(e.cell, ownBase.cell, W) <= R).length;
  let spread = 0;
  if (soldiers.length) {
    const xs = soldiers.map(u => s.map.xy(u.cell));
    const mx = xs.reduce((a, v) => a + v[0], 0) / xs.length, my = xs.reduce((a, v) => a + v[1], 0) / xs.length;
    spread = xs.reduce((a, [x, y]) => a + Math.abs(x - mx) + Math.abs(y - my), 0) / xs.length;
  }
  const nearEnemyBase = soldiers.length && enemyBase ? soldiers.filter(u => manhattan(u.cell, enemyBase.cell, W) <= R).length / soldiers.length : 0;
  const N = cfg.dynamicObstacles.everyNTurns;
  const untilChange = cfg.dynamicObstacles.enabled ? (N - (s.turn % N)) % N : N;

  const v = [
    s.players[p].gold / G, s.players[q].gold / G, s.players[p].lastIncome / G, s.players[q].lastIncome / G,
    freeNodes / cfg.map.resourceNodes, goldLeft / totalNodeGold,
    own(s, p, 'worker').length / uMax, soldiers.length / uMax, own(s, q, 'worker').length / uMax, enemySoldiers.length / uMax,
    armyHp(s, p) / maxArmy, armyHp(s, q) / maxArmy,
    own(s, p, 'worker').filter(isIdleWorker).length / uMax,
    soldiers.length ? attackMode / soldiers.length : 0,
    countKind(s, p, 'barracks') / cfg.structures.barracks.limit, countKind(s, p, 'tower') / cfg.structures.tower.limit,
    countKind(s, q, 'barracks') / cfg.structures.barracks.limit, countKind(s, q, 'tower') / cfg.structures.tower.limit,
    (ownBase ? ownBase.hp : 0) / cfg.structures.base.hp, (enemyBase ? enemyBase.hp : 0) / cfg.structures.base.hp,
    basePath > 0 ? basePath / WH : 1, basePath > 0 ? 1 : 0,
    nearestEnemy.length ? Math.min(...nearestEnemy) / WH : 1,
    nearestSoldier.length ? Math.min(...nearestSoldier) / WH : 1,
    enemyNear / uMax, spread / WH, nearEnemyBase,
    s.turn / cfg.match.turnLimit, untilChange / N, obstacles / (W * H),
    p,
    ...actionMask(s, p),
  ].map(clip);
  return v;
}
