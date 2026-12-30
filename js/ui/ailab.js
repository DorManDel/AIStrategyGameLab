// M6 AI Lab: agent-environment loop, 41 observation values, action mask, synthetic DQN and reward calculator.

import { CONFIG, ACTIONS } from '../config.js';
import { cloneState, endPhase, opponent } from '../core/game.js';
import { extractFeatures, FEATURE_GROUPS, NORMALISATION, FEATURE_HELP } from '../ai/features.js';
import { actionMask, applyStrategicAction, ACTION_INFO } from '../ai/actions.js';
import { advantageInputs, computeReward, potential, baselineOptions } from '../ai/reward.js';
import { makeSyntheticNetwork, forward, maskedArgmax, paramCount, LAYERS } from '../ai/dqn.js';
import { POLICIES } from '../policies/scripted.js';
import { $, $$, icon, esc, fitCanvas, fmt, COLORS } from './dom.js';
import { getModel, loadStoredModel } from '../ai/model-store.js';

const GROUP_COLOR = { gold: COLORS.gold, blue: COLORS.p[0], red: COLORS.p[1], purple: COLORS.purple, green: COLORS.green, gray: '#9aa3b8' };

export function initAILab(root, app) {
  root.innerHTML = template();
  const A = { src: 'synthetic', side: 1, net: makeSyntheticNetwork(7), obs: null, mask: null, acts: null, chosen: 0, loopStep: -1, sim: null };

  function compute() {
    const s = app.match;
    A.obs = extractFeatures(s, A.side);
    A.mask = actionMask(s, A.side);
    const m = getModel();
    if (A.src === 'trained' && !m) A.src = 'synthetic';
    A.acts = A.src === 'trained' ? m.net.forward(Float32Array.from(A.obs), 1) : forward(A.net, A.obs);
    A.chosen = maskedArgmax(A.acts[A.acts.length - 1], A.mask);
  }

  function render() {
    if (!app.match) return;
    compute();
    const s = app.match;
    $('#ai-src', root).innerHTML = `Live Playground state · turn ${s.turn} · phase of Player ${s.active + 1} · map v${s.map.version}${s.result ? ' · match ended' : ''}`;
    renderFeatures(); renderMask(); renderQ(); drawNet(); renderQSource();
  }

  function renderQSource() {
    const m = getModel(), trained = A.src === 'trained';
    $$('[data-qsrc]', root).forEach(b => b.classList.toggle('active', b.dataset.qsrc === A.src));
    $('#ai-qsrc-trained', root).disabled = !m;
    $('#ai-net-tag', root).innerHTML = trained ? '<span class="tag measured">browser-trained</span>' : '<span class="tag syn">synthetic</span>';
    $('#ai-q-note', root).innerHTML = trained
      ? `<div class="notice ok">${icon('check')}<span><b>Browser-trained DQN</b> (${m.meta.steps ? m.meta.steps.toLocaleString('en-US') + ' steps' : 'imported'}${m.meta.opponent ? ', vs ' + esc(m.meta.opponent) : ''}). Trained in this browser with the JavaScript re-implementation — not the project's Stable-Baselines3 model.</span></div>`
      : `<div class="notice warn">${icon('alert')}<span><b>Synthetic values.</b> The weights are seeded random numbers and have not been trained. Train a model above to see learned Q-values.</span></div>`;
  }

  function renderFeatures() {
    let k = 0;
    $('#ai-feats', root).innerHTML = FEATURE_GROUPS.map(g => {
      const col = GROUP_COLOR[g.color];
      const rows = g.features.map(n => {
        const i = k++, v = A.obs[i];
        return `<div class="feat-row" data-tip="${esc(n)}\n${esc(FEATURE_HELP[i])}\nNormalisation: ${esc(NORMALISATION[i])}\nValue: ${v.toFixed(4)}">
          <span class="i">${i}</span><span class="n">${esc(n)}</span><div class="bar" style="--c:${col}"><i style="width:${(v * 100).toFixed(1)}%"></i></div><span class="val">${v.toFixed(3)}</span></div>`;
      }).join('');
      return `<div class="glass card"><div class="card-head"><h2><span style="width:10px;height:10px;border-radius:3px;background:${col};display:inline-block"></span>${g.name}</h2><span class="badge">${g.features.length}</span></div>${rows}</div>`;
    }).join('');
  }

  function renderMask() {
    $('#ai-mask', root).innerHTML = ACTION_INFO.map((a, i) => `
      <div class="mask-cell ${A.mask[i] ? 'valid' : 'invalid'} ${i === A.chosen ? 'chosen' : ''}" data-tip="${esc(a.effect)}\nValid when: ${esc(a.valid)}${a.why ? '\nWhen useful: ' + esc(a.why) : ''}">
        <b>${i} ${a.name}</b><span class="${A.mask[i] ? '' : 'dim'}">${A.mask[i] ? 'valid' : 'invalid'}</span></div>`).join('');
  }

  function renderQ() {
    const q = A.acts[A.acts.length - 1];
    const m = Math.max(...Array.from(q, Math.abs), 1e-6);
    $('#ai-q', root).innerHTML = Array.from(q).map((v, i) => {
      const w = Math.abs(v) / m * 50;
      const left = v >= 0 ? 50 : 50 - w;
      return `<div class="q-row ${A.mask[i] ? '' : 'invalid'} ${i === A.chosen ? 'chosen' : ''}" data-tip="${A.mask[i] ? 'Valid action' : 'Invalid in this state: excluded from the choice (shown as unavailable)'}">
        <span class="nm">${i} ${ACTIONS[i]}</span><div class="q-track"><span class="zero"></span><i style="left:${left}%;width:${w}%"></i></div><span class="mono small" style="text-align:right">${v.toFixed(3)}</span></div>`;
    }).join('');
    $('#ai-choice', root).innerHTML = `Masked greedy choice: <b class="mono" style="color:var(--purple)">${ACTIONS[A.chosen]}</b> · highest synthetic Q among valid actions, ties → lowest action number (FR-AI-02, FR-AI-07)`;
  }

  function drawNet() {
    const cv = $('#ai-net', root);
    const { ctx, w, h } = fitCanvas(cv);
    ctx.clearRect(0, 0, w, h);
    const layers = A.acts;
    const shown = [41, 32, 32, 10];
    const xs = [0.07, 0.36, 0.64, 0.92].map(f => f * w);
    const pos = layers.map((act, l) => {
      const n = shown[l], top = 16, bot = h - 16;
      const step = (bot - top) / (n - 1);
      return Array.from({ length: n }, (_, k) => [xs[l], top + k * step, act[Math.floor(k * act.length / n)]]);
    });
    // edges (sampled)
    ctx.lineWidth = 0.6;
    for (let l = 0; l < pos.length - 1; l++) {
      const a = pos[l], b = pos[l + 1];
      for (let i = 0; i < a.length; i += (l === 0 ? 2 : 2)) for (let j = 0; j < b.length; j += (l === 2 ? 1 : 2)) {
        const act = Math.min(1, Math.abs(a[i][2]));
        ctx.strokeStyle = `rgba(167,139,250,${0.03 + 0.12 * act})`;
        ctx.beginPath(); ctx.moveTo(a[i][0], a[i][1]); ctx.lineTo(b[j][0], b[j][1]); ctx.stroke();
      }
    }
    const q = layers[layers.length - 1];
    const qm = Math.max(...Array.from(q, Math.abs), 1e-6);
    pos.forEach((layer, l) => layer.forEach(([x, y, v], k) => {
      let r = l === 0 ? 3.2 : l === 3 ? 6 : 2.8;
      let a = l === 3 ? Math.abs(v) / qm : Math.min(1, Math.abs(v));
      let col = `rgba(167,139,250,${0.25 + 0.75 * a})`;
      if (l === 3) {
        col = A.mask[k] ? (k === A.chosen ? COLORS.purple : `rgba(167,139,250,${0.3 + 0.5 * a})`) : '#3a3f4f';
        if (k === A.chosen) { ctx.shadowColor = COLORS.purple; ctx.shadowBlur = 14; }
      }
      if (l === 0) col = `rgba(96,165,250,${0.2 + 0.8 * a})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = col; ctx.fill(); ctx.shadowBlur = 0;
      if (l === 3) { ctx.fillStyle = A.mask[k] ? '#d9dcea' : '#5b6275'; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(ACTIONS[k], x - 10, y); }
    }));
    ctx.fillStyle = '#6d7389'; ctx.font = '10.5px Heebo, sans-serif'; ctx.textAlign = 'center';
    ['41 inputs', '128 ReLU', '128 ReLU', '10 Q-values'].forEach((t, l) => ctx.fillText(t, xs[l], h - 3));
  }

  // ------------------------------------------------------------------ loop demo on a copy
  const LOOP = ['state', 'features', 'obs', 'agent', 'executor', 'engine', 'reward'];
  function simulate() {
    const s0 = cloneState(app.match);
    if (s0.result) { $('#ai-sim', root).innerHTML = '<div class="notice warn">The live match has ended. Restart it in the Playground.</div>'; return; }
    const p = s0.active;
    const obs = extractFeatures(s0, p), mask = actionMask(s0, p);
    const q = forward(A.net, obs).at(-1);
    const action = maskedArgmax(q, mask);
    const before = advantageInputs(s0, p);
    const res = applyStrategicAction(s0, action, 'deploy');
    endPhase(s0);
    let oppAction = null;
    if (!s0.result) {
      const pid = app.policies[s0.active] || 'random-valid';
      oppAction = POLICIES[pid].choose(s0, s0.active);
      applyStrategicAction(s0, oppAction, 'deploy');
      endPhase(s0);
    }
    const after = advantageInputs(s0, p);
    const outcome = s0.result ? (s0.result.winner === p ? 'win' : s0.result.winner < 0 ? 'draw' : 'loss') : null;
    const r = computeReward(before, after, { ...CONFIG.reward, invalid: res.invalid, outcome });
    A.sim = { p, action, oppAction, r, terminated: !!s0.result };
    let k = 0;
    clearInterval(A.loopTimer);
    A.loopTimer = setInterval(() => {
      $$('.flow-node', root).forEach((n, i) => n.classList.toggle('on', i === k));
      if (++k > LOOP.length) { clearInterval(A.loopTimer); $$('.flow-node', root).forEach(n => n.classList.remove('on')); }
    }, 260);
    $('#ai-sim', root).innerHTML = `
      <div class="notice info">${icon('info')}<span>Ran on a <b>copy</b> of the live state for Player ${p + 1}: synthetic Q-values chose <code>${ACTIONS[action]}</code>; the opponent answered with <code>${oppAction != null ? ACTIONS[oppAction] : '—'}</code>. The reward below uses the real SRS formula on the two prototype states.</span></div>
      <table class="tbl" style="margin-top:8px"><tbody>
        <tr><td>Φ(s)</td><td class="num mono">${fmt(r.phiBefore.phi, 4)}</td><td>Φ(s')</td><td class="num mono">${fmt(r.phiAfter.phi, 4)}</td></tr>
        <tr><td>shaped λ(γΦ(s') − Φ(s))</td><td class="num mono">${fmt(r.shaped, 4)}</td><td>r_time</td><td class="num mono">${fmt(r.rTime, 2)}</td></tr>
        <tr><td>r_invalid</td><td class="num mono">${fmt(r.rInvalid, 2)}</td><td>r_terminal</td><td class="num mono">${fmt(r.rTerminal, 0)}</td></tr>
        <tr><td><b>reward r</b></td><td class="num mono"><b>${fmt(r.total, 4)}</b></td><td>episode</td><td class="num">${A.sim.terminated ? 'terminated' : 'continues'}</td></tr>
      </tbody></table>`;
  }

  // ------------------------------------------------------------------ reward calculator
  const RC = {
    I_own: 30, I_opp: 20, V_own: 200, V_opp: 160, T_own: 150, T_opp: 0, B_own: 300, B_opp: 280,
    I_own2: 30, I_opp2: 20, V_own2: 240, V_opp2: 120, T_own2: 150, T_opp2: 0, B_own2: 300, B_opp2: 270,
  };
  function rcRender() {
    const get = id => +$(`#rc-${id}`, root).value;
    const opts = {
      lambda: get('lambda'), gamma: get('gamma'), phiWeights: { E: get('wE'), A: get('wA'), S: get('wS'), B: get('wB') },
      timeCost: get('time'), invalidPenalty: get('invpen'), win: CONFIG.reward.win, loss: CONFIG.reward.loss, draw: 0,
      invalid: $('#rc-invalid', root).checked, outcome: $('#rc-outcome', root).value || null,
    };
    const mk = sfx => ({
      I_own: get('I_own' + sfx), I_opp: get('I_opp' + sfx), V_own: get('V_own' + sfx), V_opp: get('V_opp' + sfx),
      T_own: get('T_own' + sfx), T_opp: get('T_opp' + sfx), B_own: get('B_own' + sfx), B_opp: get('B_opp' + sfx), B_max: 300,
      terminal: false,
    });
    const before = mk(''), after = { ...mk('2'), terminal: !!opts.outcome };
    const r = computeReward(before, after, opts);
    const b = computeReward(before, after, baselineOptions(opts));
    const comp = (p) => `E ${fmt(p.E, 3)} · A ${fmt(p.A, 3)} · S ${fmt(p.S, 3)} · B ${fmt(p.B, 3)}`;
    $('#rc-out', root).innerHTML = `
      <div class="grid-2">
        <div><div class="dim small">Shaped reward (initial configuration)</div><div class="result-big" style="color:var(--purple)">${fmt(r.total, 4)}</div></div>
        <div><div class="dim small">Win/lose-only baseline (λ = 0, r_time = 0)</div><div class="result-big">${fmt(b.total, 4)}</div></div>
      </div>
      <table class="tbl" style="margin-top:8px"><tbody>
        <tr><td>Φ(s)</td><td class="mono small">${comp(r.phiBefore)}</td><td class="num mono">${fmt(r.phiBefore.phi, 4)}</td></tr>
        <tr><td>Φ(s')</td><td class="mono small">${after.terminal ? 'terminal state: Φ = 0' : comp(r.phiAfter)}</td><td class="num mono">${fmt(r.phiAfter.phi, 4)}</td></tr>
        <tr><td>λ·(γ·Φ(s') − Φ(s))</td><td></td><td class="num mono">${fmt(r.shaped, 4)}</td></tr>
        <tr><td>r_time + r_invalid + r_terminal</td><td></td><td class="num mono">${fmt(r.rTime, 2)} + ${fmt(r.rInvalid, 2)} + ${fmt(r.rTerminal, 0)}</td></tr>
      </tbody></table>`;
  }
  const num = (id, v, step = 1, min = 0, max = 2000) => `<div class="field"><label for="rc-${id}">${id.replace('2', "'")}</label><input class="input mono" id="rc-${id}" type="number" step="${step}" min="${min}" max="${max}" value="${v}"></div>`;
  $('#rc-state', root).innerHTML = `
    <div class="small dim" style="grid-column:1/-1">State s — income I, unit value V, structure value T, Base HP</div>
    ${['I_own', 'I_opp', 'V_own', 'V_opp', 'T_own', 'T_opp', 'B_own', 'B_opp'].map(k => num(k, RC[k])).join('')}
    <div class="small dim" style="grid-column:1/-1;margin-top:4px">Next state s'</div>
    ${['I_own2', 'I_opp2', 'V_own2', 'V_opp2', 'T_own2', 'T_opp2', 'B_own2', 'B_opp2'].map(k => num(k, RC[k])).join('')}`;
  $('#rc-params', root).innerHTML = `
    ${num('lambda', 0.5, 0.05, 0, 2)}${num('gamma', 0.99, 0.005, 0, 1)}
    ${num('wE', 0.4, 0.05, 0, 1)}${num('wA', 0.3, 0.05, 0, 1)}${num('wS', 0.1, 0.05, 0, 1)}${num('wB', 0.2, 0.05, 0, 1)}
    ${num('time', -0.01, 0.01, -1, 0)}${num('invpen', -0.1, 0.05, -1, 0)}
    <div class="field"><label for="rc-outcome">Outcome</label><select class="input" id="rc-outcome"><option value="">non-terminal</option><option value="win">win (+10)</option><option value="loss">loss (−10)</option><option value="draw">draw (0)</option></select></div>
    <label class="toggle" style="align-self:end"><input type="checkbox" id="rc-invalid">Invalid action</label>`;
  root.addEventListener('input', e => { if (e.target.closest('#rc')) rcRender(); });
  root.addEventListener('change', e => { if (e.target.closest('#rc')) rcRender(); });
  $('#rc-live', root).addEventListener('click', () => {
    const s = app.match, p = A.side, inp = advantageInputs(s, p);
    const set = (k, v) => { $(`#rc-${k}`, root).value = Math.round(v * 10) / 10; };
    for (const k of ['I_own', 'I_opp', 'V_own', 'V_opp', 'T_own', 'T_opp', 'B_own', 'B_opp']) { set(k, inp[k]); set(k + '2', inp[k]); }
    rcRender();
  });
  rcRender();

  root.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.side) { A.side = +b.dataset.side; $$('[data-side]', root).forEach(x => x.classList.toggle('active', x === b)); render(); }
    if (b.id === 'ai-refresh') render();
    if (b.id === 'ai-sim-btn') simulate();
    if (b.dataset.qsrc) { A.src = b.dataset.qsrc; render(); }
  });
  app.bus.on('decision', () => { if (app.view === 'ai') render(); });
  app.bus.on('match', () => { if (app.view === 'ai') render(); });
  new ResizeObserver(() => { if (A.acts) drawNet(); }).observe($('#ai-net', root));
  loadStoredModel();
  app.bus.on('model', () => { A.src = getModel() ? 'trained' : 'synthetic'; render(); });
  return { onShow: render };
}

function template() {
  const flow = [
    ['Game State', 'complete, true state'], ['Feature Extractor', 'computes numbers'], ['Observation', '41 values in [0,1]'],
    ['Agent', 'DQN: Q-value per action'], ['Action Executor', 'action → unit orders'], ['Game Engine', 'phase rules + A*'], ['Reward', 'r and next observation'],
  ];
  return `
  <div class="page">
    <div class="page-head">
      <div><h1>M6 · AI Lab</h1>
        <p>How the Gymnasium adapter turns the game into a learning problem: one strategic action per phase, a 41-value observation, a validity mask and a shaped reward. Values below are computed live from the Playground match.</p></div>
      <div class="row"><span class="chip-src">SRS 4.5.1–4.5.4</span><span class="chip-src">FR-RL-01..17</span><span class="chip-src">FR-AI-02, FR-AI-07</span><span class="chip-src">DR-01..04</span></div>
    </div>

    <div class="glass card row" style="justify-content:space-between;gap:10px;flex-wrap:wrap">
      <span class="small">Training a model, Autoplay and the nightly results are in the <b>Training</b> tab.</span>
      <a class="btn small" href="#train">${icon('cpu')}Open the Training center</a>
    </div>

    <div class="glass card">
      <div class="card-head"><h2>${icon('arrow')} Agent–environment loop</h2>
        <button class="btn small" id="ai-sim-btn" data-tip="Run one decision step on a copy of the live state">${icon('play')}Run one step on a copy</button></div>
      <div class="flow">${flow.map(([b, s], i) => `${i ? `<div class="flow-arrow">${icon('arrow')}</div>` : ''}<div class="flow-node"><b>${b}</b><span>${s}</span></div>`).join('')}</div>
      <div id="ai-sim" style="margin-top:10px"></div>
    </div>

    <div class="glass card row" style="justify-content:space-between">
      <div class="row"><span class="small dim">Observe as</span>
        <div class="btn-group"><button class="btn small" data-side="0">Player 1</button><button class="btn small active" data-side="1">Player 2</button></div>
        <span class="small" id="ai-src"></span></div>
      <button class="btn small" id="ai-refresh">${icon('restart')}Refresh</button>
    </div>

    <div>
      <div class="row" style="margin:0 2px 8px"><h2 style="font-size:16px">Observation · 41 values</h2><span class="dim small">30 state features + side flag + 10-value valid-action mask. Hover a row for its normalisation.</span></div>
      <div class="feat-groups" id="ai-feats"></div>
    </div>

    <div class="glass card">
      <div class="card-head"><h2>${icon('check')} Live action validity mask</h2><span class="small dim">Table 9 · derived from the prototype state</span></div>
      <div class="mask-grid" id="ai-mask"></div>
      <p class="small dim" style="margin:10px 0 0">Training: an invalid action is executed as WAIT and penalised (FR-RL-05). Validation, evaluation, deployment and the metrics panel exclude invalid actions from the choice.</p>
    </div>

    <div class="grid-2">
      <div class="glass card">
        <div class="card-head"><h2>${icon('brain')} DQN network · 41 → 128 → 128 → 10</h2><span id="ai-net-tag"><span class="tag syn">synthetic</span></span></div>
        <canvas id="ai-net" style="width:100%;height:300px;display:block"></canvas>
        <p class="tiny dim" style="margin:6px 0 0">${paramCount().toLocaleString('en-US')} parameters (${LAYERS.join(' → ')}). Hidden layers drawn with 32 of 128 neurons each. Brightness = activation of this forward pass.</p>
      </div>
      <div class="glass card stack">
        <div class="card-head"><h2>${icon('spark')} Q-values</h2>
          <div class="btn-group"><button class="btn small active" data-qsrc="synthetic" data-tip="Seeded random weights (never trained)">Random weights</button><button class="btn small" data-qsrc="trained" id="ai-qsrc-trained" data-tip="The DQN trained in this browser (train one above)">Browser-trained</button></div></div>
        <div id="ai-q-note"></div>
        <div id="ai-q"></div>
        <div class="small" id="ai-choice"></div>
      </div>
    </div>

    <div class="glass card" id="rc">
      <div class="card-head"><h2>${icon('gold')} Reward calculator</h2><button class="btn small" id="rc-live">Load live state</button></div>
      <div class="formula">r = λ·(γ·Φ(s') − Φ(s)) + r_time + r_invalid + r_terminal          (no clipping)
Φ(s) = 0.4·E + 0.3·A + 0.1·S + 0.2·B,   Φ = 0 in terminal states
E = (I_own − I_opp) / max(I_own + I_opp, 1)    I = Gold income per turn
A = (V_own − V_opp) / max(V_own + V_opp, 1)    V = Σ cost × HP / maxHP  (Workers, Soldiers)
S = (T_own − T_opp) / max(T_own + T_opp, 1)    T = same sum over Barracks and Towers
B = (own Base HP − opponent Base HP) / max Base HP</div>
      <div class="grid-2" style="margin-top:12px">
        <div class="calc-grid" id="rc-state" style="grid-template-columns:repeat(4,minmax(0,1fr))"></div>
        <div class="stack"><div class="calc-grid" id="rc-params" style="grid-template-columns:repeat(3,minmax(0,1fr))"></div><div id="rc-out"></div></div>
      </div>
      <p class="tiny dim" style="margin:8px 0 0"><span class="tag cfg">initial config</span> λ = 0.5, γ = 0.99 (γ = 0.995 also tried in the pilot), weights 0.4 / 0.3 / 0.1 / 0.2. With γ = 0.99 a terminal reward 200 decisions away is discounted to about 13%. SRS 4.5.4, Table 10.</p>
    </div>

    <div class="grid-2">
      <div class="glass card">
        <h2>${icon('flag')} Terminated</h2>
        <p class="small">The episode ends by the game rules: a Base is destroyed, or the turn limit (200) has ended and the result is decided by score. The terminal reward (+10 / −10 / 0) is given and Φ(s') = 0. The turn limit is part of the rules, so it is a termination (FR-RL-09, FR-RL-16).</p>
        <span class="chip-src">SRS 4.5.1</span>
      </div>
      <div class="glass card">
        <h2>${icon('clock')} Truncated</h2>
        <p class="small">Used only when a simulation is stopped from outside, for example by a step cap in tests (FR-RL-17). The game did not reach an outcome, so no terminal reward applies and value bootstrapping should continue from the last state.</p>
        <span class="chip-src">SRS 4.5.1</span>
      </div>
    </div>
  </div>`;
}
