#!/usr/bin/env node
// The site's StrategyEnv behind stdin/stdout, one JSON message per line, for python/ (Gymnasium + SB3).
// The game rules stay in one place (js/); Python only drives them.
//
// in : {"cmd":"init","opponent":"random-valid","side":"alternate","turnLimit":200,"dynamic":true}
//      {"cmd":"reset","seed":123}   {"cmd":"step","action":4}   {"cmd":"close"}
// out: {"obs":[41 floats],"info":{...}}   {"obs":[...],"reward":r,"terminated":b,"truncated":b,"info":{...}}
//      {"error":"..."} on a bad message

import { createInterface } from 'node:readline';
import { makeConfig } from '../js/config.js';
import { StrategyEnv } from '../js/ai/env.js';
import { POLICIES } from '../js/policies/scripted.js';
import { readFileSync } from 'node:fs';
import { MLP } from '../js/ai/nn.js';
import { maskedArgmax } from '../js/ai/dqn.js';
import { extractFeatures } from '../js/ai/features.js';
import { actionMask } from '../js/ai/actions.js';

/** "model:<file>" is a trained model as the opponent, so models can train against each other. */
function opponentPolicy(id) {
  if (id.startsWith('model:') && !POLICIES[id]) {
    const net = MLP.fromJSON(JSON.parse(readFileSync(id.slice(6), 'utf8')));
    POLICIES[id] = { name: id, choose: (s, p) => maskedArgmax(net.predict(extractFeatures(s, p)), actionMask(s, p)) };
  }
  if (!POLICIES[id]) throw new Error(`unknown opponent ${id}`);
}

// Ctrl+C reaches every process of the window. Python decides when to stop; this process ends when Python closes stdin.
process.on('SIGINT', () => {});

let env = null;
const out = m => process.stdout.write(JSON.stringify(m) + '\n');
const info = i => ({ mask: i.mask, side: i.side, turn: i.turn, invalid: !!i.invalid, executed: i.executed ?? null,
  outcome: i.outcome ?? null, result: i.result ? { winner: i.result.winner, reason: i.result.reason } : null });

createInterface({ input: process.stdin }).on('line', line => {
  let m;
  try { m = JSON.parse(line); } catch { out({ error: 'not JSON' }); return; }
  try {
    if (m.cmd === 'init') {
      opponentPolicy(m.opponent ?? 'random-valid');
      const cfg = makeConfig({ dynamicObstacles: { enabled: m.dynamic ?? true }, match: { turnLimit: m.turnLimit ?? 200 } });
      env = new StrategyEnv(cfg, { opponent: m.opponent ?? 'random-valid', side: m.side ?? 'alternate', mode: m.mode ?? 'training' });
      out({ ok: true });
    } else if (m.cmd === 'reset') {
      const r = env.reset(m.seed);
      out({ obs: r.obs, info: info(r.info) });
    } else if (m.cmd === 'step') {
      const r = env.step(m.action);
      out({ obs: r.obs, reward: r.reward, terminated: r.terminated, truncated: r.truncated, info: info(r.info) });
    } else if (m.cmd === 'close') process.exit(0);
    else throw new Error(`unknown cmd ${m.cmd}`);
  } catch (e) { out({ error: String(e && e.message || e) }); }
});
