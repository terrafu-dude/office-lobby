# office-lobby — sprite & asset manifest

The single source of truth for every asset the office game uses. **Art
direction: flat top-down** (orthographic, map-style — straight down, no 3/4
tilt, no perspective walls), dark-teal + warm-orange pixel palette. Keep every
generated sheet in this style or it won't compose.

## Agent sprites (one consistent robot: dark-teal body, orange visor, antenna)

| Sheet | File | Grid | Frames / poses |
|---|---|---|---|
| Seated at desk (top-down) | `assets/gen/agent-seated-topdown.png` | 1×5 | typing anim (f1-3), seated pause (f4), glance away (f5) — used when agent is working at its desk |
| Walk cycle | `assets/gen/agent-walk-cycle.png` | 1×4 | 4-frame stride walk (own, no chair) — pathing desk ⇄ lobby |
| Sit on furniture (flat) | `assets/gen/agent-sit-furniture-flat.png` | 2×2 | sofa sitting, sofa arm, on rug by bookshelf, at coffee table — lobby/idle poses |
| Speaking (idle chat) | `assets/gen/agent-speaking.png` | 1×3 | mouth-open + speech marks → alternate arm → neutral — used when idle agents "talk" in the lobby |
| Idle bob | `assets/gen/agent-idle-bob.png` | 1×2 | neutral ↔ bob-up (smaller shadow) — subtle breathing idle |
| Angles (front/back/sides) | `assets/gen/agent-sprite-sheet.png` | 2×4 | front (south), back (north), right profile (east), left profile (west) / seated-work, seated-idle, typing, walking |
| Tile-style (early) | `assets/gen/agent-tile-style.png` | 2×4 | facing (collapsed) + seated work/idle + walking — superseded by the sheets above but kept |

The engine slices each sheet by its grid (above). The **seated-at-desk** set is
the primary working pose; **walk** is the movement; **sit-on-furniture** covers
lobby idle. Base bot has no baked color — the engine applies a tint overlay per
profile if/when color config is added (see SPEC).

## Tile set (sliced from coherent scenes — full-scene → slice)

| Tile | Asset | Notes |
|---|---|---|
| Floor | `assets/tiles/tile*_floor.png` | uniform, repeatable |
| Wall / Cubicule | `assets/tiles/furn_r0_c0.png` / `furn_r0_c1.png` | room boundary / partition |
| Desk / Chair | `assets/tiles/furn_r0_c2.png` / `furn_r0_c3.png` | workstation |
| Sofa / Coffee / Cooler | `furn_r1_c0/1/2.png` | lobby |
| Plants (pot / big) | `furn_r1_c3.png` / `furn_r2_c0.png` | décor |
| Presentation board | `furn_r2_c1.png` | in-world stats/leaderboard |
| Bookshelf / Rug | `furn_r2_c2.png` / `furn_r2_c3.png` | décor |

## Multi-angle props

| Prop | File | Angles |
|---|---|---|
| Chair | `assets/gen/chair-4angles.png` | up / down / left / right (4 rotations) |

## Scenes

| Scene | File | Use |
|---|---|---|
| Office scene | `assets/gen/office-scene.png` | backdrop / hero |
| Seated overlay proof | `assets/gen/office-seated-overlay.jpg` | reference of bots sitting in chairs |

## Reference mock

`web/mock/office-mockup.html` — a static page that composes the tile set +
seated bots into a preview of the office (floor, desk row, lobby, presentation
board). See it served at `/office-mockup.html` on the dashboard.

## How to add art

1. Prompt a coherent **flat top-down** scene/sheet and slice with
   `scripts/slice-tiles.py` (full-scene→slice) for tiles; keep a single
   character design for sheets.
2. Verify every frame/cell with `vision_analyze` (no cut-offs, no mixed
   perspective, palette consistent).
3. Stage into `assets/` AND the served dir (`web_dist/office-assets/`), and
   update this manifest.
