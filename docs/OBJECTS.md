# Objects — interaction/animation system

Config-driven object states for the office scene: furniture can animate
(opening door, busy screen) and agents can seek objects bound to the tool
they are calling. Built across epic `t_790f4afc` (cards A–F); this document
covers the pieces delivered by cards A (runtime) and B (config + validation
+ docs).

| Piece | File |
|---|---|
| Runtime (state machine + animation recipes) | `dashboard/web/objects.js` (IIFE, `window.OfficeObjects`) |
| Bindings / state config | `dashboard/web/assets/object-config.json` (schema v1) |
| Validation | `tests/check.mjs` section 5 (`node tests/check.mjs`) |
| Screen visuals (off/idle/typing/busy) | card C (future) — `screen` fields are parsed, inert today |
| Tool-call → object-seeking routing | card D (future) — `tools` lists are parsed, routing not wired yet |

## Binding decisions (D1–D6, umbrella plan — do not re-decide)

- **D1 — new module**: `dashboard/web/objects.js`, script tag in `index.html`
  before `app.js`. app.js integration stays minimal: instance
  register/unregister hooks at the `furnitureGroups` add/remove points,
  `OfficeObjects.tick(dt)` in the render loop, routing in the
  `tool.start`/`tool.end` handler (card D).
- **D2 — config file**: `dashboard/web/assets/object-config.json`, schema v1
  (below). `match` = catalogId (preferred) or role fallback. `tools` = Hermes
  tool names routed to this object (empty = ambient/idle only). Multiple
  instances of a type: routing picks the nearest free instance. `active`
  lasts until `tool.end`.
- **D3 — state machine**: per placed instance,
  `idle → interacting (one-shot) → active (holds) → idle`.
- **D4 — recipes are procedural JS only** (hinge rotation, emissive pulse,
  canvas-texture screens). No new voxel data in this epic; third-party
  originals untouched; CC0-only additions.
- **D5 — routing rules**: on `tool.start`, the agent walks to the nearest
  free bound instance (talk-walk precedent), enters `interacting`, object →
  `active`; on `tool.end`, object → `idle`, agent resumes its prior goal.
  One agent per object; busy/unreachable → current in-place behavior. A
  seated agent at its own desk stays seated (`sit_type`).
- **D6 — tests**: `tests/check.mjs` is the only harness; each card extends it
  in an appended section (no reordering). Card B added section 5.

## Config schema v1

```json
{
  "version": 1,
  "objects": {
    "<key>": {
      "label": "computer",
      "match": { "catalogId": "Misc/Electronics/Foundry_Misc_PC_01" },
      "tools": ["terminal"],
      "states": {
        "idle":        { "anim": "none",        "screen": "idle" },
        "interacting": { "anim": "none",        "screen": "typing", "duration": 1.2 },
        "active":      { "anim": "screen_busy", "screen": "busy" }
      }
    }
  }
}
```

### Field reference

| Field | Type | Required | Meaning |
|---|---|---|---|
| `version` | number | yes | `1` or `2` (v2 = states-as-data, see below). Any other value → whole config rejected (built-in defaults kept). |
| `objects.<key>` | object | yes | One entry per object type. `<key>` is the instance/object identity used by the API and interactable ids (e.g. `computer`, `door`). |
| `label` | string | yes | Human-readable name; used for interactable labels (`OfficeObjects.labelFor`). |
| `match` | object | yes | Binds placed catalog items to this object. `catalogId` (preferred) matches layout item type `m:<catalogId>` exactly; `role` is the fallback for role-keyed items. An item matches at most one object (first key wins). |
| `tools` | string[] | yes | Hermes tool names routed to this object. `[]` = ambient only (never routed to). Entries must be non-empty strings. |
| `states` | object | yes | Must cover all three states: `idle`, `interacting`, `active`. |
| `states.<s>.anim` | string | no | Animation recipe name (list below). Absent → `none`. Unknown names are a no-op with `console.warn` (warned once). |
| `states.<s>.screen` | string | no | Screen visual state: `off` \| `idle` \| `typing` \| `busy`. Parsed, inert until card C. |
| `states.<s>.duration` | number | no | Seconds. On `interacting`: one-shot travel time before auto-`active` (default 1.2 s). On hinge anims: tween duration (default 1.2 s). Must be a positive finite number when present. |
| `states.<s>.loop` | boolean | no | v1: reserved (parsed, not consumed). v2: `true`/`false` overrides the state's frame-cycle loop flag; absent inherits the cycle's. |

Invalid/absent config is non-fatal: `objects.js` falls back to an empty
object set and the scene behaves exactly as before the epic.

### Known animation recipes (D4: procedural only)

| Name | Effect | Status |
|---|---|---|
| `none` | no animation | card A |
| `door_open` | hinged rotation to ~90°, ease in/out, pivot at the model bbox min-x edge; interruptible | card A |
| `door_close` | hinged rotation back to 0° (flush closed) | card A |
| `pulse` | generic looped emissive + scale pulse (±5%, teal) | card A |
| `screen_busy` | busy/loading indicator on a screen | card C (currently a warned no-op) |

### Known screen states

`off` | `idle` | `typing` | `busy` — canvas-texture visuals are card C; the
fields are validated and parsed today but render nothing yet.

## Config schema v2 — states-as-data (t_f63e202a)

v2 makes states first-class **data** on object types (prerequisite for
FUTURE-FEATURES §1). v1 stays valid and migrates onto the same records —
there is no second vocabulary, and the shipped `object-config.json` stays v1.

```json
{
  "version": 2,
  "objects": {
    "microwave": {
      "label": "microwave",
      "match": { "catalogId": "Test/Microwave_01" },
      "tools": [],
      "initialState": "off",
      "states": {
        "off":     { "label": "Off" },
        "heating": { "label": "Heating", "frameCycle": "heat_spin" },
        "blink":   { "label": "Blink", "frames": ["b0.vox", "b1.vox"], "tickRate": 10 }
      },
      "frameCycles": {
        "heat_spin": { "frames": ["s0.vox", "s1.vox", "s2.vox"], "fps": 10, "loop": true }
      },
      "transitions": {
        "off":     [{ "on": "tool.start", "to": "heating" }],
        "heating": [{ "on": "tool.end",   "to": "off" }]
      }
    }
  }
}
```

### v2 field reference (additions over v1)

| Field | Type | Meaning |
|---|---|---|
| `version` | number | `1` (legacy rules) or `2`. Anything else → config rejected. |
| `objects.<key>.states` | object | **Open named map** — any state ids, declaration order preserved. v1 still requires the closed three (`idle`/`interacting`/`active`). An object with no `states` gets a synthesized default state (`idle`, flagged default). |
| `states.<s>.label` | string | Human label; defaults to the state id. |
| `states.<s>.isDefault` | boolean | Marks the default state (where release/`nearestFreeInstance` return to). Beats declaration order. |
| `states.<s>.frames` | string[] | Ordered voxel frame refs, inline. Win over `frameCycle`. Frame refs are opaque strings today — the asset format (`.vox`/sprite/GLB clip) is a later card's decision. |
| `states.<s>.frameCycle` | string | Name into the object's `frameCycles` registry. |
| `states.<s>.tickRate` | number | Hz override for the state's cycle (wins over cycle `fps`; default 6 Hz). |
| `states.<s>.loop` | boolean | `true`/`false` override; **absent/null inherits the cycle's `loop`** (v1 states never carry it). |
| `objects.<key>.initialState` | string | Where instances start and what `defaultState` returns. Unknown name → falls back to the `isDefault` record, else the first declared state. |
| `objects.<key>.frameCycles` | object | `{ <name>: { frames: string[], fps?: number, loop?: boolean } }`. Entries without a usable frame list are dropped (fail-soft). |
| `objects.<key>.transitions` | object | `{ <fromState>: [{ on?: string, to: stateId }] }` (single object or array). Edges with unknown source/target are dropped (fail-soft). **No map = open model**: any declared state is reachable via `transition()`. |
| `states.<s>.onEnter` | string | Action name invoked when an instance **enters** this state (t_e68b8d09). Must resolve against the known tool/action union at Apply time; at runtime an unregistered name is a fail-soft no-op (warn once). |
| `states.<s>.onExit` | string | Action name invoked when an instance **leaves** this state (t_e68b8d09). Same validation/fail-soft rules as `onEnter`; the exit hook fires for the state being left, before the new state's `onEnter`. |

### Migration & compatibility rules

- v1 configs load unchanged: each `idle`/`interacting`/`active` block becomes
  an ObjectState record 1:1 (`anim`/`screen`/`duration` stay valid in both
  versions), `idle` is flagged `isDefault`, `initialState` resolves to `idle`.
  All pre-v2 behaviour (routing gate, one-shot `interacting`, screen coverage
  rule, door semantics) is identical.
- v1's closed-state rule and the screen-coverage rule (a screen declared on
  any state must be declared on all) apply to v1 only; v2 checks every
  declared state.
- Instances register in their object's **default state** (v1/unconfigured →
  `idle`, unchanged).
- `setState` stays a direct set validated against the recipe's state list —
  it is **not** edge-gated (existing callers, incl. the tool-routing chain,
  are untouched). `ObjectInteraction.transition()` is the gated path.
- The T2.5 claim/release contract is unchanged; states are orthogonal to
  claims.

### ObjectState records (the data model)

Every state — legacy or v2 — normalizes to the same plain-JSON record:

```json
{ "id": "heating", "label": "Heating", "anim": "none", "duration": null,
  "loop": null, "screen": null, "frames": null, "frameCycle": "heat_spin",
  "tickRate": null, "isDefault": false, "onEnter": null, "onExit": null }
```

No functions, no scene refs — records round-trip through `JSON.stringify`
unchanged (`tests/object-states.test.mjs` §7).

### Frame-cycle resolution

`resolveFrame(key, stateId, elapsedMs)` / `resolveFrameIndex(...)` are pure:
looping cycles wrap (`floor(t/tickMs) % n`), one-shot cycles clamp to the last
frame, negative/missing elapsed clamps to frame 0. The runtime driver
(`inst.fc`) accumulates elapsed time in `tick(dt)`; `frameOf(instanceId)`
resolves the current frame ref. Swapping voxel frames into the scene is the
voxel-editor card's job — this module owns the data and the clock only.

## User-created object types (t_3d47e4ef)

The catalog is the only type vocabulary: rendering, tool routing, sim actions
and pickers all resolve types from the merged config — no code path enumerates
type names. User types are additive records in their own namespace; built-ins
are never modified.

- **Namespace**: user types persist under a separate localStorage key
  (`OfficeObjects.userTypeKey()` → `hermes-office-user-object-types-v1`) as
  the envelope `{version: 2, objects: {...}}`, stored as written. The bundled
  `object-config.json` (and the card F override) are untouched. The user
  store loads fail-soft (corrupt JSON → ignored, built-ins load normally);
  at merge time built-ins always win key collisions. Merged user records
  carry `origin: "user"`, built-ins `origin: "builtin"`.
- **API**: `userTypeKeys()`, `userTypeDef(key)` (deep clone; `null` for
  built-ins), `userTypes()` (whole envelope), `validateUserType(key, def,
  opts)`, `createUserType(key, def)`, `updateUserType(key, def)`,
  `duplicateUserType(srcKey, newKey?)` (auto-naming `<id>-copy`, `-copy-2`,
  …), `deleteUserType(key)`. All return `{ok, errors}`; create/update share
  one validated write path (`applyUserChange`).
- **Save-time validation** (`validateUserType`): unique id (non-empty, ≤64
  chars, no whitespace, no collision with a built-in or existing user id);
  at least one state; valid voxel frame references (inline `frames` and
  `frameCycle` refs must resolve in the registry; frame lists are non-empty
  string arrays); valid tool-call links (`tools` = array of non-empty
  strings; transition edges name declared states and carry a non-empty
  `on`). `initialState`/`screen`/`anim`/`duration`/`tickRate`/`isDefault`
  are shape-checked against the same capability gates the renderer enforces.
- **Built-in protection**: create refuses built-in ids; update/duplicate/
  delete refuse non-user keys; a user record squatting a built-in key never
  wins the merge.
- **Live updates**: every CRUD path re-merges the catalog and re-matches
  instances (`rematchInstances`): a new type matches previously unkeyed
  instances immediately; a deleted type drops its instances back to the
  unconfigured legacy machine; an instance occupying a state an update
  removed resets to the new default — no dangling references. Instances with
  a valid key and a still-declared state are untouched (stable sessions;
  claims survive).
- **Data-driven tool routing**: `routeStateForTool(instanceId, toolName)`
  replaces the hardcoded `'interacting'` in the routing path: a declared
  transition edge whose `on` names the tool (or the generic `tool.start`)
  wins; else legacy `'interacting'` when declared (v1 objects keep their
  exact old behaviour); else the first non-default declared state; else the
  default state (single-state types). Release returns to the recipe default
  (`ObjectInteraction.defaultState`), so user types release to their
  `initialState` instead of a hardcoded `idle`.
- **Tests**: `tests/user-object-types.test.mjs` (validation rules,
  namespace/origin, built-ins untouched, behaves-like-a-built-in incl. the
  animated frame cycle, tool-call + sim-action paths, duplicate/update/
  delete with no dangling references, reload round-trip, corrupt store,
  forced collision, dynamic re-match) + `tests/check.mjs` section 32.

## State machine (D3)

Per placed instance (every furniture group is registered; only config-matched
items animate):

```
idle ──(setState / tool.start)──▶ interacting ──(duration elapses, one-shot)──▶ active ──(released: tool.end / setState('idle'))──▶ idle
```

- `interacting` is a one-shot: after its `duration` (default 1.2 s) the
  instance automatically enters `active`.
- `active` holds (looping recipe, or held pose like an open door) until
  released back to `idle`.
- `setState(instanceId, state)` rejects unknown instances and invalid states.
- Door semantics: `interacting`/`active` both play `door_open` (door swings
  open and stays open); `idle` plays `door_close` (door closes flush).
- v2 objects run the machine **as data**: states are the recipe's open named
  map, instances start in the default state, and `ObjectInteraction.transition()`
  validates declared `transitions` edges (open model when none are declared).
  See "Config schema v2" above.

## Tool routing semantics (D5)

Lookup helpers exist today; the `tool.start`/`tool.end` wiring is card D:

- `OfficeObjects.objectForTool(toolName)` → first object key whose `tools`
  list contains the tool name (e.g. `terminal` → `computer`), else `null`.
- `OfficeObjects.nearestFreeInstance(objKey, fromCell)` → id of the nearest
  **idle** instance (Chebyshev cell distance, ties by lower id), else `null`.
- Rules once wired (card D): one agent per object; agent walks to the nearest
  free instance, object goes `interacting` → `active` for the duration of the
  call; on `tool.end` the object returns to `idle`. If the object is busy or
  unreachable, the agent keeps its current in-place behavior. A seated agent
  at its own desk stays seated.

## Interactables

`app.js` `rebuildInteractables()` registers config-matched role-null catalog
items as interactables via `OfficeObjects.objectKeyForItem(item)` — the door
and the PCs (role `null` in `catalog.json`) become interactables this way
(interactable id = object key, label from config). Debug acceptance hook:
`__officeDebug.interactables()` (debug-gated).

## API surface (`window.OfficeObjects`)

Binding API (D3): `configure(configObj)`, `registerInstance(layoutItem, group)`,
`unregisterInstance(id)`, `setState(instanceId, state)`, `stateOf(instanceId)`,
`objectForTool(toolName)`, `nearestFreeInstance(objKey, fromCell)`,
`ObjectInteraction`, `tick(dt)`.

First-wins claim contract (T2.5): `ObjectInteraction.claim(instanceId, agentName,
toolName)` is the only way to take an instance — returns `{id, agent, tool}`, or
`null` when another agent holds it (first wins); `release(instanceId, agentName)`
gives it back (holder-only); `holderOf(instanceId)` reads the current holder;
`view` is a read-only `has()` + `[id, agentName]` iteration. app.js bridges the
contract as its `toolClaims` registry — every tool→object route claims and
releases through it (one claim gate in `routeToolStart`). Claims carry the tool
that produced them: the seam a future tool→state rule engine consumes.

States-as-data surface (t_f63e202a): `statesFor(key)` → ordered ObjectState
records (`[]` for unknown keys); `defaultStateFor(key)` → the default state id;
`frameCycleFor(key, stateId)` → `{frames, tickMs, loop}` playback data or
`null`; `resolveFrame(key, stateId, elapsedMs)` / `resolveFrameIndex(...)` →
current frame ref/index (pure, wrap/clamp); `frameOf(instanceId)` → the frame
the instance's running cycle resolves to now. `ObjectInteraction` gains
`states(instanceId)` (recipe states as records), `getState`, `setState`,
`transition(instanceId, to)` (edge-gated when the recipe declares
`transitions`; open model otherwise), `canTransition`, `defaultState`.

User-types surface (t_3d47e4ef): `userTypeKey()`, `userTypeKeys()`,
`userTypeDef(key)`, `userTypes()`, `validateUserType(key, def, opts)`,
`createUserType(key, def)`, `updateUserType(key, def)`,
`duplicateUserType(srcKey, newKey?)`, `deleteUserType(key)`,
`routeStateForTool(instanceId, toolName)` — see "User-created object types"
above.

Additive helpers (debug/QA): `objectKeyForItem(item)`, `labelFor(key)`,
`list()` → `[{id, key, state, theta}]`, `config()` → live normalized config.

`configure()` rejects invalid input (keeps the previous config) and returns
`false`; re-matching of existing instances happens on the next register or
interactables rebuild.

## Adding a new binding

1. Find the item's catalog id in `dashboard/web/assets/catalog/catalog.json`
   (e.g. `Misc/Electronics/Foundry_Misc_Printer_01`).
2. Add an entry under `objects` in
   `dashboard/web/assets/object-config.json` following the schema above:
   `label`, `match.catalogId` (or `match.role`), `tools` (Hermes tool names,
   `[]` for ambient), and `states` covering `idle`/`interacting`/`active`
   with only known `anim`/`screen` names.
3. If the item has `role: null` in the catalog it becomes an interactable
   automatically; role-keyed items keep their existing interactable.
4. Validate: `node tests/check.mjs` (section 5 enforces the schema).
5. Reload the dashboard. For a new tool binding, the agent-seeking behavior
   only activates once card D wires `tool.start`/`tool.end` routing.

Example — bind the printer to a future `print` tool:

```json
"printer": {
  "label": "printer",
  "match": { "catalogId": "Misc/Electronics/Foundry_Misc_Printer_01" },
  "tools": ["print"],
  "states": {
    "idle":        { "anim": "none" },
    "interacting": { "anim": "pulse", "duration": 1.0 },
    "active":      { "anim": "pulse" }
  }
}
```

## Config UI — design-bar Objects editor (card F)

The design panel has an **Objects** tab (next to the catalog categories). It
lists every `object-config.json` entry — key, label, match, placed instances,
bound tools, and the idle/interacting/active state recipes — with:

- **bind/unbind tools**: chip list with per-tool remove, plus a dropdown of
  tools observed via `tool.start` this session and a free-text field — the
  dropdown resolves from the whole catalog, so user-created types' tool links
  are selectable too (t_3d47e4ef);
- **state recipes**: known-name dropdowns for `anim` and `screen` + duration;
  one row per DECLARED state (v2/user recipes are not forced onto the legacy
  closed triple; t_3d47e4ef);
- **Apply**: validates client-side against the section 5 rules (plus the
  section 7 screen-coverage rule), applies live via `OfficeObjects.configure()`
  + furniture re-match, and persists to `localStorage` under the key returned
  by `OfficeObjects.configOverrideKey()` — the same persistence mechanism the
  catalog layout uses (`STORAGE_KEY`). `loadConfig()` prefers the override over
  the bundled file and fails soft to the file when the override is invalid;
- **Discard edits / Reset to file**: revert the draft to the loaded config, or
  clear the override entirely and reload `assets/object-config.json`;
- **Export JSON / Copy JSON**: the write-back channel. The dashboard is static
  gateway content with no disk-write path, so the browser cannot write
  `assets/object-config.json` itself — copy the exported JSON (or use the
  Export JSON view) and paste it into the repo file, then commit.

`tests/check.mjs` section 10 guards the wiring (panel scaffolding, script
order, editor functions, override-first load).

## State-machine editor (t_e68b8d09)

The Objects panel has a second view — **State machines** (header toggle
`Type cards` / `State machines`) — built on `dashboard/web/object-states-editor.js`
(`window.OL.statesEditor`). It configures object **types** as named state
machines on the same `objectsDraft`, sharing the Apply / Discard / Export
header. Entering states mode migrates the draft to schema v2 once
(`migrateToV2`, behaviour-preserving); the bundled v1 file is never touched.

- **Type picker**: one button per configured type (label, state count,
  placed-instance count) plus **New type** — key auto-slugified from the
  label or a catalog model pick (`catalogId` match); duplicate/invalid keys
  are blocked inline.
- **State CRUD**: add / inline-rename / reorder / delete states. Deleting is
  refused (with a message) for the last state, the default state, or any state
  referenced by a transition edge (source or `to` target). The star marks the
  default (`isDefault` + `initialState` follow together). Renames carry
  position, `initialState`, and transition references along.
- **Frames & cycle**: per state, ordered frame chips (add/remove/reorder;
  duplicates allowed — animations may revisit a frame) plus `loop` and
  `tickRate` (fps) fields. A **live preview** canvas steps the state's
  resolved cycle (inline `frames` win, then the `frameCycles` registry ref —
  same resolution rules as `OfficeObjects.frameCycleFor`) so unapplied edits
  are visible immediately.
- **Action links**: `onEnter` / `onExit` per state, validated against the
  known tool/action union (tools observed this session + draft-bound tools +
  actions registered via `OfficeObjects.registerAction`) — unknown names get
  an inline error and block Apply. At runtime `enterState` fires the
  previous state's `onExit` then the new state's `onEnter`; unregistered or
  throwing handlers are fail-soft (warn once / warn per throw). Spawning an
  instance does **not** fire hooks.
- **Revert type** restores the selected type to its as-loaded record (or
  removes it if it was added this session); other types are untouched by any
  editor session.
- Edits persist through the existing Apply path (validate → `configure()` →
  `localStorage` override), so they survive reload; the exported JSON is the
  v2 write-back channel described above.

`tests/object-states-editor.test.mjs` covers the pure draft operations, the
acceptance scenarios (computer `off/on/in use`, microwave
`off/open/open (item in)/closed/closed (item in, rotating)`), and a fake-DOM
smoke test driving the real UI.

## Current bindings (card B)

| Key | Matches | Tools | States |
|---|---|---|---|
| `computer` | `Misc/Electronics/Foundry_Misc_PC_01` (19 placed instances) | `terminal` | idle: screen `idle` · interacting: screen `typing`, 1.2 s one-shot · active: `screen_busy` (card C) |
| `door` | `Misc/Foundry_Misc_Door_01` (cx 5, north wall) | — (ambient) | idle: `door_close` 0.6 s · interacting: `door_open` 0.9 s · active: `door_open` (held) |

Note: card A's provisional door-only config (label `Door`, `tools: ["door"]`,
uniform 1.2 s durations) was superseded by this file per binding decision D2.
`"door"` is not a Hermes tool name; the door is ambient-only until a routing
card says otherwise.