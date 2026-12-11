/* Hermes Office — Milestone 1
   Low-poly grid office with simulated walking agents, chat/thinking bubbles,
   and clickable agents with an info menu. Simulated data, no real Hermes backend.
*/
(function () {
  'use strict';

  const GRID_W = OL.core.GRID_W, GRID_H = OL.core.GRID_H;
  const halfW = OL.core.halfW, halfH = OL.core.halfH;
  const renderer = OL.core.renderer;
  const scene = OL.core.scene;
  const M = OL.core.M;
  const box = OL.core.box;
  const cellToWorld = OL.core.cellToWorld;
  const worldToCell = OL.core.worldToCell;

  // Chunkier 3D: cap the pixel ratio at the pref (1 by default, 0.5 in "2x
  // pixels" mode) so 2x renders low and upscales with image-rendering:
  // pixelated on the canvas (set in index.html CSS).
  function applyPixelScale() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, OL.chrome.prefs.pixelScale));
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  applyPixelScale();
  OL.chrome.setPixelScaleApplier(applyPixelScale);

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

  const camera = OL.camera.camera;
  const orbit = OL.camera.orbit;
  const updateCamera = OL.camera.updateCamera;

  const CATALOG = OL.catalog.data;
  const MODEL_BY_TYPE = OL.catalog.modelByType;

  const {
    FURNITURE_TYPES, typeBlocks, typeMount, typeSupport, typeSnap, typeWallY,
    itemDims, rotSize, footprintCenter, itemById, WALL_DEFS, wallFromRot,
    wallBBox, wallMountPlacement, supportHeightAt, offsetOf, addFurnitureGroup,
    rebuildInteractables, saveLayout, pushLayoutHistory, undoLayout, redoLayout,
    undoStack, redoStack, deleteItem, rotateSelected, setDesignMode, updateHint,
    updateRotateLabel, findItemAtPointer, findAgentAtPointer,
    handleDesignPointerDown, handleDesignPointerMove, handleDesignPointerUp,
    wallMeshes, placeFloor, placeSurfaceAtPointer, placeWallAtPointer,
    wallPickAtPointer, nextId,
  } = OL.world;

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
  const separation = OL.pathfinding.Separation;

  let designMode = false;
  let selectedItemId = null;
  let pendingType = (CATALOG && Array.isArray(CATALOG.models) && CATALOG.models.length) ? ('m:' + CATALOG.models[0].id) : 'desk';
  let pendingRot = 0;  // ---------- Agents ----------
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
  function agentHasWork(a) {
    if (!a || !a.def) return false;
    const name = a.def.name;
    try {
      if (typeof kanbanTasks !== 'undefined' && kanbanTasks) {
        for (let i = 0; i < kanbanTasks.length; i++) {
          const t = kanbanTasks[i];
          if ((t.who === name || t.assignee === name) &&
              (t.col === 'running' || t.col === 'ready' || t.status === 'running')) return true;
        }
      }
    } catch (e) { }
    return false;
  }
  function stateBucket(state, agent) {
    if (agent) return agentHasWork(agent) ? 'working' : 'idle';
    if (state === 'walking' || state === 'interacting' || state === 'thinking') return 'working';
    return 'idle';   // idle, resting, seeking
  }

  // ---------- Voxel Foundry cast: animated character models ----------
  // Original CC0-1.0 characters generated by the Voxel Foundry pipeline (see
  // CREDITS.md). GLBs carry a node rig plus idle/walk/run/sit/sit_type/wave/
  // cheer/talk clips; crew.js reads them with the vendored three core build
  // (no GLTFLoader dependency).
  // Appearance construction goes through the AvatarBuilder seam
  // (avatar-builder.js, t_d3ca6e34): app.js resolves WHICH predefined look an
  // agent wears and hands it to AvatarBuilder.build(look); the seam owns the
  // loading path (URL convention, Crew cache, handle lifetime). No call site
  // here touches Crew.load or a GLB URL directly anymore.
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
    loadLookOverlay();   // v2 look documents (t_4e60a3e0) — same overlay pattern, own key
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

  // ---------- look layer: composable appearance data (t_4e60a3e0) ----------
  // Look schema v2 documents (look-schema.js) are the appearance source for
  // every agent. Persistence lives in look-store.js (window.LookStore); the
  // per-agent resolution below layers: stored document -> predefined setup
  // (deterministic first-start migration via LookSchema.setupDoc) -> legacy
  // base pick override. Fail-soft: an unreadable overlay is never clobbered.
  LookStore.load();
  window.addEventListener('pagehide', LookStore.flushSave);

  // Resolve an agent's look document (+ provenance for diagnostics). The
  // resolution order and the lazy first-start migration (an agent without a
  // stored v2 document gets its deterministic predefined setup assigned,
  // queued for persistence, reproduced identically on every later boot)
  // live in LookStore.resolveLook — this wrapper only feeds it the app-side
  // inputs (agent key, role, roster index, legacy v1 pick, catalog).
  function lookForAgent(a, i) {
    if (!window.LookSchema) return { look: { base: crewNameFor(a, i) }, provenance: 'v1 (LookSchema unavailable)' };
    return LookStore.resolveLook({
      key: agentKeyFor(a),
      role: roleKey(a.def),
      index: i,
      legacyPick: crewAssignmentFor(a),
      catalogNames: crewCatalogNames,
    });
  }

  // Per-agent AvatarHandle bookkeeping: which handle (and therefore which
  // Crew-cache references) an agent's current look holds. Set on every
  // successful apply; released on swap. (Kept here — the composition root —
  // so OL.agents stays free of loader knowledge.)
  const crewHandles = new WeakMap();

  function loadCrew() {
    if (!window.AvatarBuilder) return;
    // Wait for the crew config (file assignments + catalog) so a seeded
    // assignment is honoured on the FIRST pass, not just after a reload.
    crewReady.then(() => {
      // One build per agent through the seam (look schema v2 documents).
      // Crew.load caches by URL and the modular builder dedupes in-flight
      // loads, so agents sharing a base body load it once. The first
      // resolution also runs the first-start look migration (a profile
      // saved before t_4e60a3e0 gets its predefined setup persisted here).
      agents.forEach((a, i) => {
        const resolved = lookForAgent(a, i);
        window.AvatarBuilder.build(resolved.look).then(handle => {
          if (!a.crew && applyCrewModel(a, handle.model, resolved.look.base)) {
            a.crewLookSig = window.LookSchema ? LookSchema.serialize(resolved.look) : null;
            handle.retain();
            crewHandles.set(a, handle);
          } else {
            handle.dispose();   // not installed (agent already has crew) — reclaim
          }
        }).catch(err => console.warn('[crew] ' + resolved.look.base + ' failed to load:', err && err.message));
      });
    });
  }

  // Live swap after a dropdown change (crew-selection card): re-resolve the
  // agent's look and re-apply it through the AvatarBuilder seam. No-op when
  // the agent already shows the resolved look (same base AND same look
  // document signature — a v2 field change short of the base, e.g. a hair
  // color, still re-renders).
  function applyAgentCrew(agent) {
    if (!agent || !window.AvatarBuilder) return;
    const i = agents.indexOf(agent);
    const resolved = lookForAgent(agent, i < 0 ? 0 : i);
    const sig = window.LookSchema ? LookSchema.serialize(resolved.look) : null;
    if (agent.crew && agent.crewModelName === resolved.look.base && agent.crewLookSig === sig) return;
    const prevHandle = crewHandles.get(agent) || null;
    window.AvatarBuilder.build(resolved.look).then(handle => {
      if (!applyCrewModel(agent, handle.model, resolved.look.base)) { handle.dispose(); return; }
      if (prevHandle && prevHandle.model === handle.model) { handle.dispose(); return; }
      handle.retain();
      if (prevHandle) prevHandle.release();
      crewHandles.set(agent, handle);
      agent.crewLookSig = sig;
    }).catch(err => console.warn('[crew] ' + resolved.look.base + ' failed to load:', err && err.message));
  }

  // ---------- designer bridges (t_e1e08d55) ----------
  // The designer panel (avatar-designer.js) previews drafts live and confirms
  // through these three bridges. Preview builds are seq-guarded: a slower
  // superseded build is disposed, never installed — and cancel/commit bump
  // the counter so an in-flight preview can never land after the restore.
  let designerPreviewSeq = 0;

  function previewAgentLook(agent, doc) {
    if (!agent || agents.indexOf(agent) < 0 || !window.AvatarBuilder || !window.LookSchema) return Promise.resolve(false);
    const L = LookSchema.normalize(doc);
    if (!L) return Promise.resolve(false);
    const sig = LookSchema.serialize(L);
    if (agent.crewLookSig === sig) return Promise.resolve(true); // already wearing it
    const seq = ++designerPreviewSeq;
    return window.AvatarBuilder.build(L).then(handle => {
      if (seq !== designerPreviewSeq || agents.indexOf(agent) < 0) { handle.dispose(); return false; }
      if (!applyCrewModel(agent, handle.model, L.base)) { handle.dispose(); return false; }
      const prevHandle = crewHandles.get(agent) || null;
      if (prevHandle && prevHandle.model === handle.model) { handle.dispose(); return true; }
      handle.retain();
      if (prevHandle) prevHandle.release();
      crewHandles.set(agent, handle);
      agent.crewLookSig = sig;
      return true;
    }).catch(err => { console.warn('[designer] preview build failed:', err && err.message); return false; });
  }

  // Confirm path: validate + store through LookStore (never half-written),
  // drop a legacy v1 pick the new base overrides, then re-resolve (no-op when
  // the preview already showed this exact document).
  function commitAgentLook(agent, doc) {
    if (!agent || agents.indexOf(agent) < 0) return { ok: false, reason: 'The agent left the office.' };
    const key = agentKeyFor(agent);
    const saved = window.LookStore ? LookStore.setLook(key, doc, crewKnownNames()) : null;
    if (!saved) return { ok: false, reason: 'The look failed validation or the overlay is not writable.' };
    if (key && crewUserAssignments[key] && crewUserAssignments[key] !== saved.base) {
      delete crewUserAssignments[key];   // stored document now wins over the legacy pick
      queueCrewSave();
    }
    designerPreviewSeq++;                // dispose any in-flight preview build
    applyAgentCrew(agent);
    return { ok: true, look: saved };
  }

  function restoreAgentLook(agent) {
    designerPreviewSeq++;                // dispose any in-flight preview build
    applyAgentCrew(agent);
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
    isBlocked, nearestFree, nearestFreeUnclaimed: separation.nearestFreeUnclaimed, pathFor, findPathToTarget,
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
  const walkTo = OL.agents.walkTo;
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
    openDesigner: (a) => { if (OL.designer) OL.designer.open(a); },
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

  OL.world.init({
    sfx, toast, agents, closeMenu, itemTypeLabel, getObjectsView,
    getPendingType: () => pendingType,
    getPendingRot: () => pendingRot,
    setPendingRot: (r) => { pendingRot = r; },
    onDesignMode: (v) => { designMode = v; },
    onSelected: (id) => { selectedItemId = id; },
  });  agentDefs.forEach((def, i) => agents.push(spawnAgent(def, i)));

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
    adjacentCells, isBlocked, cellClaimed: separation.isCellClaimed, findPathToTarget,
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
  function interactableById(id) { const list = OL.world.interactables; for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }

  // ---------- Raycast click ----------
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  // Walk-to command (t_b035f4c6): a ground-plane raycast turns an empty-floor
  // click into a grid cell. floorHit is scratch state reused per click.
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const floorHit = new THREE.Vector3();
  const WALKTO_FAIL_TEXT = {
    unreachable: "🚫 can't get there",
    claimed: '🚫 spot taken',
    offgrid: '🚫 outside the office',
    'no-destination': '🚫 nowhere to go',
    'invalid-agent': '🚫',
  };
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
    // design mode — design mode has its own pointerup). Furniture clicks
    // intentionally stay on the inspector — walk-to is floor-only.
    const furnitureId = findItemAtPointer(e);
    if (furnitureId !== null) { openItemInspector(furnitureId); return; }
    // Empty floor (t_b035f4c6): with an agent selected this is a walk-to
    // command — intersect the ground plane, convert to a grid cell and
    // direct the selected agent there. The menu stays open so the walk state
    // is visible live; a refused command (unreachable / claimed / off-grid)
    // shows a short bubble on the agent. Without a selection the click keeps
    // its old meaning: close the menu.
    const sel = getSelectedAgent();
    if (sel && raycaster.ray.intersectPlane(floorPlane, floorHit)) {
      const cell = worldToCell(floorHit.x, floorHit.z);
      const res = walkTo(sel, cell);
      if (!res.ok) {
        OL.bubbles.setBubble(sel, WALKTO_FAIL_TEXT[res.reason] || "🚫 can't go there", 'chat', 1.8);
      }
      return;
    }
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

  // ---------- avatar designer UI (t_e1e08d55) ----------
  // The panel edits one agent's look document through the pure controller
  // (look-designer.js); the scene-side ops below are the only bridges it
  // gets. The accessory vocabulary comes from the modular builder's part
  // registry, so the UI can only offer slots/items the renderer knows.
  OL.designer.init({
    isAlive: (a) => agents.indexOf(a) >= 0,
    agentName: (a) => (a && a.def && a.def.name) || 'agent',
    resolvedLook: (a) => lookForAgent(a, Math.max(0, agents.indexOf(a))),
    roleFor: (a) => roleKey(a.def),
    indexFor: (a) => Math.max(0, agents.indexOf(a)),
    catalogNames: crewKnownNames,
    accessorySlots: () => {
      const parts = window.ModularAvatarBuilder && window.ModularAvatarBuilder._parts;
      const slots = {};
      if (parts && parts.accessories) {
        for (const item in parts.accessories) {
          if (Object.prototype.hasOwnProperty.call(parts.accessories, item)) slots[item] = parts.accessories[item].slot;
        }
      }
      return slots;
    },
    previewLook: previewAgentLook,
    commitLook: commitAgentLook,
    restoreLook: restoreAgentLook,
    focusAgent: (a) => focusAgent(a, true),
    toast,
  });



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
    // The designer panel owns Esc while it is open (discard the draft +
    // close) — checked before rail-nav handling, which would back the rail
    // out first.
    if (e.key === 'Escape' && OL.designer && OL.designer.isOpen()) { OL.designer.cancel(); e.preventDefault(); return; }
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
  const _carryFirst = new Map(), _carryCount = new Map();
  function carryIndex() {
    _carryFirst.clear();
    _carryCount.clear();
    for (let i = 0; i < kanbanTasks.length; i++) {
      const t = kanbanTasks[i];
      if (t.col !== 'running' && t.col !== 'ready') continue;
      const n = t.who;
      if (!_carryFirst.has(n)) { _carryFirst.set(n, t); _carryCount.set(n, 1); }
      else _carryCount.set(n, _carryCount.get(n) + 1);
    }
  }
  function updateTaskPapers() {
    carryIndex();
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      if (handoffAnim && (a === handoffAnim.fromAgent || a === handoffAnim.toAgent)) {
        a.paper.visible = false;
        if (a === handoffAnim.toAgent) a.carrying = handoffAnim.task.title; // shown after animation
        else a.carrying = null;
        continue;
      }
      const t = _carryFirst.get(a.def.name) || null;
      a.paper.visible = !!t;
      a.carrying = t ? t.title : null;
    }
    syncShadows(_carryCount);
  }

  // ---------- Duplicate agents for multi-task workers ----------
  // An agent with N in-progress tasks gets (N-1) clones, each on a spare desk,
  // so parallel work is visible at a glance.
  const shadows = {};
  function syncShadows(count) {
    const desk = interactableById('desk');
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      const extra = Math.max(0, (count.get(a.def.name) || 0) - 1);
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
      for (let k = 0; k < list.length; k++) {
        if (!desk || !desk.cells.length) break;
        const cell = desk.cells[(a.seatIndex + k + 1) % desk.cells.length];
        const w = cellToWorld(cell[0], cell[1]);
        list[k].mesh.position.set(w.x, 0, w.z);
      }
    }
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
  const objectInteraction = (window.OfficeObjects && window.OfficeObjects.ObjectInteraction) || null;
  const toolClaims = objectInteraction ? objectInteraction.view : new Map();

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
    if (objectInteraction) objectInteraction.release(t.id, agent.def.name);
    if (toIdle && window.OfficeObjects && window.OfficeObjects.stateOf(t.id) != null) {
      // return to the object's DEFAULT state (data-driven: v1 configs → 'idle',
      // user types → their initialState — no hardcoded state name here)
      const target = (objectInteraction && objectInteraction.defaultState)
        ? objectInteraction.defaultState(t.id) : null;
      window.OfficeObjects.setState(t.id, target || 'idle');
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
    const claim = objectInteraction && objectInteraction.claim(id, a.def.name, d.tool);
    if (!claim) return false;
    // Feature #2 prototype (t_e7855b0f): rule-engine hook at the start gate
    // (§5.1 — right after the claim succeeds, before pathfinding). evaluate()
    // is pure and the flag ships OFF (§5.6), so ruleState stays null and
    // every branch below takes the data-driven default path (t_3d47e4ef).
    let ruleState = null;
    let ruleCurState = null;
    try {
      if (window.OfficeRules) {
        ruleCurState = window.OfficeObjects.stateOf(id);
        const ro = window.OfficeRules.evaluate({
          phase: 'start', tool: d.tool,
          callId: (d.call_id != null) ? d.call_id : null,
          agent: a.def.name, agentState: a.state,
          objectKey: objKey, instanceId: Number(id),
          currentState: ruleCurState,
          claimedBy: a.def.name
        });
        if (ro && ro.kind === 'transition') ruleState = ro.state;
      }
    } catch (err) {
      console.warn('[rules] engine error (start gate): ' + ((err && err.message) ? err.message : err));
    }
    const label = d.label || d.tool;
    const olabel = window.OfficeObjects.labelFor(objKey) || objKey;

    // Seated at the bound desk: stay seated, drive the object only.
    if (seatedAtInstance(a, id)) {
      a.toolInst = { id, tool: d.tool, label, moved: false, ruleState };
      // Routing priority: §5.4 rule outcome (t_e7855b0f, flag ON) → data-driven
      // tool edge (t_3d47e4ef) → legacy 'interacting'. A hold (rule state ==
      // current) applies nothing. Flag off → ruleState null → data-driven
      // resolution, which for recipes without declared tool edges falls back
      // to 'interacting' byte-for-byte.
      if (window.OfficeObjects.stateOf(id) != null) {
        if (ruleState != null) {
          if (ruleState !== ruleCurState) window.OfficeObjects.setState(id, ruleState);
        } else {
          // data-driven target state (declared tool edges → legacy
          // 'interacting' → first non-default state); no hardcoded name
          let target = window.OfficeObjects.routeStateForTool
            ? window.OfficeObjects.routeStateForTool(id, d.tool) : null;
          if (target == null) target = 'interacting'; // defensive: legacy machine
          window.OfficeObjects.setState(id, target);
        }
      }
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
        a.toolInst = { id, tool: d.tool, label, moved: true, ruleState };
        arriveAtGoal(a, { kind: 'tool', id, label, cx: a.cx, cz: a.cz });
        return true;
      }
      objectInteraction.release(id, a.def.name);
      return false;                                 // unreachable → in place
    }
    a.toolInst = { id, tool: d.tool, label, moved: true, ruleState };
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
    // Feature #2 prototype (t_e7855b0f): end-phase rules are evaluated while
    // the claim is still held (§5.5). A matching transition replaces today's
    // release-to-idle; every other outcome (flag off included) is byte-for-byte
    // today's behavior.
    let ruleState = null;
    try {
      if (window.OfficeRules) {
        const ro = window.OfficeRules.evaluate({
          phase: 'end', tool: d.tool,
          callId: (d.call_id != null) ? d.call_id : null,
          agent: a.def.name, agentState: a.state,
          objectKey: (window.OfficeObjects && window.OfficeObjects.objectForTool) ? window.OfficeObjects.objectForTool(t.tool) : null,
          instanceId: Number(t.id),
          currentState: window.OfficeObjects ? window.OfficeObjects.stateOf(t.id) : null,
          claimedBy: a.def.name
        });
        if (ro && ro.kind === 'transition') ruleState = ro.state;
      }
    } catch (err) {
      console.warn('[rules] engine error (end gate): ' + ((err && err.message) ? err.message : err));
    }
    releaseToolClaim(a, ruleState == null);
    if (ruleState != null && window.OfficeObjects && window.OfficeObjects.stateOf(t.id) != null) {
      const cur = window.OfficeObjects.stateOf(t.id);
      if (ruleState !== cur) window.OfficeObjects.setState(t.id, ruleState);   // hold: equal → skip (§5.3)
    }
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
    agents, scene, camera, renderer, updateCamera, openMenu, startHandoff, getSysop, handoffState: () => handoffAnim, getLayout: () => OL.world.layout, designMode: () => designMode, setDesignMode, getSelected: () => selectedItemId, findPath, findPathToTarget, itemDims, isBlocked: (cx, cz) => isBlocked(cx, cz), getBlocked: OL.pathfinding.getBlocked, navVersion: () => OL.pathfinding.navVersion, sourceMode: () => (window.source ? window.source.getMode() : 'none'), sourceState: () => (window.source ? window.source.getState() : null), cellScreenPos: (cx, cz) => {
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
    for (let i = 0; i < agents.length; i++) updateAgent(agents[i], dt);
    separateAgents();   // hard minimum-separation pass (t_969857e7) — after all movement
    OL.agents.stepMilestones(agents);   // v2 telemetry (R5): milestone agent.steps events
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
      // Look-layer QA hook (t_4e60a3e0): per agent, the resolved v2 look
      // document, where it came from (overlay / setup / legacy pick), and
      // the signature of the look currently rendered.
      looks: () => agents.map((a, i) => {
        const r = lookForAgent(a, i);
        return {
          name: a.def.name,
          look: r.look,
          provenance: r.provenance,
          renderedSig: a.crewLookSig || null,
          crewModelName: a.crewModelName || null,
        };
      }),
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
        const item = { id: nextId(), type, cx: 0, cz: 0, ox: 0.5, oz: 0.5, rot: def.rot, y };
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
        OL.world.layout.push(item);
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
      serializedLayout: () => JSON.stringify(OL.world.layout.map(i => ({ type: i.type, cx: i.cx, cz: i.cz, ox: i.ox, oz: i.oz, facing: i.facing, rot: i.rot || 0, y: i.y || 0 }))),
      railOpen: getRailOpen,
      railTab: getRailTab,
      // card D QA hooks: inject a contract event + inspect tool routing state
      emitEvent: (type, data) => { const ev = { type, ts: Date.now(), data: data || {} }; if (window.source && window.source.emit) window.source.emit(ev); else applyEvent(ev); },   // P8: inject through the bus when present so it is stamped like any producer emit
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
      // persona entity QA hooks (slice A, t_ee0813ee): spawn the user persona
      // on an exact cell (or the nearest free one) and inspect its occupancy
      spawnPersona: (def, cell) => OL.agents.spawnPersona(def, cell ? { cell } : null),
      persona: () => agents.find(a => a.def.persona) || null,
      personaCell: () => {
        const p = agents.find(a => a.def.persona);
        return p ? { cx: p.cx, cz: p.cz } : null;
      },
      // objects acceptance hook (Objects A): live interactables registry
      interactables: () => OL.world.interactables.map(i => ({ id: i.id, label: i.label, cells: i.cells })),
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
      // Walk-to QA hook (t_b035f4c6): direct an agent to a cell {cx, cz} or an
      // entity-referenceable target {itemId} (resolved to the interactable /
      // layout item) — returns the walkTo result object ({ok, dest, path} or
      // {ok:false, reason}), or null when the agent is unknown.
      walkTo: (name, dest) => {
        const a = agents.find(x => x.def.name === name) || agents.find(x => roleKey(x.def) === name);
        if (!a) return null;
        const d = (dest && dest.itemId != null)
          ? (interactableById(Number(dest.itemId)) || itemById(Number(dest.itemId)))
          : dest;
        return walkTo(a, d);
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
