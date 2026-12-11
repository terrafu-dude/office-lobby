#!/usr/bin/env node
/**
 * Unit tests — user-created object types (t_3d47e4ef).
 *
 * Loads dashboard/web/objects.js in a Node vm with browser stubs (no THREE,
 * no DOM, stubbed sync XHR + localStorage) and exercises:
 *   1. save-time validation rules (unique id, ≥1 state, frame refs, tool links)
 *   2. create + catalog merge + user namespace (own storage key, origin
 *      markers, built-ins untouched, persistence round-trip)
 *   3. a user type behaves like a built-in: instance matching, state machine,
 *      animated frame-cycle driver, transitions, default state
 *   4. tool-call routing resolves states from data (routeStateForTool);
 *      legacy v1 objects keep the exact old behaviour; claims first-wins
 *   5. sim actions: transition-driven cycle + release back to the default
 *   6. duplicate (explicit + auto-naming, built-in/collision refusal)
 *   7. update (built-in refusal; instances on a removed state reset — no
 *      dangling state)
 *   8. delete leaves no dangling references (instance re-keys, tool routing
 *      drops, legacy machine still works)
 *   9. reload/persistence: user store round-trip, corrupt store fail-soft,
 *      forced built-in collision never clobbers the built-in
 *  10. instances re-match dynamically when a new type is created
 *
 * Usage: node tests/user-object-types.test.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'dashboard/web/objects.js'), 'utf8')
const bundledConfig = JSON.parse(
  readFileSync(join(root, 'dashboard/web/assets/object-config.json'), 'utf8'))

let fail = 0
const ok = (m) => console.log(`ok - ${m}`)
const bad = (m) => { console.error(`FAIL - ${m}`); fail++ }
const j = (v) => JSON.stringify(v)
const eq = (got, want, m) => {
  if (j(got) === j(want)) ok(m)
  else bad(`${m}\n  got:  ${j(got)}\n  want: ${j(want)}`)
}
const hasErr = (r, re, m) => {
  if (r && r.ok === false && re.test((r.errors || []).join(' | '))) ok(m)
  else bad(`${m}\n  got: ${j(r)}`)
}

const USER_KEY = 'hermes-office-user-object-types-v1'
const BUILTIN_KEY = 'hermes-office-object-config-v1'
const PC = 'Misc/Electronics/Foundry_Misc_PC_01'

// A user-created type: two states, one animated frame cycle, a tool binding
// and declared transitions — the shape the editor will produce.
const PRINTER = {
  label: '3D printer',
  match: { catalogId: 'Test/Printer_01' },
  tools: ['print3d'],
  initialState: 'idle',
  states: {
    idle: { label: 'Idle', screen: 'idle' },
    printing: { label: 'Printing', frameCycle: 'spool', screen: 'busy' },
  },
  frameCycles: {
    spool: { frames: ['f0.vox', 'f1.vox', 'f2.vox'], fps: 5, loop: true },
  },
  transitions: {
    idle: [{ on: 'print3d', to: 'printing' }],
    printing: [{ on: 'tool.end', to: 'idle' }],
  },
}

// Load objects.js with the bundled config served through the stubbed XHR and
// an in-memory localStorage the test can seed/capture per key.
function load(opts = {}) {
  const warnings = []
  const store = new Map()
  const writes = []
  if (opts.override !== undefined) store.set(BUILTIN_KEY, opts.override)
  if (opts.userStore !== undefined) {
    // seed the user-namespace envelope ({version, objects}) — or a raw string
    // for the corrupt-store case
    store.set(USER_KEY,
      typeof opts.userStore === 'string'
        ? opts.userStore
        : JSON.stringify({ version: 2, objects: opts.userStore }));
  }
  const sandbox = {
    console: {
      warn: (...a) => warnings.push(a.map(String).join(' ')),
      info: () => {}, log: () => {}, error: () => {},
    },
    XMLHttpRequest: function () {
      this.open = () => {}
      this.send = () => {}
      this.status = 200
      this.responseText = JSON.stringify(bundledConfig)
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); writes.push([k, String(v)]) },
      removeItem: (k) => { store.delete(k) },
    },
  }
  sandbox.window = sandbox
  vm.createContext(sandbox)
  vm.runInContext(src, sandbox, { filename: 'objects.js' })
  return { OO: sandbox.window.OfficeObjects, warnings, writes, store }
}

// ---------- 0) namespace contract ----------
{
  const { OO } = load()
  eq(OO.userTypeKey(), USER_KEY, 'user types live under their own storage key')
  eq(OO.userTypeKeys(), [], 'fresh session: no user types')
  eq(OO.userTypes(), { version: 2, objects: {} }, 'fresh session: user namespace is an empty envelope')
  eq(OO.userTypeDef('computer'), null, 'built-ins are not user-editable (userTypeDef → null)')
}

// ---------- 1) save-time validation rules ----------
{
  const { OO } = load()
  const V = (key, def, opts) => OO.validateUserType(key, def, opts)
  eq(V('printer', PRINTER).ok, true, 'a valid user type validates')
  hasErr(V('computer', PRINTER), /built-in/, 'a built-in key is refused (built-ins never clobbered)')
  hasErr(V('', PRINTER), /non-empty string/, 'empty id refused')
  hasErr(V('   ', PRINTER), /non-empty string/, 'whitespace-only id refused')
  hasErr(V('a'.repeat(65), PRINTER), /max 64 chars/, 'over-long id refused')
  hasErr(V('printer', null), /must be an object/, 'non-object def refused')
  hasErr(V('printer', { ...PRINTER, states: {} }), /at least one state/, 'zero states refused')
  hasErr(V('printer', { ...PRINTER, frameCycles: undefined, states: { idle: {}, printing: { frameCycle: 'nope' } } }),
    /declared in frameCycles/, 'unknown frameCycle ref refused')
  hasErr(V('printer', { ...PRINTER, transitions: undefined, states: { idle: { frames: ['f0', ''] } } }),
    /non-empty array of strings/, 'empty frame ref refused')
  hasErr(V('printer', { ...PRINTER, transitions: undefined, states: { idle: { frames: 'f0' } } }),
    /non-empty array of strings/, 'non-array frames refused')
  hasErr(V('printer', { ...PRINTER, tools: ['ok', 42] }), /array of non-empty strings/, 'non-string tool link refused')
  hasErr(V('printer', { ...PRINTER, tools: 'print3d' }), /array of non-empty strings/, 'non-array tools refused')
  hasErr(V('printer', { ...PRINTER, transitions: { idle: [{ on: 'x', to: 'ghost' }] } }),
    /declared state/, 'transition to an undeclared state refused')
  hasErr(V('printer', { ...PRINTER, initialState: 'ghost' }), /declared state/, 'initialState outside the states map refused')
  hasErr(V('printer', { ...PRINTER, states: { idle: { screen: 'bogus' } } }),
    /screen mode/, 'unknown screen mode refused')
  // duplicate key against the existing user namespace
  OO.createUserType('printer', PRINTER)
  hasErr(V('printer', PRINTER), /already exists/, 'duplicate user id refused')
}

// ---------- 2) create + merge + namespace + built-ins untouched ----------
{
  const { OO, writes, store } = load()
  // snapshot the built-in surface BEFORE any user type exists
  const before = {
    computer: j(OO.statesFor('computer')),
    label: OO.labelFor('computer'),
    def: OO.defaultStateFor('computer'),
    cfg: j(OO.config().objects.computer),
    version: OO.config().version,
  }
  const r = OO.createUserType('printer', PRINTER)
  eq(r.ok, true, 'createUserType accepts a valid type')
  eq(OO.userTypeKeys(), ['printer'], 'user type registered under its id')
  const merged = OO.config().objects.printer
  eq(merged.label, '3D printer', 'user type merged into the catalog')
  eq(merged.origin, 'user', 'user record carries the origin marker')
  eq(OO.config().objects.computer.origin, 'builtin', 'built-in records carry origin:"builtin"')
  eq(OO.config().version, 2, 'catalog reports version 2 once a user type exists')
  // built-ins unaffected
  eq(j(OO.statesFor('computer')), before.computer, 'built-in states untouched by create')
  eq(OO.labelFor('computer'), before.label, 'built-in label untouched')
  eq(OO.defaultStateFor('computer'), before.def, 'built-in default state untouched')
  eq(j(OO.config().objects.computer), before.cfg, 'built-in config record byte-identical')
  // persistence: written under the user key only, round-trips exactly
  eq(writes.length, 1, 'create writes exactly once')
  eq(writes[0][0], USER_KEY, 'the write goes to the user-namespace key (built-in store untouched)')
  eq(JSON.parse(store.get(USER_KEY)), { version: 2, objects: { printer: PRINTER } },
    'persisted user store is a plain round-trip envelope')
  eq(OO.userTypeDef('printer'), PRINTER, 'userTypeDef returns the record')
  const got = OO.userTypeDef('printer')
  got.label = 'MUTATED'
  eq(OO.userTypeDef('printer').label, '3D printer', 'userTypeDef returns a clone (store unaffected)')
  // collision refused
  hasErr(OO.createUserType('printer', PRINTER), /already exists/, 'second create on the same id refused')
}

// ---------- 3) a user type behaves like a built-in ----------
{
  const { OO } = load({ userStore: { printer: PRINTER } })
  const inst = OO.registerInstance({ id: 1, type: 'm:Test/Printer_01', cx: 0, cz: 0 }, null)
  eq(inst.key, 'printer', 'instance matches the user type from the catalog (catalog-driven)')
  eq(OO.stateOf(1), 'idle', 'instance starts at the recipe initialState')
  eq(OO.statesFor('printer').map((r) => r.id), ['idle', 'printing'],
    'user states enumerate like a built-in')
  eq(OO.ObjectInteraction.defaultState(1), 'idle', 'defaultState reads the recipe initialState')
  // animated frame cycle through the runtime driver
  eq(OO.setState(1, 'printing'), true, 'setState into the framed state')
  eq(OO.frameOf(1), 'f0.vox', 'frame 0 on entry')
  OO.tick(0.2) // fps 5 → 200ms/frame
  eq(OO.frameOf(1), 'f1.vox', 'frame cycle animates (200ms → f1)')
  OO.tick(0.4) // 600ms → wraps
  eq(OO.frameOf(1), 'f0.vox', 'frame cycle wraps (600ms → f0)')
  eq(OO.setState(1, 'bogus'), false, 'undeclared state refused')
  // transitions gate like any declared machine
  const OI = OO.ObjectInteraction
  OO.setState(1, 'idle')
  eq(OI.canTransition(1, 'printing'), true, 'declared edge idle→printing allowed')
  eq(OI.canTransition(1, 'blink'), false, 'undeclared edge refused')
  eq(OI.transition(1, 'printing'), true, 'transition() follows the declared edge')
  eq(OO.stateOf(1), 'printing', 'state changed by transition()')
  // nearestFreeInstance gate: free == default state
  OO.setState(1, 'idle')
  eq(OO.nearestFreeInstance('printer', { cx: 0, cz: 0 }), 1, 'default-state instance is free')
  OO.setState(1, 'printing')
  eq(OO.nearestFreeInstance('printer', { cx: 0, cz: 0 }), null, 'non-default instance is not free')
}

// ---------- 4) tool-call routing resolves states from data ----------
{
  const { OO } = load({ userStore: { printer: PRINTER } })
  OO.registerInstance({ id: 1, type: 'm:Test/Printer_01', cx: 0, cz: 0 }, null)
  // legacy v1 object keeps the exact old behaviour
  OO.registerInstance({ id: 2, type: `m:${PC}`, cx: 1, cz: 0 }, null)
  const OI = OO.ObjectInteraction
  eq(OO.routeStateForTool(2, 'terminal'), 'interacting', 'v1 object routes to legacy "interacting"')
  eq(OO.routeStateForTool(1, 'print3d'), 'printing', 'user type routes via its declared tool edge')
  eq(OO.routeStateForTool(1, 'unknown-tool'), 'printing',
    'unbound tool falls back to the first non-default state')
  // full tool-call path: find → claim (first-wins) → routed setState
  eq(OO.objectForTool('print3d'), 'printer', 'objectForTool resolves user-type tools')
  const id = OO.nearestFreeInstance('printer', { cx: 0, cz: 0 })
  eq(id, 1, 'nearestFreeInstance finds the user-type instance')
  eq(OI.claim(id, 'alice', 'print3d'), { id: 1, agent: 'alice', tool: 'print3d' }, 'claim works on user types')
  eq(OI.claim(id, 'bob', 'print3d'), null, 'claim is first-wins on user types too')
  eq(OO.setState(id, OO.routeStateForTool(id, 'print3d')), true, 'routed setState applies')
  eq(OO.stateOf(id), 'printing', 'user type enters the routed state')
  // single-state user type: routing keeps the default (no non-default state)
  OO.createUserType('lamp1', {
    label: 'lamp', match: { catalogId: 'Test/Lamp_01' }, tools: [],
    states: { on: { label: 'On' } },
  })
  OO.registerInstance({ id: 3, type: 'm:Test/Lamp_01', cx: 2, cz: 0 }, null)
  eq(OO.routeStateForTool(3, 'anything'), 'on', 'single-state type routes to its default')
  // two-state type without transitions: routes to the non-default state
  OO.createUserType('switch1', {
    label: 'switch', match: { catalogId: 'Test/Switch_01' }, tools: [],
    states: { off: {}, on: {} },
  })
  OO.registerInstance({ id: 4, type: 'm:Test/Switch_01', cx: 3, cz: 0 }, null)
  eq(OO.routeStateForTool(4, 'flip'), 'on', 'transition-less type routes to its non-default state')
}

// ---------- 5) sim actions: transition-driven cycle + release ----------
{
  const { OO } = load({ userStore: { printer: PRINTER } })
  OO.registerInstance({ id: 1, type: 'm:Test/Printer_01', cx: 0, cz: 0 }, null)
  const OI = OO.ObjectInteraction
  // tool call: claim → routed state
  OI.claim(1, 'alice', 'print3d')
  OO.setState(1, OO.routeStateForTool(1, 'print3d'))
  eq(OO.stateOf(1), 'printing', 'sim: user type is printing while claimed')
  // sim action: transition back along the declared edge
  eq(OI.transition(1, 'idle'), true, 'sim action transition printing→idle applies')
  eq(OO.stateOf(1), 'idle', 'sim: back at the default state')
  // release path: holder-only release + return to the recipe default
  eq(OI.release(1, 'bob'), false, 'release is holder-only (bob is not the holder)')
  eq(OI.release(1, 'alice'), true, 'holder release succeeds')
  OO.setState(1, OI.defaultState(1))
  eq(OO.stateOf(1), 'idle', 'release returns to the recipe default state')
  eq(OI.holderOf(1), null, 'claim cleared')
  eq(OO.nearestFreeInstance('printer', { cx: 0, cz: 0 }), 1, 'instance is free again after release')
}

// ---------- 6) duplicate ----------
{
  const { OO } = load({ userStore: { printer: PRINTER } })
  eq(OO.duplicateUserType('printer', 'printer2').ok, true, 'duplicate with an explicit new id')
  eq(OO.userTypeKeys().sort(), ['printer', 'printer2'], 'both types exist')
  eq(OO.userTypeDef('printer2'), PRINTER, 'duplicate is a full copy')
  eq(OO.statesFor('printer2').map((r) => r.id), ['idle', 'printing'], 'duplicate carries the states')
  eq(OO.duplicateUserType('printer').ok, true, 'duplicate without a new id auto-names')
  eq(OO.userTypeDef('printer-copy') ? 'printer-copy' : null, 'printer-copy', 'auto-name → <id>-copy')
  eq(OO.duplicateUserType('printer').ok, true, 'second auto-duplicate')
  eq(OO.userTypeDef('printer-copy-2') ? 'printer-copy-2' : null, 'printer-copy-2',
    'auto-name increments past taken suffixes')
  hasErr(OO.duplicateUserType('computer', 'x1'), /only user types can be duplicated/, 'duplicate refuses built-in keys')
  hasErr(OO.duplicateUserType('printer', 'printer'), /already exists/, 'duplicate refuses an existing id')
  hasErr(OO.duplicateUserType('printer', 'computer'), /built-in/, 'duplicate refuses a built-in target id')
  hasErr(OO.duplicateUserType('ghost', 'g2'), /not a user type/, 'duplicate refuses unknown sources')
}

// ---------- 7) update (+ instances on a removed state reset) ----------
{
  const { OO } = load({ userStore: { printer: PRINTER } })
  OO.registerInstance({ id: 1, type: 'm:Test/Printer_01', cx: 0, cz: 0 }, null)
  OO.createUserType('robot', {
    label: 'robot', match: { catalogId: 'Test/Robot_01' }, tools: [],
    states: { idle: {}, moving: {} },
  })
  OO.registerInstance({ id: 2, type: 'm:Test/Robot_01', cx: 1, cz: 0 }, null)
  OO.setState(2, 'moving')
  eq(OO.stateOf(2), 'moving', 'instance occupies the state about to be removed')
  const r = OO.updateUserType('robot', {
    label: 'robot v2', match: { catalogId: 'Test/Robot_01' }, tools: [],
    states: { idle: {}, paused: {} },
  })
  eq(r.ok, true, 'update applies')
  eq(OO.labelFor('robot'), 'robot v2', 'updated label live')
  eq(OO.statesFor('robot').map((r2) => r2.id), ['idle', 'paused'], 'states replaced')
  eq(OO.stateOf(2), 'idle', 'instance on the removed state reset to default (no dangling state)')
  hasErr(OO.updateUserType('computer', PRINTER), /only user types can be updated/, 'update refuses built-ins')
  hasErr(OO.updateUserType('robot', { ...PRINTER, states: {} }), /at least one state/, 'update refuses a stateless def')
  hasErr(OO.updateUserType('ghost', PRINTER), /not a user type/, 'update refuses unknown keys')
}

// ---------- 8) delete leaves no dangling references ----------
{
  const { OO, store } = load({ userStore: { printer: PRINTER } })
  OO.registerInstance({ id: 1, type: 'm:Test/Printer_01', cx: 0, cz: 0 }, null)
  OO.setState(1, 'printing') // mid-cycle with a running frame driver
  eq(OO.frameOf(1), 'f0.vox', 'instance is mid-frame-cycle before delete')
  hasErr(OO.deleteUserType('computer'), /built-ins are not deletable/, 'delete refuses built-in keys')
  hasErr(OO.deleteUserType('ghost'), /not a user type/, 'delete unknown key → refused')
  eq(OO.deleteUserType('printer').ok, true, 'delete removes the user type')
  eq(OO.userTypeKeys(), [], 'user namespace empty after delete')
  // the instance drops back to the unconfigured legacy machine
  eq(OO.stateOf(1), 'idle', 'instance reset to the legacy default (no dangling state)')
  eq(OO.frameOf(1), null, 'frame driver stopped')
  eq(OO.objectForTool('print3d'), null, 'tool routing dropped with the type')
  eq(OO.nearestFreeInstance('printer', { cx: 0, cz: 0 }), null, 'objectForTool key no longer resolvable')
  eq(OO.setState(1, 'printing'), false, 'the deleted type\'s state is no longer settable')
  eq(OO.setState(1, 'interacting'), true, 'the legacy machine still works on the instance')
  // the delete is persisted (the user store no longer carries the type)
  eq(store.get(USER_KEY), '{"version":2,"objects":{}}', 'delete persisted an emptied user store')
}

// ---------- 9) reload / persistence / corrupt store / forced collision ----------
{
  // round-trip: session A creates, session B reloads from the captured store
  const a = load()
  a.OO.createUserType('printer', PRINTER)
  const persisted = a.writes[0][1]
  const b = load({ userStore: persisted })
  eq(b.OO.userTypeKeys(), ['printer'], 'user types survive a reload')
  eq(b.OO.config().objects.printer.origin, 'user', 'reloaded record keeps the origin marker')
  b.OO.registerInstance({ id: 1, type: 'm:Test/Printer_01', cx: 0, cz: 0 }, null)
  eq(b.OO.stateOf(1), 'idle', 'reloaded type drives instances normally')
  eq(b.OO.setState(1, 'printing'), true, 'reloaded frame cycle state works')
  b.OO.tick(0.2)
  eq(b.OO.frameOf(1), 'f1.vox', 'reloaded frame cycle animates')
  // corrupt user store → fail-soft, built-ins load normally
  const c = load({ userStore: '{broken json' })
  ok(c.warnings.some((w) => /ignoring/.test(w)), 'corrupt user store warned and ignored')
  eq(c.OO.userTypeKeys(), [], 'corrupt store → no user types')
  eq(c.OO.config().version, 1, 'corrupt store → bundled config version unchanged')
  eq(c.OO.statesFor('computer').length, 3, 'built-ins load despite the corrupt user store')
  // forced collision: a user record squatting a built-in key never wins
  const d = load({ userStore: { computer: { label: 'SQUAT', match: {}, tools: [] } } })
  eq(d.OO.config().objects.computer.origin, 'builtin', 'built-in wins a forced namespace collision')
  eq(d.OO.labelFor('computer'), 'computer', 'squatting record did not clobber the built-in label')
  eq(d.OO.statesFor('computer').map((r) => r.id), ['idle', 'interacting', 'active'],
    'built-in state machine untouched by the squatting record')
}

// ---------- 10) instances re-match dynamically on create ----------
{
  const { OO } = load()
  const inst = OO.registerInstance({ id: 1, type: 'm:Test/Printer_01', cx: 0, cz: 0 }, null)
  eq(inst.key, null, 'before the type exists the instance is unkeyed')
  eq(OO.setState(1, 'printing'), false, 'unkeyed instance cannot enter undeclared states')
  OO.createUserType('printer', PRINTER)
  eq(OO.stateOf(1), 'idle', 're-matched instance sits at the new default state')
  eq(OO.setState(1, 'printing'), true, 're-matched instance accepts the new type\'s states')
  eq(OO.frameOf(1), 'f0.vox', 're-matched instance drives the frame cycle')
}

if (fail) { console.error(`\n${fail} check(s) failed`); process.exit(1) }
console.log('\nall user-object-types checks passed')