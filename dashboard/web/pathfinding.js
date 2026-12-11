window.OL = window.OL || {};
OL.pathfinding = (function () {
  'use strict';

  let GRID_W = 0, GRID_H = 0;
  let halfW = 0, halfH = 0;
  let typeBlocks = null, itemDims = null;
  let agents = null;

  function init(deps) {
    GRID_W = deps.gridW; GRID_H = deps.gridH;
    halfW = GRID_W / 2; halfH = GRID_H / 2;
    typeBlocks = deps.typeBlocks; itemDims = deps.itemDims;
  }

  function setAgents(list) { agents = list; }

  // Blocked cells (furniture). Grid indices [cx, cz], cx in 0..W-1, cz in 0..H-1
  const blocked = new Set();
  // Bumped every time the blocked set changes (add/remove/move/rotate any major
  // item) so cached agent paths are re-run without a reload.
  let navVersion = 0;
  // Cubicle pods are hollow shells: only the wall/perimeter cells block, the
  // interior stays walkable, and the open edge (the entrance) faces the pod's
  // front — +Z for the default S facing — rotating with the model's yaw.
  // Returns the open-edge direction in grid space {dx,dz}, or null for non-pods.
  function podOpenDir(item) {
    if (String(item.type).indexOf('m:Cubicles/') !== 0) return null;
    const f = item.facing === 'N' ? -1 : 1;   // S (default) opens +Z, N opens -Z
    const r = (((item.rot || 0) % 360) + 360) % 360;
    const th = r * Math.PI / 180;
    return { dx: Math.round(f * Math.sin(th)), dz: Math.round(f * Math.cos(th)) };
  }
  function recomputeBlocked(items) {
    blocked.clear();
    navVersion++;
    items.forEach(it => {
      if (!typeBlocks(it.type)) return;       // surface/wall items never block cells
      const { w, h } = itemDims(it.type, it.rot);
      const open = podOpenDir(it);
      for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) {
        const cx = it.cx + dx, cz = it.cz + dz;
        if (cx < 0 || cz < 0 || cx >= GRID_W || cz >= GRID_H) continue;
        if (open) {
          // Pod: block only the wall/perimeter cells (the panels). The interior
          // stays walkable and the open edge is the entrance — both free.
          const onPerimeter = dx === 0 || dx === w - 1 || dz === 0 || dz === h - 1;
          if (!onPerimeter) continue;
          const onOpenEdge = (open.dx === 1 && dx === w - 1) || (open.dx === -1 && dx === 0) ||
                             (open.dz === 1 && dz === h - 1) || (open.dz === -1 && dz === 0);
          if (onOpenEdge) continue;
        }
        blocked.add(cx + ',' + cz);
      }
    });
  }
  function isBlocked(cx, cz) {
    if (cx < 0 || cz < 0 || cx >= GRID_W || cz >= GRID_H) return true;
    return blocked.has(cx + ',' + cz);
  }

  // ---------- Pathfinding (A*, 8-neighbour, no corner cutting) ----------
  const A_DIRS = [
    [1, 0], [-1, 0], [0, 1], [0, -1],        // orthogonal
    [1, 1], [1, -1], [-1, 1], [-1, -1],      // diagonal
  ];
  const SQRT2 = Math.SQRT2;
  const pkey = (x, z) => x + ',' + z;

  // A* shortest path from a start cell to a goal cell over non-blocked cells,
  // both given as {cx,cz} objects. Diagonal (8-neighbour) steps are used ONLY
  // when both orthogonal neighbours are free, so an agent never cuts a
  // furniture corner. Returns an array of {cx,cz} including start and goal, or
  // null when unreachable. The grid is 16x12, so a linear-scan open list is
  // easily fast enough.
  function findPath(start, goal) {
    const sx = start.cx, sz = start.cz, tx = goal.cx, tz = goal.cz;
    if (isBlocked(sx, sz) || isBlocked(tx, tz)) return null;
    const h = (x, z) => Math.max(Math.abs(x - tx), Math.abs(z - tz)); // Chebyshev, admissible for 8-conn
    const startK = pkey(sx, sz), goalK = pkey(tx, tz);
    const g = new Map([[startK, 0]]);
    const f = new Map([[startK, h(sx, sz)]]);
    const cameFrom = new Map();
    const open = [startK];
    const closed = new Set();
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (f.get(open[i]) < f.get(open[bi])) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (cur === goalK) {
        const path = [];
        let k = cur;
        while (k) { const [x, z] = k.split(',').map(Number); path.unshift({ cx: x, cz: z }); k = cameFrom.get(k); if (!k) break; }
        return path;
      }
      closed.add(cur);
      const [cx, cz] = cur.split(',').map(Number);
      for (const [dx, dz] of A_DIRS) {
        const nx = cx + dx, nz = cz + dz;
        if (isBlocked(nx, nz)) continue;
        if (dx !== 0 && dz !== 0 && (isBlocked(nx, cz) || isBlocked(cx, nz))) continue; // corner cut
        const nk = pkey(nx, nz);
        if (closed.has(nk)) continue;
        const ng = g.get(cur) + (dx !== 0 && dz !== 0 ? SQRT2 : 1);
        const old = g.get(nk);
        if (old === undefined || ng < old) {
          g.set(nk, ng); f.set(nk, ng + h(nx, nz)); cameFrom.set(nk, cur);
          if (open.indexOf(nk) === -1) open.push(nk);
        }
      }
    }
    return null;
  }

  // When A* can't reach the exact goal cell (e.g. a runtime layout change seals
  // the aisle), fall back to the nearest reachable passable cell to the goal,
  // so the agent still gets as close as possible instead of freezing or walking
  // through furniture. Returns a path or null when nothing is reachable.
  function fallbackPath(sx, sz, tx, tz) {
    const parent = new Map([[pkey(sx, sz), null]]);
    const q = [[sx, sz]];
    while (q.length) {
      const [cx, cz] = q.shift();
      const ck = pkey(cx, cz);
      for (const [dx, dz] of A_DIRS) {
        const nx = cx + dx, nz = cz + dz;
        const nk = pkey(nx, nz);
        if (isBlocked(nx, nz) || parent.has(nk)) continue;
        if (dx !== 0 && dz !== 0 && (isBlocked(nx, cz) || isBlocked(cx, nz))) continue;
        parent.set(nk, ck); q.push([nx, nz]);
      }
    }
    let best = null, bd = Infinity;
    for (const k of parent.keys()) {
      const [x, z] = k.split(',').map(Number);
      const d = Math.max(Math.abs(x - tx), Math.abs(z - tz));
      if (d < bd) { bd = d; best = k; }
    }
    if (!best) return null;
    const path = [];
    for (let k = best; k; k = parent.get(k)) { const [x, z] = k.split(',').map(Number); path.unshift({ cx: x, cz: z }); if (!k) break; }
    return path;
  }

  // Path to a goal: prefer exact A*, else nearest-reachable fallback. Never null
  // when the start cell itself is reachable (path >= length 1).
  function pathFor(agent, goal) {
    if (!goal || goal.cx === undefined) return null;
    let p = findPath({ cx: agent.cx, cz: agent.cz }, { cx: goal.cx, cz: goal.cz });
    if (p && p.length >= 1) return p;
    p = fallbackPath(agent.cx, agent.cz, goal.cx, goal.cz);
    return (p && p.length >= 1) ? p : null;
  }

  // Nearest non-blocked cell to (cx,cz) by Chebyshev distance, scanning the
  // whole grid. Used to pop an agent out of a cell a desk just appeared on and
  // to guarantee agents never spawn inside furniture. Never null unless the
  // entire grid is blocked (impossible — majors leave aisles open).
  function nearestFree(cx, cz) {
    if (!isBlocked(cx, cz)) return { cx, cz };
    let best = null, bd = Infinity;
    for (let z = 0; z < GRID_H; z++) {
      for (let x = 0; x < GRID_W; x++) {
        if (isBlocked(x, z)) continue;
        const d = Math.max(Math.abs(x - cx), Math.abs(z - cz));
        if (d < bd) { bd = d; best = { cx: x, cz: z }; }
      }
    }
    return best;
  }

  // ---------- Minimum separation (t_969857e7: standing/roaming crew clipped together) ----------
  // Two guarantees, in order of preference:
  //  (a) goal exclusivity — a cell another agent holds (stands/sits on now) or
  //      walks toward as its final goal is not offered as a seat/stand target
  //      (seatCellFor) and not used as a spawn cell (nearestFreeUnclaimed);
  //  (b) a per-frame hard separation pass (separateAgents, main loop) that
  //      pushes any two agents closer than MIN_SEP apart along the ground
  //      plane, so intersecting paths or late retargets can never end in a
  //      visual clip. Seated agents are anchored to their chair and never
  //      pushed; a push that would land an agent in a blocked cell (or off
  //      the grid) is skipped for that agent.
  const MIN_SEP = 0.8;   // world units between agent centres (torso+arms ~0.9 wide)

  // True when another agent holds (cx,cz): its current cell, or its final
  // walk goal while walking. `exclude` skips one agent (its own cell).
  function cellClaimed(cx, cz, exclude) {
    for (const a of agents) {
      if (a === exclude) continue;
      if (a.cx === cx && a.cz === cz) return true;
      if (a.state === 'walking' && a.walkGoal &&
          a.walkGoal.cx === cx && a.walkGoal.cz === cz) return true;
    }
    return false;
  }

  // Nearest non-blocked AND unclaimed cell to (cx,cz) by Chebyshev distance,
  // scanning the whole grid (same contract as nearestFree: never null unless
  // the entire grid is blocked). Spawn placement so two agents never start on
  // the same cell when their nominal cells collide or are blocked.
  function nearestFreeUnclaimed(cx, cz) {
    let best = null, bd = Infinity;
    for (let z = 0; z < GRID_H; z++) {
      for (let x = 0; x < GRID_W; x++) {
        if (isBlocked(x, z) || cellClaimed(x, z, null)) continue;
        const d = Math.max(Math.abs(x - cx), Math.abs(z - cz));
        if (d < bd) { bd = d; best = { cx: x, cz: z }; }
      }
    }
    return best;
  }

  // Hard separation pass — called from loop() right after updateAgent for
  // every agent. Pairwise: any pair closer than MIN_SEP is pushed apart by
  // half the deficit each, symmetrically, until the constraint holds.
  // Multiple passes: in a cluster, resolving pair (i,j) can re-violate pair
  // (i,k), so repeat until a clean pass (or the cap) — O(n^2 * passes), tiny
  // for a roster of this size.
  const SEP_PASSES = 8;
  function separateAgents() {
    for (let pass = 0; pass < SEP_PASSES; pass++) {
      let any = false;
      for (let i = 0; i < agents.length; i++) {
        for (let j = i + 1; j < agents.length; j++) {
          const a = agents[i], b = agents[j];
          if (a.state === 'seated' || b.state === 'seated' || a.seatSnap || b.seatSnap) continue;
          const pa = a.mesh.position, pb = b.mesh.position;
          let dx = pb.x - pa.x, dz = pb.z - pa.z;
          let d = Math.hypot(dx, dz);
          if (d >= MIN_SEP) continue;
          any = true;
          if (d < 1e-4) { dx = 1; dz = 0; d = 1; }   // perfectly stacked: pick an axis
          const push = (MIN_SEP - d) / 2;
          const movedA = nudgeAgent(a, -(dx / d) * push, -(dz / d) * push);
          const movedB = nudgeAgent(b, (dx / d) * push, (dz / d) * push);
          // One side pinned by furniture? The free side compensates with the
          // full deficit so the pair still ends the frame at >= MIN_SEP.
          if (!movedA) nudgeAgent(b, (dx / d) * (MIN_SEP - d), (dz / d) * (MIN_SEP - d));
          if (!movedB) nudgeAgent(a, -(dx / d) * (MIN_SEP - d), -(dz / d) * (MIN_SEP - d));
        }
      }
      if (!any) break;   // clean pass — constraint satisfied
    }
  }
  // Move one agent by (dx,dz) on the ground plane unless that lands it in a
  // blocked cell / off the grid. Keeps the cell bookkeeping (cx,cz) in sync so
  // pathfinding starts and block checks stay truthful after a nudge.
  // Returns true when the agent actually moved.
  function nudgeAgent(a, dx, dz) {
    const nx = a.mesh.position.x + dx, nz = a.mesh.position.z + dz;
    const cx = Math.floor(nx + halfW), cz = Math.floor(nz + halfH);
    if (isBlocked(cx, cz)) return false;
    a.mesh.position.x = nx;
    a.mesh.position.z = nz;
    if (cx !== a.cx || cz !== a.cz) { a.cx = cx; a.cz = cz; }
    return true;
  }

  const Separation = {
    minSep: MIN_SEP,
    passes: SEP_PASSES,
    excludes(agent) {
      return agent.state === 'seated' || !!agent.seatSnap;
    },
    isCellClaimed: cellClaimed,
    nearestFreeUnclaimed: nearestFreeUnclaimed,
    apply: separateAgents,
    nudge: nudgeAgent,
  };

  // Adjacent cell to a target (for interacting with blocked objects)
  function adjacentCells(cx, cz) {
    const out = [];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, nz = cz + dz;
      if (!isBlocked(nx, nz)) out.push({ cx: nx, cz: nz });
    }
    return out;
  }

  // The cells a target interactable occupies: its full `cells` footprint when
  // present ([cx,cz] pairs), else its single {cx,cz} cell. An empty array for a
  // malformed/empty target.
  function targetCells(target) {
    if (!target) return [];
    if (Array.isArray(target.cells) && target.cells.length) return target.cells;
    if (target.cx !== undefined && target.cz !== undefined) return [[target.cx, target.cz]];
    return [];
  }

  // All walkable cells orthogonally adjacent to any footprint cell of a target,
  // deduped. These are the legal approach cells for interacting with `target`.
  function adjacentCellsToTarget(target) {
    const out = [], seen = new Set();
    for (const [cx, cz] of targetCells(target)) {
      for (const c of adjacentCells(cx, cz)) {
        const k = pkey(c.cx, c.cz);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(c);
      }
    }
    return out;
  }

  // Path from `start` toward a target interactable (a {cx,cz} cell or an object
  // with a `cells` footprint). Prefers the shortest full path that ends on a
  // walkable cell adjacent to the target; when the target is sealed off so no
  // adjacent cell is fully reachable, falls back to the path to the nearest
  // reachable cell to the target. Returns null only when no walkable cell
  // reachable from start approaches the target at all.
  function findPathToTarget(start, target) {
    const adj = adjacentCellsToTarget(target);
    let best = null, bestLen = Infinity;
    for (let i = 0; i < adj.length; i++) {
      const p = findPath(start, adj[i]);
      if (p && p.length && p.length < bestLen) { bestLen = p.length; best = p; }
    }
    if (best) return best;
    // No full path to any adjacent cell: get as close as possible.
    const cells = targetCells(target);
    let fb = null, fbLen = Infinity;
    for (const [cx, cz] of cells) {
      const p = fallbackPath(start.cx, start.cz, cx, cz);
      if (p && p.length && p.length < fbLen) { fbLen = p.length; fb = p; }
    }
    return fb;
  }

  return {
    init: init,
    setAgents: setAgents,
    isBlocked: isBlocked,
    getBlocked: () => [...blocked],
    get navVersion() { return navVersion; },
    recomputeBlocked: recomputeBlocked,
    findPath: findPath,
    pathFor: pathFor,
    nearestFree: nearestFree,
    nearestFreeUnclaimed: nearestFreeUnclaimed,
    cellClaimed: cellClaimed,
    separateAgents: separateAgents,
    Separation: Separation,
    adjacentCells: adjacentCells,
    // t_b035f4c6 (walk-to command): footprint-aware approach-cell resolution,
    // exported so OL.agents.walkTo can target entity-referenceable objects
    // (the same convention findPathToTarget uses) without duplicating logic.
    adjacentCellsToTarget: adjacentCellsToTarget,
    targetCells: targetCells,
    get gridW() { return GRID_W; },
    get gridH() { return GRID_H; },
    findPathToTarget: findPathToTarget,
  };
})();