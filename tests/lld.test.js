// Rules taken from the low-level design (LLD annex of M5 and M6) on top of the SRS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeConfig, A } from '../js/config.js';
import { createMatch, endPhase, own, pathGrid } from '../js/core/game.js';
import { T } from '../js/core/map.js';
import { applyStrategicAction, actionMask, barracksSite } from '../js/ai/actions.js';
import { extractFeatures } from '../js/ai/features.js';
import { advantageInputs } from '../js/ai/reward.js';
import { manhattan, neighbours, distanceField } from '../js/pathfinding/astar.js';

const cfg = makeConfig();

test('features 2, 3 are income / 120 and features 10, 11 count Soldiers only (SDD A6)', () => {
  const s = createMatch(cfg, 11);
  s.players[0].lastIncome = 60; s.players[1].lastIncome = 30;
  const v = extractFeatures(s, 0);
  assert.equal(v[2], 0.5); assert.equal(v[3], 0.25);
  assert.equal(own(s, 0, 'soldier').length, 0);
  assert.equal(v[10], 0); assert.equal(v[11], 0);   // Workers have HP, but army HP counts Soldiers
});

test('feature 20 is the STATIC route length between the free cells next to the Bases (LLD 5.4)', () => {
  const s = createMatch(cfg, 11);
  const g = pathGrid(s), W = s.map.width, H = s.map.height, L = W + H;
  const free = b => neighbours(own(s, b, 'base')[0].cell, W, H).filter(c => !g.isBlocked(c));
  const f = distanceField(g, free(1));
  const d = Math.min(...free(0).map(c => f[c]).filter(x => x >= 0));
  const v = extractFeatures(s, 0);
  assert.equal(v[21], 1);
  assert.ok(Math.abs(v[20] - d / L) < 1e-12);
});

test('a Worker still walking to its node is not a builder (LLD P-07)', () => {
  const s = createMatch(cfg, 2);
  s.players[0].gold = 1000;
  const nodes = [...s.map.terrain.keys()].filter(i => s.map.terrain[i] === T.RESOURCE);
  for (const w of own(s, 0, 'worker')) {
    const far = nodes.find(n => manhattan(w.cell, n, s.map.width) > 1);
    w.order = { type: 'harvest', node: far };
  }
  assert.equal(actionMask(s, 0)[A.BUILD_BARRACKS], 0);
  assert.equal(applyStrategicAction(s, A.BUILD_BARRACKS).invalid, true);
});

test('the site of a pending Build is not offered again (LLD C-05)', () => {
  for (const seed of [2, 5, 9, 11, 17]) {
    const s = createMatch(cfg, seed);
    s.players[0].gold = 1000;
    applyStrategicAction(s, A.BUILD_BARRACKS);
    const walking = own(s, 0, 'worker').find(w => w.order?.type === 'build');
    if (walking) assert.notEqual(barracksSite(s, 0), walking.order.site);
  }
});

test('a structure under construction is worth 0 in Phi (LLD P-10)', () => {
  const s = createMatch(cfg, 9);
  s.players[0].gold = 1000;
  applyStrategicAction(s, A.BUILD_BARRACKS);
  let guard = 0;
  while (own(s, 0, 'barracks').length === 0 && guard++ < 20) { endPhase(s); endPhase(s); }
  const b = own(s, 0, 'barracks')[0];
  assert.ok(b);
  if (b.building) {
    assert.equal(advantageInputs(s, 0).T_own, 0);
    assert.equal(extractFeatures(s, 0)[14], 1 / cfg.structures.barracks.limit);   // still counted on the map
    endPhase(s); endPhase(s);
  }
  assert.ok(advantageInputs(s, 0).T_own > 0);
});

test('the distance cache hits on an unchanged map and never returns a field of an older version (LLD 4.4)', async () => {
  const { staticField, cacheStats } = await import('../js/ai/fields.js');
  const s = createMatch(cfg, 11);
  const base = own(s, 0, 'base')[0].cell;
  const h0 = cacheStats.hits;
  const f1 = staticField(s, [base]);
  assert.equal(staticField(s, [base]), f1);                 // same goals, same version: a hit
  assert.equal(cacheStats.hits, h0 + 1);
  assert.deepEqual([...f1], [...distanceField(pathGrid(s), [base])]);
  const cell = f1.findIndex((d, i) => d === 3 && s.map.terrain[i] === T.OPEN);
  s.map.terrain[cell] = T.OBSTACLE; s.map.version++;        // a committed map change
  const f2 = staticField(s, [base]);
  assert.notEqual(f2, f1);
  assert.equal(f2[cell], -1);
});
