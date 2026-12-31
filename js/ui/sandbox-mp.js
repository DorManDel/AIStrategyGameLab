// Play the Sandbox with friends (outside the SRS). A room on the project's server (collector/src/room.js, a
// Cloudflare Durable Object) relays WebSocket messages. The host's browser runs the simulation and sends the state
// four times a second; every player commands one army with the same orders the models use (train a worker or a
// fighter, build a tower, attack an army, defend, retreat). Empty armies are bots. Chat goes to everyone.

import { $, icon, esc } from './dom.js';
import { COLLECTOR } from '../core/collect.js';
import { snapshot, applySnapshot, FACTION_NAMES, FACTION_COLORS } from '../sandbox/sim.js';

const WS = COLLECTOR.replace(/^http/, 'ws');
const NAME_KEY = 'asgl.mp.name.v1';
const ORDERS = [[1, 'Worker', 'worker', '1'], [2, 'Fighter', 'soldier', '2'], [4, 'Tower', 'tower', '3'], [7, 'Attack', 'sword', '4'], [8, 'Come home', 'shield', '5']];
const AUTO_WORKERS = 6;
const code = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');

/** A commander that plays the orders a person sends (one every decision, 3 ticks). With "auto workers" on, it
 *  keeps AUTO_WORKERS workers by itself when no order is waiting, so the player can think about the fight. */
function humanBrain(owner) {
  return { name: 'player', human: true, owner, queue: [], auto: true, decide(s, f, costs) {
    const c = this.queue.shift();
    if (c) { if (c.target != null) f.target = c.target; return c.a; }
    if (this.auto && f.gold >= costs.worker && s.entities.filter(e => e.owner === f.id && e.kind === 'worker').length < AUTO_WORKERS) return 1;
    return 0;
  } };
}

export function initMultiplayer(box, api) {
  const mp = { ws: null, room: null, me: null, host: null, players: [], seats: {}, chat: [], cfg: { mode: 'ffa', bots: 2, one: null }, lastSent: 0, lastFull: 0, playing: false };
  api.st.mp = mp;
  const isHost = () => mp.me && mp.me === mp.host;
  const mySeat = () => mp.seats[mp.me];
  const send = m => { if (mp.ws?.readyState === 1) mp.ws.send(JSON.stringify(m)); };
  let name = ''; try { name = localStorage.getItem(NAME_KEY) || ''; } catch { /* storage unavailable */ }

  function connect(roomCode) {
    mp.room = roomCode.toUpperCase();
    const ws = new WebSocket(`${WS}/v1/room/${mp.room}`);
    mp.ws = ws; mp.status = 'connecting';
    ws.onopen = () => { mp.status = 'in'; send({ t: 'hello', name: name || 'Player' }); render(); };
    ws.onclose = () => { if (mp.ws === ws) { mp.status = 'closed'; mp.playing = false; mp.client = false; render(); } };
    ws.onerror = () => { mp.status = 'error'; render(); };
    ws.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch { return; } onMessage(m); };
    const u = new URL(location.href); u.searchParams.set('room', mp.room); history.replaceState(null, '', u);
    render();
  }
  function leave() {
    try { mp.ws?.close(); } catch { /* closed */ }
    Object.assign(mp, { ws: null, room: null, me: null, host: null, players: [], seats: {}, playing: false, client: false, status: null });
    const u = new URL(location.href); u.searchParams.delete('room'); history.replaceState(null, '', u);
    api.start(); render();
  }

  function onMessage(m) {
    switch (m.t) {
      case 'welcome': mp.me = m.id; mp.host = m.host; break;
      case 'roster': {
        const wasHost = isHost();
        mp.players = m.players; mp.host = m.host;
        if (!wasHost && isHost() && mp.playing) { mp.playing = false; mp.client = false; addChat(null, 'The host left. You are the host now: start a new game.'); }
        if (isHost()) send({ t: 'cfg', cfg: mp.cfg });
        break;
      }
      case 'cfg': mp.cfg = m.cfg; break;
      case 'chat': addChat(m.name, m.text); break;
      case 'start': mp.seats = m.seats; mp.playing = true; mp.client = true; api.st.s = applySnapshot(null, m.snap); api.st.bg = null; api.newMap?.(); addChat(null, `Game started: ${modeName(m.snap.mode)}.`); break;
      case 'state': if (mp.client) { api.st.s = applySnapshot(m.snap.terrain ? null : api.st.s, m.snap); if (m.snap.terrain) api.st.bg = null; api.panels(); } break;
      case 'cmd': if (isHost() && mp.playing) { if (typeof m.auto === 'boolean') setAuto(mp.seats[m.from], m.auto); else order(mp.seats[m.from], m.a, m.target); } break;
    }
    render();
  }
  function addChat(who, text) { mp.chat.push({ who, text, at: Date.now() }); if (mp.chat.length > 100) mp.chat.shift(); renderChat(); }
  const modeName = m => ({ ffa: 'every one for itself', teams: 'two teams', onevsall: 'all against one', coop: 'all together vs the horde' }[m] || m);

  /** Host: start a game with one army per player and the bots. */
  function startGame() {
    const humans = mp.players.slice(0, 6);
    let order_ = humans.map(p => p.id);
    if (mp.cfg.mode === 'onevsall' && mp.cfg.one && order_.includes(mp.cfg.one)) order_ = [mp.cfg.one, ...order_.filter(id => id !== mp.cfg.one)];
    const n = Math.min(6, Math.max(2, order_.length + (+mp.cfg.bots || 0)));
    const seats = {}, brains = [], names = [];
    order_.forEach((id, i) => { const p = humans.find(h => h.id === id); seats[id] = i; brains[i] = humanBrain(id); names[i] = p.name; });
    api.start({ factions: n, mode: mp.cfg.mode, brains, names });
    mp.seats = seats; mp.playing = true; mp.client = false;
    send({ t: 'start', seats, snap: snapshot(api.st.s, true) });
    mp.lastSent = mp.lastFull = performance.now();
    addChat(null, `Game started: ${modeName(mp.cfg.mode)}, ${n} armies.`);
    render();
  }
  /** Host: queue an order for an army (from this browser or from a player). */
  function order(seat, a, target) {
    const f = api.st.s?.factions?.[seat];
    if (!f?.brain?.human || !ORDERS.some(o => o[0] === a)) return;
    if (f.brain.queue.length < 6) f.brain.queue.push({ a, target: Number.isInteger(target) ? target : null });
  }
  function setAuto(seat, on) { const f = api.st.s?.factions?.[seat]; if (f?.brain?.human) f.brain.auto = on; }
  function myAuto(on) { const seat = mySeat(); if (seat == null || !mp.playing) return; if (isHost()) setAuto(seat, on); else send({ t: 'cmd', auto: on }); }
  function myOrder(a) {
    const seat = mySeat(); if (seat == null || !mp.playing) return;
    const target = a === 7 ? +($('#mp-target', box)?.value ?? -1) : null;
    const t = Number.isInteger(target) && target >= 0 ? target : null;
    if (isHost()) order(seat, a, t); else send({ t: 'cmd', a, target: t });
    const fb = $('#mp-fb', box); if (fb) { fb.textContent = `${ORDERS.find(o => o[0] === a)[1]} ✓`; clearTimeout(fb._t); fb._t = setTimeout(() => { fb.textContent = ''; }, 900); }
  }

  /** Called by the Sandbox loop after it steps (host only): send the state 4 times a second, a full copy every 5 s. */
  api.afterStep = now => {
    if (!isHost() || !mp.playing || now - mp.lastSent < 250) return;
    const full = now - mp.lastFull > 5000;
    send({ t: 'state', snap: snapshot(api.st.s, full) });
    mp.lastSent = now; if (full) mp.lastFull = now;
  };

  // ---- view
  function render() {
    if (!mp.room) {
      box.innerHTML = `<h3 style="margin-top:0">${icon('users')} Play with friends</h3>
        <p class="small" style="margin:0 0 8px">Make a room, send the link, and each friend commands an army. Every one for itself, teams, all against one, or all together against the horde. Empty armies are bots.</p>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <input class="input" id="mp-name" maxlength="20" placeholder="Your name" value="${esc(name)}" style="max-width:150px">
          <button class="btn primary" id="mp-create">${icon('plus')}Create a room</button>
          <input class="input" id="mp-code" maxlength="8" placeholder="Room code" style="max-width:110px;text-transform:uppercase">
          <button class="btn" id="mp-join">Join</button>
        </div>`;
      return;
    }
    const st = mp.status === 'in' ? '' : mp.status === 'connecting' ? ' · connecting…' : ' · <span style="color:var(--bad)">disconnected</span>';
    const link = `${location.origin}${location.pathname}?room=${mp.room}#sandbox`;
    const roster = mp.players.map(p => `<li>${p.id === mp.host ? '👑 ' : ''}<b>${esc(p.name)}</b>${p.id === mp.me ? ' (you)' : ''}${mp.seats[p.id] != null && mp.playing ? ` · <span style="color:${FACTION_COLORS[mp.seats[p.id]]}">■ ${FACTION_NAMES[mp.seats[p.id]]}</span>` : ''}</li>`).join('');
    const hostCtl = isHost() ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:6px">
        <label class="small">Mode <select class="input" id="mp-mode">${['ffa', 'teams', 'onevsall', 'coop'].map(m => `<option value="${m}"${mp.cfg.mode === m ? ' selected' : ''}>${modeName(m)}</option>`).join('')}</select></label>
        ${mp.cfg.mode === 'onevsall' ? `<label class="small">The one <select class="input" id="mp-one">${mp.players.map(p => `<option value="${p.id}"${mp.cfg.one === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}
        <label class="small">Bot armies <select class="input" id="mp-bots">${[0, 1, 2, 3, 4].map(b => `<option${+mp.cfg.bots === b ? ' selected' : ''}>${b}</option>`).join('')}</select></label>
        <button class="btn primary" id="mp-start">${icon('play')}${mp.playing ? 'Restart' : 'Start'}</button></div>`
      : `<p class="tiny dim" style="margin:6px 0 0">${mp.playing ? '' : 'Waiting for the host to start'} · ${modeName(mp.cfg.mode)}, ${mp.cfg.bots} bot armies</p>`;
    const seat = mySeat(), s = api.st.s;
    const enemies = s?.factions?.filter(f => f.id !== seat && f.alive && (f.team !== s.factions[seat]?.team || s.mode === 'ffa')) || [];
    const ctl = mp.playing && seat != null ? `<div class="mp-orders">
        <div class="small" style="margin-bottom:4px">Your army: <b style="color:${FACTION_COLORS[seat]}">■ ${FACTION_NAMES[seat]}</b>${s?.factions?.[seat] ? ` · Gold ${s.factions[seat].gold}${s.factions[seat].alive ? '' : ' · <b>fallen</b>'}` : ''} <span class="tiny" id="mp-fb" style="color:var(--good)"></span></div>
        <div class="row" style="gap:6px;flex-wrap:wrap">${ORDERS.map(([a, label, ic, k]) => `<button class="btn small" data-mp-order="${a}" data-tip="${label} (key ${k})">${icon(ic)}${label}<span class="kbd">${k}</span></button>`).join('')}
        <label class="toggle tiny" data-tip="Keep ${AUTO_WORKERS} workers by yourself, so you only decide the fight"><input type="checkbox" id="mp-auto" checked>auto workers</label>
        <label class="small">target <select class="input" id="mp-target"><option value="-1">nearest</option>${enemies.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></label></div></div>` : '';
    box.innerHTML = `<div class="card-head"><h3 style="margin:0">${icon('users')} Room <span class="mono">${mp.room}</span>${st}</h3><button class="btn small" id="mp-leave">Leave</button></div>
      <div class="row" style="gap:6px;margin:6px 0"><input class="input mono tiny" readonly value="${esc(link)}" style="flex:1"><button class="btn small" id="mp-copy">Copy link</button></div>
      <ul class="mp-roster">${roster}</ul>${hostCtl}${ctl}
      <div class="mp-chat"><div class="mp-chat-log" id="mp-log"></div>
        <div class="row" style="gap:6px"><input class="input" id="mp-msg" maxlength="300" placeholder="Message…" style="flex:1"><button class="btn small" id="mp-say">Send</button></div></div>`;
    renderChat();
  }
  function renderChat() {
    const log = $('#mp-log', box); if (!log) return;
    log.innerHTML = mp.chat.map(c => `<div>${c.who == null ? `<i class="dim">${esc(c.text)}</i>` : `<b>${esc(c.who)}:</b> ${esc(c.text)}`}</div>`).join('');
    log.scrollTop = log.scrollHeight;
  }

  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'mp-create' || b.id === 'mp-join') {
      name = ($('#mp-name', box)?.value || '').trim().slice(0, 20); try { localStorage.setItem(NAME_KEY, name); } catch { /* ignore */ }
      const c = b.id === 'mp-create' ? code() : ($('#mp-code', box).value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (c.length >= 4) connect(c);
    }
    if (b.id === 'mp-leave') leave();
    if (b.id === 'mp-copy') navigator.clipboard?.writeText(`${location.origin}${location.pathname}?room=${mp.room}#sandbox`).then(() => { b.textContent = 'Copied ✓'; });
    if (b.id === 'mp-start') startGame();
    if (b.id === 'mp-say') say();
    if (b.dataset.mpOrder) myOrder(+b.dataset.mpOrder);
  });
  box.addEventListener('change', e => {
    if (!isHost()) return;
    if (e.target.id === 'mp-mode') mp.cfg.mode = e.target.value;
    if (e.target.id === 'mp-bots') mp.cfg.bots = +e.target.value;
    if (e.target.id === 'mp-one') mp.cfg.one = e.target.value;
    if (['mp-mode', 'mp-bots', 'mp-one'].includes(e.target.id)) { send({ t: 'cfg', cfg: mp.cfg }); render(); }
  });
  box.addEventListener('change', e => { if (e.target.id === 'mp-auto') myAuto(e.target.checked); });
  function say() { const i = $('#mp-msg', box); const text = i.value.trim(); if (!text) return; send({ t: 'chat', text }); i.value = ''; i.focus(); }
  box.addEventListener('keydown', e => { if (e.target.id === 'mp-msg' && e.key === 'Enter') say(); });
  addEventListener('keydown', e => {
    if (!mp.playing || /input|select|textarea/i.test(e.target.tagName) || !box.offsetParent) return;
    const o = ORDERS.find(x => x[3] === e.key); if (o) { myOrder(o[0]); e.preventDefault(); }
  });
  // the order buttons and the army line refresh with the state, without losing the chosen target
  api.onPanels = () => {
    if (!mp.playing || mySeat() == null) return;
    const s = api.st.s, f = s?.factions?.[mySeat()], line = box.querySelector('.mp-orders .small');
    if (f && line) { const fb = $('#mp-fb', box)?.outerHTML || ''; line.innerHTML = `Your army: <b style="color:${FACTION_COLORS[mySeat()]}">■ ${FACTION_NAMES[mySeat()]}</b> · Gold ${f.gold}${f.alive ? '' : ' · <b>fallen</b>'} ${fb}`; }
  };

  const fromUrl = new URLSearchParams(location.search).get('room');
  render();
  if (fromUrl && /^[A-Z0-9]{4,8}$/i.test(fromUrl)) setTimeout(() => { if (!name) name = 'Player' + Math.floor(Math.random() * 90 + 10); connect(fromUrl); }, 300);
  return mp;
}
