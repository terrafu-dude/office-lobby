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
| `version` | number | yes | Must be `1`. Any other value → whole config rejected (built-in defaults kept). |
| `objects.<key>` | object | yes | One entry per object type. `<key>` is the instance/object identity used by the API and interactable ids (e.g. `computer`, `door`). |
| `label` | string | yes | Human-readable name; used for interactable labels (`OfficeObjects.labelFor`). |
| `match` | object | yes | Binds placed catalog items to this object. `catalogId` (preferred) matches layout item type `m:<catalogId>` exactly; `role` is the fallback for role-keyed items. An item matches at most one object (first key wins). |
| `tools` | string[] | yes | Hermes tool names routed to this object. `[]` = ambient only (never routed to). Entries must be non-empty strings. |
| `states` | object | yes | Must cover all three states: `idle`, `interacting`, `active`. |
| `states.<s>.anim` | string | no | Animation recipe name (list below). Absent → `none`. Unknown names are a no-op with `console.warn` (warned once). |
| `states.<s>.screen` | string | no | Screen visual state: `off` \| `idle` \| `typing` \| `busy`. Parsed, inert until card C. |
| `states.<s>.duration` | number | no | Seconds. On `interacting`: one-shot travel time before auto-`active` (default 1.2 s). On hinge anims: tween duration (default 1.2 s). Must be a positive finite number when present. |
| `states.<s>.loop` | boolean | no | Reserved. Parsed by the runtime but not consumed yet; do not rely on it. |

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
  tools observed via `tool.start` this session and a free-text field;
- **state recipes**: known-name dropdowns for `anim` and `screen` + duration;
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

## Current bindings (card B)

| Key | Matches | Tools | States |
|---|---|---|---|
| `computer` | `Misc/Electronics/Foundry_Misc_PC_01` (19 placed instances) | `terminal` | idle: screen `idle` · interacting: screen `typing`, 1.2 s one-shot · active: `screen_busy` (card C) |
| `door` | `Misc/Foundry_Misc_Door_01` (cx 5, north wall) | — (ambient) | idle: `door_close` 0.6 s · interacting: `door_open` 0.9 s · active: `door_open` (held) |

Note: card A's provisional door-only config (label `Door`, `tools: ["door"]`,
uniform 1.2 s durations) was superseded by this file per binding decision D2.
`"door"` is not a Hermes tool name; the door is ambient-only until a routing
card says otherwise.