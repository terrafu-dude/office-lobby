# Hermes Office — Game Design Document

> Status: DRAFT / grilling. Living doc — updated as the project evolves.
> Living dev log: [DEVLOG.md](DEVLOG.md)

## 1. Vision
A 3D office (three.js) where the bots in your Hermes fleet appear as little people that
walk around, take up different tasks at different stations, and reflect the real
state-fulness of you and your team — context stats, tasks, messages, thinking bubbles.
Exposed as a Hermes plugin that talks back to Hermes and carries embedded features.

**Primary goal:** a prototype/demo, developed as a game; later integrated with Hermes as a plugin.

## 2. Player
- Observes and directs/instructs the bots
- Defines new ones (creating a bot = creating a profile; interact with Hermes to create a new profile/bot, later customize it)
- Designs the office (grid-based, expandable, displays agents and tasks/processes)

## 3. Core loop
Give the AI an idea/task → it interacts with the user when needed → otherwise the user observes the bots in an interactive, fun way. While waiting, the user builds new rooms; items represent features/tool calls; tasks are shown on a board (user clicks to see the kanban; a bot goes up and claims it, then carries it around); for deploys, the bot hands a disk to the sysop who deploys it.

**Gamification:** an automated office for designing or completing a real task, in a gamified way.

## 4. First milestone (buildable now)
A three.js webapp demoable in Firefox or Chrome that:
- Displays a grid-based office
- Shows agents walking around (path-following, interacting at random with objects)
- Has chat bubbles
- Agents are clickable → a new menu shows up
- Placeholders for some features not yet implemented

Everything else is deferred until later.

**Milestone 0 (initial prototype, 2026-11-30):** the first build was the standalone three.js scene — low-poly grid office, simulated agents walking/interacting, chat bubbles, clickable agents opening an info menu (status, location, context %, tasks today, task/messaging placeholders). Simulated data only: no real Hermes backend; placeholders for kanban board, task papers/hand-offs, bot-to-bot messaging log, Hermes plugin hooks, and the office design editor. Runs via a static file server (`python3 -m http.server 8080`, open `http://localhost:8080/index.html`) or by opening `index.html` directly. The code has since advanced past this point (see DEVLOG.md for milestone details).

## 5. Visual style
- Low poly, a bit toward pixel art on objects
- Maybe voxel-like art

## 6. Bots / roles
- Creating a bot = creating a profile
- Interact with Hermes to initially create a new profile/bot
- Later, customize it
- Standalone demo uses simulated bots, but via bindings/events expected from Hermes — a unit-test simulation of Hermes

## 7. Rooms / stations (initial set)
- Desk space / cubical area (coder or writer sits there)
- User assigns seats for active workers
- Copy room (tool callers move there)
- Graphic-artist talking (a message to a graphic artist is displayed; they go and talk with them)
- Lobby (bots go to rest)
- Study (bots go to develop their skills)

The player can design the office later so it can expand. It displays agents and tasks/processes.

## 8. Embedded features (simulated in the demo)
- Thinking bubbles — very short preview of what they're thinking
- Bot-to-bot message exchange
- Inspect each bot: context stats, tasks, previous tasks, messages
- Talk with bots and give them instructions
- All read from Hermes in the final plugin (simulated in the demo)

## 9. Task representation
- When a bot works a task, it's represented via an object (e.g. a paper)
- They may carry it around
- They may hand it to someone else if the task changes (e.g. a disk to the sysop for deploys)

## 10. Kanban board (inside the game)
- Columns like the existing kanban board, but inside the game
- Shows columns with tasks
- Extended with labels showing who it's assigned to and how long it's been being worked
- Bots are delegated tasks that exist in the existing Hermes kanban system — this is an extension on it

## 11. Architecture (draft)
- Frontend: three.js scene, desktop-first (Hermes desktop app)
- Backend: Hermes plugin (registers tools/hooks, talks to the Hermes agent/fleet)
- Data: event-driven state (tasks, messages, context, thinking) — not polled
- Plugin: exposed in the Hermes sidebar/command palette
- Standalone demo: simulated bots via bindings/events expected from Hermes

## 12. Build order
1. Three.js office scene + grid + agents walking (path-following, random interactions)
2. Clickable agents → new menu shows up
3. Chat bubbles
4. Placeholders for not-yet-implemented features (rooms, kanban, embedded features)
5. Later: full grid-based office design, rooms, kanban board, embedded features (simulated → real Hermes)

## 13. Risks / notes
- Real-time state from Hermes needs a reliable event source (SSE/websocket/polling fallback)
- "Talking back to Hermes" needs a defined tool/hook contract
- Semi-random/planned game behaviour needs a clear separation from real Hermes state
- Grid-based office design (later) needs a clear editor contract

## 14. Decisions log
- Q1: prototype/demo developed as a game, later wired into Hermes as a plugin
- Q2: player observes and directs/instructs bots, defines new ones, designs the office
- Q3: standalone for three.js dev/testing; later embedded into Hermes as a plugin
- Q4: core loop = give AI an idea/task → it interacts with the user when needed; otherwise user observes the bots and builds rooms while they work
- Q5: standalone demo uses simulated bots, but via bindings/events expected from Hermes
- Q6: first milestone = in-game graphics, characters walking and interacting at random with objects using path following
- Q7: low poly, a bit toward pixel art on objects; maybe voxel-like art
- Q8: desk/cubical workstation; user assigns seats; copy room for tool callers; graphic-artist talking; lobby for rest; study for skill development
- Q9: player designs the office (later), can expand; displays agents and tasks/processes
- Q10: grid-based
- Q11: creating a bot = creating a profile; interact with Hermes to create a new profile/bot; later customize it
- Q12: embedded features read from Hermes
- Q13: kanban board inside the game, columns like existing kanban; labels show assignee + how long worked; bots delegated tasks from existing Hermes kanban
- Q14: MVP = three.js webapp (Firefox/Chrome), grid-based office, add elements/expand, placeholders for not-yet-implemented features
- Q15: embedded features simulated in the demo
- Q16: first buildable milestone = three.js office + agents walking around + chat bubbles + clickable agents → new menu shows up; everything else deferred
