// Sandbox simulation: OUTSIDE the SRS. Its own small engine (it does not use or change js/core/),
// so the assignment's game (2 players, 200 turns, phases of 3 orders) stays exactly as specified.
// Here: 2-6 armies, free-for-all, teams or all together against a horde, no turn limit, real-time ticks.

import { Rng } from '../core/rng.js';

export const T = { GRASS: 0, ROCK: 1, FOREST: 2, WATER: 3, GOLD: 4 };
export const FACTION_COLORS = ['#4f8cff', '#ff5a4f', '#3fcf6e', '#ffc23d', '#b06bff', '#3fd6d6'];
export const FACTION_NAMES = ['Blue', 'Red', 'Green', 'Yellow', 'Purple', 'Cyan'];
export const PERSONALITIES = {
  rush: { name: 'Aggressive', workers: 4, attackAt: 3, towers: 0, desc: 'few workers, attacks early with small groups' },
  turtle: { name: 'Defensive', workers: 6, attackAt: 12, towers: 3, desc: 'builds towers, waits for a big army' },
  economy: { name: 'Economic', workers: 10, attackAt: 9, towers: 1, desc: 'many workers first, then a large army' },
  balanced: { name: 'Balanced', workers: 7, attackAt: 6, towers: 1, desc: 'a bit of everything' },
};
const U = {
  worker: { hp: 30, atk: 2, range: 1, cost: 50, speed: 1 },
  soldier: { hp: 60, atk: 9, range: 1, cost: 80, speed: 1 },
  archer: { hp: 40, atk: 6, range: 3, cost: 90, speed: 1 },
  knight: { hp: 85, atk: 11, range: 1, cost: 140, speed: 2 },        // needs Stables: moves two cells a tick
  catapult: { hp: 45, atk: 28, range: 5, cost: 160, speed: 1 },      // needs a Workshop: hits only castles and towers, from afar
  monster: { hp: 50, atk: 8, range: 1, cost: 0, speed: 1 },
};
const S = { base: { hp: 600, atk: 6, range: 3 }, tower: { hp: 250, atk: 10, range: 4, cost: 150 } };
/** The tech tree: Stables open Knights, a Workshop opens Catapults, each Forge level gives fighters +2 attack. */
export const TECH = { stables: { cost: 120, name: 'Stables' }, workshop: { cost: 140, name: 'Workshop' }, forge: { cost: [150, 250], name: 'Forge', max: 2 } };
export const FIGHTERS = ['soldier', 'archer', 'knight', 'catapult'];
export const isFighter = e => FIGHTERS.includes(e.kind);
export const UNIT_COSTS = Object.fromEntries(Object.entries(U).map(([k, v]) => [k, v.cost]));
/** Buys a tech step for army f if it can; returns true when bought. */
function buyTech(s, f, t) {
  const lvl = f.tech[t] || 0, T_ = TECH[t]; if (!T_ || lvl >= (T_.max || 1)) return false;
  const cost = Array.isArray(T_.cost) ? T_.cost[lvl] : T_.cost; if (f.gold < cost) return false;
  f.gold -= cost; f.tech[t] = lvl + 1;
  note(s, `${f.name} built ${t === 'forge' ? `a Forge (level ${lvl + 1}: +${2 * (lvl + 1)} attack)` : `${T_.name} (${t === 'stables' ? 'Knights' : 'Catapults'} open)`}.`, f.color);
  return true;
}
/** The next tech step a bot wants, by personality and time, or null. */
function wantTech(s, f) {
  const t = !f.tech.stables && s.tick > 150 && f.personality !== 'turtle' ? 'stables'
    : (f.tech.forge || 0) < 1 && s.tick > 300 ? 'forge'
    : !f.tech.workshop && s.tick > 400 && f.personality !== 'rush' ? 'workshop'
    : (f.tech.forge || 0) < 2 && s.tick > 700 ? 'forge' : null;
  return t ? { t, at: s.tick } : null;
}
function pickFighter(s, f) {
  const r = s.rng.next();
  if (f.tech.workshop && r < 0.12) return 'catapult';
  if (f.tech.stables && r < 0.4) return 'knight';
  return r < 0.65 ? 'soldier' : 'archer';
}
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * @param o.factions 2-6, o.mode 'ffa' | 'teams' | 'coop', o.seed, o.personalities optional array
 * @param o.brains optional array: per army null or a commander { name, decide(s, f, costs) -> action 0-9 } (brain.js);
 *   a commander may also set f.target (an army id) to choose whose castle its army marches on
 * @param o.names optional array: per army a display name (a player's name in multiplayer)
 * mode 'onevsall': army 0 alone against all the others together
 */
export function createSandbox(o = {}) {
  const n = Math.max(2, Math.min(6, o.factions || 4)), seed = o.seed ?? 1, rng = new Rng(seed * 2654435761);
  const W = o.width || 44, H = o.height || 30, mode = o.mode || 'ffa';
  const terrain = new Uint8Array(W * H), gold = new Int32Array(W * H);
  // blobs of rock, forest and water; gold mines spread around
  const blob = (t, count, size) => {
    for (let k = 0; k < count; k++) {
      let x = rng.int(W), y = rng.int(H);
      for (let s = 0; s < size; s++) {
        if (x >= 0 && y >= 0 && x < W && y < H) terrain[y * W + x] = t;
        const d = DIRS[rng.int(4)]; x += d[0]; y += d[1];
      }
    }
  };
  blob(T.WATER, 4, 26); blob(T.FOREST, 10, 14); blob(T.ROCK, 8, 7);
  // a river across the map, with fords every few cells
  if (rng.next() < 0.8) {
    let y = Math.floor(H * (0.3 + rng.next() * 0.4));
    for (let x = 0; x < W; x++) {
      if (x % 9 !== 4) terrain[y * W + x] = T.WATER;
      if (rng.next() < 0.3) { y += rng.next() < 0.5 ? -1 : 1; y = Math.max(2, Math.min(H - 3, y)); if (x % 9 !== 4) terrain[y * W + x] = T.WATER; }
    }
  }
  // balanced map (2, 4 or 6 armies): the map is turned 180° onto itself, so army i and army i + n/2 get the same ground
  const balanced = !!o.balanced && n % 2 === 0;
  const mirror = i => W * H - 1 - i;
  if (balanced) for (let i = 0; i < (W * H) >> 1; i++) terrain[mirror(i)] = terrain[i];
  // bases on an ellipse around the centre
  const factions = [];
  const pers = Object.keys(PERSONALITIES);
  const a0 = rng.next() * Math.PI * 2;
  const spots = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * Math.PI * 2;
    if (balanced && i >= n / 2) { const [x, y, aa] = spots[i - n / 2]; spots.push([W - 1 - x, H - 1 - y, aa + Math.PI]); }
    else spots.push([Math.round(W / 2 + Math.cos(a) * (W / 2 - 4)), Math.round(H / 2 + Math.sin(a) * (H / 2 - 3)), a]);
  }
  for (let i = 0; i < n; i++) {
    const [bx, by, a] = spots[i];
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const x = bx + dx, y = by + dy; if (x >= 0 && y >= 0 && x < W && y < H) terrain[y * W + x] = T.GRASS; }
    const team = mode === 'ffa' ? i : mode === 'teams' ? i % 2 : mode === 'onevsall' ? (i === 0 ? 0 : 1) : 0;
    factions.push({ id: i, name: o.names?.[i] ? `${FACTION_NAMES[i]} (${o.names[i]})` : FACTION_NAMES[i], target: null, color: FACTION_COLORS[i], team, personality: o.personalities?.[i] || pers[rng.int(pers.length)],
      gold: 200, tech: {}, alive: true, kills: 0, lost: 0, trained: 0, harvested: 0, base: { x: bx, y: by }, attacking: false, outAt: null,
      brain: o.brains?.[i] || null, income: 0, incomeAcc: 0, lastAction: null });
    // two gold mines near each base, so every army can start
    for (let m = 0; m < 2; m++) {
      const ma = a + Math.PI + (m ? 0.9 : -0.9), mx = Math.round(bx + Math.cos(ma) * 4), my = Math.round(by + Math.sin(ma) * 4);
      if (mx >= 0 && my >= 0 && mx < W && my < H) { terrain[my * W + mx] = T.GOLD; gold[my * W + mx] = 1500; }
    }
  }
  for (let k = 0; k < n * 2 + 2; k++) {
    const x = 3 + rng.int(W - 6), y = 3 + rng.int(H - 6), c = y * W + x;
    if (terrain[c] !== T.GRASS) continue;
    terrain[c] = T.GOLD; gold[c] = 2500;
    if (balanced && terrain[mirror(c)] === T.GRASS) { terrain[mirror(c)] = T.GOLD; gold[mirror(c)] = 2500; }
  }
  const s = { W, H, terrain, gold, factions, mode, tick: 0, nextId: 1, entities: [], log: [], rng, result: null, wave: 0, horde: mode === 'coop',
    goldStart: gold.reduce((a, g) => a + g, 0), rockShare: terrain.filter(t => t === T.ROCK || t === T.WATER).length / (W * H) };
  for (const f of factions) {
    add(s, { kind: 'base', owner: f.id, x: f.base.x, y: f.base.y, ...S.base });
    for (let k = 0; k < 3; k++) spawnNear(s, f.id, 'worker', f.base.x, f.base.y);
  }
  s.balance = mapBalance(s);
  note(s, `Map: ${balanced ? 'balanced (turned 180° onto itself)' : 'random'} · gold within 12 steps of each castle: the poorest has ${s.balance.fairness}% of the richest.`);
  note(s, mode === 'coop' ? `${n} armies stand together against the horde. Waves come from the edges and grow each time.`
    : mode === 'teams' ? `${n} armies in two teams (Blue/Green/Purple against Red/Yellow/Cyan).`
    : mode === 'onevsall' ? `${factions[0].name} alone against ${n - 1} armies together.` : `${n} armies, every one for itself.`);
  return s;
}

/** Gold reachable within 12 steps of each castle, and the poorest as a share of the richest (100 = fair). */
export function mapBalance(s) {
  const near = s.factions.map(f => {
    const d = field(s, [f.base.y * s.W + f.base.x]);
    let g = 0;
    for (let i = 0; i < s.W * s.H; i++) if (s.terrain[i] === T.GOLD) {
      const x = i % s.W, y = (i / s.W) | 0;
      const best = Math.min(...DIRS.map(([dx, dy]) => { const n = (y + dy) * s.W + x + dx; return x + dx >= 0 && x + dx < s.W && y + dy >= 0 && y + dy < s.H && d[n] >= 0 ? d[n] : 1e9; }));
      if (best <= 12) g += s.gold[i];
    }
    return g;
  });
  return { near, fairness: Math.round((100 * Math.min(...near)) / Math.max(1, Math.max(...near))) };
}

function add(s, e) { e.id = s.nextId++; e.maxHp = e.hp; e.cool = 0; s.entities.push(e); return e; }
const passable = (s, x, y) => x >= 0 && y >= 0 && x < s.W && y < s.H && (s.terrain[y * s.W + x] === T.GRASS);
function spawnNear(s, owner, kind, x0, y0) {
  const occ = occupied(s);
  for (let r = 1; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const x = x0 + dx, y = y0 + dy;
    if (passable(s, x, y) && !occ.has(y * s.W + x)) return add(s, { kind, owner, x, y, ...U[kind], carry: 0, task: null });
  }
  return null;
}
function occupied(s) { const m = new Map(); for (const e of s.entities) m.set(e.y * s.W + e.x, e); return m; }
function note(s, text, color) { s.log.push({ tick: s.tick, text, color }); if (s.log.length > 300) s.log.splice(0, 100); }
const teamOf = (s, owner) => owner < 0 ? -1 : s.factions[owner].team;
const enemies = (s, a, b) => teamOf(s, a) !== teamOf(s, b);
const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Distance field (BFS) to a set of goal cells, through grass; goal cells themselves may be blocked. */
function field(s, goals) {
  const d = new Int32Array(s.W * s.H).fill(-1), q = [];
  for (const g of goals) { d[g] = 0; q.push(g); }
  for (let h = 0; h < q.length; h++) {
    const c = q[h], x = c % s.W, y = (c / s.W) | 0;
    for (const [dx, dy] of DIRS) { const nx = x + dx, ny = y + dy, n = ny * s.W + nx; if (passable(s, nx, ny) && d[n] < 0) { d[n] = d[c] + 1; q.push(n); } }
  }
  return d;
}
function stepAlong(s, e, d, occ) {
  let best = null, bd = d[e.y * s.W + e.x] < 0 ? 1e9 : d[e.y * s.W + e.x];
  for (const [dx, dy] of DIRS) {
    const x = e.x + dx, y = e.y + dy, c = y * s.W + x;
    if (!passable(s, x, y) || occ.has(c) || d[c] < 0) continue;
    if (d[c] < bd) { bd = d[c]; best = [x, y]; }
  }
  if (best) { occ.delete(e.y * s.W + e.x); e.x = best[0]; e.y = best[1]; occ.set(e.y * s.W + e.x, e); }
}

export function step(s) {
  if (s.result) return;
  s.tick++;
  const occ = occupied(s);
  const fieldCache = new Map();
  const fieldTo = (key, goals) => { if (!fieldCache.has(key)) fieldCache.set(key, field(s, goals)); return fieldCache.get(key); };
  const mines = []; for (let i = 0; i < s.W * s.H; i++) if (s.terrain[i] === T.GOLD && s.gold[i] > 0) mines.push(i);
  const mineField = fieldTo('mines', mines);

  // ---- each army decides what to train and build
  for (const f of s.factions) {
    if (!f.alive) continue;
    if (s.tick % 2 === 0) f.gold += 1;   // a small tax income, so endless games never run dry
    const P = PERSONALITIES[f.personality], mine = s.entities.filter(e => e.owner === f.id);
    const base = mine.find(e => e.kind === 'base');
    const workers = mine.filter(e => e.kind === 'worker').length, army = mine.filter(isFighter);
    const towers = mine.filter(e => e.kind === 'tower').length;
    if (s.tick % 10 === 0) { f.income = f.incomeAcc; f.incomeAcc = 0; }
    if (f.brain) { if (s.tick % 3 === 0) commanded(s, f, base, occ); continue; }
    if (s.tick % 3 === 0) {
      if (workers < P.workers && f.gold >= U.worker.cost) { f.gold -= U.worker.cost; if (spawnNear(s, f.id, 'worker', base.x, base.y)) f.trained++; }
      else if (towers < P.towers && f.gold >= S.tower.cost && army.length >= 2) {
        const a = s.rng.next() * Math.PI * 2, tx = Math.round(base.x + Math.cos(a) * 3), ty = Math.round(base.y + Math.sin(a) * 3);
        if (passable(s, tx, ty) && !occ.has(ty * s.W + tx)) { f.gold -= S.tower.cost; occ.set(ty * s.W + tx, add(s, { kind: 'tower', owner: f.id, x: tx, y: ty, ...S.tower })); note(s, `${f.name} built a tower.`, f.color); }
      } else if (f.saveFor && (buyTech(s, f, f.saveFor.t) || s.tick - f.saveFor.at > 150)) f.saveFor = null;   // saving up for a tech step
      else if (f.saveFor) { /* keep saving */ }
      else if (!f.saveFor && army.length >= 3 && s.rng.next() < 0.04 && (f.saveFor = wantTech(s, f))) { /* starts saving */ }
      else {
        const kind = (f.nextKind ??= pickFighter(s, f));            // chosen once, then saved for
        if (f.gold >= U[kind].cost) { f.gold -= U[kind].cost; f.nextKind = null; if (spawnNear(s, f.id, kind, base.x, base.y)) f.trained++; }
      }
    }
    // go out when the army is big enough; come back when it shrinks to a third
    if (!f.attacking && army.length >= 2 && s.tick - (s.lastFight || 0) > 250) { f.attacking = true; note(s, `${f.name} grows restless and marches out.`, f.color); }
    if (!f.attacking && army.length >= P.attackAt) { f.attacking = true; note(s, `${f.name} (${P.name}) attacks with ${army.length} fighters.`, f.color); }
    else if (f.attacking && army.length < Math.max(1, Math.floor(P.attackAt / 3))) f.attacking = false;
  }

  // ---- horde waves (co-op mode)
  if (s.horde && s.tick % 100 === 60) {
    s.wave++;
    const k = 2 + s.wave;
    for (let j = 0; j < k; j++) {
      const side = s.rng.int(4), x = side === 0 ? 0 : side === 1 ? s.W - 1 : s.rng.int(s.W), y = side === 2 ? 0 : side === 3 ? s.H - 1 : s.rng.int(s.H);
      const m = spawnNear(s, -1, 'monster', x, y); if (m) { m.hp = m.maxHp = U.monster.hp + s.wave * 4; m.atk = U.monster.atk + Math.floor(s.wave / 3); }
    }
    note(s, `Wave ${s.wave}: ${k} monsters come from the edges!`, '#e06666');
  }

  // ---- units act
  for (const e of s.entities.slice()) {
    if (e.hp <= 0 || e.kind === 'base' || e.kind === 'tower') continue;
    if (e.kind === 'worker') { worker(s, e, occ, mineField, fieldTo); continue; }
    const f = e.owner >= 0 ? s.factions[e.owner] : null;
    // nearest enemy within 6 cells: fight it; otherwise follow the army's plan
    let foe = null, fd = 1e9;
    for (const o of s.entities) if (o.hp > 0 && enemies(s, e.owner, o.owner)) { const d = dist(e, o); if (d < fd) { fd = d; foe = o; } }
    if (e.kind === 'catapult') {                 // siege: only castles and towers are targets
      foe = null; fd = 1e9;
      for (const o of s.entities) if (o.hp > 0 && (o.kind === 'base' || o.kind === 'tower') && enemies(s, e.owner, o.owner)) { const d = dist(e, o); if (d < fd) { fd = d; foe = o; } }
      if (e.order?.type === 'attack') { const t = s.entities.find(x => x.id === e.order.id); if (t && t.kind !== 'base' && t.kind !== 'tower') e.order = null; }
    }
    const before = e.y * s.W + e.x;
    if (e.order && unitOrder(s, e, foe, fd, occ, fieldTo)) { if (e.kind === 'knight' && e.y * s.W + e.x !== before && !e.order?.done) unitOrder(s, e, null, 1e9, occ, fieldTo); continue; }   // a player's order to this unit
    if (foe && fd <= e.range) { hit(s, e, foe); continue; }
    for (let k = 0; k < (e.kind === 'knight' ? 2 : e.kind === 'catapult' ? (s.tick % 2) : 1); k++) {
      if (foe && (fd <= 6 || e.kind === 'monster' || f?.attacking)) {
        const target = e.kind === 'monster' || fd <= 6 ? foe : nearestEnemyBase(s, e) || foe;
        stepAlong(s, e, fieldTo('t' + target.id, [target.y * s.W + target.x]), occ);
      } else if (f) {
        const b = f.base; if (dist(e, b) > 3) stepAlong(s, e, fieldTo('home' + f.id, [b.y * s.W + b.x]), occ);
      }
      if (k === 0 && foe && dist(e, foe) <= e.range) break;      // a knight in reach stops to fight next tick
    }
  }
  // ---- towers and bases shoot
  for (const e of s.entities) {
    if (e.hp <= 0 || (e.kind !== 'tower' && e.kind !== 'base')) continue;
    let foe = null, fd = 1e9;
    for (const o of s.entities) if (o.hp > 0 && enemies(s, e.owner, o.owner) && o.kind !== 'base' && o.kind !== 'tower') { const d = dist(e, o); if (d < fd) { fd = d; foe = o; } }
    if (foe && fd <= e.range) hit(s, e, foe);
  }
  // ---- remove the dead; an army whose base falls is out, with all its units
  for (const e of s.entities) if (e.hp <= 0 && e.kind === 'base' && e.owner >= 0) {
    const f = s.factions[e.owner]; f.alive = false;
    note(s, `${f.name}'s castle has fallen${e.killer != null && e.killer >= 0 ? ' to ' + s.factions[e.killer].name : e.killer === -1 ? ' to the horde' : ''}. ${f.name} is out.`, f.color);
    for (const o of s.entities) if (o.owner === e.owner) o.hp = 0;
  }
  for (const e of s.entities) if (e.hp <= 0 && e.owner >= 0) s.factions[e.owner].lost++;
  s.entities = s.entities.filter(e => e.hp > 0);
  s.shots = s.pendingShots || []; s.pendingShots = [];

  // ---- end
  const teams = new Set(s.factions.filter(f => f.alive).map(f => f.team));
  if (s.horde) {
    if (!teams.size) s.result = { text: `The horde won at wave ${s.wave}.`, tick: s.tick, team: -1 };
  } else if (teams.size <= 1) {
    const t = [...teams][0], win = s.factions.filter(f => f.team === t);
    s.result = { text: teams.size ? `${win.map(f => f.name).join(' + ')} win${win.length > 1 ? '' : 's'}!` : 'Nobody is left.', tick: s.tick, team: t ?? -1, color: win[0]?.color };
  }
  if (s.result) note(s, s.result.text + ` (tick ${s.tick})`, s.result.color);
}

/** Player orders to single fighters (multiplayer): move to a cell and hold there, or attack one target.
 *  Returns true when the order used the unit's turn. Holding units still fight enemies in reach. */
function unitOrder(s, e, foe, fd, occ, fieldTo) {
  const o = e.order;
  if (o.type === 'attack') {
    const t = s.entities.find(x => x.id === o.id && x.hp > 0);
    if (!t || !enemies(s, e.owner, t.owner)) { e.order = { type: 'hold', x: e.x, y: e.y }; return false; }
    if (dist(e, t) <= e.range) hit(s, e, t);
    else stepAlong(s, e, fieldTo('t' + t.id, [t.y * s.W + t.x]), occ);
    return true;
  }
  if (foe && fd <= e.range) { hit(s, e, foe); return true; }
  if (o.type === 'move' || o.type === 'hold') {
    if (e.x === o.x && e.y === o.y) { o.type = 'hold'; return true; }
    const before = e.y * s.W + e.x;
    stepAlong(s, e, fieldTo('p' + (o.y * s.W + o.x), [o.y * s.W + o.x]), occ);
    if (e.y * s.W + e.x === before) { o.stuck = (o.stuck || 0) + 1; if (o.stuck > 24) { o.x = e.x; o.y = e.y; o.type = 'hold'; } }   // the spot is taken: stay near it
    return true;
  }
  return false;
}
/** Gives a move or attack order to some of an army's fighters (ids that are not its fighters are ignored). */
export function orderUnits(s, owner, ids, order) {
  const set = new Set(ids), units = s.entities.filter(e => set.has(e.id) && e.owner === owner && isFighter(e));
  if (order.type === 'attack' && Number.isInteger(order.id)) for (const e of units) e.order = { type: 'attack', id: order.id };
  else if (order.type === 'move' && Number.isInteger(order.x) && Number.isInteger(order.y)) {
    // spread the group around the spot, so they do not all fight for one cell
    const ring = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [0, 2], [-2, 0], [0, -2]];
    let k = 0;
    for (const e of units) {
      let spot = null;
      while (k < ring.length && !spot) { const x = order.x + ring[k][0], y = order.y + ring[k][1]; k++; if (passable(s, x, y)) spot = [x, y]; }
      const [x, y] = spot || [order.x, order.y];
      e.order = { type: 'move', x, y };
    }
  } else if (order.type === 'free') for (const e of units) e.order = null;
  return units.length;
}

function nearestEnemyBase(s, e) {
  const t = e.owner >= 0 ? s.factions[e.owner].target : null;     // a chosen target army, while it stands
  if (t != null) { const b = s.entities.find(o => o.kind === 'base' && o.owner === t && o.hp > 0); if (b && enemies(s, e.owner, t)) return b; }
  let best = null, bd = 1e9;
  for (const o of s.entities) if (o.kind === 'base' && enemies(s, e.owner, o.owner)) { const d = dist(e, o); if (d < bd) { bd = d; best = o; } }
  return best;
}
function hit(s, a, b) {
  if (a.cool > 0) { a.cool--; return; }
  const forge = a.owner >= 0 && isFighter(a) ? 2 * (s.factions[a.owner].tech?.forge || 0) : 0;
  b.hp -= a.atk + forge; s.lastFight = s.tick; a.cool = a.kind === 'archer' || a.kind === 'tower' ? 1 : a.kind === 'catapult' ? 3 : 0;
  (s.pendingShots ??= []).push({ from: [a.x, a.y], to: [b.x, b.y], owner: a.owner, ranged: a.range > 1 });
  if (b.hp <= 0) { b.killer = a.owner; if (a.owner >= 0) s.factions[a.owner].kills++; }
}
function worker(s, e, occ, mineField, fieldTo) {
  const f = s.factions[e.owner], b = f.base;
  if (e.carry >= 10) {
    if (dist(e, b) <= 1) { f.gold += e.carry; f.harvested += e.carry; f.incomeAcc += e.carry; e.carry = 0; }
    else stepAlong(s, e, fieldTo('home' + f.id, [b.y * s.W + b.x]), occ);
    return;
  }
  // next to a mine: dig
  for (const [dx, dy] of DIRS) {
    const x = e.x + dx, y = e.y + dy, c = y * s.W + x;
    if (x >= 0 && y >= 0 && x < s.W && y < s.H && s.terrain[c] === T.GOLD && s.gold[c] > 0) {
      const g = Math.min(5, s.gold[c]); s.gold[c] -= g; e.carry += g; e.dig = s.tick;
      if (s.gold[c] <= 0) { s.terrain[c] = T.GRASS; note(s, 'A gold mine ran dry.'); }
      return;
    }
  }
  stepAlong(s, e, mineField, occ);
}

/** A trained model's decision for its army (brain.js), turned into Sandbox terms. */
const BRAIN_NAMES = ['waits', 'trains a worker', 'trains a fighter', '', 'builds a tower', '', 'attacks the nearest enemies', 'marches on the nearest castle', 'defends its castle', 'retreats'];
function commanded(s, f, base, occ) {
  const costs = { worker: U.worker.cost, soldier: U.soldier.cost, tower: S.tower.cost };
  const a = f.brain.decide(s, f, costs);
  if (a === 1 && f.gold >= U.worker.cost) { f.gold -= U.worker.cost; if (spawnNear(s, f.id, 'worker', base.x, base.y)) f.trained++; }
  else if (a === 2) { const kind = s.rng.next() < 0.35 ? 'archer' : 'soldier'; if (f.gold >= U[kind].cost) { f.gold -= U[kind].cost; if (spawnNear(s, f.id, kind, base.x, base.y)) f.trained++; } }
  else if ((a === 10 && f.tech.stables) || (a === 11 && f.tech.workshop)) {            // players only: Knight, Catapult
    const kind = a === 10 ? 'knight' : 'catapult'; if (f.gold >= U[kind].cost) { f.gold -= U[kind].cost; if (spawnNear(s, f.id, kind, base.x, base.y)) f.trained++; } }
  else if (a >= 12 && a <= 14) buyTech(s, f, ['forge', 'stables', 'workshop'][a - 12]);   // players only: the tech tree
  else if (a === 4 && f.gold >= S.tower.cost) {
    const ang = s.rng.next() * Math.PI * 2, tx = Math.round(base.x + Math.cos(ang) * 3), ty = Math.round(base.y + Math.sin(ang) * 3);
    if (passable(s, tx, ty) && !occ.has(ty * s.W + tx)) { f.gold -= S.tower.cost; occ.set(ty * s.W + tx, add(s, { kind: 'tower', owner: f.id, x: tx, y: ty, ...S.tower })); note(s, `${f.name} (${f.brain.name}) built a tower.`, f.color); }
  } else if (a >= 6 && a <= 9 && f.brain?.human && s.entities.some(e => e.owner === f.id && e.order)) {
    for (const e of s.entities) if (e.owner === f.id) e.order = null;          // a whole-army order takes back the single ones
    f.attacking = a === 6 || a === 7;
    note(s, `${f.name} ${BRAIN_NAMES[a]}.`, f.color);
  } else if ((a === 6 || a === 7) && !f.attacking) { f.attacking = true; note(s, `${f.name} (${f.brain.name}) ${BRAIN_NAMES[a]}.`, f.color); }
  else if ((a === 8 || a === 9) && f.attacking) { f.attacking = false; note(s, `${f.name} (${f.brain.name}) ${BRAIN_NAMES[a]}.`, f.color); }
  f.lastAction = a;
}

export function summary(s) {
  return s.factions.map(f => {
    const mine = s.entities.filter(e => e.owner === f.id);
    return { ...f, units: mine.filter(e => e.kind !== 'base' && e.kind !== 'tower').length, workers: mine.filter(e => e.kind === 'worker').length,
      army: mine.filter(isFighter).length, towers: mine.filter(e => e.kind === 'tower').length,
      baseHp: mine.find(e => e.kind === 'base')?.hp ?? 0 };
  });
}

// ---- multiplayer: the host sends a compact copy of the state; the other players draw it (they never step it)
export function snapshot(s, full = false) {
  const snap = {
    tick: s.tick, wave: s.wave, mode: s.mode, horde: s.horde, result: s.result,
    f: s.factions.map(f => ({ id: f.id, name: f.name, color: f.color, team: f.team, personality: f.personality, gold: f.gold, alive: f.alive,
      kills: f.kills, lost: f.lost, attacking: f.attacking, target: f.target, income: f.income, tech: f.tech, human: f.brain?.human ? f.brain.owner : null, brain: f.brain ? f.brain.name : null })),
    e: s.entities.map(e => [e.id, e.kind, e.owner, e.x, e.y, e.hp, e.maxHp, e.carry || 0, e.order ? (e.order.type === 'attack' ? 2 : 1) : 0]),
    shots: s.shots || [], log: s.log.slice(-40),
    gold: [], };
  for (let i = 0; i < s.W * s.H; i++) if (s.terrain[i] === T.GOLD) snap.gold.push(i, s.gold[i]);
  if (full) Object.assign(snap, { W: s.W, H: s.H, terrain: Array.from(s.terrain), goldStart: s.goldStart, rockShare: s.rockShare });
  return snap;
}
/** Builds (with a full snapshot) or updates a read-only copy of the state that the renderers can draw. */
export function applySnapshot(m, snap) {
  if (snap.terrain) {                       // a full copy: a new map, or a refresh of the same one (keeps the 3D view)
    if (!m || m.W !== snap.W || m.H !== snap.H) m = { W: snap.W, H: snap.H, gold: new Int32Array(snap.W * snap.H), log: [], mirror: true };
    m.terrain = Uint8Array.from(snap.terrain); m.goldStart = snap.goldStart; m.rockShare = snap.rockShare;
  }
  if (!m) return null;
  const goldNow = new Set();
  for (let k = 0; k < snap.gold.length; k += 2) { m.gold[snap.gold[k]] = snap.gold[k + 1]; goldNow.add(snap.gold[k]); }
  for (let i = 0; i < m.W * m.H; i++) if (m.terrain[i] === T.GOLD && !goldNow.has(i)) { m.terrain[i] = T.GRASS; m.gold[i] = 0; }
  Object.assign(m, { tick: snap.tick, wave: snap.wave, mode: snap.mode, horde: snap.horde, result: snap.result, shots: snap.shots, log: snap.log });
  m.factions = snap.f.map(f => ({ ...f, brain: f.brain ? { name: f.brain, human: f.human != null } : null, base: null }));
  m.entities = snap.e.map(([id, kind, owner, x, y, hp, maxHp, carry, ord]) => ({ id, kind, owner, x, y, hp, maxHp, carry, ord }));
  for (const f of m.factions) { const b = m.entities.find(e => e.kind === 'base' && e.owner === f.id); f.base = b ? { x: b.x, y: b.y } : f.base; }
  return m;
}

// ---- fog of war (Friends option): what an army and its team mates can see
const SIGHT = { base: 7, tower: 6, soldier: 5, archer: 6, worker: 4, knight: 6, catapult: 5 };
/** 1 for every cell that army `owner` (and its team mates) can see. */
export function visibility(s, owner) {
  const vis = new Uint8Array(s.W * s.H), team = s.factions[owner]?.team;
  for (const e of s.entities) {
    if (e.owner < 0 || (e.owner !== owner && (s.mode === 'ffa' || s.factions[e.owner]?.team !== team))) continue;
    const r = SIGHT[e.kind] || 4;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r + r) continue;
      const x = e.x + dx, y = e.y + dy;
      if (x >= 0 && y >= 0 && x < s.W && y < s.H) vis[y * s.W + x] = 1;
    }
  }
  return vis;
}
