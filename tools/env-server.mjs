#!/usr/bin/env node
// The site's StrategyEnv behind stdin/stdout, one JSON message per line, for python/ (Gymnasium + SB3).
// The game rules stay in one place (js/); Python only drives them.
//
// in : {"cmd":"init","opponent":"random-valid","side":"alternate","turnLimit":200,"dynamic":true}
//      {"cmd":"reset","seed":123}   {"cmd":"step","action":4}   {"cmd":"close"}
//      {"cmd":"setSelf","path":"runs/x/self.json"}   replaces the 'self' opponent (self-play, an SRS extension: D-06)
//
// Opponents besides the scripted ones (self-play, optional in the SRS): 'model:<id>' is models/<id>.json,
// 'file:<path>' any asgl-mlp-v1 file, 'self' the file given by init.selfPath or the last setSelf.
// init.opponentEps: chance that a model opponent plays a random valid action (variety in training; 0 in eval).
// init.reward: overrides of the configurable reward parameters (SRS 4.5.4 Table 10), e.g. {"timeCost":-0.02}.
// out: {"obs":[41 floats],"info":{...}}   {"obs":[...],"reward":r,"terminated":b,"truncated":b,"info":{...}}
//      {"error":"..."} on a bad message

import { createInterface } from 'node:readline';
import { makeConfig } from '../js/config.js';
import { StrategyEnv } from '../js/ai/env.js';
import { POLICIES } from '../js/policies/scripted.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MLP } from '../js/ai/nn.js';
import { extractFeatures } from '../js/ai/features.js';
import { actionMask } from '../js/ai/actions.js';
import { maskedArgmax } from '../js/ai/dqn.js';
import { Rng, hashSeed } from '../js/core/rng.js';

const ROOT = new URL('..', import.meta.url);
let eps = 0;

/** A trained network as a policy: masked greedy, with an eps chance of a random valid action (seeded by the match). */
function modelPolicy(id, file) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  if (json.format !== 'asgl-mlp-v1' || json.layers?.[0] !== 41 || json.layers?.at(-1) !== 10) throw new Error(`${id}: not an asgl-mlp-v1 model`);
  const net = MLP.fromJSON(json);
  return {
    name: json.meta?.name || id, trained: true,
    choose(s, p) {
      const mask = actionMask(s, p);
      if (eps > 0) {
        const mem = s.players[p].memory;
        mem.epsRng ??= new Rng(hashSeed('opponent-eps', s.seed, p)).s;
        const r = new Rng(mem.epsRng), roll = r.next(), valid = mask.map((v, i) => (v ? i : -1)).filter(i => i >= 0), pick = valid[r.int(valid.length)];
        mem.epsRng = r.s;
        if (roll < eps) return pick;
      }
      return maskedArgmax(net.predict(extractFeatures(s, p)), mask);
    },
  };
}

function ensureOpponent(id, selfPath) {
  if (id === 'self') {
    if (!selfPath) throw new Error("opponent 'self' needs selfPath");
    POLICIES.self = modelPolicy('self', resolve(selfPath));
  } else if (!POLICIES[id] && id.startsWith('model:')) POLICIES[id] = modelPolicy(id, new URL(`models/${id.slice(6)}.json`, ROOT));
  else if (!POLICIES[id] && id.startsWith('file:')) POLICIES[id] = modelPolicy(id, resolve(id.slice(5)));
  if (!POLICIES[id]) throw new Error(`unknown opponent ${id}`);
}

// Ctrl+C reaches every process of the window. Python decides when to stop; this process ends when Python closes stdin.
process.on('SIGINT', () => {});

let env = null;
const out = m => process.stdout.write(JSON.stringify(m) + '\n');
const info = i => ({ mask: i.mask, side: i.side, turn: i.turn, invalid: !!i.invalid, executed: i.executed ?? null,
  outcome: i.outcome ?? null, opponent: i.opponent ?? null, result: i.result ? { winner: i.result.winner, reason: i.result.reason } : null });

createInterface({ input: process.stdin }).on('line', line => {
  let m;
  try { m = JSON.parse(line); } catch { out({ error: 'not JSON' }); return; }
  try {
    if (m.cmd === 'init') {
      for (const id of String(m.opponent ?? 'random-valid').split(',')) ensureOpponent(id.trim(), m.selfPath);
      eps = Number(m.opponentEps) || 0;
      const cfg = makeConfig({ dynamicObstacles: { enabled: m.dynamic ?? true }, match: { turnLimit: m.turnLimit ?? 200 } });
      const reward = m.reward ? { ...cfg.reward, ...m.reward } : undefined;
      env = new StrategyEnv(cfg, { opponent: m.opponent ?? 'random-valid', side: m.side ?? 'alternate', mode: m.mode ?? 'training', reward });
      out({ ok: true });
    } else if (m.cmd === 'reset') {
      const r = env.reset(m.seed);
      out({ obs: r.obs, info: info(r.info) });
    } else if (m.cmd === 'step') {
      const r = env.step(m.action);
      out({ obs: r.obs, reward: r.reward, terminated: r.terminated, truncated: r.truncated, info: info(r.info) });
    } else if (m.cmd === 'setSelf') {
      ensureOpponent('self', m.path);
      out({ ok: true });
    } else if (m.cmd === 'close') process.exit(0);
    else throw new Error(`unknown cmd ${m.cmd}`);
  } catch (e) { out({ error: String(e && e.message || e) }); }
});
