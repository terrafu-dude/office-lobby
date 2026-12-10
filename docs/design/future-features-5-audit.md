> **Provenance:** verbatim copy of the audit deliverable from kanban task t_94cebdfe
> (attachment `findings-bubbleanchor-behavior-audit.md`, completed 2026-12-10). Checked
> into the repo so the spec's references resolve. Companion spec:
> `docs/design/future-features-5-seek-persona.md` (task t_754e483b). Content below is
> unmodified; all file:line anchors were re-verified against main `c38df3f` at spec time.

# Audit: BubbleAnchor seam + behavior stack for entity-targeted bot chat (task t_94cebdfe)

Repo: `/opt/data/plugins/office-lobby` (dashboard/web JS, no build step). Investigation only — no files changed.
Verification run: `node tests/check.mjs` → **all checks passed**; `node qa/bubble-anchor/unit_anchor_test.mjs` → **28 ok, 0 FAIL**.

**Verdict: GO.** A bot seeking the user persona to converse is supported by existing systems with zero new subsystem plumbing. One working precedent already exists in production code (bot walks to another agent on `message.delta`). The only real prerequisite is #3 giving the persona a defined entity shape; see ranked risks.

---

## 1. BubbleAnchor (T2.3) — call surface, entity-referenceable? **GO**

`dashboard/web/bubbles.js`:

- `BubbleAnchor.bind(target, offsetY)` → `{ target, offsetY }` (default `offsetY = BUBBLE_LIFT = 0.58`, L137–142). `target` is **any object**, not player-only.
- `BubbleAnchor.worldPos(anchor, out)` (L143–148): resolves `const src = anchor.target.label || anchor.target`, copies `src.position` **live each frame**, adds `offsetY`. So a target with a `.label` sub-object (agent name-label sprite, head height +1.92) anchors at the head; any bare `THREE.Object3D` anchors at its own origin (+0.58 lift, or custom `offsetY`).
- Emission API a chat system calls: `OL.bubbles.setBubble(agent, text, kind, seconds, live)` (L71–107). Kinds: `chat|thought|tool|thinking|message` with per-kind clamps (`BUBBLE_LIMIT`, L38). Max 2 bubbles/agent, identical-consecutive dedupe.
- Layout: `anchorPass()` (L257–282) iterates the shared `agents` array, resolves each agent's bubble anchor through `BubbleAnchor.worldPos(list[0].anchor, …)` → `visibleAt` (frustum/rail/wall-occlusion, throttled raycast), then `relayout()` declutters. Records without an anchor are hidden, never placed (L275 gate).

**Entity-referenceable: yes, pinned by tests.** `tests/check.mjs` §26 (L1823–1879) asserts the interface exposes `bind(target, offsetY)` / `worldPos(anchor, out)`, that resolution goes **via `anchor.target` (entity reference), not a copied position**, and names it "label seam for future personas". The runtime unit test (`qa/bubble-anchor/unit_anchor_test.mjs`, T1–T7) proves anchors track a moving target per frame, unanchored records stay hidden, and wall occlusion is shared.

**Caveat (layout ownership):** the bubble *record* lives on `agent.bubbles` and is laid out in that agent's row; only the 3D anchor point may be a different entity. Fade/occlusion distance uses the **owner agent's** `_labelDist` (bubbles.js L272, L389), not the target's. Consequence: a bubble anchored to entity X but owned by agent Y renders at X's position but fades by Y's camera distance. Harmless in practice; see risk #5.

## 2. AgentBehavior / pathfinding / Separation — driving a bot to a target entity **GO**

Entry points to reuse (all exported):

| step | entry point | file:line |
|---|---|---|
| set goal + walk | `OL.agents.startWalk(agent)` with `agent.pendingGoal = {kind, cx, cz, id, label}` | agents.js L423–436 |
| path to cells/footprint | `OL.pathfinding.pathFor(agent, goal)` (A* + nearest-reachable fallback, never null when start reachable) | pathfinding.js L147–153, L76–143 |
| path adjacent to an entity footprint | `OL.pathfinding.findPathToTarget(start, target)` — target = `{cx,cz}` or `{cells:[…]}`; ends on a walkable adjacent cell, falls back to nearest-reachable | pathfinding.js L312–328, L293–304 |
| arrival | `roam.update`: `pathIndex >= path.length` → `arriveAtGoal(agent, agent.intent)` → `setBehavior(agent,'seek',goal)` for non-seat goals | agents.js L485–490, L407–421 |
| conversation hold | `AgentBehavior.seek` **already has a `talk` goal kind**: 6–14 s timer + `💬` bubble on enter, then → `idle` | agents.js L540–545, L550–559 |
| behavior dispatch | `OL.agents.setBehavior(agent, name, ctx)` / registry `AgentBehavior` | agents.js L465–608 |
| spacing | `OL.pathfinding.Separation.apply()` — runs every frame in `loop()` right after all `updateAgent` calls | pathfinding.js L220–244, L259–269; app.js L1117–1118 |

**Working precedent (strongest evidence):** `app.js` `message.delta` handler (L1012–1043) already does "bot walks to another agent to talk": computes `adjacentCells(toA.cx, toA.cz)`, `findPath`, assigns `path/pathIndex/walkGoal{kind:'talk'}/state='walking'/intent/interactTarget` directly, and on arrival `arriveAtGoal` → `seek.enter` `talk` branch fires the bubble + hold. This is exactly the walk-to-target → prompt → deliver shape #5 needs, with the target currently being another *agent*.

**Arrival/stop condition:** path exhaustion (`pathIndex >= path.length`) → `arriveAtGoal` → `seek` state with `stateTimer`; no proximity radius — the bot stops on the goal cell (adjacent cell for entity targets). Movement is waypoint snapping with `speed ≈ 2.2–3.0 u/s` (agents.js L280, L496–506).

**Repath triggers (roam):** only `navVersion` change (layout edit), blocked next waypoint, or agent's own cell blocked (agents.js L478–484 → `repathAgent`, which is internal — not exported; the external pattern is direct `path`/`walkGoal` reassignment as in message.delta). **There is no repath trigger for "target entity moved"** — see risk #2.

**Separation interaction with standing near a target:** `separateAgents` pushes any two agents closer than `MIN_SEP = 0.8` world units apart, pairwise, ≤8 passes/frame, symmetric; seated/`seatSnap` agents excluded; pushes that land in blocked cells are skipped and the free side compensates (pathfinding.js L183, L219–257). `nudgeAgent` keeps `cx/cz` bookkeeping truthful, so repath after a nudge stays valid. Two bots converging on one persona end up ≥0.8 u apart around it — no clipping, no stall. Note: Separation only knows the `agents` array; a non-agent persona entity is invisible to it (risk #1).

## 3. How a bot emits a floating bubble today, and what changes for entity targeting

Today: every emitter calls `OL.bubbles.setBubble(agent, text, kind, seconds)` — `seek.enter` bubbles (agents.js L522/531/537/543/548), work announcements (L628), ambient chat (L673), live session feed (`roster.js updateLiveBubbles` L187–217), `thinking.delta`/`message.delta` (app.js L991/1019/1021), debug hook `__hermes.setBubble` (app.js L1075). `setBubble` stamps `rec.anchor = BubbleAnchor.bind(agent)` (bubbles.js L91) — i.e. **every bubble today is anchored to its own agent's label**; the anchor seam is already generic, no caller uses a foreign target yet.

What changes to route through an entity target:
- **Persona-as-agent (recommended):** nothing in the subsystems. The persona is an agent; bots seek it with the message.delta pattern and emit bubbles on themselves (or the persona emits its own). Zero seam changes.
- **Bubble anchored to a foreign entity:** `setBubble` hardcodes `bind(agent)` (pinned by check.mjs §26). Routing a bubble to another entity means either (a) setting `rec.anchor = BubbleAnchor.bind(entity)` after the call (works today — `worldPos` resolves per frame), or (b) a one-line `setBubble` overload taking an anchor target. Option (a) needs no code change at all; (b) is trivial but touches a test-pinned function.

## 4. Ranked risks / gaps

1. **Persona entity shape undecided (#3 not landed; grep shows persona exists only in docs).** Everything downstream keys off it. If persona is an **agent** (FUTURE-FEATURES §3's stated implication): spawn/despawn (`spawnAgent`/`despawnAgent`, agents.js L240/L294 — despawn already cleans bubbles, tool claims, camera follow), label, ring, Separation membership, `cellClaimed` all come for free. If it is a bare `THREE.Object3D`: it needs cell bookkeeping for pathfinding (`findPathToTarget` wants `{cx,cz}`/`cells`), is outside `Separation` (bots can overlap it), and outside `cellClaimed` (no cell exclusivity). **Decision needed from #3 before #5 starts.**
2. **Moving target → stale goal.** `walkGoal` caches `{cx,cz}`; roam repaths only on layout/block changes. A persona walking away leaves the bot arriving at the old cell. Mitigation exists as a pattern (direct `path`/`walkGoal` reassignment, message.delta), but a "repath when target cell changed" trigger is feature-level glue #5 must add. `repathAgent` itself is not exported from `OL.agents`.
3. **Target despawn/unreachable mid-seek.** Pathing degrades gracefully: sealed goal → `fallbackPath` nearest-reachable cell; furniture dropped on the bot → `repathAgent` pops it to `nearestFree` (agents.js L446–453). Gaps: no "target gone → cancel talk" policy (seek just times out to `idle`); and a bubble anchored to a despawned entity keeps rendering at the detached object's last position until TTL expiry (`worldPos` copies from a dead object without crashing) — keep TTLs short or clean anchors on despawn.
4. **Multiple bots seeking one persona.** No exclusivity/claim on talk targets — `cellClaimed`/`nearestFreeUnclaimed` gate seats/spawns only (pathfinding.js L187–211). Two bots can pick the same adjacent cell and both `talk` concurrently; Separation keeps them ≥0.8 u apart so it degrades acceptably, but "one speaker at a time" would be new (small) behavior, not existing plumbing.
5. **Cross-entity anchor fade semantics.** Owner-agent `_labelDist` drives bubble fade/declutter row while the anchor point is the target's (bubbles.js L272/L389). Only matters if #5 anchors bubbles to the persona from a bot's record; emitting on the persona's own record (persona-as-agent) sidesteps it.
6. **Conversation pacing.** `seek` `talk` holds 6–14 s then returns to `idle`; multi-turn dialogue needs a re-trigger per message — the `message.delta` per-event re-fire pattern already does this. Bubble caps (2/agent, dedupe, 26–92 char clamps) bound spam from a chatty user.
7. **Perf: no concern.** A* on a 16×12 grid with a linear-scan open list — the code itself notes "easily fast enough" (pathfinding.js L74–75); `findPathToTarget` runs A* once per adjacent cell (≤4). Per-seek pathfinding is negligible. `separateAgents` is O(n²×8)/frame; `anchorPass` does one throttled occlusion raycast per agent per frame. Roster-scale costs only.

## 5. New plumbing needed? — explicit statement

**No.** Beyond reusing `AgentBehavior` (incl. the existing `talk` seek kind) + `OL.pathfinding` (`pathFor`/`findPathToTarget`) + `Separation.apply` + `OL.bubbles.setBubble`/`BubbleAnchor`, #5 needs only feature-level glue in the chat/event layer:
- goal-cancel/retarget policy when the persona despawns or moves (risk #2/#3),
- optionally a talk-target claim if one-speaker-at-a-time is wanted (risk #4).

If #3 lands the persona **as an agent**, none of the four subsystems require internal changes; the message.delta walk-to-agent flow is the template. #5 can be unblocked immediately once #3 defines the persona's entity shape.

---
*Evidence files: bubbles.js (489 L), agents.js (703 L), pathfinding.js (346 L), app.js L960–1134, roster.js, tests/check.mjs §26, qa/bubble-anchor/unit_anchor_test.mjs, docs/FUTURE-FEATURES.md §3/§5, docs/REFACTOR-PLAN.md L96–128, docs/AGENT-BEHAVIOR.md. Tests re-run 2026-12-10: all green.*