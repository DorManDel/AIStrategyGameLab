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
    json,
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

// ---------------------------------------------------------------------------
// Model library: more than one trained model at a time, so two DQNs can play each other.
// Sources: models/*.json listed in models/index.json (written by tools/train.mjs or python/export_sb3.py)
// and files added in the browser. Each becomes a policy 'model:<id>'.
// ---------------------------------------------------------------------------

const library = new Map();      // id -> { net, json, meta }
const LIB_KEY = 'asgl.dqn.library.v1';

function register(id, json, meta) {
  if (!json || json.format !== 'asgl-mlp-v1' || json.layers?.[0] !== 41 || json.layers?.at(-1) !== 10) throw new Error(`${id}: not an asgl-mlp-v1 model with 41 inputs and 10 outputs.`);
  const net = MLP.fromJSON(json);
  library.set(id, { net, json, meta });
  POLICIES['model:' + id] = {
    name: meta.name || id,
    description: `Trained DQN "${meta.name || id}"${meta.steps ? ', best checkpoint at ' + Number(meta.steps).toLocaleString('en-US') + ' steps' : ''}${meta.opponent ? ', trained vs ' + meta.opponent : ''}${meta.source ? ' (' + meta.source + ')' : ''}. Masked greedy choice (FR-AI-02).`,
    trained: true,
    json,
    choose(s, p) { return maskedArgmax(net.predict(extractFeatures(s, p)), actionMask(s, p)); },
  };
}

export function libraryModels() { return [...library.entries()].map(([id, m]) => ({ id, policy: 'model:' + id, meta: m.meta })); }

/** Add a model file chosen in the browser (kept in localStorage). */
export function addLibraryModel(json, meta = {}) {
  const id = 'local-' + (meta.name || 'model').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) + '-' + Date.now().toString(36);
  register(id, json, meta);
  try {
    const all = JSON.parse(localStorage.getItem(LIB_KEY) || '{}'); all[id] = { json, meta };
    localStorage.setItem(LIB_KEY, JSON.stringify(all));
  } catch { /* quota: keep in memory */ }
  return 'model:' + id;
}

export function removeLibraryModel(id) {
  library.delete(id); delete POLICIES['model:' + id];
  try { const all = JSON.parse(localStorage.getItem(LIB_KEY) || '{}'); delete all[id]; localStorage.setItem(LIB_KEY, JSON.stringify(all)); } catch { /* ignore */ }
}

/** Models shipped with the site (models/index.json) and models added in earlier visits. */
export async function loadLibrary(base = new URL('../../models/', import.meta.url)) {
  try {
    const all = JSON.parse(localStorage.getItem(LIB_KEY) || '{}');
    for (const [id, { json, meta }] of Object.entries(all)) { try { register(id, json, meta); } catch { /* skip a broken entry */ } }
  } catch { /* storage unavailable */ }
  try {
    const res = await fetch(new URL('index.json', base), { cache: 'no-cache' });
    if (!res.ok) return libraryModels();
    const idx = await res.json();
    for (const m of idx.models || []) {
      try {
        const j = await (await fetch(new URL(m.file, base), { cache: 'no-cache' })).json();
        register(m.file.replace(/\.json$/, ''), j, { ...(j.meta || {}), name: j.meta?.name || m.name });
      } catch { /* a missing or broken file is skipped */ }
    }
  } catch { /* offline or no models folder */ }
  return libraryModels();
}
