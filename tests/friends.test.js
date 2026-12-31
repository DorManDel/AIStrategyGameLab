// Friends (multiplayer Sandbox, outside the SRS): single-unit orders, the snapshot the host sends, balanced maps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSandbox, step, orderUnits, snapshot, applySnapshot, mapBalance } from '../js/sandbox/sim.js';

const human = () => ({ name: 'player', human: true, owner: 'x', queue: [], decide: () => 2 });   // trains a fighter whenever it can

test('a move order takes the chosen fighters to the spot, and other armies cannot order them', () => {
  const s = createSandbox({ factions: 2, seed: 5, brains: [human(), null], balanced: true });
  for (let i = 0; i < 40; i++) step(s);
  const mine = s.entities.filter(e => e.owner === 0 && (e.kind === 'soldier' || e.kind === 'archer'));
  assert.ok(mine.length > 0, 'army 0 trained fighters');
  const spot = { x: Math.floor(s.W / 2), y: Math.floor(s.H / 2) };
  while (s.terrain[spot.y * s.W + spot.x] !== 0) spot.x++;
  assert.equal(orderUnits(s, 1, mine.map(e => e.id), { type: 'move', ...spot }), 0, 'army 1 cannot order army 0');
  assert.equal(orderUnits(s, 0, [mine[0].id], { type: 'move', ...spot }), 1);
  const id = mine[0].id, d0 = Math.abs(mine[0].x - spot.x) + Math.abs(mine[0].y - spot.y);
  for (let i = 0; i < 25; i++) step(s);
  const u = s.entities.find(e => e.id === id);
  if (u) assert.ok(Math.abs(u.x - spot.x) + Math.abs(u.y - spot.y) < d0, 'it moved towards the spot');
});

test('the snapshot rebuilds the same armies and units for the other players', () => {
  const s = createSandbox({ factions: 3, seed: 9 });
  for (let i = 0; i < 30; i++) step(s);
  const m = applySnapshot(null, JSON.parse(JSON.stringify(snapshot(s, true))));
  assert.equal(m.entities.length, s.entities.length);
  assert.deepEqual(m.factions.map(f => f.gold), s.factions.map(f => f.gold));
  assert.deepEqual(Array.from(m.terrain), Array.from(s.terrain));
  const later = applySnapshot(m, JSON.parse(JSON.stringify(snapshot(s))));
  assert.equal(later, m, 'a small update keeps the same object (the 3D view is not rebuilt)');
});

test('balanced maps give facing armies the same gold nearby', () => {
  for (const seed of [1, 2, 3, 4, 5]) assert.equal(createSandbox({ factions: 2, seed, balanced: true }).balance.fairness, 100);
  assert.ok(mapBalance(createSandbox({ factions: 4, seed: 7 })).near.length === 4);
});
