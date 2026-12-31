// Leaderboard: how human players do against each bot and model. Two parts:
//  - Your ladder (this browser): your results per opponent, from the easiest to the hardest, with a medal for each
//    one you have beaten and your fastest win. Works without sharing.
//  - Everyone (shared games): the collector's results for players named 'human:<nickname>' (or 'human' when no
//    nickname is set). Only games you chose to share are there.

import { $, icon, esc } from './dom.js';
import { POLICIES } from '../policies/scripted.js';
import { nickname, setNickname, myTally, leaderboard, sharing } from '../core/collect.js';
import { loadBotRatings, botRating, myRating } from '../core/elo.js';

// easiest first; trained models (any 'model:' id) come last
const LADDER = ['random-valid', 'rush', 'turtle', 'warlord'];
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '—');
const nameOf = id => POLICIES[id]?.name || id.replace(/^model:/, '');

export function initLeaderboard(el) {
  el.innerHTML = `<div class="glass card stack">
    <div class="card-head"><h2>${icon('flag')} Leaderboard</h2><button class="btn small" id="lb-refresh">${icon('restart')}Refresh</button></div>
    <p class="small" style="margin:0">Play in the <b>Playground</b> against any bot or model. Beat each opponent on the ladder, from the easiest to the trained models, and try to win faster each time.</p>
    <label class="small row" style="gap:8px;align-items:center">Your name on the leaderboard
      <input class="input" id="lb-nick" maxlength="20" placeholder="anonymous" style="max-width:180px" value="${esc(nickname())}">
      <span class="tiny dim">letters, digits, - and _. Shown with games you share (setting in the Playground).</span></label>
    <h3 class="small" style="margin:4px 0 0">Your ladder (this browser)</h3>
    <div id="lb-mine"></div>
    <h3 class="small" style="margin:4px 0 0">Everyone (shared games)</h3>
    <div id="lb-all"><p class="small dim">Loading…</p></div>
  </div>`;

  function mine() {
    const t = myTally();
    const ids = [...LADDER, ...Object.keys(POLICIES).filter(id => POLICIES[id].trained && POLICIES[id].json)];
    for (const id of Object.keys(t)) if (!ids.includes(id)) ids.push(id);
    const beaten = ids.filter(id => t[id]?.w > 0).length, me = myRating();
    ids.sort((a, b) => botRating(a) - botRating(b));
    $('#lb-mine', el).innerHTML = `<p class="small" style="margin:0 0 6px">Beaten <b>${beaten}</b> of ${ids.length} opponents · your Elo rating <b>${me.r}</b> <span class="tiny dim">(${me.n} full-length games; bots rated by a round robin between them)</span></p>
      <div class="lb-ladder">${ids.map((id, i) => {
        const r = t[id];
        return `<div class="lb-step${r?.w ? ' won' : ''}"><span class="lb-medal">${r?.w ? '🏅' : i + 1}</span><b>${esc(nameOf(id))}</b> <span class="tiny mono dim">${botRating(id)}</span>
          <span class="tiny dim">${r ? `${r.w}W ${r.l}L ${r.d}D · ${pct(r.w, r.n)}${r.best ? ` · fastest win: turn ${r.best}` : ''}` : 'not played yet'}</span></div>`;
      }).join('')}</div>`;
  }

  async function all() {
    const box = $('#lb-all', el);
    const data = await leaderboard();
    if (!data) { box.innerHTML = '<p class="small dim">The shared results are not reachable right now.</p>'; return; }
    const players = new Map();
    for (const r of data.pairs || []) for (const side of [0, 1]) {
      const me = side ? r.p1 : r.p0, opp = side ? r.p0 : r.p1;
      if (!/^human/.test(me) || /^human/.test(opp)) continue;
      const p = players.get(me) || { name: me.replace(/^human:?/, '') || 'anonymous', n: 0, w: 0, opps: new Map() };
      const w = side ? r.w1 : r.w0;
      p.n += r.n; p.w += w;
      const o = p.opps.get(opp) || { n: 0, w: 0 }; o.n += r.n; o.w += w; p.opps.set(opp, o);
      players.set(me, p);
    }
    const rows = [...players.values()].map(p => ({ ...p, beaten: [...p.opps.values()].filter(o => o.w > 0).length }))
      .sort((a, b) => b.beaten - a.beaten || b.w - a.w || a.n - b.n);
    box.innerHTML = rows.length ? `<div class="scroll-box"><table class="tbl small"><thead><tr><th>#</th><th>Player</th><th>Opponents beaten</th><th>Wins</th><th>Games</th><th>Win rate</th><th>Against</th></tr></thead><tbody>${rows.map((p, i) => `<tr${p.name === nickname() ? ' class="win"' : ''}>
        <td class="mono">${i + 1}</td><td><b>${esc(p.name)}</b></td><td class="mono">${p.beaten}</td><td class="mono">${p.w}</td><td class="mono">${p.n}</td><td class="mono">${pct(p.w, p.n)}</td>
        <td class="tiny">${[...p.opps.entries()].sort((a, b) => b[1].n - a[1].n).map(([o, r]) => `${esc(nameOf(o))} ${r.w}/${r.n}`).join(' · ')}</td></tr>`).join('')}</tbody></table></div>`
      : `<p class="small dim">No shared human games yet.${sharing() ? '' : ' Turn on sharing in the Playground to appear here.'}</p>`;
  }

  el.addEventListener('change', e => { if (e.target.id === 'lb-nick') { e.target.value = setNickname(e.target.value); all(); } });
  el.addEventListener('click', e => { if (e.target.closest('#lb-refresh')) { mine(); all(); } });
  loadBotRatings().then(() => mine());
  return { refresh() { mine(); all(); } };
}
