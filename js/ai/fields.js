// Distance cache for M6 (LLD 4.4): STATIC distance fields per goal set, valid while the map does not change.
// One cache per map object; the key is (sorted goal cells, map version, structure layout); LRU with 128 entries.
// A field is never returned for another map version, so a stale distance cannot leak into the mask or features.

import { pathGrid, isStructure } from '../core/game.js';
import { distanceField } from '../pathfinding/astar.js';

const CAPACITY = 128;
const caches = new WeakMap();          // map object -> { stamp, lru: Map(key -> field) }
export const cacheStats = { hits: 0, misses: 0 };

function stamp(s) {
  let n = 0, sum = 0;
  for (const e of s.entities) if (e.hp > 0 && isStructure(e)) { n++; sum = (sum * 31 + e.cell + 1) % 1000000007; }
  return `${s.map.version}:${n}:${sum}`;
}

/** STATIC distance field from a set of goal cells (as distanceField(pathGrid(s), goals)), cached. */
export function staticField(s, goals) {
  const st = stamp(s);
  let c = caches.get(s.map);
  if (!c || c.stamp !== st) { c = { stamp: st, lru: new Map() }; caches.set(s.map, c); }
  const key = [...new Set(goals)].sort((a, b) => a - b).join(',');
  const hit = c.lru.get(key);
  if (hit) { c.lru.delete(key); c.lru.set(key, hit); cacheStats.hits++; return hit; }
  cacheStats.misses++;
  const field = distanceField(pathGrid(s), goals);
  c.lru.set(key, field);
  if (c.lru.size > CAPACITY) c.lru.delete(c.lru.keys().next().value);
  return field;
}
