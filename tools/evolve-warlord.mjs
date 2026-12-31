// Genetic search over Warlord's thresholds (an extra, outside the SRS). Each candidate is a set of genes
// (js/policies/extra.js GENE_RANGES); its fitness is its win rate on training seeds against Random-Valid, Rush,
// Turtle, the original Warlord and the site's best trained model, from both sides (a draw counts half).
// Selection: the best quarter survive; children mix two parents gene by gene and mutate (±1-2 steps).
// The winner is checked again on new seeds against the same field; it is written to js/policies/warlord-genes.js
// only if it beats the original Warlord's score there.
// Usage: node tools/evolve-warlord.mjs [generations=10] [population=16] [games per opponent=6]
import { readFileSync, writeFileSync } from 'node:fs';
import { makeConfig } from '../js/config.js';
import { playMatch } from '../js/core/runner.js';
import { POLICIES } from '../js/policies/scripted.js';
import { makeWarlord, WARLORD_GENES, GENE_RANGES } from '../js/policies/extra.js';
import { MLP } from '../js/ai/nn.js';
import { extractFeatures } from '../js/ai/features.js';
import { actionMask } from '../js/ai/actions.js';
import { maskedArgmax } from '../js/ai/dqn.js';
import { Rng } from '../js/core/rng.js';

const [GENS, POP, PER] = [+(process.argv[2] || 10), +(process.argv[3] || 16), +(process.argv[4] || 6)];
const cfg = makeConfig(), rng = new Rng(20261231);
const index = JSON.parse(readFileSync(new URL('../models/index.json', import.meta.url), 'utf8'));
const best = index.models[0];
const net = MLP.fromJSON(JSON.parse(readFileSync(new URL(`../models/${best.file}`, import.meta.url), 'utf8')));
POLICIES['evo:model'] = { name: best.name, trained: true, choose: (s, p) => maskedArgmax(net.predict(extractFeatures(s, p)), actionMask(s, p)) };
const FIELD = ['random-valid', 'rush', 'turtle', 'warlord', 'evo:model'];
const KEYS = Object.keys(GENE_RANGES);

function fitness(genes, seed0, per = PER) {
  POLICIES['evo:cand'] = makeWarlord(genes);
  const by = {};
  let score = 0, n = 0;
  for (const o of FIELD) {
    let w = 0;
    for (let i = 0; i < per; i++) {
      const side = i % 2, seed = seed0 + i * 7 + FIELD.indexOf(o) * 1000;
      const r = playMatch(cfg, seed, side ? [o, 'evo:cand'] : ['evo:cand', o]).result;
      w += r.winner === side ? 1 : r.winner == null ? 0.5 : 0;
    }
    by[o === 'evo:model' ? 'model' : o] = w / per; score += w; n += per;
  }
  return { score: score / n, by };
}
const clamp = (k, v) => Math.max(GENE_RANGES[k][0], Math.min(GENE_RANGES[k][1], Math.round(v)));
const randomGenes = () => Object.fromEntries(KEYS.map(k => [k, clamp(k, WARLORD_GENES[k] + (rng.next() * 6 - 3))]));
const child = (a, b) => Object.fromEntries(KEYS.map(k => {
  let v = rng.next() < 0.5 ? a[k] : b[k];
  if (rng.next() < 0.25) v += rng.next() < 0.5 ? -1 - (rng.next() < 0.3) : 1 + (rng.next() < 0.3);
  return [k, clamp(k, v)];
}));

let pop = [{ ...WARLORD_GENES }, ...Array.from({ length: POP - 1 }, randomGenes)];
let champion = null;
for (let gen = 0; gen < GENS; gen++) {
  const seed0 = 30000 + gen * 50;                              // training seeds, new ones every generation
  const rated = pop.map(g => ({ g, ...fitness(g, seed0) })).sort((a, b) => b.score - a.score);
  champion = rated[0];
  console.log(`gen ${gen + 1}: best ${champion.score.toFixed(3)} ${JSON.stringify(champion.by)} · mean ${(rated.reduce((a, r) => a + r.score, 0) / rated.length).toFixed(3)}`);
  const keep = rated.slice(0, Math.max(2, POP >> 2)).map(r => r.g);
  pop = [...keep];
  while (pop.length < POP) pop.push(child(keep[rng.int(keep.length)], keep[rng.int(keep.length)]));
}

// a fair final check on seeds no generation used
const check = 50000, per = Math.max(10, PER * 2);
const evo = fitness(champion.g, check, per), orig = fitness(WARLORD_GENES, check, per);
console.log('final check, evolved :', evo.score.toFixed(3), JSON.stringify(evo.by));
console.log('final check, original:', orig.score.toFixed(3), JSON.stringify(orig.by));
console.log('genes:', JSON.stringify(champion.g));
if (evo.score > orig.score) {
  const out = { genes: champion.g, generations: GENS, population: POP, date: new Date().toISOString().slice(0, 10), check: { evolved: evo, original: orig } };
  writeFileSync(new URL('../js/policies/warlord-genes.js', import.meta.url),
    `// Written by tools/evolve-warlord.mjs: the best Warlord thresholds it found, and its final check on unseen seeds.\nexport const EVOLVED = ${JSON.stringify(out, null, 2)};\n`);
  console.log('written to js/policies/warlord-genes.js');
} else console.log('the evolved Warlord did not beat the original on the final check: nothing written');
