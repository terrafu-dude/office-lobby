# FUTURE-FEATURES §6 — Scope & decomposition proposal

Task: t_72f606be · Scoping doc for `docs/FUTURE-FEATURES.md` §6 (event timeline + per-agent
agenda simulation). Repo state audited: `main` @ `3d89cf3` (post T3.3 + §2 doc update).
All citations are file + symbol + line, verified against that tree. Format follows the
`docs/specs/persona-walkto.md` precedent: seam inventory, gaps, concrete design sketches,
decomposition, open questions. **No production code is changed by this task; no child tasks
are filed here.**

§6 asks for four sub-features, referred to below as:

- **(a) Headless event log + queue** — a first-class, ordered, causally-linked event log the
  whole app consumes; sim separated from render.
- **(b) Per-agent agenda + idle activities** — each agent schedules its own activities
  (work, coffee, lounge, nap) from an agenda instead of reactive random goal-picking.
- **(c) Timeline playback** — scrub/seek/speed over a recorded event stream.
- **(d) Real-time pacing** — agent-to-agent messages resolved as seek → prompt → deliver,
  delivered BEFORE the receiver's next scheduled event.

---

## 1. Current-state audit

### 1.1 Seam inventory (what already exists)

| # | Seam | File / symbol | Role today | §6 relevance |
|---|------|---------------|------------|--------------|
| S1 | Event envelope + bus | `dashboard/web/source.js` — `envelope(type, data, ts)` (L89), `makeBus(startMode)` (L98) | `{type, ts, data}` envelopes emitted to subscriber callbacks; bus replays `bridge.mode` on subscribe | Closest thing to an event stream today. **No id, no causality, no persistence, fire-and-forget.** Foundation (a) builds on this shape. |
| S2 | Simulated adapter + fixture replay | `source.js` — `SimulatedAdapter` (L145), `startEventReplay()` (L205), `REPLAY_GAP_MS = 1500` (L51), fixture `dashboard/web/fixtures/hermes-sample.json` | Replays a fixture `events[]` once, one event per 1.5 s, timestamps rebased to load time | The ONLY replay-like mechanism today: fixed pace, one-shot, no seek/speed, no recording of generated events. (c) generalizes this. |
| S3 | Hermes (live) adapter | `source.js` — `HermesAdapter` (L301), `refreshProfilesAsync`/`refreshTasksAsync`/session-feed pollers, `resolveTo(sess)`, `entriesFromMessages(sess)` | Polls `/api/profiles`, `/api/plugins/kanban/board`, sessions; emits `bridge.*` + feed envelopes; resolves agent-to-agent `to` via `parent_session_id` | Live event source. `resolveTo` is the existing receiver-resolution logic (d) reuses. |
| S4 | Event → scene dispatch | `dashboard/web/app.js` — `applyEvent(ev)` (L911), switch over `task.*`, `agent.state`, `agent.context`, `thinking.delta`, `tool.start/end`, `message.delta`; subscribed at L1055 | **Direct dispatch**: each event mutates agent records inline | The migration target for (a): becomes a pure projection of the log. See gap G1 for the worst offender. |
| S5 | AgentBehavior registry | `dashboard/web/agents.js` — `AgentBehavior` (L465: `idle`/`roam`/`seek`/`sit`/`think`), `BEHAVIOR_BY_STATE` (L590), `behaviorFor` (L598), `setBehavior(agent, name, ctx)` (L602), `updateAgent` (L610) | Explicit state registry; `setBehavior` is the single transition path (T2.1, `docs/AGENT-BEHAVIOR.md`) | (b) must NOT replace this. Agenda decides *what* happens next; `setBehavior` executes *how*. |
| S6 | Reactive goal picking | `agents.js` — `intentFor(agent)` (L382), `startWalk(agent)` (L423, honors `agent.pendingGoal` first), `arriveAtGoal` (L407), `DOOR_VISIT_CHANCE = 0.25` (L336), `ambientChat` (L664, `CHAT_LINES` L51) | Idle behavior = task desk → assigned seat → random door visit → lobby sofa, all `Math.random`-driven | Exactly what (b) replaces with an agenda. `pendingGoal` is already the pre-emption hook (b)/(d) reuse. |
| S7 | Bubbles / feed | `bubbles.js` `setBubble(agent, text, kind, seconds, live)` (L71); `roster.js` `pushMessage(m)` (L179, 60-entry ring) | Transient chat/think bubbles + message feed | Pure render consumers — already consumer-shaped, stay consumers under (a). |
| S8 | Pathfinding / separation | `pathfinding.js` — `findPath` (L76), `pathFor(agent, goal)` (L147), `Separation` (~L262), `navVersion` | Cell-based A* + steering | (d)'s "sender seeks out receiver" is `pathFor` + `adjacentCells`; unchanged by §6. |
| S9 | Contract tests | `tests/check.mjs` (sections 1–31, Node-vm harness) | Pins every shipped contract | Every §6 child task adds a section here (repo convention). |

### 1.2 Gap audit vs. the four §6 requirements

**(i) No first-class event queue/log.** The bus (S1) is ephemeral pub/sub: envelopes carry
`{type, ts, data}` with no id, no seq, no parent/causality id, no origin (sim vs. live vs.
replay), and no persistence. Worse, `applyEvent` (S4) is *direct dispatch*: e.g. the
`message.delta` case (app.js L1012–1050) hand-rolls path setup (`findPath`, `fromA.path`,
`walkGoal`, `state = 'walking'`, `intent`, `interactTarget`) **bypassing `setBehavior`
entirely** — the one place where event handling mutates sim state outside the behavior
registry. There is no queue between "event arrived" and "scene mutated", so nothing can be
replayed, reordered, or deferred.

**(ii) No per-agent scheduling.** `intentFor` (S6) picks goals reactively per idle tick with
`Math.random` (door visits at 25% chance, `stateTimer = 0.5 + Math.random()` resets in
app.js L948–980). No agent ever has a plan: no notion of "next activity at time T", no
coffee/lounge/nap as scheduled entries, no per-agent priorities. `ambientChat` (L664) is
pure noise generation, disabled in live mode.

**(iii) No replay.** `startEventReplay` (S2) is one-shot fixture playback at a fixed 1.5 s
gap. There is no recorder (nothing appends the events the sim itself generates), no seek, no
speed control, no scrub UI, and — because (i) is missing — no recorded stream to scrub.
Playback today also *re-executes* side effects (walks, bubbles) rather than reconstructing
state from a log, so it is not deterministic by construction.

**(iv) Behaviors not agenda/profile-driven.** The `AgentBehavior` registry (S5) is global and
hardcoded: every agent runs the same five behaviors with the same `intentFor` policy. There
is no per-agent profile/config anywhere (no `agents/*.json`, no profile field consumed by
sim logic — `agentsFromProfiles` in source.js maps only name/color/skin/sysop). Role comes
from a name→palette heuristic (`roleKey`, agents.js L39). So "different agents, different
configurable behaviours" has no substrate today.

**Files that would change (summary):** new `dashboard/web/events.js` (log + queue, (a));
`source.js` (adapters emit into the log; bus becomes a projection); `app.js` (`applyEvent`
becomes a consumer; `message.delta` direct-dispatch migrates to agenda enqueue + pacing);
`agents.js` (`intentFor`/`startWalk` consult agenda; agenda-driven idle entries);
`ui.js` (timeline scrub bar, (c)); new profile config files + loader ((iv)/(b));
`tests/check.mjs` (new contract sections).

---

## 2. Proposed headless event log + queue — design sketch for (a)

### 2.1 Event schema

One canonical record, appended by every producer (adapters, scheduler, pacing layer):

```js
{
  id:     "e1042",          // monotonic per-run string id, assigned by the log (never by producers)
  seq:    1042,             // numeric mirror for scrub math / binary search by time
  ts:     1796910400123,    // epoch ms of *occurrence* (replay: the recorded ts, not Date.now())
  actor:  "Ada",            // agent name | "system" | "user" | adapter id
  type:   "message.send",   // dotted enum, see taxonomy below
  payload: { … },           // type-specific, schema-validated (see 2.4)
  parent: "e1039" | null,   // causality: the event that caused this one (reply, task→walk, …)
  origin: "live" | "sim" | "replay"  // provenance; replay never re-appends (see §6 below)
}
```

Type taxonomy (superset of today's envelope types, so migration is additive):

- `bridge.*` — mode/roster/status (unchanged, S1/S3)
- `task.created|started|completed|assigned` — unchanged payloads
- `agent.state`, `agent.context`, `thinking.delta` — unchanged
- `tool.start`, `tool.end` — unchanged
- `message.send` (new: intent to communicate, payload `{from, to, text}`) and
  `message.deliver` (new: receiver has it, payload `{from, to, text, sendId}`) — split of
  today's single `message.delta`, which is what makes (d) expressible
- `agenda.scheduled`, `agenda.started`, `agenda.finished`, `agenda.dropped` (new, (b))
- `message.dropped` (new, (d) TTL expiry)

### 2.2 Where it lives

- **In-memory ring buffer** — `EventLog` holds the last N events (default N = 4096 ≈ a full
  working day at observed feed rates) in a `seq`-ordered array + `byId` map. This is the
  live source of truth; everything reads through it.
- **Append-only JSONL snapshot** — optional persistence: `EventLog.drain()` hands serialized
  lines to an injected sink. Default sink in the dashboard = `localStorage` key
  `ol.eventlog.<runId>` (capped, trimmed); a `/api/events` POST sink is a later add-on.
  **SQLite is rejected for now**: the dashboard is a same-origin browser app with no
  server-side write path today, and JSONL keeps the log inspectable/diffable and portable
  to a file sink later without schema change. (Open question Q2 — confirm with user.)
- **The bus survives as a projection.** `makeBus` stays; `EventLog.append` emits the same
  `{type, ts, data}` envelope to existing subscribers *plus* records the full event. Old
  consumers keep working untouched during migration.

### 2.3 Renderer becomes a pure consumer

`app.js applyEvent` (L911) already *is* a consumer in shape — the change is that it may only
read from the log and may only mutate state through the contracts below:

1. `applyEvent` keeps its switch, but its input is guaranteed to be a logged event (id
   present); it gains no new authority.
2. The `message.delta` direct-dispatch block (L1012–1050) is deleted; `message.deliver`
   handling moves into the agenda/pacing layer (§5), which enqueues a `talk` goal through
   `agent.pendingGoal` + `setBehavior` — the same path `startWalk` already honors (S6).
3. Render-only modules (`bubbles.js`, `roster.js pushMessage`, `ui.js`) stay consumers of
   projected envelopes; they never append.

### 2.4 Validation & migration path

- **Schema check:** a small `validateEvent(ev)` in `events.js` (type in taxonomy, ts finite
  number, actor string, payload object). Invalid events are dropped + `console.error`, never
  thrown — same defensive posture as the bus's per-listener try/catch (source.js L105–108).
- **Migration, three steps, each shippable alone:**
  - **M1 (dual-write):** `source.js` adapters route every `bus.emit` through
    `EventLog.append` (which re-emits to the bus). `applyEvent` unchanged. Zero behavior
    change; log starts accumulating. Pin with a check.mjs section: "every envelope an
    adapter emits has a log id".
  - **M2 (consumer flip):** `applyEvent` reads only from the log; direct-dispatch message
    block removed; `message.send`/`message.deliver` split introduced with the pacing layer
    still a pass-through (deliver immediately). This is the risky step — it touches the
    message flow, so it lands together with (d)'s minimal version or immediately before it.
  - **M3 (queue front):** producers (scheduler, pacing, UI commands) enqueue into
    `EventQueue` instead of emitting directly; the queue is the only writer. From here the
    sim is headless-in-principle: feed it a log and it reproduces the scene.

---

## 3. Per-agent agenda model — design sketch for (b)

### 3.1 Representation: ordered queue, not behavior tree

An **ordered priority queue of agenda entries** per agent. Behavior trees are rejected:
the existing `AgentBehavior` registry already *is* the execution layer, and a tree would
duplicate its dispatch. The agenda only answers "what should this agent do next, and when".

```js
// agenda entry
{
  id: "a77", kind: "work" | "seat" | "rest" | "talk" | "door" | "tool" | "idle-break",
  target: { itemId?: "desk-3", cell?: {cx, cz}, agent?: "Bo" },  // resolves via existing goal shapes
  label: "writing DEVLOG notes",
  dueAt: 1796910500000 | null,     // wall/sim ms; null = "as soon as reached"
  priority: 0,                     // higher preempts lower at decision time
  source: "profile" | "external" | "task",
  parentId: "e1042" | null         // causality back to the event that created it
}
```

Entry kinds map 1:1 onto the goal kinds `arriveAtGoal`/`seek.enter` already branch on
(`seat`/`rest`/`talk`/`tool`/`door`/`work`) — **no new behavior states are introduced**;
`BEHAVIOR_BY_STATE` and `setBehavior` are untouched.

### 3.2 Idle activities as first-class entries

When an agent's agenda is empty (or its head is past `dueAt` and unfinished), the scheduler
pulls from the agent's **idle pool** (from the profile, §4) and appends an entry:

- `{kind: "rest", target: {itemId: "coffee-machine"}, label: "grabbing a coffee"}` — needs a
  kitchen/coffee object in the catalog (catalog addition, not code).
- `{kind: "rest", target: {itemId: "lobby"}, label: "lounging"}` — reuses the existing
  lobby-sofa path (`arriveAtGoal` L407 → `snapLoungeSofa`).
- `{kind: "rest", target: {…sofa/bed}, label: "taking a nap"}` — longer duration variant.

These are ordinary agenda entries: logged (`agenda.scheduled`/`started`/`finished`),
scrubbable, and replaceable by external preemption. `intentFor` (L382) degrades to a
fallback: agenda head first; if the agenda is empty *and* the profile has no idle pool
(back-compat, §4.3), today's random policy runs unchanged.

### 3.3 Interaction with behaviors / setBehavior

- The **scheduler** (one per agent, ticked inside `updateAgent` or the app loop) is the only
  new writer of `agent.pendingGoal`. `startWalk` (L423) already prefers `pendingGoal` over
  `intentFor` — that hook is the entire integration surface.
- External events (task assigned, `message.deliver`) enqueue entries with `priority` above
  idle-break entries; `work`/`seat` entries from task assignment keep today's semantics.
- `setBehavior` remains the only state transition; the agenda never touches `agent.state`.
  Contention with in-flight work is handled by the pacing rules in §5, not by the agenda.

---

## 4. Configurable behaviours — design sketch for (iv)/(b)

### 4.1 Profile format (JSON, per agent)

`dashboard/web/agents/<name>.json` (loaded async like the fixture, non-blocking per the
source.js I/O convention):

```json
{
  "name": "Ada",
  "profileVersion": 1,
  "pace": { "walkMul": 1.0, "holdMul": 1.0 },
  "idle": [
    { "kind": "rest", "target": { "itemId": "coffee-machine" }, "label": "grabbing a coffee",
      "weight": 3, "durationMs": [20000, 40000] },
    { "kind": "rest", "target": { "itemId": "lobby" }, "label": "lounging",
      "weight": 2, "durationMs": [30000, 90000] },
    { "kind": "rest", "target": { "itemId": "lobby" }, "label": "taking a nap",
      "weight": 1, "durationMs": [120000, 240000] }
  ],
  "work": { "preferItemId": "desk-3", "taskBubble": true },
  "messagePolicy": { "preemptWork": false, "ttlMs": 60000 }
}
```

JSON over YAML: zero new dependencies (the repo is dependency-light, ES5-style IIFE modules,
`node --check`-verified), and fixtures are already JSON.

### 4.2 Validation

- `validateProfile(p)` in the loader: known keys, `kind` in the agenda taxonomy, weights
  numeric ≥ 0, durations sorted; invalid → drop the file, log, fall back to defaults (same
  honest-degradation posture as the fixture fallback in source.js).
- `tests/check.mjs` gains a section: every shipped profile validates; an invalid fixture
  profile degrades to defaults without throwing.

### 4.3 Defaults & back-compat

- **No profile file → today's behavior, byte-for-byte.** The default profile is
  `{idle: [], work: {}, messagePolicy: {preemptWork: false, ttlMs: 60000}}`, which routes
  through the legacy `intentFor` random policy. Existing agents (fixture five, live Hermes
  profiles) are unaffected until someone ships a profile file for them.
- Live Hermes profiles can later carry an `officeProfile` field from `/api/profiles`
  (additive; `agentsFromProfiles` ignores unknown fields today).

---

## 5. Real-time pacing semantics — design sketch for (d)

### 5.1 The seek → prompt → deliver rule (precise)

For a message from agent **S** to agent **R** (log event `message.send`, payload
`{from: S, to: R, text}`):

1. **Resolve.** Pacing layer resolves R's current cell (R may be moving; re-resolve at
   delivery time, not enqueue time). Receiver resolution reuses `resolveTo` logic (S3) for
   live messages; `to: "you"` (user persona) is out of §6 scope — it routes to the existing
   feed only (interacts with §5 persona feature; open question Q5).
2. **Seek.** Enqueue `agenda` entry `{kind: "talk", target: {agent: R}, priority: P_msg}`
   for S. S walks via the existing `pendingGoal` → `pathFor` → `adjacentCells(R)` path —
   this is exactly the block being deleted from app.js L1030–1048, re-homed.
3. **Prompt.** On arrival adjacent to R, `seek.enter` talk branch fires (existing, L540–548:
   bubble + hold timer). The hold expiry emits `message.deliver` with `parent: <send id>`.
4. **Deliver BEFORE R's next scheduled event.** `message.deliver` is inserted at the head of
   R's agenda processing for the current decision tick: R handles the deliver (bubble +
   optional ack) *before* the scheduler pops R's next agenda head. If R's head is an
   in-flight `work`/`tool` entry, the deliver waits per 5.2.

### 5.2 Contention, deferral, dropping

- **R busy (mid-tool / mid-work / walking to a door):** the deliver is **deferred**, not
  dropped, while R holds an object claim (`toolInst`, Objects D guard) or is mid-`work`
  seek. Deferred delivers queue per-receiver (FIFO by `send` id). Delivery resumes at the
  next behavior boundary (`setBehavior` back to `idle`/`roam`) — the natural tick point.
- **Preemption option:** `messagePolicy.preemptWork: true` in a profile lets a deliver
  interrupt `work` (not `tool` claims — object claims stay first-wins per T2.5 contract).
  Default false; this is the per-agent configurability §6 asks for.
- **Dropping:** a `message.send` whose deliver is still pending after `ttlMs` (default
  60 s) is dropped: log `message.dropped` (parent = send id), sender returns to agenda.
  No silent losses — every drop is an event, so (c) playback shows it.
- **Both busy / unreachable R** (despawned, roster change): send is dropped at next roster
  sync with `message.dropped{reason: "receiver-gone"}`.

### 5.3 Determinism / replayability

- All pacing decisions are functions of `(log prefix, agent records, profile)` — no
  `Date.now()` inside decisions (ts comes from the event), no unseeded `Math.random` in the
  pacing path (idle-pool picks use a per-agent seeded RNG derived from `runId + agent name`,
  so replay reproduces choices; the legacy random policy keeps its RNG for back-compat but
  is itself excluded from replayed runs — see §6).
- Because deliver-before-next-event is an agenda-head rule, a replayed log reproduces the
  same interleavings by construction: the queue is deterministic given the same append
  order, and append order is recorded.

---

## 6. Timeline playback — design sketch for (c)

### 6.1 Replay the log, don't re-execute the sim

Playback is a **read-only reconstruction from the recorded log**, not a re-run:

- `EventLog` supports `snapshotAt(t)` — the event prefix with `seq.ts <= t` (binary search on
  `seq`; ring buffer means scrubbing beyond the retained window is unavailable, honest
  empty-state per repo convention).
- The scene applies the prefix through the *same* `applyEvent` consumer path as live mode
  (pure consumer per §2.3), plus a **state-snapshot fast path**: because agents' positions
  are derivable from `agenda.started/finished` + walk events, playback can jump by applying
  only the latest event per (agent, kind) instead of every frame — an optimization, not a
  requirement.
- During replay the scheduler, pacing layer, and adapters are **paused** (no new appends,
  `origin: "replay"` events are not re-recorded). Live-follow and replay-scrub are
  mutually exclusive modes, flagged in the UI (same pattern as `bridge.mode`).

### 6.2 Controls

- Scrub bar in `ui.js` (bottom rail, next to the messages/kanban toggles): drag = seek,
  play/pause, speed ∈ {0.5×, 1×, 2×, 8×} mapped to a ts-delta multiplier over the recorded
  stream (generalizes `REPLAY_GAP_MS`'s fixed 1.5 s — the fixture replay in S2 becomes the
  1× default and can be deleted in favor of the generic mechanism).
- Seeking backwards rebuilds agent state from the snapshot path; bubbles/feed are
  time-windowed projections (show events with `ts` in `[t - window, t]`).

### 6.3 Determinism requirements that follow

1. Every state-changing fact must be an event (this is why (a) is the prerequisite): any
   `Math.random` mutation not backed by a logged decision breaks replay fidelity. The
   seeded-RNG rule (§5.3) and "agenda decisions are logged" satisfy this.
2. `ts` must be event-carried, never `Date.now()` at consumption (M1 already forces this —
   `startEventReplay` today rebases at emission, L205–215).
3. Replay must not mutate the log (append guard on `origin === "replay"`).

---

## 7. Decomposition proposal

### (a) Headless event log + queue — **size M** · deps: none

New `dashboard/web/events.js`: `EventLog` (ring + `append`/`snapshotAt`/`drain`),
`validateEvent`, envelope projection to the existing bus; `source.js` adapters dual-write
through it (M1); `applyEvent` reads log-only (M2 minus the message-block migration);
JSONL/localStorage sink; check.mjs section pinning "every emitted envelope is logged, ids
monotonic, invalid events dropped not thrown". Touches: `events.js` (new), `source.js`,
`app.js` (consumer flip only), `tests/check.mjs`. The message.delta direct-dispatch block
stays until (d) — (a) alone must not change visible behavior.

### (b) Per-agent agenda + idle activities — **size L** · deps: (a)

`Agenda` module (per-agent priority queue, §3), scheduler tick in the app loop,
`pendingGoal` as the single integration surface, idle pools as first-class entries, profile
loader + `validateProfile` + defaults (§4), catalog additions for coffee/kitchen objects if
not already present, `agenda.*` event types, legacy `intentFor` retained as no-profile
fallback, check.mjs sections (agenda ordering, preemption, back-compat: no profile ⇒
unchanged behavior). Touches: `agenda.js` (new), `agents.js`, `app.js`, profile files (new),
`tests/check.mjs`, possibly catalog data.

### (c) Timeline playback — **size M** · deps: (a) hard; (b) soft (richer stream, not required)

`snapshotAt` + scrub/seek/speed UI in `ui.js`, replay mode flag pausing scheduler/pacing/
adapters, time-windowed bubble/feed projections, fixture replay (`startEventReplay`)
replaced by the generic mechanism, check.mjs section (seek determinism: same prefix ⇒ same
scene state hash). Touches: `events.js`, `ui.js`, `app.js`, `source.js` (fixture path),
`tests/check.mjs`.

### (d) Real-time pacing — **size M** · deps: (a) hard; (b) hard (needs "receiver's next
scheduled event" to define deliver-before-next-event)

`message.send`/`message.deliver` split, pacing layer implementing §5 (seek via existing
talk goal, prompt at arrival, deliver at behavior boundary, defer queue, TTL drops,
`preemptWork` profile flag), deletion of the app.js L1012–1050 direct-dispatch block,
check.mjs sections (deliver-before-next-event ordering, TTL drop logged, no dispatch outside
`setBehavior`). Touches: `source.js` (event split), `app.js`, `agents.js` (talk hold emits
deliver), `agenda.js`, `tests/check.mjs`.

### Dependency graph

```
(a) ──► (b) ──► (d)
 │────────►(c)      (c also benefits from (b)'s agenda.* events, but does not need them)
 └────────────────► (d) needs both (a) and (b)
```

### Recommended sequencing: **(a) → (b) → (d) → (c)**

Rationale: (a) is the keystone — every other part reads or writes the log, it is the only
part with zero visible-behavior risk, and it de-risks the rest. (b) next because it is the
largest and because the office visibly *comes alive* with it (idle activities are the
user-facing payoff of §6's "grab a coffee" line) and because (d) is undefinable without an
agenda ("before the receiver's **next scheduled event**" is agenda vocabulary). (d) third:
it is the smallest of the remaining two once (b) exists, and it retires the last
`setBehavior`-bypassing dispatch block — a contract win on its own. (c) last: it is the
flashiest but the least urgent, and it is strictly more valuable on a log that already
contains agenda + pacing events; building it on (a)-only would mean rebuilding the scrub
experience twice. **Alternative if the user wants an early demo:** (a) → (c) → (b) → (d) —
ship scrubbing over the existing fixture/live stream first, accept that the timeline is thin
until agendas exist. Either order keeps (a) first and (c) able to land independently of (d).

---

## 8. Open questions for the user (decisions needed before child tasks are filed)

**Decided in this doc (not open):** JSON over YAML for profiles (§4.1); ring buffer +
JSONL/localStorage over SQLite (§2.2); ordered queue over behavior tree (§3.1); replay-the-
log over re-execute-the-sim (§6.1); agenda never replaces `setBehavior` (§3.3); back-compat
via no-profile ⇒ legacy behavior (§4.3); recommended sequencing (a)→(b)→(d)→(c) (§7).

1. **Start with (a)?** Confirm the keystone-first order, or prefer the demo-first alternative
   (a)→(c)→(b)→(d).
2. **Target scale:** how many agents and how long a session must the log survive? The 4096-
   event ring assumes ~5–10 agents and hour-scale sessions; bigger numbers push toward the
   `/api/events` file sink or SQLite.
3. **Persistence requirements:** is in-page (localStorage) replay-across-reloads enough, or
   must sessions be replayable after a dashboard restart (needs a server-side sink — which
   implies backend work outside this repo's dashboard)?
4. **Which agents get configurable behaviours first:** the five fixture agents (Ada/Bo/Cy/
   Dev/Sam — fully controllable, best for pinning contracts), or live Hermes profiles (real
   value, but profile files live outside the repo and roster churn is a factor)?
5. **User persona as message receiver:** §6's deliver-before-next-event rule vs. §5's
   persona feature (`docs/specs/persona-walkto.md`, task t_9bc5b720) both touch "bots seek
   the user". Should `to: "you"` messages get seek/prompt/deliver treatment toward the
   persona, or stay feed-only until §5 lands?
6. **Preemption default:** should `messagePolicy.preemptWork` default to false (messages
   wait for work boundaries — proposed) or true (agents drop what they're doing to chat)?
   This changes the office's visible personality.
7. **Nap/lounge object needs:** are coffee-machine/kitchen assets in the catalog already, or
   does (b) carry a catalog-art sub-task? (Checked: catalog has lobby sofa; coffee object
   status to be confirmed during (b) spec refinement.)