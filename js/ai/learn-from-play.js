// Learning from your games: when you play against a trained model, the model's own decisions in that match
// (what it saw, what it chose, what happened next) become DQN experience. At the end of the match the
// personal model ("Your model", policy 'browser-dqn') is fine-tuned on all such experience kept in this browser.
// If you had no personal model yet, it starts as a copy of the model you played against.
// Your own phases count too (imitation): each is labelled with the closest strategic action (js/ai/imitate.js)
// and trained with a large-margin loss as well as the TD loss (DQfD, Hester et al. 2018), so the model leans
// towards what you did in similar situations.
// Same reward as training (cfg.reward, FR-RL reward) and the same double-DQN update as js/ai/dqn-trainer.js.

import { MLP, Adam, huber, huberGrad } from './nn.js';
import { extractFeatures } from './features.js';
import { advantageInputs, computeReward } from './reward.js';
import { OBS_SIZE, N_ACTIONS } from './env.js';
import { getModel, setModel } from './model-store.js';
import { POLICIES } from '../policies/scripted.js';
import { Rng } from '../core/rng.js';
import { humanAction } from './imitate.js';

const KEY = 'asgl.learn.v1', MAX = 6000, UPDATES = 200, BATCH = 48, LR = 1e-4, GAMMA = 0.99, MARGIN = 0.8, LAMBDA_E = 1;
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

/** Collects transitions of both sides during one match against a human: the AI's decisions, and the human's
 *  phases labelled as demonstrations (h: 1). */
export function createRecorder(s, aiSide, policyId) {
  const T = [], reward = s.cfg.reward, humanSide = 1 - aiSide;
  const open = [null, null];
  const close = (p, outcome) => {
    const o = open[p];
    open[p] = null;
    if (!o || o.a === null || o.a === undefined) return;
    const r = computeReward(o.before, advantageInputs(s, p), { ...reward, invalid: o.invalid, outcome });
    T.push({ o: round(o.obs), a: o.a, r: Math.round(r.total * 1e4) / 1e4, n: round(extractFeatures(s, p)), d: outcome ? 1 : 0, ...(o.h ? { h: 1 } : {}) });
  };
  const start = p => ({ obs: extractFeatures(s, p), before: advantageInputs(s, p), a: null, invalid: false });
  return {
    policyId,
    /** Call just before the AI applies `action`, with `invalid` known after applying. */
    decide(action) { close(aiSide, null); open[aiSide] = { ...start(aiSide), a: action }; },
    markInvalid(inv) { if (open[aiSide]) open[aiSide].invalid = !!inv; },
    /** Call when the human's phase begins (what the player sees before giving orders). */
    humanStart() { close(humanSide, null); open[humanSide] = { ...start(humanSide), h: 1 }; },
    /** Call before the human's phase ends, with the commands that were accepted in it. */
    humanEnd(cmds) { if (open[humanSide]) open[humanSide].a = humanAction(s, humanSide, cmds); },
    finish() {
      const res = s.result;
      for (const p of [0, 1]) close(p, res ? (res.winner === p ? 'win' : res.winner < 0 ? 'draw' : 'loss') : null);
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
    // a copy of the model you played, or else of the first trained model on the site
    const src = POLICIES[policyId]?.json ? POLICIES[policyId] : Object.values(POLICIES).find(p => p.trained && p.json);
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
      if (t.h) {                    // demonstration: max_a [Q(s,a) + margin if a differs] - Q(s,a_E)
        let m = 0, mv = -Infinity;
        for (let a = 0; a < N_ACTIONS; a++) { const v = out[k * N_ACTIONS + a] + (a === t.a ? 0 : MARGIN); if (v > mv) { mv = v; m = a; } }
        if (m !== t.a) { lossSum += LAMBDA_E * (mv - out[k * N_ACTIONS + t.a]); d[k * N_ACTIONS + m] += LAMBDA_E; d[k * N_ACTIONS + t.a] -= LAMBDA_E; }
      }
    }
    opt.step(q.backward(acts, d, BATCH));
    if (u % 50 === 49) target.copyFrom(q);
  }
  const prev = getModel()?.meta || {};
  setModel(q.toJSON(), { ...prev, name: 'Your model', learnedGames: st.games, learnedFrom: prev.learnedFrom || base, steps: prev.steps, opponent: prev.opponent || 'your games' });
  save(st);
  return { decisions: transitions.length, yours: transitions.filter(t => t.h).length, updates: UPDATES, games: st.games, stored: st.transitions.length, loss: lossSum / (UPDATES * BATCH), base, result: info.result };
}
