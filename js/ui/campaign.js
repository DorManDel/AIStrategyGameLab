// Campaign (an extra, outside the SRS): 10 Playground matches from the easiest bot to the trained model, each on
// a fixed map, some shorter or with the changing map. One star for a win, one for winning by a turn, one for
// keeping the Base at 60% or more. Progress stays in this browser; a level opens when the one before is won.

import { $, icon, esc } from './dom.js';
import { POLICIES } from '../policies/scripted.js';
import { baseOf } from '../core/game.js';

const KEY = 'asgl.campaign.v1';
const MODEL = 'best-model';
export const LEVELS = [
  { name: 'First steps', opp: 'random-valid', seed: 1101, turns: 200, dyn: false, fast: 110, tip: 'Workers on Gold, a Barracks, then Soldiers.' },
  { name: 'The rush', opp: 'rush', seed: 1202, turns: 200, dyn: false, fast: 130, tip: 'It attacks early: a Tower near your Base helps.' },
  { name: 'Behind walls', opp: 'turtle', seed: 1303, turns: 200, dyn: false, fast: 150, tip: 'It builds Towers: attack with a big group at once.' },
  { name: 'Shifting ground', opp: 'rush', seed: 1404, turns: 200, dyn: true, fast: 130, tip: 'Every few turns up to 3 cells toggle: watch the routes.' },
  { name: 'Short fuse', opp: 'turtle', seed: 1505, turns: 100, dyn: false, fast: 90, tip: '100 turns only: if nobody falls, the score decides.' },
  { name: 'The Warlord', opp: 'warlord', seed: 1606, turns: 200, dyn: false, fast: 160, tip: 'It defends when you come close and attacks with a lead.' },
  { name: 'Warlord on moving ground', opp: 'warlord', seed: 1707, turns: 200, dyn: true, fast: 170, tip: 'The same Warlord, and the map changes.' },
  { name: 'Evolved', opp: 'warlord-evo', fallback: 'warlord', seed: 1808, turns: 100, dyn: false, fast: 95, tip: 'Warlord with thresholds found by a genetic algorithm.' },
  { name: 'The machine', opp: MODEL, seed: 1909, turns: 200, dyn: false, fast: 180, tip: 'The site\'s best trained model (Stable-Baselines3 DQN).' },
  { name: 'Final exam', opp: MODEL, seed: 2010, turns: 200, dyn: true, fast: 180, tip: 'The trained model, on a changing map.' },
];

export function resolveOpponent(lv) {
  if (lv.opp === MODEL) return Object.keys(POLICIES).find(id => id.startsWith('model:') && POLICIES[id].trained) || Object.keys(POLICIES).find(id => POLICIES[id].trained) || 'warlord';
  return POLICIES[lv.opp] ? lv.opp : lv.fallback || 'warlord';
}
export function progress() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
/** Stars for a finished match of level index i (0 when lost). Saves the best. */
export function scoreLevel(i, s) {
  const lv = LEVELS[i], won = s.result?.winner === 0, base = baseOf(s, 0);
  const stars = won ? 1 + (s.turn <= lv.fast ? 1 : 0) + (base && base.hp / base.maxHp >= 0.6 ? 1 : 0) : 0;
  const p = progress(), was = p[i]?.stars || 0;
  p[i] = { stars: Math.max(was, stars), best: won ? Math.min(p[i]?.best ?? 999, s.turn) : p[i]?.best ?? null, tries: (p[i]?.tries || 0) + 1 };
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage unavailable */ }
  return { stars, was };
}

export function initCampaign(el, app) {
  function render() {
    const p = progress(), total = LEVELS.reduce((a, _, i) => a + (p[i]?.stars || 0), 0);
    el.innerHTML = `<div class="glass card stack">
      <div class="card-head"><h2>${icon('flag')} Campaign</h2><span class="tag">${total} / ${LEVELS.length * 3} ★</span></div>
      <p class="small" style="margin:0">Ten matches in the Playground, from the easiest bot to the trained model. ★ win · ★ win by the turn shown · ★ end with your Base at 60% or more. Win a level to open the next. <span class="dim">(An extra, outside the SRS.)</span></p>
      <div class="cp-grid">${LEVELS.map((lv, i) => {
        const open = i === 0 || (p[i - 1]?.stars || 0) > 0, st = p[i]?.stars || 0, opp = resolveOpponent(lv);
        return `<div class="cp-level${open ? '' : ' locked'}${st ? ' done' : ''}">
          <div class="row" style="justify-content:space-between"><b>${i + 1}. ${esc(lv.name)}</b><span class="cp-stars">${'★'.repeat(st)}<span class="dim">${'★'.repeat(3 - st)}</span></span></div>
          <div class="tiny dim">vs ${esc(POLICIES[opp]?.name || opp)} · ${lv.turns} turns${lv.dyn ? ' · changing map' : ''} · map ${lv.seed} · fast win: by turn ${lv.fast}</div>
          <div class="tiny">${esc(lv.tip)}</div>
          <div class="row" style="justify-content:space-between;align-items:center"><span class="tiny dim">${p[i]?.tries ? `${p[i].tries} tries${p[i].best ? ` · best win turn ${p[i].best}` : ''}` : ''}</span>
          <button class="btn small${open ? ' primary' : ''}" data-cp="${i}" ${open ? '' : 'disabled'}>${open ? icon('play') + 'Play' : 'Locked'}</button></div></div>`;
      }).join('')}</div></div>`;
  }
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-cp]'); if (!b || b.disabled) return;
    const i = +b.dataset.cp, lv = LEVELS[i];
    Object.assign(app.settings, { seed: lv.seed, opponent: resolveOpponent(lv), turnLimit: lv.turns, dynamic: lv.dyn, spectator: false });
    app.campaign = i;
    location.hash = 'playground';
    app.bus.emit('campaign', i);
  });
  app.bus.on('campaign-done', render);
  render();
  return { refresh: render };
}
