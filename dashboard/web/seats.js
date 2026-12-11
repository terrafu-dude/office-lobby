window.OL = window.OL || {};
OL.seats = (function () {
  'use strict';

  let agents = null, scene = null;
  let ROLE_COLORS = null, FURNITURE_TYPES = null, MODEL_BY_TYPE = null;
  let itemById = null, rotSize = null, cellToWorld = null, footprintCenter = null;
  let adjacentCells = null, isBlocked = null, cellClaimed = null, findPathToTarget = null;
  let roleKey = null, interactableById = null, arriveAtGoal = null;
  let renderItemInspector = null, refreshMenu = null;
  let sfx = null, toast = null, setBubble = null;

  function init(deps) {
    agents = deps.agents; scene = deps.scene;
    ROLE_COLORS = deps.ROLE_COLORS; FURNITURE_TYPES = deps.FURNITURE_TYPES;
    MODEL_BY_TYPE = deps.MODEL_BY_TYPE;
    itemById = deps.itemById; rotSize = deps.rotSize;
    cellToWorld = deps.cellToWorld; footprintCenter = deps.footprintCenter;
    adjacentCells = deps.adjacentCells; isBlocked = deps.isBlocked;
    cellClaimed = deps.cellClaimed; findPathToTarget = deps.findPathToTarget;
    roleKey = deps.roleKey; interactableById = deps.interactableById;
    arriveAtGoal = deps.arriveAtGoal;
    renderItemInspector = deps.renderItemInspector; refreshMenu = deps.refreshMenu;
    sfx = deps.sfx; toast = deps.toast; setBubble = deps.setBubble;
  }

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
        if (!itemById(Number(id))) return;  // item gone
        seats[id] = key;
      });
    } catch (e) { seats = {}; }
  }
  function saveSeats() {
    try { localStorage.setItem(SEATS_KEY, JSON.stringify(seats)); } catch (e) { /* storage unavailable — non-fatal */ }
  }
  function seatKeyOf(itemId) { return seats[String(itemId)] || null; }
  function seatItemForAgent(agent) {
    // Personas never hold seats: assignment is keyed by ROLE palette key, so
    // a persona would otherwise inherit its whole role group's chair (spec
    // persona-walkto, slice A: excluded from seat assignment).
    if (!agent || !agent.def || agent.def.persona) return null;
    const key = roleKey(agent.def);
    for (const id in seats) if (seats[id] === key) return itemById(Number(id));
    return null;
  }
  function resolveAgentKey(input) {
    const s = String(input == null ? '' : input);
    if (ROLE_COLORS[s]) return s;                       // already a palette key
    const a = agents.find(x => x.def.name === s);
    if (!a) return null;
    if (a.def.persona) return null;                    // personas are not seat holders
    return roleKey(a.def);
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
  function dropSeatFor(itemId) {
    const id = String(itemId);
    if (id in seats) { delete seats[id]; saveSeats(); }
  }
  function pruneSeats(keep) {
    let changed = false;
    for (const id in seats) if (!keep.has(id)) { delete seats[id]; changed = true; }
    return changed;
  }
  function setSeats(store) { seats = store; }

  // ---- Agent-coloured seat markers (disc + ring at the chair's base) ----
  const seatMarkerGroups = new Map();   // itemId -> THREE.Group
  let _markerRingGeo = null, _markerDiscGeo = null;
  function makeSeatMarker(color) {
    if (!_markerRingGeo) _markerRingGeo = new THREE.RingGeometry(0.42, 0.52, 32);
    if (!_markerDiscGeo) _markerDiscGeo = new THREE.CircleGeometry(0.42, 32);
    const g = new THREE.Group();
    const ring = new THREE.Mesh(
      _markerRingGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false })
    );
    const disc = new THREE.Mesh(
      _markerDiscGeo,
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
  // Reposition seat markers to their items each frame so discs follow dragged
  // or rotated chairs without needing an explicit sync call.
  const _markerCenter = { x: 0, z: 0 };
  function markerTick(g, id) {
    const item = itemById(Number(id));
    if (!item) return;
    footprintCenter(item, _markerCenter);
    g.position.set(_markerCenter.x, 0, _markerCenter.z);
  }
  function updateSeatMarkers() {
    if (!seatMarkerGroups.size) return;
    seatMarkerGroups.forEach(markerTick);
  }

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
    releaseSeatSnap(agent);
    agent.path = path; agent.pathIndex = 1;
    agent.walkGoal = { cx: last.cx, cz: last.cz, id: 'seat:' + item.id, label: 'chair', kind: 'seat', itemId: item.id };
    agent.navVersion = OL.pathfinding.navVersion;
    agent.state = 'walking';
    agent.intent = { kind: 'seat', itemId: item.id, cx: last.cx, cz: last.cz, label: 'chair' };
    agent.interactTarget = { id: 'seat:' + item.id, label: 'chair' };
  }

  const SEAT_SURFACE_LOCAL = {
    'Chairs/Foundry_Chair_Task_01': 0.45,
    'Chairs/Foundry_Chair_Task_02': 0.5,
    'Lounge/Foundry_Couch_Lobby_01': 0.45,
  };
  const SEATED_HIP = 0.436;
  function seatSurfaceFor(item) {
    const t = FURNITURE_TYPES[item.type] || {};
    const e = MODEL_BY_TYPE[item.type];
    const fit = t.fit || 1;
    if (e && SEAT_SURFACE_LOCAL[e.id] != null) return SEAT_SURFACE_LOCAL[e.id] * fit;
    if (item.type === 'sofa') return 0.45;
    const size = e && Array.isArray(e.size) ? e.size : null;
    if (t.role === 'chair' && size) return size[1] * fit * 0.53;
    if (t.role === 'lobby' && size) return size[1] * fit * 0.35;
    return 0.45 * fit;
  }
  function seatPoseFor(item, agent) {
    if (!item || !isSeatableItem(item) || !agent) return null;
    const t = FURNITURE_TYPES[item.type] || {};
    if (t.role === 'desk') return null;
    const { w, h } = rotSize(item);
    let best = null, bd = Infinity;
    for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) {
      const cx = item.cx + dx, cz = item.cz + dz;
      const d = Math.max(Math.abs(cx - agent.cx), Math.abs(cz - agent.cz));
      if (d < bd) { bd = d; best = { cx, cz }; }
    }
    if (!best) return null;
    const c = cellToWorld(best.cx, best.cz);
    return { x: c.x, y: seatSurfaceFor(item) - SEATED_HIP, z: c.z, rot: ((item.rot || 0) % 360) * Math.PI / 180 };
  }
  function releaseSeatSnap(agent) {
    if (!agent.seatSnap && !agent.seatStand) return;
    agent.seatSnap = false;
    agent.seatStand = false;
    agent.mesh.position.y = 0;
  }

  // Seat walks run ~2.4x normal speed so an assignment reads as responsive;
  // normal roaming keeps the base speed. Still animated along the A* path.
  const SEAT_WALK_MUL = 2.4;

  function arriveSeat(agent, goal) {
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
    const pose = seatPoseFor(item, agent);
    if (pose) {
      agent.mesh.position.set(pose.x, pose.y, pose.z);
      agent.mesh.rotation.y = pose.rot;
      agent.seatSnap = true;
      agent.seatStand = false;
    } else {
      agent.mesh.position.y = 0;
      agent.mesh.rotation.y = ((item.rot || 0) % 360) * Math.PI / 180;
      agent.seatSnap = false;
      agent.seatStand = true;
    }
    setBubble(agent, '💺 seated', 'chat', 2.4);
  }

  function snapLoungeSofa(agent) {
    const sofa = interactableById('lobby');
    const sofaItem = sofa && sofa.itemId != null ? itemById(sofa.itemId) : null;
    const pose = sofaItem ? seatPoseFor(sofaItem, agent) : null;
    if (pose) {
      agent.mesh.position.set(pose.x, pose.y, pose.z);
      agent.mesh.rotation.y = pose.rot;
      agent.seatSnap = true;
    }
  }

  function standUpOnSeatLoss(agent) {
    releaseSeatSnap(agent);
    const w = cellToWorld(agent.cx, agent.cz);
    agent.mesh.position.set(w.x, 0, w.z);
    agent.state = 'idle';
    agent.stateTimer = 0.4 + Math.random();
    agent.interactTarget = null;
    agent.intent = null;
    agent.task = '—';
  }

  // Restore persisted seat assignments (item ids must still exist in the
  // layout) and draw their markers; holders return to their chairs via the
  // normal idle intent (seatGoalFor) on the next startWalk.
  // Startup kick: a restored seat holder heads to the chair immediately
  // instead of waiting for its next idle timer.
  function boot() {
    loadSeats();
    syncSeatMarkers();
    agents.forEach(a => { if (seatItemForAgent(a)) goToSeat(a); });
  }

  return {
    init: init,
    boot: boot,
    get seats() { return seats; },
    setSeats: setSeats,
    SEATS_KEY: 'hermes-office-seats-v1',
    SEAT_WALK_MUL: SEAT_WALK_MUL,
    SEATED_HIP: SEATED_HIP,
    isSeatableItem: isSeatableItem,
    loadSeats: loadSeats,
    saveSeats: saveSeats,
    seatKeyOf: seatKeyOf,
    seatItemForAgent: seatItemForAgent,
    assignSeat: assignSeat,
    releaseSeat: releaseSeat,
    dropSeatFor: dropSeatFor,
    pruneSeats: pruneSeats,
    makeSeatMarker: makeSeatMarker,
    syncSeatMarkers: syncSeatMarkers,
    updateSeatMarkers: updateSeatMarkers,
    seatCellFor: seatCellFor,
    seatGoalFor: seatGoalFor,
    goToSeat: goToSeat,
    seatSurfaceFor: seatSurfaceFor,
    seatPoseFor: seatPoseFor,
    releaseSeatSnap: releaseSeatSnap,
    arriveSeat: arriveSeat,
    snapLoungeSofa: snapLoungeSofa,
    standUpOnSeatLoss: standUpOnSeatLoss,
  };
})();