// Win-probability meter (an extra, outside the SRS): a small network trained on the collected games
// (tools/train-winprob.mjs) reads the 30 game features of each side and says how likely Blue is to win.
// Both views are combined, so the two chances always add up to 100%.

import { extractFeatures } from './features.js';
import { MLP } from './nn.js';

export const WINPROB_INPUTS = 30;          // the game features without the action mask
let net = null, meta = null, loading = null;

export function loadWinProb(base = '') {
  loading ??= fetch(`${base}models/winprob.json`, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).then(j => {
    if (j?.kind === 'winprob') { net = MLP.fromJSON(j); meta = j; }
    return !!net;
  }).catch(() => false);
  return loading;
}
export const winProbInfo = () => meta && { games: meta.games, accuracy: meta.heldOut?.all?.accuracy, byTurn: meta.heldOut?.byTurn, trainedAt: meta.trainedAt };

const sig = z => 1 / (1 + Math.exp(-z));
/** Chance (0-1) that player 0 (Blue) wins from this state, or null before the model is loaded. */
export function winProb(s, model = net) {
  if (!model) return null;
  if (s.result) return s.result.winner === 0 ? 1 : s.result.winner === 1 ? 0 : 0.5;
  const p0 = sig(model.predict(Array.from(extractFeatures(s, 0)).slice(0, WINPROB_INPUTS))[0]);
  const p1 = sig(model.predict(Array.from(extractFeatures(s, 1)).slice(0, WINPROB_INPUTS))[0]);
  return (p0 + (1 - p1)) / 2;
}
