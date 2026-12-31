// Elo rating for the person playing in this browser (an extra, outside the SRS). The bots' ratings come from a
// round robin between them (tools/rate-bots.mjs -> models/elo.json); the player starts at 1000 and moves after
// every finished Playground game against a bot. "For my level" picks the bot rated just above the player.

const KEY = 'asgl.elo.v1';
let bots = null, loading = null;

export function loadBotRatings(base = '') {
  loading ??= fetch(`${base}models/elo.json`, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).then(j => { bots = j?.ratings || {}; return bots; }).catch(() => (bots = {}));
  return loading;
}
export const botRatings = () => bots || {};
export const botRating = id => bots?.[id] ?? (id.startsWith('model:') || id.startsWith('dqn') ? 1300 : 1000);

export function myRating() {
  try { return JSON.parse(localStorage.getItem(KEY)) || { r: 1000, n: 0, history: [] }; } catch { return { r: 1000, n: 0, history: [] }; }
}
export const expected = (a, b) => 1 / (1 + 10 ** ((b - a) / 400));

/** Updates the player's rating after a game against bot `id` (outcome 'win' | 'loss' | 'draw'). Returns { before, after }. */
export function rateGame(id, outcome) {
  const me = myRating(), opp = botRating(id), score = outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0;
  const k = me.n < 10 ? 48 : 24, before = me.r;
  me.r = Math.round(me.r + k * (score - expected(me.r, opp)));
  me.n++; me.history.push([Date.now(), me.r, id, score]); if (me.history.length > 200) me.history.shift();
  try { localStorage.setItem(KEY, JSON.stringify(me)); } catch { /* storage unavailable */ }
  return { before, after: me.r };
}

/** The bot to play next for a fair but hard game: the lowest-rated one at or above the player's rating + 50. */
export function matchedOpponent(ids) {
  const target = myRating().r + 50;
  const list = ids.map(id => [id, botRating(id)]).sort((a, b) => a[1] - b[1]);
  return (list.find(([, r]) => r >= target) || list[list.length - 1])?.[0];
}
