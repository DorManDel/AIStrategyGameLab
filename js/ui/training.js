// Training center: every way the project's models learn, in one place.
//   1. Train in this browser (a small JS DQN, live curves)          -> trainpanel.js
//   2. Autoplay: collect games while the tab is open               -> autoplay.js
//   3. Nightly training on GitHub and the collected games          -> models/history.json, data/games/summary.json

import { progressChartHTML, wireProgressChart } from './progress-chart.js';
import { initLeaderboard } from './leaderboard.js';
import { initCampaign } from './campaign.js';
import { initTrainPanel } from './trainpanel.js';
import { initAutoplay } from './autoplay.js';
import { initLeague } from './league.js';
import { collectorStats } from '../core/collect.js';
import { $, icon, esc } from './dom.js';

const ACTIONS_URL = 'https://github.com/DorManDel/AIStrategyGameLab/actions/workflows/nightly-train.yml';
const pct = v => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v * 100)}%`);

export function initTraining(el, app) {
  el.innerHTML = `
  <div class="page">
    <div class="page-head">
      <div><h1>Training center</h1>
        <p>Three ways the models learn, from quick to strong: a small DQN trained live in this browser; <b>Autoplay</b>, which plays and collects games while this tab is open; and the <b>nightly training</b> on GitHub (Stable-Baselines3), which trains against a mix of opponents and replaces the site's best model only when the new one wins more on unseen matches.</p></div>
      <div class="row"><span class="chip-src">FR-RL-01..17</span><span class="chip-src">DR-05</span></div>
    </div>
    <div class="row seg" role="tablist" style="gap:6px;margin-bottom:10px">
      <button class="btn small active" data-tr="browser" role="tab">${icon('flask')}Train in this browser</button>
      <button class="btn small" data-tr="auto" role="tab">${icon('play')}Autoplay &amp; collect</button>
      <button class="btn small" data-tr="league" role="tab">${icon('flag')}Knockout league</button>
      <button class="btn small" data-tr="campaign" role="tab">${icon('play')}Campaign</button>
      <button class="btn small" data-tr="board" role="tab">${icon('flag')}Leaderboard</button>
      <button class="btn small" data-tr="nightly" role="tab">${icon('clock')}Nightly training &amp; results</button>
    </div>
    <div data-pane="browser"><div id="tr-browser"></div></div>
    <div data-pane="auto" hidden><div id="tr-auto"></div></div>
    <div data-pane="league" hidden><div id="tr-league"></div></div>
    <div data-pane="campaign" hidden><div id="tr-campaign"></div></div>
    <div data-pane="board" hidden><div id="tr-board"></div></div>
    <div data-pane="nightly" hidden><div class="glass card stack" id="tr-nightly"></div></div>
  </div>`;

  initTrainPanel($('#tr-browser', el), app, () => app.bus.emit('model'));
  initAutoplay($('#tr-auto', el));
  const league = initLeague($('#tr-league', el));
  const board = initLeaderboard($('#tr-board', el));
  const campaign = initCampaign($('#tr-campaign', el), app);
  app.bus.on('model', () => league.refreshPlayers());

  const show = id => {
    for (const b of el.querySelectorAll('[data-tr]')) b.classList.toggle('active', b.dataset.tr === id);
    for (const p of el.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== id;
    if (id === 'nightly') renderNightly();
    if (id === 'board') board.refresh();
    if (id === 'campaign') campaign.refresh();
  };
  el.addEventListener('click', e => { const b = e.target.closest('[data-tr]'); if (b) show(b.dataset.tr); });

  async function getJSON(path) { try { const r = await fetch(new URL(path, location.href), { cache: 'no-cache' }); return r.ok ? r.json() : null; } catch { return null; } }

  async function renderNightly() {
    const box = $('#tr-nightly', el);
    box.innerHTML = `<p class="small dim">Loading…</p>`;
    const [hist, sum, live, idx] = await Promise.all([getJSON('models/history.json'), getJSON('data/games/summary.json'), collectorStats(), getJSON('models/index.json')]);
    const rounds = (hist?.rounds || []).slice().reverse();
    const rows = rounds.slice(0, 30).map(r => `<tr${r.promoted ? ' class="win"' : ''}>
      <td class="mono">${esc((r.at || '').slice(0, 16).replace('T', ' '))}</td><td class="mono">${Number(r.steps || 0).toLocaleString('en-US')}</td>
      <td>${['random-valid', 'rush', 'turtle'].map(o => pct(r.candidate?.perOpponent?.[o])).join(' · ')}</td>
      <td class="mono"><b>${pct(r.candidate?.mean)}</b></td><td class="mono">${pct(r.best?.mean)}</td>
      <td class="mono">${pct(r.candidate?.extra?.warlord)}</td><td class="mono">${pct(r.headToHead)}</td>
      <td>${r.promoted ? `<span class="tag measured">promoted</span>` : '<span class="tiny dim">kept the best</span>'}</td></tr>`).join('');
    const total = live?.total?.reduce((a, t) => a + t.n, 0);
    const pairs = Object.entries(sum?.pairs || {}).sort((a, b) => b[1].n - a[1].n).slice(0, 12)
      .map(([k, p]) => `<tr><td>${esc(k)}</td><td class="mono">${p.n}</td><td class="mono">${pct(p.p1 / p.n)}</td><td class="mono">${pct(p.p2 / p.n)}</td></tr>`).join('');
    box.innerHTML = `
      <div class="card-head"><h2>${icon('clock')} Nightly training on GitHub</h2><a class="btn small" href="${ACTIONS_URL}" target="_blank" rel="noopener">${icon('play')}Run it now (GitHub Actions)</a></div>
      <p class="small" style="margin:0">Every night at 00:30 UTC: pull the collected games (each one replayed and checked), train an SB3 DQN (from the best model's weights, also against it, copies of itself and Warlord: self-play), then play the new model and the current best on the same 100 unseen matches per opponent. Current best: <b class="mono">${esc(idx?.best || idx?.models?.[0]?.file || '—')}</b>.</p>
      <div class="metric-grid" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">
        <div class="metric"><div class="k">Training rounds</div><div class="v">${rounds.length}</div></div>
        <div class="metric"><div class="k">Promoted</div><div class="v">${rounds.filter(r => r.promoted).length}</div></div>
        <div class="metric"><div class="k">Games in the collector</div><div class="v">${total ?? '—'}</div><div class="tiny dim">live</div></div>
        <div class="metric"><div class="k">Games checked into the repo</div><div class="v">${sum?.kept ?? 0}</div><div class="tiny dim">${sum ? `${sum.rejected} rejected` : 'after the first night'}</div></div>
      </div>
      <h3 class="small" style="margin:6px 0 0">Progress, round by round (hover for details)</h3>
      ${progressChartHTML((hist?.rounds || []).slice(-40))}
      <h3 class="small" style="margin:6px 0 0">Rounds (new model on unseen matches: vs Random-Valid · Rush · Turtle; Warlord is the extra opponent, outside Table 11)</h3>
      ${rows ? `<div class="scroll-box"><table class="tbl small"><thead><tr><th>When (UTC)</th><th>Steps</th><th>New model per opponent</th><th>New mean</th><th>Best mean</th><th>vs Warlord</th><th>vs the best</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="small dim">No round yet.</p>'}
      <h3 class="small" style="margin:6px 0 0">Collected games by pairing (checked in by the nightly job)</h3>
      ${pairs ? `<div class="scroll-box"><table class="tbl small"><thead><tr><th>P1 vs P2</th><th>Games</th><th>P1 wins</th><th>P2 wins</th></tr></thead><tbody>${pairs}</tbody></table></div>` : '<p class="small dim">None checked in yet: the nightly job pulls them from the collector.</p>'}`;
    wireProgressChart(box);
  }
  return { onShow() {} };
}
