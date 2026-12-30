// Application shell: navigation between independent views (single page, hash routing).

import { $, $$, icon, installTooltips, bus } from './ui/dom.js';
import { initPlayground } from './ui/playground.js';
import { loadStoredModel, loadLibrary } from './ai/model-store.js';

loadStoredModel();   // a model trained in an earlier visit becomes available as an opponent
loadLibrary();       // models/ of the site (tools/train.mjs, python/) and models kept in earlier visits: more players

const VIEWS = [
  { id: 'playground', label: 'Playground', icon: 'grid', load: async el => initPlayground(el, app) },
  { id: 'pathfinding', label: 'Pathfinding Lab', icon: 'route', load: async el => (await import('./ui/pathlab.js')).initPathLab(el, app) },
  { id: 'ai', label: 'AI Lab', icon: 'brain', load: async el => (await import('./ui/ailab.js')).initAILab(el, app) },
  { id: 'train', label: 'Training', icon: 'cpu', load: async el => (await import('./ui/training.js')).initTraining(el, app) },
  { id: 'sandbox', label: 'Sandbox', icon: 'sword', load: async el => (await import('./ui/sandbox.js')).initSandbox(el, app) },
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
const initial = location.hash.slice(1);
if (initial && initial !== 'playground') await show(initial);
addEventListener('hashchange', () => show(location.hash.slice(1)));
