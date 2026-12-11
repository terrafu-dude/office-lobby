# Office-Lobby — Future Features (direction, NOT current scope)

These concepts are captured so the refactor (`docs/REFACTOR-PLAN.md`) stays forward-compatible.
They are **not** part of the current effort — documented for later phases.

## 1. Built-in voxel editor
An in-app editor to **configure existing object types or create new ones**, and link them to
specific tool calls or game-simulated actions. Objects should support **many states**, some of
which **cycle a few voxel frames** (animated). Examples:
- Computer: `off` / `on` / `in use`.
- Microwave: `off` / `open` / `open (item in)` / `closed` / `closed (item in, rotating)`.
The editor should be intuitive and operate on **object types** (not one-off instances).

*Refactor implication:* object recipes need a first-class **named-state machine + frame-cycle
animation** concept, and the catalog must anticipate **user-created** object types (not a fixed
hardcoded list). The `ObjectInteraction` contract should expose states as data.

## 2. Tool → world-state rules

**Status: BLOCKED / HELD — not abandoned.** Do not start implementation. Feature #2 has a **hard
dependency on #1a: the states-as-data object state-machine model** (named states + transitions
carried as data on object recipes). A rule assigns a tool to a *state*; until states exist as data
there is nothing for the rule engine to drive. This section stays on the roadmap — held, not
cancelled — and the design is deliberately shaped to reuse the extension point below.

Rules that **assign tools to desired game-world states** (e.g. "when tool X runs, object Y enters
state Z"). A small rule engine layered on the existing tool→object bindings.

**Extension point being reused:** the **binding/claim contract (T2.5)** — the `ObjectInteraction`
first-wins claim contract, landed in commit `8267f2f` (see `docs/OBJECTS.md`). Claims already carry
the tool that produced them. #2 extends that seam from "route to object" to "route to object
**and drive a state**," with rules stored as configurable data. No new routing path: every rule
evaluation rides the existing claim/release gate.

**Unblock criteria — all three must be true before #2 implementation starts:**
- [ ] (a) **#1a merged with states-as-data** — the object state-machine model is on `main`.
- [ ] (b) **State model exposes the operations the rule engine needs** — read an object's current
      state, request a transition, and observe completion/rejection.
- [ ] (c) **Rule table schema accepted** — the rule shape (trigger tool → target object type +
      target state, plus guards) is reviewed and frozen as data.

**Acceptance criteria for #2 itself (checkable by a reviewer with no prior context):**
- [ ] Rules are stored as **configurable data** — adding a rule requires **no code change** (no new
      branch, no recompile; data-only edit).
- [ ] An **evaluation hook is invoked on tool execution** — the tool start/end path consults the
      rule table; no rule lives only in a one-off call site.
- [ ] **Invalid/unreachable transitions degrade to a logged no-op** — a rule targeting a state the
      object cannot reach is logged and skipped; the tool call itself still succeeds.
- [ ] **At least one end-to-end example rule is demonstrated** — a configured rule drives a real
      tool→state transition in the running lobby, observable without reading the code.

**Design doc:** `docs/STATES-AS-DATA.md` — *placeholder, pending; to be produced by the sibling
spec task for #1a. Check this file for the linked design before starting #2.*

## 3. User persona + direct control
The **real user** gets an in-world persona and can tell agents to **walk to specific places**.
Agents must **not stand on each other** and should **use pathfinding to seek objects**.

*Refactor implication:* a `persona` entity that behaves like an agent; the `Separation` steering
system and A* pathfinding already cover "don't overlap" + "seek objects" — persona reuses them.

## 4. Agent designer (avatar editing)
Edit an agent's **look**: accessories, hair color/style, body proportions. On first start,
existing profiles get looks from **predefined setups**; the designer lets the user customize.

*Refactor implication:* the current cast is monolithic GLB models. The avatar/appearance layer
should be **modular (composable parts)** so part-based avatars (hair/accessories/proportions) can
slot in later without rewriting the crew system. Keep appearance behind an `AvatarBuilder` seam.

## 5. Bots seek the user persona to talk

**Status: BLOCKED / HELD — deferred until #3 lands.** Do not start implementation. #5 has a
**hard dependency on #3: the user persona must exist as a targetable entity** (an agent record
bots can path to, anchor to, and claim). The design is complete and audited (verdict GO); the
entry stays in triage until #3 defines the persona's entity shape. Scope remains **small**:
feature-level glue only, no new subsystems. (The spec allows developing the module against a
stub persona, but triage holds the whole feature until #3 lands.)

When bots need to talk with the real user, they **seek the user's persona in-game** to converse
(rather than only showing a floating bubble).

**Confirmed seam:** the **BubbleAnchor / T2.3 entity-referenceable bubble target** —
`BubbleAnchor.bind(target, offsetY)` accepts any object and `worldPos` resolves through
`anchor.target` live each frame (pinned by `tests/check.mjs` §26, "label seam for future
personas"). Every bubble today is anchored to its own agent; the seam is already generic.

**Confirmed reuse (audit verdict: GO — zero new subsystem plumbing):**
- `AgentBehavior` + the existing walk-to-target precedent — the `message.delta` bot-walks-to-agent
  flow in `app.js` is already the walk-to-target → prompt → deliver shape, working in production.
- `OL.pathfinding` (`pathFor` / `findPathToTarget`) for the stand-off approach.
- `Separation.apply()` — **no changes needed**: the 1.0 u stand-off is > `MIN_SEP` 0.8 u, so two
  bots converging on one persona stay ≥ 0.8 u apart with no clipping or stall.
- `OL.bubbles.setBubble` for the prompt; the reply rides the real `source.talk` → `POST /api/chat`
  loop via the existing `#talk-input` affordance (zero new DOM).

**Unblock criteria — all must be true about #3 before #5 implementation starts** (spec §10, B1–B6):
- [ ] (a) **#3 merged: persona exists as an agent record** with the `def.persona` flag —
      `resolvePersona()` flips from null to real.
- [ ] (b) **Persona has live cell bookkeeping** (`cx/cz` + mesh) for stand-off resolution and
      pathfinding.
- [ ] (c) **Persona is in the `agents` array** ⇒ Separation set, anchor pass, bubble layout,
      roster-sync membership.
- [ ] (d) **Roster-sync despawn guard** (persona-walkto G4) — without it, the first roster
      `CHANGED` event despawns the persona mid-conversation.
- [ ] (e) **Despawn semantics** release the #5 talk-claim in the `despawnAgent` hook.
- [ ] (f) **Persona identity source settled** (name / "You", persona-walkto open question Q1).

**Open risks (ranked, from the audit):**
1. **Persona entity shape undecided** — everything downstream keys off it. An agent-shaped persona
   gets spawn/label/Separation/cell-claims for free; a bare `THREE.Object3D` needs cell
   bookkeeping and sits outside Separation. Decision needed from #3 (see unblock criteria).
2. **Moving target → stale goal** — roam repaths only on layout/block changes; a "repath when the
   target cell changed" trigger is feature-level glue #5 must add.
3. **Target despawn/unreachable mid-seek** — no "target gone → cancel talk" policy yet; a bubble
   anchored to a despawned entity keeps rendering at the last position until TTL expiry.
4. **Multiple bots seeking one persona** — no talk-target exclusivity today; Separation degrades
   it acceptably, but "one speaker at a time" is a small new behavior (`persona._talkClaim`,
   T2.5 claim shape).
5. **Cross-entity anchor fade semantics** — the owner agent's `_labelDist` drives fade/declutter
   while the anchor point is the target's; sidestepped by emitting on the persona's own record.
6. **Conversation pacing** — multi-turn dialogue needs a per-message re-trigger (the
   `message.delta` re-fire pattern already does this); bubble caps bound spam from a chatty user.
7. **Perf** — no concern: A* on a 16×12 grid is negligible at roster scale.

**New plumbing required:** none at the subsystem level. Only feature-level glue: a goal-cancel /
retarget policy when the persona moves or despawns (risks 2–3), and optionally a talk-target
claim if one-speaker-at-a-time is wanted (risk 4).

**Design spec:** `docs/design/future-features-5-seek-persona.md` — trigger gate table, state
machine S0–S7, persona targeting + fallback matrix, stand-off movement, prompt UX, 13 failure
modes, file-by-file plan, check.mjs §32 test plan. **Audit findings:**
`docs/design/future-features-5-audit.md` — BubbleAnchor + behavior-stack audit, verdict GO.

*Refactor implication:* chat/bubble behavior should be able to **target any entity** (including the
persona) and drive a "walk-to-target → prompt → deliver" behavior, not just render a label — the
audit confirmed this seam (T2.3) is already in place and test-pinned.

## 6. Event timeline + per-agent agenda simulation
- **Timeline playback:** replay recorded events if the user wants.
- **Real-time pacing:** when events arrive fast, display them in the sim **as fast as they can
  happen** — e.g. for an agent-to-agent message, the sender **seeks out** the receiver, prompts,
  and tells them **before** advancing to that agent's next event.
- **Per-agent agenda:** each agent-actor has its own agenda; with nothing to do it might **grab a
  coffee, sit in the lounge, or take a nap**.
- **Configurable behaviours:** different agents can have different, configurable behaviours.

*Refactor implication:* **separate the simulation/event model from rendering** so events can be
queued, scheduled per-agent, and **replayed** (headless event log + renderer consumes it).
`AgentBehavior` must be **configurable per agent** (behavior profiles + idle activities) and
**agenda-driven** (an event queue), not hardcoded branches.

## 7. RPG-style agent stat cards
A video-game-like **stat page/card per agent**: Age, Time spent working, Tasks Completed,
Steps Taken, Tool Calls, Tokens used, and more.

*Refactor implication:* add a **stats/telemetry layer** that hooks the event model (steps, tool
calls, tokens, time-on-task are all derivable from events). Capture these in the event schema now
so stat cards + achievements can be built on top later without re-instrumenting.

## 8. "Office manager" + achievements

**Status: DEFERRED — BLOCKED on #7; last in the chain.** Do not start implementation. #8 is the
**last item in the feature chain**: event log (#6) → stats/telemetry layer (#7) → achievements
(#8). The design stub below is specified so #8 can be picked up immediately once #7 lands.
Scope stays **feature-level glue only** — no new subsystems; achievements are pure consumers of
the stats layer.

A tool/process ("office manager") that **recognizes bots and awards achievements** shown on their
stat pages — e.g. taking the day's scope of work into account: the sales agent who closed the most
deals gets **"Silver Spoon"** for most phone calls that led to a sale.

### 8.1 Award rule contract

One declarative rule shape, stored as **data** (same posture as §2's rule table: adding an
achievement is a data edit, no code change):

```js
{
  id: "silver-spoon",              // stable rule id; awards reference it
  name: "Silver Spoon",
  tier: "silver",                  // bronze | silver | gold — cosmetic only
  scope: "day",                    // "day" | "all-time" | "run"
  metric: {                        // read ONLY from the stats layer (#7), never raw events
    stat: "calls.converted",       // stat key exposed by the stats layer
    role: "sales",                 // optional: restrict candidates to a role/profile
    window: "day"                  // aggregation window for the metric
  },
  predicate: { kind: "argmax", ties: "share" },   // rank | threshold | argmax
  threshold: null,                 // kind:"threshold" only — e.g. { stat: "calls.made", gte: 20 }
  payload: {                       // what the award carries onto the stat page
    badge: "🥈", label: "Most phone calls that led to a sale (today)",
    statLink: "calls.converted"    // deep-link to the triggering stat on the stat page
  }
}
```

**Evaluation.** On window close (end of day for `scope: "day"`; incremental for `all-time`), the
office manager: resolves candidates (agents with `metric.role`, if set) → reads each candidate's
stat value through the aggregation API → applies the predicate → appends the award to each
winner's award record. Rules never scan the event log.

**Worked example — Silver Spoon (the ticket case):** over a given day's scope, the sales agent
with the most phone calls that led to a sale earns "Silver Spoon". That is the rule above
instantiated: `metric.stat = "calls.converted"` — a stats-layer aggregate derived from event-log
`call.made` events whose outcome links to a closed deal (§8.5(b)) — scoped to `role: "sales"`,
`window: "day"`; `predicate: argmax` with `ties: "share"` (a tie shares the badge). The rule
reads `Stats.aggregate("calls.converted", { role: "sales", window: "day" })` and nothing else.

### 8.2 Stats-layer access + missing-data semantics

- Rules read **only** through the stats layer's aggregation API (#7). No rule touches `EventLog`
  directly — the layer is the single seam, so stat semantics (window boundaries, role mapping,
  dedup) are defined once.
- **Metric unavailable** (unknown stat key, never produced) → rule **skipped + logged**; no award,
  no error.
- **Window incomplete** (day not closed, or log coverage starts mid-window) → **no award**.
  Explicitly: **no zero-value awards** — an agent with 0 recorded calls must not earn "Silver
  Spoon" by default; `argmax` requires the window closed and at least one candidate with metric
  value > 0. Partial-window awards are forbidden by design.

### 8.3 Starter achievement catalog

Seeded catalog (8 candidates); each lists its stat dependency and scope:

- **Silver Spoon** (silver · day) — most phone calls that led to a sale (argmax among sales
  agents). Stat: `calls.converted`.
- **Closer of the Month** (gold · all-time, month bucket) — most deals closed in the calendar
  month. Stat: `deals.closed`.
- **Heavy Dialer** (bronze · day) — ≥ 20 phone calls in a day (threshold). Stat: `calls.made`.
- **Streak Runner** (silver · day-streak) — 3 consecutive days with ≥ 1 deal closed. Stat:
  `deals.closed` (streak over daily buckets).
- **Tool Marathon** (bronze · day) — ≥ 100 tool calls in a day. Stat: `tools.calls` (§7 already
  derives tool calls from events).
- **Night Owl** (bronze · day) — most tokens used outside 09:00–17:00. Stat: `tokens.used`
  bucketed by hour (§7 token stats).
- **Step Counter** (silver · day) — most steps walked in a day. Stat: `steps.taken` (§7).
- **All-Around Agent** (gold · all-time) — top-3 composite rank across ≥ 4 stat categories.
  Stat: composite rank — cut first if #7's API cannot rank composites.

### 8.4 Display surface (bot stat page)

Achievements render on the #7 per-bot stat page as a **badge list**: badge icon + name + award
date per award; the badge deep-links to the triggering stat (`payload.statLink`) on the same page.
Minimal data shape the stat page needs per award:

```js
{ ruleId: "silver-spoon", name: "Silver Spoon", tier: "silver", badge: "🥈",
  awardedAt: 1796940000000,        // window-close ts, not evaluation ts
  scope: "day", statLink: "calls.converted" }
```

Awards are **append-only** per agent (history, never overwritten): the office manager writes them,
the stat page only reads. No new DOM subsystem — the badge list rides the stat page's existing
card markup (#7 defines the page shell).

### 8.5 Required from #7 — unblock checklist

Implementation starts only when all of these exist on `main`:

- [ ] (a) **Event log schema frozen** — §2.1 record shape from `FUTURE-FEATURES-6-SCOPE.md`
      (`{id, seq, ts, actor, type, payload, parent, origin}`) on `main`.
- [ ] (b) **Call/deal linkage captured now** — the event taxonomy grows `call.made`
      (payload `{agent, to, dealId|null}`) plus `deal.closed` (payload `{agent, dealId,
      callIds[]}`), **or** an outcome field on `task.*` (`payload.outcome: "sale"` etc.) linked
      back to the originating call id. Without call→deal linkage, `calls.converted` cannot be
      derived later without re-instrumenting — this is the one field #7 must not ship without.
- [ ] (c) **Aggregation query API** — `Stats.aggregate(statKey, { role?, window })` over
      event-derived stats, with defined window boundaries (day = local calendar day) and a
      "window closed / coverage complete" signal the office manager can poll (§8.2).
- [ ] (d) **Per-bot stat page** (#7's card) with a badge-list slot matching §8.4's shape.
- [ ] (e) **Role/profile metadata** per agent (who counts as "sales") from the existing crew
      profile shape.

*Refactor implication:* achievements are a **consumer of the stats/telemetry layer** (#7) and the
event log. Keeping the event model rich + the stats layer separate makes this a later add-on, not
a refactor of core systems.

---
### How the refactor prepares for all of the above
- Object **state machine + frame cycles** as data (§1) and a **tool→state rule engine** (§2).
- **Configurable, agenda-driven `AgentBehavior`** + sim/render separation for **timeline playback** (§6).
- **Modular `AvatarBuilder`** seam for the agent designer (§4).
- **Entity-targetable** chat/seek behavior incl. the **user persona** (§3, §5).
- **Stats/telemetry layer** on a rich event schema, ready for stat cards (§7) + achievements (§8).