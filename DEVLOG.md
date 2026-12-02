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
- [x] 3D office scene (three.js)
- [x] Walkable little people (bots)
- [x] Stations / workstations
- [ ] Bot state-fulness: context stats, tasks, previous tasks, messages
- [x] Inspect bot (panel)
- [x] Talk with bots / give instructions
- [x] Thinking bubbles (short preview of thought)
- [x] Bot-to-bot message exchange
- [x] Task objects (papers) carried / handed off
- [x] Event-driven kanban board (own, parallel to Hermes')
- [x] Hermes plugin hooks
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
17. ~~What's the first buildable thing you want — is the three.js office + walking agents + clickable chat bubbles the first milestone?~~ **ANSWERED:** yes.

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

---

## Milestone 0 — three.js office scene + agents walking + clickable agents (2026-11-30)
Kanban: t_0375461a (done). Decomposed into 6 children (all done).

- What was built: standalone three.js scene — low-poly grid office (voxel-tile floor, walls, desks with monitors, copy room, lobby sofa + rug, study shelf, plants, water cooler); 4 simulated bot agents (Ada/Coder, Bo/Tool Caller, Cy/Graphic Artist, Dev/Writer) with grid BFS path-following and random interactions with objects; chat/thinking bubbles (HTML overlay projected from 3D); clickable agents that open an info menu (status, location, context %, tasks today, task/messaging placeholders).
- How to run: any static file server from the folder, e.g. `python3 -m http.server 8080` then open `http://localhost:8080/index.html`. Also works by opening `index.html` directly in Firefox/Chrome. three.js r160 is vendored at `vendor/three.min.js` (no CDN needed at runtime).
- Simulated data only — no real Hermes backend. Placeholders for: kanban board, task papers/hand-offs, bot-to-bot messaging log, Hermes plugin hooks, office design editor.

**Verification (headless browser, 2026-11-30):** page loads with zero JS errors; 5 agents present and moving (4 bots + Sam Sysop); chat/thinking bubbles render; clicking Ada opens the menu (name/role/status/context/tasks shown); screenshot confirms scene renders.

## Milestone 1 — in-game kanban board + task papers (2026-12-01)
Kanban: t_6b811e02 (done). Decomposed into 5 children (all done).

- `index.html` — Kanban button in the topbar, slide-out `#kanban` panel with three columns (To do / In progress / Done), task cards showing title, assignee and elapsed time, close button. Removed "Kanban board" and "Task papers / hand-offs" from the not-yet-implemented panel.
- `app.js` — simulated task data (6 tasks across the three columns), `renderKanban()` builds cards (textContent only, no innerHTML injection), elapsed-time formatting, 1s live refresh while the panel is open, toggle via button/close. Per-agent paper mesh (white sheet + rule line) attached to the agent group, hidden by default; `updateTaskPapers()` (called each frame) shows the paper and sets `a.carrying` to the title of the agent's `doing` kanban task (Ada + Bo carry papers). Agent menu shows `carrying: <task title>` in the Current task section.
- Not wired to the real Hermes kanban system yet — simulated data only.

**Verification (headless browser, 2026-12-01):** page loads with no JS errors; 5 agents present (Ada/Bo/Cy/Dev + Sam Sysop); Kanban button opens the panel; 6 cards render (2/2/2 per column); elapsed times show (e.g. `15m`, `1h 36m`), unassigned todo tasks show `—`; Ada and Bo (doing tasks) carry papers and show `carrying: <title>` in the agent menu; page loads with no JS errors.

## Milestone 2 — messaging log panel + Talk section (2026-12-01)
Kanban: t_efae3d51 (messaging log) + t_0c34af94 (Talk section), decomposed into t_bc78fd7d (panel cleanup); all done. (Note: the earlier "Milestone 2 — task hand-offs" entry below was implemented before the kanban board existed and is untracked; the kanban-tracked M2 is this messaging + Talk milestone.)

- `index.html` — Messages button in the topbar; slide-out `#messages` panel (mirrors kanban panel pattern) with close button; `#messages-list` container; Talk section in the agent info menu (text input + Send button, Enter also works, note text). Not-yet-implemented panel now lists only "Hermes plugin hooks" — "Bot-to-bot messaging log" and "Talk-with-bots + instructions" were never in the panel (verified in git history), so no removal was needed.
- `app.js` — `renderMessages()` populates `#messages-list` with 6 simulated bot-to-bot messages (Ada→Bo, Bo→Cy, Cy→Dev, Dev→Ada, Sam→Ada, Ada→Sam), each showing sender→recipient and text; `#messages-btn` toggles the panel open/closed, `#messages-close` closes it; panel re-renders on open. Talk: `sendTalkInstruction()` reads `#talk-input`, sets a visible chat bubble (`On it — <instruction>`, opacity 1) on the selected agent, clears its interact target, walks it to a random free target cell via a real BFS path (`state=walking`), and falls back to `state=thinking` if no path; input clears after send; Enter key works.
- Not wired to the real Hermes backend yet — simulated data only.

**Verification (headless browser, 2026-12-01, served at http://127.0.0.1:8141/index.html):** page loads with no JS errors; clicking the Messages button opens the panel and renders 6 simulated messages (Ada→Bo, Bo→Cy, Cy→Dev, Dev→Ada, Sam→Ada, Ada→Sam); close button closes it; selecting Ada and sending a Talk instruction ("Go to the copy room") produces a visible bubble ("On it — Go to the copy room", opacity 1) and `state=walking` with a real path (len 5); the not-yet-implemented panel shows only "Hermes plugin hooks"; the page loads cleanly with zero JS errors.

## Milestone 3 — Hermes plugin hooks (2026-12-01)
Kanban: t_4c56b0a3 (this task); built on t_5e2a4982 (plugin.yaml) + t_0826f419 (event bridge) + t_8afff401 (status indicator); all done. (Note: the pre-kanban "Milestone 3 — grid-based office design editor" entry below is an untracked 2026-11-30 build and is not the same thing — this kanban-tracked Milestone 3 is the plugin hooks work.)

- `plugin.yaml` — rewritten as a proper Hermes plugin manifest: kept name/version/description/author, added license (MIT), entry_point (`app.js`), kind (`standalone`), capabilities (tasks / agent-state / context-updates), listens (`tasks`, `agent.state`, `context.update`, plus the gateway event names from `desktop/plugin.js`: `reasoning.delta`, `thinking.delta`, `message.delta`, `tool.start`, `turn_started_at`), and tags (office, threejs, visualization). Note: Hermes's manifest loader ignores unknown fields, so `entry_point` is advisory metadata; `listens`/`capabilities` are the declared subscription surface. Validated as parseable YAML with PyYAML.
- `app.js` — Hermes event bridge (`window.__hermes.bridge()` / `bridgeSubscribe(fn)` / `bridgeEmit(ev)`): subscribes to tasks (created/started/completed), agent.state changes, context.update, and message events; applies them to the office scene (agent states/bubbles, kanban columns, task papers, context stats, message log). Real backend path via EventSource to `window.HERMES_BRIDGE_ENDPOINT`; falls back to a simulated event source (one event ~every 2.6s) when no endpoint is present or the connection fails. `subscribe()` replays the current bridge mode to new listeners.
- `index.html` — Plugin status indicator in the topbar (dot + label): amber dot + "Plugin: Simulated" in simulation mode, green dot + "Plugin: Connected" when the bridge reports real; wired to `bridge.subscribe` and updates on `bridge.mode` events.
- `index.html` — removed "Hermes plugin hooks" from the not-yet-implemented panel (it's now implemented).

**Verification steps (headless browser / local static server, 2026-12-01):**
1. `python3 -m http.server 8080` from `/opt/data/office-lobby`, open `http://localhost:8080/index.html` (or open `index.html` directly in Firefox/Chrome).
2. Confirm the page loads with zero JS console errors.
3. Confirm the topbar shows the amber dot + "Plugin: Simulated" label (default simulated mode).
4. Run `window.__hermes.bridgeEmit({ type: 'bridge.mode', data: { mode: 'real' } })` in the console — indicator flips to green dot + "Plugin: Connected"; emit `mode: 'simulated'` — returns to amber.
5. Run `window.__hermes.bridgeEmit({ type: 'task.created', data: {...} })` (or watch the simulation) — the kanban board gains the task, the carrying agent's paper appears, and an agent bubble/state updates; `context.update` changes a bot's context %; `message` events land in the message log; `agent.state` changes the agent's bubble/state.
6. Reload the page and confirm the indicator replays the current mode (subscribe replay) and the scene is still error-free.

**Verification (headless Chromium, 2026-12-01, per parent tasks):** `node --check app.js` OK; headless load with no console errors; bridge mode `simulated` by default; manual `bridgeEmit` for task.created / context.update / message / agent.state all applied (task card added, Bo ctx 42, message in log, Cy thinking); timer-driven simulation observed changing agent states; `subscribe()` replays current mode to new listeners; indicator flips amber↔green on bridge.mode toggles.

## Milestone 2 — task hand-offs (2026-11-30)
Not tracked on kanban board (implemented in code before kanban tickets were created).

- `app.js` — new Sysop agent (Sam, role "Sysop", purple) added to the roster (5 agents total). New hand-off flow: `startHandoff(agent)` spawns a flying paper mesh that arcs from the source agent to the Sysop over ~1.6s, then reassigns the kanban task and the Sysop's paper appears in hand. `updateTaskPapers()` suppresses the source/target papers while a hand-off is in flight. New "Hand off to Sysop" button in the agent menu. The agent menu also shows the in-flight state ("Handing off…").
- `index.html` — hand-off button in the menu, title/subtitle bumped to Milestone 5.
- Not wired to the real Hermes kanban system yet — simulated data only.

**Verification (headless browser, 2026-11-30):** page loads with no JS errors; 5 agents present (Sam = Sysop); Ada and Bo carry papers; opening Ada's menu and clicking "Hand off to Sysop" starts the hand-off; after ~2s the paper has flown to Sam — Sam carries the task, Ada's carrying is null, kanban `doing` column shows the task assigned to Sam; the in-flight menu button is disabled and shows "Handing off…" during the animation.

## Milestone 3 — grid-based office design editor (2026-11-30)
Not tracked on kanban board (implemented in code before kanban tickets were created).

- `index.html` — Design button in the topbar, bottom design bar (palette of 6 furniture types + Delete/Reset buttons + hint text), title/subtitle bumped to Milestone 6, "Office design editor" removed from the not-yet-implemented panel.
- `app.js` — data-driven furniture layout (`layout` array) replacing the hardcoded furniture block. Furniture types (desk/sofa/plant/shelf/cooler/copy) with footprint sizes; `cellsFree()` collision/bounds check; `placeItem()`/`removeItem()`/`updateItem()`; `rebuildInteractables()` derives interactables from the layout; localStorage persistence (`hermes-office-layout-v1`) with validation + fallback to the default layout; grid overlay (blue lines) shown in design mode; cell highlight on hover; selection ring on the selected item; click-to-place / click-to-select / drag-to-move / Delete key + Delete button / Reset layout button; design mode disables orbit + agent-click inspection, closes the menu, and hides the feature panel.
- Simulated data only — no real Hermes backend.

**Verification (headless browser, 2026-11-30):** page loads with no JS errors; Design toggles on/off; clicking a free cell places the active palette item; clicking an existing item selects it and Delete key/button removes it; dragging a selected item to a free cell moves it; layout persists across reload; Reset layout restores the default 15-item layout; the page loads cleanly in both view and design modes.

---

## Kanban board status
- M0 (t_0375461a) — done ✅
- M1 (t_6b811e02) — done ✅
- M2 (t_6427cf90) — messaging + talk (done via t_efae3d51 / t_0c34af94 / t_bc78fd7d; ticket archived)
- M3 (t_4c56b0a3) — Hermes plugin hooks (plugin.yaml + event bridge + status indicator) — done ✅ (t_7b977d38 archived, not started)

Note: Milestones 2 and 3 (task hand-offs, design editor) were implemented in the code before the kanban board was set up, but are not tracked on the kanban board. Milestone 2 (messaging + talk) is implemented — see the Milestone 2 entry above.

---

## Next — Dashboard integration (spec'd, not started)

Standalone prototype is at M3. The next track wires it into the running Hermes
**web dashboard** with real fleet/kanban/chat data: **[docs/MILESTONES-DASHBOARD.md](docs/MILESTONES-DASHBOARD.md)**
(`D0` contract → `D1` ship as a dashboard plugin → `D2` real profiles →
`D3` real kanban → `D5` live WS bridge → `D4` real Talk → `D6` persistence/theming/packaging).
printf '\n## D3 — Real kanban (2026-12-02)\n\n- **source.js**: HermesAdapter now implements `tasks()` (GET /api/plugins/kanban/board),\n  `createTask()` (POST /tasks), `assign()` (PATCH /tasks/{id}) against the live Hermes\n  board; real Hermes statuses map to the office columns (ready/triage/scheduled -> todo,\n  running/blocked/review -> doing, done -> done); epoch-second timestamps rebased to ms.\n- **Auth**: gated plugin routes take `Authorization: Bearer <session token>` (the\n  `session_token` provider); frame-chain discovery reads the token from the dashboard\n  parent so the embedded same-origin scene authenticates automatically. Basic auth +\n  X-Hermes-Session-Token kept for D2 compatibility; simulated fallback on any failure.\n- **app.js**: kanban board now renders real tickets, task papers bind to real `t_…` ids,\n  card click opens a detail drawer with the real Hermes fields (id/assignee/status/\n  priority/dates/body), and a new-ticket input creates via the adapter; kanban note is\n  mode-aware (Connected vs Simulated).\n- **docs/KANBAN-API-SHAPES-D3.md**: response shapes captured live (board, create, assign,\n  delete) with column + timestamp mappings.\n- Verified: node --check on all changed JS; 18/18 harness assertions against the live\n  board (create appears, real id, assign->sysop, delete, fallback on 401 & network-down);\n  headless scene render — mode=real, ticket created from the UI lands on the board, card\n  click shows real id, zero console errors, cleanup done.
