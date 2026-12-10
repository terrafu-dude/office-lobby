# Avatar modularity spike — inventory, approach survey, and the AvatarBuilder seam

Task: t_341d2c96 · Date: 2026-12-10 · Status: research deliverable (no code changed)

Goal: the technical facts needed to decide whether an **agent designer**
(modular avatar editing — hair/accessories/proportions, per
`docs/FUTURE-FEATURES.md` §4) is worth building, and what the
**`AvatarBuilder` seam** (already named in `docs/REFACTOR-PLAN.md:126`)
should look like.

---

## TL;DR

- The current crew is **not** really monolithic at the node level: all five
  GLBs share an identical **18-node rigid rig with named joints** (no
  skinning, no morph targets) and 8 separate part meshes. What *is*
  monolithic is the **single shared palette material/texture** and the
  fact that every look variation is **baked at build time** by the Voxel
  Foundry pipeline.
- **Recommended approach: (a) node-attach part GLBs to the existing named
  joints, plus palette-texture recolor for colors.** Proportions stay a
  discrete, recipe-level choice (the pipeline already has
  `standard/broad/slim` builds). Morph targets (c) are the wrong fit for
  boxy voxel characters and would require regenerating the entire cast.
- The seam is additive: `applyCrewModel()` in `dashboard/web/agents.js:91`
  already clones the model scene and swaps it per agent — the AvatarBuilder
  wraps that path and attaches parts after the clone. The single-model path
  keeps working untouched (attachments are optional).
- Biggest open questions are product questions, not technical ones (see
  §7): which look dimensions matter, where looks persist, and whether
  per-agent color should override the role-derived palette.

---

## 1. What exists today (verified against the code)

### 1.1 The crew assets

`dashboard/web/assets/crew/` holds five characters — `Atlas`, `Byte`,
`Nova`, `Quill`, `Sentry` — each a **~378–399 KB file that is raw GLB bytes
under a `.json` extension** (the dashboard host only serves an allowlist of
static suffixes; see the note at `dashboard/web/crew.js:180-183` and
`/opt/data/workspace/voxel-foundry/specs/FORMAT.md` §1). Verified by parsing
each file's GLB chunks:

| Fact | Value (identical for all 5) |
| --- | --- |
| Nodes | 18: root (`<Name>`) → `Body` → `Torso`, `Head`, `ArmL`, `ArmR`, `ThighL`, `ThighR`; `ShinL`/`ShinR` hang off the thighs |
| Meshes | 8 part meshes (Torso, Head, ArmL, ArmR, ThighL, ShinL, ThighR, ShinR), 1 primitive each |
| Materials | 1 — `VoxelPalette`, a 32×32 RGBA palette PNG, `baseColorTexture` only |
| Animations | 8 clips: `idle`, `walk`, `run`, `sit`, `sit_type`, `wave`, `cheer`, `talk`; channels target **node names** (`Body` translation+rotation, `Head`/`ArmL`/`ArmR`/`ThighL`/`ThighR`/`ShinL`/`ShinR` rotation) |
| Skinning | none (`skins: null`) — rigid parts on a node hierarchy |
| Morph targets | none (primitives carry POSITION/NORMAL/TEXCOORD_0/indices only) |
| Scale convention | authored ~1.8 m, feet at origin, facing +Z; 1 voxel = 0.055 m (`voxel-foundry/tools/foundry.py:594`) |

The rig is canonically defined in `voxel-foundry/tools/foundry.py:597-618`
(the `RIG` constant) and matches `specs/FORMAT.md` §3. Every shipped model
was generated from it, so **node names, joint translations, mesh order, and
clip names are stable across the cast** — this is the single most important
fact for any composable-avatar plan.

Joint translations (from `Nova.json`, identical in all five):
`Head`/`ArmL`/`ArmR` at y=1.265; `ThighL`/`ThighR` at (±0.11, 0.77, 0);
`ShinL`/`ShinR` at (0, −0.33, 0) relative to their thigh. `Torso` carries no
TRS (the hip offset is baked into the mesh data — see
`foundry.py:687-692` comment).

### 1.2 The loader

`dashboard/web/crew.js` is a hand-rolled minimal glTF 2.0 reader (the
vendored three.js core build has no GLTFLoader — `crew.js:3`):

- `Crew.load(url)` → `Promise<{scene, clips, height, size}>` (`crew.js:184-222`).
  Parses GLB chunks, builds nodes/meshes, reads **only `materials[0]`**
  (`crew.js:195`) and applies **one shared `MeshLambertMaterial`** with the
  palette texture to every mesh (`crew.js:209-213`).
- `Crew.retain/release` — ref-counted parse cache keyed by URL
  (`crew.js:178, 224-243`); releasing the last ref disposes geometry +
  material + texture (`crew.js:245-260`).
- Clips are bound by node name (`buildClips`, `crew.js:154-176`), which is
  why the rig's stable names matter.

### 1.3 How an agent gets its look

1. `spawnAgent(def, i)` (`dashboard/web/agents.js:240-293`) builds a
   **procedural boxy fallback avatar** (`makeAgentMesh`, `agents.js:54-89`)
   from `def.skin` + the role color, plus name label (fixed at y≈1.92,
   `agents.js:227,254`), role ring, and task-paper group.
2. `app.js` resolves a crew model name per agent — resolution order:
   localStorage overlay `hermes-office-crew-v1` → seed file
   `assets/crew-mapping.json` → role default `CREW_CAST` → index fallback
   (`app.js:144-150, 294-298`; documented in `docs/CREW.md`).
3. `loadCrew()` (`app.js:300-316`) batch-loads resolved models at boot;
   `applyAgentCrew(agent)` (`app.js:321-333`) live-swaps on dropdown change
   with retain/release refcounting.
4. `applyCrewModel(agent, model, name)` (`agents.js:91-128`) is the actual
   swap point: it removes the primitive body meshes (keeping the paper
   group), **clones** `model.scene` (`model.scene.clone(true)` — geometry and
   material are shared by reference across instances of the same model),
   scales to exactly 1.8 m (`1.8 / model.height`, `agents.js:110-111`),
   creates an `AnimationMixer` on the clone, and maps clips by name. It
   flags every mesh `userData.agentRef = true` for click-selection
   (`agents.js:114`).
5. `updateCrewAnim`/`crewActionFor` (`agents.js:130-159`) pick clips per
   state; the procedural bob is skipped when `agent.crew` is set
   (`agents.js:507`).

### 1.4 The art pipeline (voxel-foundry)

`/opt/data/workspace/voxel-foundry/tools/foundry.py` `build_crew(recipe,
outdir)` (`foundry.py:1043+`) **already parameterizes looks at build time**:

- `colors` — 10 semantic keys (`skin`, `hair`, `eye`, `mouth`, `shirt`,
  `shirt2`, `pants`, `shoes`, `glasses`, `headset`) mapped to palette texels
  of a generated 32×32 PNG (`foundry.py:1054-1073`).
- `accessories` — `glasses`, `headset`, `cap`, `tie`, `scarf`, `beard`
  (`foundry.py:638`), **baked into the body-part voxel grids** (e.g. glasses
  are voxels protruding from the Head mesh — `_crew_parts`, `foundry.py:663+`).
- `style` — `build` (`standard`/`broad`/`slim`, torso widths only;
  `foundry.py:623-634`), `hairstyle` (`crop`/`buzz`/`bun`/`ponytail`/`long`,
  `foundry.py:635`), `sleeves` (`long`/`short`), `footwear` (`low`/`boots`)
  (`foundry.py:636-637`).

Example recipe: `voxel-foundry/recipes/crew/asha.json`. Cast coverage
recipes: `voxel-foundry/recipes/coverage-crew/*.json`.

So the pipeline can already produce a new distinct character per recipe —
but **only offline**: changing a look means re-running the pipeline, adding
a file to `assets/crew/`, and regenerating `catalog.json`
(`tools/update_crew_catalog.mjs`). There is no runtime path today.

---

## 2. Codebase inventory — every GLB/look touchpoint

| # | Path | Note |
| --- | --- | --- |
| 1 | `dashboard/web/assets/crew/{Atlas,Byte,Nova,Quill,Sentry}.json` | The five monolithic crew GLBs (GLB bytes as `.json`); identical 18-node rig, 8 part meshes, 1 palette material, 8 clips. |
| 2 | `dashboard/web/assets/crew/catalog.json` | Generated manifest (`{name, file}` per model); scan-generated by `tools/update_crew_catalog.mjs`; `tests/check.mjs:463-474` enforces sync. A parts library would need its own manifest + generator. |
| 3 | `dashboard/web/assets/crew-mapping.json` | Repo-shipped seed assignments `{version:1, assignments:{agentKey→crewName}}`; currently empty. **Schema extension point for a `look` field** (version guard at `app.js:186` only accepts v1). |
| 4 | `dashboard/web/crew.js` | The only GLB reader. Assumes **one material per model** (`crew.js:195, 209-213`); ref-counted cache + dispose (`crew.js:178, 224-260`); clips bound by node name (`crew.js:154-176`); returns `{scene, clips, height, size}` (`crew.js:216-219`). |
| 5 | `dashboard/web/agents.js:54-89` | `makeAgentMesh(def)` — procedural boxy fallback avatar; consumes `def.skin` + role color; the only place `def.skin` is used. |
| 6 | `dashboard/web/agents.js:91-128` | `applyCrewModel()` — **the swap seam**: clone + scale-to-1.8 m + mixer + clip map; sets `agent.crew/crewInst/crewModel/crewModelName`; flags meshes `agentRef`. Attachments must be added after this and flagged too. |
| 7 | `dashboard/web/agents.js:130-159` | `crewActionFor`/`updateCrewAnim` — requires clips named `walk`/`idle`/`sit`/`sit_type`; any new clip set must keep these names. |
| 8 | `dashboard/web/agents.js:227, 254` | Name label + bubble anchor fixed at y≈1.92 — assumes ~1.8 m avatars; `bubbles.js:138-149` (`BubbleAnchor`) anchors to `agent.label` + lift. Proportion changes should make this dynamic. |
| 9 | `dashboard/web/agents.js:507` | `if (!agent.crew)` bob skip — crew models animate via clips instead. |
| 10 | `dashboard/web/app.js:140-142` | `CREW_DIR`, `CREW_CAST` role→model defaults, `CREW_NAMES`. |
| 11 | `dashboard/web/app.js:144-298` | Crew config layers + `crewNameFor()` resolution; `crewAssignmentsFrom()` version guard (`app.js:181-195`); localStorage write path + debounce (`app.js:215-232`). **No disk-write channel exists** (`app.js:206-214`) — user picks live in localStorage only. |
| 12 | `dashboard/web/app.js:300-333` | `loadCrew()` boot batch + `applyAgentCrew()` live swap (retain/release). |
| 13 | `dashboard/web/app.js:1143-1153` | `__officeDebug.crewDefaults()` QA hook — per-agent resolved model + role default. |
| 14 | `dashboard/web/ui.js:846-880` | Agent-panel `menu-crew` dropdown — catalog-driven options, writes assignment + `queueCrewSave()` + `applyAgentCrew(a)`. **The existing precedent for per-agent appearance UI** a designer would extend. |
| 15 | `dashboard/web/source.js:283-292, 397-413` | `PROFILE_PALETTE` (8 color+skin pairs) assigned by roster index; `agentsFromProfiles()` maps `/api/profiles` rows. Carries `model: p.model \|\| ''` (`source.js:406`) — **a profile schema field that is currently unused downstream** (no consumer found); a natural home for a `look` field. |
| 16 | `dashboard/web/fixtures/hermes-sample.json` | Simulated-adapter roster fixture with numeric `color`/`skin` per agent — fixture schema would need a `look` example. |
| 17 | `dashboard/web/catalog.js` | Furniture OBJ loader (`.model.json`) — not crew, but shows the lazy-load + shared-cache + placeholder-fallback pattern a parts library should mirror. |
| 18 | `tests/check.mjs:214-216, 430-474` | Crew acceptance: no sync XHR in crew.js; mapping schema v1; catalog/directory sync; provenance guard (GLB magic + `generator: "voxel-foundry"`, exactly the 5 originals — see `qa/crew-selection/REPORT.md` §10). **Any parts library must extend these guards.** |
| 19 | `tools/update_crew_catalog.mjs` | Regenerates `catalog.json` by scanning `assets/crew/`; refuses empty. Template for a parts manifest generator. |
| 20 | `docs/CREW.md` | Documents resolution order, mapping schema, agentKey = `def.name`, licensing constraint (foundry-original CC0 only). |
| 21 | `docs/REFACTOR-PLAN.md:126` | Already names the `AvatarBuilder` seam as a forward-compat contract ("composable parts so an agent designer can slot in later"). |
| 22 | `docs/FUTURE-FEATURES.md:62-68, 112` | §4 agent designer spec: accessories, hair color/style, body proportions; predefined setups on first start; modular composable parts required. |
| 23 | `CREDITS.md` | Licensing: every asset CC0 foundry-original; third-party packs forbidden — constrains where part art can come from. |
| 24 | `/opt/data/workspace/voxel-foundry/tools/foundry.py:594-638, 645-760, 1043+` | Crew pipeline: `RIG` constant, `CREW_BUILDS`/hairstyles/sleeves/footwear/accessories option sets, `build_crew()` recipe→GLB with baked accessories. |
| 25 | `/opt/data/workspace/voxel-foundry/specs/FORMAT.md` §1, §3 | Normative delivery constraints (`.json` suffix allowlist) + crew format contract. |
| 26 | `/opt/data/workspace/voxel-foundry/recipes/crew/asha.json`, `recipes/coverage-crew/*.json` | Recipe examples showing the full parameter surface (colors, accessories, style). |

### Single-mesh/material assumptions (what would actually break)

- `crew.js:195` reads only `materials[0]`; `crew.js:209-213` builds one
  material for the whole model. A part with its own texture/material is
  fine **only if each part is loaded as its own Crew model** (its own
  `materials[0]`), not as an extra material inside a base GLB.
- `foundry.py` emits every primitive with `"material": 0` — the pipeline
  follows the same one-material rule.
- `applyCrewModel`'s traverse flags *all* meshes `agentRef`
  (`agents.js:114`) — parts attached after the clone need the same flag or
  they won't be click-selectable.
- `disposeModel` (`crew.js:245-260`) disposes per-model; because clones
  share geometry/material by reference, an attachment that reuses a base
  model's texture must not be disposed independently — keep part textures
  owned by the part's own cache entry.

---

## 3. Approach survey

Criteria per the task: art asset cost, runtime cost, reuse of the existing
monolithic GLBs, and difficulty of keeping the current single-model path
working during migration.

| | **(a) Node-attach part GLBs to named sockets** | **(b) Mesh/material swap on shared skeleton** | **(c) Morph targets / blend shapes** |
| --- | --- | --- | --- |
| How it works | Base GLB cloned as today; part GLBs (hat, glasses, badge…) parented to named joints (`Head`, `Torso`, `ArmR`, …) on the clone; parts inherit clip animation because clips target those nodes | Base body kept; swap individual part meshes (e.g. `Head_mesh` geometry ← alternate hairstyle mesh) or swap the palette texture for recolor | Author morph target pairs per body part; runtime sets `morphTargetInfluences` for proportions |
| Art asset cost | **Medium.** Foundry already emits per-part meshes on a fixed rig; emitting standalone attachment GLBs on the same 0.055 m grid + palette convention is a pipeline extension, not new rig authoring. Each part is one small GLB. | **High for variety.** Every combination needs a baked part mesh aligned to the same joint origins + palette texel layout (foundry can generate combinatorially, but N hairstyles × M builds = N×M assets). Palette-only recolor is cheap (32×32 PNG). | **Highest.** No morphs exist anywhere (`crew.js` doesn't even parse glTF `targets`); voxel boxes don't morph cleanly — proportions are discrete voxel counts (`foundry.py:623-634`). Would need dual-vertex output in `mesh_from_grid` + morph authoring per variant. |
| Runtime cost | **Low.** One extra `Object3D` per attachment; shares base material/palette texture if parts follow the palette convention; ref-counted cache extends naturally. Draw calls +1 per attached part (5 agents × 8 meshes today — headroom is ample). | **Low–medium.** Geometry swap on existing nodes is cheap; but per-part materials break the one-material reader rule unless each part is its own cached model; `LOADED` cache keyed by URL multiplies fetches (mitigable with a parts manifest). | **Medium.** Morph updates are cheap per frame, but every character needs morph-capable geometry (~2× vertex memory) and the custom reader needs a targets-parsing path. |
| Reuse existing GLBs as-is | **Yes, fully.** Attach to the 5 shipped models unchanged; the rig's node names are stable across all five (verified) and across pipeline output (`foundry.py` `RIG`). | **Mostly.** Existing GLBs are valid base bodies; swaps need mesh-index/node-structure agreement (foundry fixes mesh order 0..7 = Torso/Head/ArmL/ArmR/ThighL/ShinL/ThighR/ShinR). Clip bindings are by node name, so swaps don't break animation. | **No.** Existing GLBs have zero morph targets; the whole cast would need regeneration. |
| Migration difficulty | **Easy — additive.** `applyCrewModel()` untouched; attachments applied after the clone; empty attachment list = exactly today's behavior. | **Medium.** `applyCrewModel()` needs a post-clone mesh-rewrite step; palette recolor needs a texture-swap path in `crew.js` or a tint material. | **Hard.** New reader feature + new pipeline output + full-cast regen; fights the voxel aesthetic (smooth morphs on boxes look wrong; the discrete `build` steps are the natural expression). |
| What it can express | Accessories, held items, hair-as-part, badges/aura. **Not** body proportions. | Colors (palette swap), hairstyles/builds as baked variants. Not continuous proportions. | Continuous proportions — but poorly suited to boxy art. |

### Verdict per approach

- **(a) wins** for accessories/hair-as-part: the rig is *already* a
  named-joint skeleton; "sockets" exist as `Head`/`Torso`/`ArmL`/`ArmR`/
  `ThighL`/`ThighR`/`Body`/root. No socket convention needs inventing —
  though adding explicit `Socket_*` empties later is trivial and keeps part
  authoring decoupled from body-node renames.
- **(b) is the right mechanism for two specific dimensions**: *color*
  (palette texture is 32×32 with one texel per semantic color key — recolor
  is a texture swap or even a material tint, near-free) and *discrete
  build/hairstyle variants* (pre-baked part meshes, chosen at runtime).
- **(c) should be rejected**: no morphs exist, the reader doesn't support
  them, the art style is discrete voxels, and the pipeline already expresses
  proportions as three named builds. Continuous sliders would be the most
  expensive option for the least style-appropriate result.

---

## 4. Recommendation

**Build the AvatarBuilder seam as: base model (existing 5 GLBs) +
node-attached part GLBs (approach a) + palette/color override (approach b,
texture-swap flavor) + optional discrete build variant (approach b,
mesh-swap flavor, phase 2). Reject morph targets (c).**

Justification:

1. **Zero art rework for the existing cast.** All five GLBs stay byte-for-byte
   identical; parts are new small GLBs produced by extending the foundry
   pipeline (which already parameterizes accessories/style — it would emit
   them as separate part files instead of only baking them in).
2. **The rig already supports it.** Named joints + name-bound clips mean
   attachments inherit walk/idle/sit animation for free
   (`agents.js:118-125` mixer binds on the clone; clips target `Head`,
   `ArmL/R`, `Body`, …).
3. **Migration is additive.** The single-model path (`loadCrew` →
   `applyCrewModel` with no attachments) is exactly today's behavior; the
   seam wraps it rather than replacing it, so the "renders exactly as
   before" acceptance check (`app.js:1143-1153` debug hook, crew-selection
   QA precedent) stays meaningful.
4. **Colors are nearly free.** The palette is a 32×32 PNG with semantic
   texels (`foundry.py:1054-1073`); a look's color overrides can regenerate
   that PNG client-side (canvas) or swap a pre-baked variant — no geometry
   involvement.
5. **Proportions fit the existing grain.** `standard/broad/slim`
   (`foundry.py:623-634`) are already the pipeline's proportion vocabulary;
   exposing them as a dropdown (phase 2: pre-baked build-variant meshes) is
   honest to the art style.

### Concrete seam API shape

New file `dashboard/web/avatar-builder.js` (loaded after `crew.js`, before
`app.js` in `index.html`), exposing `window.AvatarBuilder`:

```js
// ---- look document (the persisted "appearance" value) ----
// {
//   base: 'Nova',                          // crew model name (catalog-driven)
//   palette: {                            // optional semantic-color overrides
//     skin: '#c68863', hair: '#2b2320', shirt: '#3f6478', /* …foundry keys */
//   },
//   attachments: [                        // optional, ordered
//     { id: 'cap_01', file: 'parts/cap_01.json', socket: 'Head' },
//   ],
//   build: 'standard'                    // phase 2: 'standard'|'broad'|'slim'
// }

AvatarBuilder.compose(def, look) -> Promise<AvatarHandle>
// The ONE entry point. Resolves base via the existing crewNameFor() chain,
// loads base + parts through Crew.load (ref-counted), clones the base scene,
// scales to 1.8 m (as today), parents each part at its socket node
// (inst.getObjectByName(socket)), flags all meshes userData.agentRef = true,
// applies palette overrides, builds the mixer + clip map.
// With an empty look it is byte-for-byte today's applyCrewModel path.

AvatarHandle = {
  root,            // THREE.Group — what gets added to agent.mesh (or replaces crewInst)
  mixer,           // THREE.AnimationMixer on the clone
  actions,         // { clipName: AnimationAction } — same names as today
  height,          // resolved world height (feeds label/bubble anchor; see unknowns #7)
  setLook(look),   // -> Promise: live re-compose (dispose old parts' refs, re-apply)
  update(dt),      // mixer tick + any part animation
  dispose(),       // Crew.release for base + every part; remove from scene
}

AvatarBuilder.registerPart(partDef)
// partDef = { id, file, socket, heightOffset?, palette? } — validates the
// part GLB loads, caches it; parts are ref-counted like base models.

AvatarBuilder.socketsFor(baseName) -> string[]
// ['Head','Torso','ArmL','ArmR','ThighL','ThighR','Body'] — derived from the
// rig; UI uses this to limit which sockets a part may target.

AvatarBuilder.resolveLook(agentKey) -> look
// Resolution chain mirroring crewNameFor(): user overlay → seed file →
// predefined setup (first start) → role default. Single source of truth for
// the key (agentKeyFor, app.js:278-280).
```

Integration points (minimal diff):

- `app.js`: `loadCrew()`/`applyAgentCrew()` call `AvatarBuilder.compose()`
  instead of `Crew.load()`+`applyCrewModel()` directly; the retain/release
  bookkeeping moves inside the handle.
- `agents.js`: `applyCrewModel()` stays as the internal base-swap primitive
  (or is absorbed into `compose`); `spawnAgent` keeps building the fallback
  until the handle resolves — unchanged.
- `ui.js:846-880`: the `menu-crew` dropdown becomes the seed of the
  designer panel (same write path: assignment → `queueCrewSave()` → live
  re-compose).
- Persistence: extend the mapping schema to **v2**
  (`{version: 2, assignments: {agentKey: {model, look}}}`) with the version
  guard at `app.js:181-195` accepting both v1 (string value = model only)
  and v2; localStorage key bumps to `hermes-office-look-v1` (same
  debounced-write pattern, `app.js:215-232`). The `/api/profiles` `model`
  field (`source.js:406`, currently unused) is the candidate long-term home
  for `look` if/when a disk-write channel exists.
- `tests/check.mjs`: new guards — parts manifest sync (mirror
  `update_crew_catalog.mjs` pattern), part GLB provenance (`generator:
  voxel-foundry`), v1→v2 mapping migration sanity.

---

## 5. Why not the alternatives (summary)

- **(b) as the primary approach** — mesh swapping generalizes poorly: every
  runtime variant needs a baked part aligned to fixed joint origins and the
  shared palette layout, and the one-material reader rule
  (`crew.js:195`) forces each variant into its own cached model. It remains
  the right tool for *colors* and *discrete builds*, not for the whole look.
- **(c) morph targets** — rejected: zero morphs in any shipped asset, no
  reader support, voxel-box art doesn't morph, and proportions are already
  expressed discretely by the pipeline. Highest cost, worst style fit.

---

## 6. Effort estimate (rough, for planning only)

| Piece | Scale |
| --- | --- |
| `avatar-builder.js` seam + handle + compose/setLook/dispose | medium (wraps existing `applyCrewModel` + `Crew` cache) |
| v2 mapping schema + guard + localStorage bump + migration | small |
| Foundry pipeline: emit attachment part GLBs (start: cap, glasses, headset) | medium (parts already exist inside `_crew_parts`; unbake + export) |
| Parts manifest + generator + check.mjs guards | small |
| Palette override (client-side 32×32 PNG regen or tint) | small–medium |
| Designer UI (extend `menu-crew` panel: base dropdown + part toggles + color pickers) | medium |
| Dynamic label/bubble anchor from `handle.height` | small |
| Phase 2: build-variant meshes (broad/slim) | medium |

---

## 7. Unknowns needing user/product input

1. **Priority.** Is the avatar designer worth building at all? The triage
   card (`t_c1e07f31`) explicitly holds on this. This spike says the seam is
   cheap and additive, but the seam alone has no user value without the UI.
2. **Which look dimensions matter?** Colors only? Accessories? Hair style?
   Proportions? The pipeline supports all four at build time; runtime
   support differs per dimension (colors/accessories cheap, proportions =
   discrete dropdown).
3. **Persistence scope.** localStorage overlay only (current crew precedent —
   there is **no disk-write channel**, `app.js:206-214`), the unused
   `/api/profiles` `model` field (`source.js:406`) as a future home, or
   repo-seeded `crew-mapping.json`? Do looks need to survive a browser
   profile reset / sync across machines?
4. **Part library scope and authorship.** How many accessories/hat styles at
   launch? All parts must be foundry-original CC0 (`CREDITS.md`,
   `docs/CREW.md`, provenance guard in `tests/check.mjs`) — so "source more
   models" is not an option; the foundry pipeline is the only source.
5. **Color semantics.** Should per-agent palette overrides be free-form
   colors, or restricted to the foundry semantic keys (skin/hair/shirt/…)?
   And does a look's shirt color override the **role-derived** ring/label
   palette (`ROLE_COLORS`, `agents.js:31-37`) or stay independent of it?
6. **Proportions.** Accept the pipeline's three discrete builds
   (`standard/broad/slim`)? If users expect continuous sliders, that's the
   rejected morph path — set expectations now.
7. **Height gate.** Foundry validates crew at 1.70–1.90 m (referenced in
   `foundry.py:725-726`); the name label and bubble anchor are hard-coded at
   y≈1.92 (`agents.js:227, 254`). Do we allow height variation and make the
   anchor dynamic (`handle.height`), or keep the 1.8 m normalization?
8. **Animation coverage for parts.** Attachments inherit body animation
   automatically; do we want part-specific animation (e.g. a cape sway)?
   That would need per-part clips and a naming convention.
9. **Predefined setups.** §4 of `docs/FUTURE-FEATURES.md` says existing
   profiles get looks from predefined setups on first start — who authors
   those, and do they map 1:1 onto foundry recipes (the natural answer)?

---

## 8. Verification notes

- All five crew GLBs parsed directly (GLB chunk walk in Python): node names,
  translations, mesh/material/clip counts, absence of `skins` and morph
  targets — identical across `Atlas/Byte/Nova/Quill/Sentry`.
- Rig hierarchy and joint translations read from `Nova.json`; cross-checked
  against `voxel-foundry/tools/foundry.py` `RIG` constant (lines 597-618)
  and `specs/DESIGN_NOTES.md` §0 (18 nodes, 8 meshes, 1 material, 8 clips).
- Line-number citations taken from the working tree at `main` @ `3d89cf3`
  (2026-12-10).
- No code was modified; this doc is the only artifact.