// Learning from your games: when you play against a trained model, the model's own decisions in that match
// (what it saw, what it chose, what happened next) become DQN experience. At the end of the match the
// personal model ("Your model", policy 'browser-dqn') is fine-tuned on all such experience kept in this browser.
// If you had no personal model yet, it starts as a copy of the model you played against.
// Same reward as training (cfg.reward, FR-RL reward) and the same double-DQN update as js/ai/dqn-trainer.js.

import { MLP, Adam, huber, huberGrad } from './nn.js';
import { extractFeatures } from './features.js';
import { advantageInputs, computeReward } from './reward.js';
import { OBS_SIZE, N_ACTIONS } from './env.js';
import { getModel, setModel } from './model-store.js';
import { POLICIES } from '../policies/scripted.js';
import { Rng } from '../core/rng.js';

const KEY = 'asgl.learn.v1', MAX = 6000, UPDATES = 200, BATCH = 48, LR = 1e-4, GAMMA = 0.99;
const round = a => Array.from(a, v => Math.round(v * 1000) / 1000);

export function learnState() {
  try { return { on: true, games: 0, transitions: [], ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { on: true, games: 0, transitions: [] }; }
}
function save(st) {
  for (let keep = st.transitions.length; keep > 0; keep = Math.floor(keep * 0.7)) {
    try { st.transitions = st.transitions.slice(-keep); localStorage.setItem(KEY, JSON.stringify(st)); return; } catch { /* quota: keep fewer */ }
  }
}
export function setLearning(on) { const st = learnState(); st.on = !!on; save(st); }
export function learningOn() { return learnState().on; }
export function forgetLearning() { const st = learnState(); st.transitions = []; st.games = 0; save(st); }

/** Collects the AI side's transitions during one match against a human. */
export function createRecorder(s, aiSide, policyId) {
  const pol = POLICIES[policyId];
  if (!pol?.trained) return null;
  const T = [], reward = s.cfg.reward;
  let open = null;
  const close = (outcome) => {
    if (!open) return;
    const after = advantageInputs(s, aiSide);
    const r = computeReward(open.before, after, { ...reward, invalid: open.invalid, outcome });
    T.push({ o: round(open.obs), a: open.a, r: Math.round(r.total * 1e4) / 1e4, n: round(extractFeatures(s, aiSide)), d: outcome ? 1 : 0 });
    open = null;
  };
  return {
    policyId,
    /** Call just before the AI applies `action`, with `invalid` known after applying. */
    decide(action) { close(null); open = { obs: extractFeatures(s, aiSide), before: advantageInputs(s, aiSide), a: action, invalid: false }; },
    markInvalid(inv) { if (open) open.invalid = !!inv; },
    finish() {
      const res = s.result;
      close(res ? (res.winner === aiSide ? 'win' : res.winner < 0 ? 'draw' : 'loss') : null);
      return T;
    },
  };
}

/** Fine-tunes the personal model on all stored experience. Returns a summary for the UI. */
export function learnFromGame(transitions, policyId, info = {}) {
  const st = learnState();
  if (!st.on || !transitions.length) return null;
  st.transitions.push(...transitions); st.games++;
  if (st.transitions.length > MAX) st.transitions = st.transitions.slice(-MAX);
  // start point: your personal model, or a copy of the model you played
  let json = getModel()?.json, base = 'Your model';
  if (!json) {
    const src = POLICIES[policyId];
    json = src?.json || src?.net?.toJSON?.();
    base = src?.name || policyId;
  }
  if (!json) { save(st); return null; }
  const q = MLP.fromJSON(json), target = MLP.fromJSON(json), opt = new Adam(q, { lr: LR }), rng = new Rng(st.games * 7919 + transitions.length);
  const D = st.transitions, n = D.length;
  let lossSum = 0;
  const x = new Float32Array(BATCH * OBS_SIZE), xn = new Float32Array(BATCH * OBS_SIZE), idx = new Int32Array(BATCH);
  for (let u = 0; u < UPDATES; u++) {
    // half of each batch comes from this game, so the newest match counts most
    for (let k = 0; k < BATCH; k++) {
      const i = k % 2 ? n - 1 - rng.int(transitions.length) : rng.int(n); idx[k] = i;
      x.set(D[i].o, k * OBS_SIZE); xn.set(D[i].n, k * OBS_SIZE);
    }
    const qT = target.forward(xn, BATCH).at(-1), qO = q.forward(xn, BATCH).at(-1);
    const acts = q.forward(x, BATCH), out = acts.at(-1), d = new Float32Array(BATCH * N_ACTIONS);
    for (let k = 0; k < BATCH; k++) {
      const t = D[idx[k]];
      let best = 0; for (let a = 1; a < N_ACTIONS; a++) if (qO[k * N_ACTIONS + a] > qO[k * N_ACTIONS + best]) best = a;
      const y = t.r + (t.d ? 0 : GAMMA * qT[k * N_ACTIONS + best]);
      const diff = out[k * N_ACTIONS + t.a] - y;
      lossSum += huber(diff); d[k * N_ACTIONS + t.a] = huberGrad(diff);
    }
    opt.step(q.backward(acts, d, BATCH));
    if (u % 50 === 49) target.copyFrom(q);
  }
  const prev = getModel()?.meta || {};
  setModel(q.toJSON(), { ...prev, name: 'Your model', learnedGames: st.games, learnedFrom: prev.learnedFrom || base, steps: prev.steps, opponent: prev.opponent || 'your games' });
  save(st);
  return { decisions: transitions.length, updates: UPDATES, games: st.games, stored: st.transitions.length, loss: lossSum / (UPDATES * BATCH), base, result: info.result };
}
