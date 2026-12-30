// AUTOPLAY panel (AI Lab): plays AI-vs-AI matches in a background thread, one after another, for as long as the
// tab is open; with sharing on, each finished match goes to the project's collector for the nightly training job.

import { sharing, setSharing, shareGame, collectorStats, queuedGames, flushQueue, exportQueue, importGames, QMAX } from '../core/collect.js';
import { $, icon, esc } from './dom.js';

const SPEEDS = { 5000: 'Gentle · 1 match / 5 s', 2000: 'Normal · 1 match / 2 s', 600: 'Fast · ~1 match / s' };

export function initAutoplay(el) {
  const A = { worker: null, running: false, games: 0, sent: 0, wins: {}, last: [], error: null, policies: [], server: null };

  el.innerHTML = `
  <div class="glass card stack">
    <div class="card-head"><h2>${icon('play')} Autoplay: collect games</h2><span class="tag measured">runs in this tab</span></div>
    <p class="small" style="margin:0">Plays matches between the site's trained models and the scripted opponents in a background thread, one after another, for as long as this tab stays open (it can be in the background). Every match is a real 200-turn game on a new map seed; validation and test seeds are never used.</p>
    <label class="toggle" data-tip="Off by default. Sends each finished match's replay code, who played and the result to the project's collector. No name, account or IP is stored."><input type="checkbox" id="ap-share">Share finished games with the project (for training and evaluation)</label>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn" id="ap-go">${icon('play')}Start autoplay</button>
      <select class="input" id="ap-speed" style="width:auto">${Object.entries(SPEEDS).map(([v, t]) => `<option value="${v}"${v === '2000' ? ' selected' : ''}>${t}</option>`).join('')}</select>
    </div>
    <div id="ap-out"></div>
  </div>`;

  const share = $('#ap-share', el); share.checked = sharing();
  share.addEventListener('change', () => { setSharing(share.checked); render(); });
  $('#ap-speed', el).addEventListener('change', () => { if (A.running) { stop(); start(); } });
  $('#ap-go', el).addEventListener('click', () => (A.running ? stop() : start()));

  function start() {
    A.error = null;
    try { A.worker = new Worker(import.meta.resolve ? import.meta.resolve('../ai/autoplay-worker.js') : new URL('../ai/autoplay-worker.js', import.meta.url), { type: 'module' }); }
    catch (e) { A.error = 'This browser cannot start a background thread: ' + e.message; render(); return; }
    A.worker.onmessage = async ({ data }) => {
      if (data.type === 'ready') { A.policies = data.policies; render(); }
      else if (data.type === 'game') {
        A.games++;
        const [a, b] = data.rec.names, w = data.rec.end.winner;
        const key = `${a} vs ${b}`, r = (A.wins[key] ??= { n: 0, w0: 0, w1: 0 });
        r.n++; if (w === 0) r.w0++; if (w === 1) r.w1++;
        A.last = [{ ...data.rec, ms: data.ms, code: data.code }, ...A.last].slice(0, 40);
        if (await shareGame(data.rec, data.code, 'auto')) A.sent++;
        if (queuedGames() >= QMAX - 50) { A.error = `The collector is not taking games right now (down or over its daily quota). ${queuedGames()} games are waiting in this browser, so Autoplay stopped before any is lost. Download them as a file below, or start again later: they are sent by themselves when the collector answers.`; stop(); }
        render();
      } else if (data.type === 'error') { A.error = data.message; stop(); }
    };
    A.worker.onerror = e => { A.error = e.message || 'the background thread stopped'; stop(); };
    A.worker.postMessage({ type: 'start', models: new URL('../../models/', import.meta.url).href, delay: +$('#ap-speed', el).value });
    A.running = true; render();
  }
  function stop() { A.worker?.postMessage({ type: 'stop' }); A.worker?.terminate(); A.worker = null; A.running = false; render(); }

  const nameOf = id => esc(A.policies.find(p => p.id === id)?.name || id);
  async function refreshServer() { A.server = await collectorStats(); render(); }

  function render() {
    $('#ap-go', el).innerHTML = A.running ? `${icon('pause')}Stop autoplay` : `${icon('play')}Start autoplay`;
    const rows = Object.entries(A.wins).sort((x, y) => y[1].n - x[1].n).slice(0, 8).map(([k, r]) => {
      const [a, b] = k.split(' vs ');
      return `<tr><td>${nameOf(a)}</td><td>${nameOf(b)}</td><td class="mono">${r.n}</td><td class="mono">${Math.round(100 * r.w0 / r.n)}%</td><td class="mono">${Math.round(100 * r.w1 / r.n)}%</td></tr>`;
    }).join('');
    const total = A.server?.total?.reduce((s, t) => s + t.n, 0);
    $('#ap-out', el).innerHTML = `
      ${A.error ? `<div class="notice">${esc(A.error)}</div>` : ''}
      <div class="metric-grid" style="grid-template-columns:repeat(auto-fit,minmax(118px,1fr))">
        <div class="metric"><div class="k">Matches here</div><div class="v">${A.games}</div></div>
        <div class="metric"><div class="k">Shared</div><div class="v">${A.sent}</div><div class="tiny dim">${share.checked ? 'sharing on' : 'sharing off'}${queuedGames() ? ` · <span data-tip="The server did not take them (down or over its daily quota). They are kept in this browser and sent automatically later.">${queuedGames()} waiting to send</span>` : ''}</div></div>
        <div class="metric"><div class="k">In the collector</div><div class="v">${total ?? '—'}</div><div class="tiny dim"><a href="#" id="ap-refresh">refresh</a></div></div>
      </div>
      ${queuedGames() ? `<div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap"><span class="small">${queuedGames()} game(s) waiting to send.</span>
        <button class="btn small" id="ap-dl">${icon('arrow')}Download as file</button><button class="btn small" id="ap-send">${icon('restart')}Try sending now</button></div>` : ''}
      <div class="row" style="gap:8px;margin-top:6px"><label class="small dim" data-tip="A file you downloaded before (.jsonl): its games are added to the queue and sent">Send games from a file: <input type="file" id="ap-file" accept=".jsonl,.txt,application/json"></label></div>
      ${rows ? `<div class="scroll-box" style="margin-top:8px"><table class="tbl small"><thead><tr><th>Blue (P1)</th><th>Red (P2)</th><th>Matches</th><th>P1 wins</th><th>P2 wins</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
      ${A.last.length ? `<h3 class="small" style="margin:8px 0 4px">Latest matches</h3><div class="scroll-box stack" style="gap:3px;max-height:220px">${A.last.map((g, i) => `<div class="row" style="justify-content:space-between;gap:6px"><span class="tiny">${nameOf(g.names[0])} vs ${nameOf(g.names[1])} → ${g.end.winner == null ? 'draw' : 'P' + (g.end.winner + 1) + ' wins'} · turn ${g.end.turn} · seed ${g.seed}</span><span class="row" style="gap:4px"><button class="btn small" data-ap-replay="${i}" data-tip="Watch this match in the Playground (new tab)">${icon('play')}Replay</button><button class="btn small" data-ap-replay3d="${i}" data-tip="Watch it in the 3D view (new tab)">3D</button></span></div>`).join('')}</div>` : ''}`;
    $('#ap-refresh', el)?.addEventListener('click', e => { e.preventDefault(); refreshServer(); });
    $('#ap-dl', el)?.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([exportQueue()], { type: 'application/x-ndjson' }));
      a.download = `asgl-waiting-games-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.jsonl`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    $('#ap-send', el)?.addEventListener('click', async () => { importGames(''); A.sent += await flushQueue(200); render(); refreshServer(); });
    $('#ap-file', el)?.addEventListener('change', async e => {
      const f = e.target.files?.[0]; if (!f) return;
      const n = importGames(await f.text());
      A.error = null; A.sent += await flushQueue(200); render();
      $('#ap-out', el).insertAdjacentHTML('afterbegin', `<div class="notice">${n} game(s) from the file were added; ${queuedGames()} still waiting.</div>`);
    });
    for (const b of el.querySelectorAll('[data-ap-replay],[data-ap-replay3d]')) b.addEventListener('click', () => {
      const g = A.last[+(b.dataset.apReplay ?? b.dataset.apReplay3d)]; if (!g) return;
      window.open(`./?${b.dataset.apReplay3d != null ? 'view=gl&' : ''}replay=${g.code}#playground`, '_blank', 'noopener');
    });
  }
  render(); refreshServer();
}
