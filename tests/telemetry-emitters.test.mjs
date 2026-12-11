#!/usr/bin/env node
/**
 * Emitter wiring tests — telemetry event schema v2 fields (t_77fad746).
 *
 * The schema (t_58d30051) can HOLD the fields; this suite proves the EMITTERS
 * populate them. Loads telemetry.js + agents.js + source.js in a Node vm with
 * a bare `window` stub and a fake /api backend, then:
 *
 *   Part A — step counter (audit R5):
 *     AgentBehavior.roam.update increments agent._steps once per waypoint
 *     reached; mid-segment movement does not count; personas are excluded.
 *
 *   Part B — adapter emitter integration (audit R2/R3/R4 + bus stamping):
 *     a representative run through the hermes adapter against the fake API:
 *       1. usage.snapshot (R3): session rows with computed total_tokens,
 *          raw epoch-second *_at fields, first_session_at; never stamped
 *       2. task.started (R4): server-clock startedAt + run_started_at,
 *          ts = occurrence time
 *       3. tool.start/tool.end (R2): session_id joinable, duration_ms
 *          computed at write time from stored message clocks, ts = occurrence
 *       4. deferred ends: start+result in one batch → end paced one cycle
 *       5. task.completed (R4): startedAt/completedAt/duration_ms from the
 *          server clock, ts = completedAt
 *       6. emit passthrough (P8): agent.steps injected via src.emit gets
 *          bus-stamped step_index like any producer event
 *       7. step_index (bus stamping): every counter-bearing event carries a
 *          per-actor monotonic sequence; usage.snapshot never does
 *       8. derived raw counts (task acceptance): steps, tool calls, tokens,
 *          elapsed time all read directly off the emitted events
 *       9. every emitted event validates clean under schema v2
 *
 * Usage: node tests/telemetry-emitters.test.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const telSrc = readFileSync(join(root, 'dashboard/web/telemetry.js'), 'utf8')
const agentsSrc = readFileSync(join(root, 'dashboard/web/agents.js'), 'utf8')
const sourceSrc = readFileSync(join(root, 'dashboard/web/source.js'), 'utf8')

let fail = 0
const ok = (m) => console.log(`ok - ${m}`)
const bad = (m) => { console.error(`FAIL - ${m}`); fail++ }
const j = (v) => JSON.stringify(v)
const eq = (got, want, m) => {
  if (j(got) === j(want)) ok(m)
  else bad(`${m}\n  got:  ${j(got)}\n  want: ${j(want)}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- the fake /api backend (mutable world the test drives) ----------------
const world = {
  profiles: [{ name: 'alice', model: 'm1' }, { name: 'bob', model: 'm2' }],
  board: { tasks: [] },          // flat; grouped into columns per poll
  sessions: { alice: [], bob: [] },
  msgStore: {},                  // session id -> messages
}
function boardPayload() {
  const cols = {}
  for (const t of world.board.tasks) {
    const c = t.status || 'todo'
    if (!cols[c]) cols[c] = { name: c, tasks: [] }
    cols[c].tasks.push(t)
  }
  return { columns: Object.values(cols) }
}
const fetchCalls = []
function fakeFetch(url) {
  fetchCalls.push(String(url))
  let res = null
  if (url === '/api/profiles') res = { profiles: world.profiles }
  else if (url === '/api/plugins/kanban/board') res = boardPayload()
  else if (/^\/api\/sessions\?/.test(url)) {
    const q = new URLSearchParams(url.split('?')[1])
    const rows = world.sessions[q.get('profile')] || []
    res = { sessions: rows.slice(0, Number(q.get('limit')) || 50) }
  } else {
    const m = /^\/api\/sessions\/([^/]+)\/messages\?/.exec(url)
    if (m) res = { messages: world.msgStore[decodeURIComponent(m[1])] || [] }
  }
  if (res === null) {
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null) })
  }
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(res) })
}

// ---- vm sandbox: window stub + fast polling grid ---------------------------
const sandbox = {
  console: { log: () => {}, warn: () => {}, error: () => {} },
  fetch: fakeFetch,
  AbortController: globalThis.AbortController,
  setTimeout, clearTimeout,
  // fast grid: every poll interval collapses to 25ms so phases land quickly
  setInterval: (fn) => { const h = setInterval(fn, 25); if (h.unref) h.unref(); return h },
  clearInterval,
}
sandbox.window = sandbox
sandbox.window.OL = undefined
vm.createContext(sandbox)
vm.runInContext(telSrc, sandbox, { filename: 'telemetry.js' })
vm.runInContext(agentsSrc, sandbox, { filename: 'agents.js' })
vm.runInContext(sourceSrc, sandbox, { filename: 'source.js' })

const OL = sandbox.window.OL
const T = OL && OL.telemetry
if (!T) { bad('telemetry.js must expose OL.telemetry'); process.exit(1) }
if (!OL.agents) { bad('agents.js must expose OL.agents'); process.exit(1) }
if (!sandbox.window.OfficeSource) { bad('source.js must expose OfficeSource'); process.exit(1) }
ok('telemetry.js + agents.js + source.js load in the vm')

// ---- Part A — step counter (audit R5) ---------------------------------------
OL.pathfinding = { navVersion: 0 }
OL.seats = { SEAT_WALK_MUL: 1.6 }
OL.agents.init({
  cellToWorld: (cx, cz) => ({ x: cx, z: cz }),
  isBlocked: () => false,
})
function makeWalker(persona) {
  return {
    navVersion: 0, cx: 0, cz: 0,
    path: [{ cx: 0, cz: 0 }, { cx: 1, cz: 0 }, { cx: 2, cz: 0 }, { cx: 3, cz: 0 }],
    pathIndex: 1,
    speed: 2,
    intent: { kind: 'walk' },
    bobPhase: 0, crew: true,
    mesh: { position: { x: 0, y: 0, z: 0 }, rotation: { y: 0 } },
    _steps: 0, persona: !!persona, state: 'walking',
  }
}
const roam = OL.agents.AgentBehavior.roam
const w1 = makeWalker(false)
roam.update(w1, 1)      // reaches waypoint (1,0): dist 1 <= step 2
eq(w1._steps, 1, 'roam.update counts one step per waypoint reached')
eq(w1.pathIndex, 2, 'pathIndex advanced past the reached waypoint')
roam.update(w1, 0.4)    // dist 1 > step 0.8 -> mid-segment, no step
eq(w1._steps, 1, 'mid-segment movement does not count steps')
roam.update(w1, 0.5)    // remaining 0.2 <= step 1.0 -> arrives
eq(w1._steps, 2, 'second waypoint arrival counts the second step')
const w2 = makeWalker(true)
roam.update(w2, 1)
eq(w2._steps, 0, 'persona movement is excluded from the step counter')
// milestone emitter (R5 producer): one agent.steps per STEP_MILESTONE_EVERY
const w3 = makeWalker(false)
w3._steps = 25
w3.def = { name: 'cy' }
const mileEvents = []
OL.agents.stepMilestones([w3], (ev) => mileEvents.push(ev))
eq(mileEvents.length, 1, 'stepMilestones emits once when the 25-step milestone is crossed')
eq(mileEvents[0].data.name, 'cy', 'milestone carries the agent name')
eq(mileEvents[0].data.steps, 25, 'milestone payload carries the cumulative milestone count')
OL.agents.stepMilestones([w3], (ev) => mileEvents.push(ev))
eq(mileEvents.length, 1, 'no re-emit below the next milestone')
w3._steps = 50
OL.agents.stepMilestones([w3], (ev) => mileEvents.push(ev))
eq(mileEvents.length, 2, 'second milestone emits at 50 steps')
eq(mileEvents[1].data.steps, 50, 'second milestone payload carries 50')

// ---- Part B — adapter emitter integration -----------------------------------
// base = "now" in epoch seconds; fixture occurrence clocks hang off it so the
// tool-open TTL sweep (10 min from Date.now()) treats them as live.
const base = Math.floor(Date.now() / 1000)
world.board.tasks = [
  { id: 'T1', title: 'task one', status: 'todo', assignee: 'alice', created_at: 800 },
  { id: 'T2', title: 'task two', status: 'todo', assignee: 'bob', created_at: 810 },
]
world.sessions.alice = [{
  id: 's1', last_activity_at: 950, started_at: 900,
  input_tokens: 1000, output_tokens: 250,
  tool_call_count: 3, message_count: 12, api_call_count: 5,
  estimated_cost_usd: 0.01,
}]
world.sessions.bob = [{ id: 's2', last_activity_at: 940, started_at: 910 }]
world.msgStore = {
  s1: [{ id: 100, role: 'user', content: 'go', timestamp: base - 300 }],
  s2: [],
}

const src = sandbox.window.OfficeSource.create({ base: '/api' })
const events = []
const unsub = src.subscribe((ev) => events.push(ev))
src.start()
await sleep(150)   // let the fast grid run several poll cycles

// 1) usage.snapshot (R3) ------------------------------------------------------
const snap = events.find((e) => e.type === 'usage.snapshot')
if (!snap) bad('adapter must emit usage.snapshot from the session rows')
else {
  ok('usage.snapshot emitted')
  const rows = snap.data.sessions || []
  eq(rows.length, 2, 'snapshot carries one row per polled session')
  const r1 = rows.find((r) => r.session_id === 's1')
  if (!r1) bad('snapshot row for session s1 missing')
  else {
    eq(r1.total_tokens, 1250, 'total_tokens computed at write time (input+output)')
    eq(r1.input_tokens, 1000, 'input_tokens passes through')
    eq(r1.tool_call_count, 3, 'tool_call_count passes through (exact, server-authoritative)')
    eq(r1.message_count, 12, 'message_count passes through')
    eq(r1.api_call_count, 5, 'api_call_count passes through')
    eq(r1.estimated_cost_usd, 0.01, 'cost passes through')
    eq(r1.started_at, 900, '*_at fields stay raw epoch seconds')
  }
  const r2 = rows.find((r) => r.session_id === 's2')
  if (r2 && r2.total_tokens === undefined) ok('row without token fields gets no invented total')
  else bad('row without input/output must not carry a fabricated total_tokens')
  eq(snap.data.first_session_at, 900, 'first_session_at = earliest started_at (epoch seconds)')
  eq(snap.data.step_index, undefined, 'usage.snapshot is never step-stamped (no actor field)')
  const totals = T.usageTotals(snap.data)
  eq(totals.total_tokens, 1250, 'derived: schema usageTotals reads the snapshot totals directly')
  eq(totals.tool_call_count, 3, 'derived: exact tool-call count reads directly off the snapshot')
}

// lifecycle baseline: no task.started/completed for the first poll ------------
eq(events.filter((e) => e.type === 'task.started' || e.type === 'task.completed').length, 0,
  'first board poll baselines without replaying lifecycle events')

// 2) task.started (R4) ---------------------------------------------------------
world.board.tasks[0].status = 'running'
world.board.tasks[0].started_at = 1000
world.board.tasks[0].current_run_started_at = 1000
await sleep(120)
const started = events.find((e) => e.type === 'task.started' && e.data.id === 'T1')
if (!started) bad('task.started must fire when a task enters running')
else {
  ok('task.started emitted on todo -> running')
  eq(started.data.who, 'alice', 'task.started carries the assignee')
  eq(started.data.startedAt, 1000000, 'startedAt = server clock in ms')
  eq(started.data.run_started_at, 1000000, 'run_started_at = current-run clock in ms')
  eq(started.ts, 1000000, 'task.started ts = occurrence (server clock), not detection time')
  if (typeof started.data.step_index === 'number') ok('task.started bus-stamped with step_index')
  else bad('task.started must carry a bus-stamped step_index')
}

// 3) tool.start / tool.end (R2) ------------------------------------------------
// Occurrence clocks must be recent (within the 10-min tool-open TTL) — the
// adapter sweeps stale opens, exactly as it must in production.
world.msgStore.s1.push({
  id: 900, role: 'assistant', content: '',
  tool_calls: [{ call_id: 'call_9', function: { name: 'terminal' } }],
  timestamp: base - 120,
})
await sleep(120)
const ts9 = events.find((e) => e.type === 'tool.start' && e.data.call_id === 'call_9')
if (!ts9) bad('tool.start must fire for a newly arrived assistant tool_calls message')
else {
  ok('tool.start emitted for the new tool call')
  eq(ts9.data.name, 'alice', 'tool.start carries the profile as actor')
  eq(ts9.data.tool, 'terminal', 'tool name derived from the call')
  eq(ts9.data.session_id, 's1', 'tool.start session_id joinable to /api/sessions')
  eq(ts9.ts, (base - 120) * 1000, 'tool.start ts = stored message clock (epoch s -> ms)')
  if (typeof ts9.data.step_index === 'number') ok('tool.start bus-stamped with step_index')
  else bad('tool.start must carry a bus-stamped step_index')
}
world.msgStore.s1.push({ id: 901, role: 'tool', tool_call_id: 'call_9', content: 'done', timestamp: base - 115 })
await sleep(120)
const te9 = events.find((e) => e.type === 'tool.end' && e.data.call_id === 'call_9')
if (!te9) bad('tool.end must fire when the matching tool result arrives')
else {
  ok('tool.end emitted for the matching result')
  eq(te9.data.session_id, 's1', 'tool.end session_id joinable to /api/sessions')
  eq(te9.data.tool, 'terminal', 'tool.end echoes the tool name')
  eq(te9.data.duration_ms, 5000, 'duration_ms computed at write time from occurrence clocks')
  eq(te9.ts, (base - 115) * 1000, 'tool.end ts = result message clock')
  if (typeof te9.data.step_index === 'number') ok('tool.end bus-stamped with step_index')
  else bad('tool.end must carry a bus-stamped step_index')
}

// 4) deferred ends: start + result in the SAME batch --------------------------
world.msgStore.s1.push(
  { id: 902, role: 'assistant', tool_calls: [{ call_id: 'call_8', function: { name: 'read_file' } }], timestamp: base - 60 },
  { id: 903, role: 'tool', tool_call_id: 'call_8', content: 'ok', timestamp: base - 58 },
)
await sleep(120)
const ts8 = events.find((e) => e.type === 'tool.start' && e.data.call_id === 'call_8')
if (!ts8) bad('same-batch tool.start must still emit immediately')
else ok('same-batch tool.start emits immediately')
await sleep(150)   // the deferred end flushes on the next refreshMessages
const te8 = events.find((e) => e.type === 'tool.end' && e.data.call_id === 'call_8')
if (!te8) bad('same-batch tool.end must flush one poll cycle later')
else {
  ok('same-batch tool.end deferred exactly one poll cycle')
  eq(te8.data.duration_ms, 2000, 'deferred end keeps the write-time duration (occurrence clocks)')
}

// 5) task.completed (R4) -------------------------------------------------------
world.board.tasks[0].status = 'done'
world.board.tasks[0].completed_at = 1060
await sleep(120)
const done = events.find((e) => e.type === 'task.completed' && e.data.id === 'T1')
if (!done) bad('task.completed must fire when a running task reaches done')
else {
  ok('task.completed emitted on running -> done')
  eq(done.data.who, 'alice', 'task.completed carries the assignee')
  eq(done.data.startedAt, 1000000, 'startedAt echoed from the server clock')
  eq(done.data.completedAt, 1060000, 'completedAt = server clock in ms')
  eq(done.data.duration_ms, 60000, 'duration_ms = completedAt - startedAt at write time')
  eq(done.ts, 1060000, 'task.completed ts = completedAt occurrence clock')
  if (typeof done.data.step_index === 'number') ok('task.completed bus-stamped with step_index')
  else bad('task.completed must carry a bus-stamped step_index')
}

// 6) emit passthrough (P8): agent.steps through the bus -----------------------
src.emit({ type: 'agent.steps', ts: Date.now(), data: { name: 'alice', steps: 25 } })
const as = events.find((e) => e.type === 'agent.steps')
if (!as) bad('src.emit passthrough must deliver agent.steps to subscribers')
else {
  ok('agent.steps injected via the emit passthrough')
  eq(as.data.steps, 25, 'agent.steps carries the cumulative count')
  if (typeof as.data.step_index === 'number') ok('agent.steps bus-stamped with step_index')
  else bad('agent.steps must carry a bus-stamped step_index')
}

// 7) step_index: per-actor monotonic sequence ---------------------------------
const aliceSeq = events.filter((e) => {
  const d = e.data
  if (!d || d.step_index == null) return false
  const actor = (d.name != null) ? d.name : ((d.who != null) ? d.who : null)
  return actor === 'alice'
})
let mono = aliceSeq.length > 0
aliceSeq.forEach((e, i) => { if (e.data.step_index !== i) mono = false })
if (mono) ok(`alice's stamped events form a monotonic 0..${aliceSeq.length - 1} sequence (${aliceSeq.length} events)`)
else bad(`alice's step_index sequence must be monotonic from 0, got ${aliceSeq.map((e) => e.data.step_index).join(',')}`)

// 8) derived raw counts (acceptance: readable directly, no inference) ---------
const toolStarts = events.filter((e) => e.type === 'tool.start')
const toolEnds = events.filter((e) => e.type === 'tool.end')
eq(toolStarts.length, 2, 'derived: tool calls = tool.start count (2 live calls observed)')
eq(toolEnds.length, 2, 'derived: completed tool calls = tool.end count')
eq(done.data.duration_ms, 60000, 'derived: time-on-task reads directly off task.completed')
eq(te9.data.duration_ms, 5000, 'derived: tool elapsed reads directly off tool.end')
eq(w1._steps, 2, 'derived: steps read directly off the agent counter')

// 9) schema validation: every emitted event is a valid v2 record --------------
let allClean = true
for (const ev of events) {
  const v = T.validateEvent(ev)
  if (!v.ok || v.warnings.length) { allClean = false; bad(`emitted ${ev.type} must validate clean: ${j(v)}`); break }
}
if (allClean) ok(`all ${events.length} emitted events validate clean under schema v2`)

unsub()
console.log(fail ? `\n${fail} FAILURE(S)` : '\nall emitter wiring tests passed')
process.exit(fail ? 1 : 0)