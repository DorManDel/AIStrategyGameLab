// 3D view of the Sandbox (outside the SRS): the same KayKit models as the Playground's 3D board (CC0, Kay Lousberg).
// Knights are soldiers and archers, peasants are workers, darkened red barbarians are the horde; castles and towers
// carry their army's colour on a banner and a ring. As on the Playground's 3D board: drag moves the map,
// Shift+drag (or the middle/right button) turns it, wheel zooms;
// WASD/arrows move, Q/E turn, double-click resets. Loaded only when the 3D button is pressed.

import * as THREE from 'three';
import { GLTFLoader } from '../vendor/three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from '../vendor/three/addons/utils/SkeletonUtils.js';
import { T, FACTION_COLORS } from '../sandbox/sim.js';

const KIT = new URL('../../assets/kaykit/', import.meta.url);
const hash2 = (x, y) => { let h = (x * 374761393 + y * 668265263) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

export async function createSandbox3D(container, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const el = renderer.domElement; el.className = 'sb-gl';
  container.appendChild(el);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0d1424); scene.fog = new THREE.Fog(0x0d1424, 40, 110);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 300);
  scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x2b3a1f, 1.1));
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -35; sun.shadow.camera.right = sun.shadow.camera.top = 35; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const loader = new GLTFLoader(), get = p => loader.loadAsync(new URL(p, KIT).href).catch(() => null);
  const NAMES = ['building_castle_blue', 'building_tower_A_blue', 'tree_single_A', 'tree_single_B', 'trees_A_small', 'rock_single_A', 'rock_single_C', 'rock_single_E', 'waterlily_A'];
  const [scenes, knight, peasant] = await Promise.all([Promise.all(NAMES.map(n => get(`medieval/${n}.gltf`))), get('characters/Knight.glb'), get('characters/Barbarian.glb')]);
  const kit = {};
  NAMES.forEach((n, i) => { if (scenes[i]) { const o = scenes[i].scene; o.traverse(m => { if (m.isMesh) m.castShadow = m.receiveShadow = true; }); kit[n] = { obj: o, box: new THREE.Box3().setFromObject(o) }; } });
  const piece = (name, foot, rot = 0) => {
    const k = kit[name]; if (!k) return new THREE.Group();
    const size = k.box.getSize(new THREE.Vector3()), s = foot / Math.max(size.x, size.z), g = new THREE.Group(), o = k.obj.clone(true);
    o.position.set(-(k.box.min.x + size.x / 2) * s, -k.box.min.y * s, -(k.box.min.z + size.z / 2) * s); o.scale.setScalar(s); g.add(o); g.rotation.y = rot; return g;
  };
  const chars = {};
  for (const [k, gl] of [['knight', knight], ['peasant', peasant]]) if (gl) { const b = new THREE.Box3().setFromObject(gl.scene); chars[k] = { gl, h: b.max.y - b.min.y, clips: Object.fromEntries(gl.animations.map(a => [a.name, a])) }; }

  let s = null, W = 0, H = 0, terrain = null, terrainKey = '';
  const units = new Map(), statics = new Map(), dying = [];
  const at = (x, y) => [x + 0.5 - W / 2, y + 0.5 - H / 2];
  const colorOf = owner => new THREE.Color(owner < 0 ? '#7a1f1f' : FACTION_COLORS[owner]);

  function buildTerrain() {
    if (terrain) scene.remove(terrain);
    terrain = new THREE.Group();
    const tiles = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }), W * H);
    tiles.receiveShadow = true;
    const m4 = new THREE.Matrix4(), c = new THREE.Color();
    const put = (g, x, y, z) => { g.position.set(x, y, z); terrain.add(g); };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, t = s.terrain[i], h = hash2(x, y), [wx, wz] = at(x, y);
      const water = t === T.WATER, top = water ? -0.12 : 0;
      m4.makeScale(1, 0.4, 1).setPosition(wx, top - 0.2, wz); tiles.setMatrixAt(i, m4);
      tiles.setColorAt(i, c.set(water ? 0x2b86c9 : t === T.ROCK ? 0x6f7563 : `hsl(${96 + h * 14}, 40%, ${30 + h * 7}%)`));
      if (t === T.FOREST) put(piece(h < 0.4 ? 'tree_single_A' : h < 0.8 ? 'tree_single_B' : 'trees_A_small', 0.8, h * 6), wx, 0, wz);
      if (t === T.ROCK) put(piece(['rock_single_A', 'rock_single_C', 'rock_single_E'][Math.floor(h * 3)], 0.85, h * 6), wx, 0, wz);
      if (water && h < 0.07) put(piece('waterlily_A', 0.5, h * 40), wx, -0.11, wz);
    }
    terrain.add(tiles);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1b2a1c }));
    ground.position.y = -0.45; terrain.add(ground);
    terrain.add(gold = new THREE.Group());
    scene.add(terrain);
  }
  let gold = null;
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xffcf4a, emissive: 0x8a5a00, emissiveIntensity: 0.6, metalness: 0.3, roughness: 0.3, flatShading: true });
  const goldGeo = new THREE.OctahedronGeometry(0.22, 0);
  function syncGold() {
    gold.clear();
    for (let i = 0; i < W * H; i++) if (s.terrain[i] === T.GOLD && s.gold[i] > 0) {
      const [wx, wz] = at(i % W, Math.floor(i / W));
      for (let k = 0; k < 3; k++) { const m = new THREE.Mesh(goldGeo, goldMat); m.position.set(wx + (k - 1) * 0.2, 0.15 + (k % 2) * 0.08, wz + ((k * 7) % 3 - 1) * 0.15); m.castShadow = true; gold.add(m); }
    }
  }

  function makeStatic(e) {
    const g = new THREE.Group(), col = colorOf(e.owner);
    g.add(piece(e.kind === 'base' ? 'building_castle_blue' : 'building_tower_A_blue', e.kind === 'base' ? 1.7 : 0.9));
    const ring = new THREE.Mesh(new THREE.RingGeometry(e.kind === 'base' ? 1.0 : 0.55, e.kind === 'base' ? 1.15 : 0.65, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: col }));
    ring.position.y = 0.02; g.add(ring);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.9), new THREE.MeshStandardMaterial({ color: 0x5c4532 }));
    pole.position.set(0.35, (e.kind === 'base' ? 1.6 : 1.1) + 0.45, 0); g.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), new THREE.MeshStandardMaterial({ color: col, side: THREE.DoubleSide, emissive: col, emissiveIntensity: 0.25 }));
    flag.position.set(0.56, (e.kind === 'base' ? 1.6 : 1.1) + 0.75, 0); g.add(flag);
    const [wx, wz] = at(e.x, e.y); g.position.set(wx, 0, wz);
    scene.add(g); return { root: g, flag };
  }

  function makeUnit(e) {
    const C = e.kind === 'worker' || e.kind === 'monster' ? chars.peasant : chars.knight;
    const root = new THREE.Group();
    if (!C) { const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.3), new THREE.MeshStandardMaterial({ color: colorOf(e.owner) })); m.position.y = 0.3; root.add(m); scene.add(root); return { root, mixer: null, act: {} }; }
    if (e.kind === 'catapult') {                 // a small wooden siege engine, built from boxes and wheels
      const wood = new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.9 }), col = colorOf(e.owner);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.34), wood); frame.position.y = 0.16;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.55), wood); arm.position.set(0, 0.36, -0.05); arm.rotation.x = -0.7;
      const cup = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshStandardMaterial({ color: col })); cup.position.set(0, 0.55, -0.27);
      for (const [x, z] of [[-0.2, -0.13], [0.2, -0.13], [-0.2, 0.13], [0.2, 0.13]]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 10).rotateZ(Math.PI / 2), wood); w.position.set(x, 0.08, z); root.add(w); }
      root.add(frame, arm, cup); root.traverse(o => { if (o.isMesh) o.castShadow = true; });
      const [wx, wz] = at(e.x, e.y); root.position.set(wx, 0, wz); scene.add(root);
      return { root, mixer: null, act: {}, cur: null, yaw: 0, busyUntil: 0 };
    }
    const body = cloneSkinned(C.gl.scene), size = e.kind === 'knight' ? 0.86 : e.kind === 'monster' ? 0.95 : e.kind === 'worker' ? 0.62 : e.kind === 'archer' ? 0.66 : 0.74;
    body.scale.setScalar(size / C.h);
    const tint = e.owner < 0 ? new THREE.Color(0.55, 0.25, 0.25) : new THREE.Color(1, 1, 1).lerp(colorOf(e.owner), 0.28);
    body.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; const m = o.material.clone(); m.color.multiply(tint); o.material = m; } });
    root.add(body);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.24, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: colorOf(e.owner) }));
    ring.position.y = 0.015; root.add(ring);
    const mixer = new THREE.AnimationMixer(body), act = {};
    const map = { Idle: 'Idle', Walk: 'Walking_A', Hit: e.kind === 'worker' ? '1H_Melee_Attack_Chop' : e.kind === 'archer' ? '1H_Melee_Attack_Stab' : '1H_Melee_Attack_Slice_Diagonal', Death: 'Death_A' };
    for (const [k, n] of Object.entries(map)) if (C.clips[n]) act[k] = mixer.clipAction(C.clips[n]);
    if (act.Death) { act.Death.setLoop(THREE.LoopOnce, 1); act.Death.clampWhenFinished = true; }
    const [wx, wz] = at(e.x, e.y); root.position.set(wx, 0, wz);
    scene.add(root);
    return { root, mixer, act, cur: null, yaw: 0, busyUntil: 0 };
  }
  const play = (u, name) => { if (u.cur === name || !u.act[name]) return; u.act[u.cur]?.fadeOut(0.15); u.act[name].reset().fadeIn(0.15).play(); u.cur = name; };

  // ---- camera, as on the Playground's 3D board: drag moves the map, Shift+drag (or middle/right button) turns it, wheel zooms,
  // WASD / arrow keys move, Q/E turn. The camera eases towards its goal every frame.
  const cam = { yaw: 0.6, pitch: 0.95, dist: 40, tx: 0, tz: 0 }, goal = { ...cam };
  let drag = null;
  const keys = new Set();
  el.tabIndex = 0;
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('pointerdown', e => { el.focus(); drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, button: e.button, turn: e.button === 2 || e.button === 1 || e.shiftKey }; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointerup', e => {
    // a click (no drag) picks a cell: used by Friends to select and command units
    if (drag && opts.onPick && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 5) { const c = cellAt(e.clientX, e.clientY); if (c) opts.onPick(c[0], c[1], e, drag.button); }
    drag = null; try { el.releasePointerCapture(e.pointerId); } catch { /* already released */ }
  });
  el.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (drag.turn) { goal.yaw -= dx * 0.008; goal.pitch = Math.max(0.22, Math.min(1.5, goal.pitch + dy * 0.005)); return; }
    // the same pan as the Playground's 3D board (three-view.js pan): the ground follows the pointer
    const k = (0.83 * cam.dist) / Math.max(1, el.clientHeight), ky = k / Math.max(0.35, Math.sin(cam.pitch));
    const c = Math.cos(cam.yaw), sn = Math.sin(cam.yaw);
    goal.tx = Math.max(-W / 2, Math.min(W / 2, goal.tx - c * dx * k - sn * dy * ky));
    goal.tz = Math.max(-H / 2, Math.min(H / 2, goal.tz + sn * dx * k - c * dy * ky));
  });
  el.addEventListener('wheel', e => { e.preventDefault(); goal.dist = Math.max(6, Math.min(90, goal.dist * (e.deltaY > 0 ? 1.12 : 0.89))); }, { passive: false });
  el.addEventListener('keydown', e => { if (/^(Arrow|Key[WASDQE])/.test(e.code)) { keys.add(e.code); e.preventDefault(); } });
  el.addEventListener('keyup', e => keys.delete(e.code));
  el.addEventListener('blur', () => keys.clear());
  el.addEventListener('dblclick', () => { topSaved = null; Object.assign(goal, { yaw: 0.6, pitch: 0.95, tx: 0, tz: 0, dist: Math.max(W, H) * 0.8 }); });
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hitP = new THREE.Vector3();
  function cellAt(cx, cy) {
    const r = el.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (!ray.ray.intersectPlane(plane, hitP)) return null;
    const x = Math.floor(hitP.x + W / 2), y = Math.floor(hitP.z + H / 2);
    return x >= 0 && y >= 0 && x < W && y < H ? [x, y] : null;
  }
  // top view: straight down on the whole map, like the 2D board; pressing it again goes back to the last view
  let topSaved = null;
  function top(on = !topSaved) {
    if (on && !topSaved) { topSaved = { ...goal }; Object.assign(goal, { yaw: 0, pitch: 1.553, tx: 0, tz: 0, dist: Math.max(W, H * 1.25) * 0.95 }); }
    else if (!on && topSaved) { Object.assign(goal, topSaved); topSaved = null; }
    return !!topSaved;
  }
  function moveKeys(dt) {
    const v = goal.dist * 0.9 * dt, c = Math.cos(goal.yaw), sn = Math.sin(goal.yaw);
    let f = 0, r = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) f++; if (keys.has('KeyS') || keys.has('ArrowDown')) f--;
    if (keys.has('KeyD') || keys.has('ArrowRight')) r++; if (keys.has('KeyA') || keys.has('ArrowLeft')) r--;
    if (keys.has('KeyQ')) goal.yaw += dt * 1.6; if (keys.has('KeyE')) goal.yaw -= dt * 1.6;
    goal.tx += (r * c - f * sn) * v; goal.tz += (-r * sn - f * c) * v;
    goal.tx = Math.max(-W / 2, Math.min(W / 2, goal.tx)); goal.tz = Math.max(-H / 2, Math.min(H / 2, goal.tz));
  }

  const clock = new THREE.Clock();
  let lastTick = -1;
  function sync() {
    const seen = new Set(), now = clock.elapsedTime;
    const shooters = new Set((s.shots || []).map(sh => sh.from.join(',')));
    for (const e of s.entities) {
      seen.add(e.id);
      if (e.kind === 'base' || e.kind === 'tower') { if (!statics.has(e.id)) statics.set(e.id, makeStatic(e)); continue; }
      let u = units.get(e.id);
      if (!u) units.set(e.id, u = makeUnit(e));
      const [wx, wz] = at(e.x, e.y);
      u.target = [wx, wz];
      if (shooters.has(`${e.x},${e.y}`)) { play(u, 'Hit'); u.busyUntil = now + 0.5; }
    }
    for (const [id, v] of statics) if (!seen.has(id)) { scene.remove(v.root); statics.delete(id); }
    for (const [id, u] of units) if (!seen.has(id)) { units.delete(id); if (u.act.Death) { play(u, 'Death'); dying.push({ u, until: now + 1.6 }); } else scene.remove(u.root); }
    syncGold();
  }

  function frame() {
    const dt = Math.min(0.05, clock.getDelta()), now = clock.elapsedTime;
    for (const u of units.values()) {
      if (u.target) {
        const dx = u.target[0] - u.root.position.x, dz = u.target[1] - u.root.position.z, d = Math.hypot(dx, dz);
        const k = 1 - Math.exp(-dt * 9);
        u.root.position.x += dx * k; u.root.position.z += dz * k;
        if (d > 0.04) { u.yaw = Math.atan2(dx, dz); if (now > u.busyUntil) play(u, 'Walk'); }
        else if (now > u.busyUntil) play(u, 'Idle');
        u.root.rotation.y += (((u.yaw - u.root.rotation.y + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * k;
      }
      u.mixer?.update(dt);
    }
    for (let i = dying.length - 1; i >= 0; i--) { dying[i].u.mixer?.update(dt); if (now > dying[i].until) { scene.remove(dying[i].u.root); dying.splice(i, 1); } }
    for (const v of statics.values()) v.flag.rotation.y = Math.sin(now * 2 + v.root.position.x) * 0.25;
    moveKeys(dt);
    const e = 1 - Math.exp(-dt * 10);
    for (const k of ['yaw', 'pitch', 'dist', 'tx', 'tz']) cam[k] += (goal[k] - cam[k]) * e;
    const r = cam.dist;
    camera.position.set(cam.tx + Math.sin(cam.yaw) * Math.cos(cam.pitch) * r, Math.sin(cam.pitch) * r, cam.tz + Math.cos(cam.yaw) * Math.cos(cam.pitch) * r);
    camera.lookAt(cam.tx, 0, cam.tz);
    sun.position.set(18, 30, 12);
    renderer.render(scene, camera);
  }

  const selGeo = new THREE.RingGeometry(0.32, 0.4, 24).rotateX(-Math.PI / 2), selMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const texCache = new Map();
  let disc = null, fogWas = false;
  const discTexture = () => {
    if (disc) return disc;
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.beginPath(); g.arc(32, 32, 31, 0, 7); g.fill();
    return (disc = new THREE.CanvasTexture(c));
  };
  function decorate({ selected, avatars, fog }) {
    const seen = e => !fog || fog[e.y * W + e.x];
    if (fog || fogWas) { const byId = new Map(s.entities.map(e => [e.id, e])); for (const [id, u] of units) { const e = byId.get(id); u.root.visible = !e || !!seen(e); } for (const [id, v] of statics) { const e = byId.get(id); if (e?.kind === 'tower') v.root.visible = !!seen(e); } }
    fogWas = !!fog;
    for (const [id, u] of units) {
      const on = !!selected?.has(id);
      if (on && !u.sel) { u.sel = new THREE.Mesh(selGeo, selMat); u.sel.position.y = 0.03; u.root.add(u.sel); }
      else if (!on && u.sel) { u.root.remove(u.sel); u.sel = null; }
    }
    for (const [id, v] of statics) {
      const e = s.entities.find(x => x.id === id); if (!e || e.kind !== 'base') continue;
      const src = avatars?.[e.owner] || null;
      if (src === (v.avatarSrc || null)) continue;
      if (v.avatar) { v.root.remove(v.avatar); v.avatar = null; }
      v.avatarSrc = src;
      if (!src) continue;
      if (!texCache.has(src)) { const t = new THREE.TextureLoader().load(src); t.colorSpace = THREE.SRGBColorSpace; texCache.set(src, t); }
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: texCache.get(src), depthTest: false }));
      sp.scale.set(1.1, 1.1, 1); sp.position.set(0, 3.1, 0); sp.renderOrder = 5;
      const frameRing = new THREE.Sprite(new THREE.SpriteMaterial({ map: discTexture(), color: colorOf(e.owner), depthTest: false }));
      frameRing.scale.set(1.28, 1.28, 1); frameRing.position.set(0, 3.1, 0); frameRing.renderOrder = 4;
      const g = new THREE.Group(); g.add(frameRing, sp); v.root.add(g); v.avatar = g;
    }
  }

  function resize() {
    const w = container.clientWidth, h = Math.max(320, Math.round(w * 0.62));
    if (el.width !== Math.round(w * renderer.getPixelRatio())) { renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  }

  return {
    /** Call every animation frame with the current Sandbox state. extra: { selected: Set of ids, avatars: { factionId: data URL } } */
    update(state, extra = {}) {
      if (state !== s) {                                     // a new map: start over
        for (const u of units.values()) scene.remove(u.root);
        for (const v of statics.values()) scene.remove(v.root);
        units.clear(); statics.clear(); s = state; W = s.W; H = s.H; lastTick = -1; terrainKey = '';
        Object.assign(goal, { tx: 0, tz: 0, dist: Math.max(W, H) * 0.8 }); Object.assign(cam, goal);
      }
      const key = s.terrain.join('');
      if (key !== terrainKey) { terrainKey = key; buildTerrain(); }
      if (s.tick !== lastTick) { lastTick = s.tick; sync(); }
      decorate(extra);
      resize(); frame();
    },
    show(on) { el.style.display = on ? 'block' : 'none'; },
    /** Toggles the top view (or sets it with on = true / false); returns whether it is on. */
    top,
    cellAt,
    dispose() { renderer.dispose(); el.remove(); },
  };
}
