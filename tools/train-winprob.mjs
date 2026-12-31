// Trains the win-probability meter (an extra, outside the SRS) on the collected games (data/games/*.jsonl):
// every 4th phase of every game gives the 30 game features (js/ai/features.js, without the action mask) from
// each side's view, labelled 1 if that side won the game. Draws and validation/test seeds are left out.
// The model is a small MLP (30-32-1, sigmoid output, cross-entropy). It is split by game (90/10) so the
// held-out accuracy is honest. Writes models/winprob.json with the accuracy and calibration per turn bucket.
// Usage: node tools/train-winprob.mjs [max games, default 6000]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { decodeRecord, configOf, applyPhase } from '../js/core/replay.js';
import { createMatch } from '../js/core/game.js';
import { extractFeatures } from '../js/ai/features.js';
import { MLP, Adam } from '../js/ai/nn.js';
import { WINPROB_INPUTS } from '../js/ai/winprob.js';

const MAX = +(process.argv[2] || 6000);
const DIR = new URL('../data/games/', import.meta.url);
const reserved = s => (s >= 10001 && s <= 10040) || (s >= 20001 && s <= 20100);
const lines = readdirSync(DIR).filter(f => f.endsWith('.jsonl')).sort().flatMap(f => readFileSync(new URL(f, DIR), 'utf8').split('\n').filter(Boolean)).reverse().slice(0, MAX);

const train = [], test = [];
let games = 0;
for (const line of lines) {
  const g = JSON.parse(line);
  if (g.winner !== 0 && g.winner !== 1) continue;
  let rec; try { rec = await decodeRecord(g.code); } catch { continue; }
  if (reserved(rec.seed) || rec.end?.winner == null) continue;
  const s = createMatch(configOf(rec), rec.seed, { controllers: rec.ctl });
  const bucket = games % 10 === 0 ? test : train;
  for (let k = 0; k < rec.ph.length; k++) {
    if (k % 4 === 0) for (const p of [0, 1]) bucket.push({ x: Array.from(extractFeatures(s, p)).slice(0, WINPROB_INPUTS), y: rec.end.winner === p ? 1 : 0, turn: s.turn });
    applyPhase(s, rec, k);
  }
  games++;
}
console.log(`${games} games: ${train.length} training rows, ${test.length} held-out rows`);

const net = new MLP([WINPROB_INPUTS, 32, 1], 7), opt = new Adam(net, { lr: 1e-3 });
const sig = z => 1 / (1 + Math.exp(-z)), B = 128;
for (let ep = 0; ep < 6; ep++) {
  for (let i = train.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [train[i], train[j]] = [train[j], train[i]]; }
  for (let i = 0; i + B <= train.length; i += B) {
    const x = new Float32Array(B * WINPROB_INPUTS), d = new Float32Array(B);
    for (let n = 0; n < B; n++) x.set(train[i + n].x, n * WINPROB_INPUTS);
    const acts = net.forward(x, B), out = acts[acts.length - 1];
    for (let n = 0; n < B; n++) d[n] = sig(out[n]) - train[i + n].y;
    opt.step(net.backward(acts, d, B));
  }
  console.log(`epoch ${ep + 1}: held-out ${JSON.stringify(evaluate().all)}`);
}

function evaluate() {
  const by = {}, all = { n: 0, right: 0, ll: 0 };
  for (const r of test) {
    const p = Math.min(1 - 1e-6, Math.max(1e-6, sig(net.predict(r.x)[0])));
    const b = r.turn < 50 ? '0-49' : r.turn < 100 ? '50-99' : r.turn < 150 ? '100-149' : '150-200';
    for (const t of [all, by[b] ??= { n: 0, right: 0, ll: 0 }]) { t.n++; t.right += (p > 0.5) === (r.y === 1) ? 1 : 0; t.ll -= r.y ? Math.log(p) : Math.log(1 - p); }
  }
  const fmt = t => ({ n: t.n, accuracy: +(t.right / t.n).toFixed(3), logLoss: +(t.ll / t.n).toFixed(3) });
  return { all: fmt(all), byTurn: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, fmt(v)])) };
}

const ev = evaluate();
writeFileSync(new URL('../models/winprob.json', import.meta.url), JSON.stringify({ ...net.toJSON(), kind: 'winprob', games, rows: train.length, heldOut: ev, trainedAt: new Date().toISOString().slice(0, 10) }));
console.log('held-out by turn:', JSON.stringify(ev.byTurn));
