// Extra scripted opponent, outside SRS Table 11: a harder rule-based sparring partner for training and for play.
// It uses the same 10 actions and the same Action Executor as every other player (as FR-OP-02 asks of the SRS
// opponents), but it is NOT one of the SRS opponents: the project's evaluation (FR-OP-01..04, the nightly
// scorecard) keeps Random-Valid, Rush and Turtle. scripted.js adds it to POLICIES, marked extension: true.

import { A } from '../config.js';
import { own, baseOf, opponent, countKind } from '../core/game.js';
import { manhattan } from '../pathfinding/astar.js';
import { actionMask } from '../ai/actions.js';

function firstValid(mask, list) {
  for (const [cond, action] of list) if (cond() && mask[action]) return action;
  return A.WAIT;
}

export const EXTRA_POLICIES = {};

EXTRA_POLICIES.warlord = {
  name: 'Warlord (extra)',
  extension: true,
  description: 'Extra opponent, not in SRS Table 11. Reads the board and never repeats an order already running: DEFEND when enemy Soldiers within 7 cells of the Base ' +
    'match its own there, and trains Soldiers first while they outnumber them; 4 Workers kept busy (EXPAND), then a Barracks; ' +
    'ATTACK_BASE with a lead of 2+ Soldiers (4+ in all), or with 3+ after turn 150; ATTACK_UNITS when it outnumbers an enemy army within 6 cells; ' +
    'a Tower once the enemy has 3+ Soldiers; up to 7 Workers once it has 2+ Soldiers; RETREAT when an attack falls below half the enemy army.',
  choose(s, p) {
    const mem = s.players[p].memory;
    const mask = actionMask(s, p);
    const W = s.map.width, q = opponent(p);
    const base = baseOf(s, p), enemyBase = baseOf(s, q);
    const mine = own(s, p, 'soldier'), theirs = own(s, q, 'soldier');
    const near = (list, cell, d) => list.filter(e => manhattan(e.cell, cell, W) <= d).length;
    const threat = near(theirs, base.cell, 7);
    const home = near(mine, base.cell, 7);
    const soldiers = countKind(s, p, 'soldier');              // queued ones too, as the SRS opponents count them
    const lead = mine.length - theirs.length;
    const fieldEnemy = theirs.length > 0 && theirs.some(e => mine.some(m => manhattan(m.cell, e.cell, W) <= 6));
    const late = s.turn >= 150;
    // Orders persist, so an order already given is not repeated: the phase goes to the economy or the army instead.
    const notOn = (type, mode) => mine.some(e => e.order?.type !== type || (mode && e.order?.mode !== mode));

    const a = firstValid(mask, [
      [() => threat > 0 && threat >= home && mine.length > 0 && notOn('defend'), A.DEFEND],
      [() => mem.attacking && mine.length * 2 < theirs.length && notOn('retreat'), A.RETREAT],
      [() => threat > home, A.TRAIN_SOLDIER],                   // under attack: the army first
      [() => countKind(s, p, 'worker') < 4, A.TRAIN_WORKER],
      [() => true, A.EXPAND],                                   // valid only when a Worker is idle
      [() => countKind(s, p, 'barracks') === 0, A.BUILD_BARRACKS],
      [() => mine.length >= 4 && lead >= 2 && !!enemyBase && notOn('attack', 'base'), A.ATTACK_BASE],
      [() => late && mine.length >= 3 && notOn('attack', 'base'), A.ATTACK_BASE],
      [() => fieldEnemy && lead >= 1 && notOn('attack'), A.ATTACK_UNITS],
      [() => theirs.length >= 3 && countKind(s, p, 'tower') < 1, A.BUILD_TOWER],
      [() => countKind(s, p, 'worker') < 7 && soldiers >= 2, A.TRAIN_WORKER],
      [() => true, A.TRAIN_SOLDIER],
    ]);
    if (a === A.ATTACK_BASE || a === A.ATTACK_UNITS) mem.attacking = true;
    if (a === A.RETREAT || a === A.DEFEND) mem.attacking = false;
    return a;
  },
};
