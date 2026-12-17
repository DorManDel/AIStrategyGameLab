// In-browser DQN (Mnih et al. 2015 style, close to Stable-Baselines3 DQN defaults):
// experience replay, ε-greedy exploration, target network with hard updates, Huber loss, Adam.
// Runs headless (Node tests) or inside a Web Worker (js/ai/train-worker.js). No DOM access.
//
// Honesty note: this is a small JavaScript re-implementation for teaching. It is not the
// Stable-Baselines3 training of the official Python project and its results are not the project's results.

import { makeConfig } from '../config.js';
import { StrategyEnv, OBS_SIZE, N_ACTIONS } from './env.js';
import { MLP, Adam, huber, huberGrad } from './nn.js';
import { maskedArgmax, wilson } from './dqn.js';
import { Rng, hashSeed } from '../core/rng.js';

// Disjoint seed sets (DR-05): validation and test seeds are never used for training.
export const VALIDATION_SEEDS = Array.from({ length: 40 }, (_, i) => 10001 + i);
export const TEST_SEEDS = Array.from({ length: 100 }, (_, i) => 20001 + i);
const reserved = s => (s >= 10001 && s <= 10040) || (s >= 20001 && s <= 20100);

export const BROWSER_PRESET = {
  timesteps: 50000, lr: 5e-4, bufferSize: 50000, batchSize: 64, gamma: 0.99,
  targetUpdate: 1000, trainFreq: 4, learningStarts: 1000,
  epsStart: 1.0, epsEnd: 0.05, epsFraction: 0.2,
  opponent: 'random-valid', dynamic: true, evalEvery: 5000, evalMatches: 10, seed: 1, hidden: [128, 128],
  turnLimit: 200,       // SRS FR-GC-13; the browser preset shortens matches so more episodes fit in a few minutes
  doubleDQN: true,      // van Hasselt et al. 2016: online net picks a', target net values it (web option; SB3 DQN is vanilla)
  maskTraining: false,   // SRS FR-RL-05: invalid -> WAIT + penalty. true = also mask exploration and greedy choice (web option)
};
export const SRS_PRESET = { ...BROWSER_PRESET, timesteps: 500000, lr: 1e-4, bufferSize: 100000, evalEvery: 25000, evalMatches: 20 };

export class DQNTrainer {
  constructor(params = {}) {
    this.p = { ...BROWSER_PRESET, ...params };
    const P = this.p;
    this.cfg = makeConfig({ dynamicObstacles: { enabled: P.dynamic }, match: { turnLimit: P.turnLimit } });
    this.env = new StrategyEnv(this.cfg, { opponent: P.opponent, side: 'alternate', mode: 'training' });
    this.q = new MLP([OBS_SIZE, ...P.hidden, N_ACTIONS], P.seed);
    this.target = this.q.clone();
    this.opt = new Adam(this.q, { lr: P.lr });
    this.rng = new Rng(hashSeed('dqn', P.seed));
    const N = P.bufferSize;
    this.buf = { obs: new Float32Array(N * OBS_SIZE), next: new Float32Array(N * OBS_SIZE), act: new Uint8Array(N), rew: new Float32Array(N), done: new Uint8Array(N), ptr: 0, size: 0 };
    this.t = 0;
    this.updates = 0;
    this.lossAvg = 0;
    this.episodes = [];      // { step, ret, len, outcome, invalid }
    this.evals = [];         // { step, winRate, lo, hi, meanLen, meanReturn, wins, draws, n }
    this.best = null;        // { step, winRate, weights }
    this.startEpisode();
  }

  epsilon() {
    const { epsStart, epsEnd, epsFraction, timesteps } = this.p;
    const span = timesteps * epsFraction;
    return this.t >= span ? epsEnd : epsStart + (epsEnd - epsStart) * (this.t / span);
  }

  trainingSeed() {
    let s;
    do s = 1 + this.rng.int(1_000_000); while (reserved(s));
    return s;
  }

  startEpisode() {
    const r = this.env.reset(this.trainingSeed());
    this.obs = r.obs; this.ret = 0; this.len = 0; this.inv = 0;
  }

  store(o, a, r, n, d) {
    const B = this.buf, i = B.ptr;
    B.obs.set(o, i * OBS_SIZE); B.next.set(n, i * OBS_SIZE); B.act[i] = a; B.rew[i] = r; B.done[i] = d ? 1 : 0;
    B.ptr = (i + 1) % this.p.bufferSize; B.size = Math.min(B.size + 1, this.p.bufferSize);
  }

  /** One gradient step on a random batch. */
  learn() {
    const { batchSize: Bn, gamma } = this.p, B = this.buf;
    const x = new Float32Array(Bn * OBS_SIZE), xn = new Float32Array(Bn * OBS_SIZE), idx = new Int32Array(Bn);
    for (let k = 0; k < Bn; k++) {
      const i = this.rng.int(B.size); idx[k] = i;
      x.set(B.obs.subarray(i * OBS_SIZE, (i + 1) * OBS_SIZE), k * OBS_SIZE);
      xn.set(B.next.subarray(i * OBS_SIZE, (i + 1) * OBS_SIZE), k * OBS_SIZE);
    }
    const qNext = this.target.forward(xn, Bn).at(-1);
    const qNextOnline = this.p.doubleDQN ? this.q.forward(xn, Bn).at(-1) : null;
    const acts = this.q.forward(x, Bn), qOut = acts.at(-1);
    const dOut = new Float32Array(Bn * N_ACTIONS);
    let loss = 0;
    for (let k = 0; k < Bn; k++) {
      const i = idx[k];
      let m;
      if (qNextOnline) { let best = 0; for (let a = 1; a < N_ACTIONS; a++) if (qNextOnline[k * N_ACTIONS + a] > qNextOnline[k * N_ACTIONS + best]) best = a; m = qNext[k * N_ACTIONS + best]; }
      else { m = -Infinity; for (let a = 0; a < N_ACTIONS; a++) m = Math.max(m, qNext[k * N_ACTIONS + a]); }
      const y = B.rew[i] + (B.done[i] ? 0 : gamma * m);
      const d = qOut[k * N_ACTIONS + B.act[i]] - y;
      loss += huber(d);
      dOut[k * N_ACTIONS + B.act[i]] = huberGrad(d);
    }
    this.opt.step(this.q.backward(acts, dOut, Bn));
    this.updates++;
    const l = loss / Bn;
    this.lossAvg = this.updates === 1 ? l : this.lossAvg * 0.98 + l * 0.02;
  }

  /** Run n environment steps (or until timesteps is reached). Returns true while training continues. */
  run(n) {
    const P = this.p;
    for (let k = 0; k < n && this.t < P.timesteps; k++) {
      const eps = this.epsilon();
      let a;
      if (P.maskTraining) {
        const mask = this.env.mask(), valid = []; for (let i = 0; i < N_ACTIONS; i++) if (mask[i]) valid.push(i);
        a = this.rng.next() < eps ? valid[this.rng.int(valid.length)] : maskedArgmax(this.q.predict(this.obs), mask);
      } else a = this.rng.next() < eps ? this.rng.int(N_ACTIONS) : argmax(this.q.predict(this.obs));
      const r = this.env.step(a);
      this.store(this.obs, a, r.reward, r.obs, r.terminated);    // truncated episodes still bootstrap
      this.ret += r.reward; this.len++; if (r.info.invalid) this.inv++;
      this.obs = r.obs;
      this.t++;
      if (this.t > P.learningStarts && this.t % P.trainFreq === 0) this.learn();
      if (this.t % P.targetUpdate === 0) this.target.copyFrom(this.q);
      if (r.terminated || r.truncated) {
        this.episodes.push({ step: this.t, ret: this.ret, len: this.len, outcome: r.info.outcome, invalid: this.inv / this.len, side: this.env.side });
        if (this.episodes.length > 4000) this.episodes.splice(0, 1000);
        this.startEpisode();
      }
      if (this.t % P.evalEvery === 0) this.evaluate();
    }
    return this.t < P.timesteps;
  }

  /** Greedy policy with the validity mask on validation seeds, both sides (FR-TR-04, FR-AI-02). */
  evaluate(n = this.p.evalMatches, seeds = VALIDATION_SEEDS, net = this.q) {
    const env = new StrategyEnv(this.cfg, { opponent: this.p.opponent, side: 'alternate', mode: 'eval' });
    let wins = 0, draws = 0, len = 0, ret = 0;
    for (let m = 0; m < n; m++) {
      let { obs, info } = env.reset(seeds[m % seeds.length]);
      let done = false, R = 0;
      while (!done) {
        const st = env.step(maskedArgmax(net.predict(obs), info.mask));
        obs = st.obs; info = st.info; R += st.reward; done = st.terminated || st.truncated;
        if (done) { if (st.info.outcome === 'win') wins++; else if (st.info.outcome === 'draw') draws++; len += env.state.turn; }
      }
      ret += R;
    }
    const score = wins + draws / 2, [lo, hi] = wilson(score, n);
    const e = { step: this.t, winRate: score / n, lo, hi, wins, draws, n, meanLen: len / n, meanReturn: ret / n };
    if (net === this.q) {
      this.evals.push(e);
      if (!this.best || e.winRate >= this.best.winRate) this.best = { step: this.t, winRate: e.winRate, weights: this.q.toJSON() };
    }
    return e;
  }

  /** Summary of the recent training episodes. */
  recent(k = 50) {
    const ep = this.episodes.slice(-k);
    if (!ep.length) return null;
    const wins = ep.filter(e => e.outcome === 'win').length, draws = ep.filter(e => e.outcome === 'draw').length;
    return {
      n: ep.length, winRate: (wins + draws / 2) / ep.length,
      ret: ep.reduce((a, e) => a + e.ret, 0) / ep.length,
      len: ep.reduce((a, e) => a + e.len, 0) / ep.length,
      invalid: ep.reduce((a, e) => a + e.invalid, 0) / ep.length,
    };
  }

  progress() {
    return {
      t: this.t, timesteps: this.p.timesteps, epsilon: this.epsilon(), loss: this.lossAvg, updates: this.updates,
      episodes: this.episodes.length + 0, recent: this.recent(), evals: this.evals.slice(),
      curve: this.episodeCurve(), best: this.best ? { step: this.best.step, winRate: this.best.winRate } : null,
    };
  }

  /** Training curve: moving averages over blocks of episodes. */
  episodeCurve(points = 60) {
    const ep = this.episodes;
    if (ep.length < 4) return [];
    const size = Math.max(4, Math.ceil(ep.length / points)), out = [];
    for (let i = 0; i < ep.length; i += size) {
      const blk = ep.slice(i, i + size);
      const w = blk.filter(e => e.outcome === 'win').length + blk.filter(e => e.outcome === 'draw').length / 2;
      out.push({ step: blk.at(-1).step, winRate: w / blk.length, ret: blk.reduce((a, e) => a + e.ret, 0) / blk.length, invalid: blk.reduce((a, e) => a + e.invalid, 0) / blk.length });
    }
    return out;
  }
}

function argmax(q) { let b = 0; for (let i = 1; i < q.length; i++) if (q[i] > q[b]) b = i; return b; }
