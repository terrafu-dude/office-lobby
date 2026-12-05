/*
 * objects.js — office object state machine core (Objects A, epic t_790f4afc).
 *
 * Every placed furniture instance runs a small state machine:
 *
 *     idle → interacting (one-shot) → active (loop, until released) → idle
 *
 * driven by `assets/object-config.json` (schema v1: {version, objects}).
 * A procedural animation runtime executes per-state anim recipes:
 *
 *   - door_open / door_close — hinged rotation of the instance group about a
 *     pivot derived from the model's bounding box (the bbox min-x edge,
 *     mid-depth; the door recipe puts the handle on the opposite edge).
 *     ~90° open, ease in/out, interruptible (re-targets from the current
 *     angle). The final transform at θ=0 is exactly the placement transform,
 *     so closing restores the door flush.
 *   - pulse — generic looped emissive + scale pulse (active-state feedback).
 *   - none — no animation.
 *
 * Unknown anim names are a no-op with a single console.warn per name.
 *
 * Integration (app.js, minimal hooks): registerInstance/unregisterInstance at
 * the furnitureGroups add/remove points, tick(dt) from the render loop, and
 * objectKeyForItem() in rebuildInteractables() so config-matched role-null
 * items (the door) become interactables. NO tool routing (card D), NO screen
 * visuals (card C) — config fields for those are parsed but inert here.
 *
 * Loaded before app.js (see index.html). Plain IIFE, no build step, CC0-1.0.
 */
(function () {
  'use strict';

  const CONFIG_URL = 'assets/object-config.json';

  // Built-in fallback when object-config.json is absent or invalid: no objects
  // configured → the scene behaves exactly as it did before this module.
  const DEFAULT_CONFIG = { version: 1, objects: {} };

  const STATES = ['idle', 'interacting', 'active'];
  const DEFAULT_INTERACTING_DURATION = 1.2;  // seconds; one-shot → active
  const DEFAULT_POSE_DURATION = 1.2;         // seconds; door hinge travel
  const OPEN_ANGLE = Math.PI / 2;            // ~90° door swing
  const PULSE_PERIOD = 1.1;                  // seconds per pulse cycle
  const PULSE_SCALE_AMP = 0.05;              // ±5% scale
  const PULSE_COLOR = 0x35e0c8;              // teal glow

  const UP = (typeof THREE !== 'undefined') ? new THREE.Vector3(0, 1, 0) : null;

  let config = DEFAULT_CONFIG;
  const instances = new Map();   // instance id → record
  const warnedAnims = {};        // unknown anim names, warned once each

  // ---------- config (D2: schema v1) ----------

  const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  function normalizeConfig(raw) {
    if (!isPlainObject(raw) || raw.version !== 1 || !isPlainObject(raw.objects)) return null;
    const objects = {};
    for (const key of Object.keys(raw.objects)) {
      const o = raw.objects[key];
      if (!isPlainObject(o)) continue;
      const src = isPlainObject(o.states) ? o.states : {};
      const states = {};
      for (const st of STATES) {
        const s = isPlainObject(src[st]) ? src[st] : {};
        states[st] = {
          anim: typeof s.anim === 'string' ? s.anim : 'none',
          duration: (typeof s.duration === 'number' && s.duration > 0) ? s.duration : null,
          loop: s.loop === true,
        };
      }
      objects[key] = {
        label: typeof o.label === 'string' ? o.label : key,
        match: isPlainObject(o.match) ? o.match : {},
        tools: Array.isArray(o.tools) ? o.tools.filter((t) => typeof t === 'string') : [],
        states,
      };
    }
    return { version: 1, objects };
  }

  // configure(configObj) — replace the live config. Invalid input is rejected
  // (previous config kept). Existing instances keep their current object key;
  // re-matching happens on the next register/rebuild.
  function configure(configObj) {
    const normalized = normalizeConfig(configObj);
    if (!normalized) {
      console.warn('[objects] configure(): invalid config (need {version:1, objects:{…}}) — kept previous config');
      return false;
    }
    config = normalized;
    return true;
  }

  function loadConfig() {
    let xhr;
    try {
      xhr = new XMLHttpRequest();
      xhr.open('GET', CONFIG_URL, false); // sync: instances register while app.js parses
      xhr.send(null);
    } catch (e) {
      console.warn('[objects] failed to load ' + CONFIG_URL + ': ' + e.message + ' — using built-in defaults');
      return;
    }
    if (xhr.status !== 200) {
      console.info('[objects] ' + CONFIG_URL + ' absent (' + xhr.status + ') — using built-in defaults (no animated objects)');
      return;
    }
    let parsed;
    try { parsed = JSON.parse(xhr.responseText); }
    catch (e) {
      console.warn('[objects] ' + CONFIG_URL + ' is not valid JSON — using built-in defaults');
      return;
    }
    const normalized = normalizeConfig(parsed);
    if (normalized) config = normalized;
    else console.warn('[objects] ' + CONFIG_URL + ' invalid — using built-in defaults');
  }

  // ---------- matching / lookup ----------

  // Object key for a layout item: match `match.catalogId` against the item's
  // catalog id (layout types are `m:<catalogId>`; legacy types match as-is).
  function objectKeyForItem(item) {
    if (!item || !item.type) return null;
    const t = String(item.type);
    const catalogId = t.indexOf('m:') === 0 ? t.slice(2) : t;
    for (const key of Object.keys(config.objects)) {
      const m = config.objects[key].match;
      if (typeof m.catalogId === 'string' && m.catalogId === catalogId) return key;
    }
    return null;
  }

  function labelFor(key) {
    const o = config.objects[key];
    return o ? o.label : key;
  }

  // objectForTool(toolName) — first configured object whose `tools` list
  // contains the tool name (routing itself is card D; this is the lookup).
  function objectForTool(toolName) {
    if (typeof toolName !== 'string') return null;
    for (const key of Object.keys(config.objects)) {
      if (config.objects[key].tools.indexOf(toolName) !== -1) return key;
    }
    return null;
  }

  // ---------- instances ----------

  // registerInstance(layoutItem, group) — the scene group is required to
  // animate; without it the state machine still tracks but recipes no-op.
  function registerInstance(layoutItem, group) {
    if (!layoutItem || layoutItem.id == null) return null;
    const inst = {
      id: layoutItem.id,
      item: layoutItem,
      group: group || null,
      key: objectKeyForItem(layoutItem),  // object key or null (unconfigured)
      state: 'idle',
      timer: 0,          // remaining interacting time (auto → active)
      theta: 0,          // current hinge angle from placement
      pose: null,        // active hinge tween
      pulse: null,       // active pulse driver
    };
    instances.set(inst.id, inst);
    return inst;
  }

  function unregisterInstance(id) {
    const inst = instances.get(id);
    if (!inst) return false;
    stopPulse(inst);
    instances.delete(id);
    return true;
  }

  function stateOf(instanceId) {
    const inst = instances.get(instanceId);
    return inst ? inst.state : null;
  }

  // list() — debug/QA helper: [{id, key, state, theta}] for every instance.
  function list() {
    const out = [];
    instances.forEach((inst) => out.push({
      id: inst.id, key: inst.key, state: inst.state, theta: +inst.theta.toFixed(3),
    }));
    return out;
  }

  // ---------- state machine ----------

  function setState(instanceId, state) {
    const inst = instances.get(instanceId);
    if (!inst) {
      console.warn('[objects] setState: unknown instance id ' + instanceId);
      return false;
    }
    if (STATES.indexOf(state) === -1) {
      console.warn('[objects] setState: invalid state "' + state + '" (idle|interacting|active)');
      return false;
    }
    enterState(inst, state);
    return true;
  }

  function enterState(inst, state) {
    inst.state = state;
    inst.timer = 0;
    const obj = inst.key ? config.objects[inst.key] : null;
    const sc = (obj && isPlainObject(obj.states[state]))
      ? obj.states[state]
      : { anim: 'none', duration: null, loop: false };

    // interacting is one-shot: after its duration the object goes active and
    // stays active until released back to idle.
    if (state === 'interacting') {
      inst.timer = (typeof sc.duration === 'number' && sc.duration > 0)
        ? sc.duration
        : DEFAULT_INTERACTING_DURATION;
    }

    stopPulse(inst);
    playAnim(inst, sc);
  }

  // ---------- animation runtime (procedural only) ----------

  const KNOWN_ANIMS = { door_open: true, door_close: true, pulse: true, none: true };

  function playAnim(inst, sc) {
    const name = sc.anim;
    if (!name || name === 'none') { inst.pose = null; return; }
    if (!KNOWN_ANIMS[name]) {
      if (!warnedAnims[name]) {
        warnedAnims[name] = true;
        console.warn('[objects] unknown animation "' + name + '" — no-op');
      }
      inst.pose = null;
      return;
    }
    if (name === 'pulse') { startPulse(inst); return; }
    // hinge pose anims: door_open swings to ~90°, door_close back to 0°
    startPose(inst, name === 'door_open' ? OPEN_ANGLE : 0,
      (typeof sc.duration === 'number' && sc.duration > 0) ? sc.duration : DEFAULT_POSE_DURATION);
  }

  const easeInOutCubic = (t) =>
    t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  // Bounding box of a group's meshes in GROUP-local space (mesh scales and
  // any group transform accounted for). null when the group has no meshes.
  function localBox(group) {
    if (typeof THREE === 'undefined') return null;
    group.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
    const box = new THREE.Box3();
    const tmp = new THREE.Matrix4();
    const v = new THREE.Vector3();
    let any = false;
    group.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      tmp.multiplyMatrices(inv, o.matrixWorld);
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? bb.max.x : bb.min.x,
              i & 2 ? bb.max.y : bb.min.y,
              i & 4 ? bb.max.z : bb.min.z);
        v.applyMatrix4(tmp);
        box.expandByPoint(v);
      }
      any = true;
    });
    return any ? box : null;
  }

  // startPose — hinge tween from the current angle to targetTheta. The pivot
  // is the bbox min-x edge at mid-depth (group-local); the group rotates about
  // the world-vertical line through the pivot's world position, so the hinge
  // stays put while the free edge swings. At θ=0 the composed transform equals
  // the placement transform exactly.
  function startPose(inst, targetTheta, duration) {
    const g = inst.group;
    if (!g || !UP) return;
    const box = localBox(g);
    if (!box) return;
    inst.pose = {
      from: inst.theta,
      to: targetTheta,
      t: 0,
      dur: Math.max(0.05, duration),
      basePos: g.position.clone(),
      baseRotY: g.rotation.y,
      pivot: new THREE.Vector3(box.min.x, box.min.y, (box.min.z + box.max.z) / 2),
    };
    applyPose(inst);
  }

  function applyPose(inst) {
    const p = inst.pose;
    const g = inst.group;
    const k = Math.min(1, p.t / p.dur);
    const theta = p.from + (p.to - p.from) * easeInOutCubic(k);
    // world position of the pivot line, then rotate the group about it
    const wP = p.basePos.clone().add(p.pivot.clone().applyAxisAngle(UP, p.baseRotY));
    const offset = p.basePos.clone().sub(wP).applyAxisAngle(UP, theta);
    g.position.copy(wP).add(offset);
    g.rotation.y = p.baseRotY + theta;
    inst.theta = theta;
  }

  // pulse — looped scale + emissive pulse. Materials are cloned once per mesh
  // (shared catalog materials stay untouched) and restored when the pulse ends.
  function startPulse(inst) {
    const g = inst.group;
    if (!g) return;
    inst.pulse = { t: 0, touched: [] };
    g.traverse((o) => {
      if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
      const m = o.material;
      if (!m.isMeshStandardMaterial) return;
      if (!o.userData.__pulseClone) {
        o.userData.__pulseClone = m.clone();
        o.userData.__pulseOriginal = m;
      }
      o.material = o.userData.__pulseClone;
      inst.pulse.touched.push(o);
    });
  }

  function applyPulse(inst) {
    const p = inst.pulse;
    const g = inst.group;
    if (!g) return;
    const phase = (2 * Math.PI * p.t) / PULSE_PERIOD;
    g.scale.setScalar(1 + PULSE_SCALE_AMP * Math.sin(phase));
    const glow = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(phase));
    for (const o of p.touched) {
      const c = o.userData.__pulseClone;
      c.emissive.setHex(PULSE_COLOR);
      c.emissiveIntensity = glow;
    }
  }

  function stopPulse(inst) {
    if (!inst.pulse) return;
    for (const o of inst.pulse.touched) {
      if (o.userData.__pulseOriginal) o.material = o.userData.__pulseOriginal;
    }
    if (inst.group) inst.group.scale.setScalar(1);
    inst.pulse = null;
  }

  // ---------- per-frame ----------

  function tick(dt) {
    if (!(dt > 0)) return;
    instances.forEach((inst) => {
      // one-shot interacting → active
      if (inst.state === 'interacting' && inst.timer > 0) {
        inst.timer -= dt;
        if (inst.timer <= 0) {
          inst.timer = 0;
          enterState(inst, 'active');
        }
      }
      if (inst.pose) {
        inst.pose.t += dt;
        applyPose(inst);
        if (inst.pose.t >= inst.pose.dur) inst.pose = null;
      }
      if (inst.pulse) {
        inst.pulse.t += dt;
        applyPulse(inst);
      }
    });
  }

  // nearestFreeInstance(objKey, fromCell) — id of the nearest idle instance of
  // the object (Chebyshev cell distance, matching findPath's heuristic; ties
  // broken by lower id). fromCell: {cx, cz}. null when nothing matches.
  function nearestFreeInstance(objKey, fromCell) {
    if (!objKey || !config.objects[objKey]) return null;
    let best = null;
    let bestD = Infinity;
    instances.forEach((inst) => {
      if (inst.key !== objKey || inst.state !== 'idle') return;
      const cx = inst.item.cx;
      const cz = inst.item.cz;
      if (typeof cx !== 'number' || typeof cz !== 'number') return;
      const d = fromCell
        ? Math.max(Math.abs(cx - fromCell.cx), Math.abs(cz - fromCell.cz))
        : 0;
      if (d < bestD || (d === bestD && best && inst.id < best.id)) {
        bestD = d;
        best = inst;
      }
    });
    return best ? best.id : null;
  }

  window.OfficeObjects = {
    // binding API surface (epic plan D-decisions)
    configure,
    registerInstance,
    unregisterInstance,
    setState,
    stateOf,
    objectForTool,
    nearestFreeInstance,
    tick,
    // additive helpers (documented in docs/OBJECTS.md, card B)
    objectKeyForItem,
    labelFor,
    list,
    config: () => config,
  };

  loadConfig();
})();