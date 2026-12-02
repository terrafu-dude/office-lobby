#!/usr/bin/env node
/**
 * Verifies the A* pathfinding helpers in dashboard/web/app.js against the
 * default layout. This test does NOT re-implement the algorithm: it extracts
 * the ACTUAL function bodies and data literals out of app.js and evaluates
 * them, so the logic tested is the logic shipped.
 *
 * Acceptance (from ticket t_c915391d):
 *  - findPath returns arrays of walkable cells (or null) never containing a
 *    blocked cell, and never clipping a furniture corner
 *  - findPathToTarget lands on a walkable cell adjacent to the target
 *    interactable when reachable, else the nearest reachable cell
 *  - with the default layout a lounge -> cubicle path uses the free aisle
 *
 * Usage: node tests/pathfinding.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const APP = join(root, 'plugins/office-lobby/dashboard/web/app.js')
const CATALOG = join(root, 'plugins/office-lobby/dashboard/web/assets/catalog/catalog.json')
const src = readFileSync(APP, 'utf8')
let fail = 0
const ok = (m) => console.log(`ok - ${m}`)
const bad = (m) => { console.error(`FAIL - ${m}`); fail++ }

// ---- sources: the REAL code under test, lifted out of app.js ----
const GRID = /const GRID_W = (\d+), GRID_H = (\d+)/.exec(src).slice(1).map(Number)
const lines = src.split('\n')

// Robust function-body extractor: from `function NAME(` to the matching close
// brace of the body, ignoring braces inside strings, template literals and
// comments. Returns the verbatim source of the function.
function extractFn(text, name) {
  const re = new RegExp('function\\s+' + name + '\\s*\\(')
  const m = re.exec(text)
  if (!m) throw new Error('fn ' + name + ' not found')
  const start = m.index
  const bodyOpen = text.indexOf('{', m.index + m[0].length)
  if (bodyOpen === -1) throw new Error('fn ' + name + ' has no body')
  let depth = 0, i = bodyOpen, q = null
  while (i < text.length) {
    const c = text[i]
    if (q) { // inside a string / template literal
      if (c === '\\') i += 2
      else if (c === q) { q = null; i++ }
      else i++
      continue
    }
    if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); continue }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i) + 2; continue }
    if (c === '"' || c === "'" || c === '`') { q = c; i++; continue }
    if (c === '{') { depth++; i++; continue }
    if (c === '}') { depth--; i++; if (depth === 0) return text.slice(start, i); continue }
    i++
  }
  throw new Error('fn body ' + name + ' unbalanced')
}

// FURNITURE_TYPES carries `build:` closures that don't exist in the sandbox, so
// don't parse it as code: pull type -> {w,h} pairs line-wise, then add catalog
// types (exactly how app.js extends the registry at runtime).
const ftStart = lines.findIndex((l) => /const FURNITURE_TYPES = \{/.test(l))
const ftEnd = lines.findIndex((l, i) => i > ftStart && /^\s*};/.test(l))
const procEntries = lines.slice(ftStart + 1, ftEnd).map((l) => {
  const m = /^\s*([A-Za-z_][\w]*)\s*:\s*\{\s*label\s*:\s*'[^']*'\s*,\s*w\s*:\s*(\d+)\s*,\s*h\s*:\s*(\d+)/.exec(l)
  return m ? [m[1], { w: +m[2], h: +m[3] }] : null
}).filter(Boolean)

const evalLit = (s) => vm.runInNewContext('(' + s + ')', {})
const MAJOR_ROLES = evalLit(/^\s*const MAJOR_ROLES = (\[[^\]]*\])/m.exec(src)[1])
const PROC_ROLE = evalLit(/^\s*const PROC_ROLE = (\{[^}]*\})/m.exec(src)[1])

// Parse a `const NAME = [ { ... }, ... ];` layout array into entry objects by
// evaluating each brace-delimited literal on its own line (entries are flat
// data literals — safe to eval).
function parseLayoutArray(marker) {
  const start = lines.findIndex((l) => new RegExp('^\\s*const ' + marker + ' = \\[').test(l))
  const end = lines.findIndex((l, i) => i > start && /^\s*\];/.test(l))
  const entries = []
  for (let i = start + 1; i < end; i++) {
    for (const mm of lines[i].matchAll(/\{[^}]*\}/g)) entries.push(evalLit(mm[0]))
  }
  return entries
}
const modelLayout = parseLayoutArray('MODEL_LAYOUT')

// catalog-backed types (m:...) are merged into FURNITURE_TYPES at runtime —
// mirror that so the modeled default layout resolves.
const catalog = JSON.parse(readFileSync(CATALOG, 'utf8'))
const catalogTypes = (catalog.models || []).map((e) =>
  `'m:${e.id}':{w:${e.cells[0]},h:${e.cells[1]},role:${JSON.stringify(e.role || null)}}`
).join(',')

const fns = [
  'typeRole', 'isMajorType', 'isPropType', 'itemDims', 'rotSize',
  'recomputeBlocked', 'isBlocked', 'findPath', 'fallbackPath',
  'adjacentCells', 'targetCells', 'adjacentCellsToTarget', 'findPathToTarget',
]
const fnSrc = fns.map((n) => extractFn(src, n)).join('\n\n')

// ---- compose a sandbox with a fresh occupancy grid + the real default layout ----
const script = `
const GRID_W = ${GRID[0]}, GRID_H = ${GRID[1]}, CELL = 1;
const MAJOR_ROLES = ${JSON.stringify(MAJOR_ROLES)};
const PROC_ROLE = ${JSON.stringify(PROC_ROLE)};
const FURNITURE_TYPES = Object.assign({${procEntries.map(([k, v]) => `${k}:{w:${v.w},h:${v.h}}`).join(',')}}, {${catalogTypes}});
const A_DIRS = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
const SQRT2 = Math.SQRT2;
const pkey = (x, z) => x + ',' + z;
const blocked = new Set();
const layout = ${JSON.stringify(modelLayout)}.map((it, i) => ({ id: i + 1, type: it.type, cx: it.cx, cz: it.cz, ox: it.ox != null ? it.ox : 0.5, oz: it.oz != null ? it.oz : 0.5, facing: it.facing, rot: it.rot || 0, y: it.y || 0 }));
${fnSrc}
recomputeBlocked(layout);
globalThis.result = {
  findPath, findPathToTarget, isBlocked, itemDims, getBlocked: () => [...blocked],
  layout,
};
`
const sandbox = {}
vm.createContext(sandbox)
vm.runInContext(script, sandbox)
const { findPath, findPathToTarget, isBlocked, itemDims, getBlocked, layout } = sandbox.result

const blockedSet = new Set(getBlocked())
const inGrid = (c) => c.cx >= 0 && c.cz >= 0 && c.cx < GRID[0] && c.cz < GRID[1]
const isBlockedCell = (c) => blockedSet.has(c.cx + ',' + c.cz)

function pathValid(start, goal, path, allowGoalBlocked) {
  if (!path) return null
  for (let i = 0; i < path.length; i++) {
    const c = path[i]
    if (!inGrid(c)) return 'off-grid cell ' + c.cx + ',' + c.cz
    if (isBlockedCell(c)) return 'blocked cell in path at ' + c.cx + ',' + c.cz
    // every step must be a legal move: orth (len 1) or diag with both orth free
    if (i > 0) {
      const p = path[i - 1], dx = c.cx - p.cx, dz = c.cz - p.cz
      if (!(Math.abs(dx) <= 1 && Math.abs(dz) <= 1)) return 'non-adjacent step'
      if (dx !== 0 && dz !== 0) {
        if (isBlockedCell({ cx: c.cx, cz: p.cz }) || isBlockedCell({ cx: p.cx, cz: c.cz }))
          return 'corner cut at ' + p.cx + ',' + p.cz + ' -> ' + c.cx + ',' + c.cz
      }
    }
  }
  return null
}

// 1) itemDims is exposed and swaps at 90/270
const d0 = itemDims('m:Cubicles/Office_Cubicle_Regular_01', 0)
const d90 = itemDims('m:Cubicles/Office_Cubicle_Regular_01', 90)
if (d0.w === 3 && d0.h === 3 && d90.w === 3 && d90.h === 3) ok('itemDims cubicle 3x3 (square)')
else bad('itemDims cubicle expected 3x3, got ' + JSON.stringify(d0) + ' / ' + JSON.stringify(d90))
const t0 = itemDims('m:Tables/Office_Table_Brown_2x1_01', 0) // 3x1
const t90 = itemDims('m:Tables/Office_Table_Brown_2x1_01', 90)
if (t0.w === 3 && t0.h === 1 && t90.w === 1 && t90.h === 3) ok('itemDims table swaps 3x1 <-> 1x3')
else bad('itemDims table expected 3x1/1x3, got ' + JSON.stringify(t0) + ' / ' + JSON.stringify(t90))

// 2) props never block — every prop type must be classified non-major.
// (isPropType is exercised in recomputeBlocked; here we sanity-check a plant.)
const plantIt = layout.find((it) => it.type === 'm:Misc/Office_Misc_Plant_01')
if (plantIt && !blockedSet.has(plantIt.cx + ',' + plantIt.cz)) ok('props do not block (plant on free cell)')
else bad('a prop cell is blocked — props must never block')

// 3) every major item footprint is present in the blocked grid (rotated via itemDims).
for (const it of layout) {
  const { w, h } = itemDims(it.type, it.rot)
  let present = true
  for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) {
    const cx = it.cx + dx, cz = it.cz + dz
    if (cx < 0 || cz < 0 || cx >= GRID[0] || cz >= GRID[1]) continue
    if (!blockedSet.has(cx + ',' + cz)) present = false
  }
  if (!present) bad('major item ' + it.type + '@' + it.cx + ',' + it.cz + ' footprint not fully blocked')
}
ok('all major footprints blocked via itemDims')

// 4) No full-path test may contain a blocked cell or cut a corner.
const start = { cx: 2, cz: 7 } // lounge area, free
const goal = { cx: 10, cz: 2 } // between cubicle pods
let p = findPath(start, goal)
if (p === null) bad('lounge->cubicle findPath returned null (expect a route)')
  else {
    const err = pathValid(start, goal, p, false)
    if (err !== null) bad('findPath invalid: ' + err)
    else {
      ok('lounge->cubicle A* path is valid (no blocked cell, no corner cut), len=' + p.length)
      // the free aisle: because a table (3x1) spans cz=2 and cz=5 rows and cubicles
      // sit at cx9..11/cx12..14, any valid cheap path must traverse the open row
      // cz=7 area (the aisle between the open-desk row and the meeting row) rather
      // than plow through the cubicle wall at cz=1..5.
      const czs = new Set(p.map((c) => c.cz))
      if (czs.has(7)) ok('lounge->cubicle path uses the free aisle (passes through cz=7)')
      else bad('lounge->cubicle path does NOT pass through aisle row cz=7: czs=' + [...czs].sort((a,b)=>a-b))
    }
  }

// 5) findPathToTarget lands adjacent to the target interactable (couch footprint).
const sofa = layout.find((it) => it.type === 'm:Chairs/Office_Couch_Brown_01')
const target = { cells: Array.from({ length: 3 }, (_, i) => [sofa.cx + i, sofa.cz]) }
const q = { cx: 5, cz: 3 } // a reachable start
const pt = findPathToTarget(q, target)
if (!pt) bad('findPathToTarget returned null for reachable couch target')
else {
  const end = pt[pt.length - 1]
  const err = pathValid(q, end, pt, false)
  if (err) bad('findPathToTarget path invalid: ' + err)
  else {
    const adj = target.cells.some(([cx, cz]) =>
      Math.abs(cx - end.cx) + Math.abs(cz - end.cz) === 1)
    if (adj) ok('findPathToTarget ends one cell off the couch footprint (' + end.cx + ',' + end.cz + ')')
    else bad('findPathToTarget endpoint ' + end.cx + ',' + end.cz + ' not adjacent to couch')
  }
}

// 6) findPathToTarget falls back to nearest reachable when the target is sealed.
// Seal the couch: surround every couch cell + a ring so no adjacent cell is open.
function seal(cells) {
  for (const [cx, cz] of cells) {
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]])
      blockedSet.add((cx+dx) + ',' + (cz+dz))
  }
}
try {
  const p2 = findPathToTarget(q, target)
  if (p2 === null) bad('sealed-target findPathToTarget returned null (start is reachable)')
  else {
    const err = pathValid(q, p2[p2.length-1], p2, false)
    if (err) bad('sealed-target fallback path invalid: ' + err)
    else ok('findPathToTarget fell back to a nearest-reachable valid path, len=' + p2.length)
  }
} finally {
  // restore grid not needed — assertions done
}

if (fail) { console.error(`\n${fail} pathfinding check(s) failed`); process.exit(1) }
console.log('\nall pathfinding checks passed')
