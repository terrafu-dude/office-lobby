# office-lobby

A Hermes plugin that renders your profiles as living occupants of an office:

- **Active** profiles sit **at their desks** — a working card with a live 💭 thought
  line and an AGENT speech bubble streamed from the gateway (reasoning/message deltas).
- **Idle** profiles wait **in the lobby** as ☕ lounge cards.
- The roster comes from the gateway; activity is live from the event stream.

It ships in two halves, because the Hermes surfaces are different:

| Half | Where it runs | File |
|---|---|---|
| **Desktop page** | The [Hermes Desktop app](https://hermes-agent.nousresearch.com/docs) (Electron) — a sidebar **Office** nav → `/office` page, plus a palette command | `desktop/plugin.js` |
| **Web overlay** | The web dashboard the gateway serves (`:9119` / your reverse proxy) — a floating **🏢 Office** button opens a full-screen office view, plus the thinking/speech bubbles | `web/office-overlay.js` |

![desks](assets/office-desks.png) ![lobby](assets/office-lobby.png) ![bubbles](assets/bubbles.png)

## Install

### Desktop app half (proper plugin)

```bash
# from this repo
hermes plugins install .
```

or copy the folder into the Hermes home:

```bash
mkdir -p "$HERMES_HOME/plugins/office-lobby"
cp -r plugin.yaml desktop "$HERMES_HOME/plugins/office-lobby/"
```

Then in the Desktop app: **⌘K → Reload desktop plugins**, and toggle **Office Lobby** on under
Settings → Plugins. An **Office** row appears in the sidebar → `/office`.

### Web-dashboard half (overlay)

The web dashboard is a static SPA with no plugin host, so this half is injected into
the served `index.html`. From this repo:

```bash
./scripts/inject-web.sh "$HERMES_HOME"   # or point WEB_DIST at Hermes' web_dist dir
```

The script copies `web/office-overlay.js` into `web_dist/` and adds a synchronous
`<script>` at the top of `<head>` (synchronously, so the WebSocket hook installs before
the app connects). Reload the dashboard — the 🏢 Office button appears bottom-right.

> The overlay hooks the dashboard's **existing** gateway WebSocket and reuses the
> dashboard's own session token — it never handles credentials itself.

## How the data works

- Roster: desktop half uses the gateway `profiles.list` RPC; web half uses `/api/status`.
- Activity + content: `reasoning.delta` / `thinking.delta` / `message.delta` /
  `tool.start` from the gateway event stream.
- A profile is "at a desk" while its agent is mid-turn, otherwise it's in the lobby.

## License

MIT — see [LICENSE](LICENSE).
