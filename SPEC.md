# office-lobby — design spec (v4)

A living, game-style **office for the Hermes agents**, built as an embedded
**Phaser 3** game. It sits in the **left sidebar** like the Kanban and other
plugins — **not** a floating button — and opens a full office view in the web
dashboard and the Desktop app. Every profile is a **2D agent sprite** in a
single-floor office that the user can redesign, driven by **real Hermes
activity state**.

This is a ground-up rewrite (start-over) informed by (a) the third-party sprite
packs we now own and (b) the Phaser-embedding lessons learned while building
M0/M1. Build plan lives in [MILESTONES.md](MILESTONES.md).

---

## Placement & surfaces

- The office is a **sidebar nav entry** ("Office"), placed alongside **Kanban**
  and the other plugins — a real plugin-style route, **not a floating button**.
- **Web dashboard** (`:9120`): the sidebar entry (injected, matching the
  existing nav style) opens the office view.
- **Hermes Desktop app**: the office is a plugin **page** (`/office`), like
  every other plugin page.
- **One engine core** (single vanilla file + vendored `phaser.min.js`); only
  the mount host differs between surfaces.

## Art (we own these; credit in CREDITS.md)

- **LimeZu Modern Office — Revamped v1.2** (48×48 sheets + singles): desks,
  chairs, walls, partitions, office furniture.
- **LimeZu Modern Interiors (full)** (48×48): décor, lobby furniture, plants,
  room-design layouts, and **character pieces**.
- **AI concept art** (`assets/gen/`) keeps only the **backdrop / decorative
  wall art** roles; the playable floor/furniture comes from the LimeZu packs.
- **Never commit the paid LimeZu pieces into the repo** — they ship locally
  from the user's own Modern Interiors install (CREDITS license gate).

## Engine & camera

- Phaser 3 scene mounted in the office view (a `<canvas>`).
- **Camera**: mouse-wheel **zoom** (~0.5×–3×) anchored under the cursor; **drag
  to pan**; clamped to world bounds.
- Embedding rules (hard-won): boot on **DOM-ready** (not script-eval); **simple
  fixed `width`/`height`** game config (no `scale.RESIZE+autoCenter` — it
  silently zero-registers the scene); **start the scene on the game `ready`
  event**; never call `game.loop.start()` bare (kills per-frame render); Canvas
  renderer; expose `window.officeFloor.debug()` → **plain JSON** as the
  acceptance hook.

## Core concept

- **Work zone**: desks in rows, one per assigned profile. An agent seated at a
  lit desk = working; the desk shows the current **task/session title**.
- **Lobby zone**: idle agents gather (sofas / coffee / rug). An agent **walks**
  desk → lobby when idle and back when a turn starts.
- **Sidebar opens** the office; the view is the pannable/zoomable canvas.

## Agent state machine

`offline ⇄ idle(lobby) ⇄ walking ⇄ thinking / working / speaking(at desk)`

Live source: gateway socket events (`reasoning.delta`, `thinking.delta`,
`message.delta`, `tool.start`, session metadata → task title).

| State | Sprite | Where | Trigger |
|---|---|---|---|
| `working` | working/typing | assigned desk, monitor lit | `message.delta`, `tool.start` |
| `thinking` | thinking + 💭 | desk | `reasoning.delta` |
| `speaking` | speaking + reply bubble | desk | reply streaming |
| `walking` | 3-frame walk | desk ⇄ lobby | transition |
| `idle` | idle | lobby | after a turn |
| `offline` | dark desk, no sprite | — | profile not served |

## Bot look — the designer (re-implement Character Generator 2.0)

Designing a bot for the office lets the user **generate the agent's look** with
an in-browser composer, inspired by Character Generator 2.0 (MrSwordsman):

- **Compose** a character by stacking pieces in order: **Body → Eyes → Outfit
  → Hairstyle → Accessory** (CG2.0's assembly order), with a live preview.
- The piece library loads from the user's local **Modern Interiors /
  Character Pieces** folder locally (48×48), or ships neutral placeholder pieces
  by default — the raw LimeZu art is **not** bundled.
- Each generated look is **assigned to a profile** and **persisted**, so the
  agent enters the office wearing their design (also reflected when seated /
  idle / walking).
- **Clean-room implementation**: study CG2.0's approach, write our own web
  composer — do **not** vendor the Unity source (GPL copyleft + paid sprites
  constraints; see CREDITS.md).

## Monitor screen-peek

Tap a desk's **monitor** → that agent's **screen**: live session/task header,
streaming thinking + reply, recent tool calls, token count — styled like the
Hermes desktop, following the agent live; marks idle/offline. The
**presentation board** tile shows the leaderboard/stats.

## Human in the office — chat & meetings

The operator works **from inside the office**, not just watching it:

- **Message an agent**: tap an agent → **Message** → opens a chat that starts a
  **real gateway session with that profile**; the agent's reply streams into the
  desk / chat panel (and the agent visibly speaks). The human is a participant in
  the office, not an outside observer.
- **Call a meeting**: select two or more agents → **⟳ Meeting** → they **walk to
  a conference/meeting table** and enter a `in-meeting` state; a **group
  session** opens with all invited agents as participants so the human can
  converse with the team at once.
- The office shows who is **in a meeting** (conference table area, meeting
  state) and who is free to message; a meeting ends to return everyone to their
  desks / lobby.

## Design mode

Toggle **design**: place/remove/move **desks**, **assign a worker** per desk via
a per-desk menu, move/resize the lobby, place décor. Assigning seats that agent's
sprite; unassigning empties the desk. **Persistence**: layout saved/loaded
(`localStorage` web / `ctx.storage` desktop).

## Gamification (light, grows later)

XP/level per agent (turn + tokens), level badge on desk, leaderboard, a few
achievements, idle lobby chatter, ambient day/night tint.

## Data model

```
room  = { grid:{w,h}, desks:[{id,x,y,profile}], lobby:{x,y,w,h}, decor:[], settings }
agent = { profile, look:{body,eyes,outfit,hair,accessory,name}, state, pos, desk, tasks, tokens, xp, title }
persist = localStorage['office.layout']  /  ctx.storage
```

## Licensing (summary)

- LimeZu Modern Office + Modern Interiors: commercial-OK (paid Interiors),
  **credit required** for Interiors.
- Character generator idea: **clean-room** re-implementation (not GPL-derivative).
- Phaser 3: MIT. Full detail + URLs in **CREDITS.md**; release ships a credits
  overlay (see M7).
