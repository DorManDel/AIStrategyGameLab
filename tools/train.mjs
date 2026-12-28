#!/usr/bin/env node
// Headless DQN training that can run for hours in a terminal window (no browser needed).
//
//   node tools/train.mjs                         # 4 runs in parallel, 500,000 steps each, vs Random-Valid
//   node tools/train.mjs --runs 8 --steps 2000000 --opponent rush --name rush-long
//   node tools/train.mjs --preset browser --steps 20000 --runs 1   # a quick try
//
// Every run is one worker thread with its own seed. After each evaluation the best checkpoint so far is
// written to models/<name>-r<k>.json (format asgl-mlp-v1, the same file the site imports), and models/index.json
// lists all models, so the site shows them as players. Ctrl+C stops all runs and keeps the last checkpoints.
// This is the site's JavaScript DQN, not the project's Stable-Baselines3 training (see python/ for that).

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync, readFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const MODELS = join(here, '..', 'models');

function args(argv) {
  const o = { runs: Math.min(4, Math.max(1, os.cpus().length - 1)), steps: 500000, opponent: 'random-valid', preset: 'srs', name: null, seed: 1, turns: 200, every: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, ''), v = argv[i + 1];
    if (['runs', 'steps', 'seed', 'turns', 'every'].includes(k)) { o[k] = Number(v); i++; }
    else if (['opponent', 'preset', 'name'].includes(k)) { o[k] = v; i++; }
    else if (k === 'help' || k === 'h') { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).join('\n')); process.exit(0); }
    else throw new Error(`unknown option ${argv[i]}`);
  }
  o.name ??= `${o.opponent}-${Math.round(o.steps / 1000)}k`;
  if (!/^[a-z0-9-]+$/i.test(o.name)) throw new Error('--name: letters, digits and - only');
  return o;
}

// Weights are rounded to 6 significant digits (the file is about half the size; play is unchanged in practice).
const round = (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v);
function writeJSON(file, data) { const tmp = file + '.tmp'; writeFileSync(tmp, JSON.stringify(data, round)); renameSync(tmp, file); }

function updateIndex(entry) {
  const file = join(MODELS, 'index.json');
  const idx = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { models: [] };
  idx.models = idx.models.filter(m => m.file !== entry.file).concat(entry).sort((a, b) => a.file.localeCompare(b.file));
  writeJSON(file, idx);
}

if (isMainThread) {
  const o = args(process.argv.slice(2));
  mkdirSync(MODELS, { recursive: true });
  const { POLICIES } = await import('../js/policies/scripted.js');
  if (!POLICIES[o.opponent]) throw new Error(`--opponent: one of ${Object.keys(POLICIES).join(', ')}`);
  console.log(`Training ${o.runs} run(s) x ${o.steps.toLocaleString('en-US')} steps vs ${o.opponent} (preset ${o.preset}). Ctrl+C stops and keeps the checkpoints.`);
  const status = new Map(), workers = [];
  const t0 = Date.now();
  for (let k = 1; k <= o.runs; k++) {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { ...o, run: k, seed: o.seed + k - 1 } });
    workers.push(w);
    w.on('message', m => {
      if (m.type === 'checkpoint') {
        writeJSON(join(MODELS, m.file), m.model);
        updateIndex({ file: m.file, name: m.model.meta.name, steps: m.model.meta.steps, opponent: o.opponent, winRate: m.model.meta.winRate });
      }
      status.set(k, m.status);
    });
    w.on('error', e => { console.error(`run ${k}:`, e); });
  }
  const show = () => {
    const sec = (Date.now() - t0) / 1000;
    const line = [...status.entries()].sort().map(([k, s]) => `r${k} ${(s.t / 1000).toFixed(0)}k eps ${s.eps.toFixed(2)} best ${s.best == null ? '-' : (100 * s.best).toFixed(0) + '%'}`).join(' | ');
    process.stdout.write(`\r[${(sec / 60).toFixed(1)} min] ${line}   `);
  };
  const timer = setInterval(show, 2000);
  let stopping = false;
  process.on('SIGINT', () => {
    if (stopping) process.exit(1);
    stopping = true; console.log('\nStopping: saving the last checkpoints...');
    for (const w of workers) w.postMessage('stop');
  });
  let left = workers.length;
  for (const w of workers) w.on('exit', () => { if (--left === 0) { clearInterval(timer); show(); console.log(`\nDone. Models in ${MODELS} (open the site, Playground setup, choose them as players).`); } });
} else {
  const o = workerData;
  const { DQNTrainer, BROWSER_PRESET, SRS_PRESET } = await import('../js/ai/dqn-trainer.js');
  const base = o.preset === 'browser' ? BROWSER_PRESET : SRS_PRESET;
  const tr = new DQNTrainer({ ...base, timesteps: o.steps, opponent: o.opponent, seed: o.seed, turnLimit: o.turns, ...(o.every ? { evalEvery: o.every } : {}) });
  const file = `${o.name}-r${o.run}.json`;
  let stop = false, lastBest = -1;
  parentPort.on('message', m => { if (m === 'stop') stop = true; });
  const status = () => ({ t: tr.t, eps: tr.epsilon(), best: tr.best ? tr.best.winRate : null });
  const save = () => {
    if (!tr.best) tr.evaluate();
    parentPort.postMessage({ type: 'checkpoint', file, status: status(), model: { ...tr.best.weights, meta: {
      name: `${o.name} run ${o.run}`, steps: tr.best.step, trainedSteps: tr.t, opponent: o.opponent, opponentId: o.opponent,
      winRate: tr.best.winRate, seed: o.seed, preset: o.preset, source: 'tools/train.mjs', savedAt: new Date().toISOString() } } });
  };
  while (!stop) {
    const more = tr.run(500);
    if (tr.best && tr.best.step !== lastBest) { lastBest = tr.best.step; save(); }
    else parentPort.postMessage({ type: 'status', status: status() });
    if (!more) break;
    await new Promise(r => setImmediate(r));
  }
  save();
}
