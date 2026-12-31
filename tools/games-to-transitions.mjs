// Turns collected games (data/games/*.jsonl, written by tools/pull-games.mjs) into DQN experience for the
// nightly training: for every side that an AI played (scripted or a model; in human games, the AI side),
// each of its phases gives (obs, action, reward, next obs, done) from that side's view, with the same
// features (js/ai/features.js) and reward (cfg.reward) as the training environment. Human phases are orders
// to single units; each is labelled with the closest strategic action (js/ai/imitate.js) and kept as a
// demonstration (phases with no strategic counterpart are left out). "human" counts them.
// Games on validation or test seeds are skipped, so those seeds stay unseen.
// Usage: node tools/games-to-transitions.mjs [out.json] [max transitions, default 30000]
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { decodeRecord, configOf, applyPhase } from '../js/core/replay.js';
import { createMatch } from '../js/core/game.js';
import { extractFeatures } from '../js/ai/features.js';
import { advantageInputs, computeReward } from '../js/ai/reward.js';
import { actionMask } from '../js/ai/actions.js';
import { humanAction } from '../js/ai/imitate.js';

const out = process.argv[2] || new URL('../python/runs/collected-transitions.json', import.meta.url);
const MAX = +(process.argv[3] || 30000);
const DIR = new URL('../data/games/', import.meta.url);
const reserved = s => (s >= 10001 && s <= 10040) || (s >= 20001 && s <= 20100);
const r4 = v => Math.round(v * 1e4) / 1e4;

const lines = existsSync(DIR) ? readdirSync(DIR).filter(f => f.endsWith('.jsonl')).sort().flatMap(f => readFileSync(new URL(f, DIR), 'utf8').split('\n').filter(Boolean)) : [];
const T = { obs: [], next: [], act: [], rew: [], done: [] };
let games = 0, skipped = 0, human = 0, demos = 0;
for (const line of lines.reverse()) {             // newest first, so the cap keeps the most recent games
  if (T.act.length >= MAX) break;
  try {
    const g = JSON.parse(line), rec = await decodeRecord(g.code);
    if (reserved(rec.seed)) { skipped++; continue; }
    const s = createMatch(configOf(rec), rec.seed, { controllers: rec.ctl });
    const open = [null, null];
    const close = (p, outcome) => {
      const o = open[p]; if (!o) return;
      const r = computeReward(o.before, advantageInputs(s, p), { ...s.cfg.reward, invalid: o.invalid, outcome });
      T.obs.push(o.obs); T.next.push(Array.from(extractFeatures(s, p), r4)); T.act.push(o.a); T.rew.push(r4(r.total)); T.done.push(outcome ? 1 : 0);
      if (o.h) demos++;
      open[p] = null;
    };
    for (let k = 0; k < rec.ph.length; k++) {
      const [p, what] = rec.ph[k];
      close(p, null);
      if (!Array.isArray(what)) open[p] = { obs: Array.from(extractFeatures(s, p), r4), before: advantageInputs(s, p), a: what, invalid: !actionMask(s, p)[what] };
      else {
        const a = humanAction(s, p, what);
        if (a !== null) open[p] = { obs: Array.from(extractFeatures(s, p), r4), before: advantageInputs(s, p), a, invalid: false, h: true };
      }
      applyPhase(s, rec, k);
    }
    for (const p of [0, 1]) close(p, s.result ? (s.result.winner === p ? 'win' : s.result.winner < 0 ? 'draw' : 'loss') : null);
    games++; if (g.kind === 'human') human++;
  } catch { skipped++; }
}
writeFileSync(out, JSON.stringify(T));
console.log(`${T.act.length} transitions from ${games} collected game(s) (${human} with a human; ${demos} human phases as demonstrations), ${skipped} skipped.`);
