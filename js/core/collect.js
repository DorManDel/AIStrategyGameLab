// Sharing finished games with the project's collector (collector/ in this repo: a Cloudflare Worker + D1).
// Off until the player turns it on (stored in this browser). What is sent: the compressed replay code, who played
// (policy ids or 'human'), the winner and the last turn, and a random id this browser made for itself.
// No name, no account, no IP is stored. The nightly training job downloads the games and replays each one.

export const COLLECTOR = 'https://asgl-collector.dordavidmandel.workers.dev';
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

/** Send one finished game, only if sharing is on. Resolves to the stored id, or null. Never throws. */
export async function shareGame(rec, code, kind) {
  if (!sharing() || !rec?.end) return null;
  try {
    const res = await fetch(`${COLLECTOR}/v1/games`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, kind, names: playersOf(rec), winner: rec.end.winner ?? null, turn: rec.end.turn, client: clientId() }),
    });
    return res.ok ? (await res.json()).id : null;
  } catch { return null; }
}

export async function collectorStats() {
  try { const r = await fetch(`${COLLECTOR}/v1/stats`, { cache: 'no-cache' }); return r.ok ? r.json() : null; } catch { return null; }
}
