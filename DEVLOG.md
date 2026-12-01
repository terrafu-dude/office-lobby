# Hermes Office — Living Development Document

> Living document. Updated as the project evolves. Status: **DRAFT / grilling**.

## Vision
A 3D office (three.js) where the bots in your Hermes fleet appear as little people that
walk around, take up different tasks at different stations, and reflect the real
state-fulness of you and your team — context stats, tasks, messages, thinking bubbles.
Exposed as a Hermes plugin that talks back to Hermes and carries embedded features.

**Primary goal (Q1):** a prototype/demo, developed as a game; later integrated with Hermes as a plugin.

## Source request (verbatim intent)
- Little people that can walk around
- Assume different tasks at different stations
- Semi-random/planned for the game part (dev of the game)
- Hooks to follow the state-fulness of Hermes and your team
- Exposed as a plugin
- Talk back to Hermes, embedded features
- Inspect each person (bot): context stats, tasks, previous tasks, messages
- Talk with bots, give them instructions
- Thinking bubbles: very short preview of what they're thinking
- Bots message back and forth
- When a bot works a task, it's represented via an object (e.g. a paper) carried around, handed off if the task changes
- Own kanban board, similar to Hermes', but event-driven

## Features (to be refined via grilling)
- [ ] 3D office scene (three.js)
- [ ] Walkable little people (bots)
- [ ] Stations / workstations
- [ ] Bot state-fulness: context stats, tasks, previous tasks, messages
- [ ] Inspect bot (panel)
- [ ] Talk with bots / give instructions
- [ ] Thinking bubbles (short preview of thought)
- [ ] Bot-to-bot message exchange
- [ ] Task objects (papers) carried / handed off
- [ ] Event-driven kanban board (own, parallel to Hermes')
- [ ] Hermes plugin hooks
- [ ] Plugin talks back to Hermes + embedded features

## Architecture (draft)
- Frontend: three.js scene, desktop-first (Hermes desktop app)
- Backend: Hermes plugin (registers tools/hooks, talks to the Hermes agent/fleet)
- Data: event-driven state (tasks, messages, context, thinking) — not polled
- Plugin: exposed in the Hermes sidebar/command palette

## Open Questions (grilling — one at a time)
1. ~~What is the primary goal/scope, and who is this for?~~ **ANSWERED:** prototype/demo, developed as a game; later integrated with Hermes as a plugin.
2. ~~What is the player's role/goal in the game?~~ **ANSWERED:** observe and direct/instruct the bots; define new ones; design the office.
3. ~~What is the target platform / how should the game run?~~ **ANSWERED:** standalone for the three.js development and testing; later embedded into Hermes as a plugin.
4. ~~What's the core loop / scope of the game?~~ **ANSWERED:** core loop = give the AI an idea/task; it interacts with the user when needed; otherwise the user observes the bots in an interactive/fun way. While waiting, the user builds new rooms; items represent features/tool calls; tasks are shown on a board (user clicks to see the kanban; a bot goes up and claims it, then carries it around); for deploys, the bot hands a disk to the sysop who deploys it. Gamification = an automated office for designing or completing a real task, in a gamified way.
5. ~~How should the bots work in the standalone demo?~~ **ANSWERED:** standalone, but using bindings / events expected from Hermes — pretty much a unit test simulating Hermes.
6. ~~What's the first milestone?~~ **ANSWERED:** in-game graphics, with characters walking and interacting at random with objects using path following; simulate to events they would react to, to follow the state of the bots.
7. ~~What's the visual style / art direction?~~ **ANSWERED:** low poly, a bit toward pixel art on objects; maybe voxel-like art.
8. ~~What kinds of stations / rooms exist, and how does the player design the office?~~ **ANSWERED (in progress):** desk space / cubical area (coder or writer sits there); user assigns seats for active workers; tool callers move to a copy room; a message to a graphic artist is displayed and they go and talk with them; a lobby where bots go to rest; a study where they go to develop their skills.
9. ~~Is that the full list of rooms/stations?~~ **ANSWERED:** no — the player should be able to design the office later so it can expand; it displays agents and tasks/processes.
10. ~~How does the player design the office?~~ **ANSWERED:** grid-based.
11. ~~What kinds of bots / roles exist, and how does the player define new ones?~~ **ANSWERED:** creating a bot = creating a profile; they may interact with Hermes to initially create a new profile or bot, then later they would be able to customize it.
12. ~~How do the embedded features work — thinking bubbles, bot-to-bot messaging, inspect?~~ **ANSWERED:** it reads that from Hermes.
13. ~~What does the kanban board look like?~~ **ANSWERED:** columns like the existing kanban board, but inside the game; shows columns with tasks, extended with labels showing who it's assigned to and how long it's been worked, so you don't have to inspect details. Bots are delegated tasks that exist in the existing Hermes kanban system — this is an extension on it.
14. ~~What's the MVP / first milestone?~~ **ANSWERED:** three.js webapp demoable in Firefox or Chrome; displays a grid-based office; lets you add elements or expand it, with placeholders for some features not yet implemented.
15. ~~How do the embedded features work in the demo?~~ **ANSWERED:** simulated.
16. ~~What's the scope of the first buildable milestone?~~ **ANSWERED:** a three.js office; agents walking around; chat bubbles; agents clickable → a new menu shows up; everything else deferred till later.
17. What's the first buildable thing you want — is the three.js office + walking agents + clickable chat bubbles the first milestone?

## Decisions
- Q1: prototype/demo developed as a game, later wired into Hermes as a plugin.
- Q2: player observes and directs/instructs bots, defines new ones, designs the office.
- Q3: standalone for the three.js dev/testing; later embedded into Hermes as a plugin.
- Q4: core loop = give AI an idea/task → it interacts with the user when needed; otherwise the user observes the bots and builds rooms while they work. Items = features/tool calls; tasks shown on a board → bot claims → carries → hands off (e.g. a disk to the sysop for deploys). Gamification = an automated office for designing/completing a real task, gamified.
- Q5: standalone demo uses simulated bots, but via bindings/events expected from Hermes — a unit-test simulation of Hermes.
- Q6: first milestone = in-game graphics, with characters walking and interacting at random with objects using path following; simulate to events they would react to, to follow the state of the bots.
- Q7: low poly, a bit toward pixel art on objects; maybe voxel-like art.
- Q8: desk/cubical workstation; user assigns seats; copy room for tool callers; graphic-artist talking; lobby for rest; study for skill development.
- Q9: player designs the office (later), can expand; displays agents and tasks/processes.
- Q10: grid-based.
- Q11: creating a bot = creating a profile; interact with Hermes to create a new profile/bot; later customize it.
- Q12: embedded features (thinking bubbles, messaging, inspect) read from Hermes.
- Q13: kanban board inside the game, columns like existing kanban; labels show assignee + how long worked; bots delegated tasks from existing Hermes kanban (extension on it).
- Q14: MVP = three.js webapp (Firefox/Chrome), grid-based office, add elements/expand, placeholders for not-yet-implemented features.
- Q15: embedded features simulated in the demo.
- Q16: first buildable milestone = three.js office + agents walking around + chat bubbles + clickable agents → new menu shows up; everything else deferred.

## Risks / Notes
- Real-time state from Hermes needs a reliable event source (SSE/websocket/polling fallback)
- "Talking back to Hermes" needs a defined tool/hook contract
- Semi-random/planned game behaviour needs a clear separation from real Hermes state

## Timeline
(pending grilling)

## Milestone 0 — initial prototype (2026-11-30)
Baseline state of the demo before numbered milestones:

- What was built: standalone three.js scene — low-poly grid office (voxel-tile floor, walls, desks with monitors, copy room, lobby sofa + rug, study shelf, plants, water cooler); 4 simulated bot agents (Ada/Coder, Bo/Tool Caller, Cy/Graphic Artist, Dev/Writer) with grid BFS path-following and random interactions with objects; chat/thinking bubbles (HTML overlay projected from 3D); clickable agents that open an info menu (status, location, context %, tasks today, task/messaging placeholders).
- How to run: any static file server from the folder, e.g. `python3 -m http.server 8080` then open `http://localhost:8080/index.html`. Also works by opening `index.html` directly in Firefox/Chrome. three.js r160 is vendored at `vendor/three.min.js` (no CDN needed at runtime).
- Simulated data only — no real Hermes backend. Placeholders for: kanban board, task papers/hand-offs, bot-to-bot messaging log, Hermes plugin hooks, office design editor.

(The code has since advanced past this point; see the numbered Milestone sections below and the current Milestone 6 header in `index.html`.)

## Milestone 1 — three.js prototype (2026-11-30)
Built a standalone, low-poly grid-based office demo in `/opt/data/hermes-office/`:

- `index.html` — single-page app: title bar, hint pill, "Not yet implemented" feature panel, clickable-agent info menu.
- `app.js` — three.js scene: 16×12 voxel-tile floor, back/left walls, 4 desks (monitors), copy room, lobby sofa + rug, study shelf, plants, water cooler, placeholder kanban board on the wall.
- 4 simulated bot agents (Ada/Coder, Bo/Tool Caller, Cy/Graphic Artist, Dev/Writer) with grid BFS path-following, random interaction with objects (desks, copy machine, sofa, study shelf, water cooler), chat/thinking bubbles (HTML overlay projected from 3D), and click-to-open info menu (status, location, context %, tasks today, task placeholder, messaging placeholder).
- Simulated data only; no real Hermes backend. Placeholder sections for kanban board, task papers/hand-offs, bot-to-bot messaging log, Hermes plugin hooks, and office design editor.
- three.js r160 vendored at `vendor/three.min.js` (no CDN needed at runtime).

**How to run:** any static file server from the folder, e.g. `python3 -m http.server 8080` then open `http://localhost:8080/index.html`. Also works by opening `index.html` directly in Firefox/Chrome.

**Verification (headless browser, 2026-11-30):** page loads with no JS errors; 4 agents present and moving (walking/interacting states observed); bubbles render (2 visible at check time); clicking Ada opens the menu (name/role/status/context/tasks shown); screenshot confirms scene renders (floor, walls, desks, agents, UI).

## Milestone 2 — in-game kanban board (2026-11-30)
Added a simulated kanban board overlay to the Milestone 1 app:

- `index.html` — Kanban button in the topbar, slide-out `#kanban` panel with three columns (To do / In progress / Done), task cards showing title, assignee and elapsed time, close button. Removed "Kanban board" from the not-yet-implemented panel.
- `app.js` — simulated task data (6 tasks across the three columns), `renderKanban()` builds cards (textContent only, no innerHTML injection), elapsed-time formatting, 1s live refresh while the panel is open, toggle via button/close.
- Not wired to the real Hermes kanban system yet — simulated data only.

**Verification (headless browser, 2026-11-30):** page loads; 4 agents present; Kanban button opens panel; 6 cards render (2/2/2 per column); elapsed times show (e.g. `14m`, `1h 35m`); unassigned todo tasks show `—`; agents still walking/interacting.

## Milestone 3 — task papers carried by agents (2026-11-30)
Added simulated task papers that agents carry in hand when they have an in-progress kanban task:

- `app.js` — per-agent paper mesh (white sheet + rule line) attached to the agent group, hidden by default; `updateTaskPapers()` (called each frame) shows the paper and sets `a.carrying` to the title of the agent's `doing` kanban task (Ada + Bo carry papers; Cy and Dev don't). Agent menu shows `carrying: <task title>` in the Current task section.
- `index.html` — title/subtitle bumped to Milestone 3; removed "Task papers / hand-offs" from the not-yet-implemented panel.
- Not wired to the real Hermes kanban system yet — simulated data only. Hand-offs (bot → sysop hand-off of a disk, etc.) still not implemented.

**Verification (headless browser, 2026-11-30):** page loads; 4 agents present; Ada and Bo show papers (carrying their `doing` tasks), Cy and Dev do not; kanban button still opens panel with 6 cards; agents walking/interacting.

## Milestone 1 — in-game kanban board + task papers (2026-12-01)
Consolidated entry for the kanban board + task papers work (previously split across the Milestone 2 and Milestone 3 sections). Simulated data only — no real Hermes backend.

- `index.html` — Kanban button in the topbar, slide-out `#kanban` panel with three columns (To do / In progress / Done), task cards showing title, assignee and elapsed time, close button. Removed "Kanban board" and "Task papers / hand-offs" from the not-yet-implemented panel.
- `app.js` — simulated task data (6 tasks across the three columns), `renderKanban()` builds cards (textContent only, no innerHTML injection), elapsed-time formatting, 1s live refresh while the panel is open, toggle via button/close. Per-agent paper mesh (white sheet + rule line) attached to the agent group, hidden by default; `updateTaskPapers()` (called each frame) shows the paper and sets `a.carrying` to the title of the agent's `doing` kanban task (Ada + Bo carry papers). Agent menu shows `carrying: <task title>` in the Current task section.
- Not wired to the real Hermes kanban system yet — simulated data only.

**Verification (headless browser, 2026-12-01):** page loads with no JS errors; 5 agents present (Ada/Bo/Cy/Dev + Sam Sysop — the original 4-agent criterion predates the Milestone 5 Sysop addition); Kanban button opens the panel; 6 cards render (2/2/2 per column); elapsed times show (e.g. `15m`, `1h 36m`), unassigned todo tasks show `—`; Ada and Bo (doing tasks) carry papers and show `carrying: <title>` in the agent menu (verified in the t_15473765 headless check); page loads with no JS errors.

## Milestone 5 — task hand-offs (2026-11-30)
Added a simulated hand-off flow: an agent carrying a `doing` task hands its paper to the Sysop (deploy hand-off), with the paper visibly flying from one agent to the other.

- `app.js` — new Sysop agent (Sam, role "Sysop", purple) added to the roster (5 agents total). New hand-off flow: `startHandoff(agent)` spawns a flying paper mesh (white sheet + rule line) that arcs from the source agent to the Sysop over ~1.6s (`updateHandoff`), then reassigns the kanban task (`task.who` → Sysop) and the Sysop's paper appears in hand. `updateTaskPapers()` suppresses the source/target papers while a hand-off is in flight. New "Hand off to Sysop" button in the agent menu (disabled for the Sysop itself, for agents without a carried task, or while a hand-off is in flight). The agent menu also shows the in-flight state ("Handing off…").
- `index.html` — hand-off button in the menu (`.handoff-btn`), title/subtitle bumped to Milestone 5.
- Not wired to the real Hermes kanban system yet — simulated data only.

**Verification (headless browser, 2026-11-30):** page loads with no JS errors; 5 agents present (Sam = Sysop); Ada and Bo carry papers (their `doing` tasks); opening Ada's menu and clicking "Hand off to Sysop" starts the hand-off (`handoffState()` returns truthy); after ~2s the paper has visibly flown to Sam — Sam carries "Wire Hermes kanban bindings" (paper visible), Ada's carrying is null, kanban `doing` column shows the task assigned to Sam (e.g. `14m` elapsed); the in-flight menu button is disabled and shows "Handing off…" during the animation.

## Milestone 6 — grid-based office design editor (2026-11-30)
Added a design-mode editor for the office: toggle from the topbar, place/move/delete furniture on the grid, persist the layout to localStorage, and reload on boot.

- `index.html` — Design button in the topbar (next to Kanban/Messages), bottom design bar (palette of 6 furniture types + Delete/Reset buttons + hint text), title/subtitle bumped to Milestone 6, "Office design editor" removed from the not-yet-implemented panel.
- `app.js` — data-driven furniture layout (`layout` array) replacing the hardcoded furniture block. Furniture types (desk/sofa/plant/shelf/cooler/copy) with footprint sizes; `cellsFree()` collision/bounds check; `placeItem()`/`removeItem()`/`updateItem()`; `rebuildInteractables()` derives interactables from the layout; localStorage persistence (`hermes-office-layout-v1`) with validation + fallback to the default layout; grid overlay (blue lines) shown in design mode; cell highlight on hover (green translucent plane, sized to the footprint); selection ring (pulsing green ring) on the selected item; click-to-place / click-to-select / drag-to-move (snaps to cell, rejects occupied/out-of-bounds cells) / Delete key + Delete button / Reset layout button; design mode disables orbit + agent-click inspection, closes the menu, and hides the feature panel.
- Simulated data only — no real Hermes backend.

**Verification (headless browser, 2026-11-30):** page loads with no JS errors; Design toggles on/off (grid overlay appears, hint text updates with the active palette type, feature panel hides, topbar button turns green); clicking a free cell places the active palette item (e.g. plant at (4,6)) and selects it; clicking an existing item selects it and Delete key/button removes it; dragging a selected item to a free cell moves it (snap-to-grid, rejected if occupied); layout persists across reload (localStorage); Reset layout restores the default 15-item layout; the page loads cleanly in both view and design modes.
