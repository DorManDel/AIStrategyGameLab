// Experiments view: methodology explainers, calculators and a measured scripted-baseline tournament.

import { CONFIG, makeConfig } from '../config.js';
import { epsilonAt, wilson } from '../ai/dqn.js';
import { playMatch } from '../core/runner.js';
import { POLICIES } from '../policies/scripted.js';
import { Rng, hashSeed } from '../core/rng.js';
import { $, icon, esc } from './dom.js';

const T = CONFIG.training, E = CONFIG.evaluation;
const tag = { req: '<span class="tag req">SRS requirement</span>', cfg: '<span class="tag cfg">initial config</span>', prop: '<span class="tag prop">proposed experiment</span>', syn: '<span class="tag syn">synthetic example</span>', meas: '<span class="tag measured">measured · prototype</span>' };

export function initExperiments(root) {
  root.innerHTML = template();

  // seed strip: illustrative disjoint assignment of 1,000 seeds
  const r = new Rng(hashSeed('seed-split'));
  const order = r.shuffle([...Array(1000).keys()]);
  const cls = new Array(1000).fill('train');
  order.slice(0, E.validationSeeds).forEach(i => { cls[i] = 'val'; });
  order.slice(E.validationSeeds, E.validationSeeds + E.testSeeds).forEach(i => { cls[i] = 'test'; });
  $('#ex-strip', root).innerHTML = cls.map((c, i) => `<i class="${c}" title="seed ${i}: ${c}"></i>`).join('');

  // calculator
  const calc = () => {
    const m = +$('#ex-m', root).value, t = +$('#ex-t', root).value, o = +$('#ex-o', root).value, sd = +$('#ex-s', root).value;
    const matches = m * o * sd;
    $('#ex-calc', root).innerHTML = `
      <div class="metric-grid" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="metric"><div class="k">Matches</div><div class="v">${matches.toLocaleString('en-US')}</div><div class="tiny dim">${m} × ${o} opponents × ${sd} seeds</div></div>
        <div class="metric"><div class="k">Max turns</div><div class="v">${(matches * t).toLocaleString('en-US')}</div><div class="tiny dim">matches × ${t} turns</div></div>
        <div class="metric"><div class="k">Max phases</div><div class="v">${(matches * t * 2).toLocaleString('en-US')}</div><div class="tiny dim">2 phases per turn</div></div>
        <div class="metric"><div class="k">Max agent decisions</div><div class="v">${(matches * t).toLocaleString('en-US')}</div><div class="tiny dim">1 per agent phase</div></div>
      </div>
      <p class="tiny dim" style="margin:8px 0 0">Upper bounds: matches that end by Base destruction are shorter. ${m} × ${t} = ${(m * t).toLocaleString('en-US')} turns per opponent and seed is a budget proposal, not an SRS requirement.</p>`;
  };
  ['ex-m', 'ex-t', 'ex-o', 'ex-s'].forEach(id => $('#' + id, root).addEventListener('input', calc));
  calc();

  // epsilon + replay + checkpoints
  const W = 560, H = 170, pad = 30, x = s => pad + (s / T.timesteps) * (W - pad - 10), y = e => H - 22 - e * (H - 40);
  const pts = []; for (let s = 0; s <= T.timesteps; s += 5000) pts.push(`${x(s)},${y(epsilonAt(s, T.timesteps, T.epsilonStart, T.epsilonEnd, T.epsilonFraction))}`);
  const ticks = [...Array(11).keys()].map(k => k * 50000);
  $('#ex-eps', root).innerHTML = `
    <line x1="${pad}" y1="${H - 22}" x2="${W - 10}" y2="${H - 22}" stroke="rgba(255,255,255,.15)"/>
    ${ticks.map(s => `<line x1="${x(s)}" y1="${H - 22}" x2="${x(s)}" y2="${H - 18}" stroke="rgba(255,255,255,.3)"/><text x="${x(s)}" y="${H - 6}" text-anchor="middle">${s / 1000}k</text>`).join('')}
    ${ticks.slice(1).map(s => `<circle cx="${x(s)}" cy="${y(0) - 12}" r="3.5" fill="#f5c451"><title>checkpoint at ${s / 1000}k</title></circle>`).join('')}
    <text x="${pad}" y="${y(1) - 6}">ε = 1.0</text><text x="${x(T.timesteps * 0.2) + 6}" y="${y(0.05) - 24}">ε = 0.05 after 20% (100k)</text>
    <polyline points="${pts.join(' ')}" fill="none" stroke="#a78bfa" stroke-width="2.5"/>
    <line id="ex-cursor" x1="0" x2="0" y1="10" y2="${H - 22}" stroke="#fff" stroke-dasharray="3 3" opacity=".6"/>
    <text x="${W - 12}" y="${y(0) - 22}" text-anchor="end" style="fill:#f5c451">checkpoints every 50k</text>`;
  const step = () => {
    const s = +$('#ex-step', root).value;
    const eps = epsilonAt(s, T.timesteps, T.epsilonStart, T.epsilonEnd, T.epsilonFraction);
    const c = $('#ex-cursor', root); c.setAttribute('x1', x(s)); c.setAttribute('x2', x(s));
    const fill = Math.min(s, T.replayBuffer);
    $('#ex-step-out', root).innerHTML = `
      <div class="metric-grid" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="metric"><div class="k">Timestep</div><div class="v">${s.toLocaleString('en-US')}</div></div>
        <div class="metric"><div class="k">ε (random action)</div><div class="v">${eps.toFixed(3)}</div></div>
        <div class="metric"><div class="k">Replay buffer</div><div class="v">${(fill / 1000).toFixed(0)}k<small> / 100k</small></div><div class="bar" style="margin-top:6px"><i style="width:${fill / T.replayBuffer * 100}%"></i></div></div>
        <div class="metric"><div class="k">Checkpoints saved</div><div class="v">${Math.floor(s / T.checkpointInterval)}</div><div class="tiny dim">≈ ${Math.floor(s / 200).toLocaleString('en-US')}+ episodes</div></div>
      </div>`;
  };
  $('#ex-step', root).addEventListener('input', step); step();

  // Wilson calculator
  const wil = () => {
    const n = Math.max(1, +$('#wi-n', root).value), w = Math.min(n, +$('#wi-w', root).value), d = Math.min(n - w, +$('#wi-d', root).value);
    const score = w + d / 2, [lo, hi] = wilson(score, n);
    $('#wi-out', root).innerHTML = `<div class="result-big">${(100 * score / n).toFixed(1)}%</div><div class="small dim">95% Wilson interval ${(100 * lo).toFixed(1)}% – ${(100 * hi).toFixed(1)}% · draws count as half a win</div>`;
  };
  ['wi-n', 'wi-w', 'wi-d'].forEach(id => $('#' + id, root).addEventListener('input', wil)); wil();

  // synthetic learning curves
  const sr = new Rng(hashSeed('synthetic-curve'));
  const curve = (k, top) => { const p = []; let v = 0.5; for (let i = 0; i <= 50; i++) { const target = 0.5 + (top - 0.5) * (1 - Math.exp(-i / k)); v += (target - v) * 0.35 + (sr.next() - 0.5) * 0.05; p.push(Math.max(0, Math.min(1, v))); } return p; };
  const c1 = curve(9, 0.92), c2 = curve(16, 0.8);
  const cx = i => 30 + i * (530 / 50), cy = v => 150 - v * 130;
  $('#ex-curve', root).innerHTML = `
    <line x1="30" y1="150" x2="560" y2="150" stroke="rgba(255,255,255,.15)"/>
    ${[0, 0.5, 1].map(v => `<text x="24" y="${cy(v) + 3}" text-anchor="end">${v * 100}%</text><line x1="30" x2="560" y1="${cy(v)}" y2="${cy(v)}" stroke="rgba(255,255,255,.05)"/>`).join('')}
    <polyline points="${c1.map((v, i) => `${cx(i)},${cy(v)}`).join(' ')}" fill="none" stroke="#a78bfa" stroke-width="2.2"/>
    <polyline points="${c2.map((v, i) => `${cx(i)},${cy(v)}`).join(' ')}" fill="none" stroke="#9aa3b8" stroke-width="2" stroke-dasharray="4 3"/>
    <text x="560" y="${cy(c1[50]) - 6}" text-anchor="end" style="fill:#a78bfa">shaped reward</text>
    <text x="560" y="${cy(c2[50]) + 14}" text-anchor="end">win/lose only</text>
    <text x="295" y="166" text-anchor="middle">timesteps (illustrative)</text>`;

  // tournament (measured on this prototype)
  $('#ex-run', root).addEventListener('click', () => runTournament(root));
  return {};
}

function runTournament(root) {
  const n = +$('#ex-tn', root).value;
  const ids = Object.keys(POLICIES);
  const pairs = []; for (const a of ids) for (const b of ids) if (a !== b) pairs.push([a, b]);
  const cfg = makeConfig({ dynamicObstacles: { enabled: $('#ex-tdyn', root).checked } });
  const stats = Object.fromEntries(ids.map(id => [id, { w: 0, d: 0, n: 0, len: 0 }]));
  const jobs = []; for (const [a, b] of pairs) for (let s = 1; s <= n; s++) jobs.push([a, b, 1000 + s]);
  const out = $('#ex-tout', root), btn = $('#ex-run', root);
  btn.disabled = true;
  let k = 0; const t0 = performance.now();
  const chunk = () => {
    const end = Math.min(jobs.length, k + 3);
    for (; k < end; k++) {
      const [a, b, seed] = jobs[k];
      const r = playMatch(cfg, seed, [a, b]).result;
      for (const [id, side] of [[a, 0], [b, 1]]) {
        const st = stats[id]; st.n++; st.len += r.turn;
        if (r.winner === side) st.w++; else if (r.winner < 0) st.d++;
      }
    }
    out.innerHTML = `<div class="small dim">Playing ${k} / ${jobs.length} matches…</div>`;
    if (k < jobs.length) return setTimeout(chunk, 0);
    btn.disabled = false;
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    out.innerHTML = `<table class="tbl" style="margin-top:6px"><thead><tr><th>Policy</th><th class="num">Matches</th><th class="num">Win rate</th><th>95% Wilson</th><th class="num">Mean length</th></tr></thead><tbody>
      ${ids.map(id => { const s = stats[id], sc = s.w + s.d / 2, [lo, hi] = wilson(sc, s.n); return `<tr><td>${POLICIES[id].name}</td><td class="num">${s.n}</td><td class="num">${(100 * sc / s.n).toFixed(1)}%</td><td class="small">${(100 * lo).toFixed(0)}–${(100 * hi).toFixed(0)}%</td><td class="num">${(s.len / s.n).toFixed(0)} turns</td></tr>`; }).join('')}
      </tbody></table><p class="tiny dim" style="margin:6px 0 0">${jobs.length} matches in ${secs}s. Each policy plays every other policy on both sides (seeds 1001–${1000 + n}). These are scripted policies in this JavaScript prototype — not trained-agent results, and not the SRS evaluation protocol.</p>`;
  };
  chunk();
}

function template() {
  const targets = [
    ['Random-Valid', '≥ 90%', '—', 'Must', 'NFR-A-01'],
    ['Rush', '≥ 70%', '50%', 'Should', 'NFR-A-05'],
    ['Turtle', '≥ 60%', '40%', 'Should', 'NFR-A-06'],
    ['Turtle: shaped vs win/lose-only', '+10 pp', '—', 'Should', 'NFR-A-02'],
  ];
  const exps = [
    ['E-01', 'Does the agent really learn?', 'Random-Valid versus DQN, before and after training', 'central'],
    ['E-02', 'Does reward shaping improve learning?', 'Win/lose-only versus shaped; time cost on versus off', 'central'],
    ['E-03', 'Does the agent generalise to unseen maps?', 'Training maps versus unseen test seeds', 'central'],
    ['E-04', 'Do other observation features change decisions?', 'Observation feature sets', 'extension'],
    ['E-05', 'How do dynamic obstacles matter?', 'Static versus dynamic map', 'extension'],
    ['E-06', 'How do hyper-parameters matter?', 'Discount factor, learning rate', 'extension'],
    ['E-07', 'Does a curriculum help?', 'Direct versus staged opponents', 'extension'],
    ['E-08', 'Which algorithm learns better?', 'DQN versus PPO (optional)', 'extension'],
  ];
  return `
  <div class="page">
    <div class="page-head">
      <div><h1>Experiments</h1><p>How the agent is trained, selected and tested. Nothing on this page is a trained-model result: each block is labelled as an SRS requirement, an initial configuration value, a proposed experiment, a synthetic example or a measurement of this browser prototype.</p></div>
      <div class="row">${tag.req}${tag.cfg}${tag.prop}${tag.syn}${tag.meas}</div>
    </div>

    <div class="glass card">
      <div class="card-head"><h2>${icon('flask')} Training, validation and testing</h2>${tag.req}</div>
      <div class="flow">
        <div class="flow-node"><b>Training</b><span>all remaining map seeds, sampled at random; agent plays both sides</span></div><div class="flow-arrow">${icon('arrow')}</div>
        <div class="flow-node"><b>Validation · ${E.validationSeeds} seeds</b><span>periodic evaluation against each opponent; keeps the best model</span></div><div class="flow-arrow">${icon('arrow')}</div>
        <div class="flow-node"><b>Testing · ${E.testSeeds} seeds</b><span>used once for the final report; ${E.matchesPerOpponent} matches per opponent</span></div>
      </div>
      <div style="margin-top:12px"><div class="row small" style="margin-bottom:6px"><span class="dim">Disjoint seed sets (DR-05) · illustrative layout of 1,000 seeds</span><span class="spacer"></span>
        <span class="legend"><span><i style="background:var(--blue-2);opacity:.7"></i>training</span><span><i style="background:var(--gold)"></i>validation (40)</span><span><i style="background:var(--red)"></i>test (100)</span></span></div>
        <div class="seed-strip" id="ex-strip"></div></div>
      <p class="tiny dim" style="margin:8px 0 0">The SRS does not use an 80/20 split: 40 validation and 100 test map seeds are reserved, and training uses all others. Every reported result uses at least ${E.trainingSeeds} independent training seeds (mean ± std).</p>
    </div>

    <div class="grid-2">
      <div class="glass card stack">
        <div class="card-head"><h2>${icon('clock')} Training schedule</h2>${tag.cfg}</div>
        <svg viewBox="0 0 560 170" class="chart" id="ex-eps"></svg>
        <input type="range" id="ex-step" min="0" max="${T.timesteps}" step="5000" value="60000" aria-label="Timestep">
        <div id="ex-step-out"></div>
        <p class="tiny dim" style="margin:0">SB3 DQN, 2 × 128 MLP · ${T.timesteps.toLocaleString('en-US')} initial timesteps · replay buffer ${T.replayBuffer.toLocaleString('en-US')} · batch ${T.batchSize} · learning rate 1e-4 · γ 0.99 · target update every ${T.targetUpdate.toLocaleString('en-US')} steps · checkpoint every ${T.checkpointInterval.toLocaleString('en-US')} (NFR-R-03). Starting points to be tuned.</p>
      </div>
      <div class="glass card stack">
        <div class="card-head"><h2>${icon('spark')} Experience replay and ε-greedy</h2>${tag.cfg}</div>
        <p class="small"><b>ε-greedy:</b> with probability ε the agent takes a random action, otherwise the action with the highest Q-value. ε falls linearly from 1.0 to 0.05 over the first 20% of training.</p>
        <p class="small"><b>Experience replay:</b> each step stores (observation, action, reward, next observation, done) in a buffer. Updates sample random batches of 64 from it, which breaks the correlation between consecutive steps; a target network updated every 1,000 steps stabilises the Q targets.</p>
        <p class="small"><b>Checkpoints:</b> periodic saves of model, optimiser and replay buffer let a crashed run resume, losing at most one interval, and let validation pick the best model.</p>
        <p class="small" style="margin:0"><b>Invalid actions:</b> during training they run as WAIT with −0.1; at validation, evaluation and deployment they are masked.</p>
      </div>
    </div>

    <div class="grid-2">
      <div class="glass card stack">
        <div class="card-head"><h2>${icon('grid')} Matches × maximum turns</h2>${tag.prop}</div>
        <div class="calc-grid">
          <div class="field"><label for="ex-m">Matches per opponent</label><input class="input mono" id="ex-m" type="number" min="1" value="${E.matchesPerOpponent}"></div>
          <div class="field"><label for="ex-t">Maximum turns</label><input class="input mono" id="ex-t" type="number" min="1" value="${CONFIG.match.turnLimit}"></div>
          <div class="field"><label for="ex-o">Opponents</label><input class="input mono" id="ex-o" type="number" min="1" value="3"></div>
          <div class="field"><label for="ex-s">Training seeds</label><input class="input mono" id="ex-s" type="number" min="1" value="1"></div>
        </div>
        <div id="ex-calc"></div>
      </div>
      <div class="glass card stack">
        <div class="card-head"><h2>${icon('check')} Win rate with 95% Wilson interval</h2>${tag.req}</div>
        <div class="calc-grid">
          <div class="field"><label for="wi-n">Matches</label><input class="input mono" id="wi-n" type="number" min="1" value="100"></div>
          <div class="field"><label for="wi-w">Wins</label><input class="input mono" id="wi-w" type="number" min="0" value="88"></div>
          <div class="field"><label for="wi-d">Draws</label><input class="input mono" id="wi-d" type="number" min="0" value="4"></div>
        </div>
        <div id="wi-out"></div>
        <p class="tiny dim" style="margin:0">Reported per opponent with mean return, mean match length and invalid-action rate (FR-TR-11). Configurations are compared by win rate, not by mean reward, because reward scales differ.</p>
      </div>
    </div>

    <div class="grid-2">
      <div class="glass card">
        <div class="card-head"><h2>${icon('flag')} Evaluation targets</h2>${tag.req}</div>
        <table class="tbl"><thead><tr><th>Against</th><th class="num">Target</th><th class="num">Minimum</th><th>Priority</th><th>Ref</th></tr></thead><tbody>
          ${targets.map(t => `<tr><td>${t[0]}</td><td class="num">${t[1]}</td><td class="num">${t[2]}</td><td>${t[3]}</td><td><span class="chip-src">${t[4]}</span></td></tr>`).join('')}
        </tbody></table>
        <p class="tiny dim" style="margin:8px 0 0">100 test matches, greedy policy with masking, unseen map seeds, both sides; a draw counts as half a win. Targets are provisional and calibrated by a pilot run (about 100k timesteps vs Random-Valid) at milestone M2. At least 3 of 5 seeds should reach them (NFR-A-03).</p>
      </div>
      <div class="glass card">
        <div class="card-head"><h2>${icon('book')} Metrics</h2>${tag.req}</div>
        <dl class="kv" style="grid-template-columns:150px 1fr">
          <dt>Win rate</dt><dd style="text-align:left">(wins + ½ draws) / matches, with Wilson interval</dd>
          <dt>Match length</dt><dd style="text-align:left">mean turns until Base destroyed or turn limit</dd>
          <dt>Invalid-action rate</dt><dd style="text-align:left">fraction of decisions whose action was invalid</dd>
          <dt>Cumulative return</dt><dd style="text-align:left">sum of per-decision rewards in an episode</dd>
          <dt>Reward report</dt><dd style="text-align:left">+ turn of first attack and Workers at turn 50 (FR-TR-08)</dd>
        </dl>
      </div>
    </div>

    <div class="grid-2">
      <div class="glass card">
        <div class="card-head"><h2>${icon('gold')} Reward shaping versus baseline</h2>${tag.prop}</div>
        <table class="tbl"><thead><tr><th>Setting</th><th>Shaped (initial)</th><th>Win/lose-only baseline</th></tr></thead><tbody>
          <tr><td>λ (shaping weight)</td><td class="mono">0.5</td><td class="mono">0</td></tr>
          <tr><td>r_time</td><td class="mono">−0.01</td><td class="mono">0</td></tr>
          <tr><td>r_invalid</td><td class="mono">−0.1</td><td class="mono">−0.1</td></tr>
          <tr><td>r_terminal</td><td class="mono">+10 / −10 / 0</td><td class="mono">+10 / −10 / 0</td></tr>
          <tr><td>Equal budget</td><td colspan="2">same timesteps, seeds, opponents and hyper-parameters; only the factor under study differs</td></tr>
        </tbody></table>
      </div>
      <div class="glass card">
        <div class="card-head"><h2>${icon('spark')} What a comparison plot could look like</h2>${tag.syn}</div>
        <svg viewBox="0 0 570 172" class="chart" id="ex-curve"></svg>
        <p class="tiny dim" style="margin:4px 0 0">Generated curves to show the format of a learning-curve comparison. Not data from any training run.</p>
      </div>
    </div>

    <div class="glass card">
      <div class="card-head"><h2>${icon('book')} Planned experiments</h2>${tag.prop}</div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>ID</th><th>Research question</th><th>Variable</th><th></th></tr></thead><tbody>
        ${exps.map(e => `<tr><td class="mono">${e[0]}</td><td>${esc(e[1])}</td><td class="dim">${esc(e[2])}</td><td><span class="badge ${e[3] === 'central' ? 'purple' : ''}">${e[3]}</span></td></tr>`).join('')}
      </tbody></table></div>
    </div>

    <div class="glass card stack">
      <div class="card-head"><h2>${icon('cpu')} Scripted baseline tournament</h2>${tag.meas}</div>
      <p class="small" style="margin:0">Plays Random-Valid, Rush and Turtle against each other headless in your browser with the prototype engine. Useful for checking the baselines and balance, not as evidence about any trained agent.</p>
      <div class="row">
        <label class="small dim row" style="gap:6px">Seeds per pairing<select class="input" id="ex-tn" style="width:80px"><option>3</option><option selected>5</option><option>10</option><option>20</option></select></label>
        <label class="toggle small"><input type="checkbox" id="ex-tdyn" checked>Dynamic obstacles</label>
        <button class="btn primary" id="ex-run">${icon('play')}Run tournament</button>
      </div>
      <div id="ex-tout"></div>
    </div>
  </div>`;
}
