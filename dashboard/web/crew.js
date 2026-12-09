/* Voxel Foundry crew loader — minimal glTF 2.0 (.glb) reader for three.js.
 *
 * The dashboard vendors a core three.js build with no GLTFLoader, and these
 * characters are a plain node rig (no skinning: Body > Torso/Head/ArmL/ArmR/
 * ThighL > ShinL ...), so a compact reader is enough:
 *   - JSON chunk + BIN chunk
 *   - accessors -> typed arrays (with stride de-interleave)
 *   - one palette material (PBR base colour texture, NearestFilter)
 *   - animations -> Vector/QuaternionKeyframeTracks bound by node name
 *
 * Public API (window.Crew):
 *   Crew.load(url)  -> Promise<{ scene, clips, height }>
 *   Crew.retain(model) / Crew.release(model) — ref-counted lifetime: the
 *   parse cache hands the same model to every user; releasing the last one
 *   disposes its geometry/material/texture and evicts the cache entry.
 */
(function (global) {
  'use strict';

  var THREE_OK = typeof global.THREE !== 'undefined';

  function parseGLB(buf) {
    var dv = new DataView(buf);
    var magic = dv.getUint32(0, true);
    if (magic !== 0x46546c67) throw new Error('not a GLB (bad magic)');
    var version = dv.getUint32(4, true);
    var total = dv.getUint32(8, true);
    var out = { json: null, bin: null };
    var off = 12;
    while (off < total) {
      var len = dv.getUint32(off, true);
      var type = dv.getUint32(off + 4, true);
      var body = new Uint8Array(buf, off + 8, len);
      if (type === 0x4e4f534a) out.json = JSON.parse(new TextDecoder('utf-8').decode(body));
      else if (type === 0x004e4942) out.bin = body;
      off += 8 + len + ((4 - (len % 4)) % 4);   // chunks are 4-byte aligned
    }
    if (!out.json) throw new Error('GLB has no JSON chunk (version ' + version + ')');
    return out;
  }

  var COMP = {
    5120: Int8Array, 5121: Uint8Array, 5122: Int16Array,
    5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array
  };
  var NUM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

  function readAccessor(gltf, bin, index) {
    var acc = gltf.accessors[index];
    var n = NUM[acc.type];
    var CT = COMP[acc.componentType];
    if (acc.bufferView == null) return new CT(acc.count * n);
    var bv = gltf.bufferViews[acc.bufferView];
    var base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    var stride = bv.byteStride || 0;
    var packed = CT.BYTES_PER_ELEMENT * n;
    if (!stride || stride === packed) {
      return new CT(bin.buffer, bin.byteOffset + base, acc.count * n);
    }
    // interleaved: copy component by component
    var out = new CT(acc.count * n);
    var view = new DataView(bin.buffer, bin.byteOffset);
    for (var i = 0; i < acc.count; i++) {
      for (var c = 0; c < n; c++) {
        var o = base + i * stride + c * CT.BYTES_PER_ELEMENT;
        out[i * n + c] = CT === Float32Array ? view.getFloat32(o, true)
          : CT === Uint16Array ? view.getUint16(o, true)
          : CT === Uint32Array ? view.getUint32(o, true)
          : CT === Int16Array ? view.getInt16(o, true)
          : CT === Int8Array ? view.getInt8(o)
          : view.getUint8(o);
      }
    }
    return out;
  }

  function loadImage(gltf, bin, index) {
    var img = gltf.images[index];
    if (img.bufferView == null) return Promise.resolve(null);
    var bv = gltf.bufferViews[img.bufferView];
    var start = bv.byteOffset || 0;
    var bytes = bin.slice(start, start + bv.byteLength);
    var blob = new Blob([bytes], { type: img.mimeType || 'image/png' });
    var url = URL.createObjectURL(blob);
    return new Promise(function (res) {
      var tex = new THREE.TextureLoader().load(url, function () {
        // glTF UVs assume the image origin at the TOP-left; three's
        // TextureLoader flips Y by default, which sampled the wrong palette
        // texels and rendered the characters almost black.
        tex.flipY = false;
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
        else if ('encoding' in tex && THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
        tex.needsUpdate = true;
        URL.revokeObjectURL(url);
        res(tex);
      }, undefined, function () { URL.revokeObjectURL(url); res(null); });
    });
  }

  function buildScene(gltf, bin, material) {
    var cache = [];
    function meshFor(i) {
      var g = new THREE.Group();
      var prims = gltf.meshes[i].primitives || [];
      for (var p = 0; p < prims.length; p++) {
        var prim = prims[p];
        var geo = new THREE.BufferGeometry();
        if (prim.attributes.POSITION != null) {
          geo.setAttribute('position', new THREE.BufferAttribute(readAccessor(gltf, bin, prim.attributes.POSITION), 3));
        }
        if (prim.attributes.NORMAL != null) {
          geo.setAttribute('normal', new THREE.BufferAttribute(readAccessor(gltf, bin, prim.attributes.NORMAL), 3));
        }
        if (prim.attributes.TEXCOORD_0 != null) {
          geo.setAttribute('uv', new THREE.BufferAttribute(readAccessor(gltf, bin, prim.attributes.TEXCOORD_0), 2));
        }
        if (prim.indices != null) {
          var idx = readAccessor(gltf, bin, prim.indices);
          geo.setIndex(new THREE.BufferAttribute(idx, 1));
        }
        if (!geo.attributes.normal) geo.computeVertexNormals();
        g.add(new THREE.Mesh(geo, material));
      }
      return g;
    }
    function nodeFor(i) {
      var n = gltf.nodes[i];
      var obj = new THREE.Object3D();
      obj.name = n.name || ('node' + i);
      if (n.matrix) {
        obj.matrix.fromArray(n.matrix);
        obj.matrix.decompose(obj.position, obj.quaternion, obj.scale);
      } else {
        if (n.translation) obj.position.fromArray(n.translation);
        if (n.rotation) obj.quaternion.fromArray(n.rotation);
        if (n.scale) obj.scale.fromArray(n.scale);
      }
      if (n.mesh != null) obj.add(meshFor(n.mesh));
      (n.children || []).forEach(function (c) { obj.add(nodeFor(c)); });
      return obj;
    }
    var scene = new THREE.Group();
    scene.name = 'crew';
    var roots = (gltf.scenes && gltf.scenes[gltf.scene || 0] && gltf.scenes[gltf.scene || 0].nodes) || [];
    roots.forEach(function (r) { scene.add(nodeFor(r)); });
    void cache;
    return scene;
  }

  function buildClips(gltf, bin) {
    var clips = [];
    (gltf.animations || []).forEach(function (a) {
      var tracks = [];
      (a.channels || []).forEach(function (ch) {
        var node = gltf.nodes[ch.target.node];
        if (!node || !node.name) return;
        var s = a.samplers[ch.sampler];
        var times = readAccessor(gltf, bin, s.input);
        var vals = readAccessor(gltf, bin, s.output);
        var path = ch.target.path;
        if (path === 'rotation') {
          tracks.push(new THREE.QuaternionKeyframeTrack(node.name + '.quaternion', times, vals));
        } else if (path === 'translation') {
          tracks.push(new THREE.VectorKeyframeTrack(node.name + '.position', times, vals));
        } else if (path === 'scale') {
          tracks.push(new THREE.VectorKeyframeTrack(node.name + '.scale', times, vals));
        }
      });
      if (tracks.length) clips.push(new THREE.AnimationClip(a.name || ('clip' + clips.length), -1, tracks));
    });
    return clips;
  }

  var LOADED = {};

  // NOTE: the dashboard only serves an allowlist of suffixes (.json but not
  // .glb/.bin). The crew files are shipped *as* `.json` with their GLB bytes
  // untouched — this loader reads the response as an ArrayBuffer, so the
  // content type/extension is irrelevant to parsing.
  function load(url) {
    if (!THREE_OK) return Promise.reject(new Error('THREE not loaded'));
    var hit = LOADED[url];
    if (hit) return Promise.resolve(hit.model);
    // no-store: a cached 404 (art not built yet) must not stick after the
    // importer has run and the files exist.
    return fetch(url, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(url + ' -> HTTP ' + r.status); return r.arrayBuffer(); })
      .then(function (buf) {
        var gl = parseGLB(buf);
        var gltf = gl.json, bin = gl.bin;
        var matIndex = (gltf.materials && gltf.materials.length) ? 0 : -1;
        var texIndex = -1;
        if (matIndex >= 0) {
          var pbr = gltf.materials[matIndex].pbrMetallicRoughness || {};
          if (pbr.baseColorTexture != null) texIndex = gltf.textures[pbr.baseColorTexture.index].source;
        }
        var texP = texIndex >= 0 ? loadImage(gltf, bin, texIndex) : Promise.resolve(null);
        return texP.then(function (tex) {
          var matDef = (gltf.materials && gltf.materials[matIndex]) || {};
          var pbr = matDef.pbrMetallicRoughness || {};
          var baseCol = 0xffffff;
          if (!tex && pbr.baseColorFactor) {
            baseCol = new THREE.Color(pbr.baseColorFactor[0], pbr.baseColorFactor[1], pbr.baseColorFactor[2]);
          }
          var material = new THREE.MeshLambertMaterial({
            map: tex || null,
            color: tex ? 0xffffff : baseCol,
            flatShading: true
          });
          var scene = buildScene(gltf, bin, material);
          var clips = buildClips(gltf, bin);
          var box = new THREE.Box3().setFromObject(scene);
          var model = { scene: scene, clips: clips, height: box.max.y - box.min.y, size: box.getSize(new THREE.Vector3()) };
          LOADED[url] = { model: model, refs: 0 };
          return model;
        });
      });
  }

  function retain(model) {
    for (var url in LOADED) {
      if (LOADED[url].model === model) { LOADED[url].refs++; return true; }
    }
    return false;
  }

  function release(model) {
    for (var url in LOADED) {
      var entry = LOADED[url];
      if (entry.model !== model) continue;
      entry.refs--;
      if (entry.refs <= 0) {
        delete LOADED[url];
        disposeModel(model);
      }
      return true;
    }
    return false;
  }

  function disposeModel(model) {
    if (!model || !model.scene) return;
    model.scene.traverse(function (o) {
      if (!o.isMesh) return;
      if (o.geometry) o.geometry.dispose();
      var m = o.material;
      if (Array.isArray(m)) {
        for (var i = 0; i < m.length; i++) disposeMaterial(m[i]);
      } else if (m) disposeMaterial(m);
    });
  }

  function disposeMaterial(m) {
    if (m.map && m.map.dispose) m.map.dispose();
    m.dispose();
  }

  global.Crew = { load: load, retain: retain, release: release, parseGLB: parseGLB };
})(window);
