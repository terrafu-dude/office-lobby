# Office-Lobby Refactor Plan

Status: DRAFT (awaiting approval) · Target: modularize + optimize code & docs, and
**redesign the feature set so it's designed in** (not bolted on).

## 1. Goals / Non-goals

**Goals**
- Break the 6k-line `app.js` monolith into clear modules with explicit interfaces.
- Redesign the feature set around designed-in contracts (behaviors, interactions,
  camera modes, bubble anchoring) so the current bug classes can't recur.
- Optimize the render loop and asset handling.
- Restructure documentation to match the new architecture.
- Keep `tests/check.mjs` green at every step; each phase ships as small tickets,
  each committed → merged to main → pushed (per project workflow).

**Non-goals**
- No new gameplay features (those are separate tickets).
- No visual redesign (keep the current voxel/retro look).
- No change to the dashboard hosting contract (`entry.js` iframe + `/dashboard-plugins/office-lobby/web/...` route).

## 2. Review findings (current state)

| File | Lines | Role |
|---|---|---|
| `dashboard/web/app.js` | 6,047 | Monolith: everything (see below) |
| `dashboard/web/source.js` | 903 | Roster / data source |
| `dashboard/web/objects.js` | 849 | Furniture recipes + object state machine |
| `tests/check.mjs` | 635 | 124 checks |
| `dashboard/web/crew.js` | 217 | Crew mapping / model resolve |
| `dashboard/web/vendor/three.min.js` | 7 | Vendored three.js (UMD) |

`app.js` contains, in one IIFE closure (~272 functions):
- Config/prefs/localStorage, renderer/scene/camera, lights, materials, contact shadows
- "Retro chrome": chiptune SFX, CRT overlay, boot splash, toasts
- Floor/walls/furniture layout + persistence, wall-mount placement, undo/redo
- **Voxel model catalog (~500 lines, ~671–1167)**
- A* pathfinding, blocked-cell set, minimum-separation
- Agents: movement, poses (sit/stand/roam), role palette, name labels
- **Voxel Foundry cast + crew selection (~450 lines, ~1632–2089)**
- Live roster sync, seats/seat markers

**Loading:** plain `<script>` tags in `index.html` (three → source → crew → objects → app).
No build step, no ES modules. Scene is hosted in a dashboard iframe (`entry.js`) and also
runs standalone.

**Docs:** `README.md` (98), `docs/OBJECTS.md` (212), `docs/CREW.md` (116). No architecture doc.

**Why the bugs happened:** sit-alignment, clipping, floating bubbles, and camera-lock are all
features that were added as inline branches with no shared contract — e.g. sitting had no
"seat anchor" concept, bubbles had no "agent anchor" concept, camera follow had no
"input interrupts follow" concept. The refactor gives each a designed-in home.

## 3. Target architecture

Two viable module systems (decision needed — see §6):

- **Option A — Namespace modules (recommended default):** keep the no-build, plain-`<script>`
  constraint. Each module is an IIFE that attaches to a single `OL` namespace
  (`OL.core`, `OL.world`, `OL.agents`, …). Files load in dependency order. Zero risk to the
  standalone/file:// path; smallest diff.
- **Option B — ES modules:** cleaner imports/exports, tree-shakeable, but requires the scene
  to always be served over HTTP (breaks `file://` standalone) and `<script type="module">`.
  Choose only if standalone-via-file:// is not a requirement.

Target module map (same file split under either option):

```
web/
  vendor/three.min.js        (unchanged)
  core.js        config, prefs, renderer/scene/camera bootstrap, lights, materials, loop
  world.js       floor, walls, furniture layout+persist, wall mounts, grid helpers, blocked set
  catalog.js     voxel model catalog (~500 lines extracted)
  pathfinding.js A*, blocked cells, minimum-separation/steering
  agents.js      agent lifecycle, movement, poses (sit/stand/roam), role palette, name labels
  seats.js       seat assignment + seat markers + sit anchoring        (design-in: sit)
  crew.js        (existing) crew catalog/mapping/model resolve + cast animation
  bubbles.js     chat/thinking bubbles, agent-anchored billboards     (design-in: bubbles)
  camera.js      orbit controls, follow mode + input-interrupt, framing (design-in: camera)
  chrome.js      SFX, CRT, boot splash, toasts
  roster.js      live roster sync, message log
  objects.js     (existing) furniture recipes + object state machine
  source.js      (existing) roster/data source
  ui.js          panels, design catalog, objects/crew settings editors
  app.js         slim orchestrator: boot order + wiring only (target < 400 lines)
```

**Designed-in feature contracts (the "design it in" part):**
- `AgentBehavior` — pluggable state (idle/roam/sit/seek) with explicit enter/update/exit;
  sitting resolves a **seat anchor** (chair/sofa slot) so poses always land on the seat.
  Landed in T2.1 (t_5e3ab562) — contract detail in `docs/AGENT-BEHAVIOR.md`.
- `Separation` — steering/min-distance pass so no two agents overlap (formalizes the
  t_969857e7 fix as a designed-in system, not a patch). Landed in T2.2 (t_41e66aaf):
  `OL.pathfinding.Separation` — claim registry (`isCellClaimed`/`nearestFreeUnclaimed`),
  seated/seatSnap exclusion (`excludes`), per-frame pass (`apply`) + furniture-safe `nudge`.
- `BubbleAnchor` — every bubble is bound to an agent ref + offset, updated per frame;
  occlusion raycast shared. Landed in T2.3 (t_9c0163d6): `OL.bubbles.BubbleAnchor` —
  `bind(target, offsetY)` stamps every bubble record with an entity-referenceable target
  (future: user persona), `worldPos()` resolves anchors per frame, and wall occlusion runs
  as one shared per-frame pass (`anchorPass` → `visibleAt`), never per bubble.
- `CameraMode` — `orbit` vs `follow`; any user pointer/drag input flips follow→orbit
  automatically (formalizes the camera-lock fix). Landed in T2.4 (t_551e7484):
  `OL.camera.CameraMode` — frozen `orbit`/`follow` states with a derived `mode`
  accessor (follow state is the single source of truth, no drift); `setMode` /
  `setFollow` are the only arming entries and always sync the FOLLOW toggle;
  `breakFollow` is the single follow→orbit transition — every user gesture path
  (drag, wheel, keyboard pan/rotate/zoom) plus preset/focus/QA-pose releases
  route through it, each interrupting before any early return, so no gesture can
  leave the camera stuck in follow.
- `ObjectInteraction` — tools→objects routing with a first-wins claim contract.
  Landed in T2.5 (t_edb1835b): `OfficeObjects.ObjectInteraction` — the claim
  registry is the single arbiter of object-instance ownership (`claim()` the only
  way to take an instance, `release()` the only way to give it back; first wins,
  holder-only release); app.js bridges it as a read-only `toolClaims` view and
  every tool→object route claims/releases through the contract (one claim gate in
  `routeToolStart`, unreachable routes give the claim back). Claims carry the
  tool that produced them — the seam a future tool→state rule engine consumes.

**Forward-compatibility (future features — see `docs/FUTURE-FEATURES.md`, NOT current scope):**
Phase-2 contracts are shaped so later features slot in without re-architecting the core:
- Object recipes carry **named states + frame-cycle animation** as data (voxel editor, multi-state
  objects); `ObjectInteraction` grows a **tool→state rule engine**, not just routing.
- `AgentBehavior` is **configurable per agent** + **agenda-driven** (event queue), and the
  **simulation/event model is separated from rendering** — enabling timeline playback + idle
  activities (coffee / lounge / nap).
- Appearance sits behind an **`AvatarBuilder` seam** (composable parts) so an **agent designer**
  (hair / accessories / proportions) can slot in later.
- Chat/seek behavior is **entity-targetable** (can target the **user persona**, not just a label).
- A **stats/telemetry layer** over a rich event schema (steps / tool-calls / tokens / time) — ready
  for RPG stat cards + an "office manager" achievements system later.

## 4. Phased plan (each phase = small tickets; each ticket committed/merged/pushed)

**Phase 0 — Safety baseline**
- T0.1: git bundle backup of main; confirm check.mjs green; screenshot current behavior
  (sit/stand/bubbles/camera) as the visual baseline.

**Phase 1 — Mechanical module extraction (NO behavior change)**
- T1.1: extract `catalog.js` (~500 lines) — biggest, lowest-risk win.
- T1.2: extract `chrome.js` (SFX/CRT/boot/toasts).
- T1.3: extract `pathfinding.js` (A*/blocked/separation).
- T1.4: extract `camera.js` (orbit/framing/follow) — behavior-preserving.
- T1.5: extract `seats.js` + `bubbles.js`.
- T1.6: extract `agents.js` + `roster.js`; shrink `app.js` to orchestrator (<400 lines).
- Each: check.mjs green + screenshot diff = no visual regression.

**Phase 2 — Design-in feature contracts (behavior fixes + interfaces)**
- T2.1: `AgentBehavior` + seat-anchor sitting (fixes sit-on-chair by design).
- T2.2: `Separation` steering system (formalizes clipping fix).
- T2.3: `BubbleAnchor` agent-attached bubbles (fixes floating bubbles).
- T2.4: `CameraMode` with input-interrupt (fixes camera lock).
- T2.5: `ObjectInteraction` claim contract cleanup.

**Phase 3 — Optimization**
- T3.1: render-loop pass — cache per-frame allocations, share materials/geometries.
- T3.2: catalog lazy-load + dispose unused GLBs.
- T3.3: throttle occlusion raycasts / label fade culling.

**Phase 4 — Documentation**
- T4.1: `docs/ARCHITECTURE.md` (module map, data flow, load order).
- T4.2: per-module doc headers + `docs/FEATURES.md` (the design-in contracts).
- T4.3: README refresh + `docs/OBJECTS.md`/`CREW.md` cross-links.

**Phase 5 — Testing**
- T5.1: extend check.mjs with per-module load/order + contract smoke checks.

## 5. Sequencing vs. the in-flight bug tickets

The 4 bug tickets (t_d809022f sit, t_969857e7 clip, t_8f11daaf bubbles, t_d4dfeb5d camera)
are being fixed on the **current** architecture now (t_969857e7 already landed as a patch).
Two options:
- **(a) Let the bug fixes land first**, then the refactor redesigns those subsystems on top
  (recommended — ships user-visible fixes immediately, refactor builds on stable ground).
- **(b) Pause the bug tickets** and fold them into Phase 2 (slower to ship, but avoids
  patch-then-redo churn).

## 6. Decisions (locked — override anytime)
1. **Module system: Option A — namespace modules (`OL.*` IIFEs).** Keeps the no-build step and
   the standalone/file:// path working; smallest, lowest-risk diff. (ES modules remain a later
   option if standalone-via-file:// is ever dropped.)
2. **Sequencing: bugs-first.** The 4 in-flight bug tickets ship on the current architecture;
   the refactor then redesigns those subsystems on stable ground (Phase 2 formalizes the fixes).
3. **Phase 3 (optimization): in scope**, scheduled after the design-in contracts land.

## 7. Future direction (documented, NOT current scope)
See `docs/FUTURE-FEATURES.md`: built-in voxel editor (multi-state objects), tool→world-state rules,
user persona + direct control, agent designer (avatar editing), bots seeking the persona to talk,
event timeline + per-agent agenda simulation, RPG stat cards, and an "office manager" achievements
system. The Phase-2 contracts above are kept forward-compatible with all of these so they can be
added later without re-architecting the core.