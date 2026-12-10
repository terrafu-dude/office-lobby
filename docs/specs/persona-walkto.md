# Persona + Walk-To Integration Spec

Task: t_9bc5b720 · Unblocks `docs/FUTURE-FEATURES.md` §3 (user persona + direct control).
Repo state audited: `main` @ `910b189` (post T2.5). All citations are file + symbol, verified against that tree.

Scope note: this is an integration spec, not an implementation. It inventories the shipped
seams a persona/walk-to caller would use, lists the gaps, and recommends a build order.
No shipped code is modified here.

---

## 1. Seam inventory

| # | Seam | File | Entry points (public) | Notes / assumptions |
|---|------|------|----------------------|---------------------|
| S1 | AgentBehavior state registry | `dashboard/web/agents.js` | `OL.agents.AgentBehavior` (registry of `idle`/`roam`/`seek`/`sit`, line 465); `OL.agents.behaviorFor(agent)` (line 598); `OL.agents.setBehavior(agent, name, ctx)` (line 602); `OL.agents.updateAgent(agent, dt)` (line 610) | Registry entries are `{state, enter(agent, goal), update(agent, dt), exit(agent)}`. `setBehavior` runs `prev.exit` → swap `agent.behavior`/`agent.state` → `next.enter(agent, ctx)`. `seek.enter` branches on `goal.kind`: `door` \| `tool` \| `work` \| `talk` \| `rest` (line 513 ff.). Behaviors operate on the **agent record shape** (see S9), not on meshes directly. |
| S2 | Separation steering + cell claim registry | `dashboard/web/pathfinding.js` | `OL.pathfinding.Separation` (line ~262): `{minSep: 0.8, passes: 8, excludes(agent), isCellClaimed, nearestFreeUnclaimed, apply, nudge}`; bare `OL.pathfinding.separateAgents()` (line 220); `OL.pathfinding.cellClaimed(cx, cz, exclude)`; `OL.pathfinding.nearestFreeUnclaimed(cx, cz)`; `OL.pathfinding.setAgents(list)` | **Claims key on cell, not entity id.** `cellClaimed` is *derived*, not a registry: it scans the module-level `agents` array (populated via `setAgents`) for a cell equal to another agent's current cell or its `walkGoal` cell while `state === 'walking'`. `separateAgents` iterates the same closure `agents`; exclusion rule is `state === 'seated' \|\| seatSnap` (both in `excludes()` and inline in the pass). `nudge` (`nudgeAgent`) keeps `agent.cx/cz` in sync and refuses blocked/off-grid moves. |
| S3 | A* pathfinding | `dashboard/web/pathfinding.js` | `OL.pathfinding.findPath(start, goal)` (line 76); `OL.pathfinding.pathFor(agent, goal)` (line 147); `OL.pathfinding.findPathToTarget(start, target)` (line 312); `OL.pathfinding.adjacentCells(cx, cz)`; `OL.pathfinding.isBlocked(cx, cz)`; `navVersion`; `recomputeBlocked()` | **`findPath` takes cell coordinates `{cx, cz}`, not entities.** `pathFor(agent, goal)` is the agent-shaped convenience (start from `agent.cx/cz`, goal from `goal.cx/cz`), with `fallbackPath` degrade. `findPathToTarget(start, target)` accepts a layout item (`.cells`) or `{cx, cz}` and picks the nearest adjacent cell via `adjacentCellsToTarget`. Returns `[{cx,cz}, …]` or `null`. Grid is 26×18 (`OL.core.GRID_W/GRID_H`, `core.js` line 4). |
| S4 | Grid math | `dashboard/web/core.js` | `OL.core.cellToWorld(cx, cz)` → `{x, z}` (line 87); `OL.core.worldToCell(x, z)` → `{cx, cz}` (line 88); `GRID_W`, `GRID_H`, `CELL`, `halfW`, `halfH` | Trivial for a click→cell command. Minor inconsistency to be aware of: `nudgeAgent` (pathfinding.js) floors (`Math.floor(x + halfW)`) while `worldToCell` rounds — sub-half-cell discrepancies are possible but pre-existing. |
| S5 | BubbleAnchor | `dashboard/web/bubbles.js` | `OL.bubbles.BubbleAnchor.bind(target, offsetY)` (line 140); `OL.bubbles.BubbleAnchor.worldPos(anchor, out)` (line 143); `OL.bubbles.setBubble(agent, text, kind, seconds, live)` (line 71; stamps `rec.anchor = BubbleAnchor.bind(agent)` at line 91) | **Anchors are already entity-referenceable**: `worldPos` resolves `anchor.target.label \|\| anchor.target`, i.e. any object with `.position`, or an agent (whose `.label` name sprite is preferred). But `setBubble` hardcodes `rec.anchor = BubbleAnchor.bind(agent)` (line 91) and requires the agent record (`.bubbles` array, `.mesh`). The shared layout pass `anchorPass()` (line 257) iterates the **closure `agents` array only** — bubbles/labels for entities outside that list are never laid out or occlusion-tested. |
| S6 | Object claim registry (ObjectInteraction) | `dashboard/web/objects.js` | `window.OfficeObjects` global (line 866); `ObjectInteraction = {claim, release, holderOf, view}` (line 303) | **Keys on instance id (layout item), holder is an agent *name* string**, record `{agent, tool}`; first-wins, holder-only release. Distinct from S2's cell claims. A persona holding objects needs a name-like holder key; `view` is bridged read-only in app.js as `toolClaims`. |
| S7 | Seats | `dashboard/web/seats.js` | `OL.seats.seatGoalFor(agent)` → `{kind:'seat', cx, cz, id, label}` \| null; `OL.seats.seatCellFor(item, seatIndex, agent)`; `OL.seats.arriveSeat(agent, goal)`; `OL.seats.snapLoungeSofa(agent)`; `OL.seats.releaseSeatSnap(agent)`; `SEAT_WALK_MUL`, `SEATED_HIP` | Seat targeting already consults the S2 claim registry (`seatCellFor` avoids claimed cells). `arriveAtGoal` (agents.js) routes `kind === 'seat'` to `OL.seats.arriveSeat` — behavior pinned by `tests/check.mjs`. |
| S8 | Walk dispatch + main loop | `dashboard/web/app.js`; `dashboard/web/agents.js` | `OL.agents.startWalk(agent)` (agents.js line 423); `OL.agents.intentFor(agent)` (line 382); `OL.agents.arriveAtGoal(agent, goal)`; main `loop()` app.js line ~1117: `updateAgent` per agent, then `separateAgents()` once per frame | `startWalk` uses `agent.pendingGoal \|\| intentFor(agent)`, clears `pendingGoal`, paths via `pathFor`, sets `agent.walkGoal = {cx, cz, id, label, kind}`, behavior → `roam`. `arriveAtGoal` dispatches on `goal.kind`: `seat` → `OL.seats.arriveSeat`; `rest`+`lobby` → `seek` + `snapLoungeSofa`; everything else → `setBehavior(agent, 'seek', goal)`. **This is the natural insertion point for a walk-to command** (see gap G5). |
| S9 | Agent record shape | `dashboard/web/agents.js` (`spawnAgent`) | Fields consumed by S1–S3, S7, S8: `def`, `mesh`, `cx`, `cz`, `state`, `behavior`, `path`, `pathIndex`, `speed`, `intent`, `walkGoal`, `seatIndex`, `seatSnap`, `stateTimer`, `task`, `doorInst`, `doorCooldown`, `bubbles`, `navVersion`, `_labelDist` | Any "persona entity" that wants to participate in movement/separation/claims for free should *be* an agent record (possibly with a `def.persona` flag). Anything lighter must re-implement `cx/cz` bookkeeping and be added to the S2/S5 iteration lists. |
| S10 | Roster spawn/despawn | `dashboard/web/roster.js` | `OL.roster.syncAgentsToRoster(defs)` (line 35); `OL.agents.spawnAgent(def, index)` / `OL.agents.despawnAgent(agent)` | **Collision risk:** `syncAgentsToRoster` despawns every agent whose `def.name` is not in the roster defs. A persona agent living in the same `agents` array will be despawned on the next roster CHANGED event unless filtered (see gap G4). |

---

## 2. Gaps

### (a) Persona entity occupying a cell + participating in Separation

- **G1 — iteration-list membership.** `cellClaimed`, `nearestFreeUnclaimed`, `separateAgents`, and `anchorPass` all iterate closure `agents` arrays (`pathfinding.js` `setAgents`; `bubbles.js` layout closure). A persona outside those lists is invisible to claims, separation, and bubble layout. Cleanest fix: spawn the persona as an agent record (S9) and let `OL.pathfinding.setAgents` / bubbles keep working unchanged. If a separate entity type is required instead, `setAgents` must be generalized (touching shipped code).
- **G2 — cell bookkeeping.** `nudgeAgent` (pathfinding.js) requires `agent.mesh.position`, `agent.cx/cz`, and `isBlocked`. An agent record gets this for free; a bespoke persona must maintain `cx/cz` itself.
- **G3 — exclusion rule.** `Separation.excludes(agent)` is `state === 'seated' || seatSnap` (pathfinding.js). If the persona can sit, it inherits the rule automatically; if the persona must never be pushed (e.g. anchored to the user's cursor), that is a new exclusion case — shipped-behavior change, needs a check.
- **G4 — roster-sync despawn.** `syncAgentsToRoster` (roster.js line 35) diffs `agents.map(a => a.def.name)` against roster defs and despawns misses. A persona `def` not in `/api/profiles` will be removed. Must add a persona guard (skip `def.persona` in the despawn diff, or include the persona in the defs pipeline). **This is the highest-risk hidden coupling** — it fails silently on the next roster CHANGED event.

### (b) Click/target → pathfind command

- **G5 — no walk-to-cell command exists.** Pointer handling in app.js (`pointerup` listener, line ~519) raycasts **agent meshes only** (`meshes` array) and opens the agent menu / focuses; clicks on empty floor do nothing outside design mode. There is no floor-plane raycast → cell → walk path. Needed: floor hit → `OL.core.worldToCell` → validate (`isBlocked`, `Separation.isCellClaimed`) → enqueue goal → `startWalk`.
- **G6 — goal-kind insertion point.** `startWalk` (agents.js) accepts `agent.pendingGoal` before falling back to `intentFor`; `arriveAtGoal` dispatches on `goal.kind`. Two options: (i) reuse an existing kind (e.g. `rest` with a neutral label) — zero shipped-code change but semantically muddy; (ii) add `kind: 'walk'` with an `arriveAtGoal` branch — cleaner, but `arriveAtGoal`'s kind dispatch is pinned by `tests/check.mjs` (section 20 area), so the check suite must be extended in the same ticket.
- **G7 — blocked-target clicks.** Clicking a furniture cell should path to an adjacent cell: `OL.pathfinding.findPathToTarget(start, target)` + `adjacentCells` already cover this; only the click→target resolution is new. No A* change needed — `findPath` is cell-keyed (S3).
- **G8 — pendingGoal contention.** `pendingGoal` is currently written by tool routing (app.js `routeToolStart`). A walk-to command writing the same field can race with a tool dispatch for the same agent. Decide precedence (recommend: walk-to sets `pendingGoal` only when no tool claim is held via S6 `holderOf`).

### (c) seek-objects using BubbleAnchor targets

- **G9 — `setBubble` binds to the agent, not the target.** `setBubble` (bubbles.js line ~91) hardcodes `BubbleAnchor.bind(agent)`. `BubbleAnchor.bind(target, offsetY)` already accepts any entity with `.position` (or an agent, via `.label`), so the anchor seam is ready; the *setter* is not. Needed: optional `anchorTarget`/`anchorOffset` parameter on `setBubble` (default path unchanged) or a sibling `setBubbleFor(entity, …)`.
- **G10 — layout pass is agent-only.** `anchorPass()` (bubbles.js line 257) iterates the closure `agents`; a bubble anchored to a non-agent entity would never be projected, decluttered, or occlusion-tested. If the persona is an agent record (G1 fix), this resolves itself; otherwise the layout pass needs a second entity list.
- **G11 — seek 'talk' targeting.** `seek.enter` `goal.kind === 'talk'` (agents.js line ~545) sets `agent.task = goal.label` and a `💬` bubble; the *target* of a talk is currently resolved elsewhere (ambientChat / source adapter) and is always a roster agent. Targeting the persona needs: (1) a resolver from persona name → persona entity/record, (2) the bubble bound to the persona anchor (G9). `FUTURE-FEATURES.md` §5 ("bubbles targeting any entity") depends on the same G9/G10 generalization — build it once, shared.

---

## 3. Recommended build order

**Decision that gates everything (D1):** the persona is an **agent record** with a `def.persona = true` flag, spawned through `OL.agents.spawnAgent` (or a thin wrapper), not a bespoke entity. Rationale: S1/S2/S5/S7/S8 all consume the record shape; an agent record makes the persona participate in claims, separation, and bubble layout with zero changes to those pinned passes. Cost: must survive `syncAgentsToRoster` (G4) and be excluded from seat assignment / `intentFor` idle routing (Q2).

1. **Slice A — persona entity** (foundation). Spawn with persona def; guard `syncAgentsToRoster` despawn (G4); exclude from `intentFor` seat/sofa routing and from seat assignment; persona gets `idle`/`seek` behaviors only. Files: `agents.js`, `roster.js`, app.js wiring. *Touches shipped code: roster.js despawn filter (small, additive).*
2. **Slice B — click-to-walk** (independent of A; works for any agent). Floor-plane raycast in app.js pointer handler → `worldToCell` → claim/blocked validation → `pendingGoal` + `startWalk` (G5–G8). New `kind: 'walk'` branch in `arriveAtGoal` + new check.mjs section. Files: `app.js`, `agents.js`, `tests/check.mjs`.
3. **Slice C — seek-persona + bubble targeting.** Generalize `setBubble` anchor binding (G9) and, only if D1 were rejected, the layout pass (G10); add persona-name → entity resolver for `talk` goals (G11). Files: `bubbles.js`, `agents.js`.

**Parallelism:** B is independent of A and C and can be built in parallel with A once D1 is locked (B does not depend on the persona existing). C depends on A (persona must exist to be targeted) and should land after the D1 decision; C's G9 bubble generalization is also a prerequisite for FUTURE-FEATURES §5, so it may be pulled forward as its own micro-ticket.

**Suggested ticket split:** A (persona record + roster guard) → B (walk-to) ∥ (bubble anchor generalization) → C (seek-persona wiring). Each ticket extends `tests/check.mjs` (project workflow pins behavior with check sections; separation/interface are already pinned at sections 14/15/25, app wiring at 20).

---

## 4. Open questions (not guessed at)

1. **Persona identity source** — where does the persona's name/def come from (user profile? fixed "You"? config)? Affects S10/roster guard and S6 claim holder naming.
2. **Seat participation** — should the persona be assignable a seat (`seatGoalFor`), or strictly excluded? Exclusion is recommended for v1 but changes `intentFor` routing (shipped code).
3. **Click UX** — single-click on empty floor vs. double-click vs. modifier? Current single-click on an agent opens the menu (app.js `pointerup`); adding floor-click walk-to is a new interaction that must not regress agent-menu clicks or design mode (`designMode` early-return at app.js line ~520).
4. **Persona visibility in UI chrome** — should the persona appear in the roster strip (`roster.js buildRoster`), messages feed, and agent tab? If it shares the `agents` array, it appears by default; a suppression list may be needed.
5. **`kind: 'walk'` vs reuse** — new goal kind (cleaner, touches pinned `arriveAtGoal` dispatch + check.mjs) or reuse `rest` (no shipped-code change, muddy semantics)? Needs a decision before Slice B.
6. **Persona push behavior in Separation** — should the persona be pushable like a crew agent, or immovable (cursor-anchored)? Immovable = new `excludes` case = shipped-behavior change.
7. **check.mjs coverage for new seams** — confirm which existing sections (14/15/20/25) a persona touching `agents.js`/`app.js` would perturb; run the suite before/after Slice A to establish the delta.

---

## 5. Risk flags

- **Pinned behavior:** `separateAgents`/`Separation` (check sections 14/15/25), `arriveAtGoal` kind dispatch (section 20 area), `setBubble`/layout (section 22-ish bubble pins). Prefer additive changes; every shipped-behavior touch needs a check.mjs extension in the same ticket.
- **G4 roster despawn** is the silent-failure trap: persona disappears on next roster sync if unguarded.
- **G8 pendingGoal race** with tool routing — low probability, confusing when it happens; gate walk-to on object-claim state (S6 `holderOf`).
- **G10 layout coupling:** if D1 (persona = agent record) is ever revisited, bubble layout and separation both need second-list support — that is the re-architecture FUTURE-FEATURES §3 forward-compatibility was shaped to avoid.