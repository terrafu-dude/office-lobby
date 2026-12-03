# Hermes Office Lobby

A three.js office that turns your Hermes fleet into people — profiles walk the room, active agents sit at their desks with live thought and reply bubbles, idle ones relax in the lounge.

> Every line of application code in this repository was written by Hermes Agent (Nous Research), from start to finish. See [Provenance](#provenance).

![The Hermes Office](docs/office-lobby.png)

The Office visualises a real Hermes fleet in a single embedded three.js scene. Each profile appears as a person in the room. Agents that are working sit at desks showing their live reasoning and replies; idle agents wander over to the lounge. The scene carries an event-driven kanban board, a message log, and task papers that agents pick up and hand to one another.

It is one three.js app, used by two hosts: the same document runs inside both the Hermes web dashboard and the Hermes Desktop app. There is no separate UI.

## Features

- **Bigger default office** — a 26x18 floor with three private offices on the west wall, two back-to-back cubicle blocks of four pods (every seat reached from an aisle), an open office of facing desk rows, a lounge with two couches around a coffee table, and a copy corner.
- **Voxel furniture catalogue** — 119 voxel models (chairs, couches, tables, cubicles, cabinets, plants, electronics) that you can place anywhere.
- **Retro pixel UI** — blocky Press Start 2P / Silkscreen type, a 16-colour palette, hard-edged game panels, scanline CRT overlay, chiptune sound effects (all generated locally, no CDN), a boot screen and keyboard-driven menus.
- **Design editor** — a grid for major furniture; free placement and stacking for props; rotation; wall-mounting; undo/redo; camera presets.
- **Animated crew** — agents are voxel characters from the *Voxel Office Crew* pack, with idle, walk, sit and typing animations driven by what they are actually doing.
- **Assign seats** — click any chair or cubicle and give it to an agent; they walk over, sit down, and stay there. Seats survive a reload.
- **Pathfinding** — agents walk with A* around furniture, into cubicles through their open side, never cut corners, and repath automatically when the layout changes.
- **Live data** — the roster comes from `/api/profiles`, the board from the real Hermes kanban (all eight columns), and messages and reasoning thoughts from your actual sessions. No demo data.

## Install in Hermes

> **Crew characters are not in the repo.** The *Voxel Office Crew* licence forbids
> redistributing the models, so they are a build input you supply from your own copy of
> the pack (see [Build the crew characters](#build-the-crew-characters)). Without that
> step the office still runs, with the built-in fallback figures.


Requirements: a Hermes install with the web dashboard enabled. No API keys, no external services, no build step — the 3D assets ship in the repo.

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
- `tools/build-catalog.py` imports the voxel pack and measures each model to build the catalogue.
- `tests/check.mjs` runs the eight static checks against the codebase.

Full architecture notes — data contract, event bridge, game design, milestones — live in [PROJECT.md](PROJECT.md).

## Build the crew characters

The character models come from the **Voxel Office Crew** pack by Wild Ember Goods and are
deliberately **not committed**: its licence allows use in projects but forbids sharing the
assets. Import them from your own copy of the original zip:

```bash
python3 tools/import-crew.py --zip ~/Downloads/Voxel_Office_Crew.zip
python3 tools/import-crew.py --check        # verifies 10/10 characters + licence
```

The importer writes into `dashboard/web/assets/crew/` (git-ignored):

- `<Name>.json` — the pack's `.glb` bytes, unchanged. The dashboard only serves an
  allowlisted set of static suffixes, so the files carry a `.json` extension;
  `dashboard/web/crew.js` reads them as binary glTF containers.
- `LICENSE.txt` / `README.txt` — the pack's own files, verbatim.
- `IMPORT.json` — sizes and sha256 per character.

It refuses to run without the licence file in the zip, and `--check` exits non-zero when the
build is missing, so CI or a fresh clone can't ship a half-built asset dir.

## Development

```bash
node tests/check.mjs                 # 8 static checks (syntax, no CDN, no hex colours, manifests, vendored three.js)
python3 tools/build-catalog.py       # re-import and measure the voxel pack -> catalog.json
cd dashboard/web && python3 -m http.server 8080   # standalone demo, no Hermes required
```

## Credits

- **Voxel Office Crew** (animated agents) by **Wild Ember Goods** — <https://wild-ember-goods.itch.io>. Credit appreciated, not required; see [CREDITS.md](CREDITS.md) and `dashboard/web/assets/crew/LICENSE.txt`.


3D models: **MariaIsMe**, *3D Voxel Office Pack*, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The models are unmodified. Three.js is MIT licensed. Full attribution is in [CREDITS.md](CREDITS.md).

## Provenance

This application was **built entirely by Hermes Agent (Nous Research)**. It is 100% AI-authored — every line of application code in this repository was written by Hermes Agent from start to finish. No hand-written application code and no human code contributions are present.

## Licence

The application code is released under the [MIT Licence](LICENSE). The 3D models remain CC BY 4.0 as described in [CREDITS.md](CREDITS.md).
