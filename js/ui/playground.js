// Playground view: playable turn-based prototype (UI layer only; rules live in js/core).
//
// Layout (all screen sizes): status bar (HUD) · next-step hint · board · side panel.
// The side panel's first card (the dock: 3 order slots, build/train, End Phase) becomes a fixed
// bottom bar on phones and portrait tablets, so the board and the controls are always visible together.

import { makeConfig, ACTIONS, REASONS } from '../config.js';
import {
  createMatch, endPhase, issueCommand, entityAt, entityById, own, baseOf, isUnit, isStructure, label,
  commandsLeft, commandLimit, score, countKind, pathGrid, isFree, attackCells,
  nearestReachable, fmtCell, opponent, checkBuild, cloneState,
} from '../core/game.js';
import { T } from '../core/map.js';
import { astar, distanceField, neighbours, manhattan } from '../pathfinding/astar.js';
import { applyStrategicAction } from '../ai/actions.js';
import { sharing, setSharing, shareGame, humanName, addToTally } from '../core/collect.js';
import { createRecorder, learnFromGame, learningOn, setLearning, learnState } from '../ai/learn-from-play.js';
import { sfx, soundOn, setSound, wakeSound } from './sound.js';
import { newRecord, recordAI, recordHuman, finishRecord, replayer, encodeRecord, decodeRecord } from '../core/replay.js';
import { POLICIES } from '../policies/scripted.js';
import { loadWinProb, winProb, winProbInfo } from '../ai/winprob.js';
import { coachAdvice, ADVICE } from '../ai/coach.js';
import { loadBotRatings, rateGame, matchedOpponent, botRating, myRating } from '../core/elo.js';
import { LEVELS, scoreLevel } from './campaign.js';
import { MLP as CoachMLP } from '../ai/nn.js';
import { drawTerrain, drawEntity, drawPath, drawTag, drawStatus, highlightCells, outlineCell, drawCombat } from './board.js';
import { GROUND_CELL, drawIsoTerrain, makeCamera, turnCamera, zoomCamera, stepCamera, setCamera, rotateCamera, clampZoom, toggleTopView, resetCamera, focusCamera, layout, unproject, cellAt, drawGround, drawStanding, drawCompass } from './iso.js';
import { $, $$, icon, esc, fitCanvas, COLORS } from './dom.js';

const KIND_ICON = { worker: 'worker', soldier: 'soldier', base: 'base', barracks: 'barracks', tower: 'tower' };
const KIND_NAME = { worker: 'Worker', soldier: 'Soldier', base: 'Base', barracks: 'Barracks', tower: 'Tower' };
const REASON_TEXT = {
  NOT_ENOUGH_GOLD: 'Not enough Gold', NO_FREE_CELL: 'No free cell', NO_ROUTE: 'No route', OUT_OF_RANGE: 'Out of range',
  BUDGET_USED_UP: 'All 3 orders used', LIMIT_REACHED: 'Limit reached', NOT_YOUR_PHASE: 'Not your phase', INVALID_TARGET: 'Invalid target',
};
const TUTORIAL_KEY = 'asgl.tutorial.v2';

const TUTORIAL = [
  ['flag', 'Goal', 'You are <b class="c-blue">blue</b>, top-left. Destroy the <b class="c-red">red Base (B)</b> in the opposite corner. If nobody does it within 200 turns, the higher score wins.'],
  ['clock', 'Your phase, then theirs', 'Each turn you act first, then the opponent. In your phase you plan orders; <b>nothing moves until you press End Phase</b>. Then units walk up to 3 cells, fight, and the opponent takes its phase.'],
  ['cpu', '3 orders per phase', 'Each order costs 1 of your 3 slots: move, attack, harvest, build or train. Orders <b>keep running on later turns for free</b> — a Worker sent to Gold keeps harvesting, a unit keeps walking its route. Spend orders only on changes. A group of selected units counts as one order. Every order can be undone until End Phase.'],
  ['gold', 'Economy', 'Workers next to a <b class="c-gold">Gold node</b> earn 10 Gold per phase (max 2 per node). A pulsing ring marks an <b>idle</b> Worker — give it something to do. Train more Workers at the Base (50).'],
  ['barracks', 'Build, train, attack', 'Press <b>Barracks 150</b>, then tap a green cell: the nearest Worker walks there and builds it. When it is ready, train <b>Soldiers 80</b>. Select Soldiers (the “All Soldiers” button selects them as a group) and tap the red Base to attack. <b>Towers 120</b> shoot enemies within 3 cells.'],
];

export function initPlayground(root, app) {
  root.innerHTML = template();
  const canvas = $('#pg-canvas', root);
  const ui = {
    sel: [], mode: 'auto', hover: -1, touchPreview: -1, notice: null, multi: false,
    anim: null, shots: [], shotT: 0, flash: [], flashT: 0, sites: new Set(), aiBusy: false, timer: null,
    running: false, lastAI: [null, null], showRoutes: true, pointerType: 'mouse', cam: makeCamera(Number(new URLSearchParams(location.search).get('turn')) || 0), layout: null, camT: 0,
    phaseCmds: [], recap: null, recapFrom: 0, tutStep: -1,
  };
  ui.winOn = localStorage.getItem('asgl.winmeter') !== '0';
  loadBotRatings();
  app.bus.on('campaign', () => { syncSetup(); newMatch(); });
  // win-probability meter (extra): a small network trained on the collected games (js/ai/winprob.js)
  function winMeter(s) {
    if (!ui.winOn) return '';
    const p = winProb(s); if (p == null) return '';
    const b = Math.round(p * 100), info = winProbInfo();
    return `<div class="win-meter" data-tip="Win chance, from a small network trained on ${info?.games ?? 'the'} collected games (right on ${Math.round((info?.accuracy ?? 0) * 100)}% of held-out positions; most are AI-against-AI games, so it is a guide, not a promise). An extra, outside the SRS. Turn it off in the match setup.">
      <span class="wm-b" style="width:${b}%"></span><span class="wm-t">${b}% · ${100 - b}%</span></div>`;
  }
  // coach (extra): the site's best trained model answers for the player's side; the reasons come from an occlusion test
  let coachNet = null;
  function askCoach() {
    const s = app.match, me = humanSide() >= 0 ? humanSide() : s?.active;
    if (!s || s.result) { ui.notice = { info: true, text: 'The coach answers during a match.' }; refresh(); return; }
    const [id, pol] = Object.entries(POLICIES).find(([, p]) => p.trained && p.json) || [];
    if (!pol) { ui.notice = { info: true, text: 'No trained model is loaded yet: the coach needs one (Training tab).' }; refresh(); return; }
    if (coachNet?.id !== id) coachNet = { id, net: CoachMLP.fromJSON(pol.json) };
    const adv = coachAdvice(s, me, coachNet.net);
    const why = adv.why.length ? ` Why: ${adv.why.map(w => w.feature).join(', ')} weigh most.` : '';
    const alt = adv.ranked.slice(1).map(r => ADVICE[r.action].replace(/\.$/, '').toLowerCase()).join('; ');
    ui.notice = { info: true, text: `Coach (${pol.name}): ${ADVICE[adv.best.action]}${why}${alt ? ` Next best: ${alt}.` : ''}` };
    refresh();
  }
  // ---- duel with a friend (Friends tab): both browsers play the same match from the same seed; each phase's
  // orders go to the other browser, which applies them with the same engine, so the two stay identical (lockstep)
  app.startDuel = ({ side, seed, dynamic = true, turnLimit = 200, names, send }) => {
    clearTimeout(ui.timer); ui.running = false;
    Object.assign(app.settings, { seed, dynamic, turnLimit, spectator: false });
    ui.duel = { side, names, send }; ui.duelStarting = true;
    newMatch();
    ui.notice = { info: true, text: `Duel with ${names[1 - side]}: you are ${side === 0 ? 'Blue (you move first)' : 'Red (Blue moves first)'}. The assignment's rules: 3 orders a phase, 200 turns.` };
    refresh();
  };
  app.duelPhase = (k, cmds) => {
    const s = app.match;
    if (!ui.duel || !s || s.result || s.active === ui.duel.side) return;
    if (ui.rec.ph.length !== k) { ui.notice = { ok: false, text: `The duel is out of step (phase ${k}, here ${ui.rec.ph.length}). Start a new duel from the Friends tab.` }; refresh(); return; }
    const snap = snapshot(), p = s.active;
    ui.recapFrom = s.events.length;
    for (const cmd of cmds || []) { const r = issueCommand(s, p, cmd); if (!r.ok) { ui.notice = { ok: false, text: 'An order from your friend was refused here: the duel is out of step. Start a new one.' }; break; } }
    recordHuman(ui.rec, p, cmds || []);
    endPhase(s); sfx('phase');
    buildRecap(s, p);
    afterPhase(snap);
    refresh();
  };
  app.duelEnd = why => { if (ui.duel) { ui.duel = null; ui.notice = { info: true, text: why || 'The duel ended.' }; refresh(); } };
  app.currentReplayCode = async () => (ui.rec ? encodeRecord(ui.rec) : null);   // for the Report button
  app.pg = ui;

  // ------------------------------------------------------------------ match lifecycle
  function newMatch() {
    clearTimeout(ui.timer); ui.running = false;
    const st = app.settings;
    const cfg = makeConfig({ dynamicObstacles: { enabled: st.dynamic }, match: { turnLimit: st.turnLimit || 200 } });
    if (!ui.duelStarting) ui.duel = null;        // any other new match ends a duel with a friend
    ui.duelStarting = false;
    app.match = createMatch(cfg, st.seed, { controllers: ui.duel ? ['human', 'human'] : st.spectator ? ['ai', 'ai'] : ['human', 'ai'] });
    app.policies = ui.duel ? [null, null] : [st.spectator ? st.p1policy : null, st.opponent];
    stopReplay();
    ui.rec = newRecord({ seed: st.seed, dynamic: st.dynamic, turnLimit: st.turnLimit || 200, controllers: app.match.players.map(p => p.controller), names: ui.duel ? ui.duel.names.map(n => `human:${String(n).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20)}`) : st.spectator ? app.policies.slice() : [humanName(), app.policies[1]] });
    Object.assign(ui, { sel: [], mode: 'auto', notice: null, lastAI: [null, null], anim: null, shots: [], flash: [], phaseCmds: [], recap: null, multi: false, learned: null });
    ui.learnRec = !st.spectator && !ui.duel && learningOn() ? createRecorder(app.match, 1, st.opponent) : null;
    if (ui.learnRec && app.match.active === 0) ui.learnRec.humanStart();
    app.bus.emit('match', app.match);
    if (st.spectator) { ui.running = true; scheduleAI(500); }
    refresh(); renderReplay();
  }

  function snapshot() {
    const s = app.match;
    return { ents: new Map(s.entities.map(e => [e.id, { ...e, route: e.route.slice() }])), mapChanges: s.mapChanges.length };
  }

  function afterPhase(snap) {
    const s = app.match;
    const paths = new Map();
    for (const e of s.entities) {
      const prev = snap.ents.get(e.id);
      if (!prev || prev.cell === e.cell) continue;
      const k = prev.route.indexOf(e.cell);
      paths.set(e.id, k >= 0 ? [prev.cell, ...prev.route.slice(0, k + 1)] : [prev.cell, e.cell]);
    }
    const ids = new Set(s.entities.map(e => e.id));
    const dead = [...snap.ents.values()].filter(e => !ids.has(e.id));
    const born = new Set(s.entities.filter(e => !snap.ents.has(e.id)).map(e => e.id));
    ui.anim = { paths, dead, born, t0: performance.now(), dur: app.settings.spectator ? Math.min(380, speedDelay()) : 700 };
    ui.shots = s.lastCombat.slice(); ui.shotT = performance.now();
    if (ui.shots.length) sfx('hit');
    if (dead.length) setTimeout(() => sfx('death'), 250);
    if (born.size) sfx([...born].some(id => { const e = entityById(s, id); return e && !isUnit(e); }) ? 'build' : 'train');
    if (s.mapChanges.length > snap.mapChanges) sfx('map');
    if (s.mapChanges.length > snap.mapChanges) { ui.flash = s.mapChanges[s.mapChanges.length - 1].toggled; ui.flashT = performance.now(); }
    // orders of your units that ended in this phase, and why (an order lasts over many phases until it is done)
    const me = humanSide();
    if (me >= 0) for (const prev of snap.ents.values()) {
      if (prev.owner !== me || !isUnit(prev) || !prev.order) continue;
      const e = entityById(s, prev.id); if (!e || e.order) continue;
      const o = prev.order, name = `${KIND_NAME[e.kind]} #${e.id}`;
      const why = o.type === 'move' && e.cell === o.dest ? ['ok', 'reached its destination']
        : o.type === 'attack' && !entityById(s, o.targetId) ? ['ok', 'destroyed its target']
        : o.type === 'harvest' && !(s.map.gold[o.node] > 0) ? ['warn', 'its Gold node is empty — send it to another one']
        : o.type === 'build' ? ['ok', 'placed the building']
        : ['warn', 'has no route to its goal any more (blocked) — it is idle and needs a new order'];
      (ui.orderEnds ??= []).push({ kind: why[0], text: `${name} ${why[1]}.`, turn: s.turn });
    }
    ui.sel = ui.sel.filter(id => entityById(s, id));
    animate();
    refresh();
    if (s.result) {
      ui.running = false;
      if (ui.rec && !ui.replay && !ui.rec.end) {
        finishRecord(ui.rec, s); saveRecent(ui.rec);
        if (ui.duel) {
          const won = s.result.winner === ui.duel.side, other = ui.duel.names[1 - ui.duel.side];
          ui.notice = { info: true, text: s.result.winner == null || s.result.winner < 0 ? `Draw against ${other}.` : won ? `You beat ${other}!` : `${other} won this duel.` };
        } else if (!app.settings.spectator) {
          const outcome = s.result.winner === 0 ? 'win' : s.result.winner == null || s.result.winner < 0 ? 'draw' : 'loss';
          addToTally(app.policies[1], outcome, s.turn);
          const lv = app.campaign != null ? LEVELS[app.campaign] : null;
          if (lv && ui.rec.seed === lv.seed && s.cfg.match.turnLimit === lv.turns) {
            const c = scoreLevel(app.campaign, s);
            ui.notice = { info: true, text: c.stars ? `Campaign level ${app.campaign + 1}: ${'★'.repeat(c.stars)}${'☆'.repeat(3 - c.stars)}${c.stars > c.was ? ' (new best)' : ''}. ${app.campaign + 1 < LEVELS.length ? 'The next level is open (Training → Campaign).' : 'Campaign complete!'}` : `Campaign level ${app.campaign + 1}: not this time. Press New match to try again.` };
            app.bus.emit('campaign-done');
          } else if (s.cfg.match.turnLimit === 200) {      // the rating counts full-length games only
            const r = rateGame(app.policies[1], outcome);
            ui.notice = { info: true, text: `Your rating: ${r.before} → ${r.after} (${r.after >= r.before ? '+' : ''}${r.after - r.before}) against ${POLICIES[app.policies[1]]?.name} (${botRating(app.policies[1])}).` };
          }
        }
      }
      if (ui.learnRec && !ui.replay) {
        const lr = ui.learnRec, T = lr.finish(); ui.learnRec = null; ui.learned = { pending: true };
        setTimeout(() => {
          try { ui.learned = learnFromGame(T, lr.policyId, { result: s.result }); } catch (err) { ui.learned = { error: err.message }; }
          if (ui.learned && !ui.learned.error) app.bus.emit('model');
          if (app.match === s) renderResult(s);
        }, 80);
      }
      if (app.settings.spectator && ui.loop) {
        ui.loopN = (ui.loopN || 0) + 1; (ui.loopScore ??= [0, 0, 0])[s.result.winner < 0 ? 2 : s.result.winner]++;
        clearTimeout(ui.loopT); ui.loopT = setTimeout(() => { if (!ui.loop || !app.settings.spectator) return; app.settings.seed = 1 + Math.floor(Math.random() * 9999); newMatch(); }, 2500);
      }
      app.bus.emit('result', s.result);
      sfx(humanSide() >= 0 && s.result.winner !== humanSide() ? 'lose' : 'win');
    }
    renderReplay();
  }

  function humanEndPhase() {
    const s = app.match;
    if (!s || s.result || ui.aiBusy || ui.replay || s.players[s.active].controller !== 'human') return;
    const snap = snapshot();
    ui.recapFrom = s.events.length; ui.orderEnds = [];
    if (ui.duel && s.active !== ui.duel.side) return;
    if (ui.rec) recordHuman(ui.rec, s.active, ui.phaseCmds.map(x => x.cmd));
    if (ui.duel) ui.duel.send({ t: 'phase', k: ui.rec.ph.length - 1, cmds: ui.phaseCmds.map(x => x.cmd), turn: s.turn });
    if (ui.learnRec) ui.learnRec.humanEnd(ui.phaseCmds.map(x => x.cmd));
    sfx('phase'); endPhase(s);
    Object.assign(ui, { notice: null, mode: 'auto', phaseCmds: [], sel: [], touchPreview: -1 });
    afterPhase(snap);
    if (!s.result && s.players[s.active].controller === 'ai') scheduleAI(900);
  }

  function scheduleAI(delay) {
    clearTimeout(ui.timer);
    ui.aiBusy = true; refresh();
    ui.timer = setTimeout(aiTurn, delay);
  }

  function aiTurn() {
    const s = app.match;
    if (!s || s.result || ui.replay || s.players[s.active].controller !== 'ai') { ui.aiBusy = false; refresh(); return; }
    const p = s.active, policyId = app.policies[p];
    const snap = snapshot();
    const action = POLICIES[policyId].choose(s, p);
    if (ui.learnRec && p === 1) ui.learnRec.decide(action);
    const res = applyStrategicAction(s, action, 'deploy');
    if (ui.learnRec && p === 1) ui.learnRec.markInvalid(res.invalid);
    if (ui.rec) recordAI(ui.rec, p, action);
    ui.lastAI[p] = { action: res.action, executed: res.executed, mask: res.mask, turn: s.turn, policy: POLICIES[policyId].name };
    app.bus.emit('decision', { player: p, ...ui.lastAI[p] });
    endPhase(s);
    ui.aiBusy = false;
    if (ui.learnRec && !s.result && s.players[s.active].controller === 'human') ui.learnRec.humanStart();
    if (!app.settings.spectator) buildRecap(s, p);
    afterPhase(snap);
    if (s.result) return;
    if (app.settings.spectator) { if (ui.running) scheduleAI(speedDelay()); }
    else if (s.players[s.active].controller === 'ai') scheduleAI(520);
  }

  function speedDelay() { return [900, 520, 260, 110, 30][app.settings.speed] ?? 260; }

  /** What happened between the end of your phase and now (your movement + combat, the opponent's phase). */
  function buildRecap(s, p) {
    const evs = s.events.slice(ui.recapFrom).filter(e => !['command', 'reject'].includes(e.type));
    const lost = evs.filter(e => e.type === 'combat' && /destroyed P1 /.test(e.text)).length;
    ui.recap = { turn: s.turn, action: ui.lastAI[p] ? ACTIONS[ui.lastAI[p].executed] : null, policy: POLICIES[app.policies[p]].name, evs, lost };
  }

  // ------------------------------------------------------------------ 3D (WebGL) view, loaded on first use
  let glView = null, glLoading = null;
  const GL = () => (app.settings.gl && glView ? glView : null);
  const cam3 = () => !!(app.settings.view3d || app.settings.gl);       // a board with a camera (2.5D or 3D)
  function ensureGL() {
    if (glView || glLoading) return glLoading;
    glLoading = import('./three-view.js')
      .then(m => m.createGLView($('.board-frame', root), { tick: () => draw() }))
      .then(v => { glView = v; $('.board-frame', root).glView = v; syncView3d(); draw(); return v; })
      .catch(e => { app.settings.gl = false; glLoading = null; $('#pg-gl', root).checked = false; ui.notice = { ok: false, text: '3D view could not start (WebGL): ' + e.message }; syncView3d(); refresh(); });
    return glLoading;
  }

  // ------------------------------------------------------------------ helpers
  function toggleFullscreen(el) {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el.requestFullscreen?.().catch(() => { el.classList.toggle('fake-fs'); draw(); });
  }
  document.addEventListener('fullscreenchange', () => setTimeout(draw, 60));
  addEventListener('keydown', ev => { if ((ev.key === 'f' || ev.key === 'F') && !ev.ctrlKey && !ev.metaKey && !/INPUT|SELECT|TEXTAREA/.test(ev.target.tagName) && root.offsetParent) toggleFullscreen($('.board-wrap', root)); });
  function cellFromEvent(ev) {
    const s = app.match, r = canvas.getBoundingClientRect();
    if (GL()) return glView.cellAt(ev.clientX, ev.clientY);
    if (app.settings.view3d && ui.layout) return cellAt(ui.layout, ev.clientX - r.left, ev.clientY - r.top);
    const x = Math.floor((ev.clientX - r.left) / r.width * s.map.width);
    const y = Math.floor((ev.clientY - r.top) / r.height * s.map.height);
    if (x < 0 || y < 0 || x >= s.map.width || y >= s.map.height) return -1;
    return y * s.map.width + x;
  }
  const humanSide = () => (ui.replay ? -1 : ui.duel ? ui.duel.side : app.settings.spectator ? -1 : 0);
  const canCommand = () => {
    const s = app.match;
    return s && !s.result && !ui.aiBusy && s.active === humanSide() && s.players[s.active].controller === 'human';
  };
  const selEntities = () => ui.sel.map(id => entityById(app.match, id)).filter(Boolean);
  const selUnits = () => selEntities().filter(e => isUnit(e) && e.owner === humanSide());

  /** What a unit is doing right now, for the board badge and the panels. */
  function unitStatus(s, u) {
    if (!isUnit(u)) return null;
    const o = u.order;
    if (o) return { move: 'move', harvest: 'harvest', build: 'build', attack: 'attack', defend: 'defend', retreat: 'retreat' }[o.type];
    if (u.kind === 'worker') {
      const near = [u.cell, ...neighbours(u.cell, s.map.width, s.map.height)].some(c => s.map.terrain[c] === T.RESOURCE && s.map.gold[c] > 0);
      return near ? 'harvest' : 'idle';
    }
    return null;
  }
  const idleWorkers = s => own(s, humanSide(), 'worker').filter(w => unitStatus(s, w) === 'idle').sort((a, b) => a.id - b.id);

  // ------------------------------------------------------------------ commands (with undo)
  function command(cmd, { quiet = false } = {}) {
    const s = app.match;
    const before = cloneState(s);
    const res = issueCommand(s, s.active, cmd);
    if (res.ok) ui.phaseCmds.push({ cmd, text: shortText(s, cmd), before });
    sfx(res.ok ? 'order' : 'click');
    if (!quiet) ui.notice = res.ok ? { ok: true, text: res.text } : { ok: false, reason: res.reason, text: res.detail };
    ui.touchPreview = -1;
    if (res.ok && cmd.type !== 'train') { ui.mode = 'auto'; ui.sel = []; ui.multi = false; }
    if (!quiet) refresh();
    return res;
  }

  function shortText(s, cmd) {
    const n = (cmd.unitIds || [cmd.unitId]).filter(Boolean);
    const who = n.length > 1 ? `${n.length} units` : n.length ? `${KIND_NAME[entityById(s, n[0])?.kind] || 'Unit'} #${n[0]}` : '';
    switch (cmd.type) {
      case 'move': return `Move ${who} → ${fmtCell(s, cmd.dest)}`;
      case 'attack': { const t = entityById(s, cmd.targetId); return `${who} attack ${t ? KIND_NAME[t.kind] : 'target'}`; }
      case 'gather': return `${who} harvest ${fmtCell(s, cmd.node)}`;
      case 'build': return `Build ${KIND_NAME[cmd.structure]} at ${fmtCell(s, cmd.site)}`;
      case 'train': { const st = entityById(s, cmd.structureId); return `Train ${st?.kind === 'base' ? 'Worker' : 'Soldier'}`; }
    }
    return cmd.type;
  }

  /** Undo order k: restore the state from before it, then re-issue the later orders. */
  function undo(k) {
    if (!canCommand() || !ui.phaseCmds[k]) return;
    const later = ui.phaseCmds.slice(k + 1);
    app.match = ui.phaseCmds[k].before;
    ui.phaseCmds = ui.phaseCmds.slice(0, k);
    const failed = later.filter(x => !command(x.cmd, { quiet: true }).ok);
    ui.notice = failed.length
      ? { ok: false, reason: REASONS.INVALID_TARGET, text: `Undone. ${failed.length} later order(s) could not be re-applied and were dropped.` }
      : { ok: true, text: 'Order undone; its Gold is back.' };
    ui.sel = []; ui.mode = 'auto';
    app.bus.emit('match', app.match);
    refresh();
  }

  function builderCandidates() {
    const s = app.match, sel = selUnits().filter(u => u.kind === 'worker');
    if (sel.length) return sel;
    const all = own(s, humanSide(), 'worker'), idle = all.filter(w => !w.order);
    return idle.length ? idle : all.filter(w => w.order.type === 'harvest');
  }
  function builderFor(kind, site) {
    const s = app.match;
    if (!isFree(s, site)) return null;
    const ok = builderCandidates().map(w => ({ w, c: checkBuild(s, s.active, w, kind, site) })).filter(x => x.c.ok);
    ok.sort((a, b) => a.c.route.length - b.c.route.length || a.w.id - b.w.id);
    return ok[0]?.w || null;
  }
  function updateSites() {
    ui.sites = new Set();
    if (!ui.mode.startsWith('build') || !canCommand()) return;
    const kind = ui.mode === 'build-barracks' ? 'barracks' : 'tower', s = app.match;
    for (let i = 0; i < s.map.terrain.length; i++) if (builderFor(kind, i)) ui.sites.add(i);
  }
  function trainUnit(kind) {
    const s = app.match;
    if (!canCommand()) return;
    const sel = selEntities()[0];
    const list = kind === 'worker' ? [baseOf(s, humanSide())] : own(s, humanSide(), 'barracks').filter(b => !b.building);
    const st = list.find(b => b.id === sel?.id) || list.sort((a, b) => a.queue - b.queue || a.id - b.id)[0];
    if (!st) { ui.notice = { ok: false, reason: REASONS.INVALID_TARGET, text: 'Build a Barracks first.' }; refresh(); return; }
    command({ type: 'train', structureId: st.id });
  }
  function selectGroup(which) {
    const s = app.match, me = humanSide();
    const list = which === 'idle' ? idleWorkers(s) : own(s, me, which === 'workers' ? 'worker' : 'soldier');
    ui.sel = list.map(u => u.id); ui.mode = 'auto'; ui.notice = null;
    if (!list.length) ui.notice = { info: true, text: which === 'soldiers' ? 'You have no Soldiers yet. Build a Barracks, then train Soldiers.' : which === 'idle' ? 'No idle Workers: all of them are busy.' : 'No such units.' };
    refresh();
  }

  function onClick(ev) {
    const s = app.match; if (!s) return;
    const cell = cellFromEvent(ev); if (cell < 0) return;
    const e = entityAt(s, cell);
    const me = humanSide();
    if (!canCommand()) { ui.sel = e ? [e.id] : []; refresh(); return; }   // inspection only
    if (ui.mode === 'build-barracks' || ui.mode === 'build-tower') {
      const kind = ui.mode === 'build-barracks' ? 'barracks' : 'tower';
      const w = builderFor(kind, cell) || builderCandidates()[0];
      if (!w) { ui.mode = 'auto'; refresh(); return; }
      command({ type: 'build', unitId: w.id, structure: kind, site: cell });
      return;
    }
    if (e && e.owner === me) {
      const add = (ev.shiftKey || ev.ctrlKey || ev.metaKey || ui.multi) && isUnit(e);
      if (add) ui.sel = ui.sel.includes(e.id) ? ui.sel.filter(x => x !== e.id) : [...ui.sel.filter(id => isUnit(entityById(s, id))), e.id];
      else ui.sel = ui.sel.length === 1 && ui.sel[0] === e.id ? [] : [e.id];
      ui.mode = 'auto'; ui.touchPreview = -1; ui.notice = null; refresh(); return;
    }
    const units = selUnits();
    if (!units.length) { ui.sel = e ? [e.id] : []; refresh(); return; }
    if (ui.pointerType === 'touch' && ui.touchPreview !== cell) { ui.touchPreview = cell; ui.hover = cell; refresh(); return; }
    if (e && e.owner !== me) { command({ type: 'attack', unitIds: units.map(u => u.id), targetId: e.id }); return; }
    const workers = units.filter(u => u.kind === 'worker');
    if (s.map.terrain[cell] === T.RESOURCE && workers.length) { command({ type: 'gather', unitIds: workers.map(u => u.id), node: cell }); return; }
    command({ type: 'move', unitIds: units.map(u => u.id), dest: cell });
  }

  // ------------------------------------------------------------------ preview
  function previewFor(cell) {
    const s = app.match, units = selUnits();
    if (!units.length || cell < 0 || !canCommand() || ui.mode.startsWith('build')) return null;
    const u = units[0], grid = pathGrid(s), e = entityAt(s, cell);
    let goal = cell, kind = 'move';
    if (e && e.owner !== u.owner) {
      kind = 'attack';
      goal = manhattan(u.cell, e.cell, s.map.width) <= 1 ? u.cell : nearestReachable(s, u.cell, attackCells(s, e, 1), { selfId: u.id, grid });
    } else if (s.map.terrain[cell] === T.RESOURCE && u.kind === 'worker') {
      kind = 'gather';
      goal = manhattan(u.cell, cell, s.map.width) <= 1 ? u.cell : nearestReachable(s, u.cell, [cell, ...neighbours(cell, s.map.width, s.map.height)], { selfId: u.id, grid });
    } else if (s.map.terrain[cell] === T.OBSTACLE || (e && isStructure(e))) return { blocked: true, cell };
    if (goal < 0) return { blocked: true, cell };
    const r = goal === u.cell ? { found: true, path: [u.cell], cost: 0 } : astar(grid, u.cell, goal);
    if (!r.found) return { blocked: true, cell };
    return { path: r.path, cost: r.cost, kind, cell, move: s.cfg.units[u.kind].move };
  }

  /** Text for the board hover tooltip. */
  function describeCell(s, cell) {
    if (cell < 0) return '';
    const e = entityAt(s, cell);
    if (e) {
      const st = isUnit(e) ? unitStatus(s, e) : null;
      const status = isUnit(e) ? (e.order ? describeOrder(s, e) : st === 'harvest' ? 'harvesting' : st === 'idle' ? 'idle — needs an order' : 'waiting')
        : e.building ? 'under construction (ready next phase)' : e.training ? `training ${e.training}` : '';
      return `${e.owner === humanSide() ? 'Your' : `Player ${e.owner + 1}`} ${KIND_NAME[e.kind]} #${e.id}\nHP ${e.hp}/${e.maxHp}${status ? '\n' + status : ''}`;
    }
    if (s.map.terrain[cell] === T.RESOURCE) return `Gold node: ${s.map.gold[cell]} Gold left\nWorkers on or next to it earn 10 Gold per phase (max 2).`;
    if (s.map.terrain[cell] === T.OBSTACLE) return 'Obstacle';
    return '';
  }

  // ------------------------------------------------------------------ rendering
  let raf = 0;
  function animate() {
    cancelAnimationFrame(raf);
    const loop = () => {
      const now = performance.now();
      const turning = app.settings.view3d && app.match && stepCamera(ui.cam, Math.min(50, now - (ui.camT || now)), app.match.map.width, app.match.map.height); ui.camT = now;
      draw();
      if (turning || (ui.anim && now - ui.anim.t0 < ui.anim.dur) || now - ui.shotT < 1000 || now - ui.flashT < 1600) raf = requestAnimationFrame(loop);
      else ui.camT = 0;
    };
    raf = requestAnimationFrame(loop);
  }
  // slow redraw for the pulsing idle rings
  setInterval(() => { if (app.view === 'playground' && !document.hidden && app.match && !cam3() && idleWorkers(app.match).length) draw(); }, 140);
  // the 2.5D board is alive (flags, trees, picks, sparkles): about 20 frames a second while it is shown
  setInterval(() => { if (app.view === 'playground' && !document.hidden && app.match && app.settings.view3d && !GL()) draw(); }, 50);

  function draw() {
    const s = app.match; if (!s) return;
    const fit = fitCanvas(canvas), gl = GL(), iso = !!app.settings.view3d || !!gl, W = s.map.width, now = performance.now();
    let ctx = fit.ctx, size = fit.w, cs = size / W, tag = null;
    const items = [];
    if (iso) {
      // 2.5D: the flat layers go into an offscreen ground, laid flat afterwards (iso.js)
      ground ??= document.createElement('canvas');
      if (ground.width !== W * GROUND_CELL) ground.width = ground.height = W * GROUND_CELL;
      ctx = ground.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); size = W * GROUND_CELL; cs = GROUND_CELL;
    }
    if (gl) { /* the 3D view draws its own ground */ } else if (iso) drawIsoTerrain(ctx, size, s.map); else drawTerrain(ctx, size, s.map, { goldPerNode: s.cfg.map.goldPerNode });

    if (ui.flash.length && now - ui.flashT < 1600) {
      const a = 1 - (now - ui.flashT) / 1600;
      for (const c of ui.flash) outlineCell(ctx, cs, W, c, `rgba(52,211,153,${a})`, 2.5);
    }
    const units = selUnits();
    if (canCommand() && units.length === 1 && ui.mode === 'auto') {
      const u = units[0];
      const d = distanceField(pathGrid(s, { avoidUnits: true, ignoreId: u.id }), [u.cell]);
      const cells = []; for (let i = 0; i < d.length; i++) if (d[i] > 0 && d[i] <= s.cfg.units[u.kind].move) cells.push(i);
      highlightCells(ctx, cs, W, cells, COLORS.green, 0.2, 3);
    }
    if (canCommand() && ui.mode.startsWith('build')) {
      // every valid site is faint; sites close to your Base (where you usually want them) are brighter
      const fromBase = distanceField(pathGrid(s), [baseOf(s, humanSide()).cell]);
      const near = [...ui.sites].filter(c => fromBase[c] > 0 && fromBase[c] <= 4), far = [...ui.sites].filter(c => !near.includes(c));
      highlightCells(ctx, cs, W, far, COLORS.green, 0.07, 3);
      highlightCells(ctx, cs, W, near, COLORS.green, 0.3, 3);
    }
    if (canCommand() && ui.mode.startsWith('build') && ui.hover >= 0) {
      const ok = ui.sites.has(ui.hover);
      highlightCells(ctx, cs, W, [ui.hover], ok ? COLORS.green : '#f87171', 0.35);
      outlineCell(ctx, cs, W, ui.hover, ok ? COLORS.green : '#f87171', 2, [4, 3]);
      if (ui.mode === 'build-tower' && ok) {
        const ring = []; for (let i = 0; i < W * W; i++) if (manhattan(i, ui.hover, W) <= 3 && i !== ui.hover) ring.push(i);
        highlightCells(ctx, cs, W, ring, COLORS.purple, 0.07, 4);
      }
    }
    // highlight valid targets for the selected units
    if (canCommand() && units.length) {
      const enemies = s.entities.filter(e => e.owner !== humanSide());
      for (const e of enemies) outlineCell(ctx, cs, W, e.cell, 'rgba(248,113,113,0.5)', 1.5, [3, 3]);
      if (units.some(u => u.kind === 'worker')) for (let i = 0; i < W * W; i++) if (s.map.terrain[i] === T.RESOURCE) outlineCell(ctx, cs, W, i, 'rgba(245,196,81,0.6)', 1.5, [3, 3]);
    }
    if (ui.showRoutes) {
      for (const e of s.entities) {
        if (!isUnit(e) || !e.route.length) continue;
        if (app.settings.spectator || e.owner === 0 || ui.sel.includes(e.id)) {
          drawPath(ctx, cs, W, [e.cell, ...e.route], { color: e.replanned ? COLORS.green : COLORS.p[e.owner], width: 1.8, dash: [3, 4], alpha: ui.sel.includes(e.id) ? 0.95 : 0.45 });
        }
      }
    }
    const pv = previewFor(ui.hover);
    if (pv) {
      if (pv.blocked) outlineCell(ctx, cs, W, pv.cell, '#f87171', 2, [3, 3]);
      else {
        const col = pv.kind === 'attack' ? '#f87171' : pv.kind === 'gather' ? COLORS.gold : COLORS.purple;
        drawPath(ctx, cs, W, pv.path, { color: col, width: 3, alpha: 0.3, dots: true });
        drawPath(ctx, cs, W, pv.path.slice(0, pv.move + 1), { color: col, width: 4, alpha: 0.95, dots: true });
        outlineCell(ctx, cs, W, pv.cell, col, 2);
        const turns = Math.max(1, Math.ceil(pv.cost / pv.move)), verb = { move: 'Move', attack: 'Attack', gather: 'Harvest' }[pv.kind];
        const tap = ui.pointerType === 'touch' ? ' · tap again' : '';
        const text = (turns === 1 ? `${verb}: this turn` : `${verb}: ${turns} turns`) + tap;
        if (iso) tag = { cell: pv.cell, text }; else drawTag(ctx, cs, W, pv.cell, text, size);
      }
    } else if (ui.hover >= 0) outlineCell(ctx, cs, W, ui.hover, 'rgba(255,255,255,0.25)', 1.5);

    for (const w of s.entities) if (w.order?.type === 'build' && (w.owner === 0 || app.settings.spectator)) {
      const [x, y] = s.map.xy(w.order.site), ghost = { kind: w.order.structure, owner: w.owner, hp: 1, maxHp: 1, building: true };
      if (iso) items.push({ e: ghost, x, y }); else drawEntity(ctx, cs, ghost, x, y);
    }

    const A = ui.anim, t = A ? Math.min(1, (now - A.t0) / A.dur) : 1, ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    if (A && t < 1) for (const e of A.dead) {
      const [x, y] = s.map.xy(e.cell);
      if (iso) items.push({ e, x, y, alpha: 1 - t, dying: true }); else { ctx.save(); ctx.globalAlpha = 1 - t; drawEntity(ctx, cs, e, x, y); ctx.restore(); }
    }
    const sorted = s.entities.slice().sort((a, b) => (isStructure(b) ? 1 : 0) - (isStructure(a) ? 1 : 0));
    for (const e of sorted) {
      let [x, y] = s.map.xy(e.cell), mv = null;
      const path = A && t < 1 ? A.paths.get(e.id) : null;
      if (path) {
        const f = ease * (path.length - 1), k = Math.min(path.length - 2, Math.floor(f)), r = f - k;
        const [x0, y0] = s.map.xy(path[k]), [x1, y1] = s.map.xy(path[k + 1]);
        x = x0 + (x1 - x0) * r; y = y0 + (y1 - y0) * r; mv = [x1 - x0, y1 - y0];
      }
      const status = isUnit(e) && (e.owner === humanSide() || app.settings.spectator) && !(A && t < 1 && path) ? unitStatus(s, e) : null;
      if (iso) { items.push({ e, x, y, alpha: A && t < 1 && A.born.has(e.id) ? t : null, selected: ui.sel.includes(e.id), status: status || (isUnit(e) && e.order ? unitStatus(s, e) : null), moving: !!path, mv, route: gl && ui.showRoutes && isUnit(e) && e.route.length && (app.settings.spectator || ui.replay || e.owner === 0 || ui.sel.includes(e.id)) ? [e.cell, ...e.route] : null, replanned: !!e.replanned }); continue; }
      ctx.save();
      if (A && t < 1 && A.born.has(e.id)) ctx.globalAlpha = t;
      drawEntity(ctx, cs, e, x, y, { selected: ui.sel.includes(e.id) });
      ctx.restore();
      if (status) drawStatus(ctx, cs, x, y, status, now);
    }
    if (!iso && now - ui.shotT < 700) drawCombat(ctx, cs, W, ui.shots, 1 - (now - ui.shotT) / 700);
    if (gl) {
      fit.ctx.clearRect(0, 0, fit.w, fit.h);
      const live = now - ui.shotT < 1000;
      gl.update({ s, items, now, hover: ui.pointerType === 'touch' ? -1 : ui.hover, goldPerNode: s.cfg.map.goldPerNode,
        shots: live ? { list: ui.shots, p: (now - ui.shotT) / 1000 } : null,
        shotsFrom: live ? new Map(ui.shots.map(x => [x.from, x.to])) : null });
    } else if (iso) {
      const L = ui.layout = layout(ui.cam, fit.w, fit.h, W, s.map.height), dpr = canvas.width / fit.w;
      drawGround(fit.ctx, L, ground, fit.w, fit.h, dpr);
      drawStanding(fit.ctx, L, s.map, items, { goldPerNode: s.cfg.map.goldPerNode, t: now, tag, shots: now - ui.shotT < 1000 ? { list: ui.shots, p: (now - ui.shotT) / 1000 } : null });
      drawCompass(fit.ctx, L, fit.w);
    }
  }
  let ground = null;
  function syncView3d() {
    const on = cam3();
    root.querySelector('.pg2')?.classList.toggle('cam', on);
    $('#pg-cam', root).hidden = !on;
    for (const b of root.querySelectorAll('[data-cam="follow"],[data-cam="pov"],#pg-camunit')) b.hidden = !app.settings.gl;
    fillCamUnits();
    if (app.settings.gl) ensureGL();
    glView?.setVisible(!!app.settings.gl);
    canvas.style.touchAction = on ? 'none' : '';                    // the page must not scroll while panning the board
    canvas.style.cursor = on ? 'grab' : '';
    ui.layout = null;
  }
  /** The unit list next to the camera buttons (3D): pick one to look through its eyes. */
  function fillCamUnits() {
    const sel = $('#pg-camunit', root), s = app.match; if (!sel || !s || !app.settings.gl) return;
    const me = humanSide(), list = s.entities.filter(e => isUnit(e) && e.hp > 0 && (me < 0 || e.owner === me));
    const key = list.map(e => e.id).join(',') + '|' + (glView?.mode || '');
    if (sel.dataset.key === key) return;
    sel.dataset.key = key;
    sel.innerHTML = `<option value="">${glView?.mode === 'pov' || glView?.mode === 'follow' ? '⟵ back to the overview' : 'View from a unit…'}</option>` +
      list.map(e => `<option value="${e.id}">${e.owner ? 'Red' : 'Blue'} ${KIND_NAME[e.kind]} #${e.id}</option>`).join('');
  }
  function camera(action) {
    const s = app.match; if (!s) return;
    if (GL()) {
      const sel = selEntities(), cells = (sel.length ? sel : [baseOf(s, Math.max(0, humanSide()))].filter(Boolean)).map(e => e.cell);
      const unit = sel.find(isUnit)?.id;
      if ((action === 'follow' || action === 'pov') && unit == null) { ui.notice = { ok: false, text: 'Select a unit first, then follow it or look through its eyes.' }; refresh(); return; }
      const on = glView.camera(action, { cells, unit });
      if (action === 'top') $('[data-cam="top"]', root)?.classList.toggle('active', !!on);
      for (const m of ['follow', 'pov']) $(`[data-cam="${m}"]`, root)?.classList.toggle('active', glView.mode === m);
      if (action === 'home') $('[data-cam="top"]', root)?.classList.remove('active');
      return;
    }
    const W = s.map.width, H = s.map.height;
    stepCamera(ui.cam, 0, W, H);                                   // fills in the centre the first time
    if (action === 'left' || action === 'right') turnCamera(ui.cam, action === 'left' ? -1 : 1);
    else if (action === 'in' || action === 'out') zoomCamera(ui.cam, action === 'in' ? 1.25 : 1 / 1.25);
    else if (action === 'top') { const on = toggleTopView(ui.cam); $('[data-cam="top"]', root)?.classList.toggle('active', on); }
    else if (action === 'home') { resetCamera(ui.cam, W, H); $('[data-cam="top"]', root)?.classList.remove('active'); }
    else if (action === 'focus') {
      // the selected units, else your own Base
      const pick = selUnits().length ? selUnits() : [baseOf(s, Math.max(0, humanSide()))].filter(Boolean);
      if (!pick.length) return;
      const xy = pick.map(e => s.map.xy(e.cell));
      const u = xy.reduce((a, p) => a + p[0], 0) / xy.length + 0.5, v = xy.reduce((a, p) => a + p[1], 0) / xy.length + 0.5;
      const spread = Math.max(1, ...xy.map(p => Math.hypot(p[0] + 0.5 - u, p[1] + 0.5 - v)));
      focusCamera(ui.cam, u, v, Math.min(3, Math.max(1.6, W / (spread * 4))));
    }
    animate();
  }
  /** Zoom by f keeping the cell under the screen point (sx, sy) where it is. */
  function zoomAt(sx, sy, f) {
    const s = app.match, r = canvas.getBoundingClientRect(), W = s.map.width, H = s.map.height;
    stepCamera(ui.cam, 0, W, H);
    const [u1, v1] = unproject(layout(ui.cam, r.width, r.height, W, H), sx, sy);
    const zoom = clampZoom(ui.cam.zoom * f);
    const [u2, v2] = unproject(layout({ ...ui.cam, zoom }, r.width, r.height, W, H), sx, sy);
    setCamera(ui.cam, { zoom, u: ui.cam.u + u1 - u2, v: ui.cam.v + v1 - v2 });
  }
  // gestures on the 2.5D board: drag pans, Shift+drag turns freely, wheel or pinch zooms at the pointer,
  // two fingers also turn; a drag is not a click
  const gest = { pts: new Map(), moved: false, travel: 0, eatClick: false };
  const rel = ev => { const r = canvas.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  function onGesture(ev) {
    const s = app.match, prev = gest.pts.get(ev.pointerId); if (!s || !prev) return false;
    const cur = rel(ev), r = canvas.getBoundingClientRect(), W = s.map.width, H = s.map.height;
    gest.pts.set(ev.pointerId, cur);
    if (GL()) {
      if (gest.pts.size === 1) {
        gest.travel += Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
        if (gest.travel < 6) return true;
        gest.moved = true;
        if (ev.shiftKey || ev.buttons === 4) glView.orbit(cur[0] - prev[0], cur[1] - prev[1]); else glView.pan(cur[0] - prev[0], cur[1] - prev[1]);
      } else if (gest.pts.size === 2) {
        const [a, b] = [...gest.pts.entries()], other = a[0] === ev.pointerId ? b[1] : a[1];
        const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]), d1 = Math.hypot(cur[0] - other[0], cur[1] - other[1]);
        let da = Math.atan2(cur[1] - other[1], cur[0] - other[0]) - Math.atan2(prev[1] - other[1], prev[0] - other[0]);
        if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
        gest.moved = true;
        if (d0 > 0) glView.zoom(d1 / d0);
        glView.orbit(-da / 0.008, 0);
      }
      return true;
    }
    if (gest.pts.size === 1) {
      gest.travel += Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
      if (gest.travel < 6) return true;
      gest.moved = true;
      if (ev.shiftKey || ev.buttons === 4) rotateCamera(ui.cam, (cur[0] - prev[0]) * 0.008);
      else {
        stepCamera(ui.cam, 0, W, H);
        const L = layout(ui.cam, r.width, r.height, W, H);
        const [ua, va] = unproject(L, ...prev), [ub, vb] = unproject(L, ...cur);
        setCamera(ui.cam, { u: ui.cam.u + ua - ub, v: ui.cam.v + va - vb });
      }
    } else if (gest.pts.size === 2) {
      const [a, b] = [...gest.pts.entries()];
      const other = a[0] === ev.pointerId ? b[1] : a[1];
      const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]), d1 = Math.hypot(cur[0] - other[0], cur[1] - other[1]);
      const a0 = Math.atan2(prev[1] - other[1], prev[0] - other[0]), a1 = Math.atan2(cur[1] - other[1], cur[0] - other[0]);
      gest.moved = true;
      if (d0 > 0) zoomAt((cur[0] + other[0]) / 2, (cur[1] + other[1]) / 2, d1 / d0);
      let da = a1 - a0; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
      rotateCamera(ui.cam, -da);
    }
    draw();
    return true;
  }


  // ------------------------------------------------------------------ replays and game logs
  const RECENT_KEY = 'asgl.replays.v1', RECENT_MAX = 30;
  function recent() { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } }
  async function saveRecent(rec) {
    try {
      const code = await encodeRecord(rec);
      if (!(ui.duel && ui.duel.side === 1)) shareGame(rec, code, rec.ctl?.includes('human') ? 'human' : 'auto');   // a duel is shared once, by Blue
      const list = [{ code, names: rec.names, end: rec.end, at: rec.at, seed: rec.seed }, ...recent()].slice(0, RECENT_MAX);
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
      renderReplay();
    } catch { /* storage full or unavailable: the replay can still be copied */ }
  }
  function download(name, text, type = 'text/plain') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function stopReplay() {
    if (!ui.replay) return;
    clearInterval(ui.replay.timer);
    ui.replay = null;
    const el = $('#pg-rp-body', root); if (el) el.dataset.for = '';
  }
  function enterReplay(rec) {
    clearTimeout(ui.timer); ui.running = false; ui.aiBusy = false; stopReplay();
    const r = replayer(rec);
    ui.replay = { rec, r, k: 0, timer: 0 };
    app.policies = (rec.names || []).slice(0, 2);
    app.match = r.state(0);
    Object.assign(ui, { sel: [], mode: 'auto', notice: null, lastAI: [null, null], anim: null, shots: [], flash: [], phaseCmds: [], recap: null });
    $('#pg-rp', root).open = true;
    app.bus.emit('match', app.match);
    refresh(); renderReplay();
  }
  function seek(k) {
    const R = ui.replay; if (!R) return;
    k = Math.max(0, Math.min(R.r.length, k));
    if (k === R.k) return;
    const step = k === R.k + 1, snap = snapshot();
    try { app.match = R.r.state(k); } catch (e) { ui.notice = { ok: false, text: String(e.message) }; stopReplay(); refresh(); renderReplay(); return; }
    R.k = k;
    if (step) afterPhase(snap); else { ui.anim = null; refresh(); }
    renderReplay();
  }
  function playReplay(on) {
    const R = ui.replay; if (!R) return;
    clearInterval(R.timer); R.timer = 0;
    if (on) R.timer = setInterval(() => { if (!ui.replay || R.k >= R.r.length) { clearInterval(R.timer); R.timer = 0; renderReplay(); return; } seek(R.k + 1); }, Math.max(120, speedDelay()));
    renderReplay();
  }
  async function replayLink(rec) {
    const url = new URL(location.href); url.search = ''; url.searchParams.set('replay', await encodeRecord(rec)); url.hash = 'playground';
    return url.toString();
  }
  function renderReplay() {
    const el = $('#pg-rp-body', root); if (!el) return;
    const R = ui.replay, rec = R ? R.rec : ui.rec;
    const slider = $('#pg-rp-slider', el);
    if (R && slider && el.dataset.for === R.rec.at) {                 // same replay open: update in place, so a drag is not cut off
      if (document.activeElement !== slider) slider.value = R.k;
      $('#pg-rp-play', el).textContent = R.timer ? '⏸ Pause' : '▶ Play';
      $('#pg-rp-phase', el).textContent = `Phase ${R.k} / ${R.r.length}.`;
      return;
    }
    el.dataset.for = R ? R.rec.at : '';
    const who = r => (r.names || []).map((n, i) => n ? (POLICIES[n]?.name || n) : (r.ctl?.[i] === 'human' ? 'human' : 'AI')).join(' vs ');
    const res = e => e ? (e.winner == null ? 'draw' : `P${e.winner + 1} wins`) + ` · turn ${e.turn}` : 'in progress';
    let html = '';
    if (R) {
      html += `<p class="small" style="margin:0"><b>Replay</b> · ${esc(who(R.rec))} · seed ${R.rec.seed} · ${esc(res(R.rec.end))}</p>
        <input type="range" id="pg-rp-slider" min="0" max="${R.r.length}" value="${R.k}" aria-label="Replay position" style="width:100%">
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <button class="btn small" data-rp="start" data-tip="First phase">⏮</button><button class="btn small" data-rp="back" data-tip="One phase back">◀</button>
          <button class="btn small" data-rp="play" id="pg-rp-play">${R.timer ? '⏸ Pause' : '▶ Play'}</button>
          <button class="btn small" data-rp="fwd" data-tip="One phase forward">▶|</button><button class="btn small" data-rp="end" data-tip="Last phase">⏭</button>
          <button class="btn small" data-rp="link" data-tip="Copy a link that opens this replay">Copy link</button>
          <button class="btn small" data-rp="exit">Exit replay</button>
        </div><p class="tiny dim" style="margin:0"><span id="pg-rp-phase">Phase ${R.k} / ${R.r.length}.</span> Each phase is one player's turn half; the game is rebuilt from the seed and the recorded actions.</p>`;
    } else if (rec) {
      html += `<p class="small" style="margin:0">This match is recorded: ${rec.ph.length} phases so far (${esc(who(rec))}, seed ${rec.seed}).</p>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <button class="btn small" data-rp="watch-current" data-tip="Watch this match from the start">Watch from start</button>
          <button class="btn small" data-rp="link" data-tip="Copy a link that opens this match as a replay">Copy link</button>
          <button class="btn small" data-rp="download" data-tip="Save as a .asglr file">Download</button>
          <label class="btn small" data-tip="Open a .asglr replay file">Open file<input type="file" id="pg-rp-file" accept=".asglr,.txt" hidden></label>
        </div>`;
    }
    html += `<label class="toggle tiny" data-tip="At the end of each match you play, your personal model ('Browser DQN', Your model) trains on the opponent's decisions and on your own phases, each labelled with the closest of the 10 actions, so it also learns to play like you. Kept in this browser."><input type="checkbox" id="pg-learn"${learningOn() ? ' checked' : ''}>Every game I play teaches the model (${learnState().games} so far)</label>`;
    html += `<label class="toggle tiny" data-tip="A bar under the turn counter: Blue's and Red's chance to win now, from a network trained on the collected games (an extra)"><input type="checkbox" id="pg-winmeter"${ui.winOn ? ' checked' : ''}>Win-chance meter</label>`;
    html += `<label class="toggle tiny" data-tip="Off by default. Sends each finished game's replay code, who played and the result to the project's collector for training and evaluation. No name, account or IP is stored."><input type="checkbox" id="pg-share"${sharing() ? ' checked' : ''}>Share my finished games with the project</label>`;
    const list = recent();
    if (list.length) {
      html += `<p class="tiny dim" style="margin:4px 0 0">Finished games on this device (kept in the browser${sharing() ? '; sharing is on, so finished games also go to the project' : ', nothing is sent anywhere'}):</p>
        <div class="scroll-box stack" style="gap:3px;max-height:200px">${list.map((x, i) => `<div class="row" style="justify-content:space-between;gap:6px"><span class="tiny">${esc(who(x))} · ${esc(res(x.end))} · ${esc((x.at || '').slice(0, 16).replace('T', ' '))}</span><button class="btn small" data-rp-watch="${i}">Watch</button></div>`).join('')}</div>
        <div class="row" style="gap:6px"><button class="btn small" data-rp="export" data-tip="All finished games as one file, one replay per line (JSON Lines): the log for learning from played games">Export ${list.length} game log(s)</button>
        <button class="btn small" data-rp="clear">Clear</button></div>`;
    }
    el.innerHTML = html;
  }
  async function onReplayClick(b) {
    const R = ui.replay, a = b.dataset.rp;
    if (b.dataset.rpWatch != null) { const x = recent()[+b.dataset.rpWatch]; if (x) enterReplay(await decodeRecord(x.code)); return; }
    if (a === 'start') seek(0); else if (a === 'back') seek(R.k - 1); else if (a === 'fwd') seek(R.k + 1); else if (a === 'end') seek(R.r.length);
    else if (a === 'play') playReplay(!R.timer);
    else if (a === 'exit') { stopReplay(); newMatch(); }
    else if (a === 'watch-current') enterReplay(JSON.parse(JSON.stringify(ui.rec)));
    else if (a === 'link') {
      const url = await replayLink(R ? R.rec : ui.rec);
      try { await navigator.clipboard.writeText(url); b.textContent = 'Copied'; } catch { prompt('Replay link:', url); }
    } else if (a === 'download') download(`replay-seed${ui.rec.seed}-${Date.now()}.asglr`, await encodeRecord(ui.rec));
    else if (a === 'export') {
      const lines = await Promise.all(recent().map(async x => JSON.stringify(await decodeRecord(x.code))));
      download(`asgl-game-logs-${new Date().toISOString().slice(0, 10)}.jsonl`, lines.join('\n') + '\n', 'application/x-ndjson');
    } else if (a === 'clear') { if (confirm('Delete the saved games on this device?')) { localStorage.removeItem(RECENT_KEY); renderReplay(); } }
  }

  // ------------------------------------------------------------------ panels
  function refresh() {
    fillCamUnits();
    const s = app.match; if (!s) return;
    updateSites();
    renderHud(s); renderCoach(s); renderDock(s); renderSelection(s); renderRecap(s); renderAI(s); renderLog(s); renderResult(s); renderBanner(s);
    draw();
  }

  function renderHud(s) {
    const chip = p => {
      const pl = s.players[p], base = baseOf(s, p), you = p === humanSide();
      const name = ui.duel ? `${ui.duel.names[p]}${you ? ' (you)' : ''}` : you ? 'You' : pl.controller === 'human' ? `Player ${p + 1}` : POLICIES[app.policies[p]]?.name || 'AI';
      const hp = base ? base.hp : 0;
      return `<div class="hud-p ${s.active === p && !s.result ? 'active' : ''}" style="--c:${COLORS.p[p]}" data-tip="Player ${p + 1}${pl.controller === 'ai' ? (POLICIES[app.policies[p]]?.trained ? ` · ${POLICIES[app.policies[p]].name}: a trained model (DQN)` : ` · ${POLICIES[app.policies[p]]?.name || 'AI'}: scripted (fixed rules, not a trained model)`) : ''}\nScore ${score(s, p).toFixed(0)} = Base HP + 0.5 × unit and structure value + 0.02 × Gold\nBarracks ${countKind(s, p, 'barracks')}/2 · Towers ${countKind(s, p, 'tower')}/3">
        <div class="hud-name"><span class="dot"></span><b>${esc(name)}</b>${pl.controller === 'ai' ? `<span class="tiny dim">${POLICIES[app.policies[p]]?.trained ? 'trained DQN' : 'scripted'}</span>` : ''}</div>
        <div class="hud-stats">
          <span class="g" data-tip="Gold (income last phase: +${pl.lastIncome})">${icon('gold')}${pl.gold}<i class="inc">+${pl.lastIncome}</i></span>
          <span data-tip="Workers (incl. queued) / 12">${icon('worker')}${countKind(s, p, 'worker')}</span>
          <span data-tip="Soldiers (incl. queued) / 12">${icon('soldier')}${countKind(s, p, 'soldier')}</span>
          <span class="hide-xs" data-tip="Barracks · Towers">${icon('barracks')}${countKind(s, p, 'barracks')}·${countKind(s, p, 'tower')}</span>
        </div>
        <div class="hpbar mini" data-tip="Base HP ${hp}/300"><i style="width:${hp / 3}%"></i></div>
      </div>`;
    };
    const N = s.cfg.dynamicObstacles.everyNTurns;
    const next = s.cfg.dynamicObstacles.enabled ? (N - (s.turn % N)) % N : null;
    if (ui.winOn && winProb(s) == null) loadWinProb().then(ok => ok && app.match && renderHud(app.match));
    const phaseTxt = s.result ? 'Match over' : s.active === humanSide() ? 'Your phase' : `Player ${s.active + 1}'s phase`;
    $('#pg-hud', root).innerHTML = `
      ${chip(0)}
      <div class="hud-turn" data-tip="A turn = your phase, then the opponent's phase.\nMap version v${s.map.version}${next !== null ? `\nEvery ${N}th turn up to 3 cells toggle (obstacles).` : ''}">
        <div class="tb">Turn <b>${s.turn}</b><span class="dim">/${s.cfg.match.turnLimit}</span></div>
        <div class="phase-pills"><span class="on p0"></span><span class="${s.active === 1 ? 'on p1' : ''}"></span></div>
        <div class="tiny ${s.active === 0 ? 'c-blue' : 'c-red'}">${phaseTxt}</div>
        ${next !== null ? `<div class="tiny dim hide-xs">map change ${next === 0 ? 'this turn' : `in ${next}`}</div>` : ''}
        ${winMeter(s)}
      </div>
      ${chip(1)}
      <div class="hud-btns">
        <button class="btn icon" id="pg-sound" data-tip="Sound and ambience (off by default)">${soundOn() ? '🔊' : '🔇'}</button>
        <button class="btn icon" id="pg-ask" data-tip="Coach (extra): what would the trained model do in your place now, and why?">${icon('brain')}</button>
        <button class="btn icon" id="pg-help" data-tip="How to play">${icon('info')}</button>
        <button class="btn icon" id="pg-setup-btn" data-tip="Match setup: seed, opponent, spectator mode">${icon('grid')}</button>
      </div>`;
  }

  /** The single most useful next step for a human, given the state. */
  function coach(s) {
    const me = humanSide();
    if (ui.replay) return { tone: 'info', text: `Replay: phase ${ui.replay.k} of ${ui.replay.r.length}, turn ${s.turn}. Use the Replay card to step, play or jump; nothing you do changes it.` };
    if (s.result) return { tone: 'ok', text: 'The match is over. Start a new one from the result card or the setup button.' };
    if (me < 0) return { tone: 'info', text: `Spectating: ${POLICIES[app.policies[0]].name} (blue) against ${POLICIES[app.policies[1]].name} (red). ${[0, 1].map(p => `${POLICIES[app.policies[p]].name}: ${POLICIES[app.policies[p]]?.trained ? 'a trained model' : 'scripted rules'}`).join(' · ')}.`, spectator: true };
    if (ui.duel && s.active !== me) return { tone: 'wait', text: `<b>${esc(ui.duel.names[s.active])}</b> is playing their phase… (a duel with a friend: Friends tab for the chat)` };
    if (s.active !== me || ui.aiBusy) return { tone: 'wait', text: `${POLICIES[app.policies[s.active]]?.name || 'The opponent'} is playing its phase…` };
    const left = commandsLeft(s, me);
    if (ui.mode.startsWith('build')) return { tone: 'info', text: `Tap a <b>green</b> cell for the ${ui.mode === 'build-tower' ? 'Tower' : 'Barracks'}. The nearest Worker walks there and builds it. Esc or the button again cancels.` };
    const units = selUnits();
    if (units.length) {
      const w = units.some(u => u.kind === 'worker');
      const tap = ui.pointerType === 'touch' ? 'Tap a cell to preview, tap again to confirm' : 'Hover to preview the route, click to confirm';
      return { tone: 'info', text: `${units.length > 1 ? `<b>${units.length} units</b> selected (one order for all)` : `<b>${KIND_NAME[units[0].kind]} #${units[0].id}</b> selected`}. ${tap}: an empty cell to move${w ? ', a <span class="c-gold">Gold node</span> to harvest' : ''}, a <span class="c-red">red</span> unit or building to attack.` };
    }
    if (left <= 0) return { tone: 'go', text: '<b>All 3 orders are planned.</b> Press <b>End Phase</b>: your units move and fight, then the opponent plays.' };
    const pl = s.players[me], base = baseOf(s, me);
    const threat = own(s, opponent(me), 'soldier').filter(e => manhattan(e.cell, base.cell, s.map.width) <= 5);
    if (threat.length) return { tone: 'warn', text: `<b>${threat.length} enemy Soldier(s) near your Base!</b> Select your Soldiers and attack them, or build a Tower (120) close to the Base.`, act: own(s, me, 'soldier').length ? ['soldiers', 'Select all Soldiers'] : ['build-tower', 'Build a Tower'] };
    const idle = idleWorkers(s);
    if (idle.length) return { tone: 'info', text: `<b>${idle.length} idle Worker${idle.length > 1 ? 's' : ''}</b> (pulsing ring). Select and tap a <span class="c-gold">Gold node</span>: +10 Gold every phase, and it keeps harvesting on its own.`, act: ['idle', idle.length > 1 ? 'Select idle Workers' : 'Select idle Worker'] };
    const barracks = own(s, me, 'barracks'), pendingK = countKind(s, me, 'barracks');
    if (!pendingK && pl.gold >= s.cfg.structures.barracks.cost) return { tone: 'info', text: 'Next: build a <b>Barracks</b> (150 Gold). You need it to train Soldiers.', act: ['build-barracks', 'Build Barracks'] };
    if (!pendingK) return { tone: 'info', text: `Save Gold for a Barracks (150). You have ${pl.gold}; train a Worker (50) to earn faster.` };
    if (!barracks.some(b => !b.building)) return { tone: 'info', text: 'Your Barracks is on its way: the Worker walks to the site, builds, and it is ready the phase after. Meanwhile, keep your Workers harvesting.' };
    const soldiers = own(s, me, 'soldier');
    if (soldiers.length >= 3) return { tone: 'go', text: `You have <b>${soldiers.length} Soldiers</b>. Select them all and tap the <span class="c-red">red Base</span> to attack. It takes several turns to walk there; the order keeps running.`, act: ['soldiers', 'Select all Soldiers'] };
    if (pl.gold >= s.cfg.units.soldier.cost) return { tone: 'info', text: 'Train <b>Soldiers</b> (80) at your Barracks. One appears next to it each phase.', act: ['train-soldier', 'Train Soldier'] };
    return { tone: 'info', text: 'Orders keep running by themselves. When you have nothing to change, press <b>End Phase</b>.' };
  }

  function renderCoach(s) {
    const c = coach(s);
    const act = c.act ? `<button class="btn small" data-coach="${c.act[0]}">${esc(c.act[1])}</button>` : '';
    const spec = c.spectator ? `<span class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn small" id="pg-play">${ui.running ? icon('pause') + 'Pause' : icon('play') + 'Play'}</button><button class="btn small" id="pg-step">${icon('step')}Step</button><label class="toggle tiny" data-tip="Continuous play: a new match (new seed) starts by itself after each one ends, until you turn this off"><input type="checkbox" id="pg-loop"${ui.loop ? ' checked' : ''}>Non-stop${ui.loop && ui.loopN ? ` · ${ui.loopN} played · B ${ui.loopScore[0]} / R ${ui.loopScore[1]} / D ${ui.loopScore[2]}` : ''}</label>
      <input type="range" id="pg-speed" min="0" max="4" value="${app.settings.speed}" style="width:80px" aria-label="Speed"></span>` : '';
    $('#pg-coach', root).className = `coach glass tone-${c.tone}`;
    $('#pg-coach', root).innerHTML = `<span class="coach-ic">${icon(c.tone === 'warn' ? 'alert' : c.tone === 'wait' ? 'clock' : c.tone === 'go' ? 'arrow' : 'spark')}</span><span class="coach-t">${c.text}</span>${act}${spec}`;
  }

  function renderDock(s) {
    const el = $('#pg-dock', root);
    const me = humanSide();
    if (me < 0) { el.innerHTML = `<p class="small" style="margin:0">Spectator mode: ${[0, 1].some(p => POLICIES[app.policies[p]]?.trained) ? 'a trained model is playing' : 'both sides are scripted'}. Use Play / Step above the board, or open the setup to play yourself.</p>`; return; }
    const pl = s.players[me], limit = commandLimit(s, me);
    const left = s.active === me ? commandsLeft(s, me) : limit;
    const none = !canCommand() ? 'Wait for your phase' : left <= 0 ? 'All 3 orders used — press End Phase' : '';
    const U = s.cfg.units, B = s.cfg.structures;
    const buildWhy = k => none || (countKind(s, me, k) >= B[k].limit ? `limit of ${B[k].limit} reached`
      : pl.gold < B[k].cost ? `needs ${B[k].cost} Gold, you have ${pl.gold}` : !builderCandidates().length ? 'no free Worker' : '');
    const trainWhy = k => none || (k === 'soldier' && !own(s, me, 'barracks').some(x => !x.building) ? 'build a Barracks first'
      : countKind(s, me, k) >= U[k].limit ? `limit of ${U[k].limit} reached` : pl.gold < U[k].cost ? `needs ${U[k].cost} Gold, you have ${pl.gold}` : '');
    const why = { barracks: buildWhy('barracks'), tower: buildWhy('tower'), worker: trainWhy('worker'), soldier: trainWhy('soldier') };
    const btn = (attrs, ic, name, cost, kbd, w, tip, active) =>
      `<button class="btn cmd ${active ? 'active' : ''}" ${attrs} ${w ? 'aria-disabled="true"' : ''} data-tip="${esc(w ? `${name}: ${w}` : tip)}">${icon(ic)}<span class="cn">${name}</span><span class="cc">${cost}</span><span class="kbd">${kbd}</span></button>`;
    const slots = Array.from({ length: limit }, (_, k) => {
      const c = ui.phaseCmds[k];
      return c ? `<div class="slot used"><span class="sn">${k + 1}</span><span class="st">${esc(c.text)}</span>${canCommand() ? `<button class="slot-x" data-undo="${k}" data-tip="Undo this order (Gold is refunded)" aria-label="Undo order ${k + 1}">${icon('x')}</button>` : ''}</div>`
        : `<div class="slot free"><span class="sn">${k + 1}</span><span class="st">free</span></div>`;
    }).join('');
    const n = ui.notice;
    const noticeHtml = n ? (n.info ? `<div class="notice info">${icon('info')}<span>${esc(n.text)}</span></div>` : n.ok ? `<div class="notice ok">${icon('check')}<span>${esc(n.text)}</span></div>`
      : `<div class="notice err">${icon('alert')}<span>${n.reason ? `<b>${REASON_TEXT[n.reason] || n.reason}</b>${n.text ? ' — ' : ''}` : ''}${n.text ? esc(n.text) : ''}</span></div>`) : '';
    const ready = canCommand() && left <= 0;
    el.innerHTML = `
      <div class="dock-head"><b>Orders this phase</b><span class="small dim" data-tip="Each order (move, attack, harvest, build, train) costs 1 of 3. A group of selected units counts once. Orders keep running on later turns for free. Rejected orders cost nothing.">${left} of ${limit} free ${icon('info')}</span></div>
      <div class="slots">${slots}</div>
      <div class="cmd-grid4">
        ${btn('data-mode="build-barracks"', 'barracks', 'Barracks', B.barracks.cost, 'B', why.barracks, 'Build a Barracks: press, then tap a green cell. The nearest Worker builds it.', ui.mode === 'build-barracks')}
        ${btn('data-mode="build-tower"', 'tower', 'Tower', B.tower.cost, 'T', why.tower, 'Build a Tower (shoots 12 dmg, range 3): press, then tap a green cell.', ui.mode === 'build-tower')}
        ${btn('data-act="train-worker"', 'worker', 'Worker', U.worker.cost, 'W', why.worker, 'The Base trains a Worker. It appears next to the Base next phase.')}
        ${btn('data-act="train-soldier"', 'soldier', 'Soldier', U.soldier.cost, 'S', why.soldier, 'A Barracks trains a Soldier. It appears next to it next phase.')}
      </div>
      ${noticeHtml}
      <button class="btn primary block end ${ready ? 'pulse' : ''}" id="pg-end" ${canCommand() ? '' : 'disabled'}>${ui.aiBusy ? 'Opponent is playing…' : s.result ? 'Match over' : !canCommand() ? 'Waiting…' : ui.phaseCmds.length ? 'End Phase — units move' : 'End Phase'}<span class="kbd">Enter</span></button>`;
  }

  function renderSelection(s) {
    const el = $('#pg-sel', root);
    const ents = selEntities(), me = humanSide();
    const quick = me >= 0 ? `<div class="quick">
        <button class="btn small" data-group="idle" ${idleWorkers(s).length ? '' : 'disabled'}>${icon('worker')}Idle Workers <b>${idleWorkers(s).length}</b></button>
        <button class="btn small" data-group="workers">${icon('worker')}All Workers <b>${own(s, me, 'worker').length}</b></button>
        <button class="btn small" data-group="soldiers">${icon('soldier')}All Soldiers <b>${own(s, me, 'soldier').length}</b></button>
        <button class="btn small ${ui.multi ? 'active' : ''}" data-act="multi" data-tip="When on, tapping your units adds them to the group (same as Shift-click)">${icon('layers')}Group tap</button>
      </div>` : '';
    if (!ents.length) {
      el.innerHTML = `<div class="card-head"><h2>${icon('eye')} Select</h2></div>${quick}<p class="tiny dim" style="margin:8px 0 0">Or tap a unit on the board. Shift-click (or Group tap) adds units to a group.</p>`;
      return;
    }
    if (ents.length > 1) {
      el.innerHTML = `<div class="card-head"><h2>${icon('eye')} Group of ${ents.length}</h2><button class="btn small ghost" data-act="deselect">${icon('x')}Clear</button></div>
        <div class="row">${ents.map(e => `<span class="badge ${e.owner ? 'red' : 'blue'}">${KIND_NAME[e.kind]} #${e.id} · ${e.hp}HP</span>`).join('')}</div>${quick}`;
      return;
    }
    const e = ents[0];
    const spec = s.cfg.units[e.kind] || s.cfg.structures[e.kind];
    const st = isUnit(e) ? unitStatus(s, e) : null;
    const status = e.order ? describeOrder(s, e) : isUnit(e) ? (st === 'harvest' ? 'harvesting (next to Gold)' : st === 'idle' ? 'idle — give it an order' : 'waiting') : e.building ? 'under construction, ready next phase' : e.training ? `training ${e.training}${e.queue > 1 ? ` (${e.queue} queued)` : ''}` : '—';
    el.innerHTML = `
      <div class="sel-head" style="--c:${COLORS.p[e.owner]}">
        <div class="sel-icon">${icon(KIND_ICON[e.kind])}</div>
        <div style="flex:1"><b>${KIND_NAME[e.kind]} #${e.id}</b><div class="small dim">${e.owner === me ? 'Yours' : `Player ${e.owner + 1}`} · ${esc(status)}</div></div>
        <button class="btn small ghost" data-act="deselect">${icon('x')}</button>
      </div>
      <div class="hpbar" style="--c:${e.hp / e.maxHp > 0.5 ? COLORS.green : COLORS.gold}"><i style="width:${100 * e.hp / e.maxHp}%"></i></div>
      <div class="pill-stats"><span>HP ${e.hp}/${e.maxHp}</span>${spec.attack ? `<span>attack ${spec.attack}</span><span>range ${spec.range}</span>` : ''}${spec.move ? `<span>move ${spec.move}/phase</span>` : ''}${e.kind === 'worker' ? `<span>harvest 10/phase</span>` : ''}${isUnit(e) && e.route.length ? `<span>${Math.ceil(e.route.length / spec.move)} turn(s) to go</span>` : ''}</div>
      ${e.owner === me && e.kind === 'base' ? `<button class="btn small" data-act="train-worker" style="margin-top:8px">${icon('worker')}Train Worker 50</button>` : ''}
      ${e.owner === me && e.kind === 'barracks' && !e.building ? `<button class="btn small" data-act="train-soldier" style="margin-top:8px">${icon('soldier')}Train Soldier 80</button>` : ''}
      ${quick}`;
  }

  function describeOrder(s, e) {
    const o = e.order;
    switch (o.type) {
      case 'move': return `moving to ${fmtCell(s, o.dest)}`;
      case 'harvest': return `harvesting ${fmtCell(s, o.node)}`;
      case 'build': return `going to build a ${o.structure}`;
      case 'attack': { const t = entityById(s, o.targetId); return `attacking ${t ? label(t) : 'target'}`; }
      case 'defend': return 'defending the Base';
      case 'retreat': return 'retreating';
    }
    return o.type;
  }

  function renderRecap(s) {
    const el = $('#pg-recap', root);
    if (humanSide() < 0) { el.style.display = 'none'; return; }
    el.style.display = '';
    const r = ui.recap;
    if (!r) { el.innerHTML = `<div class="card-head"><h2>${icon('clock')} Since your last phase</h2></div><p class="small" style="margin:0">After you press End Phase, this card tells you what moved, what was built and what the opponent did.</p>`; return; }
    const ic = { build: 'barracks', train: 'worker', combat: 'sword', route: 'route', map: 'wall', resource: 'gold', delay: 'clock', ai: 'brain', result: 'flag' };
    const items = r.evs.filter(e => e.type !== 'ai').slice(-7);
    el.innerHTML = `<div class="card-head"><h2>${icon('clock')} Since your last phase</h2><span class="tiny dim">turn ${r.turn}</span></div>
      ${r.action ? `<div class="small" style="margin-bottom:6px"><span class="badge red">${esc(r.policy)}</span> chose <span class="mono">${r.action}</span></div>` : ''}
      ${r.lost ? `<div class="notice err" style="margin-bottom:6px">${icon('alert')}<span>You lost ${r.lost} unit(s) or building(s).</span></div>` : ''}
      ${(ui.orderEnds || []).length ? `<div class="small recap" style="margin-bottom:6px"><b>Orders finished</b>${ui.orderEnds.slice(-6).map(o => `<div class="ri ${o.kind === 'warn' ? 'warn' : 'p0'}">${icon(o.kind === 'warn' ? 'alert' : 'check')}<span>${esc(o.text)}</span></div>`).join('')}</div>` : ''}
      <div class="recap">${items.length ? items.map(e => `<div class="ri ${e.player === 0 ? 'p0' : e.player === 1 ? 'p1' : ''}">${icon(ic[e.type] || 'info')}<span>${esc(e.text)}</span></div>`).join('') : '<p class="small dim" style="margin:0">Nothing special happened: units kept walking and harvesting.</p>'}</div>`;
  }

  function renderAI(s) {
    const el = $('#pg-ai', root);
    const rows = [0, 1].filter(p => ui.lastAI[p]).map(p => {
      const d = ui.lastAI[p];
      return `<div style="margin-top:6px"><div class="row small"><span class="badge ${p ? 'red' : 'blue'}">P${p + 1} · ${esc(d.policy)}</span><span class="mono">${ACTIONS[d.executed]}</span><span class="dim">turn ${d.turn}</span></div>
        <div class="ai-mini">${ACTIONS.map((a, i) => `<span class="${d.mask[i] ? 'valid' : ''} ${i === d.executed ? 'chosen' : ''}" data-tip="${i} ${a}: ${d.mask[i] ? 'valid' : 'invalid'} in that state">${i}</span>`).join('')}</div></div>`;
    }).join('');
    el.innerHTML = `<summary>${icon('brain')} Opponent's strategic action ${icon('chev', 'chev')}</summary><div class="log-list" style="max-height:none">
      ${rows || '<p class="small">The scripted opponent picks one of 10 strategic actions per phase (1 order), and the Action Executor turns it into orders for many units.</p>'}
      <p class="tiny dim" style="margin:8px 0 0">${Object.values(app.policies).some(id => POLICIES[id]?.trained) ? 'Includes the DQN trained in this browser (not the project\'s SB3 model).' : 'Scripted rule-based policy (SRS Table 11), not a trained model.'} <a href="#ai">AI Lab →</a></p></div>`;
  }

  function renderLog(s) {
    $('#pg-log-list', root).innerHTML = s.events.slice(-80).reverse().map(e => `<div class="log-item ${e.player >= 0 ? 'p' + e.player : ''} ${e.type}"><span class="t">T${e.turn}</span><span>${esc(e.text)}</span></div>`).join('');
    $('#pg-log-count', root).textContent = s.events.length;
  }

  function renderResult(s) {
    const ov = $('#pg-overlay', root);
    if (!s.result) { ov.classList.remove('show'); return; }
    const r = s.result;
    const me = humanSide();
    const who = r.winner < 0 ? 'Draw' : me >= 0 ? (r.winner === me ? 'You win!' : 'You lost') : `Player ${r.winner + 1} wins`;
    const why = r.reason === 'base_destroyed' ? 'A Base was destroyed' : `Turn limit reached — score ${r.scores.map(x => x.toFixed(0)).join(' : ')}`;
    ov.innerHTML = `<div class="glass result-card">
      <h2 style="color:${r.winner < 0 ? 'var(--gold)' : COLORS.p[r.winner]}">${icon('flag')}${who}</h2>
      <p>${why} · turn ${r.turn}</p>${learnLine()}${app.settings.spectator && ui.loop ? `<p class="small">${icon('restart')} Continuous play: the next match starts in a moment…</p>` : ''}
      <div class="kv" style="text-align:left">${[0, 1].map(p => `<dt>P${p + 1} Gold harvested</dt><dd>${s.players[p].stats.goldHarvested}</dd><dt>P${p + 1} units trained / kills</dt><dd>${s.players[p].stats.unitsTrained} / ${s.players[p].stats.kills}</dd>`).join('')}</div>
      <div class="row" style="justify-content:center;margin-top:12px"><button class="btn primary" data-act="restart">${icon('restart')}New match</button><button class="btn" data-act="dismiss">View board</button></div></div>`;
    ov.classList.add('show');
  }

  function learnLine() {
    const L = ui.learned;
    if (!L) return '';
    if (L.pending) return `<p class="small">${icon('cpu')} Your model is learning from this game…</p>`;
    if (L.error) return `<p class="small" style="color:var(--bad)">Learning from this game failed: ${esc(L.error)}</p>`;
    return `<p class="small" style="color:var(--good)">${icon('cpu')} <b>Your model learned from this game</b>: ${L.decisions - (L.yours || 0)} decisions of the opponent and ${L.yours || 0} of your own phases (to imitate you), ${L.updates} training steps (${L.games} game${L.games === 1 ? '' : 's'} so far). Pick <b>Browser DQN</b> as the opponent to play the improved model.</p>`;
  }

  function renderBanner(s) {
    const banner = $('#pg-banner', root);
    const text = s.result ? '' : ui.aiBusy ? `${POLICIES[app.policies[s.active]]?.name} is playing…` : '';
    banner.textContent = text;
    banner.style.opacity = text ? 1 : 0;
  }

  // ------------------------------------------------------------------ tutorial
  function showTutorial(step) {
    ui.tutStep = step;
    const el = $('#pg-tut', root);
    if (step < 0 || step >= TUTORIAL.length) {
      el.classList.remove('show');
      try { localStorage.setItem(TUTORIAL_KEY, '1'); } catch { /* storage unavailable */ }
      return;
    }
    const [ic, title, body] = TUTORIAL[step];
    el.innerHTML = `<div class="glass tut-card" role="dialog" aria-modal="true" aria-label="How to play">
      <div class="tut-ic">${icon(ic)}</div>
      <div class="tiny dim">How to play · ${step + 1} of ${TUTORIAL.length}</div>
      <h2>${title}</h2><p>${body}</p>
      <div class="tut-dots">${TUTORIAL.map((_, i) => `<i class="${i === step ? 'on' : ''}"></i>`).join('')}</div>
      <div class="row" style="justify-content:space-between">
        <button class="btn ghost" data-tut="skip">Skip</button>
        <span class="row">${step ? '<button class="btn" data-tut="back">Back</button>' : ''}<button class="btn primary" data-tut="next">${step === TUTORIAL.length - 1 ? 'Start playing' : 'Next'}</button></span>
      </div></div>`;
    el.classList.add('show');
  }

  // ------------------------------------------------------------------ events
  canvas.addEventListener('pointermove', ev => {
    ui.pointerType = ev.pointerType || 'mouse';
    if (cam3() && onGesture(ev) && gest.moved) return;
    if (ui.pointerType === 'touch') return;
    const c = cellFromEvent(ev);
    if (c !== ui.hover) { ui.hover = c; canvas.dataset.tip = app.match ? describeCell(app.match, c) : ''; draw(); }
  });
  canvas.addEventListener('pointerleave', () => { if (ui.pointerType !== 'touch') { ui.hover = -1; canvas.dataset.tip = ''; draw(); } });
  canvas.addEventListener('pointerdown', ev => {
    ui.pointerType = ev.pointerType || 'mouse';
    if (!cam3()) return;
    if (gest.pts.size === 0) { gest.moved = false; gest.travel = 0; }
    gest.pts.set(ev.pointerId, rel(ev));
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* not capturable */ }
  });
  const endGesture = ev => {
    if (!gest.pts.delete(ev.pointerId)) return;
    if (gest.moved) gest.eatClick = true;
    if (gest.pts.size === 0) gest.travel = 0;
  };
  canvas.addEventListener('pointerup', endGesture);
  canvas.addEventListener('pointercancel', endGesture);
  canvas.addEventListener('wheel', ev => {
    if (!cam3() || !app.match) return;
    ev.preventDefault();
    if (GL()) { if (ev.ctrlKey) glView.tilt(-ev.deltaY * 0.002); else glView.zoom(Math.exp(-ev.deltaY * 0.0015)); return; }
    zoomAt(...rel(ev), Math.exp(-ev.deltaY * 0.0015));
    draw();
  }, { passive: false });
  canvas.addEventListener('click', ev => { if (gest.eatClick) { gest.eatClick = false; ev.stopImmediatePropagation(); } }, true);
  canvas.addEventListener('click', onClick);
  $('#pg-camunit', root).addEventListener('change', ev => {
    const id = +ev.target.value;
    if (!ev.target.value) { if (GL() && glView.mode !== 'orbit') glView.camera('home'); fillCamUnits(); return; }
    ui.sel = [id]; refresh();
    if (GL() && glView.mode === 'pov' ) glView.camera('home');
    camera('pov'); fillCamUnits();
  });
  $('#pg-cam', root).addEventListener('click', ev => { const b = ev.target.closest('[data-cam]'); if (b) { ev.stopPropagation(); camera(b.dataset.cam); } });
  canvas.addEventListener('contextmenu', ev => { ev.preventDefault(); ui.sel = []; ui.mode = 'auto'; refresh(); });

  function toggleMode(mode) { ui.mode = ui.mode === mode ? 'auto' : mode; ui.notice = null; refresh(); }
  /** A button with aria-disabled still receives the click so the reason can be shown. */
  function blockedReason(b) {
    if (b.getAttribute('aria-disabled') !== 'true') return false;
    ui.notice = { ok: false, reason: REASONS.INVALID_TARGET, text: b.dataset.tip }; refresh(); return true;
  }

  root.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.rp || b.dataset.rpWatch != null) { onReplayClick(b).catch(e => { ui.notice = { ok: false, text: 'Replay: ' + e.message }; refresh(); }); return; }
    if (b.id === 'pg-end') return humanEndPhase();
    if (b.dataset.undo != null) return undo(+b.dataset.undo);
    if (b.dataset.tut) {
      const t = b.dataset.tut;
      return showTutorial(t === 'skip' ? -1 : t === 'back' ? ui.tutStep - 1 : ui.tutStep + 1);
    }
    if (b.dataset.group) return selectGroup(b.dataset.group);
    if (b.dataset.coach) {
      const a = b.dataset.coach;
      if (a.startsWith('build')) return $(`[data-mode="${a}"]`, root)?.click();
      if (a === 'train-soldier') return trainUnit('soldier');
      return selectGroup(a);
    }
    if (b.dataset.mode) { if (blockedReason(b)) return; return toggleMode(b.dataset.mode); }
    const act = b.dataset.act;
    if (act === 'train-worker') { if (!blockedReason(b)) trainUnit('worker'); }
    if (act === 'train-soldier') { if (!blockedReason(b)) trainUnit('soldier'); }
    if (act === 'deselect') { ui.sel = []; ui.mode = 'auto'; refresh(); }
    if (act === 'multi') { ui.multi = !ui.multi; refresh(); }
    if (act === 'restart') newMatch();
    if (act === 'dismiss') $('#pg-overlay', root).classList.remove('show');
    if (b.id === 'pg-sound') { setSound(!soundOn()); b.textContent = soundOn() ? '🔊' : '🔇'; return; }
    if (b.id === 'pg-help') showTutorial(0);
    if (b.id === 'pg-ask') askCoach();
    if (b.id === 'pg-matched') loadBotRatings().then(() => {
      const ids = Object.keys(POLICIES).filter(id => !POLICIES[id].trained || id.startsWith('model:'));
      const id = matchedOpponent(ids); if (id) $('#pg-opp', root).value = id;
      $('#pg-elo', root).textContent = `Your rating ${myRating().r} (${myRating().n} games) · ${POLICIES[id]?.name} is rated ${botRating(id)}.`;
    });
    if (b.id === 'pg-setup-btn') { syncSetup(); $('#pg-setup', root).showModal(); }
    if (b.id === 'pg-setup-close') $('#pg-setup', root).close();
    if (b.id === 'pg-dice') $('#pg-seed', root).value = Math.floor(Math.random() * 100000);
    if (b.id === 'pg-new') { readSetup(); $('#pg-setup', root).close(); newMatch(); }
    if (b.id === 'pg-fs') toggleFullscreen($('.board-wrap', root));
    if (b.id === 'pg-play') { ui.running = !ui.running; if (ui.running && !app.match.result) scheduleAI(50); else { clearTimeout(ui.timer); ui.aiBusy = false; } refresh(); }
    if (b.id === 'pg-step') { ui.running = false; clearTimeout(ui.timer); ui.aiBusy = false; aiTurn(); }
  });
  root.addEventListener('input', e => { if (e.target.id === 'pg-speed') app.settings.speed = +e.target.value; });
  root.addEventListener('change', e => { if (e.target.id === 'pg-winmeter') { ui.winOn = e.target.checked; localStorage.setItem('asgl.winmeter', ui.winOn ? '1' : '0'); if (app.match) renderHud(app.match); } });
  root.addEventListener('change', e => { if (e.target.id === 'pg-share') { setSharing(e.target.checked); renderReplay(); } if (e.target.id === 'pg-learn') { setLearning(e.target.checked); renderReplay(); } if (e.target.id === 'pg-loop') { ui.loop = e.target.checked; ui.loopN = 0; ui.loopScore = [0, 0, 0]; if (ui.loop && app.match?.result) newMatch(); refresh(); } });
  root.addEventListener('input', e => { if (e.target.id === 'pg-rp-slider') { const k = +e.target.value; playReplay(false); seek(k); } });
  root.addEventListener('change', e => {
    if (e.target.id === 'pg-rp-file' && e.target.files[0]) {
      e.target.files[0].text().then(decodeRecord).then(enterReplay).catch(err => { ui.notice = { ok: false, text: 'Replay: ' + err.message }; refresh(); });
    }
    if (e.target.id === 'pg-spectator') $('#pg-p1pol-wrap', root).style.display = e.target.checked ? '' : 'none';
    if (e.target.id === 'pg-routes') { ui.showRoutes = e.target.checked; draw(); }
    if (e.target.id === 'pg-3d') { app.settings.view3d = e.target.checked; if (e.target.checked) { app.settings.gl = false; $('#pg-gl', root).checked = false; } syncView3d(); draw(); }
    if (e.target.id === 'pg-gl') { app.settings.gl = e.target.checked; if (e.target.checked) { app.settings.view3d = false; $('#pg-3d', root).checked = false; } syncView3d(); draw(); }
  });

  function syncSetup() {
    const st = app.settings;
    const opts = Object.entries(POLICIES).map(([id, p]) => `<option value="${id}">${esc(p.name)}${p.trained ? ' (trained here)' : ''}</option>`).join('');
    $('#pg-opp', root).innerHTML = opts; $('#pg-p1pol', root).innerHTML = opts;
    $('#pg-turns', root).value = String(st.turnLimit || 200);
    $('#pg-seed', root).value = st.seed; $('#pg-opp', root).value = st.opponent; $('#pg-dyn', root).checked = st.dynamic;
    $('#pg-spectator', root).checked = st.spectator; $('#pg-p1pol', root).value = st.p1policy; $('#pg-routes', root).checked = ui.showRoutes; $('#pg-3d', root).checked = !!st.view3d; $('#pg-gl', root).checked = !!st.gl; syncView3d();
    $('#pg-p1pol-wrap', root).style.display = st.spectator ? '' : 'none';
  }
  function readSetup() {
    const st = app.settings;
    st.seed = Math.max(0, parseInt($('#pg-seed', root).value, 10) || 0);
    st.opponent = $('#pg-opp', root).value;
    st.dynamic = $('#pg-dyn', root).checked;
    st.spectator = $('#pg-spectator', root).checked;
    st.p1policy = $('#pg-p1pol', root).value;
    st.turnLimit = +$('#pg-turns', root).value || 200;
  }

  document.addEventListener('keydown', ev => {
    if (app.view !== 'playground' || ev.target.closest('input,select,textarea,dialog')) return;
    if ($('#pg-tut', root).classList.contains('show')) { if (ev.key === 'Escape') showTutorial(-1); return; }
    const k = ev.key.toLowerCase();
    if (k === 'enter') { ev.preventDefault(); humanEndPhase(); }
    else if (k === 'escape') { ui.sel = []; ui.mode = 'auto'; ui.touchPreview = -1; ui.multi = false; refresh(); }
    else if ((ev.ctrlKey || ev.metaKey) && k === 'z') { ev.preventDefault(); undo(ui.phaseCmds.length - 1); }
    else if (k === 'b' || k === 't') $(`[data-mode="build-${k === 'b' ? 'barracks' : 'tower'}"]`, root)?.click();
    else if (k === 'w') $('[data-act="train-worker"]', root)?.click();
    else if (k === 's') $('[data-act="train-soldier"]', root)?.click();
    else if (k === 'i') selectGroup('idle');
    else if (cam3() && (k === 'q' || k === 'e')) camera(k === 'q' ? 'left' : 'right');
    else if (cam3() && (k === '+' || k === '=' || k === '-')) camera(k === '-' ? 'out' : 'in');
    else if (cam3() && k === 'f') camera('focus');
    else if (cam3() && k === 'v') camera('top');
    else if (cam3() && k === 'h') camera('home');
    else if (GL() && k === 'g') camera('follow');
    else if (GL() && k === 'o') camera('pov');
  });

  root.addEventListener('pointerdown', wakeSound, { once: true });             // audio may start only after a gesture
  new ResizeObserver(() => draw()).observe($('.board-frame', root));
  if (cam3()) syncView3d();                                         // ?view=3d or ?view=gl
  newMatch();
  const replayParam = new URLSearchParams(location.search).get('replay');
  if (replayParam) decodeRecord(replayParam).then(enterReplay).catch(e => { ui.notice = { ok: false, text: 'Replay link: ' + e.message }; refresh(); });
  let seen = false;
  try { seen = localStorage.getItem(TUTORIAL_KEY) === '1'; } catch { /* storage unavailable */ }
  if (!seen && !app.settings.spectator) showTutorial(0);
  return { refresh, newMatch, draw };
}

function template() {
  const opts = Object.entries(POLICIES).map(([id, p]) => `<option value="${id}">${p.name}</option>`).join('');
  return `
  <div class="pg2">
    <div class="hud glass" id="pg-hud"></div>
    <div class="coach glass" id="pg-coach" aria-live="polite"></div>
    <div class="pg-board">
      <div class="board-wrap">
        <div class="board-frame glass">
          <button class="btn icon fs-btn" id="pg-fs" data-tip="Full screen (F). Esc to leave" aria-label="Full screen">${icon('expand')}</button>
          <canvas id="pg-canvas" aria-label="Game board"></canvas>
          <div class="cam-ctl" id="pg-cam" hidden>
            <button class="btn small" data-cam="left" data-tip="Turn the camera left (Q)">⟲</button>
            <button class="btn small" data-cam="right" data-tip="Turn the camera right (E)">⟳</button>
            <button class="btn small" data-cam="in" data-tip="Zoom in (+, mouse wheel or pinch)">+</button>
            <button class="btn small" data-cam="out" data-tip="Zoom out (-)">−</button>
            <button class="btn small" data-cam="focus" data-tip="Zoom to the selected units, or to your Base (F)">◎</button>
            <button class="btn small" data-cam="top" data-tip="View from straight above, and back (V)">⊤</button>
            <button class="btn small" data-cam="home" data-tip="Reset the camera (H)">⌂</button>
            <button class="btn small" data-cam="follow" data-tip="Follow the selected unit (G)" hidden>⌖</button>
            <button class="btn small" data-cam="pov" data-tip="Through the selected unit's eyes (O)" hidden>👁</button>
            <select class="input" id="pg-camunit" data-tip="Pick a unit to follow or to look through its eyes" hidden></select>
          </div>
          <div class="phase-banner" id="pg-banner"></div>
          <div class="board-overlay" id="pg-overlay"></div>
        </div>
      </div>
    </div>
    <aside class="pg-side">
      <div class="glass card stack pg-dock" id="pg-dock"></div>
      <div class="glass card" id="pg-sel"></div>
      <div class="glass card" id="pg-recap"></div>
      <details class="glass log" id="pg-ai"></details>
      <details class="glass log" id="pg-rp"><summary>${icon('play')} Replays &amp; game logs ${icon('chev', 'chev')}</summary><div class="log-list stack" id="pg-rp-body" style="gap:8px"></div></details>
      <details class="glass log" id="pg-log"><summary>${icon('book')} Event log <span class="badge" id="pg-log-count">0</span>${icon('chev', 'chev')}</summary><div class="log-list" id="pg-log-list"></div></details>
      <details class="glass log"><summary>${icon('eye')} Legend ${icon('chev', 'chev')}</summary>
        <div class="log-list legend-list">
          <span><i style="background:var(--blue)"></i>You (Player 1)</span><span><i style="background:var(--red)"></i>Opponent (Player 2)</span>
          <span><b>W</b> Worker · <b>S</b> Soldier · <b>B</b> Base · <b>K</b> Barracks · <b>T</b> Tower</span>
          <span><i style="background:var(--gold);transform:rotate(45deg) scale(.8)"></i>Gold node (ring = Gold left)</span><span><i style="background:#4b5263"></i>Obstacle</span>
          <span><i style="border:2px dashed var(--gold);border-radius:50%"></i>Idle Worker — needs an order</span>
          <span><i style="background:var(--purple)"></i>Route preview (bright = this turn)</span><span><i style="background:var(--green)"></i>Reachable this turn / re-planned route</span>
          <span><i style="border:1.5px dashed #f87171"></i>Attack target</span>
        </div></details>
    </aside>
    <dialog class="glass sheet" id="pg-setup" aria-label="Match setup">
      <div class="card-head"><h2>${icon('grid')} Match setup</h2><button class="btn icon ghost" id="pg-setup-close" aria-label="Close">${icon('x')}</button></div>
      <div class="stack">
        <div class="field"><label for="pg-seed">Map seed</label>
          <div class="row" style="flex-wrap:nowrap"><input class="input mono" id="pg-seed" type="number" min="0" value="7"><button class="btn icon" id="pg-dice" data-tip="Random seed">${icon('dice')}</button></div></div>
        <div class="field"><label for="pg-opp">Opponent (Player 2)</label><div class="row" style="gap:6px;flex-wrap:nowrap"><select class="input" id="pg-opp">${opts}</select><button type="button" class="btn small" id="pg-matched" data-tip="Pick the bot rated just above your Elo rating (an extra): a fair but hard game">For my level</button></div><div class="tiny dim" id="pg-elo"></div></div>
        <div class="field"><label for="pg-turns">Match length</label><select class="input" id="pg-turns"><option value="200">200 turns (SRS)</option><option value="100">100 turns</option><option value="50">50 turns (quick)</option></select></div>
        <label class="toggle" data-tip="Every 5th turn up to 3 cells toggle between open and obstacle (FR-MP-03)"><input type="checkbox" id="pg-dyn" checked>Dynamic obstacles</label>
        <label class="toggle"><input type="checkbox" id="pg-routes" checked>Show unit routes</label>
        <label class="toggle" data-tip="Isometric board. Drag to move the view, Shift+drag (or two fingers) to turn it freely, wheel or pinch to zoom; Q / E turn by 90°, F focuses the selection, V looks from above, H resets. The 2D board stays the reference view."><input type="checkbox" id="pg-3d">2.5D view</label>
        <label class="toggle" data-tip="Real 3D (WebGL, three.js) with light, shadows and animated units. Drag to move, Shift+drag to turn and tilt, wheel to zoom, Ctrl+wheel to tilt (low like a strategy game, or from above); G follows the selected unit, O looks through its eyes."><input type="checkbox" id="pg-gl">3D view</label>
        <label class="toggle" data-tip="Watch two scripted opponents play each other"><input type="checkbox" id="pg-spectator">Spectator mode</label>
        <div class="field" id="pg-p1pol-wrap" style="display:none"><label for="pg-p1pol">Player 1 policy</label><select class="input" id="pg-p1pol">${opts}</select></div>
        <button class="btn primary" id="pg-new">${icon('restart')}Start new match</button>
      </div>
    </dialog>
    <div class="tut" id="pg-tut"></div>
  </div>`;
}
