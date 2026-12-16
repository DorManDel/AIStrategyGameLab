// Headless match runner for scripted-vs-scripted matches (tests, spectator mode, Experiments view).

import { createMatch, endPhase, stateHash } from './game.js';
import { applyStrategicAction } from '../ai/actions.js';
import { POLICIES } from '../policies/scripted.js';

/** One AI phase for the active player: choose, execute (one strategic action), end phase. */
export function aiPhase(s, policyId) {
  const p = s.active;
  const action = POLICIES[policyId].choose(s, p);
  const res = applyStrategicAction(s, action, 'deploy');
  endPhase(s);
  return { player: p, ...res };
}

export function playMatch(cfg, seed, policyIds, { maxPhases = Infinity } = {}) {
  const s = createMatch(cfg, seed, { controllers: ['ai', 'ai'] });
  const actions = [];
  let phases = 0;
  while (!s.result && phases < maxPhases) {
    actions.push(aiPhase(s, policyIds[s.active]).action);
    phases++;
  }
  return { state: s, result: s.result, actions, hash: stateHash(s), truncated: !s.result };
}
