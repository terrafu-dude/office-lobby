# Look schema v2 — composable avatar appearance

Ticket: t_4e60a3e0. Builds on the AvatarBuilder seam (t_d3ca6e34,
`dashboard/web/avatar-builder.js`); schema lives in
`dashboard/web/look-schema.js`, rendering in
`dashboard/web/avatar-look-builder.js` (`ModularAvatarBuilder`).

A **look** is a small serializable JSON document describing one agent's
appearance. Looks are data-only: nothing in the schema touches THREE or the
DOM, every document round-trips through JSON, and validation never throws —
unusable documents are rejected and the caller fails soft to a predefined
setup.

## Document shape

```json
{
  "version": 2,
  "base": "Byte",
  "hair": { "style": "default", "color": "#59c2a8" },
  "accessories": [ { "slot": "Head", "item": "cap" } ],
  "build": { "variant": "standard", "height": 1, "bulk": 1 }
}
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `version` | number | yes | Schema version of THIS document. Must equal `2` for this build; anything else is rejected (warn-once) and the agent renders a predefined setup. |
| `base` | string | yes | Crew catalog model name — the base body mesh (today the monolithic GLB name: Atlas, Byte, Nova, Sentry, Quill). Resolved through `AvatarBuilder.urlFor()`; the same URL convention, cache, and ref-counted payload as before. |
| `hair.style` | string | no (default `default`) | `default` = the baked sculpt hair (no runtime part). `crop`, `buzz`, `bun`, `ponytail`, `long` = hair part slots; until part art exists these render as placeholder meshes on the Head socket (see below). Unknown style → `default` + warn-once. |
| `hair.color` | string/null | no | `#rgb` or `#rrggbb` (case-insensitive; `#rgb` expands). Overrides the baked hair palette texel (foundry semantic index 1) via a regenerated CanvasTexture — the original texture is never mutated. `null`/absent = keep the baked color, and a color equal to the baked texel is a no-op (the render stays byte-identical to the monolithic path). Malformed → keep baked + warn-once. |
| `accessories` | array | no | List of `{ slot, item }`. `slot` ∈ `Head`, `Torso`, `ArmL`, `ArmR`, `ThighL`, `ThighR`, `Body` (the GLB rig nodes). `item` ∈ the part registry in `avatar-look-builder.js` (today: cap, glasses, headset, beard, tie, scarf — the foundry accessory vocabulary). The item's canonical slot must match `slot`, else the entry is skipped + warn-once. Unknown item → skipped + warn-once. |
| `build.variant` | string | no (default `standard`) | Discrete proportion preset: `standard` (bulk ×1), `broad` (bulk ×1.12), `slim` (bulk ×0.9). |
| `build.height` | number | no (default 1) | Whole-body height multiplier, clamped to [0.85, 1.15]. Becomes the handle's `targetHeight` (1.8 m × multiplier); `applyCrewModel` normalizes the whole instance by it. |
| `build.bulk` | number | no (default 1) | Girth multiplier, clamped to [0.85, 1.15]. Multiplies the variant preset's bulk; applied as x/z scale on Torso, ArmL, ArmR, ThighL, ThighR (shins follow their thigh nodes; the head is untouched). |

Effective proportions: `effHeight = variant.height × build.height`,
`effBulk = variant.bulk × build.bulk`.

## Versioning & forward compatibility

- `version` is required and exact-matched. A document of any other version
  is never half-applied: `LookSchema.normalize()` returns null and the
  agent renders a predefined setup.
- Unknown **extra keys** are ignored (not copied), so an older build
  tolerates documents from a newer one as long as the known fields still
  validate.
- Unknown **values** (hair style, build variant) fall back to the default
  with a warn-once; unknown accessories are skipped individually.
- Vocabularies are open-ended: future versions may add enum members;
  consumers must treat every list here as a minimum.
- Canonical serialization: `normalize()` emits every key in a fixed order
  (`color: null` when unset), so `serialize(parse(serialize(doc)))` is
  byte-identical to `serialize(doc)`, and normalize is idempotent. This is
  what makes the round-trip guarantee and the per-agent render signature
  (`crewLookSig`) reliable.

## Predefined setup looks

One setup per cast member, keyed by role (`LookSchema.SETUPS`). Hair colors
are the exact baked palette texels extracted from the GLB textures, so
rendering a setup is a visual no-op against today's monolithic art:

| Setup | Role | Base | Baked hair color |
|---|---|---|---|
| `office-default` | default | Atlas | `#7a3b2e` |
| `coder` | coder | Byte | `#59c2a8` |
| `researcher` | researcher | Nova | `#17181c` |
| `sysop` | sysop | Sentry | `#211d1a` |
| `writer` | writer | Quill | `#b3542e` |

`LookSchema.setupDoc(role, index)` is the deterministic first-start
mapping: known role → its setup; unknown role → `SETUP_NAMES[index % 5]`.
Same input always yields the same document — never random.

## Resolution order (`LookStore.resolveLook`, fed by app.js `lookForAgent`)

1. **v2 look overlay** — `localStorage['hermes-office-look-v1']`,
   `{ version: 2, assignments: { <agentKey>: <look doc> } }`. Keyed by
   `def.name` (the same single source of truth as crew assignments).
2. **Predefined setup** — `LookSchema.setupDoc(roleKey, index)` when the
   overlay has no entry for the agent.
3. **Legacy base pick override** — a v1 crew assignment (user overlay or
   shipped seed file) naming a catalog model overrides the document's
   `base`, so an existing model pick is never lost by the look layer. The
   stored document is never mutated; the override lives only in the
   resolved copy.

Fail-soft: a malformed or version-drifted overlay is ignored and **never
overwritten** (`lookOverlayUntouchable` — an older build must not clobber
data written by a newer one); agents then render their predefined setups in
memory. A stored document whose `base` left the catalog falls back to the
role setup.

## First-start migration

Profiles saved before this change have no look field. The first time an
agent's look is resolved (boot batch in `loadCrew`, or any later
`applyAgentCrew`), the resolution layer — `LookStore.resolveLook`, fed by
the thin `lookForAgent` wrapper in app.js — assigns the agent's predefined
setup document, stores it in the overlay, and queues a debounced persist
(`LookStore.queueSave`, flushed on `pagehide`). The result is deterministic —
the same mapping every later boot reproduces — and a fresh install gets a
predefined look on first paint. Legacy v1 crew assignments keep working
unchanged (step 3 above); the dropdown in the crew panel keeps writing the
v1 layer only (no UI was built for looks yet, by design).

## Rendering (ModularAvatarBuilder)

`ModularAvatarBuilder` is registered as the seam's **default** builder, so
`AvatarBuilder.build(look)` dispatches to it everywhere. It:

1. normalizes the look (rejects unusable documents),
2. loads the base body through `Crew.load` (in-flight deduped; the Crew
   cache and ref semantics are unchanged),
3. deep-clones the scene and composes: palette-texel repaint for
   `hair.color`, placeholder meshes for non-default `hair.style` and for
   each valid accessory on its rig socket, x/z bulk scale on the body
   nodes, and `targetHeight` for `build.height`,
4. returns an `AvatarHandle` with the seam's ref semantics. `retain()`
   takes a Crew reference on the base; at 0 refs the base is released and
   the handle's **own** allocations (regenerated texture/material,
   placeholder geometry/material) are disposed. Cloned meshes share the
   base's geometry/material by reference and are never disposed by the
   handle — the Crew cache owns those, exactly as with the monolithic
   handle. `dispose()` on a never-retained handle still reclaims owned
   allocations.

The default look renders byte-equivalent to the monolithic path (no
recolor, no parts, bulk 1, targetHeight 1.8), which is why making the
modular builder the default changes nothing visually while putting the
feature on the live path.

Placeholder art is procedural boxes/spheres positioned relative to the rig
sockets (Head joint at y = 1.265 — see `docs/avatar-modularity-spike.md`
§1). They exist so the schema, composition, and migration are testable
end-to-end before new art exists; real voxel parts replace the
`HAIR_PLACEHOLDERS` / `ACCESSORY_PLACEHOLDERS` tables without touching the
composition logic.

## Test/dev path: changing a look visibly

No UI yet — by design. To see a look field change the rendered avatar:

1. Open the dashboard with `?debug=1`.
2. In the console, write a look document for an agent, e.g.
   ```js
   const k = 'hermes-office-look-v1';
   const d = JSON.parse(localStorage.getItem(k) || '{"version":2,"assignments":{}}');
   d.assignments['Ada'] = { version: 2, base: 'Byte',
     hair: { style: 'bun', color: '#ff0000' },
     accessories: [{ slot: 'Head', item: 'cap' }],
     build: { variant: 'slim', height: 0.9, bulk: 1 } };
   localStorage.setItem(k, JSON.stringify(d));
   ```
3. Reload (or call `OL.app.applyAgentCrew(agent)` for a live swap — the
   render signature check re-renders on any v2 field change, not just the
   base).

`window.__officeDebug.looks()` reports, per agent, the resolved document,
its provenance (`overlay` / `setup` / `+ legacy base pick`), and the
signature of the look currently rendered.

## Round-trip guarantee

`LookSchema.serialize` → `LookSchema.parse` → `LookSchema.normalize`
yields a deep-equal document, and re-serializing is byte-identical
(canonical key order, clamped numbers). Verified for every predefined setup
and custom documents in `tests/check.mjs` section 33 and the runtime suite
`qa/modular-look/unit_test.mjs` (untracked; Node-vm harness — the schema
module itself is DOM-free, the builder suite stubs THREE/Crew/document).