// Web Worker for AUTOPLAY: plays AI-vs-AI matches one after another off the main thread (a background tab keeps
// going) and sends each finished match back as a replay record and its code.
// In:  { type: 'start', models: <models/ folder URL>, delay } | { type: 'stop' }
// Out: { type: 'ready', policies } | { type: 'game', rec, code, ms } | { type: 'error', message }

import { POLICIES } from '../policies/scripted.js';
import { loadLibrary } from './model-store.js';
import { makeConfig } from '../config.js';
import { createMatch, endPhase } from '../core/game.js';
import { applyStrategicAction } from './actions.js';
import { newRecord, recordAI, finishRecord, encodeRecord } from '../core/replay.js';

const SCRIPTED = ['random-valid', 'rush', 'turtle', 'warlord', 'warlord-evo'];   // warlord(-evo): extra opponents outside Table 11; the model loses to warlord-evo, so those games teach the most
const reserved = s => (s >= 10001 && s <= 10040) || (s >= 20001 && s <= 20100);   // validation and test seeds stay unseen
let running = false, pairs = [], n = 0, delay = 50;

function pairings(models) {
  const out = [];
  for (const m of models) for (const o of [...SCRIPTED, ...models.filter(x => x !== m)]) out.push([m, o], [o, m]);
  if (!out.length) for (const a of SCRIPTED) for (const b of SCRIPTED) if (a !== b) out.push([a, b]);
  return out;
}

async function one() {
  let seed; do seed = 1 + Math.floor(Math.random() * 999999); while (reserved(seed));
  const names = pairs[n++ % pairs.length];
  const cfg = makeConfig({ dynamicObstacles: { enabled: true }, match: { turnLimit: 200 } });
  const s = createMatch(cfg, seed, { controllers: ['ai', 'ai'] });
  const rec = newRecord({ seed, dynamic: true, turnLimit: 200, controllers: ['ai', 'ai'], names });
  const t0 = performance.now();
  while (!s.result) {
    const p = s.active, a = POLICIES[names[p]].choose(s, p);
    applyStrategicAction(s, a, 'deploy'); recordAI(rec, p, a); endPhase(s);
  }
  finishRecord(rec, s);
  postMessage({ type: 'game', rec: { names: rec.names, seed, end: rec.end, at: rec.at, ctl: rec.ctl }, code: await encodeRecord(rec), ms: Math.round(performance.now() - t0) });
}

async function loop() {
  while (running) {
    try { await one(); } catch (e) { postMessage({ type: 'error', message: String(e?.message || e) }); running = false; return; }
    await new Promise(r => setTimeout(r, delay));
  }
}

self.onmessage = async ({ data }) => {
  if (data.type === 'start' && !running) {
    delay = data.delay ?? 50;
    const models = (await loadLibrary(new URL(data.models))).filter(m => !m.id.startsWith('local-')).map(m => m.policy);
    pairs = pairings(models).sort(() => Math.random() - 0.5);
    postMessage({ type: 'ready', policies: [...new Set(pairs.flat())].map(id => ({ id, name: POLICIES[id]?.name || id })) });
    running = true; loop();
  } else if (data.type === 'stop') running = false;
};
