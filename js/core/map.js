// Map generation and dynamic obstacles (FR-MP-01..06, SRS 4.2 Table 7, Section 9.4).

import { Rng, hashSeed } from './rng.js';
import { neighbours } from '../pathfinding/astar.js';

export const T = Object.freeze({ OPEN: 0, OBSTACLE: 1, RESOURCE: 2 });

export class GameMap {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.terrain = new Uint8Array(width * height);
    this.gold = new Int32Array(width * height);
    this.version = 0;               // FR-MP-05
  }
  idx(x, y) { return y * this.width + x; }
  xy(i) { return [i % this.width, Math.floor(i / this.width)]; }
  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  mirror(i) { return this.width * this.height - 1 - i; }   // 180-degree point symmetry
  clone() {
    const m = new GameMap(this.width, this.height);
    m.terrain.set(this.terrain); m.gold.set(this.gold); m.version = this.version;
    return m;
  }
  toJSON() {
    return { w: this.width, h: this.height, v: this.version, t: Array.from(this.terrain), g: Array.from(this.gold) };
  }
  obstacleCount() { let c = 0; for (const t of this.terrain) if (t === T.OBSTACLE) c++; return c; }
}

/**
 * Generate a symmetric map from a seed. Bases sit in opposite corners, 2 resource nodes
 * near each Base and 2 in the centre (Table 7). Obstacles are placed in mirrored pairs.
 * Returns { map, bases: [i1, i2], workers: [[...], [...]], seedUsed } or throws after the attempt limit.
 */
export function generateMap(cfg, seed) {
  const { width: W, height: H } = cfg.map;
  for (let attempt = 0; attempt < cfg.map.generationAttempts; attempt++) {
    const r = new Rng(hashSeed('map', seed, attempt));
    const m = new GameMap(W, H);
    const inset = W >= 12 ? 2 : 1;
    const b1 = m.idx(inset, inset);
    const b2 = m.mirror(b1);

    // Resource nodes: two near Base 1 (mirrored for Base 2), two in the centre.
    // Near nodes touch the starting Worker cells so the opening economy works (Table 7: "2 near each Base").
    const near = [
      [inset + 2, inset + r.int(2)],
      [inset + r.int(2), inset + 2],
    ];
    const cx = Math.floor(W / 2) - 1, cy = Math.floor(H / 2) - 1 - r.int(2);
    const nodes = [];
    for (const [x, y] of near) nodes.push(m.idx(Math.min(x, W - 1), Math.min(y, H - 1)));
    nodes.push(m.idx(cx, cy));
    const all = [];
    for (const n of nodes) { all.push(n); all.push(m.mirror(n)); }
    const nodeSet = new Set(all);
    if (nodeSet.size !== cfg.map.resourceNodes) continue;
    for (const n of nodeSet) { m.terrain[n] = T.RESOURCE; m.gold[n] = cfg.map.goldPerNode; }

    // Protected cells: bases, their neighbourhood (radius 2) and resource node neighbours.
    const protectedCells = new Set();
    for (const b of [b1, b2]) {
      const [bx, by] = m.xy(b);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) <= 3 && m.inBounds(bx + dx, by + dy)) protectedCells.add(m.idx(bx + dx, by + dy));
      }
    }
    for (const n of nodeSet) { protectedCells.add(n); for (const nb of neighbours(n, W, H)) protectedCells.add(nb); }

    // Obstacles as short symmetric wall segments.
    const target = Math.round(W * H * cfg.map.obstacleDensity / 2);
    let placed = 0, guard = 0;
    while (placed < target && guard++ < 500) {
      const len = 1 + r.int(3), horizontal = r.next() < 0.5;
      let x = r.int(W), y = r.int(H);
      for (let k = 0; k < len && placed < target; k++) {
        if (!m.inBounds(x, y)) break;
        const i = m.idx(x, y), j = m.mirror(i);
        if (!protectedCells.has(i) && !protectedCells.has(j) && m.terrain[i] === T.OPEN && i !== j) {
          m.terrain[i] = T.OBSTACLE; m.terrain[j] = T.OBSTACLE; placed++;
        }
        if (horizontal) x++; else y++;
      }
    }

    // Starting workers: free cells next to the base, lowest index first; mirrored for P2.
    const w1 = [];
    const [bx, by] = m.xy(b1);
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [2, 0], [0, 2]]) {
      const i = m.idx(bx + dx, by + dy);
      if (m.terrain[i] === T.OPEN && w1.length < cfg.match.startingWorkers) w1.push(i);
    }
    const w2 = w1.map(i => m.mirror(i));

    // Connectivity: every node must be reachable from base-adjacent cells, and the bases connected.
    const blockedFn = i => m.terrain[i] === T.OBSTACLE || i === b1 || i === b2;
    if (!connected(m, blockedFn, b1, b2, [...nodeSet])) continue;
    return { map: m, bases: [b1, b2], workers: [w1, w2], attempt };
  }
  throw new Error(`Map generation failed for seed ${seed}`);
}

function connected(m, blockedFn, b1, b2, mustReach) {
  const W = m.width, H = m.height;
  const seen = new Uint8Array(W * H);
  const q = [];
  for (const nb of neighbours(b1, W, H)) if (!blockedFn(nb)) { seen[nb] = 1; q.push(nb); }
  while (q.length) {
    const i = q.pop();
    for (const nb of neighbours(i, W, H)) if (!seen[nb] && !blockedFn(nb)) { seen[nb] = 1; q.push(nb); }
  }
  const reachB2 = neighbours(b2, W, H).some(nb => seen[nb]);
  return reachB2 && mustReach.every(i => seen[i]);
}

/**
 * Bases-connected check (FR-MP-02): a route exists between some free-terrain cell adjacent to
 * Base 1 and some adjacent to Base 2. Units do not block; obstacles and structures do.
 */
export function basesConnected(map, isBlocked, b1, b2) {
  return connected(map, isBlocked, b1, b2, []);
}

/**
 * Choose up to `maxToggles` candidate cells for a map change (seeded by map seed and turn).
 * Eligible: open or obstacle terrain, not a resource node. Occupied cells are skipped by the caller.
 */
export function mapChangeCandidates(map, seed, turn, maxToggles) {
  const r = new Rng(hashSeed('mapchange', seed, turn));
  const out = [];
  const n = map.width * map.height;
  let guard = 0;
  while (out.length < maxToggles && guard++ < 200) {
    const i = r.int(n);
    if (map.terrain[i] === T.RESOURCE || out.includes(i)) continue;
    out.push(i);
  }
  return out;
}
