# Agent stats derivation spec — FUTURE-FEATURES §7 stat cards (data layer only)

Task: t_4e163141 · Spec for the **derivation layer** that computes per-agent stat records
from the instrumented event stream. The stat-card **UI is deferred pending #6** (event-model
direction) and the **achievements engine (#8)** consumes the same records. This doc is the
contract: a coder must be able to implement the derivation layer from it without reading the
event source.

**Status: SPEC — no production code in this task.**

Grounding (all verified against the trees on 2026-12-11):

- **Canonical event schema:** `dashboard/web/telemetry.js` (`window.OL.telemetry`, schema v2,
  commit `66c2ee3` on `feature/telemetry-event-schema`, base = main `272af75`, not yet merged).
  Field names, units, defaults, and accessors below are taken verbatim from that file — the
  emitter-wiring task (t_77fad746) builds on the same names, so nothing here re-decides them.
- **Event-model audit:** `docs/telemetry-event-audit.md` (merged, main `f0f2be5`) — §3 stat
  inventory, §4 timestamp reliability, §5 persistence flags, recommendations R1–R8.
- **Stat list:** `docs/FUTURE-FEATURES.md` §7 — Age, Time spent working, Tasks Completed,
  Steps Taken, Tool Calls, Tokens used, "and more" (§8 achievements consume the same layer).
- **Task/board shapes:** `dashboard/web/source.js` `fromHermesTask()` (L446–466) and the
  kanban board rows (`/api/plugins/kanban/board`), statuses per
  `hermes_cli/kanban_workflow.py` `DEFAULT_WORKFLOW`: `triage, todo, scheduled, ready,
  running, blocked, review, done` (+ `archived`, which board polls filter out server-side).

---

## 1. Scope

**In:** the derivation layer — a pure module that consumes events + board task records +
roster and returns per-agent `AgentStats` records (§5), plus its persistence cache (§7).

**Out:** stat-card UI (deferred pending #6); the achievements engine (#8); emitter wiring
(t_77fad746 — this spec assumes the emitter produces schema-v2 events as catalogued);
backend `created_at` for profiles (audit R6 — not landed; Age uses the interim proxy, §4.1).

**Design invariants** (from audit §5):

1. Events are **read-only input**. The derivation layer never mutates sim state, never emits.
2. All input events are passed through `OL.telemetry.normalizeEvent()` first (v1 events stay
   valid; defaults are filled; unknown fields survive).
3. **Upstream is the source of truth.** Board rows and `usage.snapshot` payloads are
   server-persisted; the event window is page-load-scoped and ephemeral (audit §5.1). Derived
   records are a cache, re-synced from upstream on every tick (§7).
4. Deterministic: same inputs → same outputs. No `Date.now()` inside rules except where a
   rule explicitly says "now" (the caller passes `nowMs`).

---

## 2. Inputs

The derivation layer is a pure function:

```js
deriveAgentStats(inputs) -> AgentStats[]   // one record per roster agent
```

| Input | Shape | Source |
|-------|-------|--------|
| `agents` | `string[]` — profile names | roster (`bridge.roster` payload / `source.profiles()`) |
| `tasks` | lobby task records — `fromHermesTask()` output: `{id, title, who, status, col, startedAt (epoch ms), priority, real: {status, assignee, created_at, started_at, completed_at (epoch s), latest_summary}}` | board poll (`source.tasks()`, mutated in place by P4) |
| `events` | normalized events `{type, ts (epoch ms), data}` received **this page load** | bus (`OL.telemetry.normalizeEvent` applied at ingest) |
| `pageLoadTs` | epoch ms | `performance.timing` / module init |
| `nowMs` | epoch ms | caller clock, passed in (testable) |

**Window definition.** The event window is *all events received since page load* — the bus is
ephemeral with no history (audit §1.1/§5.1), so there is no wider scope to choose. Every
stat whose rule says "event window" means exactly this.

**Units (audit §4, telemetry.js UNITS block):**

- envelope `ts`, task `startedAt`/`completedAt`/`run_started_at`/`duration_ms`, all
  `AgentStats` `*_ms` fields: **epoch milliseconds**.
- `usage.snapshot` session `*_at` fields, `first_session_at`, board `real.*` timestamps:
  **epoch seconds** (upstream convention — keep raw; convert with `OL.telemetry.toEpochMs()`).
- All `AgentStats` counters: integers ≥ 0, or `null` = unknown (never `0`-as-unknown; see §5.3).

**Actor key.** Until envelope v2 carries `actor` (§6 scope doc S1), the agent identity is the
**profile name string**, resolved with `OL.telemetry.actorOf(ev)` (`data.name || data.from ||
data.who || null`). Events with `actorOf() === null` are skipped by every per-agent rule.
Profile renames orphan history — a #6 dependency (Q1, §8).

**Task attribution.** Task stats attribute by the **board row's current `who`/`real.assignee`**
(the reconciliation authority), *not* by event `who`. Event `who` is used only as a fallback
when a `task.completed` event exists for a task id that is no longer on the board (rare;
e.g. archived mid-derivation) — then the event's `who` attributes the completion.

---

## 3. Event types consumed (schema v2)

From `OL.telemetry.EVENT_TYPES` — the derivation layer reads exactly these:

| Type | Fields used (beyond envelope) | Role |
|------|------------------------------|------|
| `usage.snapshot` | `name`, `sessions[]` (USAGE_SESSION_FIELDS rows), `first_session_at` | **Authoritative cumulative totals** per agent: tokens, exact tool calls, cost, message/API counts, session count, Age proxy, last-seen |
| `task.completed` | `id`, `who`, `startedAt` (ms), `completedAt` (ms), `duration_ms` | Duration precision for completed tasks (fallback chain §4.2) |
| `task.started` | `id`, `who`, `startedAt` (ms), `run_started_at` (ms) | Run-clock cross-check only; board `startedAt` wins (§4.2) |
| `tool.start` | `name`, `tool`, `call_id`, `session_id` | Observed (window) tool-call count |
| `tool.end` | `call_id`, `duration_ms` | Observed tool-call durations |
| `agent.steps` | `name`, `steps` (int) | In-world steps, cumulative since page load |

Types **not** consumed: `bridge.*`, `task.created`, `task.assigned`, `agent.state`,
`agent.context` (no live source — §4.9), `thinking.delta`, `message.delta` (audit §3 row 8:
live agent chat produces neither as events nor reliably in the feed — never count messages
from them; use `usage.snapshot.message_count`).

**Fixture/replay exclusion.** In sim/fixture mode the replay rebases `ts` to load time (audit
§4) — replayed events must never feed *persisted* stats. Rule: the caller passes the current
adapter mode; when mode is `sim`, derivation still runs (cards work in sim) but records carry
`source.mode: 'sim'` and the persistence cache (§7) is **not written**. Live-mode records
(`source.mode: 'live'`) are the only ones persisted.

---

## 4. Stat-by-stat derivation rules

Notation: `S` = the agent's **latest** `usage.snapshot` event (latest by `ts`; ties → later
arrival). `U = OL.telemetry.usageTotals(S.data)` (summed session counters + cost totals —
use the accessor, do not re-implement its null policy). `T` = board task records with
`who === agent`.

### 4.1 Age (§7 row 1)

| Field | Rule |
|-------|------|
| `age.created_at_ms` | Priority: (1) backend profile `created_at` when audit R6 lands (**not available in v1** — reserved slot); (2) `OL.telemetry.toEpochMs(S.data.first_session_at)`; (3) `null`. |
| `age.basis` | `'backend'` \| `'first_session'` \| `'unknown'` — matches which slot produced the value. |
| `age.age_ms` | `max(0, nowMs − created_at_ms)`; `null` when `created_at_ms` is null. Negative diffs (clock skew / future-dated session) clamp to 0 and log a warning; they are never stored as negative. |

Semantics note (audit open Q1): `first_session` measures *time since first recorded session* —
it under-reports for agents whose first session predates the session DB. The card should label
the basis until R6 lands. `first_session_at` is epoch **seconds** — convert with `toEpochMs()`.

### 4.2 Time spent working (§7 row 2) — run-clock semantics

Three components, all milliseconds, summed per agent over `T`:

```
work_time_ms.completed = Σ duration(task)      for tasks with status === 'done'
work_time_ms.running   = Σ (nowMs − task.startedAt)   for tasks with status === 'running'
work_time_ms.total     = completed + running
```

**`duration(task)` — priority chain, first non-null wins (never guess, audit §4):**

1. `task.completed` **event** for that task id in the event window: `OL.telemetry.taskDurationMs(ev.data)`
   (write-time `duration_ms`, else `completedAt − startedAt`; negative → null per schema).
2. Board: `toEpochMs(task.real.completed_at) − task.startedAt` when both are finite.
   (`task.startedAt` from `fromHermesTask` already prefers `current_run_started_at` →
   **final-run clock**, the retry-aware choice, audit §2.4/§3 row 2.)
3. `null` — task contributes 0 to `completed` and is counted in a `work_time_ms.unresolved`
   warning log (do **not** silently drop; do not fall back to `created_at`, which would count
   queue-wait as work).

**Run clock, not first-ever clock.** `tasks.started_at` is the FIRST-EVER start (retries
inflate it); `current_run_started_at` is the current run. `fromHermesTask().startedAt` already
prefers the run clock — use it, and prefer `task.completed.run_started_at`/`startedAt` (ms)
from events when the chain above hits slot 1. Summing *all* historical runs is **not**
derivable client-side (no per-run history in board rows) — a #6 dependency (Q3, §8). v1 shows
final-run time; a "retried ×N" badge needs the event log or a backend field.

**Paused / blocked / aborted / retried handling:**

- `status === 'blocked'` (paused): contributes **0** to both components. Blocked wait time is
  not work time. If the task later returns to `running`, the run clock (`current_run_started_at`)
  resumes as upstream reports it — the derivation layer does not adjust for block intervals
  (upstream does not reset the run clock on block/unblock as far as audited; if it ever does,
  the rules below still hold because they read whatever `startedAt` the board carries).
- `status === 'review'`: work is finished, run over — **not** counted as running, **not**
  counted as done (it is not `status === 'done'`). Contributes 0 everywhere in v1.
- Aborted/timed-out runs: a run that ends without `done` leaves the task in a non-done status;
  it contributes 0 unless it is *currently* `running` (new run). Only `status === 'done'`
  tasks ever contribute to `work_time_ms.completed` or `tasks.done`.
- `status ∈ {triage, todo, scheduled, ready}`: contributes 0 everywhere (queued, not worked).
- Running task with `startedAt === null` (should not happen): skip + warn.
- Clock-skew guard: if `nowMs − task.startedAt < 0`, contribute 0 + warn.

### 4.3 Tasks Completed (§7 row 3)

```
tasks.done    = count of tasks with status === 'done'      (deduped by task id)
tasks.running = count of tasks with status === 'running'
tasks.blocked = count of tasks with status === 'blocked'
tasks.total   = done + running + blocked
```

- **Dedup:** by `task.id` — board rows are unique per id; if a `task.completed` event arrives
  for a task id *not* on the board (archived mid-session), count it once under the event's
  `who` attribution (§2) and mark `tasks.offboard_done += 1` (separate field, default 0).
- **Retried tasks count once** (task-id dedup, not per-run).
- `archived` tasks never appear (board polls filter server-side, audit §2.4) — excluded by
  construction; do not add an archived count in v1.
- Cross-check (cheap): `/api/plugins/kanban/stats` `by_assignee[agent].done` (audit §2.5)
  agrees with this count; not required for derivation, useful as a test oracle.
- Event-window `task.completed` events are **not** summed for this count — board rows are the
  authority (audit R4 keeps the board poll as reconciliation authority; events exist for
  duration precision and future persistence, not for counting).

### 4.4 Steps Taken (§7 row 4) — both readings, two fields

**(a) In-world steps** (`steps.in_world`) — audit R5 reading (a), the "video-game-like" one:

- Source: `agent.steps` events (`{name, steps}` — cumulative cell steps since page load) or,
  before the emitter lands, the render-side record `agent.stats.steps` (audit R5 says the
  counter lives there; the event is the milestone export).
- Rule: `last-wins` per agent — `steps.in_world` = the `steps` value of the **latest**
  `agent.steps` event for the agent (or the latest read of `agent.stats.steps` if the layer
  is given render records). `null` until the first observation.
- `steps.in_world_since_ms` = `ts` of the **first** `agent.steps` event for the agent this
  page load (or page-load start when read from render records).
- **Not persisted across reloads** (reset semantics: the counter is page-load-scoped; carrying
  a stale value across a reload would imply false continuity). The §7 cache stores it, but on
  load the cache's `steps.in_world` is reset to `null` until a fresh observation.
- Monotonicity guard: if a later value is *lower* than the stored one (counter reset), accept
  the lower value and update `since_ms` to that event's `ts`.

**(b) Work steps** (`steps.work`) — audit R3 reading (b):

- Rule: `steps.work = U.message_count` when `S` exists, else `null`.
  (`message_count` is the LLM-turn proxy; `api_call_count` is the stricter variant — exposed
  in `activity.api_calls`, §4.8.)

### 4.5 Tool Calls (§7 row 5) — exact total + lossy live window

```
tool_calls.exact          = U.tool_call_count        (server-authoritative, all-time; null until first S)
tool_calls.observed       = distinct tool.start calls for the agent in the event window (int ≥ 0, starts at 0)
tool_calls.avg_duration_ms = mean duration of paired start/end calls in the window; null when no pairs
```

- **`exact` is the card number.** It is the persisted session `tool_call_count` summed over
  the agent's sessions — complete, server-side, survives reloads (audit §3 row 5).
- **`observed` is a live-window display only** (baseline loss: first poll per session marks
  history seen without emitting; `LIVE_TOOL_EMIT_CAP = 200`; in-memory only — audit §5.4).
  Never persist it into totals; never mix it with `exact`.
- **Dedup for `observed`:** key = `call_id` when present (`'cid:' + call_id`); else
  `'ev:' + ts + ':' + (tool || name)` (fixture events lack `call_id`). Count distinct keys.
- **Pairing for durations:** match `tool.end` → `tool.start` by `call_id`; duration =
  `end.data.duration_ms` when present (write-time, schema v2), else
  `OL.telemetry.toolDurationMs(startEv, endEv)` (envelope `ts` difference; negative → null).
  Unpaired starts (no end yet — `openToolCalls` never expires, audit §5.5) count in
  `observed` but are excluded from the duration mean. A `tool.end` with no matching start in
  the window contributes its `duration_ms` to nothing (no start ts) — skip + warn.
- `tool_calls.avg_duration_ms` = `Σ durations / count`, rounded to integer ms; `null` when
  count = 0.

### 4.6 Tokens used (§7 row 6)

All from `U = usageTotals(S.data)`; **`null` until the first `usage.snapshot` for the agent**
(unknown ≠ 0 — once a snapshot exists, 0 is a real server-reported value):

```
tokens.input        = U.input_tokens        (prompt tokens)
tokens.output       = U.output_tokens       (completion tokens)
tokens.total        = U.total_tokens        (Σ per-row total, else input+output — accessor policy)
tokens.reasoning    = U.reasoning_tokens
tokens.cache_read   = U.cache_read_tokens
tokens.cache_write  = U.cache_write_tokens
tokens.sessions     = U.session_count       (int ≥ 0; 0 is meaningful — no sessions yet)
```

- **Snapshot semantics: REPLACE, never ADD.** `usage.snapshot` rows are cumulative
  server-side totals; the latest snapshot per agent *is* the agent's total. Summing snapshots
  across time would double-count. (This is why `S` = latest, §4.)
- **Dedup within a snapshot:** sessions keyed by `session_id`, last occurrence wins (a
  re-listed session must not double-count). `normalizeEvent` already normalizes rows; the
  dedup is on `session_id` before summing if the layer consumes raw payloads — with
  `usageTotals` on a normalized snapshot the producer is responsible for one-row-per-session;
  the derivation layer defensively re-dedups by `session_id` (last wins) before calling
  `usageTotals`.
- Staleness is bounded by the snapshot cadence (audit open Q3: 15 s roster poll is the
  recommended cadence; `source.snapshot_ts_ms` records actual freshness, §5.2).

### 4.7 Cost (§7 "and more" row 7)

```
cost.estimated_usd = U.estimated_cost_usd   (null when no row carried a cost value — unknown ≠ $0)
cost.actual_usd    = U.actual_cost_usd      (same null policy)
```

Free with the same snapshot (audit §3 row 7). `null` until first `S`.

### 4.8 Activity extras (§7 "and more" rows 8, 10)

```
activity.api_calls      = U.api_call_count      (null until first S)
activity.messages       = U.message_count       (null until first S; NEVER from message.delta/feed — §3)
activity.last_seen_at_ms = max over S sessions of toEpochMs(row.last_activity_at); null when no session or no S
```

`last_seen_at_ms` is the per-agent "online" **proxy** (audit §3 row 10: `bridge.status` is API
reachability, not per-agent). Freshness threshold for an "active" badge is a UI decision, not
a derivation one — the layer exposes the raw stamp.

### 4.9 Explicitly out of scope: context-window % (ctx)

`agent.context` has **no live producer** (audit §3 row 9: fixture-only; no confirmed upstream
field). The record reserves no field for it; adding `ctx` requires a gateway-metrics discovery
pass first (audit open Q4). Do not fake it from `tokens.total` or message counts.

---

## 5. The `AgentStats` record (v1)

Shape returned per agent by `deriveAgentStats`. Field names are the contract for the future
stat-card UI **and** the achievements engine (#8) — changing a name is a schema change.

### 5.1 Record

```js
AgentStats = {
  version: 1,                 // record schema version (not event schema version)
  agent: string,              // profile name — the actor key (§2)
  derived_at: number,         // epoch ms — the nowMs the rules ran against

  age: {
    created_at_ms: number|null,             // epoch ms
    basis: 'backend'|'first_session'|'unknown',
    age_ms: number|null                     // max(0, derived_at − created_at_ms)
  },

  work_time_ms: {
    completed: number,                      // Σ done-task durations (§4.2), ms
    running: number,                        // Σ now − run-start for running tasks, ms
    total: number                           // completed + running
  },

  tasks: {
    done: number,                           // §4.3, deduped by task id
    running: number,
    blocked: number,
    total: number,                          // done + running + blocked
    offboard_done: number                   // completions for ids no longer on the board (default 0)
  },

  steps: {
    in_world: number|null,                 // §4.4(a) — page-load-scoped; null until observed
    in_world_since_ms: number|null,        // ts of first observation this page load
    work: number|null                      // §4.4(b) — U.message_count; null until first S
  },

  tool_calls: {
    exact: number|null,                    // U.tool_call_count — THE card number; null until first S
    observed: number,                      // window-scoped distinct tool.start calls (≥ 0)
    avg_duration_ms: number|null           // paired-call mean; null when no pairs
  },

  tokens: {
    input: number|null, output: number|null, total: number|null,
    reasoning: number|null, cache_read: number|null, cache_write: number|null,
    sessions: number                       // session_count (≥ 0; 0 meaningful)
  },

  cost: {
    estimated_usd: number|null,            // null = unknown, never $0 (§4.7)
    actual_usd: number|null
  },

  activity: {
    api_calls: number|null,
    messages: number|null,
    last_seen_at_ms: number|null           // max session last_activity_at, epoch ms
  },

  source: {
    mode: 'live'|'sim',                    // §3 — sim records are never persisted
    snapshot_ts_ms: number|null,           // ts of the latest usage.snapshot consumed
    board_ts_ms: number|null               // ts of the board poll the task rows came from
  }
}
```

### 5.2 Null policy (the one rule that prevents lying cards)

- **Upstream-cumulative fields** (`tokens.*` except `sessions`, `cost.*`, `tool_calls.exact`,
  `steps.work`, `activity.api_calls`, `activity.messages`, `activity.last_seen_at_ms`,
  `age.*` via `first_session`): `null` until the agent's first `usage.snapshot` / first
  observation. `null` renders as "—" in the future UI; `0` renders as zero. The layer must
  never convert unknown to 0.
- **Window-scoped fields** (`tool_calls.observed`, `avg_duration_ms`): start at `0`/`null`
  respectively at page load and grow — they describe *this page load*, by definition.
- **Board-scoped fields** (`work_time_ms.*`, `tasks.*`): always concrete integers (0 when the
  agent has no matching tasks) — board rows are always present in live mode.
- `source.snapshot_ts_ms` / `board_ts_ms` let the UI show staleness ("updated 12 s ago").

### 5.3 Record lifecycle

- One record per roster agent, **always** — agents with no tasks/snapshots get zero-state
  records (nulls per §5.2), so the UI and achievements never see missing agents.
- `deriveAgentStats` returns a fresh array each tick; callers replace, never mutate.

---

## 6. Derivation algorithm (single pass)

```
deriveAgentStats({agents, tasks, events, pageLoadTs, nowMs, mode}):
  1. Partition events once:
       snapshots[agent]  = latest usage.snapshot per actorOf (by ts, then arrival)
       completions[task.id] = latest task.completed per id
       toolStarts/toolEnds  = per-agent lists (dedup keys per §4.5)
       stepsLast[agent]   = last-wins agent.steps value + first-seen ts
  2. For each agent in agents:
       T = tasks filtered by who === agent            (board authority)
       S = snapshots[agent]; U = S ? usageTotals(dedupBySessionId(S.data.sessions)) : null
       age        ← §4.1 (R6 backend slot reserved; first_session_at from S)
       work_time  ← §4.2 over T (+ completions[id] chain slot 1)
       tasks      ← §4.3 over T (+ offboard completions)
       steps      ← §4.4 (stepsLast[agent]; U.message_count)
       tool_calls ← §4.5 (U.tool_call_count; window counts)
       tokens/cost/activity ← §4.6–4.8 from U
       source     ← {mode, S.ts, board poll ts}
  3. Return records. Persist per §7 when mode === 'live'.
```

Complexity: O(events + tasks + Σ sessions) per tick — one pass over each input, no nesting
beyond the per-agent task filter. At roster scale (≤ ~10 agents, ≤ hundreds of tasks, ≤ dozens
of sessions per agent) this is sub-millisecond; no indexing or caching is warranted inside the
layer. **Recommended tick cadence:** on each `usage.snapshot` arrival, each board-poll mutation,
and a 15 s heartbeat — whichever fires; the function is cheap enough to run per event.

---

## 7. Cost analysis: cheap vs expensive, and the rollup question

| Stat | Class | Why |
|------|-------|-----|
| `tasks.*`, `work_time_ms.*` | **Cheap — single pass** | Board rows already in memory (P4 mutates in place); per-task arithmetic only |
| `tokens.*`, `cost.*`, `tool_calls.exact`, `steps.work`, `activity.*`, `age` (proxy) | **Cheap — single pass** | Latest `usage.snapshot` + `usageTotals` accessor; REPLACE semantics, no history scan |
| `tool_calls.observed`, `avg_duration_ms`, `steps.in_world` | **Cheap but window-limited** | Event-window scan, bounded by page load; structurally lossy (baseline, cap, ephemeral) — display-only |
| Historical trends (today/week/all-time-over-time) | **Expensive — impossible without persistence** | Bus is ephemeral; upstream holds only *current* cumulative state, not history |
| Retry-run history (per-run durations, "retried ×N") | **Expensive — not client-derivable** | Board rows carry only `current_run_started_at`; per-run history needs the event log (#6) or a backend field |
| In-world steps across reloads | **Expensive — needs persistence** | Counter is page-load-scoped; cross-reload continuity needs the §6 EventLog sink |
| Achievements with first-time/streak semantics (#8) | **Expensive — needs event log** | "First task completed", "3-day streak" are history queries |

**Rollup / materialized-view recommendation: NOT warranted now — defer until #6.**

Rationale:

1. Upstream is authoritative and **already cumulative** — `usage.snapshot` rows are server-side
   totals, board rows are current state. The derivation layer is a pure recompute of *current*
   values; there is nothing to pre-aggregate that isn't already aggregated upstream.
2. All v1 stats are single-pass over in-memory inputs (§6). A rollup table would add a
   persistence + invalidation problem with zero latency win at this scale.
3. The stats that *would* justify a rollup (windowed trends, retry history, streaks) all
   require **history that does not exist yet** — the #6 event log (`ol.eventlog.<runId>` JSONL
   sink, §6 scope doc §2.2) is the prerequisite source, not a rollup over the ephemeral bus.

**Interim persistence (warranted now, cheap):** persist the derived records to localStorage
`ol.agent-stats.v1` (audit R7) as a **reload-survival cache**, per §3's mode rule (live only).
On load: re-derive from upstream immediately; the cache only smooths the first paint. Because
snapshots REPLACE (§4.6), the cache can never drift from upstream — it is strictly a subset of
what the next tick recomputes. When windowed stats are eventually scheduled, the cheap upgrade
path is *appending* these records as a time series (a daily/weekly point per agent) — a
snapshot-history rollup that needs no event log — and only then reconsider a materialized view.

---

## 8. Open questions dependent on #6 (event-model direction)

Listed so this spec can be revisited cleanly when #6 lands. None blocks the v1 derivation
layer above.

- **Q1 — Envelope v2 `actor` field** (§6 scope S1: `{id, seq, ts, actor, type, payload, parent, origin}`).
  Replaces the profile-name actor key (§2). Profile rename/merge orphans name-joined history
  today; `actor` + stable ids fix attribution. Revisit: §2 actor resolution, §4.3 offboard
  attribution.
- **Q2 — Envelope v2 `id`/`seq`** → exact dedup and gap detection. Replaces the §4.5
  `call_id`/event-identity heuristics and lets the layer *detect* undercounts (missing seq =
  lost events) instead of silently under-reporting. Revisit: §4.5 dedup keys.
- **Q3 — Event log persistence** (`ol.eventlog.<runId>` JSONL sink). Unblocks: windowed stats
  (today/week), historical trends, retry-run history ("retried ×N", per-run durations — §4.2),
  in-world steps across reloads (§4.4a), and #8 achievements' first-time/streak semantics.
  Revisit: §7 rollup recommendation (the snapshot-time-series upgrade path), §4.2 retry badge.
- **Q4 — `origin` tag** (live vs replay vs debug). Formalizes §3's mode rule: replayed events
  (rebased `ts`, audit §4) and `OL.debug.emitEvent` bypasses (audit §5.6) get excluded by
  origin instead of by caller-supplied mode. Revisit: §3, §7 persistence gating.
- **Q5 — Per-agent agenda / idle activities** (§6: coffee/nap idle behavior, configurable
  `AgentBehavior`). If agents gain idle activities, "Time spent working" may need
  work-vs-idle segmentation via `agent.state` events (once they have a live producer). v1
  counts run-clock time only. Revisit: §4.2.
- **Q6 — Achievements consumption model** (#8): change-feed/hooks vs polling `AgentStats`
  records. The record shape (§5) is stable either way; decide the feed mechanism when #8 is
  scheduled. Revisit: §5.3 lifecycle notes.
- **Q7 — `agent.context` (ctx %)**: still NOT-DERIVABLE live (audit §3 row 9, open Q4); needs
  a gateway-metrics discovery pass. Not a #6 question per se, but the event-model direction
  decides whether ctx arrives as an event or a snapshot field. Revisit: §4.9.

**Non-#6 dependency to track:** emitter wiring (t_77fad746) must actually emit
`usage.snapshot` / `agent.steps` / live `task.started` / `task.completed` per schema v2 at the
cadences assumed here (snapshot ≈ roster-poll cadence). If the emitter's field set or cadence
differs, §4 rules are revisited — the *names* are fixed by `telemetry.js` and must not drift.

---

## 9. Implementation notes for the coder

- **Module shape** (mirror `telemetry.js`): `dashboard/web/stats-derive.js`, IIFE,
  `window.OL.statsDerive` + `module.exports` for Node tests. Exports:
  `AGENT_STATS_VERSION`, `deriveAgentStats`, `emptyRecord(agent, nowMs)`, `dedupSessions`,
  and the persistence helpers `loadCache()` / `saveCache(records)` (localStorage
  `ol.agent-stats.v1`, mode-gated per §3/§7).
- **Load order:** after `source.js` and `telemetry.js`, before `app.js` (index.html).
- **Use the accessors, don't re-implement:** `OL.telemetry.usageTotals`, `taskDurationMs`,
  `toolDurationMs`, `toEpochMs`, `actorOf`, `normalizeEvent`. The accessor null policies
  (§4.6/§4.7) are part of this spec's contract.
- **Purity:** no DOM, no bus subscription, no sim mutation inside the module; the caller wires
  ticks (§6 cadence) and passes `nowMs`.
- **Tests** (check.mjs section + `tests/stats-derive.test.mjs`, Node-runnable): fixture event
  sequences covering — v1-only events (no snapshot → nulls, not zeros); snapshot REPLACE not
  ADD; session dedup by `session_id`; tool pairing with missing ends; blocked/review/aborted
  tasks → 0 time; retry task counted once with final-run duration; fixture-mode records not
  persisted; age clamp at 0; offboard completion attribution.
- **Do not** count messages from `message.delta`/feed entries, do not use fixture-rebased `ts`
  for persisted stats, do not add a SQLite sink (audit §6 non-recommendations).

---

*Spec method: static reading of `main` @ `f0f2be5` (lobby), `feature/telemetry-event-schema` @
`66c2ee3` (`telemetry.js`), and `/opt/hermes` working tree (kanban statuses, board rows).
All field names cross-checked against `OL.telemetry.EVENT_TYPES` / `USAGE_SESSION_FIELDS`.
No production code changed by this task.*