# Feature #2 — Tool → world-state rules: design spec

**Status: DESIGN SPEC — BLOCKED on #1a (states-as-data). Do not implement yet.**
This document freezes the rule-table schema, the evaluation-hook contract, the
conflict/failure semantics, and the minimal interface #1a must expose, so that
the moment #1a lands the implementation is a thin adapter, not a design exercise.

| | |
|---|---|
| Feature | `docs/FUTURE-FEATURES.md` §2 — "Tool → world-state rules" |
| Hard dependency | #1a — states-as-data object state-machine model (spec planned as `docs/STATES-AS-DATA.md`) |
| Extension point reused | T2.5 `ObjectInteraction` first-wins claim contract, commit `8267f2f` (see `docs/OBJECTS.md`) |
| Rule table data file (proposed) | `dashboard/web/assets/tool-rules.json`, schema v1 — sample: `docs/design/tool-rules.sample.json` |
| Downstream consumers | prototype evaluator behind a feature flag (kanban `t_e7855b0f`); triage doc update (`t_d9e670a7`) |
| Code anchors | `dashboard/web/app.js` (`routeToolStart`, `endToolCall`, `releaseToolClaim`, `applyEvent`), `dashboard/web/agents.js` (`AgentBehavior.seek`), `dashboard/web/objects.js` (`OfficeObjects`, `ObjectInteraction`) |

---

## 1. Goal and non-goals

**Goal.** A small rule engine layered on the existing tool→object bindings:
rules stored as configurable data map *(tool, target object) → desired object
state*, evaluated at the existing tool-execution routing gates. "When tool X
runs, object Y enters state Z."

**Non-goals (v1).**

- **No new routing path.** The engine never creates routing that
  `object-config.json` bindings do not already produce. `objectForTool()` +
  `nearestFreeInstance()` + the T2.5 claim gate stay the single routing path;
  rules only refine *which state* the routed instance is driven to. A rule
  whose `(tool, object)` pair is not backed by an object-config binding never
  fires (the loader warns — see §4.4). This matches the triage disposition:
  "no new routing path: every rule evaluation rides the existing claim/release
  gate."
- **No instance-level targeting.** Rules target an object *key* (type), not a
  placed instance id. Instance selection (nearest free) stays in the routing
  layer (D5). One rule evaluation per tool event, against the single routed
  instance.
- **No rule-created states.** Target states must exist in the object's state
  vocabulary (#1a data). The engine never invents or extends states.
- **No transition events / subscriptions in v1.** Transition requests are
  fire-and-forget; completion (e.g. the `interacting` one-shot auto-advance)
  is internal to the state model. Telemetry hooks are a later add-on.

---

## 2. Keying decision

**Decision: rules are keyed by `(tool, object)` with optional guards
(`when`), plus an `on` phase discriminator. Not tool-alone, not
tool+object+instance.**

Rationale:

- **Tool alone is ambiguous and redundant.** One tool can plausibly drive
  several objects (a `terminal` call at a PC vs. a future `print` call at a
  printer); tool-alone keying would either guess (first-match, like
  `objectForTool`) or fan out silently. It would also duplicate the `tools`
  lists in `object-config.json`, which already own tool→object *routing*.
  Rules must say *which* object the state applies to — the feature's own
  wording is "when tool X runs, object **Y** enters state Z".
- **Tool+object alone is too rigid for real guards.** The triage doc freezes
  the shape as "trigger tool → target object type + target state, **plus
  guards**". Guarded ladders (e.g. "seated agent → drive straight to `active`,
  otherwise fall through to the default typing one-shot") need a predicate
  slot. Guards live *inside* the rule as an optional `when` object, not in the
  key — the key stays `(tool, object, on)` so matching is exact-string and
  cheap.
- **Instance keying is rejected** (non-goal above): instance identity is
  resolved per-event by routing; baking instance ids into data would make the
  table churn with every layout change.

Matching is exact equality on the three key parts (`tool`, `object`, `on`);
`when` is a pre-condition checked after the key matches (§4.3).

---

## 3. Rule table schema (v1)

**Format: JSON.** The repo's config precedent is JSON everywhere
(`object-config.json`, `catalog.json`, `crew-mapping.json`); no YAML parser is
vendored; `tests/check.mjs` validates JSON configs. A YAML format would add a
parser dependency and diverge from the validation harness.

**File:** `dashboard/web/assets/tool-rules.json` (proposed location at
implementation time; the sample below lives in `docs/design/` until the
feature is unblocked). Loaded alongside `object-config.json`. **Invalid or
absent file is non-fatal** — the engine degrades to an empty rule set and
default behavior, mirroring the object-config precedent ("Invalid/absent
config is non-fatal").

```json
{
  "version": 1,
  "rules": [
    {
      "id": "desk-pc-seated-busy",
      "tool": "terminal",
      "object": "computer",
      "on": "start",
      "state": "active",
      "when": { "agent_states": ["seated"] }
    }
  ]
}
```

### 3.1 Field reference

| Field | Type | Required | Meaning |
|---|---|---|---|
| `version` | number | yes | Must be `1`. Any other value → whole file rejected (empty rule set, one warning). Same rule as `object-config.json`. |
| `rules` | array | yes | Ordered list of rules. May be empty (= engine inert). File-order is significant (first-match, §4.3). |
| `rules[].id` | string | yes | Unique, non-empty. Used in logs and conflict reports. Duplicate ids: second rule skipped with a warning. |
| `rules[].tool` | string | yes | Hermes tool name, exact match against the `tool.start`/`tool.end` envelope's `tool` field (e.g. `terminal`). |
| `rules[].object` | string | yes | Object key from `object-config.json` `objects` (e.g. `computer`, `door`, `tv`). Exact match against the resolved object key. |
| `rules[].on` | string | no | Phase discriminator: `"start"` (default) \| `"end"`. When the rule is evaluated at the tool-execution gate. |
| `rules[].state` | string | yes | Desired state name. Validity against the object's state vocabulary is enforced at runtime by `can_transition` (#1a data); the loader additionally warns (soft) if the name is absent from the currently loaded object-config `states` for that object. |
| `rules[].when` | object | no | Guard object. Absent or `{}` = unconditional. Unknown guard keys reject the rule (§4.2; rationale §4.4) — silently ignoring a guard could fire a rule in the wrong situation. |

### 3.2 Guard vocabulary (v1)

| Key | Type | Semantics |
|---|---|---|
| `agent_states` | string[] | Fire only if the **calling agent's** state at evaluation time is in the list. Agent states: `idle` \| `walking` \| `interacting` \| `thinking` \| `seated`. Note: at the `start` hook the agent's state is its **pre-route** state (routing has not yet set `walking`), so `"seated"` and the pre-call state are the meaningful values. |
| `instance_states` | string[] | Fire only if the **resolved instance's** current state (`currentState` in the hook context, §5.2) is in the list. At `start` the routed instance is always `idle` (routing picks nearest *free* instance), so this guard is primarily useful for `end` rules (e.g. "only hold `active` if the call ended while still `interacting`"). |

All guards in `when` must pass (AND). Empty string arrays are invalid
(reject rule). Guard values are state names — validated the same soft way as
`state` (loader warning if unknown; runtime treats an unmatched guard value as
guard-failed, never an error).

### 3.3 Matching semantics

A rule **matches** an evaluation iff:

1. `rule.tool === ctx.tool`
2. `rule.object === ctx.objectKey`
3. `(rule.on ?? "start") === ctx.phase`
4. every guard in `rule.when` passes against `ctx`.

**First match in file order wins.** At most one rule can match per evaluation
(one tool event resolves exactly one object key, and the key triple is
exact-match), so no priority field is needed in v1; ordering is the conflict
resolution (§6.1). A later rule with the same `(tool, object, on)` triple is
reachable only via *different guards* (a guard ladder); identical guards make
it dead code, which the loader flags (§4.4).

### 3.4 Worked examples

Full sample table: [`tool-rules.sample.json`](./tool-rules.sample.json).
Examples 1–2 are live-able today against the shipped `computer` binding
(`terminal`); 3–4 are illustrative and marked as such.

**1. Seated agent at the PC → straight to busy.** The seated branch already
exists (`seatedAtInstance`); the rule skips the typing one-shot and drives the
screen to `active` directly. Requires the `idle → active` edge to be declared
in #1a's state data for `computer` (§7.3).

```json
{ "id": "desk-pc-seated-busy", "tool": "terminal", "object": "computer",
  "on": "start", "state": "active", "when": { "agent_states": ["seated"] } }
```

**2. Standing agent → today's default typing flow (ladder fallback).** Placed
*after* rule 1: a seated agent matches rule 1; everyone else falls through to
rule 2, which reproduces the shipped default (`interacting`, one-shot → auto
`active`). With the flag off, behavior is identical to rule-less operation —
this pair is the flag-off parity demonstration.

```json
{ "id": "desk-pc-standing-typing", "tool": "terminal", "object": "computer",
  "on": "start", "state": "interacting" }
```

**3. Printer goes busy while printing (illustrative).** Requires the pending
`printer` binding from `docs/OBJECTS.md` ("Adding a new binding" example) to
land in `object-config.json`. Today the loader emits a soft warning
(`printer` is not a configured object key) and keeps the rule; it simply never
matches until the binding exists. Demonstrates cross-file reference handling.

```json
{ "id": "printer-busy", "tool": "print", "object": "printer",
  "on": "start", "state": "active" }
```

**4. Microwave keeps warm after the tool ends (illustrative end-rule).**
Uses the microwave state vocabulary from `FUTURE-FEATURES.md` §1 (future
#1a object). `on: "end"` rules are evaluated after claim release and *replace*
the default release-to-`idle` when they match (§5.4): the microwave holds
`active` (open, item rotating) instead of snapping closed at `tool.end`.

```json
{ "id": "microwave-keep-warm", "tool": "microwave", "object": "microwave",
  "on": "end", "state": "active" }
```

---

## 4. Rule table loading and validation

The loader runs at page load (and on rule-table hot-reload, if the config
override mechanism from card F is extended to this file — implementation
note, non-normative). Validation outcomes:

### 4.1 File-level (structural) errors → reject whole file

- `version !== 1` → empty rule set + one warning.
- `rules` not an array → empty rule set + one warning.
- File absent / unparsable JSON → empty rule set, **no warning** (absent =
  feature not configured; matches object-config fail-soft precedent).

### 4.2 Per-rule errors → skip that rule, keep the rest

Each rejection emits one warning naming the rule index and `id` (when
parseable). Rejected rules:

- missing/empty/non-string `id`, `tool`, `object`, or `state`;
- `on` present but not `"start"`/`"end"`;
- duplicate `id` (second occurrence);
- `when` present but not an object, or containing an unknown key;
- `agent_states`/`instance_states` present but not a non-empty array of
  strings.

A rule table where *every* rule is rejected behaves exactly like an empty
table (§4.1) — the engine is inert, default behavior everywhere.

### 4.3 Warnings that do NOT reject

- `object` key not present in the currently loaded `object-config.json`
  (config can change at runtime via `OfficeObjects.configure()`; the rule is
  kept and simply never matches until the binding exists).
- `state` (or guard values) not among the object's currently declared states
  (same runtime-changes rationale; `can_transition` is the runtime authority).
- Dead shadowing: a rule whose `(tool, object, on)` triple and guards are
  *identical* to an earlier rule (it can never match). Warning only — the
  table stays loaded; guarded ladders with different `when` are legal and
  produce no warning.

### 4.4 Strictness rationale

Unknown fields are rejected, not ignored (rule-level and inside `when`), so a
typo'd guard fails safe (rule never fires) instead of firing unguarded. This
is stricter than `object-config.json` in one place deliberately: a silently
ignored guard on a *state-driving* rule is a behavior hazard, whereas an
ignored field there is cosmetic.

---

## 5. Evaluation hook contract

### 5.1 Where the engine is consulted

Two gates, both inside the existing routing path — no new event plumbing:

| Phase | Gate | File / function | Exact point |
|---|---|---|---|
| `start` | `tool.start` routing | `app.js` → `routeToolStart(a, d)` | Immediately after `objectInteraction.claim(id, a.def.name, d.tool)` returns a non-null claim, **before** pathfinding and the seated/walk branch. If the claim fails (first-wins), routing returns in-place and the engine is **not** consulted — the claim gate owns "who drives the object". |
| `end` | `tool.end` handling | `app.js` → `endToolCall(a, d)` | After the tool-match check and **before** `releaseToolClaim(a, true)`. The claim is still held at evaluation; release happens immediately after, then the outcome is applied (§5.4). |

**Not** consulted on: hold expiry (`AgentBehavior.seek.update` →
`releaseToolClaim(agent, true)` safety net — expiry is not a contract event,
end rules do not fire there), `applyEvent` cases other than the two above, or
anything outside the claim/release path.

### 5.2 Hook inputs (evaluation context)

The caller builds one context object per event; the engine reads only this:

```js
{
  phase:        "start" | "end",   // which gate
  tool:         string,            // envelope d.tool (the Hermes tool name)
  callId:       string | null,     // envelope d.call_id — logging/telemetry only, never matched on
  agent:        string,            // calling agent name (envelope d.name)
  agentState:   string,            // agent.state at evaluation time (pre-route for `start`) — guard input
  objectKey:    string,            // resolved object key (routing's objectForTool result, == claim's object)
  instanceId:   number,            // resolved instance (nearestFreeInstance → claim id)
  currentState: string | null,     // OfficeObjects.stateOf(instanceId) at evaluation time; null if the instance vanished
  claimedBy:    string             // ObjectInteraction.holderOf(instanceId) — the calling agent at both gates (eval happens while held)
}
```

All inputs come from data the routing path already has in hand (the T2.5
claim record `{id, agent, tool}` carries tool+instance; the envelope carries
tool/call_id/agent). The engine performs **no lookups of its own** except
`can_transition` (§7) — resolution stays in exactly one place.

### 5.3 Hook outputs

`OfficeRules.evaluate(ctx) → outcome` — one of exactly three kinds:

| Kind | When | Caller behavior |
|---|---|---|
| `{ kind: "transition", ruleId, state }` | A rule matched, guards passed, and `can_transition(objectKey, currentState, state)` is true. `state` may equal `currentState` (a deliberate hold — see §5.4). | Apply: `set_state(instanceId, state)` **only if `state !== currentState`**; at the `end` gate this also suppresses the default release-to-`idle`. |
| `{ kind: "noop", reason }` | Nothing to do. `reason` ∈ `flag-off` \| `no-rule` \| `guard-failed` \| `engine-error` \| `table-malformed`. | Apply the gate's **default** behavior (start: today's `interacting` flow; end: release-to-`idle`). |
| `{ kind: "conflict", ruleId, reason }` | A rule matched and a transition was intended, but it cannot be applied. `reason` ∈ `unreachable` (`can_transition` false, incl. unknown target state) \| `instance-gone` (`currentState` null / instance unregistered). | Log a warning (§6.4), apply **nothing**, keep the gate's default behavior. **No fallback to the next rule** (v1: first match wins outright; chaining is a deliberate non-goal — it makes outcomes order-dependent and hard to debug). |

Application-side failure (`set_state` returns false after a `transition`
outcome — instance unregistered between evaluate and apply, state rejected by
the model) is logged as a conflict-class warning and degrades to default
behavior. The tool call is never affected (§6.3).

`evaluate` is **pure with respect to state**: it never calls `set_state`.
Writing is the routing layer's job, at the gate — this keeps the engine
testable against a fake provider (prototype task `t_e7855b0f`) and keeps
`app.js` the single mutator of object state, as today.

### 5.4 Application points (start phase)

The transition is applied at the moment the instance's default state would be
applied today — the engine evaluates once at claim time, but application is
deferred to engagement:

- **Seated branch** (`routeToolStart`, `seatedAtInstance` true): apply
  immediately, replacing that branch's default `setState(id, 'interacting')`.
- **Walk branch:** the outcome's state (or `null`) is stashed on the agent's
  `toolInst` record (`{ id, tool, label, moved, ruleState }`) at route time;
  `AgentBehavior.seek.enter` (`goal.kind === 'tool'`, `agents.js`) applies
  `agent.toolInst.ruleState ?? 'interacting'` on arrival — the exact point the
  default `interacting` is applied today. The already-adjacent branch
  (`arriveAtGoal` called synchronously from `routeToolStart`) flows through
  the same `seek.enter`, so one application point covers both. Deferring to
  arrival also avoids the unreachable-path release edge: if pathfinding fails
  after claim, routing releases the claim and no rule state was ever applied.
- **`toolInst` is cleared** by `releaseToolClaim` as today; the stash dies
  with it.

### 5.5 Application point (end phase)

In `endToolCall`: evaluate `on: "end"` rules while the claim is still held →
`releaseToolClaim(a, false)` (release without idling) → if the outcome was
`transition`, `set_state(instanceId, outcome.state)` (skipped if equal to
current — a hold); if `noop`/`conflict`, the release used `toIdle = true`
(today's behavior). Net effect: **an end rule that matches replaces the
default release-to-`idle`; everything else is byte-for-byte today.**

### 5.6 Feature flag

The engine exposes `OfficeRules.enabled` (boolean). **Prototype phase
(`t_e7855b0f`): shipped `false`, default off.** `evaluate` returns
`{ kind: "noop", reason: "flag-off" }` before doing any work when disabled,
and both call sites treat every non-`transition` outcome as default behavior —
so flag-off is behaviorally identical to no engine at all. Production posture
once #2 is unblocked and shipped: flag default `true`; an absent/empty/invalid
rule file still means inert (§4.1), so "no rules configured" and "feature off"
converge on the same no-op path.

---

## 6. Conflict and failure semantics

### 6.1 Two rules target the same object

- **Same `(tool, object, on)` triple:** first match in file order wins (§3.3).
  Different `when` guards = a legal guard ladder. Identical guards = the later
  rule is dead code → loader warning (§4.3), table stays loaded.
- **Same object, different tools:** not an engine conflict. The T2.5
  first-wins claim gate serializes per instance: while agent A holds the
  claim, agent B's `tool.start` for the same object fails routing (claim
  returns null) and the engine is never consulted for B. Only the claim
  holder's tool drives the object.
- **Same tool, different objects:** one event resolves one instance; only
  rules matching that resolved `objectKey` are evaluated. Fan-out to multiple
  objects per event is out of scope (v1); the schema stays compatible if a
  later version evaluates per resolved object.

### 6.2 Requested state not reachable from current state

`can_transition(objectKey, currentState, target)` false (no declared edge,
unknown target state name, or `currentState` null because the instance
vanished) → outcome `conflict` with reason `unreachable` (or `instance-gone`
for the null case). The caller logs and applies nothing; the gate's default
behavior proceeds. **No fallback chaining** to the next matching rule.

### 6.3 The rule engine must never fail the tool call itself

**Hard requirement.** No outcome of rule evaluation — `transition`, `noop`,
or `conflict` — may cause the `tool.start`/`tool.end` event handling, agent
routing, walking, claiming, or any other tool-execution behavior to fail,
throw, or stall. Every failure degrades to **no-op plus a logged warning**:

- Both call sites wrap the evaluate+apply sequence in `try/catch`; any engine
  exception is caught, logged once (`[rules] engine error …`), and treated as
  `noop` (`engine-error`). Default behavior continues.
- The engine's own contract is to never throw (all malformed inputs are data
  problems handled by §4/§6.2, not exceptions) — the call-site `try/catch` is
  belt-and-braces for engine bugs, not a license to let them escape.
- Warnings go to `console.warn` with a `[rules]` prefix, deduplicated per
  `(ruleId, reason)` pair per session (bounded set, mirroring the
  `warnedAnims` pattern in `objects.js`). `guard-failed` and `no-rule` are
  debug-level or silent (normal operation); `conflict`, `engine-error`, and
  loader rejections warn.

### 6.4 Malformed rule table

- File-level structural errors → whole table rejected → empty rule set →
  every evaluation returns `noop` (`table-malformed` or `no-rule`) → default
  behavior everywhere. One warning at load.
- Per-rule errors → that rule skipped (§4.2), rest of the table live.
- A malformed table can therefore only ever *reduce* engine activity, never
  corrupt state or break routing.

### 6.5 Summary table

| Situation | Outcome | Tool call |
|---|---|---|
| No rule for this `(tool, object, on)` | `noop: no-rule` | unaffected |
| Rule matched, guard failed | `noop: guard-failed` | unaffected |
| Flag off | `noop: flag-off` | unaffected |
| Rule matched, target == current | `transition` (hold) — apply skips `set_state`; at `end` suppresses release-to-idle | unaffected |
| Rule matched, edge not declared / unknown state | `conflict: unreachable` + warning | unaffected |
| Instance unregistered mid-flight | `conflict: instance-gone` / apply-side reject + warning | unaffected |
| Rule table malformed (file or rule) | loader rejection/skip + warning; evaluations no-op | unaffected |
| Engine bug throws | call-site catch → `noop: engine-error` + warning | unaffected |

---

## 7. Interface boundary: what #1a must provide

The rule engine consumes exactly three operations from the state model, via an
injected **state provider** (duck-typed; the engine never imports #1a's
types — the prototype ships a fake/in-memory provider for tests):

```js
// State provider interface — the #1a acceptance contract for the rule engine.
{
  get_state(instanceId) -> string | null,   // current state of a placed instance; null if unregistered
  can_transition(objectKey, fromState, toState) -> boolean,  // is the edge declared by the object type's state data?
  set_state(instanceId, toState) -> boolean // apply the transition; false if rejected (unknown state/instance)
}
```

This is the **minimal** set — nothing else is required:

- **`get_state`** — already exists as `OfficeObjects.stateOf(instanceId)`
  (`objects.js`). The caller uses it to build `ctx.currentState`.
- **`set_state`** — already exists as `OfficeObjects.setState(instanceId,
  state)` (`objects.js`). The routing layer applies transition outcomes
  through it.
- **`can_transition`** — **new; this is the operation #1a must add.** Today
  `setState` accepts any *declared state name* with no edge validation
  (`enterState` jumps anywhere within `idle|interacting|active`). #1a's
  states-as-data model must carry, per object type, the declared **edge set**,
  and expose `can_transition` against it. `can_transition(x, x)` may return
  true (the engine treats same-state as a hold before ever calling it, so the
  value is not load-bearing); unknown state names must return false.

### 7.1 What #1a does NOT need to provide (v1)

- No transition events, subscriptions, or completion callbacks — requests are
  fire-and-forget; the one-shot `interacting → active` advance stays internal.
- No per-instance state queries beyond `get_state`, no state history, no
  undo.
- No coupling: the provider is injected; if #1a lands with different names
  (e.g. keeps `stateOf`/`setState`), a ~10-line adapter maps them plus the
  new edges lookup. The prototype task's README note documents this seam.

### 7.2 Adapter mapping (today's code → provider)

| Provider op | Today's equivalent | Gap |
|---|---|---|
| `get_state(id)` | `OfficeObjects.stateOf(id)` | none |
| `set_state(id, s)` | `OfficeObjects.setState(id, s)` | none (but see §7.3 — edge enforcement belongs to #1a, not the adapter) |
| `can_transition(key, from, to)` | — | **#1a must expose declared edges per object type.** The adapter must not fake this with a hardcoded guess. |

### 7.3 Recommended edge set for currently bound object types

Not normative for #1a's design, but the rule-engine sample rules assume these
edges for the shipped `computer`/`door`/`tv` recipes, and today's `setState`
already *executes* every one of them (no edge validation exists). #1a should
declare at least:

```
idle → interacting        (routing engages the object)
interacting → active      (one-shot elapsed — today automatic)
interacting → idle        (early release, tool.end before the one-shot elapses)
active → idle             (release)
idle → active             (direct drive — used by sample rule desk-pc-seated-busy;
                           visually coherent: screen idle → busy without typing)
```

If #1a declares a narrower edge set, `can_transition` simply rejects more
rules — the engine degrades per §6.2, no breakage. Richer vocabularies
(FUTURE-FEATURES §1: `off/on/in use`, microwave `open/closed/rotating`, …)
extend the same mechanism: edges are data, rules target states, the engine is
unchanged.

---

## 8. Implementation notes (non-normative)

- **Suggested module home:** `dashboard/web/rules.js` — IIFE exposing
  `window.OfficeRules` (`{ enabled, configure(table), evaluate(ctx) }`),
  script tag after `objects.js`, before `app.js` in `index.html` (D1 pattern).
  The prototype task (`t_e7855b0f`) owns the actual file layout; the contract
  above is what must hold regardless.
- **Validation:** `tests/check.mjs` is the only harness (D6); the rule-table
  work lands as a new **appended** section (schema of the sample file, loader
  reject/skip behavior, matcher determinism, flag-off no-op). Never reorder
  existing sections.
- **Persistence:** rule-table edits from the design-bar Objects editor (card
  F) can reuse the existing override mechanism
  (`OfficeObjects.configOverrideKey()` pattern: localStorage override preferred
  over the bundled file, fail-soft to the file). Not required for v1.
- **Debug/QA:** extend `__officeDebug` (debug-gated) with a `rules()` helper
  returning `{ enabled, ruleCount, lastOutcome }` — mirrors the existing
  `interactables()`/`list()` debug aids.
- **End-to-end demo (acceptance criterion in FUTURE-FEATURES §2):** rule 1+2
  of the sample table against the shipped `computer` binding is the
  demonstrable path once #1a lands — a seated agent's PC screen goes straight
  to busy, a standing agent's types then goes busy; observable without reading
  code.

---

## 9. Acceptance criteria mapping

| Task acceptance criterion | Where satisfied |
|---|---|
| Schema expressible as data; no code change to add a rule | §3 (JSON table, `tool-rules.json` + optional localStorage override); adding a rule = data edit. Caveat documented §1/§4.3: the tool must already be bound in `object-config.json` `tools` (also data) — rules refine state, they never create routing. |
| Hook contract names inputs/outputs precisely | §5.2 (context fields, each with source), §5.3 (three outcome kinds with reasons), §5.1/§5.4/§5.5 (exact gates and application points) |
| Required interface from #1a listed and minimal | §7 — three operations (`get_state`, `can_transition`, `set_state`), one of which (`can_transition`) is the only new requirement; §7.1 lists what is explicitly *not* required |
| Conflict/failure behavior unambiguous | §6 — situation→outcome→tool-call table (§6.5); hard never-fail-the-tool-call requirement (§6.3) |