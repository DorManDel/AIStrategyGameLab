// Group move orders in a crowd (movement rules version 2): orders are not dropped because the destination is
// crowded, units do not wait forever behind their own idle units, and replays of both versions rebuild exactly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { POLICIES } from '../js/policies/scripted.js';
import { makeConfig } from '../js/config.js';
import { createMatch, endPhase, issueCommand, occupancy } from '../js/core/game.js';
import { applyStrategicAction } from '../js/ai/actions.js';
import { newRecord, recordAI, recordHuman, finishRecord, verifyRecord, configOf } from '../js/core/replay.js';

function groupRun(seed, version) {
  const cfg = makeConfig({ dynamicObstacles: { enabled: true }, match: { turnLimit: 200 }, movement: { version } });
  const s = createMatch(cfg, seed, { controllers: ['human', 'ai'] });
  const rec = newRecord({ seed, controllers: ['human', 'ai'], names: [null, 'random-valid'] }); rec.mv = version;
  const ai = () => { const a = POLICIES['random-valid'].choose(s, 1); applyStrategicAction(s, a, 'deploy'); recordAI(rec, 1, a); endPhase(s); };
  const play = cmds => { recordHuman(rec, 0, cmds); endPhase(s); };
  // build up with the Rush rules for player 1 (recorded as orders), then one group move of every unit
  while (!s.result && s.turn < 30 + (seed % 30)) {
    const before = s.events.length, a = POLICIES.rush.choose(s, 0); applyStrategicAction(s, a, 'deploy');
    rec.ph.push([0, a]); endPhase(s); if (!s.result) ai(); void before;
  }
  if (s.result) return null;
  const units = s.entities.filter(e => e.owner === 0 && (e.kind === 'soldier' || e.kind === 'worker'));
  const W = s.map.width; let dest;
  for (let k = 0; k < 300; k++) { const c = (seed * 7919 + k * 104729) % (W * s.map.height); if (s.map.terrain[c] === 0 && !occupancy(s)[c]) { dest = c; break; } }
  const cmd = { type: 'move', unitIds: units.map(u => u.id), dest };
  if (!issueCommand(s, 0, cmd).ok) return null;
  const dests = new Map(units.map(u => [u.id, u.order.dest]));
  play([cmd]);
  for (let ph = 0; ph < 30 && !s.result; ph++) { if (s.active === 1) ai(); else play([]); }
  finishRecord(rec, s);
  let bad = 0;
  for (const u of units) {
    const e = s.entities.find(x => x.id === u.id); if (!e) continue;
    const d = Math.abs(e.cell % W - dests.get(u.id) % W) + Math.abs(Math.floor(e.cell / W) - Math.floor(dests.get(u.id) / W));
    if (d > 3) bad++;
  }
  return { bad, n: units.length, rec };
}

test('group moves reach their destination much more often with movement version 2', () => {
  let bad1 = 0, bad2 = 0, n = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const a = groupRun(seed, 1), b = groupRun(seed, 2);
    if (!a || !b) continue;
    bad1 += a.bad; bad2 += b.bad; n += b.n;
    assert.ok(verifyRecord(a.rec).ok, `version 1 replay rebuilds (seed ${seed})`);
    assert.ok(verifyRecord(b.rec).ok, `version 2 replay rebuilds (seed ${seed})`);
  }
  assert.ok(n > 100);
  assert.ok(bad2 / n < 0.1, `version 2: ${bad2}/${n} units far from their destination`);
  assert.ok(bad2 < bad1, `version 2 (${bad2}) better than version 1 (${bad1})`);
});

test('records without a movement version rebuild with the original rules', () => {
  assert.equal(configOf({ dyn: 1, tl: 200 }).movement.version, 1);
  assert.equal(configOf({ dyn: 1, tl: 200, mv: 2 }).movement.version, 2);
});
