/*
 * objects.js — office object state machine core (Objects A, epic t_790f4afc)
 * + screen state visuals (Objects C).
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
 *   - screen_busy — recognized no-pose animation: the screen field of the
 *     state carries the visual (card C); nothing extra moves.
 *   - none — no animation.
 *
 * Unknown anim names are a no-op with a single console.warn per name.
 *
 * Card C — screen state visuals:
 *   - SCREEN_DEFS maps catalog ids to the screen-face rect measured from the
 *     model's palette UVs (screens are NOT separate meshes/nodes, so the face
 *     is located procedurally). A thin emissive plane (MeshBasicMaterial,
 *     toneMapped:false) carrying a CanvasTexture is attached over that rect
 *     as a child of the instance group — it follows drag/rotate for free.
 *   - Modes: off (dark), idle (static faint desktop glow), typing (scrolling
 *     fake code/chat lines, pixel font), busy (rotating pixel gear).
 *   - Perf: animated modes redraw on a throttle (typing 12 fps, busy 15 fps)
 *     and ONLY while showing; off/idle draw once — zero per-frame canvas work
 *     when static.
 *   - State wiring: enterState() applies `states[*].screen` (off|idle|typing|
 *     busy) from the config; the interacting one-shot's `duration` still
 *     governs the auto-advance to `active` (D3).
 *   - app.js integration: buildModelItem() calls OfficeObjects.modelReady()
 *     when the real GLB mesh lands (async) or from cache (sync), so the
 *     overlay can be sized from the mesh's fit scale before attaching.
 *
 * Integration (app.js, minimal hooks): registerInstance/unregisterInstance at
 * the furnitureGroups add/remove points, tick(dt) from the render loop,
 * modelReady() from buildModelItem(), and objectKeyForItem() in
 * rebuildInteractables() so config-matched role-null items (door, PC, TV)
 * become interactables. NO tool routing (card D).
 *
 * Card F — config editor support: loadConfig() prefers the localStorage
 * override (OVERRIDE_KEY) over the bundled file; reloadConfig() /
 * rawConfig() / configOverrideKey() back the design-bar Objects editor
 * (app.js renderObjectsPanel).
 *
 * States-as-data (t_f63e202a, FUTURE-FEATURES §1 prerequisite):
 *   - object-config.json accepts schema v1 AND v2. v2 makes `states` an OPEN
 *     named map: any state ids, each a plain-data ObjectState record
 *     {label, anim, screen, duration, loop, frames, frameCycle, tickRate,
 *     isDefault}, plus optional `initialState`, a `frameCycles` registry and
 *     `transitions` edges. v1 configs migrate 1:1 onto the same records
 *     (idle/interacting/active, `idle` flagged default) — no recipe or save
 *     file breaks.
 *   - Frame cycles are DATA: a state carries an ordered frame list (inline
 *     `frames` or a `frameCycle` registry reference) + loop/tick-rate.
 *     resolveFrame(key, stateId, elapsedMs) resolves the current frame ref
 *     (looping cycles wrap, one-shot cycles clamp); tick() accumulates the
 *     per-instance elapsed time and frameOf(id) reads it. No scene swap yet —
 *     frame assets land with the voxel-editor card; this is the data layer.
 *   - ObjectInteraction exposes the state machine as data (states / getState /
 *     setState / transition / canTransition / defaultState) on top of the
 *     untouched T2.5 claim/release contract.
 *
 * Loaded before app.js (see index.html). Plain IIFE, no build step, CC0-1.0.
 */
(function () {
  'use strict';

  const CONFIG_URL = 'assets/object-config.json';
  // Card F: editor override — same persistence mechanism the catalog layout
  // uses (localStorage). When present AND valid it wins over the bundled
  // file; the design-bar Objects editor writes it (app.js
  // renderObjectsPanel) and "reset to file" clears it. The dashboard is
  // static gateway content with no disk-write channel, so there is no
  // write-back to the file itself — the editor's JSON export is the channel
  // for pasting changes back into assets/object-config.json.
  const OVERRIDE_KEY = 'hermes-office-object-config-v1';

  // Built-in fallback when object-config.json is absent or invalid: no objects
  // configured → the scene behaves exactly as it did before this module.
  const DEFAULT_CONFIG = { version: 1, objects: {} };

  // v1's closed vocabulary. Kept ONLY as the legacy vocabulary: v1 configs
  // migrate onto it 1:1, and instances without a configured object fall back
  // to the same three-state machine. It is NOT a gate on v2 configs (open
  // states map) and no object-type list is introduced here.
  const LEGACY_STATES = ['idle', 'interacting', 'active'];
  const DEFAULT_INTERACTING_DURATION = 1.2;  // seconds; one-shot → active
  const DEFAULT_POSE_DURATION = 1.2;         // seconds; door hinge travel
  const DEFAULT_FRAME_FPS = 6;               // frame cycles w/o fps/tickRate
  const OPEN_ANGLE = Math.PI / 2;            // ~90° door swing
  const PULSE_PERIOD = 1.1;                  // seconds per pulse cycle
  const PULSE_SCALE_AMP = 0.05;              // ±5% scale
  const PULSE_COLOR = 0x35e0c8;              // teal glow

  // ---------- card C: screen state visuals ----------

  const SCREEN_MODES = { off: true, idle: true, typing: true, busy: true };
  // Redraw throttle for animated modes (fps). off/idle never redraw per-frame.
  const SCREEN_FPS = { typing: 12, busy: 15 };
  const GEAR_SPEED = 2.2;                    // rad/s, busy gear rotation
  const TYPE_SCROLL_PX = 26;                 // px/s, typing line scroll speed

  // Screen-face definitions, keyed by catalog id. Rects are in MODEL-LOCAL
  // units (the mesh child's pre-fit space) on the given plane, measured from
  // each model's palette UVs — the screens are not separate meshes/nodes, so
  // the face is located procedurally:
  //   - PC_01: front bezel plane is local z=0 with outward normal +Z; the
  //     teal content quad (#37b3a5) sits at x[-0.65,0] y[0.50,0.85].
  //   - TV_Wall_01: the wall TV draws its face on local z=-0.15 with outward
  //     normal -Z (catalog facing:180); the glass is the inner rect
  //     x[-1.0,1.0] y[0.10,1.10] inside the dark bezel.
  // `dir` is the outward normal sign; the overlay sits `dir * OVERLAY_EPS`
  // in front of the face plane. Canvas sizes are px (pixel-art friendly).
  const OVERLAY_EPS = 0.006;                 // metres in front of the face
  const SCREEN_DEFS = {
    'Misc/Electronics/Foundry_Misc_PC_01': {
      plane: { axis: 'z', pos: 0.0, dir: 1 },
      rect: { x0: -0.65, x1: 0.0, y0: 0.5, y1: 0.85 },
      canvas: [260, 140],
    },
    'Misc/Electronics/Foundry_Misc_TV_Wall_01': {
      plane: { axis: 'z', pos: -0.15, dir: -1 },
      rect: { x0: -1.0, x1: 1.0, y0: 0.1, y1: 1.1 },
      canvas: [512, 256],
    },
  };

  // Fake code/chat lines for typing mode (cycled deterministically per
  // instance seed — no crypto randomness, stable across reloads).
  const TYPE_LINES = [
    '> npm run build',
    'tsc --noEmit',
    'OK 42 tests passed',
    'git commit -m "fix screens"',
    'deploy: staging ok',
    'agent: syncing objects…',
    'webpack 5.88.0 compiled',
    'lint: 0 errors, 0 warnings',
    '> hermes run task',
    'kanban: 3 done, 1 review',
    'watch: src/*.ts',
    'build: 1.2s',
    'POST /api/objects 200',
    'tick: 60fps',
    'cache: warm',
    'ship it',
    '# idle → interacting → active',
    'screen: typing',
  ];
  const TYPE_COLORS = ['#7ee08a', '#e0b356', '#6fd6e0', '#9aa4b2'];

  // Pixel font for screen text (vendored: assets/fonts/, see fonts.css).
  // Loaded via the CSS-declared family; monospace until ready, then every
  // screen redraws once so text snaps to the pixel font.
  let screenFontReady = false;

  const UP = (typeof THREE !== 'undefined') ? new THREE.Vector3(0, 1, 0) : null;

  let config = DEFAULT_CONFIG;
  let rawConfig = DEFAULT_CONFIG; // card F: last config AS WRITTEN (file or override) — editor/export baseline
  const instances = new Map();   // instance id → record
  const warnedAnims = {};        // unknown anim names, warned once each

  // ---------- config (schema v1 legacy + v2 states-as-data) ----------

  const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  // One ObjectState record — plain serializable data (no functions, no scene
  // refs). `frames`/`frameCycle`/`tickRate`/`isDefault`/`label` are the v2
  // states-as-data fields; `anim`/`screen`/`duration`/`loop` are the v1
  // recipe fields, kept valid in both versions. v1 migration produces the
  // same record shape, so every consumer reads one vocabulary.
  function normalizeStateRec(id, src, isDefault) {
    const s = isPlainObject(src) ? src : {};
    return {
      id,
      label: (typeof s.label === 'string' && s.label.length) ? s.label : id,
      anim: typeof s.anim === 'string' ? s.anim : 'none',
      duration: (typeof s.duration === 'number' && s.duration > 0) ? s.duration : null,
      // loop: true/false when declared, null when unspecified — an
      // unspecified state inherits the referenced frame cycle's loop flag.
      loop: (typeof s.loop === 'boolean') ? s.loop : null,
      // card C: screen mode for this state (off|idle|typing|busy) or null
      // when absent/unknown — null means "hold the current screen mode".
      screen: (typeof s.screen === 'string' && SCREEN_MODES[s.screen]) ? s.screen : null,
      // states-as-data: ordered voxel frame refs. Inline list wins; a
      // `frameCycle` name resolves through the object's frameCycles registry.
      frames: (Array.isArray(s.frames) && s.frames.length &&
               s.frames.every((f) => typeof f === 'string' && f.length))
        ? s.frames.slice() : null,
      frameCycle: (typeof s.frameCycle === 'string' && s.frameCycle.length) ? s.frameCycle : null,
      tickRate: (typeof s.tickRate === 'number' && s.tickRate > 0) ? s.tickRate : null,
      // state→action links (object-states editor, t_e68b8d09): the action
      // invoked when the state is entered / exited. Plain strings; an
      // unregistered name is a fail-soft no-op (warn once), see stateActions.
      onEnter: (typeof s.onEnter === 'string' && s.onEnter.length) ? s.onEnter : null,
      onExit: (typeof s.onExit === 'string' && s.onExit.length) ? s.onExit : null,
      isDefault: isDefault === true,
    };
  }

  // frameCycles registry: { name: { frames: [refs], fps, loop } }. Entries
  // without a usable frame list are dropped (fail-soft, like the rest).
  function normalizeFrameCycles(src) {
    const out = {};
    if (!isPlainObject(src)) return out;
    for (const name of Object.keys(src)) {
      const c = src[name];
      if (!isPlainObject(c)) continue;
      const frames = Array.isArray(c.frames)
        ? c.frames.filter((f) => typeof f === 'string' && f.length) : [];
      if (!frames.length) continue;
      out[name] = {
        frames,
        fps: (typeof c.fps === 'number' && c.fps > 0) ? c.fps : null,
        loop: c.loop === true,
      };
    }
    return out;
  }

  // transitions normalized to { fromState: [ { on: string|null, to: stateId } ] }.
  // Edges with an unknown source or target state are dropped (fail-soft).
  function normalizeTransitions(src, states) {
    const out = {};
    if (!isPlainObject(src)) return out;
    for (const from of Object.keys(src)) {
      if (!states[from]) continue;
      const val = src[from];
      const edges = Array.isArray(val) ? val : [val];
      const kept = [];
      for (const e of edges) {
        if (!isPlainObject(e)) continue;
        if (typeof e.to !== 'string' || !states[e.to]) continue;
        kept.push({ on: (typeof e.on === 'string' && e.on.length) ? e.on : null, to: e.to });
      }
      if (kept.length) out[from] = kept;
    }
    return out;
  }

  function normalizeConfig(raw) {
    if (!isPlainObject(raw) || !isPlainObject(raw.objects)) return null;
    if (raw.version !== 1 && raw.version !== 2) return null;
    const v2 = raw.version === 2;
    const objects = {};
    for (const key of Object.keys(raw.objects)) {
      const o = raw.objects[key];
      if (!isPlainObject(o)) continue;
      const src = isPlainObject(o.states) ? o.states : null;
      const states = {};
      if (v2) {
        // OPEN named map — any state ids, declaration order preserved.
        if (src) {
          for (const st of Object.keys(src)) {
            if (!isPlainObject(src[st])) continue;
            states[st] = normalizeStateRec(st, src[st], src[st].isDefault === true);
          }
        }
        if (!Object.keys(states).length) {
          // Implicit single state → synthesized default (migration rule).
          states.idle = normalizeStateRec('idle', {}, true);
        }
      } else {
        // v1 migration: 1:1 onto the closed three-state vocabulary; `idle`
        // is the synthesized default state. Missing state blocks become the
        // neutral recipe (exactly the pre-v2 normalizeConfig behaviour).
        for (const st of LEGACY_STATES) {
          states[st] = normalizeStateRec(st, src ? src[st] : null, st === 'idle');
        }
      }
      const frameCycles = v2 ? normalizeFrameCycles(o.frameCycles) : {};
      const transitions = v2 ? normalizeTransitions(o.transitions, states) : {};
      let initialState = (typeof o.initialState === 'string' && o.initialState.length)
        ? o.initialState : null;
      if (initialState && !states[initialState]) initialState = null; // unknown → fall back
      if (!initialState) {
        // default-state fallback: the isDefault record, else the first
        // declared state (never a hardcoded vocabulary).
        for (const st of Object.keys(states)) {
          if (states[st].isDefault) { initialState = st; break; }
        }
        if (!initialState) initialState = Object.keys(states)[0] || null;
      }
      objects[key] = {
        label: typeof o.label === 'string' ? o.label : key,
        match: isPlainObject(o.match) ? o.match : {},
        tools: Array.isArray(o.tools) ? o.tools.filter((t) => typeof t === 'string') : [],
        initialState,
        states,
        frameCycles,
        transitions,
      };
    }
    return { version: raw.version, objects };
  }

  // ---------- states-as-data API ----------
  // Everything below reads the normalized records only — states and frame
  // cycles are serializable data, never code branches, and nothing here
  // hardcodes an object-type or state-name list (LEGACY_STATES is the v1
  // migration vocabulary / unconfigured-instance fallback only).

  // statesFor(key) — the object's states as an ordered array of ObjectState
  // records. Empty array for unknown keys. JSON-round-trippable.
  function statesFor(key) {
    const o = config.objects[key];
    if (!o) return [];
    return Object.keys(o.states).map((id) => o.states[id]);
  }

  // defaultStateId(key) — where release returns to / what "free" means:
  // the object's initialState (normalized to the isDefault record, else the
  // first declared state). Unconfigured objects fall back to the legacy
  // implicit default 'idle' — identical to the pre-v2 routing gate.
  function defaultStateId(key) {
    const o = config.objects[key];
    if (!o || !o.initialState || !o.states[o.initialState]) return 'idle';
    return o.initialState;
  }

  // frameCycleFor(key, stateId) — playback data for a state's frame cycle:
  // { frames, tickMs, loop } or null. Inline `frames` win; otherwise the
  // state's `frameCycle` name resolves through the object registry. State
  // `tickRate` overrides the cycle's fps; DEFAULT_FRAME_FPS when neither.
  // State `loop` (when declared) overrides the cycle's loop flag.
  function frameCycleFor(key, stateId) {
    const o = config.objects[key];
    if (!o || !o.states[stateId]) return null;
    const st = o.states[stateId];
    let frames = st.frames;
    let cycle = null;
    if (!frames && st.frameCycle) {
      cycle = o.frameCycles[st.frameCycle] || null;
      if (!cycle) return null;
      frames = cycle.frames;
    }
    if (!frames || !frames.length) return null;
    const fps = (st.tickRate != null) ? st.tickRate
      : (cycle && cycle.fps != null) ? cycle.fps
      : DEFAULT_FRAME_FPS;
    const loop = (st.loop != null) ? st.loop : (cycle ? cycle.loop : false);
    return { frames, tickMs: 1000 / fps, loop };
  }

  // resolveFrameIndex(key, stateId, elapsedMs) — which frame of the state's
  // cycle shows at elapsedMs (ms since state entry). Looping cycles WRAP
  // (floor(t/tickMs) % n); one-shot cycles clamp to the last frame. null
  // when the state carries no frames. Pure — same math as the runtime driver.
  function resolveFrameIndex(key, stateId, elapsedMs) {
    const c = frameCycleFor(key, stateId);
    if (!c) return null;
    const t = (typeof elapsedMs === 'number' && elapsedMs > 0) ? elapsedMs : 0;
    let i = Math.floor(t / c.tickMs);
    i = c.loop ? i % c.frames.length : Math.min(i, c.frames.length - 1);
    return i;
  }

  // resolveFrame — the frame REFERENCE itself (same resolution as
  // resolveFrameIndex); null when the state has no frames.
  function resolveFrame(key, stateId, elapsedMs) {
    const c = frameCycleFor(key, stateId);
    if (!c) return null;
    const i = resolveFrameIndex(key, stateId, elapsedMs);
    return c.frames[i];
  }

  // configure(configObj) — replace the live config. Invalid input is rejected
  // (previous config kept). Existing instances keep their current object key;
  // re-matching happens on the next register/rebuild.
  function configure(configObj) {
    const normalized = normalizeConfig(configObj);
    if (!normalized) {
      console.warn('[objects] configure(): invalid config (need {version:1|2, objects:{…}}) — kept previous config');
      return false;
    }
    config = normalized;
    rawConfig = configObj; // card F: keep the as-written form for the editor/export
    return true;
  }

  function loadConfig() {
    // Card F: the editor override wins over the bundled file when present and
    // valid (fail-soft: missing/invalid override falls through to the file).
    try {
      const saved = (typeof localStorage !== 'undefined') ? localStorage.getItem(OVERRIDE_KEY) : null;
      if (saved) {
        const parsedOv = JSON.parse(saved);
        const normOv = normalizeConfig(parsedOv);
        if (normOv) { rawConfig = parsedOv; config = normOv; return; }
        console.warn('[objects] ' + OVERRIDE_KEY + ' override invalid — using ' + CONFIG_URL);
      }
    } catch (e) { /* storage unavailable / bad JSON — fall through to the file */ }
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
    rawConfig = parsed; // card F: the as-written file form (editor/export baseline)
    const normalized = normalizeConfig(parsed);
    if (normalized) config = normalized;
    else console.warn('[objects] ' + CONFIG_URL + ' invalid — using built-in defaults');
  }

  // reloadConfig() — card F: re-run the load (override-first). Used by the
  // design-bar editor's "reset to file" after it clears the override.
  function reloadConfig() { loadConfig(); }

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

  const claims = new Map();

  function claimObject(instanceId, agentName, toolName) {
    if (instanceId == null || typeof agentName !== 'string' || !agentName) return null;
    const held = claims.get(instanceId);
    if (held) {
      if (held.agent !== agentName) return null;
      return { id: instanceId, agent: held.agent, tool: held.tool };
    }
    const rec = { agent: agentName, tool: (typeof toolName === 'string' && toolName) ? toolName : null };
    claims.set(instanceId, rec);
    return { id: instanceId, agent: rec.agent, tool: rec.tool };
  }

  function releaseObject(instanceId, agentName) {
    const held = claims.get(instanceId);
    if (!held || held.agent !== agentName) return false;
    claims.delete(instanceId);
    return true;
  }

  function holderOfObject(instanceId) {
    const held = claims.get(instanceId);
    return held ? held.agent : null;
  }

  const claimView = {
    has(instanceId) { return claims.has(instanceId); },
    [Symbol.iterator]() {
      const out = [];
      claims.forEach((rec, id) => out.push([id, rec.agent]));
      return out[Symbol.iterator]();
    },
  };

  // ---------- state→action links (object-states editor, t_e68b8d09) ----------
  // States can carry `onEnter` / `onExit` action names (plain config data).
  // The registry maps action names to handlers; entering a state invokes the
  // NEW state's onEnter and the PREVIOUS state's onExit. Fail-soft everywhere:
  // an unregistered name warns once per name (like unknown anims), a throwing
  // handler is caught + warned, and registerInstance() fires nothing —
  // spawning an instance is not entering a state.
  const stateActions = new Map();
  const warnedActions = {};

  function registerAction(name, fn) {
    if (typeof name !== 'string' || !name.length || typeof fn !== 'function') return false;
    stateActions.set(name, fn);
    return true;
  }

  // listActions() — registered action names (the editor's validation source,
  // alongside observed/bound tool names).
  function listActions() { return Array.from(stateActions.keys()); }

  function fireStateHook(inst, stateId, field) {
    if (!inst || !inst.key || typeof stateId !== 'string') return;
    const obj = config.objects[inst.key];
    const sc = (obj && obj.states) ? obj.states[stateId] : null;
    const name = sc ? sc[field] : null;
    if (typeof name !== 'string' || !name.length) return;
    const fn = stateActions.get(name);
    if (!fn) {
      if (!warnedActions[name]) {
        warnedActions[name] = true;
        console.warn('[objects] state action "' + name + '" (' + field + ' of ' +
          inst.key + '.' + stateId + ') is not registered — no-op');
      }
      return;
    }
    try { fn(inst.id, stateId); }
    catch (e) { console.warn('[objects] state action "' + name + '" threw: ' + (e && e.message ? e.message : e)); }
  }

  // ---------- state machine as data (ObjectInteraction extension) ----------
  // The T2.5 claim/release contract above is untouched; these members expose
  // the named-state machine as DATA on top of it: enumerate, read, set and
  // transition. setState stays a direct set (validates the state exists in
  // the recipe); transition() additionally validates declared edges — an
  // object without a `transitions` map is an open model (any declared state
  // is reachable).

  function statesOfInstance(instanceId) {
    const inst = instances.get(instanceId);
    if (!inst) return [];
    if (inst.key) return statesFor(inst.key);
    // Unconfigured instance → the synthesized legacy default machine
    // (implicit single-state migration; `idle` is the default).
    return LEGACY_STATES.map((id) => normalizeStateRec(id, {}, id === 'idle'));
  }

  function defaultStateOfInstance(instanceId) {
    const inst = instances.get(instanceId);
    return inst ? defaultStateId(inst.key) : null;
  }

  function stateAvailable(inst, state) {
    if (typeof state !== 'string' || !state.length) return false;
    const obj = inst.key ? config.objects[inst.key] : null;
    if (obj) return !!obj.states[state];
    return LEGACY_STATES.indexOf(state) !== -1;
  }

  function transitionAllowed(inst, to) {
    if (!stateAvailable(inst, to)) return false;
    const obj = inst.key ? config.objects[inst.key] : null;
    // No declared edges → open model: any declared state is reachable.
    if (!obj || !Object.keys(obj.transitions).length) return true;
    const edges = obj.transitions[inst.state];
    if (!edges) return false;
    return edges.some((e) => e.to === to);
  }

  function canTransition(instanceId, to) {
    const inst = instances.get(instanceId);
    return !!inst && transitionAllowed(inst, to);
  }

  function transitionState(instanceId, to) {
    const inst = instances.get(instanceId);
    if (!inst) {
      console.warn('[objects] transition: unknown instance id ' + instanceId);
      return false;
    }
    if (!transitionAllowed(inst, to)) {
      console.warn('[objects] transition: "' + inst.state + '" → "' + to + '" is not a declared edge');
      return false;
    }
    enterState(inst, to);
    return true;
  }

  const ObjectInteraction = {
    claim: claimObject,
    release: releaseObject,
    holderOf: holderOfObject,
    view: claimView,
    // states-as-data surface (additive — the claim contract above unchanged)
    states: statesOfInstance,
    getState: stateOf,
    setState: setState,
    transition: transitionState,
    canTransition: canTransition,
    defaultState: defaultStateOfInstance,
  };

  // ---------- instances ----------

  // registerInstance(layoutItem, group) — the scene group is required to
  // animate; without it the state machine still tracks but recipes no-op.
  function registerInstance(layoutItem, group) {
    if (!layoutItem || layoutItem.id == null) return null;
    const key = objectKeyForItem(layoutItem);  // object key or null (unconfigured)
    // Start in the object's DEFAULT state (data-driven: initialState / the
    // isDefault record / first declared state; v1 configs and unconfigured
    // instances → 'idle', identical to the pre-v2 behaviour).
    const startState = defaultStateId(key);
    const inst = {
      id: layoutItem.id,
      item: layoutItem,
      group: group || null,
      key,
      state: startState,
      timer: 0,          // remaining interacting time (auto → active)
      theta: 0,          // current hinge angle from placement
      pose: null,        // active hinge tween
      pulse: null,       // active pulse driver
      screen: null,      // card C: screen driver (attached when the model mesh
                         // lands; see modelReady/tryAttachScreen)
      fc: null,          // states-as-data: frame-cycle driver { t } — elapsed
                         // ms in the current state's cycle (null = no frames)
    };
    instances.set(inst.id, inst);
    // default state carries a frame cycle → start its driver immediately.
    if (frameCycleFor(key, startState)) inst.fc = { t: 0 };
    // modelReady() may have fired before this registration (cached-mesh path:
    // buildModelItem() adds the mesh synchronously) — it stashed the mesh on
    // the group; attach now.
    if (group && group.userData && group.userData.__officeScreenPending) {
      const pm = group.userData.__officeScreenPending;
      group.userData.__officeScreenPending = undefined;
      tryAttachScreen(inst, group, pm === true ? findModelMesh(group) : pm);
    }
    return inst;
  }

  function unregisterInstance(id) {
    const inst = instances.get(id);
    if (!inst) return false;
    stopPulse(inst);
    disposeScreen(inst);
    instances.delete(id);
    return true;
  }

  function stateOf(instanceId) {
    const inst = instances.get(instanceId);
    return inst ? inst.state : null;
  }

  // list() — debug/QA helper: [{id, key, state, theta, screen}] for every
  // instance. `screen` is the current screen mode or null when no overlay is
  // attached (card C).
  function list() {
    const out = [];
    instances.forEach((inst) => out.push({
      id: inst.id, key: inst.key, state: inst.state, theta: +inst.theta.toFixed(3),
      screen: inst.screen ? inst.screen.mode : null,
    }));
    return out;
  }

  // screenOf(instanceId) — debug/QA helper: current screen mode or null.
  function screenOf(instanceId) {
    const inst = instances.get(instanceId);
    return inst && inst.screen ? inst.screen.mode : null;
  }

  // frameOf(instanceId) — states-as-data: the frame ref the instance's
  // current state cycle resolves to right now (elapsed time accumulated by
  // tick()). null when the state carries no frames or the instance is gone.
  function frameOf(instanceId) {
    const inst = instances.get(instanceId);
    if (!inst || !inst.fc) return null;
    return resolveFrame(inst.key, inst.state, inst.fc.t);
  }

  // ---------- state machine ----------

  function setState(instanceId, state) {
    const inst = instances.get(instanceId);
    if (!inst) {
      console.warn('[objects] setState: unknown instance id ' + instanceId);
      return false;
    }
    if (!stateAvailable(inst, state)) {
      const avail = inst.key
        ? Object.keys(config.objects[inst.key].states).join('|')
        : LEGACY_STATES.join('|');
      console.warn('[objects] setState: invalid state "' + state + '" (available: ' + avail + ')');
      return false;
    }
    enterState(inst, state);
    return true;
  }

  function enterState(inst, state) {
    const prevState = inst.state;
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

    // states-as-data: start/stop the frame-cycle driver. tick() accumulates
    // its elapsed time; frameOf() resolves the current frame ref. No scene
    // swap yet — frame assets land with the voxel-editor card.
    inst.fc = frameCycleFor(inst.key, state) ? { t: 0 } : null;

    stopPulse(inst);
    playAnim(inst, sc);
    // card C: the state's screen mode drives the overlay. `screen: null`
    // (absent/unknown) holds the current mode; a valid mode switches and
    // redraws immediately (animated modes then continue from tick()).
    if (sc.screen) setScreenMode(inst, sc.screen);
    // state→action links: exit hook for the state we left, enter hook for the
    // one we just entered (fail-soft — see fireStateHook).
    fireStateHook(inst, prevState, 'onExit');
    fireStateHook(inst, state, 'onEnter');
  }

  // ---------- animation runtime (procedural only) ----------

  // screen_busy: recognized no-pose animation — the state's `screen: "busy"`
  // field carries the visual (rotating gear); nothing extra moves.
  const KNOWN_ANIMS = { door_open: true, door_close: true, pulse: true, screen_busy: true, none: true };

  function playAnim(inst, sc) {
    const name = sc.anim;
    if (!name || name === 'none' || name === 'screen_busy') { inst.pose = null; return; }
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

  // ---------- card C: screen renderer (canvas-texture overlays) ----------

  // Deterministic per-instance PRNG (idle-window layout variety; stable
  // across reloads — no crypto randomness).
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function catalogIdOf(item) {
    const t = item && item.type ? String(item.type) : '';
    return t.indexOf('m:') === 0 ? t.slice(2) : t;
  }

  function screenDefFor(inst) {
    return SCREEN_DEFS[catalogIdOf(inst.item)] || null;
  }

  // Only objects whose config declares at least one screen get an overlay —
  // unconfigured models keep their own screen art untouched.
  function objectHasScreen(obj) {
    if (!obj || !obj.states) return false;
    // Open states map (v2) or the migrated v1 three — same rule either way.
    return Object.keys(obj.states).some((st) => obj.states[st] && obj.states[st].screen);
  }

  // The real model mesh of a group: carries the palette texture (placeholders
  // and contact shadows don't).
  function findModelMesh(group) {
    let found = null;
    group.traverse((o) => {
      if (found || !o.isMesh) return;
      if (o.material && !Array.isArray(o.material) && o.material.map) found = o;
    });
    return found;
  }

  // modelReady(item, group, mesh) — called by app.js buildModelItem() when the
  // real GLB mesh is in the group (async load OR cached clone). Attaches the
  // screen overlay when the instance is configured for screens. May fire
  // before registerInstance() (cached path): the mesh is then stashed on the
  // group for registerInstance() to pick up.
  function modelReady(item, group, mesh) {
    if (!item || item.id == null) return;
    const inst = instances.get(item.id);
    if (!inst) {
      if (group && group.userData) group.userData.__officeScreenPending = mesh || true;
      return;
    }
    tryAttachScreen(inst, group || inst.group, mesh);
  }

  function tryAttachScreen(inst, group, mesh) {
    if (!inst || inst.screen || !group) return;
    if (typeof THREE === 'undefined' || !mesh || !mesh.geometry) return;
    const def = screenDefFor(inst);
    if (!def) return;
    const obj = inst.key ? config.objects[inst.key] : null;
    if (!obj || !objectHasScreen(obj)) return;
    const canvas = (typeof document !== 'undefined') ? document.createElement('canvas') : null;
    if (!canvas) return;
    canvas.width = def.canvas[0];
    canvas.height = def.canvas[1];
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    if (THREE.SRGBColorSpace !== undefined) tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });

    // Overlay plane in GROUP-local space (the group is unit-scaled; the model
    // coords are multiplied by the mesh's fit scale). Sits OVERLAY_EPS in
    // front of the face plane — no z-fighting, invisible seam at QA distance.
    const fit = (mesh.scale && mesh.scale.x) || 1;
    const r = def.rect;
    const geo = new THREE.PlaneGeometry((r.x1 - r.x0) * fit, (r.y1 - r.y0) * fit);
    const plane = new THREE.Mesh(geo, mat);
    plane.position.set(
      (r.x0 + r.x1) / 2 * fit,
      (r.y0 + r.y1) / 2 * fit,
      def.plane.pos * fit + def.plane.dir * OVERLAY_EPS
    );
    // -Z-facing screens (TV wall): rotate π about Y — a rotation, not a
    // reflection, so text stays readable from the face side.
    if (def.plane.dir < 0) plane.rotation.y = Math.PI;
    plane.name = 'office-screen-overlay';
    plane.userData.itemId = inst.item.id;  // picking walks parents; tag for clarity
    group.add(plane);

    inst.screen = {
      mode: 'off',
      mesh: plane, tex, canvas, ctx,
      w: canvas.width, h: canvas.height,
      animT: 0, acc: 0,
      seed: (inst.id * 2654435761) % 100000,
    };
    // Initial mode: the current state's configured screen (or off).
    const st = obj.states ? obj.states[inst.state] : null;
    setScreenMode(inst, (st && st.screen) || 'off');
  }

  // setScreenMode — switch mode + redraw once. Same mode = no-op (no redraw).
  // No overlay attached yet = no-op; tryAttachScreen() seeds the mode from the
  // current state's config when the mesh lands.
  function setScreenMode(inst, mode) {
    const d = inst.screen;
    if (!d || !SCREEN_MODES[mode] || d.mode === mode) return;
    d.mode = mode;
    d.animT = 0;
    d.acc = 0;
    drawScreen(d);
    d.tex.needsUpdate = true;
  }

  // updateScreen — per-frame, ONLY animated modes do work (perf rule: static
  // screens cost zero canvas churn). Throttled to SCREEN_FPS[mode]; a backlog
  // (tab was throttled) is dropped instead of catch-up-redrawn.
  function updateScreen(inst, dt) {
    const d = inst.screen;
    if (!SCREEN_FPS[d.mode]) return;
    d.animT += dt;
    d.acc += dt;
    const step = 1 / SCREEN_FPS[d.mode];
    if (d.acc < step) return;
    d.acc = d.acc > step * 3 ? 0 : d.acc - step;
    drawScreen(d);
    d.tex.needsUpdate = true;
  }

  function drawScreen(d) {
    switch (d.mode) {
      case 'typing': drawTyping(d); break;
      case 'busy': drawBusy(d); break;
      case 'idle': drawIdle(d); break;
      default: drawOff(d); break;
    }
  }

  function drawOff(d) {
    d.ctx.fillStyle = '#0a0c10';
    d.ctx.fillRect(0, 0, d.w, d.h);
  }

  // Static faint desktop: a couple of dim windows + taskbar. Drawn once on
  // entering idle — never per-frame.
  function drawIdle(d) {
    const ctx = d.ctx, w = d.w, h = d.h;
    ctx.fillStyle = '#10151f';
    ctx.fillRect(0, 0, w, h);
    const rnd = mulberry32(d.seed);
    const nWin = 2 + Math.floor(rnd() * 2);
    for (let i = 0; i < nWin; i++) {
      const ww = Math.floor(w * (0.3 + rnd() * 0.25));
      const hh = Math.floor(h * (0.3 + rnd() * 0.3));
      const x = 4 + Math.floor(rnd() * Math.max(1, w - ww - 8));
      const y = 4 + Math.floor(rnd() * Math.max(1, h - hh - 16));
      ctx.fillStyle = '#1a2230';
      ctx.fillRect(x, y, ww, hh);
      ctx.fillStyle = '#232d40';
      ctx.fillRect(x, y, ww, 5);
      ctx.fillStyle = '#2c3850';
      for (let ly = y + 9; ly < y + hh - 3; ly += 5) {
        ctx.fillRect(x + 3, ly, Math.max(2, Math.floor((ww - 6) * (0.4 + rnd() * 0.55))), 2);
      }
    }
    ctx.fillStyle = '#161d2b';
    ctx.fillRect(0, h - 8, w, 8);
    ctx.fillStyle = '#2c3850';
    for (let i = 0; i < 4; i++) ctx.fillRect(4 + i * 9, h - 6, 5, 4);
  }

  // Scrolling fake code/chat lines. Continuous scroll at TYPE_SCROLL_PX px/s,
  // redrawn at SCREEN_FPS.typing. Lines cycle deterministically per seed.
  function drawTyping(d) {
    const ctx = d.ctx, w = d.w, h = d.h;
    ctx.fillStyle = '#0c1016';
    ctx.fillRect(0, 0, w, h);
    const fs = w >= 400 ? 12 : 8;
    const lineH = fs + 4;
    ctx.font = fs + 'px ' + (screenFontReady ? 'Silkscreen, monospace' : 'monospace');
    ctx.textBaseline = 'top';
    const scroll = d.animT * TYPE_SCROLL_PX;
    const first = Math.floor(scroll / lineH);
    const yBase = -(scroll - first * lineH);
    const rows = Math.ceil(h / lineH) + 1;
    const lineAt = (L) => {
      const n = TYPE_LINES.length;
      return TYPE_LINES[(((L + d.seed) % n) + n) % n];
    };
    for (let i = 0; i < rows; i++) {
      const y = Math.round(i * lineH + yBase);
      if (y > h) break;
      ctx.fillStyle = TYPE_COLORS[((first + i + d.seed) % TYPE_COLORS.length + TYPE_COLORS.length) % TYPE_COLORS.length];
      ctx.fillText(lineAt(first + i), 4, y);
    }
    // blinking block cursor on the bottom row
    if (Math.floor(d.animT * 2) % 2 === 0) {
      const tw = ctx.measureText(lineAt(first + rows - 1)).width;
      ctx.fillStyle = '#7ee08a';
      ctx.fillRect(4 + tw + 2, Math.round((rows - 1) * lineH + yBase), Math.ceil(fs * 0.6), fs);
    }
  }

  // Rotating pixel gear: grid-sampled disc with square teeth — chunky, fully
  // procedural, no antialiasing artifacts. Loops at SCREEN_FPS.busy.
  function drawBusy(d) {
    const ctx = d.ctx, w = d.w, h = d.h;
    ctx.fillStyle = '#0c1016';
    ctx.fillRect(0, 0, w, h);
    const R = Math.min(w, h) * 0.32;
    drawGear(ctx, w / 2, h / 2, R, d.animT * GEAR_SPEED, '#6fd6e0');
  }

  function drawGear(ctx, cx, cy, R, rot, color) {
    const N = 16;                       // grid cells across the diameter
    const cell = (2 * R) / N;
    const ox = cx - R, oy = cy - R;
    const seg = (2 * Math.PI) / 8;     // 8 teeth
    ctx.fillStyle = color;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const dx = i + 0.5 - N / 2;
        const dy = j + 0.5 - N / 2;
        const r = Math.sqrt(dx * dx + dy * dy) / (N / 2);
        if (r > 1.02 || r < 0.20) continue;   // outside / axle hole
        const a = Math.atan2(dy, dx) + rot;
        const ph = ((a % seg) + seg) % seg;
        if (r > (ph < seg * 0.5 ? 1.0 : 0.74)) continue;  // tooth gap
        ctx.fillRect(ox + i * cell, oy + j * cell, cell + 0.5, cell + 0.5);
      }
    }
  }

  function disposeScreen(inst) {
    const d = inst.screen;
    if (!d) return;
    if (d.mesh && d.mesh.parent) d.mesh.parent.remove(d.mesh);
    if (d.mesh.geometry) d.mesh.geometry.dispose();
    if (d.mesh.material) d.mesh.material.dispose();
    if (d.tex) d.tex.dispose();
    inst.screen = null;
  }

  // Pixel font: force-load the CSS-declared Silkscreen family, then redraw all
  // screens once so text snaps from monospace to the pixel font.
  function loadScreenFont() {
    try {
      if (typeof document === 'undefined' || !document.fonts ||
          typeof document.fonts.load !== 'function') return;
      document.fonts.load('8px Silkscreen').then((faces) => {
        if (faces && faces.length) {
          screenFontReady = true;
          redrawAllScreens();
        }
      }).catch(() => { /* monospace fallback stays */ });
    } catch (e) { /* monospace fallback stays */ }
  }

  function redrawAllScreens() {
    instances.forEach((inst) => {
      if (!inst.screen) return;
      drawScreen(inst.screen);
      inst.screen.tex.needsUpdate = true;
    });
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
      // states-as-data: accumulate the frame-cycle elapsed time (pure data —
      // the render swap lands with the voxel-editor card).
      if (inst.fc) inst.fc.t += dt * 1000;
      if (inst.pose) {
        inst.pose.t += dt;
        applyPose(inst);
        if (inst.pose.t >= inst.pose.dur) inst.pose = null;
      }
      if (inst.pulse) {
        inst.pulse.t += dt;
        applyPulse(inst);
      }
      if (inst.screen) {
        updateScreen(inst, dt);
      }
    });
  }

  // nearestFreeInstance(objKey, fromCell) — id of the nearest idle instance of
  // the object (Chebyshev cell distance, matching findPath's heuristic; ties
  // broken by lower id). fromCell: {cx, cz}. null when nothing matches.
  function nearestFreeInstance(objKey, fromCell) {
    if (!objKey || !config.objects[objKey]) return null;
    // "free" = the object's default state (data-driven; for v1 configs that
    // is exactly 'idle', so routing behaviour is unchanged).
    const freeState = defaultStateId(objKey);
    let best = null;
    let bestD = Infinity;
    instances.forEach((inst) => {
      if (inst.key !== objKey || inst.state !== freeState) return;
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
    ObjectInteraction,
    tick,
    // card C: screen visuals
    modelReady,
    screenOf,
    // states-as-data (schema v2; v1 migrates onto the same records)
    statesFor,
    defaultStateFor: defaultStateId,
    frameCycleFor,
    resolveFrame,
    resolveFrameIndex,
    frameOf,
    // state→action links (object-states editor, t_e68b8d09)
    registerAction,
    listActions,
    // additive helpers (documented in docs/OBJECTS.md, card B)
    objectKeyForItem,
    labelFor,
    list,
    config: () => config,
    // card F: config editor support (design-bar Objects view, app.js)
    reloadConfig,
    rawConfig: () => rawConfig,
    configOverrideKey: () => OVERRIDE_KEY,
  };

  loadConfig();
  loadScreenFont();
})();