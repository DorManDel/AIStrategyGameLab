// Personal coach (an extra, outside the SRS): asks a trained model what it would do in the player's place, and
// why. The "why" is an occlusion test: each game feature in turn is set to zero and the model's preference for
// its choice is measured again; the features whose removal lowers it most are the reasons shown.

import { ACTIONS } from '../config.js';
import { extractFeatures, FEATURE_NAMES } from './features.js';
import { actionMask } from './actions.js';

export const ADVICE = {
  WAIT: 'Wait this phase (keep your Gold).',
  TRAIN_WORKER: 'Train a Worker at your Base.',
  TRAIN_SOLDIER: 'Train a Soldier at your Barracks.',
  BUILD_BARRACKS: 'Build a Barracks with a Worker.',
  BUILD_TOWER: 'Build a Tower near your Base.',
  EXPAND: 'Send an idle Worker to a Gold node.',
  ATTACK_UNITS: 'Send your Soldiers at the nearest enemy units.',
  ATTACK_BASE: 'Send your Soldiers at the enemy Base.',
  DEFEND: 'Bring your Soldiers back to guard your Base.',
  RETREAT: 'Pull your Soldiers back before they are lost.',
};
const GAME_FEATURES = 30;                  // the action mask is not a reason

/** net: an MLP (41 inputs, 10 Q-values). Returns { best, ranked: [{action, q}], why: [{feature, value, drop}] }. */
export function coachAdvice(s, p, net) {
  const x = Array.from(extractFeatures(s, p)), mask = actionMask(s, p);
  const q = Array.from(net.predict(x));
  const ranked = q.map((v, a) => ({ action: ACTIONS[a], a, q: v })).filter(r => mask[r.a]).sort((u, v) => v.q - u.q);
  const best = ranked[0], second = ranked[1];
  const margin = y => (second ? y[best.a] - y[second.a] : y[best.a]);
  const base = margin(q), why = [];
  for (let i = 0; i < GAME_FEATURES; i++) {
    if (x[i] === 0) continue;
    const z = x.slice(); z[i] = 0;
    why.push({ feature: FEATURE_NAMES[i], value: x[i], drop: base - margin(Array.from(net.predict(z))) });
  }
  why.sort((u, v) => v.drop - u.drop);
  return { best, ranked: ranked.slice(0, 3), why: why.filter(w => w.drop > 0).slice(0, 3) };
}
