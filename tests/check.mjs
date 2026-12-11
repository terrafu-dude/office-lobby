#!/usr/bin/env node
/**
 * Static checks for office-lobby. No deps.
 *
 * One app, one copy — everything lives under :
 * - node --check the app (dashboard/web/app.js, source.js) and the desktop
 *   host (desktop/plugin.js, checked as ESM)
 * - index.html must not load a CDN (three.js is vendored)
 * - index.html must not hardcode CSS hex colours
 * - plugin.yaml + dashboard/manifest.json name the plugin
 * - vendored three.js present
 * - assets/object-config.json validates against schema v1 (card B, section 5)
 * - screen state visuals wiring: objects.js screen defs/API + config screen
 *   coverage (card C, section 6)
 * - objects bindings editor wiring: design-bar Objects view, client-side
 *   schema validation, override-first config load (card F, section 10)
 * - crew selection: mapping schema, catalog-driven picker, resolution order +
 *   persistence guards (section 11) and foundry-original provenance guard
 *   (section 12)
 * - avatar-builder seam: build(look) -> handle, single Crew.load call site,
 *   warn-once reserved look keys, builder registry (section 32, t_d3ca6e34)
 * - look schema v2: composable appearance documents (hair/accessories/build),
 *   predefined setup looks, deterministic first-start migration, modular
 *   builder as the seam default (section 33, t_4e60a3e0)
 * - avatar designer UI (section 38, t_e1e08d55): look editor — hair
 *   style/color, registry accessories, build presets + height/bulk sliders,
 *   live preview through the seam, save/cancel/reset, schema-validated persist
 * - telemetry event schema v2: telemetry.js (OL.telemetry) — canonical event
 *   schema: envelope + event-type catalog + §7 telemetry fields (steps / tool
 *   calls / tokens / time-on-task), normalize/validate/serialize + typed
 *   accessors; loads after source.js; fixture stamped schema v2; v1 events
 *   round-trip byte-identically (section 36, t_58d30051)
 * - camera drag-unfollow: user camera input cancels agent follow, selection
 *   paths keep arming it (ticket t_d4dfeb5d, section 13)
 * - minimum separation: goal exclusivity + per-frame separation pass wiring
 *   (section 14, t_969857e7)
 * - seat anchoring: seated agents snap to the seat surface (seatPoseFor),
 *   seatSnap agents are never separated, snap released on leaving the seat
 *   (section 15, t_a2517b0d)
 * - retro chrome module: chrome.js (OL.chrome) owns SFX/CRT/boot/toasts +
 *   display prefs and loads before app.js; app.js keeps only the bridge
 *   (section 16, t_0cd62049)
 * - pathfinding module: pathfinding.js (OL.pathfinding) owns A* / blocked-cell
 *   set / minimum separation and loads before app.js; app.js keeps only the
 *   wiring (init/setAgents + bridges) (section 17, t_cc69a7a6)
 * - camera module: camera.js (OL.camera) owns orbit/framing/follow + breakFollow
 *   and loads before app.js; app.js keeps only the wiring (init dep injection +
 *   bridges + tick) (section 18, t_7c5ab3fd)
 * - seats + bubbles modules: seats.js (OL.seats) owns seat assignment, markers
 *   and sit-anchor logic; bubbles.js (OL.bubbles) owns agent-anchored chat/
 *   thinking bubbles; both load before app.js; app.js keeps only the wiring
 *   (init dep injection + bridges + boot) (section 19, t_4dc00318)
 * - agents module: agents.js (OL.agents) owns agent lifecycle / movement /
 *   poses / role palette / name labels; loads after seats+bubbles, before
 *   app.js; app.js keeps only the wiring (section 20, t_6c25ea5a)
 *
 * Usage: node tests/check.mjs
 * - user-created object types (section 39, t_3d47e4ef): the catalog is the
 *   only type vocabulary — objects.js owns the user namespace (own storage
 *   key, origin marker, CRUD + save-time validation) and the data-driven
 *   tool-routing resolver; the routing path resolves target/release states
 *   from the recipe
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const P = (...p) => join(root, ...p)
const PKG = '.'
let fail = 0
const ok = (m) => console.log(`ok - ${m}`)
const bad = (m) => { console.error(`FAIL - ${m}`); fail++ }

// 1) syntax — app files are plain scripts; the desktop host is ESM
for (const f of [`${PKG}/dashboard/web/app.js`, `${PKG}/dashboard/web/catalog.js`, `${PKG}/dashboard/web/agents.js`, `${PKG}/dashboard/web/source.js`]) {
  if (!existsSync(P(f))) { bad(`missing ${f}`); continue }
  try { execFileSync('node', ['--check', P(f)], { stdio: 'pipe' }); ok(`node --check ${f}`) }
  catch (e) { bad(`node --check ${f}: ${(e.stderr || e.message).toString().trim()}`) }
}
{
  const f = `${PKG}/desktop/plugin.js`
  if (!existsSync(P(f))) bad(`missing ${f}`)
  else {
    const tmp = P(`.check-${Date.now()}.mjs`)
    try {
      copyFileSync(P(f), tmp)
      execFileSync('node', ['--check', tmp], { stdio: 'pipe' })
      ok(`node --check ${f} (as ESM)`)
    } catch (e) {
      bad(`node --check ${f}: ${(e.stderr || e.message).toString().trim()}`)
    } finally {
      try { unlinkSync(tmp) } catch (e) { /* ignore */ }
    }
  }
}

// 2) no CDN / no hex in index.html
{
  const f = `${PKG}/dashboard/web/index.html`
  if (!existsSync(P(f))) bad(`missing ${f}`)
  else {
    const html = readFileSync(P(f), 'utf8')
    if (/(src|href)\s*=\s*["']https?:\/\//i.test(html)) bad('index.html loads a remote URL (CDN) — vendor it')
    else ok('index.html has no remote/CDN assets')
    if (/#[0-9a-fA-F]{6}\b/.test(html)) bad('index.html hardcodes CSS hex colours — use rgb()/theme tokens')
    else ok('index.html has no hardcoded hex colours')
    // OL.catalog must exist before app.js boots (T1.1 module wiring)
    const iCat = html.indexOf('src="catalog.js"')
    const iApp = html.indexOf('src="app.js"')
    if (iCat > -1 && iApp > -1 && iCat < iApp) ok('index.html loads catalog.js before app.js')
    else bad('index.html must load catalog.js (OL.catalog) before app.js')
  }
}

// 3) manifests
{
  const f = `${PKG}/plugin.yaml`
  const t = existsSync(P(f)) ? readFileSync(P(f), 'utf8') : ''
  if (/^name:\s*office-lobby\b/m.test(t)) ok(`${f} names office-lobby`)
  else bad(`${f} missing name: office-lobby`)
}
{
  const f = `${PKG}/dashboard/manifest.json`
  if (!existsSync(P(f))) bad(`missing ${f}`)
  else {
    try {
      const m = JSON.parse(readFileSync(P(f), 'utf8'))
      if (m.name === 'office-lobby') ok(`${f} valid JSON, name office-lobby`)
      else bad(`${f} name != office-lobby`)
    } catch (e) { bad(`${f} invalid JSON: ${e.message}`) }
  }
}

// 4) vendored three.js
{
  const f = `${PKG}/dashboard/web/vendor/three.min.js`
  if (existsSync(P(f))) ok(`${f} vendored`)
  else bad(`missing vendored ${f}`)
}

// 5) object-config.json — schema v1 (epic D2, docs/OBJECTS.md). Appended by
// card B (objects/config); later cards only append sections after this one.
{
  const f = `${PKG}/dashboard/web/assets/object-config.json`
  const KNOWN_ANIMS = ['none', 'door_open', 'door_close', 'screen_busy', 'pulse']
  const KNOWN_SCREENS = ['off', 'idle', 'typing', 'busy']
  const STATES = ['idle', 'interacting', 'active']
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
  if (!existsSync(P(f))) bad(`missing ${f}`)
  else {
    let cfg = null
    try { cfg = JSON.parse(readFileSync(P(f), 'utf8')); ok(`${f} parses as JSON`) }
    catch (e) { bad(`${f} invalid JSON: ${e.message}`) }
    if (cfg != null) {
      if (cfg.version === 1) ok(`${f} version is 1`)
      else bad(`${f} version must be 1 (got ${JSON.stringify(cfg.version)})`)
      if (!isObj(cfg.objects)) bad(`${f} objects missing or not an object`)
      else {
        const keys = Object.keys(cfg.objects)
        if (!keys.length) bad(`${f} objects is empty`)
        for (const key of keys) {
          const where = `${f} objects.${key}`
          const o = cfg.objects[key]
          if (!isObj(o)) { bad(`${where} is not an object`); continue }
          // label: non-empty string
          if (typeof o.label === 'string' && o.label.length) ok(`${where} has label`)
          else bad(`${where} missing/invalid label (non-empty string required)`)
          // match: catalogId (preferred) or role fallback
          if (isObj(o.match) &&
              ((typeof o.match.catalogId === 'string' && o.match.catalogId.length) ||
               (typeof o.match.role === 'string' && o.match.role.length))) {
            ok(`${where} has match (catalogId${typeof o.match.catalogId === 'string' ? '' : '/role'})`)
          } else bad(`${where} match missing (need catalogId or role)`)
          // tools: array of non-empty strings (empty = ambient only)
          if (Array.isArray(o.tools) && o.tools.every((t) => typeof t === 'string' && t.length)) {
            ok(`${where} tools valid (${o.tools.length} entr${o.tools.length === 1 ? 'y' : 'ies'})`)
          } else bad(`${where} tools must be an array of non-empty strings`)
          // states: must cover idle/interacting/active
          if (!isObj(o.states)) { bad(`${where} states missing or not an object`); continue }
          const missing = STATES.filter((s) => !isObj(o.states[s]))
          if (!missing.length) ok(`${where} states cover idle/interacting/active`)
          else bad(`${where} states missing/invalid: ${missing.join(', ')}`)
          // per-state values: anim/screen in known lists, duration positive number
          let valsOk = true
          for (const s of STATES) {
            const v = o.states[s]
            if (!isObj(v)) continue
            if (v.anim !== undefined && !KNOWN_ANIMS.includes(v.anim)) {
              bad(`${where}.states.${s} unknown anim "${v.anim}" (known: ${KNOWN_ANIMS.join(', ')})`)
              valsOk = false
            }
            if (v.screen !== undefined && !KNOWN_SCREENS.includes(v.screen)) {
              bad(`${where}.states.${s} unknown screen "${v.screen}" (known: ${KNOWN_SCREENS.join(', ')})`)
              valsOk = false
            }
            if (v.duration !== undefined && !(typeof v.duration === 'number' && Number.isFinite(v.duration) && v.duration > 0)) {
              bad(`${where}.states.${s} duration must be a positive number (seconds)`)
              valsOk = false
            }
          }
          if (valsOk) ok(`${where} anim/screen/duration values valid`)
        }
      }
    }
  }
}

// 6) No synchronous XHR in the data layer — black-screen regression guard
// (t_b1dab1b7): a sync XMLHttpRequest to a hanging/throwing /api/* endpoint
// during boot froze or aborted init → black area until the user hit Stop.
// Invariant: source.js (the data adapter) must never use XMLHttpRequest at
// all — every remote fetch goes through fetch() with an AbortController
// timeout. The catalog loader lives in catalog.js (T1.1 extraction), which
// keeps the documented exception: the bundled static catalog loader
// (assets/catalog/*), same-origin plugin content, not a remote API call —
// any NEW sync XHR there is flagged.
{
  const srcSrc = existsSync(P('dashboard/web/source.js')) ? readFileSync(P('dashboard/web/source.js'), 'utf8') : ''
  if (srcSrc.includes('XMLHttpRequest') || /\.open\s*\([^)]*,\s*false\s*\)/.test(srcSrc)) {
    bad('source.js contains synchronous XHR — remote data path must be fully async (fetch + timeout)')
  } else ok('source.js has no synchronous XHR (async fetch + timeout only)')

  const webSrc = (existsSync(P('dashboard/web/app.js')) ? readFileSync(P('dashboard/web/app.js'), 'utf8') : '')
    + (existsSync(P('dashboard/web/catalog.js')) ? readFileSync(P('dashboard/web/catalog.js'), 'utf8') : '')
  const syncOpens = webSrc.match(/\.open\s*\([^)]*,\s*false\s*\)/g) || []
  const outsideCatalog = syncOpens.filter((s) => !/CATALOG_BASE/.test(s))
  if (outsideCatalog.length) bad(`app.js/catalog.js has synchronous XHR outside the catalog loader: ${outsideCatalog.join('; ')}`)
  else ok(`app.js/catalog.js sync XHR limited to the ${syncOpens.length} documented catalog load(s)`)

  const crewSrc = existsSync(P('dashboard/web/crew.js')) ? readFileSync(P('dashboard/web/crew.js'), 'utf8') : ''
  if (/\.open\s*\([^)]*,\s*false\s*\)/.test(crewSrc)) bad('crew.js contains a synchronous XMLHttpRequest')
  else ok('crew.js has no synchronous XHR')
}

// 7) card C — screen state visuals wiring (static checks)
{
  const STATES6 = ['idle', 'interacting', 'active']
  const SCREENS6 = ['off', 'idle', 'typing', 'busy']
  const isObj6 = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
  const objs = `${PKG}/dashboard/web/objects.js`
  const app = `${PKG}/dashboard/web/app.js`
  if (!existsSync(P(objs))) bad(`missing ${objs}`)
  else {
    try { execFileSync('node', ['--check', P(objs)], { stdio: 'pipe' }); ok(`node --check ${objs}`) }
    catch (e) { bad(`node --check ${objs}: ${(e.stderr || e.message).toString().trim()}`) }
    const src = readFileSync(P(objs), 'utf8')
    // screen-face defs for both catalog screen models (PC + TV wall)
    for (const id of ['Misc/Electronics/Foundry_Misc_PC_01', 'Misc/Electronics/Foundry_Misc_TV_Wall_01']) {
      if (src.includes(`'${id}'`)) ok(`objects.js SCREEN_DEFS covers ${id}`)
      else bad(`objects.js SCREEN_DEFS missing ${id}`)
    }
    // all four screen modes present in the renderer
    for (const m of ['off', 'idle', 'typing', 'busy']) {
      if (src.includes(`'${m}'`)) ok(`objects.js knows screen mode "${m}"`)
      else bad(`objects.js missing screen mode "${m}"`)
    }
    // card C API surface
    if (/modelReady,/.test(src) && /screenOf,/.test(src)) ok('objects.js exports modelReady + screenOf')
    else bad('objects.js must export modelReady + screenOf (card C API)')
    // screen_busy is a recognized no-pose anim (no console.warn no-op path)
    if (src.includes('screen_busy: true')) ok('objects.js recognizes screen_busy anim')
    else bad('objects.js KNOWN_ANIMS must include screen_busy')
    // state machine applies the config screen field
    if (src.includes('setScreenMode(inst, sc.screen)')) ok('objects.js enterState applies states[*].screen')
    else bad('objects.js enterState must apply states[*].screen')
  }
  const cat = `${PKG}/dashboard/web/catalog.js`
  if (existsSync(P(cat))) {
    const csrc = readFileSync(P(cat), 'utf8')
    if (csrc.includes('OfficeObjects.modelReady')) ok('catalog.js buildModelItem calls OfficeObjects.modelReady (card C hook)')
    else bad('catalog.js buildModelItem must call OfficeObjects.modelReady')
  } else bad(`missing ${cat}`)
  // config: any object that declares a screen must declare one on ALL states
  {
    const f = `${PKG}/dashboard/web/assets/object-config.json`
    let cfg = null
    try { cfg = JSON.parse(readFileSync(P(f), 'utf8')) } catch (e) { bad(`${f} unreadable: ${e.message}`) }
    if (cfg && isObj6(cfg.objects)) {
      for (const key of Object.keys(cfg.objects)) {
        const o = cfg.objects[key]
        if (!isObj6(o.states)) continue
        const hasAny = STATES6.some((s) => isObj6(o.states[s]) && o.states[s].screen)
        if (!hasAny) continue
        const missing = STATES6.filter((s) => !(isObj6(o.states[s]) && SCREENS6.includes(o.states[s].screen)))
        if (!missing.length) ok(`config objects.${key} declares a screen on every state`)
        else bad(`config objects.${key} screen coverage incomplete: ${missing.join(', ')}`)
      }
    }
  }
}

// 8) card D — tool-call → object-seeking routing wiring (static checks)
{
  const app = `${PKG}/dashboard/web/app.js`
  if (!existsSync(P(app))) bad(`missing ${app}`)
  else {
    const src = readFileSync(P(app), 'utf8')
    const ags = existsSync(P('dashboard/web/agents.js')) ? readFileSync(P('dashboard/web/agents.js'), 'utf8') : ''
    if (src.includes("case 'tool.end':")) ok('app.js handles tool.end events')
    else bad('app.js missing tool.end case')
    for (const [needle, label] of [
      ['function routeToolStart', 'routeToolStart'],
      ['function endToolCall', 'endToolCall'],
      ['function releaseToolClaim', 'releaseToolClaim'],
      ['const toolClaims', 'toolClaims'],
    ]) {
      if (src.includes(needle)) ok(`app.js defines ${label}`)
      else bad(`app.js missing ${label}`)
    }
    // The overlay key must equal hermes-office-crew-v1 exactly. Built from
    // char codes on purpose: the literal form gets mangled by some edit tools
    // in this environment (t_54b2827d repair note). Do not "simplify" it back
    // to a literal string.
    const LS_KEY_EXPECTED = String.fromCharCode(104, 101, 114, 109, 101, 115, 45, 111, 102, 102, 105, 99, 101, 45, 99, 114, 101, 119, 45, 118, 49)
    if (src.includes("CREW_LS_KEY = '" + LS_KEY_EXPECTED + "'")) ok('app.js CREW_LS_KEY equals the documented overlay key')
    else bad('app.js CREW_LS_KEY must equal the documented overlay key (compare char-code form)')
    if (src.includes('objectForTool(d.tool)')) ok('app.js resolves objects via objectForTool(d.tool)')
    else bad('app.js tool routing must use OfficeObjects.objectForTool')
    if (src.includes('nearestFreeInstance(objKey')) ok('app.js picks instances via nearestFreeInstance')
    else bad('app.js must pick instances via OfficeObjects.nearestFreeInstance')
    if (ags.includes("goal.kind === 'tool'")) ok('agents.js arriveAtGoal has a tool branch')
    else bad('agents.js arriveAtGoal missing tool branch (moved from app.js, t_6c25ea5a)')
    if (/setState\(goal\.id, 'interacting'\)/.test(ags)) ok('agents.js drives instance state on arrival')
    else bad("agents.js must setState(id, 'interacting') when the agent arrives")
    if (src.includes('toolClaims.has(id)')) ok('app.js enforces one agent per instance (claim guard)')
    else bad('app.js must guard instance claims (first wins)')
    if (ags.includes('if (agent.toolInst) releaseToolClaim(agent, true);')) ok('agents.js releases the claim on interacting expiry')
    else bad('agents.js must release tool claims when the interacting hold expires')
  }
  // the simulated fixture must exercise the same routed path
  const fx = `${PKG}/dashboard/web/fixtures/hermes-sample.json`
  if (!existsSync(P(fx))) bad(`missing ${fx}`)
  else {
    try {
      const doc = JSON.parse(readFileSync(P(fx), 'utf8'))
      const evs = Array.isArray(doc.events) ? doc.events : []
      const starts = evs.filter((e) => e.type === 'tool.start' && e.data && e.data.tool === 'terminal')
      const ends = evs.filter((e) => e.type === 'tool.end' && e.data && e.data.tool === 'terminal')
      if (starts.length && ends.length) ok(`fixture has a terminal tool.start/tool.end pair (${starts.length}/${ends.length})`)
      else bad('fixture must exercise a terminal tool.start/tool.end pair (card D)')
      if (starts.length && ends.length && evs.indexOf(starts[0]) < evs.indexOf(ends[0])) {
        ok('fixture tool.start precedes tool.end')
      } else if (starts.length && ends.length) bad('fixture tool.end must follow tool.start')
    } catch (e) { bad(`${fx} invalid JSON: ${e.message}`) }
  }
}

// 9) card E — pilot wiring: door visits + live tool-event derivation (static)
{
  const app = `${PKG}/dashboard/web/app.js`
  const src = `${PKG}/dashboard/web/source.js`
  if (!existsSync(P(app))) bad(`missing ${app}`)
  else {
    const asrc = readFileSync(P(app), 'utf8')
    const ags = existsSync(P('dashboard/web/agents.js')) ? readFileSync(P('dashboard/web/agents.js'), 'utf8') : ''
    for (const [needle, label] of [
      ['function doorGoalFor', 'doorGoalFor'],
      ['function scheduleDoorClose', 'scheduleDoorClose'],
      ['function updateDoorClosers', 'updateDoorClosers'],
      ["goal.kind === 'door'", 'arriveAtGoal door branch'],
    ]) {
      if (ags.includes(needle)) ok(`agents.js defines ${label}`)
      else bad(`agents.js missing ${label} (moved from app.js, t_6c25ea5a)`)
    }
    if (ags.includes("nearestFreeInstance('door'")) ok("agents.js door visits pick idle doors via nearestFreeInstance('door')")
    else bad("agents.js doorGoalFor must use nearestFreeInstance('door')")
    if (/doorCooldown/.test(ags)) ok('agents.js spaces door visits (per-agent cooldown)')
    else bad('agents.js must cooldown door visits')
    if (/updateDoorClosers\(dt\)/.test(asrc)) ok('app.js main loop drives door closers')
    else bad('app.js loop() must call updateDoorClosers(dt)')
    if (/scheduleDoorClose\(agent\.doorInst/.test(ags)) ok('agents.js closes the door when the visitor leaves')
    else bad('agents.js must schedule the door close on visitor departure')
    if (asrc.includes('fromA.doorInst != null') && asrc.includes("fromA.walkGoal.kind === 'door'")) {
      ok('app.js protects door visitors from chat retarget (card E)')
    } else bad('app.js message.delta must not retarget agents walking to/at the door')
  }
  if (!existsSync(P(src))) bad(`missing ${src}`)
  else {
    const ssrc = readFileSync(P(src), 'utf8')
    if (ssrc.includes('function deriveToolEvents')) ok('source.js derives live tool events from session messages')
    else bad('source.js missing deriveToolEvents (live tool.start/tool.end)')
    if (ssrc.includes("bus.emit(envelope('tool.start'")) ok('source.js emits tool.start envelopes')
    else bad('source.js must emit tool.start on live tool calls')
    if (ssrc.includes("bus.emit(envelope('tool.end'") || ssrc.includes('deferredToolEnds.push(endEnv)')) {
      ok('source.js emits/defers tool.end envelopes')
    } else bad('source.js must emit tool.end on live tool results')
    if (ssrc.includes('baselinedSessions')) ok('source.js baselines session history (no event replay on load)')
    else bad('source.js must baseline the first poll per session')
    if (ssrc.includes('deriveToolEvents(s.profile, s._pid, s._messages, pass)')) {
      ok('source.js wires derivation into the messages poll')
    } else bad('source.js refreshMessages must call deriveToolEvents')
  }
  // the door must stay tool-less in the pilot (umbrella decision: no tool binding)
  {
    const f = `${PKG}/dashboard/web/assets/object-config.json`
    if (!existsSync(P(f))) bad(`missing ${f}`)
    else {
      try {
        const cfg = JSON.parse(readFileSync(P(f), 'utf8'))
        const door = cfg.objects && cfg.objects.door
        if (door && Array.isArray(door.tools) && door.tools.length === 0) ok('config door has no tool binding (pilot scope)')
        else bad('config door must have tools: [] in the pilot')
      } catch (e) { bad(`${f} unreadable: ${e.message}`) }
    }
  }
}

// 10) card F — objects bindings editor (design-bar "Objects" view)
{
  const f = `${PKG}/dashboard/web/index.html`
  if (!existsSync(P(f))) bad(`missing ${f}`)
  else {
    const src = readFileSync(P(f), 'utf8')
    if (src.includes('id="objects-btn"') && src.includes('id="objects-row"') && src.includes('id="objects-panel"')) {
      ok('index.html has the Objects editor panel scaffolding')
    } else bad('index.html missing objects-btn/objects-row/objects-panel')
    const iObj = src.indexOf('<script src="objects.js">')
    const iApp = src.indexOf('<script src="app.js">')
    if (iObj !== -1 && iApp !== -1 && iObj < iApp) ok('index.html loads objects.js before app.js')
    else bad('index.html must load objects.js before app.js')
  }
  const asrc = readFileSync(P(`${PKG}/dashboard/web/app.js`), 'utf8')
  const uisrc = readFileSync(P(`${PKG}/dashboard/web/ui.js`), 'utf8')
  for (const fn of ['renderObjectsPanel', 'validateObjectConfig', 'applyObjectsDraft', 'setObjectsView', 'observedToolOptions', 'copyObjectsJson']) {
    if (uisrc.includes(`function ${fn}`)) ok(`ui.js defines ${fn}`)
    else bad(`ui.js missing ${fn} (objects editor)`)
  }
  if (asrc.includes('function noteToolName')) ok('app.js defines noteToolName (event tool tracking)')
  else bad('app.js missing noteToolName (event tool tracking)')
  if (asrc.includes("t.tagName === 'SELECT'")) ok('app.js inTextField covers SELECT (editor inputs keep typing)')
  else bad('inTextField must treat SELECT as a text field')
  if (asrc.includes('noteToolName(d.tool)')) ok('app.js feeds tool.start names into the editor dropdown')
  else bad('tool.start must call noteToolName')
  if (uisrc.includes('configOverrideKey')) ok('ui.js reads the override key via the objects.js API')
  else bad('ui.js must use the configOverrideKey API (no duplicated key literal)')
  const osrc = readFileSync(P(`${PKG}/dashboard/web/objects.js`), 'utf8')
  if (osrc.includes('configOverrideKey: () => OVERRIDE_KEY')) ok('objects.js exposes configOverrideKey')
  else bad('objects.js must expose configOverrideKey')
  if (osrc.includes('rawConfig: () => rawConfig') && osrc.includes('reloadConfig,')) {
    ok('objects.js exposes rawConfig + reloadConfig for the editor')
  } else bad('objects.js must expose rawConfig and reloadConfig')
  if (osrc.includes('localStorage.getItem(OVERRIDE_KEY)')) ok('objects.js loadConfig prefers the editor override')
  else bad('loadConfig must check the localStorage override first')
}

// 11) crew selection — mapping schema, catalog sync, resolution wiring.
//    The roster/settings panel picker must be catalog-driven (no hardcoded
//    option list), assignments validated against the catalog at load, and
//    the whole chain fail-soft back to the built-in CREW_CAST defaults.
{
  const mapF = `${PKG}/dashboard/web/assets/crew-mapping.json`
  const catF = `${PKG}/dashboard/web/assets/crew/catalog.json`
  const crewDir = P('dashboard/web/assets/crew')
  // crew JSONs on disk (the catalog manifest itself is generated, not a crew)
  const fileNames = existsSync(crewDir)
    ? readdirSync(crewDir).filter((f) => f.endsWith('.json') && f !== 'catalog.json')
        .map((f) => f.replace(/\.json$/, ''))
    : []
  if (!existsSync(crewDir)) bad(`missing ${crewDir} directory`)
  // mapping file: schema { version: 1, assignments: { agentKey -> crewName } }
  if (!existsSync(mapF)) bad(`missing ${mapF}`)
  else {
    let cfg = null
    try { cfg = JSON.parse(readFileSync(mapF, 'utf8')); ok(`${mapF} parses as JSON`) }
    catch (e) { bad(`${mapF} invalid JSON: ${e.message}`) }
    if (cfg) {
      if (cfg.version === 1) ok(`${mapF} version is 1`)
      else bad(`${mapF} version must be 1 (got ${JSON.stringify(cfg.version)})`)
      if (cfg.assignments && typeof cfg.assignments === 'object' && !Array.isArray(cfg.assignments)) {
        ok(`${mapF} assignments is an object (${Object.keys(cfg.assignments).length} entr${Object.keys(cfg.assignments).length === 1 ? 'y' : 'ies'})`)
        for (const [key, name] of Object.entries(cfg.assignments)) {
          if (typeof name !== 'string' || !name) bad(`${mapF} assignments.${key} must be a non-empty string`)
          else if (!fileNames.includes(name)) bad(`${mapF} assignments.${key} = "${name}" — no assets/crew/${name}.json`)
          else ok(`${mapF} assignments.${key} -> ${name} exists in assets/crew/`)
        }
      } else bad(`${mapF} assignments missing or not an object`)
    }
  }
  // catalog manifest stays in sync with the crew directory (generated by
  // tools/update_crew_catalog.mjs — regenerate, never hand-edit)
  if (!existsSync(catF)) bad(`missing ${catF} (run: node tools/update_crew_catalog.mjs)`)
  else {
    let cat = null
    try { cat = JSON.parse(readFileSync(catF, 'utf8')); ok(`${catF} parses as JSON`) }
    catch (e) { bad(`${catF} invalid JSON: ${e.message}`) }
    if (cat && Array.isArray(cat.models)) {
      const names = cat.models.map((m) => (typeof m === 'string' ? m : m && m.name)).filter(Boolean)
      const missing = fileNames.filter((n) => !names.includes(n))
      const extra = names.filter((n) => !fileNames.includes(n))
      if (!missing.length && !extra.length) ok(`catalog in sync with assets/crew/ (${names.length} models)`)
      else bad(`catalog out of sync — missing: [${missing.join(', ')}] extra: [${extra.join(', ')}] (run: node tools/update_crew_catalog.mjs)`)
    } else bad(`${catF} models missing or not an array`)
  }
  // resolution wiring in app.js — one place (crewNameFor), fail-soft chain
  const appF = P('dashboard/web/app.js')
  if (existsSync(appF)) {
    const src = readFileSync(appF, 'utf8')
    const uisrc = readFileSync(P(`${PKG}/dashboard/web/ui.js`), 'utf8')
    for (const [needle, label] of [
      ['function agentKeyFor', 'agentKeyFor (single-source assignment key)'],
      ['function crewAssignmentFor', 'crewAssignmentFor (overlay-over-file lookup)'],
      ['function crewNameFor', 'crewNameFor (resolution order)'],
      ['function applyAgentCrew', 'applyAgentCrew (live model swap)'],
      ['function saveCrewUserAssignments', 'saveCrewUserAssignments (persistence write)'],
      ['CREW_LS_KEY', 'localStorage overlay constant'],
      ['CREW_MAP_URL', 'bundled crew-mapping.json fetch'],
      ['crewKnownNames', 'catalog-driven option list'],
    ]) {
      if (src.includes(needle)) ok(`app.js defines ${label}`)
      else bad(`app.js missing ${label}`)
    }
    // resolution order lives in crewNameFor: assignment -> role default -> index fallback
    const m = src.match(/function crewNameFor[\s\S]*?\n  \}/)
    if (m && /crewAssignmentFor/.test(m[0]) && /CREW_CAST\[roleKey/.test(m[0]) && /CREW_NAMES\[i % CREW_NAMES\.length\]/.test(m[0]))
      ok('crewNameFor resolves assignment → CREW_CAST[roleKey] → CREW_NAMES[i % len]')
    else bad('crewNameFor must resolve assignment → CREW_CAST[roleKey] → CREW_NAMES[i % len] in one place')
    // dropdown options come from the catalog scan, never a hardcoded list
    if (/crewSel\.replaceChildren/.test(uisrc) && /crewKnownNames\(\)/.test(uisrc) && /Default \(role/.test(uisrc))
      ok('roster/settings picker (ui.js) is catalog-driven with a leading "Default (role)" entry')
    else bad('roster/settings picker must build options from crewKnownNames() with a Default (role) entry')
    // assignments are validated against the catalog at load (unknown names fall through)
    if (/crewCatalogNames\.indexOf\(assigned\) >= 0/.test(src))
      ok('assigned names are validated against the catalog (unknown → role default)')
    else bad('crewNameFor must reject assigned names missing from the catalog')
    // persistence (card t_43e5be3f) — writes go through the channel identified
    // by the config-write investigation (t_882adbf8): bundled
    // crew-mapping.json seed + localStorage overlay (the Card F pattern; the
    // dashboard is static content with no disk-write channel). Writes are
    // debounced/coalesced and flushed on pagehide; reads of BOTH layers are
    // version-guarded and warn once per layer, never block startup.
    for (const [needle, label] of [
      ['function crewAssignmentsFrom', 'crewAssignmentsFrom (schema + version guard)'],
      ['function crewWarnLayer', 'crewWarnLayer (warn-once fail-soft logging)'],
      ['function queueCrewSave', 'queueCrewSave (debounced overlay write)'],
      ['function flushCrewSave', 'flushCrewSave (pagehide flush)'],
      ["window.addEventListener('pagehide', flushCrewSave)", 'pagehide flush listener'],
      ['CREW_SAVE_DEBOUNCE_MS', 'write debounce constant'],
    ]) {
      if (src.includes(needle)) ok(`app.js defines ${label}`)
      else bad(`app.js missing ${label}`)
    }
    if (/crewSel\.onchange[\s\S]{0,600}queueCrewSave\(\)/.test(uisrc))
      ok('dropdown change queues the debounced save (no per-change direct write)')
    else bad('crewSel.onchange must call queueCrewSave() (debounced write)')
    // the persisted document keeps the full {version:1, assignments} shape
    const mSave = src.match(/function saveCrewUserAssignments[\s\S]*?\n  \}/)
    if (mSave && /version: 1/.test(mSave[0]) && /assignments: crewUserAssignments/.test(mSave[0]))
      ok('saveCrewUserAssignments writes the full {version:1, assignments} map')
    else bad('saveCrewUserAssignments must write {version:1, assignments: crewUserAssignments}')
    // version-drift guard: only version 1 understood, on both read layers
    if (/doc\.version !== 1/.test(src) && /crewAssignmentsFrom\(doc, 'overlay'/.test(src) && /crewAssignmentsFrom\(obj, 'file'/.test(src))
      ok('both config layers are version-guarded (version !== 1 → ignored + warning)')
    else bad('crewAssignmentsFrom must guard version !== 1 and be used for BOTH the overlay and the file layer')
    // boot re-read: crew-mapping.json resolves before loadCrew applies models
    if (/function loadCrew\(\)[\s\S]{0,300}crewReady\.then/.test(src))
      ok('loadCrew gates on crewReady — persisted assignments apply before first crew paint')
    else bad('loadCrew must wait for crewReady before applying crew models')
    // shipped role defaults must resolve — CREW_CAST is the built-in fallback
    // layer of the resolution chain; a dangling entry would leave that role
    // with no default model (no assets/crew/<name>.json backing it).
    const mCast = src.match(/const CREW_CAST\s*=\s*\{([^}]*)\}/)
    if (!mCast) bad('app.js missing the CREW_CAST role-defaults map')
    else {
      const cast = [...mCast[1].matchAll(/(\w+)\s*:\s*'([^']+)'/g)]
      if (!cast.length) bad('CREW_CAST role-defaults map is empty')
      for (const [, role, name] of cast) {
        if (fileNames.includes(name)) ok(`CREW_CAST.${role} -> ${name} resolves in assets/crew/`)
        else bad(`CREW_CAST.${role} = "${name}" dangles — no assets/crew/${name}.json backing the role default`)
      }
    }
  } else bad(`missing ${appF}`)
  // the picker itself lives in the roster/settings panel markup
  const htmlF = P('dashboard/web/index.html')
  const html = existsSync(htmlF) ? readFileSync(htmlF, 'utf8') : ''
  if (/id="menu-crew"/.test(html)) ok('index.html carries the #menu-crew picker in the agent panel')
  else bad('index.html missing the #menu-crew picker (roster/settings panel)')
}

// 12) crew asset provenance guard — ONLY foundry-original crew JSONs may
//     ship (docs/CREW.md licensing constraint + CREDITS.md: the crew are
//     CC0-1.0 procedural works of the Voxel Foundry pipeline; third-party
//     crew GLBs — Wild Ember Goods / MariaIsMe packs — must NEVER enter this
//     public repo). Three layers: expected file set on disk, voxel-foundry
//     GLB provenance inside each file, and nothing third-party tracked by git.
{
  const EXPECTED_CREW = ['Atlas', 'Byte', 'Nova', 'Sentry', 'Quill']
  const crewDir = P('dashboard/web/assets/crew')
  const crewRel = 'dashboard/web/assets/crew/'
  const allowedFiles = new Set([...EXPECTED_CREW.map((n) => `${n}.json`), 'catalog.json'])
  // (a) on-disk contents: exactly the expected foundry originals + catalog
  if (!existsSync(crewDir)) bad(`missing ${crewDir} directory`)
  else {
    const onDisk = readdirSync(crewDir)
    const unexpected = onDisk.filter((f) => !allowedFiles.has(f))
    const missing = [...allowedFiles].filter((f) => !onDisk.includes(f))
    if (unexpected.length) bad(`unexpected files in assets/crew/ — only foundry originals are allowed: ${unexpected.join(', ')}`)
    if (missing.length) bad(`expected foundry-original crew files missing from assets/crew/: ${missing.join(', ')}`)
    if (!unexpected.length && !missing.length) ok(`assets/crew/ holds only the ${EXPECTED_CREW.length} foundry originals + catalog.json`)
    // (b) content provenance: crew files are GLB containers whose glTF asset
    //     declares generator "voxel-foundry" (CREDITS.md format note). A
    //     renamed third-party pack fails here even with a foundry filename.
    for (const name of EXPECTED_CREW) {
      const f = join(crewDir, `${name}.json`)
      if (!existsSync(f)) continue // already reported by (a)
      let gen = null
      try {
        const buf = readFileSync(f)
        const head = buf.subarray(0, Math.min(buf.length, 4096)).toString('latin1')
        if (head.startsWith('glTF')) {
          const m = head.match(/"generator"\s*:\s*"([^"]*)"/)
          gen = m ? m[1] : '(missing)'
        } else gen = '(not a GLB container)'
      } catch (e) { bad(`provenance: cannot read assets/crew/${name}.json: ${e.message}`) }
      if (gen === 'voxel-foundry') ok(`assets/crew/${name}.json is a voxel-foundry GLB container`)
      else if (gen !== null) bad(`assets/crew/${name}.json provenance violation — generator "${gen}", expected "voxel-foundry" (foundry originals only)`)
    }
  }
  // (c) git-tracked contents: no .glb crew assets, no third-party-named
  //     files, nothing unexpected under assets/crew/ — anywhere in the repo.
  let tracked = null
  try {
    tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
  } catch (e) {
    bad(`provenance guard: git ls-files failed — cannot verify tracked crew assets: ${(e.stderr || e.message).toString().trim()}`)
  }
  if (tracked) {
    const THIRD_PARTY = /wild[_\s-]?ember|maria[_\s-]?is[_\s-]?me/i
    const crewGlbs = tracked.filter((f) => /\.(glb|gltf|fbx|blend)$/i.test(f) && /crew/i.test(f))
    const thirdParty = tracked.filter((f) => THIRD_PARTY.test(f))
    const unexpectedCrewAssets = tracked
      .filter((f) => f.startsWith(crewRel))
      .map((f) => f.slice(crewRel.length))
      .filter((rel) => !allowedFiles.has(rel))
    if (crewGlbs.length) bad(`provenance: .glb crew assets tracked by git — only foundry originals are allowed: ${crewGlbs.join(', ')}`)
    if (thirdParty.length) bad(`provenance: third-party crew assets tracked by git (Wild Ember Goods / MariaIsMe): ${thirdParty.join(', ')}`)
    if (unexpectedCrewAssets.length) bad(`provenance: unexpected files tracked under assets/crew/: ${unexpectedCrewAssets.join(', ')}`)
    if (!crewGlbs.length && !thirdParty.length && !unexpectedCrewAssets.length) ok('git tracks no third-party crew assets (foundry originals only)')
  }
}

// 13) camera drag-unfollow (ticket t_d4dfeb5d): any user camera input cancels
//     agent follow so the orbit controls are free; selection paths keep arming
//     follow. Static wiring guards.
{
  const app = `${PKG}/dashboard/web/app.js`
  if (!existsSync(P(app))) bad(`missing ${app}`)
  else {
    const asrc = readFileSync(P(app), 'utf8')
    const camf = `${PKG}/dashboard/web/camera.js`
    const csrc = existsSync(P(camf)) ? readFileSync(P(camf), 'utf8') : ''
    const uisrc = readFileSync(P(`${PKG}/dashboard/web/ui.js`), 'utf8')
    // (a) the helper exists and actually frees the camera + syncs the toggle UI
    const defM = csrc.match(/function breakFollow\(\) \{([\s\S]*?)\n  \}/)
    if (!defM) bad('camera.js missing breakFollow() helper')
    else {
      const body = defM[1]
      if (/followAgent = null/.test(body) && /syncFollowToggle\(\)/.test(body)) ok('camera.js breakFollow clears followAgent and syncs the follow toggle')
      else bad('camera.js breakFollow must set followAgent = null and call syncFollowToggle()')
      if (/if \(!followAgent\) return/.test(body)) ok('camera.js breakFollow is a no-op when nothing is following')
      else bad('camera.js breakFollow should early-return when followAgent is null')
    }
    // (b) canvas drag: the first real pointer movement breaks follow BEFORE the
    //     pan/rotate delta is applied (otherwise the follow re-seat fights it)
    if (/if \(dx \|\| dy\) breakFollow\(\);/.test(csrc)) ok('camera.js pointermove breaks follow on any camera drag movement')
    else bad('camera.js pointermove must call breakFollow() when dx/dy are non-zero')
    const pmPos = csrc.indexOf("window.addEventListener('pointermove'")
    const bfPos = csrc.indexOf('if (dx || dy) breakFollow();')
    if (pmPos !== -1 && bfPos !== -1 && bfPos > pmPos) ok('camera.js drag break-follow lives in the non-design pointermove handler')
    else bad('camera.js drag break-follow must sit inside the pointermove listener')
    // (c) wheel + keyboard camera paths break follow too
    if (/function zoomAtPointer\(e\) \{[\s\S]{0,400}?breakFollow\(\);/.test(csrc)) ok('camera.js wheel zoom breaks follow')
    else bad('camera.js zoomAtPointer must call breakFollow()')
    for (const [fn, sig] of [['keyPan', /function keyPan\(dx, dy\) \{\s*breakFollow\(\);/],
                             ['keyRot', /function keyRot\(dir\) \{\s*breakFollow\(\);/],
                             ['zoomStep', /function zoomStep\(dir\) \{[\s\S]{0,80}?breakFollow\(\);/]]) {
      if (sig.test(csrc)) ok(`camera.js ${fn} breaks follow`)
      else bad(`camera.js ${fn} must call breakFollow() first`)
    }
    // (d) regression guards — selection paths must STILL arm follow, and the
    //     follow re-seat in the render loop must stay intact
    if (csrc.includes('if (follow) followAgent = agent;')) ok('camera.js focusAgent still arms follow on selection (drag fix must not break it)')
    else bad('camera.js focusAgent must keep arming followAgent when follow=true')
    if (/\} else if \(followAgent\) \{/.test(csrc)) ok('camera.js render loop still re-seats the camera on the followed agent')
    else bad('camera.js updateCameraAnim must keep its followAgent re-seat branch')
    if (/followToggle\.checked \? selectedAgent : null/.test(uisrc)) ok('ui.js follow toggle still arms/disarms follow directly')
    else bad('ui.js follow-toggle change handler must be intact')
  }
}

// 14) minimum separation (t_969857e7) — standing/roaming crew must never clip
//     together: goal exclusivity (cellClaimed / seatCellFor / spawn placement)
//     plus the per-frame hard separation pass wired into loop().
{
  const f = `${PKG}/dashboard/web/app.js`
  if (!existsSync(P(f))) bad(`missing ${f}`)
  else {
    const src = readFileSync(P(f), 'utf8')
    const psrc = existsSync(P('dashboard/web/pathfinding.js')) ? readFileSync(P('dashboard/web/pathfinding.js'), 'utf8') : ''
    for (const [needle, label] of [
      ['const MIN_SEP', 'MIN_SEP constant'],
      ['function cellClaimed', 'cellClaimed (cell hold/goal exclusivity)'],
      ['function nearestFreeUnclaimed', 'nearestFreeUnclaimed (spawn placement)'],
      ['function separateAgents', 'separateAgents (per-frame separation pass)'],
      ['function nudgeAgent', 'nudgeAgent (blocked-cell-safe nudge)'],
    ]) {
      if (psrc.includes(needle)) ok(`pathfinding.js defines ${label}`)
      else bad(`pathfinding.js missing ${label} (t_969857e7)`)
    }
    // the separation pass runs after ALL agent movement, every frame
    if (/(?:for \(let i = 0; i < agents\.length; i\+\+\) updateAgent\(agents\[i\], dt\)|agents\.forEach\(a => updateAgent\(a, dt\)\));\s*\n\s*separateAgents\(\)/.test(src))
      ok('loop() runs separateAgents() after updateAgent for every agent')
    else bad('loop() must call separateAgents() right after the updateAgent forEach')
    // goal exclusivity: seat/stand targets skip cells claimed by other agents
    const ssrc = existsSync(P('dashboard/web/seats.js')) ? readFileSync(P('dashboard/web/seats.js'), 'utf8') : ''
    const mSeat = ssrc.match(/function seatCellFor\([\s\S]*?\n  \}/)
    if (mSeat && /cellClaimed\(/.test(mSeat[0]))
      ok('seatCellFor skips cells claimed by other agents')
    else bad('seatCellFor must skip cells claimed by other agents (t_969857e7)')
    // spawn placement avoids stacking two agents on one cell
    const ags = existsSync(P('dashboard/web/agents.js')) ? readFileSync(P('dashboard/web/agents.js'), 'utf8') : ''
    if (/nearestFreeUnclaimed\(nominal\.cx, nominal\.cz\)/.test(ags))
      ok('spawnAgent places agents on nearest free UNCLAIMED cell')
    else bad('spawnAgent must use nearestFreeUnclaimed (no same-spot spawns)')
    // seated agents are anchored to their chair — never pushed by separation
    const mSep = psrc.match(/function separateAgents\([\s\S]*?\n  \}/)
    if (mSep && /state === 'seated'/.test(mSep[0]))
      ok('separateAgents exempts seated agents (chair-anchored)')
    else bad('separateAgents must exempt seated agents')
    // nudges never push an agent into furniture
    const mNudge = psrc.match(/function nudgeAgent\([\s\S]*?\n  \}/)
    if (mNudge && /isBlocked\(cx, cz\)/.test(mNudge[0]))
      ok('nudgeAgent refuses to push into a blocked cell')
    else bad('nudgeAgent must check isBlocked before moving an agent')
  }
}

// 15) seat anchoring (t_a2517b0d) — seat walk goals are cells ADJACENT to the
//     seat furniture, so arriving agents must snap to the exact seated pose
//     (seat surface, on the seat) instead of playing sit on the floor beside
//     it; the mesh y is lowered by the seated-hip height so the hip (not the
//     mesh origin) rests ON the seat surface. seatSnap agents are anchored:
//     never pushed by separation, and the snap is released whenever the agent
//     leaves the seat.
{
  const f = `${PKG}/dashboard/web/app.js`
  if (!existsSync(P(f))) bad(`missing ${f}`)
  else {
    const src = readFileSync(P(f), 'utf8')
    const ssrc = existsSync(P('dashboard/web/seats.js')) ? readFileSync(P('dashboard/web/seats.js'), 'utf8') : ''
    const psrc = existsSync(P('dashboard/web/pathfinding.js')) ? readFileSync(P('dashboard/web/pathfinding.js'), 'utf8') : ''
    const agsrc = existsSync(P('dashboard/web/agents.js')) ? readFileSync(P('dashboard/web/agents.js'), 'utf8') : ''
    const wsrc = existsSync(P('dashboard/web/world.js')) ? readFileSync(P('dashboard/web/world.js'), 'utf8') : ''
    // (a) seat pose resolver exists and derives the surface from catalog fit data
    const mPose = ssrc.match(/function seatPoseFor\([\s\S]*?\n  \}/)
    if (!mPose) bad('seats.js missing seatPoseFor() helper')
    else {
      if (/seatSurfaceFor\(/.test(mPose[0]) && /cellToWorld\(/.test(mPose[0]))
        ok('seats.js seatPoseFor resolves x/z via cellToWorld and y via seatSurfaceFor')
      else bad('seats.js seatPoseFor must combine seatSurfaceFor with cellToWorld')
      if (/role === 'desk'/.test(mPose[0]))
        ok('seats.js seatPoseFor skips pod-desk items (seatStand, no sit pose)')
      else bad('seats.js seatPoseFor must return null for pod-desk (role desk) items')
      if (/seatSurfaceFor\(item\) - SEATED_HIP/.test(mPose[0]) && /const SEATED_HIP = 0\.436/.test(ssrc))
        ok('seatPoseFor anchors the hip on the seat (y = seatSurfaceFor - SEATED_HIP)')
      else bad('seatPoseFor must return y = seatSurfaceFor(item) - SEATED_HIP (seated hip rests on the seat surface)')
    }
    const mSurf = ssrc.match(/function seatSurfaceFor\([\s\S]*?\n  \}/)
    if (!mSurf) bad('seats.js missing seatSurfaceFor() helper')
    else {
      if (/MODEL_BY_TYPE\[/.test(mSurf[0]) && /SEAT_SURFACE_LOCAL/.test(mSurf[0]))
        ok('seats.js seatSurfaceFor reads the catalog bridge (MODEL_BY_TYPE + measured seat table)')
      else bad('seats.js seatSurfaceFor must use MODEL_BY_TYPE / SEAT_SURFACE_LOCAL (no re-inlined catalog)')
    }
    // (b) arriveAtGoal seat branch snaps to the pose and flags seatSnap
    const mArr = agsrc.match(/function arriveAtGoal\([\s\S]*?\n  \}/)
    if (!mArr) bad('agents.js missing arriveAtGoal()')
    else {
      const body = mArr[0]
      if (/goal\.kind === 'seat'/.test(body) && /OL\.seats\.arriveSeat\(agent, goal\)/.test(body))
        ok('arriveAtGoal seat branch routes to OL.seats.arriveSeat')
      else bad('arriveAtGoal seat branch must call OL.seats.arriveSeat')
      if (/goal\.id === 'lobby'/.test(body) && /OL\.seats\.snapLoungeSofa\(agent\)/.test(body))
        ok('arriveAtGoal lounge rest routes to OL.seats.snapLoungeSofa')
      else bad('arriveAtGoal lobby rest must call OL.seats.snapLoungeSofa (goal.id lobby)')
    }
    const mArrSeat = ssrc.match(/function arriveSeat\([\s\S]*?\n  \}/)
    if (!mArrSeat) bad('seats.js missing arriveSeat()')
    else {
      if (/seatPoseFor\(item, agent\)/.test(mArrSeat[0]) && /agent\.seatSnap = true/.test(mArrSeat[0]))
        ok('seats.js arriveSeat snaps the mesh to seatPoseFor and flags seatSnap')
      else bad('seats.js arriveSeat must call seatPoseFor and set seatSnap')
      if (/agent\.seatStand = true/.test(mArrSeat[0]))
        ok('seats.js arriveSeat keeps pod-desk seatStand agents standing (no sit pose)')
      else bad('seats.js arriveSeat must flag seatStand for pod-desk seats')
    }
    const mSofa = ssrc.match(/function snapLoungeSofa\([\s\S]*?\n  \}/)
    if (mSofa && /seatPoseFor\(sofaItem, agent\)/.test(mSofa[0]))
      ok('seats.js snapLoungeSofa snaps to the lobby sofa seat')
    else bad('snapLoungeSofa must snap via seatPoseFor (goal.id lobby)')
    // (c) lobby interactables carry itemId so the sofa furniture is locatable
    const lobbyItemId = wsrc.match(/id: 'lobby', label: 'lobby sofa', cells, itemId: it\.id/g)
    if (lobbyItemId && lobbyItemId.length >= 2)
      ok('lobby interactables carry itemId (catalog couch + procedural sofa)')
    else bad("both 'lobby' interactable pushes must carry itemId: it.id")
    // (d) separation never pushes snapped/seated agents
    const mSep = psrc.match(/function separateAgents\([\s\S]*?\n  \}/)
    if (mSep && /a\.seatSnap \|\| b\.seatSnap/.test(mSep[0]) && /state === 'seated'/.test(mSep[0]))
      ok('separateAgents exempts seatSnap agents alongside seated')
    else bad('separateAgents must skip seatSnap agents (not only state seated)')
    // (e) leaving the seat releases the snap: startWalk, goToSeat, updateAgent
    const mWalk = agsrc.match(/function startWalk\([\s\S]*?\n  \}/)
    if (mWalk && /releaseSeatSnap\(agent\)/.test(mWalk[0]))
      ok('startWalk releases the seat snap')
    else bad('startWalk must call releaseSeatSnap (task calls pull agents off seats)')
    const mGo = ssrc.match(/function goToSeat\([\s\S]*?\n  \}/)
    if (mGo && /releaseSeatSnap\(agent\)/.test(mGo[0]))
      ok('seats.js goToSeat releases the seat snap (re-seat from another chair)')
    else bad('seats.js goToSeat must call releaseSeatSnap before re-routing')
    if (/OL\.seats\.standUpOnSeatLoss\(agent\)/.test(agsrc))
      ok("updateAgent's seated branch releases the snap via OL.seats.standUpOnSeatLoss")
    else bad("updateAgent's seated branch must call OL.seats.standUpOnSeatLoss on seat loss")
    const mLoss = ssrc.match(/function standUpOnSeatLoss\([\s\S]*?\n  \}/)
    if (mLoss && /releaseSeatSnap\(agent\)/.test(mLoss[0]) && /cellToWorld\(agent\.cx, agent\.cz\)/.test(mLoss[0]))
      ok('standUpOnSeatLoss releases the snap and re-grounds the mesh')
    else bad('standUpOnSeatLoss must releaseSeatSnap and re-ground the mesh on the agent cell')
    if (/agent\.seatSnap && !\(agent\.state === 'seated'/.test(agsrc))
      ok('updateAgent invariant releases seatSnap outside seated / lobby-rest states')
    else bad('updateAgent must release seatSnap whenever the agent is no longer seated/resting')
    // (f) crew animation: seatStand agents stay idle, seated agents sit
    const mCrew = agsrc.match(/function crewActionFor\([\s\S]*?\n  \}/)
    if (mCrew && /agent\.seatStand\) return 'idle'/.test(mCrew[0]))
      ok('crewActionFor keeps pod-desk seatStand agents idle')
    else bad("crewActionFor must return 'idle' for seatStand agents")
  }
}

// 16) retro chrome module (t_0cd62049) — chrome.js (OL.chrome) owns the SFX /
//     CRT / boot-splash / toast chrome plus the display prefs; index.html loads
//     it before app.js; app.js keeps only the bridge + renderer wiring, with
//     zero inline chrome left behind.
{
  const f = `${PKG}/dashboard/web/chrome.js`
  if (!existsSync(P(f))) bad(`missing ${f}`)
  else {
    try { execFileSync('node', ['--check', P(f)], { stdio: 'pipe' }); ok(`node --check ${f}`) }
    catch (e) { bad(`node --check ${f}: ${(e.stderr || e.message).toString().trim()}`) }
    const src = readFileSync(P(f), 'utf8')
    if (/window\.OL = window\.OL \|\| \{\};/.test(src) && /OL\.chrome = \(function \(\)/.test(src))
      ok('chrome.js is an OL.chrome IIFE on the OL namespace')
    else bad('chrome.js must attach OL.chrome as an IIFE (T1.2 module pattern)')
    for (const [needle, label] of [
      ['const SFX_DEFS', 'chiptune SFX defs'],
      ['function sfxEnsure', 'sfxEnsure (lazy AudioContext arm)'],
      ['function sfx(', 'sfx()'],
      ['window.__sfxState', '__sfxState autoplay guard'],
      ['function applyCrt', 'CRT overlay apply'],
      ['function applyPixelButton', 'pixel button'],
      ['function applySoundButton', 'sound button'],
      ['function initBoot', 'boot splash'],
      ['function toast(', 'toast banners'],
      ['const PREFS_KEY =', 'prefs storage key'],
      ['const BOOT_KEY =', 'boot dismissal key'],
      ['function setPixelScaleApplier', 'pixel-scale applier hook (renderer wiring)'],
      ['function setPref', 'setPref (debug-bridge delegate)'],
    ]) {
      if (src.includes(needle)) ok(`chrome.js defines ${label}`)
      else bad(`chrome.js missing ${label}`)
    }
  }
  const ih = `${PKG}/dashboard/web/index.html`
  const html = existsSync(P(ih)) ? readFileSync(P(ih), 'utf8') : ''
  const iChr = html.indexOf('src="chrome.js"')
  const iApp = html.indexOf('src="app.js"')
  if (iChr > -1 && iApp > -1 && iChr < iApp) ok('index.html loads chrome.js before app.js')
  else bad('index.html must load chrome.js (OL.chrome) before app.js')
  const af = `${PKG}/dashboard/web/app.js`
  if (existsSync(P(af))) {
    const asrc = readFileSync(P(af), 'utf8')
    for (const [needle, label] of [
      ['const SFX_DEFS', 'SFX defs'],
      ['function sfxEnsure', 'sfxEnsure'],
      ['function applyCrt', 'applyCrt'],
      ['function applyPixelButton', 'applyPixelButton'],
      ['function applySoundButton', 'applySoundButton'],
      ['function initBoot', 'initBoot'],
      ['function toast(', 'toast()'],
      ['const PREFS_KEY', 'PREFS_KEY'],
      ['const BOOT_KEY', 'BOOT_KEY'],
      ['const DEFAULT_PREFS', 'DEFAULT_PREFS'],
    ]) {
      if (!asrc.includes(needle)) ok(`app.js no longer inlines ${label}`)
      else bad(`app.js must not inline ${label} (moved to chrome.js)`)
    }
    if (/const CHROME = OL\.chrome;/.test(asrc) && /const sfx = CHROME\.sfx;/.test(asrc) && /const toast = CHROME\.toast;/.test(asrc))
      ok('app.js bridges OL.chrome (CHROME/sfx/toast)')
    else bad('app.js must bridge OL.chrome for sfx/toast')
    if (/OL\.chrome\.setPixelScaleApplier\(applyPixelScale\)/.test(asrc))
      ok('app.js registers applyPixelScale with OL.chrome')
    else bad('app.js must register applyPixelScale via OL.chrome.setPixelScaleApplier')
    if (/setPref: \(k, v\) => CHROME\.setPref\(k, v\)/.test(asrc))
      ok('debug bridge setPref delegates to OL.chrome.setPref')
    else bad('debug bridge setPref must delegate to CHROME.setPref')
  }
}

// 17) pathfinding module (t_cc69a7a6) — pathfinding.js (OL.pathfinding) owns the
//     A* grid pathfinding, the blocked-cell set and the minimum-separation pass;
//     index.html loads it before app.js; app.js keeps only the wiring (init +
//     setAgents + bridges), with zero inline pathfinding left behind.
{
  const pf = `${PKG}/dashboard/web/pathfinding.js`
  if (!existsSync(P(pf))) bad(`missing ${pf}`)
  else {
    try { execFileSync('node', ['--check', P(pf)], { stdio: 'pipe' }); ok(`node --check ${pf}`) }
    catch (e) { bad(`node --check ${pf}: ${(e.stderr || e.message).toString().trim()}`) }
    const psrc = readFileSync(P(pf), 'utf8')
    if (/window\.OL = window\.OL \|\| \{\};/.test(psrc) && /OL\.pathfinding = \(function \(\)/.test(psrc))
      ok('pathfinding.js is an OL.pathfinding IIFE on the OL namespace')
    else bad('pathfinding.js must attach OL.pathfinding as an IIFE (T1.1 module pattern)')
    for (const [needle, label] of [
      ['function init', 'init (grid + type dependency injection)'],
      ['function setAgents', 'setAgents (roster binding)'],
      ['const blocked = new Set()', 'blocked-cell set'],
      ['let navVersion', 'navVersion (blocked-set change counter)'],
      ['function podOpenDir', 'podOpenDir (cubicle entrance rule)'],
      ['function recomputeBlocked', 'recomputeBlocked (blocked-set rebuild)'],
      ['function isBlocked', 'isBlocked'],
      ['const A_DIRS', 'A_DIRS (8-neighbour dirs)'],
      ['function findPath', 'findPath (A*)'],
      ['function fallbackPath', 'fallbackPath (nearest-reachable BFS)'],
      ['function pathFor', 'pathFor (exact-or-fallback)'],
      ['function nearestFree', 'nearestFree'],
      ['const MIN_SEP', 'MIN_SEP constant'],
      ['function cellClaimed', 'cellClaimed (cell hold/goal exclusivity)'],
      ['function nearestFreeUnclaimed', 'nearestFreeUnclaimed (spawn placement)'],
      ['const SEP_PASSES', 'SEP_PASSES'],
      ['function separateAgents', 'separateAgents (per-frame separation pass)'],
      ['function nudgeAgent', 'nudgeAgent (blocked-cell-safe nudge)'],
      ['function adjacentCells', 'adjacentCells'],
      ['function targetCells', 'targetCells'],
      ['function adjacentCellsToTarget', 'adjacentCellsToTarget'],
      ['function findPathToTarget', 'findPathToTarget'],
    ]) {
      if (psrc.includes(needle)) ok(`pathfinding.js defines ${label}`)
      else bad(`pathfinding.js missing ${label}`)
    }
    if (/get navVersion\(\)/.test(psrc)) ok('pathfinding.js exposes navVersion as a getter')
    else bad('pathfinding.js must expose navVersion (getter) for app.js stale-path checks')
  }
  const ih = `${PKG}/dashboard/web/index.html`
  const html = existsSync(P(ih)) ? readFileSync(P(ih), 'utf8') : ''
  const iPf = html.indexOf('src="pathfinding.js"')
  const iApp = html.indexOf('src="app.js"')
  if (iPf > -1 && iApp > -1 && iPf < iApp) ok('index.html loads pathfinding.js before app.js')
  else bad('index.html must load pathfinding.js (OL.pathfinding) before app.js')
  const af = `${PKG}/dashboard/web/app.js`
  if (existsSync(P(af))) {
    const asrc = readFileSync(P(af), 'utf8')
    for (const [needle, label] of [
      ['function findPath(', 'findPath'],
      ['function fallbackPath(', 'fallbackPath'],
      ['function pathFor(', 'pathFor'],
      ['function nearestFree(', 'nearestFree'],
      ['function nearestFreeUnclaimed(', 'nearestFreeUnclaimed'],
      ['function cellClaimed(', 'cellClaimed'],
      ['function separateAgents(', 'separateAgents'],
      ['function nudgeAgent(', 'nudgeAgent'],
      ['function adjacentCells(', 'adjacentCells'],
      ['function targetCells(', 'targetCells'],
      ['function adjacentCellsToTarget(', 'adjacentCellsToTarget'],
      ['function findPathToTarget(', 'findPathToTarget'],
      ['function isBlocked(', 'isBlocked'],
      ['function recomputeBlocked(', 'recomputeBlocked'],
      ['function podOpenDir(', 'podOpenDir'],
      ['const MIN_SEP', 'MIN_SEP'],
      ['const SEP_PASSES', 'SEP_PASSES'],
      ['const blocked = new Set()', 'blocked-cell set'],
      ['let navVersion', 'navVersion'],
      ['const A_DIRS', 'A_DIRS'],
      ['const SQRT2', 'SQRT2'],
      ['const pkey', 'pkey'],
    ]) {
      if (!asrc.includes(needle)) ok(`app.js no longer inlines ${label}`)
      else bad(`app.js must not inline ${label} (moved to pathfinding.js, t_cc69a7a6)`)
    }
    if (/OL\.pathfinding\.init\(\{ gridW: GRID_W, gridH: GRID_H, typeBlocks, itemDims \}\)/.test(asrc))
      ok('app.js injects grid + type deps into OL.pathfinding')
    else bad('app.js must call OL.pathfinding.init({ gridW, gridH, typeBlocks, itemDims })')
    if (/OL\.pathfinding\.setAgents\(agents\)/.test(asrc))
      ok('app.js binds the roster via OL.pathfinding.setAgents')
    else bad('app.js must bind agents via OL.pathfinding.setAgents')
    for (const [needle, label] of [
      ['const isBlocked = OL.pathfinding.isBlocked', 'isBlocked bridge'],
      ['const recomputeBlocked = OL.pathfinding.recomputeBlocked', 'recomputeBlocked bridge'],
      ['const findPath = OL.pathfinding.findPath', 'findPath bridge'],
      ['const pathFor = OL.pathfinding.pathFor', 'pathFor bridge'],
      ['const nearestFree = OL.pathfinding.nearestFree', 'nearestFree bridge'],
      ['const nearestFreeUnclaimed = OL.pathfinding.nearestFreeUnclaimed', 'nearestFreeUnclaimed bridge'],
      ['const cellClaimed = OL.pathfinding.cellClaimed', 'cellClaimed bridge'],
      ['const separateAgents = OL.pathfinding.separateAgents', 'separateAgents bridge'],
      ['const adjacentCells = OL.pathfinding.adjacentCells', 'adjacentCells bridge'],
      ['const findPathToTarget = OL.pathfinding.findPathToTarget', 'findPathToTarget bridge'],
    ]) {
      if (asrc.includes(needle)) ok(`app.js bridges ${label}`)
      else bad(`app.js must bridge ${label}`)
    }
    if (/getBlocked: OL\.pathfinding\.getBlocked/.test(asrc) && /navVersion: \(\) => OL\.pathfinding\.navVersion/.test(asrc))
      ok('debug bridge getBlocked/navVersion delegate to OL.pathfinding')
    else bad('debug bridge must delegate getBlocked/navVersion to OL.pathfinding')
  }
}

// 18) camera module (t_7c5ab3fd) — camera.js (OL.camera) owns the orbit camera,
//     framing (fitRadius/applyFraming), damped controls, follow mode and
//     breakFollow; index.html loads it before app.js; app.js keeps only the
//     wiring (init dep injection + bridges + tick), zero inline camera left.
{
  const cam = `${PKG}/dashboard/web/camera.js`
  if (!existsSync(P(cam))) bad(`missing ${cam}`)
  else {
    try { execFileSync('node', ['--check', P(cam)], { stdio: 'pipe' }); ok(`node --check ${cam}`) }
    catch (e) { bad(`node --check ${cam}: ${(e.stderr || e.message).toString().trim()}`) }
    const csrc = readFileSync(P(cam), 'utf8')
    if (/window\.OL = window\.OL \|\| \{\};/.test(csrc) && /OL\.camera = \(function \(\)/.test(csrc))
      ok('camera.js is an OL.camera IIFE on the OL namespace')
    else bad('camera.js must attach OL.camera as an IIFE (T1.1 module pattern)')
    for (const [needle, label] of [
      ['function init', 'init (renderer + grid + design/toggle dependency injection)'],
      ['const camera = new THREE.PerspectiveCamera', 'camera construction'],
      ['const orbit = {', 'orbit state'],
      ['function updateCamera', 'updateCamera (orbit -> camera position)'],
      ['function fitRadius', 'fitRadius (framing solve)'],
      ['function applyFraming', 'applyFraming'],
      ['const CAM_PRESETS', 'CAM_PRESETS (camera presets)'],
      ['function shortestAngle', 'shortestAngle'],
      ['function cloneOrbit', 'cloneOrbit'],
      ['function tweenTo', 'tweenTo (preset tween)'],
      ['function setCameraPreset', 'setCameraPreset'],
      ['function focusObject', 'focusObject'],
      ['function focusAgent', 'focusAgent (arms follow on selection)'],
      ['function breakFollow', 'breakFollow (input-interrupt)'],
      ['function updateCameraAnim', 'updateCameraAnim (tween + follow re-seat)'],
      ['function applyDamping', 'applyDamping'],
      ['function clampTarget', 'clampTarget (pan bounds)'],
      ['function pointUnderCursor', 'pointUnderCursor'],
      ['function zoomAtPointer', 'zoomAtPointer (wheel zoom-to-cursor)'],
      ['function zoomStep', 'zoomStep'],
      ['function keyPan', 'keyPan'],
      ['function keyRot', 'keyRot'],
      ['function tick', 'tick (per-frame camera update)'],
      ['function setCamera', 'setCamera (QA pose snap)'],
      ['function camState', 'camState (debug tween state)'],
    ]) {
      if (csrc.includes(needle)) ok(`camera.js defines ${label}`)
      else bad(`camera.js missing ${label}`)
    }
    if (/get follow\(\)/.test(csrc) && /get camFocused\(\)/.test(csrc) && /set camFocused\(/.test(csrc)
        && /get currentPreset\(\)/.test(csrc) && /get prevPreset\(\)/.test(csrc) && /setFollow: function/.test(csrc))
      ok('camera.js exposes follow/camFocused/currentPreset/prevPreset/setFollow accessors for app.js')
    else bad('camera.js must expose follow/camFocused/currentPreset/prevPreset/setFollow accessors')
    if (/isDesignMode = deps\.isDesignMode/.test(csrc) && /syncFollowToggle = deps\.syncFollowToggle/.test(csrc)
        && /halfW = deps\.gridW \/ 2/.test(csrc) && /onDesignPointerDown = deps\.onDesignPointerDown/.test(csrc))
      ok('camera.js init wires renderer/grid/design/toggle deps')
    else bad('camera.js init must wire isDesignMode/syncFollowToggle/gridW/design-pointer deps')
    if (/renderer\.domElement\.addEventListener\('pointerdown'/.test(csrc)
        && /window\.addEventListener\('pointermove'/.test(csrc)
        && /renderer\.domElement\.addEventListener\('wheel'/.test(csrc))
      ok('camera.js registers pointerdown/pointermove/wheel listeners inside init')
    else bad('camera.js must register its pointer/wheel listeners (moved from app.js)')
  }
  const ih = `${PKG}/dashboard/web/index.html`
  const html = existsSync(P(ih)) ? readFileSync(P(ih), 'utf8') : ''
  const iCam = html.indexOf('src="camera.js"')
  const iApp = html.indexOf('src="app.js"')
  if (iCam > -1 && iApp > -1 && iCam < iApp) ok('index.html loads camera.js before app.js')
  else bad('index.html must load camera.js (OL.camera) before app.js')
  const af = `${PKG}/dashboard/web/app.js`
  if (existsSync(P(af))) {
    const asrc = readFileSync(P(af), 'utf8')
    const agsrc = existsSync(P('dashboard/web/agents.js')) ? readFileSync(P('dashboard/web/agents.js'), 'utf8') : ''
    const uisrc = existsSync(P('dashboard/web/ui.js')) ? readFileSync(P('dashboard/web/ui.js'), 'utf8') : ''
    for (const [needle, label] of [
      ['function breakFollow(', 'breakFollow'],
      ['function updateCameraAnim(', 'updateCameraAnim'],
      ['function applyDamping(', 'applyDamping'],
      ['function fitRadius(', 'fitRadius'],
      ['function applyFraming(', 'applyFraming'],
      ['function tweenTo(', 'tweenTo'],
      ['function zoomAtPointer(', 'zoomAtPointer'],
      ['function zoomStep(', 'zoomStep'],
      ['function keyPan(', 'keyPan'],
      ['function keyRot(', 'keyRot'],
      ['function focusAgent(', 'focusAgent'],
      ['function focusObject(', 'focusObject'],
      ['function setCameraPreset(', 'setCameraPreset'],
      ['function updateCamera(', 'updateCamera'],
      ['const CAM_PRESETS', 'CAM_PRESETS'],
      ['const damp =', 'damping state'],
      ['let followAgent', 'follow state'],
      ['let camAnim', 'tween state'],
      ['let camFocused', 'focus state'],
    ]) {
      if (!asrc.includes(needle)) ok(`app.js no longer inlines ${label}`)
      else bad(`app.js must not inline ${label} (moved to camera.js, t_7c5ab3fd)`)
    }
    if (/OL\.camera\.init\(\{/.test(asrc) && /renderer, raycaster, pointer,/.test(asrc)
        && /gridW: GRID_W, gridH: GRID_H,/.test(asrc) && /isDesignMode: \(\) => designMode,/.test(asrc)
        && /syncFollowToggle: syncFollowToggle,/.test(asrc))
      ok('app.js injects renderer + raycast + grid + design/toggle deps into OL.camera')
    else bad('app.js must call OL.camera.init({ renderer, raycaster, pointer, gridW, gridH, isDesignMode, syncFollowToggle, ... })')
    for (const [needle, label] of [
      ['const camera = OL.camera.camera', 'camera'],
      ['const orbit = OL.camera.orbit', 'orbit'],
      ['const updateCamera = OL.camera.updateCamera', 'updateCamera'],
      ['const applyFraming = OL.camera.applyFraming', 'applyFraming'],
      ['const setCameraPreset = OL.camera.setCameraPreset', 'setCameraPreset'],
      ['const focusObject = OL.camera.focusObject', 'focusObject'],
      ['const focusAgent = OL.camera.focusAgent', 'focusAgent'],
      ['const zoomStep = OL.camera.zoomStep', 'zoomStep'],
      ['const keyPan = OL.camera.keyPan', 'keyPan'],
      ['const keyRot = OL.camera.keyRot', 'keyRot'],
    ]) {
      if (asrc.includes(needle)) ok(`app.js bridges ${label}`)
      else bad(`app.js must bridge ${label}`)
    }
    if (/OL\.camera\.tick\(dt\)/.test(asrc)) ok('main loop ticks camera anim + damping via OL.camera.tick(dt)')
    else bad('main loop must call OL.camera.tick(dt) (updateCameraAnim + applyDamping moved out)')
    if (/if \(OL\.camera\.follow === a\) OL\.camera\.setFollow\(null\)/.test(agsrc)
        && /if \(selectedAgent\) OL\.camera\.setFollow\(followToggle\.checked \? selectedAgent : null\)/.test(uisrc)
        && /followToggle\.checked = !!OL\.camera\.follow/.test(uisrc))
      ok('follow arming/disarming + toggle sync route through OL.camera accessors')
    else bad('despawnAgent (agents.js) / follow-toggle / syncFollowToggle must route through OL.camera follow/setFollow')
    if (/OL\.camera\.follow !== null/.test(uisrc)
        && /OL\.camera\.camFocused \? OL\.camera\.prevPreset : OL\.camera\.currentPreset/.test(uisrc)
        && /OL\.camera\.camFocused = false/.test(uisrc))
      ok('handleEscape reads/writes camera focus + preset state via OL.camera accessors')
    else bad('handleEscape must use OL.camera follow/camFocused/currentPreset/prevPreset accessors')
    if (/camState: OL\.camera\.camState/.test(asrc) && /setCamera: OL\.camera\.setCamera,/.test(asrc)
        && /OL\.camera\.follow \? OL\.camera\.follow\.def\.name : null/.test(asrc))
      ok('debug/QA bridges camState/setCamera/followName delegate to OL.camera')
    else bad('debug bridge camState/setCamera + followName must delegate to OL.camera')
  }
}

// 19) seats + bubbles modules (t_4dc00318) — seats.js (OL.seats) owns the seat
//     store / assignment / markers / sit-anchor logic and bubbles.js (OL.bubbles)
//     owns the agent-anchored chat/thinking bubble billboards + declutter;
//     index.html loads both before app.js; app.js keeps only the wiring (init
//     dep injection + bridges + boot), with zero inline seat/bubble code left.
// 20) agents module (t_6c25ea5a) — agents.js (OL.agents) owns the agent
//     lifecycle / movement / poses / role palette / name labels; index.html
//     loads it after seats+bubbles and before app.js; app.js keeps only the
//     wiring (init dep injection + bridges + loop tick), zero inline agent
//     logic left. roster extracted to roster.js in T1.6b (section 21).
{
  const sf = `${PKG}/dashboard/web/seats.js`
  const bf = `${PKG}/dashboard/web/bubbles.js`
  for (const f of [sf, bf]) {
    if (!existsSync(P(f))) { bad(`missing ${f}`); continue }
    try { execFileSync('node', ['--check', P(f)], { stdio: 'pipe' }); ok(`node --check ${f}`) }
    catch (e) { bad(`node --check ${f}: ${(e.stderr || e.message).toString().trim()}`) }
  }
  if (existsSync(P(sf))) {
    const ssrc = readFileSync(P(sf), 'utf8')
    if (/window\.OL = window\.OL \|\| \{\};/.test(ssrc) && /OL\.seats = \(function \(\)/.test(ssrc))
      ok('seats.js is an OL.seats IIFE on the OL namespace')
    else bad('seats.js must attach OL.seats as an IIFE (T1.1 module pattern)')
    for (const [needle, label] of [
      ['function init', 'init (grid + catalog + app dependency injection)'],
      ['function boot', 'boot (store load + marker sync + re-seat kick)'],
      ['const SEATS_KEY', 'seats storage key'],
      ['function loadSeats', 'loadSeats (version-guarded read)'],
      ['function saveSeats', 'saveSeats (persist)'],
      ['function setSeats', 'setSeats (snapshot restore)'],
      ['function seatKeyOf', 'seatKeyOf (role palette key)'],
      ['function seatItemForAgent', 'seatItemForAgent (assigned item lookup)'],
      ['function isSeatableItem', 'isSeatableItem (catalog sit check)'],
      ['const SEAT_SURFACE_LOCAL', 'measured seat surface table'],
      ['const SEATED_HIP', 'seated hip height'],
      ['function seatSurfaceFor', 'seatSurfaceFor'],
      ['function seatPoseFor', 'seatPoseFor (exact seated pose)'],
      ['function releaseSeatSnap', 'releaseSeatSnap (snap release)'],
      ['function seatCellFor', 'seatCellFor (adjacent-cell goal)'],
      ['function seatGoalFor', 'seatGoalFor (idle seat goal)'],
      ['function goToSeat', 'goToSeat (re-seat routing)'],
      ['function arriveSeat', 'arriveSeat (sit snap on arrival)'],
      ['function snapLoungeSofa', 'snapLoungeSofa (lobby sofa pose)'],
      ['function standUpOnSeatLoss', 'standUpOnSeatLoss (seat-loss release)'],
      ['function assignSeat', 'assignSeat (inspector assignment)'],
      ['function releaseSeat', 'releaseSeat (inspector release)'],
      ['function pruneSeats', 'pruneSeats (design-reset cleanup)'],
      ['function dropSeatFor', 'dropSeatFor (deleted-item cleanup)'],
      ['function makeSeatMarker', 'makeSeatMarker (seat disc)'],
      ['function syncSeatMarkers', 'syncSeatMarkers (marker lifecycle)'],
      ['function updateSeatMarkers', 'updateSeatMarkers (per-frame marker sync)'],
      ['const SEAT_WALK_MUL', 'SEAT_WALK_MUL (seat walk speed)'],
    ]) {
      if (ssrc.includes(needle)) ok(`seats.js defines ${label}`)
      else bad(`seats.js missing ${label}`)
    }
  }
  if (existsSync(P(bf))) {
    const bsrc = readFileSync(P(bf), 'utf8')
    if (/window\.OL = window\.OL \|\| \{\};/.test(bsrc) && /OL\.bubbles = \(function \(\)/.test(bsrc))
      ok('bubbles.js is an OL.bubbles IIFE on the OL namespace')
    else bad('bubbles.js must attach OL.bubbles as an IIFE (T1.1 module pattern)')
    for (const [needle, label] of [
      ['function init', 'init (camera + roster + label dependency injection)'],
      ['labelEntry = deps.labelEntry', 'labelEntry (shared 3D label anchor dep)'],
      ['const BUBBLE_LIMIT', 'per-agent bubble cap'],
      ['function clampBubbleText', 'clampBubbleText (truncation)'],
      ['function makeBubble', 'makeBubble (DOM bubble pool)'],
      ['function setBubble', 'setBubble (queue + DOM update)'],
      ['function tickBubbles', 'tickBubbles (timer fade)'],
      ['function removeAgentBubbles', 'removeAgentBubbles (despawn cleanup)'],
      ['function projForLayout', 'projForLayout (screen projection)'],
      ['function occludedByWall', 'occludedByWall (wall raycast)'],
      ['function injectBubbleCSS', 'injectBubbleCSS (bubble stylesheet)'],
      ['const updateBubbles =', 'updateBubbles (per-frame billboards + declutter)'],
    ]) {
      if (bsrc.includes(needle)) ok(`bubbles.js defines ${label}`)
      else bad(`bubbles.js missing ${label}`)
    }
  }
  const ih = `${PKG}/dashboard/web/index.html`
  const html = existsSync(P(ih)) ? readFileSync(P(ih), 'utf8') : ''
  const iApp = html.indexOf('src="app.js"')
  const iSeats = html.indexOf('src="seats.js"')
  const iBub = html.indexOf('src="bubbles.js"')
  if (iSeats > -1 && iApp > -1 && iSeats < iApp) ok('index.html loads seats.js before app.js')
  else bad('index.html must load seats.js (OL.seats) before app.js')
  if (iBub > -1 && iApp > -1 && iBub < iApp) ok('index.html loads bubbles.js before app.js')
  else bad('index.html must load bubbles.js (OL.bubbles) before app.js')
  const af = `${PKG}/dashboard/web/app.js`
  if (existsSync(P(af))) {
    const asrc = readFileSync(P(af), 'utf8')
    for (const [needle, label] of [
      ['function seatCellFor(', 'seatCellFor'],
      ['function seatGoalFor(', 'seatGoalFor'],
      ['function goToSeat(', 'goToSeat'],
      ['function seatPoseFor(', 'seatPoseFor'],
      ['function seatSurfaceFor(', 'seatSurfaceFor'],
      ['function releaseSeatSnap(', 'releaseSeatSnap'],
      ['function assignSeat(', 'assignSeat'],
      ['function releaseSeat(', 'releaseSeat'],
      ['function loadSeats(', 'loadSeats'],
      ['function saveSeats(', 'saveSeats'],
      ['function seatItemForAgent(', 'seatItemForAgent'],
      ['function seatKeyOf(', 'seatKeyOf'],
      ['function isSeatableItem(', 'isSeatableItem'],
      ['function makeBubble(', 'makeBubble'],
      ['function clampBubbleText(', 'clampBubbleText'],
      ['function setBubble(', 'setBubble'],
      ['function updateBubbles(', 'updateBubbles'],
      ['function updateSeatMarkers(', 'updateSeatMarkers'],
      ['const seatMarkerGroups', 'seat marker map'],
      ['const SEAT_SURFACE_LOCAL', 'SEAT_SURFACE_LOCAL'],
      ['const SEATED_HIP', 'SEATED_HIP'],
      ['const SEATS_KEY', 'SEATS_KEY'],
      ['const BUBBLE_LIMIT', 'BUBBLE_LIMIT'],
      ['const RAIL_W', 'RAIL_W'],
      ['function occludedByWall(', 'occludedByWall'],
      ['function projForLayout(', 'projForLayout'],
      ['function injectBubbleCSS', 'injectBubbleCSS'],
    ]) {
      if (!asrc.includes(needle)) ok(`app.js no longer inlines ${label}`)
      else bad(`app.js must not inline ${label} (moved to seats.js/bubbles.js, t_4dc00318)`)
    }
    if (/OL\.seats\.init\(\{/.test(asrc) && /OL\.bubbles\.init\(\{/.test(asrc) && /OL\.seats\.boot\(\);/.test(asrc))
      ok('app.js injects deps into OL.seats + OL.bubbles and calls OL.seats.boot()')
    else bad('app.js must call OL.bubbles.init, OL.seats.init and OL.seats.boot()')
    for (const [needle, label] of [
      ['const setBubble = OL.bubbles.setBubble', 'setBubble bridge'],
      ['const tickBubbles = OL.bubbles.tickBubbles', 'tickBubbles bridge'],
      ['const updateBubbles = OL.bubbles.updateBubbles', 'updateBubbles bridge'],
      ['const seatItemForAgent = OL.seats.seatItemForAgent', 'seatItemForAgent bridge'],
      ['const seatCellFor = OL.seats.seatCellFor', 'seatCellFor bridge'],
      ['const seatGoalFor = OL.seats.seatGoalFor', 'seatGoalFor bridge'],
      ['const releaseSeatSnap = OL.seats.releaseSeatSnap', 'releaseSeatSnap bridge'],
      ['const saveSeats = OL.seats.saveSeats', 'saveSeats bridge'],
      ['const syncSeatMarkers = OL.seats.syncSeatMarkers', 'syncSeatMarkers bridge'],
      ['const updateSeatMarkers = OL.seats.updateSeatMarkers', 'updateSeatMarkers bridge'],
      ['const SEAT_WALK_MUL = OL.seats.SEAT_WALK_MUL', 'SEAT_WALK_MUL bridge'],
      ['const assignSeat = OL.seats.assignSeat', 'assignSeat bridge'],
      ['const releaseSeat = OL.seats.releaseSeat', 'releaseSeat bridge'],
    ]) {
      if (asrc.includes(needle)) ok(`app.js bridges ${label}`)
      else bad(`app.js must bridge ${label}`)
    }
    if (/seats: \(\) => Object\.assign\(\{\}, OL\.seats\.seats\)/.test(asrc)) ok('debug bridge seats snapshot delegates to OL.seats.seats')
    else bad('debug bridge seats getter must read OL.seats.seats')
  }
}

// 20) agents module (t_6c25ea5a) — agents.js (OL.agents) owns the agent
//     lifecycle / movement / poses / role palette / name labels; index.html
//     loads it after seats+bubbles and before app.js; app.js keeps only the
//     wiring (init dep injection + bridges + loop tick), zero inline agent
//     logic left. roster extracted to roster.js in T1.6b (section 21).
{
  const af = `${PKG}/dashboard/web/agents.js`
  if (!existsSync(P(af))) bad(`missing ${af}`)
  else {
    try { execFileSync('node', ['--check', P(af)], { stdio: 'pipe' }); ok(`node --check ${af}`) }
    catch (e) { bad(`node --check ${af}: ${(e.stderr || e.message).toString().trim()}`) }
    const asrc = readFileSync(P(af), 'utf8')
    if (/window\.OL = window\.OL \|\| \{\};/.test(asrc) && /OL\.agents = \(function \(\)/.test(asrc))
      ok('agents.js is an OL.agents IIFE on the OL namespace')
    else bad('agents.js must attach OL.agents as an IIFE (T1.1 module pattern)')
    for (const [needle, label] of [
      ['function init', 'init (scene + movement + seat/bubble/camera dependency injection)'],
      ['const agents = []', 'agents store'],
      ['const ROLE_COLORS = {', 'role palette'],
      ['function roleKey', 'roleKey (palette key)'],
      ['function roleColorFor', 'roleColorFor (palette lookup)'],
      ['const CHAT_LINES = [', 'chat lines'],
      ['function makeAgentMesh', 'makeAgentMesh (agent mesh)'],
      ['function makeNameLabel', 'makeNameLabel (3D name label)'],
      ['function makeRoleRing', 'makeRoleRing (role ring)'],
      ['function crewActionFor', 'crewActionFor (crew pose selector)'],
      ['function updateCrewAnim', 'updateCrewAnim (crew animation)'],
      ['function applyCrewModel', 'applyCrewModel (crew model swap)'],
      ['function labelEntry', 'labelEntry (shared label factory)'],
      ['function updateAgentIdentity', 'updateAgentIdentity (label/role sync)'],
      ['function spawnAgent', 'spawnAgent'],
      ['function despawnAgent', 'despawnAgent'],
      ['function popBlockedAgents', 'popBlockedAgents (blocked spawn pop)'],
      ['function startWalk', 'startWalk (walk initiation)'],
      ['function arriveAtGoal', 'arriveAtGoal (arrival handling)'],
      ['function repathAgent', 'repathAgent (repathing)'],
      ['function intentFor', 'intentFor (idle intent selection)'],
      ['const DOOR_VISIT_CHANCE', 'door visit chance'],
      ['function doorGoalFor', 'doorGoalFor'],
      ['function scheduleDoorClose', 'scheduleDoorClose'],
      ['function updateDoorClosers', 'updateDoorClosers'],
      ['function ambientChat', 'ambientChat'],
      ['function lerpAngle', 'lerpAngle'],
      ['function cellTouchingItem', 'cellTouchingItem (occupant probe)'],
      ['const WRITING_RE', 'WRITING_RE (writing-task regex)'],
    ]) {
      if (asrc.includes(needle)) ok(`agents.js defines ${label}`)
      else bad(`agents.js missing ${label}`)
    }
    if (/window\.OfficeRolePalette = ROLE_COLORS/.test(asrc))
      ok('agents.js still publishes window.OfficeRolePalette (source.js dep)')
    else bad('agents.js must keep publishing window.OfficeRolePalette')
    for (const [needle, label] of [
      ['OL.bubbles.setBubble(', 'bubbles setBubble dep'],
      ['OL.bubbles.tickBubbles(', 'bubbles tick dep'],
      ['OL.bubbles.removeAgentBubbles(', 'bubbles removal dep'],
      ['OL.seats.seatGoalFor(', 'seats seatGoalFor dep'],
      ['OL.seats.seatCellFor(', 'seats seatCellFor dep'],
      ['OL.seats.arriveSeat(', 'seats arriveSeat dep'],
      ['OL.seats.snapLoungeSofa(', 'seats snapLoungeSofa dep'],
      ['OL.seats.releaseSeatSnap(', 'seats releaseSeatSnap dep'],
      ['OL.seats.standUpOnSeatLoss(', 'seats standUpOnSeatLoss dep'],
      ['OL.seats.SEAT_WALK_MUL', 'seats SEAT_WALK_MUL dep'],
      ['OL.camera.follow', 'camera follow dep'],
      ['nearestFreeUnclaimed(', 'pathfinding nearestFreeUnclaimed dep'],
    ]) {
      if (asrc.includes(needle)) ok(`agents.js coordinates via ${label}`)
      else bad(`agents.js must use ${label} (no duplicated logic)`)
    }
  }
  const ih = `${PKG}/dashboard/web/index.html`
  const html = existsSync(P(ih)) ? readFileSync(P(ih), 'utf8') : ''
  const iApp = html.indexOf('src="app.js"')
  const iAg = html.indexOf('src="agents.js"')
  const iSeats = html.indexOf('src="seats.js"')
  const iBub = html.indexOf('src="bubbles.js"')
  if (iAg > -1 && iApp > -1 && iAg < iApp) ok('index.html loads agents.js before app.js')
  else bad('index.html must load agents.js (OL.agents) before app.js')
  if (iAg > -1 && iSeats > -1 && iSeats < iAg) ok('index.html loads seats.js before agents.js')
  else bad('index.html must load seats.js before agents.js (T1.5 order)')
  if (iAg > -1 && iBub > -1 && iBub < iAg) ok('index.html loads bubbles.js before agents.js')
  else bad('index.html must load bubbles.js before agents.js (T1.5 order)')
  const pf = `${PKG}/dashboard/web/app.js`
  if (existsSync(P(pf))) {
    const psrc = readFileSync(P(pf), 'utf8')
    for (const [needle, label] of [
      ['function spawnAgent(', 'spawnAgent'],
      ['function despawnAgent(', 'despawnAgent'],
      ['function popBlockedAgents(', 'popBlockedAgents'],
      ['function makeAgentMesh(', 'makeAgentMesh'],
      ['function updateAgent(', 'updateAgent'],
      ['function updateAgentIdentity(', 'updateAgentIdentity'],
      ['function arriveAtGoal(', 'arriveAtGoal'],
      ['function startWalk(', 'startWalk'],
      ['function intentFor(', 'intentFor'],
      ['function repathAgent(', 'repathAgent'],
      ['function doorGoalFor(', 'doorGoalFor'],
      ['function scheduleDoorClose(', 'scheduleDoorClose'],
      ['function updateDoorClosers(', 'updateDoorClosers'],
      ['function ambientChat(', 'ambientChat'],
      ['function lerpAngle(', 'lerpAngle'],
      ['function makeNameLabel(', 'makeNameLabel'],
      ['function makeRoleRing(', 'makeRoleRing'],
      ['function crewActionFor(', 'crewActionFor'],
      ['function updateCrewAnim(', 'updateCrewAnim'],
      ['function applyCrewModel(', 'applyCrewModel'],
      ['function labelEntry(', 'labelEntry'],
      ['function cellTouchingItem(', 'cellTouchingItem'],
      ['const ROLE_COLORS = {', 'role palette'],
      ['const CHAT_LINES = [', 'chat lines'],
      ['const DOOR_VISIT_CHANCE', 'door visit chance'],
      ['const WRITING_RE = /', 'WRITING_RE'],
    ]) {
      if (!psrc.includes(needle)) ok(`app.js no longer inlines ${label}`)
      else bad(`app.js must not inline ${label} (moved to agents.js, t_6c25ea5a)`)
    }
    if (/OL\.agents\.init\(\{/.test(psrc) && /const agents = OL\.agents\.agents;/.test(psrc)
        && /OL\.pathfinding\.setAgents\(agents\);/.test(psrc))
      ok('app.js injects deps into OL.agents and shares the agents array with OL.pathfinding')
    else bad('app.js must call OL.agents.init({...}), share OL.agents.agents and pass it to OL.pathfinding.setAgents')
    for (const [needle, label] of [
      ['const agents = OL.agents.agents', 'agents array'],
      ['const roleKey = OL.agents.roleKey', 'roleKey bridge'],
      ['const ROLE_COLORS = OL.agents.ROLE_COLORS', 'role palette bridge'],
      ['const roleColorFor = OL.agents.roleColorFor', 'roleColorFor bridge'],
      ['const labelEntry = OL.agents.labelEntry', 'labelEntry bridge'],
      ['const spawnAgent = OL.agents.spawnAgent', 'spawnAgent bridge'],
      ['const despawnAgent = OL.agents.despawnAgent', 'despawnAgent bridge'],
      ['const popBlockedAgents = OL.agents.popBlockedAgents', 'popBlockedAgents bridge'],
      ['const updateAgent = OL.agents.updateAgent', 'updateAgent bridge'],
      ['const updateAgentIdentity = OL.agents.updateAgentIdentity', 'updateAgentIdentity bridge'],
      ['const startWalk = OL.agents.startWalk', 'startWalk bridge'],
      ['const arriveAtGoal = OL.agents.arriveAtGoal', 'arriveAtGoal bridge'],
      ['const doorGoalFor = OL.agents.doorGoalFor', 'doorGoalFor bridge'],
      ['const ambientChat = OL.agents.ambientChat', 'ambientChat bridge'],
      ['const updateDoorClosers = OL.agents.updateDoorClosers', 'updateDoorClosers bridge'],
      ['const cellTouchingItem = OL.agents.cellTouchingItem', 'cellTouchingItem bridge'],
      ['const applyCrewModel = OL.agents.applyCrewModel', 'applyCrewModel bridge'],
    ]) {
      if (psrc.includes(needle)) ok(`app.js bridges ${label}`)
      else bad(`app.js must bridge ${label}`)
    }
    if (/function syncAgentsToRoster\(/.test(psrc)) bad('syncAgentsToRoster must move to roster.js (T1.6b)')
    else ok('app.js no longer inlines syncAgentsToRoster (moved to roster.js, t_b57ddad0)')
    if (/function crewNameFor\(/.test(psrc) && /function loadCrew\(/.test(psrc))
      ok('crew name/assignment loaders stay in app.js (roster-adjacent, out of OL.roster)')
    else bad('crewNameFor/loadCrew must stay in app.js (out of OL.roster)')
  }
}

// 21) roster module (t_b57ddad0) — roster.js (OL.roster) owns the live roster
//     sync (bridge.roster diff/spawn/despawn) + the roster strip DOM + the
//     message log (live session feed render/push/bubbles); index.html loads it
//     after agents.js and before app.js; app.js keeps only the wiring (init
//     dep injection + bridges + 5s tick), zero inline roster/log code left.
//     crew name/assignment loaders stay in app.js (section 20 check).
{
  const rf = `${PKG}/dashboard/web/roster.js`
  if (!existsSync(P(rf))) bad(`missing ${rf}`)
  else {
    try { execFileSync('node', ['--check', P(rf)], { stdio: 'pipe' }); ok(`node --check ${rf}`) }
    catch (e) { bad(`node --check ${rf}: ${(e.stderr || e.message).toString().trim()}`) }
    const rsrc = readFileSync(P(rf), 'utf8')
    if (/window\.OL = window\.OL \|\| \{\};/.test(rsrc) && /OL\.roster = \(function \(\)/.test(rsrc))
      ok('roster.js is an OL.roster IIFE on the OL namespace')
    else bad('roster.js must attach OL.roster as an IIFE (T1.1 module pattern)')
    for (const [needle, label] of [
      ['function init', 'init (roster + feed dependency injection)'],
      ['function syncAgentsToRoster', 'syncAgentsToRoster (live roster diff)'],
      ['function buildRoster', 'buildRoster (roster strip DOM)'],
      ['function updateRosterStates', 'updateRosterStates (per-frame state refresh)'],
      ['function updateRosterSelection', 'updateRosterSelection (selection sync)'],
      ['function buildAgentEmptyRoster', 'buildAgentEmptyRoster (empty-state picker)'],
      ['let messages = []', 'messages feed store'],
      ['function syncMessagesFromSource', 'syncMessagesFromSource (adapter poll)'],
      ['function agentColor', 'agentColor (feed dot colour)'],
      ['function renderMessages', 'renderMessages (message log DOM)'],
      ['function pushMessage', 'pushMessage (capped feed push)'],
      ['function updateLiveBubbles', 'updateLiveBubbles (feed bubbles)'],
      ['function tick', 'tick (5s feed poll + render + bubbles)'],
    ]) {
      if (rsrc.includes(needle)) ok(`roster.js defines ${label}`)
      else bad(`roster.js missing ${label}`)
    }
  }
  const ih = `${PKG}/dashboard/web/index.html`
  const html = existsSync(P(ih)) ? readFileSync(P(ih), 'utf8') : ''
  const iApp = html.indexOf('src="app.js"')
  const iAg = html.indexOf('src="agents.js"')
  const iRoster = html.indexOf('src="roster.js"')
  if (iRoster > -1 && iApp > -1 && iRoster < iApp) ok('index.html loads roster.js before app.js')
  else bad('index.html must load roster.js (OL.roster) before app.js')
  if (iRoster > -1 && iAg > -1 && iAg < iRoster) ok('index.html loads agents.js before roster.js')
  else bad('index.html must load agents.js before roster.js (T1.6a order)')
  const pf = `${PKG}/dashboard/web/app.js`
  if (existsSync(P(pf))) {
    const psrc = readFileSync(P(pf), 'utf8')
    for (const [needle, label] of [
      ['function syncAgentsToRoster(', 'syncAgentsToRoster'],
      ['function buildRoster(', 'buildRoster'],
      ['function updateRosterStates(', 'updateRosterStates'],
      ['function updateRosterSelection(', 'updateRosterSelection'],
      ['function buildAgentEmptyRoster(', 'buildAgentEmptyRoster'],
      ['function syncMessagesFromSource(', 'syncMessagesFromSource'],
      ['function agentColor(', 'agentColor'],
      ['function renderMessages(', 'renderMessages'],
      ['function updateLiveBubbles(', 'updateLiveBubbles'],
      ['let messages =', 'messages feed store'],
    ]) {
      if (!psrc.includes(needle)) ok(`app.js no longer inlines ${label}`)
      else bad(`app.js must not inline ${label} (moved to roster.js, t_b57ddad0)`)
    }
    if (/OL\.roster\.init\(\{/.test(psrc) && /const agents = OL\.agents\.agents;/.test(psrc))
      ok('app.js injects deps into OL.roster (shares the OL.agents agents array)')
    else bad('app.js must call OL.roster.init({...}) with the shared agents array')
    for (const [needle, label] of [
      ['focusAgent: OL.camera.focusAgent', 'camera focus dep'],
      ['setBubble: OL.bubbles.setBubble', 'bubbles setBubble dep'],
    ]) {
      if (psrc.includes(needle)) ok(`app.js injects ${label} into OL.roster`)
      else bad(`app.js must inject ${label} into OL.roster (no duplicated logic)`)
    }
    for (const [needle, label] of [
      ['const syncAgentsToRoster = OL.roster.syncAgentsToRoster', 'syncAgentsToRoster bridge'],
      ['const buildRoster = OL.roster.buildRoster', 'buildRoster bridge'],
      ['const updateRosterStates = OL.roster.updateRosterStates', 'updateRosterStates bridge'],
      ['const updateRosterSelection = OL.roster.updateRosterSelection', 'updateRosterSelection bridge'],
      ['const buildAgentEmptyRoster = OL.roster.buildAgentEmptyRoster', 'buildAgentEmptyRoster bridge'],
      ['const renderMessages = OL.roster.renderMessages', 'renderMessages bridge'],
      ['const pushMessage = OL.roster.pushMessage', 'pushMessage bridge'],
      ['setInterval(() => OL.roster.tick(), 5000);', '5s feed tick'],
    ]) {
      if (psrc.includes(needle)) ok(`app.js bridges ${label}`)
      else bad(`app.js must bridge ${label}`)
    }
  }
}

// 22) T1.7a — ui.js extraction: panel / design-catalog / objects-editor /
//     status UI lives in dashboard/web/ui.js as OL.ui (loaded after roster.js,
//     before app.js); app.js keeps the wiring + bridges only.
{
  const uif = `${PKG}/dashboard/web/ui.js`
  if (!existsSync(P(uif))) bad(`missing ${uif}`)
  else {
    try { execFileSync('node', ['--check', P(uif)], { stdio: 'pipe' }); ok(`node --check ${uif}`) }
    catch (e) { bad(`node --check ${uif}: ${(e.stderr || e.message).toString().trim()}`) }
    const uisrc = readFileSync(P(uif), 'utf8')
    const asrc = readFileSync(P(`${PKG}/dashboard/web/app.js`), 'utf8')
    const html = readFileSync(P(`${PKG}/dashboard/web/index.html`), 'utf8')
    if (uisrc.includes('window.OL = window.OL || {};') && uisrc.includes('OL.ui = (function ()'))
      ok('ui.js is an OL.ui IIFE on the OL namespace')
    else bad('ui.js must attach OL.ui as an IIFE (T1 module pattern)')
    for (const [needle, label] of [
      ['function init(d)', 'init (dependency injection)'],
      ['function boot()', 'boot (listener + timer wiring)'],
      ['function openMenu(', 'openMenu'],
      ['function closeMenu(', 'closeMenu'],
      ['function refreshMenu(', 'refreshMenu (agent rail)'],
      ['function renderItemInspector(', 'renderItemInspector'],
      ['function openItemInspector(', 'openItemInspector'],
      ['function itemTypeLabel(', 'itemTypeLabel'],
      ['function renderKanban(', 'renderKanban'],
      ['function renderTaskDetail(', 'renderTaskDetail'],
      ['function toggleKanban(', 'toggleKanban'],
      ['function toggleMessages(', 'toggleMessages'],
      ['function handleEscape(', 'handleEscape'],
      ['function handleRailNavKey(', 'handleRailNavKey (rail keyboard nav)'],
      ['function toggleShortcuts(', 'toggleShortcuts'],
      ['function syncFollowToggle(', 'syncFollowToggle'],
      ['function renderStatusSub(', 'renderStatusSub'],
      ['function updateClock(', 'updateClock'],
      ['function renderPluginStatus(', 'renderPluginStatus'],
      ['function handleApiStatus(', 'handleApiStatus'],
      ['function setObjectsView(', 'setObjectsView'],
      ['function validateObjectConfig(', 'validateObjectConfig'],
      ['function applyObjectsDraft(', 'applyObjectsDraft'],
      ['function copyObjectsJson(', 'copyObjectsJson'],
      ['function observedToolOptions(', 'observedToolOptions'],
      ['function renderObjectsPanel(', 'renderObjectsPanel'],
      ['function catalogCategories(', 'catalogCategories'],
      ['function renderModelList(', 'renderModelList'],
      ['function clickModel(', 'clickModel'],
      ['function maybeCoach(', 'maybeCoach'],
      ['function railNavRows(', 'railNavRows'],
      ['function syncRailNav(', 'syncRailNav'],
      ['function railOn(', 'railOn'],
      ['function escHtml(', 'escHtml'],
      ['function getSelectedAgent(', 'getSelectedAgent accessor'],
      ['function setSelectedAgent(', 'setSelectedAgent accessor'],
      ['function getRailOpen(', 'getRailOpen accessor'],
      ['function getRailTab(', 'getRailTab accessor'],
      ['function getRailNavIndex(', 'getRailNavIndex accessor'],
      ['function getObjectsView(', 'getObjectsView accessor'],
      ['function getObjectsDraftRaw(', 'getObjectsDraftRaw accessor'],
      ['const KANBAN_COLS =', 'KANBAN_COLS'],
    ]) {
      if (uisrc.includes(needle)) ok(`ui.js defines ${label}`)
      else bad(`ui.js must define ${label}`)
    }
    for (const needle of [
      'function openMenu(', 'function closeMenu(', 'function refreshMenu(',
      'function renderItemInspector(', 'function openItemInspector(', 'function itemTypeLabel(',
      'function renderKanban(', 'function renderTaskDetail(', 'function toggleKanban(',
      'function toggleMessages(', 'function handleEscape(', 'function toggleShortcuts(',
      'function syncFollowToggle(', 'function renderStatusSub(', 'function updateClock(',
      'function renderPluginStatus(', 'function handleApiStatus(', 'function setObjectsView(',
      'function validateObjectConfig(', 'function applyObjectsDraft(', 'function copyObjectsJson(',
      'function observedToolOptions(', 'function renderObjectsPanel(', 'function catalogCategories(',
      'function renderModelList(', 'function clickModel(', 'function maybeCoach(',
      'function escHtml(', 'function sendTalkInstruction(', 'function fmtElapsed(',
      'let selectedAgent', 'let inspectedItemId', 'let railOpen', 'let railTab',
      'let railNavIndex', 'let shortcutsOpen', 'let coachVisible', 'let activeCategory',
      'let catalogSearch', 'let objectsView', 'let objectsDraft', 'const KANBAN_COLS = [',
    ]) {
      if (!asrc.includes(needle)) ok(`app.js no longer inlines ${needle}`)
      else bad(`app.js must not inline ${needle} (moved to ui.js)`)
    }
    for (const [needle, label] of [
      ['OL.ui.init({', 'OL.ui dependency injection'],
      ['getKanbanTasks: () => kanbanTasks', 'kanbanTasks getter injection'],
      ['getSysopName: () => SYSOP_NAME', 'SYSOP_NAME getter injection'],
      ['getHandoffAnim: () => handoffAnim', 'handoffAnim getter injection'],
      ['getCrewUserAssignments: () => crewUserAssignments', 'crewUserAssignments getter injection'],
      ['isDesignMode: () => designMode', 'designMode getter injection'],
      ['setPendingType: (t) => { pendingType = t; }', 'pendingType setter injection'],
      ['setPendingRot: (r) => { pendingRot = r; }', 'pendingRot setter injection'],
      ['seenTools: () => seenToolNames', 'seenToolNames getter injection'],
      ['const openMenu = OL.ui.openMenu', 'openMenu bridge'],
      ['const refreshMenu = OL.ui.refreshMenu', 'refreshMenu bridge'],
      ['const renderItemInspector = OL.ui.renderItemInspector', 'renderItemInspector bridge'],
      ['const renderKanban = OL.ui.renderKanban', 'renderKanban bridge'],
      ['const toggleKanban = OL.ui.toggleKanban', 'toggleKanban bridge'],
      ['const toggleMessages = OL.ui.toggleMessages', 'toggleMessages bridge'],
      ['const handleEscape = OL.ui.handleEscape', 'handleEscape bridge'],
      ['const handleRailNavKey = OL.ui.handleRailNavKey', 'handleRailNavKey bridge'],
      ['const syncFollowToggle = OL.ui.syncFollowToggle', 'syncFollowToggle bridge'],
      ['const renderStatusSub = OL.ui.renderStatusSub', 'renderStatusSub bridge'],
      ['const updateClock = OL.ui.updateClock', 'updateClock bridge'],
      ['const renderPluginStatus = OL.ui.renderPluginStatus', 'renderPluginStatus bridge'],
      ['const handleApiStatus = OL.ui.handleApiStatus', 'handleApiStatus bridge'],
      ['const openItemInspector = OL.ui.openItemInspector', 'openItemInspector bridge'],
      ['const itemTypeLabel = OL.ui.itemTypeLabel', 'itemTypeLabel bridge'],
      ['const setObjectsView = OL.ui.setObjectsView', 'setObjectsView bridge'],
      ['const validateObjectConfig = OL.ui.validateObjectConfig', 'validateObjectConfig bridge'],
      ['const applyObjectsDraft = OL.ui.applyObjectsDraft', 'applyObjectsDraft bridge'],
      ['const maybeCoach = OL.ui.maybeCoach', 'maybeCoach bridge'],
      ['const railNavRows = OL.ui.railNavRows', 'railNavRows bridge'],
      ['const syncRailNav = OL.ui.syncRailNav', 'syncRailNav bridge'],
      ['const railOn = OL.ui.railOn', 'railOn bridge'],
      ['const KANBAN_COLS = OL.ui.KANBAN_COLS', 'KANBAN_COLS bridge'],
      ['const getSelectedAgent = OL.ui.getSelectedAgent', 'getSelectedAgent bridge'],
      ['const setSelectedAgent = OL.ui.setSelectedAgent', 'setSelectedAgent bridge'],
      ['const getRailOpen = OL.ui.getRailOpen', 'getRailOpen bridge'],
      ['const getRailTab = OL.ui.getRailTab', 'getRailTab bridge'],
      ['const getRailNavIndex = OL.ui.getRailNavIndex', 'getRailNavIndex bridge'],
      ['const getObjectsView = OL.ui.getObjectsView', 'getObjectsView bridge'],
      ['const getObjectsDraftRaw = OL.ui.getObjectsDraftRaw', 'getObjectsDraftRaw bridge'],
      ['getSelectedAgent: OL.ui.getSelectedAgent', 'agents.init uses the ui accessor'],
      ['if (handleRailNavKey(e)) return;', 'keydown delegates rail nav to ui.js'],
      ['OL.ui.boot();', 'bootstrap calls OL.ui.boot()'],
    ]) {
      if (asrc.includes(needle)) ok(`app.js ${label}`)
      else bad(`app.js must ${label}`)
    }
    for (const needle of [
      'getSelectedAgent: () => selectedAgent', 'getRailOpen: () => railOpen',
      'railOpen: () => railOpen', 'railTab: () => railTab', 'railNavIndex: () => railNavIndex',
      'objectsView: () => objectsView',
    ]) {
      if (!asrc.includes(needle)) ok(`app.js no longer closes over ${needle}`)
      else bad(`app.js must route ${needle} through the ui.js accessors`)
    }
    for (const needle of ['function crewAssignmentFor(', 'let crewUserAssignments', 'function loadCrew(']) {
      if (asrc.includes(needle)) ok(`app.js keeps ${needle}`)
      else bad(`app.js must keep ${needle} (crew logic stays)`)
    }
    if (uisrc.includes('function noteToolName')) bad('ui.js must not define noteToolName (event handling stays in app.js)')
    else ok('ui.js leaves noteToolName in app.js')
    const iRoster = html.indexOf('<script src="roster.js"></script>')
    const iUi = html.indexOf('<script src="ui.js"></script>')
    const iApp = html.indexOf('<script src="app.js"></script>')
    if (iUi !== -1 && iRoster !== -1 && iApp !== -1 && iRoster < iUi && iUi < iApp)
      ok('index.html loads ui.js after roster.js and before app.js')
    else bad('index.html must load ui.js between roster.js and app.js')
  }
}

// 23. T1.7b — app.js is a slim boot+wiring orchestrator: scene construction
//     moved to core.js (OL.core), furniture/layout/design logic to world.js
//     (OL.world); app.js keeps boot order, module inits and bridges (t_509bca12)
{
  const asrc = readFileSync(P(`${PKG}/dashboard/web/app.js`), 'utf8')
  const wsrc = existsSync(P('dashboard/web/world.js')) ? readFileSync(P('dashboard/web/world.js'), 'utf8') : ''
  const csrc = existsSync(P('dashboard/web/core.js')) ? readFileSync(P('dashboard/web/core.js'), 'utf8') : ''
  const html = readFileSync(P(`${PKG}/dashboard/web/index.html`), 'utf8')
  const appLines = asrc.endsWith('\n') ? asrc.split('\n').length - 1 : asrc.split('\n').length
  // Budget 1500 -> 1600 (merge of the avatar designer wiring, t_e1e08d55):
  // seq-guarded preview bridge + commit/restore bridges + OL.designer.init
  // dep block land in app.js; editing/validation logic lives in
  // look-designer.js / avatar-designer.js, so app.js growth stays at the
  // wiring minimum. At 1579 - still at the ceiling: extract feature wiring
  // into a module before adding more.
  if (appLines >= 1600) bad(`app.js must stay under 1600 lines (got ${appLines})`)
  else ok(`app.js slim orchestrator: ${appLines} lines (< 1600; the < 400 target is unreachable - check pins keep crew/tool-routing/events/main-loop/debug bridges in app.js. At ceiling: extract feature wiring into a module before adding more)`)
  if (appLines >= 2785) bad('app.js must shrink below the T1.7a count (2785)')
  else ok(`app.js shrank from 2785 to ${appLines} lines`)
  if (!wsrc) bad('missing dashboard/web/world.js')
  else {
    if (/OL\.world = \(function \(\)/.test(wsrc)) ok('world.js is an OL.world IIFE')
    else bad('world.js must define OL.world as an IIFE')
    for (const needle of ['function placeFloor(', 'function handleDesignPointerDown(', 'const FURNITURE_TYPES = {', 'function rebuildFurniture(', 'function addFurnitureGroup(', 'function itemById(', 'function setDesignMode(', 'function rotateSelected(', 'function rebuildInteractables(']) {
      if (wsrc.includes(needle)) ok(`world.js owns ${needle}`)
      else bad(`world.js must own ${needle}`)
    }
    if (/function init\(d\) \{/.test(wsrc) && /rebuildFurniture\(\);/.test(wsrc)) ok('world.js init(d) injects deps and rebuilds furniture')
    else bad('world.js must expose init(d) that calls rebuildFurniture()')
    if (/get layout\(\)/.test(wsrc) && /get interactables\(\)/.test(wsrc)) ok('world.js exposes live layout/interactables getters')
    else bad('world.js must expose live layout/interactables getters')
  }
  if (!csrc) bad('missing dashboard/web/core.js')
  else {
    if (/OL\.core = \(function \(\)/.test(csrc)) ok('core.js is an OL.core IIFE')
    else bad('core.js must define OL.core as an IIFE')
    if (/renderer, scene, M, box, makeContactShadow/.test(csrc)) ok('core.js exports renderer/scene/M/box/contact-shadow')
    else bad('core.js must export renderer, scene, M, box, makeContactShadow')
  }
  for (const needle of ['OL.world.init({', 'OL.pathfinding.init({ gridW: GRID_W, gridH: GRID_H, typeBlocks, itemDims })', 'OL.ui.boot();', 'renderer.render(scene, camera)', 'OL.world.layout', 'OL.world.interactables']) {
    if (asrc.includes(needle)) ok(`app.js keeps ${needle}`)
    else bad(`app.js must keep ${needle}`)
  }
  for (const needle of ['function placeFloor(', 'function handleDesignPointerDown(', 'const FURNITURE_TYPES = {', 'function rebuildFurniture(', 'function addFurnitureGroup(', 'function itemById(', 'function rebuildInteractables(']) {
    if (!asrc.includes(needle)) ok(`app.js no longer inlines ${needle}`)
    else bad(`app.js must not inline ${needle} (moved to world.js)`)
  }
  const iCore = html.indexOf('<script src="core.js"></script>')
  const iWorld = html.indexOf('<script src="world.js"></script>')
  const iApp = html.indexOf('<script src="app.js"></script>')
  if (iCore !== -1 && iWorld !== -1 && iApp !== -1 && iCore < iWorld && iWorld < iApp)
    ok('index.html loads core.js before world.js before app.js')
  else bad('index.html must load core.js, then world.js, then app.js')
}

// 24) AgentBehavior contract (t_5e3ab562) — agent states are an explicit
//     behavior registry (idle/roam/seek/sit + legacy think) with explicit
//     enter/update/exit; updateAgent dispatches through behaviorFor and the
//     seat-snap invariant lives in AgentBehavior.sit.hold. Seat anchoring
//     flows through the contract: OL.seats resolves/applies anchors (section
//     15 pins), the sit behavior owns the seated lifecycle. Formalizes 25f5a4f.
{
  const af = `${PKG}/dashboard/web/agents.js`
  if (!existsSync(P(af))) bad(`missing ${af}`)
  else {
    const asrc = readFileSync(P(af), 'utf8')
    const mReg = asrc.match(/const AgentBehavior = \{[\s\S]*?\n  \};/)
    if (!mReg) bad('agents.js missing the AgentBehavior registry')
    else {
      for (const name of ['idle', 'roam', 'seek', 'sit']) {
        const mB = mReg[0].match(new RegExp(`\\n    ${name}: \\{[\\s\\S]*?\\n    \\},`))
        if (!mB) { bad(`AgentBehavior missing the ${name} behavior`); continue }
        if (/enter\(agent/.test(mB[0]) && /update\(agent, dt\)/.test(mB[0]) && /exit\(agent\)/.test(mB[0]))
          ok(`AgentBehavior.${name} defines explicit enter/update/exit`)
        else bad(`AgentBehavior.${name} must define enter/update/exit`)
      }
      if (/hold\(agent\)/.test(mReg[0]))
        ok('AgentBehavior.sit exposes hold(agent) (per-frame seat-snap invariant)')
      else bad('AgentBehavior.sit must own the seat-snap invariant as hold(agent)')
      if (/OL\.seats\.standUpOnSeatLoss\(agent\)/.test(mReg[0]) && /OL\.seats\.releaseSeatSnap\(agent\)/.test(mReg[0]))
        ok('the sit behavior delegates the seat lifecycle to OL.seats (anchor contract)')
      else bad('AgentBehavior.sit must delegate seat loss/release to OL.seats')
    }
    const mMap = asrc.match(/const BEHAVIOR_BY_STATE = \{[\s\S]*?\n  \};/)
    if (mMap && /idle: 'idle'/.test(mMap[0]) && /walking: 'roam'/.test(mMap[0]) && /interacting: 'seek'/.test(mMap[0]) && /seated: 'sit'/.test(mMap[0]) && /thinking: 'think'/.test(mMap[0]))
      ok('BEHAVIOR_BY_STATE maps every state value to a behavior')
    else bad('BEHAVIOR_BY_STATE must map idle/walking/interacting/seated/thinking')
    const mSet = asrc.match(/function setBehavior\([\s\S]*?\n  \}/)
    if (mSet && /prev\.exit\(agent\)/.test(mSet[0]) && /agent\.state = next\.state/.test(mSet[0]) && /next\.enter\(agent, ctx\)/.test(mSet[0]))
      ok('setBehavior transitions exit(prev) → state assign → enter(next)')
    else bad('setBehavior must run exit(prev), assign agent.state, enter(next)')
    if (/const behavior = behaviorFor\(agent\);\n    if \(behavior\) behavior\.update\(agent, dt\);/.test(asrc) && /AgentBehavior\.sit\.hold\(agent\);/.test(asrc))
      ok('updateAgent dispatches via behaviorFor(agent).update + AgentBehavior.sit.hold')
    else bad('updateAgent must dispatch behaviorFor(agent).update(agent, dt) and call AgentBehavior.sit.hold(agent)')
    if (!/switch \(agent\.state\)/.test(asrc))
      ok('updateAgent keeps no ad-hoc state switch (registry dispatch)')
    else bad('updateAgent must not keep an ad-hoc switch (agent.state)')
    const mArr = asrc.match(/function arriveAtGoal\([\s\S]*?\n  \}/)
    if (mArr && /setBehavior\(agent, 'seek', goal\)/.test(mArr[0]))
      ok("arriveAtGoal routes non-seat goals through setBehavior(agent, 'seek', goal)")
    else bad("arriveAtGoal must route non-seat goals through setBehavior(agent, 'seek', goal)")
    for (const name of ['AgentBehavior', 'behaviorFor', 'setBehavior']) {
      if (new RegExp(`^\\s{4}${name},$`, 'm').test(asrc)) ok(`OL.agents exports ${name}`)
      else bad(`OL.agents must export ${name}`)
    }
  }
}

// 25) T2.2 — Separation steering system (t_41e66aaf): the minimum-separation
//     machinery is a named system — OL.pathfinding.Separation — with an
//     explicit interface: minSep/passes constants, excludes() (seated/seatSnap
//     agents are never pushed), the claim registry (isCellClaimed /
//     nearestFreeUnclaimed), apply() (per-frame min-distance pass) and nudge()
//     (furniture-safe move). Spawn placement and seat targeting source the
//     registry from the interface; the reference pass keeps the shape pinned
//     by sections 14/15. Formalizes t_969857e7.
{
  const pf = `${PKG}/dashboard/web/pathfinding.js`
  if (!existsSync(P(pf))) bad(`missing ${pf}`)
  else {
    const psrc = readFileSync(P(pf), 'utf8')
    const mSep = psrc.match(/const Separation = \{[\s\S]*?\n  \};/)
    if (!mSep) bad('pathfinding.js missing the Separation system')
    else {
      for (const needle of [
        'minSep: MIN_SEP',
        'passes: SEP_PASSES',
        'isCellClaimed: cellClaimed',
        'nearestFreeUnclaimed: nearestFreeUnclaimed',
        'apply: separateAgents',
        'nudge: nudgeAgent',
      ]) {
        if (mSep[0].includes(needle)) ok(`Separation interface exposes ${needle}`)
        else bad(`Separation must expose ${needle}`)
      }
      const mExc = mSep[0].match(/excludes\(agent\) \{[\s\S]*?\n    \}/)
      if (mExc && /agent\.state === 'seated'/.test(mExc[0]) && /agent\.seatSnap/.test(mExc[0]))
        ok('Separation.excludes(agent) names the seated/seatSnap exclusion rule')
      else bad('Separation must expose excludes(agent) implementing the seated/seatSnap rule')
    }
    if (/Separation: Separation,/.test(psrc)) ok('OL.pathfinding exports Separation')
    else bad('OL.pathfinding must export Separation')
    const mPass = psrc.match(/function separateAgents\([\s\S]*?\n  \}/)
    if (mPass && /a\.state === 'seated' \|\| b\.state === 'seated' \|\| a\.seatSnap \|\| b\.seatSnap/.test(mPass[0]))
      ok('the per-frame pass honors the same seated/seatSnap exclusion as Separation.excludes')
    else bad('separateAgents must keep the seated/seatSnap pair exclusion')
  }
  const asrc = readFileSync(P(`${PKG}/dashboard/web/app.js`), 'utf8')
  if (/const separation = OL\.pathfinding\.Separation;/.test(asrc))
    ok('app.js bridges OL.pathfinding.Separation')
  else bad('app.js must bridge const separation = OL.pathfinding.Separation')
  if (/nearestFreeUnclaimed: separation\.nearestFreeUnclaimed/.test(asrc))
    ok('spawn placement sources nearestFreeUnclaimed from the Separation interface')
  else bad('OL.agents.init must pass nearestFreeUnclaimed: separation.nearestFreeUnclaimed')
  if (/cellClaimed: separation\.isCellClaimed/.test(asrc))
    ok('seat targeting sources the claim registry from the Separation interface')
  else bad('OL.seats.init must pass cellClaimed: separation.isCellClaimed')
  if (/(?:for \(let i = 0; i < agents\.length; i\+\+\) updateAgent\(agents\[i\], dt\)|agents\.forEach\(a => updateAgent\(a, dt\)\));\s*\n\s*separateAgents\(\)/.test(asrc))
    ok('loop() still runs the separation pass after all agent movement')
  else bad('loop() must keep separateAgents() right after the updateAgent forEach')
}

// 26) T2.3 — BubbleAnchor contract (t_9c0163d6): every bubble is bound to an
//     entity target + offset — OL.bubbles.BubbleAnchor.bind(target, offsetY)
//     is stamped on every record in setBubble — and anchors resolve per frame
//     through BubbleAnchor.worldPos inside the single shared anchorPass()
//     (one wall raycast per anchor per frame via visibleAt, never per bubble).
//     Records without a resolvable anchor are hidden, never placed, so floating
//     bubbles cannot recur. Formalizes t_8f11daaf.
{
  const bf = `${PKG}/dashboard/web/bubbles.js`
  if (!existsSync(P(bf))) bad(`missing ${bf}`)
  else {
    const bsrc = readFileSync(P(bf), 'utf8')
    const mAnch = bsrc.match(/const BubbleAnchor = \{[\s\S]*?\n  \};/)
    if (!mAnch) bad('bubbles.js missing the BubbleAnchor contract')
    else {
      for (const needle of ['LIFT: BUBBLE_LIFT', 'bind(target, offsetY)', 'worldPos(anchor, out)']) {
        if (mAnch[0].includes(needle)) ok(`BubbleAnchor interface exposes ${needle}`)
        else bad(`BubbleAnchor must expose ${needle}`)
      }
      if (/anchor\.target\.label \|\| anchor\.target/.test(mAnch[0]))
        ok('BubbleAnchor targets are entity-referenceable (label seam for future personas)')
      else bad('BubbleAnchor must resolve via anchor.target (entity reference), not a copied position')
      if (/out\.y \+= anchor\.offsetY/.test(mAnch[0]))
        ok('BubbleAnchor.worldPos applies the bound offset per frame')
      else bad('BubbleAnchor.worldPos must apply anchor.offsetY to the live target position')
    }
    if (/const BUBBLE_LIFT = 0\.58;/.test(bsrc)) ok('BubbleAnchor reference lift pinned at 0.58 world units')
    else bad('BUBBLE_LIFT must stay 0.58 (the t_8f11daaf reference anchor lift)')
    if (/BubbleAnchor: BubbleAnchor/.test(bsrc)) ok('OL.bubbles exports BubbleAnchor')
    else bad('OL.bubbles must export BubbleAnchor')
    const mSet = bsrc.match(/function setBubble\(agent[\s\S]*?\n  \}/)
    if (mSet && /rec\.anchor = BubbleAnchor\.bind\(agent\);/.test(mSet[0]))
      ok('setBubble binds every bubble record to its agent (anchor stamped on create + reuse)')
    else bad('setBubble must stamp rec.anchor = BubbleAnchor.bind(agent) on every record')
    const mPass = bsrc.match(/function anchorPass\(\) \{[\s\S]*?\n    \}/)
    if (!mPass) bad('bubbles.js missing the shared anchorPass()')
    else {
      if (/row\.label = visibleAt\(a\.label\.position/.test(mPass[0]))
        ok('anchorPass resolves label anchors per frame')
      else bad('anchorPass must resolve label anchors via visibleAt')
      if (/BubbleAnchor\.worldPos\(list\[0\]\.anchor, _anchorV\)/.test(mPass[0]) && /row\.bubble = visibleAt\(_anchorV/.test(mPass[0]))
        ok('anchorPass resolves bubble anchors through the BubbleAnchor contract (once per agent)')
      else bad('anchorPass must resolve bubble anchors via BubbleAnchor.worldPos, once per agent')
      if (/if \(list\.length && list\[0\]\.anchor\)/.test(mPass[0]))
        ok('unanchored bubble records get no anchor entry (hidden, never placed)')
      else bad('anchorPass must gate bubble anchors on list[0].anchor (no floating bubbles)')
    }
    const nOccl = bsrc.split('occludedByWall(').length - 1
    const nVis = bsrc.split('visibleAt(').length - 1
    if (nOccl === 2 && nVis === 3)
      ok('wall occlusion is shared: occludedByWall has one call site, visibleAt only inside anchorPass')
    else bad(`occlusion must be shared: expected 2 occludedByWall( sites and 3 visibleAt( sites, got ${nOccl}/${nVis}`)
    const mRel = bsrc.match(/function relayout\(\) \{[\s\S]*?\n    \}/)
    if (mRel && /anchorPass\(\);/.test(mRel[0]) && /_anchorRows\[i\]/.test(mRel[0]))
      ok('relayout() runs the shared anchorPass each frame and collects labels + bubbles from its rows')
    else bad('relayout() must run anchorPass() and consume _anchorRows for both label and bubble collection')
    if (/it\.px = it\.cx;\s*\n\s*it\.py = it\.cy;\s*\n\s*it\.placed = true;/.test(bsrc))
      ok('bubble placement is pinned to the anchor screen position (no declutter slide)')
    else bad('bubble placement must stay pinned to the anchor (it.px = it.cx / it.py = it.cy)')
  }
}

// 27) T2.4 — CameraMode contract (t_551e7484): explicit orbit/follow states in
//     OL.camera with automatic input-interrupt. The follow state is the single
//     source of truth (derived `mode` accessor); `setMode`/`setFollow` are the
//     only arming entries and always sync the FOLLOW toggle; `breakFollow` is
//     the single follow→orbit transition — every user gesture path (drag, wheel,
//     keyboard pan/rotate/zoom) plus preset/focus/QA-pose releases route through
//     it, and each interrupts BEFORE any early return, so no gesture can leave
//     the camera stuck in follow. Formalizes t_d4dfeb5d (section 13).
{
  const camf = `${PKG}/dashboard/web/camera.js`
  if (!existsSync(P(camf))) bad(`missing ${camf}`)
  else {
    const csrc = readFileSync(P(camf), 'utf8')
    // (a) the mode state space is explicit and frozen
    if (/const CameraMode = Object\.freeze\(\{ ORBIT: 'orbit', FOLLOW: 'follow' \}\);/.test(csrc))
      ok('camera.js CameraMode is a frozen { ORBIT: "orbit", FOLLOW: "follow" } enum')
    else bad("camera.js must define const CameraMode = Object.freeze({ ORBIT: 'orbit', FOLLOW: 'follow' })")
    // (b) mode is derived from follow state — no second state variable to drift
    if (/get mode\(\) \{ return followAgent \? CameraMode\.FOLLOW : CameraMode\.ORBIT; \}/.test(csrc))
      ok('camera.js mode accessor derives orbit/follow from followAgent (single source of truth)')
    else bad('camera.js must expose a derived mode getter: followAgent ? CameraMode.FOLLOW : CameraMode.ORBIT')
    // (c) setMode is the named transition entry
    const mSet = csrc.match(/function setMode\(mode, agent\) \{([\s\S]*?)\n  \}/)
    if (!mSet) bad('camera.js missing setMode(mode, agent) transition')
    else {
      const body = mSet[1]
      if (/if \(mode === CameraMode\.FOLLOW\) \{/.test(body) && /if \(!agent\) return;/.test(body)
          && /followAgent = agent;/.test(body) && /syncFollowToggle\(\);/.test(body))
        ok('setMode(FOLLOW, agent) arms follow and syncs the toggle; null agent is a no-op')
      else bad('setMode FOLLOW must early-return on null agent, then arm followAgent + syncFollowToggle()')
      if (/\} else if \(mode === CameraMode\.ORBIT\) \{\s*breakFollow\(\);\s*\}/.test(body))
        ok('setMode(ORBIT) delegates to breakFollow (one interrupt transition)')
      else bad('setMode ORBIT must delegate to breakFollow()')
    }
    // (d) single release site: the only followAgent = null assignment lives in breakFollow
    const nNull = csrc.split('\n    followAgent = null;').length - 1
    if (nNull === 1) ok('follow release is consolidated: exactly one followAgent = null assignment (breakFollow)')
    else bad(`expected exactly 1 'followAgent = null;' assignment site (breakFollow), got ${nNull}`)
    // (e) arming is limited to the selection path (focusAgent) + the contract (setMode)
    const nArm = csrc.split('followAgent = agent').length - 1
    if (nArm === 2) ok('follow arming is limited to focusAgent + setMode (2 sites)')
    else bad(`expected 2 'followAgent = agent' sites (focusAgent + setMode), got ${nArm}`)
    // (f) wheel interrupts BEFORE the radius-clamp early return — a no-op zoom at
    //     the distance limits still flips follow→orbit (no stuck-follow path)
    if (/function zoomAtPointer\(e\) \{\s*breakFollow\(\);/.test(csrc))
      ok('camera.js wheel zoom interrupts before any early return (clamped no-op zoom still frees the camera)')
    else bad('zoomAtPointer must call breakFollow() as its first statement, before the clamp return')
    // (g) programmatic releases route through the contract too
    for (const [fn, sig] of [
      ['setCameraPreset', /function setCameraPreset\(n\) \{[\s\S]*?\n    breakFollow\(\);/],
      ['focusObject', /function focusObject\(pos, back\) \{[\s\S]*?\n    breakFollow\(\);/],
      ['setCamera', /function setCamera\(theta, phi, radius, target\) \{[\s\S]*?\n    breakFollow\(\);/],
    ]) {
      if (sig.test(csrc)) ok(`camera.js ${fn} releases follow via breakFollow`)
      else bad(`camera.js ${fn} must release follow via breakFollow()`)
    }
    // (h) setFollow routes through the mode contract — toggle/Escape/despawn all stay in sync
    if (/setFollow: function \(agent\) \{ setMode\(agent \? CameraMode\.FOLLOW : CameraMode\.ORBIT, agent\); \}/.test(csrc))
      ok('setFollow delegates to setMode (every follow change syncs the FOLLOW toggle)')
    else bad('setFollow must be: setMode(agent ? CameraMode.FOLLOW : CameraMode.ORBIT, agent)')
    // (i) the contract is exported for app.js/tests
    const mRet = csrc.match(/return \{([\s\S]*?)\n  \};\n\}\)\(\);/)
    if (mRet && /CameraMode,/.test(mRet[1]) && /setMode,/.test(mRet[1]) && /get mode\(\)/.test(mRet[1]))
      ok('OL.camera exports CameraMode + setMode + the mode accessor')
    else bad('OL.camera must export CameraMode, setMode and the mode getter')
    // (j) the follow re-seat still drives the render loop (contract must not orphan it)
    if (/\} else if \(followAgent\) \{/.test(csrc) && /if \(!camAnim && !followAgent\) applyDamping\(\);/.test(csrc))
      ok('render loop still re-seats on the followed agent and gates damping on follow state')
    else bad('updateCameraAnim/tick must keep the followAgent re-seat + damping gate')
  }
}

// 28) T2.5 — ObjectInteraction contract (t_edb1835b): tool→object routing is
//     arbitrated by a first-wins claim registry — claim() is the only way to
//     take an object instance, release() the only way to give it back, and
//     app.js bridges the registry as a read-only toolClaims view instead of a
//     second writable Map. Claims carry the tool that produced them: the seam
//     a future tool→state rule engine consumes (REFACTOR-PLAN §3). Formalizes
//     the Objects D routing (sections 8/9) with no behavior change.
{
  const ofc = `${PKG}/dashboard/web/objects.js`
  const apc = `${PKG}/dashboard/web/app.js`
  if (!existsSync(P(ofc))) bad(`missing ${ofc}`)
  else if (!existsSync(P(apc))) bad(`missing ${apc}`)
  else {
    const osrc = readFileSync(P(ofc), 'utf8')
    const asrc = readFileSync(P(apc), 'utf8')
    // (a) the contract is a named interface with claim/release/holderOf/view
    const mOI = osrc.match(/const ObjectInteraction = \{([\s\S]*?)\n  \};/)
    if (!mOI) bad('objects.js must define const ObjectInteraction = { ... }')
    else {
      const body = mOI[1]
      if (/claim: claimObject,/.test(body) && /release: releaseObject,/.test(body)
          && /holderOf: holderOfObject,/.test(body) && /view: claimView,/.test(body))
        ok('objects.js ObjectInteraction exposes claim/release/holderOf/view')
      else bad('ObjectInteraction must expose claim, release, holderOf and the read view')
    }
    // (b) first wins: a claim on an instance held by another agent is refused,
    //     and the claim record carries the tool (rule-engine seam, plan §3)
    const mClaim = osrc.match(/function claimObject\(instanceId, agentName, toolName\) \{([\s\S]*?)\n  \}/)
    if (!mClaim) bad('objects.js missing claimObject(instanceId, agentName, toolName)')
    else {
      const body = mClaim[1]
      if (/if \(held\.agent !== agentName\) return null;/.test(body))
        ok('claim is first-wins: an instance held by another agent refuses the claim')
      else bad('claimObject must return null when the instance is held by a different agent')
      if (/\{ agent: agentName, tool:/.test(body))
        ok('claims carry the tool that produced them (seam for a future tool→state rule engine)')
      else bad('claim records must carry { agent, tool } — the rule-engine seam (plan §3)')
    }
    // (c) release is holder-only: nobody can give back an instance they don't hold
    const mRel = osrc.match(/function releaseObject\(instanceId, agentName\) \{([\s\S]*?)\n  \}/)
    if (!mRel) bad('objects.js missing releaseObject(instanceId, agentName)')
    else if (!/if \(!held \|\| held\.agent !== agentName\) return false;/.test(mRel[1]))
      bad('releaseObject must only release the holder: !held || held.agent !== agentName → false')
    else ok('release is holder-only (a non-holder cannot release the claim)')
    // (d) the registry is the single arbiter: exactly one write site each
    const nSet = osrc.split('claims.set(').length - 1
    const nDel = osrc.split('claims.delete(').length - 1
    if (nSet === 1 && nDel === 1) ok('claim registry has exactly one claims.set and one claims.delete site (the contract)')
    else bad(`expected exactly 1 claims.set + 1 claims.delete site in objects.js, got ${nSet}/${nDel}`)
    // (e) the read view keeps the legacy toolClaims diagnostics shape
    const mView = osrc.match(/const claimView = \{([\s\S]*?)\n  \};/)
    if (!mView) bad('objects.js missing the claimView read view')
    else if (/has\(instanceId\) \{ return claims\.has\(instanceId\); \}/.test(mView[1])
        && /\[Symbol\.iterator\]\(\)/.test(mView[1]) && /out\.push\(\[id, rec\.agent\]\)/.test(mView[1]))
      ok('claimView is read-only: has() + [id, agent] iteration (QA toolClaims shape preserved)')
    else bad('claimView must expose has() and a [id, agentName] Symbol.iterator')
    // (f) exported on window.OfficeObjects for app.js
    const mExp = osrc.match(/window\.OfficeObjects = \{([\s\S]*?)\n  \};/)
    if (mExp && /ObjectInteraction,/.test(mExp[1]))
      ok('window.OfficeObjects exports ObjectInteraction')
    else bad('window.OfficeObjects must export ObjectInteraction')
    // (g) app.js bridges the contract; toolClaims is the read view, not a second registry
    if (/const objectInteraction = \(window\.OfficeObjects && window\.OfficeObjects\.ObjectInteraction\) \|\| null;/.test(asrc)
        && /const toolClaims = objectInteraction \? objectInteraction\.view : new Map\(\);/.test(asrc))
      ok('app.js bridges ObjectInteraction and derives toolClaims from its read view')
    else bad('app.js must bridge window.OfficeObjects.ObjectInteraction and derive toolClaims from view')
    if (!/toolClaims\.set\(/.test(asrc) && !/toolClaims\.delete\(/.test(asrc) && !/toolClaims\.get\(/.test(asrc))
      ok('app.js never writes or reads toolClaims directly — the contract is the only arbiter')
    else bad('app.js must not call toolClaims.set/delete/get (route through ObjectInteraction)')
    // (h) one claim gate in routeToolStart: the single routing path
    const mRoute = asrc.match(/function routeToolStart\(a, d\) \{([\s\S]*?)\n  \}/)
    if (!mRoute) bad('app.js missing routeToolStart(a, d)')
    else {
      const body = mRoute[1]
      const nClaim = body.split('objectInteraction.claim(').length - 1
      if (nClaim === 1 && /objectInteraction\.claim\(id, a\.def\.name, d\.tool\)/.test(body))
        ok('routeToolStart claims exactly once through the contract (single routing path)')
      else bad(`routeToolStart must contain exactly one objectInteraction.claim(id, a.def.name, d.tool) gate, got ${nClaim}`)
      if (/if \(!claim\) return false;/.test(body) && /objectInteraction\.release\(id, a\.def\.name\);/.test(body))
        ok('routeToolStart returns in-place when the contract refuses, and gives the claim back when unreachable')
      else bad('routeToolStart must early-return on a refused claim and release it on the unreachable branch')
    }
    // (i) releases route through the contract (tool.end + hold expiry via releaseToolClaim)
    const mRTC = asrc.match(/function releaseToolClaim\(agent, toIdle\) \{([\s\S]*?)\n  \}/)
    if (!mRTC) bad('app.js missing releaseToolClaim(agent, toIdle)')
    else if (/if \(objectInteraction\) objectInteraction\.release\(t\.id, agent\.def\.name\);/.test(mRTC[1]))
      ok('releaseToolClaim releases through ObjectInteraction (holder-checked)')
    else bad('releaseToolClaim must release via objectInteraction.release(t.id, agent.def.name)')
    // (j) the QA diagnostics surface keeps its serialized shape
    if (/toolClaims: \(\) => Object\.fromEntries\(toolClaims\)/.test(asrc))
      ok('QA hook toolClaims() still serializes the registry as { instanceId: agentName }')
    else bad('the __officeDebug.toolClaims hook must keep Object.fromEntries(toolClaims)')
  }
}

// 29) T3.1 — render-loop pass (t_8d0aec4c): per-frame allocations cached,
//     materials + geometries shared. The hot pass runs allocation-free:
//     shared geometry/material singletons (contact shadow, role ring, seat
//     markers), pooled label/bubble layout items + collision rects, out-params
//     instead of per-frame literals, element/option caches in the DOM, and
//     change-gated writes. Pure optimization — every contract in sections
//     1–28 still holds verbatim.
{
  // (a) core.js: contact shadows share ONE PlaneGeometry + ONE material
  const csrc = readFileSync(P(`${PKG}/dashboard/web/core.js`), 'utf8')
  const mCS = csrc.match(/function makeContactShadow\([\s\S]*?\n  \}/)
  if (!mCS) bad('core.js missing makeContactShadow')
  else if (!/new THREE\.(PlaneGeometry|MeshBasicMaterial)/.test(mCS[0]) && /_shadowGeo/.test(mCS[0]) && /_shadowMat/.test(mCS[0]))
    ok('makeContactShadow reuses the shared shadow geometry + material (no per-call allocation)')
  else bad('makeContactShadow must build its mesh from the shared _shadowGeo/_shadowMat singletons')
  // (b) agents.js: role ring geometry shared across agents
  const ags2 = readFileSync(P(`${PKG}/dashboard/web/agents.js`), 'utf8')
  const mRR = ags2.match(/function makeRoleRing\(def\) \{[\s\S]*?\n  \}/)
  if (!mRR) bad('agents.js missing makeRoleRing')
  else if (/_roleRingGeo = new THREE\.RingGeometry/.test(mRR[0]) && mRR[0].split('new THREE.RingGeometry').length - 1 === 1 && /Mesh\(\s*_roleRingGeo/.test(mRR[0]))
    ok('makeRoleRing reuses the shared _roleRingGeo (lazy singleton, no per-agent geometry allocation)')
  else bad('makeRoleRing must reuse the cached _roleRingGeo')
  // (c) seats.js: seat marker ring + disc geometries shared
  const ssrc2 = readFileSync(P(`${PKG}/dashboard/web/seats.js`), 'utf8')
  const mSM = ssrc2.match(/function makeSeatMarker\(color\) \{[\s\S]*?\n  \}/)
  if (!mSM) bad('seats.js missing makeSeatMarker')
  else if (/_markerRingGeo = new THREE\.RingGeometry/.test(mSM[0]) && /_markerDiscGeo = new THREE\.CircleGeometry/.test(mSM[0]) &&
           mSM[0].split('new THREE.RingGeometry').length - 1 === 1 && mSM[0].split('new THREE.CircleGeometry').length - 1 === 1 &&
           /Mesh\(\s*_markerRingGeo/.test(mSM[0]) && /Mesh\(\s*_markerDiscGeo/.test(mSM[0]))
    ok('makeSeatMarker reuses the shared marker ring + disc geometries (lazy singletons)')
  else bad('makeSeatMarker must reuse the cached _markerRingGeo/_markerDiscGeo')
  // (d) world.js: footprint helpers take out-params; itemById scans inline
  const wsrc = readFileSync(P(`${PKG}/dashboard/web/world.js`), 'utf8')
  if (/function footprintCenter\(item, out\)/.test(wsrc) && /function itemDimsInto\(type, rot, out\)/.test(wsrc))
    ok('world.js footprint helpers write into caller-supplied out objects')
  else bad('footprintCenter/itemDimsInto must accept an out param (no per-call allocation)')
  const mIB = wsrc.match(/function itemById\(id\) \{[\s\S]*?\n  \}/)
  if (mIB && !/\.find\(/.test(mIB[0]))
    ok('itemById scans layout with an indexed loop (no closure allocation per call)')
  else bad('itemById must not allocate a closure per call (layout.find)')
  // (e) bubbles.js: the layout hot pass is allocation-free
  const bsrc = readFileSync(P(`${PKG}/dashboard/web/bubbles.js`), 'utf8')
  const mVA = bsrc.match(/function visibleAt\(worldPos, out\) \{[\s\S]*?\n    \}/)
  if (mVA && !/return \{/.test(mVA[0]) && /out\.x = L\.x/.test(mVA[0]))
    ok('visibleAt writes into the caller-supplied out object (no per-frame {x,y} literal)')
  else bad('visibleAt must take an out param and never return a fresh literal')
  const mTB = bsrc.match(/function tickBubbles\(agent, dt\) \{[\s\S]*?\n  \}/)
  if (mTB && !/\.map\(|\.\.\./.test(mTB[0]))
    ok('tickBubbles tracks the bubble timer inline (no per-frame map/spread allocation)')
  else bad('tickBubbles must not allocate per frame (.map / spread)')
  const mAP = bsrc.match(/function anchorPass\(\) \{[\s\S]*?\n    \}/)
  if (mAP && !/\.forEach\(|\.filter\(/.test(mAP[0]))
    ok('anchorPass() reuses pooled anchor rows (no per-frame row/list allocation)')
  else bad('anchorPass() must reuse pooled rows — no forEach/filter per frame')
  const mRel2 = bsrc.match(/function relayout\(\) \{[\s\S]*?\n    \}/)
  if (mRel2 && !/\.forEach\(|\.map\(|\.filter\(|new /.test(mRel2[0]))
    ok('relayout() runs collect/place/apply with indexed loops and pools (no per-frame allocation)')
  else bad('relayout() hot pass must be allocation-free (no forEach/map/filter/new)')
  if (/function poolItem\(\)/.test(bsrc) && /function poolRect\(\)/.test(bsrc) && /_itemPool/.test(bsrc) && /_rectPool/.test(bsrc))
    ok('label/bubble layout items + collision rects come from reusable pools')
  else bad('the layout hot pass must pool its items and rects (_itemPool/_rectPool)')
  // (f) app.js: task-paper pass builds one index per frame
  const asrc2 = readFileSync(P(`${PKG}/dashboard/web/app.js`), 'utf8')
  const mUTP = asrc2.match(/function updateTaskPapers\(\) \{[\s\S]*?\n  \}/)
  if (mUTP && /carryIndex\(\)/.test(mUTP[0]) && !/\.forEach\(/.test(mUTP[0]))
    ok('updateTaskPapers builds one carry index per frame and walks agents with an indexed loop')
  else bad('updateTaskPapers must use carryIndex() + an indexed loop (no per-agent carrier lookups)')
  if (/_carryFirst = new Map\(\), _carryCount = new Map\(\)/.test(asrc2) && /_carryFirst\.clear\(\)/.test(asrc2) && /_carryCount\.clear\(\)/.test(asrc2))
    ok('the carry index maps are hoisted and reused (clear + refill, no per-frame Map allocation)')
  else bad('carryIndex must reuse hoisted _carryFirst/_carryCount maps via clear()')
  const mSS = asrc2.match(/function syncShadows\(count\) \{[\s\S]*?\n  \}/)
  if (mSS && /interactableById\('desk'\)/.test(mSS[0]) && /count\.get\(a\.def\.name\)/.test(mSS[0]))
    ok('syncShadows resolves the desk once and reuses the passed carry-count map')
  else bad('syncShadows must take the carry-count map and resolve the desk once')
  // (g) roster.js: state refresh reuses the element map
  const rsrc = readFileSync(P(`${PKG}/dashboard/web/roster.js`), 'utf8')
  const mUR = rsrc.match(/function updateRosterStates\(\) \{[\s\S]*?\n  \}/)
  if (mUR && /rosterEls/.test(mUR[0]) && !/querySelector\(/.test(mUR[0]))
    ok('updateRosterStates reuses the roster element map (no per-frame querySelector)')
  else bad('updateRosterStates must use the rosterEls map instead of per-frame querySelector')
  // (h) ui.js: DOM writes gated on change; crew options sorted once per change
  const usrc = readFileSync(P(`${PKG}/dashboard/web/ui.js`), 'utf8')
  const mUC = usrc.match(/function updateClock\(\) \{[\s\S]*?\n  \}/)
  if (mUC && /_clockSec/.test(mUC[0]))
    ok('updateClock writes the DOM only when the second changes')
  else bad('updateClock must gate textContent writes on the second changing')
  const mRS = usrc.match(/function renderStatusSub\(\) \{[\s\S]*?\n  \}/)
  if (mRS && /_ssSub/.test(mRS[0]) && !/\.forEach\(/.test(mRS[0]))
    ok('renderStatusSub walks agents with an indexed loop and caches the status line')
  else bad('renderStatusSub must cache its rendered strings and use an indexed loop')
  if (/function crewSortedKnown\(\)/.test(usrc))
    ok('the crew dropdown options are sorted once per roster change (crewSortedKnown cache)')
  else bad('crew option sorting must be cached (crewSortedKnown)')
}

// 30) T3.2 — catalog lazy-load + dispose unused GLBs (t_287de362). The
//     blocking boot-time art probe is gone; the manifest is the only sync
//     fetch, model loads are async + deduped in flight, and every placed
//     item owns (and disposes) its per-instance resources — placeholder
//     boxes, screen tints — while shared catalog meshes stay in the cache.
//     Crew GLBs are parse-cached with a retain/release ref count; the last
//     release disposes their geometry/material/texture and evicts the cache.
//     Pure optimization — every contract in sections 1–29 still holds.
{
  const csrc = readFileSync(P(`${PKG}/dashboard/web/catalog.js`), 'utf8')
  // (a) lazy boot: no synchronous art probe, manifest is the only sync XHR
  if (/probeCatalogArt/.test(csrc)) bad('catalog.js must drop the blocking probeCatalogArt boot probe')
  else ok('catalog.js has no blocking boot-time art probe')
  const syncOpens = csrc.match(/\.open\('GET',[^)]*,\s*false\)/g) || []
  if (syncOpens.length === 1 && /catalog\.json/.test(syncOpens[0]))
    ok('catalog.json is the only synchronous fetch (models load lazily)')
  else bad(`catalog.js must have exactly one sync fetch (the manifest), found ${syncOpens.length}`)
  // (b) art-missing fallback now hangs off the lazy load failure
  if (/if \(!mesh\) \{ CATALOG_ART_OK = false; noteArtMissing\(\); return; \}/.test(csrc) && /function noteArtMissing\(\)/.test(csrc))
    ok('the placeholder fallback fires when a lazy model load fails (noteArtMissing, warn-once)')
  else bad('buildModelItem must set CATALOG_ART_OK=false + noteArtMissing() on load failure')
  // (c) in-flight dedupe: N items of one type share ONE request; failures retry
  if (/if \(MODEL_PENDING\[entry\.obj\]\) return MODEL_PENDING\[entry\.obj\]/.test(csrc) &&
      /MODEL_PENDING\[entry\.obj\] = pending/.test(csrc) &&
      (csrc.match(/delete MODEL_PENDING\[entry\.obj\]/g) || []).length === 2 &&
      /if \(MODEL_CACHE\[entry\.obj\]\) return Promise\.resolve\(MODEL_CACHE\[entry\.obj\]\)/.test(csrc))
    ok('loadModel dedupes in-flight requests per model type and clears the cache-hit path')
  else bad('loadModel must dedupe via MODEL_PENDING (delete on both settle paths) + cache fast path')
  // (d) per-instance resources are tagged, shared catalog meshes are not
  for (const needle of [
    'INSTANCE_DISPOSABLE.add(body.geometry)', 'INSTANCE_DISPOSABLE.add(bodyMat)',
    'INSTANCE_DISPOSABLE.add(cap.geometry)', 'INSTANCE_DISPOSABLE.add(capMat)',
    'INSTANCE_DISPOSABLE.add(tinted)',
  ]) {
    if (csrc.includes(needle)) ok(`catalog.js tags ${needle}`)
    else bad(`catalog.js must ${needle} (placeholder + screen-tint resources are instance-owned)`)
  }
  // (e) disposeInstance exists, is exported, and ONLY disposes tagged resources
  const mDI = csrc.match(/function disposeInstance\(root\) \{[\s\S]*?\n  \}/)
  if (!mDI) bad('catalog.js missing disposeInstance')
  else if (/disposeInstance: disposeInstance/.test(csrc) &&
           /if \(o\.geometry && INSTANCE_DISPOSABLE\.has\(o\.geometry\)\) o\.geometry\.dispose\(\)/.test(mDI[0]) &&
           !/o\.geometry\.dispose\(\)/.test(mDI[0].replace(/if \(o\.geometry && INSTANCE_DISPOSABLE\.has\(o\.geometry\)\) o\.geometry\.dispose\(\)/, '')))
    ok('disposeInstance disposes only INSTANCE_DISPOSABLE-tagged resources (shared meshes survive)')
  else bad('disposeInstance must be exported and guard every dispose on INSTANCE_DISPOSABLE.has()')
  // (f) the placeholder is disposed when the real model swaps it in
  if (/ph\.parent\.remove\(ph\);\s*\n\s*disposeInstance\(ph\)/.test(csrc))
    ok('the placeholder group is disposed at model-swap time (no leak when art exists)')
  else bad('buildModelItem must disposeInstance(ph) after removing the placeholder')
  // (g) crew.js: parse cache + ref-counted retain/release
  const crsrc = readFileSync(P(`${PKG}/dashboard/web/crew.js`), 'utf8')
  if (/var LOADED = \{\}/.test(crsrc) && /if \(hit\) return Promise\.resolve\(hit\.model\)/.test(crsrc) &&
      /LOADED\[url\] = \{ model: model, refs: 0 \}/.test(crsrc))
    ok('Crew.load parses once per URL and hands the cached model to later loads')
  else bad('Crew.load must cache parsed models in LOADED (hit -> resolve the cached model)')
  if (/global\.Crew = \{ load: load, retain: retain, release: release, parseGLB: parseGLB \}/.test(crsrc))
    ok('Crew exports retain/release alongside load/parseGLB')
  else bad('Crew must export retain + release')
  if (/entry\.refs--;\s*\n\s*if \(entry\.refs <= 0\) \{\s*\n\s*delete LOADED\[url\];\s*\n\s*disposeModel\(model\)/.test(crsrc))
    ok('Crew.release evicts the cache entry and disposes the model only at refs <= 0')
  else bad('Crew.release must decrement refs and dispose + evict only when the count hits zero')
  if (/function disposeModel\(model\)/.test(crsrc) && /o\.geometry\.dispose\(\)/.test(crsrc) &&
      /m\.map && m\.map\.dispose/.test(crsrc) && /m\.dispose\(\)/.test(crsrc))
    ok('Crew disposal frees geometry, material and texture (the GLB payload)')
  else bad('disposeModel must dispose geometry + material + map')
  // (h) app.js: applied looks are retained through the AvatarBuilder seam;
  //     swaps release the previous handle (t_d3ca6e34 — the seam owns the
  //     Crew ref-counting; app.js only tracks which handle an agent wears).
  //     Updated for look schema v2 (t_4e60a3e0): builds take the resolved v2
  //     look document, and uninstalled handles are disposed (no owned-part
  //     leak when an agent already wears crew).
  const asrc3 = readFileSync(P(`${PKG}/dashboard/web/app.js`), 'utf8')
  if (/window\.AvatarBuilder\.build\(resolved\.look\)/.test(asrc3) &&
      /if \(!a\.crew && applyCrewModel\(a, handle\.model, resolved\.look\.base\)\) \{\s*\n\s*a\.crewLookSig[^;]*;\s*\n\s*handle\.retain\(\);\s*\n\s*crewHandles\.set\(a, handle\);\s*\n\s*\} else \{\s*\n\s*handle\.dispose\(\);/.test(asrc3))
    ok('loadCrew builds each look through AvatarBuilder, retains every handle it applies, and disposes uninstalled ones')
  else bad('loadCrew must AvatarBuilder.build(resolved.look) + handle.retain() + crewHandles.set() on every successful apply, and handle.dispose() otherwise')
  if (/const prevHandle = crewHandles\.get\(agent\)/.test(asrc3) &&
      /if \(!applyCrewModel\(agent, handle\.model, resolved\.look\.base\)\) \{ handle\.dispose\(\); return; \}/.test(asrc3) &&
      /if \(prevHandle && prevHandle\.model === handle\.model\) \{ handle\.dispose\(\); return; \}/.test(asrc3) &&
      /handle\.retain\(\);\s*\n\s*if \(prevHandle\) prevHandle\.release\(\);\s*\n\s*crewHandles\.set\(agent, handle\)/.test(asrc3))
    ok('applyAgentCrew retains the new handle, releases the previous one on a swap, and disposes never-installed handles')
  else bad('applyAgentCrew must retain the applied handle and release the previous handle via crewHandles')
  // (i) world.js: furniture removal disposes the item's instance resources
  const wsrc = readFileSync(P(`${PKG}/dashboard/web/world.js`), 'utf8')
  const mRFG = wsrc.match(/function removeFurnitureGroup\(id\) \{[\s\S]*?\n  \}/)
  if (mRFG && /OL\.catalog\.disposeInstance\(rec\.group\)/.test(mRFG[0]))
    ok('removeFurnitureGroup disposes the removed item\'s instance resources')
  else bad('removeFurnitureGroup must call OL.catalog.disposeInstance(rec.group)')
}
// 31) T3.3 — occlusion raycast throttle + label fade culling (t_4e8028eb;
//     numbered 31 because unmerged T3.2 owns section 30). The wall raycast now
//     runs behind a movement-keyed cache in OL.bubbles: a cache hit requires
//     the camera position, the anchor position (within OCCL_EPS — sub-pixel at
//     label depth) and the wall-transform version (wallVersion() bumps once per
//     frame when any wall matrixWorld or the wall count changed) to all match
//     the last check, so a static scene raycasts once and any movement re-resolves.
//     Anchor rows carry the pooled per-slot caches (label/bubble) and a fade-cull
//     flag; distance-faded anchors (fadeOp(d) <= 0.01) are culled before
//     projection + raycast. The fade ramp is shared via fadeOp(). No behavior
//     change: hits require every raycast input unchanged, and culled anchors are
//     hidden by the collectors exactly as before.
{
  const bf = `${PKG}/dashboard/web/bubbles.js`
  if (!existsSync(P(bf))) bad(`missing ${bf}`)
  else {
    const bsrc = readFileSync(P(bf), 'utf8')
    if (/function occludedThrottled\(worldPos\)/.test(bsrc) && /function newOcc\(\)/.test(bsrc) && /function wallVersion\(\)/.test(bsrc))
      ok('occlusion raycasts run behind the movement-keyed throttle cache (occludedThrottled + newOcc + wallVersion)')
    else bad('the wall raycast must be throttled via occludedThrottled with pooled cache slots (newOcc) + wall transform versioning (wallVersion)')
    const mTh = bsrc.match(/function occludedThrottled\(worldPos\) \{[\s\S]*?\n    \}/)
    if (mTh && /camera\.position/.test(mTh[0]) && /Math\.abs\(worldPos\.x - c\.x\) <= OCCL_EPS/.test(mTh[0]) && /c\.wallVer === _wallVer/.test(mTh[0]) && /occludedByWall\(worldPos\)/.test(mTh[0]))
      ok('the throttle cache keys on camera + anchor position + wall version and owns the single raycast call site')
    else bad('occludedThrottled must key the cache on camera.position, worldPos (OCCL_EPS) and the wall version, and call occludedByWall exactly once')
    if (/occ: \[newOcc\(\), newOcc\(\)\]/.test(bsrc) && /cull: false/.test(bsrc))
      ok('anchor rows carry pooled per-slot occlusion caches + a fade-cull flag (allocated once, reused)')
    else bad('anchorRow must allocate the per-slot occlusion cache once (occ: [newOcc(), newOcc()]) and a cull flag')
    const mPass = bsrc.match(/function anchorPass\(\) \{[\s\S]*?\n    \}/)
    if (mPass && /_wallVer = wallVersion\(\);/.test(mPass[0]) && /_occRow = row;/.test(mPass[0]) && /_occSlot = 0;/.test(mPass[0]) && /_occSlot = 1;/.test(mPass[0]))
      ok('anchorPass refreshes the wall version once per frame and selects the cache slot per anchor (label, then bubble)')
    else bad('anchorPass must run wallVersion() once per frame and set _occRow/_occSlot around the visibleAt calls')
    if (/row\.cull = fadeOp\(a\._labelDist\) <= 0\.01;/.test(bsrc))
      ok('distance-faded anchors are flagged for culling before projection + raycast')
    else bad('anchorPass must cull faded anchors via row.cull = fadeOp(a._labelDist) <= 0.01')
    const mVA = bsrc.match(/function visibleAt\(worldPos, out\) \{[\s\S]*?\n    \}/)
    if (mVA && /_occRow && _occRow\.cull/.test(mVA[0]) && /occludedThrottled\(worldPos\)/.test(mVA[0]))
      ok('visibleAt short-circuits culled anchors and resolves occlusion through the throttle')
    else bad('visibleAt must return null for culled rows and raycast via occludedThrottled')
    const nFade = bsrc.split('let op = fadeOp(d);').length - 1
    if (/function fadeOp\(d\)/.test(bsrc) && nFade === 2)
      ok('the label fade ramp is shared (fadeOp) by both collectors and the anchor cull')
    else bad('collectLabel + collectBubbles must share the fade ramp via fadeOp(d) (got ' + nFade + ' call sites)')
  }
}

// 32) Feature #2 prototype — rule engine behind a feature flag (t_e7855b0f):
//     dashboard/web/rules.js (window.OfficeRules) implements the frozen design
//     spec (docs/design/future-features-2-rule-engine.md, commit 4da8ae6)
//     against an injected, duck-typed state provider — no dependency on #1a's
//     types or on OfficeObjects. The evaluation hook is wired into the existing
//     routing gates (routeToolStart after claim, endToolCall before release)
//     and the walk-branch application point (seek.enter), and every path is
//     flag-gated: OfficeRules.enabled ships false, so with the flag off every
//     gate takes today's default path byte-for-byte.
{
  const rf = `${PKG}/dashboard/web/rules.js`
  const apc = `${PKG}/dashboard/web/app.js`
  const agc = `${PKG}/dashboard/web/agents.js`
  const ihx = `${PKG}/dashboard/web/index.html`
  const sampleP = 'docs/design/tool-rules.sample.json'
  if (!existsSync(P(rf))) bad(`missing ${rf}`)
  else {
    const rsrc = readFileSync(P(rf), 'utf8')
    // (a) syntax
    try { execFileSync('node', ['--check', P(rf)], { stdio: 'pipe' }); ok('rules.js passes node --check') }
    catch (e) { bad('rules.js must pass node --check: ' + e.message) }
    // (b) ships OFF by default (§5.6)
    if (/enabled: false,/.test(rsrc)) ok('OfficeRules.enabled ships false (flag off by default, §5.6)')
    else bad('rules.js must ship OfficeRules.enabled = false (prototype flag default off)')
    // (c) no #1a / OfficeObjects coupling — the provider is injected, duck-typed (§7)
    if (!/window\.OfficeObjects/.test(rsrc)) ok('rules.js never references window.OfficeObjects — no dependency on #1a or the concrete state model (§7)')
    else bad('rules.js must not reference window.OfficeObjects — the state provider must be injected (design spec §7)')
    if (/function setProvider\(/.test(rsrc) && /typeof p\.can_transition === 'function'/.test(rsrc)) ok('state provider seam: setProvider() duck-types the injected provider (§7)')
    else bad('rules.js must expose setProvider() accepting any object with a can_transition function')
    // (d) evaluate is pure: no set_state inside the engine itself — writing
    //     stays with the routing layer (§5.3); only the TEST-ONLY memory
    //     provider defines a set_state op.
    const mEval = rsrc.match(/function evaluateInner\(ctx\) \{[\s\S]*?\n  \}/)
    const mDecide = rsrc.match(/function decide\(r, ctx\) \{[\s\S]*?\n  \}/)
    const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
    if (mEval && mDecide && !/set_state/.test(stripComments(mEval[0])) && !/set_state/.test(stripComments(mDecide[0])))
      ok('evaluate/decide never call set_state — evaluation is pure (§5.3)')
    else bad('evaluate/decide must not reference set_state (pure evaluation, §5.3)')
    // (e) script order: after objects.js, before app.js (§8)
    if (existsSync(P(ihx))) {
      const hsrc = readFileSync(P(ihx), 'utf8')
      const iObj = hsrc.indexOf('<script src="objects.js"></script>')
      const iRules = hsrc.indexOf('<script src="rules.js"></script>')
      const iApp = hsrc.indexOf('<script src="app.js"></script>')
      if (iObj !== -1 && iRules > iObj && iApp > iRules) ok('index.html loads rules.js after objects.js and before app.js')
      else bad('index.html must load rules.js between objects.js and app.js (§8)')
    } else bad(`missing ${ihx}`)
    // (f) runtime smoke in a bare vm (no OfficeObjects, no DOM, no XHR): the
    //     sample table loads, flag-off is a silent noop, and an armed engine
    //     fires the sample seated→active rule via the TEST-ONLY provider.
    if (existsSync(P(sampleP))) {
      const warns = []
      const box = { console: { warn(m) { warns.push(String(m)); }, info() {}, error() {}, log() {} } }
      box.window = box
      vm.createContext(box)
      try {
        vm.runInContext(rsrc, box, { filename: 'rules.js' })
        const RR = box.window.OfficeRules
        const res = RR.configure(readFileSync(P(sampleP), 'utf8'))
        if (res.status === 'loaded' && res.ruleCount === 4) ok('vm smoke: the sample rule table loads (4 rules)')
        else bad('vm smoke: docs/design/tool-rules.sample.json must load as 4 rules (got ' + res.status + '/' + res.ruleCount + ')')
        const off = RR.evaluate({ phase: 'start', tool: 'terminal', objectKey: 'computer', currentState: 'idle', agentState: 'seated' })
        if (off.kind === 'noop' && off.reason === 'flag-off' && warns.length === 0) ok('vm smoke: flag-off evaluation is a silent noop (§5.6)')
        else bad('vm smoke: with the flag off, evaluate must return a silent {noop, flag-off}')
        RR.enabled = true
        RR.setProvider(RR.createMemoryProvider({
          instances: { 7: { objectKey: 'computer', state: 'idle' } },
          vocabularies: { computer: ['idle', 'interacting', 'active'] },
          edges: { computer: { idle: ['interacting', 'active'] } }
        }))
        const armed = RR.evaluate({ phase: 'start', tool: 'terminal', objectKey: 'computer', currentState: 'idle', agentState: 'seated' })
        if (armed.kind === 'transition' && armed.state === 'active' && armed.ruleId === 'desk-pc-seated-busy') ok('vm smoke: armed engine fires the sample seated→active rule (§3.4)')
        else bad('vm smoke: armed evaluation must fire desk-pc-seated-busy → active (got ' + JSON.stringify(armed) + ')')
        if (box.OfficeObjects === undefined) ok('vm smoke: rules.js runs with no OfficeObjects and no DOM in scope')
        else bad('vm smoke: rules.js must not require OfficeObjects/DOM at runtime')
      } catch (e) { bad('vm smoke threw: ' + e.message) }
    } else bad(`missing ${sampleP}`)
  }
  // (g) app.js gate wiring: start hook after the claim, end hook before the
  //     release, both try/catch-wrapped (§5.1/§5.5/§6.3); the walk branch
  //     stashes the outcome on toolInst.ruleState (§5.4).
  if (!existsSync(P(apc))) bad(`missing ${apc}`)
  else {
    const asrc = readFileSync(P(apc), 'utf8')
    const mRoute = asrc.match(/function routeToolStart\(a, d\) \{([\s\S]*?)\n  \}/)
    if (!mRoute) bad('app.js missing routeToolStart(a, d)')
    else {
      const body = mRoute[1]
      const iClaim = body.indexOf('if (!claim) return false;')
      const iHook = body.indexOf('window.OfficeRules.evaluate(')
      if (iClaim !== -1 && iHook > iClaim) ok('start gate: the rule hook runs after the claim succeeds (§5.1)')
      else bad('routeToolStart must evaluate rules after the claim gate (§5.1)')
      if (/let ruleState = null;/.test(body) && /if \(ro && ro\.kind === 'transition'\) ruleState = ro\.state;/.test(body)) ok('start gate: only a transition outcome changes the applied state')
      else bad('routeToolStart must derive ruleState solely from a transition outcome')
      if (/\{ id, tool: d\.tool, label, moved: false, ruleState \}/.test(body) && (body.match(/\{ id, tool: d\.tool, label, moved: true, ruleState \}/g) || []).length === 2) ok('start gate: the outcome is stashed on toolInst.ruleState on every branch (§5.4)')
      else bad('toolInst records must carry ruleState on the seated and both walk-branch forms (§5.4)')
      // Composed fallback (t_3d47e4ef): a null ruleState no longer hardcodes
      // 'interacting' — the data-driven tool-edge resolver decides, with
      // 'interacting' kept only as its defensive tail for legacy recipes.
      if (/if \(ruleState != null\) \{/.test(body)
          && /ruleState !== ruleCurState\) window\.OfficeObjects\.setState\(id, ruleState\);/.test(body)
          && /routeStateForTool\(id, d\.tool\)/.test(body)) ok("seated branch: rule outcome wins, else data-driven tool edge, else 'interacting' (composed priority, t_3d47e4ef)")
      else bad("the seated branch must compose: ruleState non-null -> apply/hold; null -> routeStateForTool(id, d.tool) fallback")
    }
    const mEnd = asrc.match(/function endToolCall\(a, d\) \{([\s\S]*?)\n  \}/)
    if (!mEnd) bad('app.js missing endToolCall(a, d)')
    else {
      const body = mEnd[1]
      const iHook = body.indexOf('window.OfficeRules.evaluate(')
      const iRel = body.indexOf('releaseToolClaim(a, ruleState == null);')
      if (iHook !== -1 && iRel !== -1 && iHook < iRel) ok('end gate: rules are evaluated while the claim is still held, release follows (§5.5)')
      else bad('endToolCall must evaluate before releasing, via releaseToolClaim(a, ruleState == null)')
      if (/if \(ruleState != null && window\.OfficeObjects && window\.OfficeObjects\.stateOf\(t\.id\) != null\)/.test(body) && /if \(ruleState !== cur\) window\.OfficeObjects\.setState\(t\.id, ruleState\);/.test(body)) ok('end gate: a transition replaces the release-to-idle; a hold applies nothing (§5.3/§5.5)')
      else bad('endToolCall must apply the rule state after release and skip holds')
    }
    const nCatch = (asrc.split('[rules] engine error (start gate)').length - 1) + (asrc.split('[rules] engine error (end gate)').length - 1)
    if (nCatch === 2 && /catch \(err\) \{\n      console\.warn\('\[rules\] engine error/.test(asrc)) ok('both gates wrap evaluation in try/catch with a [rules] warning (§6.3)')
    else bad('both rule hooks must be try/catch-wrapped, warning "[rules] engine error" (§6.3)')
  }
  // (h) agents.js: the walk-branch application point reads the stash (§5.4)
  if (!existsSync(P(agc))) bad(`missing ${agc}`)
  else {
    const gsrc = readFileSync(P(agc), 'utf8')
    // Composed fallback (t_3d47e4ef): ruleState wins when set; otherwise the
    // data-driven tool-edge resolver decides (same as the seated path).
    if (/const rs = agent\.toolInst \? agent\.toolInst\.ruleState : undefined;/.test(gsrc)
        && /window\.OfficeObjects\.setState\(goal\.id, rs\);/.test(gsrc)
        && /routeStateForTool\(goal\.id, agent\.toolInst\.tool\)/.test(gsrc))
      ok('seek.enter: ruleState wins, else data-driven tool edge, else interacting at the arrival point (§5.4, composed with t_3d47e4ef)')
    else bad('agents.js seek.enter must compose: rs non-null -> setState(rs); else routeStateForTool(goal.id, agent.toolInst.tool) fallback')
  }
}

// 33) Persona entity — slice A (t_ee0813ee): the user persona is a
//     first-class agent record (def.persona = true) spawned through the SAME
//     spawnAgent path, so cell occupancy, the claim registry (cellClaimed /
//     nearestFreeUnclaimed), the per-frame separation pass and the bubble/label
//     layout all include it with zero duplicated logic. Autonomous routing is
//     excluded (intentFor returns null; seat assignment refuses personas), and
//     a roster CHANGED diff never despawns it (spec gap G4). Formalizes the
//     slice-A contracts of docs/specs/persona-walkto.md.
{
  const af = `${PKG}/dashboard/web/agents.js`
  if (!existsSync(P(af))) bad(`missing ${af}`)
  else {
    const asrc = readFileSync(P(af), 'utf8')
    // (a) spawnPersona exists, is exported, and delegates to spawnAgent
    const mSP = asrc.match(/function spawnPersona\(def, opts\) \{[\s\S]*?\n  \}/)
    if (!mSP) bad('agents.js missing spawnPersona(def, opts)')
    else {
      if (/spawnPersona,/.test(asrc)) ok('OL.agents exports spawnPersona')
      else bad('OL.agents must export spawnPersona')
      if (/const pdef = Object\.assign\(\{\}, def \|\| \{\}, \{ persona: true \}\);/.test(mSP[0]) &&
          /const agent = spawnAgent\(pdef, agents\.length, opts\.cell \|\| null\);/.test(mSP[0]) &&
          /agent\.persona = true;/.test(mSP[0]) && /agents\.push\(agent\);/.test(mSP[0]))
        ok('spawnPersona stamps persona: true, spawns via the shared spawnAgent path and joins the agents array')
      else bad('spawnPersona must stamp persona: true, call spawnAgent(pdef, agents.length, cell), set agent.persona and push onto agents')
    }
    // (b) spawnAgent accepts an exact requested cell (persona placement)
    //     without losing the nearest-free-unclaimed contract (section 14 pin)
    if (/function spawnAgent\(def, i, requested\)/.test(asrc) &&
        /const nominal = \(requested && !isBlocked\(requested\.cx, requested\.cz\)\)/.test(asrc) &&
        /nearestFreeUnclaimed\(nominal\.cx, nominal\.cz\)/.test(asrc))
      ok('spawnAgent(def, i, requested) honours an exact persona cell and still places on the nearest free unclaimed cell')
    else bad('spawnAgent must take the requested cell and keep the nearestFreeUnclaimed placement')
    // (c) personas have no autonomous routing (command-driven position only)
    const mIntent = asrc.match(/function intentFor\(agent\) \{[\s\S]*?\n  \}/)
    if (mIntent && /if \(agent\.def\.persona\) return null;/.test(mIntent[0]))
      ok('intentFor refuses personas (no seat/sofa/door routing)')
    else bad('intentFor must return null for persona entities')
  }
  // (d) a roster CHANGED diff never despawns a persona (spec gap G4)
  const rsrc = readFileSync(P(`${PKG}/dashboard/web/roster.js`), 'utf8')
  const mSync = rsrc.match(/function syncAgentsToRoster\(defs\) \{[\s\S]*?\n  \}/)
  if (mSync && /if \(agents\[i\]\.def\.persona\) continue;/.test(mSync[0]))
    ok('syncAgentsToRoster skips personas in the despawn diff (G4)')
  else bad('syncAgentsToRoster must never despawn persona entities (roster.js guard)')
  // (e) seat assignment refuses personas (no role-group chair inheritance)
  const ssrc = readFileSync(P(`${PKG}/dashboard/web/seats.js`), 'utf8')
  const mSIA = ssrc.match(/function seatItemForAgent\(agent\) \{[\s\S]*?\n  \}/)
  const mRAK = ssrc.match(/function resolveAgentKey\(input\) \{[\s\S]*?\n  \}/)
  if (mSIA && /agent\.def\.persona\) return null;/.test(mSIA[0]))
    ok('seatItemForAgent returns null for personas')
  else bad('seatItemForAgent must refuse persona entities')
  if (mRAK && /if \(a\.def\.persona\) return null;/.test(mRAK[0]))
    ok('resolveAgentKey refuses a persona name (seats cannot target the user)')
  else bad('resolveAgentKey must return null for persona names')
  // (f) the debug bridge can spawn and inspect the persona
  const apc = readFileSync(P(`${PKG}/dashboard/web/app.js`), 'utf8')
  if (/spawnPersona: \(def, cell\) => OL\.agents\.spawnPersona\(def, cell \? \{ cell \} : null\)/.test(apc) &&
      /persona: \(\) => agents\.find\(a => a\.def\.persona\) \|\| null,/.test(apc))
    ok('app.js debug bridge exposes spawnPersona + persona inspection')
  else bad('the __officeDebug bridge must expose spawnPersona and a persona inspector')
}

// 34) Walk-to command (t_b035f4c6) — a user click/target directs an agent:
//     OL.agents.walkTo(agent, destination) takes a {cx,cz} cell (the shape the
//     A* module expects) or an entity-referenceable target (a `cells` footprint,
//     T2.3 convention — walks to the nearest adjacent approach cell). The agent
//     transitions into the registered walking state via the behavior registry
//     (setBehavior → roam → state 'walking'); the goal carries kind:'walk' so
//     arriveAtGoal's walk branch clears it on arrival. Failures (unreachable /
//     claimed / off-grid / invalid) return {ok:false, reason} and leave the
//     agent in its prior state — strict A* (findPath, no fallbackPath), no
//     retries. Destination exclusivity runs through the Separation claim
//     registry (cellClaimed); a held tool claim is released on retarget (G8);
//     seated agents stand via the seats seam. app.js wires empty-floor clicks
//     (selected agent + ground-plane raycast → worldToCell → walkTo) and a
//     __hermes QA hook; pathfinding.js exports the approach-cell helpers.
{
  const af = `${PKG}/dashboard/web/agents.js`
  if (!existsSync(P(af))) bad(`missing ${af}`)
  else {
    const asrc = readFileSync(P(af), 'utf8')
    const mWT = asrc.match(/function walkTo\(agent, destination\) \{[\s\S]*?\n  \}/)
    if (mWT) ok('agents.js defines the walkTo command entry (walkTo)')
    else bad('agents.js must define function walkTo(agent, destination)')
    if (/^\s{4}walkTo,$/m.test(asrc)) ok('walkTo is exported from OL.agents')
    else bad('OL.agents must export walkTo')
    if (mWT) {
      const wt = mWT[0]
      if (/OL\.pathfinding\.findPath\(\{ cx: agent\.cx, cz: agent\.cz \}, c\)/.test(wt) && !/fallbackPath\(|pathFor\(/.test(wt))
        ok('walkTo paths with strict A* (findPath) — no silent nearest-reachable degrade')
      else bad('walkTo must path via OL.pathfinding.findPath without a fallbackPath/pathFor degrade')
      if (/OL\.pathfinding\.cellClaimed\(c\.cx, c\.cz, agent\)/.test(wt))
        ok('walkTo validates destinations against the Separation claim registry (goal exclusivity)')
      else bad('walkTo must refuse claimed cells via OL.pathfinding.cellClaimed')
      if (/candidates = OL\.pathfinding\.adjacentCells\(cx, cz\)/.test(wt))
        ok('a blocked-cell destination resolves to adjacent approach cells')
      else bad('walkTo must resolve blocked destinations via OL.pathfinding.adjacentCells')
      if (/OL\.pathfinding\.adjacentCellsToTarget\(destination\)/.test(wt))
        ok('entity-referenceable targets resolve to footprint approach cells (T2.3 convention)')
      else bad('walkTo must resolve entity targets via OL.pathfinding.adjacentCellsToTarget')
      if (/OL\.seats\.standUpOnSeatLoss\(agent\)/.test(wt))
        ok('seated agents stand up through the seats seam before walking')
      else bad('walkTo must stand seated agents up via OL.seats.standUpOnSeatLoss')
      if (/agent\.walkGoal = \{[^}]*kind: 'walk' \}/.test(wt) && /setBehavior\(agent, 'roam'\)/.test(wt))
        ok('the walk installs as a registered kind:walk goal through the behavior registry (roam → walking)')
      else bad('walkTo must install walkGoal kind:walk and enter the walking state via setBehavior(roam)')
      if (/return \{ ok: false, reason: '(unreachable|claimed|offgrid|no-destination|invalid-agent)' \}/.test(wt))
        ok('failures return {ok:false, reason} (unreachable/claimed/offgrid/invalid) — no ad-hoc flags')
      else bad('walkTo must report failures as {ok:false, reason: ...}')
    }
    const mSD = asrc.match(/function standDownFromWalk\(agent\) \{[\s\S]*?\n  \}/)
    if (mSD && /if \(agent\.toolInst\) releaseToolClaim\(agent, true\)/.test(mSD[0]) && /agent\.pendingGoal = null/.test(mSD[0]))
      ok('stand-down releases a held tool claim and clears pendingGoal (user command supersedes tool routing, G8)')
    else bad('standDownFromWalk must releaseToolClaim(agent, true) and clear pendingGoal')
    const mAG = asrc.match(/function arriveAtGoal\(agent, goal\) \{[\s\S]*?\n  \}/)
    if (mAG && /if \(goal\.kind === 'walk'\)/.test(mAG[0]) && /agent\.walkGoal = null/.test(mAG[0]) && /setBehavior\(agent, 'idle'\)/.test(mAG[0]))
      ok('arriveAtGoal clears the walk goal and returns the agent to idle on arrival')
    else bad('arriveAtGoal must handle kind:walk goals — clear walkGoal and setBehavior(idle)')
  }
  const pf = `${PKG}/dashboard/web/pathfinding.js`
  if (!existsSync(P(pf))) bad(`missing ${pf}`)
  else {
    const psrc = readFileSync(P(pf), 'utf8')
    if (/adjacentCellsToTarget: adjacentCellsToTarget,/.test(psrc) && /targetCells: targetCells,/.test(psrc))
      ok('pathfinding.js exports the approach-cell helpers (adjacentCellsToTarget, targetCells)')
    else bad('pathfinding.js must export adjacentCellsToTarget + targetCells for walk-to targets')
  }
  const ap = `${PKG}/dashboard/web/app.js`
  if (!existsSync(P(ap))) bad(`missing ${ap}`)
  else {
    const src = readFileSync(P(ap), 'utf8')
    if (/const walkTo = OL\.agents\.walkTo;/.test(src) && /const worldToCell = OL\.core\.worldToCell;/.test(src))
      ok('app.js bridges walkTo + worldToCell')
    else bad('app.js must bridge OL.agents.walkTo and OL.core.worldToCell')
    if (/const floorPlane = new THREE\.Plane\(new THREE\.Vector3\(0, 1, 0\), 0\);/.test(src) &&
        /raycaster\.ray\.intersectPlane\(floorPlane, floorHit\)/.test(src) &&
        /const cell = worldToCell\(floorHit\.x, floorHit\.z\);/.test(src) &&
        /const res = walkTo\(sel, cell\);/.test(src))
      ok('empty-floor clicks with a selected agent raycast the ground plane and issue walkTo(sel, cell)')
    else bad('the pointerup handler must wire empty-floor clicks via floorPlane → worldToCell → walkTo(sel, cell)')
    if (/WALKTO_FAIL_TEXT\[res\.reason\]/.test(src))
      ok('a refused walk-to command shows a failure bubble (WALKTO_FAIL_TEXT)')
    else bad('a failed walkTo must surface a bubble via WALKTO_FAIL_TEXT[res.reason]')
    if (/walkTo: \(name, dest\) => \{/.test(src) && /interactableById\(Number\(dest\.itemId\)\) \|\| itemById\(Number\(dest\.itemId\)\)/.test(src))
      ok('__hermes exposes a walkTo QA hook resolving cell or {itemId} targets')
    else bad('__hermes must expose walkTo(name, dest) resolving {itemId} via interactableById/itemById')
  }
}

// 35) AvatarBuilder seam (t_d3ca6e34) — appearance construction behind one
//     interface. avatar-builder.js (window.AvatarBuilder) owns build(look) ->
//     AvatarHandle with retain/release/dispose lifetime; the first
//     implementation (MonolithicGLBAvatarBuilder) wraps the existing Crew.load
//     path unchanged, so no call site loads a GLB directly anymore. The look
//     config (v1) expresses only WHICH predefined look (`base`); reserved keys
//     (palette/attachments/build/kind) are warn-once-ignored so a future
//     part-based builder can slot in via register/use without call-site edits.
{
  const abF = `${PKG}/dashboard/web/avatar-builder.js`
  if (!existsSync(P(abF))) bad(`missing ${abF} (the AvatarBuilder seam)`)
  else {
    const absrc = readFileSync(P(abF), 'utf8')
    // seam interface: build + builder registry + handle lifecycle
    for (const [needle, label] of [
      ['function normalizeLook', 'normalizeLook (v1 look config: base only)'],
      ['var RESERVED_LOOK_KEYS', 'reserved look keys (palette/attachments/build/kind)'],
      ['var MonolithicGLBAvatarBuilder', 'MonolithicGLBAvatarBuilder (wraps the existing load path)'],
      ['function makeHandle', 'makeHandle (AvatarHandle: retain/release/dispose)'],
      ['function register', 'register (builder slot-in)'],
      ['global.AvatarBuilder = {', 'window.AvatarBuilder export'],
    ]) {
      if (absrc.includes(needle)) ok(`avatar-builder.js defines ${label}`)
      else bad(`avatar-builder.js missing ${label}`)
    }
    if (/retain: function \(\) \{ refs\+\+; return global\.Crew\.retain\(model\); \}/.test(absrc) &&
        /dispose: function \(\) \{\s*\n\s*while \(refs > 0\) \{ refs--; global\.Crew\.release\(model\); \}/.test(absrc))
      ok('the handle tracks its own refs: retain delegates to Crew, dispose destroys all of them')
    else bad('AvatarHandle must retain via Crew.retain and dispose by releasing every ref it holds')
    if (/var CREW_DIR = 'assets\/crew\/';/.test(absrc) && /global\.Crew\.load\(url\)/.test(absrc))
      ok('the monolithic builder owns the assets/crew/ URL convention and the single Crew.load call')
    else bad('MonolithicGLBAvatarBuilder must own CREW_DIR + Crew.load (the URL knowledge moved out of app.js)')
    // the seam is DOCUMENTED: header explains the interface + modular implementation
    if (/THE SEAM INTERFACE/.test(absrc) && /HOW A MODULAR BUILDER WOULD IMPLEMENT THE SEAM/.test(absrc))
      ok('the seam interface carries the doc block (interface + how a modular builder implements it)')
    else bad('avatar-builder.js must document the seam interface and the modular-builder implementation path')
  }
  // index.html: the seam loads after crew.js (it wraps Crew) and before app.js
  {
    const ih2 = readFileSync(P(`${PKG}/dashboard/web/index.html`), 'utf8')
    const iCrew = ih2.indexOf('src="crew.js"')
    const iAb = ih2.indexOf('src="avatar-builder.js"')
    const iApp2 = ih2.indexOf('src="app.js"')
    if (iCrew > -1 && iAb > iCrew && iApp2 > iAb) ok('index.html loads avatar-builder.js after crew.js and before app.js')
    else bad('index.html must load avatar-builder.js after crew.js (wraps Crew) and before app.js (uses the seam)')
  }
  // NO call site loads a GLB directly: with comments stripped, Crew.load( may
  // appear in exactly TWO files — the seam's builders (avatar-builder.js and
  // the modular avatar-look-builder.js); crew.js only DEFINES it (its doc
  // comment mentions the name, hence the comment strip).
  {
    const webDir = P('dashboard/web')
    const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1')
    const seamBuilders = new Set(['avatar-builder.js', 'avatar-look-builder.js'])
    const offenders = []
    for (const f of readdirSync(webDir).filter((n) => n.endsWith('.js'))) {
      const code = stripComments(readFileSync(join(webDir, f), 'utf8'))
      if (/Crew\.load\(/.test(code) && !seamBuilders.has(f)) offenders.push(f)
    }
    if (!offenders.length) ok('no call site loads a GLB directly — Crew.load lives only in the seam builders (crew.js defines the loader)')
    else bad(`these files still call Crew.load directly: [${offenders.join(', ')}] — route them through AvatarBuilder`)
    // app.js keeps no crew URL construction of its own (the catalog manifest
    // fetch is config, not a GLB load, and stays)
    const appSrc2 = stripComments(readFileSync(P(`${PKG}/dashboard/web/app.js`), 'utf8'))
    if (!/CREW_DIR/.test(appSrc2) && !/assets\/crew\/' \+/.test(appSrc2))
      ok('app.js no longer constructs crew GLB URLs (CREW_DIR moved into the seam)')
    else bad('app.js must not build assets/crew/ GLB URLs anymore (AvatarBuilder owns the convention)')
    const buildCalls = (appSrc2.match(/window\.AvatarBuilder\.build\(resolved\.look\)/g) || []).length
    if (buildCalls === 2)
      ok('app.js routes both load paths (boot batch + live swap) through AvatarBuilder.build(resolved.look) with v2 look documents')
    else bad(`app.js loadCrew/applyAgentCrew must call window.AvatarBuilder.build(resolved.look) (found ${buildCalls} call site(s))`)
  }
}

// 33) Look schema v2 (t_4e60a3e0) — composable avatar appearance data on
//     top of the AvatarBuilder seam. look-schema.js owns the v2 document
//     ({version, base, hair:{style,color}, accessories:[{slot,item}],
//     build:{variant,height,bulk}}), validation, canonical serialization,
//     and the predefined setup looks; avatar-look-builder.js
//     (ModularAvatarBuilder) renders them through the seam and registers as
//     the DEFAULT builder; app.js resolves each agent's look and persists
//     the first-start migration (deterministic predefined-setup assignment,
//     never random, never clobbering an unreadable overlay).
{
  for (const f of ['look-schema.js', 'avatar-look-builder.js']) {
    if (!existsSync(P(`dashboard/web/${f}`))) bad(`missing dashboard/web/${f}`)
  }
  // The schema module runs headless (no DOM needed) — exercise it for real.
  if (existsSync(P('dashboard/web/look-schema.js'))) {
    const sandbox = { console: { warn() {} } }
    sandbox.window = sandbox
    sandbox.globalThis = sandbox
    vm.runInContext(readFileSync(P('dashboard/web/look-schema.js'), 'utf8'), vm.createContext(sandbox))
    const LS = sandbox.window.LookSchema
    if (!LS) bad('look-schema.js must define window.LookSchema')
    else {
      if (LS.VERSION === 2) ok('look schema version is 2')
      else bad(`look schema VERSION must be 2 (got ${LS.VERSION})`)
      const names = Object.keys(LS.SETUPS)
      if (names.length >= 3 && names.length <= 6) ok(`predefined setups: ${names.length} (3-6 required)`)
      else bad(`expected 3-6 predefined setups (got ${names.length})`)
      const cat = JSON.parse(readFileSync(P('dashboard/web/assets/crew/catalog.json'), 'utf8'))
      const catNames = cat.models.map((m) => m.name)
      for (const n of names) {
        const s = LS.SETUPS[n]
        if (!s || s.version !== 2 || typeof s.base !== 'string') { bad(`setup ${n} is not a valid v2 doc`); continue }
        if (catNames.indexOf(s.base) < 0) bad(`setup ${n} base "${s.base}" is not in the crew catalog`)
        if (JSON.stringify(LS.normalize(s)) !== JSON.stringify(s)) bad(`setup ${n} is not in canonical form (normalize changes it)`)
        if (LS.serialize(LS.parse(LS.serialize(s))) !== LS.serialize(s)) bad(`setup ${n} fails serialize/parse round-trip`)
      }
      const covered = catNames.filter((b) => names.some((k) => LS.SETUPS[k] && LS.SETUPS[k].base === b))
      if (covered.length === catNames.length && catNames.length >= 5)
        ok(`setups cover the full current cast as bases (${covered.join(', ')})`)
      else bad(`every catalog model must be some setup's base (covered ${covered.length}/${catNames.length})`)
      // First-start mapping determinism: same role -> same doc regardless of index.
      if (JSON.stringify(LS.setupDoc('coder', 0)) === JSON.stringify(LS.setupDoc('coder', 7)) &&
          LS.setupDoc('coder', 0).base === 'Byte')
        ok('setupDoc is a stable role -> setup mapping (index-independent)')
      else bad('setupDoc must map roles to predefined setups deterministically')
      if (JSON.stringify(LS.setupDoc('nobody', 3)) === JSON.stringify(LS.setupDoc('nobody', 3)))
        ok('unknown role falls back deterministically (index cycle, never random)')
      else bad('unknown-role fallback must be deterministic')
      // Validation fail-soft: unusable documents are rejected, never half-applied.
      if (LS.normalize({ version: 3, base: 'Byte' }) === null &&
          LS.normalize({ version: 2 }) === null &&
          LS.normalize(null) === null)
        ok('normalize rejects version drift / missing base / null')
      else bad('normalize must reject unusable documents (never half-apply a look)')
      const messy = LS.normalize({
        version: 2, base: 'Byte',
        hair: { style: 'nope', color: 'zzz' },
        accessories: [{ slot: 'Nowhere', item: 'cap' }, { slot: 'Head', item: 'cap' }, 'junk'],
        build: { variant: 'wide', height: 'tall', bulk: 2.5 },
        extra: 'ignored',
      })
      if (messy && messy.hair.style === 'default' && messy.hair.color === null &&
          messy.accessories.length === 1 && messy.accessories[0].slot === 'Head' && messy.accessories[0].item === 'cap' &&
          messy.build.variant === 'standard' && messy.build.height === 1 && messy.build.bulk === 1.15 &&
          messy.extra === undefined)
        ok('normalize degrades unknown values fail-soft (defaults, clamps, skips, drops extras)')
      else bad('normalize must degrade unknown field values fail-soft')
      const custom = { version: 2, base: 'Nova', hair: { style: 'bun', color: '#abc' },
        accessories: [{ slot: 'Torso', item: 'tie' }], build: { variant: 'slim', height: 0.9, bulk: 1 } }
      const cn = LS.normalize(custom)
      if (cn && cn.hair.color === '#aabbcc' &&
          LS.serialize(LS.parse(LS.serialize(cn))) === LS.serialize(cn))
        ok('custom look doc: #rgb expands to #rrggbb; canonical serialization round-trips byte-identically')
      else bad('custom look doc must round-trip through serialize/parse unchanged')
    }
  }
  // Modular builder: registers into the seam as default, owns the part tables.
  if (existsSync(P('dashboard/web/avatar-look-builder.js'))) {
    const alsrc = readFileSync(P('dashboard/web/avatar-look-builder.js'), 'utf8')
    for (const [needle, label] of [
      ['var ModularAvatarBuilder', 'ModularAvatarBuilder'],
      ['register(ModularAvatarBuilder', 'registration into the AvatarBuilder seam'],
      ['asDefault: true', 'modular builder is the seam default'],
      ['var HAIR_PLACEHOLDERS', 'hair placeholder part table'],
      ['var ACCESSORY_PLACEHOLDERS', 'accessory part registry'],
      ['function recolorTexel', 'palette texel recolor (hair color)'],
      ['targetHeight', 'build.height -> handle targetHeight'],
    ]) {
      if (alsrc.includes(needle)) ok(`avatar-look-builder.js defines ${label}`)
      else bad(`avatar-look-builder.js missing ${label}`)
    }
  }
  // index.html load order: crew < seam < schema < store < modular builder < app
  {
    const ih = readFileSync(P('dashboard/web/index.html'), 'utf8')
    const order = ['crew.js', 'avatar-builder.js', 'look-schema.js', 'look-store.js', 'avatar-look-builder.js', 'app.js']
      .map((s) => ih.indexOf(`src="${s}"`))
    let ordered = order.every((ix) => ix > -1)
    for (let i = 1; i < order.length && ordered; i++) if (!(order[i] > order[i - 1])) ordered = false
    if (ordered) ok('index.html loads crew.js < avatar-builder.js < look-schema.js < look-store.js < avatar-look-builder.js < app.js')
    else bad('index.html must load look-schema.js + look-store.js + avatar-look-builder.js between avatar-builder.js and app.js')
  }
  // agents.js honors the look build height (additive to the 1.8 m norm).
  {
    const ags = readFileSync(P('dashboard/web/agents.js'), 'utf8')
    if (/const target = model\.targetHeight \|\| 1\.8;/.test(ags) && /inst\.scale\.setScalar\(target \/ h\)/.test(ags))
      ok('applyCrewModel normalizes to model.targetHeight (1.8 m when absent) — look build.height is live')
    else bad('applyCrewModel must scale by model.targetHeight || 1.8')
  }
  // look-store.js: overlay persistence (localStorage, version-guarded,
  // never clobbers an unreadable overlay, debounced writes).
  if (existsSync(P('dashboard/web/look-store.js'))) {
    const lssrc = readFileSync(P('dashboard/web/look-store.js'), 'utf8')
    if (lssrc.includes("'hermes-office-look-v1'")) ok('look-store.js owns the overlay storage key (hermes-office-look-v1)')
    else bad('look-store.js must own the hermes-office-look-v1 storage key')
    for (const [needle, label] of [
      ['function load()', 'overlay load'],
      ['doc.version !== global.LookSchema.VERSION', 'version guard (drift -> untouchable)'],
      ['untouchable = true', 'unreadable-overlay protection (never clobber)'],
      ['function save()', 'overlay save'],
      ['function queueSave()', 'debounced save queue'],
      ['function flushSave()', 'pagehide flush'],
      ['global.LookSchema.normalize(doc.assignments[k])', 'per-document validation on load'],
      ['function resolveLook(', 'look resolution layer (overlay -> setup -> legacy pick)'],
      ['LS.setupDoc(opts.role, opts.index)', 'deterministic first-start migration'],
      ['assignments[opts.key] = doc', 'migration result stored for persistence'],
      ['queueSave();', 'migration result persisted (debounced)'],
    ]) {
      if (lssrc.includes(needle)) ok(`look-store.js has ${label}`)
      else bad(`look-store.js missing ${label}`)
    }
  } else bad('missing dashboard/web/look-store.js (overlay persistence module)')
  // app.js: look resolution wiring + first-start migration + seam call sites.
  {
    const app3 = readFileSync(P('dashboard/web/app.js'), 'utf8')
    for (const [needle, label] of [
      ['LookStore.load()', 'overlay load at boot'],
      ['LookStore.flushSave', 'pagehide flush wiring'],
      ['function lookForAgent', 'look resolution wrapper (feeds LookStore.resolveLook)'],
      ['LookStore.resolveLook({', 'resolution + first-start migration delegated to the store'],
      ['legacyPick: crewAssignmentFor(a)', 'legacy v1 base pick fed into resolution'],
      ['catalogNames: crewCatalogNames', 'catalog guard fed into resolution'],
      ['lookForAgent(a, i)', 'boot pass resolves looks'],
      ['agent.crewLookSig', 'rendered-look signature tracking (v2 field changes re-render)'],
    ]) {
      if (app3.includes(needle)) ok(`app.js has ${label}`)
      else bad(`app.js missing ${label}`)
    }
  }
  // The schema is documented.
  if (existsSync(P('docs/LOOK-SCHEMA.md'))) {
    const doc = readFileSync(P('docs/LOOK-SCHEMA.md'), 'utf8')
    if (/version/i.test(doc) && /hair/i.test(doc) && /accessories/i.test(doc) && /build/i.test(doc))
      ok('docs/LOOK-SCHEMA.md documents the schema (version/hair/accessories/build)')
    else bad('docs/LOOK-SCHEMA.md must document every schema dimension')
  } else bad('missing docs/LOOK-SCHEMA.md (the schema must be documented)')
}

// 36) Telemetry event schema v2 (t_58d30051) — dashboard/web/telemetry.js
// (OL.telemetry) is the canonical event schema for the §7 stat cards: syntax,
// load order (after source.js, before app.js), fixture schema-version stamp,
// and a vm smoke — v1 events normalize to v2-complete records and
// round-trip byte-identically.
{
  const tel = 'dashboard/web/telemetry.js'
  if (!existsSync(P(tel))) bad(`missing ${P(tel)}`)
  else {
    try { execFileSync('node', ['--check', P(tel)], { stdio: 'pipe' }); ok('node --check dashboard/web/telemetry.js') }
    catch (e) { bad(`node --check dashboard/web/telemetry.js: ${(e.stderr || e.message).toString().trim()}`) }
  }
  // load order: after source.js (the event model), before app.js (producers)
  {
    const html = readFileSync(P('dashboard/web/index.html'), 'utf8')
    const iSrc = html.indexOf('src="source.js"')
    const iTel = html.indexOf('src="telemetry.js"')
    const iApp = html.indexOf('src="app.js"')
    if (iTel > -1 && iSrc > -1 && iTel > iSrc && iApp > iTel) ok('index.html loads telemetry.js after source.js and before app.js')
    else bad('index.html must load telemetry.js after source.js (event model) and before app.js (producers/consumers)')
  }
  // the fixture stream is stamped schema v2 and exercises the new event types
  {
    const fx = `${PKG}/dashboard/web/fixtures/hermes-sample.json`
    try {
      const doc = JSON.parse(readFileSync(P(fx), 'utf8'))
      if (doc.meta && doc.meta.schema_version === 2) ok('fixture meta.schema_version is 2')
      else bad('fixture meta.schema_version must be 2 (telemetry event schema v2)')
      const types = (doc.events || []).map((e) => e.type)
      if (types.includes('usage.snapshot') && types.includes('agent.steps')) ok('fixture exercises the v2 event types (usage.snapshot, agent.steps)')
      else bad('fixture must exercise the v2 event types usage.snapshot + agent.steps')
    } catch (e) { bad(`${fx} invalid JSON: ${e.message}`) }
  }
  // vm smoke: v1 event -> v2-complete record, byte-identical round-trip
  {
    const sandbox = { console: { log: () => {}, warn: () => {}, error: () => {} } }
    sandbox.window = sandbox
    vm.createContext(sandbox)
    vm.runInContext(readFileSync(P('dashboard/web/telemetry.js'), 'utf8'), sandbox, { filename: 'telemetry.js' })
    const T = sandbox.window.OL && sandbox.window.OL.telemetry
    if (!T) bad('telemetry.js must expose OL.telemetry')
    else {
      if (T.EVENT_SCHEMA_VERSION === 2) ok('OL.telemetry reports schema version 2')
      else bad(`OL.telemetry.EVENT_SCHEMA_VERSION must be 2, got ${T.EVENT_SCHEMA_VERSION}`)
      const v1 = { type: 'tool.end', ts: 12600, data: { name: 'Bo', tool: 'terminal' } }
      const n = T.normalizeEvent(v1)
      if (n && n.data.duration_ms === null && n.data.session_id === null && n.data.name === 'Bo') {
        ok('v1 tool.end normalizes to a v2-complete record (defaults filled, originals kept)')
      } else bad(`normalize of v1 tool.end wrong: ${JSON.stringify(n)}`)
      if (JSON.stringify(T.parseEvent(T.serializeEvent(v1))) === JSON.stringify(v1)) ok('v1 event round-trips byte-identically')
      else bad('v1 event must round-trip byte-identically through serialize/parse')
      const r = T.validateEvent(v1)
      if (r.ok && r.errors.length === 0) ok('v1 event validates under schema v2')
      else bad(`v1 event must validate under v2: ${JSON.stringify(r)}`)
      if (typeof T.usageTotals === 'function' && typeof T.actorOf === 'function' &&
          typeof T.taskDurationMs === 'function' && typeof T.toolDurationMs === 'function') {
        ok('typed accessors exposed (actorOf/usageTotals/taskDurationMs/toolDurationMs)')
      } else bad('telemetry.js must expose the typed accessors')
    }
  }
}

// 37) Telemetry emitter wiring (t_77fad746) — the schema fields from §36 are
// populated by real producers: bus-level step_index stamping in source.js,
// task lifecycle diff (task.started/completed), tool session_id/duration_ms +
// open TTL, usage.snapshot polling, agent step counter (agents.js) + milestone
// emitter (app.js), and the emit passthrough on both adapters.
{
  // comment stripper: small state machine (line/block comments + string
  // literals). The naive regex pair breaks on `/api/*` inside a line comment.
  const stripComments = (s) => {
    let out = ''
    let i = 0
    let mode = 'code'
    while (i < s.length) {
      const c = s[i]
      const d = s[i + 1]
      if (mode === 'code') {
        if (c === '/' && d === '/') { mode = 'line'; i += 2; continue }
        if (c === '/' && d === '*') { mode = 'block'; i += 2; continue }
        if (c === "'" || c === '"' || c === '`') { mode = c === '`' ? 'tpl' : (c === "'" ? 'sq' : 'dq'); out += c; i++; continue }
        out += c; i++
      } else if (mode === 'line') {
        if (c === '\n') { mode = 'code'; out += c }
        i++
      } else if (mode === 'block') {
        if (c === '*' && d === '/') { mode = 'code'; i += 2; continue }
        if (c === '\n') out += c
        i++
      } else {
        out += c
        if (c === '\\') { out += s[i + 1] || ''; i += 2; continue }
        if ((mode === 'sq' && c === "'") || (mode === 'dq' && c === '"') || (mode === 'tpl' && c === '`')) mode = 'code'
        i++
      }
    }
    return out
  }
  const src = 'dashboard/web/source.js'
  const ags = 'dashboard/web/agents.js'
  const app = 'dashboard/web/app.js'
  for (const f of [src, ags, app]) {
    try { execFileSync('node', ['--check', P(f)], { stdio: 'pipe' }); ok(`node --check ${f}`) }
    catch (e) { bad(`node --check ${f}: ${(e.stderr || e.message).toString().trim()}`) }
  }
  {
    const s = stripComments(readFileSync(P(src), 'utf8'))
    // bus-level step_index stamping: every counter-bearing emit is stamped
    if (/function stampStepIndex/.test(s) && /stampStepIndex\(ev\)/.test(s))
      ok('source.js bus stamps step_index at the single emit chokepoint')
    else bad('source.js must stamp step_index inside makeBus().emit (no emitter path left unstamped)')
    if (/fieldsFor\(ev\.type\)/.test(s)) ok('stampStepIndex consults the telemetry catalog (fieldsFor)')
    else bad('stampStepIndex must gate on OL.telemetry.fieldsFor(ev.type)')
    // task lifecycle diff (R4)
    if (/function emitTaskLifecycleEvents/.test(s) && /emitTaskLifecycleEvents\(live\)/.test(s))
      ok('source.js diffs board polls and emits task lifecycle events')
    else bad('refreshTasksAsync must diff prev vs new task states (emitTaskLifecycleEvents)')
    if (/run_started_at/.test(s) && /duration_ms/.test(s)) ok('lifecycle events carry run_started_at + duration_ms')
    else bad('task lifecycle events must carry run_started_at and duration_ms')
    // tool events (R2): session_id, write-time duration, open TTL
    if (/session_id: sessIdField/.test(s)) ok('tool.start/tool.end carry session_id (joinable to /api/sessions)')
    else bad('tool events must carry session_id')
    if (/TOOL_OPEN_TTL_MS/.test(s) && /duration_ms: dur/.test(s)) ok('tool.ends carry write-time duration_ms; stale opens expire via TTL')
    else bad('tool derivation needs TOOL_OPEN_TTL_MS sweep + duration_ms at write time')
    // usage.snapshot (R3)
    if (/function refreshUsageSnapshots/.test(s) && /usage\.snapshot/.test(s))
      ok('source.js polls session rows and emits usage.snapshot')
    else bad('usage.snapshot emitter missing (audit R3)')
    if (/refreshUsageSnapshots\(\);/.test(s) && /setInterval\(refreshUsageSnapshots/.test(s))
      ok('usage polling wired into startPolling')
    else bad('refreshUsageSnapshots must be called once at start + on an interval')
    // emit passthrough (P8) on BOTH adapters
    const emitPassthru = (s.match(/emit: function \(ev\) \{ bus\.emit\(ev\); \}/g) || []).length
    if (emitPassthru >= 2) ok('both adapters expose the emit passthrough (audit P8)')
    else bad(`both adapters must expose emit passthrough (found ${emitPassthru})`)
  }
  {
    const a = stripComments(readFileSync(P(ags), 'utf8'))
    if (/_steps: 0/.test(a)) ok('agents.js initializes the per-agent step counter')
    else bad('spawnAgent must initialize agent._steps')
    if (/agent\._steps = \(agent\._steps \|\| 0\) \+ 1/.test(a)) ok('roam.update counts one step per waypoint reached')
    else bad('AgentBehavior.roam.update must increment agent._steps on waypoint arrival')
    if (/if \(!agent\.persona\) agent\._steps/.test(a)) ok('persona movement excluded from the step counter')
    else bad('the step counter must skip personas (user-driven movement)')
    if (/const STEP_MILESTONE_EVERY = \d+/.test(a) && /function stepMilestones/.test(a))
      ok('agents.js owns the agent.steps milestone emitter (R5 producer)')
    else bad('agents.js must define STEP_MILESTONE_EVERY + stepMilestones (agent.steps producer)')
  }
  {
    const ap = stripComments(readFileSync(P(app), 'utf8'))
    if (/OL\.agents\.stepMilestones\(agents\)/.test(ap)) ok('app.js loop drives the agent.steps milestone emitter')
    else bad('loop() must call OL.agents.stepMilestones(agents) (audit R5 wiring)')
    if (/window\.source\.emit\(ev\)/.test(ap)) ok('debug emitEvent routes through the source bus when present')
    else bad('window.__office debug emitEvent must prefer window.source.emit (audit P8)')
  }
  {
    const t = 'tests/telemetry-emitters.test.mjs'
    if (!existsSync(P(t))) bad(`missing ${P(t)} (emitter wiring test suite)`)
    else {
      try { execFileSync('node', ['--check', P(t)], { stdio: 'pipe' }); ok(`node --check ${t}`) }
      catch (e) { bad(`node --check ${t}: ${(e.stderr || e.message).toString().trim()}`) }
    }
  }
}

// 38) Avatar designer UI (t_e1e08d55) — the look editor: hair style/color,
//     registry-driven accessories, build presets + height/bulk sliders,
//     live preview through the seam, save/cancel/reset semantics, and
//     schema validation so invalid combinations can never be persisted.
//     The pure controller (look-designer.js) is vm-exercised; the store's
//     setLook gate, the app.js bridges and the index.html wiring are pinned.
{
  // (a) Pure controller — run for real next to the schema module.
  if (existsSync(P('dashboard/web/look-designer.js'))) {
    const sandbox = { console: { warn() {} } }
    sandbox.window = sandbox
    sandbox.globalThis = sandbox
    vm.runInContext(readFileSync(P('dashboard/web/look-schema.js'), 'utf8'), vm.createContext(sandbox))
    vm.runInContext(readFileSync(P('dashboard/web/look-designer.js'), 'utf8'), vm.createContext(sandbox))
    const LD = sandbox.window.LookDesigner
    const LS = sandbox.window.LookSchema
    if (!LD) bad('look-designer.js must define window.LookDesigner')
    else {
      if (LD.open(null) !== null) bad('open(null) must return null')
      if (LD.open({ base: 'Byte' }) !== null) bad('open() must reject documents without a v2 version')
      const slots = { cap: 'Head', glasses: 'Head', tie: 'Torso' }
      const base = LS.setupDoc('coder', 0)
      const s = LD.open(base, { accessorySlots: slots })
      if (!s) bad('open() must return a session for a valid baseline')
      else {
        if (JSON.stringify(s.baseline) !== JSON.stringify(base)) bad('open() must normalize the baseline')
        if (LD.isDirty(s)) bad('a fresh session must not be dirty')
        // hair style vocabulary
        if (!LD.setHairStyle(s, 'bun') || s.draft.hair.style !== 'bun') bad('setHairStyle must accept schema styles')
        if (LD.setHairStyle(s, 'mohawk') || s.draft.hair.style !== 'bun') bad('setHairStyle must reject styles outside HAIR_STYLES')
        // hair color: null = baked, strings survive candidate() normalization
        LD.setHairColor(s, '#ff8800')
        if (s.draft.hair.color !== '#ff8800') bad('setHairColor must store the color')
        LD.setHairColor(s, null)
        if (s.draft.hair.color !== null) bad('setHairColor(null) must mean baked')
        // accessories: registry slot, add/remove, unknown items rejected
        if (!LD.toggleAccessory(s, 'cap')) bad('toggleAccessory must add registry items')
        if (!LD.hasAccessory(s, 'cap') || s.draft.accessories[0].slot !== 'Head') bad('toggled accessory must carry the registry slot')
        if (!LD.toggleAccessory(s, 'cap') || LD.hasAccessory(s, 'cap')) bad('toggleAccessory must remove again')
        if (LD.toggleAccessory(s, 'top-hat')) bad('toggleAccessory must reject items outside the registry')
        // build: presets, sliders with clamping + validation
        if (!LD.setBuildVariant(s, 'broad') || s.draft.build.variant !== 'broad') bad('setBuildVariant must accept schema presets')
        if (LD.setBuildVariant(s, 'huge')) bad('setBuildVariant must reject unknown presets')
        if (!LD.setScale(s, 'height', 1.1) || s.draft.build.height !== 1.1) bad('setScale must accept in-range values')
        if (!LD.setScale(s, 'height', 9) || s.draft.build.height !== LS.MAX_SCALE) bad('setScale must clamp above MAX_SCALE')
        if (!LD.setScale(s, 'bulk', -3) || s.draft.build.bulk !== LS.MIN_SCALE) bad('setScale must clamp below MIN_SCALE')
        if (LD.setScale(s, 'bulk', 'abc')) bad('setScale must reject non-numeric values')
        if (LD.setScale(s, 'width', 1)) bad('setScale must reject unknown axes')
        if (!LD.isDirty(s)) bad('editing the draft must flip isDirty')
        const cand = LD.candidate(s)
        if (!cand || !LS.normalize(cand)) bad('candidate() must return a schema-normalized document')
        // validateForPersist: catalog gate (while the draft still carries the
        // setup base — the resets below move it to the fallback model)
        const v = LD.validateForPersist(s, ['Byte', 'Pixel'])
        if (!v.ok) bad(`validateForPersist must accept catalog bases (${v.reason})`)
        const v2 = LD.validateForPersist(s, ['Nobody'])
        if (v2.ok) bad('validateForPersist must reject bases outside the catalog')
        if (!LD.validateForPersist(s, null).ok) bad('validateForPersist must allow unresolved catalogs')
        // resetToPredefined: same role -> clean again; different baseline -> dirty
        if (!LD.resetToPredefined(s, 'coder', 0)) bad('resetToPredefined must succeed for a known role')
        if (JSON.stringify(s.draft) !== JSON.stringify(LS.setupDoc('coder', 0))) bad('reset must install the predefined setup document')
        if (LD.isDirty(s)) bad('reset to the baseline setup must leave the session clean')
        if (!LD.resetToPredefined(s, 'nobody', 0)) bad('resetToPredefined must fall back for an unknown role')
        const custom = LS.normalize({ version: 2, base: 'Byte', hair: { style: 'long', color: '#123456' }, accessories: [], build: { variant: 'broad', height: 1.05, bulk: 1 } })
        const s2 = LD.open(custom, { accessorySlots: slots })
        LD.resetToPredefined(s2, 'coder', 0)
        if (JSON.stringify(s2.draft) === JSON.stringify(custom)) bad('reset must replace a custom draft')
        if (!LD.isDirty(s2)) bad('reset must leave the session dirty when the baseline differs from the setup')
        ok('look-designer.js: pure controller vm-exercised (schema-gated editing, clamping, reset, validation)')
      }
    }
  } else bad('missing dashboard/web/look-designer.js')

  // (b) LookStore.setLook — the confirm-path gate, vm-exercised with a
  //     localStorage stub: valid docs persist, invalid docs and bases the
  //     catalog does not know are refused, untouchable overlays refuse.
  if (existsSync(P('dashboard/web/look-store.js'))) {
    const store = {}
    let timerId = 0
    const sandbox = {
      console: { warn() {} },
      localStorage: {
        getItem: (k) => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v) },
      },
      setTimeout: () => ++timerId, clearTimeout: () => {},
    }
    sandbox.window = sandbox
    sandbox.globalThis = sandbox
    vm.runInContext(readFileSync(P('dashboard/web/look-schema.js'), 'utf8'), vm.createContext(sandbox))
    vm.runInContext(readFileSync(P('dashboard/web/look-store.js'), 'utf8'), vm.createContext(sandbox))
    const Store = sandbox.window.LookStore
    const LS = sandbox.window.LookSchema
    if (!Store) bad('look-store.js must define window.LookStore')
    else {
      if (typeof Store.setLook !== 'function') bad('LookStore must export setLook')
      else {
        const doc = LS.setupDoc('coder', 0)
        if (!Store.setLook('Alice', doc, ['Byte', 'Pixel'])) bad('setLook must accept a valid doc with a known base')
        Store.flushSave()
        const written = store['hermes-office-look-v1']
        if (!written || JSON.parse(written).assignments.Alice.base !== 'Byte') bad('setLook must persist the doc through flushSave')
        if (Store.setLook('Alice', { version: 2, base: 'Nobody' }, ['Byte'])) bad('setLook must refuse bases outside the catalog')
        if (Store.setLook('Alice', { base: 'Byte' }, ['Byte'])) bad('setLook must refuse invalid docs')
        if (Store.setLook('', doc, ['Byte'])) bad('setLook must refuse empty keys')
        if (!Store.setLook('Alice', doc, null)) bad('setLook must allow unresolved catalogs')
        // untouchable overlay (drifted version) refuses setLook
        store['hermes-office-look-v1'] = JSON.stringify({ version: 9, assignments: {} })
        const sb2 = {
          console: { warn() {} },
          localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v) } },
          setTimeout: () => ++timerId, clearTimeout: () => {},
        }
        sb2.window = sb2; sb2.globalThis = sb2
        vm.runInContext(readFileSync(P('dashboard/web/look-schema.js'), 'utf8'), vm.createContext(sb2))
        vm.runInContext(readFileSync(P('dashboard/web/look-store.js'), 'utf8'), vm.createContext(sb2))
        sb2.window.LookStore.load()
        if (sb2.window.LookStore.setLook('Alice', LS.setupDoc('coder', 0), ['Byte']) !== null) bad('setLook must refuse on untouchable overlays')
        ok('look-store.js: setLook gate vm-exercised (persist + validation + untouchable refusal)')
      }
    }
  } else bad('missing dashboard/web/look-store.js')

  // (c) The DOM layer + wiring.
  const a34 = readFileSync(P('dashboard/web/app.js'), 'utf8')
  const u34 = readFileSync(P('dashboard/web/ui.js'), 'utf8')
  const h34 = readFileSync(P(`${PKG}/dashboard/web/index.html`), 'utf8')
  if (existsSync(P('dashboard/web/avatar-designer.js'))) {
    const dsrc = readFileSync(P('dashboard/web/avatar-designer.js'), 'utf8')
    const needles = [
      ['OL.designer = {', 'designer namespace'],
      ['function open(', 'open entry point'],
      ['function cancel(', 'cancel path'],
      ['function save(', 'save path'],
      ['function reset(', 'reset-to-setup path'],
      ['function isOpen(', 'isOpen for the Esc handler'],
      ['LD().validateForPersist', 'persist-time schema + catalog validation'],
      ['deps.previewLook', 'live-preview bridge into the scene'],
      ['deps.commitLook', 'confirm bridge into the store'],
      ['deps.restoreLook', 'discard bridge into the scene'],
      ['function runPreview(', 'seq-guarded preview scheduling'],
    ]
    for (const [needle, what] of needles) {
      if (dsrc.includes(needle)) ok(`avatar-designer.js: ${what}`)
      else bad(`avatar-designer.js missing ${what}`)
    }
  } else bad('missing dashboard/web/avatar-designer.js')

  const lssrc2 = readFileSync(P('dashboard/web/look-store.js'), 'utf8')
  if (lssrc2.includes('function setLook(') && lssrc2.includes('setLook: setLook')) ok('look-store.js: setLook export present')
  else bad('look-store.js missing setLook')

  if (a34.includes('function previewAgentLook(') && a34.includes('function commitAgentLook(') && a34.includes('function restoreAgentLook(') && a34.includes('OL.designer.init({')) ok('app.js: designer bridges + init block wired')
  else bad('app.js missing designer bridges')
  if (/OL\.designer\.isOpen\(\)/.test(a34)) ok('app.js: Esc closes the designer before rail-nav handling')
  else bad('app.js keydown does not handle the designer Esc case')
  if (u34.includes('designer-btn') && u34.includes('openDesigner = d.openDesigner') && u34.includes('openDesigner(selectedAgent)')) ok('ui.js: designer-btn wiring present')
  else bad('ui.js missing designer-btn wiring')

  // Script order: the designer modules load before app.js.
  const ldIdx = h34.indexOf('look-designer.js')
  const adIdx = h34.indexOf('avatar-designer.js')
  const apIdx = h34.indexOf('src="app.js"')
  if (ldIdx > 0 && adIdx > 0 && ldIdx < apIdx && adIdx < apIdx) ok('index.html loads the designer modules before app.js')
  else bad('index.html must load look-designer.js + avatar-designer.js before app.js')
  if (h34.includes('id="designer-btn"') && h34.includes('id="designer"')) ok('index.html: designer button + panel DOM present')
  else bad('index.html missing designer button/panel DOM')
}

// 39) User-created object types (t_3d47e4ef): the merged catalog is the only
//     type vocabulary. objects.js owns the user namespace (own localStorage
//     key, origin marker on every record, CRUD + save-time validation, built-ins
//     never clobbered) and the data-driven tool-routing resolver; the routing
//     path resolves target/release states from the recipe instead of hardcoded
//     names; the editor's tool dropdown resolves from the whole catalog.
{
  const osrc = readFileSync(P(`${PKG}/dashboard/web/objects.js`), 'utf8')
  const asrc = readFileSync(P(`${PKG}/dashboard/web/app.js`), 'utf8')
  const gsrc = readFileSync(P(`${PKG}/dashboard/web/agents.js`), 'utf8')
  const uisrc = readFileSync(P(`${PKG}/dashboard/web/ui.js`), 'utf8')
  // (a) the user-type catalog surface is exported on window.OfficeObjects
  const mExp = osrc.match(/window\.OfficeObjects = \{([\s\S]*?)\n  \};/)
  if (!mExp) bad('objects.js must export window.OfficeObjects')
  else {
    const need = ['routeStateForTool,', 'userTypeKey:', 'userTypeKeys,', 'userTypeDef,',
      'userTypes,', 'validateUserType,', 'createUserType,', 'duplicateUserType,',
      'updateUserType,', 'deleteUserType,']
    const missing = need.filter((s) => !mExp[1].includes(s))
    if (!missing.length) ok('objects.js exports the user-type catalog surface (CRUD + validation + routing resolver)')
    else bad('objects.js is missing user-type exports: ' + missing.join(', '))
  }
  // (b) own namespace + origin marker (built-ins are a separate namespace)
  if (/const userTypesNamespace =/.test(osrc) && /origin: \(origin === 'user'\) \? 'user' : 'builtin'/.test(osrc))
    ok('user types live in their own namespace with an origin marker on every record')
  else bad('objects.js must define userTypesNamespace and mark user records origin:"user"')
  // (c) save-time validation: unique id / ≥1 state / frame refs / tool links
  const mVal = osrc.match(/function validateUserType\(key, def, opts\) \{[\s\S]*?\n  \}/)
  if (!mVal) bad('objects.js must define validateUserType(key, def, opts)')
  else {
    const vbody = mVal[0]
    if (/built-ins are never clobbered/.test(vbody) && /at least one state/.test(vbody)
        && /frameCycle/.test(vbody) && /non-empty strings/.test(vbody) && /declared state/.test(vbody))
      ok('validateUserType enforces unique id, ≥1 state, valid frame refs and valid tool links')
    else bad('validateUserType must check id uniqueness, ≥1 state, frame refs and tool links')
  }
  // (d) every write path validates first (create/update share applyUserChange)
  const mApply = osrc.match(/function applyUserChange\(key, def, opts\) \{[\s\S]*?\n  \}/)
  if (mApply && /const v = validateUserType\(key, def, opts\);/.test(mApply[0])
      && /function createUserType\(key, def\) \{ return applyUserChange\(key, def, null\); \}/.test(osrc))
    ok('create/update go through one validated write path (applyUserChange)')
  else bad('createUserType/updateUserType must validate through applyUserChange before writing')
  // (e) built-ins are protected: create rejects collisions, delete refuses
  //     built-in keys, update refuses non-user keys
  if (/is a built-in object type — built-ins are never clobbered/.test(osrc)
      && /is a built-in object type — built-ins are not deletable here/.test(osrc)
      && /only user types can be updated/.test(osrc)
      && /only user types can be duplicated/.test(osrc))
    ok('built-ins are protected: collisions refused, delete/update/duplicate refuse built-in keys')
  else bad('user CRUD must refuse built-in keys (create collision, delete, update, duplicate)')
  // (f) CRUD re-merges + re-matches instances (a user type is live immediately;
  //     a deleted type leaves no dangling instance state)
  const nMerge = osrc.split('mergeConfigs();').length - 1
  const nRematch = osrc.split('rematchInstances();').length - 1
  if (nMerge >= 4 && nRematch >= 3)
    ok('every user CRUD path re-merges the catalog and re-matches instances')
  else bad(`user CRUD paths must mergeConfigs() + rematchInstances() (got ${nMerge}/${nRematch} call sites)`)
  // (g) app.js release returns to the object's DEFAULT state, not a hardcoded
  //     'idle' (user types release to their initialState)
  const mRTC = asrc.match(/function releaseToolClaim\(agent, toIdle\) \{[\s\S]*?\n  \}/)
  if (mRTC && /objectInteraction\.defaultState\(t\.id\)/.test(mRTC[0]) && !/setState\(t\.id, 'idle'\)/.test(mRTC[0]))
    ok('releaseToolClaim returns to the recipe default state (ObjectInteraction.defaultState)')
  else bad('releaseToolClaim must use objectInteraction.defaultState(t.id), not a hardcoded state')
  // (h) the routing paths resolve the target state from data (seated + walk)
  if (/routeStateForTool\(id, d\.tool\)/.test(asrc) && /routeStateForTool\(goal\.id, agent\.toolInst\.tool\)/.test(gsrc))
    ok('routeToolStart (seated) and the walk-arrival path resolve the target state via routeStateForTool')
  else bad('tool routing must resolve the target state via routeStateForTool (app.js + agents.js)')
  // (i) the one-shot auto-advance never lands on an undeclared state
  if (/if \(stateAvailable\(inst, 'active'\)\) enterState\(inst, 'active'\);/.test(osrc))
    ok('tick() one-shot auto-advance is guarded by stateAvailable (no undeclared states)')
  else bad("tick() must guard the interacting→active advance with stateAvailable(inst, 'active')")
  // (j) pickers resolve from the whole catalog: the tool dropdown includes
  //     user-type tool links; the editor builds one state row per declared state
  if (/OO\.userTypes\(\)/.test(uisrc) && /declaredStates\.length \? declaredStates : OBJ_STATES/.test(uisrc))
    ok('ui.js resolves tool dropdown + state rows from the whole catalog (not the built-in draft only)')
  else bad('ui.js must include user-type tools in the dropdown and iterate declared states in the editor')
}

if (fail) { console.error(`\n${fail} check(s) failed`); process.exit(1) }
console.log('\nall checks passed')
