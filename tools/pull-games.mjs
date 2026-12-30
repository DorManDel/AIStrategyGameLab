// Pulls new games from the collector (collector/), replays every one, keeps those that rebuild to the recorded end,
// and appends them to data/games/<YYYY-MM>.jsonl; data/games/summary.json holds the totals and win rates per pairing.
// Used by the nightly workflow (COLLECTOR_URL, COLLECTOR_READ_KEY); by hand: same variables, `node tools/pull-games.mjs`.
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { decodeRecord, verifyRecord } from '../js/core/replay.js';

const URL_ = process.env.COLLECTOR_URL, KEY = process.env.COLLECTOR_READ_KEY;
if (!URL_ || !KEY) { console.log('COLLECTOR_URL / COLLECTOR_READ_KEY not set: nothing to pull.'); process.exit(0); }
const DIR = new URL('../data/games/', import.meta.url);
mkdirSync(DIR, { recursive: true });
const sumFile = new URL('summary.json', DIR);
const sum = existsSync(sumFile) ? JSON.parse(readFileSync(sumFile, 'utf8')) : { after: 0, kept: 0, rejected: 0, byKind: {}, pairs: {} };

let pulled = 0;
for (;;) {
  const res = await fetch(`${URL_}/v1/games?after=${sum.after}&limit=1000`, { headers: { Authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`collector answered ${res.status}`);
  const { games } = await res.json();
  if (!games.length) break;
  for (const g of games) {
    sum.after = g.id; pulled++;
    try {
      const rec = await decodeRecord(g.code), v = verifyRecord(rec);
      const winner = v.state.result?.winner ?? null;
      if (!v.ok || !rec.end || winner !== (g.winner ?? null)) throw new Error('does not rebuild');
      appendFileSync(new URL(`${g.at.slice(0, 7)}.jsonl`, DIR), JSON.stringify({ id: g.id, at: g.at, kind: g.kind, names: [g.p0, g.p1], winner, turn: v.state.turn, code: g.code }) + '\n');
      sum.kept++; sum.byKind[g.kind] = (sum.byKind[g.kind] || 0) + 1;
      const p = (sum.pairs[`${g.p0} vs ${g.p1}`] ??= { n: 0, p1: 0, p2: 0, draw: 0 });
      p.n++; winner === 0 ? p.p1++ : winner === 1 ? p.p2++ : p.draw++;
    } catch { sum.rejected++; }
  }
}
sum.updated = new Date().toISOString();
writeFileSync(sumFile, JSON.stringify(sum, null, 1));
console.log(`Pulled ${pulled} game(s): kept ${sum.kept} in total, rejected ${sum.rejected} in total.`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = Object.entries(sum.pairs).sort((a, b) => b[1].n - a[1].n).slice(0, 20)
    .map(([k, p]) => `| ${k} | ${p.n} | ${Math.round(100 * p.p1 / p.n)}% | ${Math.round(100 * p.p2 / p.n)}% |`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Collected games\n${pulled} new; ${sum.kept} kept in total (${Object.entries(sum.byKind).map(([k, n]) => `${k}: ${n}`).join(', ')}), ${sum.rejected} rejected.\n\n| pairing (P1 vs P2) | games | P1 wins | P2 wins |\n|---|---|---|---|\n${rows.join('\n')}\n\n`);
}
