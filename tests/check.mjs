#!/usr/bin/env node
/**
 * Static checks for office-lobby (D6). No deps.
 *
 * - node --check on app.js and source.js (root + dashboard/web copies)
 * - index.html must not load anything from a CDN (three.js is vendored)
 * - index.html must not hardcode CSS hex colours (use theme tokens)
 * - plugin.yaml + dashboard/manifest.json exist and name the plugin
 * - vendored three.js present
 *
 * Usage: node tests/check.mjs
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const P = (...p) => join(root, ...p)
let fail = 0
const ok = (m) => console.log(`ok - ${m}`)
const bad = (m) => { console.error(`FAIL - ${m}`); fail++ }

// 1) syntax
for (const f of ['app.js', 'source.js', 'plugins/office-lobby/dashboard/web/app.js', 'plugins/office-lobby/dashboard/web/source.js']) {
  if (!existsSync(P(f))) { bad(`missing ${f}`); continue }
  try { execFileSync('node', ['--check', P(f)], { stdio: 'pipe' }); ok(`node --check ${f}`) }
  catch (e) { bad(`node --check ${f}: ${(e.stderr || e.message).toString().trim()}`) }
}

// 2) no CDN in index.html
const htmlPath = P('index.html')
if (!existsSync(htmlPath)) bad('missing index.html')
else {
  const html = readFileSync(htmlPath, 'utf8')
  if (/(src|href)\s*=\s*["']https?:\/\//i.test(html)) bad('index.html loads a remote URL (CDN) — vendor it')
  else ok('index.html has no remote/CDN assets')
  if (/#[0-9a-fA-F]{6}\b/.test(html)) bad('index.html hardcodes CSS hex colours — use theme tokens')
  else ok('index.html has no hardcoded hex colours')
}

// 3) manifests
for (const f of ['plugin.yaml', 'plugins/office-lobby/plugin.yaml']) {
  if (!existsSync(P(f))) { bad(`missing ${f}`); continue }
  const t = readFileSync(P(f), 'utf8')
  if (/^name:\s*office-lobby\b/m.test(t)) ok(`${f} names office-lobby`)
  else bad(`${f} missing name: office-lobby`)
}
for (const f of ['plugins/office-lobby/dashboard/manifest.json']) {
  if (!existsSync(P(f))) { bad(`missing ${f}`); continue }
  try {
    const m = JSON.parse(readFileSync(P(f), 'utf8'))
    if (m.name === 'office-lobby') ok(`${f} valid JSON, name office-lobby`)
    else bad(`${f} name != office-lobby`)
  } catch (e) { bad(`${f} invalid JSON: ${e.message}`) }
}

// 4) vendored three.js
for (const f of ['vendor/three.min.js', 'plugins/office-lobby/dashboard/web/vendor/three.min.js']) {
  if (existsSync(P(f))) ok(`${f} vendored`)
  else bad(`missing vendored ${f}`)
}

if (fail) { console.error(`\n${fail} check(s) failed`); process.exit(1) }
console.log('\nall checks passed')
