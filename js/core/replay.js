// Replays: a whole match as its seed, settings and what each phase did, so it can be rebuilt exactly
// (the game is deterministic: the map, map changes and combat follow the seed, FR-GC-14).
// A phase is [player, action] for an AI phase (one strategic action, 0-9) or [player, [commands]] for a human
// phase (the orders that stood when the phase ended, after any undo). Encoded as deflated JSON in base64url,
// short enough for a link; the same record is the game log for learning from played games.

import { makeConfig } from '../config.js';
import { createMatch, endPhase, issueCommand, stateHash, cloneState } from './game.js';
import { applyStrategicAction } from '../ai/actions.js';

export const REPLAY_FORMAT = 'asgl-replay-v1';

export function newRecord({ seed, dynamic = true, turnLimit = 200, controllers = ['human', 'ai'], names = [] }) {
  return { f: REPLAY_FORMAT, seed, dyn: dynamic ? 1 : 0, tl: turnLimit, ctl: controllers, names, mv: 2, ph: [], end: null, at: new Date().toISOString() };
}
export function recordAI(rec, player, action) { rec.ph.push([player, action]); }
export function recordHuman(rec, player, cmds) { rec.ph.push([player, cmds.map(c => JSON.parse(JSON.stringify(c)))]); }
export function finishRecord(rec, s) { rec.end = { turn: s.turn, hash: stateHash(s), winner: s.result?.winner ?? null, reason: s.result?.reason ?? null }; }

// Records made before movement version 2 (no `mv`) are rebuilt with the original movement rules.
export function configOf(rec) { return makeConfig({ dynamicObstacles: { enabled: !!rec.dyn }, match: { turnLimit: rec.tl }, movement: { version: rec.mv || 1 } }); }

/** Apply phase k (0-based) to s, which must be the state after k phases. */
export function applyPhase(s, rec, k) {
  const [p, what] = rec.ph[k];
  if (s.active !== p) throw new Error(`replay phase ${k}: player ${p + 1} recorded, player ${s.active + 1} to move`);
  if (Array.isArray(what)) {
    for (const cmd of what) {
      const r = issueCommand(s, p, cmd);
      if (!r.ok) throw new Error(`replay phase ${k}: a recorded order was refused (${r.reason || r.text})`);
    }
  } else applyStrategicAction(s, what, 'deploy');
  endPhase(s);
}

/**
 * A player for one record: state(k) is the match after k phases. Every 20 phases a copy is kept,
 * so moving the slider back and forth stays fast.
 */
export function replayer(rec) {
  const cfg = configOf(rec), every = 20;
  const first = createMatch(cfg, rec.seed, { controllers: rec.ctl });
  const marks = [cloneState(first)];
  let cur = first, at = 0;
  return {
    length: rec.ph.length,
    state(k) {
      k = Math.max(0, Math.min(rec.ph.length, k));
      if (k < at || k - at > every) {
        const m = Math.min(Math.floor(k / every), marks.length - 1);
        cur = cloneState(marks[m]); at = m * every;
      }
      while (at < k) {
        applyPhase(cur, rec, at); at++;
        if (at % every === 0 && marks.length === at / every) marks.push(cloneState(cur));
      }
      return cur;
    },
  };
}

/** Rebuild the whole match and compare it with the recorded end, if there is one. */
export function verifyRecord(rec) {
  const s = replayer(rec).state(rec.ph.length);
  return { state: s, ok: !rec.end || rec.end.hash === stateHash(s), hash: stateHash(s) };
}

// --- encoding: JSON -> deflate-raw -> base64url (CompressionStream: browsers and Node 18+) ---
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
function toB64url(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function fromB64url(str) { const s = atob(str.replace(/-/g, '+').replace(/_/g, '/')); const u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8; }

export async function encodeRecord(rec) {
  return toB64url(await pipe(new TextEncoder().encode(JSON.stringify(rec)), new CompressionStream('deflate-raw')));
}
export async function decodeRecord(code) {
  const rec = JSON.parse(new TextDecoder().decode(await pipe(fromB64url(code.trim()), new DecompressionStream('deflate-raw'))));
  if (rec.f !== REPLAY_FORMAT) throw new Error('not a replay of this site');
  return rec;
}
