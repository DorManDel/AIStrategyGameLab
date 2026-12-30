// "Train a DQN in your browser" panel (AI Lab). Drives js/ai/train-worker.js and shows live learning curves.

import { BROWSER_PRESET } from '../ai/dqn-trainer.js';
import { getModel, setModel, clearModel, loadStoredModel, addLibraryModel } from '../ai/model-store.js';
import { POLICIES } from '../policies/scripted.js';
import { $, icon, esc } from './dom.js';

const pct = v => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v * 100)}%`);

export function initTrainPanel(el, app, onModel) {
  loadStoredModel();
  const T = { worker: null, running: false, paused: false, prog: null, params: null, final: null, error: null };
  const opponents = Object.entries(POLICIES).filter(([, p]) => !p.trained).map(([id, p]) => `<option value="${id}">${p.name}</option>`).join('');

  el.innerHTML = `
  <div class="glass card stack">
    <div class="card-head"><h2>${icon('flask')} Train a DQN in your browser</h2><span class="tag measured">real training · measured here</span></div>
    <p class="small" style="margin:0">A real Deep Q-Network learns from scratch in a background thread of this page: 41 observation values, 10 strategic actions, the SRS reward, replay buffer, ε-greedy and a target network. It plays against a scripted opponent and is checked on validation map seeds it never trained on. It is a small JavaScript re-implementation for teaching, <b>not</b> the project's Stable-Baselines3 training.</p>
    <div class="calc-grid" id="tr-form">
      <div class="field"><label for="tr-steps">Training steps</label><select class="input" id="tr-steps"><option value="10000">10,000 · ~½ min</option><option value="25000">25,000 · ~1–2 min</option><option value="50000" selected>50,000 · ~3 min</option><option value="100000">100,000 · ~6 min</option><option value="200000">200,000 · ~12 min</option></select></div>
      <div class="field"><label for="tr-opp">Opponent</label><select class="input" id="tr-opp">${opponents}</select></div>
      <div class="field"><label for="tr-turns">Match length</label><select class="input" id="tr-turns"><option value="50" selected>50 turns (browser)</option><option value="100">100 turns</option><option value="200">200 turns (SRS)</option></select></div>
      <div class="field"><label for="tr-seed">Training seed</label><input class="input mono" id="tr-seed" type="number" min="1" value="1"></div>
    </div>
    <details class="small"><summary class="dim" style="cursor:pointer">Advanced settings</summary>
      <div class="calc-grid" style="margin-top:8px">
        <div class="field"><label for="tr-lr">Learning rate</label><input class="input mono" id="tr-lr" type="number" step="0.0001" value="${BROWSER_PRESET.lr}"></div>
        <div class="field"><label for="tr-gamma">γ</label><input class="input mono" id="tr-gamma" type="number" step="0.005" value="${BROWSER_PRESET.gamma}"></div>
        <div class="field"><label for="tr-batch">Batch</label><input class="input mono" id="tr-batch" type="number" value="${BROWSER_PRESET.batchSize}"></div>
        <div class="field"><label for="tr-target">Target update</label><input class="input mono" id="tr-target" type="number" value="${BROWSER_PRESET.targetUpdate}"></div>
        <div class="field"><label for="tr-eps">ε decay fraction</label><input class="input mono" id="tr-eps" type="number" step="0.05" value="${BROWSER_PRESET.epsFraction}"></div>
        <label class="toggle" data-tip="On: exploration and greedy choice only use valid actions. Off: SRS FR-RL-05 — invalid actions run as WAIT with a −0.1 penalty."><input type="checkbox" id="tr-mask" checked>Mask in training</label>
        <label class="toggle" data-tip="Double DQN: the online network picks the next action, the target network values it. Reduces over-estimation."><input type="checkbox" id="tr-double" checked>Double DQN</label>
        <label class="toggle"><input type="checkbox" id="tr-dyn" checked>Dynamic obstacles</label>
      </div>
    </details>
    <div class="row">
      <button class="btn primary" id="tr-start">${icon('play')}Start training</button>
      <button class="btn" id="tr-pause" disabled>${icon('pause')}Pause</button>
      <button class="btn" id="tr-stop" disabled data-tip="Stop now and keep the best checkpoint so far">${icon('x')}Stop</button>
    </div>
    <div id="tr-live"></div>
    <div id="tr-model"></div>
  </div>`;

  const read = () => ({
    ...BROWSER_PRESET,
    timesteps: +$('#tr-steps', el).value, opponent: $('#tr-opp', el).value, turnLimit: +$('#tr-turns', el).value,
    seed: Math.max(1, +$('#tr-seed', el).value || 1), lr: +$('#tr-lr', el).value, gamma: +$('#tr-gamma', el).value,
    batchSize: +$('#tr-batch', el).value, targetUpdate: +$('#tr-target', el).value, epsFraction: +$('#tr-eps', el).value,
    maskTraining: $('#tr-mask', el).checked, doubleDQN: $('#tr-double', el).checked, dynamic: $('#tr-dyn', el).checked,
    evalEvery: Math.max(2500, Math.round(+$('#tr-steps', el).value / 16 / 500) * 500), evalMatches: 10,
  });

  function start() {
    if (T.running) return;
    T.params = read(); T.prog = null; T.final = null; T.error = null;
    try { T.worker = new Worker(import.meta.resolve ? import.meta.resolve('../ai/train-worker.js') : new URL('../ai/train-worker.js', import.meta.url), { type: 'module' }); }
    catch (err) { T.error = 'This browser cannot start a module Web Worker: ' + err; render(); return; }
    T.worker.onmessage = e => {
      const m = e.data;
      if (m.type === 'progress') { T.prog = m.progress; render(); }
      if (m.type === 'error') { T.error = m.message; stopWorker(); render(); }
      if (m.type === 'done') {
        T.prog = m.progress; T.final = m.final;
        const src = m.best || { step: m.progress.t, weights: m.model };
        const meta = { steps: src.step, trainedSteps: m.progress.t, opponent: POLICIES[T.params.opponent].name, opponentId: T.params.opponent, turnLimit: T.params.turnLimit, valWinRate: m.final?.winRate, valN: m.final?.n, valLo: m.final?.lo, valHi: m.final?.hi, date: new Date().toISOString().slice(0, 10) };
        try { setModel(src.weights, meta); onModel?.(); } catch (err) { T.error = String(err); }
        stopWorker(); render();
        app.bus.emit('model', getModel());
      }
    };
    T.worker.onerror = e => { T.error = e.message || 'Worker error'; stopWorker(); render(); };
    T.worker.postMessage({ type: 'start', params: T.params });
    T.running = true; T.paused = false; render();
  }
  function stopWorker() { T.worker?.terminate(); T.worker = null; T.running = false; T.paused = false; }

  function chart(p) {
    const W = 1000, H = 230, L = 40, R = 10, top = 10, bot = 26;
    const x = s => L + (s / p.timesteps) * (W - L - R), y = v => top + (1 - v) * (H - top - bot);
    const curve = p.curve || [], ev = p.evals || [];
    const line = (pts, key) => pts.map((c, i) => `${i ? 'L' : 'M'}${x(c.step).toFixed(1)},${y(c[key]).toFixed(1)}`).join('');
    const grid = [0, 0.25, 0.5, 0.75, 1].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,${v === 0.5 ? 0.14 : 0.05})"/><text x="${L - 5}" y="${y(v) + 3}" text-anchor="end">${v * 100}%</text>`).join('');
    const xt = [0, 0.25, 0.5, 0.75, 1].map(f => `<text x="${x(f * p.timesteps)}" y="${H - 8}" text-anchor="middle">${Math.round(f * p.timesteps / 1000)}k</text>`).join('');
    const epsX = x(p.timesteps * (T.params?.epsFraction ?? 0.2));
    return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Learning curves">
      ${grid}${xt}
      <rect x="${L}" y="${top}" width="${Math.max(0, epsX - L)}" height="${H - top - bot}" fill="rgba(167,139,250,0.05)"/><text x="${L + 4}" y="${top + 10}">exploring (ε falling)</text>
      <text x="${W - R}" y="${y(0.5) - 4}" text-anchor="end">50% = even</text>
      ${curve.length > 1 ? `<path d="${line(curve, 'invalid')}" fill="none" stroke="#9aa3b8" stroke-width="1.5" stroke-dasharray="3 3"/>` : ''}
      ${curve.length > 1 ? `<path d="${line(curve, 'winRate')}" fill="none" stroke="#a78bfa" stroke-width="2.2"/>` : ''}
      ${ev.map(e => `<line x1="${x(e.step)}" x2="${x(e.step)}" y1="${y(e.hi)}" y2="${y(e.lo)}" stroke="rgba(52,211,153,.45)" stroke-width="2"/><circle cx="${x(e.step)}" cy="${y(e.winRate)}" r="4" fill="#34d399"><title>step ${e.step}: ${pct(e.winRate)} of ${e.n} validation matches (95% CI ${pct(e.lo)}–${pct(e.hi)})</title></circle>`).join('')}
      <line x1="${x(p.t)}" x2="${x(p.t)}" y1="${top}" y2="${H - bot}" stroke="rgba(255,255,255,.35)" stroke-dasharray="2 3"/>
    </svg>
    <div class="legend" style="margin-top:4px"><span><i style="background:#a78bfa"></i>training win rate (with exploration)</span><span><i style="background:#34d399;border-radius:50%"></i>validation win rate, greedy, unseen seeds (bar = 95% CI)</span><span><i style="border-top:2px dashed #9aa3b8;height:0;border-radius:0"></i>invalid-action rate</span></div>`;
  }

  function render() {
    const p = T.prog;
    $('#tr-start', el).disabled = T.running;
    $('#tr-pause', el).disabled = !T.running;
    $('#tr-pause', el).innerHTML = T.paused ? icon('play') + 'Resume' : icon('pause') + 'Pause';
    $('#tr-stop', el).disabled = !T.running;
    for (const inp of el.querySelectorAll('#tr-form select, #tr-form input, details input')) inp.disabled = T.running;
    let live = '';
    if (T.error) live += `<div class="notice err">${icon('alert')}<span>${esc(T.error)}</span></div>`;
    if (p) {
      const eta = p.stepsPerSec > 0 ? Math.max(0, (p.timesteps - p.t) / p.stepsPerSec) : null;
      const last = p.evals.at(-1);
      live += `
        <div class="bar" style="height:8px"><i style="width:${(100 * p.t / p.timesteps).toFixed(1)}%"></i></div>
        <div class="metric-grid" style="grid-template-columns:repeat(auto-fit,minmax(118px,1fr));margin-top:8px">
          <div class="metric"><div class="k">Step</div><div class="v">${(p.t / 1000).toFixed(1)}k<small> / ${p.timesteps / 1000}k</small></div></div>
          <div class="metric"><div class="k">Speed</div><div class="v">${p.stepsPerSec > 0 ? Math.round(p.stepsPerSec) : '—'}<small> steps/s</small></div><div class="tiny dim">${eta != null && T.running ? `~${eta > 90 ? Math.round(eta / 60) + ' min' : Math.round(eta) + ' s'} left` : ''}</div></div>
          <div class="metric" data-tip="Probability of a random action"><div class="k">ε</div><div class="v">${p.epsilon.toFixed(2)}</div></div>
          <div class="metric"><div class="k">Episodes</div><div class="v">${p.episodes}</div></div>
          <div class="metric" data-tip="Smoothed Huber TD loss"><div class="k">Loss</div><div class="v">${p.loss ? p.loss.toFixed(3) : '—'}</div></div>
          <div class="metric" data-tip="Greedy policy with the mask on validation map seeds"><div class="k">Validation</div><div class="v" style="color:var(--green)">${last ? pct(last.winRate) : '—'}</div><div class="tiny dim">${p.best ? `best ${pct(p.best.winRate)} @ ${(p.best.step / 1000).toFixed(1)}k` : ''}</div></div>
        </div>
        ${chart(p)}`;
    } else if (!T.running) {
      live += `<p class="tiny dim" style="margin:0">Tip: with the default settings, a few minutes is usually enough to see the validation win rate against Random-Valid rise above 50%. Plain DQN is unstable, so the panel keeps the best checkpoint, not the last one. Results vary with the training seed.</p>`;
    }
    $('#tr-live', el).innerHTML = live;

    const m = getModel();
    $('#tr-model', el).innerHTML = m ? `
      <div class="notice ok" style="display:block">
        <div class="row" style="justify-content:space-between"><b>${icon('check')} Trained model ready</b><span class="tiny dim">${esc(m.meta.date || '')}</span></div>
        <div class="small" style="margin:4px 0 8px">Best checkpoint at step ${m.meta.steps?.toLocaleString('en-US') ?? '—'}, trained against ${esc(m.meta.opponent || '—')} on ${m.meta.turnLimit || 200}-turn matches.${m.meta.valWinRate != null ? ` Validation: <b>${pct(m.meta.valWinRate)}</b> of ${m.meta.valN} matches on unseen seeds (95% CI ${pct(m.meta.valLo)}–${pct(m.meta.valHi)}).` : ''}</div>
        <div class="row">
          <button class="btn small primary" id="tr-watch">${icon('eye')}Watch it play</button>
          <button class="btn small" id="tr-play">${icon('sword')}Play against it</button>
          <button class="btn small" id="tr-download">${icon('arrow')}Download model</button>
          <button class="btn small" id="tr-keep" data-tip="Keep this model as a named player, so a later training does not replace it and two models can play each other (Playground setup)">${icon('layers')}Keep as a player</button>
          <label class="btn small" style="cursor:pointer">${icon('layers')}Load model<input type="file" id="tr-file" accept=".json,application/json" hidden></label>
          <button class="btn small ghost" id="tr-forget">${icon('x')}Forget</button>
        </div>
      </div>` : `<div class="row"><label class="btn small" style="cursor:pointer">${icon('layers')}Load a model file<input type="file" id="tr-file" accept=".json,application/json" hidden></label><span class="tiny dim">format asgl-mlp-v1 (41 → … → 10)</span></div>`;
  }

  function goPlay(spectator) {
    const m = getModel(); if (!m) return;
    const st = app.settings;
    if (spectator) { st.spectator = true; st.p1policy = 'browser-dqn'; st.opponent = m.meta.opponentId || 'random-valid'; }
    else { st.spectator = false; st.opponent = 'browser-dqn'; }
    st.turnLimit = m.meta.turnLimit || 200;      // play the match length the model was trained on
    location.hash = 'playground';
    setTimeout(() => app.loaded.get('playground')?.newMatch(), 60);
  }

  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'tr-start') start();
    if (b.id === 'tr-pause' && T.worker) { T.paused = !T.paused; T.worker.postMessage({ type: T.paused ? 'pause' : 'resume' }); render(); }
    if (b.id === 'tr-stop' && T.worker) T.worker.postMessage({ type: 'stop' });
    if (b.id === 'tr-watch') goPlay(true);
    if (b.id === 'tr-play') goPlay(false);
    if (b.id === 'tr-keep') {
      const m = getModel(); if (!m) return;
      const name = prompt('Name of this player', `DQN ${m.meta.steps ? Math.round(m.meta.steps / 1000) + 'k' : ''} vs ${m.meta.opponent || '?'}`.trim());
      if (name) { addLibraryModel(m.json, { ...m.meta, name }); T.error = null; b.textContent = 'Kept: ' + name; }
      return;
    }
    if (b.id === 'tr-forget') { clearModel(); onModel?.(); app.bus.emit('model', null); render(); }
    if (b.id === 'tr-download') {
      const m = getModel();
      const blob = new Blob([JSON.stringify({ ...m.json, meta: m.meta }, null, 0)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'browser-dqn-model.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
  });
  el.addEventListener('change', async e => {
    if (e.target.id !== 'tr-file' || !e.target.files[0]) return;
    try {
      const j = JSON.parse(await e.target.files[0].text());
      setModel(j, { ...(j.meta || {}), imported: true });
      onModel?.(); app.bus.emit('model', getModel());
      T.error = null;
    } catch (err) { T.error = 'Could not load the model: ' + err.message; }
    render();
  });
  render();
}
