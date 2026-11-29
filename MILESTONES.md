# office-lobby — build milestones (embedded game)

The office becomes a small embedded game on an isometric canvas powered by
**Phaser 3** (single-file, MIT) inside the Hermes dashboard/Desktop surfaces.
Each milestone is shippable, testable, and leaves the app in a working state —
the office is usable at every step even when the current milestone is only
partially done.

Legend per milestone:
**Goal** — what it should feel like · **Tasks** — concrete work ·
**Done when** — verifiable acceptance criteria · **Non-goals** — deliberately deferred.

---

## M0 — Foundation & asset pipeline
**Goal:** the office opens a real canvas hosted in the dashboard, with Phaser
loaded and every asset available — the shell everything else hangs off.

- **Tasks**
  - Serve `phaser.min.js` + the asset set (`agent-sprite-sheet.png`,
    `desk.png`, `lobby-lounge.png`, `office-scene.png`) from `web_dist/office-*`.
  - `index.html` loads Phaser then the engine; the 🏢 button / nav open the
    office modal containing a `<canvas>` mount.
  - Phaser `Game` boots with the dashboard's viewport; no console errors.
- **Done when**
  - Office opens to a Phaser canvas; the nav/button/floating-bubbles still work.
  - Network shows `/office-lib/phaser.min.js` + the 4 assets loading 200.
- **Non-goals:** gameplay, interactivity, persistence.

## M0b — Asset & content generation (tile set + sprites)
**Goal:** a coherent, slice-generated art library so the map can be composed
from tiles that provably work together — no mismatched art later.

- **Tasks**
  - **Slice pipeline**: generate a full coherent scene → slice into small tiles
    → a matching tile set (floor, wall, cubicle, desk, chair, sofa, coffee,
    cooler, plants, rug, bookshelf, presentation board). Script it (PIL) so
    regenerating/adding art is repeatable, not manual.
  - **Multi-angle furniture**: chairs/desks at 4 rotations (up/down/left/right)
    so they orient to a seated agent.
  - Agent sprite sheet remade **to match the tile style** with facing
    directions AND **seated poses** (seated-at-desk working, sitting idle) so
    agents visibly sit when working.
  - Verify tiles tile/seam together and share a palette.
- **Done when**
  - The tile set is committed as assets + a small `scripts/slice.py`; a test
    map composed of tiles renders without seams or mismatched colors.
- **Non-goals:** game logic; this is art only.

## M1 — Floor & camera (the game view)
**Goal:** a zoomable, pannable isometric room — the first thing that makes it
feel like a game, not a dashboard panel.

- **Tasks**
  - Source the **LimeZu 48×48 sprite packs** for the floor: Modern Office
    (desks, chairs, walls, office furniture) + Modern Interiors (décor, lobby,
    characters) — `Downloads/Modern_Office_Revamped_v1.2` and
    `Downloads/moderninteriors-win`. Import the 48×48 sheets/singles into
    `assets/`.
  - Draw an isometric grid (`rotateX`-free math projection) as tile graphics;
    tint the lobby zone; lay the concept `office-scene.png` beneath.
  - Camera: **mouse-wheel zoom** (clamped, e.g. 0.5×–3×), **drag to pan**, mouse
    position under the cursor stays anchored while zooming; world bounds clamp.
  - Draw the default room: N desks (one per profile) + a lobby.
  - **Record asset attribution** in `CREDITS.md` (LimeZu + 0a3r; license gate:
    commercial use requires the paid Interiors pack, not the free one).
- **Done when**
  - Wheel zooms smoothly anchored under the cursor; drag pans; you can't scroll
    out of the world.
  - Default desks + lobby are visible and stable at all zoom levels.
  - LimeZu 48×48 sprites are served from `assets/` and credited in `CREDITS.md`.
- **Non-goals:** agents, editing, selection.

## M2 — Agents as animated sprites (live state machine)
**Goal:** every profile is a 2D agent on the floor whose pose, position and
bubbles follow its real Hermes activity.

- **Tasks**
  - Load the sprite sheet as a Phaser spritesheet (3×4 grid). Animations:
    idle (row 1), **3-frame walk** (row 2), working (row 3), thinking (row 4).
  - Wire gateway events → state: `reasoning.delta`→thinking, `message.delta`→
    working, `tool.start`→working, `message.complete`→idle.
  - Agent sits at its assigned desk when active (task title `Text` above the
    desk), and **walks** (tween + walk anim) to the lobby when it goes idle;
    offline = dark desk, sprite hidden.
  - Per-profile color tint on the base robot.
- **Done when**
  - A real agent turn moves a sprite to its desk with the walk cycle and shows
    the task title; idle agents rest in the lobby; offline desks are dark.
- **Non-goals:** clicks/selection, editing, progression.

## M3 — Interactivity & selection
**Goal:** you can interact with the world — pick an agent, read its stats,
manage a desk — without fighting the pan/zoom.

- **Tasks**
  - Disambiguate **tap (click) vs drag** (drag threshold): tap a desk's
    **monitor** → **screen-peek**; tap the desk body → **assign menu**; tap an
    agent → **stats panel** (state, task, tasks/tokens, xp, level).
  - **Screen-peek**: a desk's monitor opens that agent's live screen (session
    title, streaming thinking + reply, recent tool calls, tokens) styled like
    the Hermes desktop; follows the agent live; marks idle/offline. The
    **presentation board** tile hosts the leaderboard/stats summary.
  - Render panels as DOM overlays over the canvas.
- **Done when**
  - Tap selects the right agent/monitor/desk after panning/zooming; drag still pans.
  - Screen-peek, assign menu, and stats panel all work live.
- **Non-goals:** editing the floor layout.

## M4 — Design mode (build your office)
**Goal:** the room is a place the operator designs — desks can be placed,
removed, moved, and workers assigned — exactly per the spec decision #4.

- **Tasks**
  - Design toggle: enter edit mode → tap an empty tile to **place a desk**,
    tap a desk to **assign/move/remove** it; lobby movable/resizable; décor slots.
  - Persist the room layout (`localStorage` web / `ctx.storage` desktop) and
    reload it on boot; unassigning clears the agent.
- **Done when**
  - The floor is editable and the edits survive a reload; a desk can be
    assigned to any free profile.
- **Non-goals:** buying furniture with currency.

## M5 — Gamification
**Goal:** a light progression loop that makes the office feel alive over time.

- **Tasks**
  - **XP/level** per agent (earn on turn completion/tokens); level badge over
    the desk; **leaderboard** panel; a few **achievements** ("Long shift",
    "Heavy thinker", "Fast stack").
  - Idle **lobby chatter** (random flavor lines); ambient cycles (day/night tint).
- **Done when**
  - Levels visibly rise as agents work and persist across reloads; leaderboard
    sorts; lobby feels alive.
- **Non-goals:** deep economy, unlocks costing resources (future micr-o-game).

## M6 — Multi-surface & polish (release)
**Goal:** one engine, both surfaces, production polish.

- **Tasks**
  - Port the identical engine to the **Desktop-app page** (`/office`) — same
    Phaser core, only the host differs.
  - Settings: animations on/off, zoom limits, per-profile visibility; Resize
    + DPI handling; keyboard/ARIA for the DOM overlays.
  - **Credit & attribution**: ship the `CREDITS.md` sources — an in-app credits
    overlay (🛈 → "Credits") naming LimeZu (office + interiors art) and 0a3r
    (character generator tool), with links; keep LICENSE.txt summaries current.
- **Done when**
  - Web dashboard and Desktop page render identically; settings are honored;
    the plugin ships end-to-end on `local-hermes` and in the GitHub repo.
  - A credits overlay is reachable in-app and lists LimeZu + 0a3r sources from
    `CREDITS.md` (so the source is added in the release, not just the repo).

---

**Sequencing note**
M1 (camera) is the first thing to land because everything (editing, selecting,
watching) is worse without a good view. M2 must precede M5 (progression needs
real turns). M3 can be interleaved with M4 (both touch the same hit/pointer
code). The engine stays a **single vanilla file + Phaser**, no build step, so
each milestone deploys as: copy file → hard-refresh → verify.

## M1 engine status (2026-11-28, FIXED on host)

The Phaser engine (`web/office-floor.js`) now **boots, registers and runs**.
Fixed on-host (no cursor-agent): deferred boot to DOM-ready; simple fixed-size
config instead of `scale: RESIZE+autoCenter` (that raced Phaser's boot and the
`scene:[Class]` array silently registered 0 scenes); scene started on the game's
`ready` event; removed a bare `game.loop.start()` that left the step callback
undefined and threw `this.callback is not a function` every frame (never
painted); Canvas renderer for reliable presentation.

Verified via `window.officeFloor.debug()`: `floorCount:40, wallCount:22,
propCount:17, layoutBytes:2592`, real `worldRect`, camera framed (zoom 0.5),
`create()` runs, loop running, zero errors. Pixels were not confirmable in the
headless preview (canvas reads blank there), so a real-browser open is the last
render check.

**Live dashboard fallback:** `web/office-preview.js` keeps the 🏢 Office button on
the composed-sprite preview (`/office-mockup.html`) until the engine render is
confirmed in a real browser.
