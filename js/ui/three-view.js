// 3D board (WebGL, three.js): the same match as the 2D board, drawn as a scene with light and shadows.
// Units are the CC0 "RobotExpressive" model by Tomás Laulhé (Quaternius) with its skeletal animations (walk,
// punch, death, idle), painted in the team colour and given a pick (Worker) or spear and shield (Soldier).
// Terrain, trees, rocks, crystals and buildings are made here from simple shapes (original, no outside art).
// Loaded only when the 3D view is turned on. Camera modes: strategic (orbit, any tilt), top, follow, POV.

import * as THREE from 'three';
import { GLTFLoader } from '../vendor/three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from '../vendor/three/addons/utils/SkeletonUtils.js';
import { T } from '../core/map.js';

const TEAM = [0x3b82f6, 0xef4444];
const hash2 = (x, y, k = 0) => { let h = (x * 374761393 + y * 668265263 + k * 2147483647) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerpAngle = (a, b, t) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };

const ROBOT_URL = new URL('../../assets/models/robot.glb', import.meta.url);

export async function createGLView(frame, { tick } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  const el = renderer.domElement;
  el.className = 'gl-board'; el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', display: 'none' });
  frame.prepend(el);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1424);
  scene.fog = new THREE.Fog(0x0d1424, 30, 70);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
  scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x2b3a1f, 1.1));
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  // ---- the robot, loaded once
  const gltf = await new GLTFLoader().loadAsync(ROBOT_URL.href);
  const robotBox = new THREE.Box3().setFromObject(gltf.scene), robotH = robotBox.max.y - robotBox.min.y;
  const clips = Object.fromEntries(gltf.animations.map(a => [a.name, a]));

  // ---- KayKit models (CC0, Kay Lousberg): knights, peasants, castle, barracks, towers, trees, rocks, water plants.
  // Any file that does not load falls back to the simple shapes below.
  const KIT = new URL('../../assets/kaykit/', import.meta.url), loader = new GLTFLoader();
  const kitGet = path => loader.loadAsync(new URL(path, KIT).href).catch(() => null);
  const KIT_NAMES = ['building_castle_blue', 'building_castle_red', 'building_barracks_blue', 'building_barracks_red', 'building_tower_A_blue', 'building_tower_A_red',
    'tent', 'crate_A_small', 'trees_A_medium', 'trees_B_medium', 'trees_A_small', 'tree_single_A', 'tree_single_B',
    'rock_single_A', 'rock_single_B', 'rock_single_C', 'rock_single_D', 'rock_single_E', 'waterlily_A', 'waterplant_A', 'waterplant_B'];
  const [kitScenes, knight, peasant] = await Promise.all([Promise.all(KIT_NAMES.map(n => kitGet(`medieval/${n}.gltf`))), kitGet('characters/Knight.glb'), kitGet('characters/Barbarian.glb')]);
  const kit = {};
  KIT_NAMES.forEach((n, i) => { if (kitScenes[i]) { const o = kitScenes[i].scene; o.traverse(m => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } }); kit[n] = { obj: o, box: new THREE.Box3().setFromObject(o) }; } });
  /** A copy of a kit model whose footprint is `foot` cells wide (or `height` tall), standing on y = 0. */
  function kitPiece(name, { foot = 0.9, height = 0, rot = 0 } = {}) {
    const k = kit[name]; if (!k) return null;
    const size = k.box.getSize(new THREE.Vector3()), s = height ? height / size.y : foot / Math.max(size.x, size.z);
    const g = new THREE.Group(), o = k.obj.clone(true);
    o.position.set(-(k.box.min.x + size.x / 2) * s, -k.box.min.y * s, -(k.box.min.z + size.z / 2) * s); o.scale.setScalar(s);
    g.add(o); g.rotation.y = rot; return g;
  }
  const chars = {};
  for (const [kind, gl] of [['soldier', knight], ['worker', peasant]]) if (gl) {
    const box = new THREE.Box3().setFromObject(gl.scene);
    chars[kind] = { gl, h: box.max.y - box.min.y, clips: Object.fromEntries(gl.animations.map(a => [a.name, a])) };
  }

  // ---- shared materials and shapes
  const M = {
    stone: new THREE.MeshStandardMaterial({ color: 0x9aa3b2, roughness: 0.9, flatShading: true }),
    stoneDark: new THREE.MeshStandardMaterial({ color: 0x6b7385, roughness: 0.95, flatShading: true }),
    wood: new THREE.MeshStandardMaterial({ color: 0x8a6a4c, roughness: 0.85 }),
    woodDark: new THREE.MeshStandardMaterial({ color: 0x5c4532, roughness: 0.9 }),
    metal: new THREE.MeshStandardMaterial({ color: 0xc9d1dc, roughness: 0.35, metalness: 0.7 }),
    leaf: new THREE.MeshStandardMaterial({ color: 0x2f7d46, roughness: 0.8, flatShading: true }),
    leaf2: new THREE.MeshStandardMaterial({ color: 0x3f9a55, roughness: 0.8, flatShading: true }),
    rock: new THREE.MeshStandardMaterial({ color: 0x7c8494, roughness: 0.95, flatShading: true }),
    gold: new THREE.MeshStandardMaterial({ color: 0xffcf4a, emissive: 0x8a5a00, emissiveIntensity: 0.6, roughness: 0.25, metalness: 0.3, flatShading: true }),
    tile: new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }),
    slab: new THREE.MeshStandardMaterial({ color: 0x3a3226, roughness: 1 }),
    team: TEAM.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 })),
    teamGlow: TEAM.map(c => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.35, roughness: 0.5, side: THREE.DoubleSide })),
    ring: new THREE.MeshBasicMaterial({ color: 0xa7f3d0, transparent: true, opacity: 0.9 }),
    hover: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 }),
    shot: new THREE.MeshBasicMaterial({ color: 0xfde68a }),
    flash: new THREE.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.7, depthWrite: false }),
    hpBg: new THREE.SpriteMaterial({ color: 0x111827 }),
    hpFg: [new THREE.SpriteMaterial({ color: 0x34d399 }), new THREE.SpriteMaterial({ color: 0xfbbf24 }), new THREE.SpriteMaterial({ color: 0xf87171 })],
  };
  const waterTime = { value: 0 };
  M.water = new THREE.MeshStandardMaterial({ color: 0x2b86c9, roughness: 0.12, metalness: 0.15, transparent: true, opacity: 0.88, emissive: 0x0b3a66, emissiveIntensity: 0.35 });
  M.water.onBeforeCompile = sh => {
    sh.uniforms.uTime = waterTime;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 wp = instanceMatrix * vec4(position, 1.0);
      transformed.y += sin(wp.x * 4.0 + uTime * 1.6) * 0.012 + cos(wp.z * 3.3 + uTime * 1.2) * 0.012;`);
  };
  M.shore = new THREE.MeshStandardMaterial({ color: 0xcdb98a, roughness: 1, flatShading: true });
  M.reed = new THREE.MeshStandardMaterial({ color: 0x6b8e3a, roughness: 0.9 });
  const G = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl8: new THREE.CylinderGeometry(1, 1, 1, 8),
    cone4: new THREE.ConeGeometry(1, 1, 4),
    cone7: new THREE.ConeGeometry(1, 1, 7),
    prism: new THREE.CylinderGeometry(1, 1, 1, 3),
    rock: new THREE.DodecahedronGeometry(1, 0),
    crystal: new THREE.OctahedronGeometry(1, 0),
    ring: new THREE.RingGeometry(0.36, 0.44, 32).rotateX(-Math.PI / 2),
    hover: new THREE.PlaneGeometry(0.96, 0.96).rotateX(-Math.PI / 2),
    ball: new THREE.SphereGeometry(0.06, 8, 6),
    disc: new THREE.CylinderGeometry(1, 1, 0.04, 16),
  };
  const part = (geo, mat, sx, sy, sz, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.scale.set(sx, sy, sz); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; return m; };

  // ---- state
  let W = 0, H = 0, terrainKey = '', terrain = null, crystals = null;
  const structures = new Map(), units = new Map(), shotPool = [], flashPool = [];
  const ring = new THREE.Mesh(G.ring, M.ring); ring.visible = false; scene.add(ring);
  const hoverTile = new THREE.Mesh(G.hover, M.hover); hoverTile.visible = false; scene.add(hoverTile);
  const selRings = [];
  const world = (x, y) => [x + 0.5 - W / 2, y + 0.5 - H / 2];

  // ---- camera: goal values eased each frame
  const cam = { tx: 0, tz: 0, dist: 20, yaw: Math.PI / 4, pitch: 0.82, mode: 'orbit', follow: null, top: false };
  const goal = { ...cam };
  let last = null;
  function home() { Object.assign(goal, { tx: 0, tz: 0, dist: Math.max(W, H) * 1.5, yaw: Math.PI / 4, pitch: 0.82, top: false, mode: 'orbit', follow: null }); }

  // ---- terrain
  function buildTerrain(map) {
    if (terrain) { scene.remove(terrain); terrain.traverse(o => o.isInstancedMesh && o.dispose()); }
    terrain = new THREE.Group();
    const slab = part(G.box, M.slab, W + 0.4, 0.8, H + 0.4, 0, -0.5, 0); slab.castShadow = false; terrain.add(slab);
    const far = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1b2a1c, roughness: 1 }));
    far.position.y = -0.9; far.receiveShadow = true; terrain.add(far);

    const n = W * H, tiles = new THREE.InstancedMesh(G.box, M.tile, n);
    tiles.receiveShadow = true;
    const m4 = new THREE.Matrix4(), c = new THREE.Color(), q = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3();
    const rocks = [], trunks = [], cones = [], gold = [], water = [], reeds = [];
    // obstacle clusters: about a third of them (2 cells or more) look like ponds and streams; the rules do not change
    const isWater = new Uint8Array(W * H), seen = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      if (seen[i] || map.terrain[i] !== T.OBSTACLE) continue;
      const cl = [i]; seen[i] = 1;
      for (let k = 0; k < cl.length; k++) {
        const c = cl[k], cx = c % W, cy = Math.floor(c / W);
        for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const n = ny * W + nx; if (!seen[n] && map.terrain[n] === T.OBSTACLE) { seen[n] = 1; cl.push(n); }
        }
      }
      const m = Math.min(...cl);
      if (cl.length >= 2 && hash2(m % W, Math.floor(m / W), 7) < 0.38) for (const c of cl) isWater[c] = 1;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, t = map.terrain[i], [wx, wz] = world(x, y), r = hash2(x, y);
      const h = isWater[i] ? 0.06 : 0.18 + r * 0.03, top = isWater[i] ? -0.12 : 0;
      m4.compose(p3.set(wx, top - h / 2, wz), q.identity(), s3.set(0.985, h, 0.985)); tiles.setMatrixAt(i, m4);
      if (isWater[i]) c.setHSL(0.13, 0.3, 0.42);
      else if (t === T.RESOURCE) c.setHSL(0.11, 0.35, 0.3 + r * 0.05);
      else c.setHSL(0.28 + r * 0.04, 0.45, 0.27 + hash2(x, y, 1) * 0.07);
      tiles.setColorAt(i, c);
      if (t === T.OBSTACLE && isWater[i]) {
        water.push([wx, wz]);
        if (kit.waterlily_A && hash2(x, y, 6) < 0.45) { const n = ['waterlily_A', 'waterplant_A', 'waterplant_B'][Math.floor(hash2(x, y, 8) * 3)]; const pc = kitPiece(n, { foot: 0.45, rot: hash2(x, y, 9) * 6 }); if (pc) { pc.position.set(wx + (hash2(x, y, 11) - 0.5) * 0.4, -0.06, wz + (hash2(x, y, 12) - 0.5) * 0.4); terrain.add(pc); } }
        continue;
        if (hash2(x, y, 5) < 0.5) for (let j = 0; j < 4; j++) reeds.push([wx + (hash2(x, y, 130 + j) - 0.5) * 0.8, wz + (hash2(x, y, 140 + j) - 0.5) * 0.8, 0.6 + hash2(x, y, 150 + j) * 0.6]);
      } else if (t === T.OBSTACLE && kit.trees_A_medium && kit.rock_single_A) {
        if (hash2(x, y, 2) < 0.5) {
          const k = 1 + Math.floor(hash2(x, y, 3) * 2);
          for (let j = 0; j < k; j++) { const pc = kitPiece('rock_single_' + 'ABCDE'[Math.floor(hash2(x, y, 40 + j) * 5)], { foot: 0.5 + hash2(x, y, 30 + j) * 0.3, rot: hash2(x, y, 45 + j) * 6 }); pc.position.set(wx + (hash2(x, y, 10 + j) - 0.5) * 0.35, 0, wz + (hash2(x, y, 20 + j) - 0.5) * 0.35); terrain.add(pc); }
        } else {
          const pc = kitPiece(['trees_A_medium', 'trees_B_medium', 'trees_A_small', 'tree_single_A', 'tree_single_B'][Math.floor(hash2(x, y, 4) * 5)], { foot: 0.95, rot: Math.floor(hash2(x, y, 13) * 6) * Math.PI / 3 });
          pc.position.set(wx, 0, wz); terrain.add(pc);
        }
      } else if (t === T.OBSTACLE) {
        if (hash2(x, y, 2) < 0.5) {
          const k = 2 + Math.floor(hash2(x, y, 3) * 2);
          for (let j = 0; j < k; j++) rocks.push([wx + (hash2(x, y, 10 + j) - 0.5) * 0.45, wz + (hash2(x, y, 20 + j) - 0.5) * 0.45, 0.2 + hash2(x, y, 30 + j) * 0.18, hash2(x, y, 40 + j)]);
        } else {
          const k = 2 + Math.floor(hash2(x, y, 4) * 2);
          for (let j = 0; j < k; j++) {
            const tx = wx + (hash2(x, y, 50 + j) - 0.5) * 0.5, tz = wz + (hash2(x, y, 60 + j) - 0.5) * 0.5, sc = 0.75 + hash2(x, y, 70 + j) * 0.5;
            trunks.push([tx, tz, sc]); cones.push([tx, tz, sc, j]);
          }
        }
      } else if (t === T.RESOURCE) {
        for (let j = 0; j < 5; j++) gold.push({ cell: i, x: wx + (hash2(x, y, 80 + j) - 0.5) * 0.45, z: wz + (hash2(x, y, 90 + j) - 0.5) * 0.45, s: 0.6 + hash2(x, y, 100 + j) * 0.5, a: hash2(x, y, 110 + j) * 6, tilt: (hash2(x, y, 120 + j) - 0.5) * 0.5 });
      }
    }
    tiles.instanceMatrix.needsUpdate = true; if (tiles.instanceColor) tiles.instanceColor.needsUpdate = true;
    terrain.add(tiles);

    const inst = (geo, mat, list, fill) => {
      if (!list.length) return null;
      const im = new THREE.InstancedMesh(geo, mat, list.length); im.castShadow = im.receiveShadow = true;
      list.forEach((it, k) => { fill(it, m4); im.setMatrixAt(k, m4); });
      im.instanceMatrix.needsUpdate = true; terrain.add(im); return im;
    };
    const e3 = new THREE.Euler();
    inst(G.rock, M.rock, rocks, ([x, z, s, r], m) => m.compose(p3.set(x, s * 0.45, z), q.setFromEuler(e3.set(r * 3, r * 5, r * 2)), s3.set(s, s * 0.8, s * 0.9)));
    inst(G.cyl8, M.woodDark, trunks, ([x, z, s], m) => m.compose(p3.set(x, 0.12 * s, z), q.identity(), s3.set(0.05 * s, 0.24 * s, 0.05 * s)));
    inst(G.cone7, M.leaf, cones, ([x, z, s], m) => m.compose(p3.set(x, 0.42 * s, z), q.identity(), s3.set(0.24 * s, 0.42 * s, 0.24 * s)));
    inst(G.cone7, M.leaf2, cones, ([x, z, s], m) => m.compose(p3.set(x, 0.66 * s, z), q.identity(), s3.set(0.17 * s, 0.32 * s, 0.17 * s)));
    const wm = inst(new THREE.PlaneGeometry(1.0, 1.0, 4, 4).rotateX(-Math.PI / 2), M.water, water, ([x, z], m) => m.compose(p3.set(x, -0.05, z), q.identity(), s3.set(1, 1, 1)));
    if (wm) { wm.castShadow = false; wm.receiveShadow = true; }
    inst(G.cyl8, M.reed, reeds, ([x, z, s], m) => m.compose(p3.set(x, -0.05 + 0.12 * s, z), q.identity(), s3.set(0.012, 0.24 * s, 0.012)));
    crystals = gold.length ? { list: gold, mesh: inst(G.crystal, M.gold, gold, (g, m) => m.compose(p3.set(g.x, 0.2, g.z), q.identity(), s3.set(0.1, 0.3, 0.1))) } : null;
    scene.add(terrain);
    // the sun's shadow covers the board
    const R = Math.max(W, H) * 0.75;
    sun.position.set(-R * 0.8, R * 1.6, R * 0.6); sun.target.position.set(0, 0, 0);
    Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 0.5, far: R * 5 }); sun.shadow.camera.updateProjectionMatrix();
    scene.fog.near = Math.max(W, H) * 1.6; scene.fog.far = Math.max(W, H) * 4;
  }
  function updateCrystals(map, goldPerNode, t) {
    waterTime.value = t / 1000;
    if (!crystals) return;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3();
    crystals.list.forEach((g, k) => {
      const f = map.terrain[g.cell] === T.RESOURCE ? clamp(map.gold[g.cell] / goldPerNode, 0, 1) : 0;
      const s = f > 0 ? g.s * (0.35 + 0.65 * f) : 0.0001, pulse = 1 + Math.sin(t / 500 + g.a) * 0.04;
      m4.compose(p3.set(g.x, 0.28 * s * pulse, g.z), q.setFromEuler(e3.set(g.tilt, g.a + t / 4000, g.tilt * 0.5)), s3.set(0.1 * s, 0.3 * s * pulse, 0.1 * s));
      crystals.mesh.setMatrixAt(k, m4);
    });
    crystals.mesh.instanceMatrix.needsUpdate = true;
    M.gold.emissiveIntensity = 0.5 + Math.sin(t / 400) * 0.15;
  }

  // ---- structures
  function makeStructure(e) {
    const g = new THREE.Group(), team = M.team[e.owner], col = e.owner ? 'red' : 'blue';
    const kitName = { base: `building_castle_${col}`, barracks: `building_barracks_${col}`, tower: `building_tower_A_${col}` }[e.kind];
    if (e.building && kit.tent) {
      const tent = kitPiece('tent', { foot: 0.55, rot: e.owner ? Math.PI : 0 }); tent.position.set(-0.15, 0, 0.1); g.add(tent);
      const crate = kitPiece('crate_A_small', { foot: 0.22 }); if (crate) { crate.position.set(0.28, 0, -0.22); g.add(crate); }
      for (const [x, z] of [[0.3, 0.3], [0.32, 0.05]]) g.add(part(G.cyl8, M.wood, 0.02, 0.55, 0.02, x, 0.27, z));
      g.add(part(G.box, team, 0.16, 0.1, 0.02, 0.3, 0.5, 0.31));
      g.userData.key = e.kind + ':b'; return g;
    }
    if (!e.building && kit[kitName]) {
      const pc = kitPiece(kitName, { foot: { base: 1.05, barracks: 0.95, tower: 0.75 }[e.kind], rot: e.owner ? Math.PI : 0 });
      g.add(pc); g.userData.key = e.kind; return g;
    }
    if (e.building) {
      g.add(part(G.box, M.stoneDark, 0.7, 0.12, 0.7, 0, 0.06, 0));
      for (const [x, z] of [[-0.32, -0.32], [0.32, -0.32], [-0.32, 0.32], [0.32, 0.32]]) g.add(part(G.cyl8, M.wood, 0.025, 0.6, 0.025, x, 0.3, z));
      for (const y of [0.3, 0.55]) { g.add(part(G.box, M.wood, 0.68, 0.03, 0.03, 0, y, -0.32)); g.add(part(G.box, M.wood, 0.68, 0.03, 0.03, 0, y, 0.32)); g.add(part(G.box, M.wood, 0.03, 0.03, 0.68, -0.32, y, 0)); g.add(part(G.box, M.wood, 0.03, 0.03, 0.68, 0.32, y, 0)); }
      g.add(part(G.box, team, 0.16, 0.1, 0.02, 0, 0.66, 0.33));
    } else if (e.kind === 'base') {
      g.add(part(G.box, M.stone, 0.86, 0.42, 0.86, 0, 0.21, 0));
      for (const [x, z] of [[-0.36, -0.36], [0.36, -0.36], [-0.36, 0.36], [0.36, 0.36]]) {
        g.add(part(G.cyl8, M.stone, 0.12, 0.7, 0.12, x, 0.35, z));
        g.add(part(G.cone7, team, 0.15, 0.22, 0.15, x, 0.81, z));
      }
      g.add(part(G.box, M.stone, 0.42, 1.0, 0.42, 0, 0.5, 0));
      g.add(part(G.cone4, team, 0.34, 0.32, 0.34, 0, 1.16, 0)).rotation.y = Math.PI / 4;
      g.add(part(G.box, M.woodDark, 0.16, 0.24, 0.02, 0, 0.12, 0.435));
      addFlag(g, e.owner, 0, 1.32, 0, 0.5);
    } else if (e.kind === 'barracks') {
      g.add(part(G.box, M.wood, 0.76, 0.4, 0.6, 0, 0.2, 0));
      const roof = part(G.prism, team, 0.36, 0.84, 0.36, 0, 0.52, 0); roof.rotation.z = Math.PI / 2; roof.scale.set(0.3, 0.84, 0.42); g.add(roof);
      g.add(part(G.box, M.woodDark, 0.18, 0.26, 0.02, 0, 0.13, 0.305));
      g.add(part(G.box, M.stoneDark, 0.8, 0.05, 0.64, 0, 0.025, 0));
      addFlag(g, e.owner, 0.3, 0.7, 0, 0.3);
    } else {
      g.add(part(G.cyl8, M.stone, 0.24, 1.1, 0.24, 0, 0.55, 0));
      for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; g.add(part(G.box, M.stone, 0.08, 0.1, 0.08, Math.cos(a) * 0.22, 1.15, Math.sin(a) * 0.22)); }
      g.add(part(G.cyl8, team, 0.25, 0.06, 0.25, 0, 0.9, 0));
      g.add(part(G.box, M.woodDark, 0.08, 0.14, 0.02, 0, 0.75, 0.24));
      addFlag(g, e.owner, 0, 1.2, 0, 0.35);
    }
    g.userData.key = e.kind + (e.building ? ':b' : '');
    return g;
  }
  function addFlag(g, owner, x, y, z, pole) {
    g.add(part(G.cyl8, M.woodDark, 0.012, pole, 0.012, x, y + pole / 2, z));
    const geo = new THREE.PlaneGeometry(0.24, 0.15, 6, 1); geo.translate(0.12, 0, 0);
    const flag = new THREE.Mesh(geo, M.teamGlow[owner]); flag.position.set(x, y + pole - 0.08, z); flag.castShadow = true;
    flag.userData.base = Float32Array.from(geo.attributes.position.array);
    g.add(flag); (g.userData.flags ??= []).push(flag);
  }
  function waveFlags(g, t) {
    for (const f of g.userData.flags || []) {
      const pos = f.geometry.attributes.position, b = f.userData.base;
      for (let i = 0; i < pos.count; i++) { const x = b[i * 3]; pos.array[i * 3 + 2] = Math.sin(t / 220 + x * 18 + f.id) * x * 0.25; }
      pos.needsUpdate = true;
    }
  }

  // ---- units
  function makeUnit(e) {
    if (chars[e.kind]) return makeKitUnit(e);
    const root = new THREE.Group(), body = cloneSkinned(gltf.scene);
    const size = e.kind === 'soldier' ? 0.86 : 0.7, k = size / robotH;
    body.scale.setScalar(k);
    body.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.frustumCulled = false;
      const mats = (Array.isArray(o.material) ? o.material : [o.material]).map(m => {
        if (m.name !== 'Main') return m;
        const c = m.clone(); c.color.setHex(TEAM[e.owner]); return c;
      });
      o.material = Array.isArray(o.material) ? mats : mats[0];
    });
    root.add(body);
    const mixer = new THREE.AnimationMixer(body), act = {};
    for (const n of ['Idle', 'Walking', 'Punch', 'Death']) if (clips[n]) act[n] = mixer.clipAction(clips[n]);
    if (act.Death) { act.Death.setLoop(THREE.LoopOnce, 1); act.Death.clampWhenFinished = true; }
    if (act.Punch) act.Punch.timeScale = e.kind === 'worker' ? 0.8 : 1.2;
    const bones = {}; body.traverse(o => { if (o.isBone && /^Hand\.[RL]$/.test(o.name) && !bones[o.name]) bones[o.name] = o; });
    // props follow the hand bones each frame (in the unit's space, without the bone's scale)
    const props = [];
    if (e.kind === 'worker') {
      const pick = new THREE.Group();
      pick.add(part(G.cyl8, M.woodDark, 0.012, 0.3, 0.012, 0, 0.1, 0));
      pick.add(part(G.box, M.metal, 0.16, 0.03, 0.03, 0, 0.24, 0));
      props.push({ obj: pick, bone: bones['Hand.R'] });
    } else {
      const spear = new THREE.Group();
      spear.add(part(G.cyl8, M.woodDark, 0.012, 0.62, 0.012, 0, 0.12, 0));
      spear.add(part(G.cone7, M.metal, 0.03, 0.09, 0.03, 0, 0.47, 0));
      const shield = new THREE.Group(); const disc = part(G.disc, M.team[e.owner], 0.13, 1, 0.13); disc.rotation.x = Math.PI / 2; shield.add(disc);
      shield.add(part(G.cyl8, M.metal, 0.03, 0.05, 0.03, 0, 0, 0.03)).rotation.x = Math.PI / 2;
      props.push({ obj: spear, bone: bones['Hand.R'] }, { obj: shield, bone: bones['Hand.L'], off: new THREE.Vector3(0, 0, 0.04) });
    }
    for (const p of props) root.add(p.obj);
    const hpBg = new THREE.Sprite(M.hpBg), hpFg = new THREE.Sprite(M.hpFg[0]);
    hpBg.scale.set(0.42, 0.05, 1); hpFg.scale.set(0.4, 0.035, 1); hpBg.position.y = hpFg.position.y = size + 0.16; hpFg.renderOrder = 2;
    root.add(hpBg, hpFg);
    return { root, body, mixer, act, cur: null, props, hpBg, hpFg, size, yaw: e.owner === 0 ? 0 : Math.PI, dead: false };
  }
  // knights (Soldiers) and peasants (Workers): KayKit characters with their own weapons and animations
  const TINT = [0xdce6ff, 0xffdcd6];
  function makeKitUnit(e) {
    const C = chars[e.kind], root = new THREE.Group(), body = cloneSkinned(C.gl.scene);
    const size = e.kind === 'soldier' ? 0.82 : 0.72;
    body.scale.setScalar(size / C.h);
    body.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.frustumCulled = false;
      const m = o.material.clone(); m.color.setHex(TINT[e.owner]); o.material = m;
    });
    root.add(body);
    const ringM = new THREE.MeshBasicMaterial({ color: TEAM[e.owner], transparent: true, opacity: 0.85 });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.26, 24).rotateX(-Math.PI / 2), ringM); ring.position.y = 0.012; root.add(ring);
    const mixer = new THREE.AnimationMixer(body), act = {};
    const map = { Idle: 'Idle', Walking: 'Walking_A', Punch: e.kind === 'worker' ? '1H_Melee_Attack_Chop' : '1H_Melee_Attack_Slice_Diagonal', Death: 'Death_A' };
    for (const [k, n] of Object.entries(map)) if (C.clips[n]) act[k] = mixer.clipAction(C.clips[n]);
    if (act.Death) { act.Death.setLoop(THREE.LoopOnce, 1); act.Death.clampWhenFinished = true; }
    if (act.Walking) act.Walking.timeScale = 1.3;
    const hpBg = new THREE.Sprite(M.hpBg), hpFg = new THREE.Sprite(M.hpFg[0]);
    hpBg.scale.set(0.42, 0.05, 1); hpFg.scale.set(0.4, 0.035, 1); hpBg.position.y = hpFg.position.y = size + 0.14; hpFg.renderOrder = 2;
    root.add(hpBg, hpFg);
    return { root, body, mixer, act, cur: null, props: [], hpBg, hpFg, size, yaw: e.owner === 0 ? 0 : Math.PI, dead: false };
  }
  function play(u, name) {
    if (u.cur === name || !u.act[name]) return;
    const next = u.act[name].reset().play();
    if (u.cur && u.act[u.cur]) u.act[u.cur].crossFadeTo(next, 0.2, false);
    u.cur = name;
  }
  const v3 = new THREE.Vector3(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), sDummy = new THREE.Vector3();
  function placeProps(u) {
    u.root.updateMatrixWorld(true);
    q2.copy(u.root.quaternion).invert();
    for (const p of u.props) {
      if (!p.bone) continue;
      p.bone.matrixWorld.decompose(v3, q1, sDummy);
      u.root.worldToLocal(v3);
      p.obj.position.copy(v3);
      p.obj.quaternion.copy(q2).multiply(q1);
      if (p.off) p.obj.position.add(p.off.clone().applyQuaternion(p.obj.quaternion));
    }
  }

  // ---- shots
  function shot(i) {
    while (shotPool.length <= i) { const m = new THREE.Mesh(G.ball, M.shot); scene.add(m); shotPool.push(m); const f = new THREE.Mesh(G.ball, M.flash.clone()); scene.add(f); flashPool.push(f); }
    return [shotPool[i], flashPool[i]];
  }

  // ---- frame update (called by the playground's draw) and render loop
  let frameData = null, visible = false, rafId = 0, tPrev = 0;
  function update(f) { frameData = f; }

  function apply(f, dt) {
    const s = f.s, map = s.map;
    if (map.width !== W || map.height !== H) { W = map.width; H = map.height; home(); Object.assign(cam, goal); }
    const key = map.terrain.join('');
    if (key !== terrainKey) { terrainKey = key; buildTerrain(map); }
    updateCrystals(map, f.goldPerNode, f.now);

    // structures and units from the frame's items
    const seenS = new Set(), seenU = new Set();
    let selN = 0;
    for (const it of f.items) {
      const e = it.e, [wx, wz] = world(it.x, it.y);
      if (e.kind === 'base' || e.kind === 'barracks' || e.kind === 'tower') {
        const id = e.id == null ? `ghost:${e.kind}:${it.x},${it.y}` : e.id; seenS.add(id);
        let g = structures.get(id);
        const k = e.kind + (e.building ? ':b' : '');
        const see = e.id == null || it.alpha != null;
        if (!g || g.userData.key !== k || g.userData.see !== see) {
          if (g) scene.remove(g);
          g = makeStructure(e); g.userData.see = see;
          if (see) g.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.5; o.castShadow = false; } });
          structures.set(id, g); scene.add(g);
        }
        g.position.set(wx, 0, wz);
        waveFlags(g, f.now);
      } else {
        seenU.add(e.id);
        let u = units.get(e.id);
        if (!u) { u = makeUnit(e); units.set(e.id, u); scene.add(u.root); }
        u.root.position.set(wx, 0, wz);
        if (it.mv && (it.mv[0] || it.mv[1])) u.goalYaw = Math.atan2(it.mv[0], it.mv[1]);
        else if (f.shotsFrom?.has(e.cell)) { const to = f.shotsFrom.get(e.cell); const [tx, tz] = world(to % W, Math.floor(to / W)); u.goalYaw = Math.atan2(tx - wx, tz - wz); }
        if (u.goalYaw != null) u.yaw = lerpAngle(u.yaw, u.goalYaw, Math.min(1, dt * 10));
        u.root.rotation.y = u.yaw;
        const busy = it.status === 'harvest' || it.status === 'build' || it.status === 'attack' || f.shotsFrom?.has(e.cell);
        play(u, it.dying ? 'Death' : it.moving ? 'Walking' : busy ? 'Punch' : 'Idle');
        const hp = clamp(e.hp / e.maxHp, 0, 1), showHp = hp < 1 && !it.dying;
        u.hpBg.visible = u.hpFg.visible = showHp;
        if (showHp) { u.hpFg.scale.x = 0.4 * hp; u.hpFg.position.x = -0.2 * (1 - hp); u.hpFg.material = M.hpFg[hp > 0.6 ? 0 : hp > 0.3 ? 1 : 2]; }
        if (it.selected) {
          if (!selRings[selN]) { selRings[selN] = new THREE.Mesh(G.ring, M.ring); scene.add(selRings[selN]); }
          const r = selRings[selN];
          r.visible = true; r.position.set(wx, 0.015, wz); r.scale.setScalar(1 + Math.sin(f.now / 250) * 0.05); selN++;
        }
        u.lastSeen = f.now;
        // the rest of its route, dashed, with a marker on the goal (an order lasts until it is done)
        u.routeSeen = !!it.route;
        if (it.route) {
          const key = it.route.join(',') + (it.replanned ? 'r' : '');
          if (!u.route) {
            u.route = new THREE.Group();
            u.route.add(new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: TEAM[e.owner], dashSize: 0.12, gapSize: 0.1, transparent: true, opacity: 0.9 })));
            u.route.add(new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: TEAM[e.owner], size: 0.17, sizeAttenuation: true })));
            const pin = new THREE.Mesh(G.cone7, M.teamGlow[e.owner]); pin.scale.set(0.08, 0.2, 0.08); pin.rotation.x = Math.PI; u.route.add(pin);
            scene.add(u.route);
          }
          if (u.routeKey !== key) {
            u.routeKey = key;
            const pts = it.route.map(c => { const [x, z] = world(c % W, Math.floor(c / W)); return new THREE.Vector3(x, 0.04, z); });
            pts[0].set(wx, 0.04, wz);
            const line = u.route.children[0]; line.geometry.dispose(); line.geometry = new THREE.BufferGeometry().setFromPoints(pts); line.computeLineDistances();
            line.material.color.setHex(it.replanned ? 0x34d399 : TEAM[e.owner]);
            u.route.children[1].geometry.dispose(); u.route.children[1].geometry = new THREE.BufferGeometry().setFromPoints(pts.slice(1).map(p => p.clone().setY(0.06)));
            u.route.children[1].material.color.setHex(it.replanned ? 0x34d399 : TEAM[e.owner]);
            u.route.children[2].position.copy(pts.at(-1)).setY(0.3);
          }
          u.route.children[0].geometry.attributes.position.setXYZ(0, wx, 0.04, wz); u.route.children[0].geometry.attributes.position.needsUpdate = true;
          u.route.children[2].position.y = 0.28 + Math.sin(f.now / 300) * 0.04;
          u.route.visible = true;
        }
      }
    }
    for (let i = selN; i < selRings.length; i++) selRings[i].visible = false;
    for (const [id, g] of structures) if (!seenS.has(id)) { scene.remove(g); structures.delete(id); }
    for (const [id, u] of units) if (!seenU.has(id) || !u.routeSeen) { if (u.route) u.route.visible = false; }
    for (const [id, u] of units) if (!seenU.has(id)) { scene.remove(u.root); if (u.route) scene.remove(u.route); units.delete(id); if (cam.follow === id) { goal.mode = 'orbit'; goal.follow = null; } }

    // hover cell
    if (f.hover >= 0 && f.hover < W * H) { const [hx, hz] = world(f.hover % W, Math.floor(f.hover / W)); hoverTile.position.set(hx, 0.012, hz); hoverTile.visible = true; } else hoverTile.visible = false;

    // shots on an arc, then a flash
    const list = f.shots?.list || [], p = f.shots?.p ?? 1;
    list.forEach((sh, i) => {
      const [ball, flash] = shot(i), [x0, z0] = world(sh.from % W, Math.floor(sh.from / W)), [x1, z1] = world(sh.to % W, Math.floor(sh.to / W));
      const k = Math.min(1, p * 1.6);
      ball.visible = k < 1; ball.position.set(x0 + (x1 - x0) * k, 0.45 + Math.sin(k * Math.PI) * 0.6, z0 + (z1 - z0) * k);
      const a = k < 1 ? 0 : 1 - (p * 1.6 - 1) / 0.6;
      flash.visible = a > 0; flash.position.set(x1, 0.4, z1); flash.scale.setScalar(2 + (1 - a) * 3); flash.material.opacity = a * 0.7;
    });
    for (let i = list.length; i < shotPool.length; i++) { shotPool[i].visible = false; flashPool[i].visible = false; }
  }

  function placeCamera(dt) {
    const e = 1 - Math.exp(-dt * 8);
    if (goal.mode === 'follow' || goal.mode === 'pov') {
      const u = units.get(goal.follow);
      if (!u) { goal.mode = 'orbit'; goal.follow = null; }
      else if (goal.mode === 'follow') { goal.tx = u.root.position.x; goal.tz = u.root.position.z; goal.yaw = u.yaw + Math.PI; }
    }
    cam.tx += (goal.tx - cam.tx) * e; cam.tz += (goal.tz - cam.tz) * e; cam.dist += (goal.dist - cam.dist) * e;
    cam.pitch += ((goal.top ? 1.52 : goal.pitch) - cam.pitch) * e; cam.yaw = lerpAngle(cam.yaw, goal.yaw, e); cam.mode = goal.mode;
    for (const [id, u] of units) u.root.visible = !(goal.mode === 'pov' && id === goal.follow);   // no own body in the eyes
    if (goal.mode === 'pov' && units.get(goal.follow)) {
      const u = units.get(goal.follow), eye = u.root.position.clone(); eye.y = u.size * 0.95;
      const fwd = new THREE.Vector3(Math.sin(u.yaw), -0.12, Math.cos(u.yaw));
      camera.position.lerp(eye.clone().addScaledVector(fwd, 0.05), Math.min(1, e * 2));
      camera.up.set(0, 1, 0);
      camera.lookAt(eye.addScaledVector(fwd, 4));
      camera.fov = 70;
    } else {
      const cp = Math.cos(cam.pitch);
      camera.position.set(cam.tx + Math.sin(cam.yaw) * cp * cam.dist, Math.sin(cam.pitch) * cam.dist, cam.tz + Math.cos(cam.yaw) * cp * cam.dist);
      camera.up.set(0, 1, 0);
      if (cam.pitch > 1.5) camera.up.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
      camera.lookAt(cam.tx, 0, cam.tz);
      camera.fov = 45;
    }
    camera.updateProjectionMatrix();
  }

  function resize() {
    const r = frame.getBoundingClientRect(), w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    const c = renderer.getSize(new THREE.Vector2());
    if (c.x !== w || c.y !== h) { renderer.setSize(w, h, false); camera.aspect = w / h; }
  }
  function loop(t) {
    if (!visible) return;
    rafId = requestAnimationFrame(loop);
    if (document.hidden) return;
    const dt = Math.min(0.1, tPrev ? (t - tPrev) / 1000 : 0.016); tPrev = t;
    tick?.();
    if (!frameData) return;
    resize();
    apply(frameData, dt);
    for (const u of units.values()) { u.mixer.update(dt); placeProps(u); }
    placeCamera(dt);
    renderer.render(scene, camera);
  }

  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), ndc = new THREE.Vector2(), hit = new THREE.Vector3();
  function groundAt(clientX, clientY) {
    const r = frame.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(plane, hit) ? hit : null;
  }
  const leaveFollow = () => { if (goal.mode !== 'orbit') { goal.mode = 'orbit'; goal.follow = null; goal.pitch = Math.max(goal.pitch, 0.6); } };

  return {
    canvas: el,
    get mode() { return goal.mode; },
    get unitIds() { return [...units.keys()]; },
    setVisible(on) {
      visible = on; el.style.display = on ? 'block' : 'none';
      cancelAnimationFrame(rafId); tPrev = 0;
      if (on) rafId = requestAnimationFrame(loop);
    },
    update,
    cellAt(clientX, clientY) {
      const p = groundAt(clientX, clientY); if (!p || !W) return -1;
      const x = Math.floor(p.x + W / 2), y = Math.floor(p.z + H / 2);
      return x >= 0 && y >= 0 && x < W && y < H ? y * W + x : -1;
    },
    pan(dx, dy) {
      leaveFollow();
      const r = frame.getBoundingClientRect(), k = (0.83 * cam.dist) / r.height, ky = k / Math.max(0.35, Math.sin(cam.pitch));
      const c = Math.cos(cam.yaw), s = Math.sin(cam.yaw);                // screen right on the ground: (c, -s); forward: (-s, -c)
      goal.tx = clamp(goal.tx - c * dx * k - s * dy * ky, -W, W);
      goal.tz = clamp(goal.tz + s * dx * k - c * dy * ky, -H, H);
    },
    orbit(dx, dy) { if (goal.mode === 'pov') leaveFollow(); goal.yaw -= dx * 0.008; goal.top = false; goal.pitch = clamp(goal.pitch + dy * 0.005, 0.22, 1.5); },
    tilt(d) { goal.top = false; goal.pitch = clamp(goal.pitch + d, 0.22, 1.5); },
    zoom(f) { goal.dist = clamp(goal.dist / f, 1.5, Math.max(W, H) * 2.2); },
    camera(action, opts = {}) {
      if (action === 'left' || action === 'right') { const q = Math.PI / 2; goal.yaw = Math.round(goal.yaw / q) * q + (action === 'left' ? -q : q); }
      else if (action === 'in' || action === 'out') this.zoom(action === 'in' ? 1.25 : 0.8);
      else if (action === 'top') { leaveFollow(); goal.top = !goal.top; return goal.top; }
      else if (action === 'home') home();
      else if (action === 'focus' && opts.cells?.length) {
        leaveFollow();
        const pts = opts.cells.map(c => world(c % W, Math.floor(c / W)));
        goal.tx = pts.reduce((a, p) => a + p[0], 0) / pts.length; goal.tz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
        goal.dist = clamp(3 + Math.max(...pts.map(p => Math.hypot(p[0] - goal.tx, p[1] - goal.tz))) * 2, 3, Math.max(W, H));
      } else if ((action === 'follow' || action === 'pov') && opts.unit != null && units.has(opts.unit)) {
        if (goal.mode === action && goal.follow === opts.unit) { leaveFollow(); return false; }
        goal.mode = action; goal.follow = opts.unit;
        if (action === 'follow') { goal.dist = 3.2; goal.pitch = 0.5; goal.top = false; }
        return true;
      }
      return goal.top;
    },
    dispose() { this.setVisible(false); renderer.dispose(); el.remove(); },
  };
}
