// Sharing finished games with the project's collector (collector/ in this repo: a Cloudflare Worker + D1).
// Off until the player turns it on (stored in this browser). What is sent: the compressed replay code, who played
// (policy ids or 'human'), the winner and the last turn, and a random id this browser made for itself.
// No name, no account, no IP is stored. The nightly training job downloads the games and replays each one.

export const COLLECTOR = 'https://api.dormandel.com';
const CONSENT = 'asgl.share.v1', CLIENT = 'asgl.client.v1';

export function sharing() { try { return localStorage.getItem(CONSENT) === '1'; } catch { return false; } }
export function setSharing(on) { try { on ? localStorage.setItem(CONSENT, '1') : localStorage.removeItem(CONSENT); } catch { /* ignore */ } }

function clientId() {
  try {
    let id = localStorage.getItem(CLIENT);
    if (!id) { id = Array.from(crypto.getRandomValues(new Uint8Array(9)), b => (b % 36).toString(36)).join(''); localStorage.setItem(CLIENT, id); }
    return id;
  } catch { return null; }
}

/** Who played, as the collector takes it: a policy id, or 'human' for a person. */
export function playersOf(rec) { return [0, 1].map(i => rec.names?.[i] || (rec.ctl?.[i] === 'human' ? 'human' : 'ai')); }

// Games that could not be sent (server down or over its daily quota) wait in this browser and are sent later,
// oldest first, a few at a time. At most QMAX are kept (Autoplay stops before that); they can also be saved to a
// file (exportQueue) and sent from the file later (importGames), so nothing has to be lost.
const QUEUE = 'asgl.share.queue.v1';
export const QMAX = 1500;
let backoffUntil = 0, flushing = false;
function loadQ() { try { return JSON.parse(localStorage.getItem(QUEUE) || '[]'); } catch { return []; } }
function saveQ(q) {
  q = q.slice(-QMAX);
  while (true) {
    try { if (q.length) localStorage.setItem(QUEUE, JSON.stringify(q)); else localStorage.removeItem(QUEUE); return; }
    catch { if (!q.length) return; q = q.slice(Math.ceil(q.length * 0.3)); }   // storage full: drop the oldest
  }
}
export function queuedGames() { return loadQ().length; }

/** The waiting games as a JSON Lines file (one upload per line). */
export function exportQueue() { return loadQ().join('\n') + '\n'; }

/** Adds the games of a file made by exportQueue (or of the same shape) to the queue. Returns how many. */
export function importGames(text) {
  const q = loadQ(), have = new Set(q), add = [];
  for (const line of String(text).split(/\r?\n/)) {
    const l = line.trim(); if (!l || have.has(l)) continue;
    try { const g = JSON.parse(l); if (typeof g.code === 'string' && Array.isArray(g.names) && g.kind) { add.push(l); have.add(l); } } catch { /* skip */ }
  }
  saveQ(q.concat(add)); backoffUntil = 0;
  return add.length;
}

async function post(body) {
  try {
    const res = await fetch(`${COLLECTOR}/v1/games`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (res.ok) return (await res.json()).id ?? true;
    if (res.status === 400) return false;          // rejected for good (invalid): do not keep it
    return null;                                    // server problem: try again later
  } catch { return null; }
}

/** Send waiting games (at most `max`), unless a recent failure asked us to wait. */
export async function flushQueue(max = 20) {
  if (flushing || !sharing() || Date.now() < backoffUntil) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (let k = 0; k < max; k++) {
      const q = loadQ(); if (!q.length) break;
      const r = await post(q[0]);
      if (r === null) { backoffUntil = Date.now() + 5 * 60 * 1000; break; }
      saveQ(loadQ().slice(1)); if (r) sent++;
    }
  } finally { flushing = false; }
  return sent;
}

/** Send one finished game, only if sharing is on. Resolves to the stored id, or null (then it waits in the queue). */
export async function shareGame(rec, code, kind) {
  if (!sharing() || !rec?.end) return null;
  const body = JSON.stringify({ code, kind, names: playersOf(rec), winner: rec.end.winner ?? null, turn: rec.end.turn, client: clientId() });
  if (Date.now() >= backoffUntil) {
    const r = await post(body);
    if (r) { flushQueue(); return r; }
    if (r === false) return null;
    backoffUntil = Date.now() + 5 * 60 * 1000;
  }
  const q = loadQ(); q.push(body); saveQ(q.slice(-QMAX));
  return null;
}

export async function collectorStats() {
  try { const r = await fetch(`${COLLECTOR}/v1/stats`, { cache: 'no-cache' }); return r.ok ? r.json() : null; } catch { return null; }
}

// ---- leaderboard: an optional nickname for your shared games, and your own results kept in this browser
const NICK = 'asgl.nick.v1', TALLY = 'asgl.tally.v1';
/** The nickname as stored (letters, digits, - and _, at most 20), or ''. */
export function nickname() { try { return localStorage.getItem(NICK) || ''; } catch { return ''; } }
export function setNickname(n) {
  const v = String(n || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20);
  try { v ? localStorage.setItem(NICK, v) : localStorage.removeItem(NICK); } catch { /* storage unavailable */ }
  return v;
}
/** The name a human player gets in a game record: 'human:<nickname>' when one is set, else null ('human'). */
export function humanName() { const n = nickname(); return n ? `human:${n}` : null; }
/** Your results per opponent in this browser: { [policyId]: { n, w, l, d, best } } (best: fewest turns to a win). */
export function myTally() { try { return JSON.parse(localStorage.getItem(TALLY) || '{}'); } catch { return {}; } }
export function addToTally(opponent, outcome, turn) {
  const t = myTally(), r = (t[opponent] ??= { n: 0, w: 0, l: 0, d: 0, best: null });
  r.n++; r[outcome === 'win' ? 'w' : outcome === 'loss' ? 'l' : 'd']++;
  if (outcome === 'win' && (r.best == null || turn < r.best)) r.best = turn;
  try { localStorage.setItem(TALLY, JSON.stringify(t)); } catch { /* storage unavailable */ }
  return t;
}
export async function leaderboard() {
  try { const r = await fetch(`${COLLECTOR}/v1/leaderboard`, { cache: 'no-cache' }); return r.ok ? r.json() : null; } catch { return null; }
}

/** Sends a bug report or an idea from the Report button. Returns { ok, id } or { ok: false, error }. */
export async function sendFeedback({ type, text, page, replay }) {
  try {
    const r = await fetch(`${COLLECTOR}/v1/feedback`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, text, page: page || null, replay: replay || null, client: clientId() }) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, id: j.id } : { ok: false, error: j.error || `HTTP ${r.status}` };
  } catch (e) { return { ok: false, error: 'offline' }; }
}
