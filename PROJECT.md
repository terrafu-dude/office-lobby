# Hermes Office Lobby

A three.js office for your Hermes fleet: profiles appear as people — active ones at
their desks with live thought/reply bubbles, idle ones in the lobby — plus an
event-driven kanban board, a message log, and task papers that get carried and
handed off.

**One app, two hosts.** The office is a single embedded three.js app; the Hermes
**web dashboard** and the Hermes **Desktop app** each embed the *same* document.
There is no second UI.

---

## One product, two hosts

```
office-lobby/                            ← this repo IS the plugin (root = package)
├─ plugin.yaml                           manifest (name, entry point, listens)
├─ __init__.py                           package marker (plugin loader)
├─ dashboard/
│  ├─ manifest.json                      "Office" tab (dashboard loader)
│  ├─ entry.js                           dashboard host: iframe → web/
│  └─ web/                               THE APP (single copy)
│     ├─ index.html  app.js  source.js
│     ├─ vendor/three.min.js
│     ├─ assets/catalog/                 furniture models + catalog.json (CC0)
│     ├─ assets/crew/                   crew character GLBs (CC0)
│     └─ fixtures/hermes-sample.json
└─ desktop/
   └─ plugin.js                          desktop host: iframe → web/ (same doc)
```

- **Dashboard host** — `dashboard/entry.js` registers the `Office` tab and embeds
  `web/index.html` at `/dashboard-web/index.html`.
- **Desktop host** — `desktop/plugin.js` registers `/office` + a sidebar row and
  embeds the *same* `web/index.html` URL in an iframe.
- Both hosts are thin; all behaviour lives in `web/app.js` (+ `web/source.js`).

Desktop base URL: resolves from `localStorage['office.base']` → `host.state.gateway`
→ default `http://127.0.0.1:9120`. Session token: `window.HERMES_DASHBOARD_SESSION_TOKEN`
→ `window.__HERMES_SESSION_TOKEN__` → `localStorage['office.token']` → gateway state.

---

## Run

**Dashboard (local-hermes container)**
```bash
# install straight from GitHub (the repo root is the plugin package)
docker compose exec -T hermes hermes plugins install terrafu-dude/office-lobby --enable
docker compose restart hermes
# or: web dashboard → Plugins → Install → identifier `terrafu-dude/office-lobby`
# open http://127.0.0.1:9120 → log in → Office tab
```
The plugin must be in `plugins.enabled` or asset routes 404 ("Plugin not found").

**Desktop app** — install the unified package (or copy the desktop half to
`~/.hermes/desktop-plugin.js`); set `office.base` if the
dashboard isn't on `http://127.0.0.1:9120`.

**Standalone dev (simulated, no Hermes)**
```bash
cd dashboard/web && python3 -m http.server 8080
# open http://localhost:8080/index.html
```

---

## Data layer (`web/source.js`)

One interface, two adapters — the scene never knows which:

| method | purpose |
|---|---|
| `roster()` | agents: `{name, role, color, skin, sysop?}` (D2: from `/api/status`) |
| `tasks()` | board: `{id, title, who, col, startedAt, real?}` (D3: from kanban) |
| `messages()` | message log |
| `createTask(input)` / `assign(id, who)` | write to the real board (D3) |
| `talk(profile, text)` | instruction → profile session (D4, configurable endpoint) |
| `subscribe(fn)` | events; replays current `bridge.mode` |
| `start()` / `getMode()` | lifecycle / `simulated` \| `real` |

Globals: `HERMES_SOURCE_ADAPTER` (`simulated`\|`hermes`), `HERMES_SOURCE_FIXTURE`,
`HERMES_API_BASE`, `HERMES_TALK_PATH`.

### Event envelope
```json
{ "type": "agent.state", "ts": 1735740001234, "data": { "name": "Ada", "state": "thinking" } }
```
Types: `agent.state`, `agent.context`, `task.created|started|completed|assigned`,
`message.delta`, `thinking.delta`, `tool.start`, `bridge.mode`.

### Live bridge (D5)
`subscribe()` opens the dashboard WebSocket `/api/ws?token=<session token>`,
maps office-relevant events, reconnects with exponential backoff, and falls back
to 15 s polling when the socket is unavailable.

### Real kanban (D3)
`GET /api/plugins/kanban/board`, `POST /api/plugins/kanban/tasks`,
`PATCH /api/plugins/kanban/tasks/{id}` — Bearer session token. Hermes statuses map
to office columns: `todo|triage|scheduled|ready` → **todo**; `running|blocked|review`
→ **doing**; `done|archived` → **done**. Timestamps are epoch **seconds** (rebased ×1000).

---

## Game design

- **Vision:** a gamified office that reflects the real state of the fleet (tasks,
  context, messages, thinking) and lets you direct it.
- **Player:** observes and instructs bots; creates bots (= profiles); designs the office.
- **Core loop:** give the AI a task → it asks when needed → otherwise you watch the
  office and build rooms. Items represent tool calls; a bot claims a task paper,
  carries it, hands it off (e.g. a disk to the sysop for deploys).
- **Style:** low poly, leaning pixel-art/voxel on objects.
- **Rooms:** desks/cubicles (seat assignment), copy room (tool callers), lobby (rest),
  study (skills), talking area (graphic artist). Grid-based, expandable.
- **Kanban:** in-game board mirroring Hermes columns, extended with assignee +
  elapsed time; extends the real Hermes board rather than forking it.

---

## Milestones

| ID | Milestone | Status |
|---|---|---|
| M0 | three.js office, walking agents, clickable info menu | ✅ |
| M1 | in-game kanban + task papers | ✅ |
| M2 | messaging log + Talk | ✅ |
| M3 | Hermes plugin hooks / event bridge (simulated → real) | ✅ |
| D0 | event/API contract + source adapter + fixture | ✅ |
| D1 | packaged as Hermes dashboard plugin (single app) | ✅ |
| D2 | real roster — profiles → agents | ✅ |
| D3 | real kanban — extend the Hermes board | ✅ |
| D5 | live event bridge over `/api/ws` | ✅ |
| D4 | real Talk + message log | ✅ (endpoint configurable — confirm route) |
| D6 | persistence, theming, packaging + checks | ✅ (layout still localStorage) |

**Open items:** confirm the real profile-turn endpoint for D4; move layout
persistence server-side; instanced meshes/LOD beyond ~8 agents; stable
`DASHBOARD_SESSION_TOKEN` so the WS survives gateway restarts.

---

## Checks

```bash
node tests/check.mjs
```
`node --check` on the app, no CDN, no 6-digit hex colours, manifests name
`office-lobby`, vendored three.js.

## Furniture & crew catalog (Voxel Foundry)

22 furniture models (chairs, couches, tables, cubicles, cabinets, plants,
electronics, coffee, wall decor) live in `dashboard/web/assets/catalog/`, and
five animated crew characters (GLB-in-.json) in `dashboard/web/assets/crew/`.
All of it is **original procedural work** — voxel geometry synthesised from
recipes by the Voxel Foundry pipeline, never copied from a third-party pack —
and is dedicated to the public domain (CC0-1.0).

`catalog.json` indexes every furniture model: measured bounding box, grid
footprint (`cells`), uniform `fit` scale, mount (`floor`/`surface`/`wall`),
support height and role. In the app every model registers as a furniture type
`m:<id>`, so the design editor places them like any other item (pick from the
**Catalog** dropdown in Design mode).

- Models are stored as `*.model.json` (mesh + palette contract) because the
  dashboard's plugin-asset allowlist serves `.json`, not `.obj`/`.mtl`.
- Characters are GLB bytes under a `.json` extension for the same reason;
  `dashboard/web/crew.js` reads them as binary glTF containers.
- **Provenance: original CC0-1.0 works — see [CREDITS.md](CREDITS.md).**

## Design editor

- **The grid is for major furniture only.** An item is major when its footprint is ≥ 2
  cells or its role is one of desk/lobby/copy/study/cooler/typewriter/chair. Majors snap
  to cells and block navigation. Everything else (mug, papers, notebook, organizer, plant,
  trash can) is a **prop**: free placement inside a cell (`ox`/`oz`, 0.05 snap), stackable,
  never blocking.
- **Props rest on surfaces.** Placement raycasts the pointer against furniture, then
  straight down for the support height — upward-facing faces only and ≤ 1.35, so a cubicle
  wall top can never hold a mug. `y` is stored per item.
- **Rotation at placement.** Rotate button / `R` (Shift+R reverses) turns the selected item
  or the pending type, with a live angle readout; the footprint swaps at 90°/270° for
  collision, bounds checks and the hover highlight.
- **Agents path with A\*** over the real (rotated) footprints: 8-neighbour, no corner
  cutting, nearest-reachable fallback, automatic repath on any layout change
  (`navVersion`), and a startup safety pass so no agent is ever left inside furniture.
- **Debug hook:** append `&debug=1` to expose `window.__officeDebug` (`agents`, `blocked`,
  `navVersion()`, `cellOf(agent)`) for automated verification.

## Repo layout

```
   the product (dashboard + desktop hosts, web app + catalog)
tests/check.mjs         static checks
CREDITS.md              3D asset provenance (CC0 originals)
package.json            dev-only (three.js dependency)
```
