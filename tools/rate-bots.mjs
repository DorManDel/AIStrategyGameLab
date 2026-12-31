// Round robin between the bots (scripted, extra and the site's trained models) to give each an Elo rating
// for the player's rating (js/core/elo.js). Each pair plays N games on training seeds, both sides; ratings are
// fitted by Bradley-Terry (iterated), scaled to Elo with Random-Valid anchored at 800.
// Usage: node tools/rate-bots.mjs [games per pair=12]
import { readFileSync, writeFileSync } from 'node:fs';
import { makeConfig } from '../js/config.js';
import { playMatch } from '../js/core/runner.js';
import { POLICIES } from '../js/policies/scripted.js';
import { MLP } from '../js/ai/nn.js';
import { extractFeatures } from '../js/ai/features.js';
import { actionMask } from '../js/ai/actions.js';
import { maskedArgmax } from '../js/ai/dqn.js';

const N = +(process.argv[2] || 12), cfg = makeConfig();
const index = JSON.parse(readFileSync(new URL('../models/index.json', import.meta.url), 'utf8'));
for (const m of index.models) {
  const net = MLP.fromJSON(JSON.parse(readFileSync(new URL(`../models/${m.file}`, import.meta.url), 'utf8')));
  POLICIES[`model:${m.file.replace(/\.json$/, '')}`] = { name: m.name, trained: true, choose: (s, p) => maskedArgmax(net.predict(extractFeatures(s, p)), actionMask(s, p)) };
}
const ids = Object.keys(POLICIES).filter(id => !POLICIES[id].trained || id.startsWith('model:'));
const wins = Object.fromEntries(ids.map(a => [a, Object.fromEntries(ids.map(b => [b, 0]))]));
for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
  for (let g = 0; g < N; g++) {
    const side = g % 2, pair = side ? [ids[j], ids[i]] : [ids[i], ids[j]];
    const r = playMatch(cfg, 40000 + g * 13 + i * 101 + j * 7, pair).result;
    const a = r.winner == null ? null : pair[r.winner], b = r.winner == null ? null : pair[1 - r.winner];
    if (a) wins[a][b] += 1; else { wins[ids[i]][ids[j]] += 0.5; wins[ids[j]][ids[i]] += 0.5; }
  }
  console.log(`${ids[i]} vs ${ids[j]}: ${wins[ids[i]][ids[j]]}-${wins[ids[j]][ids[i]]}`);
}
// Bradley-Terry with a small prior (one draw against an average player) so a perfect record stays finite
let s = Object.fromEntries(ids.map(id => [id, 1]));
for (let it = 0; it < 500; it++) {
  const n = {};
  for (const a of ids) {
    let W = 0.5, D = 1 / (s[a] + 1);
    for (const b of ids) if (b !== a) { const games = wins[a][b] + wins[b][a]; W += wins[a][b]; D += games / (s[a] + s[b]); }
    n[a] = W / D;
  }
  s = n;
}
const anchor = s['random-valid'] || 1;
const ratings = Object.fromEntries(ids.map(id => [id, Math.round(800 + 400 * Math.log10(s[id] / anchor))]).sort((a, b) => a[1] - b[1]));
writeFileSync(new URL('../models/elo.json', import.meta.url), JSON.stringify({ ratings, gamesPerPair: N, date: new Date().toISOString().slice(0, 10) }, null, 1));
console.log(ratings);
