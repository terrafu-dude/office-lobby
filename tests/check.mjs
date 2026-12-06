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
 *
 * Usage: node tests/check.mjs
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const P = (...p) => join(root, ...p)
const PKG = '.'
let fail = 0
const ok = (m) => console.log(`ok - ${m}`)
const bad = (m) => { console.error(`FAIL - ${m}`); fail++ }

// 1) syntax — app files are plain scripts; the desktop host is ESM
for (const f of [`${PKG}/dashboard/web/app.js`, `${PKG}/dashboard/web/source.js`]) {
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
// timeout. app.js keeps exactly one documented exception: the bundled static
// catalog loader (assets/catalog/*), which is same-origin plugin content,
// not a remote API call — any NEW sync XHR there is flagged.
{
  const srcSrc = existsSync(P('dashboard/web/source.js')) ? readFileSync(P('dashboard/web/source.js'), 'utf8') : ''
  if (srcSrc.includes('XMLHttpRequest') || /\.open\s*\([^)]*,\s*false\s*\)/.test(srcSrc)) {
    bad('source.js contains synchronous XHR — remote data path must be fully async (fetch + timeout)')
  } else ok('source.js has no synchronous XHR (async fetch + timeout only)')

  const appSrc = existsSync(P('dashboard/web/app.js')) ? readFileSync(P('dashboard/web/app.js'), 'utf8') : ''
  const syncOpens = appSrc.match(/\.open\s*\([^)]*,\s*false\s*\)/g) || []
  const outsideCatalog = syncOpens.filter((s) => !/CATALOG_BASE/.test(s))
  if (outsideCatalog.length) bad(`app.js has synchronous XHR outside the catalog loader: ${outsideCatalog.join('; ')}`)
  else ok(`app.js sync XHR limited to the ${syncOpens.length} documented catalog load(s)`)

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
  if (existsSync(P(app))) {
    const asrc = readFileSync(P(app), 'utf8')
    if (asrc.includes('OfficeObjects.modelReady')) ok('app.js calls OfficeObjects.modelReady (buildModelItem hook)')
    else bad('app.js buildModelItem must call OfficeObjects.modelReady')
  } else bad(`missing ${app}`)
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
    if (src.includes('objectForTool(d.tool)')) ok('app.js resolves objects via objectForTool(d.tool)')
    else bad('app.js tool routing must use OfficeObjects.objectForTool')
    if (src.includes('nearestFreeInstance(objKey')) ok('app.js picks instances via nearestFreeInstance')
    else bad('app.js must pick instances via OfficeObjects.nearestFreeInstance')
    if (src.includes("goal.kind === 'tool'")) ok('app.js arriveAtGoal has a tool branch')
    else bad('app.js arriveAtGoal missing tool branch')
    if (/setState\(goal\.id, 'interacting'\)/.test(src)) ok('app.js drives instance state on arrival')
    else bad("app.js must setState(id, 'interacting') when the agent arrives")
    if (src.includes('toolClaims.has(id)')) ok('app.js enforces one agent per instance (claim guard)')
    else bad('app.js must guard instance claims (first wins)')
    if (src.includes('if (agent.toolInst) releaseToolClaim(agent, true);')) ok('app.js releases the claim on interacting expiry')
    else bad('app.js must release tool claims when the interacting hold expires')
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
    for (const [needle, label] of [
      ['function doorGoalFor', 'doorGoalFor'],
      ['function scheduleDoorClose', 'scheduleDoorClose'],
      ['function updateDoorClosers', 'updateDoorClosers'],
      ["goal.kind === 'door'", 'arriveAtGoal door branch'],
    ]) {
      if (asrc.includes(needle)) ok(`app.js defines ${label}`)
      else bad(`app.js missing ${label}`)
    }
    if (asrc.includes("nearestFreeInstance('door'")) ok("app.js door visits pick idle doors via nearestFreeInstance('door')")
    else bad("app.js doorGoalFor must use nearestFreeInstance('door')")
    if (/doorCooldown/.test(asrc)) ok('app.js spaces door visits (per-agent cooldown)')
    else bad('app.js must cooldown door visits')
    if (/updateDoorClosers\(dt\)/.test(asrc)) ok('app.js main loop drives door closers')
    else bad('app.js loop() must call updateDoorClosers(dt)')
    if (/scheduleDoorClose\(agent\.doorInst/.test(asrc)) ok('app.js closes the door when the visitor leaves')
    else bad('app.js must schedule the door close on visitor departure')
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
  for (const fn of ['renderObjectsPanel', 'validateObjectConfig', 'applyObjectsDraft', 'setObjectsView', 'noteToolName', 'observedToolOptions', 'copyObjectsJson']) {
    if (asrc.includes(`function ${fn}`)) ok(`app.js defines ${fn}`)
    else bad(`app.js missing ${fn} (objects editor)`)
  }
  if (asrc.includes("t.tagName === 'SELECT'")) ok('app.js inTextField covers SELECT (editor inputs keep typing)')
  else bad('inTextField must treat SELECT as a text field')
  if (asrc.includes('noteToolName(d.tool)')) ok('app.js feeds tool.start names into the editor dropdown')
  else bad('tool.start must call noteToolName')
  if (asrc.includes('configOverrideKey')) ok('app.js reads the override key via the objects.js API')
  else bad('app.js must use the configOverrideKey API (no duplicated key literal)')
  const osrc = readFileSync(P(`${PKG}/dashboard/web/objects.js`), 'utf8')
  if (osrc.includes('configOverrideKey: () => OVERRIDE_KEY')) ok('objects.js exposes configOverrideKey')
  else bad('objects.js must expose configOverrideKey')
  if (osrc.includes('rawConfig: () => rawConfig') && osrc.includes('reloadConfig,')) {
    ok('objects.js exposes rawConfig + reloadConfig for the editor')
  } else bad('objects.js must expose rawConfig and reloadConfig')
  if (osrc.includes('localStorage.getItem(OVERRIDE_KEY)')) ok('objects.js loadConfig prefers the editor override')
  else bad('loadConfig must check the localStorage override first')
}

if (fail) { console.error(`\n${fail} check(s) failed`); process.exit(1) }
console.log('\nall checks passed')
