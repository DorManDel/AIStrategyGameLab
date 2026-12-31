// Application shell: navigation between independent views (single page, hash routing).

import { $, $$, icon, installTooltips, bus } from './ui/dom.js';
import { initPlayground } from './ui/playground.js';
import { POLICIES } from './policies/scripted.js';
import { flushQueue } from './core/collect.js';
import { loadStoredModel, loadLibrary } from './ai/model-store.js';

loadStoredModel();   // a model trained in an earlier visit becomes available as an opponent
loadLibrary();       // models/ of the site (tools/train.mjs, python/) and models kept in earlier visits: more players

const VIEWS = [
  { id: 'playground', label: 'Playground', icon: 'grid', load: async el => initPlayground(el, app) },
  { id: 'pathfinding', label: 'Pathfinding Lab', icon: 'route', load: async el => (await import('./ui/pathlab.js')).initPathLab(el, app) },
  { id: 'ai', label: 'AI Lab', icon: 'brain', load: async el => (await import('./ui/ailab.js')).initAILab(el, app) },
  { id: 'train', label: 'Training', icon: 'cpu', load: async el => (await import('./ui/training.js')).initTraining(el, app) },
  { id: 'sandbox', label: 'Sandbox', icon: 'sword', load: async el => (await import('./ui/sandbox.js')).initSandbox(el, app) },
  { id: 'friends', label: 'Friends', icon: 'users', load: async el => (await import('./ui/friends.js')).initFriends(el, app) },
  { id: 'rules', label: 'Game Rules', icon: 'book', load: async el => (await import('./ui/rules.js')).initRules(el, app) },
  { id: 'architecture', label: 'Architecture', icon: 'layers', load: async el => (await import('./ui/architecture.js')).initArchitecture(el, app) },
  { id: 'experiments', label: 'Experiments', icon: 'flask', load: async el => (await import('./ui/experiments.js')).initExperiments(el, app) },
];

export const app = {
  view: null,
  match: null,
  policies: [null, 'turtle'],
  settings: { seed: 7, opponent: 'random-valid', dynamic: true, spectator: false, p1policy: 'rush', speed: 2, turnLimit: 200,
    view3d: new URLSearchParams(location.search).get('view') === '3d', gl: new URLSearchParams(location.search).get('view') === 'gl' },
  bus,
  loaded: new Map(),
};
window.__app = app; // debugging aid for the browser console

function buildTabs() {
  $('#tabs').innerHTML = VIEWS.map(v =>
    `<button class="tab" role="tab" id="tab-${v.id}" aria-controls="view-${v.id}" data-view="${v.id}">${icon(v.icon)}<span>${v.label}</span></button>`).join('');
  $('#tabs').addEventListener('click', e => {
    const b = e.target.closest('.tab'); if (b) location.hash = b.dataset.view;
  });
}

async function show(id) {
  const v = VIEWS.find(x => x.id === id) || VIEWS[0];
  app.view = v.id;
  for (const t of $$('.tab')) t.setAttribute('aria-selected', String(t.dataset.view === v.id));
  for (const s of $$('.view')) s.classList.toggle('active', s.dataset.view === v.id);
  const el = $(`#view-${v.id}`);
  if (!app.loaded.has(v.id)) {
    try { app.loaded.set(v.id, await v.load(el)); }
    catch (err) { console.error(err); el.innerHTML = `<div class="glass card"><h2>Could not load this view</h2><p class="mono small">${String(err)}</p></div>`; }
  }
  app.loaded.get(v.id)?.onShow?.();
  bus.emit('view', v.id);
}

installTooltips();
buildTabs();
// The Playground always loads first so the other views can read the live match state.
await show('playground');
if (new URLSearchParams(location.search).has('room')) history.replaceState(null, '', location.pathname + location.search + '#friends');   // an invitation link
const initial = location.hash.slice(1);
if (initial && initial !== 'playground') await show(initial);
addEventListener('hashchange', () => show(location.hash.slice(1)));
// games that could not be shared earlier are sent when the collector answers again
setTimeout(() => flushQueue(), 4000); setInterval(() => flushQueue(), 6 * 60 * 1000);
import('./ui/feedback.js').then(m => m.initFeedback(app)).catch(() => {});

// First visit: a short welcome with the four main ways to use the site (?welcome shows it again).
const qs = new URLSearchParams(location.search);
if ((!localStorage.getItem('asgl.welcome.v1') && !initial && !qs.has('replay') && !qs.has('room')) || qs.has('welcome')) {
  const w = document.createElement('div'); w.className = 'welcome';
  const tile = (id, ic, title, text) => `<button class="w-tile" data-w="${id}"><b>${icon(ic)}${title}</b><span class="small">${text}</span></button>`;
  w.innerHTML = `<div class="glass w-card"><h2 style="margin:0">Welcome to AI Strategy Game Lab</h2>
    <p class="small" style="margin:6px 0 0">A small strategy game where trained AI models (DQN) play, learn and compete. What would you like to do?</p>
    <div class="w-grid">
      ${tile('play', 'sword', 'Play a match', 'You against a trained model. Every game you play teaches it.')}
      ${tile('watch', 'eye', 'Watch the models', 'The best model against the scripted opponents, one match after another.')}
      ${tile('sandbox', 'flag', 'Sandbox', 'Up to 6 armies, teams or all against a horde, no turn limit.')}
      ${tile('train', 'cpu', 'Training &amp; league', 'Train in the browser, autoplay, a knockout league, the nightly results.')}
    </div>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn small" data-w="close">Skip</button></div></div>`;
  document.body.appendChild(w);
  w.addEventListener('click', ev => {
    const b = ev.target.closest('[data-w]'); if (!b && ev.target !== w) return;
    const what = b?.dataset.w || 'close';
    localStorage.setItem('asgl.welcome.v1', '1'); w.remove();
    if (what === 'sandbox' || what === 'train') { location.hash = what; return; }
    const pg = document.querySelector('#view-playground'), q = s => pg.querySelector(s);
    pg.querySelector('[data-tut=skip]')?.click();
    const best = Object.keys(POLICIES).find(id => id.startsWith('model:'));
    q('#pg-setup-btn')?.click();
    setTimeout(() => {
      if (what === 'watch') { q('#pg-spectator').checked = true; if (best) q('#pg-p1pol').value = best; q('#pg-opp').value = 'rush'; }
      else { q('#pg-spectator').checked = false; if (best) q('#pg-opp').value = best; }
      q('#pg-new').click();
      if (what === 'watch') setTimeout(() => { const l = q('#pg-loop'); if (l && !l.checked) { l.checked = true; l.dispatchEvent(new Event('change', { bubbles: true })); } }, 300);
    }, 200);
  });
}
