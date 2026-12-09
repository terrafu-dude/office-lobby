window.OL = window.OL || {};
OL.catalog = (function () {
  'use strict';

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
  let CATALOG_ART_OK = null;
  let ART_MISSING_WARNED = false;
  function noteArtMissing() {
    if (ART_MISSING_WARNED) return;
    ART_MISSING_WARNED = true;
    console.info('[catalog] art missing — rendering placeholders (check assets/catalog/)');
  }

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
    INSTANCE_DISPOSABLE.add(body.geometry);
    INSTANCE_DISPOSABLE.add(bodyMat);
    g.add(body);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(s[0] * 0.94, 0.05, s[2] * 0.94), capMat);
    cap.position.y = h + 0.025;
    cap.castShadow = true;
    INSTANCE_DISPOSABLE.add(cap.geometry);
    INSTANCE_DISPOSABLE.add(capMat);
    g.add(cap);
    g.userData.placeholder = true;
    return g;
  }

  const MODEL_BY_TYPE = {};   // 'm:<id>' -> catalog entry
  const MODEL_CACHE = {};     // obj path -> THREE.Mesh (shared geometry/material)
  const MODEL_PENDING = {};
  const INSTANCE_DISPOSABLE = new WeakSet();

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
    if (MODEL_CACHE[entry.obj]) return Promise.resolve(MODEL_CACHE[entry.obj]);
    if (MODEL_PENDING[entry.obj]) return MODEL_PENDING[entry.obj];
    const pending = new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', CATALOG_BASE + entry.obj, true);
      xhr.onload = () => {
        delete MODEL_PENDING[entry.obj];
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
      xhr.onerror = () => { delete MODEL_PENDING[entry.obj]; resolve(null); };
      xhr.send(null);
    });
    MODEL_PENDING[entry.obj] = pending;
    return pending;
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
      if (!mesh) { CATALOG_ART_OK = false; noteArtMissing(); return; }
      if (!ph.parent) return;
      ph.parent.remove(ph);
      disposeInstance(ph);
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
        INSTANCE_DISPOSABLE.add(tinted);
        o.material = tinted;
      }
    });
  }

  function disposeInstance(root) {
    if (!root || typeof root.traverse !== 'function') return;
    root.traverse((o) => {
      if (!o.isMesh) return;
      if (o.geometry && INSTANCE_DISPOSABLE.has(o.geometry)) o.geometry.dispose();
      const m = o.material;
      if (m && INSTANCE_DISPOSABLE.has(m)) m.dispose();
      else if (Array.isArray(m)) {
        for (let i = 0; i < m.length; i++) {
          if (m[i] && INSTANCE_DISPOSABLE.has(m[i])) m[i].dispose();
        }
      }
    });
  }

  function registerTypes(types) {
    if (CATALOG && Array.isArray(CATALOG.models)) {
      CATALOG.models.forEach((e) => {
        const type = 'm:' + e.id;
        MODEL_BY_TYPE[type] = e;
        types[type] = {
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
  }

  return {
    data: CATALOG,
    modelByType: MODEL_BY_TYPE,
    modelCache: MODEL_CACHE,
    buildPlaceholder: buildPlaceholder,
    buildModelItem: buildModelItem,
    disposeInstance: disposeInstance,
    registerTypes: registerTypes,
  };
})();
