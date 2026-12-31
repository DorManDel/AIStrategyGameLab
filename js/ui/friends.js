// Friends: play the Sandbox with friends (an extra, outside the SRS). A room on the project's server
// (collector/src/room.js, a Cloudflare Durable Object) passes WebSocket messages between the players. The host's
// browser runs the simulation and sends the state four times a second; every player commands one army: single
// fighters (click or drag to select, click the map to move or attack) and the whole army (train, tower, attack,
// come home). Empty armies are bots. Chat with emoji, stickers and GIFs; a picture for each kingdom.

import { $, icon, esc } from './dom.js';
import { COLLECTOR } from '../core/collect.js';
import { createSandbox, step, snapshot, applySnapshot, orderUnits, summary, visibility, isFighter, FACTION_NAMES, FACTION_COLORS, PERSONALITIES } from '../sandbox/sim.js';
import { background, drawSandbox } from '../sandbox/draw2d.js';
import { modelBrain } from '../sandbox/brain.js';
import { POLICIES } from '../policies/scripted.js';
import { MLP } from '../ai/nn.js';
import { STICKERS, STICKER_NAMES, EMOJI } from './stickers.js';

const WS = COLLECTOR.replace(/^http/, 'ws');
const NAME_KEY = 'asgl.mp.name.v1', AVATAR_KEY = 'asgl.mp.avatar.v1';
const COSTS = { worker: 50, soldier: 80, tower: 150 };
const ORDERS = [[1, 'Worker', 'worker', '1', 'Train a Worker (50 Gold)'], [2, 'Fighter', 'soldier', '2', 'Train a Soldier or an Archer (80-90 Gold)'], [4, 'Tower', 'tower', '3', 'Build a Tower near your castle (150 Gold)'],
  [7, 'Attack', 'sword', '4', 'The whole army marches on the target castle'], [8, 'Come home', 'shield', '5', 'The whole army comes back to guard the castle'],
  [10, 'Knight', 'soldier', '6', 'Train a Knight: strong and twice as fast (140 Gold, needs Stables)', 'stables'], [11, 'Catapult', 'tower', '7', 'Train a Catapult: hits castles and towers from 5 cells (160 Gold, needs a Workshop)', 'workshop']];
const TECHS = [[13, 'Stables', 'barracks', '8', 'Stables open Knights (120 Gold)', 'stables', 1], [14, 'Workshop', 'hammer', '9', 'A Workshop opens Catapults (140 Gold)', 'workshop', 1], [12, 'Forge', 'spark', '0', 'Forge: +2 attack for every fighter, per level (150, then 250 Gold)', 'forge', 2]];
const ALL_KEYS = [...ORDERS, ...TECHS];
const MODES = { ffa: 'Every one for itself', teams: 'Two teams', onevsall: 'All against one', coop: 'All together vs the horde' };
const COACH_TEXT = ['wait and save Gold', 'train a Worker', 'train a Fighter', '', 'build a Tower', '', 'attack the nearest enemies', 'march on a castle', 'bring the army home', 'pull the army back'];
const AUTO_WORKERS = 6, TICKS_PER_S = 12;
const code = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
const store = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
const load = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };

/** A commander that plays a person's orders (one every decision); with "auto workers" it keeps 6 Workers itself. */
function humanBrain(owner) {
  return { name: 'player', human: true, owner, queue: [], auto: true, decide(s, f, costs) {
    const c = this.queue.shift();
    if (c) { if (c.target != null) f.target = c.target; return c.a; }
    if (this.auto && f.gold >= costs.worker && s.entities.filter(e => e.owner === f.id && e.kind === 'worker').length < AUTO_WORKERS) return 1;
    return 0;
  } };
}

export function initFriends(root, app) {
  const mp = { ws: null, room: null, me: null, host: null, players: [], avatars: {}, seats: {}, chat: [], unread: 0, cfg: { game: 'kingdoms', mode: 'ffa', bots: 2, one: null, fog: true },
    playing: false, client: false, s: null, bg: null, sel: new Set(), chatOpen: false, use3d: false, g3: null, status: null, lastSent: 0, lastFull: 0, acc: 0, last: 0 };
  let name = load(NAME_KEY), avatar = load(AVATAR_KEY) || null;
  app.friends = mp;                               // debugging aid (console: __app.friends)
  const imgs = new Map();
  const imgOf = src => { if (!src) return null; if (!imgs.has(src)) { const i = new Image(); i.src = src; imgs.set(src, i); } return imgs.get(src); };
  const isHost = () => mp.me && mp.me === mp.host;
  const mySeat = () => mp.seats[mp.me];
  const send = m => { if (mp.ws?.readyState === 1) mp.ws.send(JSON.stringify(m)); };
  const link = () => `${location.origin}${location.pathname}?room=${mp.room}#friends`;
  const playerName = id => mp.players.find(p => p.id === id)?.name || 'Player';

  root.innerHTML = `<div class="page fr-page">
    <div class="page-head"><div><h1>Friends</h1><p>Make a room, send the link, and each friend commands a kingdom: every one for itself, two teams, all against one, or all together against the horde. Empty kingdoms are bots.</p></div>
      <div class="row"><span class="tag" style="background:rgba(255,194,61,.15);color:var(--gold)">Outside the SRS</span></div></div>
    <div class="glass fr-stage" id="fr-stage">
      <canvas id="fr-canvas"></canvas>
      <div class="fr-hud" id="fr-hud"></div>
      <div class="fr-tools">
        <button class="btn small" id="fr-3d" data-tip="3D view with knights and castles (drag: move the map, Shift+drag: turn, wheel: zoom)">3D</button>
        <button class="btn small" id="fr-top" hidden data-tip="Look straight down on the whole map">Top view</button>
        <button class="btn icon" id="fr-fs" data-tip="Full screen (Esc to leave)">${icon('expand')}</button>
      </div>
      <div class="fr-overlay" id="fr-overlay"></div>
      <div class="fr-bar" id="fr-bar" hidden></div>
      <button class="btn fr-chat-fab" id="fr-chat-fab" hidden data-tip="Chat (Enter)">💬<span class="fr-badge" id="fr-badge" hidden></span></button>
      <div class="glass fr-chat" id="fr-chat" hidden>
        <div class="row fr-chat-head"><b>Chat</b><span class="tiny dim" id="fr-chat-room"></span><button class="btn icon small" id="fr-chat-x" aria-label="Close chat">${icon('x')}</button></div>
        <div class="fr-chat-log" id="fr-log"></div>
        <div class="fr-pop" id="fr-pop" hidden></div>
        <div class="row fr-chat-in"><button class="btn icon small" data-pop="emoji" data-tip="Emoji">😀</button><button class="btn icon small" data-pop="sticker" data-tip="Stickers">👑</button><button class="btn icon small fr-gif-btn" data-pop="gif" data-tip="GIFs (GIPHY)">GIF</button>
          <input class="input" id="fr-msg" maxlength="300" placeholder="Message…" autocomplete="off"><button class="btn small primary" id="fr-say">Send</button></div>
      </div>
    </div>
    <dialog class="glass fb-dlg" id="fr-join"></dialog>
  </div>`;
  const stage = $('#fr-stage', root), canvas = $('#fr-canvas', root), ctx = canvas.getContext('2d');
  const toasts = document.createElement('div'); toasts.className = 'fr-toasts'; document.body.appendChild(toasts);

  // ---- connection
  function connect(roomCode) {
    mp.room = roomCode.toUpperCase();
    const ws = new WebSocket(`${WS}/v1/room/${mp.room}`);
    mp.ws = ws; mp.status = 'connecting';
    ws.onopen = () => { mp.status = 'in'; send({ t: 'hello', name: name || 'Player' }); renderAll(); };
    ws.onclose = () => { if (mp.ws === ws) { mp.status = 'closed'; mp.playing = false; mp.client = false; renderAll(); } };
    ws.onerror = () => { mp.status = 'error'; renderAll(); };
    ws.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch { return; } onMessage(m); };
    const u = new URL(location.href); u.searchParams.set('room', mp.room); u.hash = 'friends'; history.replaceState(null, '', u);
    renderAll();
  }
  function leave() {
    try { mp.ws?.close(); } catch { /* closed */ }
    Object.assign(mp, { ws: null, room: null, me: null, host: null, players: [], seats: {}, playing: false, client: false, status: null, s: null, chat: [], unread: 0 });
    mp.sel.clear();
    const u = new URL(location.href); u.searchParams.delete('room'); history.replaceState(null, '', u);
    if (document.fullscreenElement) document.exitFullscreen?.();
    renderAll();
  }
  let knownIds = new Set();
  function onMessage(m) {
    switch (m.t) {
      case 'welcome': mp.me = m.id; mp.host = m.host; if (avatar) { mp.avatars[mp.me] = avatar; send({ t: 'avatar', data: avatar }); } break;
      case 'roster': {
        const wasHost = isHost();
        mp.players = m.players; mp.host = m.host;
        const ids = new Set(m.players.map(p => p.id));
        if ([...ids].some(id => !knownIds.has(id)) && avatar) send({ t: 'avatar', data: avatar });   // newcomers get our picture
        for (const id of knownIds) if (!ids.has(id)) sysChat(`${esc(mp.avatarsName?.[id] || 'A player')} left.`);
        mp.avatarsName = Object.fromEntries(m.players.map(p => [p.id, p.name]));
        knownIds = ids;
        if (!wasHost && isHost() && mp.playing) { mp.playing = false; mp.client = false; sysChat('The host left. You are the host now: start a new game.'); }
        if (isHost()) send({ t: 'cfg', cfg: mp.cfg });
        break;
      }
      case 'avatar': mp.avatars[m.from] = m.data; break;
      case 'cfg': mp.cfg = m.cfg; break;
      case 'chat': addChat(m); break;
      case 'start': mp.seats = m.seats; mp.playing = true; mp.client = true; mp.s = applySnapshot(null, m.snap); mp.bg = null; mp.sel.clear(); sysChat(`Game started: ${MODES[m.snap.mode]}.`); break;
      case 'state': if (mp.client && mp.s) { const fresh = !!m.snap.terrain && (m.snap.W !== mp.s.W); mp.s = applySnapshot(m.snap.terrain ? mp.s : mp.s, m.snap); if (fresh) mp.bg = null; renderHud(); } break;
      case 'cmd': if (isHost() && mp.playing) hostCommand(mp.seats[m.from], m); break;
      case 'duelstart': { const side = m.sides?.[mp.me]; if (side === 0 || side === 1) beginDuel(side, m); break; }
      case 'phase': app.duelPhase?.(m.k, m.cmds); break;
    }
    if (m.t !== 'state' && m.t !== 'chat') renderAll();
  }

  // ---- chat and notifications
  function addChat(m) {
    mp.chat.push({ who: m.name, from: m.from, text: m.text, sticker: m.sticker, gif: m.gif, at: m.at || Date.now() });
    if (mp.chat.length > 150) mp.chat.shift();
    const seen = mp.chatOpen && app.view === 'friends' && !document.hidden;
    if (m.from !== mp.me && !seen) {
      mp.unread++;
      toast(m.from, `${m.text ? esc(m.text).slice(0, 90) : m.sticker ? 'sent a sticker' : 'sent a GIF'}`);
    }
    renderChat(); renderBadge();
  }
  function sysChat(text) { mp.chat.push({ sys: true, text }); renderChat(); }
  function toast(from, html) {
    const t = document.createElement('button');
    t.className = 'glass fr-toast';
    const av = mp.avatars[from];
    t.innerHTML = `${av ? `<img src="${av}" alt="">` : '<span class="fr-toast-ic">💬</span>'}<span><b>${esc(playerName(from))}</b><br><span class="small">${html}</span></span>`;
    t.addEventListener('click', () => { location.hash = 'friends'; openChat(true); t.remove(); });
    toasts.appendChild(t);
    setTimeout(() => t.classList.add('out'), 5000); setTimeout(() => t.remove(), 5600);
    while (toasts.children.length > 3) toasts.firstChild.remove();
  }
  function renderBadge() {
    const b = $('#fr-badge', root); b.hidden = !mp.unread; b.textContent = mp.unread > 9 ? '9+' : mp.unread;
    document.title = (mp.unread ? `(${mp.unread}) ` : '') + document.title.replace(/^\(\d+\+?\) /, '');
  }
  function openChat(on = !mp.chatOpen) {
    mp.chatOpen = on; $('#fr-chat', root).hidden = !on;
    if (on) { mp.unread = 0; renderBadge(); renderChat(); setTimeout(() => $('#fr-msg', root).focus(), 30); }
    else $('#fr-pop', root).hidden = true;
  }
  function renderChat() {
    const log = $('#fr-log', root); if (!log) return;
    $('#fr-chat-room', root).textContent = mp.room ? `room ${mp.room}` : '';
    log.innerHTML = mp.chat.map(c => {
      if (c.sys) return `<div class="fr-msg sys">${c.text}</div>`;
      const av = mp.avatars[c.from], mine = c.from === mp.me;
      const body = c.sticker && STICKERS[c.sticker] ? `<span class="fr-sticker">${STICKERS[c.sticker]}</span>` : c.gif ? `<img class="fr-gif" src="${esc(c.gif)}" alt="GIF" loading="lazy">` : esc(c.text);
      return `<div class="fr-msg${mine ? ' mine' : ''}">${av ? `<img class="fr-av" src="${av}" alt="">` : `<span class="fr-av fr-av-dot">${esc((c.who || '?')[0])}</span>`}<div><b>${esc(c.who || '')}</b><div>${body}</div></div></div>`;
    }).join('');
    log.scrollTop = log.scrollHeight;
  }
  function say(extra = null) {
    const i = $('#fr-msg', root), text = i.value.trim();
    if (!extra && !text) return;
    send(extra || { t: 'chat', text }); if (!extra) i.value = '';
    $('#fr-pop', root).hidden = true; i.focus();
  }
  async function showPop(kind) {
    const pop = $('#fr-pop', root);
    if (!pop.hidden && pop.dataset.kind === kind) { pop.hidden = true; return; }
    pop.dataset.kind = kind; pop.hidden = false;
    if (kind === 'emoji') pop.innerHTML = `<div class="fr-emoji">${EMOJI.map(e => `<button class="btn icon small" data-emoji="${e}">${e}</button>`).join('')}</div>`;
    if (kind === 'sticker') pop.innerHTML = `<div class="fr-stickers">${STICKER_NAMES.map(n => `<button class="fr-st" data-sticker="${n}" title="${n}">${STICKERS[n]}</button>`).join('')}</div>`;
    if (kind === 'gif') { pop.innerHTML = `<input class="input" id="fr-gif-q" placeholder="Search GIPHY…"><div class="fr-gifs" id="fr-gifs"><p class="tiny dim">Loading…</p></div><div class="tiny dim">Powered by GIPHY</div>`; gifSearch(''); setTimeout(() => $('#fr-gif-q', root)?.focus(), 30); }
  }
  let gifT = null;
  async function gifSearch(q) {
    const box = $('#fr-gifs', root); if (!box) return;
    try {
      const r = await fetch(`${COLLECTOR}/v1/gif?q=${encodeURIComponent(q)}`);
      if (r.status === 503) { box.innerHTML = '<p class="tiny dim">GIFs need a GIPHY key on the server (the site owner adds it once). Emoji and stickers work now.</p>'; return; }
      const j = await r.json();
      box.innerHTML = (j.gifs || []).map(g => `<button class="fr-gif-pick" data-gif="${esc(g.url)}"><img src="${esc(g.preview)}" alt="${esc(g.title || 'GIF')}" loading="lazy"></button>`).join('') || '<p class="tiny dim">Nothing found.</p>';
    } catch { box.innerHTML = '<p class="tiny dim">GIF search is not reachable right now.</p>'; }
  }

  // ---- avatar picture: cut to a circle, 96 px, kept in this browser and sent to the room (never stored on the server)
  function pickAvatar() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => {
      const file = inp.files[0]; if (!file) return;
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = c.height = 96;
        const g = c.getContext('2d'), side = Math.min(img.width, img.height);
        g.beginPath(); g.arc(48, 48, 48, 0, 7); g.clip();
        g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 96, 96);
        let data = c.toDataURL('image/webp', 0.82); if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/png');
        avatar = data; store(AVATAR_KEY, data); URL.revokeObjectURL(img.src);
        if (mp.me) { mp.avatars[mp.me] = data; send({ t: 'avatar', data }); }
        renderAll(); renderJoin();
      };
      img.src = URL.createObjectURL(file);
    };
    inp.click();
  }
  const avatarHtml = (src, letter = '?', cls = '') => src ? `<img class="fr-av ${cls}" src="${src}" alt="">` : `<span class="fr-av fr-av-dot ${cls}">${esc(letter[0] || '?')}</span>`;

  // ---- duel: the assignment's game, 1 against 1, turn by turn, in the Playground (lockstep: see playground.js)
  function startDuel() {
    const other = mp.players.find(p => p.id !== mp.me); if (!other) return;
    let seed; do { seed = 1 + Math.floor(Math.random() * 99999); } while ((seed >= 10001 && seed <= 10040) || (seed >= 20001 && seed <= 20100));   // never a validation or test seed
    const m = { t: 'duelstart', seed, dynamic: true, turnLimit: 200, sides: { [mp.me]: 0, [other.id]: 1 }, names: [playerName(mp.me), playerName(other.id)] };
    send(m); beginDuel(0, m);
  }
  function beginDuel(side, m) {
    mp.playing = false; mp.duel = true;
    sysChat(`Duel started: ${esc(m.names[0])} (Blue) against ${esc(m.names[1])} (Red), in the Playground.`);
    location.hash = 'playground';
    setTimeout(() => app.startDuel?.({ side, seed: m.seed, dynamic: m.dynamic, turnLimit: m.turnLimit, names: m.names, send }), 50);
  }

  // ---- the game (host)
  function startGame() {
    if (mp.cfg.game === 'duel') { startDuel(); return; }
    const humans = mp.players.slice(0, 6);
    let ids = humans.map(p => p.id);
    if (mp.cfg.mode === 'onevsall' && mp.cfg.one && ids.includes(mp.cfg.one)) ids = [mp.cfg.one, ...ids.filter(id => id !== mp.cfg.one)];
    const n = Math.min(6, Math.max(2, ids.length + (+mp.cfg.bots || 0)));
    const seats = {}, brains = [], names = [];
    ids.forEach((id, i) => { seats[id] = i; brains[i] = humanBrain(id); names[i] = playerName(id); });
    mp.s = createSandbox({ factions: n, mode: mp.cfg.mode, seed: 1 + Math.floor(Math.random() * 99999), brains, names, balanced: true });
    mp.seats = seats; mp.playing = true; mp.client = false; mp.bg = null; mp.sel.clear(); mp.acc = 0;
    send({ t: 'start', seats, snap: snapshot(mp.s, true) });
    mp.lastSent = mp.lastFull = performance.now();
    sysChat(`Game started: ${MODES[mp.cfg.mode]}, ${n} kingdoms.`);
    renderAll();
  }
  function hostCommand(seat, m) {
    const f = mp.s?.factions?.[seat]; if (!f?.brain?.human) return;
    if (Array.isArray(m.units) && m.order) orderUnits(mp.s, seat, m.units.slice(0, 60), m.order);
    else if (typeof m.auto === 'boolean') f.brain.auto = m.auto;
    else if (ALL_KEYS.some(o => o[0] === m.a) && f.brain.queue.length < 6) f.brain.queue.push({ a: m.a, target: Number.isInteger(m.target) && m.target >= 0 ? m.target : null });
  }
  const command = m => { if (isHost()) hostCommand(mySeat(), m); else send({ t: 'cmd', ...m }); };
  // the host steps the game on a timer, so it keeps going while the host looks at another tab of the site
  setInterval(() => {
    if (!isHost() || !mp.playing || !mp.s || mp.s.result) return;
    const now = performance.now(), dt = Math.min(500, now - (mp.last || now)); mp.last = now;
    mp.acc += (dt * TICKS_PER_S) / 1000;
    let n = 0;
    while (mp.acc >= 1 && n < 30) { step(mp.s); mp.acc -= 1; n++; if (mp.s.result) break; }
    if (n) renderHud();
    if (mp.s.result || now - mp.lastSent >= 250) {
      const full = now - mp.lastFull > 5000;
      send({ t: 'state', snap: snapshot(mp.s, full) });
      mp.lastSent = now; if (full) mp.lastFull = now;
      if (mp.s.result) renderAll();
    }
  }, 50);

  // ---- drawing
  let view = { c: 1, ox: 0, oy: 0 };
  function size() {
    const s = mp.s, full = document.fullscreenElement === stage, dpr = devicePixelRatio || 1;
    const w = stage.clientWidth, h = full ? innerHeight : Math.max(320, Math.min(innerHeight * 0.74, (w * (s?.H || 30)) / (s?.W || 44)));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; mp.bg = null; }
    if (!s) return view;
    const c = Math.max(4, Math.floor(Math.min(canvas.width / s.W, canvas.height / s.H)));
    view = { c, ox: Math.floor((canvas.width - c * s.W) / 2), oy: Math.floor((canvas.height - c * s.H) / 2) };
    return view;
  }
  const avatarsByFaction = () => Object.fromEntries(Object.entries(mp.seats).map(([id, seat]) => [seat, mp.avatars[id]]).filter(([, v]) => v));
  function frame(now) {
    requestAnimationFrame(frame);
    if (!root.offsetParent && document.fullscreenElement !== stage) return;
    const s = mp.s;
    if (!s) { size(); ctx.fillStyle = '#0d0f18'; ctx.fillRect(0, 0, canvas.width, canvas.height); return; }
    for (const id of mp.sel) if (!s.entities.some(e => e.id === id)) mp.sel.delete(id);
    const fog = mp.cfg.fog && mySeat() != null && s.factions[mySeat()]?.alive && !s.result ? visibility(s, mySeat()) : null;   // fallen players see everything
    if (mp.use3d && mp.g3) { mp.g3.update(s, { selected: mp.sel, avatars: avatarsByFaction(), fog }); return; }
    const { c, ox, oy } = size();
    ctx.fillStyle = '#0d0f18'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!mp.bg) mp.bg = background(s, c, c * s.W, c * s.H);
    ctx.save(); ctx.translate(ox, oy);
    const av = {}; for (const [seat, src] of Object.entries(avatarsByFaction())) av[seat] = imgOf(src);
    drawSandbox(ctx, s, c, now, { bg: mp.bg, selected: mp.sel, avatars: av, fog });
    for (let i = marks.length - 1; i >= 0; i--) {           // where the last orders went
      const m = marks[i], age = (now - m.t) / 600; if (age > 1) { marks.splice(i, 1); continue; }
      ctx.strokeStyle = m.color; ctx.globalAlpha = 1 - age; ctx.lineWidth = Math.max(2, c * 0.1);
      ctx.beginPath(); ctx.arc(m.x * c + c / 2, m.y * c + c / 2, c * (0.3 + age * 0.6), 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
    }
    ctx.restore();
    if (drag?.moved) {
      ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.lineWidth = 1.5;
      const dpr = devicePixelRatio || 1, x = Math.min(drag.x0, drag.x) * dpr, y = Math.min(drag.y0, drag.y) * dpr, w = Math.abs(drag.x - drag.x0) * dpr, h = Math.abs(drag.y - drag.y0) * dpr;
      ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
    }
  }

  // ---- selecting and commanding single fighters
  const foeOf = (s, e) => { const me = mySeat(); if (e.owner === me) return false; if (e.owner < 0) return true; return s.mode === 'ffa' || s.factions[e.owner]?.team !== s.factions[me]?.team; };
  const fighters = s => s.entities.filter(e => e.owner === mySeat() && isFighter(e));
  function pickCell(x, y, ev, button = 0) {
    const s = mp.s; if (!s || !mp.playing || mySeat() == null) return;
    const at = s.entities.filter(e => (e.kind === 'base' ? Math.abs(e.x - x) <= 1 && Math.abs(e.y - y) <= 1 : e.x === x && e.y === y));
    const mine = at.find(e => e.owner === mySeat() && isFighter(e));
    if (mine && button === 0) {
      if (ev.shiftKey || ev.ctrlKey) mp.sel.has(mine.id) ? mp.sel.delete(mine.id) : mp.sel.add(mine.id);
      else { mp.sel.clear(); mp.sel.add(mine.id); }
      renderBar(); return;
    }
    if (!mp.sel.size) { if (button === 0 && at.some(e => e.kind === 'base' && e.owner === mySeat())) { for (const e of fighters(s)) mp.sel.add(e.id); renderBar(); } return; }
    let foe = at.find(e => foeOf(s, e));
    if (!foe) foe = s.entities.find(e => foeOf(s, e) && Math.abs(e.x - x) <= 1 && Math.abs(e.y - y) <= 1 && e.kind !== 'worker');
    const units = [...mp.sel];
    if (foe) { command({ units, order: { type: 'attack', id: foe.id } }); flash(x, y, '#ff5a4f'); }
    else { command({ units, order: { type: 'move', x, y } }); flash(x, y, '#ffffff'); }
  }
  const marks = [];
  function flash(x, y, color) { marks.push({ x, y, color, t: performance.now() }); }
  let drag = null;
  const rel = ev => { const r = canvas.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  const toCell = (px, py) => { const dpr = devicePixelRatio || 1; return [Math.floor((px * dpr - view.ox) / view.c), Math.floor((py * dpr - view.oy) / view.c)]; };
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', ev => {
    if (!mp.s) return;
    const [x, y] = rel(ev); drag = { x0: x, y0: y, x, y, moved: false, button: ev.button };
    canvas.setPointerCapture(ev.pointerId);
  });
  canvas.addEventListener('pointermove', ev => {
    if (!drag) return; const [x, y] = rel(ev); drag.x = x; drag.y = y;
    if (Math.hypot(x - drag.x0, y - drag.y0) > 6 && drag.button === 0) drag.moved = true;
  });
  canvas.addEventListener('pointerup', ev => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.moved && mp.s && mySeat() != null) {
      const [ax, ay] = toCell(Math.min(d.x0, d.x), Math.min(d.y0, d.y)), [bx, by] = toCell(Math.max(d.x0, d.x), Math.max(d.y0, d.y));
      if (!ev.shiftKey) mp.sel.clear();
      for (const e of fighters(mp.s)) if (e.x >= ax && e.x <= bx && e.y >= ay && e.y <= by) mp.sel.add(e.id);
      renderBar(); return;
    }
    const [cx, cy] = toCell(d.x, d.y);
    pickCell(cx, cy, ev, d.button === 2 ? 2 : 0);
  });

  async function toggle3D() {
    mp.use3d = !mp.use3d;
    const b = $('#fr-3d', root); b.textContent = mp.use3d ? '2D' : '3D';
    if (mp.use3d && !mp.g3) {
      b.disabled = true;
      try { mp.g3 = await (await import('./sandbox-3d.js')).createSandbox3D(stage, { onPick: (x, y, ev, button) => pickCell(x, y, ev, button === 2 ? 2 : 0) }); stage.insertBefore(mp.g3 && stage.querySelector('.sb-gl'), canvas); }
      catch (err) { console.error(err); mp.use3d = false; b.textContent = '3D'; }
      b.disabled = false;
    }
    canvas.style.display = mp.use3d ? 'none' : '';
    mp.g3?.show(mp.use3d);
    $('#fr-top', root).hidden = !mp.use3d;
  }

  // ---- coach: what a trained model would do now for my kingdom
  function coach() {
    const s = mp.s, seat = mySeat(); if (!s || seat == null) return;
    const pol = Object.values(POLICIES).find(p => p.trained && p.json);
    if (!pol) { toastText('No trained model is loaded yet.'); return; }
    const net = MLP.fromJSON(pol.json), brain = modelBrain(pol.name, f => net.predict(Float32Array.from(f)));
    const a = brain.decide(s, { ...s.factions[seat] }, COSTS);
    toastText(`Coach (${esc(pol.name)}): ${COACH_TEXT[a] || 'wait'}.`);
  }
  function toastText(html) {
    const t = document.createElement('div'); t.className = 'glass fr-toast'; t.innerHTML = `<span class="fr-toast-ic">🧠</span><span class="small">${html}</span>`;
    toasts.appendChild(t); setTimeout(() => t.classList.add('out'), 5000); setTimeout(() => t.remove(), 5600);
  }

  // ---- views
  function renderAll() { stage.classList.toggle('playing', !!(mp.room && mp.s && (mp.playing || mp.s.result))); renderOverlay(); renderHud(); renderBar(); renderChat(); renderBadge(); $('#fr-chat-fab', root).hidden = !mp.room; if (!mp.room) openChat(false); }
  function renderOverlay() {
    const o = $('#fr-overlay', root);
    if (!mp.room) {
      o.hidden = false;
      o.innerHTML = `<div class="glass fr-card stack">
        <h2 style="margin:0">${icon('users')} Play with friends</h2>
        <div class="row" style="gap:12px;align-items:center">
          <button class="fr-av-pick" id="fr-av" data-tip="Your kingdom's picture: shown over your castle and in the chat">${avatarHtml(avatar, name || '?', 'big')}<span class="tiny">${avatar ? 'change' : 'picture'}</span></button>
          <input class="input" id="fr-name" maxlength="20" placeholder="Your name" value="${esc(name)}" style="flex:1">
        </div>
        <button class="btn primary big" id="fr-create">${icon('plus')}Create a room</button>
        <div class="row" style="gap:8px"><input class="input" id="fr-code" maxlength="8" placeholder="Room code" style="flex:1;text-transform:uppercase"><button class="btn" id="fr-joincode">Join</button></div>
        <p class="tiny dim" style="margin:0">Up to 8 players. Your name and picture are passed to the others in the room only; nothing is stored on the server.</p></div>`;
      return;
    }
    if (mp.playing && mp.s && !mp.s.result) { o.hidden = true; o.innerHTML = ''; return; }
    o.hidden = false;
    const st = mp.status === 'in' ? '' : mp.status === 'connecting' ? '<p class="small">Connecting…</p>' : '<p class="small" style="color:var(--bad)">Disconnected. <button class="btn small" id="fr-retry">Reconnect</button></p>';
    const res = mp.s?.result ? `<div class="fr-result" style="color:${mp.s.result.color || 'var(--gold)'}">${esc(mp.s.result.text)}</div>` : '';
    const players = mp.players.map(p => `<li>${avatarHtml(mp.avatars[p.id], p.name)}<b>${esc(p.name)}</b>${p.id === mp.host ? ' 👑' : ''}${p.id === mp.me ? ' <span class="dim">(you)</span>' : ''}</li>`).join('');
    const duel = mp.cfg.game === 'duel', two = mp.players.length === 2;
    const gamePick = `<div class="fr-game">${[['kingdoms', '⚔️ Kingdoms', '2-6 kingdoms, real time, bots fill empty places'], ['duel', '♟️ Duel 1 on 1', "the assignment's game, turn by turn, 3 orders a phase"]].map(([k, t, d]) => `<button class="fr-game-btn${mp.cfg.game === k ? ' on' : ''}" data-game="${k}" ${isHost() ? '' : 'disabled'}><b>${t}</b><span class="tiny">${d}</span></button>`).join('')}</div>`;
    const hostCtl = isHost() && duel ? `${two ? '' : '<p class="small" style="margin:0;color:var(--gold)">A duel needs exactly 2 players in the room.</p>'}
      <button class="btn primary big" id="fr-start"${two ? '' : ' disabled'}>${icon('play')}Start the duel</button>`
      : isHost() ? `<div class="row" style="gap:8px;flex-wrap:wrap;justify-content:center">
        <label class="small">Mode <select class="input" id="fr-mode">${Object.entries(MODES).map(([k, v]) => `<option value="${k}"${mp.cfg.mode === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        ${mp.cfg.mode === 'onevsall' ? `<label class="small">The one <select class="input" id="fr-one">${mp.players.map(p => `<option value="${p.id}"${mp.cfg.one === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}
        <label class="small">Bot kingdoms <select class="input" id="fr-bots">${[0, 1, 2, 3, 4].map(b => `<option${+mp.cfg.bots === b ? ' selected' : ''}>${b}</option>`).join('')}</select></label>
        <label class="toggle tiny" data-tip="Fog of war: you see only around your own units, castles and towers (your team mates' too)"><input type="checkbox" id="fr-fog"${mp.cfg.fog ? ' checked' : ''}>Fog of war</label></div>
      <button class="btn primary big" id="fr-start">${icon('play')}${mp.s?.result ? 'Play again' : 'Start the game'}</button>`
      : `<p class="small dim" style="margin:0">${duel ? 'Duel 1 on 1 (the assignment\'s game)' : `${MODES[mp.cfg.mode]} · ${mp.cfg.bots} bot kingdoms${mp.cfg.fog ? ' · fog of war' : ''}`} · waiting for ${esc(playerName(mp.host))} to start…</p>`;
    o.innerHTML = `<div class="glass fr-card stack">${res}
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Room <span class="mono">${mp.room}</span></h2><button class="btn small" id="fr-leave">Leave</button></div>${st}
      <div class="row" style="gap:6px"><input class="input mono tiny" readonly value="${esc(link())}" style="flex:1"><button class="btn small" id="fr-copy">Copy link</button>${navigator.share ? '<button class="btn small" id="fr-share">Share</button>' : ''}</div>
      <ul class="fr-players">${players}</ul>${gamePick}${hostCtl}
      <p class="tiny dim" style="margin:0">In the game: click a fighter (or drag a box) to select, click the map to move or an enemy to attack; the buttons below command the whole kingdom.</p></div>`;
  }
  function renderHud() {
    const hud = $('#fr-hud', root), s = mp.s;
    if (!s || !mp.playing) { hud.innerHTML = ''; return; }
    const me = mySeat(), hidden = f => mp.cfg.fog && me != null && s.factions[me]?.alive && !s.result && f.id !== me && (s.mode === 'ffa' || f.team !== s.factions[me]?.team);
    const rows = summary(s), seatOf = Object.fromEntries(Object.entries(mp.seats).map(([id, seat]) => [seat, id]));
    hud.innerHTML = rows.map(f => {
      const pid = seatOf[f.id], av = pid ? mp.avatars[pid] : null;
      return `<div class="fr-chip${f.id === mySeat() ? ' me' : ''}${f.alive ? '' : ' out'}" style="--c:${f.color}">${av ? `<img src="${av}" alt="">` : `<span class="fr-dot"></span>`}
        <span><b>${esc(pid ? playerName(pid) : FACTION_NAMES[f.id])}</b>${pid ? '' : ` <span class="dim tiny">${PERSONALITIES[f.personality]?.name || 'bot'}</span>`}<br>
        <span class="tiny">${hidden(f) ? '' : `💰${f.gold} · ⚔${f.army} · `}🏰${f.alive ? Math.max(0, Math.round(f.baseHp / 6)) + '%' : 'fallen'}</span></span></div>`;
    }).join('') + (s.horde ? `<div class="fr-chip" style="--c:#e06666"><span class="fr-dot"></span><span><b>Horde</b><br><span class="tiny">wave ${s.wave}</span></span></div>` : '');
    if (mp.playing && mySeat() != null) {
      const g = $('#fr-gold', root); if (g) g.textContent = s.factions[mySeat()]?.gold ?? '';
      if (JSON.stringify(s.factions[mySeat()]?.tech || {}) !== mp.techKey) renderBar();     // a tech step was bought: refresh the buttons
    }
  }
  function renderBar() {
    const bar = $('#fr-bar', root), seat = mySeat(), s = mp.s;
    bar.hidden = !(mp.playing && s && seat != null && !s.result);
    if (bar.hidden) return;
    const enemies = s.factions.filter(f => f.id !== seat && f.alive && (s.mode === 'ffa' || f.team !== s.factions[seat]?.team));
    const cur = $('#fr-target', root)?.value ?? '-1', tech = s.factions[seat]?.tech || {};
    mp.techKey = JSON.stringify(tech);
    bar.innerHTML = `<span class="fr-me" style="--c:${FACTION_COLORS[seat]}">${avatarHtml(avatar, name)}<span><b>${esc(name || 'You')}</b><br><span class="tiny">💰 <span id="fr-gold">${s.factions[seat]?.gold ?? ''}</span></span></span></span>
      ${ORDERS.map(([a, label, ic, k, tip, need]) => `<button class="btn small" data-order="${a}" data-tip="${tip} (key ${k})"${need && !tech[need] ? ' disabled' : ''}>${icon(ic)}<span class="hide-xs">${label}</span><span class="kbd">${k}</span></button>`).join('')}
      <span class="fr-tech">${TECHS.map(([a, label, ic, k, tip, key, max]) => { const lvl = tech[key] || 0; return `<button class="btn small${lvl ? ' active' : ''}" data-order="${a}" data-tip="${tip} (key ${k})"${lvl >= max ? ' disabled' : ''}>${icon(ic)}<span class="hide-xs">${label}${max > 1 && lvl ? ` ${lvl}` : lvl ? ' ✓' : ''}</span><span class="kbd">${k}</span></button>`; }).join('')}</span>
      <select class="input small" id="fr-target" data-tip="Which castle Attack goes for"><option value="-1">nearest</option>${enemies.map(f => `<option value="${f.id}"${String(f.id) === cur ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
      <label class="toggle tiny" data-tip="Keep ${AUTO_WORKERS} Workers by yourself"><input type="checkbox" id="fr-auto"${mp.auto === false ? '' : ' checked'}>auto workers</label>
      <button class="btn small" id="fr-coach" data-tip="What would the trained model do now for your kingdom?">${icon('brain')}<span class="hide-xs">Coach</span></button>
      <span class="tiny dim fr-sel">${mp.sel.size ? `${mp.sel.size} selected: click the map to move, an enemy to attack · Esc clears` : 'Click a fighter or drag a box to select · A: all fighters'}</span>`;
  }
  function renderJoin() {
    const d = $('#fr-join', root); if (!d.open) return;
    d.innerHTML = `<form method="dialog" class="stack" id="fr-join-form">
      <h3 style="margin:0">${icon('users')} Join room <span class="mono">${esc(d.dataset.room)}</span></h3>
      <div class="row" style="gap:12px;align-items:center">
        <button type="button" class="fr-av-pick" id="fr-av2">${avatarHtml(avatar, name || '?', 'big')}<span class="tiny">${avatar ? 'change' : 'picture'}</span></button>
        <input class="input" id="fr-name2" maxlength="20" placeholder="Your name" value="${esc(name)}" required style="flex:1">
      </div>
      <button class="btn primary big" value="join">Join the game</button></form>`;
    setTimeout(() => { const i = $('#fr-name2', root); i.focus(); i.select(); }, 30);
  }

  // ---- events
  root.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const id = b.id;
    if (id === 'fr-av' || id === 'fr-av2') { if (id === 'fr-av') name = ($('#fr-name', root)?.value || name).trim().slice(0, 20); pickAvatar(); }
    if (id === 'fr-create' || id === 'fr-joincode') {
      name = ($('#fr-name', root).value || '').trim().slice(0, 20); if (!name) { $('#fr-name', root).focus(); return; }
      store(NAME_KEY, name);
      const c = id === 'fr-create' ? code() : ($('#fr-code', root).value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (c.length >= 4) connect(c);
    }
    if (id === 'fr-leave') leave();
    if (id === 'fr-retry') connect(mp.room);
    if (id === 'fr-copy') navigator.clipboard?.writeText(link()).then(() => { b.textContent = 'Copied ✓'; });
    if (id === 'fr-share') navigator.share?.({ title: 'Join my game', text: 'Join my kingdom battle', url: link() }).catch(() => {});
    if (id === 'fr-start') startGame();
    if (id === 'fr-3d') toggle3D();
    if (id === 'fr-top' && mp.g3) b.classList.toggle('active', mp.g3.top());
    if (id === 'fr-fs') { if (document.fullscreenElement) document.exitFullscreen?.(); else stage.requestFullscreen?.(); }
    if (id === 'fr-chat-fab') openChat();
    if (id === 'fr-chat-x') openChat(false);
    if (id === 'fr-say') say();
    if (id === 'fr-coach') coach();
    if (b.dataset.pop) showPop(b.dataset.pop);
    if (b.dataset.emoji) { const i = $('#fr-msg', root); i.value += b.dataset.emoji; i.focus(); }
    if (b.dataset.sticker) say({ t: 'chat', sticker: b.dataset.sticker });
    if (b.dataset.gif) say({ t: 'chat', gif: b.dataset.gif });
    if (b.dataset.game && isHost()) { mp.cfg.game = b.dataset.game; send({ t: 'cfg', cfg: mp.cfg }); renderOverlay(); }
    if (b.dataset.order) command({ a: +b.dataset.order, target: +b.dataset.order === 7 ? +($('#fr-target', root)?.value ?? -1) : null });
  });
  root.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'fr-auto') { mp.auto = t.checked; command({ auto: t.checked }); }
    if (!isHost()) return;
    if (t.id === 'fr-mode') mp.cfg.mode = t.value;
    if (t.id === 'fr-bots') mp.cfg.bots = +t.value;
    if (t.id === 'fr-one') mp.cfg.one = t.value;
    if (t.id === 'fr-fog') mp.cfg.fog = t.checked;
    if (['fr-mode', 'fr-bots', 'fr-one', 'fr-fog'].includes(t.id)) { send({ t: 'cfg', cfg: mp.cfg }); renderOverlay(); }
  });
  root.addEventListener('input', e => { if (e.target.id === 'fr-gif-q') { clearTimeout(gifT); gifT = setTimeout(() => gifSearch(e.target.value.trim()), 350); } });
  root.addEventListener('keydown', e => { if (e.target.id === 'fr-msg' && e.key === 'Enter') { e.preventDefault(); say(); } if (e.target.id === 'fr-msg' && e.key === 'Escape') openChat(false); });
  addEventListener('keydown', e => {
    if (app.view !== 'friends' || /input|select|textarea/i.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
    if (e.key === 'Enter' && mp.room) { e.preventDefault(); openChat(true); return; }
    if (!mp.playing || !mp.s || mySeat() == null) return;
    const o = ALL_KEYS.find(x => x[3] === e.key);
    if (o) { e.preventDefault(); command({ a: o[0], target: o[0] === 7 ? +($('#fr-target', root)?.value ?? -1) : null }); }
    else if (e.key === 'a' || e.key === 'A') { if (mp.use3d && document.activeElement?.classList.contains('sb-gl')) return; mp.sel.clear(); for (const u of fighters(mp.s)) mp.sel.add(u.id); renderBar(); }
    else if (e.key === 'Escape') { mp.sel.clear(); renderBar(); }
  });
  const joinDlg = $('#fr-join', root);
  joinDlg.addEventListener('close', () => {
    if (joinDlg.returnValue !== 'join') return;
    name = ($('#fr-name2', root)?.value || '').trim().slice(0, 20) || 'Player'; store(NAME_KEY, name);
    connect(joinDlg.dataset.room);
  });
  document.addEventListener('fullscreenchange', () => { mp.bg = null; stage.classList.toggle('fs', document.fullscreenElement === stage); });
  addEventListener('resize', () => { mp.bg = null; });

  // a link with ?room= opens the join window at once: a name (and a picture, if wanted), then straight into the room
  const fromUrl = new URLSearchParams(location.search).get('room');
  if (fromUrl && /^[A-Z0-9]{4,8}$/i.test(fromUrl)) { joinDlg.dataset.room = fromUrl.toUpperCase(); joinDlg.showModal(); renderJoin(); }
  renderAll();
  requestAnimationFrame(frame);
  return { onShow() { if (mp.chatOpen) { mp.unread = 0; renderBadge(); } mp.bg = null; } };
}
