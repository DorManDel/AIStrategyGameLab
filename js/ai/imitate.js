// Imitation of a human player: a human phase is a list of orders to single units, not one of the 10 strategic
// actions. This maps a phase to the strategic action that is closest to what the player did, so the phase can be
// used as a demonstration (DQN learning from demonstrations). The game rules are unchanged; this only labels data.
//
// The most decisive order of the phase sets the label: ATTACK_BASE > ATTACK_UNITS > BUILD_BARRACKS > BUILD_TOWER >
// TRAIN_SOLDIER > TRAIN_WORKER > EXPAND (gather) > DEFEND (Soldiers sent within 4 cells of the own Base).
// A phase with no orders is WAIT. Moves elsewhere have no strategic counterpart: such a phase gives null (not used).
// Call it before the phase's simulation (targets must still exist): at phase start or before endPhase.

import { A } from '../config.js';
import { entityById, baseOf } from '../core/game.js';
import { manhattan } from '../pathfinding/astar.js';

const ORDER = [A.ATTACK_BASE, A.ATTACK_UNITS, A.BUILD_BARRACKS, A.BUILD_TOWER, A.TRAIN_SOLDIER, A.TRAIN_WORKER, A.EXPAND, A.DEFEND];

/** One command -> strategic action id, or null. */
export function commandAction(s, p, cmd) {
  switch (cmd?.type) {
    case 'attack': {
      const t = entityById(s, cmd.targetId);
      if (!t || t.owner === p) return null;
      return t.kind === 'base' ? A.ATTACK_BASE : A.ATTACK_UNITS;
    }
    case 'build': return cmd.structure === 'barracks' ? A.BUILD_BARRACKS : cmd.structure === 'tower' ? A.BUILD_TOWER : null;
    case 'train': {
      const st = entityById(s, cmd.structureId);
      return st?.kind === 'base' ? A.TRAIN_WORKER : st?.kind === 'barracks' ? A.TRAIN_SOLDIER : null;
    }
    case 'gather': return A.EXPAND;
    case 'move': {
      const base = baseOf(s, p);
      const soldiers = (cmd.unitIds || []).map(id => entityById(s, id)).filter(e => e?.kind === 'soldier');
      return base && soldiers.length && manhattan(cmd.dest, base.cell, s.map.width) <= 4 ? A.DEFEND : null;
    }
  }
  return null;
}

/** A human phase (its commands) -> the strategic action that best describes it, or null when none does. */
export function humanAction(s, p, cmds) {
  if (!cmds?.length) return A.WAIT;
  const acts = new Set(cmds.map(c => commandAction(s, p, c)).filter(a => a !== null));
  for (const a of ORDER) if (acts.has(a)) return a;
  return null;
}
