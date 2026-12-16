// Educational DQN forward pass: 41 inputs -> 128 -> 128 -> 10 (SRS 4.5.5 "2 x 128 MLP").
//
// IMPORTANT: the weights are seeded random numbers. They have NOT been trained.
// The Q-values produced here are SYNTHETIC and only illustrate how a forward pass
// and masked greedy action selection (FR-AI-02, FR-AI-07) work. No Gymnasium or
// Stable-Baselines3 code runs in the browser.

import { Rng, hashSeed } from '../core/rng.js';

export const LAYERS = [41, 128, 128, 10];

export function paramCount(layers = LAYERS) {
  let n = 0;
  for (let i = 1; i < layers.length; i++) n += layers[i - 1] * layers[i] + layers[i];
  return n;
}

export function makeSyntheticNetwork(seed = 7, layers = LAYERS) {
  const r = new Rng(hashSeed('synthetic-dqn', seed));
  const gauss = () => { const u = Math.max(r.next(), 1e-9), v = r.next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const W = [], b = [];
  for (let l = 1; l < layers.length; l++) {
    const fanIn = layers[l - 1], scale = Math.sqrt(2 / fanIn);
    W.push(Array.from({ length: layers[l] }, () => Float32Array.from({ length: fanIn }, () => gauss() * scale)));
    b.push(Float32Array.from({ length: layers[l] }, () => gauss() * 0.05));
  }
  return { layers, W, b, seed, synthetic: true };
}

/** Forward pass with ReLU hidden layers. Returns activations per layer; last layer = Q-values. */
export function forward(net, x) {
  const acts = [Float32Array.from(x)];
  for (let l = 0; l < net.W.length; l++) {
    const prev = acts[l], out = new Float32Array(net.W[l].length);
    for (let j = 0; j < out.length; j++) {
      let z = net.b[l][j];
      const w = net.W[l][j];
      for (let i = 0; i < prev.length; i++) z += w[i] * prev[i];
      out[j] = l < net.W.length - 1 ? Math.max(0, z) : z;
    }
    acts.push(out);
  }
  return acts;
}

/** Masked greedy choice: highest Q among valid actions, ties -> lowest action number. */
export function maskedArgmax(q, mask) {
  let best = -1;
  for (let i = 0; i < q.length; i++) {
    if (!mask[i]) continue;
    if (best < 0 || q[i] > q[best]) best = i;
  }
  return best < 0 ? 0 : best;
}

/** ε-greedy schedule used in SB3 DQN: linear from start to end over the first fraction of steps. */
export function epsilonAt(step, total, start = 1, end = 0.05, fraction = 0.2) {
  const span = total * fraction;
  return step >= span ? end : start + (end - start) * (step / span);
}

/** Wilson score interval for a proportion (FR-TR-11). */
export function wilson(successes, n, z = 1.96) {
  if (n <= 0) return [0, 0];
  const p = successes / n, z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}
