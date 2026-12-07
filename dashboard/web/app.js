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
  const PREFS_KEY = 'hermes-office-prefs-v1';
  const BOOT_KEY = 'hermes-office-boot-v1';
  const DEFAULT_PREFS = { crt: true, pixelScale: 1, sound: true };
  let prefs = Object.assign({}, DEFAULT_PREFS);
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) prefs = Object.assign({}, DEFAULT_PREFS, JSON.parse(raw));
  } catch (e) { /* storage unavailable — non-fatal */ }
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {} }
  const reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ---------- Renderer / Scene / Camera ----------
  const app = document.getElementById('app');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  // Chunkier 3D: cap the pixel ratio at the pref (1 by default, 0.5 in "2x
  // pixels" mode) so 2x renders low and upscales with image-rendering:
  // pixelated on the canvas (set in index.html CSS).
  function applyPixelScale() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, prefs.pixelScale));
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  applyPixelScale();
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

  // ================= Retro chrome: chiptune SFX, CRT, boot, toasts =================
  // ---- Chiptune SFX (WebAudio, first user gesture only) ----
  // Autoplay policy: the AudioContext is created lazily on the first
  // pointerdown/keydown. window.__sfxState is 'idle' before that gesture and
  // 'ready' after — never create a context at load.
  window.__sfxState = 'idle';
  let sfxCtx = null, sfxGain = null;
  const SFX_DEFS = {
    hover:  { type: 'square',   f0: 740,  f1: 880,  dur: 0.045, vol: 0.10 },
    select: { type: 'square',   f0: 523,  f1: 784,  dur: 0.07,  vol: 0.16 },
    place:  { type: 'square',   f0: 392,  f1: 523,  dur: 0.09,  vol: 0.20 },
    delete: { type: 'sawtooth', f0: 330,  f1: 110,  dur: 0.14,  vol: 0.16 },
    error:  { type: 'sawtooth', f0: 160,  f1: 80,   dur: 0.18,  vol: 0.20 },
    undo:   { type: 'triangle', f0: 660,  f1: 330,  dur: 0.09,  vol: 0.16 },
    redo:   { type: 'triangle', f0: 330,  f1: 660,  dur: 0.09,  vol: 0.16 },
    seat:   { type: 'square',   f0: 587,  f1: 880,  dur: 0.12,  vol: 0.18 }
  };
  function sfxEnsure() {
    if (sfxCtx || window.__sfxState === 'ready') return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      sfxCtx = new AC();
      sfxGain = sfxCtx.createGain();
      sfxGain.gain.value = 0.06;                 // master gain low
      sfxGain.connect(sfxCtx.destination);
      window.__sfxState = 'ready';
    } catch (e) { /* audio unavailable — non-fatal */ }
  }
  function sfx(kind) {
    if (!prefs.sound) return;
    sfxEnsure();
    if (!sfxCtx || !sfxGain) return;
    const d = SFX_DEFS[kind];
    if (!d) return;
    const t0 = sfxCtx.currentTime;
    const osc = sfxCtx.createOscillator();
    osc.type = d.type;
    osc.frequency.setValueAtTime(d.f0, t0);
    osc.frequency.exponentialRampToValueAtTime(d.f1, t0 + d.dur);
    const g = sfxCtx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(d.vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d.dur);
    osc.connect(g); g.connect(sfxGain);
    osc.start(t0); osc.stop(t0 + d.dur + 0.02);
  }
  // Arm the AudioContext on the first gesture only.
  window.addEventListener('pointerdown', sfxEnsure, { once: true, capture: true });
  window.addEventListener('keydown', sfxEnsure, { once: true, capture: true });

  // ---- CRT overlay + DISPLAY panel (persisted prefs) ----
  function applyCrt() {
    let crt = document.getElementById('crt');
    if (prefs.crt) {
      if (!crt) {
        crt = document.createElement('div');
        crt.id = 'crt';
        crt.setAttribute('aria-hidden', 'true');
        document.body.appendChild(crt);
      }
    } else if (crt) {
      crt.remove();
    }
    const btn = document.getElementById('disp-crt');
    if (btn) btn.classList.toggle('active', !!prefs.crt);
  }
  function applyPixelButton() {
    const btn = document.getElementById('disp-pix');
    if (btn) {
      btn.textContent = prefs.pixelScale === 0.5 ? 'Pix 2x' : 'Pix 1x';
      btn.classList.toggle('active', prefs.pixelScale === 0.5);
    }
  }
  function applySoundButton() {
    const btn = document.getElementById('disp-snd');
    if (btn) btn.classList.toggle('active', !!prefs.sound);
  }
  const dispCrt = document.getElementById('disp-crt');
  const dispPix = document.getElementById('disp-pix');
  const dispSnd = document.getElementById('disp-snd');
  if (dispCrt) dispCrt.addEventListener('click', () => { prefs.crt = !prefs.crt; savePrefs(); applyCrt(); sfx('select'); });
  if (dispPix) dispPix.addEventListener('click', () => { prefs.pixelScale = prefs.pixelScale === 0.5 ? 1 : 0.5; savePrefs(); applyPixelScale(); applyPixelButton(); sfx('select'); });
  if (dispSnd) dispSnd.addEventListener('click', () => { prefs.sound = !prefs.sound; savePrefs(); applySoundButton(); sfx('select'); });
  applyCrt(); applyPixelButton(); applySoundButton();

  // Throttled hover blips over UI rows/tiles (short, quiet).
  let _lastHoverBlip = 0;
  document.addEventListener('pointerover', e => {
    if (window.__sfxState !== 'ready') return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (!t.closest('.sel-row, .r-item, .model-btn, .cat-tab, .tab, .top-btn')) return;
    const now = performance.now();
    if (now - _lastHoverBlip < 120) return;
    _lastHoverBlip = now;
    sfx('hover');
  }, true);

  // ---- Boot splash (first load only, persisted dismissal) ----
  const bootEl = document.getElementById('boot');
  const bootTitle = document.getElementById('boot-title');
  function initBoot() {
    if (!bootEl) return;
    let seen = false;
    try { seen = localStorage.getItem(BOOT_KEY) === '1'; } catch (e) {}
    if (seen) return;
    bootEl.hidden = false;
    const TEXT = 'HERMES OFFICE';
    let i = 0;
    if (reducedMotion) { bootTitle.textContent = TEXT; }
    else {
      const iv = setInterval(() => {
        i++;
        bootTitle.textContent = TEXT.slice(0, i);
        if (i >= TEXT.length) clearInterval(iv);
      }, 110);
    }
    const dismiss = () => {
      if (bootEl.hidden) return;
      bootEl.hidden = true;
      try { localStorage.setItem(BOOT_KEY, '1'); } catch (e) {}
      sfx('select');
    };
    window.addEventListener('keydown', dismiss, { once: true });
    window.addEventListener('pointerdown', dismiss, { once: true });
  }
  initBoot();

  // ---- Game-style toast banners (max 2, auto-dismiss ~2s, stepped slide) ----
  const toastBox = document.getElementById('toasts');
  function toast(text) {
    if (!toastBox) return;
    while (toastBox.children.length >= 2) toastBox.firstChild.remove();
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    toastBox.appendChild(t);
    setTimeout(() => t.classList.add('out'), 2000);
    setTimeout(() => { if (t.parentNode) t.parentNode.removeChild(t); }, 2400);
  }

  // Fit a world-space box into ~fill of the viewport at a given camera pose.
  // Camera stays at that pose (theta/phi/target); we solve for the orbit.radius
  // that makes the box's projected bounding box span ~fill of the larger screen
  // axis (aspect handled exactly by projecting the corners), and recomputed on
  // resize. Guarantees ≤(1-fill) empty margin on the long axis.
  function fitRadius(theta, phi, targetXYZ, xs, zs, ys, fill, axis) {
    const tgt = new THREE.Vector3(targetXYZ[0], targetXYZ[1], targetXYZ[2]);
    const landscape = window.innerWidth >= window.innerHeight;
    const spanAt = R => {
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const px = Math.sin(theta), pz = Math.cos(theta);
      camera.position.set(tgt.x + R * sp * px, tgt.y + R * cp, tgt.z + R * sp * pz);
      camera.lookAt(tgt);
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
      // The measured axis depends on the shot: 'long' fills the widest screen
      // axis (so overviews don't float in side margins); 'height' fits an
      // object fully by the vertical axis (top-down must show the whole floor).
      if (axis === 'height') return (maxY - minY) / window.innerHeight;
      if (axis === 'width')  return (maxX - minX) / window.innerWidth;
      return landscape ? (maxX - minX) / window.innerWidth : (maxY - minY) / window.innerHeight;
    };
    let lo = 0.2, hi = 60;
    // span decreases as R grows → bisection for span == fill, guaranteeing
    // ≤(1-fill) empty margin on the fitted axis (acceptance: ≤20% on the long).
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (spanAt(mid) > fill) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  function applyFraming() {
    const xsI = [-halfW - 0.4, halfW + 0.4];
    const zsI = [-halfH - 0.4, halfH + 0.4];
    const ysI = [0, 2.45];
    // Iso (1): the whole room — walls + furniture — spans ~80% of the long axis.
    CAM_PRESETS[1].radius = fitRadius(CAM_PRESETS[1].theta, CAM_PRESETS[1].phi, CAM_PRESETS[1].target, xsI, zsI, ysI, 0.80, 'long');
    // Top-down (2): the ENTIRE floor must fit (16x12 floor at near-vertical is
    // depth-inflated by perspective, so height is the binding axis). Fill ~80%
    // keeps the whole floor on screen (radius >= 24, per camera acceptance) with
    // clean side margins.
    CAM_PRESETS[2].radius = fitRadius(CAM_PRESETS[2].theta, CAM_PRESETS[2].phi, CAM_PRESETS[2].target, [-halfW, halfW], [-halfH, halfH], [0, 0.3], 0.80, 'height');
    // If the user is sitting on the default framing, snap the live orbit too.
    if (!followAgent && !camAnim) orbit.radius = CAM_PRESETS[1].radius;
  }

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

  // Blocked cells (furniture). Grid indices [cx, cz], cx in 0..W-1, cz in 0..H-1
  const blocked = new Set();
  // Bumped every time the blocked set changes (add/remove/move/rotate any major
  // item) so cached agent paths are re-run without a reload.
  let navVersion = 0;
  // Cubicle pods are hollow shells: only the wall/perimeter cells block, the
  // interior stays walkable, and the open edge (the entrance) faces the pod's
  // front — +Z for the default S facing — rotating with the model's yaw.
  // Returns the open-edge direction in grid space {dx,dz}, or null for non-pods.
  function podOpenDir(item) {
    if (String(item.type).indexOf('m:Cubicles/') !== 0) return null;
    const f = item.facing === 'N' ? -1 : 1;   // S (default) opens +Z, N opens -Z
    const r = (((item.rot || 0) % 360) + 360) % 360;
    const th = r * Math.PI / 180;
    return { dx: Math.round(f * Math.sin(th)), dz: Math.round(f * Math.cos(th)) };
  }
  function recomputeBlocked(items) {
    blocked.clear();
    navVersion++;
    items.forEach(it => {
      if (!typeBlocks(it.type)) return;       // surface/wall items never block cells
      const { w, h } = itemDims(it.type, it.rot);
      const open = podOpenDir(it);
      for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) {
        const cx = it.cx + dx, cz = it.cz + dz;
        if (cx < 0 || cz < 0 || cx >= GRID_W || cz >= GRID_H) continue;
        if (open) {
          // Pod: block only the wall/perimeter cells (the panels). The interior
          // stays walkable and the open edge is the entrance — both free.
          const onPerimeter = dx === 0 || dx === w - 1 || dz === 0 || dz === h - 1;
          if (!onPerimeter) continue;
          const onOpenEdge = (open.dx === 1 && dx === w - 1) || (open.dx === -1 && dx === 0) ||
                             (open.dz === 1 && dz === h - 1) || (open.dz === -1 && dz === 0);
          if (onOpenEdge) continue;
        }
        blocked.add(cx + ',' + cz);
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

  // ---------- Voxel model catalog (Voxel Foundry — original CC0-1.0 models) ----------
  // Models live under assets/catalog/ and are generated procedurally by the
  // Voxel Foundry pipeline (original works — no copied voxel data). Each one is
  // registered as a furniture type 'm:<id>' so palette, placement, persistence
  // and interactables all work unchanged.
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
  // The furniture art ships in this repo (CC0 Voxel Foundry originals). Probe
  // once at boot: if the art files are ever missing, every model renders as a
  // blocky placeholder sized from its measured footprint.
  let CATALOG_ART_OK = null;
  (function probeCatalogArt() {
    try {
      if (!CATALOG || !CATALOG.models || !CATALOG.models.length) { CATALOG_ART_OK = false; return; }
      const xhr = new XMLHttpRequest();
      xhr.open('GET', CATALOG_BASE + CATALOG.models[0].obj, false);
      xhr.send(null);
      CATALOG_ART_OK = xhr.status >= 200 && xhr.status < 300;
    } catch (e) { CATALOG_ART_OK = false; }
    if (!CATALOG_ART_OK) console.info('[catalog] art missing — rendering placeholders (check assets/catalog/)');
  })();

  // Role-tinted blocks: same silhouette as the model's measured size so the
  // layout still reads (rooms, desks, pods) without the catalog art.
  const PLACEHOLDER_COLORS = {
    chair: 0x7c6a58, lobby: 0x6d5a7a, desk: 0x8a6a45, copy: 0x8f97a3,
    study: 0x7a5f43, cooler: 0x5f7d8a, typewriter: 0x6a6f7d, plant: 0x4f8f63
  };
  const PLACEHOLDER_DEFAULT = 0x8b93a7;
  function buildPlaceholder(entry) {
    const s = (entry && entry.size) || [1, 1, 1];
    const col = PLACEHOLDER_COLORS[(entry && entry.role)] || PLACEHOLDER_DEFAULT;
    const g = new THREE.Group();
    const h = Math.max(0.15, s[1]);
    const bodyMat = new THREE.MeshStandardMaterial({ color: col, roughness: .92, flatShading: true });
    const capMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(col).lerp(new THREE.Color(0xffffff), 0.22), roughness: .9, flatShading: true
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(s[0] * 0.9, h, s[2] * 0.9), bodyMat);
    body.position.y = h / 2;
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(s[0] * 0.94, 0.05, s[2] * 0.94), capMat);
    cap.position.y = h + 0.025;
    cap.castShadow = true;
    g.add(cap);
    g.userData.placeholder = true;
    return g;
  }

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
    // objects.js hook (card C): the real mesh is in the group — screen
    // overlays (PC/TV) can size/attach from its fit scale. Sync (cached) path:
    // this fires before registerInstance(), so objects.js stashes the mesh on
    // the group and attaches at registration.
    const notifyModelReady = (mesh) => {
      if (window.OfficeObjects && window.OfficeObjects.modelReady) window.OfficeObjects.modelReady(item, g, mesh);
    };
    if (MODEL_CACHE[entry.obj]) { const m = MODEL_CACHE[entry.obj].clone(true); g.add(m); notifyModelReady(m); return g; }
    // Placeholder until the real model arrives — and permanently if the art
    // files are missing from assets/catalog/.
    const ph = buildPlaceholder(entry);
    g.add(ph);
    if (CATALOG_ART_OK === false) return g;
    loadModel(entry).then((mesh) => {
      if (!mesh) { CATALOG_ART_OK = false; return; }
      if (!ph.parent) return;
      ph.parent.remove(ph);
      const real = mesh.clone(true);
      real.traverse(o => { o.userData.itemId = item.id; });   // must re-tag: itemId was set on the placeholder only
      tintScreens(real, item.type);                            // subtle emissive so screens read as screens
      g.add(real);
      notifyModelReady(real);
    });
    return g;
  }

  // Aesthetics pass A: give screen models (PC monitors, wall TV) a subtle
  // emissive tint so they read as glowing surfaces instead of grey blocks.
  // Clones each mesh's material so the shared catalog cache is untouched.
  function tintScreens(root, type) {
    if (!/Misc_PC|Misc_TV|Monitor|Screen/i.test(type)) return;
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
  function snapshotState() { return { layout: cloneLayout(), seats: Object.assign({}, seats) }; }
  function pushLayoutHistory(snap) {
    undoStack.push(snap || snapshotState());
    if (undoStack.length > HISTORY_MAX) undoStack.shift();
    redoStack.length = 0;
  }
  function restoreLayout(snap) {
    layout = snap.layout || snap;
    seats = Object.assign({}, (snap.seats || {}));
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

  // ---------- Minimum separation (t_969857e7: standing/roaming crew clipped together) ----------
  // Two guarantees, in order of preference:
  //  (a) goal exclusivity — a cell another agent holds (stands/sits on now) or
  //      walks toward as its final goal is not offered as a seat/stand target
  //      (seatCellFor) and not used as a spawn cell (nearestFreeUnclaimed);
  //  (b) a per-frame hard separation pass (separateAgents, main loop) that
  //      pushes any two agents closer than MIN_SEP apart along the ground
  //      plane, so intersecting paths or late retargets can never end in a
  //      visual clip. Seated agents are anchored to their chair and never
  //      pushed; a push that would land an agent in a blocked cell (or off
  //      the grid) is skipped for that agent.
  const MIN_SEP = 0.8;   // world units between agent centres (torso+arms ~0.9 wide)

  // True when another agent holds (cx,cz): its current cell, or its final
  // walk goal while walking. `exclude` skips one agent (its own cell).
  function cellClaimed(cx, cz, exclude) {
    for (const a of agents) {
      if (a === exclude) continue;
      if (a.cx === cx && a.cz === cz) return true;
      if (a.state === 'walking' && a.walkGoal &&
          a.walkGoal.cx === cx && a.walkGoal.cz === cz) return true;
    }
    return false;
  }

  // Nearest non-blocked AND unclaimed cell to (cx,cz) by Chebyshev distance,
  // scanning the whole grid (same contract as nearestFree: never null unless
  // the entire grid is blocked). Spawn placement so two agents never start on
  // the same cell when their nominal cells collide or are blocked.
  function nearestFreeUnclaimed(cx, cz) {
    let best = null, bd = Infinity;
    for (let z = 0; z < GRID_H; z++) {
      for (let x = 0; x < GRID_W; x++) {
        if (isBlocked(x, z) || cellClaimed(x, z, null)) continue;
        const d = Math.max(Math.abs(x - cx), Math.abs(z - cz));
        if (d < bd) { bd = d; best = { cx: x, cz: z }; }
      }
    }
    return best;
  }

  // Hard separation pass — called from loop() right after updateAgent for
  // every agent. Pairwise: any pair closer than MIN_SEP is pushed apart by
  // half the deficit each, symmetrically, until the constraint holds.
  // Multiple passes: in a cluster, resolving pair (i,j) can re-violate pair
  // (i,k), so repeat until a clean pass (or the cap) — O(n^2 * passes), tiny
  // for a roster of this size.
  const SEP_PASSES = 8;
  function separateAgents() {
    for (let pass = 0; pass < SEP_PASSES; pass++) {
      let any = false;
      for (let i = 0; i < agents.length; i++) {
        for (let j = i + 1; j < agents.length; j++) {
          const a = agents[i], b = agents[j];
          if (a.state === 'seated' || b.state === 'seated') continue;
          const pa = a.mesh.position, pb = b.mesh.position;
          let dx = pb.x - pa.x, dz = pb.z - pa.z;
          let d = Math.hypot(dx, dz);
          if (d >= MIN_SEP) continue;
          any = true;
          if (d < 1e-4) { dx = 1; dz = 0; d = 1; }   // perfectly stacked: pick an axis
          const push = (MIN_SEP - d) / 2;
          const movedA = nudgeAgent(a, -(dx / d) * push, -(dz / d) * push);
          const movedB = nudgeAgent(b, (dx / d) * push, (dz / d) * push);
          // One side pinned by furniture? The free side compensates with the
          // full deficit so the pair still ends the frame at >= MIN_SEP.
          if (!movedA) nudgeAgent(b, (dx / d) * (MIN_SEP - d), (dz / d) * (MIN_SEP - d));
          if (!movedB) nudgeAgent(a, -(dx / d) * (MIN_SEP - d), -(dz / d) * (MIN_SEP - d));
        }
      }
      if (!any) break;   // clean pass — constraint satisfied
    }
  }
  // Move one agent by (dx,dz) on the ground plane unless that lands it in a
  // blocked cell / off the grid. Keeps the cell bookkeeping (cx,cz) in sync so
  // pathfinding starts and block checks stay truthful after a nudge.
  // Returns true when the agent actually moved.
  function nudgeAgent(a, dx, dz) {
    const nx = a.mesh.position.x + dx, nz = a.mesh.position.z + dz;
    const cx = Math.floor(nx + halfW), cz = Math.floor(nz + halfH);
    if (isBlocked(cx, cz)) return false;
    a.mesh.position.x = nx;
    a.mesh.position.z = nz;
    if (cx !== a.cx || cz !== a.cz) { a.cx = cx; a.cz = cz; }
    return true;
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
  crewReady.then(() => { if (selectedAgent) refreshMenu(); });  // refresh open menu when the catalog lands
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

  function applyCrewModel(agent, model, name) {
    if (!model || !model.scene) return false;
    const g = agent.mesh;
    // Crew swap: drop a previously applied crew instance first. It is a Group
    // (cloned scene), so the isMesh sweep below would NOT catch it — without
    // this, swapping models would stack two characters.
    if (agent.crewInst) {
      if (agent.crewInst.parentNode === g) g.remove(agent.crewInst);
      agent.crewInst = null;
    }
    // Drop the primitive body parts but keep the carried-paper group.
    for (let i = g.children.length - 1; i >= 0; i--) {
      const c = g.children[i];
      if (c.isMesh) g.remove(c);
    }
    const inst = model.scene.clone(true);
    agent.crewInst = inst;
    // Model is authored at ~1.8 m with feet at the origin, facing +Z — the same
    // convention the walk code uses (rotation.y = atan2(dx, dz)).
    const h = model.height || 1.8;
    inst.scale.setScalar(1.8 / h);
    inst.position.y = 0;
    g.add(inst);
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; o.userData.agentRef = true; } });
    agent.crew = true;
    agent.crewModel = model;
    agent.crewModelName = name || null;
    agent.mixer = new THREE.AnimationMixer(inst);
    agent.actions = {};
    model.clips.forEach(clip => {
      const act = agent.mixer.clipAction(clip);
      act.loop = THREE.LoopRepeat;
      act.clampWhenFinished = false;
      agent.actions[clip.name] = act;
    });
    agent.crewAction = null;
    return true;
  }

  function crewActionFor(agent) {
    if (agent.state === 'walking') return 'walk';
    // Only sit where there is something to sit ON: an assigned chair (seated)
    // or the lounge sofa. An agent standing at a desk keeps the standing idle
    // pose — playing a sit clip in open floor looked like sitting on air.
    if (agent.state === 'seated') {
      return doingFor(agent.def.name).length ? 'sit_type' : 'sit';
    }
    if (agent.state === 'interacting' && agent.intent && agent.intent.id === 'lobby') {
      return 'sit';
    }
    return 'idle';
  }

  function updateCrewAnim(agent, dt) {
    if (!agent.mixer) return;
    agent.mixer.update(dt);
    const want = crewActionFor(agent);
    if (agent.crewAction === want) return;
    const next = agent.actions[want] || agent.actions.idle;
    if (!next) return;
    const prev = agent.crewAction ? agent.actions[agent.crewAction] : null;
    next.reset();
    next.setEffectiveWeight(1);
    next.setEffectiveTimeScale(1);
    next.fadeIn(0.22).play();
    if (prev && prev !== next) prev.fadeOut(0.22);
    agent.crewAction = want;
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
      a.label.position.set(p.x, p.y + 1.92, p.z);   // base (unlifted) anchor
      const d = camera.position.distanceTo(a.label.position);
      a._labelDist = d;
      // selected agent: bright ring + slow pulse so it stays highlighted
      const sel = a === selectedAgent;
      a.ring.material.opacity = sel ? (0.75 + 0.25 * Math.abs(Math.sin(a.bobPhase))) : 0.9;
      a.ring.scale.setScalar(sel ? 1.4 : 1);
    });
  }

  // Bubble DOM elements
  function makeBubble() {
    const div = document.createElement('div');
    div.className = 'bubble';
    const span = document.createElement('span');
    span.className = 'bub-text';
    div.appendChild(span);
    div.style.opacity = '0';
    // Park off-screen until relayout places it: setBubble flips opacity to 1
    // immediately, and a fresh div without left/top would otherwise flash at
    // its static flow position (top-left corner) for a frame — reading as a
    // bubble "floating in space".
    div.style.left = '-9999px';
    div.style.top = '0px';
    document.body.appendChild(div);
    return div;
  }

  // Bubble display text: clamp by kind so a bubble never becomes a wall of
  // text. Tool = just the tool name; thought = short (2 lines); everything
  // else = 3 lines. Long unbroken tokens (pasteable paths) are truncated
  // mid-word so they collapse instead of blowing the bubble out.
  const BUBBLE_LIMIT = { tool: 26, thought: 68, chat: 92, thinking: 92, message: 92 };
  function clampBubbleText(text, kind) {
    let s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (kind === 'tool') {
      const name = s.replace(/^[▸→>:•\-\s]+/, '');
      return '▸ ' + (name || 'tool');
    }
    const limit = BUBBLE_LIMIT[kind] || BUBBLE_LIMIT.message;
    if (s.length <= limit) return s;
    // Break an over-long unbroken token (a pasted path) mid-word.
    s = s.replace(/(\S{40})(?=\S)/g, '$1 ');
    if (s.length <= limit) return s;
    let cut = limit;
    if (/\s/.test(s)) cut = s.lastIndexOf(' ', limit);
    if (cut < Math.floor(limit * 0.5)) cut = limit;
    return s.slice(0, cut).replace(/[\s,;.:!?…\-–—]+$/, '') + '…';
  }

  // Retro-safe bubble styling (CSS variables only — this file is the deploy
  // unit, so the clamp rules ship with app.js, not just index.html).
  (function injectBubbleCSS() {
    if (document.getElementById('office-bubble-css')) return;
    const st = document.createElement('style');
    st.id = 'office-bubble-css';
    st.textContent =
      '.bubble { max-width: 220px; max-height: 15vh; overflow: hidden; word-break: break-all; overflow-wrap: anywhere; }' +
      '.bubble .bub-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }' +
      '.bubble.thought .bub-text { -webkit-line-clamp: 2; }' +
      '.bubble.tool { max-width: 140px; font-style: italic; opacity: .85; }' +
      '.bubble.tool .bub-text { -webkit-line-clamp: 1; }';
    document.head.appendChild(st);
  })();


  const agents = [];
  // Build ONE agent (mesh + name label + role ring + task paper) at the nearest
  // free cell to its nominal start. Used at init AND by syncAgentsToRoster()
  // for live roster updates — spawning lives here, nowhere in the init block.
  function spawnAgent(def, i) {
    const mesh = makeAgentMesh(def);
    // Agents must never spawn inside furniture: pick the nearest free cell to
    // the nominal start so an idle agent is never in a blocked cell. Cells
    // another agent already holds are skipped too (t_969857e7) so two spawns
    // never stack on the same spot when nominal cells collide or are blocked.
    const nominal = { cx: 6 + i * 3, cz: 8 };   // z=8 is the east-west aisle
    const startCell = nearestFreeUnclaimed(nominal.cx, nominal.cz) ||
                        nearestFree(nominal.cx, nominal.cz) || nominal;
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
      toolInst: null,       // Objects D: { id, tool, label, moved } office-object instance held by a tool call
    };
    mesh.userData.agentIndex = i;
    return agent;
  }
  agentDefs.forEach((def, i) => agents.push(spawnAgent(def, i)));

  // ---------- Live roster sync (bridge.roster) ----------
  // Agents are built once from the initial roster; when the source adapter
  // delivers a CHANGED roster (late-arriving /api/profiles data, profile
  // add/remove), this diffs and spawns/despawns agents without a reload.
  function despawnAgent(a) {
    // remove DOM bubbles (the per-frame updater no longer sees this agent)
    (a.bubbles || []).forEach(b => { if (b.div && b.div.parentNode) b.div.parentNode.remove(); });
    a.bubbles = [];
    // Objects D: free any office-object instance this agent holds (an agent
    // that dies/respawns mid-route must not leave the instance claimed).
    if (a.toolInst) releaseToolClaim(a, true);
    if (selectedAgent === a) selectedAgent = null;
    if (followAgent === a) followAgent = null;
    if (handoffAnim && (handoffAnim.fromAgent === a || handoffAnim.toAgent === a)) {
      handoffAnim = null;
      handoffPaper.visible = false;
    }
    if (a.mesh.parent) a.mesh.parent.remove(a.mesh);
    if (a.label.parent) a.label.parent.remove(a.label);
    if (a.ring.parent) a.ring.parent.remove(a.ring);
    // remove shadow clones keyed by name (they copy userData.agentIndex)
    const list = shadows[a.def.name];
    if (list) {
      list.forEach(s => { if (s.mesh && s.mesh.parent) s.mesh.parent.remove(s.mesh); });
      delete shadows[a.def.name];
    }
  }
  // Safety net: no agent may stand inside furniture after a (re)spawn.
  function popBlockedAgents() {
    agents.forEach(a => {
      if (!isBlocked(a.cx, a.cz)) return;
      const nf = nearestFree(a.cx, a.cz);
      if (!nf) return;
      const w = cellToWorld(nf.cx, nf.cz);
      a.cx = nf.cx; a.cz = nf.cz;
      a.mesh.position.set(w.x, a.mesh.position.y, w.z);
    });
  }
  function syncAgentsToRoster(defs) {
    const next = (defs || []).filter(d => d && d.name);
    if (!next.length) return; // empty roster = honest empty state, never a wipe
    const have = new Set(agents.map(a => a.def.name));
    let changed = false;
    for (let i = agents.length - 1; i >= 0; i--) {
      if (!next.some(d => d.name === agents[i].def.name)) {
        despawnAgent(agents[i]);
        agents.splice(i, 1);
        changed = true;
      }
    }
    next.forEach(d => {
      if (have.has(d.name)) return;
      agents.push(spawnAgent(d, agents.length));
      changed = true;
    });
    if (!changed) return;
    // re-index picking (userData.agentIndex) + seat indices after the diff
    agents.forEach((a, i) => { a.mesh.userData.agentIndex = i; a.seatIndex = i; });
    agentDefs = agents.map(a => a.def);
    SYSOP_NAME = sysopNameFor(agentDefs);
    popBlockedAgents();
    buildRoster();            // rebuild the DOM roster strip
    buildAgentEmptyRoster();  // keep the empty-state roster helper in sync
    updateTaskPapers();       // re-bind task papers to the new agent set
  }

  // ---------- Seats (assign a chair/workstation to an agent) ----------
  // Independent store, separate from the layout JSON:
  //   localStorage['hermes-office-seats-v1'] = { "<itemId>": "<agentKey>" }
  // agentKey is the ROLE_COLORS palette key (coder/researcher/sysop/writer/
  // default) so the mapping matches the roster dots. Each item id holds at
  // most one agent; each agent holds at most one chair.
  const SEATS_KEY = 'hermes-office-seats-v1';
  let seats = {};
  function isSeatableItem(item) {
    if (!item) return false;
    const t = FURNITURE_TYPES[item.type];
    if (t && t.role === 'chair') return true;
    return String(item.type).indexOf('m:Cubicles/') === 0;   // pods are workstations
  }
  function loadSeats() {
    seats = {};
    try {
      const raw = localStorage.getItem(SEATS_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return;
      Object.keys(obj).forEach(id => {
        const key = String(obj[id]);
        if (!ROLE_COLORS[key]) return;                 // unknown agent key
        if (!layout.some(i => i.id === Number(id))) return;  // item gone
        seats[id] = key;
      });
    } catch (e) { seats = {}; }
  }
  function saveSeats() {
    try { localStorage.setItem(SEATS_KEY, JSON.stringify(seats)); } catch (e) { /* storage unavailable — non-fatal */ }
  }
  function seatKeyOf(itemId) { return seats[String(itemId)] || null; }
  function seatItemForAgent(agent) {
    const key = roleKey(agent.def);
    for (const id in seats) if (seats[id] === key) return itemById(Number(id));
    return null;
  }
  function resolveAgentKey(input) {
    const s = String(input == null ? '' : input);
    if (ROLE_COLORS[s]) return s;                       // already a palette key
    const a = agents.find(x => x.def.name === s);
    return a ? roleKey(a.def) : null;
  }
  // Assign `agent` (role key or display name) to the seat at `itemId`.
  // A taken chair moves: the previous holder loses it; the agent's previous
  // chair (if any) is released too. Returns true on success.
  function assignSeat(itemId, agentKey) {
    const key = resolveAgentKey(agentKey);
    const item = itemById(Number(itemId));
    if (!key || !item || !isSeatableItem(item)) { sfx('error'); return false; }
    // release the agent's previous chair (one seat per agent)
    for (const id in seats) if (seats[id] === key && Number(id) !== Number(itemId)) delete seats[id];
    seats[String(itemId)] = key;
    saveSeats();
    syncSeatMarkers();
    // the assigned agent heads to its seat now (from any state)
    const holder = agents.find(a => roleKey(a.def) === key);
    if (holder) goToSeat(holder);
    renderItemInspector();
    refreshMenu();
    sfx('seat');
    toast('SEAT ASSIGNED: ' + key.toUpperCase());
    return true;
  }
  function releaseSeat(itemId) {
    const id = String(itemId);
    if (!(id in seats)) { sfx('error'); return false; }
    delete seats[id];
    saveSeats();
    syncSeatMarkers();
    renderItemInspector();
    refreshMenu();
    sfx('delete');
    toast('SEAT RELEASED');
    return true;
  }
  // Release a seat when the chair is deleted; restoreLayout (undo) restores
  // the snapshot's seats store, and the marker sync follows the store.
  // ---- Agent-coloured seat markers (disc + ring at the chair's base) ----
  const seatMarkerGroups = new Map();   // itemId -> THREE.Group
  function makeSeatMarker(color) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.52, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false })
    );
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(0.42, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.045;
    disc.rotation.x = -Math.PI / 2; disc.position.y = 0.043;
    ring.renderOrder = 5; disc.renderOrder = 5;
    g.add(ring); g.add(disc);
    scene.add(g);
    return g;
  }
  // Rebuild/refresh markers to match the current seats store. Marker group is
  // placed at the item's world footprint centre (same spot as the selection
  // ring), at a small height above the floor.
  function syncSeatMarkers() {
    const seen = new Set();
    for (const id in seats) {
      const item = itemById(Number(id));
      if (!item || !isSeatableItem(item)) continue;
      seen.add(String(item.id));
      let g = seatMarkerGroups.get(String(item.id));
      const color = ROLE_COLORS[seats[id]] || ROLE_COLORS.default;
      if (!g) { g = makeSeatMarker(color); seatMarkerGroups.set(String(item.id), g); }
      const c = footprintCenter(item);
      g.position.set(c.x, 0, c.z);
      g.children.forEach(ch => { if (ch.material) ch.material.color.setHex(color); });
    }
    for (const [id, g] of seatMarkerGroups) {
      if (seen.has(id)) continue;
      scene.remove(g);
      seatMarkerGroups.delete(id);
    }
  }
  // Restore persisted seat assignments (item ids must still exist in the
  // layout) and draw their markers; holders return to their chairs via the
  // normal idle intent (seatGoalFor) on the next startWalk.
  loadSeats();
  syncSeatMarkers();
  // Startup kick: a restored seat holder heads to the chair immediately
  // instead of waiting for its next idle timer.
  agents.forEach(a => { if (seatItemForAgent(a)) goToSeat(a); });
 
  function setBubble(agent, text, kind, seconds, live) {
    if (!agent.bubbles) agent.bubbles = [];
    // Dedupe: an identical consecutive message on the most recent live bubble
    // just extends its lifetime — no second bubble, no stutter.
    const lastB = agent.bubbles[agent.bubbles.length - 1];
    if (lastB && lastB.timer > 0 && lastB.text === text && lastB.kind === kind) {
      // Same text already on screen: ignore. Extending the timer here let a
      // repeated poll/status emit hold a bubble open indefinitely.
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
    rec.live = !!live;
    rec.timer = seconds;
    rec.display = clampBubbleText(text, kind);
    rec.div.title = text;                       // full text in the tooltip
    rec.div.querySelector('.bub-text').textContent = rec.display;
    rec.div.className = 'bubble' +
      (kind === 'thinking' ? ' thinking' : '') +
      (kind === 'thought' ? ' thought' : '') +
      (kind === 'tool' ? ' tool' : '');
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
  // An agent carries a paper when it owns a task in the 'running' status
  // (fall back to 'ready' when it has no running task). Used for both the 3D
  // papers and the multi-task shadows.
  function carryingFor(name) {
    return kanbanTasks.filter(t => t.who === name && (t.col === 'running' || t.col === 'ready'));
  }
  function doingFor(name) { return carryingFor(name); }
  function interactableById(id) { for (let i = 0; i < interactables.length; i++) if (interactables[i].id === id) return interactables[i]; return null; }
  // Seat/stand cell for `it`: first free cell adjacent to the item's footprint,
  // starting at `index` and wrapping. Cells another agent holds or walks toward
  // are skipped (goal exclusivity, t_969857e7); `agent` excludes the caller's
  // own cell so an agent returning to its spot is not repelled from it. When
  // every candidate is claimed, the first free cell is returned anyway — the
  // per-frame separation pass keeps the physical overlap from happening.
  function seatCellFor(it, index, agent) {
    if (!it || !it.cells.length) return null;
    const start = (index || 0) % it.cells.length;
    let fallback = null;
    for (let k = 0; k < it.cells.length; k++) {
      const cell = it.cells[(start + k) % it.cells.length];
      const adj = adjacentCells(cell[0], cell[1]).filter(c => !isBlocked(c.cx, c.cz));
      if (!adj.length) continue;
      const unclaimed = adj.find(c => !cellClaimed(c.cx, c.cz, agent));
      if (unclaimed) return unclaimed;
      if (!fallback) fallback = adj[0];
    }
    return fallback;
  }
  // True when (cx,cz) is orthogonally adjacent to any cell in `cells`.
  function isAdjacentCell(cx, cz, cells) {
    for (let i = 0; i < cells.length; i++) {
      const [tx, tz] = cells[i];
      if (Math.abs(cx - tx) + Math.abs(cz - tz) === 1) return true;
    }
    return false;
  }
  // A seat-holding idle agent's destination: a free cell adjacent to its
  // assigned chair, pathfound from its current cell. Returns a goal cell or
  // null when the chair is unreachable (logs once, keeps normal behaviour).
  function seatGoalFor(agent) {
    const item = seatItemForAgent(agent);
    if (!item || !isSeatableItem(item)) return null;
    const cells = [];
    const { w, h } = rotSize(item);
    for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) cells.push([item.cx + dx, item.cz + dz]);
    const path = findPathToTarget({ cx: agent.cx, cz: agent.cz }, { cells });
    if (!path || !path.length) {
      if (!agent.seatUnreachableLogged) {
        agent.seatUnreachableLogged = true;
        console.warn('[seat] ' + agent.def.name + ': assigned chair (item ' + item.id + ') unreachable — keeping normal behaviour');
      }
      return null;
    }
    const last = path[path.length - 1];
    // A degenerate fallback path can end on the start cell when the target is
    // sealed off — only accept it if it is genuinely adjacent to the chair.
    if (!isAdjacentCell(last.cx, last.cz, cells)) {
      if (!agent.seatUnreachableLogged) {
        agent.seatUnreachableLogged = true;
        console.warn('[seat] ' + agent.def.name + ': assigned chair (item ' + item.id + ') unreachable — keeping normal behaviour');
      }
      return null;
    }
    return { kind: 'seat', itemId: item.id, cx: last.cx, cz: last.cz, label: 'chair' };
  }
  // Send the agent to its assigned seat now: walk to the adjacent cell, then
  // arriveAtGoal('seat') turns it to the chair's rotation and enters 'seated'.
  function goToSeat(agent) {
    const item = seatItemForAgent(agent);
    if (!item || !isSeatableItem(item)) return;
    const cells = [];
    const { w, h } = rotSize(item);
    for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) cells.push([item.cx + dx, item.cz + dz]);
    const path = findPathToTarget({ cx: agent.cx, cz: agent.cz }, { cells });
    if (!path || !path.length) {
      if (!agent.seatUnreachableLogged) {
        agent.seatUnreachableLogged = true;
        console.warn('[seat] ' + agent.def.name + ': assigned chair (item ' + item.id + ') unreachable — keeping normal behaviour');
      }
      return;   // keep normal behaviour
    }
    const last = path[path.length - 1];
    if (!isAdjacentCell(last.cx, last.cz, cells)) {
      // fallback collapsed onto the start cell while the chair is sealed off
      if (!agent.seatUnreachableLogged) {
        agent.seatUnreachableLogged = true;
        console.warn('[seat] ' + agent.def.name + ': assigned chair (item ' + item.id + ') unreachable — keeping normal behaviour');
      }
      return;
    }
    if (path.length < 2) {   // already adjacent — sit immediately
      arriveAtGoal(agent, { kind: 'seat', itemId: item.id, cx: agent.cx, cz: agent.cz, label: 'chair' });
      return;
    }
    agent.path = path; agent.pathIndex = 1;
    agent.walkGoal = { cx: last.cx, cz: last.cz, id: 'seat:' + item.id, label: 'chair', kind: 'seat', itemId: item.id };
    agent.navVersion = navVersion;
    agent.state = 'walking';
    agent.intent = { kind: 'seat', itemId: item.id, cx: last.cx, cz: last.cz, label: 'chair' };
    agent.interactTarget = { id: 'seat:' + item.id, label: 'chair' };
  }

  // ---------- Objects E pilot: door visits ----------
  // Idle agents occasionally break the seat/sofa loop and visit a door: walk
  // to a cell adjacent to it, the door swings open (interacting), the agent
  // pauses briefly, then leaves — the door closes ~2s after departure. One
  // visitor per door (nearestFreeInstance only returns idle doors) and a
  // per-agent cooldown keep visits occasional, not spammy. The door has NO
  // tool binding (pilot scope): visits are purely goal-driven.
  const DOOR_VISIT_CHANCE = 0.25;
  const doorVisitOf = new Map();   // door instance id -> agent name holding it open
  const doorClosers = [];          // [{id, t, visitor}] pending "close ~2s after departure"

  function doorGoalFor(agent) {
    if (!window.OfficeObjects || !window.OfficeObjects.nearestFreeInstance) return null;
    const id = window.OfficeObjects.nearestFreeInstance('door', { cx: agent.cx, cz: agent.cz });
    if (id == null) return null;
    const item = itemById(Number(id));
    if (!item) return null;
    const path = findPathToTarget({ cx: agent.cx, cz: agent.cz }, item);
    if (!path || !path.length) return null;
    const last = path[path.length - 1];
    // degenerate fallback ending on the start cell only counts if adjacent
    if (path.length < 2 && !cellTouchingItem(last.cx, last.cz, item)) return null;
    return { kind: 'door', id, cx: last.cx, cz: last.cz, label: 'door' };
  }

  // Schedule the post-visit close. One pending closer per door; the close is
  // skipped unless the door is still open ('active') with no new visitor —
  // a reopened door ('interacting') gets its own close on that visitor's exit.
  function scheduleDoorClose(id, visitor) {
    if (id == null) return;
    for (let i = 0; i < doorClosers.length; i++) if (doorClosers[i].id === id) return;
    doorClosers.push({ id, t: 2.0, visitor: visitor || null });
  }

  function updateDoorClosers(dt) {
    for (let i = doorClosers.length - 1; i >= 0; i--) {
      const c = doorClosers[i];
      c.t -= dt;
      if (c.t > 0) continue;
      doorClosers.splice(i, 1);
      if (!window.OfficeObjects) continue;
      if (window.OfficeObjects.stateOf(c.id) !== 'active') continue;  // already closed/reopened
      window.OfficeObjects.setState(c.id, 'idle');   // door_close anim
      if (doorVisitOf.get(c.id) === c.visitor) doorVisitOf.delete(c.id);
    }
  }

  function intentFor(agent) {
    const tasks = doingFor(agent.def.name);
    if (!tasks.length) {
      // an assigned seat is the idle destination (takes priority over the sofa)
      const seatGoal = seatGoalFor(agent);
      if (seatGoal) return seatGoal;
      // Objects E pilot: occasionally break the idle loop with a door visit
      if (!(agent.doorCooldown > 0) && Math.random() < DOOR_VISIT_CHANCE) {
        const doorGoal = doorGoalFor(agent);
        if (doorGoal) {
          agent.doorCooldown = 25 + Math.random() * 25;   // no instant re-visits
          return doorGoal;
        }
      }
      const sofa = interactableById('lobby');
      const cell = seatCellFor(sofa, agent.seatIndex, agent);
      return cell ? { kind: 'rest', cx: cell.cx, cz: cell.cz, id: 'lobby', label: 'lobby sofa' } : null;
    }
    const writing = tasks.some(t => WRITING_RE.test(String(t.title || '')));
    const it = interactableById(writing ? 'typewriter' : 'desk') || interactableById('desk');
    if (!it) return null;
    const cell = seatCellFor(it, agent.seatIndex, agent);
    return cell ? { kind: 'work', cx: cell.cx, cz: cell.cz, id: it.id, label: it.label, task: tasks[0] } : null;
  }

  function arriveAtGoal(agent, goal) {
    goal = goal || { kind: 'rest', id: 'idle', label: 'idle' };
    agent.intent = goal;
    agent.interactTarget = { id: goal.id, label: goal.label };
    if (goal.kind === 'seat') {
      // Sit at the assigned chair: face the chair's rotation (toward the desk),
      // ground the mesh, and hold the seated state until the seat is taken
      // away or the agent is sent walking to a task. If the chair vanished
      // mid-walk (deleted), don't sit — resume normal roaming.
      const item = goal.itemId != null ? itemById(goal.itemId) : null;
      if (!item || !isSeatableItem(item) || !seatItemForAgent(agent)) {
        agent.state = 'idle';
        agent.stateTimer = 0.4 + Math.random();
        agent.interactTarget = null;
        agent.intent = null;
        agent.task = '—';
        return;
      }
      agent.state = 'seated';
      agent.stateTimer = 0;              // held indefinitely (see updateAgent)
      agent.task = 'seated';
      const rot = ((item.rot || 0) % 360) * Math.PI / 180;
      agent.mesh.rotation.y = rot;
      agent.mesh.position.y = 0;
      setBubble(agent, '💺 seated', 'chat', 2.4);
      return;
    }
    if (goal.kind === 'door') {
      // Objects E pilot: pause at the door while it swings open. The close is
      // scheduled from updateAgent the moment the agent leaves this state.
      agent.state = 'interacting';
      agent.stateTimer = 1.6 + Math.random() * 1.8;
      agent.task = 'at the door';
      agent.doorInst = goal.id != null ? goal.id : null;
      if (goal.id != null && window.OfficeObjects && window.OfficeObjects.stateOf(goal.id) != null) {
        window.OfficeObjects.setState(goal.id, 'interacting');   // door_open
        doorVisitOf.set(goal.id, agent.def.name);
      }
      setBubble(agent, '🚪 door', 'chat', 2.2);
      return;
    }
    if (goal.kind === 'tool') {
      // Objects D: arrived at a bound office object (computer, …). The claim
      // was taken at tool.start; drive the instance state machine now
      // (interacting → auto active after the config duration = tool running).
      agent.state = 'interacting';
      agent.stateTimer = 30 + Math.random() * 30;   // held until tool.end; expiry is the safety net
      agent.task = goal.label || 'using tool';
      if (window.OfficeObjects && goal.id != null && window.OfficeObjects.stateOf(goal.id) != null) {
        window.OfficeObjects.setState(goal.id, 'interacting');
      }
      setBubble(agent, '▸ ' + (goal.label || 'tool'), 'tool', 3);
      return;
    }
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

  // Seat walks run ~2.4x normal speed so an assignment reads as responsive;
  // normal roaming keeps the base speed. Still animated along the A* path.
  const SEAT_WALK_MUL = 2.4;

  function updateAgent(agent, dt) {
    // Show what an agent is actually working on as a normal transient bubble:
    // emitted once per new work item and left to expire like any chat bubble.
    agent._workT = (agent._workT || 0) + dt;
    if (agent._workT > 1) {
      agent._workT = 0;
      const w = agentWork(agent);
      const key = w ? (w.kind + '|' + w.label) : '';
      const now = Date.now();
      if (!key) {
        agent._workKey = '';
      } else if (w.kind === 'task' && (key !== agent._workKey || now - (agent._workAt || 0) > 45000)) {
        // Only kanban tasks get the \u2699 bubble: live session output already
        // shows up as its own chat bubble, and duplicating it read as noise.
        // New work item, or the same one still running: re-announce it every
        // ~45 s so it reads like a chat bubble rather than a permanent label.
        agent._workKey = key;
        agent._workAt = now;
        setBubble(agent, (w.kind === 'task' ? '\u2699 ' : '\u26a1 ') + w.label, 'thinking', 5);
      }
    }
    agent.stateTimer -= dt;
    // Objects E: door visit departure — whenever the agent leaves the door
    // pause (hold expiry, tool route, task call…), the door it opened closes
    // ~2s later. Also tick the per-agent door-visit cooldown.
    if (agent.doorInst != null && agent.state !== 'interacting') {
      scheduleDoorClose(agent.doorInst, agent.def.name);
      agent.doorInst = null;
    }
    if (agent.doorCooldown > 0) agent.doorCooldown -= dt;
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
    updateCrewAnim(agent, dt);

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
        const step = agent.speed * (agent.intent && agent.intent.kind === 'seat' ? SEAT_WALK_MUL : 1) * dt;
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
        // bob while walking (procedural stand-in only; the crew walk clip
        // already animates the body)
        if (!agent.crew) agent.mesh.position.y = Math.abs(Math.sin(agent.bobPhase)) * 0.08;
        break;
      }
      case 'interacting':
        if (agent.stateTimer <= 0) {
          // Objects D: safety net — if a tool call never got its tool.end,
          // release the instance (claim + idle) when the hold expires.
          if (agent.toolInst) releaseToolClaim(agent, true);
          agent.state = 'idle';
          agent.stateTimer = 0.8 + Math.random() * 1.5;
          agent.interactTarget = null;
          agent.intent = null;
          agent.task = '—';
        }
        break;
      case 'seated':
        // Hold the seat. Stand up and roam when the seat mapping is gone
        // (reassigned to another agent, released, or the chair deleted).
        // Walking to a task overrides this state elsewhere (startWalk sets
        // 'walking'), so a task call sends the agent off the chair; when the
        // task ends and the agent is idle again, intentFor returns it here.
        if (!seatItemForAgent(agent)) {
          agent.state = 'idle';
          agent.stateTimer = 0.4 + Math.random();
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
    // In live mode the fake chit-chat lines are disabled — the office shows
    // only the real session feed (thoughts + messages) above the agents.
    if (window.source && window.source.getMode && window.source.getMode() === 'real') return;
    ambientTimer -= dt;
    if (ambientTimer <= 0) {
      ambientTimer = 5 + Math.random() * 7;
      if (agents.length >= 2) {
        const a = agents[Math.floor(Math.random() * agents.length)];
        setBubble(a, CHAT_LINES[Math.floor(Math.random() * CHAT_LINES.length)], 'chat', 2.4);
      }
    }
  }

  // ---------- Camera controls (damped orbit + pan + zoom-to-cursor) ----------
  // The camera orbits a floor-locked target in spherical coords. Inputs write
  // into a residual "damp" accumulator (OrbitControls-style): each frame part
  // of the unspent motion is applied to the camera and the rest decays, so
  // drags feel smooth and glide a beat after release.
  let draggable = false;         // pointer is down on the canvas
  let dragMode = null;           // 'rotate' | 'pan'
  let lastX = 0, lastY = 0;
  const DAMP = 0.08;             // damping factor (surplus applied per frame)
  const damp = { theta: 0, phi: 0, tx: 0, tz: 0 };
  const MIN_POLAR = 0.15 * Math.PI, MAX_POLAR = 0.495 * Math.PI;
  const MIN_DIST = 4, MAX_DIST = 45;
  // Pan clamp: the target may roam the floor plane (GRID_W x GRID_H world,
  // i.e. ±halfW / ±halfH) plus a small margin past the walls — never further.
  const PAN_M = 1.0;
  const panMinX = -halfW - PAN_M, panMaxX = halfW + PAN_M;
  const panMinZ = -halfH - PAN_M, panMaxZ = halfH + PAN_M;
  function clampTarget(t) {
    t.x = Math.max(panMinX, Math.min(panMaxX, t.x));
    t.z = Math.max(panMinZ, Math.min(panMaxZ, t.z));
  }

  // Camera presets + smooth tween + optional agent follow.
  // 1 Iso (default framing), 2 Top-down, 3 Eye-level, 4 North wall.
  let followAgent = null;
  let currentPreset = 1;         // last preset applied
  let camFocused = false;        // Escape should restore the pre-focus preset
  let prevPreset = 1;
  const CAM_PRESETS = {
    1: { theta: Math.PI / 4, phi: 0.95, radius: 21, target: [0, 0.8, 0] },
    // 2 Top-down: real plan view. theta PI/4 (rotated diamond fills the frame;
    // theta 0 would shrink the fitted radius below the >= 24 acceptance).
    // phi is *steep on purpose* — it sits below the user-facing drag clamp
    // (MIN_POLAR) so the camera lands near-vertical, but applyDamping still
    // clamps any subsequent user drag, so nobody can push it under the floor.
    // radius is re-fit by applyFraming on boot/resize.
    2: { theta: Math.PI / 4, phi: 0.06, radius: 26, target: [0, 0.2, 0] },
    // Eye-level inside the enclosed room (was outside the open SE corner).
    3: { theta: -Math.PI / 4, phi: 1.45, radius: 7, target: [0, 1.0, 0] },
    4: { theta: Math.PI,     phi: 0.90, radius: 14, target: [0, 0.8, 0] },
  };
  let camAnim = null;            // { from, to, t, dur }
  const TAU = Math.PI * 2;
  function shortestAngle(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
  function cloneOrbit() { return { theta: orbit.theta, phi: orbit.phi, radius: orbit.radius, target: orbit.target.clone() }; }
  function tweenTo(preset, dur) {
    const from = cloneOrbit();
    const toT = new THREE.Vector3(preset.target[0], preset.target[1], preset.target[2]);
    toT.y = preset.target[1]; clampTarget(toT);
    // A preset/focus should land exactly, so flush any leftover damped motion
    // (residual drag inertia) before the tween starts. Radius is a degenerate
    // pose — never let a preset tween carry it inside geometry or past the far
    // clip (guard against a tween started from a clamped/inverted state).
    const toR = Math.max(MIN_DIST, Math.min(MAX_DIST, preset.radius));
    damp.theta = 0; damp.phi = 0; damp.tx = 0; damp.tz = 0;
    camAnim = {
      from,
      to: { theta: preset.theta, phi: preset.phi, radius: toR, target: toT },
      t: 0, dur: dur || 0.45,
    };
  }
  function setCameraPreset(n) {
    const p = CAM_PRESETS[n];
    if (!p) return;
    // Applying a preset cancels any in-flight focus — the user asked for a
    // named framing, so Escape should snap to THIS preset's predecessor rather
    // than resurrecting whatever focus was mid-flight.
    camFocused = false;
    followAgent = null;
    syncFollowToggle();
    currentPreset = n;
    prevPreset = n;
    tweenTo(p, 0.45);
  }
  // Focus the camera on an arbitrary world point (agent or furniture), dropping
  // to a gentle iso angle ~back units out. Remembers the preset for Escape.
  function focusObject(pos, back) {
    if (!pos) return;
    if (!camFocused) { prevPreset = currentPreset; camFocused = true; }
    followAgent = null;
    syncFollowToggle();
    tweenTo({ theta: orbit.theta, phi: 0.5, radius: back || 8, target: [pos.x, 0.8, pos.z] }, 0.45);
  }
  function focusAgent(agent, follow) {
    if (!agent) return;
    if (follow) followAgent = agent;
    syncFollowToggle();
    const p = agent.mesh.position;
    if (!camFocused) { prevPreset = currentPreset; camFocused = true; }
    tweenTo({ theta: orbit.theta, phi: 0.5, radius: 8.5, target: [p.x, 0.8, p.z] }, 0.45);
  }
  // User camera input means "let me look around": cancel any agent follow so
  // the orbit controls are actually free. Without this, the per-frame follow
  // re-seat in updateCameraAnim fights the drag and the camera feels locked to
  // the agent (ticket t_d4dfeb5d). Called from every user-driven camera path:
  // canvas drag (rotate/pan), wheel zoom, and the keyboard pan/rotate/zoom
  // keys. Selection paths (roster click, double-click, focus button, F key,
  // follow toggle) re-arm follow via focusAgent/toggle as before.
  function breakFollow() {
    if (!followAgent) return;
    followAgent = null;
    syncFollowToggle();
  }
  function updateCameraAnim(dt) {
    if (camAnim) {
      camAnim.t = Math.min(1, camAnim.t + dt / camAnim.dur);
      const k = camAnim.t < .5 ? 4 * camAnim.t * camAnim.t * camAnim.t : 1 - Math.pow(-2 * camAnim.t + 2, 3) / 2; // easeInOutCubic
      const f = camAnim.from, to = camAnim.to;
      orbit.theta = f.theta + shortestAngle(f.theta, to.theta) * k;
      orbit.phi = f.phi + (to.phi - f.phi) * k;
      orbit.radius = f.radius + (to.radius - f.radius) * k;
      const t = orbit.target;
      t.x = f.target.x + (to.target.x - f.target.x) * k;
      t.z = f.target.z + (to.target.z - f.target.z) * k;
      t.y = to.target.y;
      clampTarget(t);
      updateCamera();
      if (camAnim.t >= 1) camAnim = null;
    } else if (followAgent) {
      const p = followAgent.mesh.position;
      orbit.target.set(p.x, 0.8, p.z);
      updateCamera();
    }
  }
  // Apply the unspent damped motion and decay it (OrbitControls order: decay
  // first, then move). Called from the render loop so inertia feels smooth.
  function applyDamping() {
    if (!damp.theta && !damp.phi && !damp.tx && !damp.tz) return;
    const k = 1 - DAMP;
    damp.theta *= k; damp.phi *= k; damp.tx *= k; damp.tz *= k;
    orbit.theta = ((orbit.theta + damp.theta) % TAU + TAU) % TAU;
    orbit.phi = Math.max(MIN_POLAR, Math.min(MAX_POLAR, orbit.phi + damp.phi));
    orbit.target.x = Math.max(panMinX, Math.min(panMaxX, orbit.target.x + damp.tx));
    orbit.target.z = Math.max(panMinZ, Math.min(panMaxZ, orbit.target.z + damp.tz));
    updateCamera();
  }
  // World-space pan displacement for a screen-space drag of (dx, dy). Keeps the
  // target on the floor (drops the up-vector's Y component entirely).
  function applyPan(dx, dy) {
    const d = orbit.target.distanceTo(camera.position);
    const f = 2 * d * Math.tan(camera.fov * Math.PI / 360) * 1.4 / window.innerHeight;
    camera.updateMatrixWorld(true);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    damp.tx += (-dx * right.x + dy * up.x) * f;
    damp.tz += (-dx * right.z + dy * up.z) * f;
  }
  const zoomPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  // World point under the cursor on the horizontal plane through the target.
  function pointUnderCursor(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    zoomPlane.constant = -orbit.target.y;
    const out = new THREE.Vector3();
    return raycaster.ray.intersectPlane(zoomPlane, out) ? out : null;
  }
  // Wheel: dolly towards the point under the cursor, radius clamped [4,45].
  function zoomAtPointer(e) {
    const R = orbit.radius;
    const newR = Math.max(MIN_DIST, Math.min(MAX_DIST, R * Math.pow(0.95, -e.deltaY * 0.05)));
    if (Math.abs(newR - R) < 0.0001) return;
    breakFollow(); // wheel zoom is user camera input — free the camera
    const targetY = orbit.target.y;
    const p = pointUnderCursor(e);
    if (p) {
      const C = camera.position.clone();
      const view = new THREE.Vector3().subVectors(C, orbit.target).normalize();
      const a = new THREE.Vector3().subVectors(p, C);
      const k = newR / R;
      // Move the camera along the ray C->p so the cursor point holds its pixel,
      // then re-seat the target on the view axis at the new distance. This
      // lerps the target towards the hit.
      const C2 = C.clone().addScaledVector(a, 1 - k);
      orbit.target.copy(C2).addScaledVector(view, -newR);
      orbit.target.y = targetY;
      clampTarget(orbit.target);
    }
    orbit.radius = newR;
    damp.tx = 0; damp.tz = 0;
    updateCamera();
  }
  // Discrete keyboard zoom (dolly along the view axis, radius damped then final).
  function zoomStep(dir) { // dir > 0 = zoom in
    breakFollow(); // keyboard zoom is user camera input — free the camera
    const newR = Math.max(MIN_DIST, Math.min(MAX_DIST, orbit.radius * (dir > 0 ? 0.85 : 1.17)));
    orbit.radius = newR;
    damp.tx = 0; damp.tz = 0;
    updateCamera();
  }
  // Discrete keyboard pan: move the target a fixed screen-pixel step in the
  // given direction (clamped to the room), immediately — not through the decay
  // accumulator (that would overshoot a one-shot by ~1/DAMP).
  const KEY_PAN_PX = 55;
  function keyPan(dx, dy) {
    breakFollow(); // keyboard pan is user camera input — free the camera
    const d = orbit.target.distanceTo(camera.position);
    const f = 2 * d * Math.tan(camera.fov * Math.PI / 360) * 1.4 / window.innerHeight * KEY_PAN_PX;
    camera.updateMatrixWorld(true);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    orbit.target.x = Math.max(panMinX, Math.min(panMaxX, orbit.target.x + (-dx * right.x + dy * up.x) * f));
    orbit.target.z = Math.max(panMinZ, Math.min(panMaxZ, orbit.target.z + (-dx * right.z + dy * up.z) * f));
    updateCamera();
  }
  // Discrete keyboard rotation (Q/E): snap 15° around the azimuth.
  function keyRot(dir) {
    breakFollow(); // keyboard rotate is user camera input — free the camera
    orbit.theta = ((orbit.theta + dir * Math.PI / 12) % TAU + TAU) % TAU;
    damp.theta = 0;
    updateCamera();
  }

  renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());
  renderer.domElement.addEventListener('pointerdown', e => {
    if (designMode) { handleDesignPointerDown(e); return; }
    draggable = true; lastX = e.clientX; lastY = e.clientY;
    const panReq = e.button === 2 || e.button === 1 || (e.button === 0 && (e.shiftKey || e.ctrlKey || e.metaKey));
    dragMode = panReq ? 'pan' : 'rotate';
  });
  window.addEventListener('pointermove', e => {
    if (designMode) { handleDesignPointerMove(e); return; }
    if (!draggable) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    // Any real camera movement frees the camera: cancel agent follow first so
    // the per-frame follow re-seat doesn't fight this drag (t_d4dfeb5d).
    if (dx || dy) breakFollow();
    if (dragMode === 'pan') applyPan(dx, dy);
    else { damp.theta -= dx * 0.006; damp.phi -= dy * 0.005; }
    // motion is applied + smoothed by applyDamping() in the render loop
  });
  window.addEventListener('pointerup', e => {
    if (designMode) { handleDesignPointerUp(e); return; }
    draggable = false; dragMode = null;
  });
  renderer.domElement.addEventListener('wheel', e => {
    e.preventDefault();
    zoomAtPointer(e);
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
    if (objectsView) { // card F: the Objects editor owns the hint while it is open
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
        sfx('select');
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
      const icon = document.createElement('span');
      icon.className = 'm-icon ' + (e.mount || 'floor');
      const cap = document.createElement('span');
      cap.className = 'm-cap';
      cap.textContent = e.label;
      const badge = document.createElement('span');
      badge.className = 'm-badge ' + (e.mount || 'floor');
      badge.textContent = mountBadgeLabel(e.mount || 'floor');
      b.appendChild(icon); b.appendChild(cap); b.appendChild(badge);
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

  // ---------- Objects bindings editor (card F) ----------
  // "Objects" view of the design-catalog panel: lists every object-config.json
  // entry (key, label, match, placed instances, bound tools, state recipes)
  // with bind/unbind + recipe editing. Edits are validated client-side against
  // the check.mjs section 5 rules (+ section 7 screen coverage), applied live
  // through OfficeObjects.configure(), and persisted via the SAME mechanism
  // the catalog layout uses — localStorage (the key lives in objects.js as
  // OVERRIDE_KEY; loadConfig() prefers it over the bundled file). The
  // dashboard is static gateway content with no disk-write channel, so there
  // is NO write-back to assets/object-config.json from the browser: the
  // Export JSON view + Copy button produce the exact file contents to paste
  // back into the repo.
  const OBJ_CFG_KEY=(function () {
    const OO = window.OfficeObjects;
    if (OO && typeof OO.configOverrideKey === 'function') return OO.configOverrideKey();
    return null;
  })();
  const OBJ_STATES = ['idle', 'interacting', 'active'];
  const OBJ_KNOWN_ANIMS = ['none', 'door_open', 'door_close', 'screen_busy', 'pulse'];
  const OBJ_KNOWN_SCREENS = ['off', 'idle', 'typing', 'busy'];
  let objectsView = false;
  let objectsDraft = null;         // deep-cloned working config (raw schema v1)
  let objectsExportOpen = false;
  let objectsErrMsg = '';

  function objectsDeepClone(c) { return JSON.parse(JSON.stringify(c)); }

  // The config as currently loaded (file or override), in raw schema form —
  // the editor's revert/reset baseline.
  function objectsBaseConfig() {
    if (window.OfficeObjects && window.OfficeObjects.rawConfig) {
      return objectsDeepClone(window.OfficeObjects.rawConfig());
    }
    return { version: 1, objects: {} };
  }

  function objectsOverrideActive() {
    if (!OBJ_CFG_KEY) return false;
    try { return localStorage.getItem(OBJ_CFG_KEY) !== null; } catch (e) { return false; }
  }

  // Mirrors tests/check.mjs section 5 (+ the section 7 screen-coverage rule).
  // Returns { ok, errors } — Apply is blocked while errors is non-empty.
  function validateObjectConfig(cfg) {
    const errors = [];
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    if (!isObj(cfg)) return { ok: false, errors: ['config is not an object'] };
    if (cfg.version !== 1) errors.push('version must be 1');
    if (!isObj(cfg.objects)) return { ok: false, errors: errors.concat(['objects missing or not an object']) };
    const keys = Object.keys(cfg.objects);
    if (!keys.length) errors.push('objects is empty');
    keys.forEach((key) => {
      const where = 'objects.' + key;
      const o = cfg.objects[key];
      if (!isObj(o)) { errors.push(where + ' is not an object'); return; }
      if (!(typeof o.label === 'string' && o.label.length)) errors.push(where + ': label must be a non-empty string');
      const m = o.match;
      if (!(isObj(m) && ((typeof m.catalogId === 'string' && m.catalogId.length) || (typeof m.role === 'string' && m.role.length)))) {
        errors.push(where + ': match needs a catalogId or a role');
      }
      if (!(Array.isArray(o.tools) && o.tools.every((t) => typeof t === 'string' && t.length))) {
        errors.push(where + ': tools must be an array of non-empty strings');
      }
      if (!isObj(o.states)) { errors.push(where + ': states missing or not an object'); return; }
      const badStates = OBJ_STATES.filter((s) => !isObj(o.states[s]));
      if (badStates.length) errors.push(where + ': states missing/invalid: ' + badStates.join(', '));
      OBJ_STATES.forEach((s) => {
        const v = o.states[s];
        if (!isObj(v)) return;
        if (v.anim !== undefined && OBJ_KNOWN_ANIMS.indexOf(v.anim) === -1) errors.push(where + '.' + s + ': unknown anim "' + v.anim + '"');
        if (v.screen !== undefined && OBJ_KNOWN_SCREENS.indexOf(v.screen) === -1) errors.push(where + '.' + s + ': unknown screen "' + v.screen + '"');
        if (v.duration !== undefined && !(typeof v.duration === 'number' && isFinite(v.duration) && v.duration > 0)) {
          errors.push(where + '.' + s + ': duration must be a positive number');
        }
      });
      // section 7 rule: a screen declared on ANY state must be declared (and
      // known) on ALL of them — the screen material is per-object, shared.
      if (OBJ_STATES.some((s) => isObj(o.states[s]) && o.states[s].screen)) {
        const miss = OBJ_STATES.filter((s) => !(isObj(o.states[s]) && OBJ_KNOWN_SCREENS.indexOf(o.states[s].screen) !== -1));
        if (miss.length) errors.push(where + ': screen coverage incomplete — declares a screen but not on ' + miss.join(', '));
      }
    });
    return { ok: errors.length === 0, errors };
  }

  function objectsInstanceCount(key) {
    if (!window.OfficeObjects || !window.OfficeObjects.list) return 0;
    return window.OfficeObjects.list().filter((i) => i.key === key).length;
  }

  // Union of tools observed via tool.start this session and tools bound
  // anywhere in the draft — the dropdown source (card F scope item 2).
  function observedToolOptions() {
    const set = new Set(seenToolNames);
    const objs = (objectsDraft && objectsDraft.objects) || {};
    Object.keys(objs).forEach((k) => {
      const tools = objs[k] && objs[k].tools;
      if (Array.isArray(tools)) tools.forEach((t) => set.add(t));
    });
    return Array.from(set).sort();
  }

  function showObjError(msg) { objectsErrMsg = msg; }

  function addToolBinding(key, name) {
    name = String(name || '').trim();
    if (!name) { showObjError('enter a tool name (or pick an observed tool)'); renderObjectsPanel(); return; }
    if (name.length > 64) { showObjError('tool name too long'); renderObjectsPanel(); return; }
    const o = objectsDraft.objects[key];
    if (!Array.isArray(o.tools)) o.tools = [];
    if (o.tools.indexOf(name) !== -1) { showObjError('"' + name + '" is already bound to ' + key); renderObjectsPanel(); return; }
    o.tools.push(name);
    objectsErrMsg = '';
    renderObjectsPanel();
  }

  function applyObjectsDraft() {
    if (!objectsDraft) return false;
    if (!OBJ_CFG_KEY || !window.OfficeObjects || !window.OfficeObjects.configure) {
      showObjError('editor unavailable: OfficeObjects missing');
      renderObjectsPanel();
      return false;
    }
    const v = validateObjectConfig(objectsDraft);
    if (!v.ok) {
      showObjError(v.errors.join(' · '));
      renderObjectsPanel();
      toast('CONFIG INVALID');
      sfx('error');
      return false;
    }
    if (!window.OfficeObjects.configure(JSON.parse(JSON.stringify(objectsDraft)))) {
      showObjError('configure() rejected the draft');
      renderObjectsPanel();
      toast('CONFIG REJECTED');
      sfx('error');
      return false;
    }
    try {
      localStorage.setItem(OBJ_CFG_KEY, JSON.stringify(objectsDraft));
    } catch (e) {
      toast('STORAGE UNAVAILABLE — NOT PERSISTED');
    }
    // object keys resolve at registration: re-match instances (also resets
    // instance states to idle; active tool claims expire on their own).
    rebuildFurniture();
    objectsErrMsg = '';
    toast('OBJECTS APPLIED');
    sfx('select');
    renderObjectsPanel();
    return true;
  }

  function discardObjectsEdits() {
    objectsDraft = objectsBaseConfig();
    objectsErrMsg = '';
    renderObjectsPanel();
  }

  function resetObjectsToFile() {
    if (OBJ_CFG_KEY) {
      try { localStorage.removeItem(OBJ_CFG_KEY); } catch (e) { /* nothing to clear */ }
    }
    if (window.OfficeObjects && window.OfficeObjects.reloadConfig) window.OfficeObjects.reloadConfig();
    rebuildFurniture();
    objectsDraft = objectsBaseConfig();
    objectsErrMsg = '';
    toast('CONFIG RESET TO FILE');
    sfx('select');
    renderObjectsPanel();
  }

  function copyObjectsJson() {
    const text = JSON.stringify(objectsDraft || objectsBaseConfig(), null, 2);
    const done = (msg) => { toast(msg); sfx('select'); };
    const fallback = () => {
      // clipboard API unavailable (headless / insecure context): open the
      // export view with the JSON selected so Ctrl+C works.
      objectsExportOpen = true;
      renderObjectsPanel();
      const pre = document.getElementById('obj-export-pre');
      if (pre && window.getSelection) {
        const r = document.createRange();
        r.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      }
      done('SELECTED — PRESS CTRL+C');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => done('CONFIG JSON COPIED'), fallback);
    } else fallback();
  }

  function buildObjToolChip(key, tool, idx) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    const label = document.createElement('span');
    label.textContent = tool;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '\u2715';
    rm.title = 'Unbind ' + tool;
    rm.addEventListener('click', () => {
      objectsDraft.objects[key].tools.splice(idx, 1);
      sfx('delete');
      renderObjectsPanel();
    });
    chip.appendChild(label);
    chip.appendChild(rm);
    return chip;
  }

  function buildObjStateRow(key, stateName) {
    const row = document.createElement('div');
    row.className = 'obj-state';
    const name = document.createElement('span');
    name.className = 'st-name';
    name.textContent = stateName;
    row.appendChild(name);
    const o = objectsDraft.objects[key];
    if (!o.states || typeof o.states[stateName] !== 'object' || o.states[stateName] === null) {
      if (!o.states || typeof o.states !== 'object') o.states = {};
      o.states[stateName] = {};
    }
    const st = o.states[stateName];

    const anim = document.createElement('select');
    anim.title = 'anim recipe (procedural)';
    OBJ_KNOWN_ANIMS.forEach((a) => {
      const opt = document.createElement('option');
      opt.value = a; opt.textContent = a;
      anim.appendChild(opt);
    });
    anim.value = (typeof st.anim === 'string' && OBJ_KNOWN_ANIMS.indexOf(st.anim) !== -1) ? st.anim : 'none';
    anim.addEventListener('change', () => { st.anim = anim.value; });
    row.appendChild(anim);

    const scr = document.createElement('select');
    scr.title = 'screen mode (\u2014 = no screen)';
    const noneOpt = document.createElement('option');
    noneOpt.value = ''; noneOpt.textContent = '\u2014';
    scr.appendChild(noneOpt);
    OBJ_KNOWN_SCREENS.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m; opt.textContent = m;
      scr.appendChild(opt);
    });
    scr.value = (typeof st.screen === 'string' && OBJ_KNOWN_SCREENS.indexOf(st.screen) !== -1) ? st.screen : '';
    scr.addEventListener('change', () => {
      if (scr.value) st.screen = scr.value; else delete st.screen;
    });
    row.appendChild(scr);

    const dur = document.createElement('input');
    dur.type = 'number'; dur.step = '0.1'; dur.min = '0.1'; dur.placeholder = 'dur';
    dur.title = 'duration seconds (empty = recipe default)';
    if (typeof st.duration === 'number') dur.value = String(st.duration);
    dur.addEventListener('change', () => {
      if (dur.value === '') { delete st.duration; return; }
      const v = parseFloat(dur.value);
      if (isFinite(v) && v > 0) { st.duration = v; }
      else { delete st.duration; dur.value = ''; showObjError('duration must be a positive number — cleared'); }
    });
    row.appendChild(dur);
    return row;
  }

  function buildObjCard(key) {
    const card = document.createElement('div');
    card.className = 'obj-card';
    const o = objectsDraft.objects[key];

    const title = document.createElement('div');
    title.className = 'obj-title';
    title.textContent = key;
    card.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'obj-meta';
    const m = o.match || {};
    const matchTxt = m.catalogId ? m.catalogId : (m.role ? 'role:' + m.role : 'no match');
    const toolCount = Array.isArray(o.tools) ? o.tools.length : 0;
    meta.textContent = (typeof o.label === 'string' && o.label ? o.label + ' · ' : '') + 'match ' + matchTxt +
      ' · ' + objectsInstanceCount(key) + ' placed · ' + toolCount + ' tool(s)';
    card.appendChild(meta);

    // tools: chips + add row
    const tools = document.createElement('div');
    tools.className = 'obj-tools';
    const toolsLabel = document.createElement('span');
    toolsLabel.className = 'st-name';
    toolsLabel.textContent = 'tools';
    tools.appendChild(toolsLabel);
    if (Array.isArray(o.tools) && o.tools.length) {
      o.tools.forEach((t, idx) => tools.appendChild(buildObjToolChip(key, t, idx)));
    } else {
      const none = document.createElement('span');
      none.className = 'obj-meta';
      none.textContent = 'none';
      tools.appendChild(none);
    }
    card.appendChild(tools);

    const addRow = document.createElement('div');
    addRow.className = 'obj-add';
    const sel = document.createElement('select');
    sel.title = 'observed tool (from recent tool.start events)';
    const ph = document.createElement('option');
    ph.value = ''; ph.textContent = 'observed tool\u2026';
    sel.appendChild(ph);
    observedToolOptions().forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t; opt.textContent = t;
      sel.appendChild(opt);
    });
    const free = document.createElement('input');
    free.type = 'text';
    free.placeholder = 'or type a tool name';
    free.maxLength = 64;
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.textContent = '+ Bind';
    const doAdd = () => addToolBinding(key, sel.value || free.value);
    addBtn.addEventListener('click', doAdd);
    free.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    addRow.appendChild(sel);
    addRow.appendChild(free);
    addRow.appendChild(addBtn);
    card.appendChild(addRow);

    // state recipes
    const states = document.createElement('div');
    states.className = 'obj-states';
    OBJ_STATES.forEach((s) => states.appendChild(buildObjStateRow(key, s)));
    card.appendChild(states);

    // per-object revert
    const foot = document.createElement('div');
    foot.className = 'obj-foot';
    const rv = document.createElement('button');
    rv.type = 'button';
    rv.textContent = 'Revert ' + key;
    rv.title = 'Restore this object from the loaded config';
    rv.addEventListener('click', () => {
      const base = objectsBaseConfig();
      if (base.objects[key]) objectsDraft.objects[key] = objectsDeepClone(base.objects[key]);
      else delete objectsDraft.objects[key];
      sfx('select');
      renderObjectsPanel();
    });
    foot.appendChild(rv);
    card.appendChild(foot);
    return card;
  }

  function renderObjectsPanel() {
    const root = document.getElementById('objects-panel');
    if (!root) return;
    root.innerHTML = '';
    if (!objectsDraft) objectsDraft = objectsBaseConfig();
    if (!objectsDraft.objects || typeof objectsDraft.objects !== 'object') objectsDraft.objects = {};

    // header: source status + actions
    const head = document.createElement('div');
    head.className = 'obj-head';
    const status = document.createElement('span');
    const edited = objectsOverrideActive();
    status.className = 'obj-status' + (edited ? ' edited' : '');
    status.textContent = edited ? 'EDITED \u2014 local override active' : 'FILE \u2014 assets/object-config.json';
    head.appendChild(status);
    const actions = document.createElement('div');
    actions.className = 'obj-actions';
    const mkBtn = (label, title, fn, primary) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (title) b.title = title;
      if (primary) b.className = 'primary';
      b.addEventListener('click', fn);
      actions.appendChild(b);
      return b;
    };
    mkBtn('Apply', 'validate + apply live + persist locally', applyObjectsDraft, true);
    mkBtn('Discard edits', 'revert the draft to the loaded config', discardObjectsEdits);
    mkBtn(objectsExportOpen ? 'Hide JSON' : 'Export JSON', 'show the exact file contents for write-back', () => { objectsExportOpen = !objectsExportOpen; renderObjectsPanel(); });
    mkBtn('Copy JSON', 'copy the draft config JSON to the clipboard', copyObjectsJson);
    mkBtn('Reset to file', 'clear the local override and reload the bundled file', resetObjectsToFile);
    head.appendChild(actions);
    root.appendChild(head);

    if (objectsErrMsg) {
      const err = document.createElement('div');
      err.className = 'obj-err';
      err.textContent = objectsErrMsg;
      root.appendChild(err);
    }

    const keys = Object.keys(objectsDraft.objects);
    if (!keys.length) {
      const empty = document.createElement('div');
      empty.className = 'obj-empty';
      empty.textContent = 'No objects configured.';
      root.appendChild(empty);
    }
    keys.forEach((k) => root.appendChild(buildObjCard(k)));

    if (objectsExportOpen) {
      const pre = document.createElement('pre');
      pre.className = 'obj-export';
      pre.id = 'obj-export-pre';
      pre.textContent = JSON.stringify(objectsDraft, null, 2);
      root.appendChild(pre);
    }
  }

  function setObjectsView(on) {
    objectsView = !!on;
    const btn = document.getElementById('objects-btn');
    const modelRow = document.getElementById('model-row');
    const objRow = document.getElementById('objects-row');
    const search = document.getElementById('cat-search');
    if (btn) btn.classList.toggle('active', objectsView);
    if (modelRow) modelRow.style.display = objectsView ? 'none' : '';
    if (search) search.style.display = objectsView ? 'none' : '';
    if (objRow) objRow.classList.toggle('open', objectsView);
    if (objectsView) {
      objectsDraft = objectsBaseConfig();
      objectsExportOpen = false;
      objectsErrMsg = '';
      renderObjectsPanel();
    }
    updateHint();
  }

  (function initObjectsEditor() {
    const btn = document.getElementById('objects-btn');
    if (btn) btn.addEventListener('click', () => { sfx('select'); setObjectsView(!objectsView); });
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
    // seats for items that no longer exist are dropped (undo restores them)
    const ids = new Set(layout.map(i => String(i.id)));
    let seatChanged = false;
    for (const id in seats) if (!ids.has(id)) { delete seats[id]; seatChanged = true; }
    if (seatChanged) saveSeats();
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
    if (String(id) in seats) { delete seats[String(id)]; saveSeats(); }   // seat cleared with the chair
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
    if (railOpen && (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Enter')) {
      const rows = railNavRows();
      if (rows.length) {
        e.preventDefault();
        if (e.key === 'ArrowDown') railNavIndex = (railNavIndex + 1) % rows.length;
        else if (e.key === 'ArrowUp') railNavIndex = (railNavIndex - 1 + rows.length) % rows.length;
        else if (e.key === 'Enter' && railNavIndex >= 0) { rows[railNavIndex].click(); sfx('select'); return; }
        if (railNavIndex < 0) railNavIndex = 0;
        syncRailNav();
        sfx('hover');
        return;
      }
    }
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

  // Esc: back out of the panel ▶ selection first, then close the shortcut
  // sheet / coach / rail, then (second press) clear selection + return the
  // camera to preset 2.
  function handleEscape() {
    if (railOpen && railNavIndex >= 0) { resetRailNav(); sfx('hover'); return; }
    if (shortcutsOpen) { hideShortcuts(); return; }
    if (coachVisible) { hideCoach(); return; }
    if (railOpen) { closeRail(); return; }
    if (selectedAgent !== null || followAgent !== null || camFocused) {
      selectedAgent = null;
      followAgent = null;
      syncFollowToggle();
      // If the camera is sitting on a focus, Escape returns to the preset that
      // was active before the focus; otherwise it snaps back to iso (1).
      setCameraPreset(camFocused ? prevPreset : currentPreset);
      camFocused = false;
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

  // ---------- Right rail (Agent · Item · Kanban · Messages) ----------
  const el = id => document.getElementById(id);
  const railEl = document.getElementById('rail');
  const menuPanel = document.getElementById('menu');
  const itemPanel = document.getElementById('item-panel');
  const messagesPanel = document.getElementById('messages');
  const kanbanPanel = document.getElementById('kanban');
  const railTabs = Array.prototype.slice.call(document.querySelectorAll('#rail-tabs .tab'));
  let selectedAgent = null;
  let inspectedItemId = null;
  let railOpen = false;
  let railTab = 'agent';
  // Panel key navigation state: the visible "▶" selection inside the active
  // rail list (agent picker, seat rows, task cards, messages).
  let railNavIndex = -1;
  function railNavRows() {
    if (!railOpen) return [];
    const active = document.querySelector('#rail .rail-panel.active');
    if (!active) return [];
    return Array.prototype.slice.call(active.querySelectorAll('.sel-row'));
  }
  function syncRailNav() {
    const rows = railNavRows();
    rows.forEach((r, i) => r.classList.toggle('sel', i === railNavIndex));
    const cur = railNavIndex >= 0 ? rows[railNavIndex] : null;
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }
  function resetRailNav() { railNavIndex = -1; syncRailNav(); }
  function railOn(tab) { return railOpen && railTab === tab; }
  function setRailTab(tab) {
    railTab = tab;
    railTabs.forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    menuPanel.classList.toggle('active', tab === 'agent');
    itemPanel.classList.toggle('active', tab === 'item');
    messagesPanel.classList.toggle('active', tab === 'messages');
    kanbanPanel.classList.toggle('active', tab === 'kanban');
    // The rail hosts four sections; only the active one may render (the .active
    // class alone had no display rule, so all stacked). Set it explicitly.
    [[menuPanel, 'agent'], [itemPanel, 'item'], [messagesPanel, 'messages'], [kanbanPanel, 'kanban']].forEach(([p, key]) => {
      if (p) p.style.display = (key === tab) ? (key === 'item' ? 'block' : 'flex') : 'none';
    });
    railNavIndex = -1;
    if (tab === 'agent') refreshMenu();
    if (tab === 'item') renderItemInspector();
    if (tab === 'kanban') renderKanban();
    if (tab === 'messages') renderMessages();
    syncRailNav();
  }
  function openRail(tab) {
    railOpen = true;
    railEl.classList.add('open');
    setRailTab(tab || railTab);
  }
  function closeRail() {
    railOpen = false;
    railEl.classList.remove('open');
    railNavIndex = -1;
    selectedAgent = null;
    inspectedItemId = null;
    updateRosterSelection();
    syncRailNav();
  }
  railTabs.forEach(b => b.addEventListener('click', () => { sfx('select'); openRail(b.dataset.tab); }));
  function openMenu(agent) {
    selectedAgent = agent;
    openRail('agent');
    updateRosterSelection();
    refreshMenu();
  }
  function closeMenu() { closeRail(); }
  document.getElementById('menu-close').addEventListener('click', closeRail);
  document.getElementById('item-close').addEventListener('click', closeRail);
  document.getElementById('messages-close').addEventListener('click', closeRail);
  document.getElementById('kanban-close').addEventListener('click', closeRail);

  // ---------- Item inspector (right rail "Item" tab) ----------
  // Opens when a placed furniture item is clicked outside design mode. Shows
  // catalog identity + placement facts, and seat-assignment actions for
  // chairs/workstations (catalog role "chair" + cubicle pods).
  const SEAT_ORDER = ['default', 'coder', 'researcher', 'sysop', 'writer'];
  function itemTypeLabel(item) {
    const t = FURNITURE_TYPES[item.type];
    return (t && t.label) || item.type;
  }
  function itemCategoryLabel(item) {
    const e = MODEL_BY_TYPE[item.type];
    if (e && e.category) return e.category;
    return 'Procedural';
  }
  function openItemInspector(itemId) {
    inspectedItemId = itemId;
    selectedAgent = null;
    updateRosterSelection();
    openRail('item');
    renderItemInspector();
  }
  function renderItemInspector() {
    const box = document.getElementById('item-inspector');
    if (!box) return;
    const item = inspectedItemId != null ? itemById(inspectedItemId) : null;
    if (!item) {
      box.innerHTML = '<div class="ae-hint">Click a furniture item in the scene to inspect it here.</div>';
      return;
    }
    const t = FURNITURE_TYPES[item.type];
    const mount = typeMount(item.type);
    const mountPhrase = mount === 'wall' ? 'Wall' : mount === 'surface' ? 'Surface' : 'Floor';
    const rot = ((item.rot || 0) % 360 + 360) % 360;
    const seatable = isSeatableItem(item);
    const assigned = seatKeyOf(item.id);
    const e = MODEL_BY_TYPE[item.type];
    const cat = (e && e.category) || 'Furniture';

    let html = '';
    html += '<h2>' + escHtml(itemTypeLabel(item)) + '</h2>';
    html += '<div class="role">' + escHtml(cat) + '</div>';
    html += '<div class="item-id">id #' + item.id + '</div>';
    html += '<div class="stat-row"><span>Category</span><span class="v">' + escHtml(cat) + '</span></div>';
    html += '<div class="stat-row"><span>Mount</span><span class="v">' + mountPhrase + '</span></div>';
    html += '<div class="stat-row"><span>Cell</span><span class="v">(' + item.cx + ', ' + item.cz + ')</span></div>';
    html += '<div class="stat-row"><span>Offset</span><span class="v">' + (item.ox != null ? item.ox.toFixed(2) : '0.50') + ' , ' + (item.oz != null ? item.oz.toFixed(2) : '0.50') + '</span></div>';
    html += '<div class="stat-row"><span>Rotation</span><span class="v">' + rot + '°</span></div>';
    if (item.y) html += '<div class="stat-row"><span>Height</span><span class="v">' + item.y.toFixed(2) + '</span></div>';

    if (seatable) {
      html += '<div class="sec">Assign seat</div>';
      html += '<div class="seat-note">Claim this chair for an agent — the agent will walk over and sit. A taken chair moves to the new agent.</div>';
      SEAT_ORDER.forEach(key => {
        const who = agents.filter(a => roleKey(a.def) === key).map(a => a.def.name).join(', ');
        const color = '#' + ('000000' + (ROLE_COLORS[key] || ROLE_COLORS.default).toString(16)).slice(-6);
        const checked = assigned === key ? ' checked' : '';
        const cur = assigned === key ? '<span class="cur">current</span>' : '';
        html += '<label class="seat-row sel-row">'
          + '<input type="radio" name="seat-' + item.id + '" value="' + key + '"' + checked + '>'
          + '<span class="dot" style="background:' + color + '"></span>'
          + '<span class="who">' + key + '</span>'
          + (who ? '<span class="key">· ' + escHtml(who) + '</span>' : '')
          + cur
          + '</label>';
      });
      const unchecked = assigned == null ? ' checked' : '';
      const curNone = assigned == null ? '<span class="cur">current</span>' : '';
      html += '<label class="seat-row sel-row">'
        + '<input type="radio" name="seat-' + item.id + '" value=""' + unchecked + '>'
        + '<span class="key">(unassigned)</span>' + curNone
        + '</label>';
    } else {
      html += '<div class="sec">Actions</div>';
      html += '<div class="placeholder">No actions for this item type.</div>';
    }

    box.innerHTML = html;
    // wire the seat radios
    if (seatable) {
      box.querySelectorAll('input[name="seat-' + item.id + '"]').forEach(inp => {
        inp.addEventListener('change', () => {
          if (inp.value) assignSeat(item.id, inp.value);
          else releaseSeat(item.id);
          renderItemInspector();
        });
      });
    }
    syncRailNav();
  }
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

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
      b.addEventListener('click', () => { sfx('select'); openMenu(a); focusAgent(a, true); });
      roster.appendChild(b);
    });
  }
  function updateRosterStates() {
    const roster = document.getElementById('roster');
    if (!roster) return;
    agents.forEach(a => {
      const b = roster.querySelector('.r-item[data-name="' + a.def.name + '"]');
      if (!b) return;
      b.querySelector('.st').textContent = stateBucket(a.state, a);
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
      b.className = 'ae-item sel-row';
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = '#' + ('000000' + roleColorFor(a.def).toString(16)).slice(-6);
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = a.def.name;
      b.appendChild(dot); b.appendChild(nm);
      b.addEventListener('click', () => { sfx('select'); openMenu(a); });
      list.appendChild(b);
    });
    syncRailNav();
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
    // Seat row: the chair the agent holds (if any) + a release button.
    const seatItem = seatItemForAgent(a);
    const seatEl = el('menu-seat');
    const releaseBtn = document.getElementById('release-seat-btn');
    if (seatItem) {
      const t = FURNITURE_TYPES[seatItem.type];
      const label = (t && t.label) || seatItem.type;
      if (seatEl) seatEl.textContent = label + ' (#' + seatItem.id + ')';
      if (releaseBtn) {
        releaseBtn.style.display = '';
        releaseBtn.dataset.itemId = seatItem.id;
      }
    } else {
      if (seatEl) seatEl.textContent = '—';
      if (releaseBtn) { releaseBtn.style.display = 'none'; releaseBtn.dataset.itemId = ''; }
    }
    // Crew model dropdown (crew-selection card): catalog-driven options —
    // every model in assets/crew/catalog.json (scan-generated, so future cast
    // additions appear automatically) plus a "Default (role)" entry that
    // clears the user assignment and falls back to CREW_CAST[roleKey].
    const crewSel = document.getElementById('menu-crew');
    if (crewSel) {
      const cur = crewAssignmentFor(a);
      const known = crewKnownNames();
      crewSel.replaceChildren();
      const defOpt = document.createElement('option');
      defOpt.value = '';
      const roleDef = CREW_CAST[roleKey(a.def)];
      defOpt.textContent = 'Default (role' + (roleDef ? ': ' + roleDef : '') + ')';
      crewSel.appendChild(defOpt);
      known.slice().sort((x, y) => x.localeCompare(y)).forEach(n => {
        const o = document.createElement('option');
        o.value = n;
        o.textContent = n;
        crewSel.appendChild(o);
      });
      crewSel.value = cur && known.indexOf(cur) >= 0 ? cur : '';
      crewSel.onchange = () => {
        const key = agentKeyFor(a);
        if (!key) return;
        const v = crewSel.value;
        if (v) crewUserAssignments[key] = v;
        else delete crewUserAssignments[key];
        queueCrewSave();         // debounced persistence write (coalesces rapid changes)
        applyAgentCrew(a);          // live swap — the agent's crew changes now
        refreshMenu();
      };
    }
    el('menu-ctx').textContent = a.ctx + '%';
    el('menu-ctx-bar').style.width = a.ctx + '%';
    el('menu-tasks').textContent = String(a.tasksToday);
    el('menu-task').textContent = a.carrying ? 'carrying: ' + a.carrying + (a.task !== '—' ? ' · ' + a.task : '') : (a.task !== '—' ? a.task : '— (no active task)');
    el('menu-msgs').textContent = a.bubbleTimer > 0 && a.bubbleKind === 'chat' ? '“' + a.bubbleText + '”' : '(no live messages yet)';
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
  document.getElementById('release-seat-btn').addEventListener('click', () => {
    const b = document.getElementById('release-seat-btn');
    const id = b && b.dataset.itemId;
    if (id !== undefined && id !== '') releaseSeat(Number(id));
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

  // ---------- Bubble & label layout (shared 2D declutter) ----------
  // Labels and bubbles are laid out together in screen space each frame:
  //  - hide (never clamp) an anchor that is behind the camera, off-frustum,
  //    behind the open rail, or occluded by a room wall (raycast),
  //  - clamp the rest into the canvas (minus the open rail width),
  //  - declutter: offset vertically (up to 3 stack slots, ~40 px margin);
  //    anything that still can't be placed fades to 0.25 instead of overlapping.
  // Priority: labels first, then bubbles by kind (message > thought > tool).
  const RAIL_W = 380;                 // CSS #rail width
  const LAYOUT_MARGIN = 40;           // ~40 px clearance between items
  const STACK_MAX = 3;                // up to 3 vertical stack slots
  const PRAGMA = { chat: 1, message: 1, thinking: 1, thought: 2, tool: 3, label: 0 };
  const _occlRay = new THREE.Raycaster();
  function occludedByWall(worldPos) {
    _occlRay.set(camera.position, _occlRay.ray.direction.copy(worldPos).sub(camera.position).normalize());
    const distCam = camera.position.distanceTo(worldPos);
    const hits = _occlRay.intersectObjects(wallMeshes, false);
    for (let i = 0; i < hits.length; i++) if (hits[i].distance < distCam - 0.05) return true;
    return false;
  }
  const _viewV = new THREE.Vector3();
  // Project a world position to screen px + view-space info. `z` is signed so
  // we can reject points behind the camera (positive z) and off-frustum.
  function projForLayout(pos, out) {
    // view-space z without disturbing pos (project() applies it internally too)
    _viewV.copy(pos).applyMatrix4(camera.matrixWorldInverse);
    const viewZ = _viewV.z;
    _projV.copy(pos).project(camera);                            // NDC (applies view+proj once)
    const x = (_projV.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-_projV.y * 0.5 + 0.5) * window.innerHeight;
    out.x = x; out.y = y; out.z = _projV.z; out.viewZ = viewZ;
    return out;
  }
  const updateBubbles = (() => {
    const L = { x: 0, y: 0, z: 0, viewZ: 0 };
    const _items = [];
    function visibleAnchor(worldPos) {
      projForLayout(worldPos, L);
      if (L.viewZ > 0.02) return null;                                  // behind camera
      if (L.z < -1 || L.z > 1 || L.x < 0 || L.x > window.innerWidth || L.y < 0 || L.y > window.innerHeight) return null; // off-frustum -> hide, not clamp
      if (railOpen && L.x > window.innerWidth - RAIL_W) return null;    // anchor behind the open rail
      if (occludedByWall(worldPos)) return null;                        // behind a wall
      return { x: L.x, y: L.y };
    }
    // world-Y -> screen px gradient at a label's depth (sprite up axis).
    function labelLiftGrad(label) {
      const a = projForLayout(label.position, L);
      _projV.copy(label.position); _projV.y += 4;
      const b = projForLayout(_projV, L);
      const dz = a.y - b.y;                                  // px higher per +4 world
      return Math.abs(dz) > 0.001 ? 4 / dz : 0.1;            // world units per px
    }
    function rectsOverlap(A, B) {
      const m = LAYOUT_MARGIN;
      return !(A.x1 > B.x2 + m || B.x1 > A.x2 + m || A.y1 > B.y2 + m || B.y1 > A.y2 + m);
    }
    function pushRectIfFree(item, cx, cy, placed) {
      if (cx < 0 || cx > window.innerWidth || cy < 0 || cy > window.innerHeight) return false;
      // viewport clamp for the right rail + a small margin
      const right = railOpen ? window.innerWidth - RAIL_W - 8 : window.innerWidth - 8;
      const x1 = Math.max(8, cx - item.w / 2), x2 = Math.min(right, cx + item.w / 2);
      const y1 = Math.max(12, cy - item.h / 2), y2 = Math.min(window.innerHeight - 6, cy + item.h / 2);
      // keep the whole box on-screen: reject a candidate pushed past the top.
      if (cy - item.h / 2 < 12) return false;
      const r = { x1, x2, y1, y2, owner: item };
      for (let i = 0; i < placed.length; i++) if (rectsOverlap(r, placed[i])) return false;
      placed.push(r);
      // store the final screen centre so the item can place its px without
      // another clamp; `py` is the box CENTRE in screen px.
      item.px = cx; item.py = cy;
      item.x1 = r.x1; item.x2 = r.x2; item.y1 = r.y1; item.y2 = r.y2;
      return true;
    }
    function relayout() {
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      _items.length = 0;
      const placed = [];
      // ---- collect labels ----
      agents.forEach(a => {
        const anc = visibleAnchor(a.label.position);
        const sel = a === selectedAgent;
        const d = a._labelDist;
        // distance fade (28 u hard, 16–28 ramp)
        let op = 1;
        if (d > LABEL_FAR) op = 0; else if (d > LABEL_NEAR) op = 1 - (d - LABEL_NEAR) / (LABEL_FAR - LABEL_NEAR);
        if (!anc || op <= 0.01) { a.label.visible = false; a.label.material.opacity = 0; a._placed = false; return; }
        if (sel) op = 1;
        // label screen size: sprite is 0.58 world tall, aspect from texture
        const ar = labelEntry(a.def.name).w / labelEntry(a.def.name).h;
        // measure via projecting sprite top edge (0.58 world units up)
        _projV.copy(a.label.position); _projV.y += 0.58;
        const t = projForLayout(_projV, L);
        const hpx = Math.min(64, Math.max(18, anc.y - t.y));
        const li = {
          kind: 'label', a, prio: PRAGMA.label, sel,
          w: hpx * ar || 60, h: hpx, op,
          cx: anc.x, cy: anc.y - hpx / 2, placed: false, fade: false,
        };
        _items.push(li);
      });
      // ---- collect bubbles ----
      agents.forEach(a => {
        const list = (a.bubbles || []).filter(b => b.timer > 0);
        // Project the label-top anchor ONCE per agent; stack each bubble's base
        // directly above the previous one in px (measured box heights + gap) so
        // stacked bubbles never fight each other for slots.
        _projV.copy(a.label.position); _projV.y += 0.58;
        const anc = visibleAnchor(_projV);
        const d = a._labelDist;
        let op = 1;
        if (d > LABEL_FAR) op = 0; else if (d > LABEL_NEAR) op = 1 - (d - LABEL_NEAR) / (LABEL_FAR - LABEL_NEAR);
        let stackUp = 0;   // px of label-top already consumed by stacked bubbles
        list.forEach((b, i) => {
          let kop = op;
          const kind = b.kind || 'chat';
          // thought bubbles dimmer + short are handled by CSS (italic) + clamp
          if (kind === 'thought') kop *= 0.9;
          if (b._placed && b.div.style.opacity === '0') kop = 0;
          if (!anc || kop <= 0.01) { b.div.style.opacity = '0'; b._placed = false; return; }
          const w = Math.max(60, b.div.offsetWidth || 160);
          const h = Math.max(24, b.div.offsetHeight || 30);
          // The tail must stay on the agent's head. If the box would have to be
          // pushed sideways to fit, hide it instead of sliding it away from the
          // agent it belongs to.
          const rightLimit = (railOpen ? window.innerWidth - RAIL_W : window.innerWidth) - 8;
          if (anc.x - w / 2 < 8 || anc.x + w / 2 > rightLimit) {
            b.div.style.opacity = '0'; b._placed = false; return;
          }
          // Base slot: bottom edge on the previous bubble's top (label top for
          // the first bubble). Anchoring at the head (1.62) made every bubble's
          // base slot collide with its own label (40 px margin) and get
          // decluttered three slots (~210 px) up into empty space.
          const ay = anc.y - stackUp;
          stackUp += h + 4;
          _items.push({
            kind: 'bubble', b, a, prio: PRAGMA[kind] == null ? 1 : PRAGMA[kind],
            w, h, op: kop, cx: anc.x, cy: ay - h / 2, placed: false, fade: false,
          });
        });
      });
      // ---- place, highest priority first ----
      // Labels stack UPWARD (float above heads) and declutter against each
      // other. Bubbles are anchored straight onto their agent (see the early
      // return below) — their tail must keep pointing DOWN at the head, so a
      // declutter push away from the agent is exactly the bug we're fixing.
      _items.sort((p, q) => p.prio - q.prio || (q.sel ? 1 : 0) - (p.sel ? 1 : 0));
      _items.forEach(it => {
        if (it.kind === 'bubble') {
          // Bubbles are ANCHORED to their agent: the tail must point at the
          // head, so a bubble never slides into a distant free slot — that
          // declutter push is what made bubbles "float in space" away from
          // their crew. Same-agent stacking is pre-spaced at collect time
          // (stackUp); boxes that overflow the viewport are clamped in apply().
          it.px = it.cx;
          it.py = it.cy;
          it.placed = true;
          return;
        }
        // candidate Offsets (cx,cy) delta in px, best-first. Vertical only: a
        // bubble tail must keep pointing at its agent's head, so horizontal
        // shakeouts would detach it.
        const step = it.h + LAYOUT_MARGIN;
        const cand = [{ dx: 0, dy: 0 }];
        for (let s = 1; s <= STACK_MAX; s++) { cand.push({ dx: 0, dy: -s * step }); }
        for (let k = 0; k < cand.length; k++) {
          const cx = it.cx + cand[k].dx;
          const cy = it.cy + cand[k].dy;
          if (pushRectIfFree(it, cx, cy, placed)) { it.placed = true; break; }
        }
        if (!it.placed) { it.fade = true; it.px = it.cx; it.py = it.cy; }
      });
      // ---- apply ----
      _items.forEach(it => {
        if (it.kind === 'label') {
          const a = it.a;
          const op = it.fade ? 0.25 : (it.op || 1);
          a.label.material.opacity = op;
          a.label.visible = op > 0.01;
          // lift sprite so its centre lands at the decluttered screen centre it.py
          const base = projForLayout(a.label.position, L);
          const grad = labelLiftGrad(a.label);          // world units per px up
          const upPx = it.fade ? 0 : Math.max(0, base.y - it.py);
          a.label.position.y = a.mesh.position.y + 1.92 + Math.max(0, upPx * grad);
          a._placed = true;
        } else {
          const b = it.b;
          // The bubble div is anchored bottom-centre (translate(-50%,-100%)):
          // `top` = the tail point (box centre it.py + half height).
          const h = b.div.offsetHeight || it.h || 30;
          const w = b.div.offsetWidth || it.w || 160;
          // Keep the WHOLE box inside the canvas minus the open rail (tail must
          // stay pointing at the agent, so clamp the centre by half the width).
          const leftEdge = 14, rightEdge = (railOpen ? window.innerWidth - RAIL_W : window.innerWidth) - 14;
          const minCx = leftEdge + w / 2, maxCx = rightEdge - w / 2;
          const x = (it.px < minCx ? minCx : (it.px > maxCx ? maxCx : it.px));
          const topY = 34, bottomY = window.innerHeight - 12;
          const minCy = topY + h, maxCy = bottomY + h / 2;
          const y = it.py < minCy ? minCy : (it.py > maxCy ? maxCy : it.py);
          b.div.style.left = x + 'px';
          // translate(-50%,-100%) anchors the div by its BOTTOM edge, so `top`
          // must be the tail point = box centre + half height. Setting top to
          // the centre directly floated every bubble half a box-height above
          // its anchor and left the tail pointing at empty space.
          b.div.style.top = (y + h / 2) + 'px';
          const op = it.fade ? 0.25 : (it.op || 1);
          b.div.style.opacity = String(op);
          b._placed = true;
        }
      });
    }
    return relayout;
  })();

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

  // ---------- Kanban board (live — 8 Hermes columns) ----------
  const kanbanTasks = (window.source && window.source.tasks()) || [];

  const KANBAN_COLS = ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done'];
  const COL_LABEL = {
    triage: 'Triage', todo: 'To Do', scheduled: 'Scheduled', ready: 'Ready',
    running: 'Running', blocked: 'Blocked', review: 'Review', done: 'Done'
  };
  const STATUS_ACCENT = {
    triage: 'rgb(139,139,148)', todo: 'rgb(107,114,128)', scheduled: 'rgb(148,163,184)',
    ready: 'rgb(14,165,233)', running: 'rgb(34,197,94)', blocked: 'rgb(239,68,68)',
    review: 'rgb(245,158,11)', done: 'rgb(59,130,246)'
  };
  function colLabel(col) { return COL_LABEL[col] || (String(col || '').slice(0, 1).toUpperCase() + String(col || '').slice(1)); }
  function initialsOf(name) {
    return String(name || '?').split(/[\s_\-]+/).filter(Boolean).map(w => w[0]).join('').slice(0, 3).toUpperCase();
  }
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
    const colsEl = document.getElementById('kanban-cols');
    if (!colsEl) return;
    colsEl.replaceChildren();
    let total = 0;
    KANBAN_COLS.forEach(col => {
      const list = kanbanTasks.filter(t => t.col === col);
      total += list.length;
      const colDiv = document.createElement('div');
      colDiv.className = 'col';
      colDiv.dataset.col = col;
      const accent = STATUS_ACCENT[col] || 'rgb(148,163,184)';
      const head = document.createElement('h3');
      head.style.borderLeft = '3px solid ' + accent;
      head.style.paddingLeft = '6px';
      const nameSpan = document.createElement('span'); nameSpan.className = 'col-name'; nameSpan.textContent = colLabel(col);
      const cnt = document.createElement('span'); cnt.className = 'col-count'; cnt.dataset.col = col; cnt.textContent = String(list.length);
      cnt.style.color = accent;
      head.appendChild(nameSpan); head.appendChild(document.createTextNode(' ')); head.appendChild(cnt);
      const body = document.createElement('div');
      body.className = 'col-body';
      body.dataset.col = col;
      if (!list.length) {
        const empty = document.createElement('div'); empty.className = 'col-empty'; empty.textContent = '—';
        body.appendChild(empty);
      }
      list.forEach(t => {
        const card = document.createElement('div');
        card.className = 'task-card sel-row' + (col === 'done' ? ' done' : '');
        card.tabIndex = 0;
        const startedBase = t.startedAt || ((t.real && t.real.created_at) ? Number(t.real.created_at) * 1000 : null);
        const elapsed = startedBase ? fmtElapsed(Date.now() - startedBase) : '—';
        const tDiv = document.createElement('div'); tDiv.className = 't'; tDiv.textContent = t.title;
        const meta = document.createElement('div'); meta.className = 'meta';
        const whoWrap = document.createElement('span'); whoWrap.className = 'who-wrap';
        const whoText = String(t.who || 'unassigned');
        const ini = document.createElement('span'); ini.className = 'ini'; ini.textContent = initialsOf(whoText);
        const who = document.createElement('span'); who.className = 'who'; who.textContent = whoText;
        whoWrap.appendChild(ini); whoWrap.appendChild(who);
        const el = document.createElement('span'); el.className = 'elapsed'; el.textContent = elapsed;
        meta.appendChild(whoWrap); meta.appendChild(el);
        card.appendChild(tDiv); card.appendChild(meta);
        // Click a card -> show the real Hermes ticket fields (id/assignee/
        // status/priority/dates/body), reusing the `real` block the adapter
        // attaches. Falls back to the office task shape when offline.
        const showDetail = () => { renderTaskDetail(t, detailEl); };
        card.addEventListener('click', showDetail);
        card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(); } });
        body.appendChild(card);
      });
      colDiv.appendChild(head); colDiv.appendChild(body);
      colsEl.appendChild(colDiv);
    });
    syncRailNav();
    const note = document.getElementById('kanban-note');
    if (note) note.textContent = total === 0
      ? 'No live tasks — the Hermes board is empty.'
      : 'Live Hermes board · ' + total + ' task' + (total === 1 ? '' : 's');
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
  // Every ~5s pull the live session feed into the messages list + bubbles.
  setInterval(() => {
    syncMessagesFromSource();
    if (railOn('messages')) renderMessages();
    updateLiveBubbles();
  }, 5000);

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

  // ---------- Live session feed (thoughts + messages + agent-to-agent) ----------
  let messages = (window.source && window.source.messages && window.source.messages()) || [];
  const messagesEl = document.getElementById('messages');
  const messagesList = document.getElementById('messages-list');

  // Adopt the adapter's freshly-built feed (newest first) each poll.
  function syncMessagesFromSource() {
    if (window.source && window.source.messages) messages = window.source.messages() || [];
  }

  // Stable colour dot per agent (grey for a profile not in the roster).
  function agentColor(name) {
    const a = agents.find(x => x.def.name === name);
    return a ? roleColorFor(a.def) : 0x9ca3af;
  }

  function renderMessages() {
    messagesList.replaceChildren();
    if (!messages.length) {
      const e = document.createElement('div'); e.className = 'placeholder';
      e.textContent = 'No messages yet — the live session feed will appear here.';
      messagesList.appendChild(e);
      const note = document.getElementById('messages-note');
      if (note) note.textContent = 'No messages yet — watching Hermes sessions.';
      return;
    }
    const note = document.getElementById('messages-note');
    if (note) note.textContent = 'Live session feed · newest first';
    messages.forEach(m => {
      const div = document.createElement('div');
      div.className = 'msg sel-row' + (m.kind === 'thought' ? ' thought' : (m.kind === 'tool' ? ' tool' : ''));
      const head = document.createElement('div'); head.className = 'head';
      const dot = document.createElement('span'); dot.className = 'dot';
      dot.style.background = cssHex(agentColor(m.from));
      const who = document.createElement('span'); who.className = 'who';
      who.textContent = String(m.from) + ' → ' + String(m.to || 'you');
      const at = document.createElement('span'); at.className = 'at'; at.textContent = m.at || '';
      head.appendChild(dot); head.appendChild(who); head.appendChild(at);
      const body = document.createElement('div'); body.className = 'body'; body.textContent = m.text;
      div.appendChild(head); div.appendChild(body);
      if (m.kind === 'thought') { const k = document.createElement('div'); k.className = 'kind'; k.textContent = 'thought'; div.appendChild(k); }
      if (m.kind === 'tool') { const k = document.createElement('div'); k.className = 'kind'; k.textContent = 'tool'; div.appendChild(k); }
      messagesList.appendChild(div);
    });
    syncRailNav();
  }

  // Bubbles above each agent from the live feed: latest real `thought`
  // (styled dimmer/italic) + latest `message`, max 2 per agent.
  function updateLiveBubbles() {
    const per = {};
    messages.forEach(m => { (per[m.from] = per[m.from] || []).push(m); });
    agents.forEach(a => {
      const list = per[a.def.name] || [];
      let thought = null, msg = null, tool = null;
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m.kind === 'thought' && !thought) thought = m;
        else if (m.kind === 'message' && !msg) msg = m;
        else if (m.kind === 'tool' && !tool) tool = m;
        if (thought && msg) break;
      }
      // Priority: thought + message (2 bubbles). A tool call fills the second
      // slot only when there's no real message yet.
      // ONE transient bubble per agent, and only for something that just
      // arrived. This poll used to delete and re-create every live bubble on
      // each tick with a fresh 6 s timer, so a single old message stayed on
      // screen forever.
      const pick = msg || thought || tool;
      if (!pick) return;
      const ageSec = pick.ts ? (Date.now() / 1000 - pick.ts) : 0;
      if (ageSec > 900) return;                       // stale history: log it, don't bubble it
      const liveKey = [pick.from, pick.at, pick.kind, String(pick.text || '').slice(0, 48)].join('|');
      if (a._lastLiveKey === liveKey) return;         // already shown once; let the timer run out
      a._lastLiveKey = liveKey;
      const kind = pick.kind === 'thought' ? 'thought' : (pick.kind === 'tool' ? 'tool' : 'chat');
      const ttl = kind === 'thought' ? 5 : (kind === 'tool' ? 3.5 : 6);
      setBubble(a, pick.text, kind, ttl, true);
    });
  }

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

  // Is the agent's cell orthogonally adjacent to any footprint cell of `item`?
  // (Raw geometry — blocked cells included, so a chair counts even though
  // chairs block pathing; the seated branch needs that.)
  function cellTouchingItem(cx, cz, item) {
    if (!item) return false;
    const { w, h } = rotSize(item);
    for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) {
      if (Math.abs(item.cx + dx - cx) + Math.abs(item.cz + dz - cz) === 1) return true;
    }
    return false;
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
    a.navVersion = navVersion;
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
        messages.push({ from: d.name, to: 'tools', text: '▸ ' + (d.label || d.tool || 'tool'), at: new Date().toLocaleTimeString() });
        if (messages.length > 60) messages.shift();
        if (railOn('messages')) renderMessages();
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
  // API reachability (bridge.status from the hermes adapter). Tracked so the
  // chip/label can say WHY agents are missing instead of silently showing an
  // empty office — the honest-empty-state requirement (t_b1dab1b7).
  let apiUnreachable = false;
  function apiOfflineToastText(reason) {
    if (reason === 'timeout') return 'HERMES API TIMEOUT — OFFICE OFFLINE';
    if (reason && String(reason).indexOf('http:') === 0) return 'HERMES API ' + String(reason).slice(5).toUpperCase() + ' — OFFICE OFFLINE';
    return 'HERMES API UNREACHABLE — OFFICE OFFLINE';
  }
  function handleApiStatus(d) {
    const online = !!(d && d.online);
    const was = apiUnreachable;
    apiUnreachable = !online;
    // refresh the chip with the CURRENT mode (mode may still be 'real' with a
    // cached roster while the API is down — the chip must then say Offline).
    renderPluginStatus((window.source && window.source.getMode) ? window.source.getMode() : 'simulated');
    if (!online && !was) {
      toast(apiOfflineToastText(d && d.reason));
      const note = document.getElementById('kanban-note');
      if (note) note.textContent = 'Hermes API unreachable — offline office (no agents).';
    } else if (online && was) {
      toast('HERMES API RECONNECTED');
    }
  }
  function renderPluginStatus(mode) {
    if (!statusEl) return;
    const hermes = !!(window.source && window.source.adapter === 'hermes');
    // 'real' only while the API is actually reachable; a cached roster behind a
    // dead API is still an offline office.
    const real = mode === 'real' && !apiUnreachable;
    const offline = !real && apiUnreachable && hermes;
    statusEl.classList.toggle('real', real);
    statusEl.classList.toggle('simulated', !real && !offline);
    if (statusLabel) statusLabel.textContent = real ? 'Plugin: Connected' : (offline ? 'Plugin: Offline' : 'Plugin: Simulated');
    statusEl.title = real ? 'Plugin status: connected to Hermes'
      : offline ? 'Plugin status: Hermes API unreachable — offline office'
      : 'Plugin status: simulation mode';
    // In live mode renderKanban owns the note (task count / empty). Offline we
    // say so explicitly rather than pretending.
    if (!real) {
      const note = document.getElementById('kanban-note');
      if (note) note.textContent = offline
        ? 'Hermes API unreachable — offline office (no agents).'
        : 'Simulated board — Hermes kanban not reachable.';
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
    agents, scene, camera, renderer, updateCamera, openMenu, startHandoff, getSysop, handoffState: () => handoffAnim, getLayout: () => layout, designMode: () => designMode, setDesignMode, getSelected: () => selectedItemId, findPath, findPathToTarget, itemDims, isBlocked: (cx, cz) => isBlocked(cx, cz), getBlocked: () => [...blocked], navVersion: () => navVersion, sourceMode: () => (window.source ? window.source.getMode() : 'none'), sourceState: () => (window.source ? window.source.getState() : null), cellScreenPos: (cx, cz) => {
      const v = new THREE.Vector3(cx - halfW + 0.5, 0, cz - halfH + 0.5);
      v.project(camera);
      return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
    }, camOrbit: () => ({ theta: orbit.theta, phi: orbit.phi, radius: orbit.radius, tx: orbit.target.x, tz: orbit.target.z }), camPos: () => ({ x: camera.position.x, y: camera.position.y, z: camera.position.z }), setCameraPreset, focusAgent, camState: () => (camAnim ? { t: +camAnim.t.toFixed(2), dur: camAnim.dur, to: [camAnim.to.target.x, camAnim.to.target.y, camAnim.to.target.z] } : null), followName: () => (followAgent ? followAgent.def.name : null),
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
    railOpen: () => railOpen,
  };


  // Reposition seat markers to their items each frame so discs follow dragged
  // or rotated chairs without needing an explicit sync call.
  function updateSeatMarkers() {
    if (!seatMarkerGroups.size) return;
    for (const [id, g] of seatMarkerGroups) {
      const item = itemById(Number(id));
      if (!item) continue;
      const c = footprintCenter(item);
      g.position.set(c.x, 0, c.z);
    }
  }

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
    updateCameraAnim(dt);
    if (!camAnim && !followAgent) applyDamping();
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
      if (stateBucket(a.state, a) === 'working') working++;
      else idle++;
    });
    const mode = (window.source && window.source.getMode) ? window.source.getMode() : 'simulated';
    // API-aware honesty: a cached roster behind a dead API is still offline,
    // and the suffix says WHY (timeout/unreachable/connecting/no profiles).
    const api = (window.source && window.source.getApiStatus) ? window.source.getApiStatus() : null;
    const hermes = !!(window.source && window.source.adapter === 'hermes');
    const unreachable = hermes && api && api.reachable === false;
    const connecting = hermes && (!api || api.reachable == null);
    const connected = mode === 'real' && !unreachable;
    let s = N + ' profiles · ' + working + ' working · ' + idle + ' idle · ' + (connected ? 'connected' : 'offline');
    if (!connected) {
      if (unreachable) s += ' · API unreachable';
      else if (connecting) s += ' · connecting…';
      else if (hermes) s += ' · no profiles';
      else s += ' · simulated';
    }
    sub.textContent = s;
    // Top-bar pixel status chips
    const cN = document.getElementById('chip-count');
    const cW = document.getElementById('chip-working');
    const cI = document.getElementById('chip-idle');
    const cU = document.getElementById('chip-undo');
    const cS = document.getElementById('chip-self');
    if (cN) cN.textContent = String(N);
    if (cW) cW.textContent = String(working);
    if (cI) cI.textContent = String(idle);
    if (cU) cU.textContent = '\u21b6 ' + undoStack.length + ' \u21b7 ' + redoStack.length;
    if (cS) cS.textContent = (window.source && window.source.selfName) ? 'P1 ' + window.source.selfName() : 'P1';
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
      railOpen: () => railOpen,
      railTab: () => railTab,
      // card D QA hooks: inject a contract event + inspect tool routing state
      emitEvent: (type, data) => applyEvent({ type, ts: Date.now(), data: data || {} }),
      toolClaims: () => Object.fromEntries(toolClaims),
      toolInstOf: (name) => { const a = agents.find(x => x.def.name === name); return a && a.toolInst ? Object.assign({}, a.toolInst) : null; },
      // retro pass hooks (retro-pixel verification)
      sfxState: () => window.__sfxState,
      prefs: () => Object.assign({}, prefs),
      setPref: (k, v) => { if (k in prefs) { prefs[k] = v; savePrefs(); if (k === 'crt') applyCrt(); if (k === 'pixelScale') { applyPixelScale(); applyPixelButton(); } if (k === 'sound') applySoundButton(); } },
      crtPresent: () => !!document.getElementById('crt'),
      bootHidden: () => !document.getElementById('boot') || document.getElementById('boot').hidden,
      bootKey: BOOT_KEY,
      sfx: (k) => sfx(k),
      railNavIndex: () => railNavIndex,
      railNavRows: () => railNavRows().map(r => r.className),
      // live data hooks (live adapter verification)
      sourceMode: () => (window.source && window.source.getMode) ? window.source.getMode() : 'none',
      feed: () => (window.source && window.source.messages) ? window.source.messages() : [],
      kanbanCols: () => KANBAN_COLS.slice(),
      taskCount: (col) => kanbanTasks.filter(t => t.col === col).length,
      // seat-acceptance hooks: assignSeat / seats / agentState
      assignSeat: (itemId, agent) => assignSeat(itemId, agent),
      releaseSeat: (itemId) => releaseSeat(itemId),
      seats: () => Object.assign({}, seats),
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
      setCamera: (theta, phi, radius, target) => {
        camAnim = null;
        followAgent = null;
        damp.theta = 0; damp.phi = 0; damp.tx = 0; damp.tz = 0;
        orbit.theta = theta;
        orbit.phi = phi;
        orbit.radius = radius;
        if (Array.isArray(target) && target.length >= 3) orbit.target.set(target[0], target[1], target[2]);
        updateCamera();
      },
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
      objectsView: () => objectsView,
      objectsDraft: () => (objectsDraft ? JSON.parse(JSON.stringify(objectsDraft)) : null),
      validateObjectConfig,
      applyObjectsDraft,
      seenTools: () => Array.from(seenToolNames),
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
