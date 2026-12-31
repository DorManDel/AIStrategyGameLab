// Imitation (js/ai/imitate.js): a human phase is labelled with the closest strategic action, and the in-browser
// recorder keeps those phases as demonstrations (h: 1) next to the opponent's decisions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeConfig, A } from '../js/config.js';
import { createMatch, endPhase, issueCommand, own, baseOf } from '../js/core/game.js';
import { T } from '../js/core/map.js';
import { humanAction, commandAction } from '../js/ai/imitate.js';
import { createRecorder } from '../js/ai/learn-from-play.js';
import { POLICIES } from '../js/policies/scripted.js';
import { applyStrategicAction } from '../js/ai/actions.js';

const match = () => createMatch(makeConfig(), 4242, { controllers: ['human', 'ai'] });

test('commands map to strategic actions; the most decisive one labels the phase', () => {
  const s = match();
  const base = baseOf(s, 0), enemy = baseOf(s, 1), w = own(s, 0, 'worker')[0];
  const node = s.map.terrain.findIndex(t => t === T.RESOURCE);
  assert.equal(humanAction(s, 0, []), A.WAIT);
  assert.equal(commandAction(s, 0, { type: 'train', structureId: base.id }), A.TRAIN_WORKER);
  assert.equal(commandAction(s, 0, { type: 'gather', unitIds: [w.id], node }), A.EXPAND);
  assert.equal(commandAction(s, 0, { type: 'build', unitId: w.id, structure: 'barracks', site: 0 }), A.BUILD_BARRACKS);
  assert.equal(commandAction(s, 0, { type: 'attack', unitIds: [w.id], targetId: enemy.id }), A.ATTACK_BASE);
  assert.equal(humanAction(s, 0, [{ type: 'gather', unitIds: [w.id], node }, { type: 'train', structureId: base.id }]), A.TRAIN_WORKER);
  assert.equal(humanAction(s, 0, [{ type: 'move', unitIds: [w.id], dest: enemy.cell }]), null);   // a plain move: no label
});

test('the recorder keeps human phases as demonstrations', () => {
  const s = match();
  const rec = createRecorder(s, 1, 'rush');
  for (let ph = 0; ph < 12 && !s.result; ph++) {
    if (s.active === 0) {
      rec.humanStart();
      const cmd = { type: 'train', structureId: baseOf(s, 0).id };
      const cmds = issueCommand(s, 0, cmd).ok ? [cmd] : [];
      rec.humanEnd(cmds);
      endPhase(s);
    } else {
      const a = POLICIES.rush.choose(s, 1);
      rec.decide(a);
      rec.markInvalid(applyStrategicAction(s, a, 'deploy').invalid);
      endPhase(s);
    }
  }
  const Tr = rec.finish();
  const demos = Tr.filter(t => t.h);
  assert.ok(demos.length >= 5 && demos.length < Tr.length);
  assert.ok(demos.every(t => t.a === A.TRAIN_WORKER || t.a === A.WAIT));
  assert.ok(Tr.every(t => t.o.length === 41 && t.n.length === 41));
});
