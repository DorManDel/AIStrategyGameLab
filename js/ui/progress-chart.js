// Progress of the nightly training rounds (models/history.json) as a small SVG line chart with a hover crosshair.
// One y axis (win rate 0-100%), one x position per round. Series colours: the validated dark categorical slots 1-3.
// The rounds table under it is the table view of the same numbers.

const SERIES = [
  { key: 'cand', name: 'New model · Table 11 mean', color: '#338ced', get: r => r.candidate?.mean },
  { key: 'best', name: 'Current best · Table 11 mean', color: '#e76624', get: r => r.best?.mean },
  { key: 'war', name: 'New model vs Warlord', color: '#00a888', get: r => r.candidate?.extra?.warlord },
];
const pct = v => (v == null ? '—' : `${Math.round(v * 100)}%`);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** rounds: oldest first. Returns HTML (an SVG plus legend); call wireProgressChart(container) after inserting it. */
export function progressChartHTML(rounds) {
  if (!rounds.length) return '<p class="small dim">No round yet.</p>';
  const W = 640, H = 220, L = 40, R = 170, T = 12, B = 28, pw = W - L - R, ph = H - T - B;
  const x = i => L + (rounds.length === 1 ? pw / 2 : (i * pw) / (rounds.length - 1));
  const y = v => T + ph * (1 - v);
  const grid = [0, 0.25, 0.5, 0.75, 1].map(v => `<line x1="${L}" x2="${L + pw}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.08)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="pc-axis">${v * 100}%</text>`).join('');
  const shown = SERIES.filter(s => rounds.some(r => s.get(r) != null));
  const ends = [];
  const lines = shown.map(s => {
    const pts = rounds.map((r, i) => [i, s.get(r)]).filter(([, v]) => v != null);
    const d = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const dots = pts.map(([i, v]) => `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${s.color}" stroke="#141724" stroke-width="2"/>`).join('');
    const [li, lv] = pts.at(-1);
    ends.push({ y: y(lv), x: x(li), text: `${s.name.split(' · ')[0]} ${pct(lv)}`, color: s.color });
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>${dots}`;
  }).join('');
  // direct end labels, pushed apart so they do not overlap
  ends.sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
  const labels = ends.map(e => `<text x="${L + pw + 10}" y="${e.y + 4}" class="pc-label"><tspan fill="${e.color}">●</tspan> ${esc(e.text)}</text>`).join('');
  const promoted = rounds.map((r, i) => (r.promoted ? `<circle cx="${x(i)}" cy="${y(r.candidate?.mean ?? 0)}" r="8" fill="none" stroke="#eceef5" stroke-width="1.5"/>` : '')).join('');
  const xlab = rounds.map((r, i) => (rounds.length <= 8 || i % Math.ceil(rounds.length / 8) === 0 || i === rounds.length - 1
    ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" class="pc-axis">${esc((r.at || '').slice(5, 10))}</text>` : '')).join('');
  const data = esc(JSON.stringify(rounds.map(r => ({ at: (r.at || '').slice(0, 16).replace('T', ' '), sp: r.selfPlay, pr: r.promoted, h: r.headToHead, v: SERIES.map(s => s.get(r)) }))));
  return `<div class="pc-wrap" data-pc="${data}" data-geo="${L},${pw},${rounds.length}">
    <div class="pc-legend tiny">${shown.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}<span><i class="ring"></i>promoted round</span></div>
    <svg viewBox="0 0 ${W} ${H}" class="pc-svg" role="img" aria-label="Win rate of each nightly training round">${grid}${xlab}${lines}${promoted}${labels}
      <line class="pc-cross" x1="0" x2="0" y1="${T}" y2="${T + ph}" stroke="rgba(255,255,255,.35)" visibility="hidden"/>
      <rect class="pc-hit" x="${L - 10}" y="${T}" width="${pw + 20}" height="${ph}" fill="transparent"/></svg>
    <div class="pc-tip" hidden></div></div>`;
}

export function wireProgressChart(root) {
  const wrap = root.querySelector('.pc-wrap'); if (!wrap) return;
  const rounds = JSON.parse(wrap.dataset.pc), [L, pw, n] = wrap.dataset.geo.split(',').map(Number);
  const svg = wrap.querySelector('svg'), cross = wrap.querySelector('.pc-cross'), tip = wrap.querySelector('.pc-tip');
  const hit = wrap.querySelector('.pc-hit');
  hit.addEventListener('pointermove', e => {
    const box = svg.getBoundingClientRect(), vx = ((e.clientX - box.left) / box.width) * svg.viewBox.baseVal.width;
    const i = n === 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((vx - L) / pw) * (n - 1))));
    const cx = L + (n === 1 ? pw / 2 : (i * pw) / (n - 1));
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
    const r = rounds[i];
    tip.innerHTML = `<b>${esc(r.at)} UTC</b>${r.sp ? ' · self-play' : ''}${r.pr ? ' · <b>promoted</b>' : ''}<br>` +
      SERIES.map((s, k) => (r.v[k] == null ? '' : `<span style="color:${s.color}">●</span> ${esc(s.name)}: <b>${pct(r.v[k])}</b><br>`)).join('') +
      (r.h != null ? `Head to head vs the best: <b>${pct(r.h)}</b>` : '');
    tip.hidden = false;
    const px = (cx / svg.viewBox.baseVal.width) * box.width;
    tip.style.left = `${px + 240 > box.width ? Math.max(0, px - 232) : px + 12}px`;
  });
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; });
}
