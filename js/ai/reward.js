// M6 RewardCalculator: exact SRS 4.5.4 formula with configurable parameters (FR-RL-06..08).
//
// r = λ·(γ·Φ(s') − Φ(s)) + r_time + r_invalid + r_terminal
// Φ(s) = wE·E + wA·A + wS·S + wB·B, and Φ = 0 in terminal states.

import { own, baseOf, opponent, isUnit, isStructure } from '../core/game.js';

const ratio = (a, b) => (a - b) / Math.max(a + b, 1);

/** Raw advantage inputs for player p from a game state. */
export function advantageInputs(s, p) {
  const q = opponent(p);
  const value = (pl, pred) => own(s, pl).filter(pred).reduce((a, e) => {
    const spec = s.cfg.units[e.kind] || s.cfg.structures[e.kind];
    return a + spec.cost * e.hp / e.maxHp;
  }, 0);
  const st = e => isStructure(e) && e.kind !== 'base' && !e.building;   // under construction: 0 in Phi (P-10)
  return {
    I_own: s.players[p].lastIncome, I_opp: s.players[q].lastIncome,
    V_own: value(p, isUnit), V_opp: value(q, isUnit),
    T_own: value(p, st), T_opp: value(q, st),
    B_own: baseOf(s, p)?.hp ?? 0, B_opp: baseOf(s, q)?.hp ?? 0,
    B_max: s.cfg.structures.base.hp,
    terminal: !!s.result,
  };
}

/** Φ and its components from raw inputs. */
export function potential(inp, w) {
  if (inp.terminal) return { E: 0, A: 0, S: 0, B: 0, phi: 0 };
  const E = ratio(inp.I_own, inp.I_opp);
  const Av = ratio(inp.V_own, inp.V_opp);
  const S = ratio(inp.T_own, inp.T_opp);
  const B = (inp.B_own - inp.B_opp) / inp.B_max;
  return { E, A: Av, S, B, phi: w.E * E + w.A * Av + w.S * S + w.B * B };
}

/**
 * Reward for one decision step.
 * @param before advantage inputs for s
 * @param after  advantage inputs for s'
 * @param opts { lambda, gamma, phiWeights, timeCost, invalidPenalty, win, loss, draw, invalid, outcome: 'win'|'loss'|'draw'|null }
 */
export function computeReward(before, after, opts) {
  const p0 = potential(before, opts.phiWeights);
  const p1 = potential(after, opts.phiWeights);
  const shaped = opts.lambda * (opts.gamma * p1.phi - p0.phi);
  const rTime = opts.timeCost;
  const rInvalid = opts.invalid ? opts.invalidPenalty : 0;
  const rTerminal = opts.outcome === 'win' ? opts.win : opts.outcome === 'loss' ? opts.loss : opts.outcome === 'draw' ? opts.draw : 0;
  return { phiBefore: p0, phiAfter: p1, shaped, rTime, rInvalid, rTerminal, total: shaped + rTime + rInvalid + rTerminal };
}

/** Win/lose-only baseline used in experiments: λ = 0 and r_time = 0. */
export function baselineOptions(opts) {
  return { ...opts, lambda: 0, timeCost: 0 };
}
