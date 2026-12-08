/* Hermes Office — Milestone 1
   Low-poly grid office with simulated walking agents, chat/thinking bubbles,
   and clickable agents with an info menu. Simulated data, no real Hermes backend.
*/
(function () {
  'use strict';

  // ---------- Config ----------
  const GRID_W = 26, GRID_H = 18;      // grid cells
  const CELL = 1.0;                      // world units per cell
  const FLOOR_Y = 0;
  const STORAGE_KEY = 'hermes-office-layout-v1';

  // ---------- Renderer / Scene / Camera ----------
  const app = document.getElementById('app');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  // Chunkier 3D: cap the pixel ratio at the pref (1 by default, 0.5 in "2x
  // pixels" mode) so 2x renders low and upscales with image-rendering:
  // pixelated on the canvas (set in index.html CSS).
  function applyPixelScale() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, OL.chrome.prefs.pixelScale));
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  applyPixelScale();
  OL.chrome.setPixelScaleApplier(applyPixelScale);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a1d2b);
  scene.fog = new THREE.Fog(0x1a1d2b, 22, 46);

  const camera = OL.camera.camera;
  const orbit = OL.camera.orbit;
  const updateCamera = OL.camera.updateCamera;

  // ---------- Retro chrome (OL.chrome: SFX, CRT, boot, toasts) ----------
  const CHROME = OL.chrome;
  const sfx = CHROME.sfx;
  const toast = CHROME.toast;

  // Distance fade for labels/bubbles scales with the room: a fixed 28 u
  // threshold hid every label and bubble once the floor grew to 26x18
  // (diagonal ~32 u) because the camera sits further back.
  const ROOM_DIAG = Math.hypot(GRID_W, GRID_H);
  const LABEL_FAR = Math.max(28, ROOM_DIAG * 1.25);
  const LABEL_NEAR = LABEL_FAR * 0.55;

  // ---------- Lights ----------
  const hemi = new THREE.HemisphereLight(0xcfd8ff, 0x3a2f28, 1.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2d9, 1.95);
  sun.position.set(14, 24, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -26; sun.shadow.camera.right = 26;
  sun.shadow.camera.top = 26; sun.shadow.camera.bottom = -26;
  sun.shadow.camera.far = 70;
  scene.add(sun);

  // ---------- Materials (voxel-ish, flat) ----------
  const M = {
    floor:   new THREE.MeshStandardMaterial({ color: 0xcbb489, roughness: .9, flatShading: true }),
    floorAlt:new THREE.MeshStandardMaterial({ color: 0xc2ad7c, roughness: .9, flatShading: true }),
    wall:    new THREE.MeshStandardMaterial({ color: 0x8f9aa8, roughness: .85, flatShading: true }),
    wallTop: new THREE.MeshStandardMaterial({ color: 0xaab4c2, roughness: .8, flatShading: true }),
    desk:    new THREE.MeshStandardMaterial({ color: 0x7a5230, roughness: .8, flatShading: true }),
    deskTop: new THREE.MeshStandardMaterial({ color: 0xb98a56, roughness: .75, flatShading: true }),
    chair:   new THREE.MeshStandardMaterial({ color: 0x3e5c76, roughness: .8, flatShading: true }),
    sofa:    new THREE.MeshStandardMaterial({ color: 0x5c4a6e, roughness: .85, flatShading: true }),
    plant:   new THREE.MeshStandardMaterial({ color: 0x3fae6a, roughness: .8, flatShading: true }),
    pot:     new THREE.MeshStandardMaterial({ color: 0x8a5a3a, roughness: .85, flatShading: true }),
    screen:  new THREE.MeshStandardMaterial({ color: 0x1d2b3a, roughness: .4, emissive: 0x3fd0ff, emissiveIntensity: .55, flatShading: true }),
    copy:    new THREE.MeshStandardMaterial({ color: 0xb8b2a4, roughness: .7, flatShading: true }),
    shelf:   new THREE.MeshStandardMaterial({ color: 0x6b4a2e, roughness: .8, flatShading: true }),
    book:    new THREE.MeshStandardMaterial({ color: 0xc0503f, roughness: .8, flatShading: true }),
    rug:     new THREE.MeshStandardMaterial({ color: 0x9c4a4a, roughness: .95, flatShading: true }),
    board:   new THREE.MeshStandardMaterial({ color: 0x2f5d3a, roughness: .9, flatShading: true }),
    paper:   new THREE.MeshStandardMaterial({ color: 0xf3ead2, roughness: .9, flatShading: true }),
    cooler:  new THREE.MeshStandardMaterial({ color: 0x7fc4d8, roughness: .6, flatShading: true }),
    pillar:  new THREE.MeshStandardMaterial({ color: 0x6e7a88, roughness: .8, flatShading: true }),
  };

  function box(w, h, d, mat, x, y, z, parent) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    (parent || scene).add(m);
    return m;
  }

  // ---------- Contact shadows (no real shadow maps) ----------
  // One shared radial-gradient texture; each floor-standing item gets a soft
  // dark plane just above the floor, sized to its footprint. Surface/wall
  // items (y > 0) get none — their shadow is the host's.
  const CONTACT_SHADOW_TEX = (function () {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(0,0,0,0.62)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  function makeContactShadow(w, d) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(0.1, w), Math.max(0.1, d)),
      new THREE.MeshBasicMaterial({ map: CONTACT_SHADOW_TEX, transparent: true, opacity: 0.35, depthWrite: false })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.02;
    mesh.renderOrder = 2;
    return mesh;
  }

  // ---------- Grid helpers ----------
  const halfW = GRID_W / 2, halfH = GRID_H / 2;
  function cellToWorld(cx, cz) { return { x: cx - halfW + 0.5, z: cz - halfH + 0.5 }; }
  function worldToCell(x, z) { return { cx: Math.round(x + halfW - 0.5), cz: Math.round(z + halfH - 0.5) }; }

  OL.pathfinding.init({ gridW: GRID_W, gridH: GRID_H, typeBlocks, itemDims });
  const isBlocked = OL.pathfinding.isBlocked;
  const recomputeBlocked = OL.pathfinding.recomputeBlocked;
  const findPath = OL.pathfinding.findPath;
  const pathFor = OL.pathfinding.pathFor;
  const nearestFree = OL.pathfinding.nearestFree;
  const nearestFreeUnclaimed = OL.pathfinding.nearestFreeUnclaimed;
  const cellClaimed = OL.pathfinding.cellClaimed;
  const separateAgents = OL.pathfinding.separateAgents;
  const adjacentCells = OL.pathfinding.adjacentCells;
  const findPathToTarget = OL.pathfinding.findPathToTarget;
  function footprintCenter(item) {
    const { w, h } = rotSize(item);
    return { x: item.cx - halfW + w / 2, z: item.cz - halfH + h / 2 };
  }
  function cellsFree(type, cx, cz, ignoreId, rot) {
    const t = FURNITURE_TYPES[type];
    if (!t) return false;
    const r = ((rot || 0) % 360 + 360) % 360;
    let w = t.w, h = t.h;
    if (r === 90 || r === 270) { const tmp = w; w = h; h = tmp; }
    let selfCells = null;
    if (ignoreId !== undefined && ignoreId !== null) {
      const it = layout.find(i => i.id === ignoreId);
      if (it) {
        const { w: sw, h: sh } = rotSize(it);
        selfCells = new Set();
        for (let dx = 0; dx < sw; dx++) for (let dz = 0; dz < sh; dz++) selfCells.add((it.cx + dx) + ',' + (it.cz + dz));
      }
    }
    for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) {
      const ccx = cx + dx, ccz = cz + dz;
      if (ccx < 0 || ccz < 0 || ccx >= GRID_W || ccz >= GRID_H) return false;
      const key = ccx + ',' + ccz;
      if (selfCells && selfCells.has(key)) continue;
      if (isBlocked(ccx, ccz)) return false;
    }
    return true;
  }

  // ---------- Floor (voxel cells) ----------
  for (let cz = 0; cz < GRID_H; cz++) {
    for (let cx = 0; cx < GRID_W; cx++) {
      const mat = (cx + cz) % 2 === 0 ? M.floor : M.floorAlt;
      const { x, z } = cellToWorld(cx, cz);
      const cell = box(CELL * 0.96, 0.12, CELL * 0.96, mat, x, -0.06, z);
      cell.receiveShadow = true; cell.castShadow = false;
    }
  }

  // ---------- Walls (full perimeter; wall-mounted decor hangs flush) ----------
  const wallH = 2.2;
  const wallMeshes = [];   // for label/bubble occlusion raycasts (room walls)
  function wallBox(w, h, d, mat, x, y, z) {
    const m = box(w, h, d, mat, x, y, z);
    wallMeshes.push(m);
    return m;
  }
  wallBox(GRID_W + 1, wallH, 0.4, M.wall, 0, wallH / 2, -halfH - 0.2);
  box(GRID_W + 1, 0.35, 0.5, M.wallTop, 0, wallH + 0.17, -halfH - 0.2);
  wallBox(0.4, wallH, GRID_H + 1, M.wall, -halfW - 0.2, wallH / 2, 0);
  box(0.5, 0.35, GRID_H + 1, M.wallTop, -halfW - 0.2, wallH + 0.17, 0);
  wallBox(GRID_W + 1, wallH, 0.4, M.wall, 0, wallH / 2, halfH + 0.2);
  box(GRID_W + 1, 0.35, 0.5, M.wallTop, 0, wallH + 0.17, halfH + 0.2);
  wallBox(0.4, wallH, GRID_H + 1, M.wall, halfW + 0.2, wallH / 2, 0);
  box(0.5, 0.35, GRID_H + 1, M.wallTop, halfW + 0.2, wallH + 0.17, 0);

  // ---------- Furniture layout (data-driven, persisted) ----------
  let interactables = [];

  function buildDesk(item) {
    const g = new THREE.Group();
    g.add(box(1.4, 0.12, 0.9, M.deskTop, 0, 0.78, 0, g));
    box(0.12, 0.72, 0.8, M.desk, -0.55, 0.4, 0, g);
    box(0.12, 0.72, 0.8, M.desk, 0.55, 0.4, 0, g);
    box(0.5, 0.34, 0.06, M.screen, 0, 1.05, -0.22, g);
    box(0.08, 0.18, 0.08, M.desk, 0, 0.9, -0.22, g);
    const chairSide = item.facing === 'N' ? -1 : 1;
    box(0.5, 0.1, 0.5, M.chair, 0, 0.42, chairSide * 0.85, g);
    box(0.5, 0.5, 0.12, M.chair, 0, 0.66, chairSide * 1.12, g);
    box(0.12, 0.4, 0.12, M.chair, -0.18, 0.2, chairSide * 0.85, g);
    box(0.12, 0.4, 0.12, M.chair, 0.18, 0.2, chairSide * 0.85, g);
    return g;
  }

  function buildSofa() {
    const g = new THREE.Group();
    box(2.2, 0.45, 0.9, M.sofa, 0, 0.22, 0, g);
    box(2.2, 0.45, 0.25, M.sofa, 0, 0.55, -0.38, g);
    box(2.4, 0.04, 1.6, M.rug, 0, 0.03, 0.9, g);
    return g;
  }

  function buildPlant() {
    const g = new THREE.Group();
    box(0.4, 0.4, 0.4, M.pot, 0, 0.2, 0, g);
    box(0.5, 0.7, 0.5, M.plant, 0, 0.75, 0, g);
    box(0.34, 0.5, 0.34, M.plant, 0, 1.25, 0, g);
    return g;
  }

  function buildShelf() {
    const g = new THREE.Group();
    box(1.6, 1.9, 0.5, M.shelf, 0, 0.95, 0, g);
    for (let i = 0; i < 5; i++) {
      box(0.28, 0.3 + Math.random() * 0.35, 0.34, i % 2 ? M.book : M.paper, -0.55 + i * 0.28, 1.15, 0.12, g);
    }
    return g;
  }

  function buildCooler() {
    const g = new THREE.Group();
    box(0.45, 0.9, 0.45, M.cooler, 0, 0.45, 0, g);
    box(0.3, 0.35, 0.3, new THREE.MeshStandardMaterial({ color: 0x9fd8e8, roughness: .3, transparent: true, opacity: .7 }), 0, 1.05, 0, g);
    return g;
  }

  function buildCopy() {
    const g = new THREE.Group();
    box(1.3, 0.9, 1.1, M.copy, 0, 0.45, 0, g);
    box(1.3, 0.18, 0.7, M.copy, 0, 1.0, -0.18, g);
    box(0.9, 0.06, 0.4, M.paper, 0, 0.62, 0.45, g);
    return g;
  }

  // Writing station: a small table with a typewriter + sheet (used by agents
  // working text tasks — docs, notes, DEVLOG, reports).
  function buildTypewriter(item) {
    const g = new THREE.Group();
    box(1.0, 0.1, 0.7, M.deskTop, 0, 0.74, 0, g);
    box(0.1, 0.7, 0.6, M.desk, -0.4, 0.38, 0, g);
    box(0.1, 0.7, 0.6, M.desk, 0.4, 0.38, 0, g);
    box(0.62, 0.22, 0.44, M.copy, 0, 0.9, 0, g);          // machine body
    for (let r = 0; r < 2; r++) for (let k = 0; k < 6; k++) {
      box(0.055, 0.04, 0.055, M.paper, -0.225 + k * 0.09, 1.02, 0.02 + r * 0.1, g); // keys
    }
    box(0.5, 0.05, 0.08, M.screen, 0, 1.06, -0.22, g);    // carriage
    box(0.34, 0.3, 0.02, M.paper, 0, 1.24, -0.26, g);     // sheet of paper
    const chairSide = item.facing === 'N' ? -1 : 1;
    box(0.42, 0.08, 0.42, M.chair, 0, 0.42, chairSide * 0.7, g);
    box(0.42, 0.4, 0.1, M.chair, 0, 0.62, chairSide * 0.92, g);
    return g;
  }

  const FURNITURE_TYPES = {
    desk:       { label: 'Desk',         w: 1, h: 1, build: buildDesk,       defaultFacing: 'S' },
    typewriter: { label: 'Typewriter',   w: 1, h: 1, build: buildTypewriter, defaultFacing: 'S' },
    sofa:       { label: 'Sofa',         w: 2, h: 1, build: buildSofa },
    plant:      { label: 'Plant',        w: 1, h: 1, build: buildPlant },
    shelf:      { label: 'Shelf',        w: 1, h: 1, build: buildShelf },
    cooler:     { label: 'Water cooler', w: 1, h: 1, build: buildCooler },
    copy:       { label: 'Copy machine', w: 1, h: 1, build: buildCopy },
  };

  // --- Placement attributes ---
  // mount/support/blocks/snap come straight from the catalog entry; the few
  // procedural types (no catalog row) default to floor-standing, blocking,
  // grid-snapped furniture.
  function typeEntry(type) { return FURNITURE_TYPES[type] || null; }
  function typeMount(type) { const t = typeEntry(type); return (t && t.mount) || 'floor'; }
  function typeSupport(type) { const t = typeEntry(type); return (t && t.support) || null; }
  function typeBlocks(type) { const t = typeEntry(type); return t ? !!t.blocks : true; }
  function typeSnap(type) { const t = typeEntry(type); return t ? !!t.snap : true; }
  function typeWallY(type) { const t = typeEntry(type); return (t && t.defaultWallY != null) ? t.defaultWallY : 1.9; }
  // Surface and wall items place freely (not grid-snapped); floor items snap.
  function isFreePlacement(type) { return typeMount(type) !== 'floor'; }
  function isWallType(type) { return typeMount(type) === 'wall'; }

  // ---------- Wall-mount placement (single source of truth) ----------
  // A wall item's `rot` encodes its wall: 0 north, 90 west, 180 south, 270 east
  // (the measured convention: north clock works at rot 0, west at rot 90).
  // The model's front face is local +Z for the whole pack (dial/screen/board),
  // so the back face is local -Z; the group is placed so the back face sits
  // exactly ON the wall plane and the front faces into the room. The voxel
  // bboxes are NOT origin-centred, so every offset comes from the measured
  // per-model bbox (catalog bboxMin/bboxMax * fit), never from size/2.
  const WALL_DEFS = {
    north: { rot: 0,   axis: 'z', plane: -halfH, along: 'x' },
    south: { rot: 180, axis: 'z', plane:  halfH, along: 'x' },
    west:  { rot: 90,  axis: 'x', plane: -halfW, along: 'z' },
    east:  { rot: 270, axis: 'x', plane:  halfW, along: 'z' },
  };
  function wallFromRot(rot) {
    const r = ((rot || 0) % 360 + 360) % 360;
    if (r === 180) return 'south';
    if (r === 90) return 'west';
    if (r === 270) return 'east';
    return 'north';
  }
  // Scaled bbox for a model in group-local units (fallback: centred size box).
  function wallBBox(type) {
    const e = MODEL_BY_TYPE[type];
    const t = FURNITURE_TYPES[type];
    const fit = (t && t.fit) || 1;
    if (e && Array.isArray(e.bboxMin) && Array.isArray(e.bboxMax)) {
      return {
        min: [e.bboxMin[0] * fit, e.bboxMin[1] * fit, e.bboxMin[2] * fit],
        max: [e.bboxMax[0] * fit, e.bboxMax[1] * fit, e.bboxMax[2] * fit],
      };
    }
    const s = (t && t.size) || [1, 1, 0.1];
    return { min: [-s[0] / 2 * fit, -s[1] / 2 * fit, -s[2] / 2 * fit], max: [s[0] / 2 * fit, s[1] / 2 * fit, s[2] / 2 * fit] };
  }
  // Group transform for a wall item: {x, y, z, rot(deg)}. The back face (the
  // side touching the wall) is on the wall plane; the model's visual centre
  // sits at item.y and its centre along the wall sits at the stored
  // cell+offset. `facing` (catalog, 0 or 180) is the model's own front-face
  // direction: most wall decor faces local +Z, but TVs/whiteboards/picture
  // frames/doors draw their face on local -Z, so they need a 180° flip.
  function wallMountPlacement(item) {
    const bb = wallBBox(item.type);
    const t = FURNITURE_TYPES[item.type];
    const fit = (t && t.fit) || 1;
    const facing = (MODEL_BY_TYPE[item.type] && MODEL_BY_TYPE[item.type].facing) || 0;
    const backLocal = facing === 180 ? bb.max[2] : bb.min[2];
    const xc = (bb.min[0] + bb.max[0]) / 2;
    const yc = (bb.min[1] + bb.max[1]) / 2;
    const wall = wallFromRot(item.rot);
    const def = WALL_DEFS[wall];
    const theta = ((def.rot + facing) * Math.PI) / 180;
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    let along;
    if (def.along === 'x') {
      const base = cellToWorld(item.cx, 0).x;
      along = base + ((item.ox != null ? item.ox : 0.5) - 0.5) * CELL;
    } else {
      const base = cellToWorld(0, item.cz).z;
      along = base + ((item.oz != null ? item.oz : 0.5) - 0.5) * CELL;
    }
    let x, z;
    if (wall === 'north' || wall === 'south') {
      // depth axis = z: back face world z = group.z + backLocal*cosT = plane
      x = along - xc * cosT;                    // local x centre tracks along
      z = def.plane - backLocal * cosT;
    } else {
      // depth axis = x: back face world x = group.x + backLocal*sinT = plane
      x = def.plane - backLocal * sinT;
      z = along + xc * sinT;                    // local x centre tracks along (z)
    }
    // Anchor on the bbox bottom for floor-standing wall items (doors, whose
    // defaultWallY is 0); otherwise anchor on the bbox centre so item.y is the
    // visual centre height the user picks on the wall.
    const anchor = typeWallY(item.type) === 0 ? bb.min[1] : yc;
    return { x, y: (item.y || 0) - anchor, z, rot: (def.rot + facing) % 360 };
  }
  // Build a wall item from a wall-pick hit (shared by the ghost preview and the
  // commit path so previewing and clicking produce the SAME transform).
  function wallItemFromPick(wp, type) {
    const def = WALL_DEFS[wp.wall];
    const t = FURNITURE_TYPES[type];
    const minY = typeWallY(type) === 0 ? 0 : 0.9;
    let y = wp.p.y;
    if (!(y >= minY && y <= 2.3)) y = typeWallY(type);
    y = Math.max(minY, Math.min(2.3, y));
    const item = { type, cx: 0, cz: 0, ox: 0.5, oz: 0.5, rot: def.rot, y };
    const { w, h } = itemDims(type, def.rot);
    if (def.along === 'x') {
      const of = offsetOf(wp.p.x, 0);
      item.cx = Math.max(0, Math.min(GRID_W - w, of.cx));
      item.ox = of.ox;
    } else {
      const of = offsetOf(0, wp.p.z);
      item.cz = Math.max(0, Math.min(GRID_H - h, of.cz));
      item.oz = of.oz;
    }
    return item;
  }

  // Footprint dimensions of a furniture type at a rotation (swap w/h at
  // 90°/270°). Single source of truth for collision/bounds/ring and the
  // navigation grid. Exposed for integration with pathfinding.
  function itemDims(type, rot) {
    const t = FURNITURE_TYPES[type];
    let w = t ? t.w : 1, h = t ? t.h : 1;
    const r = ((rot || 0) % 360 + 360) % 360;
    if (r === 90 || r === 270) { const tmp = w; w = h; h = tmp; }
    return { w, h };
  }
  function rotSize(item) { return itemDims(item.type, item.rot); }

  const DEFAULT_LAYOUT = [
    { type: 'copy',  cx: 1, cz: 1 },
    { type: 'desk',  cx: 9,  cz: 2, facing: 'S' },
    { type: 'desk',  cx: 11, cz: 2, facing: 'S' },
    { type: 'desk',  cx: 9,  cz: 5, facing: 'S' },
    { type: 'desk',  cx: 11, cz: 5, facing: 'S' },
    { type: 'desk',  cx: 9,  cz: 8, facing: 'N' },
    { type: 'desk',  cx: 11, cz: 8, facing: 'N' },
    { type: 'typewriter', cx: 9,  cz: 10, facing: 'N' },
    { type: 'typewriter', cx: 11, cz: 10, facing: 'N' },
    { type: 'sofa',  cx: 1,  cz: 8 },
    { type: 'shelf', cx: 13, cz: 8 },
    { type: 'plant', cx: 0,  cz: 0 },
    { type: 'plant', cx: 15, cz: 0 },
    { type: 'plant', cx: 0,  cz: 11 },
    { type: 'plant', cx: 15, cz: 11 },
    { type: 'plant', cx: 7,  cz: 0 },
    { type: 'cooler',cx: 7,  cz: 11 },
  ];

  const CATALOG = OL.catalog.data;
  const MODEL_BY_TYPE = OL.catalog.modelByType;
  OL.catalog.registerTypes(FURNITURE_TYPES);

  // Designed default office: cubicle pods (east), open desks (west), lounge,
  // coffee station and copy corner (south). `rot` orients a model (chairs face
  // their desk, couch faces the room); `y` lifts countertop items onto a surface.
  // Designed default office on a 26x18 grid (bigger room): three private
  // offices on the west wall (pods open east), two back-to-back cubicle
  // blocks of four pods (north half opens north, south half opens south, so
  // every seat is reached from an aisle), an open office of facing desk rows,
  // a lounge with two couches facing a coffee table, and a copy corner where
  // the printer sits on a table and the cabinets face the aisle.
  const MODEL_LAYOUT = [
    // poffice
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 0, cz: 1, rot: 90 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 0, cz: 1 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 1, cz: 1, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 1, cz: 2, rot: 180 },
    // poffice
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 0, cz: 4, rot: 90 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 0, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 1, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 1, cz: 5, rot: 180 },
    // poffice
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 0, cz: 7, rot: 90 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 0, cz: 7 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 1, cz: 7, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 1, cz: 8, rot: 180 },
    // cabinet
    { type: 'm:Misc/Foundry_Misc_Cabinet_01', cx: 2, cz: 3, rot: 270 },
    // plant
    { type: 'm:Misc/Foundry_Misc_Plant_01', cx: 2, cz: 6 },
    // cabinet
    { type: 'm:Misc/Foundry_Misc_Cabinet_01', cx: 2, cz: 9, rot: 270 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 6, cz: 2, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 6, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 7, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 7, cz: 3 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 9, cz: 2, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 9, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 10, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 10, cz: 3 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 6, cz: 5 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 6, cz: 5 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 7, cz: 5, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 7, cz: 6, rot: 180 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 9, cz: 5 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 9, cz: 5 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 10, cz: 5, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 10, cz: 6, rot: 180 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 15, cz: 2, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 15, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 16, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 16, cz: 3 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 18, cz: 2, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 18, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 19, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 19, cz: 3 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 15, cz: 5 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 15, cz: 5 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 16, cz: 5, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 16, cz: 6, rot: 180 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 18, cz: 5 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 18, cz: 5 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 19, cz: 5, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 19, cz: 6, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 6, cz: 10 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 7, cz: 10, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 7, cz: 11, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 6, cz: 14 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 7, cz: 14, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 7, cz: 13 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 9, cz: 10 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 10, cz: 10, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 10, cz: 11, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 9, cz: 14 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 10, cz: 14, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 10, cz: 13 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 12, cz: 10 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 13, cz: 10, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 13, cz: 11, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 12, cz: 14 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 13, cz: 14, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 13, cz: 13 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 15, cz: 10 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 16, cz: 10, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 16, cz: 11, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 15, cz: 14 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 16, cz: 14, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 16, cz: 13 },
    // couch
    { type: 'm:Lounge/Foundry_Couch_Lobby_01', cx: 1, cz: 13 },
    { type: 'm:Lounge/Foundry_Couch_Lobby_01', cx: 1, cz: 16, rot: 180 },
    // coffee-table
    { type: 'm:Tables/Foundry_Table_Coffee_01', cx: 2, cz: 14 },
    // plant
    { type: 'm:Misc/Foundry_Misc_Plant_01', cx: 0, cz: 12 },
    { type: 'm:Misc/Foundry_Misc_Plant_01', cx: 5, cz: 12 },
    { type: 'm:Misc/Foundry_Misc_Plant_01', cx: 5, cz: 17 },
    // station
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 12, cz: 9 },
    // appliance
    { type: 'm:Misc/Coffee/Foundry_Misc_Coffee_01', cx: 12, cz: 9, y: 1.1 },
    // meeting
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 21, cz: 8 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 21, cz: 7 },
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 22, cz: 9, rot: 180 },
    // copy-table
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 21, cz: 11 },
    // printer
    { type: 'm:Misc/Electronics/Foundry_Misc_Printer_01', cx: 21, cz: 11, y: 1.1 },
    // cabinet
    { type: 'm:Misc/Foundry_Misc_Cabinet_01', cx: 24, cz: 12, rot: 270 },
    { type: 'm:Misc/Foundry_Misc_Cabinet_01', cx: 24, cz: 13, rot: 270 },
    // prop
    { type: 'm:Misc/Trashcans/Foundry_Misc_Trashcan_01', cx: 21, cz: 14 },
    // wall
    { type: 'm:Misc/Foundry_Misc_Clock_01', cx: 3, cz: 0, y: 1.9 },
    { type: 'm:Misc/Foundry_Misc_Clock_01', cx: 12, cz: 0, y: 1.9 },
    { type: 'm:Misc/Foundry_Misc_Clock_01', cx: 20, cz: 0, y: 1.9 },
    { type: 'm:Misc/Foundry_Misc_Whiteboard_01', cx: 8, cz: 0, y: 1.8 },
    // door — Objects A pilot: hinged door_open/door_close via OfficeObjects
    { type: 'm:Misc/Foundry_Misc_Door_01', cx: 5, cz: 0, rot: 0 },
    { type: 'm:Misc/Electronics/Foundry_Misc_TV_Wall_01', cx: 25, cz: 6, rot: 270, y: 1.7 },
    { type: 'm:Misc/Electronics/Foundry_Misc_TV_Wall_01', cx: 0, cz: 13, rot: 90, y: 1.6 },
    { type: 'm:Misc/Foundry_Misc_Clock_01', cx: 10, cz: 17, rot: 180, y: 1.9 },
  ];

  let nextItemId = 1;
  function normalizeItem(it) {
    const t = FURNITURE_TYPES[it.type];
    if (!t) return null;
    const cx = Math.round(it.cx), cz = Math.round(it.cz);
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null;
    // Normalise rotation BEFORE the bounds check so a 90°/270° multi-cell
    // footprint is validated against its rotated (swapped) width/height.
    const rot = [0, 90, 180, 270].indexOf(it.rot) >= 0 ? it.rot : 0;
    const { w, h } = rotSize({ type: it.type, rot });
    if (cx < 0 || cz < 0 || cx + w > GRID_W || cz + h > GRID_H) return null;
    const facing = it.facing === 'N' ? 'N' : 'S';
    const y = Number.isFinite(it.y) && it.y > 0 ? it.y : 0;
    const ox = Number.isFinite(it.ox) ? Math.max(0, Math.min(1, Math.round(it.ox / 0.05) * 0.05)) : 0.5;
    const oz = Number.isFinite(it.oz) ? Math.max(0, Math.min(1, Math.round(it.oz / 0.05) * 0.05)) : 0.5;
    return { id: typeof it.id === 'number' ? it.id : nextItemId++, type: it.type, cx, cz, ox, oz, facing: t.defaultFacing ? facing : undefined, rot, y };
  }

  function loadLayout() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return null;
      const items = arr.map(normalizeItem).filter(Boolean);
      if (!items.length) return null;
      const seen = new Set();
      items.forEach(it => { if (seen.has(it.id)) it.id = nextItemId++; seen.add(it.id); });
      return items;
    } catch (e) { return null; }
  }

  function saveLayout() {
    try {
      const out = layout.map(it => ({ type: it.type, cx: it.cx, cz: it.cz, ox: it.ox != null ? it.ox : 0.5, oz: it.oz != null ? it.oz : 0.5, facing: it.facing, rot: it.rot || 0, y: it.y || 0 }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
    } catch (e) { /* storage unavailable — non-fatal */ }
  }

  function defaultLayout() {
    const source = (CATALOG && Array.isArray(CATALOG.models) && CATALOG.models.length) ? MODEL_LAYOUT : DEFAULT_LAYOUT;
    return source.map((it, i) => ({ id: i + 1, type: it.type, cx: it.cx, cz: it.cz, ox: it.ox != null ? it.ox : 0.5, oz: it.oz != null ? it.oz : 0.5, facing: it.facing, rot: it.rot || 0, y: it.y || 0 }));
  }

  let layout = loadLayout() || defaultLayout();
  nextItemId = Math.max(0, ...layout.map(i => i.id)) + 1;

  const furnitureGroups = new Map();

  function removeFurnitureGroup(id) {
    const rec = furnitureGroups.get(id);
    if (!rec) return;
    scene.remove(rec.group);
    if (window.OfficeObjects) window.OfficeObjects.unregisterInstance(id);
    furnitureGroups.delete(id);
  }

  function addFurnitureGroup(item) {
    const t = FURNITURE_TYPES[item.type];
    const g = t.build(item);
    let x, z;
    let wallY = null, wallRotDeg = null;
    const mount = typeMount(item.type);
    if (mount === 'wall') {
      // Wall items: the BACK face of the model's bbox sits exactly on the wall
      // plane (gap 0). The depth axis is the model's own local z; because the
      // voxel bboxes are NOT origin-centred (e.g. a clock's z spans -0.8..-0.7),
      // the offset must come from the bbox, not from size[2]/2.
      const tr = wallMountPlacement(item);
      x = tr.x; z = tr.z;
      wallY = tr.y;
      wallRotDeg = tr.rot;
    } else if (isFreePlacement(item.type)) {
      // surface items: place within the cell (sub-grid offset), on the stored height
      const base = cellToWorld(item.cx, item.cz);
      const ox = item.ox != null ? item.ox : 0.5;
      const oz = item.oz != null ? item.oz : 0.5;
      x = base.x + (ox - 0.5) * CELL;
      z = base.z + (oz - 0.5) * CELL;
    } else {
      const c = footprintCenter(item);        // floor items keep cell snapping
      x = c.x; z = c.z;
    }
    // floor-standing item: soft contact shadow on the floor, sized to its
    // footprint (skip items resting on surfaces — y>0 — and wall-hung items)
    if (mount === 'floor' && !(item.y > 0)) {
      const t = FURNITURE_TYPES[item.type];
      let sw, sd;
      if (t && t.size) { sw = t.size[0] * (t.fit || 1); sd = t.size[2] * (t.fit || 1); }
      else { const rsz = rotSize(item); sw = rsz.w * CELL; sd = rsz.h * CELL; }
      g.add(makeContactShadow(sw * 0.92, sd * 0.92));
    }
    g.position.set(x, wallY != null ? wallY : (item.y || 0), z);
    g.rotation.y = ((wallRotDeg != null ? wallRotDeg : (item.rot || 0)) * Math.PI) / 180;
    g.traverse(o => { o.userData.itemId = item.id; });
    scene.add(g);
    furnitureGroups.set(item.id, { item, group: g });
    if (window.OfficeObjects) window.OfficeObjects.registerInstance(item, g);
  }

  function rebuildFurniture() {
    for (const id of [...furnitureGroups.keys()]) removeFurnitureGroup(id);
    layout.forEach(addFurnitureGroup);
    recomputeBlocked(layout);
    rebuildInteractables();
  }

  rebuildFurniture();

  // ---------- Undo / redo (bounded history of layout snapshots) ----------
  // Every layout mutation (place, delete, drag-end, rotate, prop drop, reset)
  // pushes the pre-mutation state onto the undo stack. Ctrl+Z / Ctrl+Shift+Z
  // (Cmd on mac) walk the stacks; a fresh mutation clears the redo stack.
  // Snapshots carry BOTH the layout items and the seat assignments, so
  // undoing a delete restores the chair AND its seat mapping.
  const HISTORY_MAX = 50;
  const undoStack = [];
  const redoStack = [];
  function cloneLayout() { return layout.map(i => Object.assign({}, i)); }
  function snapshotState() { return { layout: cloneLayout(), seats: Object.assign({}, OL.seats.seats) }; }
  function pushLayoutHistory(snap) {
    undoStack.push(snap || snapshotState());
    if (undoStack.length > HISTORY_MAX) undoStack.shift();
    redoStack.length = 0;
  }
  function restoreLayout(snap) {
    layout = snap.layout || snap;
    OL.seats.setSeats(Object.assign({}, (snap.seats || {})));
    nextItemId = Math.max(0, ...layout.map(i => i.id)) + 1;
    rebuildFurniture();
    if (selectedItemId !== null && !layout.some(i => i.id === selectedItemId)) {
      setSelectedItem(null);
    } else {
      updateSelectionRing();
    }
    updateDeleteButton();
    saveLayout();
    saveSeats();
    syncSeatMarkers();
  }
  function undoLayout() {
    if (!undoStack.length) { sfx('error'); return; }
    redoStack.push(snapshotState());
    restoreLayout(undoStack.pop());
    sfx('undo');
    toast('UNDO ' + undoStack.length + '/' + HISTORY_MAX);
  }
  function redoLayout() {
    if (!redoStack.length) { sfx('error'); return; }
    undoStack.push(snapshotState());
    restoreLayout(redoStack.pop());
    sfx('redo');
    toast('REDO ' + redoStack.length + '/' + HISTORY_MAX);
  }

  // Kanban board on back wall (placeholder visual)
  {
    const g = new THREE.Group(); g.position.set(2.5, 1.5, -halfH + 0.05); scene.add(g);
    box(3.2, 1.4, 0.1, M.board, 0, 0, 0, g);
    for (let i = 0; i < 3; i++) box(0.7, 0.9, 0.12, M.paper, -1.05 + i * 1.05, 0, 0.06, g);
  }

  // Rug center (decor, non-blocking)
  {
    const { x, z } = cellToWorld(1, 9);
    box(3.6, 0.03, 2.6, M.rug, x + 0.5, 0.02, z + 0.5);
  }

  // ---------- Interactable objects (derived from furniture) ----------
  function rebuildInteractables() {
    interactables = [];
    layout.forEach(it => {
      const { w, h } = rotSize(it);
      const cells = [];
      for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) cells.push([it.cx + dx, it.cz + dz]);
      const role = (FURNITURE_TYPES[it.type] || {}).role;
      if (it.type.indexOf('m:') === 0) {
        // Objects A: config-matched items with no catalog role (door, PC,
        // wall TV…) register as interactables under their object key, so tool
        // routing (card D) and agents can target them.
        if (!role && window.OfficeObjects && window.OfficeObjects.objectKeyForItem) {
          const okey = window.OfficeObjects.objectKeyForItem(it);
          if (okey) interactables.push({ id: okey, label: window.OfficeObjects.labelFor(okey) || okey, cells });
        }
        // interactables register from role (a surface coffee machine on a
        // counter still acts as a cooler; a floor printer as copy machine)
        if (role === 'desk') interactables.push({ id: 'desk', label: 'desk', cells });
        else if (role === 'typewriter') interactables.push({ id: 'typewriter', label: 'typewriter', cells });
        else if (role === 'lobby') interactables.push({ id: 'lobby', label: 'lobby sofa', cells, itemId: it.id });
        else if (role === 'copy') interactables.push({ id: 'copy', label: 'copy machine', cells });
        else if (role === 'cooler') interactables.push({ id: 'cooler', label: 'water cooler', cells });
        else if (role === 'study') interactables.push({ id: 'study', label: 'study shelf', cells });
      }
      else if (it.type === 'desk') interactables.push({ id: 'desk', label: 'desk', cells });
      else if (it.type === 'typewriter') interactables.push({ id: 'typewriter', label: 'typewriter', cells });
      else if (it.type === 'copy') interactables.push({ id: 'copy', label: 'copy machine', cells });
      else if (it.type === 'sofa') interactables.push({ id: 'lobby', label: 'lobby sofa', cells, itemId: it.id });
      else if (it.type === 'shelf') interactables.push({ id: 'study', label: 'study shelf', cells });
      else if (it.type === 'cooler') interactables.push({ id: 'cooler', label: 'water cooler', cells });
    });
  }

  // ---------- Agents ----------
  // Data comes from the single source adapter (source.js, docs/CONTRACT.md).
  // The simulated adapter reads fixtures/hermes-sample.json; the inline list
  // below is only a fallback if source.js is absent.
  // The roster may arrive LATE (the live adapter prefetches asynchronously —
  // no synchronous XHR in any init path): syncAgentsToRoster() diffs
  // bridge.roster events against this list and spawns/despawns agents live.
  let agentDefs = (window.source && window.source.roster()) || [
    { name: 'Ada',  role: 'Coder',          color: 0x4f8fd0, skin: 0xf2c9a0 },
    { name: 'Bo',   role: 'Tool Caller',    color: 0x4fa06a, skin: 0xe0b08a },
    { name: 'Cy',   role: 'Graphic Artist', color: 0xd06a9c, skin: 0xf2d2b0 },
    { name: 'Dev',  role: 'Writer',         color: 0xd0a04f, skin: 0xdba67e },
    { name: 'Sam',  role: 'Sysop',          color: 0x9a6ad0, skin: 0xe8c49a },
  ].filter(a => a && a.name);
  function sysopNameFor(defs) {
    return ((defs.find(a => a.sysop) || defs[defs.length - 1]) || {}).name || 'Sam';
  }
  let SYSOP_NAME = sysopNameFor(agentDefs);
  function setAgentDefs(defs) { agentDefs = defs; }
  function setSysopName(name) { SYSOP_NAME = name; }

  // Honest status buckets shared by the topbar counter, the roster strip and
  // the agent menu: working = on a task (walking/interacting/thinking); idle =
  // settled (idle/resting/seeking). Every agent falls into exactly one bucket
  // so the three numbers always sum to the profile count.
  // Working means WORK: an agent is "working" only when it owns a kanban task in
  // running/ready. Nothing else counts — not the walk/interact animation, and
  // not recent session chatter (a profile that answered a chat message has no
  // task, so it is idle).
  function agentWork(a) {
    if (!a || !a.def) return null;
    const name = a.def.name;
    try {
      if (typeof kanbanTasks !== 'undefined' && kanbanTasks) {
        const t = kanbanTasks.find(t =>
          (t.who === name || t.assignee === name) &&
          (t.col === 'running' || t.col === 'ready' || t.status === 'running'));
        if (t) return { kind: 'task', label: t.title || 'a task' };
      }
    } catch (e) { /* during boot the stores may not exist yet */ }
    return null;
  }
  function stateBucket(state, agent) {
    if (agent) return agentWork(agent) ? 'working' : 'idle';
    if (state === 'walking' || state === 'interacting' || state === 'thinking') return 'working';
    return 'idle';   // idle, resting, seeking
  }

  // ---------- Voxel Foundry cast: animated character models ----------
  // Original CC0-1.0 characters generated by the Voxel Foundry pipeline (see
  // CREDITS.md). GLBs carry a node rig plus idle/walk/run/sit/sit_type/wave/
  // cheer/talk clips; crew.js reads them with the vendored three core build
  // (no GLTFLoader dependency).
  const CREW_DIR = 'assets/crew/';
  const CREW_CAST = { default: 'Atlas', coder: 'Byte', researcher: 'Nova', sysop: 'Sentry', writer: 'Quill' };
  const CREW_NAMES = ['Atlas', 'Byte', 'Nova', 'Sentry', 'Quill'];

  // ---------- Crew selection (user picks the crew model per agent) ----------
  // Two config layers on top of the role defaults, resolved in this order
  // (docs/CREW.md):
  //   1. localStorage['hermes-office-crew-v1'] — user picks from the agent panel
  //   2. assets/crew-mapping.json              — repo-shipped seed assignments
  //   3. CREW_CAST[roleKey(def)]               — role default (original behaviour)
  //   4. CREW_NAMES[i % len]                   — index fallback
  // agentKey = def.name — the per-agent identifier the roster UI (data-name),
  // kanban matching (t.who) and source.talk() all use. The dashboard is a
  // static bundle with no disk-write channel, so user picks persist via
  // localStorage — the same mechanism the seat assignments use (SEATS_KEY).
  const CREW_MAP_URL = 'assets/crew-mapping.json';
  const CREW_CATALOG_URL = 'assets/crew/catalog.json';
  const CREW_LS_KEY = 'hermes-office-crew-v1';
  let crewFileAssignments = {};
  let crewUserAssignments = {};
  let crewCatalogNames = null;   // null = catalog unresolved → fall back to CREW_NAMES

  // Fail-soft logging (card t_43e5be3f): ONE non-fatal console.warn per
  // config layer per boot — never console.error, never a throw. Corrupt,
  // missing or version-drifted config must degrade to the role defaults
  // without blocking dashboard startup.
  let crewFileWarned = false;
  let crewOverlayWarned = false;
  function crewWarnLayer(layer, msg) {
    if (layer === 'overlay') { if (crewOverlayWarned) return; crewOverlayWarned = true; }
    else { if (crewFileWarned) return; crewFileWarned = true; }
    console.warn('[crew] ' + msg + ' — falling back to role defaults');
  }

  // Validate one {version, assignments} document from either config layer
  // (the localStorage overlay or the bundled crew-mapping.json file).
  // Returns the assignments object, or null when the document is missing,
  // malformed, or version-drifted — the caller then falls through to the
  // next layer. Version guard: only version 1 is understood; anything else
  // is ignored (with one warning) so a future schema can never be misread
  // by this build.
  function crewAssignmentsFrom(doc, layer, label) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      crewWarnLayer(layer, label + ': config missing or malformed');
      return null;
    }
    if (doc.version !== 1) {
      crewWarnLayer(layer, label + ': unsupported version ' + JSON.stringify(doc.version) + ' (expected 1)');
      return null;
    }
    if (!doc.assignments || typeof doc.assignments !== 'object' || Array.isArray(doc.assignments)) {
      crewWarnLayer(layer, label + ': assignments missing or not an object');
      return null;
    }
    return doc.assignments;
  }

  function loadCrewUserAssignments() {
    let raw = null;
    try { raw = localStorage.getItem(CREW_LS_KEY); } catch (e) { return; }  // storage unavailable — non-fatal (same as seats)
    if (!raw) return;                          // no overlay yet — normal first run, nothing to warn about
    let doc = null;
    try { doc = JSON.parse(raw); } catch (e) { doc = null; }
    const a = crewAssignmentsFrom(doc, 'overlay', CREW_LS_KEY);
    if (a) crewUserAssignments = a;           // invalid overlay ignored → file seed → role defaults
  }
  // Write path (card t_43e5be3f): the channel identified by the config-write
  // investigation (t_882adbf8) is the Card F pattern — the dashboard is
  // static gateway content with NO disk-write channel (objects.js:63-66), so
  // user picks persist in this localStorage overlay, mirroring the
  // object-config OVERRIDE_KEY and the seats panel SEATS_KEY. The bundled
  // crew-mapping.json stays the repo-shipped seed; editing it in the repo is
  // the documented paste-back path. localStorage.setItem is a single atomic
  // key write; rapid changes are coalesced by queueCrewSave() and a pending
  // write is flushed on pagehide, so nothing is lost on a quick reload.
  function saveCrewUserAssignments() {
    try {
      localStorage.setItem(CREW_LS_KEY, JSON.stringify({ version: 1, assignments: crewUserAssignments }));
    } catch (e) { /* storage unavailable — non-fatal (same as seats) */ }
  }
  const CREW_SAVE_DEBOUNCE_MS = 250;
  let crewSaveTimer = null;
  function queueCrewSave() {
    if (crewSaveTimer) clearTimeout(crewSaveTimer);
    crewSaveTimer = setTimeout(() => { crewSaveTimer = null; saveCrewUserAssignments(); }, CREW_SAVE_DEBOUNCE_MS);
  }
  function flushCrewSave() {
    if (!crewSaveTimer) return;
    clearTimeout(crewSaveTimer);
    crewSaveTimer = null;
    saveCrewUserAssignments();
  }
  window.addEventListener('pagehide', flushCrewSave);
  // Fetch the shipped seed config + the model catalog once at boot. Both are
  // non-blocking and resolve before the first crew model is applied (crewReady)
  // and before the roster dropdown lists options. Failure of either is
  // non-fatal: assignments fall back to role defaults, the catalog falls back
  // to CREW_NAMES. The catalog manifest is generated by scanning assets/crew/
  // (tools/update_crew_catalog.mjs), so future cast additions appear here
  // automatically — no hardcoded option list in the UI.
  const crewReady = (function () {
    loadCrewUserAssignments();
    // Boot re-read (card t_43e5be3f): this fetch resolves BEFORE loadCrew()
    // applies any model (loadCrew gates on crewReady), so the first crew
    // paint already honours the persisted assignments. Missing / malformed /
    // version-drifted file → empty assignments + one non-fatal warning.
    const pMap = fetch(CREW_MAP_URL, { cache: 'no-store' })
      .then(r => (r.ok ? r.json().catch(() => null) : null))
      .then(obj => {
        const a = crewAssignmentsFrom(obj, 'file', CREW_MAP_URL);
        if (a) crewFileAssignments = a;
      })
      .catch(() => { crewAssignmentsFrom(null, 'file', CREW_MAP_URL); });
    const pCat = fetch(CREW_CATALOG_URL, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(obj => {
        const list = obj && Array.isArray(obj.models)
          ? obj.models.map(m => (typeof m === 'string' ? m : (m && m.name)))
              .filter(n => typeof n === 'string' && n)
          : null;
        if (list && list.length) crewCatalogNames = list;
      })
      .catch(() => { crewCatalogNames = null; });
    return Promise.all([pMap, pCat]);
  })();
  crewReady.then(() => { if (getSelectedAgent()) refreshMenu(); });  // refresh open menu when the catalog lands
  function crewKnownNames() { return crewCatalogNames || CREW_NAMES; }
  // agentKeyFor — the SINGLE source of truth for the key crew assignments are
  // stored under (crew-mapping.json "assignments", localStorage overlay, and
  // the roster dropdown). Chosen key: def.name — the most stable per-agent
  // identifier in the roster: the UI tags rows with data-name (renderRoster),
  // kanban task matching (t.who / doingFor) and source.talk() all key on it,
  // and it survives roster churn. Role keys (roleKey(def)) are NOT unique per
  // agent (multiple agents can share a role), so they are only used for the
  // CREW_CAST default layer, never as assignment keys. (Not to be confused
  // with the seat layer's resolveAgentKey(), which intentionally uses role
  // keys because seats are per-role, not per-agent.) Decision documented in
  // ticket t_611d1b0e.
  function agentKeyFor(a) {
    return a && a.def && a.def.name ? a.def.name : null;
  }
  // The assignment for an agent (user layer first, then the shipped file), or
  // null. Non-string junk values in either layer are ignored.
  function crewAssignmentFor(a) {
    const key = agentKeyFor(a);
    if (!key) return null;
    const v = crewUserAssignments[key] || crewFileAssignments[key];
    return typeof v === 'string' && v ? v : null;
  }

  // Pick each agent's character: user assignment → role default → index
  // fallback. An assignment naming a model that is not in the (resolved)
  // catalog falls through to the role default — never a console error,
  // never a broken agent.
  function crewNameFor(a, i) {
    const assigned = crewAssignmentFor(a);
    if (assigned && (!crewCatalogNames || crewCatalogNames.indexOf(assigned) >= 0)) return assigned;
    return CREW_CAST[roleKey(a.def)] || CREW_NAMES[i % CREW_NAMES.length];
  }

  function loadCrew() {
    if (!window.Crew) return;
    // Wait for the crew config (file assignments + catalog) so a seeded
    // assignment is honoured on the FIRST pass, not just after a reload.
    crewReady.then(() => {
      const want = {};
      agents.forEach((a, i) => { want[crewNameFor(a, i)] = true; });
      Object.keys(want).forEach(name => {
        window.Crew.load(CREW_DIR + name + '.json').then(model => {
          agents.forEach((a, i) => {
            const target = crewNameFor(a, i);
            if (target === name && !a.crew) applyCrewModel(a, model, name);
          });
        }).catch(err => console.warn('[crew] ' + name + ' failed to load:', err && err.message));
      });
    });
  }

  // Live swap after a dropdown change (crew-selection card): re-resolve the
  // agent's model from the (already saved) assignment and re-apply it. No-op
  // when the agent already shows the resolved model.
  function applyAgentCrew(agent) {
    if (!agent || !window.Crew) return;
    const i = agents.indexOf(agent);
    const name = crewNameFor(agent, i < 0 ? 0 : i);
    if (agent.crew && agent.crewModelName === name) return;
    window.Crew.load(CREW_DIR + name + '.json').then(model => {
      applyCrewModel(agent, model, name);
    }).catch(err => console.warn('[crew] ' + name + ' failed to load:', err && err.message));
  }

  // Follow each agent: ring hugs the floor, label floats above the head with a
  // distance fade and never z-fights (depthTest:false on the sprite). Also
  // declutters labels: if two projected label positions land within ~40px of
  // each other, the lower one is lifted up by roughly a label height so the
  // name pills never overlap when agents cluster (e.g. `default` + `researcher`).
  const _projV = new THREE.Vector3();
  function projectToScreen(v3) {
    _projV.copy(v3).project(camera);
    return {
      x: (_projV.x * 0.5 + 0.5) * window.innerWidth,
      y: (-_projV.y * 0.5 + 0.5) * window.innerHeight,
      z: _projV.z,
    };
  }
  OL.agents.init({
    scene, renderer, box, rotSize, paperMat: M.paper, cellToWorld,
    isBlocked, nearestFree, nearestFreeUnclaimed, pathFor, findPathToTarget,
    agentWork, doingFor, interactableById, itemById, releaseToolClaim,
    getSelectedAgent: OL.ui.getSelectedAgent,
    onDespawn: onAgentDespawn,
  });
  const agents = OL.agents.agents;
  OL.pathfinding.setAgents(agents);
  const roleKey = OL.agents.roleKey;
  const ROLE_COLORS = OL.agents.ROLE_COLORS;
  const roleColorFor = OL.agents.roleColorFor;
  const labelEntry = OL.agents.labelEntry;
  const spawnAgent = OL.agents.spawnAgent;
  const despawnAgent = OL.agents.despawnAgent;
  const popBlockedAgents = OL.agents.popBlockedAgents;
  const updateAgent = OL.agents.updateAgent;
  const updateAgentIdentity = OL.agents.updateAgentIdentity;
  const startWalk = OL.agents.startWalk;
  const arriveAtGoal = OL.agents.arriveAtGoal;
  const doorGoalFor = OL.agents.doorGoalFor;
  const ambientChat = OL.agents.ambientChat;
  const updateDoorClosers = OL.agents.updateDoorClosers;
  const cellTouchingItem = OL.agents.cellTouchingItem;
  const applyCrewModel = OL.agents.applyCrewModel;
  OL.ui.init({
    agents, sfx, toast, CATALOG, FURNITURE_TYPES, MODEL_BY_TYPE, CREW_CAST, roleKey,
    GRID_W, GRID_H, isBlocked, pathFor, undoStack, redoStack,
    stateBucket, itemById, typeMount, crewAssignmentFor, crewKnownNames, agentKeyFor,
    queueCrewSave, applyAgentCrew, startHandoff, updateHint, updateRotateLabel, updateTaskPapers,
    setCameraPreset: OL.camera.setCameraPreset, focusAgent: OL.camera.focusAgent,
    seatItemForAgent: OL.seats.seatItemForAgent, seatKeyOf: OL.seats.seatKeyOf,
    isSeatableItem: OL.seats.isSeatableItem, assignSeat: OL.seats.assignSeat, releaseSeat: OL.seats.releaseSeat,
    updateRosterSelection: OL.roster.updateRosterSelection, renderMessages: OL.roster.renderMessages,
    getHandoffAnim: () => handoffAnim,
    getKanbanTasks: () => kanbanTasks,
    getCrewUserAssignments: () => crewUserAssignments,
    getSysopName: () => SYSOP_NAME,
    isDesignMode: () => designMode,
    getPendingType: () => pendingType,
    setPendingType: (t) => { pendingType = t; },
    setPendingRot: (r) => { pendingRot = r; },
    seenTools: () => seenToolNames,
  });
  const openMenu = OL.ui.openMenu;
  const closeMenu = OL.ui.closeMenu;
  const refreshMenu = OL.ui.refreshMenu;
  const renderItemInspector = OL.ui.renderItemInspector;
  const openItemInspector = OL.ui.openItemInspector;
  const itemTypeLabel = OL.ui.itemTypeLabel;
  const renderKanban = OL.ui.renderKanban;
  const toggleKanban = OL.ui.toggleKanban;
  const toggleMessages = OL.ui.toggleMessages;
  const handleEscape = OL.ui.handleEscape;
  const handleRailNavKey = OL.ui.handleRailNavKey;
  const toggleShortcuts = OL.ui.toggleShortcuts;
  const syncFollowToggle = OL.ui.syncFollowToggle;
  const renderStatusSub = OL.ui.renderStatusSub;
  const updateClock = OL.ui.updateClock;
  const renderPluginStatus = OL.ui.renderPluginStatus;
  const handleApiStatus = OL.ui.handleApiStatus;
  const setObjectsView = OL.ui.setObjectsView;
  const validateObjectConfig = OL.ui.validateObjectConfig;
  const applyObjectsDraft = OL.ui.applyObjectsDraft;
  const maybeCoach = OL.ui.maybeCoach;
  const railNavRows = OL.ui.railNavRows;
  const syncRailNav = OL.ui.syncRailNav;
  const railOn = OL.ui.railOn;
  const getSelectedAgent = OL.ui.getSelectedAgent;
  const setSelectedAgent = OL.ui.setSelectedAgent;
  const getRailOpen = OL.ui.getRailOpen;
  const getRailTab = OL.ui.getRailTab;
  const getRailNavIndex = OL.ui.getRailNavIndex;
  const getObjectsView = OL.ui.getObjectsView;
  const getObjectsDraftRaw = OL.ui.getObjectsDraftRaw;
  const KANBAN_COLS = OL.ui.KANBAN_COLS;
  function onAgentDespawn(a) {
    if (getSelectedAgent() === a) setSelectedAgent(null);
    if (handoffAnim && (handoffAnim.fromAgent === a || handoffAnim.toAgent === a)) {
      handoffAnim = null;
      handoffPaper.visible = false;
    }
    // remove shadow clones keyed by name (they copy userData.agentIndex)
    const list = shadows[a.def.name];
    if (list) {
      list.forEach(s => { if (s.mesh && s.mesh.parent) s.mesh.parent.remove(s.mesh); });
      delete shadows[a.def.name];
    }
  }
  agentDefs.forEach((def, i) => agents.push(spawnAgent(def, i)));

  OL.roster.init({
    agents, roleColorFor, sfx, stateBucket,
    openMenu, focusAgent: OL.camera.focusAgent,
    setBubble: OL.bubbles.setBubble,
    getSelectedAgent, syncRailNav, cssHex, railOn,
    spawnAgent, despawnAgent, popBlockedAgents,
    sysopNameFor, setAgentDefs, setSysopName, updateTaskPapers,
  });
  const syncAgentsToRoster = OL.roster.syncAgentsToRoster;
  const buildRoster = OL.roster.buildRoster;
  const updateRosterStates = OL.roster.updateRosterStates;
  const updateRosterSelection = OL.roster.updateRosterSelection;
  const buildAgentEmptyRoster = OL.roster.buildAgentEmptyRoster;
  const renderMessages = OL.roster.renderMessages;
  const pushMessage = OL.roster.pushMessage;

  // ---------- Seats (assign a chair/workstation to an agent) ----------
  // Independent store, separate from the layout JSON:
  //   localStorage['hermes-office-seats-v1'] = { "<itemId>": "<agentKey>" }
  OL.bubbles.init({
    camera, agents, wallMeshes, labelEntry,
    getSelectedAgent,
    getRailOpen,
    labelNear: LABEL_NEAR, labelFar: LABEL_FAR,
  });
  OL.seats.init({
    agents, scene, ROLE_COLORS, FURNITURE_TYPES, MODEL_BY_TYPE,
    itemById, rotSize, cellToWorld, footprintCenter,
    adjacentCells, isBlocked, cellClaimed, findPathToTarget,
    roleKey, interactableById, arriveAtGoal,
    renderItemInspector, refreshMenu, sfx, toast,
    setBubble: OL.bubbles.setBubble,
  });
  const setBubble = OL.bubbles.setBubble;
  const tickBubbles = OL.bubbles.tickBubbles;
  const removeAgentBubbles = OL.bubbles.removeAgentBubbles;
  const updateBubbles = OL.bubbles.updateBubbles;
  const seatItemForAgent = OL.seats.seatItemForAgent;
  const seatKeyOf = OL.seats.seatKeyOf;
  const isSeatableItem = OL.seats.isSeatableItem;
  const seatCellFor = OL.seats.seatCellFor;
  const seatGoalFor = OL.seats.seatGoalFor;
  const releaseSeatSnap = OL.seats.releaseSeatSnap;
  const saveSeats = OL.seats.saveSeats;
  const syncSeatMarkers = OL.seats.syncSeatMarkers;
  const updateSeatMarkers = OL.seats.updateSeatMarkers;
  const SEAT_WALK_MUL = OL.seats.SEAT_WALK_MUL;
  const assignSeat = OL.seats.assignSeat;
  const releaseSeat = OL.seats.releaseSeat;
  OL.seats.boot();
 
  // An agent carries a paper when it owns a task in the 'running' status
  // (fall back to 'ready' when it has no running task). Used for both the 3D
  // papers and the multi-task shadows.
  function carryingFor(name) {
    return kanbanTasks.filter(t => t.who === name && (t.col === 'running' || t.col === 'ready'));
  }
  function doingFor(name) { return carryingFor(name); }
  function interactableById(id) { for (let i = 0; i < interactables.length; i++) if (interactables[i].id === id) return interactables[i]; return null; }

  // ---------- Raycast click ----------
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downPos = null;
  renderer.domElement.addEventListener('pointerdown', e => {
    downPos = [e.clientX, e.clientY];
    // Release focus from the design-bar search/model inputs: otherwise keydown
    // lands in a text field and Ctrl+Z / R / Delete are swallowed.
    const ae = document.activeElement;
    if (ae && typeof ae.blur === 'function' && ae !== document.body) ae.blur();
  });
  renderer.domElement.addEventListener('pointerup', e => {
    if (designMode) return; // design mode handled by its own pointerup
    if (e.button !== 0) return; // only left-click inspects; middle/right pan
    if (!downPos) return;
    const dx = e.clientX - downPos[0], dy = e.clientY - downPos[1];
    downPos = null;
    if (Math.hypot(dx, dy) > 5) return; // was a drag
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const meshes = [];
    agents.forEach(a => a.mesh.traverse(o => { if (o.isMesh) meshes.push(o); }));
    const hits = raycaster.intersectObjects(meshes, false);
    if (hits.length) {
      let obj = hits[0].object;
      while (obj && obj.userData.agentIndex === undefined) obj = obj.parent;
      // find agent by mesh parent chain
      for (let i = 0; i < agents.length; i++) {
        if (agents[i].mesh === obj || agents[i].mesh.children.includes(hits[0].object) || hits[0].object.parent === agents[i].mesh) {
          openMenu(agents[i]); return;
        }
      }
      // fallback: nearest agent within small screen distance
      let best = null, bestD = 60;
      agents.forEach(a => {
        const v = a.mesh.position.clone(); v.y += 1;
        v.project(camera);
        const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
        const d = Math.hypot(sx - e.clientX, sy - e.clientY);
        if (d < bestD) { bestD = d; best = a; }
      });
      if (best) { openMenu(best); return; }
    }
    // No agent hit: a furniture item opens the Item inspector (when not in
    // design mode — design mode has its own pointerup).
    const furnitureId = findItemAtPointer(e);
    if (furnitureId !== null) { openItemInspector(furnitureId); return; }
    closeMenu();
  });
  // Double-click an agent or a furniture item -> smooth tween to frame it.
  renderer.domElement.addEventListener('dblclick', e => {
    if (designMode) return;
    const a = findAgentAtPointer(e);
    if (a) { openMenu(a); focusAgent(a, true); return; }
    const itemId = findItemAtPointer(e);
    if (itemId !== null) {
      const it = itemById(itemId);
      if (it) { const c = footprintCenter(it); focusObject({ x: c.x, z: c.z }, 8); }
    }
  });

  // ---------- Camera module wiring (T1.4: camera.js) ----------
  OL.camera.init({
    renderer, raycaster, pointer,
    gridW: GRID_W, gridH: GRID_H,
    isDesignMode: () => designMode,
    onDesignPointerDown: handleDesignPointerDown,
    onDesignPointerMove: handleDesignPointerMove,
    onDesignPointerUp: handleDesignPointerUp,
    syncFollowToggle: syncFollowToggle,
  });
  const applyFraming = OL.camera.applyFraming;
  const setCameraPreset = OL.camera.setCameraPreset;
  const focusObject = OL.camera.focusObject;
  const focusAgent = OL.camera.focusAgent;
  const zoomStep = OL.camera.zoomStep;
  const keyPan = OL.camera.keyPan;
  const keyRot = OL.camera.keyRot;


  // ---------- Design mode ----------
  let designMode = false;
  let pendingType = (CATALOG && Array.isArray(CATALOG.models) && CATALOG.models.length) ? ('m:' + CATALOG.models[0].id) : 'desk';
  let pendingRot = 0;
  let selectedItemId = null;
  let dragItemId = null;
  let dragStart = null;
  let dragMoved = false;
  let dragGrip = null;
  let dragHistorySnapshot = null;   // pre-drag layout state, committed on drag-end

  const gridOverlay = new THREE.Group();
  {
    const pts = [];
    for (let cx = 0; cx <= GRID_W; cx++) { const x = cx - halfW; pts.push(x, 0.02, -halfH, x, 0.02, halfH); }
    for (let cz = 0; cz <= GRID_H; cz++) { const z = cz - halfH; pts.push(-halfW, 0.02, z, halfW, 0.02, z); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    gridOverlay.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.7, depthTest: false })));
    gridOverlay.children[0].renderOrder = 5;
  }
  gridOverlay.visible = false;
  scene.add(gridOverlay);

  const highlightMat = new THREE.MeshBasicMaterial({ color: 0x3fae6a, transparent: true, opacity: 0.35, depthWrite: false });
  const highlight = new THREE.Mesh(new THREE.PlaneGeometry(CELL * 0.96, CELL * 0.96), highlightMat);
  highlight.rotation.x = -Math.PI / 2;
  highlight.position.y = 0.03;
  highlight.visible = false;
  scene.add(highlight);

  const selectionMat = new THREE.MeshBasicMaterial({ color: 0xf3ead2, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
  const selectionRing = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), selectionMat);
  selectionRing.rotation.x = -Math.PI / 2;
  selectionRing.position.y = 0.035;
  selectionRing.visible = false;
  scene.add(selectionRing);

  // ---------- Hover affordance (muted ring + cursor) ----------
  // The hovered item gets a dimmer version of the selection ring so it reads
  // as interactive; the cursor switches to grab over furniture and pointer
  // over an agent, default elsewhere.
  const hoverMat = new THREE.MeshBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide });
  const hoverRing = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), hoverMat);
  hoverRing.rotation.x = -Math.PI / 2;
  hoverRing.position.y = 0.033;
  hoverRing.visible = false;
  scene.add(hoverRing);
  let hoverItemId = null;
  let _lastHx = -1, _lastHy = -1;
  function findAgentAtPointer(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const meshes = [];
    agents.forEach(a => a.mesh.traverse(o => { if (o.isMesh) meshes.push(o); }));
    const hits = raycaster.intersectObjects(meshes, false);
    if (!hits.length) return null;
    let obj = hits[0].object;
    while (obj && obj.userData.agentIndex === undefined) obj = obj.parent;
    if (obj && obj.userData.agentIndex !== undefined) return agents[obj.userData.agentIndex];
    return null;
  }
  function updateHover(e) {
    const ag = findAgentAtPointer(e);
    const furnitureId = findItemAtPointer(e);
    let cursor = '';
    // Outside design mode every furniture item is clickable (opens the Item
    // inspector), so it gets the pointer cursor; in design mode furniture is
    // grabbed/dragged and keeps the pixel-crosshair default (crosshair works
    // in both — the pixel hand = interactive, crosshair = actionable).
    if (furnitureId !== null || ag !== null) cursor = 'var(--cur-hand)';
    renderer.domElement.classList.toggle('cur-hand', cursor !== '');
    // faint hover blip (quiet, throttled by the pointermove rate limit below)
    // muted ring on the hovered furniture (skip the currently selected item —
    // its own selection ring already marks it, and it's being dragged)
    let ringId = furnitureId;
    if (ringId === selectedItemId) ringId = null;
    if (ringId !== null && ringId !== hoverItemId) {
      const it = itemById(ringId);
      if (it) {
        const { w, h } = rotSize(it);
        hoverRing.scale.set(w * CELL, h * CELL, 1);
        const c = footprintCenter(it);
        hoverRing.position.set(c.x, 0.033, c.z);
        hoverRing.visible = true;
        hoverItemId = ringId;
      }
    }
    if (ringId === null && hoverItemId !== null) { hoverRing.visible = false; hoverItemId = null; }
  }
  renderer.domElement.addEventListener('pointermove', e => {
    if (Math.abs(e.clientX - _lastHx) < 2 && Math.abs(e.clientY - _lastHy) < 2) return;
    _lastHx = e.clientX; _lastHy = e.clientY;
    updateHover(e);
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    hoverRing.visible = false; hoverItemId = null;
    renderer.domElement.classList.remove('cur-hand');
    if (designMode) { highlight.visible = false; mountHighlight.visible = false; wallHighlight.visible = false; supportRing.visible = false; }
  });

  const groundPick = new THREE.Mesh(
    new THREE.PlaneGeometry(GRID_W, GRID_H),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
  );
  groundPick.rotation.x = -Math.PI / 2;
  groundPick.position.y = 0.01;
  scene.add(groundPick);

  // Invisible vertical planes flush against the four room walls (north z=-halfH,
  // south z=+halfH, west x=-halfW, east x=+halfW), used to place wall items at
  // the pointer height.
  const wallMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const wallPickN = new THREE.Mesh(new THREE.PlaneGeometry(GRID_W + 1, 4), wallMat);
  wallPickN.position.set(0, 2, -halfH + 0.02);
  scene.add(wallPickN);
  const wallPickS = new THREE.Mesh(new THREE.PlaneGeometry(GRID_W + 1, 4), wallMat);
  wallPickS.rotation.y = Math.PI;
  wallPickS.position.set(0, 2, halfH - 0.02);
  scene.add(wallPickS);
  const wallPickW = new THREE.Mesh(new THREE.PlaneGeometry(GRID_H + 1, 4), wallMat);
  wallPickW.rotation.y = Math.PI / 2;
  wallPickW.position.set(-halfW + 0.02, 2, 0);
  scene.add(wallPickW);
  const wallPickE = new THREE.Mesh(new THREE.PlaneGeometry(GRID_H + 1, 4), wallMat);
  wallPickE.rotation.y = -Math.PI / 2;
  wallPickE.position.set(halfW - 0.02, 2, 0);
  scene.add(wallPickE);

  // Placement highlight for surface/wall items (a face at the target spot):
  // amber when a surface item has no support underneath (would fall to floor).
  const freeMat = new THREE.MeshBasicMaterial({ color: 0x3fae6a, transparent: true, opacity: 0.35, depthWrite: false });
  const amberMat = new THREE.MeshBasicMaterial({ color: 0xe0a020, transparent: true, opacity: 0.4, depthWrite: false });
  const mountHighlight = new THREE.Mesh(new THREE.PlaneGeometry(CELL * 0.6, CELL * 0.6), freeMat);
  mountHighlight.visible = false;
  scene.add(mountHighlight);
  // Surface ghost also highlights the supporting item's footprint ring.
  const supportRing = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }));
  supportRing.rotation.x = -Math.PI / 2;
  supportRing.position.y = 0.04;
  supportRing.visible = false;
  scene.add(supportRing);
  const wallHighlight = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), freeMat);
  wallHighlight.visible = false;
  scene.add(wallHighlight);

  const designBar = document.getElementById('design-bar');
  const designBtn = document.getElementById('design-btn');

  function itemById(id) { return layout.find(i => i.id === id); }

  function setSelectedItem(id) {
    selectedItemId = id;
    updateSelectionRing();
    updateDeleteButton();
    const rotBtn = document.getElementById('design-rotate');
    if (rotBtn) rotBtn.disabled = false;   // always usable: no selection rotates the pending type
    updateRotateLabel();
  }

  function updateSelectionRing() {
    const it = selectedItemId !== null ? itemById(selectedItemId) : null;
    if (!it || !designMode) { selectionRing.visible = false; return; }
    const { w, h } = rotSize(it);
    selectionRing.scale.set(w * CELL, h * CELL, 1);
    const { x, z } = footprintCenter(it);
    selectionRing.position.set(x, 0.035, z);
    selectionRing.visible = true;
  }

  // Hide both free-placement highlights.
  function hideMountHighlights() {
    mountHighlight.visible = false;
    wallHighlight.visible = false;
    supportRing.visible = false;
  }

  // Return the support item + top height under (x,z), mirroring supportHeightAt
  // but keeping the item so the surface ghost can ring it.
  function supportRecordAt(x, z, ignoreId) {
    _downOrigin.set(x, 12, z);
    raycaster.set(_downOrigin, _downDir);
    const hits = raycaster.intersectObjects(allFurnitureMeshes(), false);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const id = itemIdFromMesh(hit.object);
      if (id == null || id === ignoreId) continue;
      const it = itemById(id);
      if (!it) continue;
      const sup = typeSupport(it.type);
      if (!sup) continue;
      const n = hit.face && hit.face.normal;
      if (n && n.y < 0.6) continue;          // only upward-facing surfaces host
      return { item: it, y: it.y + sup.top };
    }
    return null;
  }

  // Surface item preview: a floor-level face at the pointer; green when there
  // is a support under the cursor, amber when it would fall to the floor.
  // Also rings the supporting item's footprint so the landing host is obvious.
  function updateSurfaceHighlight(e) {
    const p = pointAtPointer(e);
    if (!p) { hideMountHighlights(); return; }
    const rec = supportRecordAt(p.x, p.z, null);
    const sup = rec ? rec.y : null;
    mountHighlight.material = sup != null && sup > 0 ? freeMat : amberMat;
    mountHighlight.position.set(p.x, (sup != null ? sup : 0) + 0.03, p.z);
    mountHighlight.visible = true;
    wallHighlight.visible = false;
    // ring the host footprint when hovering a real support surface
    if (rec && rec.item) {
      const { w, h } = rotSize(rec.item);
      const c = footprintCenter(rec.item);
      supportRing.scale.set(w * CELL, h * CELL, 1);
      supportRing.position.set(c.x, 0.04, c.z);
      supportRing.visible = true;
    } else supportRing.visible = false;
  }

  // Wall item preview: a vertical face showing EXACTLY where the item's back
  // face will land (same transform as the commit path: wallItemFromPick +
  // wallMountPlacement), so previewing and clicking produce the same result.
  function updateWallHighlight(e) {
    const wp = wallPickAtPointer(e);
    if (!wp) { hideMountHighlights(); return; }
    const type = pendingType;
    const item = wallItemFromPick(wp, type);
    const tr = wallMountPlacement(item);
    mountHighlight.visible = false;
    wallHighlight.material = freeMat;
    supportRing.visible = false;
    const bb = wallBBox(type);
    const facing = (MODEL_BY_TYPE[type] && MODEL_BY_TYPE[type].facing) || 0;
    const backLocal = facing === 180 ? bb.max[2] : bb.min[2];
    const along = WALL_DEFS[wp.wall].along === 'x'
      ? (bb.max[0] - bb.min[0])
      : (bb.max[2] - bb.min[2]);
    const h = Math.max(0.3, bb.max[1] - bb.min[1]);
    wallHighlight.scale.set(Math.max(0.3, along), h, 1);
    wallHighlight.rotation.set(0, tr.rot * Math.PI / 180, 0);
    // The ghost face sits at the model's BACK face (the wall plane) — exactly
    // where the committed item's back lands — nudged 0.05 off the plane so it
    // stays visible in front of the wall geometry.
    const rot = tr.rot * Math.PI / 180;
    const eps = 0.05;
    const gx = wp.wall === 'north' || wp.wall === 'south' ? tr.x : tr.x + backLocal * Math.sin(rot) + (wp.wall === 'west' ? eps : -eps);
    const gz = wp.wall === 'west' || wp.wall === 'east' ? tr.z : tr.z + backLocal * Math.cos(rot) + (wp.wall === 'north' ? eps : -eps);
    wallHighlight.position.set(gx, item.y, gz);
    wallHighlight.visible = true;
  }

  function updateHighlight(cell, type, ignoreId, rot) {
    if (!cell || !type) { highlight.visible = false; hideMountHighlights(); return; }
    const t = FURNITURE_TYPES[type];
    if (isWallType(type)) { hideMountHighlights(); return; }
    if (isFreePlacement(type)) { hideMountHighlights(); return; }
    const r = ((rot != null ? rot : pendingRot) % 360 + 360) % 360;
    let w = t.w, h = t.h;
    if (r === 90 || r === 270) { const tmp = w; w = h; h = tmp; }
    const x = cell.cx - halfW + w / 2;
    const z = cell.cz - halfH + h / 2;
    highlight.scale.set(w * CELL * 0.96, h * CELL * 0.96, 1);
    highlight.position.set(x, 0.03, z);
    const valid = cellsFree(type, cell.cx, cell.cz, ignoreId, r);
    highlightMat.color.setHex(valid ? 0x3fae6a : 0xc0503f);
    highlight.visible = true;
  }

  function updateDeleteButton() {
    const btn = document.getElementById('design-delete');
    if (btn) btn.disabled = selectedItemId === null;
  }

  // Angle currently shown on the Rotate button: the selected item's rot when
  // one is selected, otherwise the pending rot (rot about to be applied).
  function activeRotAngle() {
    if (selectedItemId !== null) {
      const it = itemById(selectedItemId);
      if (it) return it.rot || 0;
    }
    return pendingRot;
  }

  // Re-label the Rotate button with the live angle (0/90/180/270).
  function updateRotateLabel() {
    const btn = document.getElementById('design-rotate');
    if (!btn) return;
    btn.textContent = 'Rotate ' + (activeRotAngle() % 360 || 0) + '\u00b0';
  }

  function updateHint() {
    if (getObjectsView()) { // card F: the Objects editor owns the hint while it is open
      const el0 = document.getElementById('design-hint-text');
      if (el0) el0.textContent = 'Objects config — bind tools + toggle state recipes · Apply stores the edit locally (same as layout) · Export JSON is the write-back channel';
      return;
    }
    const t = FURNITURE_TYPES[pendingType];
    const ang = pendingRot % 360 || 0;
    const mount = typeMount(pendingType);
    const mountPhrase = mount === 'surface' ? 'Drop it on a desk or table' : mount === 'wall' ? 'Click a wall to hang' : 'Click the floor to place';
    const text = 'Design — ' + mountPhrase + ': ' + t.label + ' @ ' + ang + '\u00b0 · R rotates · click to select · drag to move · Delete removes';
    const el = document.getElementById('design-hint-text');
    if (el) el.textContent = text;
    updateRotateLabel();
  }

  function setDesignMode(on) {
    designMode = on;
    designBtn.classList.toggle('active', on);
    designBar.classList.toggle('open', on);
    const rb = document.getElementById('design-rotate');
    if (rb) rb.disabled = !on;
    gridOverlay.visible = on;
    highlight.visible = false;
    mountHighlight.visible = false;
    wallHighlight.visible = false;
    supportRing.visible = false;
    selectionRing.visible = false;
    const featurePanel = document.getElementById('feature-panel');
    if (featurePanel) featurePanel.style.display = on ? 'none' : '';
    const hint = document.getElementById('hint');
    if (on) {
      closeMenu();
      if (hint) hint.style.display = 'none';
      updateHint();
    } else {
      setSelectedItem(null);
      if (hint) { hint.style.display = ''; hint.textContent = 'Drag to orbit · Right/Shift-drag to pan · Scroll to zoom · Double-click to focus'; }
    }
  }

  designBtn.addEventListener('click', () => { sfx(designMode ? 'undo' : 'select'); setDesignMode(!designMode); });





  document.getElementById('design-delete').addEventListener('click', () => {
    if (selectedItemId === null) return;
    deleteItem(selectedItemId);
  });

  function rotateSelected(dir) {
    const step = dir === -1 ? 270 : 90;      // -1 -> rotate the other way (Shift+R)
    if (selectedItemId === null) { pendingRot = (pendingRot + step) % 360; updateHint(); return; }
    const it = itemById(selectedItemId);
    if (!it) return;
    pushLayoutHistory();                    // undoable rotation
    it.rot = ((it.rot || 0) + step) % 360;
    removeFurnitureGroup(it.id);
    addFurnitureGroup(it);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
    updateHint();
    updateRotateLabel();
    updateSelectionRing();
  }
  document.getElementById('design-rotate').addEventListener('click', () => rotateSelected(1));

  document.getElementById('design-reset').addEventListener('click', () => {
    pushLayoutHistory();                    // reset becomes undoable, no confirm dialog
    layout = defaultLayout();
    nextItemId = layout.length + 1;
    // seats for items that no longer exist are dropped (undo restores them)
    const ids = new Set(layout.map(i => String(i.id)));
    if (OL.seats.pruneSeats(ids)) saveSeats();
    setSelectedItem(null);
    rebuildFurniture();
    syncSeatMarkers();
    saveLayout();
    sfx('select');
    toast('LAYOUT RESET');
  });

  function deleteItem(id) {
    pushLayoutHistory();                    // undoable delete
    layout = layout.filter(i => i.id !== id);
    OL.seats.dropSeatFor(id);   // seat cleared with the chair
    if (selectedItemId === id) setSelectedItem(null);
    removeFurnitureGroup(id);
    recomputeBlocked(layout);
    rebuildInteractables();
    syncSeatMarkers();
    saveLayout();
    sfx('delete');
  }

  // ---------- Placement (catalog-driven: mount/support/blocks/snap) ----------
  // All placed furniture meshes (surface + wall + floor). A support lookup must
  // consider props with support too, not just majors.
  function allFurnitureMeshes() {
    const meshes = [];
    furnitureGroups.forEach(rec => rec.group.traverse(o => { if (o.isMesh) meshes.push(o); }));
    return meshes;
  }
  function itemIdFromMesh(obj) {
    let o = obj;
    while (o && o.userData.itemId === undefined) o = o.parent;
    return o ? o.userData.itemId : null;
  }

  const _downOrigin = new THREE.Vector3();
  const _downDir = new THREE.Vector3(0, -1, 0);

  // Topmost support surface height at a world (x,z): raycast straight down and
  // take the nearest hit that belongs to an item with a non-null `support`.
  // Rest height = that item's own y + support.top (e.g. printer on a cabinet:
  // 0 + 2.2; papers on that printer: 2.2 + 0.7). Returns null when nothing
  // hosts (there the item falls to the floor at y=0 with an amber highlight).
  function supportHeightAt(x, z, ignoreId) {
    _downOrigin.set(x, 12, z);
    raycaster.set(_downOrigin, _downDir);
    const hits = raycaster.intersectObjects(allFurnitureMeshes(), false);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const id = itemIdFromMesh(hit.object);
      if (id == null || id === ignoreId) continue;
      const it = itemById(id);
      if (!it) continue;
      const sup = typeSupport(it.type);
      if (!sup) continue;
      const n = hit.face && hit.face.normal;
      if (n && n.y < 0.6) continue;          // only upward-facing surfaces host
      return it.y + sup.top;
    }
    return null;
  }

  // Sub-grid cell + offsets (0..1) for a world point.
  function offsetOf(x, z) {
    const cx = Math.floor(x + halfW);
    const cz = Math.floor(z + halfH);
    const cellX = cx - halfW, cellZ = cz - halfH;
    let ox = (x - cellX) / CELL;
    let oz = (z - cellZ) / CELL;
    ox = Math.max(0, Math.min(1, Math.round(ox / 0.05) * 0.05));
    oz = Math.max(0, Math.min(1, Math.round(oz / 0.05) * 0.05));
    return { cx, cz, ox, oz };
  }

  // Centre of a type's footprint at a cell + rotation (for floor support lookups).
  function placeCenter(type, cx, cz, rot) {
    const r = ((rot || 0) % 360 + 360) % 360;
    let w = FURNITURE_TYPES[type].w, h = FURNITURE_TYPES[type].h;
    if (r === 90 || r === 270) { const t = w; w = h; h = t; }
    return { x: cx - halfW + w / 2, z: cz - halfH + h / 2 };
  }

  // Raycast the pointer onto all furniture (then the ground) for a world point.
  function pointAtPointer(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(allFurnitureMeshes(), false);
    if (hits.length) return hits[0].point;
    const ghits = raycaster.intersectObject(groundPick, false);
    return ghits.length ? ghits[0].point : null;
  }

  // Floor item: snap to cells, keep cellsFree collision; when an occupied cell
  // has a believable support under it, stack on top instead of refusing.
  function placeFloor(type, cx, cz) {
    const t = FURNITURE_TYPES[type];
    const free = cellsFree(type, cx, cz, null, pendingRot);
    const c = placeCenter(type, cx, cz, pendingRot);
    const sup = supportHeightAt(c.x, c.z, null);
    const onSupport = sup != null && sup > 0;
    if (!free && !onSupport) { sfx('error'); return null; }          // occupied, nothing to host
    const item = { id: nextItemId++, type, cx, cz, ox: 0.5, oz: 0.5, rot: pendingRot, y: onSupport ? sup : 0 };
    if (type === 'desk') item.facing = t.defaultFacing || 'S';
    pushLayoutHistory();                    // undoable place
    layout.push(item);
    addFurnitureGroup(item);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
    sfx('place');
    toast('+1 ' + itemTypeLabel(item).toUpperCase() + ' PLACED');
    return item;
  }

  // Surface item: place at the pointer, rest on the support under it (y =
  // host.y + host.support.top) or fall to the floor at y=0.
  function placeSurfaceAtPointer(e) {
    const target = pointAtPointer(e);
    let px, pz;
    if (target) { px = target.x; pz = target.z; }
    else {
      const cell = cellAtPointer(e, pendingType);
      if (!cell) return null;
      px = cell.cx - halfW + 0.5; pz = cell.cz - halfH + 0.5;
    }
    const sup = supportHeightAt(px, pz, null);
    const y = sup != null ? sup : 0;
    const of = offsetOf(px, pz);
    const item = { id: nextItemId++, type: pendingType, cx: Math.max(0, Math.min(GRID_W - 1, of.cx)), cz: Math.max(0, Math.min(GRID_H - 1, of.cz)), ox: of.ox, oz: of.oz, rot: pendingRot, y };
    pushLayoutHistory();                    // undoable prop drop
    layout.push(item);
    addFurnitureGroup(item);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
    sfx('place');
    toast('+1 ' + itemTypeLabel(item).toUpperCase() + ' PLACED');
    return item;
  }

  // Wall item: snap to the nearest wall plane (north z=-halfH, south z=+halfH,
  // west x=-halfW, east x=+halfW), at the pointer height clamped to [0.9, 2.3]
  // (doors anchor at the floor, y=0), defaulting to defaultWallY.
  function wallPickAtPointer(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const candidates = [
      { mesh: wallPickN, wall: 'north' },
      { mesh: wallPickS, wall: 'south' },
      { mesh: wallPickW, wall: 'west' },
      { mesh: wallPickE, wall: 'east' },
    ];
    let best = null;
    for (const c of candidates) {
      const hits = raycaster.intersectObject(c.mesh, false);
      if (hits[0] && (!best || hits[0].distance < best.distance)) {
        best = { p: hits[0].point, wall: c.wall, rot: WALL_DEFS[c.wall].rot };
      }
    }
    return best;
  }

  function placeWallAtPointer(e) {
    const wp = wallPickAtPointer(e);
    if (!wp) return null;
    const type = pendingType;
    const item = wallItemFromPick(wp, type);
    item.id = nextItemId++;
    pushLayoutHistory();                    // undoable wall place
    layout.push(item);
    addFurnitureGroup(item);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
    sfx('place');
    toast('+1 ' + itemTypeLabel(item).toUpperCase() + ' PLACED');
    return item;
  }

  function findItemAtPointer(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const meshes = [];
    furnitureGroups.forEach(rec => rec.group.traverse(o => { if (o.isMesh) meshes.push(o); }));
    const hits = raycaster.intersectObjects(meshes, false);
    if (!hits.length) return null;
    let obj = hits[0].object;
    while (obj && obj.userData.itemId === undefined) obj = obj.parent;
    return obj ? obj.userData.itemId : null;
  }

  function cellAtPointer(e, type) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(groundPick, false);
    if (!hits.length) return null;
    const p = hits[0].point;
    const t = FURNITURE_TYPES[type || pendingType];
    const r = ((pendingRot || 0) % 360 + 360) % 360;
    let w = t.w, h = t.h;
    if (r === 90 || r === 270) { const tmp = w; w = h; h = tmp; }
    const cx = Math.round(p.x + halfW - w / 2);
    const cz = Math.round(p.z + halfH - h / 2);
    return { cx, cz };
  }

  function handleDesignPointerDown(e) {
    const itemId = findItemAtPointer(e);
    if (itemId !== null) {
      const hit = itemById(itemId);
      const pendMount = typeMount(pendingType);
      const hitMount = typeMount(hit.type);
      // Free placements (surface/wall) defer to placement when the pointer hits
      // a host (floor item or, for surface, any furniture); clicking a peer of
      // the same mount selects it instead.
      if (pendMount !== 'floor' &&
          (hitMount === 'floor' || (pendMount === 'surface' && hitMount === 'wall'))) {
        dragItemId = null; dragGrip = null; return;
      }
      setSelectedItem(itemId);
      dragItemId = itemId;
      dragMoved = false;
      dragHistorySnapshot = snapshotState();   // one undo step per completed drag
      const it = itemById(itemId);
      dragStart = { cx: it.cx, cz: it.cz };
      // remember where the item was grabbed, relative to the hit point, so a
      // surface item doesn't jump when dragged to a new support
      dragGrip = null;
      const rec = furnitureGroups.get(itemId);
      if (rec && isFreePlacement(it.type)) {
        const target = pointAtPointer(e);
        if (target) dragGrip = { x: rec.group.position.x - target.x, z: rec.group.position.z - target.z, y: rec.group.position.y - target.y };
        else dragGrip = { x: 0, z: 0, y: 0 };
      }
    } else {
      dragItemId = null;
      dragGrip = null;
    }
  }

  function handleDesignPointerMove(e) {
    if (dragItemId !== null) {
      const it = itemById(dragItemId);
      if (!it) return;
      const gp = furnitureGroups.get(dragItemId);
      if (!gp) return;
      if (isFreePlacement(it.type)) {
        // surface/wall drag: follow the pointer's world point
        const target = pointAtPointer(e);
        let p;
        if (target) p = { x: target.x, z: target.z };
        else {
          const c = cellAtPointer(e, it.type);
          if (!c) return;
          p = { x: c.cx - halfW + 0.5, z: c.cz - halfH + 0.5 };
        }
        const gx = p.x + (dragGrip ? dragGrip.x : 0);
        const gz = p.z + (dragGrip ? dragGrip.z : 0);
        if (isWallType(it.type)) {
          // wall item: keep height, track along the item's OWN wall plane
          // (rot encodes the wall); reuse the commit transform so a dragged
          // item stays flush and at its height
          const wall = wallFromRot(it.rot);
          const mesh = wall === 'north' ? wallPickN : wall === 'south' ? wallPickS : wall === 'west' ? wallPickW : wallPickE;
          pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
          pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
          raycaster.setFromCamera(pointer, camera);
          const hits = raycaster.intersectObject(mesh, false);
          const wp = hits[0] ? { p: hits[0].point, wall } : null;
          if (wp) {
            const def = WALL_DEFS[wall];
            const { w, h } = itemDims(it.type, def.rot);
            const along = def.along === 'x' ? wp.p.x : wp.p.z;
            if (def.along === 'x') {
              const of = offsetOf(along, 0);
              it.cx = Math.max(0, Math.min(GRID_W - w, of.cx)); it.ox = of.ox;
            } else {
              const of = offsetOf(0, along);
              it.cz = Math.max(0, Math.min(GRID_H - h, of.cz)); it.oz = of.oz;
            }
            const tr = wallMountPlacement(it);
            gp.group.position.set(tr.x, tr.y, tr.z);
          }
        } else {
          const sup = supportHeightAt(gx, gz, it.id);
          it.y = sup != null ? sup : 0;
          const of = offsetOf(gx, gz);
          it.ox = of.ox; it.oz = of.oz;
          it.cx = Math.max(0, Math.min(GRID_W - 1, of.cx));
          it.cz = Math.max(0, Math.min(GRID_H - 1, of.cz));
          gp.group.position.set(it.cx - halfW + it.ox, it.y, it.cz - halfH + it.oz);
        }
        updateSelectionRing();
        return;
      }
      // floor drag: cell-snapped
      const t = FURNITURE_TYPES[it.type];
      const c0 = cellAtPointer(e, it.type);
      if (!c0) return;
      const { w, h } = rotSize(it);
      const cx = Math.max(0, Math.min(GRID_W - w, c0.cx));
      const cz = Math.max(0, Math.min(GRID_H - h, c0.cz));
      it.cx = cx; it.cz = cz;                // persist the move (not just the mesh)
      it.ox = 0.5; it.oz = 0.5;
      gp.group.position.set(cx - halfW + w / 2, 0, cz - halfH + h / 2);
      dragMoved = dragMoved || (cx !== dragStart.cx || cz !== dragStart.cz);
      updateHighlight({ cx, cz }, it.type, dragItemId, it.rot);
      return;
    }
    // hover preview for the pending type
    if (isWallType(pendingType)) { updateWallHighlight(e); return; }
    if (isFreePlacement(pendingType)) { updateSurfaceHighlight(e); return; }
    const cell = cellAtPointer(e);
    if (cell) updateHighlight(cell, pendingType, null);
  }

  function handleDesignPointerUp(e) {
    const wasDragging = dragItemId !== null;
    const itemId = dragItemId;
    dragItemId = null; dragMoved = false; dragStart = null;
    dragGrip = null;
    highlight.visible = false;
    hideMountHighlights();

    if (!downPos) return;
    const dx = e.clientX - downPos[0], dy = e.clientY - downPos[1];
    downPos = null;
    const small = Math.hypot(dx, dy) <= 5;

    if (wasDragging && itemId !== null) {
      const it = itemById(itemId);
      if (it) {
        // commit the final placement (already mirrored on the group) as one
        // undoable drag; a click that never moved leaves the history untouched
        {
          const prevSnap = dragHistorySnapshot ? dragHistorySnapshot.layout.find(s => s.id === itemId) : null;
          const ser = x => JSON.stringify([x.cx || 0, x.cz || 0, Math.round((x.ox != null ? x.ox : 0.5) * 100), Math.round((x.oz != null ? x.oz : 0.5) * 100), x.rot || 0, Math.round((x.y || 0) * 100), x.facing || '']);
          if (dragHistorySnapshot && (!prevSnap || ser(prevSnap) !== ser(it))) pushLayoutHistory(dragHistorySnapshot);
        }
        dragHistorySnapshot = null;
        saveLayout();
        recomputeBlocked(layout);
        rebuildInteractables();
        updateSelectionRing();
      }
      return;
    }

    if (!small) return;

    const itemIdAtClick = findItemAtPointer(e);
    const pendMount = typeMount(pendingType);
    if (pendMount === 'floor') {
      if (itemIdAtClick !== null) { setSelectedItem(itemIdAtClick); return; }
      const cell = cellAtPointer(e);
      if (cell) {
        const placed = placeFloor(pendingType, cell.cx, cell.cz);
        setSelectedItem(placed ? layout[layout.length - 1].id : null);
        return;
      }
      setSelectedItem(null);
      return;
    }
    // surface / wall pending: clicking an existing item of the same mount
    // selects it; otherwise place at the pointer.
    const hit = itemIdAtClick !== null ? itemById(itemIdAtClick) : null;
    if (hit && typeMount(hit.type) === pendMount) { setSelectedItem(itemIdAtClick); return; }
    if (isWallType(pendingType)) {
      const pl = placeWallAtPointer(e);
      setSelectedItem(pl ? layout[layout.length - 1].id : null);
    } else {
      const pl = placeSurfaceAtPointer(e);
      setSelectedItem(pl ? layout[layout.length - 1].id : null);
    }
    hideMountHighlights();
  }

  // ---------- Keyboard shortcuts ----------
  // Works in and out of design mode. Text fields swallow most keys so typing
  // keeps working (Esc blurring an input is the only global action in them).
  function inTextField(t) {
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }
  window.addEventListener('keydown', e => {
    if (inTextField(e.target)) {
      if (e.key === 'Escape') { e.target.blur(); e.preventDefault(); }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;   // Ctrl+Z (and Cmd on mac)
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redoLayout() : undoLayout(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redoLayout(); return; }
    // Panel key navigation: when the rail is open, Up/Down move the visible
    // "▶" selection inside the active list, Enter activates it, Esc backs out.
    if (handleRailNavKey(e)) return;
    switch (e.key) {
      case 'Delete': case 'Backspace':
        if (designMode && selectedItemId !== null) { e.preventDefault(); deleteItem(selectedItemId); }
        break;
      case 'r': case 'R':
        if (designMode) { e.preventDefault(); rotateSelected(e.shiftKey ? -1 : 1); }
        break;
      case '1': setCameraPreset(1); break;
      case '2': setCameraPreset(2); break;
      case '3': setCameraPreset(3); break;
      case '4': setCameraPreset(4); break;
      case 'w': case 'W': keyPan(0, -1); break;
      case 's': case 'S': keyPan(0, 1); break;
      case 'a': case 'A': keyPan(-1, 0); break;
      case 'd': case 'D': keyPan(1, 0); break;
      case 'ArrowUp': keyPan(0, -1); break;
      case 'ArrowDown': keyPan(0, 1); break;
      case 'ArrowLeft': keyPan(-1, 0); break;
      case 'ArrowRight': keyPan(1, 0); break;
      case 'q': case 'Q': keyRot(-1); break;
      case 'e': case 'E': keyRot(1); break;
      case '+': case '=': zoomStep(1); break;
      case '-': case '_': zoomStep(-1); break;
      case 'Home': setCameraPreset(1); break;
      case 'f': case 'F':
        if (getSelectedAgent()) focusAgent(getSelectedAgent(), true);
        break;
      case 'k': case 'K': toggleKanban(); break;
      case 'm': case 'M': toggleMessages(); break;
      case 'Escape': handleEscape(); break;
      case '?': toggleShortcuts(); break;
    }
  });










  // ---------- Resize ----------
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  const kanbanTasks = (window.source && window.source.tasks()) || [];

  function cssHex(color) {
    if (typeof color === 'number') return '#' + ('00000' + color.toString(16)).slice(-6);
    return String(color || '#9ca3af');
  }

  // Task papers: agents carrying a live 'running'/'ready' task show a paper in
  // hand (suppressed for the two agents involved in an in-flight hand-off)
  let handoffAnim = null; // { task, fromAgent, toAgent, t, duration, fromPos:Vector3 }
  function updateTaskPapers() {
    agents.forEach(a => {
      if (handoffAnim && (a === handoffAnim.fromAgent || a === handoffAnim.toAgent)) {
        a.paper.visible = false;
        if (a === handoffAnim.toAgent) a.carrying = handoffAnim.task.title; // shown after animation
        else a.carrying = null;
        return;
      }
      const t = carryingFor(a.def.name)[0];
      a.paper.visible = !!t;
      a.carrying = t ? t.title : null;
    });
    syncShadows();
  }

  // ---------- Duplicate agents for multi-task workers ----------
  // An agent with N in-progress tasks gets (N-1) clones, each on a spare desk,
  // so parallel work is visible at a glance.
  const shadows = {};
  function syncShadows() {
    agents.forEach(a => {
      const extra = Math.max(0, doingFor(a.def.name).length - 1);
      const list = shadows[a.def.name] || (shadows[a.def.name] = []);
      while (list.length < extra) {
        const mesh = a.mesh.clone(true);
        mesh.position.copy(a.mesh.position);
        scene.add(mesh);
        list.push({ mesh });
      }
      while (list.length > extra) {
        const s = list.pop();
        if (s.mesh.parent) s.mesh.parent.remove(s.mesh);
      }
      const desk = interactableById('desk');
      list.forEach((s, idx) => {
        if (!desk || !desk.cells.length) return;
        const cell = desk.cells[(a.seatIndex + idx + 1) % desk.cells.length];
        const w = cellToWorld(cell[0], cell[1]);
        s.mesh.position.set(w.x, 0, w.z);
      });
    });
  }

  // ---------- Hand-off flow (Milestone 5) ----------
  const handoffPaper = new THREE.Group();
  {
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 0.46), M.paper);
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.012, 0.03), new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: .8 }));
    line.position.y = 0.022;
    handoffPaper.add(sheet); handoffPaper.add(line);
    handoffPaper.visible = false;
    scene.add(handoffPaper);
  }

  function getSysop() { return agents.find(a => a.def.name === SYSOP_NAME); }

  function startHandoff(agent) {
    if (handoffAnim) return;
    const t = carryingFor(agent.def.name)[0];
    if (!t) return;
    const sysop = getSysop();
    if (!sysop) return;
    handoffAnim = {
      task: t,
      fromAgent: agent,
      toAgent: sysop,
      t: 0,
      duration: 1.6,
      fromPos: agent.mesh.position.clone().add(new THREE.Vector3(0, 1.0, 0)),
    };
    agent.paper.visible = false;
    sysop.paper.visible = false;
    handoffPaper.visible = true;
    setBubble(agent, 'handing off…', 'chat', 1.6);
    setBubble(sysop, 'got the task!', 'chat', 1.6);
    refreshMenu();
    if (railOn('kanban')) renderKanban();
  }

  function updateHandoff(dt) {
    if (!handoffAnim) return;
    const h = handoffAnim;
    h.t += dt / h.duration;
    const k = Math.min(1, h.t);
    const target = h.toAgent.mesh.position.clone().add(new THREE.Vector3(0, 1.05, 0));
    const pos = h.fromPos.clone().lerp(target, k);
    pos.y += Math.sin(Math.PI * k) * 1.4; // arc
    handoffPaper.position.copy(pos);
    handoffPaper.rotation.y += dt * 6;
    handoffPaper.rotation.x = Math.sin(k * Math.PI) * 0.5;
    if (k >= 1) {
      // complete: reassign the task to the sysop via the source adapter
      // (emits task.assigned -> applyEvent updates the shared board), then
      // hand the paper over.
      if (window.source && window.source.assign) window.source.assign(h.task.id, SYSOP_NAME);
      h.fromAgent.carrying = null;
      h.toAgent.carrying = h.task.title;
      handoffPaper.visible = false;
      handoffAnim = null;
      updateTaskPapers();
      if (railOn('kanban')) renderKanban();
      refreshMenu();
    }
  }

  // Every ~5s pull the live session feed into the messages list + bubbles.
  setInterval(() => OL.roster.tick(), 5000);


  // ---------- Data source (source.js, docs/CONTRACT.md) ----------
  // The scene reads all office data and events through the source adapter.
  // 'simulated' replays fixtures/hermes-sample.json offline; 'hermes' will
  // talk to the live Hermes dashboard (D2+). Events use the { type, ts, data }
  // envelope documented in docs/CONTRACT.md. No 3D/game logic lives here —
  // only data routing.
  let nextBridgeTaskId = 100;

  // ---------- Objects D: tool-call → object-seeking routing ----------
  // tool.start for a tool bound to an office object (object-config.json
  // `tools`, e.g. computer ← terminal) routes the calling agent to that
  // object: walk to a free cell adjacent to the instance, then drive the
  // instance state machine (interacting → auto active while the tool runs).
  // ONE agent per instance — toolClaims is first-wins; a second caller with
  // the same tool keeps the in-place message-rail behavior. tool.end releases
  // the instance back to idle and returns the agent to normal goal selection.
  // Tools with no bound object are untouched (in-place behavior only).
  const toolClaims = new Map();   // instanceId -> agent name holding it

  // card F: tool names seen via tool.start this session — the dropdown source
  // for the design-bar Objects editor (observed tools + currently bound tools).
  const seenToolNames = new Set();
  function noteToolName(t) {
    if (typeof t !== 'string' || !t) return;
    seenToolNames.add(t);
    if (seenToolNames.size > 64) { // bounded; Set iterates in insertion order
      const oldest = seenToolNames.values().next().value;
      seenToolNames.delete(oldest);
    }
  }

  function releaseToolClaim(agent, toIdle) {
    const t = agent && agent.toolInst;
    if (!t) return;
    agent.toolInst = null;
    if (toolClaims.get(t.id) === agent.def.name) toolClaims.delete(t.id);
    if (toIdle && window.OfficeObjects && window.OfficeObjects.stateOf(t.id) != null) {
      window.OfficeObjects.setState(t.id, 'idle');
    }
  }

  // Already seated at the desk bound to instance `id` (its chair is adjacent
  // to the instance)? Then the agent stays seated and drives the object only.
  function seatedAtInstance(agent, id) {
    if (!agent || agent.state !== 'seated') return false;
    return cellTouchingItem(agent.cx, agent.cz, itemById(Number(id)));
  }

  // Route one tool.start onto a bound object instance. Returns true when the
  // agent was routed (walking, arriving, or staying seated); false = keep the
  // in-place behavior (no free instance, already claimed, or unreachable).
  function routeToolStart(a, d) {
    if (!window.OfficeObjects || !window.OfficeObjects.objectForTool) return false;
    const objKey = window.OfficeObjects.objectForTool(d.tool);
    if (!objKey) return false;                       // no bound object → in place
    if (a.toolInst) return false;                   // already en route / engaged
    const id = window.OfficeObjects.nearestFreeInstance(objKey, { cx: a.cx, cz: a.cz });
    if (id == null) return false;                   // none idle → in place
    if (toolClaims.has(id)) return false;           // first wins → in place
    const item = itemById(Number(id));
    if (!item) return false;
    const label = d.label || d.tool;
    const olabel = window.OfficeObjects.labelFor(objKey) || objKey;

    // Seated at the bound desk: stay seated, drive the object only.
    if (seatedAtInstance(a, id)) {
      toolClaims.set(id, a.def.name);
      a.toolInst = { id, tool: d.tool, label, moved: false };
      if (window.OfficeObjects.stateOf(id) != null) window.OfficeObjects.setState(id, 'interacting');
      a.task = label;
      return true;
    }

    // Walk to a free cell adjacent to the instance. findPathToTarget prefers
    // the shortest path ending on an adjacent cell and falls back to the
    // nearest reachable cell; null only when nothing approaches at all.
    const p = findPathToTarget({ cx: a.cx, cz: a.cz }, item);
    if (!p || p.length < 2) {
      if (p && p.length === 1) {
        // Already standing on an approach cell → arrive immediately.
        toolClaims.set(id, a.def.name);
        a.toolInst = { id, tool: d.tool, label, moved: true };
        arriveAtGoal(a, { kind: 'tool', id, label, cx: a.cx, cz: a.cz });
        return true;
      }
      return false;                                 // unreachable → in place
    }
    toolClaims.set(id, a.def.name);
    a.toolInst = { id, tool: d.tool, label, moved: true };
    a.path = p;
    a.pathIndex = 1;
    a.navVersion = OL.pathfinding.navVersion;
    a.walkGoal = { cx: p[p.length - 1].cx, cz: p[p.length - 1].cz, id, label: 'to the ' + olabel, kind: 'tool' };
    a.intent = { kind: 'tool', id, label, cx: p[p.length - 1].cx, cz: p[p.length - 1].cz };
    a.interactTarget = { id, label: olabel };
    a.state = 'walking';
    return true;
  }

  // tool.end for the agent's held instance: release the claim, idle the
  // object, and return the agent to normal goal selection (previous goal or
  // idle roaming). A seated agent simply stays seated.
  function endToolCall(a, d) {
    if (!a || !a.toolInst) return false;
    if (d.tool && a.toolInst.tool !== d.tool) return false;   // only the matching tool
    const t = a.toolInst;
    releaseToolClaim(a, true);
    if (t.moved && (a.state === 'walking' || a.state === 'interacting')) {
      if (a.intent && a.intent.kind === 'tool') { a.intent = null; a.interactTarget = null; }
      a.state = 'idle';
      a.stateTimer = 0.4 + Math.random() * 0.8;
      a.task = '—';
    }
    return true;
  }

  // Apply a contract event to the scene. Task/state changes mutate the live
  // kanbanTasks array (shared with source.tasks()).
  function applyEvent(ev) {
    if (!ev || !ev.type) return;
    const d = ev.data || {};
    switch (ev.type) {
      case 'task.created': {
        if (kanbanTasks.some(t => t.id === d.id)) break;
        kanbanTasks.push({ id: d.id != null ? d.id : nextBridgeTaskId++, title: d.title || 'Untitled task', who: d.who || 'unassigned', status: 'todo', col: d.col || 'todo', startedAt: d.startedAt || null });
        updateTaskPapers();
        if (railOn('kanban')) renderKanban();
        break;
      }
      case 'task.started': {
        const t = kanbanTasks.find(t => t.id === d.id);
        if (t) {
          t.col = 'running';
          t.status = t.status || 'running';
          t.startedAt = d.startedAt || Date.now();
          if (d.who) t.who = d.who;
        }
        updateTaskPapers();
        if (railOn('kanban')) renderKanban();
        break;
      }
      case 'task.completed': {
        const t = kanbanTasks.find(t => t.id === d.id);
        if (t) { t.col = 'done'; t.status = 'done'; }
        updateTaskPapers();
        if (railOn('kanban')) renderKanban();
        break;
      }
      case 'task.assigned': {
        const t = kanbanTasks.find(t => t.id === d.id);
        if (t && d.who) t.who = d.who;
        updateTaskPapers();
        if (railOn('kanban')) renderKanban();
        break;
      }
      case 'agent.state': {
        const a = agents.find(a => a.def.name === d.name);
        if (!a) break;
        const s = d.state;
        // Objects D: an agent holding a tool instance is owned by the tool
        // walk/hold until tool.end (or the hold expiry) — generic state
        // telemetry must not yank it out mid-route (same spirit as the seated
        // guard below). The task label still updates.
        if (a.toolInst) {
          if (d.task) a.task = d.task;
          break;
        }
        // A seated agent holds the chair: only a 'walking' event (task call,
        // talk, message) releases it; thinking/interacting telemetry doesn't
        // yank the agent out of its seat mid-poll.
        if (a.state === 'seated' && s !== 'walking') {
          if (d.task) a.task = d.task;
          break;
        }
        if (s === 'walking') startWalk(a);
        else if (s === 'interacting') {
          a.state = 'interacting';
          a.stateTimer = 2 + Math.random() * 2;
          a.task = d.task || 'working…';
        } else if (s === 'thinking') {
          a.state = 'thinking';
          a.stateTimer = 1.5 + Math.random() * 2;
        } else {
          a.state = 'idle';
          a.stateTimer = 0.5 + Math.random();
        }
        if (d.task) a.task = d.task;
        break;
      }
      case 'agent.context': {
        const a = agents.find(a => a.def.name === d.name);
        if (!a) break;
        const v = Number(d.ctx);
        if (!isNaN(v)) a.ctx = Math.max(0, Math.min(100, Math.round(v)));
        break;
      }
      case 'thinking.delta': {
        const a = agents.find(a => a.def.name === d.name);
        if (a && d.text) setBubble(a, d.text, 'thinking', 2);
        break;
      }
      case 'tool.start': {
        if (!d.name) break;
        noteToolName(d.tool); // card F: feed the Objects editor's observed-tool dropdown
        pushMessage({ from: d.name, to: 'tools', text: '▸ ' + (d.label || d.tool || 'tool'), at: new Date().toLocaleTimeString() });
        // Objects D: route to a bound office object when one exists (walk /
        // seated / in-place fallback all live in routeToolStart).
        const toolA = agents.find(x => x.def.name === d.name);
        if (toolA && d.tool) routeToolStart(toolA, d);
        break;
      }
      case 'tool.end': {
        if (!d.name) break;
        // Objects D: release the instance this agent holds and resume normal
        // goal selection. No held instance / wrong tool → no-op.
        const endA = agents.find(x => x.def.name === d.name);
        if (endA) endToolCall(endA, d);
        break;
      }
      case 'message.delta': {
        if (!d.from || !d.text) break;
        pushMessage({ from: d.from, to: d.to || '—', text: d.text, at: d.at || new Date().toLocaleTimeString() });
        // Messaging another bot: show the bubble and walk over to them.
        const fromA = agents.find(a => a.def.name === d.from);
        const toA = d.to ? agents.find(a => a.def.name === d.to) : null;
        if (fromA) {
          setBubble(fromA, d.text, 'chat', 2.6);
          if (toA && toA !== fromA) {
            setBubble(toA, '💬 ' + d.text, 'chat', 2.6);
            // A seated agent chats from its chair instead of walking over;
            // an agent holding a tool instance stays on its tool route, and an
            // agent walking to / at the door stays on its door visit (Objects E
            // pilot) — the bubble still shows either way.
            const engaged = fromA.state === 'seated' || fromA.toolInst || fromA.doorInst != null
                || (fromA.walkGoal && fromA.walkGoal.kind === 'door');
            const adj = adjacentCells(toA.cx, toA.cz).filter(c => !isBlocked(c.cx, c.cz));
            if (!engaged && adj.length) {
              const p = findPath({ cx: fromA.cx, cz: fromA.cz }, adj[0]);
              if (p && p.length > 1) {
                fromA.path = p; fromA.pathIndex = 1;
                fromA.walkGoal = { cx: p[p.length - 1].cx, cz: p[p.length - 1].cz, id: 'talk', label: 'talking to ' + d.to, kind: 'talk' };
                fromA.navVersion = OL.pathfinding.navVersion;
                fromA.state = 'walking';
                fromA.intent = { kind: 'talk', id: 'talk', label: 'talking to ' + d.to };
                fromA.interactTarget = { id: 'talk', label: 'talking to ' + d.to };
              }
            }
          }
        }
        break;
      }
    }
  }


  // Subscribe the scene to the source's event stream: bridge.mode drives the
  // topbar status indicator, bridge.roster syncs agents live (no reload),
  // bridge.status drives the visible offline state, everything else animates
  // the office. Registered after renderPluginStatus so the synchronous
  // bridge.mode replay on subscribe() sees statusEl/statusLabel initialized.
  if (window.source) {
    const sourceAPI = window.source;
    sourceAPI.subscribe(ev => {
      try {
        if (ev && ev.type === 'bridge.mode') renderPluginStatus(ev.data && ev.data.mode);
        if (ev && ev.type === 'bridge.roster') syncAgentsToRoster(ev.data && ev.data.roster);
        if (ev && ev.type === 'bridge.status') handleApiStatus(ev.data || {});
        applyEvent(ev);
      } catch (err) { console.error('[source] apply error:', err); }
    });
    if (sourceAPI.start) sourceAPI.start();
  } else {
    renderPluginStatus('simulated');
    console.warn('[source] source.js not loaded — running with inline simulated data');
  }
  // Diagnostics/debug hook (harmless in production)
  const __hermes = window.__hermes = {
    agents, scene, camera, renderer, updateCamera, openMenu, startHandoff, getSysop, handoffState: () => handoffAnim, getLayout: () => layout, designMode: () => designMode, setDesignMode, getSelected: () => selectedItemId, findPath, findPathToTarget, itemDims, isBlocked: (cx, cz) => isBlocked(cx, cz), getBlocked: OL.pathfinding.getBlocked, navVersion: () => OL.pathfinding.navVersion, sourceMode: () => (window.source ? window.source.getMode() : 'none'), sourceState: () => (window.source ? window.source.getState() : null), cellScreenPos: (cx, cz) => {
      const v = new THREE.Vector3(cx - halfW + 0.5, 0, cz - halfH + 0.5);
      v.project(camera);
      return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
    }, camOrbit: () => ({ theta: orbit.theta, phi: orbit.phi, radius: orbit.radius, tx: orbit.target.x, tz: orbit.target.z }), camPos: () => ({ x: camera.position.x, y: camera.position.y, z: camera.position.z }), setCameraPreset, focusAgent, camState: OL.camera.camState, followName: () => (OL.camera.follow ? OL.camera.follow.def.name : null),
    setBubble: (name, text, kind, seconds) => {
      const a = agents.find(x => x.def.name === name);
      if (!a) throw new Error('no agent ' + name);
      return setBubble(a, text, kind || 'chat', seconds || 8, true);
    },
    positionAt: (name, cx, cz) => {
      const a = agents.find(x => x.def.name === name);
      const w = cellToWorld(cx, cz);
      if (a && a.mesh) { a.mesh.position.set(w.x, 0, w.z); a.cx = cx; a.cz = cz; }
      return w;
    },
    bubbleRects: (faded) => {
      const out = [];
      agents.forEach(a => (a.bubbles || []).forEach(b => {
        if (!b.div || !b.div.parentNode) return;
        const r = b.div.getBoundingClientRect();
        if (faded === false && b.div.style.opacity === '0.25') return;
        out.push({ agent: a.def.name, text: b.div.textContent, opacity: b.div.style.opacity, x: r.x, y: r.y, w: r.width, h: r.height });
      }));
      return out;
    },
    labelRects: () => agents.map(a => {
      const r = { visible: a.label.visible, opacity: a.label.material.opacity };
      const s = _projV.copy(a.label.position).project(camera);
      r.sx = (s.x * 0.5 + 0.5) * window.innerWidth;
      r.sy = (-s.y * 0.5 + 0.5) * window.innerHeight;
      return r;
    }),
    railOpen: getRailOpen,
  };


  // ---------- Main loop ----------
  // setTimeout-driven (not requestAnimationFrame) so the simulation keeps
  // running even when rAF is throttled (background tabs, headless Chromium).
  let last = performance.now();
  loadCrew();   // agents exist by now; models attach asynchronously

  function loop() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    agents.forEach(a => updateAgent(a, dt));
    separateAgents();   // hard minimum-separation pass (t_969857e7) — after all movement
    OL.camera.tick(dt);
    updateTaskPapers();
    updateHandoff(dt);
    ambientChat(dt);
    updateAgentIdentity();   // reset label base pos + ring pulse (runs first)
    updateBubbles();         // shared 2D declutter applies lifts + fade
    updateSeatMarkers();
    if (window.OfficeObjects) window.OfficeObjects.tick(dt);
    updateDoorClosers(dt);   // Objects E: doors close ~2s after a visit
    updateRosterStates();
    renderStatusSub();
    refreshMenu();
    updateClock();
    renderer.render(scene, camera);
    setTimeout(loop, 33);
  }

  // Safety net: if agents were created before the nav grid was populated, or a
  // saved layout puts furniture where an agent stands, pop them to a free cell.
  // (popBlockedAgents is also reused after live roster syncs.)
  popBlockedAgents();

  // Debug hook for automated verification: open the page with ?debug=1
  if (/[?&]debug=1/.test(location.search)) {
    window.__officeDebug = {
      agents,
      // Crew-selection QA hook: per agent, the resolved model name and the
      // role default it would render with an empty assignments map (the
      // "renders exactly as before" acceptance check).
      crewDefaults: () => agents.map((a, i) => ({
        name: a.def.name,
        role: (a.def && a.def.role) || null,
        defaultName: CREW_CAST[roleKey(a.def)] || CREW_NAMES[i % CREW_NAMES.length],
        crewModelName: a.crewModelName || null,
        crew: !!a.crew,
      })),
      getBlocked: OL.pathfinding.getBlocked,
      navVersion: () => OL.pathfinding.navVersion,
      findPath,
      findPathToTarget,
      itemDims,
      cellOf: (a) => ({ cx: Math.floor(a.mesh.position.x + halfW), cz: Math.floor(a.mesh.position.z + halfH) }),
      // placement internals (test hooks, debug only)
      assertMount: (type) => ({ mount: typeMount(type), support: typeSupport(type), blocks: typeBlocks(type), snap: typeSnap(type), wy: typeWallY(type) }),
      supportHeightAt,
      offsetOf,
      placeFloor,
      placeSurfaceAtPointer,
      placeWallAtPointer,
      wallPickAtPointer,
      // Wall-mount acceptance hooks: place a wall item on a named wall at an
      // along-wall world coordinate + visual-centre height, and inspect the
      // committed transform (back-face distance to the wall plane, front normal).
      wallDefs: WALL_DEFS,
      placeWallOn: (type, wall, along, y) => {
        const def = WALL_DEFS[wall];
        const minY = typeWallY(type) === 0 ? 0 : 0.9;
        y = Math.max(minY, Math.min(2.3, y != null ? y : typeWallY(type)));
        const item = { id: nextItemId++, type, cx: 0, cz: 0, ox: 0.5, oz: 0.5, rot: def.rot, y };
        const { w, h } = itemDims(type, def.rot);
        if (def.along === 'x') {
          const of = offsetOf(along, 0);
          item.cx = Math.max(0, Math.min(GRID_W - w, of.cx));
          item.ox = of.ox;
        } else {
          const of = offsetOf(0, along);
          item.cz = Math.max(0, Math.min(GRID_H - h, of.cz));
          item.oz = of.oz;
        }
        pushLayoutHistory();
        layout.push(item);
        addFurnitureGroup(item);
        recomputeBlocked(layout);
        rebuildInteractables();
        saveLayout();
        return item;
      },
      wallMountPlacement,
      wallBBox,
      // Distance of the committed group's BACK face to the wall plane and the
      // world front normal (local +Z rotated by ry). Both are derived from the
      // same transform the commit path uses.
      wallCheck: (item) => {
        const tr = wallMountPlacement(item);
        const wall = wallFromRot(item.rot);
        const def = WALL_DEFS[wall];
        const bb = wallBBox(item.type);
        const facing = (MODEL_BY_TYPE[item.type] && MODEL_BY_TYPE[item.type].facing) || 0;
        const backLocal = facing === 180 ? bb.max[2] : bb.min[2];
        const theta = ((def.rot + facing) * Math.PI) / 180;
        const cosT = Math.cos(theta), sinT = Math.sin(theta);
        // Front normal: local +Z for facing 0, local -Z for facing 180,
        // rotated by the group's yaw.
        const front = facing === 180
          ? { x: -sinT, y: 0, z: -cosT }
          : { x: sinT, y: 0, z: cosT };
        let dist, intoRoom;
        if (wall === 'north' || wall === 'south') {
          const backZ = tr.z + backLocal * cosT;
          dist = Math.abs(backZ - def.plane);
          intoRoom = wall === 'north' ? front.z > 0.99 : front.z < -0.99;
        } else {
          const backX = tr.x + backLocal * sinT;
          dist = Math.abs(backX - def.plane);
          intoRoom = wall === 'west' ? front.x > 0.99 : front.x < -0.99;
        }
        return { wall, dist, front, intoRoom, y: item.y || 0, rot: tr.rot };
      },
      // interaction-pass test hooks (undo/redo + rail)
      pushHistory: () => pushLayoutHistory(),
      undoLayout,
      redoLayout,
      deleteItem,
      getHistoryLength: () => undoStack.length,
      getRedoLength: () => redoStack.length,
      serializedLayout: () => JSON.stringify(layout.map(i => ({ type: i.type, cx: i.cx, cz: i.cz, ox: i.ox, oz: i.oz, facing: i.facing, rot: i.rot || 0, y: i.y || 0 }))),
      railOpen: getRailOpen,
      railTab: getRailTab,
      // card D QA hooks: inject a contract event + inspect tool routing state
      emitEvent: (type, data) => applyEvent({ type, ts: Date.now(), data: data || {} }),
      toolClaims: () => Object.fromEntries(toolClaims),
      toolInstOf: (name) => { const a = agents.find(x => x.def.name === name); return a && a.toolInst ? Object.assign({}, a.toolInst) : null; },
      // retro pass hooks (retro-pixel verification)
      sfxState: () => window.__sfxState,
      prefs: () => Object.assign({}, CHROME.prefs),
      setPref: (k, v) => CHROME.setPref(k, v),
      crtPresent: () => !!document.getElementById('crt'),
      bootHidden: () => !document.getElementById('boot') || document.getElementById('boot').hidden,
      bootKey: CHROME.bootKey,
      sfx: (k) => sfx(k),
      railNavIndex: getRailNavIndex,
      railNavRows: () => railNavRows().map(r => r.className),
      // live data hooks (live adapter verification)
      sourceMode: () => (window.source && window.source.getMode) ? window.source.getMode() : 'none',
      feed: () => (window.source && window.source.messages) ? window.source.messages() : [],
      kanbanCols: () => KANBAN_COLS.slice(),
      taskCount: (col) => kanbanTasks.filter(t => t.col === col).length,
      // seat-acceptance hooks: assignSeat / seats / agentState
      assignSeat: (itemId, agent) => assignSeat(itemId, agent),
      releaseSeat: (itemId) => releaseSeat(itemId),
      seats: () => Object.assign({}, OL.seats.seats),
      seatOf: (itemId) => seatKeyOf(itemId),
      seatable: (itemId) => isSeatableItem(itemById(Number(itemId))),
      // objects acceptance hook (Objects A): live interactables registry
      interactables: () => interactables.map(i => ({ id: i.id, label: i.label, cells: i.cells })),
      openItemInspector,
      // camera acceptance hook: current live orbit pose
      cameraState: () => ({
        theta: orbit.theta,
        phi: orbit.phi,
        radius: orbit.radius,
        target: [orbit.target.x, orbit.target.y, orbit.target.z],
      }),
      // card C QA hook: snap the orbit to a close-up pose (debug pages only) —
      // kills damping/follow/anim state so the pose sticks for screenshots.
      setCamera: OL.camera.setCamera,
      agentState: (name) => {
        const a = agents.find(x => x.def.name === name) || agents.find(x => roleKey(x.def) === name);
        if (!a) return null;
        const seat = seatItemForAgent(a);
        return {
          name: a.def.name,
          role: roleKey(a.def),
          state: a.state,
          cx: a.cx, cz: a.cz,
          x: a.mesh.position.x, z: a.mesh.position.z,
          seatItemId: seat ? seat.id : null,
          seatLabel: seat ? itemTypeLabel(seat) : null,
          toolInst: a.toolInst ? { id: a.toolInst.id, tool: a.toolInst.tool, moved: a.toolInst.moved } : null,
          // Objects E QA: current goal kind + door instance held open
          intentKind: a.intent ? a.intent.kind : null,
          doorInst: a.doorInst != null ? a.doorInst : null,
        };
      },
      // Objects E QA hook: force one agent to seek a door immediately (debug
      // pages only) — door visits are otherwise probabilistic (DOOR_VISIT_CHANCE).
      forceDoorVisit: (name) => {
        const a = agents.find(x => x.def.name === name) || agents.find(x => roleKey(x.def) === name);
        if (!a) return null;
        const g = doorGoalFor(a);
        if (!g) return null;
        a.pendingGoal = g;
        startWalk(a);
        return g;
      },
      // card F QA hooks: objects bindings editor
      setObjectsView,
      objectsView: getObjectsView,
      objectsDraft: () => { const d = getObjectsDraftRaw(); return d ? JSON.parse(JSON.stringify(d)) : null; },
      validateObjectConfig,
      applyObjectsDraft,
      seenTools: () => Array.from(seenToolNames),
    };
  }

  // ---------- Bootstrap UI (roster + coach marks) ----------
  OL.ui.boot();
  buildRoster();
  buildAgentEmptyRoster();
  // Fit the default iso framing to the current canvas and keep it in sync on
  // resize (camera.aspect + renderer size must follow the viewport too).
  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    applyFraming();
    updateCamera();
  };
  window.addEventListener('resize', onResize);
  onResize();
  setTimeout(maybeCoach, 600);
  setTimeout(loop, 33);
})();
