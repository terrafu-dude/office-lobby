/* Hermes Office — core: config, renderer, scene, lights, materials, grid math. */
window.OL = window.OL || {};
OL.core = (function () {
  'use strict';  const GRID_W = 26, GRID_H = 18;      // grid cells
  const CELL = 1.0;                      // world units per cell
  const FLOOR_Y = 0;
  const STORAGE_KEY = 'hermes-office-layout-v1';
  const app = document.getElementById('app');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a1d2b);
  scene.fog = new THREE.Fog(0x1a1d2b, 22, 46);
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
  const _shadowGeo = new THREE.PlaneGeometry(1, 1);
  const _shadowMat = new THREE.MeshBasicMaterial({ map: CONTACT_SHADOW_TEX, transparent: true, opacity: 0.35, depthWrite: false });
  function makeContactShadow(w, d) {
    const mesh = new THREE.Mesh(_shadowGeo, _shadowMat);
    mesh.scale.set(Math.max(0.1, w), Math.max(0.1, d), 1);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.02;
    mesh.renderOrder = 2;
    return mesh;
  }

  // ---------- Grid helpers ----------
  const halfW = GRID_W / 2, halfH = GRID_H / 2;
  function cellToWorld(cx, cz) { return { x: cx - halfW + 0.5, z: cz - halfH + 0.5 }; }
  function worldToCell(x, z) { return { cx: Math.round(x + halfW - 0.5), cz: Math.round(z + halfH - 0.5) }; }
  return {
    GRID_W, GRID_H, CELL, FLOOR_Y, STORAGE_KEY,
    renderer, scene, M, box, makeContactShadow, CONTACT_SHADOW_TEX,
    halfW, halfH, cellToWorld, worldToCell,
  };
})();