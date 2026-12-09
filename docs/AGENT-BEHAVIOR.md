# AgentBehavior contract (T2.1, t_5e3ab562)

Agent states are an explicit registry of behaviors in `dashboard/web/agents.js`.
Each behavior owns the full lifecycle of one state (`enter`/`update`/`exit`);
`updateAgent` dispatches through the registry — there is no ad-hoc state switch.
This formalizes the seat-anchor sit fix (25f5a4f) as a designed-in contract
(REFACTOR-PLAN §3, "designed-in feature contracts").

## Behaviors

| behavior | `agent.state` | enter | update | exit |
|----------|---------------|-------|--------|------|
| `idle`  | `idle`        | —     | `stateTimer <= 0` → `startWalk` | — |
| `roam`  | `walking`     | —     | path-follow; repath on layout/block changes; arrival → `arriveAtGoal` | — |
| `seek`  | `interacting` | per goal-kind hold setup: `door` / `tool` / `work` / `talk` / `rest` (timer, task label, instance state, bubble) | hold expiry → tool-claim safety-net release → `idle` | — |
| `sit`   | `seated`      | — (anchor applied at arrival, see below) | hold the seat; seat mapping gone → `OL.seats.standUpOnSeatLoss` | release the seat snap |
| `think` | `thinking`    | —     | timer expiry → `idle` | — |

`think` is the legacy/debug state (the `agent.state` telemetry event writes it);
it stays in the registry so dispatch remains exhaustive over every state value.

## Transitions

- `BEHAVIOR_BY_STATE` maps each `agent.state` value to its behavior name.
- `behaviorFor(agent)` resolves the current behavior (undefined for unknown
  states → no update, matching the old switch fall-through).
- `setBehavior(agent, name, ctx)` runs `exit(prev)` → `agent.state = next.state`
  → `enter(next, ctx)`. `ctx` carries the goal for `seek.enter`.
- Internal transitions (startWalk, repathAgent, seek expiry, think expiry,
  arriveAtGoal) all go through `setBehavior`.
- External writers (app.js tool routing + `agent.state` debug events, ui.js,
  seats.js `goToSeat`/`standUpOnSeatLoss`) keep assigning `agent.state`
  directly. Dispatch is by state value, so the next `updateAgent` frame picks
  up the new behavior; `AgentBehavior.sit.hold` covers the snap lifecycle on
  those paths (unchanged from before T2.1).

## Seat-anchor contract (formalizes 25f5a4f)

Division of responsibility:

- **`seats.js` owns anchor resolution and application** (the geometry contract):
  `seatSurfaceFor` (catalog surface table), `seatPoseFor` (exact seated pose,
  `y = seatSurfaceFor(item) - SEATED_HIP` so the hip rests ON the seat),
  `arriveSeat` (chair snap + `seatSnap` flag), `snapLoungeSofa` (lobby sofa
  pose), `releaseSeatSnap`, `standUpOnSeatLoss`. Poses always land on the seat
  by construction.
- **`AgentBehavior.sit` owns the seated-state lifecycle**:
  - `enter` — no-op: the anchor is applied by `OL.seats.arriveSeat` /
    `OL.seats.snapLoungeSofa` at arrival. `arriveAtGoal`'s seat branch and
    lobby branch are the contract's entry points (pinned by check.mjs §15).
  - `update` — hold the seat; on seat loss stand up via
    `OL.seats.standUpOnSeatLoss`.
  - `exit` — release the seat snap (for transitions routed through
    `setBehavior`).
  - `hold(agent)` — the per-frame invariant, run for EVERY agent from
    `updateAgent` after the behavior update: a `seatSnap` is kept only while
    the agent is `seated` or lobby-resting (`interacting` with
    `intent.id === 'lobby'`); otherwise it is released. This is the
    designed-in home of the former inline invariant in `updateAgent`: any
    path that drops a snapped agent out of a seat-holding state — including
    direct `agent.state` writes from app.js/ui.js — releases the anchor
    within one frame, so the sit-floating bug class cannot recur.

## Forward compatibility (REFACTOR-PLAN §3 — shaped, NOT built)

The registry is a plain object keyed by behavior name:

- **Per-agent configurability** slots in as a per-agent registry/override map
  consulted by `behaviorFor` (the state→behavior indirection already exists).
- **Agenda-driven behavior** slots in as an event queue feeding
  `intentFor`/`setBehavior` (`ctx` is already threaded `setBehavior` →
  `enter`, and `seek.enter` is goal-parameterized).

## Verification

- `tests/check.mjs` §24 pins the contract shape; §15 (seat anchoring) and §20
  (agents module) are unchanged and green.
- `node --check dashboard/web/agents.js`.