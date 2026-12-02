# Office Lobby — Dashboard Integration Milestones

> New milestone track. Continues the standalone prototype (M0–M3, all simulated) by
> wiring the office into the running Hermes **web dashboard** with **real** fleet,
> kanban, and chat data. Numbered `D1…D6` to avoid clashing with the messy
> hand-built M4/M5 entries in DEVLOG.md.

## Where it is today (baseline)

- Standalone `index.html` + `app.js` (three.js), served by `python3 -m http.server`.
- Scene, walking agents, clickable info menu, in-game kanban, messaging log, Talk
  input, hand-offs, grid design editor — **all simulated**.
- `plugin.yaml` is advisory only (`entry_point`, `listens`, `capabilities`); the
  event bridge (`window.__hermes.bridge`) falls back to a fake source. Nothing
  renders inside Hermes yet.

## Target architecture

```
Hermes web dashboard (:9120, basic-auth + session token)
 └─ /plugins/office-lobby/            static assets served by the dashboard
     index.html + app.js + vendor/three.min.js
        │
        ├─ fetch  /api/status                 → real profile roster + busy state
        ├─ fetch  /api/plugins/kanban/*        → real board (list/create/assign)
        ├─ POST   /api/...chat (profile turn)  → real Talk / instructions
        └─ WS     /api/ws?token=<session>      → live events (state/task/message)
```

Rule: **one data adapter** (`source.js`) with two implementations — `simulated`
(current fixtures) and `hermes` (real endpoints). Every view reads the adapter;
D1–D5 never edit the 3D/game code beyond swapping the data it consumes.

---

## D0 — Event & API contract (freeze first)

**Goal:** one written contract both sides build against, with a fixture.

- Define the event envelope: `{ type, ts, data }` with types
  `agent.state`, `agent.context`, `task.created|started|completed|assigned`,
  `message.delta`, `thinking.delta`, `tool.start`, `bridge.mode`.
- Define adapter methods: `roster()`, `tasks()`, `createTask()`, `assign()`,
  `talk(profile, text)`, `subscribe(fn)`.
- Add `fixtures/hermes-sample.json` (a captured/realistic event stream) used by
  the simulated adapter so the demo stays runnable offline.
- **Acceptance:** contract doc committed; `source.js` exposes the interface;
  simulated adapter replays the fixture; game code untouched.

**Depends on:** nothing. **Risk:** guessing Hermes event names — verify against
the dashboard WS and kanban API before freezing.

---

## D1 — Ship as a dashboard plugin (kill the standalone server)

**Goal:** the office loads inside the dashboard, not on `:8080`.

- Package: `plugins/office-lobby/{plugin.yaml, dashboard/manifest.json, web/…}`;
  serve static assets at `/plugins/office-lobby/`; register a dashboard nav tab
  ("Office").
- Enable via `plugins.enabled` (a plugin not in that list 404s "Plugin not found"
  — known gate). Bake files + enabled entry into the local-hermes image so a
  fresh volume has the tab.
- No host port, no separate process.
- **Acceptance:** dashboard shows an Office tab; scene renders from the dashboard
  origin under basic auth; `curl /plugins/office-lobby/` → 200; no `:8080`.

**Depends on:** D0. **Risk:** enable-gate 404; static path vs SPA routing.

---

## D2 — Real fleet (profiles → agents)

**Goal:** agents are the user's actual Hermes profiles, not fixtures.

- Read `/api/status` (profile roster); map profile → agent (name from profile,
  role/accent from SOUL or config).
- State mapping: session `busy` → at desk; idle → lobby; no session → roamer.
- Create-a-bot: "New agent" → real `hermes profile create` (via plugin API),
  then it appears in the scene.
- **Acceptance:** creating a profile makes an agent appear within one poll/event;
  starting a chat moves that agent to a desk; deactivating returns it to the
  lobby; simulated names gone when connected.

**Depends on:** D1. **Risk:** profile list shape/auth; keeping game behaviour
(semi-random wandering) visually distinct from real state.

---

## D3 — Real kanban (extend the Hermes board, don't fork it)

**Goal:** the in-game board IS the Hermes board.

- Adapter → `/api/plugins/kanban/*`: list tasks, create ticket, assign/hand-off.
- Task papers/props bound to real task ids; "claim" = assign; hand-off to sysop =
  reassign to `sysop`.
- Keep the office columns but show real assignee + elapsed; click a card →
  existing ticket detail (reuse the drawer/fields).
- **Acceptance:** a ticket created in Hermes appears in the office; moving/
  assigning in the office is reflected in `hermes kanban list`; no separate
  simulated board when connected.

**Depends on:** D1, D2. **Risk:** write-path permissions; duplicate state if the
old simulated board isn't fully bypassed.

---

## D4 — Real Talk & message log

**Goal:** instructing an agent is a real turn; bubbles show real output.

- Talk → `POST` a prompt to the selected profile's session (gateway API), streams
  reply into the speech bubble; thinking bubble from `thinking.delta`.
- Message log from real `message.delta` / `tool.start` events instead of the
  canned six messages.
- Guardrails: confirm before sending to a busy agent; rate-limit; never inject
  into another user's session.
- **Acceptance:** Talk triggers a real agent turn; reply appears in-scene; log
  shows real tool calls; simulated messages off when connected.

**Depends on:** D2, D5. **Risk:** session targeting + auth; long turns need
streaming, not a blocking await.

---

## D5 — Live bridge over the dashboard WebSocket

**Goal:** event-driven, no polling where avoidable.

- Replace the EventSource stub with the dashboard `/api/ws?token=<session token>`;
  subscribe to `agent.state`, `reasoning/thinking/message.delta`, `tool.start`,
  task events; map to scene.
- Reconnect with backoff; mode indicator (`Plugin: Connected / Simulated`);
  fall back to polling `/api/status` + kanban if WS drops.
- Use a **stable** `DASHBOARD_SESSION_TOKEN` (the ephemeral token rotates on every
  gateway restart and breaks WS clients).
- **Acceptance:** a real session's events animate the office within ~1s;
  kill the gateway → client shows Simulated and reconnects when back; zero
  console errors.

**Depends on:** D1. **Blocks:** D4. **Risk:** token rotation; WS origin/auth gate
on 0.0.0.0 binds.

---

## D6 — Persistence, theming, packaging

**Goal:** make it feel native and installable.

- Layout persistence per user (server-side plugin storage or exportable JSON +
  localStorage), survives reload and profile switch.
- Light/dark using dashboard theme tokens (no hardcoded colours).
- Build step to bundle assets (three.js already vendored — no CDN); `README`,
  version bump, CI (lint + `node --check`), installable via
  `hermes plugins install terrafu-dude/office-lobby`.
- **Acceptance:** layout persists; dark theme correct; fresh dashboard install
  shows the tab; `node --check` + CI green.

**Depends on:** D1–D5. **Risk:** plugin install path vs dashboard-only enable;
bundle size (keep three.js vendored, tree-shake if needed).

---

## Cross-cutting notes

- **Security:** dashboard is `0.0.0.0` + basic auth; the office must not add an
  unauthenticated port. All data access goes through the authenticated dashboard.
- **Performance:** instanced meshes / LOD once >8 agents; cap animation when the
  tab is hidden.
- **Test seam:** keep the simulated adapter as the CI path — every milestone must
  stay demoable offline.
- **Numbering:** DEVLOG's untracked M4/M5 (hand-offs, design editor) already ship
  in code; don't renumber them — use `D*` for dashboard work.
