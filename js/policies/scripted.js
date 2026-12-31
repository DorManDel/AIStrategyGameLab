// Scripted opponents Random-Valid, Rush and Turtle (SRS Table 11, FR-OP-01..04).
// They use the same action space and Action Executor as the agent (FR-OP-02).
// These are fixed rule-based policies. None of them is a trained model.

import { A } from '../config.js';
import { own, baseOf, opponent, countKind } from '../core/game.js';
import { manhattan } from '../pathfinding/astar.js';
import { actionMask } from '../ai/actions.js';
import { Rng, hashSeed } from '../core/rng.js';
import { EXTRA_POLICIES } from './extra.js';

/** First valid action of a priority list wins; WAIT otherwise. */
function firstValid(mask, list) {
  for (const [cond, action] of list) if (cond() && mask[action]) return action;
  return A.WAIT;
}

export const POLICIES = {
  'random-valid': {
    name: 'Random-Valid',
    description: 'Chooses uniformly among currently valid actions.',
    choose(s, p) {
      const mem = s.players[p].memory;
      mem.rng ??= new Rng(hashSeed('random-valid', s.seed, p)).s;
      const r = new Rng(mem.rng);
      const mask = actionMask(s, p);
      const valid = mask.map((v, i) => (v ? i : -1)).filter(i => i >= 0);
      const a = valid[r.int(valid.length)];
      mem.rng = r.s;
      return a;
    },
  },
  rush: {
    name: 'Rush',
    description: 'BUILD_BARRACKS if none; TRAIN_WORKER until 4 Workers; ATTACK_BASE with ≥3 Soldiers; TRAIN_SOLDIER. Never DEFEND or RETREAT.',
    choose(s, p) {
      const mask = actionMask(s, p);
      return firstValid(mask, [
        [() => countKind(s, p, 'barracks') === 0, A.BUILD_BARRACKS],
        [() => countKind(s, p, 'worker') < 4, A.TRAIN_WORKER],
        [() => countKind(s, p, 'soldier') >= 3, A.ATTACK_BASE],   // queued Soldiers count too (W-10)
        [() => true, A.TRAIN_SOLDIER],
      ]);
    },
  },
  turtle: {
    name: 'Turtle',
    description: 'DEFEND if enemy Soldiers within 5 cells; TRAIN_WORKER until 6; EXPAND; BUILD_TOWER until 2; BUILD_BARRACKS if none; TRAIN_SOLDIER until 8; ATTACK_BASE with ≥8; RETREAT when <3 remain after an attack.',
    choose(s, p) {
      const mem = s.players[p].memory;
      const mask = actionMask(s, p);
      const base = baseOf(s, p);
      const soldiers = own(s, p, 'soldier').length;
      const threat = own(s, opponent(p), 'soldier').some(e => manhattan(e.cell, base.cell, s.map.width) <= 5);
      const a = firstValid(mask, [
        [() => threat, A.DEFEND],
        [() => countKind(s, p, 'worker') < 6, A.TRAIN_WORKER],
        [() => true, A.EXPAND],
        [() => countKind(s, p, 'tower') < 2, A.BUILD_TOWER],
        [() => countKind(s, p, 'barracks') === 0, A.BUILD_BARRACKS],
        [() => countKind(s, p, 'soldier') < 8, A.TRAIN_SOLDIER],
        [() => countKind(s, p, 'soldier') >= 8, A.ATTACK_BASE],   // queued Soldiers count too (W-10)
        [() => mem.attacked && soldiers < 3, A.RETREAT],
      ]);
      if (a === A.ATTACK_BASE) mem.attacked = true;
      if (a === A.RETREAT) mem.attacked = false;
      return a;
    },
  },
};

// Extension opponents outside Table 11 (Warlord): playable and usable in training, not part of the SRS evaluation.
Object.assign(POLICIES, EXTRA_POLICIES);

export const POLICY_IDS = Object.keys(POLICIES);
