# office-lobby — build milestones (embedded game)

The office is a small embedded **Phaser 3** game: a single-floor building the
operator can redesign, with each Hermes profile as a 2D agent driven by real
activity. It lives in the **left sidebar** (like Kanban / other plugins — **not**
a floating button) and opens a full office view on the web dashboard and the
Desktop app.

This is a ground-up rewrite (start-over) built around the **assets we now own**
(LimeZu Modern Office + Modern Interiors 48×48, a Character-Generator-2.0-inspired
bot designer) and the **Phaser-embedding lessons** learned during M0/M1. Design
rationale in [SPEC.md](SPEC.md); third-party provenance + license gates in
[CREDITS.md](CREDITS.md).

Each milestone is shippable and leaves the app working. Legend:
**Goal** · **Tasks** · **Done when** · **Non-goals**.

---

## M0 — Foundation: the office in the sidebar
**Goal:** the office opens from a **sidebar nav item** like every other plugin —
no floating button — mounting a real Phaser canvas.

- **Tasks**
  - Add an **"Office" sidebar entry** (web dashboard: injected nav item matching
    the existing nav style; Desktop: plugin page `/office`), like Kanban/plugins.
  - Serving the engine: vendored `phaser.min.js`, `office-floor.js`, assets.
  - Engine boots per the embed rules: **boot on DOM-ready**, **simple fixed
    `width`/`height` config**, start scene on game `ready`, Canvas renderer,
    `window.officeFloor.debug()` → plain JSON; no console errors.
- **Done when**
  - Clicking the **sidebar** item (not a floating button) opens a Phaser canvas
    office; `debug()` returns real JSON; nothing floating on the dashboard.
- **Non-goals:** floor content, agents, interaction.

## M1 — Floor & camera with the real tiles (LimeZu 48×48)
**Goal:** a zoomable, pannable isometric room built from the actual purchased
sprite packs.

- **Tasks**
  - Bring in **Modern Office (Revamped) 48×48** sheets + singles (desks, chairs,
    walls, partitions) and **Modern Interiors** décor into the asset pipeline.
    **License gate: commit the Modern Office sheets (credits-appreciated); the
    paid Modern Interiors pieces are served locally from the user's install,
    never bundled into the repo.**
  - Isometric grid projection; tint the lobby; default room: desk row + lobby.
  - Camera: **wheel zoom** (~0.5×–3×) anchored under cursor, **drag to pan**,
    world-bounds clamp.
  - `CREDITS.md` recorded (LimeZu).
- **Done when**
  - The room renders from LimeZu 48×48 tiles; wheel/drag work; zoom never escapes
    the room; credits file up to date.
- **Non-goals:** agents, editing, selection.

## M2 — Live agents (state machine)
**Goal:** every profile becomes a moving sprite whose pose/position follow real
Hermes activity.

- **Tasks**
  - Spritesheet animations: idle, **3-frame walk**, working, thinking, speaking.
  - Wire gateway events → state (`reasoning.delta`→thinking, `message.delta`→
    working, `tool.start`→working, `message.complete`→idle).
  - Active agent **sits at its assigned desk** (task title above the desk) and
    **walks to the lobby** when idle; **offline = dark desk**, sprite hidden.
  - Per-profile look/color.
- **Done when**
  - A real turn moves an agent to its desk with the walk cycle + task title;
    idle agents rest in the lobby; offline desks are dark.
- **Non-goals:** clicks/selection, editing, progression.

## M3 — Bot-look designer (re-implement Character Generator 2.0)
**Goal:** design each bot's appearance in-browser when configuring the office.

- **Tasks**
  - **Clean-room** composer: stack **Body → Eyes → Outfit → Hairstyle →
    Accessory** (Character Generator 2.0's assembly idea) with a live preview.
    Do **not** vendor the Unity source (GPL copyleft) or bundle LimeZu's paid
    pieces — load pieces from the user's local Modern Interiors `Character
    Pieces` folder, with neutral placeholders as the shipped default.
  - Assign a generated look to a **profile**; **persist** it; the agent wears it
    on the floor (idle, walking, seated).
- **Done when**
  - You can design a look, assign it to a profile, reload, and the agent keeps
    wearing it in the office.
- **Non-goals:** the gateway/office play; this is appearance only.

## M4 — Selection & screen (read the office)
**Goal:** tap into an agent or desk and see what they're actually doing.

- **Tasks**
  - Tap-vs-drag disambiguation; tap a desk's **monitor** → **screen-peek** (live
    session: task title, streaming thinking + reply, recent tool calls, tokens);
    tap an **agent** → **stats panel** (state, task, tasks/tokens, xp, level).
  - **Presentation board** tile hosts the leaderboard / summary.
- **Done when**
  - Clicking selects the right agent/monitor/desk after pan/zoom; drag still pans;
    screen-peek and stats work live.
- **Non-goals:** editing the floor, meetings, bot looks.

## M5 — Human in the office: chat & meetings
**Goal:** the operator works *from inside* the office — talk to an agent, or call
the team into a meeting.

- **Tasks**
  - **Message an agent**: tap an agent → **Message** → start a **real gateway
    session with that profile**; the reply streams into a desk/chat panel and the
    agent speaks.
  - **Call a meeting**: select ≥2 agents → **Meeting** → they **walk to a
    conference/meeting table** and enter `in-meeting`; a **group session** opens
    with all invited agents as participants; meeting ends → they return to
    desks/lobby.
  - Conference table + meeting area placement; visible "in meeting" state.
- **Done when**
  - You can message one agent and get a live reply; you can call 2+ agents to a
    meeting and converse with the group.
- **Non-goals:** scheduling, per-agent attendance history.

## M6 — Design mode & persistence
**Goal:** the room is a place the operator genuinely designs.

- **Tasks**
  - Design toggle: place/remove/move **desks**, **assign/move/remove a worker**
    per desk, move/resize the lobby, place décor.
  - **Persistence** (`localStorage` web / `ctx.storage` desktop) + reload on boot.
- **Done when**
  - The floor is editable and survives a reload; any free profile can be assigned
    to a desk.
- **Non-goals:** buying furniture with currency.

## M7 — Gamification
**Goal:** a light progression loop that makes the office feel alive.

- **Tasks**
  - **XP/level** per agent (turn + tokens), level badge over the desk,
    **leaderboard**, a few **achievements**; idle **lobby chatter**; ambient
    day/night tint.
- **Done when**
  - Levels rise and persist; leaderboard sorts; the lobby feels alive.
- **Non-goals:** deep economy / paid unlocks.

## M8 — Multi-surface & release (incl. credits)
**Goal:** one engine, both surfaces, production polish, and full attribution.

- **Tasks**
  - Port the same core to the **Desktop `/office` page** (host-only difference).
  - Settings (animations on/off, zoom limits, per-profile visibility), resize +
    DPI, keyboard/ARIA for DOM overlays.
  - **Credits overlay** (🛈 → Credits) naming **LimeZu** (office + interiors art)
    and **MrSwordsman / Character Generator 2.0** (bot-designer inspiration), with
    links, sourced from `CREDITS.md`.
- **Done when**
  - Web + Desktop render identically; settings honored; ships end-to-end on
    `local-hermes` + GitHub; credits reachable in-app and up to date.

---

## Sequencing note

M1 (view) precedes everything that needs to be looked at; M2 (agents) must
precede M4/M5 (they depend on readable agents); M3 (bot looks) can run
independent of the floor agents and is a fun early win; M5 (chat/meetings) is the
stand-out differentiator and rides on M2+M4. The engine stays a **single vanilla
file + Phaser**, no build step — each milestone deploys: copy file → hard-refresh →
`debug()` → screenshot.

## Current engine state (from M0/M1, carried forward)

`web/office-floor.js` was fixed on-host and now **boots, registers and runs**:
deferred boot to DOM-ready; simple fixed-size config (the prior
`scale.RESIZE+autoCenter` silently zero-registered the scene); scene started on
`ready`; a bare `game.loop.start()` that killed per-frame rendering was removed;
Canvas renderer. Verified via `debug()`: `floorCount:40, wallCount:22,
propCount:17, layoutBytes:2592`, real `worldRect`, camera framed, loop running,
zero errors. A real-browser open is the remaining render check.

**Sidebar note (M0):** the office must be a **sidebar nav entry** like
Kanban/plugins — the floating-`preview` bridge and any floating button are
temporary only and get replaced by the sidebar route in M0.
