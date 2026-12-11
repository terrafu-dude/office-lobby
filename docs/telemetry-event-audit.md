# Telemetry & event-model audit — FUTURE-FEATURES §7 stat cards

Task: t_652ec29f · Inventory of what the current event model captures, what is missing for the
§7 RPG-style stat cards (Age, Time spent working, Tasks Completed, Steps Taken, Tool Calls,
Tokens used, "and more"), and the minimal schema additions needed.

Repo state audited: `main` @ `12d8cd0`. Upstream audited: `/opt/hermes` (gateway + dashboard
web server + kanban plugin) at the same working tree. Every citation is file + symbol + line,
verified against that tree. §7 text: `docs/FUTURE-FEATURES.md` §7 ("RPG-style agent stat
cards") — its stated implication is that "steps, tool calls, tokens, time-on-task are all
derivable from events**; **this audit finds that claim only partially true today** (see §3).

Format follows the `docs/specs/persona-walkto.md` / `docs/FUTURE-FEATURES-6-SCOPE.md`
precedent. No production code is changed by this task.

---

## 1. The current event model — what exists

### 1.1 Envelope + bus

- **Envelope:** `{ type, ts, data }`, `ts` = epoch ms, built by `envelope(type, data, ts)`
  (`dashboard/web/source.js` L89–91). **No id, no seq, no actor field, no causality link,
  no origin/provenance.** The §6 scope doc (`docs/FUTURE-FEATURES-6-SCOPE.md` §2.1, S1)
  already proposes the v2 shape (`id/seq/ts/actor/type/payload/parent/origin`) — it is
  **not implemented**; there is no `dashboard/web/events.js` on main.
- **Bus:** `makeBus(startMode)` (`source.js` L98–110+) — in-memory listener list,
  fire-and-forget `emit`, per-listener try/catch. **No queue, no recorder, no sink.**
- **Persistence: none.** The bus is ephemeral; a page reload loses every event. The only
  localStorage usage in the lobby is the crew-mapping overlay (`app.js` L148–218) and seat
  assignments (`app.js` L468) — neither stores events. The §6 proposal's
  `ol.eventlog.<runId>` JSONL sink (`FUTURE-FEATURES-6-SCOPE.md` §2.2) is unbuilt.
- **Contract doc gap:** `docs/CONTRACT.md` is referenced 12+ times in code comments
  (`source.js` L3/L24, `app.js` L75/L836/L840, fixture `meta.schema`) but **the file does
  not exist in the repo or in git history**. The de facto schema documentation is the
  `source.js` header comment (L11–36) + the fixture's `meta.note`. Any stats layer built on
  "the contract" needs that doc written first (recommendation R8).

### 1.2 Producers (every emitter in the codebase)

| # | Producer | File / symbol | Emits | Mode |
|---|----------|---------------|-------|------|
| P1 | Fixture replay | `source.js` — `SimulatedAdapter` (L145), `startEventReplay()` (L205), `REPLAY_GAP_MS = 1500` (L51) | Every type in `fixtures/hermes-sample.json` `events[]`, one per 1.5 s, **ts rebased to load time** | simulated only |
| P2 | Roster poll | `source.js` — `refreshProfilesAsync()` (L424–443) | `bridge.roster` (L439) on signature change; `bridge.mode` via `goReal()` | live |
| P3 | API status | `source.js` — `setApiStatus` (L380–390+) | `bridge.status` (L390) on reachability transition | live |
| P4 | Board poll | `source.js` — `refreshTasksAsync()` (L470–488) | **nothing** — mutates the shared `tasks` array in place (splice + push, L483–484). No `task.*` events on server-side status changes | live |
| P5 | Task mutations | `source.js` — `createTask()` (L713–742), `assign()` (L743–753) | `task.created` (L729), `task.assigned` (L749) — optimistic local emits before the fire-and-forget POST/PATCH | live + sim |
| P6 | Session feed poll | `source.js` — `refreshMessages()` (L635–688), `deriveToolEvents()` (L588–631) | `tool.start` / `tool.end` only (L611, L618–622). Feed entries from `entriesFromMessages()` (L535–564) go to the **rail feed**, not the bus — live agent chat/thoughts produce **no events** | live |
| P7 | Talk command | `source.js` — `talk()` (L754–784) | `thinking.delta` (L756) + `message.delta` (L772/L777/L782, reply or offline ack) | live |
| P8 | Debug hook | `app.js` — `OL.debug.emitEvent` (L1335): `applyEvent({type, ts: Date.now(), data})` | Any type — **bypasses the bus entirely** (calls `applyEvent` directly); invisible to any future log | all |

### 1.3 Consumers

- `app.js` — `applyEvent(ev)` (L1008) switch: `task.created` (L1012), `task.started` (L1019),
  `task.completed` (L1031), `task.assigned` (L1038), `agent.state` (L1045), `agent.context`
  (L1079), `thinking.delta` (L1086), `tool.start` (L1091), `tool.end` (L1101),
  `message.delta` (L1109). `bridge.mode/roster/status` handled in the subscribe wrapper
  (L1150–1156).
- `roster.js` — `pushMessage(m)` (L184): 60-entry ring buffer for the rail feed (render-only).
- No other subscriber exists. **Nothing counts, accumulates, or persists anything.**

### 1.4 Event type catalog (union of fixture + live)

| Type | Emitted live? | Emitted in fixture? | Payload fields (live) | Notes |
|------|---------------|---------------------|----------------------|-------|
| `bridge.mode` | yes (P2) | yes | `{mode}` | adapter switch |
| `bridge.roster` | yes (P2) | no | `{roster, count}` | roster signature change |
| `bridge.status` | yes (P3) | no | `{online, reason, ...}` | reachability transition |
| `task.created` | yes, local-mutation only (P5) | yes | `{id, title, who, col}` | optimistic; reconciled silently by P4 |
| `task.assigned` | yes, local-mutation only (P5) | yes | `{id, who}` | optimistic |
| `task.started` | **never** | yes | — (handler expects `{id, who, startedAt?}`) | P4 moves tasks to running **without an event**; `applyEvent` L1024 falls back to `Date.now()` when `startedAt` absent |
| `task.completed` | **never** | yes | — (handler expects `{id}`) | same silent reconciliation |
| `agent.state` | **never** | yes | — (handler expects `{name, state, task?}`) | live agent states come from the behavior registry, not events |
| `agent.context` | **never** | yes | — (handler expects `{name, ctx}`) | ctx % is fixture-only; no live source |
| `thinking.delta` | yes — talk() echo only (P7) | yes | `{name, text}` | live session reasoning_content → feed only, no event |
| `tool.start` | yes (P6) | yes | `{name, tool, label, call_id}` | derived from NEW assistant messages with `tool_calls` |
| `tool.end` | yes (P6) | yes | `{name, tool, call_id}` | matched by `tool_call_id`; fixture lacks `call_id` |
| `message.delta` | yes — talk() replies/acks only (P7) | yes | `{from, to, text}` | live agent-to-agent chat → feed only, no event |

**Structural consequence for §7:** in live mode the event stream carries tool-call telemetry
and optimistic task mutations, but **no task lifecycle, no state/context telemetry, no token
or usage data, and no persistence**. A stats layer that only consumes events would miss most
of what §7 wants; a stats layer that also reads the upstream API responses (which the lobby
already fetches and partially discards) gets almost everything for free.

---

## 2. Upstream data inventory — what the API already returns

The lobby polls these endpoints every 3–15 s (`source.js` L794–797). Fields marked
**DISCARDED** arrive in the response today but are never read.

### 2.1 `GET /api/profiles` → `hermes_cli/web_routers/profiles.py` `_profile_to_dict` (L84–103)

Fields: `name, path, is_default, model, provider, has_env, skill_count, gateway_running,
description, description_auto, display_name, bot_title, ui_meta, distribution_*, has_alias`.

- **No `created_at`.** Agent **Age is not derivable from any API field** (see §3, row 1).
- `ProfileInfo` (`hermes_cli/profiles.py` L660+) likewise has no creation stamp. The profile
  *directory* has a filesystem birth time on this host (`stat %w /opt/data/profiles/researcher`
  → 2026-12-02), but that is not exposed by any endpoint and is not portable.

### 2.2 `GET /api/sessions?profile=X` → session list rows

Row shape: `SessionListEntry.as_list_row()` (`persistence/conversation/sessions.py` L564)
→ `_row_cells(compact=True)` (L473) over `SESSION_ROW_COLUMNS` (L140–165). Compact mode
excludes `COMPACT_EXCLUDED_COLUMNS` (L167: `system_prompt`, `system_prompt_hash`,
`git_metadata_generation`); the endpoint additionally strips `_SESSION_LIST_HEAVY_FIELDS`
(`hermes_cli/web_server_gateway.py` L788–795: `system_prompt`, `model_config`). The lobby's
response therefore **already contains**, per session:

| Field | Used by lobby? |
|-------|----------------|
| `id`, `profile`/`profile_name`, `parent_session_id`, `source`, `started_at`, `last_activity_at` | yes (`source.js` L649–654, `activeTs` L565–570, `resolveTo` L522–533) |
| `message_count`, `tool_call_count`, `api_call_count` | **DISCARDED** |
| `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `reasoning_tokens` | **DISCARDED** |
| `estimated_cost_usd`, `actual_cost_usd`, `cost_status`, `cost_source` | **DISCARDED** |
| `ended_at`, `end_reason`, `title`, `billing_*` | **DISCARDED** |

`order=created` is supported (`hermes_cli/web_routers/sessions.py` L208–221) — the **oldest**
session per profile (an Age proxy) is one query away: `?profile=X&order=created&limit=1`.

### 2.3 `GET /api/sessions/{id}/messages` → message wire rows

Rows are `MessageRow.as_wire_row()` (`persistence/conversation/messages.py` L874–891) over
`_WIRE_ROW_KEYS` (L830–836), which includes **`token_count`** (per assistant message) and
`timestamp` (epoch seconds), plus `role`, `content`, `reasoning_content`, `tool_calls`,
`tool_call_id`, `tool_name`, `finish_reason`, `session_id` (served at
`hermes_cli/web_routers/sessions.py` L830/L905).
The lobby reads `id, role, content, reasoning_content, tool_calls, tool_call_id, tool_name,
timestamp` (`source.js` `entriesFromMessages` L541–562, `deriveToolEvents` L599–623) —
**`token_count` is DISCARDED**.

### 2.4 `GET /api/plugins/kanban/board` → `plugins/kanban/dashboard/plugin_api.py` L357

Task rows = `asdict(Task)` (`hermes_cli/kanban_db.py` L595–640: `created_at, started_at,
completed_at, assignee, status, priority, ...`) **plus derived age metrics**
(`_task_dict` L179–194 → `kanban_db.task_age` L3984–3992): `age.created_age_seconds`,
`age.started_age_seconds`, **`age.time_to_complete_seconds`** (= `completed_at −
(started_at or created_at)`), plus `latest_summary` and `current_run_started_at` (the
current-run clock; `tasks.started_at` is the FIRST-EVER start).

The lobby's `fromHermesTask` (`source.js` L446–466) **already keeps**
`real.{created_at, started_at, completed_at, latest_summary}` and computes
`startedAt = (current_run_started_at || started_at || created_at) × 1000`. So per-task
time-on-task is **in the lobby's task records today** (`task.real.*`, `task.startedAt`) —
nothing consumes it. `age.time_to_complete_seconds` is discarded but redundant with the
kept fields.

### 2.5 `GET /api/plugins/kanban/stats` → `plugin_api.py` L1238–1243 → `kanban_db.board_stats` L3922–3948

Returns `{by_status, by_assignee: {assignee: {status: n}}, oldest_ready_age_seconds, now}` —
**per-agent task counts per status (incl. `done`) in one request.** The lobby does not poll
this endpoint; the board poll (P4) already carries the same information in raw form.

---

## 3. Stat-by-stat audit (§7 acceptance: every named stat accounted for)

Status legend: **DERIVABLE-NOW** (data already in lobby, needs only a consumer) ·
**DERIVABLE-UPSTREAM** (in an API response the lobby fetches but discards; needs a read, no
backend change) · **NEEDS-NEW-FIELD** (no source exists; minimal addition specified) ·
**NOT-DERIVABLE** (no source anywhere in scope).

| # | §7 stat | Source event / field | Status | Detail |
|---|---------|----------------------|--------|--------|
| 1 | **Age** | — | **NEEDS-NEW-FIELD** | No `created_at` in `/api/profiles` (§2.1), no profile-birth event. Cheapest real fix: backend adds `created_at` to `ProfileInfo` + `_profile_to_dict` (R6). Zero-backend-change proxy: oldest session `started_at` via `/api/sessions?profile=X&order=created&limit=1` (§2.2) — measures "time since first recorded session", under-reports for pre-DB agents. Filesystem birth time exists on this host but is not exposed and not portable. |
| 2 | **Time spent working** | kanban `real.started_at` / `real.completed_at` / `task.startedAt` (already in lobby task records, §2.4); session `started_at`/`ended_at`/`last_activity_at` + per-message `timestamp` (§2.2–2.3) | **DERIVABLE-NOW** (per-task) + **DERIVABLE-UPSTREAM** (per-session) | Per-task: completed → `completed_at − started_at` (or the discarded `age.time_to_complete_seconds`); running → `now − startedAt`; aggregate per agent = sum over tasks assigned to them. Caveats: `started_at` is first-ever (retries inflate; `current_run_started_at` is the run clock and `fromHermesTask` already prefers it); session "active time" needs gap-filtering across message timestamps (no server-side active-duration field exists). Event stream contributes **nothing** in live mode (no `task.started/completed` events, §1.4). |
| 3 | **Tasks Completed** | board poll task rows: `status === 'done'` grouped by `who`/assignee (§2.4); one-shot `/stats` `by_assignee[agent].done` (§2.5) | **DERIVABLE-NOW** | The lobby's `tasks` array already carries `who` + `col`/`status` for every board task. Counting done-tasks per assignee is a pure consumer-side aggregation. Not derivable from the event stream (no live `task.completed` events, §1.4). |
| 4 | **Steps Taken** | — | **NEEDS-NEW-FIELD** (both readings) | (a) *In-world walking steps*: nothing counts them. Agents move cell-by-cell via `updateAgent` (`agents.js` L773) / `walkTo` (L547); no per-agent counter exists. Minimal fix: increment `agent.stats.steps` on each cell arrival in the path-follow branch (R5) — ~5 lines, no event required if the stats layer reads agent records. (b) *Work steps (LLM turns)*: proxy = session `message_count` / `api_call_count` (§2.2) — upstream, discarded. |
| 5 | **Tool Calls** | events `tool.start`/`tool.end` (live, P6); upstream session `tool_call_count` (§2.2) | **DERIVABLE-NOW (lossy)** + **DERIVABLE-UPSTREAM (exact)** | From events: count `tool.start` per `data.name`; pair start/end by `data.call_id` for duration. Losses: (i) first poll per session is a **baseline** — history is marked seen, never emitted (`deriveToolEvents` L591–597) → events only cover post-page-load activity; (ii) `LIVE_TOOL_EMIT_CAP = 200` per page load (L587, L609); (iii) in-memory only — reload resets; (iv) `tool.end` can be missing if the result message never lands (no TTL on `openToolCalls`, L584 — stale entries persist). Exact source: session row `tool_call_count` (persisted, server-side), discarded by the lobby. |
| 6 | **Tokens used** | — (events) / session `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `reasoning_tokens`, per-message `token_count` (§2.2–2.3) | **NEEDS-NEW-FIELD** in the event model; **DERIVABLE-UPSTREAM** with zero backend change | No event carries token data; nothing in the lobby reads any token field. But the full token breakdown is **already in every `/api/sessions` list response and every messages response** — the stats layer only needs to read it (R3). Per-session totals are server-authoritative; summing sessions per profile gives per-agent totals. |
| 7 | *"and more" — cost* | session `estimated_cost_usd` / `actual_cost_usd` / `cost_status` (§2.2) | **DERIVABLE-UPSTREAM** | Same row as tokens; free with R3. |
| 8 | *"and more" — API calls / messages sent* | session `api_call_count`, `message_count` (§2.2); feed entries (rail-only, not events) | **DERIVABLE-UPSTREAM** | Free with R3. Live agent-to-agent chat produces feed entries (`entriesFromMessages`) but **no events** (§1.4 P6) — counting "messages" from events would under-count badly; use session counts. |
| 9 | *"and more" — context-window usage (ctx %)* | fixture-only `agent.context` event (§1.4) | **NOT-DERIVABLE** (live) | No live emitter; no confirmed upstream field in the audited endpoints. Needs a discovery pass over gateway metrics before it can be scheduled. |
| 10 | *"and more" — agent online/offline* | `bridge.status` = API reachability, **not** per-agent (§1.4 P3); per-agent liveness ≈ session `last_activity_at` freshness | **DERIVABLE-UPSTREAM** (proxy) | A per-agent "last seen" stat can be computed from session rows already fetched; a true online/offline event would need a new source. |

---

## 4. Timestamp reliability (for time-on-task)

- **Envelope `ts`** = epoch ms at emit time (`source.js` L89–91). For live-derived events
  (`tool.start/end`) `ts = isoMs(m.timestamp)` — the **stored message occurrence time**, not
  arrival time (`isoMs` L501–510: epoch seconds < 1e12 → ×1000; ISO strings via `Date`).
  Reliable for ordering and durations within the live window.
- **Poll latency:** occurrence → emit lag ≤ ~5 s (message poll interval, L795) plus a
  deliberate one-batch deferral when a call's start and result land in the same poll
  (`deferredToolEnds`, L578–580/L638–642) so the object state machine gets a visible cycle.
  Stats use event `ts`, so deferral does not corrupt durations.
- **Fixture replay rebases `ts` to load time** (`startEventReplay`, L205+; fixture `meta.note`
  says offsets are relative ms rebased against load time) → replayed `ts` values are **not**
  comparable across reloads and must never feed persisted stats.
- **`task.started` fallback:** `applyEvent` L1024 uses `Date.now()` when the event lacks
  `startedAt` (fixture events do) — consume-time stamp, not occurrence. Another reason live
  task stats must read board fields, not events (R4).
- **Kanban timestamps** are server epoch seconds (`kanban_db.Task` L595–640, `_to_epoch`
  L3962+),
  with `current_run_started_at` distinguishing retry runs — the most reliable clock in scope.
- **Session timestamps** (`started_at`, `last_activity_at`, message `timestamp`) are DB epoch
  seconds — reliable; only granularity/active-gap issues (see §3 row 2).

**Verdict:** timestamps are reliable enough for time-on-task **from board/session fields**.
From the event stream they are reliable within a page-load window but unreplayable across
reloads (no persistence) and rebased in fixture mode.

---

## 5. Persistence & identifier flags (task item 4)

1. **No event is persisted.** Bus is ephemeral (§1.1); page reload loses everything. Any
   stat card that must survive reload needs either (a) re-derivation from upstream API state
   (sessions/board rows are server-persisted — the durable source of truth today) or (b) the
   §6 EventLog + localStorage sink (unbuilt).
2. **No event carries a session or run identifier.** Identity is the profile **name string**
   (`data.name` / `data.from` / `data.who`) everywhere. Profile rename/delete breaks history
   joins; there is no stable agent id upstream either (profiles are name-keyed; sessions have
   stable `id` + `profile_name`). `tool.start/end` carry `call_id` (good pairing key; fixture
   events lack it). `message.delta` carries no message id (adapter-level dedup via `seenMsgIds`
   only).
3. **Emitted-but-not-persisted inventory:** every type in §1.4 — all ephemeral.
4. **Baseline loss:** the first poll per session never emits tool events (`baselinedSessions`,
   L591–597) → event-derived tool counts structurally under-count historical activity.
5. **`openToolCalls` never expires** (L584): a `tool.start` whose result never arrives stays
   open forever; a late-matching `tool_call_id` would emit a `tool.end` arbitrarily later.
   Minor leak + late-event risk; needs a TTL if events feed stats.
6. **Debug bypass:** `OL.debug.emitEvent` (`app.js` L1335) injects events straight into
   `applyEvent`, bypassing the bus — invisible to any future log/stats layer.
7. **Direct dispatch:** `applyEvent` mutates sim state inline (e.g. `message.delta` hand-rolls
   path/walkGoal setup outside `setBehavior` — §6 scope doc gap G1). Fine for rendering; a
   stats layer must treat events as read-only input, never as mutation triggers.

---

## 6. Recommended schema additions (implementable without further discovery)

Ordered by cost/benefit. R1–R4 need **no Hermes backend changes**; R6 is the only backend
field addition.

- **R1 — Envelope v2 (prerequisite).** Adopt the §6 scope doc schema
  (`docs/FUTURE-FEATURES-6-SCOPE.md` §2.1: `id, seq, ts, actor, type, payload, parent,
  origin`) via its own M1 dual-write migration step. Every stat below assumes it, because
  persistence + actor attribution are what make stats durable and per-agent.
- **R2 — `session_id` on adapter events.** Add `session_id` (from the poll context in
  `refreshMessages`/`deriveToolEvents`) to `tool.start`/`tool.end` payloads, and to any new
  event the adapter emits. One-line change per emit site; makes events joinable to sessions.
- **R3 — `usage.snapshot` event (Tokens used, cost, tool calls exact, messages, API calls).**
  New event type emitted by the roster/session poll (P2/P6 cadence), payload per profile:
  `{ name, sessions: [{ session_id, input_tokens, output_tokens, reasoning_tokens,
  cache_read_tokens, cache_write_tokens, tool_call_count, message_count, api_call_count,
  estimated_cost_usd, actual_cost_usd, started_at, last_activity_at }] }`. **All fields are
  already present in the `/api/sessions` list response (§2.2) — pure client-side read.**
  Stats layer sums sessions per profile; snapshot cadence bounds staleness to the poll
  interval. This single addition covers §7 rows 5 (exact), 6, 7, 8, 10.
- **R4 — Live task lifecycle events (Tasks Completed, Time spent working).** In
  `refreshTasksAsync` (P4), diff previous vs new board state per task id and emit
  `task.started` (`{id, who, startedAt: real.started_at×1000, run_started_at:
  current_run_started_at×1000}`) on todo→running transitions and `task.completed`
  (`{id, who, startedAt, completedAt: real.completed_at×1000}`) on →done transitions.
  ~20 lines in one function; makes the two §7 stats event-derivable and keeps the board poll
  as the reconciliation authority. (The `applyEvent` handlers for both types already exist,
  L1019/L1031 — they would finally have a live producer.)
- **R5 — In-world step counter (Steps Taken, reading (a)).** In `agents.js` `updateAgent`
  (L773), increment `agent.stats = agent.stats || { steps: 0 }` on each completed cell step
  in the path-follow branch (where `pathIndex` advances); optionally emit
  `agent.steps {name, steps}` at a milestone (e.g. every 50) or expose the record directly to
  the stats layer. Reading (b) (work steps) is free via R3 (`message_count`).
- **R6 — Age.** Backend: add `created_at` (profile dir birth or first-config write) to
  `ProfileInfo` (`hermes_cli/profiles.py`) and `_profile_to_dict`
  (`hermes_cli/web_routers/profiles.py` L84–103) — one field, one serializer line. Interim
  zero-backend proxy: per-profile oldest-session query
  (`/api/sessions?profile=X&order=created&limit=1`, §2.2) folded into R3's snapshot as
  `first_session_at`.
- **R7 — Stats accumulator + persistence.** Per-agent accumulator keyed by profile name, fed
  by R3 snapshots (authoritative totals) + R4 events (deltas between snapshots) + R5 records
  (in-world). Persist to localStorage `ol.agent-stats.v1` (consistent with the §6 sink
  proposal §2.2) so cards survive reload; on load, re-sync from R3 snapshots (upstream is the
  source of truth, localStorage is cache).
- **R8 — Write `docs/CONTRACT.md`.** The event schema's nominal home has never existed
  (§1.1). Fold the envelope spec + type catalog (§1.4 above) into it before or with R1, so
  the stats layer has a real contract to validate against (`validateEvent`, §6 doc §2.4).

**Non-recommendations (explicit):** do not build stats from fixture-replay `ts` values
(rebased, §4); do not count messages from feed entries or `message.delta` events in live mode
(agent chat produces neither as events, §1.4 P6/§3 row 8); do not add a SQLite sink
(§6 doc §2.2 already rejects it for the same-origin browser app).

---

## 7. Open questions

1. **Age semantics** — profile creation (R6 backend) vs first-recorded-session (R3 proxy)?
   The card should probably show the backend value once R6 lands; decide which to display
   meanwhile.
2. **"Steps Taken" reading** — in-world steps (R5) or work steps (R3 `message_count`)? The
   §7 wording ("video-game-like") suggests in-world, but both are cheap; the stat card could
   show both.
3. **Snapshot cadence** — R3 on the 15 s roster poll vs the 5 s session poll? 15 s is likely
   enough for stat cards; confirm with the §6 pacing design.
4. **`agent.context` (ctx %)** — needs an upstream discovery pass (gateway metrics/prompt-cache
   clock) before it can be scheduled; currently NOT-DERIVABLE live.
5. **Retry semantics for time-on-task** — sum `current_run_started_at` runs (what
   `fromHermesTask` prefers) or first-ever `started_at`? Recommend run-clock sums with a
   "retried ×N" badge.

---

*Audit method: static reading of `main` @ `12d8cd0` (lobby) + `/opt/hermes` working tree
(gateway/dashboard/kanban plugin); all line citations re-verified against the checked-out
tree on 2026-12-11. No runtime API calls were made (gateway auth wall); response shapes are
taken from the serving code paths (`hermes_cli/web_server.py` router mounts, L840–841).*