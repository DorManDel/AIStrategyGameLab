// A trained model commanding Sandbox armies (outside the SRS): 41 features in [0, 1], a valid decision, and a
// game that runs with model armies next to the personalities.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSandbox, step, summary } from '../js/sandbox/sim.js';
import { modelBrain, sandboxFeatures, sandboxMask } from '../js/sandbox/brain.js';
import { MLP } from '../js/ai/nn.js';

const net = MLP.fromJSON(JSON.parse(readFileSync(new URL('../models/sb3-rv-1m.json', import.meta.url), 'utf8')));
const brain = modelBrain('SB3', f => net.predict(Float32Array.from(f)));
const costs = { worker: 50, soldier: 80, tower: 150 };

test('features and mask have the model shape', () => {
  const s = createSandbox({ factions: 3, seed: 5, brains: [brain, null, null] });
  for (let i = 0; i < 120; i++) step(s);
  const f = s.factions[0], mask = sandboxMask(s, f, costs), v = sandboxFeatures(s, f, costs, mask);
  assert.equal(v.length, 41);
  assert.ok(v.every(x => x >= 0 && x <= 1));
  assert.deepEqual(v.slice(31), mask);
});

test('model armies play a whole game', () => {
  const s = createSandbox({ factions: 4, mode: 'teams', seed: 11, brains: [brain, null, brain, null] });
  for (let i = 0; i < 400 && !s.result; i++) step(s);
  const rows = summary(s);
  assert.equal(rows[0].brain.name, 'SB3');
  assert.ok(s.factions[0].trained > 0, 'the model army trained units');
});
