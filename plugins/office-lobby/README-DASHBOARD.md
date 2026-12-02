# Office Lobby — Hermes dashboard plugin (D1)

Packages the standalone office scene as a **Hermes web-dashboard plugin** with
an **Office** nav tab, alongside the original standalone prototype.

## What you get

```
plugins/office-lobby/
├── plugin.yaml                 # plugin manifest (name: office-lobby)
├── README-DASHBOARD.md         # this file
└── dashboard/
    ├── manifest.json           # dashboard extension manifest (tab, entry, icon)
    ├── entry.js                # registers the "Office" component (declares an iframe)
    └── web/                    # the scene — same files as the standalone root
        ├── index.html
        ├── app.js
        ├── source.js
        ├── vendor/three.min.js
        └── fixtures/hermes-sample.json
```

`dashboard/web/` is a copy of the standalone root (`index.html`, `app.js`,
`source.js`, `vendor/`, `fixtures/`). Updating the scene means re-copying those
files into `dashboard/web/` and re-scanning the dashboard.

## How it loads (the real mechanism)

The Hermes dashboard discovers dashboard plugins from **every** `<plugins
root>/<name>/dashboard/manifest.json` and serves the plugin's **`dashboard/`
directory** as static assets. So:

- The plugin dir is `plugins/office-lobby/`, marked by `plugin.yaml`.
- The loader keys it by directory name, so `manifest.json` `name` must be
  `office-lobby`.
- All scene assets live under `dashboard/web/` (the loader's served base is the
  `dashboard/` dir — it cannot serve files outside it).
- `entry.js` (declared as the manifest `entry`) runs in the SPA and registers an
  "Office" React component that embeds `dashboard/web/index.html` in an iframe
  (same-origin, so the standalone scene runs unmodified).

The D1 architecture sketch calls the static root "`/plugins/office-lobby/`".
The real Hermes static route for a dashboard plugin's assets is

```
/dashboard-plugins/office-lobby/...     # base = the plugin's dashboard/ dir
```

so the scene loads from `/dashboard-plugins/office-lobby/web/index.html` and
its relative subresources resolve there too. `/dashboard-plugins/` is served
unauthenticated on purpose (the SPA loads plugin JS/CSS via `<script>`/`<link>`,
which cannot attach an auth header), so the iframe needs no session token.

## Enabling it (`plugins.enabled`)

A user plugin only renders (its tab, its assets) when its name is in
`plugins.enabled`; a plugin not in that list 404s "Plugin not found". In the
Hermes config:

```yaml
# config.yaml
plugins:
  enabled:
    - services       # existing
    - office-lobby   # <-- add this
```

Then restart the dashboard (or hit `GET /api/dashboard/plugins/rescan` after
placing the files). The **Office** tab appears in the nav (manifest
`tab.path: /office`).

> The local-hermes Docker image bakes this in: `plugins/office-lobby/` is
> COPYed to the image as `/opt/data/plugins/office-lobby` and `office-lobby` is
> in `plugins.enabled` in `config.yaml`, so a fresh volume has the tab with no
> manual steps.

## Verified served URLs (assuming enabled)

| URL | Content |
|---|---|
| `/dashboard-plugins/office-lobby/web/index.html` | the scene document |
| `/dashboard-plugins/office-lobby/web/app.js` | scene logic |
| `/dashboard-plugins/office-lobby/web/source.js` | data adapter (fixture replay) |
| `/dashboard-plugins/office-lobby/web/vendor/three.min.js` | three.js (vendored) |
| `/dashboard-plugins/office-lobby/web/fixtures/hermes-sample.json` | simulated data |

## The standalone root keeps working

The repo-root `index.html` + `app.js` + `source.js` still run standalone with
`python3 -m http.server` on the same files — the plugin just re-serves those
files (now under `dashboard/web/`) inside the dashboard. Note it:
- The fixture path in `source.js` (`fixtures/hermes-sample.json`) is relative,
  so it resolves identically under both the standalone server and
  `/dashboard-plugins/office-lobby/web/`.
- The scene is inert data-wise until D2–D5 wire real `/api/...` + WS upstreams;
  today both the standalone root and the dashboard tab replay the simulated
  fixture (`status=Simulated`).
