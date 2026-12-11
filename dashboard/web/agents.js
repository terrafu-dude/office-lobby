window.OL = window.OL || {};
OL.agents = (function () {
  'use strict';

  let scene = null, renderer = null;
  let box = null, rotSize = null, paperMat = null, cellToWorld = null;
  let isBlocked = null, nearestFree = null, nearestFreeUnclaimed = null;
  let pathFor = null, findPathToTarget = null;
  let agentWork = null, doingFor = null, interactableById = null, itemById = null;
  let releaseToolClaim = null, getSelectedAgent = null, onDespawn = null;

  function init(deps) {
    scene = deps.scene; renderer = deps.renderer;
    box = deps.box; rotSize = deps.rotSize; paperMat = deps.paperMat;
    cellToWorld = deps.cellToWorld;
    isBlocked = deps.isBlocked; nearestFree = deps.nearestFree;
    nearestFreeUnclaimed = deps.nearestFreeUnclaimed;
    pathFor = deps.pathFor; findPathToTarget = deps.findPathToTarget;
    agentWork = deps.agentWork; doingFor = deps.doingFor;
    interactableById = deps.interactableById; itemById = deps.itemById;
    releaseToolClaim = deps.releaseToolClaim;
    getSelectedAgent = deps.getSelectedAgent; onDespawn = deps.onDespawn;
  }

  const agents = [];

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
    // targetHeight: the look builder's whole-body height target (look schema
    // v2 `build` — variant preset × height multiplier). Absent (monolithic
    // payload) it normalizes to the standard 1.8 m exactly as before.
    const target = model.targetHeight || 1.8;
    inst.scale.setScalar(target / h);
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
    if (agent.seatStand) return 'idle';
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
  let _roleRingGeo = null;
  function makeRoleRing(def) {
    if (!_roleRingGeo) _roleRingGeo = new THREE.RingGeometry(0.48, 0.62, 40);
    const mesh = new THREE.Mesh(
      _roleRingGeo,
      new THREE.MeshBasicMaterial({ color: roleColorFor(def), transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.025;
    mesh.renderOrder = 4;
    return mesh;
  }
  function updateAgentIdentity() {
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      const p = a.mesh.position;
      a.ring.position.set(p.x, 0.025, p.z);
      a.label.position.set(p.x, p.y + 1.92, p.z);   // base (unlifted) anchor
      const d = OL.camera.camera.position.distanceTo(a.label.position);
      a._labelDist = d;
      // selected agent: bright ring + slow pulse so it stays highlighted
      const sel = a === getSelectedAgent();
      a.ring.material.opacity = sel ? (0.75 + 0.25 * Math.abs(Math.sin(a.bobPhase))) : 0.9;
      a.ring.scale.setScalar(sel ? 1.4 : 1);
    }
  }

  // Build ONE agent (mesh + name label + role ring + task paper) at the nearest
  // free cell to its nominal start. Used at init AND by syncAgentsToRoster()
  // for live roster updates — spawning lives here, nowhere in the init block.
  // `requested` (persona spawns only) asks for an exact cell; a blocked request
  // degrades to the nominal aisle cell like any other spawn.
  function spawnAgent(def, i, requested) {
    const mesh = makeAgentMesh(def);
    // Agents must never spawn inside furniture: pick the nearest free cell to
    // the nominal start so an idle agent is never in a blocked cell. Cells
    // another agent already holds are skipped too (t_969857e7) so two spawns
    // never stack on the same spot when nominal cells collide or are blocked.
    const nominal = (requested && !isBlocked(requested.cx, requested.cz))
      ? { cx: requested.cx, cz: requested.cz }
      : { cx: 6 + i * 3, cz: 8 };   // z=8 is the east-west aisle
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
    const paperMesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.03, 0.42), paperMat);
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
      // v2 telemetry (audit R5): walked-step counter, incremented in
      // AgentBehavior.roam.update; emitted as agent.steps by app.js at
      // STEP_MILESTONE_EVERY multiples.
      _steps: 0,
      task: '—',
      bobPhase: Math.random() * 10,
      toolInst: null,       // Objects D: { id, tool, label, moved, ruleState } office-object instance held by a tool call (ruleState: feature-#2 prototype stash, null unless a rule fired)
    };
    mesh.userData.agentIndex = i;
    return agent;
  }
  function despawnAgent(a) {
    OL.bubbles.removeAgentBubbles(a);
    // Objects D: free any office-object instance this agent holds (an agent
    // that dies/respawns mid-route must not leave the instance claimed).
    if (a.toolInst) releaseToolClaim(a, true);
    onDespawn(a);
    if (OL.camera.follow === a) OL.camera.setFollow(null);
    if (a.mesh.parent) a.mesh.parent.remove(a.mesh);
    if (a.label.parent) a.label.parent.remove(a.label);
    if (a.ring.parent) a.ring.parent.remove(a.ring);
  }
  // ---------- Persona (user) entity — slice A (t_ee0813ee) ----------
  // A persona is a full agent record with def.persona = true, built through
  // the SAME spawnAgent path: it occupies exactly one cell (cx/cz + mesh),
  // joins the agents array that the claim registry (cellClaimed /
  // nearestFreeUnclaimed), the per-frame separation pass and the bubble/label
  // layout all iterate — so it participates in every pinned system with zero
  // duplicated logic. Its movement/position state lives on the persona record
  // itself, never on another agent. Spawn opts: { cell } requests an exact
  // cell (the user's spot); a blocked or claimed request degrades to the
  // nearest free unclaimed cell, same as any spawn.
  function spawnPersona(def, opts) {
    opts = opts || {};
    const pdef = Object.assign({}, def || {}, { persona: true });
    if (!pdef.name) pdef.name = 'You';
    if (pdef.skin == null) pdef.skin = 0xeac086;   // neutral default skin tone
    const agent = spawnAgent(pdef, agents.length, opts.cell || null);
    agent.persona = true;
    agents.push(agent);
    return agent;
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

  // ---------- Intent-driven behaviour ----------
  // Movement follows real work: an agent with an in-progress task walks to the
  // typewriter (text tasks) or a desk (everything else) and works there; an
  // idle agent settles on the lobby sofa. No more random wandering.
  const WRITING_RE = /writ|docs?|devlog|note|readme|draft|essay|prose|blog|script|report|spec/i;

  function intentFor(agent) {
    // Persona (user) entities have no autonomous routing: they stand put and
    // are moved only by explicit commands (pendingGoal / walk-to). No seat,
    // sofa or door goals — the persona's position state is its own (slice A).
    if (agent.def.persona) return null;
    const tasks = doingFor(agent.def.name);
    if (!tasks.length) {
      // an assigned seat is the idle destination (takes priority over the sofa)
      const seatGoal = OL.seats.seatGoalFor(agent);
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
      const cell = OL.seats.seatCellFor(sofa, agent.seatIndex, agent);
      return cell ? { kind: 'rest', cx: cell.cx, cz: cell.cz, id: 'lobby', label: 'lobby sofa' } : null;
    }
    const writing = tasks.some(t => WRITING_RE.test(String(t.title || '')));
    const it = interactableById(writing ? 'typewriter' : 'desk') || interactableById('desk');
    if (!it) return null;
    const cell = OL.seats.seatCellFor(it, agent.seatIndex, agent);
    return cell ? { kind: 'work', cx: cell.cx, cz: cell.cz, id: it.id, label: it.label, task: tasks[0] } : null;
  }

  function arriveAtGoal(agent, goal) {
    goal = goal || { kind: 'rest', id: 'idle', label: 'idle' };
    if (goal.kind === 'walk') {
      // User-directed walk-to arrived (t_b035f4c6): the destination was a
      // place, not an interaction — clear the walk bookkeeping (so the
      // walking state is observably gone) and hand the agent back to normal
      // goal selection (idle → startWalk on its timer).
      agent.walkGoal = null;
      agent.path = [];
      agent.pathIndex = 0;
      agent.intent = null;
      agent.interactTarget = null;
      setBehavior(agent, 'idle');
      agent.stateTimer = 0.6 + Math.random() * 1.2;
      return;
    }
    agent.intent = goal;
    agent.interactTarget = { id: goal.id, label: goal.label };
    if (goal.kind === 'seat') {
      OL.seats.arriveSeat(agent, goal);
      return;
    }
    if (goal.kind === 'rest' && goal.id === 'lobby') {
      setBehavior(agent, 'seek', goal);
      OL.seats.snapLoungeSofa(agent);
      return;
    }
    setBehavior(agent, 'seek', goal);
  }

  function startWalk(agent) {
    const goal = agent.pendingGoal || intentFor(agent);
    agent.pendingGoal = null;
    OL.seats.releaseSeatSnap(agent);
    if (!goal) { setBehavior(agent, 'idle'); agent.stateTimer = 1; return; }
    const path = pathFor(agent, goal);
    if (!path || path.length < 2) { arriveAtGoal(agent, goal); return; }
    agent.path = path; agent.pathIndex = 1; // path includes start
    agent.walkGoal = { cx: goal.cx, cz: goal.cz, id: goal.id, label: goal.label, kind: goal.kind };
    agent.navVersion = OL.pathfinding.navVersion;
    setBehavior(agent, 'roam');
    agent.intent = goal;
    agent.interactTarget = { id: goal.id, label: goal.label };
  }

  // Recompute a walking agent's cached path toward its current walkGoal. Used
  // when the layout changed (navVersion bump), the agent's own cell became
  // blocked (furniture placed on it), or the next waypoint is now blocked.
  // Falls back to the nearest reachable cell and never walks through a wall.
  function repathAgent(agent) {
    const goal = agent.walkGoal;
    if (!goal) { setBehavior(agent, 'idle'); agent.stateTimer = 0.5; return; }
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
    agent.navVersion = OL.pathfinding.navVersion;
    if (agent.path.length < 2) arriveAtGoal(agent, goal);
    else {
      setBehavior(agent, 'roam');
      agent.intent = goal;
      agent.interactTarget = { id: goal.id, label: goal.label };
    }
  }

  // ---------- Walk-to command (t_b035f4c6: user-directed movement) ----------
  // Stand an agent down from any directed movement: release a tool claim it
  // holds (a user command supersedes tool routing — G8 — so the instance is
  // given back, never stranded), drop the seat snap, and clear the walk
  // bookkeeping (pendingGoal + path + goal + intent).
  function standDownFromWalk(agent) {
    if (agent.toolInst) releaseToolClaim(agent, true);
    OL.seats.releaseSeatSnap(agent);
    agent.pendingGoal = null;
    agent.path = [];
    agent.pathIndex = 0;
    agent.walkGoal = null;
    agent.intent = null;
    agent.interactTarget = null;
  }

  // Direct an agent to a place: a {cx, cz} cell (the shape the A* module
  // expects) or an entity-referenceable target (a layout item / interactable
  // with a `cells` footprint — the T2.3 convention; the walk lands on the
  // nearest reachable cell ADJACENT to it). Blocked-cell clicks resolve to an
  // adjacent approach cell, so clicking furniture paths next to it.
  //
  // The agent transitions into the registered walking state via the behavior
  // registry (AgentBehavior.roam → state 'walking'); the goal carries
  // kind:'walk' so arrival dispatches through arriveAtGoal's walk branch,
  // which clears the goal and hands the agent back to normal goal selection.
  //
  // Failure contract: unreachable / claimed / off-grid destinations return
  // {ok:false, reason} and leave the agent in its PRIOR state — no ad-hoc
  // flags, no retries, no silent degrade. Pathing is strict A* (findPath, no
  // fallbackPath): a user command either reaches the place or fails cleanly;
  // the nearest-reachable degrade stays reserved for autonomous repath
  // (repathAgent) where the goal was system-chosen.
  //
  // Exclusion rules respected while walking: the destination is validated
  // against the Separation claim registry (a cell another agent holds or
  // walks toward as its goal is refused — the same goal-exclusivity rule
  // seatCellFor/nearestFreeUnclaimed apply), and the per-frame separation
  // pass (separateAgents) keeps applying to the walker untouched.
  function walkTo(agent, destination) {
    if (!agent || typeof agent.cx !== 'number' || !agent.mesh) return { ok: false, reason: 'invalid-agent' };
    if (!destination) return { ok: false, reason: 'no-destination' };
    // Seated agents are anchored to their chair: stand up through the seats
    // module's established seam (releases the snap, clears intent), then walk.
    if (agent.state === 'seated') OL.seats.standUpOnSeatLoss(agent);

    // 1) Resolve the destination to concrete walkable candidate cells.
    let candidates = [];
    let goalId = null, goalLabel = '';
    if (Array.isArray(destination.cells) || destination.cx === undefined) {
      // Entity-referenceable target: approach cells around its footprint,
      // nearest to the agent first (Chebyshev).
      goalId = destination.id != null ? destination.id : null;
      goalLabel = destination.label || 'target';
      candidates = OL.pathfinding.adjacentCellsToTarget(destination)
        .slice()
        .sort((a, b) => Math.max(Math.abs(a.cx - agent.cx), Math.abs(a.cz - agent.cz)) -
                        Math.max(Math.abs(b.cx - agent.cx), Math.abs(b.cz - agent.cz)));
    } else {
      const cx = destination.cx, cz = destination.cz;
      if (cx < 0 || cz < 0 || cx >= OL.pathfinding.gridW || cz >= OL.pathfinding.gridH) {
        return { ok: false, reason: 'offgrid' };
      }
      goalLabel = 'the marked spot';
      if (isBlocked(cx, cz)) {
        // Furniture/wall cell: path to the nearest walkable cell next to it.
        candidates = OL.pathfinding.adjacentCells(cx, cz);
      } else {
        candidates = [{ cx, cz }];
      }
    }
    if (!candidates.length) return { ok: false, reason: 'unreachable' };

    // 2) Goal exclusivity: refuse a cell another agent holds (current cell or
    //    walk goal) — the claim registry is the single source for this.
    const open = candidates.filter(c => !OL.pathfinding.cellClaimed(c.cx, c.cz, agent));
    if (!open.length) return { ok: false, reason: 'claimed' };

    // 3) Strict A* to the nearest unclaimed candidate (no fallbackPath).
    let path = null, dest = null;
    for (const c of open) {
      const p = OL.pathfinding.findPath({ cx: agent.cx, cz: agent.cz }, c);
      if (p && p.length) { path = p; dest = c; break; }
    }
    if (!path) return { ok: false, reason: 'unreachable' };

    // 4) Already standing on an approach cell: nothing to walk. If the agent
    //    is mid-walk toward somewhere else, this cancels the walk instead
    //    (interruption): stand down, snap back onto the recorded cell, idle.
    if (path.length < 2) {
      if (agent.state === 'walking') {
        standDownFromWalk(agent);
        const w = cellToWorld(agent.cx, agent.cz);
        agent.mesh.position.x = w.x;
        agent.mesh.position.z = w.z;
        setBehavior(agent, 'idle');
        agent.stateTimer = 0.6 + Math.random() * 1.2;
      }
      return { ok: true, arrived: true };
    }

    // 5) Install the walk: the registered walking state via the behavior
    //    registry (setBehavior → roam → state 'walking'). Releasing any held
    //    tool claim happens first (stand-down), so a retarget mid-tool-route
    //    never strands the instance claim.
    standDownFromWalk(agent);
    agent.path = path;
    agent.pathIndex = 1;               // path includes the start cell
    agent.walkGoal = { cx: dest.cx, cz: dest.cz, id: goalId, label: goalLabel, kind: 'walk' };
    agent.navVersion = OL.pathfinding.navVersion;
    agent.intent = { kind: 'walk', cx: dest.cx, cz: dest.cz, id: goalId, label: goalLabel };
    setBehavior(agent, 'roam');
    return { ok: true, dest: { cx: dest.cx, cz: dest.cz }, path: path };
  }

  const AgentBehavior = {
    idle: {
      state: 'idle',
      enter(agent) { },
      update(agent, dt) {
        if (agent.stateTimer <= 0) startWalk(agent);
      },
      exit(agent) { },
    },
    roam: {
      state: 'walking',
      enter(agent) { },
      update(agent, dt) {
        if (agent.navVersion !== OL.pathfinding.navVersion ||
            (agent.path[agent.pathIndex] && isBlocked(agent.path[agent.pathIndex].cx, agent.path[agent.pathIndex].cz)) ||
            isBlocked(agent.cx, agent.cz)) {
          repathAgent(agent);
          agent.bobPhase += dt * 8;
          if (agent.state !== 'walking') return;
        }
        if (agent.pathIndex >= agent.path.length) {
          const last = agent.path[agent.path.length - 1];
          agent.cx = last.cx; agent.cz = last.cz;
          arriveAtGoal(agent, agent.intent);
          return;
        }
        const target = agent.path[agent.pathIndex];
        const { x: tx, z: tz } = cellToWorld(target.cx, target.cz);
        const pos = agent.mesh.position;
        const dx = tx - pos.x, dz = tz - pos.z;
        const dist = Math.hypot(dx, dz);
        const step = agent.speed * (agent.intent && agent.intent.kind === 'seat' ? OL.seats.SEAT_WALK_MUL : 1) * dt;
        if (dist <= step) {
          pos.x = tx; pos.z = tz;
          agent.cx = target.cx; agent.cz = target.cz;
          agent.pathIndex++;
          // v2 telemetry (audit R5): one step per waypoint reached. Every
          // walking path (task routing, seat walks, door visits, user
          // walk-to, repaths) funnels through this branch, so the counter is
          // complete without touching any caller. Personas are user-driven
          // movement, not agent work — excluded.
          if (!agent.persona) agent._steps = (agent._steps || 0) + 1;
        } else {
          pos.x += (dx / dist) * step;
          pos.z += (dz / dist) * step;
          const targetRot = Math.atan2(dx, dz);
          agent.mesh.rotation.y = lerpAngle(agent.mesh.rotation.y, targetRot, Math.min(1, dt * 10));
        }
        if (!agent.crew) agent.mesh.position.y = Math.abs(Math.sin(agent.bobPhase)) * 0.08;
      },
      exit(agent) { },
    },
    seek: {
      state: 'interacting',
      enter(agent, goal) {
        if (goal.kind === 'door') {
          agent.stateTimer = 1.6 + Math.random() * 1.8;
          agent.task = 'at the door';
          agent.doorInst = goal.id != null ? goal.id : null;
          if (goal.id != null && window.OfficeObjects && window.OfficeObjects.stateOf(goal.id) != null) {
            window.OfficeObjects.setState(goal.id, 'interacting');
            doorVisitOf.set(goal.id, agent.def.name);
          }
          OL.bubbles.setBubble(agent, '🚪 door', 'chat', 2.2);
          return;
        }
        if (goal.kind === 'tool') {
          agent.stateTimer = 30 + Math.random() * 30;
          agent.task = goal.label || 'using tool';
          if (window.OfficeObjects && goal.id != null && window.OfficeObjects.stateOf(goal.id) != null) {
            // Routing priority — same as the seated path: §5.4 rule outcome
            // (t_e7855b0f, flag ON) → data-driven tool edge (t_3d47e4ef) →
            // legacy 'interacting'. The tool name comes from the claim record
            // routeToolStart set up before the walk.
            const rs = agent.toolInst ? agent.toolInst.ruleState : undefined;
            if (rs != null) {
              window.OfficeObjects.setState(goal.id, rs);
            } else {
              let target = (window.OfficeObjects.routeStateForTool && agent.toolInst)
                ? window.OfficeObjects.routeStateForTool(goal.id, agent.toolInst.tool) : null;
              if (target == null) target = 'interacting'; // defensive: legacy machine
              window.OfficeObjects.setState(goal.id, target);
            }
          }
          OL.bubbles.setBubble(agent, '▸ ' + (goal.label || 'tool'), 'tool', 3);
          return;
        }
        if (goal.kind === 'work') {
          agent.stateTimer = 25 + Math.random() * 25;
          agent.task = (goal.task && goal.task.title) || 'working…';
          OL.bubbles.setBubble(agent, agent.task, 'thinking', 3);
          return;
        }
        if (goal.kind === 'talk') {
          agent.stateTimer = 6 + Math.random() * 8;
          agent.task = goal.label || 'talking';
          OL.bubbles.setBubble(agent, '💬 ' + (goal.label || 'chatting'), 'chat', 3);
          return;
        }
        agent.stateTimer = 15 + Math.random() * 25;
        agent.task = 'relaxing';
        OL.bubbles.setBubble(agent, '☕ relaxing', 'chat', 2.4);
      },
      update(agent, dt) {
        if (agent.stateTimer <= 0) {
          if (agent.toolInst) releaseToolClaim(agent, true);
          setBehavior(agent, 'idle');
          agent.stateTimer = 0.8 + Math.random() * 1.5;
          agent.interactTarget = null;
          agent.intent = null;
          agent.task = '—';
        }
      },
      exit(agent) { },
    },
    sit: {
      state: 'seated',
      enter(agent, goal) { },
      update(agent, dt) {
        if (!OL.seats.seatItemForAgent(agent)) {
          OL.seats.standUpOnSeatLoss(agent);
        }
      },
      exit(agent) {
        OL.seats.releaseSeatSnap(agent);
      },
      hold(agent) {
        if (agent.seatSnap && !(agent.state === 'seated' ||
            (agent.state === 'interacting' && agent.intent && agent.intent.id === 'lobby'))) {
          OL.seats.releaseSeatSnap(agent);
        }
      },
    },
    think: {
      state: 'thinking',
      enter(agent) { },
      update(agent, dt) {
        if (agent.stateTimer <= 0) { setBehavior(agent, 'idle'); agent.stateTimer = 0.5; }
      },
      exit(agent) { },
    },
  };

  const BEHAVIOR_BY_STATE = {
    idle: 'idle',
    walking: 'roam',
    interacting: 'seek',
    seated: 'sit',
    thinking: 'think',
  };

  function behaviorFor(agent) {
    return AgentBehavior[BEHAVIOR_BY_STATE[agent.state]];
  }

  function setBehavior(agent, name, ctx) {
    const prev = behaviorFor(agent);
    const next = AgentBehavior[name] || AgentBehavior.idle;
    if (prev && prev !== next) prev.exit(agent);
    agent.state = next.state;
    next.enter(agent, ctx);
  }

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
        OL.bubbles.setBubble(agent, (w.kind === 'task' ? '\u2699 ' : '\u26a1 ') + w.label, 'thinking', 5);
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
    OL.bubbles.tickBubbles(agent, dt);
    agent.bobPhase += dt * 8;
    updateCrewAnim(agent, dt);

    const behavior = behaviorFor(agent);
    if (behavior) behavior.update(agent, dt);

    AgentBehavior.sit.hold(agent);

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
        OL.bubbles.setBubble(a, CHAT_LINES[Math.floor(Math.random() * CHAT_LINES.length)], 'chat', 2.4);
      }
    }
  }

  // ---------- v2 telemetry (audit R5, t_77fad746): agent.steps milestones ----------
  // roam.update counts walked waypoints per agent (agent._steps). Emit one
  // agent.steps event every STEP_MILESTONE_EVERY steps so the walk count is
  // event-derivable without per-frame spam. The bus stamps step_index at
  // emit time; the payload carries the cumulative milestone count. Personas
  // (user-driven movement) are excluded — they are not agent work.
  const STEP_MILESTONE_EVERY = 25;
  function stepMilestones(list, emit) {
    const emitFn = emit || (window.source && window.source.emit);
    if (!emitFn || !list) return;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!a || a.persona) continue;
      const steps = a._steps | 0;
      const emitted = a._stepsEmitted | 0;
      const milestone = Math.floor(steps / STEP_MILESTONE_EVERY) * STEP_MILESTONE_EVERY;
      if (milestone <= emitted) continue;
      a._stepsEmitted = milestone;
      emitFn({ type: 'agent.steps', ts: Date.now(), data: { name: (a.def && a.def.name) || a.name, steps: milestone } });
    }
  }

  return {
    init,
    get agents() { return agents; },
    ROLE_COLORS,
    roleKey,
    roleColorFor,
    makeAgentMesh,
    labelEntry,
    spawnAgent,
    spawnPersona,
    despawnAgent,
    popBlockedAgents,
    applyCrewModel,
    updateAgentIdentity,
    cellTouchingItem,
    doorGoalFor,
    scheduleDoorClose,
    updateDoorClosers,
    intentFor,
    arriveAtGoal,
    startWalk,
    walkTo,
    updateAgent,
    ambientChat,
    AgentBehavior,
    behaviorFor,
    setBehavior,
    stepMilestones,
    STEP_MILESTONE_EVERY,
  };
})();