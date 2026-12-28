// M6 FeatureExtractor: 41-value observation (SRS 4.5.2, Table 8, FR-RL-02, FR-RL-14).

import { staticField } from './fields.js';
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

/** One plain sentence per feature: what it tells the agent (shown in the AI Lab tooltips). */
export const FEATURE_HELP = [
  "How much Gold you can spend now: can you afford a Worker (50), Soldier (80), Tower (120) or Barracks (150)?",
  "How much the enemy can spend: a rich enemy can build up quickly.",
  "Your Gold from the last harvest: high means your economy is running.",
  "The enemy's Gold from the last harvest: compare it with yours to see who is ahead in economy.",
  "Share of resource nodes that still have room for Workers: is there anywhere left to EXPAND to?",
  "Share of all Gold still in the nodes: low late in the match means the map is running dry.",
  "Your Workers: more Workers, more income (and more possible builders).",
  "Your Soldiers: your army size; ATTACK and DEFEND need at least one.",
  "Enemy Workers: an enemy with many Workers will out-earn you.",
  "Enemy Soldiers: the size of the threat.",
  "HP of your Soldiers: a damaged army is weaker than its count says.",
  "HP of the enemy Soldiers.",
  "Workers with nothing to do: they earn nothing; EXPAND puts them to work.",
  "Share of your Soldiers already attacking: 1 means the whole army is out.",
  "Your Barracks (under construction included): without one you cannot train Soldiers.",
  "Your Towers (under construction included): fixed defence near your Base.",
  "Enemy Barracks: the enemy can (or soon can) train Soldiers.",
  "Enemy Towers: attacking into them is costly.",
  "Your Base HP: 0 loses the match.",
  "Enemy Base HP: 0 wins the match.",
  "How far apart the Bases are by real route: short means attacks arrive fast.",
  "1 if a route between the Bases exists: without one, nobody can reach the other Base.",
  "Route length from your Base to the nearest enemy unit: small means danger is close.",
  "Route length from your nearest Soldier to the enemy Base: small means you can hit it soon.",
  "Enemy Soldiers within 5 route steps of your Base: a reason to DEFEND.",
  "How spread out your Soldiers are: a spread army arrives in pieces.",
  "Share of your Soldiers within 5 route steps of the enemy Base: is your attack already there?",
  "How far the match is: near 1 the turn limit decides by score.",
  "How soon the map changes: near 0 a route may close soon.",
  "Share of the map that is obstacles: more obstacles, longer routes.",
  "0 if you move first in each turn, 1 if you move second.",
  ...ACTIONS.map(a => `1 if ${a} is valid now (the mask). An invalid choice is executed as WAIT with a penalty.`),
];


export const NORMALISATION = [
  'Gold / 1,000', 'Gold / 1,000', 'income / 120 (12 Workers x 10 Gold)', 'income / 120 (12 Workers x 10 Gold)', 'count / 6 nodes', 'Gold / total initial node Gold',
  'count / 12', 'count / 12', 'count / 12', 'count / 12', 'Soldier HP / (12 x 40)', 'Soldier HP / (12 x 40)', 'count / 12', 'fraction',
  'count / 2', 'count / 3', 'count / 2', 'count / 3', 'HP / 300', 'HP / 300',
  'route length Base to Base / (W + H); default 1.0', '0 or 1; default 0', 'route length / (W + H); default 1.0', 'route length / (W + H); default 1.0',
  'Soldiers with route length <= 5 / 12', 'mean route length to the Soldier nearest the centroid / (W + H); default 0', 'fraction with route length <= 5; default 0',
  't / turn limit', 'turns / N', 'obstacles / cells',
  '0 = first mover, 1 = second mover', ...ACTIONS.map(() => '0 or 1'),
];

const clip = v => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

function armyHp(s, p) { return own(s, p, 'soldier').reduce((a, e) => a + e.hp, 0); }

/** Free 4-neighbours of a cell in the STATIC grid (LLD: Ap, Aq; P-05). */
function freeNb(grid, cell, W, H) { return cell == null ? [] : neighbours(cell, W, H).filter(c => !grid.isBlocked(c)); }

/** rl(starts, goals) with a field already built from the goals: min over reachable starts, Infinity if none (P-06). */
function rlFrom(field, starts) {
  let best = Infinity;
  if (field) for (const c of starts) if (field[c] >= 0 && field[c] < best) best = field[c];
  return best;
}

/** Structures on the map, under construction included (features 14-17). */
const onMap = (s, p, kind) => own(s, p, kind).length;

export function extractFeatures(s, p) {
  const cfg = s.cfg, q = opponent(p);
  const W = s.map.width, H = s.map.height, L = W + H;
  const G = cfg.observation.goldDivisor;
  const uMax = cfg.units.worker.limit;
  const incomeMax = cfg.units.worker.limit * cfg.units.worker.harvest;           // SDD A6: income / 120
  const maxArmy = cfg.units.soldier.limit * cfg.units.soldier.hp;               // SDD A6: Soldiers, 12 x 40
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
  const soldiers = own(s, p, 'soldier').sort((a, b) => a.id - b.id);
  const enemySoldiers = own(s, q, 'soldier');
  const attackMode = soldiers.filter(u => u.order?.type === 'attack').length;
  // Spatial features 20-26 (LLD 5.4): STATIC route lengths to the free cells next to each Base.
  const Ap = freeNb(grid, ownBase?.cell, W, H), Aq = freeNb(grid, enemyBase?.cell, W, H);
  const fieldAp = Ap.length ? staticField(s, Ap) : null;
  const fieldAq = Aq.length ? staticField(s, Aq) : null;
  const d = rlFrom(fieldAq, Ap);                                                    // f20, f21: one call
  const nearestEnemy = rlFrom(fieldAp, own(s, q).filter(isUnit).map(e => e.cell));  // f22
  const nearestSoldier = rlFrom(fieldAq, soldiers.map(u => u.cell));                // f23
  const NEAR = cfg.observation.nearRadius;
  const enemyNear = enemySoldiers.filter(u => rlFrom(fieldAp, [u.cell]) <= NEAR).length;   // f24
  let spread = 0;                                                                   // f25 [P-04]
  if (soldiers.length >= 2) {
    const xs = soldiers.map(u => s.map.xy(u.cell));
    const cx = xs.reduce((a, v) => a + v[0], 0) / xs.length, cy = xs.reduce((a, v) => a + v[1], 0) / xs.length;
    let k = soldiers[0], kd = Infinity;
    soldiers.forEach((u, i) => {
      const md = Math.abs(xs[i][0] - cx) + Math.abs(xs[i][1] - cy);
      if (md < kd || (md === kd && u.cell < k.cell)) { kd = md; k = u; }
    });
    const fk = staticField(s, [k.cell]);
    spread = soldiers.reduce((a, u) => a + Math.min(rlFrom(fk, [u.cell]), L), 0) / soldiers.length;
  }
  const nearEnemyBase = soldiers.length ? soldiers.filter(u => rlFrom(fieldAq, [u.cell]) <= NEAR).length / soldiers.length : 0;  // f26
  const N = cfg.dynamicObstacles.everyNTurns;
  const untilChange = cfg.dynamicObstacles.enabled ? (N - (s.turn % N)) % N : N;

  const v = [
    s.players[p].gold / G, s.players[q].gold / G, s.players[p].lastIncome / incomeMax, s.players[q].lastIncome / incomeMax,
    freeNodes / cfg.map.resourceNodes, goldLeft / totalNodeGold,
    own(s, p, 'worker').length / uMax, soldiers.length / uMax, own(s, q, 'worker').length / uMax, enemySoldiers.length / uMax,
    armyHp(s, p) / maxArmy, armyHp(s, q) / maxArmy,
    own(s, p, 'worker').filter(isIdleWorker).length / uMax,
    soldiers.length ? attackMode / soldiers.length : 0,
    onMap(s, p, 'barracks') / cfg.structures.barracks.limit, onMap(s, p, 'tower') / cfg.structures.tower.limit,
    onMap(s, q, 'barracks') / cfg.structures.barracks.limit, onMap(s, q, 'tower') / cfg.structures.tower.limit,
    (ownBase ? ownBase.hp : 0) / cfg.structures.base.hp, (enemyBase ? enemyBase.hp : 0) / cfg.structures.base.hp,
    Number.isFinite(d) ? d / L : 1, Number.isFinite(d) ? 1 : 0,
    Number.isFinite(nearestEnemy) ? nearestEnemy / L : 1,
    Number.isFinite(nearestSoldier) ? nearestSoldier / L : 1,
    enemyNear / uMax, spread / L, nearEnemyBase,
    s.turn / cfg.match.turnLimit, untilChange / N, obstacles / (W * H),
    p,
    ...actionMask(s, p),
  ].map(clip);
  return v;
}
