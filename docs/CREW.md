# Crew models & per-agent assignment

How the 3D characters are picked for each agent, how to add new ones, and
how to assign them — without reading the code.

> **Licensing constraint (read this first).** ONLY foundry-original crew JSONs
> may live in this repository. The crew are procedural works of the Voxel
> Foundry pipeline, dedicated to the public domain (CC0-1.0) — see
> [CREDITS.md](../CREDITS.md). Third-party crew GLBs (e.g. Wild Ember Goods /
> MariaIsMe packs) must **NEVER** be added here: this is a public repo, so
> there is no redistribution, and the originals must not be used for AI
> training. No real-person likenesses and no copyrighted character designs.
> If in doubt, generate a new original character instead.

## Files

| Path | What it is |
| --- | --- |
| `dashboard/web/assets/crew/{Name}.json` | One crew model per file (GLB bytes under a `.json` extension — the dashboard only serves an allowlist of static suffixes; `crew.js` reads them as binary glTF). |
| `dashboard/web/assets/crew/catalog.json` | Generated manifest of every model in `crew/`. **Never hand-edit** — regenerate with `node tools/update_crew_catalog.mjs`. |
| `dashboard/web/assets/crew-mapping.json` | Repo-shipped seed assignments (schema below). |
| `dashboard/web/app.js` | `CREW_CAST` role defaults, `agentKeyFor()`, `crewNameFor()` resolution. |

## Mapping schema (`crew-mapping.json`)

```json
{
  "version": 1,
  "assignments": {
    "writer-a": "Quill",
    "coder-b": "Nova"
  }
}
```

- `version` — must be `1`. `tests/check.mjs` fails on anything else.
- `assignments` — object mapping **agentKey → CrewName**.
- **agentKey** is the agent's profile name (`def.name`) — the same identifier
  the roster UI, kanban matching (`t.who`) and `source.talk()` use. The helper
  `agentKeyFor(a)` in `app.js` is the single source of truth for this key.
  Role keys are *not* valid assignment keys (several agents can share a role).
- A value must name a model that exists in `assets/crew/` (check.mjs enforces
  this). An empty `assignments` object is fine — that's the shipped default.

The UI dropdown's leading **"Default (role)"** entry means *no user
assignment*: picking it clears the agent's localStorage override so the role
default (below) applies again.

## Resolution order

`crewNameFor(agent, i)` resolves in this order, in one place in `app.js`:

1. **User assignment** — `localStorage['hermes-office-crew-v1']` overlay
   (written by the roster dropdown).
2. **Seed assignment** — `assets/crew-mapping.json` → `assignments[agentKey]`.
3. **Role default** — `CREW_CAST[roleKey(def)]`: coder/engineer/dev → `Byte`,
   research/design/analyst → `Nova`, sysop/admin → `Sentry`,
   writing/docs → `Quill`, anything else → `Atlas`.
4. **Index fallback** — `CREW_NAMES[i % len]`, if the role has no default.

An assignment naming a model that is not in the catalog falls through to step
3 — never a console error, never a broken agent.

**Example:** agent `writer-a` (role "writer") with no assignments resolves to
`Quill` (step 3). Add `"writer-a": "Nova"` to `crew-mapping.json` and it
resolves to `Nova` (step 2). If `writer-a` also has a localStorage pick of
`Sentry` from the dropdown, `Sentry` wins (step 1) — the browser overlay
sits above the repo file.

## Add a new crew model

1. Drop `{Name}.json` into `dashboard/web/assets/crew/` (foundry-original
   only — see the licensing note above).
2. Regenerate the manifest: `node tools/update_crew_catalog.mjs`.
3. Done. The roster dropdown is **catalog-driven**, so the new model appears
   automatically with no code change. `tests/check.mjs` fails if
   `catalog.json` is out of sync with the directory.

Optional: give a role this model by default by editing `CREW_CAST` in
`app.js`, or assign it per agent via the dropdown or the mapping file.

## Change an agent's crew

- **From the UI:** click the agent in the scene → **Crew model** dropdown in
  the agent panel. The swap is live, and the pick persists in *this browser*
  (`localStorage['hermes-office-crew-v1']`).
- **By file:** edit `assignments` in `dashboard/web/assets/crew-mapping.json`.
  This is the repo-shipped seed — it applies for everyone on next load, but a
  browser that already made a UI pick keeps that pick (layer 1 beats layer 2).

## Troubleshooting

| Problem | Behaviour |
| --- | --- |
| `crew-mapping.json` missing, corrupt JSON, or no `assignments` object | Non-fatal: seed assignments are ignored, everyone falls back to role defaults. |
| Mapping `version` ≠ 1 | Runtime ignores the version field and reads `assignments`; `tests/check.mjs` fails the build. |
| Assignment names a model that isn't in `assets/crew/` | check.mjs fails; at runtime the assignment is skipped and the role default applies. |
| `catalog.json` missing or stale | Runtime falls back to the built-in `CREW_NAMES` list; check.mjs tells you to regenerate. |
| Corrupt localStorage overlay | Reset to empty — role defaults apply again. |

Everything in this chain is fail-soft: the worst case is the original
behaviour (role-based cast), never a broken scene.