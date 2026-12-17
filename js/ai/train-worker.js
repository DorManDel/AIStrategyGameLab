// Web Worker: runs the DQN trainer off the main thread and reports progress.
// Messages in:  { type: 'start', params } | { type: 'pause' } | { type: 'resume' } | { type: 'stop' }
// Messages out: { type: 'progress', progress } | { type: 'done', progress, model, best } | { type: 'error', message }

import { DQNTrainer } from './dqn-trainer.js';
import { MLP } from './nn.js';

let trainer = null, paused = false, stopped = false, last = 0;

function loop() {
  if (!trainer || stopped) return;
  if (paused) { setTimeout(loop, 120); return; }
  try {
    const t0 = performance.now();
    let more = true;
    while (more && performance.now() - t0 < 250) more = trainer.run(100);
    const now = performance.now();
    if (now - last > 300 || !more) {
      last = now;
      postMessage({ type: 'progress', progress: { ...trainer.progress(), stepsPerSec: rate(now) } });
    }
    if (!more) { finish(); return; }
    setTimeout(loop, 0);
  } catch (err) {
    postMessage({ type: 'error', message: String(err && err.stack || err) });
  }
}

let rateT = 0, rateSteps = 0, rateVal = 0;
function rate(now) {
  if (!rateT) { rateT = now; rateSteps = trainer.t; return 0; }
  if (now - rateT > 1000 && trainer.t > rateSteps) { rateVal = (trainer.t - rateSteps) / ((now - rateT) / 1000); rateT = now; rateSteps = trainer.t; }
  return rateVal;
}

function finish() {
  // Final check of the best checkpoint on 20 validation matches (the 10-match evaluations are noisy).
  if (!trainer.best) trainer.evaluate();
  const bestNet = MLP.fromJSON(trainer.best.weights);
  const final = trainer.evaluate(20, undefined, bestNet);
  postMessage({ type: 'done', progress: trainer.progress(), model: trainer.q.toJSON(), best: trainer.best, final, params: trainer.p });
  trainer = null;
}

onmessage = e => {
  const m = e.data;
  if (m.type === 'start') { trainer = new DQNTrainer(m.params); paused = false; stopped = false; rateT = 0; loop(); }
  else if (m.type === 'pause') paused = true;
  else if (m.type === 'resume') paused = false;
  else if (m.type === 'stop') { if (trainer) finish(); stopped = true; }
};
