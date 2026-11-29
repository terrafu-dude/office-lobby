/**
 * office-lobby — a Hermes Desktop app page showing every profile.
 *
 * Active profiles sit "at a desk" (a working card with a live terminal +
 * thought/speech bubbles); idle-online profiles hang out in the lobby.
 * Data: profile roster from the gateway, live activity from the gateway
 * event stream + host.state.busyBySession. Plain ESM, UI via jsx().
 */
import { host, useValue, atom, ROUTES_AREA, SIDEBAR_NAV_AREA, PALETTE_AREA } from '@hermes/plugin-sdk'
import { jsx, jsxs } from 'react/jsx-runtime'
import { useEffect } from 'react'

const ID = 'office-lobby'
const NA = ['default'] // fallback roster if profiles.list isn't resolvable

// ---- plugin state ----
const profiles = atom([])            // [ {name, model?} ]
const activeSet = atom(new Set())    // profile names currently working
const thinks = atom({})              // name -> latest reasoning text
const says = atom({})                // name -> latest reply text
const sessionProfile = {}            // sessionId -> profile (imperative map)

function profileOf(ev) {
  const p = ev?.payload?.profile || ev?.profile || ev?.session_profile
  return typeof p === 'string' && p ? p : ''
}

// ---- page ----
function DeskCard({ name, think, msg }) {
  return jsxs('div', {
    className:
      'relative flex w-64 flex-col gap-2 rounded-lg border p-3 text-sm shadow-md ' +
      'border-(--ui-stroke-strong) bg-(--ui-bg-secondary)',
    children: [
      jsx('div', {
        className: 'flex items-center justify-between gap-2',
        children: jsxs('div', { className: 'flex items-center gap-2', children: [
            jsx('span', { className: 'inline-block h-2.5 w-2.5 rounded-full bg-(--ui-accent) animate-pulse', children: '' }),
            jsx('span', { className: 'font-semibold text-(--ui-text-primary)', children: name })
          ] })
      }),
      jsx('div', {
        className: 'mb-1 text-[10px] uppercase tracking-wider text-(--ui-text-quaternary)',
        children: '● working · at desk'
      }),
      think ? jsxs('div', {
        className: 'rounded-md border border-(--ui-stroke-secondary) px-2 py-1 text-xs text-(--ui-text-secondary)',
        children: [ jsx('span', { children: '💭 ' }), jsx('span', { children: think }) ]
      }) : jsx('div', {
        className: 'rounded-md border border-(--ui-stroke-secondary) px-2 py-1 text-xs text-(--ui-text-tertiary)',
        children: '…'
      }),
      msg ? jsxs('div', {
        className: 'ml-auto max-w-full whitespace-pre-wrap break-words rounded-xl rounded-br-sm border border-(--ui-stroke-secondary) bg-(--ui-bg) px-2.5 py-1.5 text-xs text-(--ui-text-primary)',
        children: [ jsx('div', { className: 'text-[9px] uppercase text-(--ui-text-quaternary)', children: 'Agent' }), jsx('div', { children: msg }) ]
      }) : null
    ]
  })
}

function LobbyCard({ name }) {
  return jsxs('div', {
    className:
      'flex w-40 flex-col items-center gap-1 rounded-lg border border-(--ui-stroke-secondary) p-3 text-sm bg-(--ui-bg-secondary)',
    children: [
      jsx('div', { className: 'text-xl', children: '☕' }),
      jsx('div', { className: 'font-medium text-(--ui-text-secondary)', children: name }),
      jsx('div', { className: 'text-[10px] text-(--ui-text-tertiary)', children: 'in the lobby · idle' })
    ]
  })
}

function Office() {
  const list = useValue(profiles).length ? useValue(profiles) : NA
  const active = useValue(activeSet)
  const th = useValue(thinks)
  const sa = useValue(says)
  const busyBySession = useValue(host.state.busyBySession)

  const desk = list.filter(n => active.has(n))
  const lobby = list.filter(n => !active.has(n))

  // Recompute active set from busyBySession whenever it changes.
  useEffect(() => {
    const names = new Set()
    if (busyBySession && typeof busyBySession === 'object') {
      for (const sid of Object.keys(busyBySession)) {
        const p = sessionProfile[sid] || host.state.profile
        if (p) names.add(p)
      }
    }
    activeSet.set(names)
  }, [busyBySession])

  return jsxs('div', {
    className: 'flex h-full w-full flex-col gap-4 overflow-y-auto p-4',
    'data-office-page': true,
    children: [
      jsxs('div', { className: 'flex items-baseline justify-between gap-2', children: [
          jsx('h1', { className: 'text-lg font-semibold text-(--ui-text-primary)', children: 'Agent Office' }),
          jsx('span', { className: 'text-xs text-(--ui-text-tertiary)', children: `${list.length} profiles · ${desk.length} at their desks` })
        ] }),
      desk.length ? jsxs('div', { className: 'flex flex-col gap-2', children: [
          jsx('h2', { className: 'text-sm font-medium uppercase tracking-wider text-(--ui-text-tertiary)', children: `At their desks — ${desk.length}` }),
          jsx('div', { className: 'flex flex-wrap gap-3', children: desk.map(n => jsx(DeskCard, { name: n, think: th[n], msg: sa[n], key: n })) })
        ] }) : null,
      lobby.length ? jsxs('div', { className: 'flex flex-col gap-2', children: [
          jsx('h2', { className: 'text-sm font-medium uppercase tracking-wider text-(--ui-text-tertiary)', children: `In the lobby — ${lobby.length}` }),
          jsx('div', { className: 'flex flex-wrap gap-3', children: lobby.map(n => jsx(LobbyCard, { name: n, key: n })) })
        ] }) : null
    ]
  })
}

// ---- registration ----
export default {
  id: ID,
  name: 'Office Lobby',
  register(ctx) {
    // Load the roster.
    (async () => {
      try {
        const r = await host.request('profiles.list', {})
        const names = Array.isArray(r) ? r.map(x => (typeof x === 'string' ? x : x?.name || x?.profile)).filter(Boolean)
          : Array.isArray(r?.profiles) ? r.profiles.map(x => (typeof x === 'string' ? x : x?.name || x?.profile)).filter(Boolean)
          : []
        if (names.length) profiles.set(names)
      } catch (e) { /* keep fallback NA */ }
    })()

    // Live activity from the gateway event stream.
    const onThink = ev => {
      const p = profileOf(ev)
      if (!p) return
      const t = ev?.payload?.text
      if (typeof t === 'string' && t.trim()) {
        if (ev?.session_id) sessionProfile[ev.session_id] = p
        thinks.set(prev => ({ ...prev, [p]: (prev[p] || '') + t }))
      }
    }
    const onSay = ev => {
      const p = profileOf(ev)
      if (!p) return
      const t = ev?.payload?.text
      if (typeof t === 'string' && t.trim()) {
        if (ev?.session_id) sessionProfile[ev.session_id] = p
        says.set(prev => ({ ...prev, [p]: (prev[p] || '') + t }))
      }
    }
    host.onEvent('reasoning.delta', onThink)
    host.onEvent('thinking.delta', onThink)
    host.onEvent('message.delta', onSay)
    host.onEvent('tool.start', ev => {
      const p = profileOf(ev) || host.state.profile
      const t = ev?.payload?.tool || ev?.payload?.name
      if (t) thinks.set(prev => ({ ...prev, [p]: `tool ${t} …` }))
    })
    // A turn starting marks its profile active.
    host.onEvent('turn_started_at', ev => {
      const p = profileOf(ev) || host.state.profile
      if (ev?.session_id) sessionProfile[ev.session_id] = p
      if (p) { activeSet.set(new Set([...activeSet.get(), p])) }
    })

    ctx.register({ id: 'page', area: ROUTES_AREA, data: { path: '/office' }, render: () => jsx(Office, {}) })
    ctx.register({ id: 'nav', area: SIDEBAR_NAV_AREA, data: { path: '/office', label: 'Office', codicon: 'organization' } })
    ctx.register({ id: 'pal', area: PALETTE_AREA, data: { id: 'office-lobby.open', label: 'Open Agent Office', run: () => host.navigate('/office') } })
  }
}
