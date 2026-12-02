#!/usr/bin/env node
/**
 * Static checks for office-lobby. No deps.
 *
 * One app, one copy — everything lives under plugins/office-lobby/:
 * - node --check the app (dashboard/web/app.js, source.js) and the desktop
 *   host (desktop/plugin.js, checked as ESM)
 * - index.html must not load a CDN (three.js is vendored)
 * - index.html must not hardcode CSS hex colours
 * - plugin.yaml + dashboard/manifest.json name the plugin
 * - vendored three.js present
 *
 * Usage: node tests/check.mjs
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const P = (...p) => join(root, ...p)
const PKG = 'plugins/office-lobby'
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

if (fail) { console.error(`\n${fail} check(s) failed`); process.exit(1) }
console.log('\nall checks passed')
