#!/usr/bin/env node
/**
 * Unit tests — telemetry event schema v2 (t_58d30051, FUTURE-FEATURES §7).
 *
 * Loads dashboard/web/telemetry.js in a Node vm with a bare `window` stub
 * (no DOM, no THREE — the module is schema-only) and exercises:
 *   1. module load + exposure (OL.telemetry) + schema version constants
 *   2. event-type catalog: all known types, v2 additions, per-type fields
 *   3. round-trip: v1 events serialize/parse byte-identically (no fields
 *      invented by serialization); unknown fields survive
 *   4. normalizeEvent: v2 defaults filled, existing fields untouched,
 *      computed totals/durations, idempotent, non-mutating, garbage -> null
 *   5. validateEvent: envelope errors vs open-schema warnings
 *   6. typed accessors: actorOf / toEpochMs / usageTotals / taskDurationMs /
 *      toolDurationMs
 *   7. fixture integration: every hermes-sample.json event validates,
 *      round-trips, and normalizes cleanly; meta.schema_version == 2
 *
 * Usage: node tests/telemetry.test.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'dashboard/web/telemetry.js'), 'utf8')
const fixture = JSON.parse(
  readFileSync(join(root, 'dashboard/web/fixtures/hermes-sample.json'), 'utf8'))

let fail = 0
const ok = (m) => console.log(`ok - ${m}`)
const bad = (m) => { console.error(`FAIL - ${m}`); fail++ }
const j = (v) => JSON.stringify(v)
const eq = (got, want, m) => {
  if (j(got) === j(want)) ok(m)
  else bad(`${m}\n  got:  ${j(got)}\n  want: ${j(want)}`)
}

// ---- load telemetry.js in a vm with a bare window -------------------------
const sandbox = { console: { log: () => {}, warn: () => {}, error: () => {} } }
sandbox.window = sandbox
sandbox.window.OL = undefined
vm.createContext(sandbox)
vm.runInContext(src, sandbox, { filename: 'telemetry.js' })

const T = sandbox.window.OL && sandbox.window.OL.telemetry
if (!T) { bad('telemetry.js must expose window.OL.telemetry'); process.exit(1) }
ok('telemetry.js loads in vm and exposes OL.telemetry')

// ---- 1) version constants ---------------------------------------------------
eq(T.EVENT_SCHEMA_VERSION, 2, 'schema version is 2')
eq(T.EVENT_SCHEMA_V1, 1, 'v1 constant is 1')

// ---- 2) catalog -------------------------------------------------------------
const types = T.knownTypes()
for (const t of ['bridge.mode', 'bridge.roster', 'bridge.status', 'task.created',
  'task.assigned', 'task.started', 'task.completed', 'agent.state', 'agent.context',
  'agent.steps', 'thinking.delta', 'tool.start', 'tool.end', 'message.delta',
  'usage.snapshot']) {
  if (types.includes(t)) ok(`catalog knows ${t}`)
  else bad(`catalog missing ${t}`)
}
eq(T.EVENT_TYPES['usage.snapshot'].added, 2, 'usage.snapshot added in v2')
eq(T.EVENT_TYPES['agent.steps'].added, 2, 'agent.steps added in v2')
eq(T.EVENT_TYPES['tool.end'].added, 1, 'tool.end is a v1 type (extended, not replaced)')
const te = T.fieldsFor('tool.end')
if (te && te.duration_ms && te.session_id && te.step_index) ok('tool.end fields include duration_ms/session_id/step_index')
else bad('tool.end field table missing v2 telemetry fields')
const usf = T.USAGE_SESSION_FIELDS
if (usf && usf.input_tokens && usf.output_tokens && usf.total_tokens && usf.tool_call_count) {
  ok('USAGE_SESSION_FIELDS covers tokens + tool_call_count')
} else bad('USAGE_SESSION_FIELDS incomplete')
eq(T.fieldsFor('no.such.type'), null, 'fieldsFor unknown type -> null')

// ---- 3) round-trip: v1 events survive byte-identically ----------------------
const v1ToolEnd = { type: 'tool.end', ts: 12600, data: { name: 'Bo', tool: 'terminal' } }
eq(T.parseEvent(T.serializeEvent(v1ToolEnd)), v1ToolEnd,
  'v1 tool.end round-trips byte-identically (serialization invents nothing)')
const v1TaskDone = { type: 'task.completed', ts: 6600, data: { id: 2 } }
eq(T.parseEvent(T.serializeEvent(v1TaskDone)), v1TaskDone,
  'v1 task.completed {id} round-trips byte-identically')
const oddFields = { type: 'tool.start', ts: 5, data: { name: 'X', tool: 'y', future_field: { a: 1 } } }
eq(T.parseEvent(T.serializeEvent(oddFields)), oddFields,
  'unknown payload fields survive the round-trip')
eq(T.serializeEvent({ ts: 1, data: {} }), j({ ts: 1, data: {} }).replace(/^{"ts"/, '{"ts"'),
  'serialize tolerates a missing type key') // no throw, stable shape
eq(T.parseEvent('{not json'), null, 'parseEvent invalid JSON -> null')
eq(T.parseEvent('[1,2]'), null, 'parseEvent non-object -> null')
eq(T.serializeEvent(null), null, 'serializeEvent non-object -> null')
// stable key order: type, ts, data
eq(T.serializeEvent({ data: {}, ts: 2, type: 't' }), '{"type":"t","ts":2,"data":{}}',
  'serialize emits stable key order type/ts/data')

// ---- 4) normalizeEvent ------------------------------------------------------
const n1 = T.normalizeEvent(v1ToolEnd)
eq(n1, { type: 'tool.end', ts: 12600, data: {
  name: 'Bo', tool: 'terminal', call_id: null,
  session_id: null, duration_ms: null, step_index: null } },
  'normalize fills v2 defaults on a v1 tool.end, keeps original fields')
eq(T.normalizeEvent(v1TaskDone), { type: 'task.completed', ts: 6600, data: {
  id: 2, who: null, startedAt: null, completedAt: null, duration_ms: null, step_index: null } },
  'normalize fills v2 defaults on a v1 task.completed')
// computed duration_ms
eq(T.normalizeEvent({ type: 'task.completed', ts: 14400,
  data: { id: 7, who: 'Ada', startedAt: 4800, completedAt: 14400 } }).data.duration_ms,
  9600, 'task.completed duration_ms computed from startedAt/completedAt')
eq(T.normalizeEvent({ type: 'task.completed', ts: 1,
  data: { startedAt: 900, completedAt: 300 } }).data.duration_ms,
  null, 'negative duration (clock skew) -> null, not a duration')
eq(T.normalizeEvent({ type: 'task.completed', ts: 1,
  data: { startedAt: 1, completedAt: 9, duration_ms: 42 } }).data.duration_ms,
  42, 'explicit duration_ms wins over computation')
// usage row: computed total_tokens
const nSnap = T.normalizeEvent({ type: 'usage.snapshot', ts: 13800, data: {
  name: 'Ada', first_session_at: 1796900000,
  sessions: [
    { session_id: 101, input_tokens: 52000, output_tokens: 9400, total_tokens: 61400,
      tool_call_count: 12, message_count: 30, api_call_count: 12, estimated_cost_usd: 0.42 },
    { session_id: 102, input_tokens: 18000, output_tokens: 3200,
      tool_call_count: 4, message_count: 9, api_call_count: 4 }
  ] } })
eq(nSnap.data.sessions[0].total_tokens, 61400, 'usage row keeps explicit total_tokens')
eq(nSnap.data.sessions[1].total_tokens, 21200, 'usage row total_tokens computed when omitted')
eq(nSnap.data.sessions[1].input_tokens, 18000, 'usage row keeps given input_tokens')
eq(T.normalizeEvent({ type: 'usage.snapshot', ts: 1, data: { sessions: [{}] } }).data.sessions[0].tool_call_count,
  0, 'usage row defaults missing counters to 0')
eq(nSnap.data.sessions[1].estimated_cost_usd, null, 'usage row defaults missing cost to null (unknown != $0)')
eq(nSnap.data.sessions[1].started_at, null, 'usage row defaults missing *_at to null')
// empty snapshot
eq(T.normalizeEvent({ type: 'usage.snapshot', ts: 1, data: {} }).data.sessions, [],
  'usage.snapshot defaults missing sessions to []')
// idempotence
const twice = T.normalizeEvent(T.normalizeEvent({ type: 'tool.start', ts: 3, data: { name: 'Ada', tool: 'read_file' } }))
eq(twice, T.normalizeEvent({ type: 'tool.start', ts: 3, data: { name: 'Ada', tool: 'read_file' } }),
  'normalizeEvent is idempotent')
// non-mutating
const before = { type: 'task.completed', ts: 1, data: { id: 1, startedAt: 10, completedAt: 20 } }
const beforeJson = j(before)
T.normalizeEvent(before)
eq(j(before), beforeJson, 'normalizeEvent never mutates its input')
// garbage in -> null out
eq(T.normalizeEvent(null), null, 'normalizeEvent(null) -> null')
eq(T.normalizeEvent({ type: '', ts: 1, data: {} }), null, 'normalizeEvent empty type -> null')
eq(T.normalizeEvent([1, 2]), null, 'normalizeEvent array -> null')
// data missing entirely -> normalized to defaults
eq(T.normalizeEvent({ type: 'agent.steps', ts: 1 }).data,
  { name: null, steps: 0, step_index: null },
  'missing data normalized to per-type defaults')
// unknown fields survive normalization
eq(T.normalizeEvent({ type: 'tool.end', ts: 1, data: { tool: 'x', future: 7 } }).data.future,
  7, 'unknown payload field survives normalize')

// ---- 5) validateEvent --------------------------------------------------------
eq(T.validateEvent(v1ToolEnd), { ok: true, errors: [], warnings: [] },
  'v1 event validates with no errors or warnings')
const vBad = T.validateEvent({ type: 'tool.end', data: {} })
if (!vBad.ok && vBad.errors.some((e) => /ts/.test(e))) ok('missing ts is an error')
else bad(`missing ts must be an error, got ${j(vBad)}`)
if (!T.validateEvent({ ts: 1, data: {} }).ok) ok('missing type is an error')
else bad('missing type must be an error')
if (!T.validateEvent({ type: 'x', ts: 1, data: [1] }).ok) ok('array data is an error')
else bad('array data must be an error')
if (!T.validateEvent(null).ok) ok('null event is an error')
else bad('null event must be an error')
const vUnknown = T.validateEvent({ type: 'future.thing', ts: 1, data: {} })
if (vUnknown.ok && vUnknown.warnings.length) ok('unknown type is a warning, not an error (open schema)')
else bad(`unknown type must warn but pass, got ${j(vUnknown)}`)
const vWarn = T.validateEvent({ type: 'tool.end', ts: 1, data: { step_index: 'three' } })
if (vWarn.ok && vWarn.warnings.some((w) => /step_index/.test(w))) ok('wrong-typed step_index warns')
else bad(`wrong-typed step_index must warn, got ${j(vWarn)}`)
const vRow = T.validateEvent({ type: 'usage.snapshot', ts: 1, data: { sessions: [{ input_tokens: 'many' }] } })
if (vRow.ok && vRow.warnings.some((w) => /sessions\[0\]\.input_tokens/.test(w))) ok('bad usage row field warns with row index')
else bad(`bad usage row must warn, got ${j(vRow)}`)
// normalized events always validate
for (const ev of [n1, nSnap, T.normalizeEvent({ type: 'agent.steps', ts: 1, data: { name: 'A', steps: 3 } })]) {
  const r = T.validateEvent(ev)
  if (r.ok && r.warnings.length === 0) ok(`normalized ${ev.type} validates clean`)
  else bad(`normalized ${ev.type} must validate clean, got ${j(r)}`)
}

// ---- 6) typed accessors -------------------------------------------------------
eq(T.actorOf({ data: { name: 'Ada', from: 'Bo', who: 'Cy' } }), 'Ada', 'actorOf prefers name')
eq(T.actorOf({ data: { from: 'Bo', who: 'Cy' } }), 'Bo', 'actorOf falls back to from')
eq(T.actorOf({ data: { who: 'Cy' } }), 'Cy', 'actorOf falls back to who')
eq(T.actorOf({ data: {} }), null, 'actorOf with no actor key -> null')
eq(T.actorOf(null), null, 'actorOf(null) -> null')
eq(T.toEpochMs(1796900000), 1796900000000, 'toEpochMs converts epoch seconds')
eq(T.toEpochMs(1796900000000), 1796900000000, 'toEpochMs keeps epoch ms')
eq(T.toEpochMs('2026-12-11T00:00:00Z'), Date.parse('2026-12-11T00:00:00Z'), 'toEpochMs parses ISO strings')
eq(T.toEpochMs('garbage'), null, 'toEpochMs garbage -> null')
// usageTotals on the fixture snapshot (row 2 total computed at normalize time)
const totals = T.usageTotals(nSnap.data)
eq(totals.session_count, 2, 'usageTotals counts sessions')
eq(totals.input_tokens, 70000, 'usageTotals sums input_tokens')
eq(totals.output_tokens, 12600, 'usageTotals sums output_tokens')
eq(totals.total_tokens, 82600, 'usageTotals sums total_tokens (incl. computed row)')
eq(totals.tool_call_count, 16, 'usageTotals sums tool_call_count (exact §7 tool calls)')
eq(totals.message_count, 39, 'usageTotals sums message_count (§7 work-step proxy)')
eq(totals.api_call_count, 16, 'usageTotals sums api_call_count')
eq(totals.estimated_cost_usd, 0.42, 'usageTotals sums estimated cost')
eq(totals.actual_cost_usd, null, 'usageTotals cost stays null when no row carried it')
const emptyTotals = T.usageTotals({ sessions: [] })
eq(emptyTotals.session_count, 0, 'usageTotals empty sessions -> 0')
eq(emptyTotals.input_tokens, 0, 'usageTotals empty -> zero counters')
eq(emptyTotals.estimated_cost_usd, null, 'usageTotals empty -> null cost')
eq(T.usageTotals(null).session_count, 0, 'usageTotals(null) -> 0 sessions')
// taskDurationMs
eq(T.taskDurationMs({ duration_ms: 5, startedAt: 1, completedAt: 9 }), 5, 'taskDurationMs prefers duration_ms')
eq(T.taskDurationMs({ startedAt: 1, completedAt: 9 }), 8, 'taskDurationMs computes from timestamps')
eq(T.taskDurationMs({ startedAt: 9, completedAt: 1 }), null, 'taskDurationMs negative -> null')
eq(T.taskDurationMs({}), null, 'taskDurationMs no data -> null')
eq(T.taskDurationMs(null), null, 'taskDurationMs(null) -> null')
// toolDurationMs
eq(T.toolDurationMs({ ts: 3000 }, { ts: 15000 }), 12000, 'toolDurationMs from envelope pair')
eq(T.toolDurationMs({ ts: 15000 }, { ts: 3000 }), null, 'toolDurationMs negative -> null')
eq(T.toolDurationMs(null, { ts: 1 }), null, 'toolDurationMs missing start -> null')
eq(T.toolDurationMs({ ts: 1 }, { ts: 1 }), 0, 'toolDurationMs same ts -> 0')

// ---- 7) fixture integration ----------------------------------------------------
if (fixture.meta && fixture.meta.schema_version === 2) ok('fixture meta.schema_version is 2')
else bad(`fixture meta.schema_version must be 2, got ${j(fixture.meta && fixture.meta.schema_version)}`)
const evs = fixture.events || []
let allOk = true, allRound = true, allNorm = true
for (const ev of evs) {
  const v = T.validateEvent(ev)
  if (!v.ok || v.warnings.length) { allOk = false; bad(`fixture event ${ev.type} @${ev.ts}: ${j(v)}`) }
  if (T.parseEvent(T.serializeEvent(ev)) !== ev && j(T.parseEvent(T.serializeEvent(ev))) !== j(ev)) allRound = false
  const n = T.normalizeEvent(ev)
  const nv = T.validateEvent(n)
  if (!nv.ok || nv.warnings.length) { allNorm = false; bad(`normalized fixture ${ev.type}: ${j(nv)}`) }
}
if (allOk) ok(`all ${evs.length} fixture events validate clean`)
if (allRound) ok('all fixture events round-trip byte-identically')
if (allNorm) ok('all fixture events normalize to validating v2 records')
// the v2 demo events specifically
const snapEv = evs.find((e) => e.type === 'usage.snapshot')
const stepsEv = evs.find((e) => e.type === 'agent.steps')
if (snapEv && stepsEv) ok('fixture exercises usage.snapshot + agent.steps')
else bad('fixture must exercise the new v2 event types')
if (snapEv) {
  const st = T.usageTotals(T.normalizeEvent(snapEv).data)
  eq(st.total_tokens, 82600, 'fixture snapshot totals: total_tokens 82600')
  eq(st.tool_call_count, 16, 'fixture snapshot totals: tool_call_count 16')
}

console.log(fail ? `\n${fail} FAILURE(S)` : '\nall telemetry schema tests passed')
process.exit(fail ? 1 : 0)