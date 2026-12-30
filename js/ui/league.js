// Knockout league: the site's players (scripted policies and trained models) in a single-elimination bracket.
// Every pairing is best of 3 real matches (the assignment's rules, 200 turns, sides swap), on fresh seeds
// (validation and test seeds are never used). Each match can be watched as a replay, in 2D or 3D.

import { $, icon, esc } from './dom.js';
import { POLICIES } from '../policies/scripted.js';
import { makeConfig } from '../config.js';
import { createMatch, endPhase } from '../core/game.js';
import { applyStrategicAction } from '../ai/actions.js';
import { newRecord, recordAI, finishRecord, encodeRecord } from '../core/replay.js';

const reserved = s => (s >= 10001 && s <= 10040) || (s >= 20001 && s <= 20100);
const nameOf = id => POLICIES[id]?.name || id;

async function playMatch(names) {
  let seed; do seed = 1 + Math.floor(Math.random() * 999999); while (reserved(seed));
  const s = createMatch(makeConfig({ dynamicObstacles: { enabled: true }, match: { turnLimit: 200 } }), seed, { controllers: ['ai', 'ai'] });
  const rec = newRecord({ seed, dynamic: true, turnLimit: 200, controllers: ['ai', 'ai'], names });
  while (!s.result) { const p = s.active, a = POLICIES[names[p]].choose(s, p); applyStrategicAction(s, a, 'deploy'); recordAI(rec, p, a); endPhase(s); }
  finishRecord(rec, s);
  return { names, seed, winner: s.result.winner, turn: s.result.turn, reason: s.result.reason, scores: s.result.scores, code: await encodeRecord(rec) };
}

export function initLeague(el) {
  const st = { running: false, stop: false, rounds: [], champs: {}, leagues: 0 };
  const ids = () => Object.keys(POLICIES).filter(id => id !== 'human');
  el.innerHTML = `<div class="glass card stack">
    <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><h2 style="margin:0">${icon('flag')}Knockout league</h2><span class="tag">best of 3 · 200 turns · new seeds</span></div>
    <p class="small" style="margin:0">Pick the players. They are drawn into a bracket; each pairing plays up to 3 matches (sides swap) and the winner goes on. A tie is broken by the total end score. Every match has <b>Replay</b> and <b>3D</b> buttons.</p>
    <div class="row" id="lg-players" style="gap:6px 14px;flex-wrap:wrap"></div>
    <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn primary" id="lg-start">${icon('play')}Start league</button><button class="btn" id="lg-stop" disabled>${icon('pause')}Stop</button>
      <label class="toggle tiny" data-tip="When a league ends, start another one with a new draw, until you turn this off"><input type="checkbox" id="lg-loop">Non-stop</label><span class="small" id="lg-stat"></span></div>
    <div class="lg-bracket" id="lg-bracket"></div>
    <div id="lg-champs" class="small"></div>
  </div>`;
  function players() {
    $('#lg-players', el).innerHTML = ids().map(id => `<label class="toggle tiny"><input type="checkbox" data-pl="${esc(id)}" checked>${esc(nameOf(id))}${POLICIES[id].trained ? ' <span class="muted">(trained)</span>' : ''}</label>`).join('');
  }
  players();

  const watch = (m, gl) => `./?${gl ? 'view=gl&' : ''}replay=${encodeURIComponent(m.code)}#playground`;
  function draw() {
    $('#lg-bracket', el).innerHTML = st.rounds.map((r, i) => `<div class="lg-col"><div class="lg-rt">${i === st.rounds.length - 1 && r.length === 1 && r[0].done ? 'Final' : `Round ${i + 1}`}</div>${r.map(p => `
      <div class="lg-pair ${p.done ? 'done' : p.live ? 'live' : ''}">
        ${[0, 1].map(k => p.ids[k] ? `<div class="lg-p ${p.done && p.winner === p.ids[k] ? 'win' : p.done ? 'lose' : ''}"><span>${esc(nameOf(p.ids[k]))}</span><b>${p.bye ? '' : p.wins[k]}</b></div>` : '<div class="lg-p muted"><span>(bye)</span></div>').join('')}
        ${p.games.length ? `<div class="lg-games">${p.games.map((g, j) => `<span class="lg-g" title="${esc(nameOf(g.names[0]))} (blue) vs ${esc(nameOf(g.names[1]))} (red): ${g.winner < 0 ? 'draw' : nameOf(g.names[g.winner]) + ' wins'} at turn ${g.turn}">G${j + 1} <a href="${watch(g)}" target="_blank" rel="noopener">${icon('play')}</a><a href="${watch(g, true)}" target="_blank" rel="noopener">3D</a></span>`).join('')}</div>` : ''}
      </div>`).join('')}</div>`).join('');
    const ch = Object.entries(st.champs).sort((a, b) => b[1] - a[1]);
    $('#lg-champs', el).innerHTML = ch.length ? `<b>Champions so far</b> (${st.leagues} league${st.leagues === 1 ? '' : 's'}): ${ch.map(([id, n]) => `${esc(nameOf(id))} ×${n}`).join(' · ')}` : '';
  }

  async function run() {
    const chosen = [...el.querySelectorAll('[data-pl]:checked')].map(x => x.dataset.pl);
    if (chosen.length < 2) { $('#lg-stat', el).textContent = 'Pick at least 2 players.'; return; }
    st.running = true; st.stop = false; $('#lg-start', el).disabled = true; $('#lg-stop', el).disabled = false;
    let alive = chosen.sort(() => Math.random() - 0.5);
    st.rounds = [];
    while (alive.length > 1 && !st.stop) {
      const size = 2 ** Math.ceil(Math.log2(alive.length)), byes = size - alive.length, round = [];
      for (let i = 0; i < alive.length;) {
        if (round.length < byes) round.push({ ids: [alive[i++], null], wins: [0, 0], games: [], bye: true, done: true, winner: alive[i - 1] });
        else round.push({ ids: [alive[i++], alive[i++]], wins: [0, 0], games: [], score: [0, 0] });
      }
      st.rounds.push(round); draw();
      for (const p of round) {
        if (p.bye) continue;
        p.live = true; draw();
        for (let g = 0; (g < 3 || (p.wins[0] === p.wins[1] && g < 5)) && Math.max(...p.wins) < 2 && !st.stop; g++) {
          $('#lg-stat', el).textContent = `${nameOf(p.ids[0])} vs ${nameOf(p.ids[1])}, match ${g + 1}…`;
          await new Promise(r => setTimeout(r, 30));
          const swap = g % 2 === 1, names = swap ? [p.ids[1], p.ids[0]] : [p.ids[0], p.ids[1]];
          const m = await playMatch(names);
          p.games.push(m);
          for (let side = 0; side < 2; side++) p.score[names[side] === p.ids[0] ? 0 : 1] += m.scores?.[side] || 0;
          if (m.winner >= 0) p.wins[names[m.winner] === p.ids[0] ? 0 : 1]++;
          draw();
        }
        if (st.stop) break;
        p.live = false; p.done = true;
        p.winner = p.wins[0] !== p.wins[1] ? p.ids[p.wins[0] > p.wins[1] ? 0 : 1] : p.ids[p.score[0] >= p.score[1] ? 0 : 1];
        draw();
      }
      alive = round.map(p => p.winner).filter(Boolean);
    }
    st.running = false; $('#lg-start', el).disabled = false; $('#lg-stop', el).disabled = true;
    if (!st.stop && alive.length === 1) {
      st.leagues++; st.champs[alive[0]] = (st.champs[alive[0]] || 0) + 1;
      $('#lg-stat', el).innerHTML = `🏆 <b>${esc(nameOf(alive[0]))}</b> wins the league.`;
      draw();
      if ($('#lg-loop', el).checked) setTimeout(() => { if ($('#lg-loop', el).checked && !st.running) run(); }, 2500);
    } else $('#lg-stat', el).textContent = 'Stopped.';
  }
  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'lg-start' && !st.running) run();
    if (b.id === 'lg-stop') st.stop = true;
  });
  return { refreshPlayers: () => { if (!st.running) players(); } };
}
