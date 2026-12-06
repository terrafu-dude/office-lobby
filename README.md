# Hermes Office Lobby

A three.js office that turns your Hermes fleet into people — profiles walk the room, active agents sit at their desks with live thought and reply bubbles, idle ones relax in the lounge.

> Every line of application code in this repository was written by Hermes Agent (Nous Research), from start to finish. See [Provenance](#provenance).

![The Hermes Office](docs/office-lobby.png)

The Office visualises a real Hermes fleet in a single embedded three.js scene. Each profile appears as a person in the room. Agents that are working sit at desks showing their live reasoning and replies; idle agents wander over to the lounge. The scene carries an event-driven kanban board, a message log, and task papers that agents pick up and hand to one another.

It is one three.js app, used by two hosts: the same document runs inside both the Hermes web dashboard and the Hermes Desktop app. There is no separate UI.

## Features

- **Bigger default office** — a 26x18 floor with three private offices on the west wall, two back-to-back cubicle blocks of four pods (every seat reached from an aisle), an open office of facing desk rows, a lounge with two couches around a coffee table, and a copy corner.
- **Voxel furniture catalogue** — 22 voxel models (chairs, couches, tables, cubicles, cabinets, plants, electronics, coffee) that you can place anywhere.
- **Retro pixel UI** — blocky Press Start 2P / Silkscreen type, a 16-colour palette, hard-edged game panels, scanline CRT overlay, chiptune sound effects (all generated locally, no CDN), a boot screen and keyboard-driven menus.
- **Design editor** — a grid for major furniture; free placement and stacking for props; rotation; wall-mounting; undo/redo; camera presets.
- **Animated crew** — agents are original voxel characters (the Voxel Foundry cast), with idle, walk, sit and typing animations driven by what they are actually doing.
- **Assign seats** — click any chair or cubicle and give it to an agent; they walk over, sit down, and stay there. Seats survive a reload.
- **Pathfinding** — agents walk with A* around furniture, into cubicles through their open side, never cut corners, and repath automatically when the layout changes.
- **Live data** — the roster comes from `/api/profiles`, the board from the real Hermes kanban (all eight columns), and messages and reasoning thoughts from your actual sessions. No demo data.

## Install in Hermes

> **All 3D art ships in the repo.** Every model and character is an original,
> procedurally generated work dedicated to the public domain (CC0-1.0) — see
> [CREDITS.md](CREDITS.md). There are no third-party build inputs and no
> import step.

Requirements: a Hermes install with the web dashboard enabled. No API keys, no external services, no build step.

### Via the dashboard

1. Open the Hermes web dashboard.
2. Go to **Plugins → Install**.
3. Enter the identifier `terrafu-dude/office-lobby`.
4. Install and enable the plugin.

### Via the CLI

```bash
hermes plugins install terrafu-dude/office-lobby --enable
```

### Restart after installing

Restarting matters: the dashboard only mounts `/dashboard-plugins/...` asset routes at boot, so reloading the gateway alone leaves the plugin's assets returning 404. For the Docker setup:

```bash
docker compose restart hermes
```

Without a restart, the Office tab shows "plugin not found" for its assets.

### Where to find it

- **Web dashboard** — the **Office** tab.
- **Hermes Desktop app** — the **Office** page.

## Using it

- **Orbit and zoom** — drag to rotate the view, scroll to zoom; look around the whole room.
- **Click a person** — inspect the agent, hand a task off, or talk to them directly.
- **Design mode** — place furniture, rotate it, delete it, or reset the room. Major furniture snaps to the grid; props sit free and can be stacked.
- **Kanban** — the in-room board mirrors the real Hermes board and tracks assignee plus elapsed time.
- **Messages** — a live log of the fleet's messages and reasoning.

## How it works

- One app lives in `dashboard/web/`.
- Two thin hosts iframe the same document: `dashboard/entry.js` (web dashboard tab) and `desktop/plugin.js` (Desktop page).
- `dashboard/web/source.js` exposes one data interface with real and simulated adapters.
- `dashboard/web/assets/catalog/catalog.json` indexes the furniture models (measured footprints, mounts, roles); every model registers as a furniture type `m:<id>` the design editor can place.
- `tests/check.mjs` runs the static checks against the codebase.

Full architecture notes — data contract, event bridge, game design, milestones — live in [PROJECT.md](PROJECT.md). Crew character docs — model schema, per-agent assignment, resolution order, adding new cast — live in [docs/CREW.md](docs/CREW.md).

## Development

```bash
node tests/check.mjs                 # static checks (syntax, no CDN, no hex colours, manifests, vendored three.js)
cd dashboard/web && python3 -m http.server 8080   # standalone demo, no Hermes required
```

## Credits

All 3D models and characters are original, procedurally generated voxel works
dedicated to the public domain (**CC0-1.0**) — generated by the Voxel Foundry
pipeline, no third-party art, no copied voxel data. Full details in
[CREDITS.md](CREDITS.md). Three.js is MIT licensed.

## Provenance

This application was **built entirely by Hermes Agent (Nous Research)**. It is 100% AI-authored — every line of application code in this repository was written by Hermes Agent from start to finish. No hand-written application code and no human code contributions are present.

## Licence

The application code is released under the [MIT Licence](LICENSE). All 3D models and characters are original CC0-1.0 works as described in [CREDITS.md](CREDITS.md).