# Office Lobby — Event & API Contract (D0)

> **Freeze date:** D0. Both sides — the 3D office scene (`app.js`) and the Hermes
> data layer (`source.js`) — build against this document. The dashboard never
> touches 3D/game code beyond what it already consumes through `source.js`.

## 1. Event envelope

Every event is one object:

```json
{
  "type": "agent.state",   // string, one of the types below
  "ts":   1735740001234,   // Number, epoch milliseconds
  "data": { "name": "Ada", "state": "thinking" }
}
```

- `type` — invariant event name.
- `ts` — epoch ms (UTC). Monotonic per stream, not required to be strictly sorted.
- `data` — free-form payload specific to the type. Always an object (may be empty).

## 2. Event types

| type | `data` fields | meaning |
| --- | --- | --- |
| `agent.state` | `{ name, state, task? }` | A roster agent changed state. `state` ∈ `idle \| walking \| interacting \| thinking`. `task` is the agent's current task label, if any. (D2 maps real `busy` → desk, `idle` → lobby.) |
| `agent.context` | `{ name, ctx }` | Agent working-context meter update. `ctx` is a number 0–100. |
| `task.created` | `{ id, title, who, col }` | A task was added to the board. `col` ∈ `todo \| doing \| done`. |
| `task.started` | `{ id, who?, startedAt? }` | A `todo` task moved to `doing`. |
| `task.completed` | `{ id }` | A `doing` task moved to `done`. |
| `task.assigned` | `{ id, who }` | A task was (re)assigned to `who`. |
| `message.delta` | `{ from, to, text, at? }` | A streamed message/fragment. `at` is an optional display timestamp. |
| `thinking.delta` | `{ name, text }` | Agent reasoning/thinking fragment. |
| `tool.start` | `{ name, tool, label?, args? }` | Agent began a tool call. `tool` is the tool name; `label` is a human-readable summary. |
| `bridge.mode` | `{ mode }` | Adapter connectivity. `mode` ∈ `simulated \| real`. |

## 3. Adapter interface (`source.js`)

One adapter object implements all methods. The scene holds a reference
(`window.source`) and never inspects which implementation it is.

| method | signature | returns | notes |
| --- | --- | --- | --- |
| `roster` | `roster()` | `Array<{name, role, color?, skin?, sysop?}>` | Profiles/agents. `sysop` marks the hand-off recipient. |
| `tasks` | `tasks()` | `Array<{id, title, who, col, startedAt?}>` | Current board. Live array; readers see mutations. |
| `createTask` | `createTask({title, who?, col?})` | `task` | Mutates local board and emits `task.created`. |
| `assign` | `assign(taskId, who)` | `task \| null` | Reassigns and emits `task.assigned`. `null` if the task is unknown. |
| `talk` | `talk(profile, text)` | `Promise<boolean>` | Routes an instruction. Emits `thinking.delta` then `message.delta`. |
| `subscribe` | `subscribe(fn)` | `unsubscribe` | `fn(ev)` for every event. Replays the current `bridge.mode` on subscribe. |
| `start` | `start()` | — | Begins emitting events (idempotent). |
| `getMode` | `getMode()` | `'simulated' \| 'real'` | Current adapter connectivity. |

## 4. Adapters

### `simulated` (default)
- Replays `fixtures/hermes-sample.json`: `roster()` / `tasks()` / `messages()`
  resolve from the snapshot; `start()` replays the file's `events` array
  sequentially. Fully offline via a synchronous same-origin load; falls back to
  an inline snapshot if the fixture cannot be fetched, so the page always loads.

### `hermes` (stubs)
- Same interface against the live Hermes dashboard (`fetch(base + '/status')`,
  `/api/plugins/kanban/*`, talk/session endpoints). **Endpoints are D2+/D3 placeholders**
  in D0 — the adapter logs a labelled stub and serves the fixture snapshot so
  nothing breaks. No cloud calls, no credentials in code.

Selecting an adapter (globals, read at load so a dashboard build can switch
without editing files):
- `window.HERMES_SOURCE_ADAPTER` → `'simulated'` (default) | `'hermes'`
- `window.HERMES_SOURCE_FIXTURE` → fixture URL (default `fixtures/hermes-sample.json`)
- `window.HERMES_API_BASE` → hermes API base (default `'/api'`)

## 5. Fixture format (`fixtures/hermes-sample.json`)

```json
{
  "meta":  { "adapter": "simulated", "note": "…" },
  "roster":  [],
  "tasks":   [],
  "messages":[],
  "events":  []
}
```

- `roster`, `tasks`, `messages` — bootstrap snapshot returned by the read methods.
- `events` — the captured stream replayed by `simulated.start()`.
- **Timestamps** in the fixture are **relative ms offsets** (negative = in the
  past). The simulated adapter rebases `ts` (per emitted event) and `task.startedAt`
  to epoch ms against load time, so a checked-in fixture still reads as live.
  Live adapters must emit absolute epoch `ts` per section 2.

## 6. Validation

- `node --check app.js source.js` — both files must parse.
- `index.html` must load and render with simulated data (fixture replay).
