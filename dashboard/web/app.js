/* Hermes Office — Milestone 1
   Low-poly grid office with simulated walking agents, chat/thinking bubbles,
   and clickable agents with an info menu. Simulated data, no real Hermes backend.
*/
(function () {
  'use strict';

  // ---------- Config ----------
  const GRID_W = 16, GRID_H = 12;      // grid cells
  const CELL = 1.0;                      // world units per cell
  const FLOOR_Y = 0;
  const STORAGE_KEY = 'hermes-office-layout-v1';

  // ---------- Renderer / Scene / Camera ----------
  const app = document.getElementById('app');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a1d2b);
  scene.fog = new THREE.Fog(0x1a1d2b, 22, 46);

  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 200);
  // Isometric-ish orbit
  const orbit = { theta: Math.PI / 4, phi: 0.95, radius: 21, target: new THREE.Vector3(0, 0.8, 0) };

  function updateCamera() {
    const sp = Math.sin(orbit.phi), cp = Math.cos(orbit.phi);
    camera.position.set(
      orbit.target.x + orbit.radius * sp * Math.sin(orbit.theta),
      orbit.target.y + orbit.radius * cp,
      orbit.target.z + orbit.radius * sp * Math.cos(orbit.theta)
    );
    camera.lookAt(orbit.target);
  }
  updateCamera();

  // Fit the room into ~72% of the viewport at any aspect ratio. Camera stays at
  // the current iso angle (theta/phi/target); we solve for the orbit.radius that
  // makes the room's projected bounding box span ~0.72 of the tighter screen
  // axis. Measured empirically (project the room box corners) so aspect is
  // handled exactly, and recomputed on resize.
  function fitRadiusForFraming() {
    const xs = [-halfW - 0.4, halfW + 0.4];
    const zs = [-halfH - 0.4, halfH + 0.4];
    const ys = [0, 2.45];
    // cull exclusion flag: any corner behind the near plane marks "too close"
    // and returns a huge span so the bisection moves the camera outward.
    const spanAt = R => {
      // Set camera to the trial radius at the current iso angle.
      const sp = Math.sin(orbit.phi), cp = Math.cos(orbit.phi);
      const px = Math.sin(orbit.theta), pz = Math.cos(orbit.theta);
      camera.position.set(orbit.target.x + R * sp * px, orbit.target.y + R * cp, orbit.target.z + R * sp * pz);
      camera.lookAt(orbit.target);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();
      const v = new THREE.Vector3();
      let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, clipped = false, any = false;
      for (const y of ys) for (const x of xs) for (const z of zs) {
        v.set(x, y, z).project(camera);
        if (v.z <= 0 || v.z >= 1) { clipped = true; continue; }
        any = true;
        const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
        minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
        minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
      }
      if (clipped || !any) return 99;                       // too close → push out
      const sx = maxX - minX, sy = maxY - minY;
      return Math.max(sx / window.innerWidth, sy / window.innerHeight);
    };
    const TARGET = 0.72;
    let lo = 0.2, hi = 60;
    // span decreases as R grows → bisection for span == TARGET.
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (spanAt(mid) > TARGET) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  function applyFraming() {
    CAM_PRESETS[2].radius = fitRadiusForFraming();
    // If the user is sitting on the default framing, snap the live orbit too.
    if (!followAgent && !camAnim) orbit.radius = CAM_PRESETS[2].radius;
  }

  // ---------- Lights ----------
  const hemi = new THREE.HemisphereLight(0xcfd8ff, 0x3a2f28, 0.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2d9, 1.6);
  sun.position.set(8, 16, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -16; sun.shadow.camera.right = 16;
  sun.shadow.camera.top = 16; sun.shadow.camera.bottom = -16;
  sun.shadow.camera.far = 50;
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

  // Blocked cells (furniture). Grid indices [cx, cz], cx in 0..W-1, cz in 0..H-1
  const blocked = new Set();
  // Bumped every time the blocked set changes (add/remove/move/rotate any major
  // item) so cached agent paths are re-run without a reload.
  let navVersion = 0;
  function recomputeBlocked(items) {
    blocked.clear();
    navVersion++;
    items.forEach(it => {
      if (!typeBlocks(it.type)) return;       // surface/wall items never block cells
      const { w, h } = itemDims(it.type, it.rot);
      for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) {
        const cx = it.cx + dx, cz = it.cz + dz;
        if (cx >= 0 && cz >= 0 && cx < GRID_W && cz < GRID_H) blocked.add(cx + ',' + cz);
      }
    });
  }
  function isBlocked(cx, cz) {
    if (cx < 0 || cz < 0 || cx >= GRID_W || cz >= GRID_H) return true;
    return blocked.has(cx + ',' + cz);
  }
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

  // ---------- Walls (back + left, open front/right for camera) ----------
  const wallH = 2.2;
  box(GRID_W + 1, wallH, 0.4, M.wall, 0, wallH / 2, -halfH - 0.2);
  box(GRID_W + 1, 0.35, 0.5, M.wallTop, 0, wallH + 0.17, -halfH - 0.2);
  box(0.4, wallH, GRID_H + 1, M.wall, -halfW - 0.2, wallH / 2, 0);
  box(0.5, 0.35, GRID_H + 1, M.wallTop, -halfW - 0.2, wallH + 0.17, 0);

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

  // ---------- Voxel model catalog (3D Voxel Office Pack — MariaIsMe, CC BY 4.0) ----------
  // Models live under assets/catalog/ and are measured + footprinted by
  // tools/build-catalog.py. Each one is registered as a furniture type 'm:<id>'
  // so palette, placement, persistence and interactables all work unchanged.
  const CATALOG_BASE = 'assets/catalog/';
  const CATALOG = (function () {
    try {
      if (typeof XMLHttpRequest === 'undefined') return null;
      const xhr = new XMLHttpRequest();
      xhr.open('GET', CATALOG_BASE + 'catalog.json', false);
      xhr.send(null);
      if (xhr.status >= 200 && xhr.status < 300) return JSON.parse(xhr.responseText);
      console.warn('[catalog] catalog.json -> HTTP ' + xhr.status + '; procedural furniture only');
    } catch (e) { console.warn('[catalog] unavailable: ' + e.message); }
    return null;
  })();
  const MODEL_BY_TYPE = {};   // 'm:<id>' -> catalog entry
  const MODEL_CACHE = {};     // obj path -> THREE.Mesh (shared geometry/material)

  // Minimal OBJ -> BufferGeometry (positions/uv/normals, fan-triangulated faces).
  // Voxel packs are flat-shaded and single-material, so this is enough and avoids
  // depending on an ESM three.js loader.
  function parseOBJ(text) {
    const v = [], vt = [], vn = [];
    const P = [], U = [], N = [];
    const lines = text.split('\n');
    for (let li = 0; li < lines.length; li++) {
      const s = lines[li].trim();
      if (!s || s[0] === '#') continue;
      const parts = s.split(/\s+/);
      if (parts[0] === 'v') { v.push(+parts[1], +parts[2], +parts[3]); }
      else if (parts[0] === 'vt') { vt.push(+parts[1], +parts[2]); }
      else if (parts[0] === 'vn') { vn.push(+parts[1], +parts[2], +parts[3]); }
      else if (parts[0] === 'f') {
        const f = parts.slice(1).map((tok) => {
          const a = tok.split('/');
          return { vi: (+a[0] - 1) | 0, ti: a[1] ? ((+a[1] - 1) | 0) : -1, ni: a[2] ? ((+a[2] - 1) | 0) : -1 };
        });
        for (let i = 1; i < f.length - 1; i++) {
          const tri = [f[0], f[i], f[i + 1]];
          for (let k = 0; k < 3; k++) {
            const c = tri[k];
            P.push(v[c.vi * 3], v[c.vi * 3 + 1], v[c.vi * 3 + 2]);
            U.push(c.ti >= 0 ? vt[c.ti * 2] : 0, c.ti >= 0 ? vt[c.ti * 2 + 1] : 0);
            if (c.ni >= 0) N.push(vn[c.ni * 3], vn[c.ni * 3 + 1], vn[c.ni * 3 + 2]);
          }
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    if (N.length) geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    else geo.computeVertexNormals();
    return geo;
  }

  function loadModel(entry) {
    return new Promise((resolve) => {
      if (MODEL_CACHE[entry.obj]) return resolve(MODEL_CACHE[entry.obj]);
      const xhr = new XMLHttpRequest();
      xhr.open('GET', CATALOG_BASE + entry.obj, true);
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) return resolve(null);
        try {
          const tex = new THREE.TextureLoader().load(CATALOG_BASE + entry.tex);
          tex.magFilter = THREE.NearestFilter;
          tex.minFilter = THREE.NearestFilter;
          tex.colorSpace = THREE.SRGBColorSpace;
          const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0, flatShading: true });
          const mesh = new THREE.Mesh(parseOBJ(JSON.parse(xhr.responseText).obj || ''), mat);
          mesh.scale.setScalar(entry.fit || 1);
          mesh.castShadow = true; mesh.receiveShadow = true;
          mesh.userData.agentRef = false;
          MODEL_CACHE[entry.obj] = mesh;
          resolve(mesh);
        } catch (e) { console.warn('[catalog] parse failed ' + entry.obj + ': ' + e.message); resolve(null); }
      };
      xhr.onerror = () => resolve(null);
      xhr.send(null);
    });
  }

  function buildModelItem(item) {
    const g = new THREE.Group();
    const entry = MODEL_BY_TYPE[item.type];
    if (!entry) return g;
    if (MODEL_CACHE[entry.obj]) { g.add(MODEL_CACHE[entry.obj].clone(true)); return g; }
    // placeholder until the OBJ arrives
    const ph = box(Math.max(0.3, entry.size[0] * 0.8), 0.12, Math.max(0.3, entry.size[2] * 0.8), M.desk, 0, 0.06, 0, g);
    loadModel(entry).then((mesh) => {
      if (!mesh || !ph.parent) return;
      ph.parent.remove(ph);
      const real = mesh.clone(true);
      real.traverse(o => { o.userData.itemId = item.id; });   // must re-tag: itemId was set on the placeholder only
      tintScreens(real, item.type);                            // subtle emissive so screens read as screens
      g.add(real);
    });
    return g;
  }

  // Aesthetics pass A: give screen models (PC monitors, wall TV) a subtle
  // emissive tint so they read as glowing surfaces instead of grey blocks.
  // Clones each mesh's material so the shared catalog cache is untouched.
  function tintScreens(root, type) {
    if (!/Office_Misc_PC|Office_Misc_TV|Monitor|Screen/i.test(type)) return;
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const m = o.material;
      if (m.isMeshStandardMaterial) {
        const tinted = m.clone();
        tinted.emissive = new THREE.Color(0x1f4a78);
        tinted.emissiveIntensity = 0.5;
        o.material = tinted;
      }
    });
  }

  if (CATALOG && Array.isArray(CATALOG.models)) {
    CATALOG.models.forEach((e) => {
      const type = 'm:' + e.id;
      MODEL_BY_TYPE[type] = e;
      FURNITURE_TYPES[type] = {
        label: e.label,
        w: e.cells[0],
        h: e.cells[1],
        build: buildModelItem,
        defaultFacing: 'S',
        role: e.role || null,
        size: e.size,
        fit: e.fit || 1,
        mount: e.mount || 'floor',
        support: e.support || null,
        blocks: !!e.blocks,
        snap: !!e.snap,
        defaultWallY: e.defaultWallY,
      };
    });
  }

  // Designed default office: cubicle pods (east), open desks (west), lounge,
  // coffee station and copy corner (south). `rot` orients a model (chairs face
  // their desk, couch faces the room); `y` lifts countertop items onto a surface.
  const MODEL_LAYOUT = [
    // ---- cubicle pods: 3x3 cells, open side faces south (+Z) ----
    // White / Light variants only (the room previously read as one brown mass;
    // the open desks + pod tables stay brown so the pods read as separate zones).
    { type: 'm:Cubicles/Office_Cubicle_White_01',   cx: 9,  cz: 1 },
    { type: 'm:Cubicles/Office_Cubicle_White_02',   cx: 12, cz: 1 },
    { type: 'm:Cubicles/Office_Cubicle_Light_01',   cx: 9,  cz: 5 },
    { type: 'm:Cubicles/Office_Cubicle_Light_02',   cx: 12, cz: 5 },
    // desks inside the pods (the cubicle models are hollow shells)
    { type: 'm:Tables/Office_Table_Brown_2x1_01', cx: 9,  cz: 1 },
    { type: 'm:Tables/Office_Table_Brown_2x1_02', cx: 12, cz: 1 },
    { type: 'm:Tables/Office_Table_Brown_2x1_02', cx: 9,  cz: 5 },
    { type: 'm:Tables/Office_Table_Brown_2x1_01', cx: 12, cz: 5 },
    // monitors on those desks (screens toward the seat, i.e. south)
    { type: 'm:Misc/Electronics/Office_Misc_PC_01', cx: 10, cz: 1, y: 1.1, rot: 0 },
    { type: 'm:Misc/Electronics/Office_Misc_PC_02', cx: 13, cz: 1, y: 1.1, rot: 0 },
    { type: 'm:Misc/Electronics/Office_Misc_PC_01', cx: 10, cz: 5, y: 1.1, rot: 0 },
    { type: 'm:Misc/Electronics/Office_Misc_PC_02', cx: 13, cz: 5, y: 1.1, rot: 0 },
    // chairs at the pod entrances, rotated so the back faces south -> facing north
    { type: 'm:Chairs/Office_Chair_Brown_01', cx: 10, cz: 2, rot: 180 },
    { type: 'm:Chairs/Office_Chair_White_01', cx: 13, cz: 2, rot: 180 },
    { type: 'm:Chairs/Office_Chair_Black_01', cx: 10, cz: 6, rot: 180 },
    { type: 'm:Chairs/Office_Chair_Brown_02', cx: 13, cz: 6, rot: 180 },

    // ---- open desks (west) ----
    { type: 'm:Tables/Office_Table_Brown_2x1_01', cx: 0, cz: 2 },
    { type: 'm:Tables/Office_Table_Brown_2x1_02', cx: 4, cz: 2 },
    { type: 'm:Tables/Office_Table_Brown_2x1_01', cx: 0, cz: 5 },
    { type: 'm:Tables/Office_Table_Brown_2x1_02', cx: 4, cz: 5 },
    { type: 'm:Chairs/Office_Chair_Brown_03', cx: 1, cz: 3, rot: 180 },
    { type: 'm:Chairs/Office_Chair_White_02', cx: 5, cz: 3, rot: 180 },
    { type: 'm:Chairs/Office_Chair_Brown_04', cx: 1, cz: 6, rot: 180 },
    { type: 'm:Chairs/Office_Chair_White_03', cx: 5, cz: 6, rot: 180 },
    // writing stations: monitor + paper on two of the open desks
    { type: 'm:Misc/Electronics/Office_Misc_PC_01', cx: 1, cz: 2, y: 1.1, rot: 0 },
    { type: 'm:Misc/Office_Misc_Papers', cx: 2, cz: 2, y: 1.12 },
    { type: 'm:Misc/Electronics/Office_Misc_PC_02', cx: 5, cz: 5, y: 1.1, rot: 0 },
    { type: 'm:Misc/Office_Misc_Notebook', cx: 4, cz: 5, y: 1.12 },

    // ---- lounge (south-west) ----
    { type: 'm:Chairs/Office_Couch_Brown_01', cx: 0, cz: 9, rot: 180 },
    { type: 'm:Tables/Office_Table_Coffee_01_Black', cx: 1, cz: 8 },
    { type: 'm:Misc/Office_Misc_Plant_01', cx: 0, cz: 11 },
    { type: 'm:Misc/Office_Misc_Plant_02', cx: 3, cz: 11 },

    // ---- coffee station (counter-height appliances on the table) ----
    { type: 'm:Tables/Office_Table_Brown_2x1_01', cx: 6, cz: 9 },
    { type: 'm:Misc/Coffee/Office_Misc_Coffee_Machine_01', cx: 6, cz: 9, y: 1.1 },
    { type: 'm:Misc/Coffee/Office_Misc_Coffee_Mug', cx: 7, cz: 9, y: 1.1 },
    { type: 'm:Misc/Coffee/Office_Misc_Coffee_Pot_01', cx: 8, cz: 9, y: 1.1 },

    // ---- meeting nook (south-east) ----
    { type: 'm:Tables/Office_Table_Brown_3x1_02', cx: 9, cz: 10 },
    { type: 'm:Chairs/Office_Chair_Black_02', cx: 9,  cz: 9,  rot: 0 },
    { type: 'm:Chairs/Office_Chair_White_04', cx: 11, cz: 11, rot: 180 },

    // ---- copy corner (south-east) ----
    { type: 'm:Misc/Electronics/Office_Misc_Printer', cx: 14, cz: 10 },
    { type: 'm:Misc/Office_Misc_Cabinet_01', cx: 15, cz: 9 },
    { type: 'm:Misc/Office_Misc_Cabinet_02', cx: 15, cz: 7, rot: 270 },
    { type: 'm:Misc/Trashcans/Office_Misc_Trashcan_Small_01', cx: 13, cz: 11 },

    // ---- plants + wall decor ----
    { type: 'm:Misc/Office_Misc_Plant_01', cx: 15, cz: 0 },
    { type: 'm:Misc/Office_Misc_Plant_02', cx: 8, cz: 11 },
    { type: 'm:Misc/Electronics/Office_Misc_TV_Wall_01', cx: 4, cz: 0, y: 1.9 },
    { type: 'm:Misc/Office_Misc_Wall_Clock_01', cx: 7, cz: 0, y: 2.1 },
    { type: 'm:Misc/Office_Misc_PictureFrame_01', cx: 1, cz: 0, y: 1.8 },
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
    furnitureGroups.delete(id);
  }

  function addFurnitureGroup(item) {
    const t = FURNITURE_TYPES[item.type];
    const g = t.build(item);
    let x, z;
    const mount = typeMount(item.type);
    if (mount === 'wall') {
      // wall items sit flush against a wall plane; position from the stored
      // cell along that wall + the model's depth, at the stored height.
      const fit = (t && t.fit) || 1;
      const depth = (item.modelDepth != null ? item.modelDepth : (t && t.size ? t.size[2] * fit : 0.1)) / 2;
      const r = ((item.rot || 0) % 360 + 360) % 360;
      const base = cellToWorld(item.cx, item.cz);
      if (r === 90) {          // west wall: x fixed, z varies along wall
        x = -halfW + depth + 0.01;
        z = base.z + ((item.oz != null ? item.oz : 0.5) - 0.5) * CELL;
      } else {                 // north wall: z fixed, x varies along wall
        x = base.x + ((item.ox != null ? item.ox : 0.5) - 0.5) * CELL;
        z = -halfH + depth + 0.01;
      }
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
    g.position.set(x, item.y || 0, z);
    if (item.rot) g.rotation.y = (item.rot * Math.PI) / 180;
    g.traverse(o => { o.userData.itemId = item.id; });
    scene.add(g);
    furnitureGroups.set(item.id, { item, group: g });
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
  const HISTORY_MAX = 50;
  const undoStack = [];
  const redoStack = [];
  function cloneLayout() { return layout.map(i => Object.assign({}, i)); }
  function pushLayoutHistory(snap) {
    undoStack.push(snap || cloneLayout());
    if (undoStack.length > HISTORY_MAX) undoStack.shift();
    redoStack.length = 0;
  }
  function restoreLayout(snap) {
    layout = snap;
    nextItemId = Math.max(0, ...layout.map(i => i.id)) + 1;
    rebuildFurniture();
    if (selectedItemId !== null && !layout.some(i => i.id === selectedItemId)) {
      setSelectedItem(null);
    } else {
      updateSelectionRing();
    }
    updateDeleteButton();
    saveLayout();
  }
  function undoLayout() {
    if (!undoStack.length) return;
    redoStack.push(cloneLayout());
    restoreLayout(undoStack.pop());
  }
  function redoLayout() {
    if (!redoStack.length) return;
    undoStack.push(cloneLayout());
    restoreLayout(redoStack.pop());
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
        // interactables register from role (a surface coffee machine on a
        // counter still acts as a cooler; a floor printer as copy machine)
        if (role === 'desk') interactables.push({ id: 'desk', label: 'desk', cells });
        else if (role === 'typewriter') interactables.push({ id: 'typewriter', label: 'typewriter', cells });
        else if (role === 'lobby') interactables.push({ id: 'lobby', label: 'lobby sofa', cells });
        else if (role === 'copy') interactables.push({ id: 'copy', label: 'copy machine', cells });
        else if (role === 'cooler') interactables.push({ id: 'cooler', label: 'water cooler', cells });
        else if (role === 'study') interactables.push({ id: 'study', label: 'study shelf', cells });
      }
      else if (it.type === 'desk') interactables.push({ id: 'desk', label: 'desk', cells });
      else if (it.type === 'typewriter') interactables.push({ id: 'typewriter', label: 'typewriter', cells });
      else if (it.type === 'copy') interactables.push({ id: 'copy', label: 'copy machine', cells });
      else if (it.type === 'sofa') interactables.push({ id: 'lobby', label: 'lobby sofa', cells });
      else if (it.type === 'shelf') interactables.push({ id: 'study', label: 'study shelf', cells });
      else if (it.type === 'cooler') interactables.push({ id: 'cooler', label: 'water cooler', cells });
    });
  }

  // ---------- Pathfinding (A*, 8-neighbour, no corner cutting) ----------
  const A_DIRS = [
    [1, 0], [-1, 0], [0, 1], [0, -1],        // orthogonal
    [1, 1], [1, -1], [-1, 1], [-1, -1],      // diagonal
  ];
  const SQRT2 = Math.SQRT2;
  const pkey = (x, z) => x + ',' + z;

  // A* shortest path from a start cell to a goal cell over non-blocked cells,
  // both given as {cx,cz} objects. Diagonal (8-neighbour) steps are used ONLY
  // when both orthogonal neighbours are free, so an agent never cuts a
  // furniture corner. Returns an array of {cx,cz} including start and goal, or
  // null when unreachable. The grid is 16x12, so a linear-scan open list is
  // easily fast enough.
  function findPath(start, goal) {
    const sx = start.cx, sz = start.cz, tx = goal.cx, tz = goal.cz;
    if (isBlocked(sx, sz) || isBlocked(tx, tz)) return null;
    const h = (x, z) => Math.max(Math.abs(x - tx), Math.abs(z - tz)); // Chebyshev, admissible for 8-conn
    const startK = pkey(sx, sz), goalK = pkey(tx, tz);
    const g = new Map([[startK, 0]]);
    const f = new Map([[startK, h(sx, sz)]]);
    const cameFrom = new Map();
    const open = [startK];
    const closed = new Set();
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (f.get(open[i]) < f.get(open[bi])) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (cur === goalK) {
        const path = [];
        let k = cur;
        while (k) { const [x, z] = k.split(',').map(Number); path.unshift({ cx: x, cz: z }); k = cameFrom.get(k); if (!k) break; }
        return path;
      }
      closed.add(cur);
      const [cx, cz] = cur.split(',').map(Number);
      for (const [dx, dz] of A_DIRS) {
        const nx = cx + dx, nz = cz + dz;
        if (isBlocked(nx, nz)) continue;
        if (dx !== 0 && dz !== 0 && (isBlocked(nx, cz) || isBlocked(cx, nz))) continue; // corner cut
        const nk = pkey(nx, nz);
        if (closed.has(nk)) continue;
        const ng = g.get(cur) + (dx !== 0 && dz !== 0 ? SQRT2 : 1);
        const old = g.get(nk);
        if (old === undefined || ng < old) {
          g.set(nk, ng); f.set(nk, ng + h(nx, nz)); cameFrom.set(nk, cur);
          if (open.indexOf(nk) === -1) open.push(nk);
        }
      }
    }
    return null;
  }

  // When A* can't reach the exact goal cell (e.g. a runtime layout change seals
  // the aisle), fall back to the nearest reachable passable cell to the goal,
  // so the agent still gets as close as possible instead of freezing or walking
  // through furniture. Returns a path or null when nothing is reachable.
  function fallbackPath(sx, sz, tx, tz) {
    const parent = new Map([[pkey(sx, sz), null]]);
    const q = [[sx, sz]];
    while (q.length) {
      const [cx, cz] = q.shift();
      const ck = pkey(cx, cz);
      for (const [dx, dz] of A_DIRS) {
        const nx = cx + dx, nz = cz + dz;
        const nk = pkey(nx, nz);
        if (isBlocked(nx, nz) || parent.has(nk)) continue;
        if (dx !== 0 && dz !== 0 && (isBlocked(nx, cz) || isBlocked(cx, nz))) continue;
        parent.set(nk, ck); q.push([nx, nz]);
      }
    }
    let best = null, bd = Infinity;
    for (const k of parent.keys()) {
      const [x, z] = k.split(',').map(Number);
      const d = Math.max(Math.abs(x - tx), Math.abs(z - tz));
      if (d < bd) { bd = d; best = k; }
    }
    if (!best) return null;
    const path = [];
    for (let k = best; k; k = parent.get(k)) { const [x, z] = k.split(',').map(Number); path.unshift({ cx: x, cz: z }); if (!k) break; }
    return path;
  }

  // Path to a goal: prefer exact A*, else nearest-reachable fallback. Never null
  // when the start cell itself is reachable (path >= length 1).
  function pathFor(agent, goal) {
    if (!goal || goal.cx === undefined) return null;
    let p = findPath({ cx: agent.cx, cz: agent.cz }, { cx: goal.cx, cz: goal.cz });
    if (p && p.length >= 1) return p;
    p = fallbackPath(agent.cx, agent.cz, goal.cx, goal.cz);
    return (p && p.length >= 1) ? p : null;
  }

  // Nearest non-blocked cell to (cx,cz) by Chebyshev distance, scanning the
  // whole grid. Used to pop an agent out of a cell a desk just appeared on and
  // to guarantee agents never spawn inside furniture. Never null unless the
  // entire grid is blocked (impossible — majors leave aisles open).
  function nearestFree(cx, cz) {
    if (!isBlocked(cx, cz)) return { cx, cz };
    let best = null, bd = Infinity;
    for (let z = 0; z < GRID_H; z++) {
      for (let x = 0; x < GRID_W; x++) {
        if (isBlocked(x, z)) continue;
        const d = Math.max(Math.abs(x - cx), Math.abs(z - cz));
        if (d < bd) { bd = d; best = { cx: x, cz: z }; }
      }
    }
    return best;
  }

  // Adjacent cell to a target (for interacting with blocked objects)
  function adjacentCells(cx, cz) {
    const out = [];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, nz = cz + dz;
      if (!isBlocked(nx, nz)) out.push({ cx: nx, cz: nz });
    }
    return out;
  }

  // The cells a target interactable occupies: its full `cells` footprint when
  // present ([cx,cz] pairs), else its single {cx,cz} cell. An empty array for a
  // malformed/empty target.
  function targetCells(target) {
    if (!target) return [];
    if (Array.isArray(target.cells) && target.cells.length) return target.cells;
    if (target.cx !== undefined && target.cz !== undefined) return [[target.cx, target.cz]];
    return [];
  }

  // All walkable cells orthogonally adjacent to any footprint cell of a target,
  // deduped. These are the legal approach cells for interacting with `target`.
  function adjacentCellsToTarget(target) {
    const out = [], seen = new Set();
    for (const [cx, cz] of targetCells(target)) {
      for (const c of adjacentCells(cx, cz)) {
        const k = pkey(c.cx, c.cz);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(c);
      }
    }
    return out;
  }

  // Path from `start` toward a target interactable (a {cx,cz} cell or an object
  // with a `cells` footprint). Prefers the shortest full path that ends on a
  // walkable cell adjacent to the target; when the target is sealed off so no
  // adjacent cell is fully reachable, falls back to the path to the nearest
  // reachable cell to the target. Returns null only when no walkable cell
  // reachable from start approaches the target at all.
  function findPathToTarget(start, target) {
    const adj = adjacentCellsToTarget(target);
    let best = null, bestLen = Infinity;
    for (let i = 0; i < adj.length; i++) {
      const p = findPath(start, adj[i]);
      if (p && p.length && p.length < bestLen) { bestLen = p.length; best = p; }
    }
    if (best) return best;
    // No full path to any adjacent cell: get as close as possible.
    const cells = targetCells(target);
    let fb = null, fbLen = Infinity;
    for (const [cx, cz] of cells) {
      const p = fallbackPath(start.cx, start.cz, cx, cz);
      if (p && p.length && p.length < fbLen) { fbLen = p.length; fb = p; }
    }
    return fb;
  }

  // ---------- Agents ----------
  // Data comes from the single source adapter (source.js, docs/CONTRACT.md).
  // The simulated adapter reads fixtures/hermes-sample.json; the inline list
  // below is only a fallback if source.js is absent.
  const agentDefs = (window.source && window.source.roster()) || [
    { name: 'Ada',  role: 'Coder',          color: 0x4f8fd0, skin: 0xf2c9a0 },
    { name: 'Bo',   role: 'Tool Caller',    color: 0x4fa06a, skin: 0xe0b08a },
    { name: 'Cy',   role: 'Graphic Artist', color: 0xd06a9c, skin: 0xf2d2b0 },
    { name: 'Dev',  role: 'Writer',         color: 0xd0a04f, skin: 0xdba67e },
    { name: 'Sam',  role: 'Sysop',          color: 0x9a6ad0, skin: 0xe8c49a },
  ].filter(a => a && a.name);
  const SYSOP_NAME = ((agentDefs.find(a => a.sysop) || agentDefs[agentDefs.length - 1]) || {}).name || 'Sam';

  // ---------- Role accent palette (aesthetics pass A) ----------
  // One fixed map, keyed by role family, shared by the agent role rings and
  // name-label colours here and by the roster ticket that follows. Exposed on
  // window so downstream features reuse the exact same colours.
  const ROLE_COLORS = {
    coder: 0x3b82f6,        // bright blue
    researcher: 0x14b8a6,   // teal
    sysop: 0x8b5cf6,        // violet
    writer: 0xf59e0b,       // amber
    default: 0xfb7185,      // rose
  };
  // Map a roster role string ("Coder", "Graphic Artist", …) to a palette key.
  function roleKey(def) {
    const r = String((def && def.role) || '').toLowerCase();
    if (/coder|engineer|programmer|dev$|dev /.test(r)) return 'coder';
    if (/research|artist|design|creative|graphic|analyst/.test(r)) return 'researcher';
    if (/sysop|admin|operator|sys$/.test(r)) return 'sysop';
    if (/writ|docs|copywriter/.test(r)) return 'writer';
    return 'default';
  }
  function roleColorFor(def) { return ROLE_COLORS[roleKey(def)] || ROLE_COLORS.default; }
  window.OfficeRolePalette = ROLE_COLORS;

  // Honest status buckets shared by the topbar counter, the roster strip and
  // the agent menu: working = on a task (walking/interacting/thinking); idle =
  // settled (idle/resting/seeking). Every agent falls into exactly one bucket
  // so the three numbers always sum to the profile count.
  function stateBucket(state) {
    if (state === 'walking' || state === 'interacting' || state === 'thinking') return 'working';
    return 'idle';   // idle, resting, seeking
  }

  const THINK_LINES = ['thinking…', 'hmm…', 'let me check…', 'task incoming…', 'pondering…'];
  const CHAT_LINES = ['ping!', 'did you see that?', 'on my way!', 'nice work!', 'hmm, interesting…', 'sync?'];
  const TASK_LINES = ['reading task…', 'running tests…', 'drafting…', 'reviewing…', 'syncing state…'];

  function makeAgentMesh(def) {
    const g = new THREE.Group();
    // Bright profile colour (same palette as the ring + roster dot) so an agent
    // is never mistaken for a chair; a lighter head keeps the silhouette human.
    const base = roleColorFor(def);
    const shade = hex => {
      const r = (hex >> 16) & 255, gr = (hex >> 8) & 255, b = hex & 255;
      const [mi, ma] = [Math.min(r, gr, b), Math.max(r, gr, b)];
      const boost = 0.35 + 0.5 * (mi / (ma || 1));     // lighter for a head/torso two-tone
      const L = c => Math.min(255, Math.round(c + (255 - c) * boost * 0.55));
      return (L(r) << 16) | (L(gr) << 8) | L(b);
    };
    const bodyMat  = new THREE.MeshStandardMaterial({ color: base,  roughness: .7, flatShading: true });
    const headMat  = new THREE.MeshStandardMaterial({ color: shade(base), roughness: .65, flatShading: true });
    const trimMat  = new THREE.MeshStandardMaterial({ color: shade(base), roughness: .6, flatShading: true });
    const skinMat  = new THREE.MeshStandardMaterial({ color: def.skin, roughness: .8, flatShading: true });
    const dark     = new THREE.MeshStandardMaterial({ color: 0x23262f, roughness: .9, flatShading: true });
    // legs
    box(0.16, 0.4, 0.16, dark, -0.11, 0.2, 0, g);
    box(0.16, 0.4, 0.16, dark, 0.11, 0.2, 0, g);
    // body (voxel torso) — bright profile colour, light shoulder/torso two-tone
    box(0.5, 0.55, 0.32, bodyMat, 0, 0.68, 0, g);
    box(0.5, 0.22, 0.32, trimMat, 0, 0.8, 0, g);        // lighter chest band
    // arms
    box(0.12, 0.42, 0.12, bodyMat, -0.33, 0.68, 0, g);
    box(0.12, 0.42, 0.12, bodyMat, 0.33, 0.68, 0, g);
    // head — lighter than the torso so the silhouette reads as a person
    box(0.4, 0.38, 0.36, headMat, 0, 1.12, 0, g);
    box(0.28, 0.16, 0.28, skinMat, 0, 1.12, -0.02, g);  // face patch
    // hair / cap
    box(0.42, 0.14, 0.38, dark, 0, 1.34, 0, g);
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.userData.agentRef = true; } });
    // Scale up ~15% around the feet origin (y=0); the group pivot is at ground.
    g.scale.setScalar(1.15);
    return g;
  }

  // ---------- Agent identity: billboarded name label + role ring ----------
  // Name label is a canvas-texture sprite (name only, dark pill, 1px light
  // border) with depthTest:false so it never hides behind furniture; it fades
  // out beyond ~28 world units. The ring is a soft role-coloured ring on the
  // floor (≈0.55 m, "2 px" livery) tinted from ROLE_COLORS.
  const _labelCache = {};
  function labelEntry(name) {
    if (_labelCache[name]) return _labelCache[name];
    const c = document.createElement('canvas');
    let ctx; c.width = 8; c.height = 8; ctx = c.getContext('2d');
    const font = '600 36px "Segoe UI", system-ui, sans-serif';
    ctx.font = font;
    const tw = Math.ceil(ctx.measureText(name).width);
    const pad = 20, h = 52;
    const w = Math.max(64, tw + pad * 2);
    c.width = w; c.height = h;
    ctx = c.getContext('2d');
    ctx.font = font;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const rr = (x, y, ww, hh, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + ww, y, x + ww, y + hh, r);
      ctx.arcTo(x + ww, y + hh, x, y + hh, r);
      ctx.arcTo(x, y + hh, x, y, r);
      ctx.arcTo(x, y, x + ww, y, r);
      ctx.closePath();
    };
    rr(0, 0, w, h, h / 2);
    ctx.fillStyle = 'rgba(18,20,28,0.94)'; ctx.fill();
    rr(1, 1, w - 2, h - 2, (h - 2) / 2);
    ctx.strokeStyle = 'rgba(238,242,255,0.95)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = 'rgba(243,234,210,1)';
    ctx.fillText(name, w / 2, h / 2 + 1);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy ? 4 : 1;
    const entry = { tex, w, h };
    _labelCache[name] = entry;
    return entry;
  }
  function makeNameLabel(def) {
    const e = labelEntry(def.name);
    const mat = new THREE.SpriteMaterial({ map: e.tex, transparent: true, depthTest: false, depthWrite: false, opacity: 1 });
    const sprite = new THREE.Sprite(mat);
    const ar = e.w / e.h;
    sprite.scale.set(0.58 * ar, 0.58, 1);
    sprite.renderOrder = 10;
    return sprite;
  }
  function makeRoleRing(def) {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.48, 0.62, 40),
      new THREE.MeshBasicMaterial({ color: roleColorFor(def), transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.025;
    mesh.renderOrder = 4;
    return mesh;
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
  function updateAgentIdentity() {
    agents.forEach(a => {
      const p = a.mesh.position;
      a.ring.position.set(p.x, 0.025, p.z);
      a.label.position.set(p.x, p.y + 1.92, p.z);
      const d = camera.position.distanceTo(a.label.position);
      let op = 1;
      if (d > 28) op = 0;
      else if (d > 16) op = 1 - (d - 16) / 12;
      const sel = a === selectedAgent;
      if (sel) { a.label.material.opacity = 1; a.label.visible = true; }
      else { a.label.material.opacity = op; a.label.visible = op > 0.01; }
      // selected agent: bright ring + slow pulse so it stays highlighted
      a.ring.material.opacity = sel ? (0.75 + 0.25 * Math.abs(Math.sin(a.bobPhase))) : 0.9;
      a.ring.scale.setScalar(sel ? 1.4 : 1);
    });

    // ---- Label declutter on the current frame's projected positions ----
    // Relative lifts are recomputed every frame, so we figure offset pairs from
    // the base (unlifted) label height each pass.
    const visible = agents
      .filter(a => a.label.visible)
      .map(a => {
        const s = projectToScreen(a.label.position);
        // base un-lifted screen Y (label.height of two unlifted labels)
        return { a, s, lift: 0 };
      });
    const LABEL_H_PX = 30;            // a label pill's on-screen height budget
    for (let i = 0; i < visible.length; i++) {
      for (let j = i + 1; j < visible.length; j++) {
        const A = visible[i], B = visible[j];
        const dx = A.s.x - B.s.x;
        const dy = A.s.y - B.s.y;
        const dist = Math.hypot(dx, dy);
        if (Math.abs(dx) > 90 || dist > 40) continue;    // not a near collision
        // Push the lower one (larger screen Y) up by the overlap + a label height.
        let liftPx = (40 - dist) + LABEL_H_PX;
        if (liftPx <= 0) continue;
        if (dy > 0) A.lift = Math.max(A.lift, liftPx);   // A is lower on screen
        else        B.lift = Math.max(B.lift, liftPx);
      }
    }
    visible.forEach(({ a, lift }) => {
      if (lift <= 0) return;
      // Convert the px lift to a world Y delta at this label's depth so the
      // sprite moves up by `lift` screen pixels along the camera's up axis.
      const top = projectToScreen(a.label.position).y;
      let grad = 0.1;
      const probe = _projV.copy(a.label.position); probe.y += 4;
      const topRaw = projectToScreen(probe).y;
      const dz = (top - topRaw);                        // px higher per +4 world-units
      if (Math.abs(dz) > 0.001) grad = (lift * 4) / dz; // world units to move up
      a.label.position.y += Math.max(0, grad);
    });
  }

  // Bubble DOM elements
  function makeBubble() {
    const div = document.createElement('div');
    div.className = 'bubble';
    div.style.opacity = '0';
    document.body.appendChild(div);
    return div;
  }

  const agents = [];
  agentDefs.forEach((def, i) => {
    const mesh = makeAgentMesh(def);
    // Agents must never spawn inside furniture: pick the nearest free cell to
    // the nominal start so an idle agent is never in a blocked cell.
    const nominal = { cx: 2 + i * 3, cz: 6 };
    const startCell = nearestFree(nominal.cx, nominal.cz) || nominal;
    const { x, z } = cellToWorld(startCell.cx, startCell.cz);
    mesh.position.set(x, 0, z);
    scene.add(mesh);
    // identity: billboarded name label above the head + role-coloured floor ring
    const label = makeNameLabel(def);
    label.position.set(x, 1.92, z);
    scene.add(label);
    const ring = makeRoleRing(def);
    ring.position.set(x, 0.025, z);
    scene.add(ring);
    // task paper (hidden until an agent has an in-progress task)
    const paper = new THREE.Group();
    const paperMesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.03, 0.42), M.paper);
    const paperLine = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.012, 0.03), new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: .8 }));
    paperLine.position.y = 0.022;
    paper.add(paperMesh); paper.add(paperLine);
    paper.position.set(0.42, 0.78, 0.18);
    paper.rotation.y = -0.35;
    paper.visible = false;
    mesh.add(paper);
    const agent = {
      def, mesh, label, ring,
      bubbles: [],        // up to 2 stacked chat/thinking bubbles per agent
      seatIndex: i,
      cx: startCell.cx, cz: startCell.cz,
      path: [], pathIndex: 0,
      navVersion: -1,     // cached-path layout version (>= navVersion = fresh)
      walkGoal: null,     // { cx, cz, id, label, kind } the cached path targets
      state: 'idle',          // idle | walking | interacting | thinking
      stateTimer: Math.random() * 2,
      interactTarget: null,
      speed: 2.2 + Math.random() * 0.8,
      bubbleTimer: 0,
      bubbleText: '',
      paper,
      bubbleKind: 'thinking',
      ctx: 30 + Math.floor(Math.random() * 60),
      tasksToday: Math.floor(Math.random() * 6),
      task: '—',
      bobPhase: Math.random() * 10,
    };
    agents.push(agent);
    mesh.userData.agentIndex = i;
  });

  function setBubble(agent, text, kind, seconds) {
    if (!agent.bubbles) agent.bubbles = [];
    // Dedupe: an identical consecutive message on the most recent live bubble
    // just extends its lifetime — no second bubble, no stutter.
    const lastB = agent.bubbles[agent.bubbles.length - 1];
    if (lastB && lastB.timer > 0 && lastB.text === text && lastB.kind === kind) {
      lastB.timer = Math.max(lastB.timer, seconds);
      agent.bubbleTimer = lastB.timer;
      agent.bubbleText = text;
      agent.bubbleKind = kind;
      return;
    }
    // Cap at 2 bubbles per agent: drop the oldest live one before adding.
    if (agent.bubbles.length >= 2) {
      const old = agent.bubbles.shift();
      if (old.div && old.div.parentNode) old.div.parentNode.removeChild(old.div);
    }
    let rec = agent.bubbles.find(b => b.timer <= 0);
    if (!rec) {
      rec = { div: makeBubble(), text: '', kind: 'thinking', timer: 0 };
      agent.bubbles.push(rec);
    }
    rec.text = text;
    rec.kind = kind;
    rec.timer = seconds;
    rec.div.textContent = text;
    rec.div.className = 'bubble' + (kind === 'thinking' ? ' thinking' : '');
    rec.div.style.opacity = '1';
    agent.bubbleText = text;
    agent.bubbleKind = kind;
    agent.bubbleTimer = seconds;
  }

  // ---------- Intent-driven behaviour ----------
  // Movement follows real work: an agent with an in-progress task walks to the
  // typewriter (text tasks) or a desk (everything else) and works there; an
  // idle agent settles on the lobby sofa. No more random wandering.
  const WRITING_RE = /writ|docs?|devlog|note|readme|draft|essay|prose|blog|script|report|spec/i;
  function doingFor(name) { return kanbanTasks.filter(t => t.who === name && t.col === 'doing'); }
  function interactableById(id) { for (let i = 0; i < interactables.length; i++) if (interactables[i].id === id) return interactables[i]; return null; }
  function seatCellFor(it, index) {
    if (!it || !it.cells.length) return null;
    const start = (index || 0) % it.cells.length;
    for (let k = 0; k < it.cells.length; k++) {
      const cell = it.cells[(start + k) % it.cells.length];
      const adj = adjacentCells(cell[0], cell[1]).filter(c => !isBlocked(c.cx, c.cz));
      if (adj.length) return adj[0];
    }
    return null;
  }
  function intentFor(agent) {
    const tasks = doingFor(agent.def.name);
    if (!tasks.length) {
      const sofa = interactableById('lobby');
      const cell = seatCellFor(sofa, agent.seatIndex);
      return cell ? { kind: 'rest', cx: cell.cx, cz: cell.cz, id: 'lobby', label: 'lobby sofa' } : null;
    }
    const writing = tasks.some(t => WRITING_RE.test(String(t.title || '')));
    const it = interactableById(writing ? 'typewriter' : 'desk') || interactableById('desk');
    if (!it) return null;
    const cell = seatCellFor(it, agent.seatIndex);
    return cell ? { kind: 'work', cx: cell.cx, cz: cell.cz, id: it.id, label: it.label, task: tasks[0] } : null;
  }

  function arriveAtGoal(agent, goal) {
    goal = goal || { kind: 'rest', id: 'idle', label: 'idle' };
    agent.intent = goal;
    agent.interactTarget = { id: goal.id, label: goal.label };
    if (goal.kind === 'work') {
      agent.state = 'interacting';
      agent.stateTimer = 25 + Math.random() * 25;
      agent.task = (goal.task && goal.task.title) || 'working…';
      setBubble(agent, agent.task, 'thinking', 3);
    } else if (goal.kind === 'talk') {
      agent.state = 'interacting';
      agent.stateTimer = 6 + Math.random() * 8;
      agent.task = goal.label || 'talking';
      setBubble(agent, '💬 ' + (goal.label || 'chatting'), 'chat', 3);
    } else {
      agent.state = 'interacting';
      agent.stateTimer = 15 + Math.random() * 25;
      agent.task = 'relaxing';
      setBubble(agent, '☕ relaxing', 'chat', 2.4);
    }
  }

  function startWalk(agent) {
    const goal = agent.pendingGoal || intentFor(agent);
    agent.pendingGoal = null;
    if (!goal) { agent.state = 'idle'; agent.stateTimer = 1; return; }
    const path = pathFor(agent, goal);
    if (!path || path.length < 2) { arriveAtGoal(agent, goal); return; }
    agent.path = path; agent.pathIndex = 1; // path includes start
    agent.walkGoal = { cx: goal.cx, cz: goal.cz, id: goal.id, label: goal.label, kind: goal.kind };
    agent.navVersion = navVersion;
    agent.state = 'walking';
    agent.intent = goal;
    agent.interactTarget = { id: goal.id, label: goal.label };
  }

  // Recompute a walking agent's cached path toward its current walkGoal. Used
  // when the layout changed (navVersion bump), the agent's own cell became
  // blocked (furniture placed on it), or the next waypoint is now blocked.
  // Falls back to the nearest reachable cell and never walks through a wall.
  function repathAgent(agent) {
    const goal = agent.walkGoal;
    if (!goal) { agent.state = 'idle'; agent.stateTimer = 0.5; return; }
    // If furniture appeared underneath the agent, pop it out to the nearest free cell.
    if (isBlocked(agent.cx, agent.cz)) {
      const nf = nearestFree(agent.cx, agent.cz);
      if (nf) {
        const w = cellToWorld(nf.cx, nf.cz);
        agent.cx = nf.cx; agent.cz = nf.cz;
        agent.mesh.position.x = w.x; agent.mesh.position.z = w.z;
      }
    }
    agent.path = pathFor(agent, goal) || [{ cx: agent.cx, cz: agent.cz }];
    agent.pathIndex = 1;
    agent.navVersion = navVersion;
    if (agent.path.length < 2) arriveAtGoal(agent, goal);
    else {
      agent.state = 'walking';
      agent.intent = goal;
      agent.interactTarget = { id: goal.id, label: goal.label };
    }
  }

  function updateAgent(agent, dt) {
    agent.stateTimer -= dt;
    // update each stacked bubble's timer; fade the div when one expires
    let anyActive = false;
    if (agent.bubbles && agent.bubbles.length) {
      agent.bubbles.forEach(b => {
        if (b.timer <= 0) return;
        b.timer -= dt;
        if (b.timer <= 0) {
          b.div.style.opacity = '0';
          b.text = '';
        } else {
          anyActive = true;
        }
      });
    }
    agent.bubbleTimer = anyActive ? Math.max(0, ...agent.bubbles.map(b => b.timer)) : 0;
    agent.bobPhase += dt * 8;

    switch (agent.state) {
      case 'idle':
        if (agent.stateTimer <= 0) startWalk(agent);
        break;
      case 'walking': {
        // Recompute the cached path when the layout changed under us, or the
        // next waypoint is now blocked (furniture placed on the route).
        if (agent.navVersion !== navVersion ||
            (agent.path[agent.pathIndex] && isBlocked(agent.path[agent.pathIndex].cx, agent.path[agent.pathIndex].cz)) ||
            isBlocked(agent.cx, agent.cz)) {
          repathAgent(agent);
          agent.bobPhase += dt * 8;
          if (agent.state !== 'walking') break; // repath may have arrived/idled
        }
        if (agent.pathIndex >= agent.path.length) {
          // arrived
          const last = agent.path[agent.path.length - 1];
          agent.cx = last.cx; agent.cz = last.cz;
          arriveAtGoal(agent, agent.intent);
          break;
        }
        const target = agent.path[agent.pathIndex];
        const { x: tx, z: tz } = cellToWorld(target.cx, target.cz);
        const pos = agent.mesh.position;
        const dx = tx - pos.x, dz = tz - pos.z;
        const dist = Math.hypot(dx, dz);
        const step = agent.speed * dt;
        if (dist <= step) {
          pos.x = tx; pos.z = tz;
          agent.cx = target.cx; agent.cz = target.cz;
          agent.pathIndex++;
        } else {
          pos.x += (dx / dist) * step;
          pos.z += (dz / dist) * step;
          // face movement dir
          const targetRot = Math.atan2(dx, dz);
          agent.mesh.rotation.y = lerpAngle(agent.mesh.rotation.y, targetRot, Math.min(1, dt * 10));
        }
        // bob while walking
        agent.mesh.position.y = Math.abs(Math.sin(agent.bobPhase)) * 0.08;
        break;
      }
      case 'interacting':
        if (agent.stateTimer <= 0) {
          agent.state = 'idle';
          agent.stateTimer = 0.8 + Math.random() * 1.5;
          agent.interactTarget = null;
          agent.intent = null;
          agent.task = '—';
        }
        break;
      case 'thinking':
        if (agent.stateTimer <= 0) { agent.state = 'idle'; agent.stateTimer = 0.5; }
        break;
    }

    // context stat drifts slowly
    if (Math.random() < dt * 0.05) {
      agent.ctx = Math.max(5, Math.min(98, agent.ctx + Math.floor(Math.random() * 7) - 3));
    }
  }

  function lerpAngle(a, b, t) {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }

  // Random ambient chat between two agents
  let ambientTimer = 3;
  function ambientChat(dt) {
    ambientTimer -= dt;
    if (ambientTimer <= 0) {
      ambientTimer = 5 + Math.random() * 7;
      if (agents.length >= 2) {
        const a = agents[Math.floor(Math.random() * agents.length)];
        setBubble(a, CHAT_LINES[Math.floor(Math.random() * CHAT_LINES.length)], 'chat', 2.4);
      }
    }
  }

  // ---------- Camera controls (simple orbit) ----------
  let dragging = false, lastX = 0, lastY = 0;
  // Camera presets + smooth tween + optional agent follow.
  // 1 Plan (top-down), 2 Floor (default iso), 3 Desk (low angle).
  let followAgent = null;
  const CAM_PRESETS = {
    1: { theta: Math.PI / 4, phi: 0.12, radius: 16, target: [0, 0.2, 0] },
    2: { theta: Math.PI / 4, phi: 0.95, radius: 21, target: [0, 0.8, 0] },
    3: { theta: Math.PI / 4, phi: 1.45, radius: 10, target: [0, 1.0, 0] },
  };
  let camAnim = null;           // { from, to, t, dur }
  function shortestAngle(a, b) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }
  function cloneOrbit() { return { theta: orbit.theta, phi: orbit.phi, radius: orbit.radius, target: orbit.target.clone() }; }
  function tweenTo(preset, dur) {
    camAnim = {
      from: cloneOrbit(),
      to: { theta: preset.theta, phi: preset.phi, radius: preset.radius, target: new THREE.Vector3(preset.target[0], preset.target[1], preset.target[2]) },
      t: 0, dur: dur || 0.7,
    };
  }
  function setCameraPreset(n) {
    const p = CAM_PRESETS[n];
    if (!p) return;
    followAgent = null;
    syncFollowToggle();
    tweenTo(p, 0.7);
  }
  function focusAgent(agent, follow) {
    if (!agent) return;
    if (follow) followAgent = agent;
    syncFollowToggle();
    tweenTo({ theta: orbit.theta, phi: 0.5, radius: 8.5, target: [agent.mesh.position.x, 0.8, agent.mesh.position.z] }, 0.8);
  }
  function updateCameraAnim(dt) {
    if (camAnim) {
      camAnim.t = Math.min(1, camAnim.t + dt / camAnim.dur);
      const k = camAnim.t < .5 ? 4 * camAnim.t * camAnim.t * camAnim.t : 1 - Math.pow(-2 * camAnim.t + 2, 3) / 2; // easeInOutCubic
      const f = camAnim.from, to = camAnim.to;
      orbit.theta = f.theta + shortestAngle(f.theta, to.theta) * k;
      orbit.phi = f.phi + (to.phi - f.phi) * k;
      orbit.radius = f.radius + (to.radius - f.radius) * k;
      orbit.target.lerpVectors(f.target, to.target, k);
      updateCamera();
      if (camAnim.t >= 1) camAnim = null;
    } else if (followAgent) {
      const p = followAgent.mesh.position;
      orbit.target.set(p.x, 0.8, p.z);
      updateCamera();
    }
  }
  renderer.domElement.addEventListener('pointerdown', e => {
    if (designMode) { handleDesignPointerDown(e); return; }
    dragging = true; lastX = e.clientX; lastY = e.clientY;
  });
  window.addEventListener('pointermove', e => {
    if (designMode) { handleDesignPointerMove(e); return; }
    if (!dragging) return;
    orbit.theta -= (e.clientX - lastX) * 0.006;
    orbit.phi = Math.max(0.35, Math.min(1.35, orbit.phi - (e.clientY - lastY) * 0.005));
    lastX = e.clientX; lastY = e.clientY;
    updateCamera();
  });
  window.addEventListener('pointerup', e => {
    if (designMode) { handleDesignPointerUp(e); return; }
    dragging = false;
  });
  renderer.domElement.addEventListener('wheel', e => {
    e.preventDefault();
    orbit.radius = Math.max(8, Math.min(34, orbit.radius + e.deltaY * 0.02));
    updateCamera();
  }, { passive: false });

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
      if (best) openMenu(best);
    } else {
      closeMenu();
    }
  });
  // Double-click an agent -> smooth tween to frame it + start following.
  renderer.domElement.addEventListener('dblclick', e => {
    if (designMode) return;
    const a = findAgentAtPointer(e);
    if (a) { openMenu(a); focusAgent(a, true); }
  });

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
    let cursor = 'default';
    if (furnitureId !== null) cursor = 'grab';
    if (ag !== null) cursor = 'pointer';
    renderer.domElement.style.cursor = cursor;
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
    renderer.domElement.style.cursor = '';
    if (designMode) { highlight.visible = false; mountHighlight.visible = false; wallHighlight.visible = false; supportRing.visible = false; }
  });

  const groundPick = new THREE.Mesh(
    new THREE.PlaneGeometry(GRID_W, GRID_H),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
  );
  groundPick.rotation.x = -Math.PI / 2;
  groundPick.position.y = 0.01;
  scene.add(groundPick);

  // Invisible vertical planes flush against the (back) north wall z=-halfH and
  // the west wall x=-halfW, used to place wall items at the pointer height.
  const wallMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const wallPickN = new THREE.Mesh(new THREE.PlaneGeometry(GRID_W + 1, 4), wallMat);
  wallPickN.position.set(0, 2, -halfH + 0.02);
  scene.add(wallPickN);
  const wallPickW = new THREE.Mesh(new THREE.PlaneGeometry(GRID_H + 1, 4), wallMat);
  wallPickW.rotation.y = Math.PI / 2;
  wallPickW.position.set(-halfW + 0.02, 2, 0);
  scene.add(wallPickW);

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

  // Wall item preview: a vertical face on the nearest wall plane at cursor height.
  function updateWallHighlight(e) {
    const wp = wallPickAtPointer(e);
    if (!wp) { hideMountHighlights(); return; }
    let y = wp.p.y;
    if (!(y >= 0.6 && y <= 2.4)) y = typeWallY(pendingType);
    mountHighlight.visible = false;
    wallHighlight.material = freeMat;
    supportRing.visible = false;
    const t = FURNITURE_TYPES[pendingType];
    const w = Math.max(0.4, (t ? t.w : 1) * CELL);
    const h = Math.max(0.4, (t ? t.h : 1) * CELL);
    wallHighlight.scale.set(w, h, 1);
    if (wp.wall === 'north') {
      wallHighlight.rotation.set(0, 0, 0);
      wallHighlight.position.set(wp.p.x, y, -halfH + 0.05);
    } else {
      wallHighlight.rotation.set(0, Math.PI / 2, 0);
      wallHighlight.position.set(-halfW + 0.05, y, wp.p.z);
    }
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
      if (hint) { hint.style.display = ''; hint.textContent = 'Drag to orbit · Scroll to zoom · Click an agent to inspect'; }
    }
  }

  designBtn.addEventListener('click', () => setDesignMode(!designMode));

  // ---------- Catalog browser (categories + search + model list) ----------
  // Replaces the legacy procedural palette. Every tab + list entry derives
  // from catalog.json, so nothing procedural can be placed from design mode.
  let activeCategory = null;
  let catalogSearch = '';
  const DEFAULT_CATEGORY_ORDER = ['Chairs', 'Tables', 'Cubicles', 'Misc'];

  function catalogCategories() {
    if (!CATALOG || !Array.isArray(CATALOG.models)) return [];
    const order = {};
    DEFAULT_CATEGORY_ORDER.forEach((c, i) => { order[c] = i; });
    const set = CATALOG.models.reduce((acc, e) => { acc.add(e.category); return acc; }, new Set());
    return Array.from(set).sort((a, b) => (order[a] != null ? order[a] : 99) - (order[b] != null ? order[b] : 99) || (a < b ? -1 : 1));
  }

  function renderCatalogTabs() {
    const tabs = document.getElementById('cat-tabs');
    if (!tabs) return;
    tabs.innerHTML = '';
    const cats = catalogCategories();
    if (!cats.length) return;
    if (activeCategory === null || !cats.includes(activeCategory)) activeCategory = cats[0];
    const sel = activeCategory;
    cats.forEach(c => {
      const b = document.createElement('button');
      b.className = 'cat-tab' + (c === sel ? ' active' : '');
      b.textContent = c;
      b.type = 'button';
      b.addEventListener('click', () => {
        activeCategory = c;
        renderCatalogTabs();
        renderModelList();
      });
      tabs.appendChild(b);
    });
  }

  function mountBadgeLabel(mount) {
    return mount === 'surface' ? 'Surface' : mount === 'wall' ? 'Wall' : 'Floor';
  }

  function clickModel(type) {
    pendingType = type;
    pendingRot = 0;
    updateRotateLabel();
    document.querySelectorAll('#design-bar .model-btn').forEach(b => b.classList.toggle('active', b.dataset.type === type));
    document.querySelectorAll('#design-bar .cat-tab').forEach(b => b.classList.remove('active'));
    if (designMode) updateHint();
  }

  function renderModelList() {
    const list = document.getElementById('model-list');
    if (!list) return;
    list.innerHTML = '';
    if (!CATALOG || !Array.isArray(CATALOG.models)) {
      const e = document.createElement('div');
      e.className = 'mod-empty';
      e.textContent = 'Catalog unavailable';
      list.appendChild(e);
      return;
    }
    const q = catalogSearch.trim().toLowerCase();
    const models = CATALOG.models.filter(e => e.category === activeCategory);
    const filtered = q ? models.filter(e => (e.label || '').toLowerCase().includes(q)) : models;
    if (!filtered.length) {
      const e = document.createElement('div');
      e.className = 'mod-empty';
      e.textContent = 'No matches';
      list.appendChild(e);
      return;
    }
    filtered.forEach(e => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'model-btn' + (pendingType === 'm:' + e.id ? ' active' : '');
      b.dataset.type = 'm:' + e.id;
      b.textContent = e.label;
      const badge = document.createElement('span');
      badge.className = 'm-badge ' + (e.mount || 'floor');
      badge.textContent = mountBadgeLabel(e.mount || 'floor');
      b.appendChild(badge);
      b.addEventListener('click', () => clickModel('m:' + e.id));
      list.appendChild(b);
    });
  }

  (function initCatalogBrowser() {
    const tabs = document.getElementById('cat-tabs');
    const list = document.getElementById('model-list');
    const search = document.getElementById('cat-search');
    if (tabs) renderCatalogTabs();
    if (list) renderModelList();
    if (search) search.addEventListener('input', () => {
      catalogSearch = search.value;
      renderModelList();
    });
  })();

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
    setSelectedItem(null);
    rebuildFurniture();
    saveLayout();
  });

  function deleteItem(id) {
    pushLayoutHistory();                    // undoable delete
    layout = layout.filter(i => i.id !== id);
    if (selectedItemId === id) setSelectedItem(null);
    removeFurnitureGroup(id);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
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
    if (!free && !onSupport) return null;          // occupied, nothing to host
    const item = { id: nextItemId++, type, cx, cz, ox: 0.5, oz: 0.5, rot: pendingRot, y: onSupport ? sup : 0 };
    if (type === 'desk') item.facing = t.defaultFacing || 'S';
    pushLayoutHistory();                    // undoable place
    layout.push(item);
    addFurnitureGroup(item);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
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
    return item;
  }

  // Wall item: snap to the nearest wall plane (north z=-halfH, west x=-halfW),
  // at the pointer height clamped to [0.6, 2.4], defaulting to defaultWallY.
  function wallPickAtPointer(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const nhits = raycaster.intersectObject(wallPickN, false);
    const whits = raycaster.intersectObject(wallPickW, false);
    const n0 = nhits[0], w0 = whits[0];
    if (n0 && w0) return n0.distance <= w0.distance ? { p: n0.point, wall: 'north', rot: 0 } : { p: w0.point, wall: 'west', rot: 90 };
    if (n0) return { p: n0.point, wall: 'north', rot: 0 };
    if (w0) return { p: w0.point, wall: 'west', rot: 90 };
    return null;
  }

  function placeWallAtPointer(e) {
    const wp = wallPickAtPointer(e);
    if (!wp) return null;
    const type = pendingType;
    const t = FURNITURE_TYPES[type];
    const { w, h } = itemDims(type, 0);
    let y = wp.p.y;
    if (!(y >= 0.6 && y <= 2.4)) y = typeWallY(type);   // invalid pointer height -> catalog default
    const item = { id: nextItemId++, type, cx: 0, cz: 0, ox: 0.5, oz: 0.5, rot: wp.rot, y };
    if (wp.wall === 'north') {
      item.cx = Math.max(0, Math.min(GRID_W - w, Math.round(wp.p.x + halfW - w / 2)));
      item.cz = 0;
    } else {
      item.cz = Math.max(0, Math.min(GRID_H - h, Math.round(wp.p.z + halfH - h / 2)));
      item.cx = 0;
    }
    pushLayoutHistory();                    // undoable wall place
    layout.push(item);
    addFurnitureGroup(item);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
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
      dragHistorySnapshot = cloneLayout();   // one undo step per completed drag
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
          // wall item: keep height, just track x/z across the wall plane
          it.y = typeWallY(it.type);
          it.ox = offsetOf(gx, gz).ox; it.oz = offsetOf(gx, gz).oz;
          it.cx = Math.max(0, Math.min(GRID_W - 1, Math.floor(gx + halfW)));
          it.cz = Math.max(0, Math.min(GRID_H - 1, Math.floor(gz + halfH)));
          gp.group.position.set(it.cx - halfW + it.ox, it.y, it.cz - halfH + it.oz);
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
          const prevSnap = dragHistorySnapshot ? dragHistorySnapshot.find(s => s.id === itemId) : null;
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
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  }
  window.addEventListener('keydown', e => {
    if (inTextField(e.target)) {
      if (e.key === 'Escape') { e.target.blur(); e.preventDefault(); }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;   // Ctrl+Z (and Cmd on mac)
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redoLayout() : undoLayout(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redoLayout(); return; }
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
      case 'f': case 'F':
        if (selectedAgent) focusAgent(selectedAgent, true);
        break;
      case 'k': case 'K': toggleKanban(); break;
      case 'm': case 'M': toggleMessages(); break;
      case 'Escape': handleEscape(); break;
      case '?': toggleShortcuts(); break;
    }
  });

  // ---------- Shortcut sheet ----------
  const shortcutsEl = document.getElementById('shortcuts');
  let shortcutsOpen = false;
  function toggleShortcuts() { shortcutsOpen = !shortcutsOpen; shortcutsEl.classList.toggle('open', shortcutsOpen); }
  function hideShortcuts() { shortcutsOpen = false; shortcutsEl.classList.remove('open'); }
  shortcutsEl.addEventListener('click', hideShortcuts);

  // Esc: close the shortcut sheet / coach first, then the rail, then (second
  // press) clear selection + return the camera to preset 2.
  function handleEscape() {
    if (shortcutsOpen) { hideShortcuts(); return; }
    if (coachVisible) { hideCoach(); return; }
    if (railOpen) { closeRail(); return; }
    if (selectedAgent !== null || followAgent !== null) {
      selectedAgent = null;
      followAgent = null;
      syncFollowToggle();
      setCameraPreset(2);
    }
  }

  // ---------- First-run coach marks ----------
  const coachEl = document.getElementById('coach');
  let coachVisible = false;
  let coachTimer = null;
  function hideCoach() {
    coachVisible = false;
    coachEl.classList.remove('open');
    if (coachTimer) { clearTimeout(coachTimer); coachTimer = null; }
  }
  function maybeCoach() {
    if (!coachEl) return;
    let done = false;
    try { done = localStorage.getItem('office.coached') === '1'; } catch (_) {}
    if (done) return;
    coachTimer = setTimeout(hideCoach, 8000);
    coachEl.classList.add('open');
    coachVisible = true;
    coachEl.querySelectorAll('.tip').forEach(t => t.addEventListener('click', () => {
      try { localStorage.setItem('office.coached', '1'); } catch (_) {}
      hideCoach();
    }));
  }

  // ---------- Right rail (Agent · Kanban · Messages) ----------
  const el = id => document.getElementById(id);
  const railEl = document.getElementById('rail');
  const menuPanel = document.getElementById('menu');
  const messagesPanel = document.getElementById('messages');
  const kanbanPanel = document.getElementById('kanban');
  const railTabs = Array.prototype.slice.call(document.querySelectorAll('#rail-tabs .tab'));
  let selectedAgent = null;
  let railOpen = false;
  let railTab = 'agent';
  function railOn(tab) { return railOpen && railTab === tab; }
  function setRailTab(tab) {
    railTab = tab;
    railTabs.forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    menuPanel.classList.toggle('active', tab === 'agent');
    messagesPanel.classList.toggle('active', tab === 'messages');
    kanbanPanel.classList.toggle('active', tab === 'kanban');
    // The rail hosts three sections; only the active one may render (the .active
    // class alone had no display rule, so all three stacked). Set it explicitly.
    [[menuPanel, 'agent'], [messagesPanel, 'messages'], [kanbanPanel, 'kanban']].forEach(([p, key]) => {
      if (p) p.style.display = (key === tab) ? 'flex' : 'none';
    });
    if (tab === 'agent') refreshMenu();
    if (tab === 'kanban') renderKanban();
    if (tab === 'messages') renderMessages();
  }
  function openRail(tab) {
    railOpen = true;
    railEl.classList.add('open');
    setRailTab(tab || railTab);
  }
  function closeRail() {
    railOpen = false;
    railEl.classList.remove('open');
    selectedAgent = null;
    updateRosterSelection();
  }
  railTabs.forEach(b => b.addEventListener('click', () => openRail(b.dataset.tab)));
  function openMenu(agent) {
    selectedAgent = agent;
    openRail('agent');
    updateRosterSelection();
    refreshMenu();
  }
  function closeMenu() { closeRail(); }
  document.getElementById('menu-close').addEventListener('click', closeRail);
  document.getElementById('messages-close').addEventListener('click', closeRail);
  document.getElementById('kanban-close').addEventListener('click', closeRail);

  // Focus / follow controls in the Agent tab.
  document.getElementById('focus-btn').addEventListener('click', () => {
    if (selectedAgent) focusAgent(selectedAgent, true);
  });
  const followToggle = document.getElementById('follow-toggle');
  followToggle.addEventListener('change', () => {
    if (selectedAgent) followAgent = followToggle.checked ? selectedAgent : null;
  });
  function syncFollowToggle() {
    if (followToggle) followToggle.checked = !!followAgent;
  }

  // ---------- Roster strip (role-coloured dot + name + state) ----------
  // Built once; states refresh every frame. Clicking an entry focuses the
  // agent and opens the Agent tab.
  function buildRoster() {
    const roster = document.getElementById('roster');
    if (!roster) return;
    roster.replaceChildren();
    agents.forEach(a => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'r-item';
      b.dataset.name = a.def.name;
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = '#' + ('000000' + roleColorFor(a.def).toString(16)).slice(-6);
      const nm = document.createElement('span');
      nm.textContent = a.def.name;
      const st = document.createElement('span');
      st.className = 'st';
      b.appendChild(dot); b.appendChild(nm); b.appendChild(st);
      b.addEventListener('click', () => { openMenu(a); focusAgent(a, true); });
      roster.appendChild(b);
    });
  }
  function updateRosterStates() {
    const roster = document.getElementById('roster');
    if (!roster) return;
    agents.forEach(a => {
      const b = roster.querySelector('.r-item[data-name="' + a.def.name + '"]');
      if (!b) return;
      b.querySelector('.st').textContent = stateBucket(a.state);
      b.classList.toggle('selected', a === selectedAgent);
    });
  }
  function updateRosterSelection() {
    const roster = document.getElementById('roster');
    if (!roster) return;
    agents.forEach(a => {
      const b = roster.querySelector('.r-item[data-name="' + a.def.name + '"]');
      if (b) b.classList.toggle('selected', a === selectedAgent);
    });
  }

  // Agent-tab empty state: a compact "pick a person" roster.
  function buildAgentEmptyRoster() {
    const list = document.getElementById('agent-empty-list');
    if (!list) return;
    list.replaceChildren();
    agents.forEach(a => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ae-item';
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = '#' + ('000000' + roleColorFor(a.def).toString(16)).slice(-6);
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = a.def.name;
      b.appendChild(dot); b.appendChild(nm);
      b.addEventListener('click', () => openMenu(a));
      list.appendChild(b);
    });
  }

  function refreshMenu() {
    const empty = document.getElementById('agent-empty');
    const details = document.getElementById('menu-details');
    if (!selectedAgent) {
      if (empty) empty.style.display = '';
      if (details) details.style.display = 'none';
      return;
    }
    if (empty) empty.style.display = 'none';
    if (details) details.style.display = '';
    const a = selectedAgent;
    el('menu-name').textContent = a.def.name;
    el('menu-role').textContent = a.def.role;
    el('menu-status').textContent = a.state;   // exact state; topbar uses stateBucket()
    const zone = a.interactTarget ? a.interactTarget.label : (a.state === 'walking' ? 'walking' : 'idle');
    el('menu-loc').textContent = 'cell (' + a.cx + ',' + a.cz + ') · ' + zone;
    el('menu-ctx').textContent = a.ctx + '%';
    el('menu-ctx-bar').style.width = a.ctx + '%';
    el('menu-tasks').textContent = String(a.tasksToday);
    el('menu-task').textContent = a.carrying ? 'carrying: ' + a.carrying + (a.task !== '—' ? ' · ' + a.task : '') : (a.task !== '—' ? a.task : '— (no active task)');
    el('menu-msgs').textContent = a.bubbleTimer > 0 && a.bubbleKind === 'chat' ? '“' + a.bubbleText + '”' : '(none yet — bot-to-bot messaging not implemented)';
    const btn = document.getElementById('handoff-btn');
    const carrying = a.carrying && !(handoffAnim && handoffAnim.fromAgent === a);
    const isSysop = a.def.name === SYSOP_NAME;
    const inFlight = handoffAnim && (handoffAnim.fromAgent === a || handoffAnim.toAgent === a);
    btn.disabled = !carrying || isSysop || !!inFlight;
    btn.textContent = inFlight ? 'Handing off…' : (isSysop ? 'Sysop — receiving hand-offs' : 'Hand off to Sysop');
    syncFollowToggle();
  }
  document.getElementById('handoff-btn').addEventListener('click', () => {
    if (selectedAgent) startHandoff(selectedAgent);
  });

  // ---------- Talk / instructions ----------
  function sendTalkInstruction() {
    const a = selectedAgent;
    if (!a) return;
    const input = el('talk-input');
    const text = (input.value || '').trim();
    if (!text) return;
    // Route the instruction through the source adapter (emits thinking.delta +
    // message.delta, which the scene renders as a bubble + log entry). The
    // walk below is game behaviour and stays local.
    if (window.source && window.source.talk) window.source.talk(a.def.name, text);
    a.interactTarget = null;
    // walk toward a random free target cell
    let target = null;
    for (let i = 0; i < 12; i++) {
      const cx = 1 + Math.floor(Math.random() * (GRID_W - 2));
      const cz = 1 + Math.floor(Math.random() * (GRID_H - 2));
      if (!isBlocked(cx, cz) && !(cx === a.cx && cz === a.cz)) { target = { cx, cz }; break; }
    }
    let walked = false;
    if (target) {
      const path = pathFor(a, target);
      if (path && path.length >= 2) {
        a.path = path; a.pathIndex = 1;
        a.state = 'walking';
        walked = true;
      }
    }
    if (!walked) { a.state = 'thinking'; a.stateTimer = 1.6; }
    input.value = '';
    refreshMenu();
  }
  document.getElementById('talk-send').addEventListener('click', sendTalkInstruction);
  document.getElementById('talk-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') sendTalkInstruction();
  });

  // ---------- Bubble positioning ----------
  const v = new THREE.Vector3();
  const bubbleState = () => ({
    menu: railOpen && railTab === 'agent',
    kanban: railOpen && railTab === 'kanban',
    messages: railOpen && railTab === 'messages',
  });
  // Stack up to 2 bubbles per agent (newest on top), clamp each into the
  // viewport (never off-screen) and fade to 40% when it overlaps the open
  // right-hand rail or sits behind the camera.
  function updateBubbles() {
    const panels = bubbleState();
    const rightOpen = railOpen;
    agents.forEach(a => {
      const list = (a.bubbles || []).filter(b => b.timer > 0);
      if (!list.length) return;
      const n = list.length;
      list.forEach((b, i) => {
        v.copy(a.mesh.position); v.y += 1.62 + i * 0.55;   // i: newest is last -> top
        v.project(camera);
        if (v.z > 1) { b.div.style.opacity = '0'; return; } // behind the camera
        let x = (v.x * 0.5 + 0.5) * window.innerWidth;
        let y = (-v.y * 0.5 + 0.5) * window.innerHeight;
        // never off-screen (leave margin for the tail + a blink)
        x = Math.max(12, Math.min(window.innerWidth - 12, x));
        y = Math.max(40, Math.min(window.innerHeight - 24, y));
        let op = 1;
        if (rightOpen && x > window.innerWidth - 420) op = Math.min(op, 0.4);
        b.div.style.left = x + 'px';
        b.div.style.top = y + 'px';
        b.div.style.opacity = String(op);
      });
    });
  }

  // ---------- Clock ----------
  function updateClock() {
    const d = new Date();
    el('clock').textContent = d.toLocaleTimeString();
  }

  // ---------- Resize ----------
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // ---------- Kanban board (simulated) ----------
  const now0 = Date.now();
  const kanbanTasks = (window.source && window.source.tasks()) || [
    { id: 1, title: 'Wire Hermes kanban bindings', who: 'Ada', col: 'doing', startedAt: now0 - 14 * 60000 },
    { id: 2, title: 'Polish copy-room interaction', who: 'Bo', col: 'doing', startedAt: now0 - 6 * 60000 },
    { id: 3, title: 'Sketch lobby sofa assets', who: 'Cy', col: 'todo', startedAt: null },
    { id: 4, title: 'Write DEVLOG milestone notes', who: 'Dev', col: 'todo', startedAt: null },
    { id: 5, title: 'Milestone 1: three.js scene', who: 'Ada', col: 'done', startedAt: now0 - 95 * 60000 },
    { id: 6, title: 'Milestone 1: agents + bubbles', who: 'Dev', col: 'done', startedAt: now0 - 80 * 60000 },
  ];

  // Task papers: agents carrying a 'doing' kanban task show a paper in hand
  // (suppressed for the two agents involved in an in-flight hand-off)
  let handoffAnim = null; // { task, fromAgent, toAgent, t, duration, fromPos:Vector3 }
  function updateTaskPapers() {
    agents.forEach(a => {
      if (handoffAnim && (a === handoffAnim.fromAgent || a === handoffAnim.toAgent)) {
        a.paper.visible = false;
        if (a === handoffAnim.toAgent) a.carrying = handoffAnim.task.title; // shown after animation
        else a.carrying = null;
        return;
      }
      const t = kanbanTasks.find(t => t.who === a.def.name && t.col === 'doing');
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
    const t = kanbanTasks.find(t => t.who === agent.def.name && t.col === 'doing');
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

  const kanbanEl = document.getElementById('kanban');
  function fmtElapsed(ms) {
    const m = Math.floor(ms / 60000);
    if (m < 1) return '<1m';
    const h = Math.floor(m / 60);
    if (h < 1) return m + 'm';
    return h + 'h ' + (m % 60) + 'm';
  }
  function renderKanban() {
    const detailEl = document.getElementById('kanban-detail');
    ['todo', 'doing', 'done'].forEach(col => {
      const body = document.querySelector('.col-body[data-col="' + col + '"]');
      if (!body) return;
      body.replaceChildren();
      kanbanTasks.filter(t => t.col === col).forEach(t => {
        const card = document.createElement('div');
        card.className = 'task-card' + (col === 'done' ? ' done' : '');
        card.tabIndex = 0;
        const elapsed = t.startedAt ? fmtElapsed(Date.now() - t.startedAt) : '—';
        const tDiv = document.createElement('div'); tDiv.className = 't'; tDiv.textContent = t.title;
        const meta = document.createElement('div'); meta.className = 'meta';
        const who = document.createElement('span'); who.className = 'who'; who.textContent = t.who || 'unassigned';
        const el = document.createElement('span'); el.className = 'elapsed'; el.textContent = elapsed;
        meta.appendChild(who); meta.appendChild(el);
        card.appendChild(tDiv); card.appendChild(meta);
        // Click a card -> show the real Hermes ticket fields (id/assignee/
        // status/priority/dates/body), reusing the `real` block the adapter
        // attaches. Falls back to the office task shape when offline.
        const showDetail = () => { renderTaskDetail(t, detailEl); };
        card.addEventListener('click', showDetail);
        card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(); } });
        body.appendChild(card);
      });
    });
  }
  // Render a ticket's real Hermes fields into the kanban detail drawer.
  function renderTaskDetail(t, el) {
    if (!el) return;
    const r = (t && t.real) || {};
    const rows = [
      ['Task', t && t.id != null ? String(t.id) : '—'],
      ['Assignee', r.assignee || t.who || 'unassigned'],
      ['Status', r.status || (t && t.col) || '—'],
      ['Priority', r.priority != null ? String(r.priority) : '—'],
      ['Created', r.created_at ? new Date(r.created_at * 1000).toLocaleString() : '—'],
      ['Started', (t && t.startedAt) ? new Date(t.startedAt).toLocaleString() : '—'],
      ['Completed', r.completed_at ? new Date(r.completed_at * 1000).toLocaleString() : '—']
    ];
    el.classList.remove('hidden');
    el.replaceChildren();
    const h = document.createElement('h4'); h.textContent = (t && t.title) || 'Ticket';
    el.appendChild(h);
    rows.forEach(([k, v]) => {
      const row = document.createElement('div'); row.className = 'kdt';
      const kk = document.createElement('span'); kk.className = 'k'; kk.textContent = k;
      const vv = document.createElement('span'); vv.className = 'v'; vv.textContent = v || '—';
      row.appendChild(kk); row.appendChild(vv); el.appendChild(row);
    });
    if (r.body) {
      const b = document.createElement('div'); b.className = 'kdt';
      const bk = document.createElement('span'); bk.className = 'k'; bk.textContent = 'Body';
      const bv = document.createElement('span'); bv.className = 'v'; bv.textContent = r.body;
      b.appendChild(bk); b.appendChild(bv); el.appendChild(b);
    }
    const close = document.createElement('button'); close.className = 'kclose'; close.textContent = 'Close';
    close.addEventListener('click', () => el.classList.add('hidden'));
    el.appendChild(close);
  }
  function toggleKanban() {
    railOn('kanban') ? closeRail() : openRail('kanban');
  }
  function toggleMessages() {
    railOn('messages') ? closeRail() : openRail('messages');
  }
  document.getElementById('kanban-btn').addEventListener('click', toggleKanban);
  document.getElementById('messages-btn').addEventListener('click', toggleMessages);
  setInterval(() => { if (railOn('kanban')) renderKanban(); }, 1000);

  // Create a new ticket from the office. Routes through the source adapter so a
  // connected hermes adapter POSTs to /api/plugins/kanban/tasks; offline, the
  // adapter keeps the local simulated board.
  const kanbanNewTitle = document.getElementById('kanban-new-title');
  document.getElementById('kanban-new-add').addEventListener('click', () => {
    const title = (kanbanNewTitle.value || '').trim();
    if (!title) return;
    if (window.source && window.source.createTask) {
      const t = window.source.createTask({ title: title, who: SYSOP_NAME });
      if (t && !kanbanTasks.some(x => String(x.id) === String(t.id))) {
        kanbanTasks.push({ id: t.id, title: t.title, who: t.who, col: t.col, startedAt: t.startedAt, real: t.real });
      }
    } else {
      kanbanTasks.push({ id: Date.now(), title: title, who: 'unassigned', col: 'todo', startedAt: null });
    }
    kanbanNewTitle.value = '';
    renderKanban();
    updateTaskPapers();
  });
  kanbanNewTitle.addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('kanban-new-add').click(); });

  // ---------- Bot-to-bot messaging log (simulated) ----------
  const messages = (window.source && window.source.messages && window.source.messages()) || [
    { from: 'Ada', to: 'Bo', text: 'ping!', at: '09:12:04' },
    { from: 'Bo', to: 'Cy', text: 'on my way!', at: '09:12:31' },
    { from: 'Cy', to: 'Dev', text: 'mockups nearly done — take a look?', at: '09:13:05' },
    { from: 'Dev', to: 'Ada', text: 'DEVLOG entry drafted, almost ready', at: '09:14:18' },
    { from: 'Sam', to: 'Ada', text: 'hand-off complete — paper received', at: '09:15:02' },
    { from: 'Ada', to: 'Sam', text: 'thanks, back to the board', at: '09:15:40' },
  ];
  const messagesEl = document.getElementById('messages');
  const messagesList = document.getElementById('messages-list');
  function renderMessages() {
    messagesList.replaceChildren();
    messages.forEach(m => {
      const div = document.createElement('div');
      div.className = 'msg';
      const head = document.createElement('div'); head.className = 'head';
      const who = document.createElement('span'); who.className = 'who';
      who.textContent = m.from + ' → ' + m.to;
      const at = document.createElement('span'); at.textContent = m.at;
      head.appendChild(who); head.appendChild(at);
      const body = document.createElement('div'); body.className = 'body'; body.textContent = m.text;
      div.appendChild(head); div.appendChild(body);
      messagesList.appendChild(div);
    });
  }

  // ---------- Data source (source.js, docs/CONTRACT.md) ----------
  // The scene reads all office data and events through the source adapter.
  // 'simulated' replays fixtures/hermes-sample.json offline; 'hermes' will
  // talk to the live Hermes dashboard (D2+). Events use the { type, ts, data }
  // envelope documented in docs/CONTRACT.md. No 3D/game logic lives here —
  // only data routing.
  let nextBridgeTaskId = 100;

  // Apply a contract event to the scene. Task/state changes mutate the live
  // kanbanTasks array (shared with source.tasks()).
  function applyEvent(ev) {
    if (!ev || !ev.type) return;
    const d = ev.data || {};
    switch (ev.type) {
      case 'task.created': {
        if (kanbanTasks.some(t => t.id === d.id)) break;
        kanbanTasks.push({ id: d.id != null ? d.id : nextBridgeTaskId++, title: d.title || 'Untitled task', who: d.who || 'unassigned', col: d.col || 'todo', startedAt: d.startedAt || null });
        updateTaskPapers();
        if (railOn('kanban')) renderKanban();
        break;
      }
      case 'task.started': {
        const t = kanbanTasks.find(t => t.id === d.id);
        if (t) {
          t.col = 'doing';
          t.startedAt = d.startedAt || Date.now();
          if (d.who) t.who = d.who;
        }
        updateTaskPapers();
        if (railOn('kanban')) renderKanban();
        break;
      }
      case 'task.completed': {
        const t = kanbanTasks.find(t => t.id === d.id);
        if (t) t.col = 'done';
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
        if (s === 'walking') startWalk(a);
        else if (s === 'interacting') {
          a.state = 'interacting';
          a.stateTimer = 2 + Math.random() * 2;
          a.task = d.task || 'working…';
          setBubble(a, a.task, 'thinking', 2.2);
        } else if (s === 'thinking') {
          a.state = 'thinking';
          a.stateTimer = 1.5 + Math.random() * 2;
          if (d.task) setBubble(a, d.task, 'thinking', 2);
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
        messages.push({ from: d.name, to: 'tools', text: '▸ ' + (d.label || d.tool || 'tool'), at: new Date().toLocaleTimeString() });
        if (messages.length > 60) messages.shift();
        if (railOn('messages')) renderMessages();
        break;
      }
      case 'message.delta': {
        if (!d.from || !d.text) break;
        messages.push({ from: d.from, to: d.to || '—', text: d.text, at: d.at || new Date().toLocaleTimeString() });
        if (messages.length > 60) messages.shift();
        if (railOn('messages')) renderMessages();
        // Messaging another bot: show the bubble and walk over to them.
        const fromA = agents.find(a => a.def.name === d.from);
        const toA = d.to ? agents.find(a => a.def.name === d.to) : null;
        if (fromA) {
          setBubble(fromA, d.text, 'chat', 2.6);
          if (toA && toA !== fromA) {
            setBubble(toA, '💬 ' + d.text, 'chat', 2.6);
            const adj = adjacentCells(toA.cx, toA.cz).filter(c => !isBlocked(c.cx, c.cz));
            if (adj.length) {
              const p = findPath({ cx: fromA.cx, cz: fromA.cz }, adj[0]);
              if (p && p.length > 1) {
                fromA.path = p; fromA.pathIndex = 1;
                fromA.walkGoal = { cx: p[p.length - 1].cx, cz: p[p.length - 1].cz, id: 'talk', label: 'talking to ' + d.to, kind: 'talk' };
                fromA.navVersion = navVersion;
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

  // ---------- Plugin status indicator (topbar) ----------
  const statusEl = document.getElementById('plugin-status');
  const statusLabel = document.getElementById('plugin-status-label');
  function renderPluginStatus(mode) {
    if (!statusEl) return;
    const real = mode === 'real';
    statusEl.classList.toggle('real', real);
    statusEl.classList.toggle('simulated', !real);
    if (statusLabel) statusLabel.textContent = real ? 'Plugin: Connected' : 'Plugin: Simulated';
    statusEl.title = real ? 'Plugin status: connected to Hermes' : 'Plugin status: simulation mode';
    const note = document.getElementById('kanban-note');
    if (note) note.textContent = real
      ? 'Hermes kanban connected — tickets are the real board.'
      : 'Simulated board — Hermes kanban integration not wired up yet.';
  }

  // Subscribe the scene to the source's event stream: bridge.mode drives the
  // topbar status indicator, everything else animates the office. Registered
  // after renderPluginStatus so the synchronous bridge.mode replay on
  // subscribe() sees statusEl/statusLabel already initialized.
  if (window.source) {
    const sourceAPI = window.source;
    sourceAPI.subscribe(ev => {
      try {
        if (ev && ev.type === 'bridge.mode') renderPluginStatus(ev.data && ev.data.mode);
        applyEvent(ev);
      } catch (err) { console.error('[source] apply error:', err); }
    });
    if (sourceAPI.start) sourceAPI.start();
  } else {
    renderPluginStatus('simulated');
    console.warn('[source] source.js not loaded — running with inline simulated data');
  }
  // Diagnostics/debug hook (harmless in production)
  window.__hermes = { agents, scene, camera, renderer, updateCamera, openMenu, startHandoff, getSysop, handoffState: () => handoffAnim, getLayout: () => layout, designMode: () => designMode, setDesignMode, getSelected: () => selectedItemId, findPath, findPathToTarget, itemDims, isBlocked: (cx, cz) => isBlocked(cx, cz), getBlocked: () => [...blocked], navVersion: () => navVersion, sourceMode: () => (window.source ? window.source.getMode() : 'none'), sourceState: () => (window.source ? window.source.getState() : null), cellScreenPos: (cx, cz) => { const v = new THREE.Vector3(cx - halfW + 0.5, 0, cz - halfH + 0.5); v.project(camera); return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight }; }, setCameraPreset, focusAgent, camState: () => (camAnim ? { t: +camAnim.t.toFixed(2), dur: camAnim.dur, to: [camAnim.to.target.x, camAnim.to.target.y, camAnim.to.target.z] } : null), followName: () => (followAgent ? followAgent.def.name : null) };

  // ---------- Main loop ----------
  // setTimeout-driven (not requestAnimationFrame) so the simulation keeps
  // running even when rAF is throttled (background tabs, headless Chromium).
  let last = performance.now();
  function loop() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    agents.forEach(a => updateAgent(a, dt));
    updateCameraAnim(dt);
    updateTaskPapers();
    updateHandoff(dt);
    ambientChat(dt);
    updateBubbles();
    updateAgentIdentity();
    updateRosterStates();
    renderStatusSub();
    refreshMenu();
    updateClock();
    renderer.render(scene, camera);
    setTimeout(loop, 33);
  }

  // ---------- Honest status line ----------
  // "N profiles · M working · K idle · connected|offline". Working = agents
  // actively on a task (interacting/thinking at a desk); idle = settled/resting;
  // agents in transit between spots (walking) are neither and fill out N.
  // The bridge word comes from source.js and "simulated" is printed ONLY when
  // the bridge is offline (never when connected).
  function renderStatusSub() {
    const sub = document.getElementById('status-sub');
    if (!sub) return;
    const N = agents.length;
    let working = 0, idle = 0;
    agents.forEach(a => {
      if (stateBucket(a.state) === 'working') working++;
      else idle++;
    });
    const mode = (window.source && window.source.getMode) ? window.source.getMode() : 'simulated';
    const connected = mode === 'real';
    let s = N + ' profiles · ' + working + ' working · ' + idle + ' idle · ' + (connected ? 'connected' : 'offline');
    if (!connected) s += ' · simulated';
    sub.textContent = s;
  }
  // Safety net: if agents were created before the nav grid was populated, or a
  // saved layout puts furniture where an agent stands, pop them to a free cell.
  agents.forEach(a => {
    if (!isBlocked(a.cx, a.cz)) return;
    const nf = nearestFree(a.cx, a.cz);
    if (!nf) return;
    const w = cellToWorld(nf.cx, nf.cz);
    a.cx = nf.cx; a.cz = nf.cz;
    a.mesh.position.set(w.x, a.mesh.position.y, w.z);
  });

  // Debug hook for automated verification: open the page with ?debug=1
  if (/[?&]debug=1/.test(location.search)) {
    window.__officeDebug = {
      agents,
      blocked,
      navVersion: () => navVersion,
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
      // interaction-pass test hooks (undo/redo + rail)
      pushHistory: () => pushLayoutHistory(),
      undoLayout,
      redoLayout,
      getHistoryLength: () => undoStack.length,
      getRedoLength: () => redoStack.length,
      serializedLayout: () => JSON.stringify(layout.map(i => ({ type: i.type, cx: i.cx, cz: i.cz, ox: i.ox, oz: i.oz, facing: i.facing, rot: i.rot || 0, y: i.y || 0 }))),
      railOpen: () => railOpen,
      railTab: () => railTab,
    };
  }

  // ---------- Bootstrap UI (roster + coach marks) ----------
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
