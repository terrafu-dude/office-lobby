# Decision brief — #4 Agent designer (modular avatar editing)

Source: `docs/avatar-modularity-spike.md` (verified 2026-12-10) · task t_d23dfda1 · for triage card t_c1e07f31

**The question, in one sentence.** Should we build an agent designer that lets users edit an agent's look (colors, accessories, hair, proportions) — and if so, how much of it do we build now?

## Cost (rough, S/M/L)

| Piece | Effort | Why |
| --- | --- | --- |
| (a) AvatarBuilder seam extraction | **M** | One new module wrapping the existing model-swap path, plus a persistence-schema bump and test guards; additive — with no parts attached, rendering is exactly today's behavior, so risk stays low despite many touchpoints. |
| (b) Modular parts | **M** | The art pipeline already bakes accessories/hair internally, so emitting them as attachable part files is a medium pipeline change — but launch-library size is open-ended product work, and every part must be made in-house (CC0 licensing forbids third-party packs). |
| (c) Designer UI + predefined setups | **M** | The existing per-agent crew dropdown is a working precedent to extend, so the UI code is medium; the real cost is the product decisions — which dimensions, persistence, who authors the setups. |

Full promotion = 3×M, strictly sequential (a → b → c).

## Reusable vs. rebuilt if we do nothing

Nothing must be rebuilt. The five character models share an identical, stable rig (verified by direct inspection), today's single-model path keeps working untouched, and the seam is designed to be additive — so **deferring has zero decay cost**. The seam does carry modest standalone value (it unifies the currently scattered look-assignment code and enables near-free per-agent color recoloring), but with no UI it ships no user-facing feature.

## Options

1. **Promote fully.** Build a → b → c. Only if avatar editing is a top priority and you can answer the product questions below today.
2. **Promote seam-only.** Build (a) now; designer deferred. Cheap insurance and modest internal cleanup; no user-facing change; makes any later designer work smaller.
3. **Hold indefinitely.** Do nothing. Valid because waiting costs nothing (above) and the designer is blocked on product answers, not technical ones.

**Recommendation: hold (option 3), with a tripwire.** Nothing decays while we wait, so there is no cost to staying out until you want it. If you decide avatar editing *is* a priority, do not jump to the full build: start with seam-only (option 2) — a self-contained M-sized step — and decide on parts/UI once the questions below are answered.

## Open questions you must answer to unblock

1. **Priority.** Is avatar editing worth building at all — full, seam-only, or no?
2. **Dimensions.** Which look dimensions matter: colors, accessories, hair, proportions — or all four?
3. **Proportions.** Are three discrete builds (standard / broad / slim) acceptable, or do you expect continuous sliders? Sliders mean the rejected morph-target path: full-cast regeneration and the worst fit for the boxy art style.
4. **Persistence.** Is browser-local storage (lost on reset, no cross-machine sync) enough, or must looks survive and sync?
5. **Parts library.** How many accessories/hats at launch, knowing every part must be made in-house?
6. **Predefined setups.** Who authors the first-start looks for existing profiles, and do they map 1:1 onto art-pipeline recipes?

**Follow-up if promoted:** (a) seam first → (b) parts + palette recolor → (c) UI + predefined setups. Each step ships independently.