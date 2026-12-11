// Runtime contract test for the persona entity (t_ee0813ee / slice A,
// docs/specs/persona-walkto.md). Loads the REAL pathfinding.js + agents.js +
// roster.js + seats.js in a vm context with minimal THREE/DOM stubs and
// exercises the persona contracts:
//   (1) spawn -> a full agent record on exactly one cell, visible via the
//       same agents array the position lookups use;
//   (2) claim registration -> cellClaimed / nearestFreeUnclaimed treat the
//       persona's cell like any agent's;
//   (3) separation -> two agents stacked on the persona's cell are pushed
//       apart by the EXISTING minSep/passes logic (no new code path);
//   (4) no autonomous routing (intentFor refuses; the persona stays put);
//   (5) a roster CHANGED diff never despawns the persona (gap G4);
//   (6) seat assignment refuses personas;
//   (7) a requested cell that is blocked degrades like any spawn.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = f => readFileSync(path.join(root, f), 'utf8');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('ok ' + msg); }
  else { fail++; console.log('FAIL ' + msg); }
}
function safe(v) { try { return JSON.stringify(v); } catch { return String(v); } }
function eq(a, b, msg) { ok(a === b, a === b ? msg : msg + ' (got ' + safe(a) + ')'); }
function near(a, b, msg) { ok(Math.abs(a - b) < 1e-9, msg + ' (got ' + a + ', want ' + b + ')'); }

// ---------- minimal THREE stub (only what agents.js/seats.js touch) ----------
class V3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  setScalar(s) { this.x = this.y = this.z = s; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new V3(this.x, this.y, this.z); }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
}
class Obj3D {
  constructor() {
    this.children = []; this.parent = null;
    this.position = new V3(); this.rotation = new V3(); this.scale = new V3(1, 1, 1);
    this.userData = {}; this.visible = true; this.renderOrder = 0;
  }
  add(o) { o.parent = this; this.children.push(o); return this; }
  remove(o) { const i = this.children.indexOf(o); if (i >= 0) { this.children.splice(i, 1); o.parent = null; } return this; }
  traverse(fn) { fn(this); this.children.forEach(c => c.traverse(fn)); }
}
class Mesh extends Obj3D {
  constructor(g, m) { super(); this.geometry = g; this.material = m; this.isMesh = true; }
}
class Group extends Obj3D {}
class Sprite extends Obj3D { constructor(m) { super(); this.material = m; this.isSprite = true; } }
class Geo { dispose() {} }
class Mat {
  constructor(p = {}) {
    Object.assign(this, p);
    this.color = (p.color && typeof p.color === 'object') ? p.color : { setHex() {} };
  }
  dispose() {}
}
const THREE = {
  Vector3: V3, Group, Mesh, Sprite,
  MeshStandardMaterial: Mat, MeshBasicMaterial: Mat, SpriteMaterial: Mat,
  BoxGeometry: Geo, RingGeometry: Geo, CircleGeometry: Geo,
  CanvasTexture: class { constructor(c) { this.image = c; } dispose() {} },
  AnimationMixer: class {
    clipAction() {
      return { reset() {}, setEffectiveWeight() {}, setEffectiveTimeScale() {},
               fadeIn() { return this; }, fadeOut() { return this; }, play() {} };
    }
    update() {}
  },
  DoubleSide: 2, LoopRepeat: 2001,
};

// ---------- minimal DOM stubs ----------
function ctx2d() {
  const noop = () => {};
  return {
    font: '', textAlign: '', textBaseline: '', fillStyle: '', strokeStyle: '', lineWidth: 0,
    measureText: t => ({ width: String(t).length * 10 }),
    beginPath: noop, moveTo: noop, arcTo: noop, closePath: noop, fill: noop, stroke: noop,
    fillText: noop, fillRect: noop, clearRect: noop,
  };
}
const documentStub = {
  createElement: tag => (tag === 'canvas'
    ? { width: 0, height: 0, getContext: () => ctx2d() }
    : { style: {}, classList: { toggle() {} }, appendChild() {}, addEventListener() {}, dataset: {} }),
  getElementById: () => null,   // roster strip / empty-state lists stay inert
};
const localStorageStub = { getItem: () => null, setItem() {}, removeItem() {} };

const sandbox = { console: { warn() {}, info() {}, error() {}, log() {} }, THREE, document: documentStub, localStorage: localStorageStub };
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of ['dashboard/web/pathfinding.js', 'dashboard/web/agents.js', 'dashboard/web/roster.js', 'dashboard/web/seats.js']) {
  vm.runInContext(read(f), sandbox, { filename: f });
}

const OL = sandbox.window.OL;
ok(!!(OL && OL.pathfinding && OL.agents && OL.roster && OL.seats), 'all four modules attach to window.OL');

// ---------- wiring (mirrors app.js init order) ----------
const GRID_W = 16, GRID_H = 12, HALF_W = GRID_W / 2, HALF_H = GRID_H / 2;
OL.pathfinding.init({ gridW: GRID_W, gridH: GRID_H, typeBlocks: () => true, itemDims: () => ({ w: 1, h: 1 }) });
OL.pathfinding.recomputeBlocked([]);
const cellToWorld = (cx, cz) => ({ x: cx - HALF_W + 0.5, z: cz - HALF_H + 0.5 });
const cellOf = pos => ({ cx: Math.floor(pos.x + HALF_W), cz: Math.floor(pos.z + HALF_H) });

const scene = new Group();
const renderer = { capabilities: { getMaxAnisotropy: () => 4 } };
const box = (w, h, d, mat, x, y, z, parent) => {
  const m = new Mesh(new Geo(), mat); m.position.set(x, y, z); parent.add(m); return m;
};
const items = {};   // filled per-test for the seat checks

OL.agents.init({
  scene, renderer, box, rotSize: () => ({ w: 1, h: 1 }), paperMat: {},
  cellToWorld,
  isBlocked: OL.pathfinding.isBlocked, nearestFree: OL.pathfinding.nearestFree,
  nearestFreeUnclaimed: OL.pathfinding.nearestFreeUnclaimed,
  pathFor: OL.pathfinding.pathFor, findPathToTarget: OL.pathfinding.findPathToTarget,
  agentWork: () => null, doingFor: () => [],
  interactableById: () => null, itemById: id => items[id] || null,
  releaseToolClaim: () => {}, getSelectedAgent: () => null, onDespawn: () => {},
});
OL.pathfinding.setAgents(OL.agents.agents);
OL.camera = { camera: { position: new V3(0, 6, 14) }, follow: null, setFollow() {} };
OL.bubbles = {
  setBubble() {}, tickBubbles() {}, removeAgentBubbles() {},
  BubbleAnchor: { bind: t => ({ target: t, offsetY: 0.58 }) },
};
OL.seats.init({
  agents: OL.agents.agents, scene,
  ROLE_COLORS: OL.agents.ROLE_COLORS, FURNITURE_TYPES: { chair: { role: 'chair' } }, MODEL_BY_TYPE: {},
  itemById: id => items[id] || null, rotSize: () => ({ w: 1, h: 1 }),
  cellToWorld, footprintCenter: it => cellToWorld(it.cx, it.cz),
  adjacentCells: OL.pathfinding.adjacentCells, isBlocked: OL.pathfinding.isBlocked,
  cellClaimed: OL.pathfinding.cellClaimed, findPathToTarget: OL.pathfinding.findPathToTarget,
  roleKey: OL.agents.roleKey, interactableById: () => null, arriveAtGoal: () => {},
  renderItemInspector: () => {}, refreshMenu: () => {}, sfx: () => {}, toast: () => {}, setBubble: () => {},
});
OL.roster.init({
  agents: OL.agents.agents, roleColorFor: OL.agents.roleColorFor, sfx: () => {},
  stateBucket: () => 'idle', openMenu: () => {}, focusAgent: () => {}, setBubble: () => {},
  getSelectedAgent: () => null, syncRailNav: () => {}, cssHex: () => '#000000', railOn: () => {},
  spawnAgent: OL.agents.spawnAgent, despawnAgent: OL.agents.despawnAgent,
  popBlockedAgents: OL.agents.popBlockedAgents, sysopNameFor: () => 'sysop',
  setAgentDefs: () => {}, setSysopName: () => {}, updateTaskPapers: () => {},
});

const A = OL.agents;
const MIN_SEP = OL.pathfinding.Separation.minSep;

// ---------- (1) spawn: persona is a first-class agent record ----------
const alice = A.spawnAgent({ name: 'Alice', role: 'coder', skin: 0x111111 }, 0);
A.agents.push(alice);
const bob = A.spawnAgent({ name: 'Bob', role: 'researcher', skin: 0x222222 }, 1);
A.agents.push(bob);
const you = A.spawnPersona({ name: 'You', role: 'sysop' }, { cell: { cx: 8, cz: 6 } });

eq(you.def.persona, true, 'persona def is stamped persona: true');
eq(you.persona, true, 'persona record carries agent.persona = true');
eq(A.agents[A.agents.length - 1], you, 'spawnPersona pushes onto the shared agents array');
ok(A.agents.includes(you), 'persona is visible via the same agents array the position lookups use');
eq(you.cx, 8, 'persona occupies the requested cell cx');
eq(you.cz, 6, 'persona occupies the requested cell cz');
near(you.mesh.position.x, cellToWorld(8, 6).x, 'persona mesh sits on its cell (x)');
near(you.mesh.position.z, cellToWorld(8, 6).z, 'persona mesh sits on its cell (z)');
eq(cellOf(you.mesh.position).cx, 8, 'mesh position maps back to exactly one cell (cx)');
eq(cellOf(you.mesh.position).cz, 6, 'mesh position maps back to exactly one cell (cz)');
ok(you.label && you.ring && you.mesh, 'persona renders through the shared agent path (mesh + label + ring)');
eq(you.label.parent, scene, 'persona name label is in the scene like any agent label');
eq(you.ring.parent, scene, 'persona role ring is in the scene like any agent ring');

// ---------- (2) claim registration ----------
eq(OL.pathfinding.cellClaimed(8, 6, null), true, 'the claim registry sees the persona holding (8,6)');
eq(OL.pathfinding.cellClaimed(8, 6, you), false, 'cellClaimed(8,6, exclude=persona) releases only the persona');
const nfu = OL.pathfinding.nearestFreeUnclaimed(8, 6);
ok(!(nfu.cx === 8 && nfu.cz === 6), 'nearestFreeUnclaimed(8,6) skips the persona-claimed cell');
// walk-goal claims work for the persona too (walk-to slice B rides on this)
you.state = 'walking'; you.walkGoal = { cx: 8, cz: 6 };
eq(OL.pathfinding.cellClaimed(8, 6, alice), true, 'a persona walk goal claims its target cell');
you.state = 'idle'; you.walkGoal = null;

// ---------- (3) separation: two agents commanded onto the persona's cell ----------
const pw = cellToWorld(8, 6);
for (const a of [alice, bob]) {
  a.mesh.position.set(pw.x, 0, pw.z);
  a.cx = 8; a.cz = 6;
  a.state = 'walking'; a.walkGoal = { cx: 8, cz: 6 };
}
eq(OL.pathfinding.Separation.excludes(you), false, 'the persona is NOT excluded from separation (agents route around the user)');
// Frame 1: the existing pass pushes the stack off the persona — nobody is left
// standing exactly on top of the user.
OL.pathfinding.separateAgents();
ok(you.mesh.position.distanceTo(alice.mesh.position) > 0, 'the first separation pass pushes Alice off the persona');
ok(you.mesh.position.distanceTo(bob.mesh.position) > 0, 'the first separation pass pushes Bob off the persona');
// The app calls separateAgents() every frame (loop()); run the same pass until
// the pairwise constraint holds, bounded — this is the existing minSep/passes
// logic doing the work, no persona-specific code involved.
const sepOk = () => {
  const t = [you, alice, bob];
  for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) {
    if (t[i].mesh.position.distanceTo(t[j].mesh.position) < MIN_SEP - 1e-9) return false;
  }
  return true;
};
let frames = 1;
while (frames < 50 && !sepOk()) { OL.pathfinding.separateAgents(); frames++; }
ok(sepOk(), 'separation converges: all three end >= MIN_SEP apart via the existing passes (' + frames + ' frame calls)');
eq(MIN_SEP, 0.8, 'separation still uses the existing MIN_SEP constant');
eq(typeof OL.pathfinding.Separation.passes, 'number', 'separation still exposes the existing pass count');
eq(cellOf(you.mesh.position).cx, you.cx, 'persona cx stays in sync with its mesh after the nudge pass');
eq(cellOf(you.mesh.position).cz, you.cz, 'persona cz stays in sync with its mesh after the nudge pass');
ok(!OL.pathfinding.isBlocked(you.cx, you.cz), 'the persona was not nudged into a blocked cell');

// ---------- (4) no autonomous routing ----------
eq(A.intentFor(you), null, 'intentFor refuses the persona (no seat/sofa/door goals)');
const px = you.mesh.position.x, pz = you.mesh.position.z;
you.stateTimer = -1;
A.updateAgent(you, 0.016);
eq(you.state, 'idle', 'the persona never self-routes: it stays idle with no pending goal');
near(you.mesh.position.x, px, 'the persona did not move on its own (x)');
near(you.mesh.position.z, pz, 'the persona did not move on its own (z)');
eq(you.path.length, 0, 'the persona holds no path of its own');

// ---------- (5) roster CHANGED never despawns the persona (G4) ----------
OL.roster.syncAgentsToRoster([{ name: 'Alice', role: 'coder' }]);
ok(!A.agents.includes(bob), 'a roster diff still despawns non-persona agents (Bob gone)');
ok(A.agents.includes(you), 'a roster CHANGED diff never despawns the persona');
eq(A.agents.length, 2, 'after the diff only Alice + the persona remain');
eq(bob.mesh.parent, null, 'the despawned agent was removed from the scene');
OL.roster.syncAgentsToRoster([]);
eq(A.agents.length, 2, 'an empty roster diff is a no-op (persona still safe)');
OL.roster.syncAgentsToRoster([{ name: 'Alice', role: 'coder' }, { name: 'Carol', role: 'writer' }]);
eq(A.agents.length, 3, 'new roster members spawn normally alongside the persona');
const carol = A.agents.find(a => a.def.name === 'Carol');
ok(!!carol && !carol.def.persona, 'roster-spawned agents are plain agents, never personas');

// ---------- (6) seat assignment refuses personas ----------
items[1] = { id: 1, type: 'chair', cx: 5, cz: 5, rot: 0 };
OL.seats.setSeats({ '1': 'sysop' });
eq(OL.seats.seatItemForAgent(you), null, 'seatItemForAgent refuses the persona even when its role group holds a chair');
eq(OL.seats.assignSeat(1, 'You'), false, 'assignSeat by persona name is refused (resolveAgentKey guard)');
eq(OL.seats.seats['1'], 'sysop', 'the refused assignment left the seat store untouched');
eq(OL.seats.assignSeat(1, 'Alice'), true, 'positive control: a normal agent can still be assigned the chair');
eq(OL.seats.seats['1'], 'coder', 'the positive control wrote the agent role key');
OL.seats.setSeats({});
delete items[1];

// ---------- (7) requested cell that is blocked degrades like any spawn ----------
OL.pathfinding.recomputeBlocked([{ type: 'desk', cx: 3, cz: 3, rot: 0 }]);
eq(OL.pathfinding.isBlocked(3, 3), true, 'recomputeBlocked marks the desk cell blocked');
const xed = A.spawnAgent({ name: 'Xed', role: 'default', skin: 0x0 }, 0, { cx: 3, cz: 3 });
ok(!(xed.cx === 3 && xed.cz === 3), 'a spawn requesting a blocked cell degrades to the aisle nominal');
ok(!OL.pathfinding.isBlocked(xed.cx, xed.cz), 'the degraded spawn lands on a free cell');
OL.pathfinding.recomputeBlocked([]);

console.log(fail ? `\n${fail} of ${pass + fail} persona checks FAILED` : `\nall ${pass} persona checks passed`);
process.exit(fail ? 1 : 0);