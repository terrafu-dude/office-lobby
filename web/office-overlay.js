/**
 * agent-bubbles + office — :9120 web-dashboard overlay.
 *
 * The web dashboard is a fixed SPA with no plugin host, so this is a VANILLA
 * (no deps) script the gateway serves and the dashboard index.html includes.
 * It hooks the app's OWN gateway WebSocket (reusing its auth — no credentials
 * handled here) and adds:
 *
 *  1. agent BUBBLES — a small 💭 pill with the live reasoning (reasoning.delta /
 *     thinking.delta / tool.start) and a bigger AGENT chat bubble with the
 *     live reply (message.delta), floating above the app's status bar.
 *
 *  2. OFFICE — a floating "�编辑 Office" button opening a full-screen view of
 *     every profile: active profiles sit "at a desk" (with their live thought +
 *     speech), idle ones wait "in the lobby". Roster from /api/status.
 */
(function () {
  'use strict'
  var TYPES = new Set([
    'reasoning.delta', 'thinking.delta', 'message.delta', 'tool.start',
    'message.start', 'message.complete', 'streaming'
  ])
  var MAX_T = 240
  var MAX_M = 700

  var state = { thinking: '', message: '', active: false, tool: '' }
  var OFFICE = { open: false, profiles: [], active: {}, thinks: {}, says: {} }

  function el(tag, style, text) {
    var e = document.createElement(tag)
    if (style) e.style.cssText = style
    if (text != null) e.textContent = text
    return e
  }

  // ============ bubbles ============
  var root = el('div', 'position:fixed;right:16px;bottom:74px;z-index:99999;display:flex;flex-direction:column;' +
    'align-items:flex-end;gap:8px;max-width:min(92vw,380px);pointer-events:none;' +
    'font-family:ui-sans-serif,system-ui,sans-serif;')
  root.id = 'agent-bubbles-overlay'
  document.documentElement.appendChild(root)

  var chatBubble = el('div', 'display:none;background:#fff;color:#16181d;border:1px solid rgba(0,0,0,.12);' +
    'border-radius:14px 14px 2px 14px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:10px 14px;font-size:13px;' +
    'line-height:1.45;white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto;max-width:340px;')
  chatBubble.appendChild(el('div', 'font-size:9px;font-weight:800;letter-spacing:.14em;color:#8a8f98;margin-bottom:3px;', 'AGENT'))
  var chatBody = el('div', 'color:#16181d')
  chatBubble.appendChild(chatBody)
  root.appendChild(chatBubble)

  var thinkBubble = el('div', 'display:flex;align-items:center;gap:7px;background:#fff;color:#3a4049;' +
    'border:1px solid rgba(0,0,0,.1);border-radius:999px;padding:6px 12px;font-size:12px;' +
    'box-shadow:0 6px 18px rgba(0,0,0,.18);max-width:300px;')
  thinkBubble.appendChild(el('span', 'width:8px;height:8px;flex:0 0 auto;border-radius:50%;background:#3b82f6;animation:agentBubblesDot 0.9s infinite;'))
  var thinkText = el('span', 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;')
  thinkBubble.appendChild(thinkText)
  root.appendChild(thinkBubble)
  document.head.appendChild(el('style', null,
    '@keyframes agentBubblesDot{0%,100%{transform:scale(1)}50%{transform:scale(.7)}}' +
    '@keyframes agentBubblesPulse{0%,100%{opacity:1}50%{opacity:.35}}'))

  // ============ office (button + modal) ============
  var officeBtn = el('button', 'position:fixed;right:16px;bottom:16px;z-index:100000;pointer-events:auto;cursor:pointer;' +
    'background:#16181d;color:#fff;border:1px solid rgba(255,255,255,.22);border-radius:999px;' +
    'padding:7px 13px;font-size:12px;font-weight:700;box-shadow:0 6px 18px rgba(0,0,0,.32);', '🏢 Office')
  officeBtn.onclick = toggleOffice
  document.documentElement.appendChild(officeBtn)

  var modal = el('div', 'position:fixed;inset:0;z-index:100010;display:none;flex-direction:column;' +
    'background:rgba(10,12,16,.98);color:#e6e8ee;overflow:auto;padding:24px;font-family:ui-sans-serif,system-ui,sans-serif;')
  var modalHead = el('div', 'display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:8px;')
  modalHead.appendChild(el('h2', 'font-size:20px;font-weight:800;margin:0;', 'Agent Office'))
  var closeBtn = el('button', 'cursor:pointer;background:transparent;border:1px solid rgba(255,255,255,.3);' +
    'color:#fff;border-radius:8px;padding:4px 10px;font-size:13px;', '✕ Close')
  closeBtn.onclick = toggleOffice
  modalHead.appendChild(closeBtn)
  var modalBody = el('div', '')
  modal.appendChild(modalHead)
  modal.appendChild(modalBody)
  document.documentElement.appendChild(modal)

  function toggleOffice() {
    OFFICE.open = !OFFICE.open
    modal.style.display = OFFICE.open ? 'flex' : 'none'
    if (OFFICE.open) { loadProfiles(); renderOffice() }
  }
  function loadProfiles() {
    if (OFFICE.profiles.length) { renderOffice(); return }
    try {
      var tok = window.__HERMES_SESSION_TOKEN__ || ''
      fetch('/api/status?profile=default', {
        headers: tok ? { 'Authorization': 'Bearer ' + tok, 'X-Hermes-Session-Token': tok } : {},
        credentials: 'include'
      }).then(function (r) { return r.json() }).then(function (d) {
        var p = d && (d.profiles || d.profile_list)
        if (Array.isArray(p) && p.length) { OFFICE.profiles = p.slice(); renderOffice() }
      }).catch(function () {})
    } catch (e) {}
  }
  function renderOffice() {
    if (!OFFICE.open) return
    var active = OFFICE.profiles.filter(function (n) { return OFFICE.active[n] })
    var lobby = OFFICE.profiles.filter(function (n) { return !OFFICE.active[n] })
    var wrap = el('div', 'display:flex;flex-direction:column;gap:22px;')
    var summary = el('div', 'font-size:13px;color:#8a8f98;margin-bottom:4px;',
      OFFICE.profiles.length + ' profiles · ' + active.length + ' at their desks · ' + lobby.length + ' in the lobby')
    wrap.appendChild(summary)

    if (active.length) {
      var aWrap = el('div', '')
      aWrap.appendChild(el('div', 'font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.14em;color:#4c9dff;margin-bottom:10px;',
        'At their desks — ' + active.length))
      var aGrid = el('div', 'display:flex;flex-wrap:wrap;gap:14px;')
      active.forEach(function (n) {
        var c = el('div', 'width:250px;border-radius:12px;border:1px solid rgba(80,140,255,.55);background:#10141b;padding:14px;')
        var head = el('div', 'display:flex;align-items:center;')
        head.appendChild(el('span', 'width:9px;height:9px;border-radius:50%;background:#3b82f6;animation:agentBubblesPulse 1s infinite;margin-right:8px;'))
        head.appendChild(el('span', 'font-weight:800;font-size:14px;color:#e6e8ee;', n))
        c.appendChild(head)
        c.appendChild(el('div', 'font-size:11px;color:#4c9dff;margin:6px 0 9px;', '● working · at desk'))
        c.appendChild(el('div', 'border-radius:8px;background:#0a0d11;border:1px solid rgba(255,255,255,.08);' +
          'padding:7px 8px;font-size:12px;color:#9aa5b1;margin-bottom:8px;', OFFICE.thinks[n] ? ('💭 ' + OFFICE.thinks[n]) : '…'))
        if (OFFICE.says[n]) {
          var say = el('div', 'border-radius:12px 12px 2px 12px;background:#fff;color:#16181d;padding:8px 10px;' +
            'font-size:12px;white-space:pre-wrap;word-break:break-word;margin-left:auto;max-width:88%;')
          say.appendChild(el('div', 'font-size:9px;font-weight:800;color:#8a8f98;margin-bottom:2px;', 'AGENT'))
          say.appendChild(el('div', '', OFFICE.says[n]))
          c.appendChild(say)
        }
        aGrid.appendChild(c)
      })
      aWrap.appendChild(aGrid)
      wrap.appendChild(aWrap)
    }

    if (lobby.length) {
      var lWrap = el('div', '')
      lWrap.appendChild(el('div', 'font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.14em;color:#9aa5b1;margin-bottom:10px;',
        'In the lobby — ' + lobby.length))
      var lGrid = el('div', 'display:flex;flex-wrap:wrap;gap:12px;')
      lobby.forEach(function (n) {
        var c = el('div', 'width:150px;border-radius:12px;border:1px solid rgba(255,255,255,.12);background:#0d1014;' +
          'padding:14px;text-align:center;')
        c.appendChild(el('div', 'font-size:22px;', '☕'))
        c.appendChild(el('div', 'font-weight:700;font-size:14px;color:#d8dce2;margin-top:4px;', n))
        c.appendChild(el('div', 'font-size:10px;color:#7a8494;margin-top:3px;', 'in the lobby · idle'))
        lGrid.appendChild(c)
      })
      lWrap.appendChild(lGrid)
      wrap.appendChild(lWrap)
    }
    modalBody.replaceChildren(wrap)
  }

  // ============ shared event handling ============
  function officeProfile(ev) {
    var p = (ev && ev.payload && ev.payload.profile) || (ev && ev.profile) || (ev && ev.session_profile)
    return typeof p === 'string' && p ? p : (OFFICE.profiles[0] || '')
  }
  function officeTrack(ev, p, text) {
    if (!p) return
    if (ev.type === 'reasoning.delta' || ev.type === 'thinking.delta') {
      OFFICE.active[p] = true
      OFFICE.thinks[p] = (OFFICE.thinks[p] || '') + text + ' '
    } else if (ev.type === 'message.delta') {
      OFFICE.active[p] = true
      OFFICE.says[p] = (OFFICE.says[p] || '') + text
    } else if (ev.type === 'tool.start') {
      OFFICE.active[p] = true
      OFFICE.thinks[p] = 'tool ' + ((ev.payload && (ev.payload.tool || ev.payload.name)) || '…')
    }
    if (OFFICE.open) renderOffice()
  }

  function handleFrame(raw) {
    if (typeof raw !== 'string') return
    var ev
    try { ev = JSON.parse(raw) } catch (e) { return }
    if (!ev || typeof ev.type !== 'string' || !TYPES.has(ev.type)) return
    var p0 = ev.payload || {}
    var text = typeof p0.text === 'string' ? p0.text : ''
    if (text.trim()) officeTrack(ev, officeProfile(ev), text)

    if (ev.type === 'reasoning.delta' || ev.type === 'thinking.delta') {
      if (text.trim()) { state.active = true; state.tool = ''; state.thinking = (state.thinking + text).slice(-MAX_T) }
    } else if (ev.type === 'message.start') {
      state.message = ''; state.active = true; clearIdle()
    } else if (ev.type === 'message.delta') {
      if (text.trim()) { state.active = true; state.message = (state.message + text).slice(-MAX_M); scheduleRender() }
    } else if (ev.type === 'tool.start') {
      var t = p0.tool || p0.name
      if (t) { state.tool = t; scheduleRender() }
    } else if (ev.type === 'message.complete' || (ev.type === 'streaming' && !p0.streaming)) {
      state.thinking = ''; state.tool = ''; markIdleSoon()
    }
    scheduleRender()
  }

  var _renderIdle = null
  function scheduleRender() { render(); if (!_renderIdle) _renderIdle = setTimeout(function () { _renderIdle = null; if (!state.active) render() }, 200) }
  function clearIdle() { state.active = true; render() }
  function markIdleSoon() { setTimeout(function () { state.active = false; render() }, 1400) }
  function render() {
    var hasThink = state.thinking || state.tool
    thinkBubble.style.display = (state.active || hasThink) ? 'flex' : 'none'
    thinkText.textContent = state.thinking ? ('💭 ' + state.thinking) : (state.tool ? ('🔧 ' + state.tool) : 'thinking…')
    chatBubble.style.display = state.message ? 'block' : 'none'
    chatBody.textContent = state.message
  }

  // Hook the app's existing gateway WebSocket (reuses its auth ticket/token).
  var origAdd = WebSocket.prototype.addEventListener
  WebSocket.prototype.addEventListener = function (type, fn, opts) {
    if (type === 'message') {
      var self = this
      var wrapped = function (e) { handleFrame(e.data); return fn.call(self, e) }
      return origAdd.call(this, type, wrapped, opts)
    }
    return origAdd.apply(this, arguments)
  }

  // Test/manual pumps.
  window.__agentBubblesTest = function (type, text) { handleFrame(JSON.stringify({ type: type, payload: { text: text } })) }
  window.__officeOpen = function () { OFFICE.open = true; modal.style.display = 'flex'; loadProfiles(); renderOffice() }
  window.__officeDemo = function (roster) {
    OFFICE.open = true
    modal.style.display = 'flex'
    OFFICE.profiles = Array.isArray(roster) && roster.length ? roster : OFFICE.profiles
    var desk = ['coder', 'researcher']
    OFFICE.thinks.coder = 'Review the diff, check for syntax, then run the tests…'
    OFFICE.says.coder = 'I reviewed the change and it builds clean. Approving.'
    OFFICE.thinks.researcher = 'Looking up Inkling 2 Mini specs to cite…'
    OFFICE.says.researcher = 'Full LLM t/s ~29 on the Strix Halo; DSpark doesn\u2019t batch.'
    desk.forEach(function (n) { if (OFFICE.profiles.indexOf(n) >= 0) OFFICE.active[n] = true })
    renderOffice()
  }

  render()
})()
