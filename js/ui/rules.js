// Game Rules explorer: objects, turn vs phase, commands vs strategic actions, phase sequence, victory.

import { CONFIG, REASONS } from '../config.js';
import { ACTION_INFO } from '../ai/actions.js';
import { POLICIES } from '../policies/scripted.js';
import { $, $$, icon, COLORS } from './dom.js';

const PHASE_STEPS = [
  ['Complete pending construction and training', 'Structures started in the owner\'s previous phase complete; trained units appear on a free cell next to their structure. Routes are re-validated.', 'SRS 4.2.1, FR-GC-09/10/21, FR-PF-05'],
  ['Harvest resources', 'Each Worker on or next to a resource node harvests 10 Gold, at most 2 Workers per node.', 'FR-GC-08'],
  ['Accept and validate orders', 'Human: up to 3 commands. AI: 1 strategic action. Gold is deducted on acceptance; rejected commands return a reason code and do not count.', 'FR-GC-16/20/24/26/28'],
  ['Process construction and movement', 'Workers that reach their site start building (the site is occupied from then on). Units move up to 3 cells along their routes, lower ID first; occupied cells cannot be passed.', 'FR-PF-04/06, FR-GC-23/32'],
  ['Resolve combat', 'Units with an enemy in range 1 and Towers with an enemy in range 3 attack one target each: enemy Base (if ATTACK_BASE and in range) → Soldier → Worker → structure → lowest HP → lowest ID.', 'FR-GC-11/22/30'],
  ['Remove destroyed objects, check victory', 'Objects at 0 HP are removed. If the opponent\'s Base was destroyed, the match ends in this phase.', 'FR-GC-12/18'],
  ['Pass control to the opponent', 'The other player\'s phase begins. Attacks happen only in the attacker\'s own phase, so there is no retaliation in the same phase.', 'FR-GC-04'],
  ['Increment the turn after both players act', 'After Player 2: the turn counter increases; every 5th turn the map change is applied; at the turn limit the result is decided by score.', 'FR-GC-04/13, FR-MP-03'],
];

export function initRules(root) {
  const U = CONFIG.units, S = CONFIG.structures;
  const objs = [
    ['worker', 'Worker', COLORS.p[0], 'Harvests Gold and constructs buildings. Trained by the Base.', [`cost ${U.worker.cost}`, `HP ${U.worker.hp}`, `attack ${U.worker.attack}`, `move ${U.worker.move}`, `harvest ${U.worker.harvest}/phase`, `max ${U.worker.limit}`]],
    ['soldier', 'Soldier', COLORS.p[0], 'Combat unit. Trained by a Barracks.', [`cost ${U.soldier.cost}`, `HP ${U.soldier.hp}`, `attack ${U.soldier.attack}`, `move ${U.soldier.move}`, `range ${U.soldier.range}`, `max ${U.soldier.limit}`]],
    ['base', 'Base', COLORS.p[1], 'Headquarters. Trains Workers. Losing it means defeat.', [`HP ${S.base.hp}`, '1 per player']],
    ['barracks', 'Barracks', COLORS.p[1], 'Trains Soldiers. Built by a Worker on a free cell.', [`cost ${S.barracks.cost}`, `HP ${S.barracks.hp}`, `max ${S.barracks.limit}`]],
    ['tower', 'Tower', COLORS.p[1], 'Defensive structure that fires at one target in range each own phase.', [`cost ${S.tower.cost}`, `HP ${S.tower.hp}`, `attack ${S.tower.attack}`, `range ${S.tower.range}`, `max ${S.tower.limit}`]],
    ['gold', 'Resource node', COLORS.gold, 'Holds Gold; becomes an open cell when empty. 6 per map, symmetric: 2 near each Base, 2 in the centre.', [`${CONFIG.map.goldPerNode.toLocaleString('en-US')} Gold`, 'passable', `max ${CONFIG.map.maxHarvestersPerNode} Workers`]],
    ['wall', 'Obstacle', '#9aa3b8', 'Blocks movement. Every 5th turn up to 3 cells toggle between open and obstacle.', ['blocked', 'dynamic']],
  ];
  root.innerHTML = `
  <div class="page">
    <div class="page-head">
      <div><h1>Game Rules</h1><p>A small, deterministic, turn-based strategy game on a 4-connected grid. All values are the initial defaults from the SRS, kept in <code>js/config.js</code>.</p></div>
      <div class="row"><span class="chip-src">SRS 4.2</span><span class="chip-src">Table 7</span><span class="chip-src">SRS 4.2.1</span><span class="chip-src">FR-GC</span></div>
    </div>
    <div class="grid-auto">${objs.map(([ic, n, c, d, stats]) => `
      <div class="glass card obj-card" style="--c:${c}"><div class="obj-icon">${icon(ic)}</div>
        <div><b>${n}</b><p class="small" style="margin:2px 0 0">${d}</p><div class="pill-stats">${stats.map(x => `<span>${x}</span>`).join('')}</div></div></div>`).join('')}
    </div>

    <div class="grid-2">
      <div class="glass card">
        <h2>${icon('clock')} Turn versus phase</h2>
        <p class="small">A <b>phase</b> is the time in which one player acts. A <b>turn</b> t consists of the phase of Player 1 followed by the phase of Player 2. The match lasts at most ${CONFIG.match.turnLimit} turns.</p>
        <svg viewBox="0 0 520 110" class="chart" role="img" aria-label="Turns and phases">
          ${[0, 1, 2].map(t => `
            <rect x="${10 + t * 170}" y="20" width="160" height="56" rx="12" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.12)"/>
            <text x="${90 + t * 170}" y="14" text-anchor="middle" style="fill:#a7adc2;font-size:11px">turn ${t + 1}</text>
            <rect x="${18 + t * 170}" y="30" width="70" height="36" rx="8" fill="rgba(59,130,246,0.25)" stroke="#60a5fa"/>
            <text x="${53 + t * 170}" y="52" text-anchor="middle" style="fill:#dbeafe;font-size:11px">P1 phase</text>
            <rect x="${92 + t * 170}" y="30" width="70" height="36" rx="8" fill="rgba(239,68,68,0.22)" stroke="#f87171"/>
            <text x="${127 + t * 170}" y="52" text-anchor="middle" style="fill:#fee2e2;font-size:11px">P2 phase</text>`).join('')}
          <text x="10" y="100" style="fill:#6d7389;font-size:10.5px">Player 2 (second mover) starts with 50 extra Gold (FR-GC-31). Turn counter +1 after both phases.</text>
        </svg>
      </div>
      <div class="glass card">
        <h2>${icon('cpu')} Human commands vs AI strategic actions</h2>
        <div class="grid-2" style="gap:10px">
          <div class="metric"><div class="k">Human player</div><div class="v">${CONFIG.match.humanCommandsPerPhase}<small> commands / phase</small></div><p class="tiny" style="margin:4px 0 0">Move, attack, gather, build, train. A command for a group of selected units counts once.</p></div>
          <div class="metric"><div class="k">AI player</div><div class="v">${CONFIG.match.aiActionsPerPhase}<small> strategic action / phase</small></div><p class="tiny" style="margin:4px 0 0">The Action Executor turns it into orders for many units, e.g. ATTACK_BASE moves every Soldier.</p></div>
        </div>
        <p class="tiny dim" style="margin:8px 0 0">Rejected commands and End Phase do not count against the budget (FR-GC-20). The balance between 3 commands and 1 strategic action has not been established.</p>
      </div>
    </div>

    <div class="grid-2">
      <div class="glass card">
        <div class="card-head"><h2>${icon('arrow')} Phase sequence</h2><button class="btn small" id="ru-play">${icon('play')}Walk through</button></div>
        <ol class="steps" id="ru-steps">${PHASE_STEPS.map(([t, d, ref]) => `<li><div><b>${t}</b><div class="small dim">${d} <span class="chip-src">${ref}</span></div></div></li>`).join('')}</ol>
      </div>
      <div class="stack">
        <div class="glass card">
          <h2>${icon('flag')} Victory</h2>
          <div class="stack small">
            <div class="notice ok">${icon('check')}<span><b>Destroy the opponent's Base.</b> The match ends at the end of that phase (FR-GC-18).</span></div>
            <div class="notice info">${icon('info')}<span><b>Turn limit (${CONFIG.match.turnLimit}).</b> The higher score wins: <code>Base HP + 0.5 × (unit value + structure value) + 0.02 × Gold</code>, where value = cost × HP / max HP (FR-GC-29).</span></div>
            <div class="notice warn">${icon('alert')}<span><b>Equal scores</b> produce a draw (FR-GC-13).</span></div>
          </div>
        </div>
        <div class="glass card">
          <h2>${icon('alert')} Reason codes</h2>
          <div class="row">${Object.keys(REASONS).map(r => `<span class="badge red mono">${r}</span>`).join('')}</div>
          <p class="tiny dim" style="margin:8px 0 0">Every rejected command reports exactly one code (FR-GC-28) and the Playground shows it with the cause (FR-UI-08).</p>
        </div>
        <div class="glass card">
          <h2>${icon('book')} Definitions</h2>
          <p class="small" style="margin:0"><b>Idle Worker:</b> no active move, build or harvest order. <b>Free cell:</b> open terrain without a unit or structure. <b>Nearest:</b> shortest A* route length, ties by the lowest cell index (row by row).</p>
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="glass card">
        <h2>${icon('brain')} Strategic actions</h2>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>Action</th><th>Effect</th><th>Valid when</th></tr></thead><tbody>
          ${ACTION_INFO.map((a, i) => `<tr><td class="mono">${i}</td><td class="mono">${a.name}</td><td>${a.effect}</td><td class="dim">${a.valid}</td></tr>`).join('')}
        </tbody></table></div>
      </div>
      <div class="glass card">
        <h2>${icon('cpu')} Scripted opponents</h2>
        <p class="tiny dim">Fixed rule-based policies (Table 11): first valid action in the priority list wins. They use the same action space and executor as the agent and are not trained models.</p>
        ${Object.values(POLICIES).filter(p => !p.extension && !p.trained).map(p => `<div style="margin-top:8px"><b>${p.name}</b><p class="small" style="margin:2px 0 0">${p.description}</p></div>`).join('')}
      </div>
    </div>
  </div>`;

  let timer = null;
  $('#ru-play', root).addEventListener('click', () => {
    clearInterval(timer);
    const items = $$('#ru-steps li', root); let k = 0;
    const tick = () => { items.forEach((li, i) => li.classList.toggle('on', i === k)); if (++k > items.length) { clearInterval(timer); items.forEach(li => li.classList.remove('on')); } };
    tick(); timer = setInterval(tick, 1100);
  });
  return {};
}
