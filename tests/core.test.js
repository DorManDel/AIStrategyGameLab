import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeConfig, A, REASONS } from '../js/config.js';
import {
  createMatch, endPhase, issueCommand, own, baseOf, entityById, stateHash, score,
  countKind, basesAreConnected, applyMapChange, commandsLeft, pathGrid, occupancy, isFree,
} from '../js/core/game.js';
import { T } from '../js/core/map.js';
import { applyStrategicAction, actionMask, barracksSite } from '../js/ai/actions.js';
import { extractFeatures, FEATURE_NAMES } from '../js/ai/features.js';
import { computeReward, advantageInputs, baselineOptions } from '../js/ai/reward.js';
import { playMatch } from '../js/core/runner.js';
import { wilson, maskedArgmax, paramCount, epsilonAt } from '../js/ai/dqn.js';
import { neighbours } from '../js/pathfinding/astar.js';

const cfg = makeConfig();

test('initial map and resource values (Table 7, FR-GC-03, FR-GC-31)', () => {
  const s = createMatch(cfg, 11);
  assert.equal(s.map.width, 16); assert.equal(s.map.height, 16);
  const nodes = [...s.map.terrain.keys()].filter(i => s.map.terrain[i] === T.RESOURCE);
  assert.equal(nodes.length, 6);
  // harvest at the start of P1's first phase may already have taken Gold from P1's nodes
  for (const n of nodes) assert.ok(s.map.gold[n] <= 3000 && s.map.gold[n] >= 2970);
  for (const p of [0, 1]) {
    assert.equal(own(s, p, 'base').length, 1);
    assert.equal(baseOf(s, p).hp, 300);
    assert.equal(own(s, p, 'worker').length, 3);
  }
  assert.equal(s.players[1].gold, 250);
  assert.equal(s.players[0].gold, 200 + s.players[0].lastIncome);
  // symmetry: P2 base mirrors P1 base, and nodes come in mirrored pairs
  assert.equal(baseOf(s, 1).cell, 255 - baseOf(s, 0).cell);
  for (const n of nodes) assert.equal(s.map.terrain[255 - n], T.RESOURCE);
  assert.ok(basesAreConnected(s));
});

test('phase and turn progression (FR-GC-04)', () => {
  const s = createMatch(cfg, 3);
  assert.equal(s.turn, 1); assert.equal(s.active, 0);
  endPhase(s);
  assert.equal(s.turn, 1); assert.equal(s.active, 1);
  endPhase(s);
  assert.equal(s.turn, 2); assert.equal(s.active, 0);
});

test('command budget: 3 human commands, rejected commands do not count (FR-GC-20)', () => {
  const s = createMatch(cfg, 5);
  const w = own(s, 0, 'worker');
  const bad = issueCommand(s, 0, { type: 'train', structureId: s.baseIds[1] });
  assert.equal(bad.ok, false);
  assert.equal(commandsLeft(s, 0), 3);
  const free = [...Array(256).keys()].filter(i => isFree(s, i) && i > 100 && i < 140);
  for (let k = 0; k < 3; k++) assert.equal(issueCommand(s, 0, { type: 'move', unitIds: [w[k].id], dest: free[k] }).ok, true);
  const r = issueCommand(s, 0, { type: 'move', unitIds: [w[0].id], dest: free[3] });
  assert.equal(r.ok, false); assert.equal(r.reason, REASONS.BUDGET_USED_UP);
  // a group command counts once
  endPhase(s); endPhase(s);
  assert.equal(issueCommand(s, 0, { type: 'move', unitIds: w.map(x => x.id), dest: free[5] }).ok, true);
  assert.equal(commandsLeft(s, 0), 2);
});

test('NOT_YOUR_PHASE and NOT_ENOUGH_GOLD reason codes (FR-GC-28)', () => {
  const s = createMatch(cfg, 6);
  const r = issueCommand(s, 1, { type: 'train', structureId: s.baseIds[1] });
  assert.equal(r.reason, REASONS.NOT_YOUR_PHASE);
  s.players[0].gold = 10;
  const r2 = issueCommand(s, 0, { type: 'train', structureId: s.baseIds[0] });
  assert.equal(r2.reason, REASONS.NOT_ENOUGH_GOLD);
});

test('training: Gold deducted on acceptance, unit appears at the start of the owner\'s next phase (FR-GC-09, FR-GC-21, FR-GC-24)', () => {
  const s = createMatch(cfg, 7);
  const g0 = s.players[0].gold;
  assert.equal(issueCommand(s, 0, { type: 'train', structureId: s.baseIds[0] }).ok, true);
  assert.equal(s.players[0].gold, g0 - 50);
  assert.equal(own(s, 0, 'worker').length, 3);
  endPhase(s);
  assert.equal(own(s, 0, 'worker').length, 3);   // still P2's phase
  endPhase(s);
  assert.equal(own(s, 0, 'worker').length, 4);
  const nw = own(s, 0, 'worker').at(-1);
  assert.ok(neighbours(baseOf(s, 0).cell, 16, 16).includes(nw.cell));
});

test('harvesting: 10 Gold per Worker next to a node, at most 2 per node (FR-GC-08)', () => {
  const s = createMatch(cfg, 8);
  const nearNode = own(s, 0, 'worker').filter(w => [w.cell, ...neighbours(w.cell, 16, 16)].some(c => s.map.terrain[c] === T.RESOURCE));
  assert.ok(nearNode.length >= 1);
  assert.equal(s.players[0].lastIncome % 10, 0);
  assert.ok(s.players[0].lastIncome <= 10 * nearNode.length);
  assert.ok(s.players[0].lastIncome > 0);
});

test('construction: structure starts on arrival and completes at the owner\'s next phase (FR-GC-10)', () => {
  const s = createMatch(cfg, 9);
  s.players[0].gold = 1000;
  const res = applyStrategicAction(s, A.BUILD_BARRACKS);
  assert.equal(res.invalid, false);
  assert.equal(countKind(s, 0, 'barracks'), 1);       // counts towards the limit while pending
  let guard = 0;
  while (own(s, 0, 'barracks').length === 0 && guard++ < 20) { endPhase(s); endPhase(s); }
  const b = own(s, 0, 'barracks')[0];
  assert.ok(b, 'barracks placed');
  if (b.building) { endPhase(s); endPhase(s); }
  assert.equal(own(s, 0, 'barracks')[0].building, false);
});

test('building cannot disconnect the Bases (FR-MP-08)', () => {
  const s = createMatch(cfg, 10);
  // Wall off everything except one corridor cell, then try to build on it.
  const W = 16;
  for (let y = 0; y < 16; y++) s.map.terrain[y * W + 8] = T.OBSTACLE;
  const gap = 7 * W + 8; s.map.terrain[gap] = T.OPEN;
  assert.ok(basesAreConnected(s));
  const w = own(s, 0, 'worker')[0];
  s.players[0].gold = 1000;
  const r = issueCommand(s, 0, { type: 'build', unitId: w.id, structure: 'tower', site: gap });
  assert.equal(r.ok, false);
  assert.equal(r.reason, REASONS.NO_ROUTE);
});

test('dynamic obstacles: occupied cells skipped, disconnecting changes discarded (FR-MP-03, FR-MP-04)', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const s = createMatch(cfg, seed);
    for (let t = 5; t <= 60; t += 5) {
      s.turn = t;
      const v = s.map.version;
      const occ = occupancy(s);
      const rec = applyMapChange(s);
      for (const c of rec.toggled) assert.equal(occ[c], 0);
      assert.ok(basesAreConnected(s));
      if (rec.toggled.length) assert.equal(s.map.version, v + 1);
    }
  }
});

test('combat: Soldier damage and target priority Soldier > Worker > structure (FR-GC-11, FR-GC-22)', () => {
  const s = createMatch(cfg, 12);
  s.cfg = makeConfig({ dynamicObstacles: { enabled: false } });
  // Place a P1 soldier next to a P2 soldier and a P2 worker.
  const W = 16, c = 8 * W + 8;
  for (const i of [c, c + 1, c - 1, c + W]) s.map.terrain[i] = T.OPEN;
  const id = s.nextId;
  s.entities.push({ id: s.nextId++, kind: 'soldier', owner: 0, cell: c, hp: 40, maxHp: 40, order: null, route: [], waitCount: 0 });
  s.entities.push({ id: s.nextId++, kind: 'worker', owner: 1, cell: c + 1, hp: 20, maxHp: 20, order: null, route: [], waitCount: 0 });
  s.entities.push({ id: s.nextId++, kind: 'soldier', owner: 1, cell: c + W, hp: 40, maxHp: 40, order: null, route: [], waitCount: 0 });
  endPhase(s);
  assert.equal(entityById(s, id + 2).hp, 30);     // soldier targeted first
  assert.equal(entityById(s, id + 1).hp, 20);
  // P2 phase: P2 soldier and worker attack back (no retaliation in the same phase)
  endPhase(s);
  assert.equal(entityById(s, id).hp, 40 - 10 - 2);
});

test('victory by destroying the Base ends the match in that phase (FR-GC-18)', () => {
  const s = createMatch(cfg, 13);
  const b2 = baseOf(s, 1);
  b2.hp = 5;
  const adj = neighbours(b2.cell, 16, 16).find(c => isFree(s, c));
  s.entities.push({ id: s.nextId++, kind: 'soldier', owner: 0, cell: adj, hp: 40, maxHp: 40, order: null, route: [], waitCount: 0 });
  endPhase(s);
  assert.deepEqual([s.result.winner, s.result.reason], [0, 'base_destroyed']);
  assert.equal(baseOf(s, 1), null);
});

test('turn limit decided by score; equal scores are a draw (FR-GC-13, FR-GC-29)', () => {
  const small = makeConfig({ match: { turnLimit: 3 }, dynamicObstacles: { enabled: false } });
  const s = createMatch(small, 14);
  for (let k = 0; k < 6; k++) endPhase(s);
  assert.equal(s.result.reason, 'score');
  assert.equal(s.result.turn, 3);
  const a = score(s, 0), b = score(s, 1);
  assert.equal(s.result.winner, a > b ? 0 : b > a ? 1 : -1);
});

test('deterministic: same seed and policies give the same final state hash (FR-GC-14, NFR-R-02)', () => {
  for (const pair of [['rush', 'turtle'], ['random-valid', 'rush'], ['turtle', 'random-valid']]) {
    const a = playMatch(cfg, 21, pair), b = playMatch(cfg, 21, pair);
    assert.equal(a.hash, b.hash);
    assert.deepEqual(a.actions, b.actions);
  }
  assert.notEqual(playMatch(cfg, 21, ['random-valid', 'random-valid']).hash, playMatch(cfg, 22, ['random-valid', 'random-valid']).hash);
});

test('scripted matches run to completion without exceptions (NFR-R-01, reduced to 12 matches)', () => {
  const ids = ['random-valid', 'rush', 'turtle'];
  for (let seed = 1; seed <= 12; seed++) {
    const r = playMatch(cfg, seed, [ids[seed % 3], ids[(seed + 1) % 3]]);
    assert.ok(r.result);
    assert.ok(r.result.turn <= 200);
  }
});

test('Rush opens with BUILD_BARRACKS and never uses DEFEND or RETREAT', () => {
  const r = playMatch(cfg, 4, ['rush', 'turtle']);
  const p1 = r.actions.filter((_, i) => i % 2 === 0);
  assert.equal(p1[0], A.BUILD_BARRACKS);
  assert.ok(!p1.includes(A.DEFEND) && !p1.includes(A.RETREAT));
});

test('observation has 41 values in [0,1] with no NaN (FR-RL-02, FR-RL-14)', () => {
  assert.equal(FEATURE_NAMES.length, 41);
  const r = playMatch(cfg, 3, ['rush', 'random-valid'], { maxPhases: 120 });
  for (const p of [0, 1]) {
    const v = extractFeatures(r.state, p);
    assert.equal(v.length, 41);
    for (const x of v) assert.ok(Number.isFinite(x) && x >= 0 && x <= 1);
    assert.equal(v[30], p);                      // side flag
    assert.deepEqual(v.slice(31), actionMask(r.state, p));
  }
});

test('action mask: WAIT always valid, soldier actions need Soldiers (Table 9)', () => {
  const s = createMatch(cfg, 2);
  const m = actionMask(s, 0);
  assert.equal(m[A.WAIT], 1);
  assert.equal(m[A.TRAIN_SOLDIER], 0);
  for (const a of [A.ATTACK_UNITS, A.ATTACK_BASE, A.DEFEND, A.RETREAT]) assert.equal(m[a], 0);
  assert.equal(m[A.TRAIN_WORKER], 1);
  assert.ok(barracksSite(s, 0) >= 0);
});

test('invalid action is executed as WAIT and flagged (FR-RL-05)', () => {
  const s = createMatch(cfg, 2);
  const r = applyStrategicAction(s, A.ATTACK_BASE, 'training');
  assert.equal(r.invalid, true);
  assert.equal(r.executed, A.WAIT);
});

test('reward formula matches SRS 4.5.4', () => {
  const opts = { ...cfg.reward, invalid: false, outcome: null };
  const before = { I_own: 20, I_opp: 10, V_own: 150, V_opp: 150, T_own: 0, T_opp: 0, B_own: 300, B_opp: 300, B_max: 300, terminal: false };
  const after = { ...before, I_own: 30 };
  const r = computeReward(before, after, opts);
  const E0 = 10 / 30, E1 = 20 / 40;
  const expected = 0.5 * (0.99 * 0.4 * E1 - 0.4 * E0) - 0.01;
  assert.ok(Math.abs(r.total - expected) < 1e-12);
  const term = computeReward(before, { ...after, terminal: true }, { ...opts, outcome: 'win' });
  assert.ok(Math.abs(term.total - (0.5 * (0 - 0.4 * E0) - 0.01 + 10)) < 1e-12);
  const base = computeReward(before, after, { ...baselineOptions(opts), invalid: true });
  assert.equal(base.total, -0.1);
  // per-step magnitude bounded by about 1.1 (DR-02)
  const worst = computeReward({ ...before, I_own: 0, I_opp: 99, V_own: 0, V_opp: 999, T_own: 0, T_opp: 99, B_own: 0 },
    { ...before, I_own: 99, I_opp: 0, V_own: 999, V_opp: 0, T_own: 99, T_opp: 0, B_opp: 0 }, { ...opts, invalid: true });
  assert.ok(Math.abs(worst.total) <= 1.12);
  const s = createMatch(cfg, 1);
  const inp = advantageInputs(s, 0);
  assert.equal(inp.B_own, 300);
});

test('DQN helpers: parameter count, masked argmax ties, epsilon schedule, Wilson interval', () => {
  assert.equal(paramCount(), 41 * 128 + 128 + 128 * 128 + 128 + 128 * 10 + 10);
  assert.equal(maskedArgmax([1, 5, 5, 9], [1, 1, 1, 0]), 1);   // FR-AI-07 lowest action on ties
  assert.equal(epsilonAt(0, 500000), 1);
  assert.equal(epsilonAt(100000, 500000), 0.05);
  assert.ok(Math.abs(epsilonAt(50000, 500000) - 0.525) < 1e-12);
  const [lo, hi] = wilson(90, 100);
  assert.ok(lo > 0.82 && lo < 0.84 && hi > 0.94 && hi < 0.95);
});

test('A* grid treats structures as blocked (FR-PF-03)', () => {
  const s = createMatch(cfg, 1);
  const g = pathGrid(s);
  assert.equal(g.isBlocked(baseOf(s, 0).cell), true);
  assert.equal(g.isBlocked(own(s, 0, 'worker')[0].cell), false);
});

test('state hash is stable for identical states', () => {
  assert.equal(stateHash(createMatch(cfg, 99)), stateHash(createMatch(cfg, 99)));
});

test('stored routes are re-validated and re-planned after a cell becomes blocked (FR-PF-05)', async () => {
  const { planUnit } = await import('../js/core/game.js');
  const s = createMatch(makeConfig({ dynamicObstacles: { enabled: false } }), 15);
  const w = own(s, 0, 'worker')[0];
  const dest = [...Array(256).keys()].reverse().find(i => isFree(s, i) && i > 150 && i < 200);
  assert.equal(issueCommand(s, 0, { type: 'move', unitIds: [w.id], dest }).ok, true);
  const mid = w.route[Math.floor(w.route.length / 2)];
  s.map.terrain[mid] = T.OBSTACLE; s.map.version++;
  if (basesAreConnected(s)) {
    const r = planUnit(s, w);
    assert.ok(r === 'replanned' || r === 'no_route');
    if (r === 'replanned') assert.ok(!w.route.includes(mid));
  }
});

test('training queue: several orders are accepted, one unit appears per owner phase (W-01)', () => {
  const s = createMatch(cfg, 7);
  s.players[0].gold = 1000;
  for (let i = 0; i < 3; i++) assert.equal(issueCommand(s, 0, { type: 'train', structureId: s.baseIds[0] }).ok, true);
  assert.equal(s.players[0].gold, 850);
  assert.equal(countKind(s, 0, 'worker'), 6);           // queued units count towards the limit
  for (const living of [4, 5, 6, 6]) {
    endPhase(s); endPhase(s);
    assert.equal(own(s, 0, 'worker').length, living);
  }
  assert.equal(baseOf(s, 0).training, null);
});

test('BUILD uses a harvesting Worker when none is idle (W-09)', () => {
  const s = createMatch(cfg, 2);
  s.players[0].gold = 1000;
  const nodes = [...s.map.terrain.keys()].filter(i => s.map.terrain[i] === T.RESOURCE);
  for (const w of own(s, 0, 'worker')) w.order = { type: 'harvest', node: nodes[0] };
  assert.equal(actionMask(s, 0)[A.EXPAND], 0);
  assert.equal(actionMask(s, 0)[A.BUILD_BARRACKS], 1);
  assert.equal(applyStrategicAction(s, A.BUILD_BARRACKS).invalid, false);
  assert.equal(own(s, 0, 'worker').filter(w => w.order?.type === 'build').length, 1);
});

test('Turtle builds, trains and attacks against both other scripts (W-09, W-10)', () => {
  for (const other of ['random-valid', 'rush']) for (const seed of [1, 2, 3]) {
    const a = playMatch(cfg, seed, ['turtle', other]).actions.filter((_, i) => i % 2 === 0);
    assert.ok(a.includes(A.BUILD_TOWER) && a.includes(A.BUILD_BARRACKS), `builds, seed ${seed} vs ${other}`);
    assert.ok(a.includes(A.ATTACK_BASE), `attacks, seed ${seed} vs ${other}`);
  }
});

test('StrategyEnv follows the Gymnasium step contract (FR-RL-01, FR-RL-05, FR-RL-09)', async () => {
  const { StrategyEnv } = await import('../js/ai/env.js');
  const env = new StrategyEnv(makeConfig({ match: { turnLimit: 6 } }), { opponent: 'rush', side: 'alternate', mode: 'training' });
  for (const side of [0, 1]) {
    let { obs, info } = env.reset(3);
    assert.equal(env.side, side);
    assert.equal(obs.length, 41); assert.equal(info.mask.length, 10);
    let n = 0, last;
    while (true) {
      last = env.step(A.ATTACK_BASE);           // invalid at the start: executed as WAIT and penalised
      n++;
      if (n === 1) { assert.equal(last.info.invalid, true); assert.ok(last.reward < 0); }
      if (last.terminated || last.truncated) break;
    }
    assert.equal(last.terminated, true);
    assert.ok(n <= 6);
    assert.ok(['win', 'loss', 'draw'].includes(last.info.outcome));
  }
});

test('MLP gradients match finite differences', async () => {
  const { MLP, huber, huberGrad } = await import('../js/ai/nn.js');
  const net = new MLP([5, 7, 6, 3], 3), B = 4;
  const x = Float32Array.from({ length: B * 5 }, (_, i) => Math.sin(i * 1.7) * 0.8);
  const act = [0, 2, 1, 2], y = [0.3, -0.5, 1.2, 0.1];
  const lossFn = () => { const q = net.forward(x, B).at(-1); let L = 0; for (let k = 0; k < B; k++) L += huber(q[k * 3 + act[k]] - y[k]); return L / B; };
  const acts = net.forward(x, B), q = acts.at(-1), d = new Float32Array(B * 3);
  for (let k = 0; k < B; k++) d[k * 3 + act[k]] = huberGrad(q[k * 3 + act[k]] - y[k]);
  const g = net.backward(acts, d, B);
  for (let l = 0; l < net.W.length; l++) for (let i = 0; i < net.W[l].length; i += 4) {
    const old = net.W[l][i], h = 1e-3;
    net.W[l][i] = old + h; const lp = lossFn(); net.W[l][i] = old - h; const lm = lossFn(); net.W[l][i] = old;
    const num = (lp - lm) / (2 * h);
    assert.ok(Math.abs(num - g.gW[l][i]) < 2e-3 + 0.02 * Math.abs(num));
  }
});

test('DQN trainer runs, fills the replay buffer and keeps disjoint seeds (DR-05)', async () => {
  const { DQNTrainer, VALIDATION_SEEDS, TEST_SEEDS } = await import('../js/ai/dqn-trainer.js');
  const tr = new DQNTrainer({ timesteps: 1500, learningStarts: 200, evalEvery: 1500, evalMatches: 2, turnLimit: 20, bufferSize: 2000 });
  while (tr.run(500)) { /* train */ }
  assert.equal(tr.t, 1500);
  assert.equal(tr.buf.size, 1500);
  assert.ok(tr.updates > 0 && Number.isFinite(tr.lossAvg));
  assert.equal(tr.evals.length, 1);
  assert.ok(tr.best && tr.best.weights.format === 'asgl-mlp-v1');
  assert.ok(tr.epsilon() <= 0.05 + 1e-9);
  for (let k = 0; k < 500; k++) { const s = tr.trainingSeed(); assert.ok(!VALIDATION_SEEDS.includes(s) && !TEST_SEEDS.includes(s)); }
});
