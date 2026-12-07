# Office-Lobby — Future Features (direction, NOT current scope)

These concepts are captured so the refactor (`docs/REFACTOR-PLAN.md`) stays forward-compatible.
They are **not** part of the current effort — documented for later phases.

## 1. Built-in voxel editor
An in-app editor to **configure existing object types or create new ones**, and link them to
specific tool calls or game-simulated actions. Objects should support **many states**, some of
which **cycle a few voxel frames** (animated). Examples:
- Computer: `off` / `on` / `in use`.
- Microwave: `off` / `open` / `open (item in)` / `closed` / `closed (item in, rotating)`.
The editor should be intuitive and operate on **object types** (not one-off instances).

*Refactor implication:* object recipes need a first-class **named-state machine + frame-cycle
animation** concept, and the catalog must anticipate **user-created** object types (not a fixed
hardcoded list). The `ObjectInteraction` contract should expose states as data.

## 2. Tool → world-state rules
Rules that **assign tools to desired game-world states** (e.g. "when tool X runs, object Y enters
state Z"). A small rule engine layered on the existing tool→object bindings.

*Refactor implication:* extend the binding/claim contract from "route to object" to "route to
object **and drive a state**," with rules stored as configurable data.

## 3. User persona + direct control
The **real user** gets an in-world persona and can tell agents to **walk to specific places**.
Agents must **not stand on each other** and should **use pathfinding to seek objects**.

*Refactor implication:* a `persona` entity that behaves like an agent; the `Separation` steering
system and A* pathfinding already cover "don't overlap" + "seek objects" — persona reuses them.

## 4. Agent designer (avatar editing)
Edit an agent's **look**: accessories, hair color/style, body proportions. On first start,
existing profiles get looks from **predefined setups**; the designer lets the user customize.

*Refactor implication:* the current cast is monolithic GLB models. The avatar/appearance layer
should be **modular (composable parts)** so part-based avatars (hair/accessories/proportions) can
slot in later without rewriting the crew system. Keep appearance behind an `AvatarBuilder` seam.

## 5. Bots seek the user persona to talk
When bots need to talk with the real user, they **seek the user's persona in-game** to converse
(rather than only showing a floating bubble).

*Refactor implication:* chat/bubble behavior should be able to **target any entity** (including the
persona) and drive a "walk-to-target → prompt → deliver" behavior, not just render a label.

## 6. Event timeline + per-agent agenda simulation
- **Timeline playback:** replay recorded events if the user wants.
- **Real-time pacing:** when events arrive fast, display them in the sim **as fast as they can
  happen** — e.g. for an agent-to-agent message, the sender **seeks out** the receiver, prompts,
  and tells them **before** advancing to that agent's next event.
- **Per-agent agenda:** each agent-actor has its own agenda; with nothing to do it might **grab a
  coffee, sit in the lounge, or take a nap**.
- **Configurable behaviours:** different agents can have different, configurable behaviours.

*Refactor implication:* **separate the simulation/event model from rendering** so events can be
queued, scheduled per-agent, and **replayed** (headless event log + renderer consumes it).
`AgentBehavior` must be **configurable per agent** (behavior profiles + idle activities) and
**agenda-driven** (an event queue), not hardcoded branches.

## 7. RPG-style agent stat cards
A video-game-like **stat page/card per agent**: Age, Time spent working, Tasks Completed,
Steps Taken, Tool Calls, Tokens used, and more.

*Refactor implication:* add a **stats/telemetry layer** that hooks the event model (steps, tool
calls, tokens, time-on-task are all derivable from events). Capture these in the event schema now
so stat cards + achievements can be built on top later without re-instrumenting.

## 8. "Office manager" + achievements
A tool/process ("office manager") that **recognizes bots and awards achievements** shown on their
stat pages — e.g. taking the day's scope of work into account: the sales agent who closed the most
deals gets **"Silver Spoon"** for most phone calls that led to a sale.

*Refactor implication:* achievements are a **consumer of the stats/telemetry layer** (#7) and the
event log. Keeping the event model rich + the stats layer separate makes this a later add-on, not
a refactor of core systems.

---
### How the refactor prepares for all of the above
- Object **state machine + frame cycles** as data (§1) and a **tool→state rule engine** (§2).
- **Configurable, agenda-driven `AgentBehavior`** + sim/render separation for **timeline playback** (§6).
- **Modular `AvatarBuilder`** seam for the agent designer (§4).
- **Entity-targetable** chat/seek behavior incl. the **user persona** (§3, §5).
- **Stats/telemetry layer** on a rich event schema, ready for stat cards (§7) + achievements (§8).