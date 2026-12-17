// Architecture view: layers, proposed M1–M12 module architecture, M5/M6 interfaces, traceability, visual pack.

import { $, $$, icon, esc } from './dom.js';

// Proposed SDD module set. Only M5 (Pathfinding) and M6 (Gymnasium Adapter) are confirmed team selections;
// the names of the other modules are a reconstruction for this site and may differ from the team's SDD.
export const MODULES = [
  { id: 'M1', name: 'Configuration', layer: 'core', srs: 'FR-CF-01, 02, 05', deps: [], web: 'js/config.js', desc: 'Loads and validates YAML configuration against the schema; single source of game parameters, reward weights and training settings.' },
  { id: 'M2', name: 'Game State & Entities', layer: 'core', srs: 'FR-GC-01..06, 23, 27', deps: ['M1'], web: 'js/core/game.js (state, entities)', desc: 'Grid, players, units, structures, Gold and occupancy. Serialisable for the state hash.' },
  { id: 'M3', name: 'Map & Dynamic Obstacles', layer: 'core', srs: 'FR-MP-01..08', deps: ['M1', 'M2', 'M5'], web: 'js/core/map.js', desc: 'Seeded symmetric generation, connectivity guarantee, map changes every N turns, map version.' },
  { id: 'M4', name: 'Rules Engine / Phase Controller', layer: 'core', srs: 'FR-GC-07..32, SRS 4.2.1', deps: ['M2', 'M3', 'M5'], web: 'js/core/game.js (phases, commands, combat)', desc: 'Phase sequence, command validation with reason codes, construction, movement, combat, victory and score.' },
  { id: 'M5', name: 'Pathfinding', layer: 'core', selected: true, srs: 'FR-PF-01..11, DR-06, NFR-P-01', deps: [], web: 'js/pathfinding/astar.js + planUnit() in game.js', desc: 'AStarPathfinder and RouteManager: minimum-cost routes, explicit no-route, route re-validation by map version, re-planning, attack-cell targeting.' },
  { id: 'M6', name: 'Gymnasium Adapter', layer: 'ai', selected: true, srs: 'FR-RL-01..17, DR-01..04, DR-08', deps: ['M4', 'M5', 'M7'], web: 'js/ai/features.js, actions.js, reward.js', desc: 'StrategyEnv with FeatureExtractor (41 values), ActionCatalog (mask), ActionExecutor and RewardCalculator.' },
  { id: 'M7', name: 'Scripted Opponents', layer: 'ai', srs: 'FR-OP-01..04', deps: ['M6'], web: 'js/policies/scripted.js', desc: 'Random-Valid, Rush and Turtle using the same action space and executor.' },
  { id: 'M8', name: 'Training & Evaluation', layer: 'ai', srs: 'FR-TR-01..11, DR-05, NFR-A', deps: ['M1', 'M6', 'M7'], web: 'browser demo: js/ai/dqn-trainer.js + train-worker.js (the SB3 pipeline is Python)', desc: 'SB3 DQN training, checkpoints, validation and test seed sets, evaluation reports with Wilson intervals.' },
  { id: 'M9', name: 'Agent Deployment', layer: 'ai', srs: 'FR-AI-01..07', deps: ['M6'], web: 'js/ai/model-store.js: loads the trained network, masked argmax', desc: 'Loads a trained model, queries it once per AI phase, masked greedy choice, Random-Valid fallback.' },
  { id: 'M10', name: 'Game Interface', layer: 'ui', srs: 'FR-UI-01..10', deps: ['M4', 'M9'], web: 'js/ui/playground.js, board.js', desc: 'Pygame interface: map, selection, commands, End Phase, menus and result screen.' },
  { id: 'M11', name: 'Analysis Panel & Logging', layer: 'ui', srs: 'FR-AN-01..08', deps: ['M6', 'M9'], web: 'js/ui/ailab.js', desc: 'Q-values, chosen action, invalid actions, reward components and decision logs.' },
  { id: 'M12', name: 'Replay & Persistence', layer: 'core', srs: 'FR-CF-03, 04, NFR-R-02', deps: ['M2', 'M4'], web: 'stateHash() in game.js', desc: 'Seed + configuration hash + ordered command list; deterministic replay ending in the same state hash.' },
];

const IFACE_M5 = `<span class="c"># M5 Pathfinding — proposed interface (Python, SDD level)</span>
<span class="k">class</span> <span class="t">Grid</span>(Protocol):
    width: int; height: int; version: int
    <span class="k">def</span> is_blocked(self, cell: int) -> bool      <span class="c"># obstacles + structures</span>

<span class="k">class</span> <span class="t">AStarPathfinder</span>:
    <span class="k">def</span> find_path(self, grid: Grid, start: int, goal: int) -> Route | NoRoute
    <span class="k">def</span> route_length(self, grid: Grid, a: int, b: int) -> int | None   <span class="c"># FR-PF-07</span>
    <span class="k">def</span> nearest_attack_cell(self, grid, unit_cell, target) -> int | None  <span class="c"># FR-PF-11</span>

<span class="k">class</span> <span class="t">RouteManager</span>:
    <span class="k">def</span> assign(self, unit_id: int, route: Route) -> None
    <span class="k">def</span> validate(self, unit_id: int, grid: Grid) -> bool   <span class="c"># map version check</span>
    <span class="k">def</span> replan(self, unit_id: int, grid: Grid) -> Route | NoRoute   <span class="c"># FR-PF-05</span>`;

const IFACE_M6 = `<span class="c"># M6 Gymnasium Adapter — proposed interface (Python, SDD level)</span>
<span class="k">class</span> <span class="t">StrategyEnv</span>(gymnasium.Env):
    observation_space = Box(0.0, 1.0, shape=(41,), dtype=float32)
    action_space = Discrete(10)
    <span class="k">def</span> reset(self, seed=None, options=None) -> tuple[obs, info]
    <span class="k">def</span> step(self, action: int) -> tuple[obs, reward, terminated, truncated, info]

<span class="k">class</span> <span class="t">FeatureExtractor</span>:  <span class="k">def</span> extract(self, state, player) -> ndarray[41]
<span class="k">class</span> <span class="t">ActionCatalog</span>:     <span class="k">def</span> mask(self, state, player) -> ndarray[10]
<span class="k">class</span> <span class="t">ActionExecutor</span>:    <span class="k">def</span> apply(self, state, player, action) -> ExecResult
<span class="k">class</span> <span class="t">RewardCalculator</span>:  <span class="k">def</span> compute(self, prev, next, result) -> RewardBreakdown
<span class="c"># info: reward components, invalid flag, result + reason (FR-RL-08, 13, 15)</span>`;

export const TRACE = [
  ['SRS 4.2 / Table 7', 'Default parameters', 'js/config.js', 'implemented'],
  ['SRS 4.2.1', 'Phase sequence, occupancy, combat priority, route persistence', 'js/core/game.js', 'implemented'],
  ['FR-GC-01..32', 'Game core rules and reason codes', 'js/core/game.js', 'implemented (see deviations)'],
  ['FR-MP-01..06, 08', 'Symmetric seeded map, connectivity, dynamic obstacles, map version', 'js/core/map.js, game.js', 'implemented'],
  ['FR-MP-07', 'Predefined maps from file', '—', 'not implemented'],
  ['FR-PF-01..07, 09, 11', 'A*, no-route, blocked cells, re-validation, conflicts, route length, timing', 'js/pathfinding/astar.js, game.js, pathlab.js', 'implemented'],
  ['FR-PF-08, 10', 'Jump Point Search and A*/JPS benchmark (Could)', '—', 'excluded from initial release'],
  ['FR-OP-01..04', 'Random-Valid, Rush, Turtle', 'js/policies/scripted.js', 'implemented'],
  ['SRS 4.5.2 / FR-RL-02, 14', '41-value observation with normalisation', 'js/ai/features.js', 'implemented'],
  ['SRS 4.5.3 / FR-RL-03..05', 'Action space, mask and executor', 'js/ai/actions.js', 'implemented'],
  ['SRS 4.5.4 / FR-RL-06..08', 'Reward formula and components', 'js/ai/reward.js', 'implemented (calculator)'],
  ['FR-RL-01, 09, 16, 17', 'Environment reset/step, terminated vs truncated', 'js/ai/env.js', 'implemented (JS mirror of the Gymnasium API)'],
  ['FR-RL-10..12', 'Gymnasium registration, SB3 check_env', '—', 'Python only; explained, not run'],
  ['SRS 4.5.5', 'DQN: replay buffer, ε-greedy, target network, checkpoints', 'js/ai/dqn-trainer.js, nn.js, train-worker.js', 'implemented in JS (browser demo settings)'],
  ['FR-TR-04, 06, 11', 'Validation on disjoint seeds, best checkpoint, Wilson interval', 'js/ai/dqn-trainer.js', 'implemented in the browser trainer'],
  ['FR-TR-01..03, 05, 07..10', 'SB3 pipeline, 5 training seeds, test report', 'Experiments view', 'Python scope; explained'],
  ['FR-AI-02, 07', 'Masked greedy choice, ties to lowest action', 'js/ai/dqn.js, model-store.js', 'implemented (synthetic or browser-trained weights)'],
  ['FR-UI-01..05, 07..09', 'Board, stats, selection, commands, route preview, End Phase + Enter, rejections, result', 'js/ui/playground.js', 'implemented (pause = spectator)'],
  ['FR-AN-01, 02', 'Q-values with mask, reward components', 'js/ui/ailab.js', 'implemented, synthetic Q-values'],
  ['FR-AI-05', 'Spectator mode with speed control', 'js/ui/playground.js', 'implemented (scripted vs scripted)'],
  ['FR-GC-14, NFR-R-02', 'Determinism, state hash', 'game.js stateHash(), tests', 'implemented'],
];

export const DEVIATIONS = [
  ['W-01', 'Training queue', 'A structure can hold several queued units; one appears per owner phase. Queued units count towards the limits. The SRS does not state a per-structure queue size.'],
  ['W-02', 'Build cancellation', 'If a build site becomes invalid before the Worker arrives, or the order is replaced, the cost is refunded and logged. The SRS does not define cancellation. Gold is lost if the Worker dies.'],
  ['W-03', 'Spawn fallback', 'If all cells next to a structure are taken, the unit appears on the nearest free cell within route distance 2; only if none exists is training delayed (FR-GC-17). Without this, Barracks next to the Base often blocked training permanently.'],
  ['W-04', 'Observation divisors', '"Gold left in nodes" is divided by the total initial node Gold (18,000) instead of 1,000 so the feature is not always clipped to 1. Income uses the Gold divisor 1,000. FR-RL-14 allows configured divisors.'],
  ['W-05', 'Tower placement', 'Ranking for "nearest to the route of the closest enemy unit": Manhattan distance to that enemy\'s A* route towards the Base, then distance to the own Base, then cell index.'],
  ['W-06', 'Map generator', 'Obstacle density (12%) and wall segment shapes are prototype choices. Starting nodes are placed next to the starting Workers so harvesting starts immediately.'],
  ['W-07', 'Pause', 'Turn-based human phases need no clock; pause/resume is available in spectator mode. A quit confirmation is replaced by Restart.'],
  ['W-11', 'Browser training settings', 'The in-browser DQN uses 50-turn matches, learning rate 5e-4, a 50k replay buffer, Double DQN and masked exploration by default, so learning is visible within minutes. All can be switched back (200 turns, 1e-4, mask off = FR-RL-05). SRS 4.5.5 lists the initial configuration for the Python project.'],
  ['W-12', 'Undo', 'Orders can be undone until End Phase (the state before the order is restored, later orders are re-applied). The SRS does not define undo; no rule changes for the opponent.'],
  ['W-08', 'Browser scope', 'The SRS lists web deployment as out of scope for the System. This site is a separate educational prototype and does not replace the Python / Pygame / Gymnasium implementation.'],
  ['W-09', 'Builder', 'BUILD actions may use a harvesting Worker if none is idle (SRS Table 9 asks for an idle one). A Worker waiting for a free cell next to its node is not idle. Otherwise Turtle repeats EXPAND and can fail to build.'],
  ['W-10', 'Attack conditions', 'Rush and Turtle count queued Soldiers towards their 3 and 8 (SRS Table 11: "has at least"). Otherwise Soldiers crowding the Barracks can stop training below the threshold, and Turtle never attacks.'],
];

const PACK = [
  ['01_architecture', 'System architecture'], ['03_phase', 'Phase sequence'], ['02_end_conditions', 'Match termination'], ['14_action_budget', 'Commands vs strategic actions'],
  ['11_selected_modules', 'Selected modules M5 + M6'], ['25_action_mask', 'Action validity'], ['04_features', 'Observation groups'], ['05_network', 'DQN architecture'],
  ['06_reward', 'Reward components'], ['19_route_before', 'Route before change'], ['19_route_after', 'Route after change'], ['20_map', 'Opening map'],
  ['23_economy', 'Harvest example'], ['24_score', 'Score at turn limit'], ['16_opponents', 'Scripted opponents'], ['12_course', 'Course workflow'],
];

export function initArchitecture(root) {
  const byLayer = l => MODULES.filter(m => m.layer === l);
  const modBtn = m => `<button class="mod ${m.selected ? 'selected' : ''}" data-mod="${m.id}"><span class="id">${m.id}${m.selected ? ' · selected' : ''}</span><b>${m.name}</b><span>${m.srs}</span></button>`;
  root.innerHTML = `
  <div class="page">
    <div class="page-head">
      <div><h1>Architecture</h1><p>Layered design from SRS 4.3 (dependencies point downward only) and the team's proposed module architecture for the SDD.</p></div>
      <div class="row"><span class="chip-src">SRS 4.3</span><span class="chip-src">NFR-M-01</span><span class="badge purple">M5 + M6 · approval pending</span></div>
    </div>

    <div class="glass card">
      <h2>${icon('layers')} Layers</h2>
      <div class="layers">
        <div class="layer ui"><div><b>Interface</b><div class="small dim">uses AI layer and Game Core; reads state</div></div><div class="chips">${['Board and commands', 'Metrics panel', 'Menus and spectator'].map(x => `<span class="badge blue">${x}</span>`).join('')}</div></div>
        <div class="layer ai"><div><b>AI layer</b><div class="small dim">uses Game Core</div></div><div class="chips">${['DQN agent', 'Gymnasium adapter', 'Scripted opponents', 'Training & evaluation'].map(x => `<span class="badge purple">${x}</span>`).join('')}</div></div>
        <div class="layer core"><div><b>Game Core</b><div class="small dim">depends on nothing else; headless</div></div><div class="chips">${['State & rules', 'Map & dynamic obstacles', 'A* pathfinding', 'Configuration'].map(x => `<span class="badge green">${x}</span>`).join('')}</div></div>
      </div>
      <p class="tiny dim" style="margin:8px 0 0">This prototype follows the same rule: <code>js/core</code> and <code>js/pathfinding</code> import nothing from <code>js/ui</code> and run under Node for the automated tests.</p>
    </div>

    <div class="glass card">
      <div class="card-head"><h2>${icon('grid')} M1–M12 module architecture</h2><span class="tag prop">proposed SDD design · not an SRS requirement</span></div>
      <div class="stack">
        <div class="small dim">Interface</div><div class="mod-grid">${byLayer('ui').map(modBtn).join('')}</div>
        <div class="small dim">AI layer</div><div class="mod-grid">${byLayer('ai').map(modBtn).join('')}</div>
        <div class="small dim">Game Core</div><div class="mod-grid">${byLayer('core').map(modBtn).join('')}</div>
      </div>
      <div id="ar-detail" style="margin-top:12px"></div>
      <p class="tiny dim" style="margin:8px 0 0">M5 Pathfinding and M6 Gymnasium Adapter are the team's selection for detailed design, pending lecturer approval. The remaining module names and boundaries are reconstructed for this site and may differ from the submitted SDD.</p>
    </div>

    <div class="grid-2">
      <div class="glass card"><div class="card-head"><h2>${icon('route')} M5 interfaces</h2><span class="tag prop">proposed</span></div><div class="iface">${IFACE_M5}</div></div>
      <div class="glass card"><div class="card-head"><h2>${icon('brain')} M6 interfaces</h2><span class="tag prop">proposed</span></div><div class="iface">${IFACE_M6}</div></div>
    </div>

    <div class="glass card">
      <div class="card-head"><h2>${icon('check')} SRS traceability — this prototype</h2><span class="small dim">references only; the SRS document is not published here</span></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>SRS reference</th><th>Topic</th><th>Prototype location</th><th>Status</th></tr></thead><tbody>
        ${TRACE.map(([r, t, f, s]) => `<tr><td><span class="chip-src">${r}</span></td><td>${t}</td><td class="mono small">${f}</td><td>${statusBadge(s)}</td></tr>`).join('')}
      </tbody></table></div>
    </div>

    <div class="glass card">
      <h2>${icon('alert')} Documented deviations and interpretations</h2>
      <div class="tbl-wrap"><table class="tbl"><tbody>${DEVIATIONS.map(([id, t, d]) => `<tr><td class="mono nowrap">${id}</td><td class="nowrap"><b>${t}</b></td><td class="small">${esc(d)}</td></tr>`).join('')}</tbody></table></div>
    </div>

    <div class="glass card">
      <div class="card-head"><h2>${icon('eye')} Visual handoff pack</h2><span class="small dim">educational reconstructions, not official SDD diagrams or measured results</span></div>
      <div class="gallery">${PACK.map(([f, c]) => `<figure data-src="assets/pack/${f}.svg"><img loading="lazy" src="assets/pack/${f}.svg" alt="${c}"><figcaption>${c}</figcaption></figure>`).join('')}</div>
    </div>
  </div>
  <div class="lightbox" id="ar-lb"><img alt=""></div>`;

  const detail = id => {
    const m = MODULES.find(x => x.id === id);
    const users = MODULES.filter(x => x.deps.includes(id)).map(x => x.id);
    $$('.mod', root).forEach(b => {
      b.classList.toggle('hl', m.deps.includes(b.dataset.mod) || users.includes(b.dataset.mod));
      b.style.outline = b.dataset.mod === id ? '2px solid rgba(255,255,255,.5)' : '';
    });
    $('#ar-detail', root).innerHTML = `<div class="notice info" style="display:block">
      <b>${m.id} · ${m.name}</b>${m.selected ? ' <span class="badge purple">selected for detailed design</span>' : ''}<br>${m.desc}
      <div class="row small" style="margin-top:6px"><span class="dim">Depends on:</span>${m.deps.map(d => `<span class="badge">${d}</span>`).join('') || '<span class="dim">nothing</span>'}
      <span class="dim" style="margin-left:10px">Used by:</span>${users.map(d => `<span class="badge">${d}</span>`).join('') || '<span class="dim">—</span>'}
      <span class="dim" style="margin-left:10px">SRS:</span><span class="chip-src">${m.srs}</span>
      <span class="dim" style="margin-left:10px">Prototype:</span><span class="mono">${esc(m.web)}</span></div></div>`;
  };
  root.addEventListener('click', e => {
    const b = e.target.closest('.mod'); if (b) detail(b.dataset.mod);
    const f = e.target.closest('figure[data-src]');
    if (f) { const lb = $('#ar-lb', root); lb.querySelector('img').src = f.dataset.src; lb.classList.add('show'); }
    if (e.target.closest('#ar-lb')) $('#ar-lb', root).classList.remove('show');
  });
  detail('M5');
  return {};
}

function statusBadge(s) {
  const c = s.startsWith('implemented') ? 'green' : s.startsWith('not') || s.startsWith('excluded') ? 'red' : 'warn';
  return `<span class="badge ${c}">${s}</span>`;
}
