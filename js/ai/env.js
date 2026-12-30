// M6 StrategyEnv in JavaScript: a Gymnasium-style wrapper around the game core (SRS 4.5.1).
//
//   reset(seed)  -> { obs, info }
//   step(action) -> { obs, reward, terminated, truncated, info }
//
// One step = one strategic action of the agent in its own phase, then the opponent's phase
// (FR-RL-01). Observation: 41 values in [0, 1] (FR-RL-02). Action space: Discrete(10).
// Training mode: an invalid action is executed as WAIT and penalised (FR-RL-05).
// This mirrors the interface proposed for the Python implementation; it is not that implementation.

import { createMatch, endPhase } from '../core/game.js';
import { applyStrategicAction, actionMask } from './actions.js';
import { extractFeatures } from './features.js';
import { advantageInputs, computeReward } from './reward.js';
import { POLICIES } from '../policies/scripted.js';
import { hashSeed } from '../core/rng.js';

export const OBS_SIZE = 41;
export const N_ACTIONS = 10;

export class StrategyEnv {
  /**
   * @param cfg       game configuration (makeConfig())
   * @param opts.opponent   scripted policy id for the other side
   * @param opts.side       0, 1 or 'alternate' (the agent plays both sides, SRS 4.5.5)
   * @param opts.mode       'training' (invalid -> WAIT + penalty) or 'eval'
   * @param opts.maxSteps   optional external step cap -> truncated (FR-RL-17)
   * @param opts.reward     reward parameters (defaults to cfg.reward)
   */
  constructor(cfg, opts = {}) {
    this.cfg = cfg;
    // one id, or several separated by commas: then each match draws one from its seed (uniform, as M6's OpponentSampler)
    this.pool = String(opts.opponent || 'random-valid').split(',').map(x => x.trim()).filter(Boolean);
    this.opponent = this.pool[0];
    this.sideMode = opts.side ?? 'alternate';
    this.mode = opts.mode || 'training';
    this.maxSteps = opts.maxSteps || Infinity;
    this.reward = opts.reward || cfg.reward;
    this.episodes = 0;
    this.state = null;
  }

  reset(seed) {
    this.side = this.sideMode === 'alternate' ? this.episodes % 2 : this.sideMode;
    this.episodes++;
    this.seed = seed;
    if (this.pool.length > 1) this.opponent = this.pool[hashSeed(seed, 'opponent') % this.pool.length];
    this.steps = 0;
    this.invalid = 0;
    this.state = createMatch(this.cfg, seed, { controllers: ['ai', 'ai'] });
    // If the agent is Player 2, the opponent plays the first phase.
    if (this.side === 1) this.opponentPhase();
    return { obs: extractFeatures(this.state, this.side), info: this.info() };
  }

  opponentPhase() {
    const s = this.state;
    if (s.result || s.active === this.side) return;
    applyStrategicAction(s, POLICIES[this.opponent].choose(s, s.active), 'deploy');
    endPhase(s);
  }

  mask() { return actionMask(this.state, this.side); }

  info(extra = {}) {
    return { mask: this.mask(), side: this.side, turn: this.state.turn, result: this.state.result, opponent: this.opponent, ...extra };
  }

  step(action) {
    const s = this.state, p = this.side;
    const before = advantageInputs(s, p);
    const res = applyStrategicAction(s, action, this.mode === 'training' ? 'training' : 'deploy');
    if (res.invalid) this.invalid++;
    endPhase(s);
    this.opponentPhase();
    this.steps++;
    const terminated = !!s.result;
    const truncated = !terminated && this.steps >= this.maxSteps;
    const after = advantageInputs(s, p);
    const outcome = terminated ? (s.result.winner === p ? 'win' : s.result.winner < 0 ? 'draw' : 'loss') : null;
    const r = computeReward(before, after, { ...this.reward, invalid: res.invalid, outcome });
    return {
      obs: extractFeatures(s, p), reward: r.total, terminated, truncated,
      info: this.info({ invalid: res.invalid, executed: res.executed, outcome, components: r }),
    };
  }
}
