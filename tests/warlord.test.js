// The extra opponent Warlord (outside SRS Table 11): registered, valid actions only, deterministic, and harder
// than the Table 11 opponents (it beats each of them in most matches).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeConfig } from '../js/config.js';
import { playMatch } from '../js/core/runner.js';
import { POLICIES } from '../js/policies/scripted.js';

test('Warlord is registered as an extension and replays the same', () => {
  assert.ok(POLICIES.warlord?.extension);
  const cfg = makeConfig();
  const a = playMatch(cfg, 77, ['warlord', 'turtle']), b = playMatch(cfg, 77, ['warlord', 'turtle']);
  assert.equal(a.hash, b.hash);
});

test('Warlord beats each Table 11 opponent in most matches', () => {
  const cfg = makeConfig();
  for (const o of ['random-valid', 'rush', 'turtle']) {
    let w = 0;
    for (let i = 0; i < 10; i++) {
      const side = i % 2, r = playMatch(cfg, 900 + i, side ? [o, 'warlord'] : ['warlord', o]).result;
      if (r.winner === side) w++;
    }
    assert.ok(w >= 7, `Warlord won only ${w}/10 against ${o}`);
  }
});
