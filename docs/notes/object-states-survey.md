# Object-states survey — current object recipe & ObjectInteraction surface

Task: `t_e4455be6` · Date: 2026-12-10 · Repo: `/opt/data/plugins/office-lobby`
Purpose: inventory everything that would have to change for **states-as-data**
(FUTURE-FEATURES §1 "Built-in voxel editor", and the held §2 "Tool → world-state
rules" that depends on it). Every claim below cites a file path and a symbol.
Line numbers are from the working tree at survey time; symbols are the stable
anchors.

---

## 0. What exists today (baseline)

The object system shipped across epic `t_790f4afc` (cards A–F), documented in
`docs/OBJECTS.md`. Three pieces matter here:

| Piece | File | Symbol |
|---|---|---|
| Runtime state machine + animation recipes | `dashboard/web/objects.js` | `window.OfficeObjects` (IIFE) |
| Bindings / state config (schema v1) | `dashboard/web/assets/object-config.json` | — |
| Validation | `tests/check.mjs` section 5 | `validateObjectConfig` mirror |
| Claim/release contract (T2.5) | `dashboard/web/objects.js` | `ObjectInteraction` |
| Tool→object routing | `dashboard/web/app.js` | `routeToolStart` / `endToolCall` |

The runtime today is a **closed 3-state machine** (`idle → interacting → active`)
with **procedural** animation recipes (hinge rotation, emissive pulse,
canvas-texture screens). There is **no** named-state-machine-as-data and **no**
frame-cycle concept yet — both are what §1 asks for.

---

## 1. Where an object TYPE is defined today

### 1a. Recipe / catalog definitions

- **`dashboard/web/assets/object-config.json`** — the object *recipe* file
  (schema v1). Top level `{ version: 1, objects: { <key>: {...} } }`. Each
  object has:
  - `label` (string)
  - `match` — `{ catalogId }` (preferred) or `{ role }` fallback
  - `tools` — array of Hermes tool names routed to this object
  - `states` — **keyed by the three closed state names** `idle` / `interacting`
    / `active`, each `{ anim?, screen?, duration? }`
  - Today exactly **3 objects** are defined: `computer` (tools: `["terminal"]`),
    `door` (tools: `[]`), `tv` (tools: `[]`).
- **`dashboard/web/assets/catalog/catalog.json`** — the *model* catalog
  (geometry/source of each placeable type). Loaded by
  `dashboard/web/catalog.js` → `loadCatalog()` from `CATALOG_BASE = 'assets/catalog/'`
  (`catalog.js:10`). This is the list the editor's model picker is built from
  (`app.js:72` `pendingType` seeds from `CATALOG.models[0]`).
- **`dashboard/web/catalog.js`** — turns catalog entries into placeable types:
  - `registerTypes(types)` (`catalog.js:199`) — populates `MODEL_BY_TYPE[type]`
    (`catalog.js:203`). **This is the single registration seam** a user-created
    type would have to flow through.
  - `buildModelItem(item)` (`catalog.js:135`) — reads `MODEL_BY_TYPE[item.type]`
    (`catalog.js:137`); unknown type → placeholder.
  - `PLACEHOLDER_COLORS` (`catalog.js:32`) — per-type fallback color map.
  - `tintScreens(root, type)` (`catalog.js:169`) — per-type screen tinting.

### 1b. Voxel / frame assets

- **Object geometry is GLB, not voxel frames.** Models live under
  `dashboard/web/assets/catalog/models/` and are referenced by `catalog.json`
  `url`. There is **no per-object frame-cycle asset** today.
- **Screens** (`off`/`idle`/`typing`/`busy`) are **procedural canvas textures**,
  defined in `objects.js` `SCREEN_DEFS` (`objects.js:101`) and driven by
  `setScreenMode(inst, mode)` (`objects.js:653`). Not data, not frames.
- **Animations** are procedural JS recipes only (decision **D4** in
  `docs/OBJECTS.md`): hinge tween (`startPose`, `door_open`/`door_close`),
  emissive pulse (`startPulse`/`applyPulse`), recognized no-pose `screen_busy`.
  Vocabulary is the closed object `KNOWN_ANIMS` (`objects.js:417`):
  `{ door_open, door_close, pulse, screen_busy, none }`.
- **Crew characters** (the only true voxel/clip assets) are separate:
  `dashboard/web/assets/crew/*.json` + GLBs, loaded by `app.js` `loadCrew()`
  (`app.js:300`) via `window.Crew`. These are *agents*, not objects — but they
  are the precedent for "named clip playback" if frame cycles ever become clips.

**Implication for §1:** a "frame cycle" is a genuinely new asset class. The
nearest existing precedent is the crew GLB clip rig (`Crew.load` + named clips),
not the object screen/pose system.

### 1c. Hardcoded enum/list of object types (the closed lists)

These are the literal type/state vocabularies. All are **duplicated in three
places** (runtime, UI, tests) — a known drift hazard:

| Closed list | Runtime | UI | Tests |
|---|---|---|---|
| State names `idle/interacting/active` | `objects.js` `STATES` (`objects.js:73`) | `ui.js` `OBJ_STATES` (`ui.js:165`) | `check.mjs` (section 5 mirror) |
| Anim names | `objects.js` `KNOWN_ANIMS` (`objects.js:417`) | `ui.js` `OBJ_KNOWN_ANIMS` (`ui.js:166`) | `check.mjs` |
| Screen modes | `objects.js` `SCREEN_DEFS` (`objects.js:101`) | `ui.js` `OBJ_KNOWN_SCREENS` (`ui.js:167`) | `check.mjs` |

Also a closed **furniture type** enum: `dashboard/web/world.js` `FURNITURE_TYPES`
(`world.js:153`), and the default layout literals `DEFAULT_LAYOUT`
(`world.js:291`) / `MODEL_LAYOUT` (`world.js:324`) which name concrete types
(`desk`, `sofa`, `computer`, `door`, `tv`, …).

---

## 2. ObjectInteraction & the T2.5 claim/release contract

Spec: kanban attachment `t_86c347e3/object-interaction.md`; landed in commit
`8267f2f` (referenced by `docs/FUTURE-FEATURES.md` §2). Implementation:
`dashboard/web/objects.js`.

### 2a. The contract surface

`ObjectInteraction` (`objects.js:303`) exports four members:

```js
const ObjectInteraction = {
  claim: claimObject,        // objects.js:270
  release: releaseObject,    // objects.js:282
  holderOf: holderOfObject,
  view: claimView,           // objects.js:294 (has() + iterator)
};
```

**Claim record shape** (`claimObject`, `objects.js:270`):

```js
rec = { agent: agentName, tool: toolName|null }
claims.set(instanceId, rec)          // claims: Map at objects.js:268
return { id: instanceId, agent: rec.agent, tool: rec.tool }
```

- **First-wins:** if `claims.get(id)` exists and `held.agent !== agentName`,
  `claimObject` returns `null` (second caller loses).
- **Re-claim by same agent** returns the existing record (idempotent).
- **`releaseObject(id, agentName)`** deletes only when the holder matches;
  returns `false` otherwise.
- **`claimView`** exposes `has(id)` and iterates `[id, agent]` pairs — it does
  **not** expose `tool` to iterators.

### 2b. What callers pass / where state is read

- **`app.js:809-810`** — `objectInteraction = window.OfficeObjects.ObjectInteraction`;
  `toolClaims = objectInteraction.view` (the read-only Map app.js keys on).
- **`app.js:854`** — `routeToolStart` calls
  `objectInteraction.claim(id, a.def.name, d.tool)`. **This is the one place a
  named-state field would first be threaded in**: the claim is created here, at
  the moment a tool binds to an object.
- **`app.js:878`** — unreachable fallback calls `objectInteraction.release(id, …)`.
- **`app.js:824-832`** — `releaseToolClaim(agent, toIdle)` calls
  `objectInteraction.release(t.id, agent.def.name)` then, if `toIdle`,
  `OfficeObjects.setState(t.id, 'idle')`.
- **`app.js:994-1003`** — `tool.start` event → `routeToolStart(toolA, d)`.
- **`app.js:1004-1011`** — `tool.end` event → `endToolCall(endA, d)`.
- **`app.js:956-959`** — `agent.state` telemetry is suppressed while
  `a.toolInst` is held (the claim keeps the agent owned by the tool route).

### 2c. Where a named-state field must be threaded

The claim record is the natural carrier — §2 of FUTURE-FEATURES says so
explicitly: *"Claims already carry the tool that produced them. #2 extends that
seam from 'route to object' to 'route to object **and drive a state**.'"*

Concrete threading points, in order:

1. **`objects.js` `claimObject` (`objects.js:270`)** — add a `state` (or
   `namedState`) field to `rec` and to the returned object. Optionally accept a
   target state argument: `claimObject(instanceId, agentName, toolName, state)`.
2. **`objects.js` `claimView` (`objects.js:294`)** — the iterator currently
   yields `[id, agent]`; a rule engine reading "what state is this object in /
   who drove it" needs `tool` + `state` exposed. Extend the yielded tuple or add
   a `record(id)` accessor.
3. **`app.js` `routeToolStart` (`app.js:844`)** — pass the desired state through
   to `claim` (today it only passes `d.tool`), and after a successful claim,
   drive `OfficeObjects.setState(id, <state>)` instead of the hardcoded
   `'interacting'` (currently set at `app.js:862` for the seated path and via
   `arriveAtGoal` for the walk path).
4. **`objects.js` `setState` (`objects.js:375`) / `enterState` (`objects.js:389`)**
   — today `setState(instanceId, state)` only accepts the three closed names and
   `enterState` dispatches on `config.objects[key].states[state]`. For
   states-as-data these must resolve an **arbitrary named state** from the
   recipe's state map (see §5 schema).
5. **`app.js` `endToolCall` (`app.js:895`)** — release path already idles the
   object via `releaseToolClaim(a, true)`; with named states the "return to"
   state should come from the recipe (e.g. `initialState`), not a hardcoded
   `'idle'` (`app.js:830`).

---

## 3. How tool calls & sim actions bind to objects today

### 3a. The binding chain (tool.start → object state)

1. **Config binding:** `object-config.json` `objects.<key>.tools` lists tool
   names. `objects.js` `objectForTool(toolName)` (`objects.js:260`) scans
   `config.objects` for a key whose `tools` contains the name → returns the key.
2. **Instance selection:** `objects.js` `nearestFreeInstance(objKey, fromCell)`
   (`objects.js:846`) — nearest **idle** instance of that key (Chebyshev
   distance, tie-break by lower id). Only `state === 'idle'` instances qualify.
3. **Claim:** `app.js:854` `objectInteraction.claim(id, agent, tool)`.
4. **Route:** `app.js:844` `routeToolStart` — if seated at the instance, stay
   seated and `setState(id,'interacting')` (`app.js:862`); else walk via
   `findPathToTarget` and set `walkGoal/intent/interactTarget` with
   `kind:'tool'` (`app.js:885-887`).
5. **Arrive → state:** `agents.js` `arriveAtGoal` drives the object into
   `interacting`; `objects.js` `tick` (`objects.js:817`) auto-advances
   `interacting → active` when the one-shot timer expires (`objects.js:821-826`).
6. **tool.end → idle:** `app.js:895` `endToolCall` → `releaseToolClaim(a, true)`
   → `setState(id,'idle')` (`app.js:830`).

### 3b. What a "state → tool call" link would attach to

- **The `tools` array on the recipe** (`object-config.json`) is today a flat
  *tool → object* map with **no state dimension**. A "state → tool" rule (§2)
  attaches to the **claim record** (`{agent, tool, state}`) and to the recipe's
  **state map** (`states.<name>`), evaluated at the `tool.start` hook in
  `app.js:994`.
- **`agents.js` goal kinds** are a closed set: `tool`, `door`, `talk`, `seat`,
  `rest`, `wander` (see `intentFor`, `agents.js:382`, and `doorGoalFor`,
  `agents.js:340`). A new "drive object state" action would be a new goal kind
  or a field on the existing `tool` goal.
- **Hardcoded object-id lookups** already bypass the recipe system:
  `agents.js:342` `nearestFreeInstance('door', …)`, `agents.js:396`
  `interactableById('lobby')`, `agents.js:401`
  `interactableById(writing ? 'typewriter' : 'desk')`. These name **concrete
  object keys** in code — they will not pick up user-created types.

### 3c. Seating & door coupling (adjacent hardcoded bindings)

- `seats.js` `isSeatableItem(item)` (`seats.js:32`) — closed type list deciding
  what is seatable; `SEAT_SURFACE_LOCAL` (`seats.js:267`), `seatSurfaceFor`
  (`seats.js:273`), `snapLoungeSofa` (`seats.js:342`) are keyed to specific
  types.
- `agents.js` door visit: `doorGoalFor` (`agents.js:340`) hardcodes the `'door'`
  key; `scheduleDoorClose` (`agents.js:635-636`) keys off `agent.doorInst`.

---

## 4. Hardcoded / closed-type assumptions (enumerated)

These must be removed or made data-driven for **user-created object types**
(FUTURE-FEATURES §1: "the catalog must anticipate user-created object types
(not a fixed hardcoded list)").

### A. Closed state/anim/screen vocabularies
1. `objects.js` `STATES = ['idle','interacting','active']` (`objects.js:73`) —
   the runtime only recognizes these three; `setState`/`enterState` reject others.
2. `objects.js` `KNOWN_ANIMS = { door_open, door_close, pulse, screen_busy, none }`
   (`objects.js:417`) — `playAnim` no-ops unknown anims (`objects.js:421-428`).
3. `objects.js` `SCREEN_DEFS` (`objects.js:101`) — closed screen-mode set.
4. `ui.js` `OBJ_STATES` (`ui.js:165`), `OBJ_KNOWN_ANIMS` (`ui.js:166`),
   `OBJ_KNOWN_SCREENS` (`ui.js:167`) — **duplicate** closed lists in the editor.
5. `tests/check.mjs` section 5 — **third duplicate** of the same lists (mirror
   of `validateObjectConfig`).
6. `ui.js` `validateObjectConfig` (`ui.js:191`) — enforces `cfg.version !== 1`
   (`ui.js:195`) and requires **all three** `OBJ_STATES` present per object
   (`ui.js:212-214`), plus the "screen on ANY state ⇒ screen on ALL states"
   rule (`ui.js:224-228`). This validator is the gate that would reject a
   user-created recipe with custom states.

### B. Closed type/recipe lists
7. `world.js` `FURNITURE_TYPES` (`world.js:153`) — closed furniture type enum.
8. `world.js` `DEFAULT_LAYOUT` (`world.js:291`) / `MODEL_LAYOUT` (`world.js:324`)
   — default layout literals naming concrete types.
9. `catalog.js` `PLACEHOLDER_COLORS` (`catalog.js:32`), `tintScreens`
   (`catalog.js:169`) — per-type maps that assume a known type set.
10. `catalog.js` `registerTypes` (`catalog.js:199`) — the registration seam, but
    today fed only from the shipped `catalog.json`; no path for user-created
    types to enter `MODEL_BY_TYPE`.

### C. Hardcoded object-key references in behavior code
11. `agents.js:342` `nearestFreeInstance('door', …)` — literal `'door'`.
12. `agents.js:396` `interactableById('lobby')`; `agents.js:401`
    `interactableById(writing ? 'typewriter' : 'desk')` — literal keys.
13. `agents.js` `WRITING_RE` (`agents.js:380`) — task-title regex that decides
    desk-vs-typewriter; a content heuristic baked into behavior.
14. `seats.js` `isSeatableItem` (`seats.js:32`) + `SEAT_SURFACE_LOCAL`
    (`seats.js:267`) — closed seatable-type list.
15. `app.js:830` `setState(t.id, 'idle')` and `app.js:862`
    `setState(id, 'interacting')` — hardcoded target state names in the routing
    path (would become recipe-driven `initialState`/claim-state).

### D. Serialized fixtures / snapshots
16. `qa/refactor-catalog/before_state.json` and `qa/refactor-catalog/after_state.json`
    — serialized object-config snapshots used by QA; they encode the **v1
    schema and the 3 closed states**. Any schema change (v2, named states) must
    update or re-baseline these fixtures.
17. `tests/check.mjs` fixtures (`fixtures/hermes-sample.json` and the section-5
    config checks) — assert the closed state/anim/screen sets.

### E. UI pickers
18. `ui.js` `observedToolOptions()` (`ui.js:240`) + `addToolBinding`
    (`ui.js:252`) — the Objects-editor tool dropdown is the **union of tools
    observed via `tool.start` this session** (`app.js` `seenToolNames`,
    `app.js:814-822`) plus currently-bound tools. It is closed to *observed*
    tools, not to a declared tool registry — a user-created object binding a
    never-observed tool would not appear.
19. `app.js:72` `pendingType` seeds the placement picker from
    `CATALOG.models[0]`; the model picker is built from the shipped catalog
    only (no user-type entry point).

---

## 5. Proposed insertion points & schema sketch

### 5a. Named-state machine as data (schema v2 sketch)

Extend `object-config.json` so `states` is an **open, named map** (any keys),
each state a data record, plus an explicit `initialState` and optional
transitions. This keeps backward compatibility (v1's three keys remain valid
state names) while allowing arbitrary names.

```jsonc
{
  "version": 2,
  "objects": {
    "computer": {
      "label": "computer",
      "match": { "catalogId": "Misc/Electronics/Foundry_Misc_PC_01" },
      "tools": ["terminal"],
      "initialState": "idle",                 // NEW: where release returns to
      "states": {                             // OPEN map — keys are arbitrary
        "idle":    { "anim": "none",        "screen": "idle" },
        "in_use":  { "anim": "screen_busy", "screen": "busy" },
        "error":   { "anim": "pulse",       "screen": "off", "duration": 0.8 }
      },
      "transitions": {                        // NEW (optional): data-driven edges
        "idle":   { "on": "terminal", "to": "in_use" },
        "in_use": { "on": "tool.end", "to": "idle" }
      }
    }
  }
}
```

### 5b. Frame-cycle animation (schema v2 sketch, same file)

A state may cycle voxel frames. Frames are a **new asset class** (§1b) — a list
of frame refs + playback params. Sketch:

```jsonc
{
  "version": 2,
  "objects": {
    "microwave": {
      "label": "microwave",
      "match": { "catalogId": "…/Microwave_01" },
      "tools": [],
      "initialState": "off",
      "states": {
        "off":            { "frameCycle": null },
        "open":           { "frameCycle": "open_idle", "duration": 1.2 },
        "rotating_heating": {
          "frameCycle": "heat_spin",          // refs a frame cycle below
          "loop": true
        }
      },
      "frameCycles": {                        // NEW: named frame-cycle registry
        "open_idle": {
          "frames": ["assets/objects/microwave/open_0.vox",
                     "assets/objects/microwave/open_1.vox"],
          "fps": 6, "loop": true
        },
        "heat_spin": {
          "frames": ["assets/objects/microwave/spin_0.vox",
                     "assets/objects/microwave/spin_1.vox",
                     "assets/objects/microwave/spin_2.vox"],
          "fps": 12, "loop": true
        }
      }
    }
  }
}
```

### 5c. Where each insertion lands (file → symbol)

| Change | File | Symbol / location |
|---|---|---|
| Open named-state map + `initialState` + `transitions` | `assets/object-config.json` | schema (bump `version` to 2) |
| `frameCycles` registry + frame loader | `assets/object-config.json` + new `objects.js` runtime | new `playFrameCycle`/`stopFrameCycle` beside `playAnim` (`objects.js:419`) |
| Resolve arbitrary state name | `objects.js` | `setState` (`objects.js:375`), `enterState` (`objects.js:389`) — read `config.objects[key].states[name]` instead of the closed `STATES` |
| Drop closed `STATES` guard | `objects.js` | `STATES` (`objects.js:73`) → derive from recipe |
| Claim carries state | `objects.js` | `claimObject` (`objects.js:270`) add `state` to `rec` |
| Claim view exposes tool+state | `objects.js` | `claimView` (`objects.js:294`) |
| Route drives recipe state | `app.js` | `routeToolStart` (`app.js:844`), `endToolCall` (`app.js:895`), `releaseToolClaim` (`app.js:824`) |
| Validator accepts v2 / open states | `ui.js` | `validateObjectConfig` (`ui.js:191`) — relax the "all three states" rule (`ui.js:212`) and version gate (`ui.js:195`) |
| Editor lists recipe states, not closed sets | `ui.js` | `OBJ_STATES`/`OBJ_KNOWN_ANIMS`/`OBJ_KNOWN_SCREENS` (`ui.js:165-167`) → read from config |
| User types enter the catalog | `catalog.js` | `registerTypes` (`catalog.js:199`) — add a user-type registration path |
| Replace literal object keys | `agents.js` | `doorGoalFor` (`agents.js:340`), `intentFor` (`agents.js:382`), `WRITING_RE` (`agents.js:380`) |
| Re-baseline fixtures | `qa/refactor-catalog/*.json`, `tests/check.mjs` §5 | — |

### 5d. Minimal viable slice for §1a (states-as-data only)

If frame cycles are deferred, the **smallest** unblock for §2 is:
1. `object-config.json` v2 with open `states` + `initialState` (§5a).
2. `objects.js` `setState`/`enterState` resolve any recipe state name (§5c).
3. `claimObject` carries `state`; `claimView` exposes it (§5c).
4. `routeToolStart`/`endToolCall` drive recipe states instead of hardcoded
   `'interacting'`/`'idle'` (§5c).
5. `validateObjectConfig` + the three duplicated lists read from config (§5c).

That gives §2's unblock criteria (a) and (b): states-as-data on `main`, and the
state model exposing "read current state / request transition / observe".

---

## 6. Open questions

1. **Frame-cycle asset format.** §1b shows no frame assets exist. Are frames
   `.vox` voxel files, sprite sheets, or GLB clips (crew precedent)? The schema
   in §5b assumes a frame-list + fps; the loader must match whatever the voxel
   editor (§1) emits.
2. **State transitions: data vs code.** §5a sketches declarative
   `transitions` (tool → state edges). §2 wants a rule engine layered on the
   claim contract. Should transitions live **on the recipe** (per object) or in
   a **separate rule table** (§2 "rules stored as configurable data")? The two
   must not duplicate the same edge.
3. **Back-compat / versioning.** `validateObjectConfig` hard-gates
   `version !== 1` (`ui.js:195`). Do v1 configs keep loading (migrate on read),
   or is this a hard cut? `qa/refactor-catalog/*.json` fixtures encode v1.
4. **User-type persistence.** The dashboard is **static with no disk-write
   channel** (`app.js:206-214` comment). User-created types/recipes must
   persist via a localStorage overlay (like `OVERRIDE_KEY`
   `hermes-office-object-config-v1`, `objects.js:67`, and crew/seats keys) or a
   new write path. Which?
5. **Tool registry vs observed tools.** The editor dropdown is closed to
   session-observed tools (`observedToolOptions`, `ui.js:240`). For user-created
   objects to bind arbitrary tools, is there a declared tool registry to seed
   from, or does the picker stay observation-driven?
6. **Hardcoded object keys.** `agents.js` names `'door'`, `'lobby'`,
   `'typewriter'`, `'desk'` literally (§4.C). Do these become recipe-driven
   (e.g. `match.role`/tags) or stay as built-in specials? This decides whether
   user-created types can participate in door/writing/seat behaviors.
7. **`nearestFreeInstance` idle-only gate.** It only returns `state === 'idle'`
   instances (`objects.js:851`). With richer named states, "free" may need to be
   recipe-defined (e.g. any non-`active` state), not just the literal `idle`.

---

## 7. Acceptance-criteria self-check

- [x] Report exists (`docs/notes/object-states-survey.md`).
- [x] Every claim cites a file path + symbol (line numbers given as anchors).
- [x] ≥1 concrete schema sketch for a named state (§5a) and a frame cycle (§5b).
- [x] Hardcoded-type list **enumerated** (§4.A–E, 19 items), not just described.