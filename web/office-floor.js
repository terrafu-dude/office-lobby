/*
 * office-floor.js — office-lobby M0/M1 embedded Phaser engine.
 *
 * A flat top-down single-floor office rendered from the LimeZu "Modern Office"
 * 48x48 tiles (see CREDITS.md). The office opens from the SIDEBAR nav item
 * (like Kanban / other plugins) — never a floating button.
 *
 * Embed rules (see phaser-embed skill):
 *   - boot on DOM-ready (window 'load'), not at script-eval
 *   - simple fixed width/height config (no scale.RESIZE+autoCenter)
 *   - start the scene on the game 'ready' event
 *   - NEVER game.loop.start() bare (breaks per-frame render)
 *   - Canvas renderer; expose window.officeFloor.debug() -> plain JSON
 */
(function () {
  'use strict'

  if (typeof Phaser === 'undefined') {
    console.error('office-floor: Phaser not found. Load phaser.min.js before office-floor.js.')
    return
  }

  var TILE = 48
  var GRID_W = 12
  var GRID_H = 9
  var MIN_ZOOM = 0.5
  var MAX_ZOOM = 3
  var START_ZOOM = 1.08
  var BOUNDS_PADDING = TILE * 2
  var ASSET_BASE = '/office-assets/'
  var T = ASSET_BASE + 'modern-office/'

  // tile-kind -> asset file (loaded in preload)
  var TILE_KEYS = {
    floor: ASSET_FILE('floor_1'),
    wall: ASSET_FILE('wall_1'),
    desk: ASSET_FILE('desk_1'),
    chair: ASSET_FILE('chair_1'),
    rug: ASSET_FILE('rug_1'),
    plant: ASSET_FILE('plant_1'),
    shelf: ASSET_FILE('shelf_1'),
    cooler: ASSET_FILE('cooler_1')
  }
  function ASSET_FILE(n) { return n }

  var game = null
  var sceneRef = null
  var stage = null
  var stageHost = null

  /* ------------------------------ layout ------------------------------ */
  function buildLayout() {
    var W = GRID_W, H = GRID_H
    var floors = [], walls = [], props = []
    var x, y
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) floors.push({ x: x, y: y })
    for (x = -1; x <= W; x++) { walls.push({ x: x, y: -1 }); walls.push({ x: x, y: H }) }
    for (y = 0; y < H; y++) { walls.push({ x: -1, y: y }); walls.push({ x: W, y: y }) }
    // desk row (4 desks)
    var dx, dy = 3
    for (dx = 2; dx <= 5; dx++) props.push({ x: dx, y: dy, key: 'desk', desk: true })
    // lobby corner (bottom-right)
    props.push({ x: W - 3, y: H - 3, key: 'rug' })
    props.push({ x: W - 2, y: H - 4, key: 'plant' })
    props.push({ x: W - 5, y: H - 3, key: 'shelf' })
    props.push({ x: W - 4, y: H - 2, key: 'cooler' })
    props.push({ x: W - 6, y: H - 3, key: 'chair' })
    props.push({ x: 1, y: H - 2, key: 'plant' })
    return { floors: floors, walls: walls, props: props }
  }

  /* ------------------------------- DOM -------------------------------- */
  function el(tag, css) { var d = document.createElement(tag); if (css) d.style.cssText = css; return d }

  function ensureStage() {
    if (stage) return stage
    // A normal page, not a modal: fill the content pane to the RIGHT of the
    // sidebar (which stays visible). The office is a full-page view you land
    // on from the sidebar nav item, sized on open to the pane width.
    stage = el('div')
    stage.id = 'office-stage'
    stage.style.cssText =
      'position:fixed;top:0;bottom:0;right:0;left:240px;z-index:1000;display:none;' +
      'flex-direction:column;background:#0b1020;border-left:1px solid rgba(148,163,184,.22);'
    var header = el('div')
    header.style.cssText =
      'flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:8px 12px;' +
      'background:#0d1220;border-bottom:1px solid rgba(148,163,184,.2);'
    header.appendChild(el('span',
      'font:800 13px ui-sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#e6e8ee;',
      '🏢 Office'))
    header.appendChild(el('span', 'font-size:11px;color:#8a93a6;', 'agents & animated room'))
    var close = el('button')
    close.id = 'office-close'
    close.type = 'button'
    close.textContent = '✕'
    close.style.cssText =
      'margin-left:auto;cursor:pointer;width:28px;height:28px;border-radius:8px;' +
      'border:1px solid rgba(255,255,255,.25);background:transparent;color:#fff;font-size:13px;'
    close.onclick = closeOffice
    header.appendChild(close)
    stageHost = el('div')
    stageHost.id = 'office-canvas-host'
    stageHost.style.cssText = 'flex:1 1 auto;position:relative;min-height:0;background:#0b1020;'
    stage.appendChild(header)
    stage.appendChild(stageHost)
    document.body.appendChild(stage)
    return stage
  }
  function openStage() {
    ensureStage()
    var nw = 240
    var n = document.querySelector('[aria-label="Navigation"]')
    if (n) { var r = n.getBoundingClientRect(); if (r.width) nw = r.width }
    stage.style.left = nw + 'px'
    stage.style.display = 'flex'
    if (stageHost && stageHost.clientWidth) {
      var w = stageHost.clientWidth, h = stageHost.clientHeight
      if (game && game.scale && game.scale.resize) { try { game.scale.resize(w, h) } catch (e) {} }
    }
  }

  /* ----------------------------- engine ------------------------------ */
  var OfficeFloorScene = (function () {
    function S() {
      Phaser.Scene.call(this, { key: 'OfficeFloorScene' })
      this.layout = buildLayout()
      this.worldRect = null
      this.dragging = false
    }
    S.prototype = Object.create(Phaser.Scene.prototype)
    S.prototype.constructor = S

    S.prototype.preload = function () {
      var k
      var map = { floor:'floor_1', wall:'wall_1', desk:'desk_1', chair:'chair_1', rug:'rug_1', plant:'plant_1', shelf:'shelf_1', cooler:'cooler_1' }
      for (k in map) { this.load.image(k, T + map[k] + '.png') }
    }

    S.prototype.create = function () {
      var scene = this
      var camera = this.cameras.main
      sceneRef = this
      camera.setBackgroundColor('#0b1020')
      this.children.removeAll(true)
      this.drawLayout()
      camera.setBounds(BOUNDS_PADDING * -1, BOUNDS_PADDING * -1,
        TILE * (GRID_W + 2) + BOUNDS_PADDING * 2, TILE * (GRID_H + 2) + BOUNDS_PADDING * 2)
      this.worldRect = {
        x: (0 - 2) * TILE - BOUNDS_PADDING, y: (0 - 2) * TILE - BOUNDS_PADDING,
        width: (GRID_W + 2) * TILE + BOUNDS_PADDING * 2, height: (GRID_H + 2) * TILE + BOUNDS_PADDING * 2
      }
      this.frameCamera(true)

      this.input.on('wheel', function (pointer, objs, dx, dy) {
        var before = camera.getWorldPoint(pointer.x, pointer.y)
        camera.setZoom(Phaser.Math.Clamp(camera.zoom * (dy > 0 ? 0.92 : 1.08), MIN_ZOOM, MAX_ZOOM))
        var after = camera.getWorldPoint(pointer.x, pointer.y)
        camera.scrollX += before.x - after.x
        camera.scrollY += before.y - after.y
        clampCamera(camera)
      })
      this.input.on('pointerdown', function (p) { if (p.leftButtonDown()) scene.dragging = true })
      this.input.on('pointerup', function () { scene.dragging = false })
      this.input.on('pointerupoutside', function () { scene.dragging = false })
      this.input.on('pointermove', function (p) {
        if (!scene.dragging || !p.isDown) return
        camera.scrollX -= (p.x - p.prevPosition.x) / camera.zoom
        camera.scrollY -= (p.y - p.prevPosition.y) / camera.zoom
        clampCamera(camera)
      })
      this.input.setDefaultCursor('grab')
    }

    S.prototype.drawLayout = function () {
      var L = this.layout, i, pos, key
      for (i = 0; i < L.floors.length; i++) {
        pos = cell(L.floors[i])
        key = L.floors[i].key || 'floor'
        this.add.image(pos.x, pos.y, key).setDepth((L.floors[i].x + L.floors[i].y) * 10)
      }
      for (i = 0; i < L.walls.length; i++) {
        pos = cell(L.walls[i])
        this.add.image(pos.x, pos.y, 'wall').setDepth((L.walls[i].x + L.walls[i].y) * 10 + 5)
      }
      for (i = 0; i < L.props.length; i++) {
        pos = cell(L.props[i])
        key = L.props[i].key
        this.add.image(pos.x, pos.y, key).setDepth((L.props[i].x + L.props[i].y) * 10 + 6)
      }
    }

    S.prototype.frameCamera = function (reset) {
      var camera = this.cameras.main
      var b = this.worldRect
      var fit = Math.min((camera.width || 960) / b.width, (camera.height || 600) / b.height)
      var zoom = Phaser.Math.Clamp(reset ? (fit || START_ZOOM) : camera.zoom, MIN_ZOOM, MAX_ZOOM)
      camera.setZoom(zoom)
      camera.centerOn(b.x + b.width / 2, b.y + b.height / 2)
      clampCamera(camera)
      return zoom
    }

    S.prototype.debug = function () {
      var s = sceneRef, c = s && s.cameras.main, r = s && s.worldRect, L = s && s.layout
      return JSON.stringify({
        zoom: c ? c.zoom : null,
        scrollX: c ? c.scrollX : null,
        scrollY: c ? c.scrollY : null,
        worldRect: r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null,
        floorCount: L ? L.floors.length : 0,
        wallCount: L ? L.walls.length : 0,
        propCount: L ? L.props.length : 0,
        layoutBytes: L ? JSON.stringify(L).length : 0
      })
    }
    return S
  })()

  function cell(t) { return { x: t.x * TILE + TILE / 2, y: t.y * TILE + TILE / 2 } }

  function clampCamera(camera) {
    var b = sceneRef && sceneRef.worldRect
    if (!b) return
    var vw = (camera.width || 960) / camera.zoom, vh = (camera.height || 600) / camera.zoom
    camera.scrollX = Phaser.Math.Clamp(camera.scrollX, Math.min(b.x, 0), Math.max(b.x, b.x + b.width - vw))
    camera.scrollY = Phaser.Math.Clamp(camera.scrollY, Math.min(b.y, 0), Math.max(b.y, b.y + b.height - vh))
  }

  function boot() {
    if (game) return game
    var host = ensureStage()
    game = new Phaser.Game({
      type: Phaser.CANVAS,
      parent: stageHost || host,
      backgroundColor: '#0b1020',
      pixelArt: true,
      roundPixels: true,
      width: (stageHost && stageHost.clientWidth) || 960,
      height: (stageHost && stageHost.clientHeight) || 600,
      scene: [OfficeFloorScene]
    })
    game.events.once('ready', function () {
      if (!game.scene.isActive('OfficeFloorScene')) game.scene.start('OfficeFloorScene')
    })
    return game
  }

  function openOffice() {
    if (!game) boot()
    openStage()
    if (game && !game.scene.isActive('OfficeFloorScene')) game.scene.start('OfficeFloorScene')
    if (sceneRef && sceneRef.frameCamera) { try { sceneRef.frameCamera(true) } catch (e) {} }
  }
  function closeOffice() { if (stage) stage.style.display = 'none' }

  /* --------------------------- sidebar nav ---------------------------- */
  function ensureNav() {
    if (document.getElementById('office-nav-item')) return
    var host = null
    try { host = document.querySelector('[aria-label="Navigation"]') } catch (e) {}
    if (!host) {
      var all = document.querySelectorAll('*')
      for (var i = 0; i < all.length; i++) {
        var e = all[i]
        if (!e.children.length && (e.textContent || '').trim() === 'SESSIONS') { host = e.closest('nav') || e.parentElement; break }
      }
    }
    if (!host) return
    // Append directly INTO the sidebar aside (0..sidebarWidth). Do NOT walk
    // up with closest() — a root class containing "nav" matched an outer
    // container and the buttons landed over the content, and host.parentElement
    // is the outer flex row. The aside itself is always the right target.
    var list = host
    var it = el('button')
    it.id = 'office-nav-item'
    it.style.cssText =
      'cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;background:transparent;border:0;' +
      'color:#cbd5e1;font:600 12px ui-sans-serif;letter-spacing:.08em;text-align:left;padding:8px 12px;' +
      'margin:2px 0;border-radius:6px;text-transform:uppercase;'
    it.innerHTML = '<span>🏢</span><span>Office</span>'
    it.onclick = function () { (stage && stage.style.display !== 'none') ? closeOffice() : openOffice() }
    list.appendChild(it)
    // a second nav entry for the sprite studio (annotate the sheet -> engine)
    var st = el('button')
    st.id = 'sprite-studio-nav-item'
    st.style.cssText = it.style.cssText
    st.innerHTML = '<span>🧰</span><span>Sprite Studio</span>'
    st.onclick = function () { window.open('/sprite-studio.html', '_blank') || (window.location.href = '/sprite-studio.html') }
    list.appendChild(st)
    return it
  }
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(function () { try { ensureNav() } catch (e) {} })
      .observe(document.body || document, { subtree: true, childList: true })
  }
  // The SPA mounts its sidebar lazily; a MutationObserver can race React's
  // commit (the item lands, then the aside is replaced and the observer misses
  // the final render). A light interval re-runs ensureNav (guarded, no dupes)
  // so Office + Sprite Studio always appear in the settled sidebar.
  setInterval(function () { try { ensureNav() } catch (e) {} }, 800)
  // The office is a page you navigate to and away from: clicking any OTHER
  // sidebar/nav item hides the office so that page shows (it must not
  // "take over" the rest of the app). Capture phase so it fires before the
  // app's own handlers, and never interfere with the office's own items.
  document.addEventListener('click', function (e) {
    if (!stage || stage.style.display === 'none') return
    var t = e.target
    if (!t || !t.closest) return
    if (t.id === 'office-nav-item' || t.id === 'sprite-studio-nav-item') return
    if (t.closest('#office-stage')) return
    if (t.closest('[aria-label="Navigation"]') || t.closest('nav')) closeOffice()
  }, true)

  /* ---------------------------- export ------------------------------- */
  window.officeFloor = {
    open: openOffice,
    close: closeOffice,
    demo: openOffice,
    debug: function () { return sceneRef ? sceneRef.debug() : JSON.stringify({ zoom: null, note: 'not started' }) }
  }
  if (document.readyState === 'complete') { ensureNav() }
  else { window.addEventListener('load', function () { ensureNav() }) }
})()
