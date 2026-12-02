/**
 * office-lobby — Hermes DESKTOP half.
 *
 * The product is ONE three.js app (dashboard/web/index.html). The dashboard
 * half (dashboard/entry.js) embeds it in a tab; this desktop half embeds the
 * SAME document in an iframe — one app, one copy, two hosts.
 *
 * Loaded UNCOMPILED: only @hermes/plugin-sdk / react / react/jsx-runtime;
 * no JSX syntax; theme via var(--ui-*); never call jsx() with no props.
 */
import { host, ROUTES_AREA, SIDEBAR_NAV_AREA, PALETTE_AREA } from '@hermes/plugin-sdk'
import { jsx } from 'react/jsx-runtime'

const PATH = '/office'
const APP_PATH = '/dashboard-plugins/office-lobby/web/index.html'

// Gateway HTTP base that serves plugin assets. Override with
// localStorage 'office.base'; else use host gateway state; else the
// local-hermes default. Configurable so one build works anywhere.
function gatewayBase() {
  try {
    const saved = window.localStorage && window.localStorage.getItem('office.base')
    if (saved) return String(saved).replace(/\/+$/, '')
  } catch (e) { /* no storage */ }
  try {
    const g = host && host.state && host.state.gateway
    if (g) {
      if (typeof g === 'string') return g.replace(/\/+$/, '')
      if (g.baseUrl) return String(g.baseUrl).replace(/\/+$/, '')
      if (g.url) return String(g.url).replace(/\/+$/, '')
      if (g.host) return 'http://' + g.host + (g.port ? ':' + g.port : '')
    }
  } catch (e) { /* no gateway state */ }
  return 'http://127.0.0.1:9120'
}

function sessionToken() {
  try {
    if (window.HERMES_DASHBOARD_SESSION_TOKEN) return window.HERMES_DASHBOARD_SESSION_TOKEN
    if (window.__HERMES_SESSION_TOKEN__) return window.__HERMES_SESSION_TOKEN__
    const t = window.localStorage && window.localStorage.getItem('office.token')
    if (t) return t
  } catch (e) { /* ignore */ }
  const g = host && host.state && host.state.gateway
  return (g && (g.token || g.sessionToken)) || ''
}

function sceneUrl() {
  const tok = sessionToken()
  return gatewayBase() + APP_PATH + (tok ? '?token=' + encodeURIComponent(tok) : '')
}

function Office() {
  return jsx('div', {
    style: { position: 'relative', width: '100%', height: '100%', minHeight: 480 },
    children: jsx('iframe', {
      src: sceneUrl(),
      title: 'Hermes Office Lobby',
      allowFullScreen: true,
      style: {
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        border: '0',
        display: 'block',
        background: 'var(--ui-bg)',
      },
    }),
  })
}

export default {
  id: 'office-lobby',
  name: 'Office Lobby',
  register(ctx) {
    ctx.register({ id: 'page', area: ROUTES_AREA, data: { path: PATH }, render: () => jsx(Office, {}) })
    ctx.register({ id: 'nav', area: SIDEBAR_NAV_AREA, data: { path: PATH, label: 'Office', codicon: 'organization' } })
    ctx.register({
      id: 'pal',
      area: PALETTE_AREA,
      data: { id: 'office-lobby.open', label: 'Open Agent Office', run: () => host.navigate(PATH) },
    })
  },
}
