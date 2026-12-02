# Hermes Kanban API response shapes — D3

> Milestone D3 wired the office-lobby board to the **real Hermes kanban**.
> This documents the exact `/api/plugins/kanban/*` request/response shapes the
> `hermes` data adapter (`source.js`) consumes, captured against the live
> dashboard on `http://127.0.0.1:9120` in the local-hermes container (basic
> auth + the provisioned `HERMES_DASHBOARD_SESSION_TOKEN`). The server source
> is `plugins/kanban/dashboard/plugin_api.py` (Hermes repo).

## Auth

The kanban plugin routes sit behind the dashboard auth gate. Unlike the public
`/api/status` (in `PUBLIC_API_PATHS`), they **require a session credential**.
The adapter sends:

- `Authorization: Bearer <HERMES_DASHBOARD_SESSION_TOKEN>` when a token is
  available (the `session_token` auth provider validates it).
- Fallback basic auth (`Authorization: Basic local:...`) when no token — only
  used when the deployment is unauthenticated, else the request is a 401 and
  the adapter keeps the simulated fallback.
- Also sets `X-Hermes-Session-Token` for compatibility with D2.

In the embedded dashboard, the office iframe is **same-origin**, so the scene
reads the session token from the parent SPA (`window.__HERMES_SESSION_TOKEN__`
or `HERMES_DASHBOARD_SESSION_TOKEN`) via `source.js`'s frame-chain discovery.

## Endpoints used (methods the adapter implements)

### `GET /api/plugins/kanban/board` → `tasks()`

Board grouped by workflow column. Response:

```json
{
  "columns": [
    { "name": "triage", "tasks": [] },
    { "name": "todo",   "tasks": [] },
    { "name": "scheduled", "tasks": [] },
    { "name": "ready",  "tasks": [ { "id": "t_abc…", "title": "…", "assignee": "coder",
      "status": "ready", "priority": 0, "created_at": 1796…, "started_at": null,
      "completed_at": null, "current_run_started_at": 1796…, "latest_summary": null,
      "age": { "created_age_seconds": 12, "started_age_seconds": null, "time_to_complete_seconds": null },
      "comment_count": 0, "progress": null, "body": "…", "workspace_kind": "scratch" } ] },
    { "name": "running", "tasks": [] },
    { "name": "blocked", "tasks": [] },
    { "name": "review",  "tasks": [] },
    { "name": "done",    "tasks": [] }
  ],
  "tenants": [],
  "assignees": ["coder", "default", "researcher", "sysop", "writer"],
  "latest_event_id": 0,
  "now": 1796190158
}
```

Key fields mapped by the adapter: `id` (string, `t_…`), `title`, `assignee`,
`status`, `priority`, `created_at`, `started_at`, `completed_at` (all epoch
**SECONDS**, `null` when unset), `current_run_started_at`, `latest_summary`,
`body`.

### `POST /api/plugins/kanban/tasks` → `createTask()`

Body fields used: `{ "title" (required), "assignee" (opt), "body" (opt) }`.

Response `200` (may carry a `warning` on ready+assigned when no dispatcher):

```json
{ "task": { "id": "t_a707f6e3", "title": "…", "assignee": "coder",
  "status": "ready", "priority": 3, "created_at": 1796190184, "started_at": null,
  "completed_at": null, "workspace_kind": "scratch", "created_by": "dashboard",
  "current_run_started_at": null, "completion_contract": "local-only", "age": {…} } }
```

### `PATCH /api/plugins/kanban/tasks/{id}` → `assign()`

Body field used for assign/hand-off: `{ "assignee": "sysop" }`.
Response `200`: `{ "task": { …task row… } }` (assignee now updated).

### `DELETE /api/plugins/kanban/tasks/{id}` — cleanup/out of scope

`200`: `{ "deleted": true, "task_id": "t_…" }`. Not part of the adapter contract
(kept for test cleanup).

### `GET /api/plugins/kanban/tasks/{id}` — card-detail source (fields available)

Full task + comments/events/attachments/links/runs; the office card drawer
renders `status`, `assignee`, `priority`, `created_at`, `started_at`,
`completed_at`, `body` from the MAPPED task already carried in each board row
(no second round-trip needed for D3).

## Column mapping (Hermes status → office column)

| Hermes status | office column |
|---|---|
| `todo`, `triage`, `scheduled`, `ready`, unknown | `todo` |
| `running`, `blocked`, `review` | `doing` |
| `done`, `archived` | `done` |

## Timestamps

Hermes returns epoch **seconds**; the office board computes elapsed in epoch
**ms** (`Date.now() - startedAt`). The adapter rebases `startedAt` with
`*1000`; for card detail it keeps raw second fields and the scene formats via
`new Date(sec * 1000)`.

## Source of truth

`/home/david/hermes-ollama/plugins/kanban/dashboard/plugin_api.py` (Hermes
repo, plugin mounted at `/api/plugins/kanban/`). Adapter implementation and
call sites: `source.js` (`HermesAdapter.tasks/createTask/assign`,
`officeColFor`, `fromHermesTask`, `kanbanRequest`), `app.js`
(`renderKanban`, `renderTaskDetail`, new-ticket handler).
