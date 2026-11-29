# office-lobby — design spec (v2, locked)

A living, game-style office for your Hermes agents. Every profile is a 2D agent
sprite inside **one designable single-floor building**. Where an agent is and
what it does is driven by its real Hermes state.

Locked decisions (from the design grill):

1. **Layout** — a **single-floor building**. Users can design it (move/add/replace
   furniture), but the **default room is desks in rows + a lobby** where idle
   agents go.
2. **Visual style** — **isometric 2D (pixel-art)**, on a square grid underneath.
   Matches the already-sourced AI concept art and keeps the floor editor simple
   (grid cells). Assets: `office-scene.png`, `desk.png`, `lobby-lounge.png`,
   `agent-sprite-sheet.png`.
3. **Gamification** — **light now**; architect so XP/levels/achievements plug in
   later (track counters + derive `level` from `xp` from day one, no heavy UI).
4. **Designability** — the room **grows**: the player designs it — paint floor,
   **place desks**, and use **per-item controls to assign a worker** (profile)
   to a desk. Layout persists (localStorage on web, `ctx.storage` on Desktop).
5. **Activity driver — live**, each desk shows a **short title of the
   session/task** the worker is on; **clicking an agent opens their stats**.

---

## Core concept: one living floor

- **Work zone**: desks in rows, one per assigned profile. An agent seated at a
  lit desk = working (mid-turn); the desk shows the current **task/session title**.
- **Lobby zone**: idle agents gather. An idling agent **walks** from its desk to
  the lobby; when it starts a turn it walls back to its desk.

## Agent state machine

`offline ⇄ idle(lobby) ⇄ walking ⇄ thinking / working / speaking(at desk)`

| State | Sprite | Where | Live trigger |
|---|---|---|---|
| `working`/`speaking` | typing/speaking | assigned desk, terminal lit | `message.delta`, `tool.start` |
| `thinking` | think pose + 💭 | desk | `reasoning.delta` |
| `walking` | walk cycle | path desk ⇄ lobby | state transition |
| `idle` | idle bob | lobby | after a turn |
| `offline` | empty dark desk | — | profile not served |

Presence/task source: gateway socket (`reasoning.delta`, `message.delta`,
`tool.start`, `message.start`/session metadata for the task title).

## Rendering

- Isometric projection over a square grid (`rotateX(60deg) rotateZ(45deg)`),
  sprites counter-rotated to stand upright; `image-rendering: pixelated`.
- Furniture = `desk.png`; scene = `office-scene.png`; agents = sprite cells,
  per-profile color variant, CSS step-animated.

## Design mode

- Toggle **design** → paint floor, **place a desk** (then **assign a profile**),
  **remove/replace** a desk; move/resize the lobby. Per-desk menu = assign /
  unassign / remove.

## Data & persistence

- Room: `{ grid, desks:[{x,y,profile}], lobby:{x,y,w,h}, decor:[] }` persisted
  (`localStorage['office.layout']` / `ctx.storage`).
- Live activity → per-agent state and the desk's task title.
- Per-agent stats: tasks this shift, tokens, last activity, `xp`/`level`
  (reserved for the later progression pass).

## Implementation plan

1. Isometric grid + floor renderer.
2. Default room (desks per profile + lobby).
3. State machine → sprite pose + walk + task title on desk.
4. Design mode (place/assign/remove desks) + persistence.
5. Stats panel on agent select (light) + XP/level hooks.
6. Idle lobby flavor (ambient chat).
