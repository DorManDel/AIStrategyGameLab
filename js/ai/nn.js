// Minimal multilayer perceptron with ReLU hidden layers, Huber loss and Adam, in plain JavaScript.
// Used by the in-browser DQN trainer. Weights are stored row-major: W[l][j * fanIn + i].

import { Rng, hashSeed } from '../core/rng.js';

export class MLP {
  constructor(layers, seed = 1) {
    this.layers = layers.slice();
    const r = new Rng(hashSeed('mlp', seed));
    const gauss = () => { const u = Math.max(r.next(), 1e-12), v = r.next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    this.W = []; this.b = [];
    for (let l = 1; l < layers.length; l++) {
      const fanIn = layers[l - 1], fanOut = layers[l];
      // He initialisation for ReLU layers, smaller scale for the output layer
      const scale = l === layers.length - 1 ? Math.sqrt(1 / fanIn) * 0.5 : Math.sqrt(2 / fanIn);
      const w = new Float32Array(fanIn * fanOut);
      for (let k = 0; k < w.length; k++) w[k] = gauss() * scale;
      this.W.push(w); this.b.push(new Float32Array(fanOut));
    }
  }

  get paramCount() { return this.W.reduce((a, w, l) => a + w.length + this.b[l].length, 0); }

  copyFrom(o) { for (let l = 0; l < this.W.length; l++) { this.W[l].set(o.W[l]); this.b[l].set(o.b[l]); } }
  clone() { const m = new MLP(this.layers, 0); m.copyFrom(this); return m; }

  /** Forward pass for a batch. x: Float32Array(B * in). Returns activations per layer (keeps them for backward). */
  forward(x, B) {
    const acts = [x];
    let a = x;
    for (let l = 0; l < this.W.length; l++) {
      const nIn = this.layers[l], nOut = this.layers[l + 1], W = this.W[l], bias = this.b[l];
      const out = new Float32Array(B * nOut);
      const last = l === this.W.length - 1;
      for (let n = 0; n < B; n++) {
        const xo = n * nIn, oo = n * nOut;
        for (let j = 0; j < nOut; j++) {
          let z = bias[j];
          const wo = j * nIn;
          for (let i = 0; i < nIn; i++) z += W[wo + i] * a[xo + i];
          out[oo + j] = last || z > 0 ? z : 0;
        }
      }
      acts.push(out);
      a = out;
    }
    return acts;
  }

  predict(x) { const a = this.forward(Float32Array.from(x), 1); return a[a.length - 1]; }

  /**
   * Backward pass from the gradient of the loss w.r.t. the outputs (dOut: Float32Array(B * out)).
   * Returns gradients { gW, gb } averaged over the batch.
   */
  backward(acts, dOut, B) {
    const L = this.W.length;
    const gW = this.W.map(w => new Float32Array(w.length));
    const gb = this.b.map(b => new Float32Array(b.length));
    let delta = dOut;
    for (let l = L - 1; l >= 0; l--) {
      const nIn = this.layers[l], nOut = this.layers[l + 1], W = this.W[l], aIn = acts[l];
      const gw = gW[l], gbl = gb[l];
      const next = l > 0 ? new Float32Array(B * nIn) : null;
      for (let n = 0; n < B; n++) {
        const xo = n * nIn, oo = n * nOut;
        for (let j = 0; j < nOut; j++) {
          const d = delta[oo + j];
          if (d === 0) continue;
          gbl[j] += d;
          const wo = j * nIn;
          for (let i = 0; i < nIn; i++) {
            gw[wo + i] += d * aIn[xo + i];
            if (next) next[xo + i] += d * W[wo + i];
          }
        }
      }
      if (next) {
        // ReLU derivative of the previous layer's output
        const aPrev = acts[l];
        for (let k = 0; k < next.length; k++) if (aPrev[k] <= 0) next[k] = 0;
      }
      delta = next;
    }
    const inv = 1 / B;
    for (let l = 0; l < L; l++) { for (let k = 0; k < gW[l].length; k++) gW[l][k] *= inv; for (let k = 0; k < gb[l].length; k++) gb[l][k] *= inv; }
    return { gW, gb };
  }

  toJSON() {
    return { format: 'asgl-mlp-v1', layers: this.layers, activation: 'relu', W: this.W.map(w => Array.from(w)), b: this.b.map(b => Array.from(b)) };
  }
  static fromJSON(j) {
    const m = new MLP(j.layers, 0);
    j.W.forEach((w, l) => m.W[l].set(w)); j.b.forEach((b, l) => m.b[l].set(b));
    return m;
  }
}

/** Adam optimiser with optional gradient-norm clipping (SB3 DQN clips at 10). */
export class Adam {
  constructor(net, { lr = 1e-4, beta1 = 0.9, beta2 = 0.999, eps = 1e-8, maxGradNorm = 10 } = {}) {
    Object.assign(this, { net, lr, beta1, beta2, eps, maxGradNorm, t: 0 });
    this.mW = net.W.map(w => new Float32Array(w.length)); this.vW = net.W.map(w => new Float32Array(w.length));
    this.mb = net.b.map(b => new Float32Array(b.length)); this.vb = net.b.map(b => new Float32Array(b.length));
  }
  step({ gW, gb }) {
    let norm = 0;
    for (const g of [...gW, ...gb]) for (let k = 0; k < g.length; k++) norm += g[k] * g[k];
    norm = Math.sqrt(norm);
    const clip = norm > this.maxGradNorm ? this.maxGradNorm / norm : 1;
    this.t++;
    const { beta1: b1, beta2: b2, eps } = this;
    const lrT = this.lr * Math.sqrt(1 - b2 ** this.t) / (1 - b1 ** this.t);
    const upd = (p, g, m, v) => {
      for (let k = 0; k < p.length; k++) {
        const gk = g[k] * clip;
        m[k] = b1 * m[k] + (1 - b1) * gk;
        v[k] = b2 * v[k] + (1 - b2) * gk * gk;
        p[k] -= lrT * m[k] / (Math.sqrt(v[k]) + eps);
      }
    };
    for (let l = 0; l < this.net.W.length; l++) { upd(this.net.W[l], gW[l], this.mW[l], this.vW[l]); upd(this.net.b[l], gb[l], this.mb[l], this.vb[l]); }
    return norm;
  }
}

/** Huber (smooth L1) loss derivative, delta = 1. */
export const huberGrad = d => (d > 1 ? 1 : d < -1 ? -1 : d);
export const huber = d => (Math.abs(d) <= 1 ? 0.5 * d * d : Math.abs(d) - 0.5);
