// Trained-model store: keeps the browser-trained DQN in localStorage and registers it as a policy.
// JSON format 'asgl-mlp-v1': { layers, activation: 'relu', W: [[...]], b: [[...]] } (row-major W[j * in + i]).
// A model exported from the Python project could be converted to this format and loaded the same way.

import { MLP } from './nn.js';
import { extractFeatures } from './features.js';
import { actionMask } from './actions.js';
import { maskedArgmax } from './dqn.js';
import { POLICIES } from '../policies/scripted.js';

const KEY = 'asgl.dqn.model.v1';
let current = null;   // { net, meta }

export function getModel() { return current; }

export function setModel(json, meta = {}) {
  if (!json || json.format !== 'asgl-mlp-v1' || json.layers?.[0] !== 41 || json.layers?.at(-1) !== 10) throw new Error('Not an asgl-mlp-v1 model with 41 inputs and 10 outputs.');
  current = { net: MLP.fromJSON(json), json, meta };
  POLICIES['browser-dqn'] = {
    name: 'Browser DQN',
    description: `DQN trained in this browser (${meta.steps ? meta.steps.toLocaleString('en-US') + ' steps' : 'imported'}${meta.opponent ? ' vs ' + meta.opponent : ''}). Masked greedy choice (FR-AI-02). Not the project's SB3 model.`,
    trained: true,
    choose(s, p) {
      const q = current.net.predict(extractFeatures(s, p));
      return maskedArgmax(q, actionMask(s, p));
    },
  };
  try { localStorage.setItem(KEY, JSON.stringify({ json, meta })); } catch { /* quota or storage unavailable: keep in memory */ }
  return current;
}

export function clearModel() {
  current = null;
  delete POLICIES['browser-dqn'];
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

export function loadStoredModel() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const { json, meta } = JSON.parse(raw); return setModel(json, meta); }
  } catch { /* corrupted or unavailable */ }
  return null;
}
