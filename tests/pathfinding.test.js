import { test } from 'node:test';
import assert from 'node:assert/strict';
import { astar, astarSteps, distanceField, manhattan } from '../js/pathfinding/astar.js';
import { Rng } from '../js/core/rng.js';

function grid(rows) {
  const height = rows.length, width = rows[0].length;
  const cells = rows.join('');
  return { width, height, isBlocked: i => cells[i] === '#', cells };
}
const at = (g, ch) => g.cells.indexOf(ch);

test('A* finds a minimum-cost route on an open grid (FR-PF-01)', () => {
  const g = grid(['S....', '.....', '....G']);
  const r = astar(g, at(g, 'S'), at(g, 'G'));
  assert.equal(r.found, true);
  assert.equal(r.cost, 6);
  assert.equal(r.path.length, 7);
});

test('A* routes around obstacles and structures (FR-PF-03)', () => {
  const g = grid([
    'S.#..',
    '..#..',
    '..#.G',
    '.....',
  ]);
  const r = astar(g, at(g, 'S'), at(g, 'G'));
  assert.equal(r.found, true);
  assert.equal(r.cost, 8);
  for (const c of r.path) assert.notEqual(g.cells[c], '#');
  for (let k = 1; k < r.path.length; k++) assert.equal(manhattan(r.path[k - 1], r.path[k], g.width), 1);
});

test('A* returns an explicit no-route result (FR-PF-02)', () => {
  const g = grid(['S.#..', '..#..', '###.G']);
  const r = astar(g, at(g, 'S'), at(g, 'G'));
  assert.equal(r.found, false);
  assert.equal(r.path, null);
  assert.equal(r.cost, Infinity);
});

test('A* tie-breaking is deterministic (DR-06)', () => {
  const g = grid(['S...', '....', '...G']);
  const a = astar(g, at(g, 'S'), at(g, 'G'));
  const b = astar(g, at(g, 'S'), at(g, 'G'));
  assert.deepEqual(a.path, b.path);
});

test('A* cost equals BFS distance on random 32x32 maps with 20% obstacles', () => {
  const r = new Rng(42);
  for (let k = 0; k < 60; k++) {
    const W = 32, H = 32, blocked = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) blocked[i] = r.next() < 0.2 ? 1 : 0;
    const g = { width: W, height: H, isBlocked: i => blocked[i] === 1 };
    const s = r.int(W * H), t = r.int(W * H);
    blocked[s] = 0; blocked[t] = 0;
    const d = distanceField(g, [s])[t];
    const res = astar(g, s, t);
    if (d < 0) assert.equal(res.found, false);
    else { assert.equal(res.found, true); assert.equal(res.cost, d); }
  }
});

test('step generator reports open and closed sets and finishes', () => {
  const g = grid(['S...', '.##.', '...G']);
  let steps = 0, last;
  for (const st of astarSteps(g, at(g, 'S'), at(g, 'G'), { trace: true })) { steps++; last = st; }
  assert.ok(steps > 1);
  assert.equal(last.done, true);
  assert.equal(last.found, true);
  assert.ok(last.closed.reduce((a, v) => a + v, 0) >= last.path.length);
});

test('A* with a goal set returns the lowest-index goal on a tie (SDD 3.2, A6; LLD M5-T31)', () => {
  // 5 x 5, obstacles on 8 and 19, start 1, goals {9, 14, 15}: 9 and 15 are both 4 away.
  const rows = ['.....', '...#.', '.....', '....#', '.....'];
  const g = grid(rows);
  const r = astar(g, 1, [9, 14, 15]);
  assert.equal(r.found, true);
  assert.equal(r.cost, 4);
  assert.equal(r.goal, 9);
  assert.deepEqual(r.path, [1, 2, 3, 4, 9]);
});

test('A* with a goal set agrees with BFS on length and tie-break (random grids)', () => {
  const rng = new Rng(7);
  let checked = 0;
  for (let k = 0; k < 400; k++) {
    const W = 8, H = 8, cells = [];
    for (let i = 0; i < W * H; i++) cells.push(rng.next() < 0.25 ? '#' : '.');
    const g = { width: W, height: H, isBlocked: i => cells[i] === '#' };
    const free = [...cells.keys()].filter(i => cells[i] === '.');
    if (free.length < 6) continue;
    const start = free[Math.floor(rng.next() * free.length)];
    const goals = [];
    while (goals.length < 4) { const c = free[Math.floor(rng.next() * free.length)]; if (c !== start && !goals.includes(c)) goals.push(c); }
    const d = distanceField(g, [start]);
    const reach = goals.filter(c => d[c] >= 0);
    const r = astar(g, start, goals);
    if (!reach.length) { assert.equal(r.found, false); continue; }
    const best = Math.min(...reach.map(c => d[c]));
    assert.equal(r.cost, best);
    assert.equal(r.goal, Math.min(...reach.filter(c => d[c] === best)));
    checked++;
  }
  assert.ok(checked > 300);
});
