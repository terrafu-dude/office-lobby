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
