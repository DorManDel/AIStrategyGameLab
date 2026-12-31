// Game collector for AI Strategy Game Lab (Cloudflare Worker + D1).
//   POST /v1/games   {code, kind, names:[p0,p1], winner, turn, client}   from the site, only with the player's consent
//   GET  /v1/gif?q=<text>  GIF search for the room chat (needs the GIPHY_KEY secret)
//   GET  /v1/room/<CODE>  (WebSocket) a multiplayer Sandbox room, see room.js
//   GET  /v1/leaderboard   human players ('human' or 'human:<nickname>') per opponent
//   GET  /v1/stats   counts and win rates per pairing (public, aggregate only)
//   GET  /v1/games?after=<id>&limit=<n>   new games for the nightly training job (Authorization: Bearer READ_KEY)
// Stores the replay code and its summary, nothing else: no IP, no name. The nightly job replays every code and
// drops any that does not rebuild, so a bad upload cannot reach training.

export { Room } from './room.js';

const ORIGINS = ['https://dormandel.github.io', 'http://localhost:8765', 'http://127.0.0.1:8765'];
const MAX_CODE = 12000, MAX_ROWS = 500000;
const ID = /^[a-z0-9:_.-]{1,60}$/i;

const cors = origin => ({
  'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Vary': 'Origin',
});
const json = (body, status, origin) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors(origin) } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });

    // GIF search for the room chat, through the server so the GIPHY key stays private (secret GIPHY_KEY)
    if (req.method === 'GET' && url.pathname === '/v1/gif') {
      if (!ORIGINS.includes(origin)) return json({ error: 'origin' }, 403, origin);
      if (!env.GIPHY_KEY) return json({ error: 'no-key' }, 503, origin);
      const q = (url.searchParams.get('q') || '').slice(0, 50);
      const api = q ? `https://api.giphy.com/v1/gifs/search?q=${encodeURIComponent(q)}&` : 'https://api.giphy.com/v1/gifs/trending?';
      const r = await fetch(`${api}api_key=${env.GIPHY_KEY}&limit=18&rating=pg`, { cf: { cacheTtl: 300 } });
      if (!r.ok) return json({ error: 'giphy' }, 502, origin);
      const j = await r.json();
      const gifs = (j.data || []).map(g => ({ preview: g.images?.fixed_height_small?.url, url: g.images?.fixed_height?.url, title: g.title })).filter(g => g.url && g.preview);
      return json({ gifs }, 200, origin);
    }

    // multiplayer rooms (Sandbox): wss://api.dormandel.com/v1/room/<CODE>
    const room = url.pathname.match(/^\/v1\/room\/([A-Z0-9]{4,8})$/);
    if (room) {
      if (!ORIGINS.includes(origin)) return new Response('origin', { status: 403 });
      return env.ROOMS.get(env.ROOMS.idFromName(room[1])).fetch(req);
    }

    if (req.method === 'POST' && url.pathname === '/v1/games') {
      if (!ORIGINS.includes(origin)) return json({ error: 'origin' }, 403, origin);
      let g;
      try { g = await req.json(); } catch { return json({ error: 'json' }, 400, origin); }
      const names = Array.isArray(g.names) ? g.names : [];
      const ok = typeof g.code === 'string' && g.code.length > 20 && g.code.length <= MAX_CODE && /^[A-Za-z0-9_-]+$/.test(g.code)
        && ['auto', 'human'].includes(g.kind) && names.length === 2 && names.every(n => typeof n === 'string' && ID.test(n))
        && [0, 1, null].includes(g.winner ?? null) && Number.isInteger(g.turn) && g.turn >= 0 && g.turn <= 1000
        && (g.client == null || (typeof g.client === 'string' && /^[a-z0-9]{6,32}$/.test(g.client)));
      if (!ok) return json({ error: 'invalid' }, 400, origin);
      // Counting with COUNT(*) reads every row (D1 bills rows read): the totals live in small counter tables instead.
      const total = await env.DB.prepare("SELECT n FROM counts WHERE k = 'games'").first();
      if ((total?.n ?? 0) >= MAX_ROWS) return json({ error: 'full' }, 507, origin);
      const w = g.winner ?? null;
      const [r] = await env.DB.batch([
        env.DB.prepare('INSERT INTO games (at, kind, p0, p1, winner, turn, code, client) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(new Date().toISOString(), g.kind, names[0], names[1], w, g.turn, g.code, g.client ?? null),
        env.DB.prepare("INSERT INTO counts (k, n) VALUES ('games', 1), (?, 1) ON CONFLICT(k) DO UPDATE SET n = n + 1").bind('kind:' + g.kind),
        env.DB.prepare('INSERT INTO pairs (p0, p1, n, w0, w1) VALUES (?, ?, 1, ?, ?) ON CONFLICT(p0, p1) DO UPDATE SET n = n + 1, w0 = w0 + excluded.w0, w1 = w1 + excluded.w1')
          .bind(names[0], names[1], w === 0 ? 1 : 0, w === 1 ? 1 : 0),
      ]);
      return json({ id: r.meta.last_row_id }, 201, origin);
    }

    if (req.method === 'POST' && url.pathname === '/v1/feedback') {
      if (!ORIGINS.includes(origin)) return json({ error: 'origin' }, 403, origin);
      let f;
      try { f = await req.json(); } catch { return json({ error: 'json' }, 400, origin); }
      const text = typeof f.text === 'string' ? f.text.trim() : '';
      const ok = ['bug', 'idea', 'other'].includes(f.type) && text.length >= 3 && text.length <= 2000
        && (f.page == null || (typeof f.page === 'string' && /^[a-z0-9-]{1,30}$/.test(f.page)))
        && (f.replay == null || (typeof f.replay === 'string' && f.replay.length <= MAX_CODE && /^[A-Za-z0-9_-]+$/.test(f.replay)))
        && (f.client == null || (typeof f.client === 'string' && /^[a-z0-9]{6,32}$/.test(f.client)));
      if (!ok) return json({ error: 'invalid' }, 400, origin);
      const total = await env.DB.prepare("SELECT n FROM counts WHERE k = 'feedback'").first();
      if ((total?.n ?? 0) >= 5000) return json({ error: 'full' }, 507, origin);
      const [r] = await env.DB.batch([
        env.DB.prepare('INSERT INTO feedback (at, type, text, page, replay, client) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(new Date().toISOString(), f.type, text, f.page ?? null, f.replay ?? null, f.client ?? null),
        env.DB.prepare("INSERT INTO counts (k, n) VALUES ('feedback', 1) ON CONFLICT(k) DO UPDATE SET n = n + 1"),
      ]);
      return json({ id: r.meta.last_row_id }, 201, origin);
    }
    if (req.method === 'GET' && url.pathname === '/v1/feedback') {
      // private: read with the read key or 'npx wrangler d1 execute asgl-games --remote --command "SELECT * FROM feedback"'; never shown on the site
      if (!env.READ_KEY || req.headers.get('Authorization') !== `Bearer ${env.READ_KEY}`) return json({ error: 'key' }, 401, origin);
      const after = Math.max(0, parseInt(url.searchParams.get('after') || '0', 10) || 0);
      const rows = await env.DB.prepare('SELECT id, at, type, text, page, replay, status FROM feedback WHERE id > ? ORDER BY id LIMIT 200').bind(after).all();
      return json({ feedback: rows.results }, 200, origin);
    }

    if (req.method === 'GET' && url.pathname === '/') {
      const row = await env.DB.prepare("SELECT n FROM counts WHERE k = 'games'").first();
      return json({ service: 'AI Strategy Game Lab game collector', status: 'ok', games: row?.n ?? 0,
        site: 'https://dormandel.github.io/AIStrategyGameLab/', endpoints: ['POST /v1/games', 'GET /v1/stats', 'GET /v1/leaderboard', 'POST /v1/feedback'] }, 200, origin);
    }
    if (req.method === 'GET' && url.pathname === '/v1/leaderboard') {
      // human players' results per opponent, from the small pairs table (names 'human' or 'human:<nickname>'), cached a minute
      const cache = caches.default, key = new Request(url.origin + '/v1/leaderboard');
      const hit = await cache.match(key);
      if (hit) { const body = await hit.text(); return new Response(body, { headers: { 'Content-Type': 'application/json', ...cors(origin) } }); }
      const rows = await env.DB.prepare("SELECT p0, p1, n, w0, w1 FROM pairs WHERE p0 LIKE 'human%' OR p1 LIKE 'human%' ORDER BY n DESC LIMIT 500").all();
      const body = JSON.stringify({ pairs: rows.results });
      await cache.put(key, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=60' } }));
      return new Response(body, { headers: { 'Content-Type': 'application/json', ...cors(origin) } });
    }
    if (req.method === 'GET' && url.pathname === '/v1/stats') {
      // answered from the counter tables and cached for a minute at the edge
      const cache = caches.default, key = new Request(url.origin + '/v1/stats');
      const hit = await cache.match(key);
      if (hit) { const body = await hit.text(); return new Response(body, { headers: { 'Content-Type': 'application/json', ...cors(origin) } }); }
      const total = await env.DB.prepare("SELECT substr(k, 6) AS kind, n FROM counts WHERE k LIKE 'kind:%'").all();
      const pairs = await env.DB.prepare('SELECT p0, p1, n, w0, w1 FROM pairs ORDER BY n DESC LIMIT 50').all();
      const body = JSON.stringify({ total: total.results, pairs: pairs.results });
      await cache.put(key, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=60' } }));
      return new Response(body, { headers: { 'Content-Type': 'application/json', ...cors(origin) } });
    }

    if (req.method === 'GET' && url.pathname === '/v1/games') {
      if (!env.READ_KEY || req.headers.get('Authorization') !== `Bearer ${env.READ_KEY}`) return json({ error: 'auth' }, 401, origin);
      const after = Math.max(0, parseInt(url.searchParams.get('after') || '0', 10) || 0);
      const limit = Math.min(5000, Math.max(1, parseInt(url.searchParams.get('limit') || '1000', 10) || 1000));
      const rows = await env.DB.prepare('SELECT id, at, kind, p0, p1, winner, turn, code FROM games WHERE id > ? ORDER BY id LIMIT ?').bind(after, limit).all();
      return json({ games: rows.results }, 200, origin);
    }
    return json({ error: 'not found' }, 404, origin);
  },
};
