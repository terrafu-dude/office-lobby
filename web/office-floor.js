if (true) {
  /**
   * office-floor — v3 Phaser M0/M1 foundation for the :9119 dashboard.
   *
   * Self-contained (vanilla + Phaser global) file loaded after phaser.min.js.
   * Provides:
   *   - a Phaser 3 canvas mounted into #office-floor-stage
   *   - an 8x5 tile-based isometric office floor (floor, walls, furniture)
   *   - M1 camera controls: wheel zoom-to-cursor + drag pan + world clamping
   *   - window.officeFloor = { open(), demo() } for host control hooks
   *
   * NOTE: live agent-state/event logic is deferred to later milestones.
   */
  (function () {
    'use strict'

    var STAGE_ID = 'office-floor-stage'
    var ASSET_BASE = '/office-assets/'
    var TILE = 128
    var GRID_W = 8
    var GRID_H = 5
    var MIN_ZOOM = 0.5
    var MAX_ZOOM = 3
    var START_ZOOM = 1.1
    var ORIGIN_X = 1200
    var ORIGIN_Y = 360
    var FRAME_PADDING = 110
    var BOUNDS_PADDING = 220

    var TILE_KEYS = {
      floor: 'tile_r2_c3_floor.png',
      wall: 'furn_r0_c0.png',
      cubicle: 'furn_r0_c1.png',
      desk: 'furn_r0_c2.png',
      chair: 'furn_r0_c3.png',
      sofa: 'furn_r1_c0.png',
      coffee: 'furn_r1_c1.png',
      cooler: 'furn_r1_c2.png',
      potPlant: 'furn_r1_c3.png',
      bigPlant: 'furn_r2_c0.png',
      board: 'furn_r2_c1.png',
      bookshelf: 'furn_r2_c2.png',
      rug: 'furn_r2_c3.png'
    }

    var game = null
    var stage = null
    var stageFrame = null
    var stageCanvasHost = null
    var stageCloseButton = null
    var sceneRef = null

    function isoX(x, y) {
      return (x - y) * TILE / 2
    }

    function isoY(x, y) {
      return (x + y) * TILE / 4
    }

    function toWorld(x, y) {
      return { x: ORIGIN_X + isoX(x, y), y: ORIGIN_Y + isoY(x, y) }
    }

    function ensureStage() {
      var root = document.getElementById(STAGE_ID)
      if (!root) {
        root = document.createElement('div')
        root.id = STAGE_ID
        document.body.appendChild(root)
      }
      root.style.position = 'fixed'
      root.style.inset = '0'
      root.style.zIndex = '100200'
      root.style.display = 'none'
      root.style.padding = '24px'
      root.style.boxSizing = 'border-box'
      root.style.overflow = 'hidden'
      root.style.background = 'rgba(5, 8, 14, 0.88)'
      root.style.pointerEvents = 'auto'

      var frame = document.getElementById(STAGE_ID + '-frame')
      if (!frame) {
        frame = document.createElement('div')
        frame.id = STAGE_ID + '-frame'
        root.appendChild(frame)
      }
      frame.style.position = 'absolute'
      frame.style.inset = '24px'
      frame.style.overflow = 'hidden'
      frame.style.background = '#0b1020'
      frame.style.border = '1px solid rgba(255, 255, 255, 0.18)'
      frame.style.borderRadius = '14px'
      frame.style.boxShadow = '0 20px 54px rgba(0, 0, 0, 0.5)'

      var host = document.getElementById(STAGE_ID + '-canvas')
      if (!host) {
        host = document.createElement('div')
        host.id = STAGE_ID + '-canvas'
        frame.appendChild(host)
      }
      host.style.position = 'absolute'
      host.style.inset = '0'
      host.style.background = '#0b1020'

      var close = document.getElementById(STAGE_ID + '-close')
      if (!close) {
        close = document.createElement('button')
        close.id = STAGE_ID + '-close'
        close.type = 'button'
        close.textContent = 'X'
        root.appendChild(close)
      }
      close.style.position = 'absolute'
      close.style.top = '34px'
      close.style.right = '34px'
      close.style.width = '34px'
      close.style.height = '34px'
      close.style.borderRadius = '999px'
      close.style.border = '1px solid rgba(255, 255, 255, 0.28)'
      close.style.background = 'rgba(0, 0, 0, 0.45)'
      close.style.color = '#fff'
      close.style.fontSize = '14px'
      close.style.fontWeight = '700'
      close.style.cursor = 'pointer'
      close.style.zIndex = '2'
      close.onclick = closeOffice

      stageFrame = frame
      stageCanvasHost = host
      stageCloseButton = close
      return root
    }

    function clampCamera(camera) {
      var bounds = camera && camera._bounds
      if (!bounds) return
      var maxX = bounds.width - camera.displayWidth
      var maxY = bounds.height - camera.displayHeight

      if (maxX < 0) camera.scrollX = bounds.x + (bounds.width - camera.displayWidth) / 2
      else camera.scrollX = Phaser.Math.Clamp(camera.scrollX, bounds.x, bounds.x + maxX)

      if (maxY < 0) camera.scrollY = bounds.y + (bounds.height - camera.displayHeight) / 2
      else camera.scrollY = Phaser.Math.Clamp(camera.scrollY, bounds.y, bounds.y + maxY)
    }

    function buildLayout() {
      var floors = []
      var walls = []
      var props = []
      var x
      var y

      for (x = 0; x < GRID_W; x++) {
        for (y = 0; y < GRID_H; y++) floors.push({ x: x, y: y, key: 'floor' })
      }

      for (x = 0; x < GRID_W; x++) {
        walls.push({ x: x, y: 0, key: 'wall' })
        walls.push({ x: x, y: GRID_H - 1, key: 'wall' })
      }
      for (y = 1; y < GRID_H - 1; y++) {
        walls.push({ x: 0, y: y, key: 'wall' })
        walls.push({ x: GRID_W - 1, y: y, key: 'wall' })
      }

      for (x = 2; x <= 5; x++) {
        props.push({ x: x, y: 2, key: 'desk', name: 'desk' })
        props.push({ x: x, y: 3, key: 'chair', name: 'chair-facing-desk' })
      }

      props.push({ x: 1, y: 3, key: 'rug', name: 'lobby-rug' })
      props.push({ x: 1, y: 3, key: 'sofa', name: 'lobby-sofa' })
      props.push({ x: 2, y: 3, key: 'coffee', name: 'lobby-coffee' })
      props.push({ x: 1, y: 2, key: 'bigPlant', name: 'lobby-big-plant' })
      props.push({ x: 2, y: 1, key: 'potPlant', name: 'lobby-pot-plant' })
      props.push({ x: 6, y: 1, key: 'board', name: 'presentation-board' })
      props.push({ x: 5, y: 1, key: 'bookshelf', name: 'bookshelf' })
      props.push({ x: 6, y: 2, key: 'cooler', name: 'water-cooler' })
      props.push({ x: 3, y: 1, key: 'cubicle', name: 'partition' })

      return { floors: floors, walls: walls, props: props }
    }

    function hasFiniteRect(rect) {
      return !!(
        rect &&
        Number.isFinite(rect.x) &&
        Number.isFinite(rect.y) &&
        Number.isFinite(rect.width) &&
        Number.isFinite(rect.height) &&
        rect.width > 0 &&
        rect.height > 0
      )
    }

    class OfficeFloorScene extends Phaser.Scene {
      constructor() {
        super({ key: 'OfficeFloorScene' })
        this.layout = buildLayout()
        this.dragging = false
        this.worldRect = null
        this.activeFrameRect = null
      }
    }

    OfficeFloorScene.prototype.preload = function () {
      var key
      window.__loadFails = window.__loadFails || []
      var s = this
      s.load.on('fileerror', function (file) { window.__loadFails.push((file && file.key) + ' ERR:' + ((file && file.error) || '') + ' ' + (file && file.url)) })
      this.load.image('office-backdrop', ASSET_BASE + 'office-scene.png')
      this.load.spritesheet('agent-sheet', ASSET_BASE + 'agent-sprite-sheet.png', {
        frameWidth: 96,
        frameHeight: 96
      })
      for (key in TILE_KEYS) {
        if (Object.prototype.hasOwnProperty.call(TILE_KEYS, key)) {
          this.load.image(key, ASSET_BASE + 'tiles/' + TILE_KEYS[key])
        }
      }
    }

    OfficeFloorScene.prototype.create = function () {
      window.__officeCreated = true
      var scene = this
      var camera = this.cameras.main
      sceneRef = this

      camera.setBackgroundColor('#0b1020')
      this.worldRect = null
      this.ensureLayout()
      var backdrop = this.add.image(ORIGIN_X, ORIGIN_Y + TILE, 'office-backdrop')
        .setOrigin(0.5, 0.5)
        .setAlpha(0.92)
        .setDepth(-1000)
      this.expandWorldRect(backdrop.getBounds())

      this.drawLayout()
      this.frameCamera(true)

      this.input.on('wheel', function (pointer, gameObjects, deltaX, deltaY) {
        var before = camera.getWorldPoint(pointer.x, pointer.y)
        var factor = deltaY > 0 ? 0.9 : 1.1
        camera.setZoom(Phaser.Math.Clamp(camera.zoom * factor, MIN_ZOOM, MAX_ZOOM))
        var after = camera.getWorldPoint(pointer.x, pointer.y)
        camera.scrollX += before.x - after.x
        camera.scrollY += before.y - after.y
        clampCamera(camera)
      })

      this.input.on('pointerdown', function (pointer) {
        if (!pointer.leftButtonDown()) return
        scene.dragging = true
        scene.input.setDefaultCursor('grabbing')
      })
      this.input.on('pointerup', function () {
        scene.dragging = false
        scene.input.setDefaultCursor('grab')
      })
      this.input.on('pointerupoutside', function () {
        scene.dragging = false
        scene.input.setDefaultCursor('grab')
      })
      this.input.on('pointermove', function (pointer) {
        if (!scene.dragging || !pointer.isDown) return
        camera.scrollX -= (pointer.x - pointer.prevPosition.x) / camera.zoom
        camera.scrollY -= (pointer.y - pointer.prevPosition.y) / camera.zoom
        clampCamera(camera)
      })

      this.input.setDefaultCursor('grab')
      this.scale.on('resize', function () {
        scene.frameCamera(false)
      })
    }

    OfficeFloorScene.prototype.expandWorldRect = function (bounds) {
      if (!hasFiniteRect(bounds)) return
      if (!this.worldRect) {
        this.worldRect = new Phaser.Geom.Rectangle(bounds.x, bounds.y, bounds.width, bounds.height)
        return
      }
      var minX = Math.min(this.worldRect.x, bounds.x)
      var minY = Math.min(this.worldRect.y, bounds.y)
      var maxX = Math.max(this.worldRect.right, bounds.x + bounds.width)
      var maxY = Math.max(this.worldRect.bottom, bounds.y + bounds.height)
      this.worldRect.setTo(minX, minY, maxX - minX, maxY - minY)
    }

    OfficeFloorScene.prototype.ensureLayout = function () {
      var layout = this.layout
      var floors = layout && Array.isArray(layout.floors) ? layout.floors : []
      var walls = layout && Array.isArray(layout.walls) ? layout.walls : []
      var props = layout && Array.isArray(layout.props) ? layout.props : []
      var hasAny = floors.length > 0 || walls.length > 0 || props.length > 0
      if (hasAny) return
      this.layout = buildLayout()
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('office-floor: layout was empty; rebuilt default 8x5 layout.')
      }
    }

    OfficeFloorScene.prototype.computeDisplayWorldRect = function () {
      var list = (this.children && this.children.list) || []
      var minX = Infinity
      var minY = Infinity
      var maxX = -Infinity
      var maxY = -Infinity
      var found = false
      var i
      for (i = 0; i < list.length; i++) {
        var child = list[i]
        if (!child || typeof child.getBounds !== 'function' || !child.visible) continue
        var bounds = child.getBounds()
        if (!hasFiniteRect(bounds)) continue
        minX = Math.min(minX, bounds.x)
        minY = Math.min(minY, bounds.y)
        maxX = Math.max(maxX, bounds.x + bounds.width)
        maxY = Math.max(maxY, bounds.y + bounds.height)
        found = true
      }
      if (!found) return null
      return new Phaser.Geom.Rectangle(minX, minY, maxX - minX, maxY - minY)
    }

    OfficeFloorScene.prototype.frameCamera = function (resetZoom) {
      var camera = this.cameras.main
      var rect = null
      var displayRect = this.computeDisplayWorldRect()
      if (hasFiniteRect(displayRect)) rect = displayRect
      else if (hasFiniteRect(this.worldRect)) rect = this.worldRect

      if (!hasFiniteRect(rect)) {
        rect = new Phaser.Geom.Rectangle(ORIGIN_X - TILE, ORIGIN_Y - TILE, TILE * 2, TILE * 2)
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('office-floor: no drawable bounds found; falling back to origin framing.')
        }
      }
      this.activeFrameRect = new Phaser.Geom.Rectangle(rect.x, rect.y, rect.width, rect.height)

      var targetW = rect.width + FRAME_PADDING * 2
      var targetH = rect.height + FRAME_PADDING * 2
      var fitZoom = Math.min(camera.width / targetW, camera.height / targetH)
      var startZoom = Phaser.Math.Clamp(fitZoom || START_ZOOM, MIN_ZOOM, MAX_ZOOM)
      var boundsX = rect.x - BOUNDS_PADDING
      var boundsY = rect.y - BOUNDS_PADDING
      var boundsW = rect.width + BOUNDS_PADDING * 2
      var boundsH = rect.height + BOUNDS_PADDING * 2

      camera.setBounds(boundsX, boundsY, boundsW, boundsH)
      if (resetZoom) {
        if (hasFiniteRect(displayRect) || hasFiniteRect(this.worldRect)) camera.setZoom(startZoom)
        else camera.setZoom(1)
      }
      camera.centerOn(rect.centerX, rect.centerY)
      clampCamera(camera)
    }

    OfficeFloorScene.prototype.drawLayout = function () {
      var i
      var tile
      var pos

      for (i = 0; i < this.layout.floors.length; i++) {
        tile = this.layout.floors[i]
        pos = toWorld(tile.x, tile.y)
        var floorSprite = this.add.image(pos.x, pos.y, tile.key).setOrigin(0.5, 1).setDepth((tile.x + tile.y) * 10)
        this.expandWorldRect(floorSprite.getBounds())
      }

      for (i = 0; i < this.layout.walls.length; i++) {
        tile = this.layout.walls[i]
        pos = toWorld(tile.x, tile.y)
        var wallSprite = this.add.image(pos.x, pos.y, tile.key).setOrigin(0.5, 1).setDepth((tile.x + tile.y) * 10 + 5)
        this.expandWorldRect(wallSprite.getBounds())
      }

      for (i = 0; i < this.layout.props.length; i++) {
        tile = this.layout.props[i]
        pos = toWorld(tile.x, tile.y)
        var propSprite = this.add.image(pos.x, pos.y, tile.key).setOrigin(0.5, 1).setDepth((tile.x + tile.y) * 10 + 6)
        this.expandWorldRect(propSprite.getBounds())
      }
    }

    function boot() {
      if (game) return game
      if (typeof Phaser === 'undefined') {
        throw new Error('office-floor: Phaser not found. Load phaser.min.js before office-floor.js.')
      }

      stage = ensureStage()
      stage.addEventListener('wheel', function (ev) { ev.preventDefault() }, { passive: false })

      // DIRECT probe: can OfficeFloorScene be instantiated at all?
      try {
        var _c = new OfficeFloorScene()
        window.__ctor = 'ok layout=' + (_c && _c.layout && _c.layout.floors ? String(_c.layout.floors.length) : 'N/A') +
          ' instPhaser=' + (_c instanceof Phaser.Scene)
      } catch (e) { window.__ctor = 'CTORERR:' + (e && e.message) }
      game = new Phaser.Game({
        type: Phaser.CANVAS,
        parent: stageCanvasHost,
        backgroundColor: '#0b1020',
        // Simple fixed-size config matching the proven-working boot shape; the
        // RESIZE+autoCenter scale config was racing Phaser's boot (no scene
        // ever registered), and zoom/pan live in the camera, not the scale.
        pixelArt: true,
        roundPixels: true,
        width: (stageCanvasHost && stageCanvasHost.clientWidth) || 960,
        height: (stageCanvasHost && stageCanvasHost.clientHeight) || 600,
        scene: [OfficeFloorScene]
      })
      window.__officeGame = game
      // Start the scene once the game signals READY (boot-time start raced the
      // async config add). Do NOT manually loop.start() — Phaser wires its own
      // step callback during boot, and a bare start() sets callback=undefined,
      // so every frame throws `this.callback is not a function` and never paints.
      game.events.once('ready', function () {
        try { if (!game.scene.isActive('OfficeFloorScene')) game.scene.start('OfficeFloorScene') }
        catch (e) { window.__scStart = 'ERR:' + (e && e.message) }
      })

      if (stage.querySelector('canvas')) {
        stage.querySelector('canvas').style.imageRendering = 'pixelated'
      }

      return game
    }

    function openOffice() {
      if (!game) boot()
      stage = ensureStage()
      stage.style.display = 'block'
      if (game && game.scale) {
        game.scale.resize(
          (stageCanvasHost && stageCanvasHost.clientWidth) || window.innerWidth,
          (stageCanvasHost && stageCanvasHost.clientHeight) || window.innerHeight
        )
      }
      if (sceneRef && sceneRef.frameCamera) {
        sceneRef.frameCamera(true)
      }
      return game
    }

    function closeOffice() {
      stage = ensureStage()
      stage.style.display = 'none'
    }

    function demoOffice() {
      var gm = openOffice()
      if (!sceneRef) return gm
      sceneRef.frameCamera(true)
      return gm
    }

    function debugOffice() {
      var data = {
        zoom: null,
        scrollX: null,
        scrollY: null,
        worldRect: null,
        floorCount: 0,
        wallCount: 0,
        propCount: 0,
        layoutBytes: 0
      }
      var scene = sceneRef
      if (!scene && game && game.scene) {
        var sceneByKey = game.scene.keys && game.scene.keys.OfficeFloorScene
        if (sceneByKey) scene = sceneByKey
        else if (typeof game.scene.getScene === 'function') {
          try {
            scene = game.scene.getScene('OfficeFloorScene')
          } catch (err) {}
        }
        if (scene) sceneRef = scene
      }
      if (scene) {
        var camera = scene.cameras && scene.cameras.main
        var layout = scene.layout
        data.zoom = camera ? camera.zoom : null
        data.scrollX = camera ? camera.scrollX : null
        data.scrollY = camera ? camera.scrollY : null
        var rect = scene.activeFrameRect || scene.worldRect
        data.worldRect = rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null
        data.floorCount = layout && layout.floors ? layout.floors.length : 0
        data.wallCount = layout && layout.walls ? layout.walls.length : 0
        data.propCount = layout && layout.props ? layout.props.length : 0
        data.layoutBytes = layout ? JSON.stringify(layout).length : 0
      }
      return JSON.stringify(data)
    }

    window.officeFloor = { open: openOffice, demo: demoOffice, close: closeOffice, debug: debugOffice }
    // Defer the engine boot until the DOM is ready: booting at script-eval
    // (head, before/without a live stage) makes Phaser fabricate the game with
    // a detached parent, and the scene's async boot never lands (0 scenes).
    if (document.readyState === 'complete') { boot() }
    else { window.addEventListener('load', boot) }
  })()
} else {
/**
 * office-floor — v2 "living floor" office for the :9119 dashboard.
 *
 * Self-contained (vanilla, no deps) engine injected into the dashboard's
 * index.html. Hooks the app's OWN gateway WebSocket (reuses its auth) and
 * provides:
 *   • the floating 💭/AGENT think & reply bubbles
 *   • a 🏢 nav item + floating button opening the designable office floor
 *   • the floor: isometric grid, default desks (one per profile) + a lobby,
 *     every profile a 2D agent sprite (seated+working at its desk with the
 *     task title, walking to the lobby when idle, offline = dark desk)
 *   • design mode: place/remove/assign desks; click an agent for stats
 *   • layout + light XP/level persisted to localStorage
 */
(function () {
  'use strict'
  /* ------------------------------ consts ------------------------------ */
  var TYPES = new Set(['reasoning.delta','thinking.delta','message.delta','tool.start','message.start','message.complete','streaming'])
  var ASSET = '/office-assets/'
  var TW = 64, TH = 42
  var MAX_M = 700, MAX_T = 240
  var PROFILES = ['default','coder','writer','researcher','sysop']
  var COLORS = { default:'#3b82f6', coder:'#f59e0b', writer:'#10b981', researcher:'#8b5cf6', sysop:'#14b8a6' }
  var LOBBY_SPOTS = [{x:1,y:3},{x:3,y:3},{x:5,y:3},{x:7,y:3},{x:0,y:4},{x:2,y:4},{x:4,y:4},{x:6,y:4}]

  /* ------------------------------ helpers ------------------------------ */
  function el(t,s,x){ var e=document.createElement(t); if(s)e.style.cssText=s; if(x!=null)e.textContent=x; return e }
  function isoX(x,y){ return (x-y)*TW/2 }
  function isoY(x,y){ return (x+y)*TH/2 }
  function deskFor(p){ for(var i=0;i<room.desks.length;i++) if(room.desks[i].profile===p) return room.desks[i]; return null }
  function deskAt(x,y){ for(var i=0;i<room.desks.length;i++) if(room.desks[i].x===x&&room.desks[i].y===y) return room.desks[i]; return null }

  /* --------------------------- room + persist -------------------------- */
  function defaultRoom(){
    var desks=[], xs=[1,3,5,1,3], ys=[1,1,1,2,2]
    for(var i=0;i<PROFILES.length;i++) desks.push({ id:'d'+i, x:xs[i], y:ys[i], profile:PROFILES[i] })
    return { gridW:8, gridH:5, desks:desks, lobby:{ x1:0, y1:3, x2:7, y2:4 } }
  }
  function load(){ try{ var r=JSON.parse(localStorage.getItem('office.layout')||'null'); if(r&&r.desks)return r }catch(e){} return defaultRoom() }
  var room = load()
  function save(){ try{ localStorage.setItem('office.layout', JSON.stringify(room)) }catch(e){} }

  /* ----------------------------- agents ------------------------------- */
  var AGENTS = {}
  var spotIdx = 0
  function lobbySpot(){ var s=LOBBY_SPOTS[spotIdx % LOBBY_SPOTS.length]; spotIdx++; return s }
  function setSprite(a,row,col){ a.sprite.style.backgroundPosition=((col-1)*50)+'% '+((row-1)*33.333)+'%' }
  function ensure(p){
    if(AGENTS[p]) return AGENTS[p]
    var d=deskFor(p), s=lobbySpot()
    var a={ profile:p, state:'offline', curX:d?d.x:s.x, curY:d?d.y:s.y, tgtX:d?d.x:s.x, tgtY:d?d.y:s.y,
      moving:false, tasks:0, tokens:0, xp:0, title:'',
      sprite:el('div','position:absolute;width:46px;height:46px;background-image:url('+ASSET+'agent-sprite-sheet.png);background-size:300% 400%;background-repeat:no-repeat;image-rendering:pixelated;transition:left .5s,top .5s;z-index:10;display:none;'),
      label:el('div','position:absolute;font:700 9px ui-sans-serif;color:#e6e8ee;text-shadow:0 1px 3px #000;pointer-events:none;z-index:11;display:none;') }
    a.sprite.appendChild(el('div','position:absolute;inset:0;mix-blend-mode:multiply;background:'+(COLORS[p]||'#888')+';opacity:.32;'))
    a.label.textContent=p
    AGENTS[p]=a
    return a
  }
  function goDesk(p){ var a=ensure(p), d=deskFor(p); if(!d)return; a.want='desk'; a.tgtX=d.x; a.tgtY=d.y; a.moving=true; a.sprite.style.display='block'; a.label.style.display='block' }
  function goLobby(p){ var a=ensure(p), s=lobbySpot(); a.want='lobby'; a.tgtX=s.x; a.tgtY=s.y; a.moving=true; a.sprite.style.display='block'; a.label.style.display='block' }
  function startBusy(p,pose,title){ var a=ensure(p); a.state=pose||'working'; if(a.moving){ } else goDesk(p); if(title)a.title=title; a.sprite.style.display='block'; a.label.style.display='block' }
  function startIdle(p){ var a=ensure(p); a.state='idle'; if(Math.abs(a.curX-a.tgtX)>0.01||Math.abs(a.curY-a.tgtY)>0.01){} goLobby(p); a.state='walking' }
  function levelOf(a){ return Math.floor((a.xp||0)/100)+1 }

  /* ----------------------------- DOM shell ---------------------------- */
  var officeBtn=el('button','position:fixed;right:16px;bottom:16px;z-index:100000;pointer-events:auto;cursor:pointer;background:#16181d;color:#fff;border:1px solid rgba(255,255,255,.24);border-radius:999px;padding:7px 13px;font-size:12px;font-weight:700;box-shadow:0 6px 18px rgba(0,0,0,.34);','🏢 Office')
  officeBtn.onclick=toggle; document.documentElement.appendChild(officeBtn)

  var modal=el('div','position:fixed;inset:0;z-index:100010;display:none;flex-direction:column;color:#e6e8ee;overflow:auto;font-family:ui-sans-serif,system-ui,sans-serif;background:linear-gradient(rgba(8,10,14,.9),rgba(8,10,14,.95)),url('+ASSET+'office-scene.png) center/cover fixed;')
  var head=el('div','display:flex;align-items:center;justify-content:space-between;gap:10px;padding:16px 22px 0;position:relative;z-index:3;')
  head.appendChild(el('h2','font-size:22px;font-weight:900;color:#fff;margin:0;text-shadow:0 2px 10px rgba(0,0,0,.6);','Agent Office'))
  var hR=el('div','display:flex;align-items:center;gap:8px;')
  var des=el('button','cursor:pointer;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:8px;padding:4px 10px;font-size:12px;','🎨 Design: off')
  des.onclick=function(){ isDesign=!isDesign; des.textContent='🎨 Design: '+(isDesign?'on':'off'); render() }
  var clo=el('button','cursor:pointer;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:8px;padding:4px 12px;font-size:13px;','✕ Close'); clo.onclick=toggle
  hR.appendChild(des); hR.appendChild(clo); head.appendChild(hR)
  var status=el('div','font-size:12px;color:#9aa5b1;padding:2px 22px 6px;position:relative;z-index:3;')
  var floorWrap=el('div','flex:1;position:relative;overflow:hidden;min-height:520px;padding:0 20px 24px;')
  modal.appendChild(head); modal.appendChild(status); modal.appendChild(floorWrap)
  document.documentElement.appendChild(modal)
  var isDesign=false, open=false, panel=null

  function sx(x){ return TW*0.5*room.gridW + 48 + isoX(x,0) }
  function sy(y){ return TH*0.5*room.gridH + 24 + isoY(0,y) }

  /* ------------------------------- render ----------------------------- */
  function render(){
    floorWrap.querySelectorAll('*').forEach(function(nd){ nd.remove() })
    for(var x=0;x<room.gridW;x++) for(var y=0;y<room.gridH;y++){
      var inL=(x>=room.lobby.x1&&x<=room.lobby.x2&&y>=room.lobby.y1&&y<=room.lobby.y2)
      var t=el('div','position:absolute;width:'+TW+'px;height:'+TH+'px;left:'+(sx(x)+isoX(0,y))+'px;top:'+(sy(y)+isoY(x,0))+'px;clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%);background:'+(inL?'rgba(120,170,200,.30)':'rgba(120,150,180,.13)')+';')
      if(isDesign&&!inL&&!deskAt(x,y)){ t.style.boxShadow='inset 0 0 0 1px rgba(255,255,255,.55)'; t.style.cursor='pointer'; t.onclick=(function(X,Y){ return function(){ addDesk(X,Y) } })(x,y) }
      floorWrap.appendChild(t)
    }
    room.desks.forEach(renderDesk)
    Object.keys(AGENTS).forEach(function(p){ renderAgentSprite(AGENTS[p]) })
    if(status.textContent.indexOf('·')<0||true) status.textContent=room.desks.length+' desks · '+Object.keys(AGENTS).length+' agents · '+room.gridW+'×'+room.gridH+' grid'
  }
  function renderDesk(d){
    var p=room && d.profile
    var w=el('div','position:absolute;width:64px;height:60px;left:'+(sx(d.x)+isoX(0,d.y)-32)+'px;top:'+(sy(d.y)+isoY(d.x,0)-46)+'px;z-index:5;cursor:pointer;')
    var desk=el('div','position:absolute;left:0;top:0;width:64px;height:48px;background:url('+ASSET+'desk.png) center/cover;image-rendering:pixelated;'+(d.profile?'filter:brightness(1.05)':'filter:brightness(.4)'))
    w.appendChild(desk)
    if(d.profile){ w.appendChild(el('div','position:absolute;left:0;top:44px;width:64px;text-align:center;font:700 10px ui-sans-serif;color:#dbeafe;text-shadow:0 1px 3px #000;','● '+d.profile)) }
    var ag=AGENTS[d.profile]
    if(d.profile&&ag&&ag.state!=='idle'&&ag.title){ w.appendChild(el('div','position:absolute;left:0;top:-15px;width:64px;text-align:center;background:rgba(59,130,246,.28);border:1px solid rgba(255,255,255,.3);border-radius:5px;font:600 8px ui-sans-serif;color:#bfdbfe;overflow:hidden;white-space:nowrap;padding:1px 3px;','📍 '+ag.title)) }
    w.onclick=function(ev){ ev.stopPropagation(); isDesign?selectDesk(d):(d.profile&&selectAgent(d.profile)) }
    floorWrap.appendChild(w)
  }
  function renderAgentSprite(a){
    var or=a.moving?(2):(a.state==='idle'?1:(a.state==='working'?3:(a.state==='thinking'?3:2)))
    setSprite(a, or, a.state==='idle'?1:3)
    a.sprite.style.display='block'; a.label.style.display='block'
    floorWrap.appendChild(a.sprite); floorWrap.appendChild(a.label)
    positionAgent(a)
  }
  function positionAgent(a){
    var seated = !a.moving && (a.state==='working'||a.state==='thinking')
    var px=sx(Math.floor(a.curX))+isoX(0,Math.floor(a.curY))-23
    var py=sy(Math.floor(a.curY))+isoY(Math.floor(a.curX),0)-(seated?56:74)
    a.sprite.style.left=px+'px'; a.sprite.style.top=py+'px'
    a.sprite.style.zIndex=Math.floor(a.curY+a.curX)+10
    a.label.style.left=px-8+'px'; a.label.style.top=(py+46)+'px'
    a.label.style.zIndex=Math.floor(a.curY+a.curX)+11
  }

  /* ------------------------- design / selection ----------------------- */
  function addDesk(x,y){ if(deskAt(x,y))return; room.desks.push({id:'d'+Date.now(),x:x,y:y,profile:null}); save(); render() }
  function closePanel(){ if(panel){ panel.remove(); panel=null } }
  function selectDesk(d){
    closePanel()
    panel=el('div','position:absolute;left:36px;top:110px;z-index:40;width:220px;background:rgba(10,14,20,.96);border:1px solid rgba(80,140,255,.5);border-radius:12px;padding:12px;box-shadow:0 12px 30px rgba(0,0,0,.5);')
    panel.appendChild(el('div','font-size:12px;font-weight:700;color:#dbeafe;margin-bottom:8px;','Assign a worker to this desk'))
    var sol=el('select','width:100%;margin-bottom:8px;background:#0c1116;color:#e6e8ee;border:1px solid rgba(255,255,255,.2);border-radius:6px;padding:4px;')
    sol.appendChild(el('option','','— none —'))
    PROFILES.forEach(function(p){ var o=el('option','',p); if(deskFor(p)&&deskFor(p)!==d)o.disabled=true; sol.appendChild(o) })
    sol.value=d.profile||''
    sol.onchange=function(){ if(d.profile)AGENTS[d.profile]&&(delete AGENTS[d.profile]); d.profile=sol.value||null; save(); closePanel(); render() }
    panel.appendChild(sol)
    var rm=el('button','cursor:pointer;background:rgba(239,68,68,.2);border:1px solid rgba(239,68,68,.5);color:#fecaca;border-radius:6px;padding:4px 8px;font-size:11px;margin-right:8px;','Remove desk')
    rm.onclick=function(){ room.desks=room.desks.filter(function(x){return x!==d}); if(d.profile&&AGENTS[d.profile])delete AGENTS[d.profile]; save(); closePanel(); render() }
    var cn=el('button','cursor:pointer;background:transparent;border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:6px;padding:4px 8px;font-size:11px;','close'); cn.onclick=closePanel
    panel.appendChild(rm); panel.appendChild(cn); floorWrap.appendChild(panel)
  }
  function selectAgent(p){
    closePanel(); var a=ensure(p)
    panel=el('div','position:absolute;right:22px;top:96px;z-index:40;width:240px;background:rgba(10,14,20,.96);border:1px solid rgba(255,255,255,.2);border-radius:12px;padding:14px;box-shadow:0 12px 30px rgba(0,0,0,.5);')
    panel.appendChild(el('div','font-size:14px;font-weight:800;color:#fff;',p+' · agent'))
    panel.appendChild(el('div','margin:6px 0;font-size:12px;color:#cbd5e1;','state: <b style="color:#4c9dff">'+a.state+'</b>'))
    if(a.title) panel.appendChild(el('div','font-size:12px;color:#cbd5e1;margin-bottom:4px;','task: <b style="color:#e6e8ee">'+a.title+'</b>'))
    panel.appendChild(el('div','margin-top:10px;border-top:1px solid rgba(255,255,255,.12);padding-top:8px;font-size:12px;color:#9aa5b1;',
      'tasks this shift: <b style="color:#e6e8ee">'+a.tasks+'</b> · tokens: <b style="color:#e6e8ee">'+a.tokens.toFixed(0)+'</b><br>xp: <b style="color:#e6e8ee">'+(a.xp||0)+'</b> · level <b style="color:#f59e0b">'+levelOf(a)+'</b>'))
    var cn=el('div','margin-top:10px;text-align:right;')
    cn.appendChild(el('button','cursor:pointer;background:transparent;border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:6px;padding:2px 10px;font-size:11px;','close')).onclick=closePanel
    panel.appendChild(cn); floorWrap.appendChild(panel)
  }

  /* ----------------------------- animation ---------------------------- */
  var step=0
  setInterval(function(){
    step++
    Object.keys(AGENTS).forEach(function(p){
      var a=AGENTS[p]
      if(a.moving){
        var dx=a.tgtX-a.curX, dy=a.tgtY-a.curY, dist=Math.abs(dx)+Math.abs(dy)
        var s=Math.min(1,0.22/dist)
        a.curX+=dx*s; a.curY+=dy*s
        if(dist<0.05){ a.curX=a.tgtX; a.curY=a.tgtY; a.moving=false; a.state=(a.want==='desk')?'working':'idle' }
        setSprite(a,2,(step%3)+1)
        if(room) renderAgentSprite(a)
      } else {
        if(a.state==='idle') setSprite(a,1,1+(step%2===0?0:0))
        else if(a.state==='working') setSprite(a,3,1)
        else if(a.state==='thinking') setSprite(a,3,2)
        else if(a.state==='offline'){ a.sprite.style.display='none'; a.label.style.display='none' }
        if(open) renderAgentSprite(a)
      }
    })
  },90)

  /* ------------------------------ event feed --------------------------- */
  function profOf(ev){ var p=(ev&&ev.payload&&ev.payload.profile)||(ev&&ev.profile)||(ev&&ev.session_profile); return typeof p==='string'&&p?p:'' }
  function feed(ev,p,text){
    var a=ensure(p)
    if(ev.type==='reasoning.delta'||ev.type==='thinking.delta'){ startBusy(p,'thinking',a.title||''); if(text)a.xp+=1 }
    else if(ev.type==='message.delta'){ startBusy(p,'working'); if(text){ a.tokens+=text.length; a.xp+=2 } }
    else if(ev.type==='tool.start'){ startBusy(p,'working',(ev.payload&&(ev.payload.tool||ev.payload.name))||'tool') }
    else if(ev.type==='message.complete'){ a.tasks++; a.xp+=5 }
    else if(ev.type==='message.start'){ /* title populated later */ }
    if(open) render()
  }
  var idleTimers={}
  function scheduleIdle(p){ clearTimeout(idleTimers[p]); idleTimers[p]=setTimeout(function(){ if(AGENTS[p]) startIdle(p) },3500) }

  function onFrame(raw){
    if(typeof raw!=='string')return
    var ev; try{ ev=JSON.parse(raw) }catch(e){ return }
    if(!ev||typeof ev.type!=='string'||!TYPES.has(ev.type))return
    var p0=ev.payload||{}, text=typeof p0.text==='string'?p0.text:''
    var p=profOf(ev)
    if(p){ feed(ev,p,text); if(ev.type==='message.start'||ev.type==='reasoning.delta') {} if(ev.type==='message.complete') scheduleIdle(p) }
    else if(ev.session_id){ var a=ensure('default'); if(ev.type==='message.delta'){ a.title=a.title||'default task'; a.tokens+=text.length } }
    // bubbles
    if(ev.type==='reasoning.delta'||ev.type==='thinking.delta'){ if(text.trim()){ state.active=true; state.tool=''; state.thinking=(state.thinking+text).slice(-MAX_T) } }
    else if(ev.type==='message.start'){ state.message=''; state.active=true; clearIdle() }
    else if(ev.type==='message.delta'){ if(text.trim()){ state.active=true; state.message=(state.message+text).slice(-MAX_M); scheduleRender() } }
    else if(ev.type==='tool.start'){ var t=p0.tool||p0.name; if(t){ state.tool=t; scheduleRender() } }
    else if(ev.type==='message.complete'||(ev.type==='streaming'&&!p0.streaming)){ state.thinking=''; state.tool=''; markIdleSoon() }
    scheduleRender()
  }

  /* ----------------------------- bubbles ------------------------------ */
  var state={ thinking:'', message:'', active:false, tool:'' }
  var root=el('div','position:fixed;right:16px;bottom:74px;z-index:99999;display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:min(92vw,380px);pointer-events:none;font-family:ui-sans-serif,system-ui,sans-serif;'); root.id='agent-bubbles-overlay'; document.documentElement.appendChild(root)
  var chatBubble=el('div','display:none;background:#fff;color:#16181d;border:1px solid rgba(0,0,0,.12);border-radius:14px 14px 2px 14px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:10px 14px;font-size:13px;line-height:1.45;white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto;max-width:340px;')
  chatBubble.appendChild(el('div','font-size:9px;font-weight:800;letter-spacing:.14em;color:#8a8f98;margin-bottom:3px;','AGENT'))
  var chatBody=el('div','color:#16181d'); chatBubble.appendChild(chatBody); root.appendChild(chatBubble)
  var thinkBubble=el('div','display:flex;align-items:center;gap:7px;background:#fff;color:#3a4049;border:1px solid rgba(0,0,0,.1);border-radius:999px;padding:6px 12px;font-size:12px;box-shadow:0 6px 18px rgba(0,0,0,.18);max-width:300px;')
  thinkBubble.appendChild(el('span','width:8px;height:8px;flex:0 0 auto;border-radius:50%;background:#3b82f6;animation:officeDot 0.9s infinite;'))
  var thinkText=el('span','overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'); thinkBubble.appendChild(thinkText); root.appendChild(thinkBubble)
  document.head.appendChild(el('style',null,'@keyframes officeDot{0%,100%{transform:scale(1)}50%{transform:scale(.7)}}'))
  var _rid=null
  function scheduleRender(){ renderBubbles(); if(!_rid)_rid=setTimeout(function(){ _rid=null; if(!state.active)renderBubbles() },200) }
  function clearIdle(){ state.active=true; renderBubbles() }
  function markIdleSoon(){ setTimeout(function(){ state.active=false; renderBubbles() },1400) }
  function renderBubbles(){ var h=state.thinking||state.tool; thinkBubble.style.display=(state.active||h)?'flex':'none'; thinkText.textContent=state.thinking?('💭 '+state.thinking):(state.tool?('🔧 '+state.tool):'thinking…'); chatBubble.style.display=state.message?'block':'none'; chatBody.textContent=state.message }

  /* ----------------------------- nav item ------------------------------ */
  function ensureNav(){
    if(open)return
    if(document.getElementById('office-nav-item'))return
    var host=null; try{ host=document.querySelector('[aria-label="Navigation"]') }catch(e){}
    if(!host){ var all=document.querySelectorAll('*'); for(var i=0;i<all.length;i++){ var e=all[i]; if(!e.children.length&&(e.textContent||'').trim()==='SESSIONS'){ host=e.closest('nav')||e.parentElement; break } } }
    if(!host)return
    var list=host.closest('[role=navigation], nav, [class*="nav"]')||host.parentElement
    var it=el('button','cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;background:transparent;border:0;color:#cbd5e1;font:600 12px ui-sans-serif;letter-spacing:.08em;text-align:left;padding:8px 12px;margin:2px 0;border-radius:6px;text-transform:uppercase;'); it.id='office-nav-item'
    it.appendChild(el('span','','🏢')); it.appendChild(el('span','','Office')); it.onclick=toggle; list.appendChild(it)
  }
  if(typeof MutationObserver!=='undefined'){ new MutationObserver(function(){ try{ ensureNav() }catch(e){} }).observe(document.body||document,{subtree:true,childList:true}) }
  setTimeout(ensureNav,1500)

  function toggle(){ open=!open; modal.style.display=open?'flex':'none'; if(open){ PROFILES.forEach(function(p){ ensure(p) }); render() } }

  /* ------------------- real socket hook + test pumps ------------------- */
  var orig=WebSocket.prototype.addEventListener
  WebSocket.prototype.addEventListener=function(type,fn,opts){ if(type==='message'){ var self=this; var w=function(e){ onFrame(e.data); return fn.call(self,e) }; return orig.call(this,type,w,opts) } return orig.apply(this,arguments) }

  window.officeFloor = window.officeFloor || {}; window.officeFloor.domDemo = function(){
    open=true; modal.style.display='flex'; PROFILES.forEach(function(p){ ensure(p) })
    ;['coder','researcher'].forEach(function(p){ var a=ensure(p); a.state='working'; a.title=p==='coder'?'Review the diff':'Inkling 2 Mini research'; goDesk(p); a.xp=210; a.tasks=8; a.tokens=4200 })
    ;['writer','sysop'].forEach(function(p){ goLobby(p); ensure(p).state='idle'; goLobby(p) })
    render()
  }

  ensureNav(); renderBubbles(); PROFILES.forEach(ensure)
})()
}
