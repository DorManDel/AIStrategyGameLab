// Replays rebuild a match exactly from the seed and what each phase did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeConfig } from '../js/config.js';
import { createMatch, endPhase, issueCommand, stateHash, own, entityById } from '../js/core/game.js';
import { aiPhase } from '../js/core/runner.js';
import { newRecord, recordAI, recordHuman, finishRecord, verifyRecord, replayer, encodeRecord, decodeRecord } from '../js/core/replay.js';

function aiMatch(seed, pols) {
  const s = createMatch(makeConfig(), seed, { controllers: ['ai', 'ai'] });
  const rec = newRecord({ seed, controllers: ['ai', 'ai'], names: pols });
  while (!s.result) { const p = s.active; recordAI(rec, p, aiPhase(s, pols[p]).action); }
  finishRecord(rec, s);
  return { s, rec };
}

test('an AI-against-AI match replays to the same final state, through the encoded form', async () => {
  for (const seed of [3, 11]) {
    const { s, rec } = aiMatch(seed, ['random-valid', 'rush']);
    const back = await decodeRecord(await encodeRecord(rec));
    const v = verifyRecord(back);
    assert.ok(v.ok, `seed ${seed}`);
    assert.equal(v.hash, stateHash(s));
  }
});

test('a human phase replays its orders', () => {
  const seed = 5, s = createMatch(makeConfig(), seed);
  const rec = newRecord({ seed, controllers: ['human', 'ai'] });
  const worker = own(s, 0, 'worker')[0];
  const node = s.map.terrain.findIndex((t, i) => t === 2 && i !== worker.cell);
  const cmds = [{ type: 'gather', unitIds: [worker.id], node }];
  for (const c of cmds) assert.ok(issueCommand(s, 0, c).ok);
  recordHuman(rec, 0, cmds); endPhase(s);
  recordAI(rec, 1, aiPhase(s, 'turtle').action);
  finishRecord(rec, s);
  assert.ok(verifyRecord(rec).ok);
  assert.ok(entityById(verifyRecord(rec).state, worker.id).order);
});

test('the slider can go back and forth: state(k) equals a straight run to k', () => {
  const { rec } = aiMatch(8, ['turtle', 'random-valid']);
  const r = replayer(rec), r2 = replayer(rec);
  const order = [57, 3, 120, 119, 0, rec.ph.length, 41];
  for (const k of order) assert.equal(stateHash(r.state(k)), stateHash(replayer(rec).state(k)), `k ${k}`);
  assert.equal(stateHash(r2.state(rec.ph.length)), rec.end.hash);
});

test('a replay link of a full 200-turn match stays short', async () => {
  const { rec } = aiMatch(4, ['random-valid', 'random-valid']);
  const code = await encodeRecord(rec);
  assert.ok(code.length < 2000, `code length ${code.length}`);
});

test('a broken record is reported, not silently replayed', async () => {
  const { rec } = aiMatch(9, ['rush', 'rush']);
  rec.ph[10][0] = 1 - rec.ph[10][0];
  assert.throws(() => verifyRecord(rec), /replay phase 10/);
  await assert.rejects(decodeRecord('not-a-replay'));
});
