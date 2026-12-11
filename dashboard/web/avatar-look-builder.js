/*
 * ModularAvatarBuilder — renders look schema v2 documents (look-schema.js)
 * through the AvatarBuilder seam (avatar-builder.js). Registered as the
 * seam's DEFAULT builder, so the modular path is what the app actually
 * runs; MonolithicGLBAvatarBuilder stays available via use('monolithic-glb').
 *
 * Strategy (no new art yet — the feature must be testable against the
 * existing monolithic GLBs):
 *   1. Load the look's `base` body through Crew.load (same URL convention,
 *      cache, and payload as the monolithic path — AvatarBuilder.urlFor).
 *   2. Deep-clone the scene and compose on top of the clone:
 *      - hair.color  -> repaint the baked hair palette texel (foundry
 *                        semantic index 1) in a regenerated CanvasTexture and
 *                        swap the material. If the requested color equals the
 *                        baked texel, NOTHING happens — the render stays
 *                        byte-identical to today's monolithic path.
 *      - hair.style  -> placeholder part meshes on the Head socket
 *                        ('default' = baked sculpt, no attachment).
 *      - accessories -> placeholder part meshes from the registry below on
 *                        their rig socket; unknown items warn-once + skip.
 *      - build       -> bulk multiplies Torso/ArmL/ArmR/ThighL/ThighR node
 *                        scale x/z; height becomes the handle's targetHeight
 *                        (applyCrewModel normalizes the whole instance).
 *   3. Return an AvatarHandle with the seam's ref semantics: retain ->
 *      Crew.retain(base), release/dispose drop refs and at 0 Crew.release +
 *      dispose ONLY this handle's own allocations (regenerated texture /
 *      material, placeholder geometry/material). Cloned meshes share the
 *      base's geometry/material by reference and are never disposed here —
 *      the Crew cache owns those (same contract as the monolithic handle).
 *
 * Placeholder art is procedural boxes/spheres positioned relative to the rig
 * sockets (Head joint at y=1.265, torso 0.29–0.84, etc. — see
 * docs/avatar-modularity-spike.md §1). They are stand-ins so the schema,
 * composition, and migration are testable end-to-end; real voxel parts
 * replace the HAIR_PLACEHOLDERS / ACCESSORY_PLACEHOLDERS tables later
 * without touching this file's composition logic.
 */
(function (global) {
  'use strict';

  var CREW_DIR = 'assets/crew/';

  // Foundry palette texel geometry (tools/foundry.py: 32x32 RGBA atlas,
  // row-major, semantic order skin hair eye mouth shirt shirt2 pants shoes
  // glasses headset). Hair = index 1.
  var PALETTE_SIZE = 32;
  var HAIR_TEXEL_INDEX = 1;

  // Placeholder hair parts, attached to the Head socket. Offsets are
  // socket-relative; the Head joint sits at y=1.265 and the head voxels
  // run ~0.30 up from it, so caps land around +0.27..0.30.
  var HAIR_PLACEHOLDERS = {
    buzz:     [{ shape: 'box', size: [0.30, 0.05, 0.30], offset: [0, 0.27, 0] }],
    crop:     [{ shape: 'box', size: [0.32, 0.09, 0.32], offset: [0, 0.28, 0] }],
    bun:      [{ shape: 'box', size: [0.32, 0.09, 0.32], offset: [0, 0.28, 0] },
               { shape: 'sphere', size: [0.16, 0, 0], offset: [0, 0.36, -0.05] }],
    ponytail: [{ shape: 'box', size: [0.32, 0.09, 0.32], offset: [0, 0.28, 0] },
               { shape: 'box', size: [0.09, 0.26, 0.09], offset: [0, 0.13, -0.17] }],
    long:     [{ shape: 'box', size: [0.32, 0.09, 0.32], offset: [0, 0.28, 0] },
               { shape: 'box', size: [0.30, 0.28, 0.12], offset: [0, 0.13, -0.12] }],
  };

  // Accessory part registry — the foundry accessory vocabulary (cap,
  // glasses, headset, tie, scarf, beard). Each entry: canonical socket,
  // placeholder shape/color/offset. The look's slot must match the entry's
  // canonical slot, else the item is skipped with a warn-once (prevents
  // parts floating at the wrong socket while art is placeholder-grade).
  var ACCESSORY_PLACEHOLDERS = {
    cap:     { slot: 'Head',  shape: 'box', size: [0.30, 0.10, 0.30], color: '#3a3f4a', offset: [0, 0.30, 0] },
    glasses: { slot: 'Head',  shape: 'box', size: [0.26, 0.05, 0.05], color: '#26282e', offset: [0, 0.15, 0.15] },
    headset: { slot: 'Head',  shape: 'box', size: [0.07, 0.12, 0.26], color: '#34383f', offset: [0.15, 0.15, 0] },
    beard:   { slot: 'Head',  shape: 'box', size: [0.24, 0.10, 0.08], color: '#5a4632', offset: [0, 0.05, 0.14] },
    tie:     { slot: 'Torso', shape: 'box', size: [0.07, 0.22, 0.03], color: '#93304a', offset: [0, 0.02, 0.17] },
    scarf:   { slot: 'Torso', shape: 'box', size: [0.34, 0.08, 0.34], color: '#b3542e', offset: [0, 0.24, 0] },
  };

  // Nodes whose x/z scale carries `bulk` (torso, arms, thighs — shins hang
  // off the thigh nodes and follow). The head is deliberately untouched.
  var BULK_NODES = ['Torso', 'ArmL', 'ArmR', 'ThighL', 'ThighR'];

  var warned = {};
  function warnOnce(key, msg) {
    if (!warned[key]) { warned[key] = true; console.warn(msg); }
  }

  // In-flight dedupe for base-body loads. Crew.load caches only AFTER a parse
  // resolves, so two builds started in the same tick for the same base would
  // fetch+parse twice (and orphan the first model). The app boots every agent
  // in one burst, so this map closes that window; once a load resolves, the
  // Crew cache takes over.
  var LOADING = {};
  function loadBase(url) {
    if (LOADING[url]) return LOADING[url];
    var p = global.Crew.load(url).then(
      function (m) { delete LOADING[url]; return m; },
      function (e) { delete LOADING[url]; throw e; }
    );
    LOADING[url] = p;
    return p;
  }

  function round3(n) { return Math.round(n * 1000) / 1000; }

  function hex2(n) {
    var s = (n & 0xff).toString(16);
    return s.length < 2 ? '0' + s : s;
  }

  /* First mesh material's map = the baked palette atlas (one atlas per GLB,
   * every body material shares it). */
  function findPaletteTexture(root) {
    var found = null;
    root.traverse(function (o) {
      if (!found && o.isMesh && o.material && o.material.map) found = o.material.map;
    });
    return found;
  }

  /* Repaint palette texel `idx` with `hex` on a COPY of the texture.
   * Returns the new CanvasTexture, or null when no repaint is needed
   * (requested color == baked texel) or the texture is unreadable
   * (non-32px image, no canvas API, tainted read) — callers treat null as
   * "keep the baked path". The original texture is never mutated. */
  function recolorTexel(tex, idx, hex) {
    var T = global.THREE;
    if (!tex || !tex.image) return null;
    var img = tex.image;
    if (img.width !== PALETTE_SIZE || img.height !== PALETTE_SIZE) {
      warnOnce('palette-size',
        '[avatar-look] palette texture is ' + img.width + 'x' + img.height +
        ' (expected ' + PALETTE_SIZE + 'x' + PALETTE_SIZE + ') — hair color ignored');
      return null;
    }
    var doc = global.document;
    if (!doc || typeof doc.createElement !== 'function') return null;
    var canvas = doc.createElement('canvas');
    canvas.width = PALETTE_SIZE;
    canvas.height = PALETTE_SIZE;
    var ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    var px = idx % PALETTE_SIZE, py = Math.floor(idx / PALETTE_SIZE);
    var data;
    try { data = ctx.getImageData(px, py, 1, 1); } catch (e) { return null; }
    if (hex2(data.data[0]) + hex2(data.data[1]) + hex2(data.data[2]) ===
        hex.replace('#', '').toLowerCase()) {
      return null; // already the wanted color — keep the baked texture
    }
    ctx.fillStyle = hex;
    ctx.fillRect(px, py, 1, 1);
    var nt = new T.CanvasTexture(canvas);
    nt.flipY = false;
    nt.magFilter = T.NearestFilter;
    nt.minFilter = T.NearestFilter;
    nt.generateMipmaps = false;
    nt.wrapS = T.ClampToEdgeWrapping;
    nt.wrapT = T.ClampToEdgeWrapping;
    if ('colorSpace' in nt && T.SRGBColorSpace) nt.colorSpace = T.SRGBColorSpace;
    nt.needsUpdate = true;
    return nt;
  }

  /* Attach placeholder part meshes to a rig socket node. Geometry/material
   * are pushed to `owned` (disposed when the handle's refs hit 0). */
  function attachPlaceholders(root, socketName, defs, material, owned) {
    var T = global.THREE;
    var socket = root.getObjectByName(socketName);
    if (!socket) {
      warnOnce('socket:' + socketName,
        '[avatar-look] rig socket "' + socketName + '" not found — part skipped');
      return;
    }
    for (var i = 0; i < defs.length; i++) {
      var def = defs[i];
      var geo;
      if (def.shape === 'sphere') {
        geo = new T.SphereGeometry(def.size[0] / 2, 8, 6);
      } else {
        geo = new T.BoxGeometry(def.size[0], def.size[1], def.size[2]);
      }
      owned.push(geo);
      var m = new T.Mesh(geo, material);
      m.name = 'look-part';
      m.userData.isLookPart = true;
      if (m.position && def.offset) {
        m.position.set(def.offset[0], def.offset[1], def.offset[2]);
      }
      socket.add(m);
    }
  }

  /*
   * build(look) -> Promise<AvatarHandle>. `look` is a raw v2 document;
   * normalize() decides validity (rejects unusable documents instead of
   * half-rendering them). Rejects when the base body cannot load — the
   * app-level caller fails soft (procedural fallback) exactly as it does
   * for a failed monolithic load today.
   */
  function build(look) {
    var LS = global.LookSchema;
    if (!LS) return Promise.reject(new Error('ModularAvatarBuilder: LookSchema not available'));
    var L = LS.normalize(look);
    if (!L) return Promise.reject(new Error('ModularAvatarBuilder: invalid look document'));
    if (!global.Crew) return Promise.reject(new Error('ModularAvatarBuilder: Crew loader not available'));
    if (!global.THREE) return Promise.reject(new Error('ModularAvatarBuilder: THREE not available'));
    var T = global.THREE;

    var url = global.AvatarBuilder.urlFor(L.base);
    return loadBase(url).then(function (base) {
      var composed = base.scene.clone(true);
      var owned = []; // this handle's own allocations (disposed at 0 refs)

      // --- hair color (palette texel repaint) ---
      if (L.hair.color) {
        var newTex = recolorTexel(findPaletteTexture(composed), HAIR_TEXEL_INDEX, L.hair.color);
        if (newTex) {
          owned.push(newTex);
          var mat = new T.MeshLambertMaterial({ map: newTex, color: 0xffffff, flatShading: true });
          owned.push(mat);
          composed.traverse(function (o) { if (o.isMesh) o.material = mat; });
        }
        // newTex null => color already baked (or palette unreadable): keep as-is
      }

      // --- hair style (placeholder part; 'default' = baked sculpt) ---
      if (L.hair.style !== 'default' && HAIR_PLACEHOLDERS[L.hair.style]) {
        var hairColor = L.hair.color || '#7a3b2e';
        var hairMat = new T.MeshLambertMaterial({
          color: new T.Color(hairColor), flatShading: true,
        });
        owned.push(hairMat);
        attachPlaceholders(composed, 'Head', HAIR_PLACEHOLDERS[L.hair.style], hairMat, owned);
      } else if (L.hair.style !== 'default') {
        warnOnce('hair-style-part:' + L.hair.style,
          '[avatar-look] no hair part art for style "' + L.hair.style + '" — baked sculpt kept');
      }

      // --- accessories ---
      for (var i = 0; i < L.accessories.length; i++) {
        var acc = L.accessories[i];
        var def = ACCESSORY_PLACEHOLDERS[acc.item];
        if (!def) {
          warnOnce('acc-unknown:' + acc.item,
            '[avatar-look] unknown accessory "' + acc.item + '" — skipped');
          continue;
        }
        if (def.slot !== acc.slot) {
          warnOnce('acc-slot-mismatch:' + acc.item,
            '[avatar-look] accessory "' + acc.item + '" belongs on ' + def.slot +
            ', not ' + acc.slot + ' — skipped');
          continue;
        }
        var accMat = new T.MeshLambertMaterial({
          color: new T.Color(def.color), flatShading: true,
        });
        owned.push(accMat);
        attachPlaceholders(composed, acc.slot, [def], accMat, owned);
      }

      // --- build proportions ---
      var preset = LS.BUILD_PRESETS[L.build.variant] || LS.BUILD_PRESETS.standard;
      var effHeight = round3(preset.height * L.build.height);
      var effBulk = round3(preset.bulk * L.build.bulk);
      if (effBulk !== 1) {
        for (var b = 0; b < BULK_NODES.length; b++) {
          var node = composed.getObjectByName(BULK_NODES[b]);
          if (node && node.scale) { node.scale.x = effBulk; node.scale.z = effBulk; }
        }
      }

      var payload = {
        scene: composed,
        clips: base.clips,
        height: base.height,                 // body height for normalization
        size: base.size,
        targetHeight: round3(1.8 * effHeight), // applyCrewModel scales the whole instance
      };

      var refs = 0;
      var disposed = false;
      function disposeOwned() {
        if (disposed) return;
        disposed = true;
        for (var k = 0; k < owned.length; k++) {
          if (owned[k] && typeof owned[k].dispose === 'function') owned[k].dispose();
        }
        owned.length = 0;
      }
      function dropOne() {
        refs--;
        global.Crew.release(base);
        if (refs === 0) disposeOwned();
      }

      return {
        kind: 'modular',
        look: L,                 // the normalized document (canonical form)
        modelName: L.base,
        url: url,
        model: payload,
        retain: function () { refs++; return global.Crew.retain(base); },
        release: function () {
          if (refs <= 0) return false;
          dropOne();
          return true;
        },
        // Destroy: drop every ref this handle holds, then reclaim the handle's
        // own allocations (idempotent). dispose() on a never-retained handle
        // still disposes owned — callers that build-and-don't-install must not
        // leak placeholder geometry.
        dispose: function () { while (refs > 0) dropOne(); disposeOwned(); },
      };
    });
  }

  var ModularAvatarBuilder = { id: 'modular', build: build };

  if (global.AvatarBuilder) {
    // asDefault: the modular path composes the default look to a
    // byte-equivalent render of the monolithic one (no recolor, no parts,
    // bulk 1, targetHeight 1.8), so making it the default changes nothing
    // visually while putting the feature on the live path.
    global.AvatarBuilder.register(ModularAvatarBuilder, { asDefault: true });
  } else {
    warnOnce('no-seam',
      '[avatar-look] AvatarBuilder seam not found — modular builder not registered');
  }

  global.ModularAvatarBuilder = ModularAvatarBuilder;
  // Diagnostics / future designer UI: the part tables live here.
  ModularAvatarBuilder._parts = {
    hair: HAIR_PLACEHOLDERS,
    accessories: ACCESSORY_PLACEHOLDERS,
  };
})(typeof window !== 'undefined' ? window : globalThis);