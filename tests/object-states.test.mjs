#!/usr/bin/env node
/**
 * Unit tests — states-as-data (t_f63e202a, FUTURE-FEATURES §1 prerequisite).
 *
 * Loads dashboard/web/objects.js in a Node vm with browser stubs (no THREE,
 * no DOM, stubbed sync XHR + localStorage) and exercises:
 *   1. legacy v1 → ObjectState record migration (bundled file loads unchanged)
 *   2. state enumeration + default-state fallback (isDefault / initialState /
 *      first-declared / synthesized default for objects without states)
 *   3. frame-cycle resolution: wrap-around, one-shot clamp, tickRate/fps,
 *      inline frames vs frameCycles registry refs, runtime elapsed driver
 *   4. transition validation (declared edges vs open model) + setState rules
 *   5. T2.5 claim/release contract — no regression
 *   6. serialization: state records are plain JSON data
 *
 * Usage: node tests/object-states.test.mjs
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

// Load objects.js with a fixture config served through the stubbed XHR.
function load(configJson, opts = {}) {
  const warnings = []
  const sandbox = {
    console: {
      warn: (...a) => warnings.push(a.map(String).join(' ')),
      info: () => {}, log: () => {}, error: () => {},
    },
    XMLHttpRequest: function () {
      this.open = () => {}
      this.send = () => {}
      this.status = configJson === undefined ? 404 : 200
      this.responseText = configJson === undefined ? '' : JSON.stringify(configJson)
    },
  }
  if (opts.override) {
    sandbox.localStorage = {
      getItem: (k) => (k === 'hermes-office-object-config-v1' ? opts.override : null),
      setItem: () => {},
    }
  }
  sandbox.window = sandbox
  vm.createContext(sandbox)
  vm.runInContext(src, sandbox, { filename: 'objects.js' })
  return { OO: sandbox.window.OfficeObjects, warnings }
}

// A v2 fixture: open states, frame cycles (inline + registry), transitions.
const V2 = {
  version: 2,
  objects: {
    microwave: {
      label: 'microwave',
      match: { catalogId: 'Test/Microwave_01' },
      tools: [],
      initialState: 'off',
      states: {
        off: { label: 'Off' },
        heating: { label: 'Heating', frameCycle: 'heat_spin' },
        blink: { label: 'Blink', frames: ['b0.vox', 'b1.vox', 'b2.vox'], tickRate: 10, loop: true },
        peek: { label: 'Peek', frames: ['p0.vox', 'p1.vox'], loop: false },
        slow: { label: 'Slow', frameCycle: 'heat_spin', tickRate: 2 },
        once: { label: 'Once', frameCycle: 'heat_spin', loop: false },
      },
      frameCycles: {
        heat_spin: {
          frames: ['s0.vox', 's1.vox', 's2.vox'],
          fps: 10,
          loop: true,
        },
      },
      transitions: {
        off: [{ on: 'tool.start', to: 'heating' }],
        heating: [{ on: 'tool.end', to: 'off' }],
      },
    },
    // no states at all → implicit single state migrates to a synthesized default
    lamp: { label: 'lamp', match: { role: 'lamp' }, tools: [] },
    // no initialState / no isDefault flag → first declared state is the default
    gauge: {
      label: 'gauge',
      match: { catalogId: 'Test/Gauge_01' },
      tools: [],
      states: { ready: { label: 'Ready' }, alarm: { label: 'Alarm' } },
    },
  },
}

const PC = 'Misc/Electronics/Foundry_Misc_PC_01'

// ---------- 1) legacy v1 migration ----------
{
  const { OO } = load(bundledConfig)
  eq(OO.config().version, 1, 'bundled v1 config loads (legacy objects load unchanged)')
  const recs = OO.statesFor('computer')
  eq(recs.map((r) => r.id), ['idle', 'interacting', 'active'],
    'v1 migrates 1:1 onto idle/interacting/active records (declaration order)')
  eq(recs[0].isDefault, true, 'v1 migration flags idle as the default state')
  eq(recs[1].isDefault, false, 'non-default states are not flagged')
  eq(OO.defaultStateFor('computer'), 'idle', 'defaultStateFor → idle for migrated v1')
  eq([recs[0].screen, recs[1].screen, recs[2].anim], ['idle', 'typing', 'screen_busy'],
    'v1 recipe fields (anim/screen) survive migration')
  eq(recs[1].duration, 1.2, 'v1 duration survives migration')
  const door = OO.statesFor('door')
  eq([door[0].anim, door[0].duration], ['door_close', 0.6], 'door idle recipe migrated')
  eq(OO.statesFor('nope'), [], 'statesFor(unknown key) → []')
}

// ---------- 2) legacy runtime behaviour (no regression) ----------
{
  const { OO } = load(bundledConfig)
  const inst = OO.registerInstance({ id: 1, type: `m:${PC}`, cx: 0, cz: 0 }, null)
  eq(inst.key, 'computer', 'instance matches the configured object key')
  eq(OO.stateOf(1), 'idle', 'instance starts idle')
  eq(OO.setState(1, 'interacting'), true, 'setState accepts legacy state names')
  eq(OO.stateOf(1), 'interacting', 'state applied')
  OO.tick(1.3) // one-shot duration 1.2s expires → active
  eq(OO.stateOf(1), 'active', 'interacting one-shot auto-advances to active')
  eq(OO.setState(1, 'bogus'), false, 'setState rejects unknown states')
  eq(OO.stateOf(1), 'active', 'rejected setState leaves state untouched')
  eq(OO.setState(1, 'idle'), true, 'release path back to idle works')
  // unconfigured instance → synthesized legacy default machine
  const un = OO.registerInstance({ id: 2, type: 'm:Some/Unknown_01', cx: 1, cz: 1 }, null)
  eq(un.key, null, 'unconfigured instance has no object key')
  eq(OO.setState(2, 'interacting'), true, 'unconfigured instance keeps the legacy machine')
  eq(OO.setState(2, 'bogus'), false, 'unconfigured instance rejects unknown states')
  eq(OO.ObjectInteraction.defaultState(2), 'idle', 'unconfigured default state is idle')
  eq(OO.frameOf(2), null, 'frameOf → null without frames')
  // nearestFreeInstance gate is unchanged for v1 (free == idle)
  eq(OO.nearestFreeInstance('computer', { cx: 0, cz: 0 }), 1, 'nearestFreeInstance finds the idle instance')
  OO.setState(1, 'active')
  eq(OO.nearestFreeInstance('computer', { cx: 0, cz:0 }), null, 'non-default instance is not free')
}

// ---------- 3) v2 enumeration + default-state fallback ----------
{
  const { OO } = load(V2)
  const recs = OO.statesFor('microwave')
  eq(recs.map((r) => r.id), ['off', 'heating', 'blink', 'peek', 'slow', 'once'],
    'v2 open states map enumerates in declaration order')
  eq(recs[0].label, 'Off', 'state records carry human labels')
  eq(OO.defaultStateFor('microwave'), 'off', 'initialState wins as default')
  eq(OO.statesFor('lamp').map((r) => [r.id, r.isDefault]), [['idle', true]],
    'object without states migrates to a synthesized default state')
  eq(OO.defaultStateFor('lamp'), 'idle', 'synthesized default is the default state')
  eq(OO.defaultStateFor('gauge'), 'ready', 'no isDefault flag → first declared state is default')
  eq(OO.defaultStateFor('unknown-key'), 'idle', 'unknown key → legacy idle fallback')
  // isDefault flag beats declaration order
  const { OO: OO2 } = load({
    version: 2,
    objects: { x: { label: 'x', match: { role: 'x' }, tools: [],
      states: { a: {}, b: { isDefault: true } } } },
  })
  eq(OO2.defaultStateFor('x'), 'b', 'isDefault flag overrides declaration order')
  // version gate: v3 rejected, previous config kept
  const before = j(OO2.config())
  eq(OO2.configure({ version: 3, objects: {} }), false, 'configure rejects version 3')
  eq(j(OO2.config()), before, 'rejected configure keeps the previous config')
}

// ---------- 4) frame-cycle resolution (wrap-around, clamp, rates) ----------
{
  const { OO } = load(V2)
  // inline frames, tickRate 10 → 100ms per frame, loops
  eq(OO.resolveFrameIndex('microwave', 'blink', 0), 0, 'frame 0 at t=0')
  eq(OO.resolveFrameIndex('microwave', 'blink', 250), 2, 'frame 2 at 250ms')
  eq(OO.resolveFrameIndex('microwave', 'blink', 299), 2, 'frame 2 at 299ms (no early wrap)')
  eq(OO.resolveFrameIndex('microwave', 'blink', 300), 0, 'loop wraps to frame 0 at 300ms')
  eq(OO.resolveFrameIndex('microwave', 'blink', 950), 0, 'wrap continues (950ms → 9 % 3 = frame 0)')
  eq(OO.resolveFrame('microwave', 'blink', 300), 'b0.vox', 'resolveFrame returns the ref itself')
  // registry reference, cycle fps 10
  eq(OO.resolveFrame('microwave', 'heating', 100), 's1.vox', 'frameCycle registry ref resolves (100ms → s1)')
  eq(OO.resolveFrameIndex('microwave', 'heating', 310), 0, 'registry cycle wraps (310ms → 0)')
  // state tickRate overrides cycle fps (2 Hz → 500ms/frame)
  eq(OO.resolveFrameIndex('microwave', 'slow', 499), 0, 'state tickRate overrides cycle fps (499ms → 0)')
  eq(OO.resolveFrameIndex('microwave', 'slow', 500), 1, 'state tickRate overrides cycle fps (500ms → 1)')
  // one-shot clamps to the last frame
  eq(OO.resolveFrameIndex('microwave', 'peek', 10000), 1, 'one-shot cycle clamps to last frame')
  eq(OO.resolveFrame('microwave', 'peek', 99999), 'p1.vox', 'one-shot resolveFrame clamps')
  eq(OO.resolveFrameIndex('microwave', 'once', 5000), 2, 'state loop:false overrides cycle loop:true')
  // states without frames → null
  eq(OO.resolveFrameIndex('microwave', 'off', 100), null, 'frameless state → null index')
  eq(OO.resolveFrame('microwave', 'off', 100), null, 'frameless state → null frame')
  eq(OO.frameCycleFor('microwave', 'off'), null, 'frameCycleFor(frameless) → null')
  // negative / missing elapsed clamps to frame 0
  eq(OO.resolveFrameIndex('microwave', 'blink', -50), 0, 'negative elapsed clamps to frame 0')
}

// ---------- 5) runtime frame driver (tick accumulates, frameOf reads) ----------
{
  const { OO } = load(V2)
  OO.registerInstance({ id: 10, type: 'm:Test/Microwave_01', cx: 0, cz: 0 }, null)
  eq(OO.frameOf(10), null, 'no frame driver in a frameless state')
  eq(OO.setState(10, 'blink'), true, 'setState into a framed state')
  OO.tick(0.25) // 250ms → frame 2
  eq(OO.frameOf(10), 'b2.vox', 'tick() accumulates elapsed; frameOf resolves frame 2')
  OO.tick(0.05) // 300ms → wraps to 0
  eq(OO.frameOf(10), 'b0.vox', 'runtime cycle wraps after a full loop')
  eq(OO.setState(10, 'off'), true, 'leave the framed state')
  eq(OO.frameOf(10), null, 'driver stops when the state has no frames')
}

// ---------- 6) transition validation + state machine data surface ----------
{
  const { OO } = load(V2)
  OO.registerInstance({ id: 20, type: 'm:Test/Microwave_01', cx: 0, cz: 0 }, null)
  const OI = OO.ObjectInteraction
  eq(OI.states(20).map((r) => r.id), ['off', 'heating', 'blink', 'peek', 'slow', 'once'],
    'ObjectInteraction.states enumerates the recipe states')
  eq(OI.getState(20), 'off', 'ObjectInteraction.getState reads the current state')
  eq(OI.defaultState(20), 'off', 'ObjectInteraction.defaultState reads the default')
  // declared edges gate transition()
  eq(OI.canTransition(20, 'heating'), true, 'declared edge off→heating is allowed')
  eq(OI.canTransition(20, 'blink'), false, 'undeclared edge off→blink is refused')
  eq(OI.transition(20, 'blink'), false, 'transition() refuses undeclared edges')
  eq(OI.getState(20), 'off', 'refused transition leaves state untouched')
  eq(OI.transition(20, 'heating'), true, 'transition() follows declared edges')
  eq(OI.getState(20), 'heating', 'state changed by transition()')
  eq(OI.canTransition(20, 'off'), true, 'declared edge heating→off is allowed')
  eq(OI.transition(20, 'off'), true, 'transition back along the edge')
  // setState stays a direct set (not edge-gated) — legacy callers unchanged
  eq(OI.setState(20, 'blink'), true, 'setState is not edge-gated')
  eq(OI.getState(20), 'blink', 'setState applied')
  eq(OI.canTransition(20, 'off'), false, 'no edges declared from blink → refused')
  eq(OI.transition(20, 'off'), false, 'transition() refuses from an edge-less state')
  // unknown states rejected everywhere
  eq(OI.transition(20, 'nope'), false, 'transition to an unknown state refused')
  eq(OI.setState(20, 'nope'), false, 'setState to an unknown state refused')
  // open model: object without transitions → any declared state reachable
  OO.registerInstance({ id: 21, type: 'm:Test/Gauge_01', cx: 1, cz: 1 }, null)
  eq(OI.canTransition(21, 'alarm'), true, 'open model (no transitions map): any declared state reachable')
  eq(OI.transition(21, 'alarm'), true, 'open model transition applies')
  eq(OI.getState(21), 'alarm', 'open model state changed')
  // unknown instance
  eq(OI.states(999), [], 'states(unknown instance) → []')
  eq(OI.canTransition(999, 'off'), false, 'canTransition(unknown instance) → false')
  eq(OI.transition(999, 'off'), false, 'transition(unknown instance) → false')
}

// ---------- 7) serialization: records are plain data ----------
{
  const { OO } = load(V2)
  const recs = OO.statesFor('microwave')
  const round = JSON.parse(JSON.stringify(recs))
  eq(round, recs, 'ObjectState records survive a JSON round-trip (serializable data)')
  eq(typeof OO.statesFor('microwave')[0], 'object', 'records are plain objects')
  const cfg = OO.config()
  eq(JSON.parse(JSON.stringify(cfg.objects.microwave.states)), cfg.objects.microwave.states,
    'normalized config states are JSON-stable')
}

// ---------- 8) T2.5 claim/release contract — no regression ----------
{
  const { OO } = load(bundledConfig)
  OO.registerInstance({ id: 1, type: `m:${PC}`, cx: 0, cz: 0 }, null)
  const OI = OO.ObjectInteraction
  const c1 = OI.claim(1, 'alice', 'terminal')
  eq(c1, { id: 1, agent: 'alice', tool: 'terminal' }, 'claim returns {id, agent, tool}')
  eq(OI.claim(1, 'bob', 'terminal'), null, 'claim is first-wins: second agent refused')
  eq(OI.claim(1, 'alice', 'terminal'), { id: 1, agent: 'alice', tool: 'terminal' },
    're-claim by the holder is idempotent')
  eq(OI.holderOf(1), 'alice', 'holderOf reads the holder')
  eq(OI.release(1, 'bob'), false, 'release is holder-only')
  eq(OI.release(1, 'alice'), true, 'holder release succeeds')
  eq(OI.holderOf(1), null, 'claim gone after release')
  // view shape (QA toolClaims diagnostics)
  OI.claim(1, 'alice', 'terminal')
  const view = []
  for (const [id, agent] of OI.view) view.push([id, agent])
  eq(view, [[1, 'alice']], 'claimView iterates [id, agent] pairs')
  eq(OI.view.has(1), true, 'claimView.has reads the registry')
  // state transitions do not disturb claims
  OO.setState(1, 'interacting')
  eq(OI.holderOf(1), 'alice', 'claims survive state transitions')
  OI.release(1, 'alice')
}

if (fail) { console.error(`\n${fail} check(s) failed`); process.exit(1) }
console.log('\nall object-states checks passed')