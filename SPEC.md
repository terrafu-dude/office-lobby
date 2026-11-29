# office-lobby — design spec (v3)

A living, game-style office for your Hermes agents, built as a small embedded
**Phaser 3** game inside the Hermes dashboard / Desktop surfaces. Every profile
is a 2D agent sprite in **one designable single-floor building**, driven by real
Hermes state. Build plan lives in [MILESTONES.md](MILESTONES.md).

Locked decisions (design grill):

1. **Layout** — a **single-floor building**, designable by the user; default room
   is **desks in rows + a lobby** where idle agents go.
2. **Engine/style** — **Phaser 3** (embedded, camera-driven canvas), **isometric
   2D pixel-art** over a square grid. Zoomable + pannable.
3. **Gamification** — light now (XP/level/leaderboard/achievements), architected
   to grow later.
4. **Designability** — the room **grows**: place/remove/move desks, **assign a
   worker per desk**, move the lobby/décor. Layout persists.
5. **Activity driver** — live; each desk shows the **task/session title**;
   **clicking an agent opens its stats**.

---

## Core concept

- **Work zone**: desks in rows, one per assigned profile. An agent seated at a
  lit desk = working (mid-turn); the desk shows the current **task title**.
- **Lobby zone**: idle agents gather. An agent **walks** from its desk to the
  lobby when free, and back when a turn starts.
- The whole room is an **embedded canvas** the camera flies through (zoom/pan).

## Engine & camera

- Phaser 3 scene mounted in the office modal (`<canvas>`).
- **Camera**: mouse-wheel **zoom** (clamped ~0.5×–3×) anchored under the cursor;
  **drag to pan**; clamped to the world bounds.
- Renders inside the dashboard — no separate window, no build step (single
  vanilla engine file + `phaser.min.js` served from the dashboard).

## Agent state machine

`offline ⇄ idle(lobby) ⇄ walking ⇄ thinking / working / speaking(at desk)`

| State | Sprite (sheet row/col) | Where | Live trigger |
|---|---|---|---|
| `working` | working/typing (r3c1) | assigned desk, terminal lit | `message.delta`, `tool.start` |
| `thinking` | thinking (r4c1/2) + 💭 | desk | `reasoning.delta` |
| `speaking` | speaking (r4c3) | desk, reply bubble | reply streaming |
| `walking` | walk cycle (r2c1-3 anim) | desk ⇄ lobby | state transition |
| `idle` | idle bob (r1) | lobby | after a turn |
| `offline` | dark desk, no sprite | — | profile not served |

Live source: gateway socket (`reasoning.delta`, `thinking.delta`,
`message.delta`, `tool.start`, session metadata → task title).

## Sprites & animation (redone)

- **Agent sprite sheet** (AI-generated, 3×4 grid, one consistent robot —
  dark teal body, orange eyes/antenna):
  row 1 = idle · row 2 = 3-frame **walk** · row 3 = working (typing/point) ·
  row 4 = thinking + speaking.
- **Animations**: Phaser `Animation`s — idle bob, **walk (3 frames loop)**,
  work, think, speak. **Per-profile tint** (multiply) to color-code agents.
- Furniture/scene: `desk.png`, `lobby-lounge.png`, `office-scene.png` (AI
  concept art). `image-rendering: pixelated`.

## Design mode (build your office)

- Toggle **design** → enter edit mode: **place a desk** on an empty tile,
  **assign/unassign/move/remove** a desk via a per-desk menu, move/resize the
  lobby, place décor.
- Assigning a profile seats that agent there; unassigning empties the desk.
- **Persistence**: room layout saved/loaded (`localStorage` web,
  `ctx.storage` Desktop).

## Gamification (light, extendable)

- **XP/level** per agent (earn on turn complete + tokens); level badge on the
  desk; **leaderboard**; a few **achievements**; idle **lobby chatter**;
  ambient day/night tint.

## Data model

```
room    = { grid:{w,h}, desks:[{id,x,y,profile}], lobby:{x,y,w,h}, decor:[], settings }
agent   = { profile, state, pos, desk, tasks, tokens, xp, title }
persist = localStorage['office.layout']  (web)  /  ctx.storage  (desktop)
```

## Surfaces

- **Web dashboard (`:9119`)** — Phaser canvas host + 🏢 nav/button (primary).
- **Hermes Desktop app** — same Phaser core as the `/office` page.
- One engine file; only the mount host differs.

See **MILESTONES.md** for the incremental build (M0 foundation → M6 release).
