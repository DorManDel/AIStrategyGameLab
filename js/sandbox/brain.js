// A trained model as the commander of a Sandbox army (OUTSIDE the SRS, like the whole Sandbox).
// The model was trained on the assignment's game: 41 features in, one of 10 strategic actions out. The Sandbox
// is a different engine, so this adapter builds the closest version of those 41 features from the Sandbox state
// (the "enemy" is the nearest living enemy army, or the horde in co-op) and turns the chosen action into a
// Sandbox decision. It is an approximation: the model never saw this world, so expect a recognisable style rather
// than its full strength.

const A = { WAIT: 0, TRAIN_WORKER: 1, TRAIN_SOLDIER: 2, BUILD_BARRACKS: 3, BUILD_TOWER: 4, EXPAND: 5, ATTACK_UNITS: 6, ATTACK_BASE: 7, DEFEND: 8, RETREAT: 9 };
const FIGHTER_KINDS = ['soldier', 'archer', 'knight', 'catapult'];
export const BRAIN_ACTIONS = Object.keys(A);
const clip = v => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const md = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** The 10-action mask in the Sandbox: what this army could do now. No Barracks (fighters train at the castle) and no
 *  EXPAND (Workers dig by themselves). At most 8 Workers: Sandbox income is slower, and 12 left no Gold for an army. */
export function sandboxMask(s, f, costs) {
  const mine = s.entities.filter(e => e.owner === f.id);
  const workers = mine.filter(e => e.kind === 'worker').length, army = mine.filter(e => FIGHTER_KINDS.includes(e.kind)).length;
  const towers = mine.filter(e => e.kind === 'tower').length;
  const foes = s.entities.some(e => e.hp > 0 && e.owner !== f.id && (e.owner < 0 || s.factions[e.owner].team !== f.team) && e.kind !== 'base' && e.kind !== 'tower');
  return [1, +(f.gold >= costs.worker && workers < 8), +(f.gold >= costs.soldier && army < 12), 0, +(f.gold >= costs.tower && towers < 3 && army >= 1),
    0, +(army >= 1 && foes), +(army >= 1), +(army >= 1), +(army >= 1)];
}

/** The 41 features of SRS Table 8, as close as the Sandbox allows. */
export function sandboxFeatures(s, f, costs, mask) {
  const L = s.W + s.H;
  const enemyOf = o => o.owner !== f.id && (o.owner < 0 || s.factions[o.owner].team !== f.team);
  const base = s.entities.find(e => e.kind === 'base' && e.owner === f.id);
  const enemyBases = s.entities.filter(e => e.kind === 'base' && enemyOf(e));
  const eb = enemyBases.sort((a, b) => md(a, base) - md(b, base))[0] || null;
  const q = eb ? s.factions[eb.owner] : null;                      // the nearest enemy army; null: only the horde
  const mine = s.entities.filter(e => e.owner === f.id);
  const theirs = s.entities.filter(e => (q ? e.owner === q.id : e.owner < 0));
  const fighters = l => l.filter(e => FIGHTER_KINDS.includes(e.kind) || e.kind === 'monster');
  const myArmy = fighters(mine), enArmy = fighters(theirs);
  const hp = l => l.reduce((a, e) => a + e.hp, 0);
  const mines = []; for (let i = 0; i < s.W * s.H; i++) if (s.terrain[i] === 4 && s.gold[i] > 0) mines.push(i);
  const goldLeft = mines.reduce((a, i) => a + s.gold[i], 0);
  const enemyUnits = s.entities.filter(e => enemyOf(e) && e.kind !== 'base' && e.kind !== 'tower');
  const nearestEnemy = enemyUnits.length ? Math.min(...enemyUnits.map(e => md(e, base))) : Infinity;
  const nearestSoldier = eb && myArmy.length ? Math.min(...myArmy.map(e => md(e, eb))) : Infinity;
  const enemyNear = enemyUnits.filter(e => e.kind !== 'worker' && md(e, base) <= 5).length;
  let spread = 0;
  if (myArmy.length >= 2) {
    const cx = myArmy.reduce((a, e) => a + e.x, 0) / myArmy.length, cy = myArmy.reduce((a, e) => a + e.y, 0) / myArmy.length;
    spread = myArmy.reduce((a, e) => a + Math.abs(e.x - cx) + Math.abs(e.y - cy), 0) / myArmy.length;
  }
  const d = eb ? md(base, eb) : Infinity;
  const v = [
    f.gold / 1000, (q ? q.gold : 0) / 1000, Math.min(1, (f.income || 0) / 120), Math.min(1, (q?.income || 0) / 120),
    Math.min(1, mines.length / 6), goldLeft / Math.max(1, s.goldStart || goldLeft),
    mine.filter(e => e.kind === 'worker').length / 12, myArmy.length / 12, theirs.filter(e => e.kind === 'worker').length / 12, enArmy.length / 12,
    hp(myArmy) / (12 * 60), hp(enArmy) / (12 * 60),
    0, f.attacking ? 1 : 0,
    1, mine.filter(e => e.kind === 'tower').length / 3, q ? 1 : 0, theirs.filter(e => e.kind === 'tower').length / 3,
    (base?.hp ?? 0) / 600, (eb?.hp ?? 0) / 600,
    Number.isFinite(d) ? d / L : 1, Number.isFinite(d) ? 1 : 0,
    Number.isFinite(nearestEnemy) ? nearestEnemy / L : 1, Number.isFinite(nearestSoldier) ? nearestSoldier / L : 1,
    enemyNear / 12, spread / L, eb && myArmy.length ? myArmy.filter(e => md(e, eb) <= 5).length / myArmy.length : 0,
    Math.min(1, s.tick / 600), 1, s.rockShare ?? 0.2,
    f.id % 2,
    ...mask,
  ];
  return v.map(clip);
}

/** A model (anything with predict(features) -> 10 Q-values) as a Sandbox commander. */
export function modelBrain(name, predict) {
  return {
    name,
    decide(s, f, costs) {
      const mask = sandboxMask(s, f, costs);
      const q = predict(sandboxFeatures(s, f, costs, mask));
      // In the real game new Soldiers need a fresh ATTACK order, so the model repeats it often. Here the whole army
      // follows one plan, so an order that changes nothing (attack while attacking, defend while home) gives way
      // to the model's next choice.
      // A plan also holds for 60 ticks at least, so the army does not turn back and forth, and WAIT (saving Gold
      // for a phase that never comes in real time) is skipped once a fighter is affordable.
      const settled = s.tick - (f.planAt ?? -99) >= 60;
      const noop = a => ((a === 6 || a === 7) && (f.attacking || !settled)) || ((a === 8 || a === 9) && (!f.attacking || !settled));
      let best = -1;
      for (let a = 0; a < 10; a++) {
        if (!mask[a] || noop(a) || (a === 0 && f.gold >= costs.soldier)) continue;
        if (best < 0 || q[a] > q[best]) best = a;
      }
      if (best >= 6) f.planAt = s.tick;
      return Math.max(0, best);
    },
  };
}

export { A as BRAIN_A };
