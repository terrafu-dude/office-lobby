/* Hermes Office — world: furniture layout, wall placement, design mode. */
window.OL = window.OL || {};
OL.world = (function () {
  'use strict';

  const { GRID_W, GRID_H, CELL, FLOOR_Y, STORAGE_KEY, halfW, halfH, renderer, scene, M, box, makeContactShadow, cellToWorld, worldToCell } = OL.core;
  const isBlocked = OL.pathfinding.isBlocked;
  const recomputeBlocked = OL.pathfinding.recomputeBlocked;
  const saveSeats = OL.seats.saveSeats;
  const syncSeatMarkers = OL.seats.syncSeatMarkers;
  const camera = OL.camera.camera;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  let sfx = null, toast = null, agents = null, closeMenu = null, itemTypeLabel = null, getObjectsView = null;
  let getPendingType = null, getPendingRot = null, setPendingRot = null, onDesignMode = null, onSelected = null;  const _fpDims = { w: 0, h: 0 };
  function footprintCenter(item, out) {
    itemDimsInto(item.type, item.rot, _fpDims);
    const o = out || { x: 0, z: 0 };
    o.x = item.cx - halfW + _fpDims.w / 2;
    o.z = item.cz - halfH + _fpDims.h / 2;
    return o;
  }
  function cellsFree(type, cx, cz, ignoreId, rot) {
    const t = FURNITURE_TYPES[type];
    if (!t) return false;
    const r = ((rot || 0) % 360 + 360) % 360;
    let w = t.w, h = t.h;
    if (r === 90 || r === 270) { const tmp = w; w = h; h = tmp; }
    let selfCells = null;
    if (ignoreId !== undefined && ignoreId !== null) {
      const it = layout.find(i => i.id === ignoreId);
      if (it) {
        const { w: sw, h: sh } = rotSize(it);
        selfCells = new Set();
        for (let dx = 0; dx < sw; dx++) for (let dz = 0; dz < sh; dz++) selfCells.add((it.cx + dx) + ',' + (it.cz + dz));
      }
    }
    for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) {
      const ccx = cx + dx, ccz = cz + dz;
      if (ccx < 0 || ccz < 0 || ccx >= GRID_W || ccz >= GRID_H) return false;
      const key = ccx + ',' + ccz;
      if (selfCells && selfCells.has(key)) continue;
      if (isBlocked(ccx, ccz)) return false;
    }
    return true;
  }

  // ---------- Floor (voxel cells) ----------
  for (let cz = 0; cz < GRID_H; cz++) {
    for (let cx = 0; cx < GRID_W; cx++) {
      const mat = (cx + cz) % 2 === 0 ? M.floor : M.floorAlt;
      const { x, z } = cellToWorld(cx, cz);
      const cell = box(CELL * 0.96, 0.12, CELL * 0.96, mat, x, -0.06, z);
      cell.receiveShadow = true; cell.castShadow = false;
    }
  }

  // ---------- Walls (full perimeter; wall-mounted decor hangs flush) ----------
  const wallH = 2.2;
  const wallMeshes = [];   // for label/bubble occlusion raycasts (room walls)
  function wallBox(w, h, d, mat, x, y, z) {
    const m = box(w, h, d, mat, x, y, z);
    wallMeshes.push(m);
    return m;
  }
  wallBox(GRID_W + 1, wallH, 0.4, M.wall, 0, wallH / 2, -halfH - 0.2);
  box(GRID_W + 1, 0.35, 0.5, M.wallTop, 0, wallH + 0.17, -halfH - 0.2);
  wallBox(0.4, wallH, GRID_H + 1, M.wall, -halfW - 0.2, wallH / 2, 0);
  box(0.5, 0.35, GRID_H + 1, M.wallTop, -halfW - 0.2, wallH + 0.17, 0);
  wallBox(GRID_W + 1, wallH, 0.4, M.wall, 0, wallH / 2, halfH + 0.2);
  box(GRID_W + 1, 0.35, 0.5, M.wallTop, 0, wallH + 0.17, halfH + 0.2);
  wallBox(0.4, wallH, GRID_H + 1, M.wall, halfW + 0.2, wallH / 2, 0);
  box(0.5, 0.35, GRID_H + 1, M.wallTop, halfW + 0.2, wallH + 0.17, 0);

  // ---------- Furniture layout (data-driven, persisted) ----------
  let interactables = [];

  function buildDesk(item) {
    const g = new THREE.Group();
    g.add(box(1.4, 0.12, 0.9, M.deskTop, 0, 0.78, 0, g));
    box(0.12, 0.72, 0.8, M.desk, -0.55, 0.4, 0, g);
    box(0.12, 0.72, 0.8, M.desk, 0.55, 0.4, 0, g);
    box(0.5, 0.34, 0.06, M.screen, 0, 1.05, -0.22, g);
    box(0.08, 0.18, 0.08, M.desk, 0, 0.9, -0.22, g);
    const chairSide = item.facing === 'N' ? -1 : 1;
    box(0.5, 0.1, 0.5, M.chair, 0, 0.42, chairSide * 0.85, g);
    box(0.5, 0.5, 0.12, M.chair, 0, 0.66, chairSide * 1.12, g);
    box(0.12, 0.4, 0.12, M.chair, -0.18, 0.2, chairSide * 0.85, g);
    box(0.12, 0.4, 0.12, M.chair, 0.18, 0.2, chairSide * 0.85, g);
    return g;
  }

  function buildSofa() {
    const g = new THREE.Group();
    box(2.2, 0.45, 0.9, M.sofa, 0, 0.22, 0, g);
    box(2.2, 0.45, 0.25, M.sofa, 0, 0.55, -0.38, g);
    box(2.4, 0.04, 1.6, M.rug, 0, 0.03, 0.9, g);
    return g;
  }

  function buildPlant() {
    const g = new THREE.Group();
    box(0.4, 0.4, 0.4, M.pot, 0, 0.2, 0, g);
    box(0.5, 0.7, 0.5, M.plant, 0, 0.75, 0, g);
    box(0.34, 0.5, 0.34, M.plant, 0, 1.25, 0, g);
    return g;
  }

  function buildShelf() {
    const g = new THREE.Group();
    box(1.6, 1.9, 0.5, M.shelf, 0, 0.95, 0, g);
    for (let i = 0; i < 5; i++) {
      box(0.28, 0.3 + Math.random() * 0.35, 0.34, i % 2 ? M.book : M.paper, -0.55 + i * 0.28, 1.15, 0.12, g);
    }
    return g;
  }

  function buildCooler() {
    const g = new THREE.Group();
    box(0.45, 0.9, 0.45, M.cooler, 0, 0.45, 0, g);
    box(0.3, 0.35, 0.3, new THREE.MeshStandardMaterial({ color: 0x9fd8e8, roughness: .3, transparent: true, opacity: .7 }), 0, 1.05, 0, g);
    return g;
  }

  function buildCopy() {
    const g = new THREE.Group();
    box(1.3, 0.9, 1.1, M.copy, 0, 0.45, 0, g);
    box(1.3, 0.18, 0.7, M.copy, 0, 1.0, -0.18, g);
    box(0.9, 0.06, 0.4, M.paper, 0, 0.62, 0.45, g);
    return g;
  }

  // Writing station: a small table with a typewriter + sheet (used by agents
  // working text tasks — docs, notes, DEVLOG, reports).
  function buildTypewriter(item) {
    const g = new THREE.Group();
    box(1.0, 0.1, 0.7, M.deskTop, 0, 0.74, 0, g);
    box(0.1, 0.7, 0.6, M.desk, -0.4, 0.38, 0, g);
    box(0.1, 0.7, 0.6, M.desk, 0.4, 0.38, 0, g);
    box(0.62, 0.22, 0.44, M.copy, 0, 0.9, 0, g);          // machine body
    for (let r = 0; r < 2; r++) for (let k = 0; k < 6; k++) {
      box(0.055, 0.04, 0.055, M.paper, -0.225 + k * 0.09, 1.02, 0.02 + r * 0.1, g); // keys
    }
    box(0.5, 0.05, 0.08, M.screen, 0, 1.06, -0.22, g);    // carriage
    box(0.34, 0.3, 0.02, M.paper, 0, 1.24, -0.26, g);     // sheet of paper
    const chairSide = item.facing === 'N' ? -1 : 1;
    box(0.42, 0.08, 0.42, M.chair, 0, 0.42, chairSide * 0.7, g);
    box(0.42, 0.4, 0.1, M.chair, 0, 0.62, chairSide * 0.92, g);
    return g;
  }

  const FURNITURE_TYPES = {
    desk:       { label: 'Desk',         w: 1, h: 1, build: buildDesk,       defaultFacing: 'S' },
    typewriter: { label: 'Typewriter',   w: 1, h: 1, build: buildTypewriter, defaultFacing: 'S' },
    sofa:       { label: 'Sofa',         w: 2, h: 1, build: buildSofa },
    plant:      { label: 'Plant',        w: 1, h: 1, build: buildPlant },
    shelf:      { label: 'Shelf',        w: 1, h: 1, build: buildShelf },
    cooler:     { label: 'Water cooler', w: 1, h: 1, build: buildCooler },
    copy:       { label: 'Copy machine', w: 1, h: 1, build: buildCopy },
  };

  // --- Placement attributes ---
  // mount/support/blocks/snap come straight from the catalog entry; the few
  // procedural types (no catalog row) default to floor-standing, blocking,
  // grid-snapped furniture.
  function typeEntry(type) { return FURNITURE_TYPES[type] || null; }
  function typeMount(type) { const t = typeEntry(type); return (t && t.mount) || 'floor'; }
  function typeSupport(type) { const t = typeEntry(type); return (t && t.support) || null; }
  function typeBlocks(type) { const t = typeEntry(type); return t ? !!t.blocks : true; }
  function typeSnap(type) { const t = typeEntry(type); return t ? !!t.snap : true; }
  function typeWallY(type) { const t = typeEntry(type); return (t && t.defaultWallY != null) ? t.defaultWallY : 1.9; }
  // Surface and wall items place freely (not grid-snapped); floor items snap.
  function isFreePlacement(type) { return typeMount(type) !== 'floor'; }
  function isWallType(type) { return typeMount(type) === 'wall'; }

  // ---------- Wall-mount placement (single source of truth) ----------
  // A wall item's `rot` encodes its wall: 0 north, 90 west, 180 south, 270 east
  // (the measured convention: north clock works at rot 0, west at rot 90).
  // The model's front face is local +Z for the whole pack (dial/screen/board),
  // so the back face is local -Z; the group is placed so the back face sits
  // exactly ON the wall plane and the front faces into the room. The voxel
  // bboxes are NOT origin-centred, so every offset comes from the measured
  // per-model bbox (catalog bboxMin/bboxMax * fit), never from size/2.
  const WALL_DEFS = {
    north: { rot: 0,   axis: 'z', plane: -halfH, along: 'x' },
    south: { rot: 180, axis: 'z', plane:  halfH, along: 'x' },
    west:  { rot: 90,  axis: 'x', plane: -halfW, along: 'z' },
    east:  { rot: 270, axis: 'x', plane:  halfW, along: 'z' },
  };
  function wallFromRot(rot) {
    const r = ((rot || 0) % 360 + 360) % 360;
    if (r === 180) return 'south';
    if (r === 90) return 'west';
    if (r === 270) return 'east';
    return 'north';
  }
  // Scaled bbox for a model in group-local units (fallback: centred size box).
  function wallBBox(type) {
    const e = MODEL_BY_TYPE[type];
    const t = FURNITURE_TYPES[type];
    const fit = (t && t.fit) || 1;
    if (e && Array.isArray(e.bboxMin) && Array.isArray(e.bboxMax)) {
      return {
        min: [e.bboxMin[0] * fit, e.bboxMin[1] * fit, e.bboxMin[2] * fit],
        max: [e.bboxMax[0] * fit, e.bboxMax[1] * fit, e.bboxMax[2] * fit],
      };
    }
    const s = (t && t.size) || [1, 1, 0.1];
    return { min: [-s[0] / 2 * fit, -s[1] / 2 * fit, -s[2] / 2 * fit], max: [s[0] / 2 * fit, s[1] / 2 * fit, s[2] / 2 * fit] };
  }
  // Group transform for a wall item: {x, y, z, rot(deg)}. The back face (the
  // side touching the wall) is on the wall plane; the model's visual centre
  // sits at item.y and its centre along the wall sits at the stored
  // cell+offset. `facing` (catalog, 0 or 180) is the model's own front-face
  // direction: most wall decor faces local +Z, but TVs/whiteboards/picture
  // frames/doors draw their face on local -Z, so they need a 180° flip.
  function wallMountPlacement(item) {
    const bb = wallBBox(item.type);
    const t = FURNITURE_TYPES[item.type];
    const fit = (t && t.fit) || 1;
    const facing = (MODEL_BY_TYPE[item.type] && MODEL_BY_TYPE[item.type].facing) || 0;
    const backLocal = facing === 180 ? bb.max[2] : bb.min[2];
    const xc = (bb.min[0] + bb.max[0]) / 2;
    const yc = (bb.min[1] + bb.max[1]) / 2;
    const wall = wallFromRot(item.rot);
    const def = WALL_DEFS[wall];
    const theta = ((def.rot + facing) * Math.PI) / 180;
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    let along;
    if (def.along === 'x') {
      const base = cellToWorld(item.cx, 0).x;
      along = base + ((item.ox != null ? item.ox : 0.5) - 0.5) * CELL;
    } else {
      const base = cellToWorld(0, item.cz).z;
      along = base + ((item.oz != null ? item.oz : 0.5) - 0.5) * CELL;
    }
    let x, z;
    if (wall === 'north' || wall === 'south') {
      // depth axis = z: back face world z = group.z + backLocal*cosT = plane
      x = along - xc * cosT;                    // local x centre tracks along
      z = def.plane - backLocal * cosT;
    } else {
      // depth axis = x: back face world x = group.x + backLocal*sinT = plane
      x = def.plane - backLocal * sinT;
      z = along + xc * sinT;                    // local x centre tracks along (z)
    }
    // Anchor on the bbox bottom for floor-standing wall items (doors, whose
    // defaultWallY is 0); otherwise anchor on the bbox centre so item.y is the
    // visual centre height the user picks on the wall.
    const anchor = typeWallY(item.type) === 0 ? bb.min[1] : yc;
    return { x, y: (item.y || 0) - anchor, z, rot: (def.rot + facing) % 360 };
  }
  // Build a wall item from a wall-pick hit (shared by the ghost preview and the
  // commit path so previewing and clicking produce the SAME transform).
  function wallItemFromPick(wp, type) {
    const def = WALL_DEFS[wp.wall];
    const t = FURNITURE_TYPES[type];
    const minY = typeWallY(type) === 0 ? 0 : 0.9;
    let y = wp.p.y;
    if (!(y >= minY && y <= 2.3)) y = typeWallY(type);
    y = Math.max(minY, Math.min(2.3, y));
    const item = { type, cx: 0, cz: 0, ox: 0.5, oz: 0.5, rot: def.rot, y };
    const { w, h } = itemDims(type, def.rot);
    if (def.along === 'x') {
      const of = offsetOf(wp.p.x, 0);
      item.cx = Math.max(0, Math.min(GRID_W - w, of.cx));
      item.ox = of.ox;
    } else {
      const of = offsetOf(0, wp.p.z);
      item.cz = Math.max(0, Math.min(GRID_H - h, of.cz));
      item.oz = of.oz;
    }
    return item;
  }

  // Footprint dimensions of a furniture type at a rotation (swap w/h at
  // 90°/270°). Single source of truth for collision/bounds/ring and the
  // navigation grid. Exposed for integration with pathfinding.
  function itemDimsInto(type, rot, out) {
    const t = FURNITURE_TYPES[type];
    let w = t ? t.w : 1, h = t ? t.h : 1;
    const r = ((rot || 0) % 360 + 360) % 360;
    if (r === 90 || r === 270) { const tmp = w; w = h; h = tmp; }
    out.w = w; out.h = h;
    return out;
  }
  function itemDims(type, rot) { return itemDimsInto(type, rot, { w: 0, h: 0 }); }
  function rotSize(item) { return itemDims(item.type, item.rot); }

  const DEFAULT_LAYOUT = [
    { type: 'copy',  cx: 1, cz: 1 },
    { type: 'desk',  cx: 9,  cz: 2, facing: 'S' },
    { type: 'desk',  cx: 11, cz: 2, facing: 'S' },
    { type: 'desk',  cx: 9,  cz: 5, facing: 'S' },
    { type: 'desk',  cx: 11, cz: 5, facing: 'S' },
    { type: 'desk',  cx: 9,  cz: 8, facing: 'N' },
    { type: 'desk',  cx: 11, cz: 8, facing: 'N' },
    { type: 'typewriter', cx: 9,  cz: 10, facing: 'N' },
    { type: 'typewriter', cx: 11, cz: 10, facing: 'N' },
    { type: 'sofa',  cx: 1,  cz: 8 },
    { type: 'shelf', cx: 13, cz: 8 },
    { type: 'plant', cx: 0,  cz: 0 },
    { type: 'plant', cx: 15, cz: 0 },
    { type: 'plant', cx: 0,  cz: 11 },
    { type: 'plant', cx: 15, cz: 11 },
    { type: 'plant', cx: 7,  cz: 0 },
    { type: 'cooler',cx: 7,  cz: 11 },
  ];

  const CATALOG = OL.catalog.data;
  const MODEL_BY_TYPE = OL.catalog.modelByType;
  OL.catalog.registerTypes(FURNITURE_TYPES);

  // Designed default office: cubicle pods (east), open desks (west), lounge,
  // coffee station and copy corner (south). `rot` orients a model (chairs face
  // their desk, couch faces the room); `y` lifts countertop items onto a surface.
  // Designed default office on a 26x18 grid (bigger room): three private
  // offices on the west wall (pods open east), two back-to-back cubicle
  // blocks of four pods (north half opens north, south half opens south, so
  // every seat is reached from an aisle), an open office of facing desk rows,
  // a lounge with two couches facing a coffee table, and a copy corner where
  // the printer sits on a table and the cabinets face the aisle.
  const MODEL_LAYOUT = [
    // poffice
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 0, cz: 1, rot: 90 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 0, cz: 1 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 1, cz: 1, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 1, cz: 2, rot: 180 },
    // poffice
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 0, cz: 4, rot: 90 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 0, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 1, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 1, cz: 5, rot: 180 },
    // poffice
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 0, cz: 7, rot: 90 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 0, cz: 7 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 1, cz: 7, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 1, cz: 8, rot: 180 },
    // cabinet
    { type: 'm:Misc/Foundry_Misc_Cabinet_01', cx: 2, cz: 3, rot: 270 },
    // plant
    { type: 'm:Misc/Foundry_Misc_Plant_01', cx: 2, cz: 6 },
    // cabinet
    { type: 'm:Misc/Foundry_Misc_Cabinet_01', cx: 2, cz: 9, rot: 270 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 6, cz: 2, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 6, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 7, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 7, cz: 3 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 9, cz: 2, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 9, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 10, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 10, cz: 3 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 6, cz: 5 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 6, cz: 5 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 7, cz: 5, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 7, cz: 6, rot: 180 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 9, cz: 5 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 9, cz: 5 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 10, cz: 5, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 10, cz: 6, rot: 180 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 15, cz: 2, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 15, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 16, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 16, cz: 3 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_01', cx: 18, cz: 2, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 18, cz: 4 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 19, cz: 4, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 19, cz: 3 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 15, cz: 5 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 15, cz: 5 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 16, cz: 5, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 16, cz: 6, rot: 180 },
    // pod
    { type: 'm:Cubicles/Foundry_Cubicle_02', cx: 18, cz: 5 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 18, cz: 5 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 19, cz: 5, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 19, cz: 6, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 6, cz: 10 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 7, cz: 10, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 7, cz: 11, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 6, cz: 14 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 7, cz: 14, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 7, cz: 13 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 9, cz: 10 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 10, cz: 10, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 10, cz: 11, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 9, cz: 14 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 10, cz: 14, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 10, cz: 13 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 12, cz: 10 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 13, cz: 10, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 13, cz: 11, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 12, cz: 14 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 13, cz: 14, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 13, cz: 13 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 15, cz: 10 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 16, cz: 10, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 16, cz: 11, rot: 180 },
    // desk
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 15, cz: 14 },
    // monitor
    { type: 'm:Misc/Electronics/Foundry_Misc_PC_01', cx: 16, cz: 14, y: 1.1 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 16, cz: 13 },
    // couch
    { type: 'm:Lounge/Foundry_Couch_Lobby_01', cx: 1, cz: 13 },
    { type: 'm:Lounge/Foundry_Couch_Lobby_01', cx: 1, cz: 16, rot: 180 },
    // coffee-table
    { type: 'm:Tables/Foundry_Table_Coffee_01', cx: 2, cz: 14 },
    // plant
    { type: 'm:Misc/Foundry_Misc_Plant_01', cx: 0, cz: 12 },
    { type: 'm:Misc/Foundry_Misc_Plant_01', cx: 5, cz: 12 },
    { type: 'm:Misc/Foundry_Misc_Plant_01', cx: 5, cz: 17 },
    // station
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 12, cz: 9 },
    // appliance
    { type: 'm:Misc/Coffee/Foundry_Misc_Coffee_01', cx: 12, cz: 9, y: 1.1 },
    // meeting
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 21, cz: 8 },
    // chair
    { type: 'm:Chairs/Foundry_Chair_Task_02', cx: 21, cz: 7 },
    { type: 'm:Chairs/Foundry_Chair_Task_01', cx: 22, cz: 9, rot: 180 },
    // copy-table
    { type: 'm:Tables/Foundry_Desk_2x1_01', cx: 21, cz: 11 },
    // printer
    { type: 'm:Misc/Electronics/Foundry_Misc_Printer_01', cx: 21, cz: 11, y: 1.1 },
    // cabinet
    { type: 'm:Misc/Foundry_Misc_Cabinet_01', cx: 24, cz: 12, rot: 270 },
    { type: 'm:Misc/Foundry_Misc_Cabinet_01', cx: 24, cz: 13, rot: 270 },
    // prop
    { type: 'm:Misc/Trashcans/Foundry_Misc_Trashcan_01', cx: 21, cz: 14 },
    // wall
    { type: 'm:Misc/Foundry_Misc_Clock_01', cx: 3, cz: 0, y: 1.9 },
    { type: 'm:Misc/Foundry_Misc_Clock_01', cx: 12, cz: 0, y: 1.9 },
    { type: 'm:Misc/Foundry_Misc_Clock_01', cx: 20, cz: 0, y: 1.9 },
    { type: 'm:Misc/Foundry_Misc_Whiteboard_01', cx: 8, cz: 0, y: 1.8 },
    // door — Objects A pilot: hinged door_open/door_close via OfficeObjects
    { type: 'm:Misc/Foundry_Misc_Door_01', cx: 5, cz: 0, rot: 0 },
    { type: 'm:Misc/Electronics/Foundry_Misc_TV_Wall_01', cx: 25, cz: 6, rot: 270, y: 1.7 },
    { type: 'm:Misc/Electronics/Foundry_Misc_TV_Wall_01', cx: 0, cz: 13, rot: 90, y: 1.6 },
    { type: 'm:Misc/Foundry_Misc_Clock_01', cx: 10, cz: 17, rot: 180, y: 1.9 },
  ];

  let nextItemId = 1;
  function normalizeItem(it) {
    const t = FURNITURE_TYPES[it.type];
    if (!t) return null;
    const cx = Math.round(it.cx), cz = Math.round(it.cz);
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null;
    // Normalise rotation BEFORE the bounds check so a 90°/270° multi-cell
    // footprint is validated against its rotated (swapped) width/height.
    const rot = [0, 90, 180, 270].indexOf(it.rot) >= 0 ? it.rot : 0;
    const { w, h } = rotSize({ type: it.type, rot });
    if (cx < 0 || cz < 0 || cx + w > GRID_W || cz + h > GRID_H) return null;
    const facing = it.facing === 'N' ? 'N' : 'S';
    const y = Number.isFinite(it.y) && it.y > 0 ? it.y : 0;
    const ox = Number.isFinite(it.ox) ? Math.max(0, Math.min(1, Math.round(it.ox / 0.05) * 0.05)) : 0.5;
    const oz = Number.isFinite(it.oz) ? Math.max(0, Math.min(1, Math.round(it.oz / 0.05) * 0.05)) : 0.5;
    return { id: typeof it.id === 'number' ? it.id : nextItemId++, type: it.type, cx, cz, ox, oz, facing: t.defaultFacing ? facing : undefined, rot, y };
  }

  function loadLayout() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return null;
      const items = arr.map(normalizeItem).filter(Boolean);
      if (!items.length) return null;
      const seen = new Set();
      items.forEach(it => { if (seen.has(it.id)) it.id = nextItemId++; seen.add(it.id); });
      return items;
    } catch (e) { return null; }
  }

  function saveLayout() {
    try {
      const out = layout.map(it => ({ type: it.type, cx: it.cx, cz: it.cz, ox: it.ox != null ? it.ox : 0.5, oz: it.oz != null ? it.oz : 0.5, facing: it.facing, rot: it.rot || 0, y: it.y || 0 }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
    } catch (e) { /* storage unavailable — non-fatal */ }
  }

  function defaultLayout() {
    const source = (CATALOG && Array.isArray(CATALOG.models) && CATALOG.models.length) ? MODEL_LAYOUT : DEFAULT_LAYOUT;
    return source.map((it, i) => ({ id: i + 1, type: it.type, cx: it.cx, cz: it.cz, ox: it.ox != null ? it.ox : 0.5, oz: it.oz != null ? it.oz : 0.5, facing: it.facing, rot: it.rot || 0, y: it.y || 0 }));
  }

  let layout = loadLayout() || defaultLayout();
  nextItemId = Math.max(0, ...layout.map(i => i.id)) + 1;

  const furnitureGroups = new Map();

  function removeFurnitureGroup(id) {
    const rec = furnitureGroups.get(id);
    if (!rec) return;
    scene.remove(rec.group);
    if (window.OfficeObjects) window.OfficeObjects.unregisterInstance(id);
    OL.catalog.disposeInstance(rec.group);
    furnitureGroups.delete(id);
  }

  function addFurnitureGroup(item) {
    const t = FURNITURE_TYPES[item.type];
    const g = t.build(item);
    let x, z;
    let wallY = null, wallRotDeg = null;
    const mount = typeMount(item.type);
    if (mount === 'wall') {
      // Wall items: the BACK face of the model's bbox sits exactly on the wall
      // plane (gap 0). The depth axis is the model's own local z; because the
      // voxel bboxes are NOT origin-centred (e.g. a clock's z spans -0.8..-0.7),
      // the offset must come from the bbox, not from size[2]/2.
      const tr = wallMountPlacement(item);
      x = tr.x; z = tr.z;
      wallY = tr.y;
      wallRotDeg = tr.rot;
    } else if (isFreePlacement(item.type)) {
      // surface items: place within the cell (sub-grid offset), on the stored height
      const base = cellToWorld(item.cx, item.cz);
      const ox = item.ox != null ? item.ox : 0.5;
      const oz = item.oz != null ? item.oz : 0.5;
      x = base.x + (ox - 0.5) * CELL;
      z = base.z + (oz - 0.5) * CELL;
    } else {
      const c = footprintCenter(item);        // floor items keep cell snapping
      x = c.x; z = c.z;
    }
    // floor-standing item: soft contact shadow on the floor, sized to its
    // footprint (skip items resting on surfaces — y>0 — and wall-hung items)
    if (mount === 'floor' && !(item.y > 0)) {
      const t = FURNITURE_TYPES[item.type];
      let sw, sd;
      if (t && t.size) { sw = t.size[0] * (t.fit || 1); sd = t.size[2] * (t.fit || 1); }
      else { const rsz = rotSize(item); sw = rsz.w * CELL; sd = rsz.h * CELL; }
      g.add(makeContactShadow(sw * 0.92, sd * 0.92));
    }
    g.position.set(x, wallY != null ? wallY : (item.y || 0), z);
    g.rotation.y = ((wallRotDeg != null ? wallRotDeg : (item.rot || 0)) * Math.PI) / 180;
    g.traverse(o => { o.userData.itemId = item.id; });
    scene.add(g);
    furnitureGroups.set(item.id, { item, group: g });
    if (window.OfficeObjects) window.OfficeObjects.registerInstance(item, g);
  }

  function rebuildFurniture() {
    for (const id of [...furnitureGroups.keys()]) removeFurnitureGroup(id);
    layout.forEach(addFurnitureGroup);
    recomputeBlocked(layout);
    rebuildInteractables();
  }


  // ---------- Undo / redo (bounded history of layout snapshots) ----------
  // Every layout mutation (place, delete, drag-end, rotate, prop drop, reset)
  // pushes the pre-mutation state onto the undo stack. Ctrl+Z / Ctrl+Shift+Z
  // (Cmd on mac) walk the stacks; a fresh mutation clears the redo stack.
  // Snapshots carry BOTH the layout items and the seat assignments, so
  // undoing a delete restores the chair AND its seat mapping.
  const HISTORY_MAX = 50;
  const undoStack = [];
  const redoStack = [];
  function cloneLayout() { return layout.map(i => Object.assign({}, i)); }
  function snapshotState() { return { layout: cloneLayout(), seats: Object.assign({}, OL.seats.seats) }; }
  function pushLayoutHistory(snap) {
    undoStack.push(snap || snapshotState());
    if (undoStack.length > HISTORY_MAX) undoStack.shift();
    redoStack.length = 0;
  }
  function restoreLayout(snap) {
    layout = snap.layout || snap;
    OL.seats.setSeats(Object.assign({}, (snap.seats || {})));
    nextItemId = Math.max(0, ...layout.map(i => i.id)) + 1;
    rebuildFurniture();
    if (selectedItemId !== null && !layout.some(i => i.id === selectedItemId)) {
      setSelectedItem(null);
    } else {
      updateSelectionRing();
    }
    updateDeleteButton();
    saveLayout();
    saveSeats();
    syncSeatMarkers();
  }
  function undoLayout() {
    if (!undoStack.length) { sfx('error'); return; }
    redoStack.push(snapshotState());
    restoreLayout(undoStack.pop());
    sfx('undo');
    toast('UNDO ' + undoStack.length + '/' + HISTORY_MAX);
  }
  function redoLayout() {
    if (!redoStack.length) { sfx('error'); return; }
    undoStack.push(snapshotState());
    restoreLayout(redoStack.pop());
    sfx('redo');
    toast('REDO ' + redoStack.length + '/' + HISTORY_MAX);
  }

  // Kanban board on back wall (placeholder visual)
  {
    const g = new THREE.Group(); g.position.set(2.5, 1.5, -halfH + 0.05); scene.add(g);
    box(3.2, 1.4, 0.1, M.board, 0, 0, 0, g);
    for (let i = 0; i < 3; i++) box(0.7, 0.9, 0.12, M.paper, -1.05 + i * 1.05, 0, 0.06, g);
  }

  // Rug center (decor, non-blocking)
  {
    const { x, z } = cellToWorld(1, 9);
    box(3.6, 0.03, 2.6, M.rug, x + 0.5, 0.02, z + 0.5);
  }

  // ---------- Interactable objects (derived from furniture) ----------
  function rebuildInteractables() {
    interactables = [];
    layout.forEach(it => {
      const { w, h } = rotSize(it);
      const cells = [];
      for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < h; dz++) cells.push([it.cx + dx, it.cz + dz]);
      const role = (FURNITURE_TYPES[it.type] || {}).role;
      if (it.type.indexOf('m:') === 0) {
        // Objects A: config-matched items with no catalog role (door, PC,
        // wall TV…) register as interactables under their object key, so tool
        // routing (card D) and agents can target them.
        if (!role && window.OfficeObjects && window.OfficeObjects.objectKeyForItem) {
          const okey = window.OfficeObjects.objectKeyForItem(it);
          if (okey) interactables.push({ id: okey, label: window.OfficeObjects.labelFor(okey) || okey, cells });
        }
        // interactables register from role (a surface coffee machine on a
        // counter still acts as a cooler; a floor printer as copy machine)
        if (role === 'desk') interactables.push({ id: 'desk', label: 'desk', cells });
        else if (role === 'typewriter') interactables.push({ id: 'typewriter', label: 'typewriter', cells });
        else if (role === 'lobby') interactables.push({ id: 'lobby', label: 'lobby sofa', cells, itemId: it.id });
        else if (role === 'copy') interactables.push({ id: 'copy', label: 'copy machine', cells });
        else if (role === 'cooler') interactables.push({ id: 'cooler', label: 'water cooler', cells });
        else if (role === 'study') interactables.push({ id: 'study', label: 'study shelf', cells });
      }
      else if (it.type === 'desk') interactables.push({ id: 'desk', label: 'desk', cells });
      else if (it.type === 'typewriter') interactables.push({ id: 'typewriter', label: 'typewriter', cells });
      else if (it.type === 'copy') interactables.push({ id: 'copy', label: 'copy machine', cells });
      else if (it.type === 'sofa') interactables.push({ id: 'lobby', label: 'lobby sofa', cells, itemId: it.id });
      else if (it.type === 'shelf') interactables.push({ id: 'study', label: 'study shelf', cells });
      else if (it.type === 'cooler') interactables.push({ id: 'cooler', label: 'water cooler', cells });
    });
  }
  // ---------- Design mode ----------
  let designMode = false;
  let selectedItemId = null;
  let dragItemId = null;
  let dragStart = null;
  let dragMoved = false;
  let dragGrip = null;
  let dragHistorySnapshot = null;   // pre-drag layout state, committed on drag-end

  const gridOverlay = new THREE.Group();
  {
    const pts = [];
    for (let cx = 0; cx <= GRID_W; cx++) { const x = cx - halfW; pts.push(x, 0.02, -halfH, x, 0.02, halfH); }
    for (let cz = 0; cz <= GRID_H; cz++) { const z = cz - halfH; pts.push(-halfW, 0.02, z, halfW, 0.02, z); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    gridOverlay.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.7, depthTest: false })));
    gridOverlay.children[0].renderOrder = 5;
  }
  gridOverlay.visible = false;
  scene.add(gridOverlay);

  const highlightMat = new THREE.MeshBasicMaterial({ color: 0x3fae6a, transparent: true, opacity: 0.35, depthWrite: false });
  const highlight = new THREE.Mesh(new THREE.PlaneGeometry(CELL * 0.96, CELL * 0.96), highlightMat);
  highlight.rotation.x = -Math.PI / 2;
  highlight.position.y = 0.03;
  highlight.visible = false;
  scene.add(highlight);

  const selectionMat = new THREE.MeshBasicMaterial({ color: 0xf3ead2, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
  const selectionRing = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), selectionMat);
  selectionRing.rotation.x = -Math.PI / 2;
  selectionRing.position.y = 0.035;
  selectionRing.visible = false;
  scene.add(selectionRing);

  // ---------- Hover affordance (muted ring + cursor) ----------
  // The hovered item gets a dimmer version of the selection ring so it reads
  // as interactive; the cursor switches to grab over furniture and pointer
  // over an agent, default elsewhere.
  const hoverMat = new THREE.MeshBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide });
  const hoverRing = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), hoverMat);
  hoverRing.rotation.x = -Math.PI / 2;
  hoverRing.position.y = 0.033;
  hoverRing.visible = false;
  scene.add(hoverRing);
  let hoverItemId = null;
  let _lastHx = -1, _lastHy = -1;
  function findAgentAtPointer(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const meshes = [];
    agents.forEach(a => a.mesh.traverse(o => { if (o.isMesh) meshes.push(o); }));
    const hits = raycaster.intersectObjects(meshes, false);
    if (!hits.length) return null;
    let obj = hits[0].object;
    while (obj && obj.userData.agentIndex === undefined) obj = obj.parent;
    if (obj && obj.userData.agentIndex !== undefined) return agents[obj.userData.agentIndex];
    return null;
  }
  function updateHover(e) {
    const ag = findAgentAtPointer(e);
    const furnitureId = findItemAtPointer(e);
    let cursor = '';
    // Outside design mode every furniture item is clickable (opens the Item
    // inspector), so it gets the pointer cursor; in design mode furniture is
    // grabbed/dragged and keeps the pixel-crosshair default (crosshair works
    // in both — the pixel hand = interactive, crosshair = actionable).
    if (furnitureId !== null || ag !== null) cursor = 'var(--cur-hand)';
    renderer.domElement.classList.toggle('cur-hand', cursor !== '');
    // faint hover blip (quiet, throttled by the pointermove rate limit below)
    // muted ring on the hovered furniture (skip the currently selected item —
    // its own selection ring already marks it, and it's being dragged)
    let ringId = furnitureId;
    if (ringId === selectedItemId) ringId = null;
    if (ringId !== null && ringId !== hoverItemId) {
      const it = itemById(ringId);
      if (it) {
        const { w, h } = rotSize(it);
        hoverRing.scale.set(w * CELL, h * CELL, 1);
        const c = footprintCenter(it);
        hoverRing.position.set(c.x, 0.033, c.z);
        hoverRing.visible = true;
        hoverItemId = ringId;
      }
    }
    if (ringId === null && hoverItemId !== null) { hoverRing.visible = false; hoverItemId = null; }
  }
  renderer.domElement.addEventListener('pointermove', e => {
    if (Math.abs(e.clientX - _lastHx) < 2 && Math.abs(e.clientY - _lastHy) < 2) return;
    _lastHx = e.clientX; _lastHy = e.clientY;
    updateHover(e);
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    hoverRing.visible = false; hoverItemId = null;
    renderer.domElement.classList.remove('cur-hand');
    if (designMode) { highlight.visible = false; mountHighlight.visible = false; wallHighlight.visible = false; supportRing.visible = false; }
  });

  const groundPick = new THREE.Mesh(
    new THREE.PlaneGeometry(GRID_W, GRID_H),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
  );
  groundPick.rotation.x = -Math.PI / 2;
  groundPick.position.y = 0.01;
  scene.add(groundPick);

  // Invisible vertical planes flush against the four room walls (north z=-halfH,
  // south z=+halfH, west x=-halfW, east x=+halfW), used to place wall items at
  // the pointer height.
  const wallMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const wallPickN = new THREE.Mesh(new THREE.PlaneGeometry(GRID_W + 1, 4), wallMat);
  wallPickN.position.set(0, 2, -halfH + 0.02);
  scene.add(wallPickN);
  const wallPickS = new THREE.Mesh(new THREE.PlaneGeometry(GRID_W + 1, 4), wallMat);
  wallPickS.rotation.y = Math.PI;
  wallPickS.position.set(0, 2, halfH - 0.02);
  scene.add(wallPickS);
  const wallPickW = new THREE.Mesh(new THREE.PlaneGeometry(GRID_H + 1, 4), wallMat);
  wallPickW.rotation.y = Math.PI / 2;
  wallPickW.position.set(-halfW + 0.02, 2, 0);
  scene.add(wallPickW);
  const wallPickE = new THREE.Mesh(new THREE.PlaneGeometry(GRID_H + 1, 4), wallMat);
  wallPickE.rotation.y = -Math.PI / 2;
  wallPickE.position.set(halfW - 0.02, 2, 0);
  scene.add(wallPickE);

  // Placement highlight for surface/wall items (a face at the target spot):
  // amber when a surface item has no support underneath (would fall to floor).
  const freeMat = new THREE.MeshBasicMaterial({ color: 0x3fae6a, transparent: true, opacity: 0.35, depthWrite: false });
  const amberMat = new THREE.MeshBasicMaterial({ color: 0xe0a020, transparent: true, opacity: 0.4, depthWrite: false });
  const mountHighlight = new THREE.Mesh(new THREE.PlaneGeometry(CELL * 0.6, CELL * 0.6), freeMat);
  mountHighlight.visible = false;
  scene.add(mountHighlight);
  // Surface ghost also highlights the supporting item's footprint ring.
  const supportRing = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }));
  supportRing.rotation.x = -Math.PI / 2;
  supportRing.position.y = 0.04;
  supportRing.visible = false;
  scene.add(supportRing);
  const wallHighlight = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), freeMat);
  wallHighlight.visible = false;
  scene.add(wallHighlight);

  const designBar = document.getElementById('design-bar');
  const designBtn = document.getElementById('design-btn');

  function itemById(id) {
    for (let i = 0; i < layout.length; i++) if (layout[i].id === id) return layout[i];
    return undefined;
  }

  function setSelectedItem(id) {
    selectedItemId = id;
    if (onSelected) onSelected(id);
    updateSelectionRing();
    updateDeleteButton();
    const rotBtn = document.getElementById('design-rotate');
    if (rotBtn) rotBtn.disabled = false;   // always usable: no selection rotates the pending type
    updateRotateLabel();
  }

  function updateSelectionRing() {
    const it = selectedItemId !== null ? itemById(selectedItemId) : null;
    if (!it || !designMode) { selectionRing.visible = false; return; }
    const { w, h } = rotSize(it);
    selectionRing.scale.set(w * CELL, h * CELL, 1);
    const { x, z } = footprintCenter(it);
    selectionRing.position.set(x, 0.035, z);
    selectionRing.visible = true;
  }

  // Hide both free-placement highlights.
  function hideMountHighlights() {
    mountHighlight.visible = false;
    wallHighlight.visible = false;
    supportRing.visible = false;
  }

  // Return the support item + top height under (x,z), mirroring supportHeightAt
  // but keeping the item so the surface ghost can ring it.
  function supportRecordAt(x, z, ignoreId) {
    _downOrigin.set(x, 12, z);
    raycaster.set(_downOrigin, _downDir);
    const hits = raycaster.intersectObjects(allFurnitureMeshes(), false);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const id = itemIdFromMesh(hit.object);
      if (id == null || id === ignoreId) continue;
      const it = itemById(id);
      if (!it) continue;
      const sup = typeSupport(it.type);
      if (!sup) continue;
      const n = hit.face && hit.face.normal;
      if (n && n.y < 0.6) continue;          // only upward-facing surfaces host
      return { item: it, y: it.y + sup.top };
    }
    return null;
  }

  // Surface item preview: a floor-level face at the pointer; green when there
  // is a support under the cursor, amber when it would fall to the floor.
  // Also rings the supporting item's footprint so the landing host is obvious.
  function updateSurfaceHighlight(e) {
    const p = pointAtPointer(e);
    if (!p) { hideMountHighlights(); return; }
    const rec = supportRecordAt(p.x, p.z, null);
    const sup = rec ? rec.y : null;
    mountHighlight.material = sup != null && sup > 0 ? freeMat : amberMat;
    mountHighlight.position.set(p.x, (sup != null ? sup : 0) + 0.03, p.z);
    mountHighlight.visible = true;
    wallHighlight.visible = false;
    // ring the host footprint when hovering a real support surface
    if (rec && rec.item) {
      const { w, h } = rotSize(rec.item);
      const c = footprintCenter(rec.item);
      supportRing.scale.set(w * CELL, h * CELL, 1);
      supportRing.position.set(c.x, 0.04, c.z);
      supportRing.visible = true;
    } else supportRing.visible = false;
  }

  // Wall item preview: a vertical face showing EXACTLY where the item's back
  // face will land (same transform as the commit path: wallItemFromPick +
  // wallMountPlacement), so previewing and clicking produce the same result.
  function updateWallHighlight(e) {
    const wp = wallPickAtPointer(e);
    if (!wp) { hideMountHighlights(); return; }
    const type = getPendingType();
    const item = wallItemFromPick(wp, type);
    const tr = wallMountPlacement(item);
    mountHighlight.visible = false;
    wallHighlight.material = freeMat;
    supportRing.visible = false;
    const bb = wallBBox(type);
    const facing = (MODEL_BY_TYPE[type] && MODEL_BY_TYPE[type].facing) || 0;
    const backLocal = facing === 180 ? bb.max[2] : bb.min[2];
    const along = WALL_DEFS[wp.wall].along === 'x'
      ? (bb.max[0] - bb.min[0])
      : (bb.max[2] - bb.min[2]);
    const h = Math.max(0.3, bb.max[1] - bb.min[1]);
    wallHighlight.scale.set(Math.max(0.3, along), h, 1);
    wallHighlight.rotation.set(0, tr.rot * Math.PI / 180, 0);
    // The ghost face sits at the model's BACK face (the wall plane) — exactly
    // where the committed item's back lands — nudged 0.05 off the plane so it
    // stays visible in front of the wall geometry.
    const rot = tr.rot * Math.PI / 180;
    const eps = 0.05;
    const gx = wp.wall === 'north' || wp.wall === 'south' ? tr.x : tr.x + backLocal * Math.sin(rot) + (wp.wall === 'west' ? eps : -eps);
    const gz = wp.wall === 'west' || wp.wall === 'east' ? tr.z : tr.z + backLocal * Math.cos(rot) + (wp.wall === 'north' ? eps : -eps);
    wallHighlight.position.set(gx, item.y, gz);
    wallHighlight.visible = true;
  }

  function updateHighlight(cell, type, ignoreId, rot) {
    if (!cell || !type) { highlight.visible = false; hideMountHighlights(); return; }
    const t = FURNITURE_TYPES[type];
    if (isWallType(type)) { hideMountHighlights(); return; }
    if (isFreePlacement(type)) { hideMountHighlights(); return; }
    const r = ((rot != null ? rot : getPendingRot()) % 360 + 360) % 360;
    let w = t.w, h = t.h;
    if (r === 90 || r === 270) { const tmp = w; w = h; h = tmp; }
    const x = cell.cx - halfW + w / 2;
    const z = cell.cz - halfH + h / 2;
    highlight.scale.set(w * CELL * 0.96, h * CELL * 0.96, 1);
    highlight.position.set(x, 0.03, z);
    const valid = cellsFree(type, cell.cx, cell.cz, ignoreId, r);
    highlightMat.color.setHex(valid ? 0x3fae6a : 0xc0503f);
    highlight.visible = true;
  }

  function updateDeleteButton() {
    const btn = document.getElementById('design-delete');
    if (btn) btn.disabled = selectedItemId === null;
  }

  // Angle currently shown on the Rotate button: the selected item's rot when
  // one is selected, otherwise the pending rot (rot about to be applied).
  function activeRotAngle() {
    if (selectedItemId !== null) {
      const it = itemById(selectedItemId);
      if (it) return it.rot || 0;
    }
    return getPendingRot();
  }

  // Re-label the Rotate button with the live angle (0/90/180/270).
  function updateRotateLabel() {
    const btn = document.getElementById('design-rotate');
    if (!btn) return;
    btn.textContent = 'Rotate ' + (activeRotAngle() % 360 || 0) + '\u00b0';
  }

  function updateHint() {
    if (getObjectsView()) { // card F: the Objects editor owns the hint while it is open
      const el0 = document.getElementById('design-hint-text');
      if (el0) el0.textContent = 'Objects config — bind tools + toggle state recipes · Apply stores the edit locally (same as layout) · Export JSON is the write-back channel';
      return;
    }
    const t = FURNITURE_TYPES[getPendingType()];
    const ang = getPendingRot() % 360 || 0;
    const mount = typeMount(getPendingType());
    const mountPhrase = mount === 'surface' ? 'Drop it on a desk or table' : mount === 'wall' ? 'Click a wall to hang' : 'Click the floor to place';
    const text = 'Design — ' + mountPhrase + ': ' + t.label + ' @ ' + ang + '\u00b0 · R rotates · click to select · drag to move · Delete removes';
    const el = document.getElementById('design-hint-text');
    if (el) el.textContent = text;
    updateRotateLabel();
  }

  function setDesignMode(on) {
    designMode = on;
    if (onDesignMode) onDesignMode(on);
    designBtn.classList.toggle('active', on);
    designBar.classList.toggle('open', on);
    const rb = document.getElementById('design-rotate');
    if (rb) rb.disabled = !on;
    gridOverlay.visible = on;
    highlight.visible = false;
    mountHighlight.visible = false;
    wallHighlight.visible = false;
    supportRing.visible = false;
    selectionRing.visible = false;
    const featurePanel = document.getElementById('feature-panel');
    if (featurePanel) featurePanel.style.display = on ? 'none' : '';
    const hint = document.getElementById('hint');
    if (on) {
      closeMenu();
      if (hint) hint.style.display = 'none';
      updateHint();
    } else {
      setSelectedItem(null);
      if (hint) { hint.style.display = ''; hint.textContent = 'Drag to orbit · Right/Shift-drag to pan · Scroll to zoom · Double-click to focus'; }
    }
  }

  designBtn.addEventListener('click', () => { sfx(designMode ? 'undo' : 'select'); setDesignMode(!designMode); });





  document.getElementById('design-delete').addEventListener('click', () => {
    if (selectedItemId === null) return;
    deleteItem(selectedItemId);
  });

  function rotateSelected(dir) {
    const step = dir === -1 ? 270 : 90;      // -1 -> rotate the other way (Shift+R)
    if (selectedItemId === null) { setPendingRot((getPendingRot() + step) % 360); updateHint(); return; }
    const it = itemById(selectedItemId);
    if (!it) return;
    pushLayoutHistory();                    // undoable rotation
    it.rot = ((it.rot || 0) + step) % 360;
    removeFurnitureGroup(it.id);
    addFurnitureGroup(it);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
    updateHint();
    updateRotateLabel();
    updateSelectionRing();
  }
  document.getElementById('design-rotate').addEventListener('click', () => rotateSelected(1));

  document.getElementById('design-reset').addEventListener('click', () => {
    pushLayoutHistory();                    // reset becomes undoable, no confirm dialog
    layout = defaultLayout();
    nextItemId = layout.length + 1;
    // seats for items that no longer exist are dropped (undo restores them)
    const ids = new Set(layout.map(i => String(i.id)));
    if (OL.seats.pruneSeats(ids)) saveSeats();
    setSelectedItem(null);
    rebuildFurniture();
    syncSeatMarkers();
    saveLayout();
    sfx('select');
    toast('LAYOUT RESET');
  });

  function deleteItem(id) {
    pushLayoutHistory();                    // undoable delete
    layout = layout.filter(i => i.id !== id);
    OL.seats.dropSeatFor(id);   // seat cleared with the chair
    if (selectedItemId === id) setSelectedItem(null);
    removeFurnitureGroup(id);
    recomputeBlocked(layout);
    rebuildInteractables();
    syncSeatMarkers();
    saveLayout();
    sfx('delete');
  }

  // ---------- Placement (catalog-driven: mount/support/blocks/snap) ----------
  // All placed furniture meshes (surface + wall + floor). A support lookup must
  // consider props with support too, not just majors.
  function allFurnitureMeshes() {
    const meshes = [];
    furnitureGroups.forEach(rec => rec.group.traverse(o => { if (o.isMesh) meshes.push(o); }));
    return meshes;
  }
  function itemIdFromMesh(obj) {
    let o = obj;
    while (o && o.userData.itemId === undefined) o = o.parent;
    return o ? o.userData.itemId : null;
  }

  const _downOrigin = new THREE.Vector3();
  const _downDir = new THREE.Vector3(0, -1, 0);

  // Topmost support surface height at a world (x,z): raycast straight down and
  // take the nearest hit that belongs to an item with a non-null `support`.
  // Rest height = that item's own y + support.top (e.g. printer on a cabinet:
  // 0 + 2.2; papers on that printer: 2.2 + 0.7). Returns null when nothing
  // hosts (there the item falls to the floor at y=0 with an amber highlight).
  function supportHeightAt(x, z, ignoreId) {
    _downOrigin.set(x, 12, z);
    raycaster.set(_downOrigin, _downDir);
    const hits = raycaster.intersectObjects(allFurnitureMeshes(), false);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const id = itemIdFromMesh(hit.object);
      if (id == null || id === ignoreId) continue;
      const it = itemById(id);
      if (!it) continue;
      const sup = typeSupport(it.type);
      if (!sup) continue;
      const n = hit.face && hit.face.normal;
      if (n && n.y < 0.6) continue;          // only upward-facing surfaces host
      return it.y + sup.top;
    }
    return null;
  }

  // Sub-grid cell + offsets (0..1) for a world point.
  function offsetOf(x, z) {
    const cx = Math.floor(x + halfW);
    const cz = Math.floor(z + halfH);
    const cellX = cx - halfW, cellZ = cz - halfH;
    let ox = (x - cellX) / CELL;
    let oz = (z - cellZ) / CELL;
    ox = Math.max(0, Math.min(1, Math.round(ox / 0.05) * 0.05));
    oz = Math.max(0, Math.min(1, Math.round(oz / 0.05) * 0.05));
    return { cx, cz, ox, oz };
  }

  // Centre of a type's footprint at a cell + rotation (for floor support lookups).
  function placeCenter(type, cx, cz, rot) {
    const r = ((rot || 0) % 360 + 360) % 360;
    let w = FURNITURE_TYPES[type].w, h = FURNITURE_TYPES[type].h;
    if (r === 90 || r === 270) { const t = w; w = h; h = t; }
    return { x: cx - halfW + w / 2, z: cz - halfH + h / 2 };
  }

  // Raycast the pointer onto all furniture (then the ground) for a world point.
  function pointAtPointer(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(allFurnitureMeshes(), false);
    if (hits.length) return hits[0].point;
    const ghits = raycaster.intersectObject(groundPick, false);
    return ghits.length ? ghits[0].point : null;
  }

  // Floor item: snap to cells, keep cellsFree collision; when an occupied cell
  // has a believable support under it, stack on top instead of refusing.
  function placeFloor(type, cx, cz) {
    const t = FURNITURE_TYPES[type];
    const free = cellsFree(type, cx, cz, null, getPendingRot());
    const c = placeCenter(type, cx, cz, getPendingRot());
    const sup = supportHeightAt(c.x, c.z, null);
    const onSupport = sup != null && sup > 0;
    if (!free && !onSupport) { sfx('error'); return null; }          // occupied, nothing to host
    const item = { id: nextItemId++, type, cx, cz, ox: 0.5, oz: 0.5, rot: getPendingRot(), y: onSupport ? sup : 0 };
    if (type === 'desk') item.facing = t.defaultFacing || 'S';
    pushLayoutHistory();                    // undoable place
    layout.push(item);
    addFurnitureGroup(item);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
    sfx('place');
    toast('+1 ' + itemTypeLabel(item).toUpperCase() + ' PLACED');
    return item;
  }

  // Surface item: place at the pointer, rest on the support under it (y =
  // host.y + host.support.top) or fall to the floor at y=0.
  function placeSurfaceAtPointer(e) {
    const target = pointAtPointer(e);
    let px, pz;
    if (target) { px = target.x; pz = target.z; }
    else {
      const cell = cellAtPointer(e, getPendingType());
      if (!cell) return null;
      px = cell.cx - halfW + 0.5; pz = cell.cz - halfH + 0.5;
    }
    const sup = supportHeightAt(px, pz, null);
    const y = sup != null ? sup : 0;
    const of = offsetOf(px, pz);
    const item = { id: nextItemId++, type: getPendingType(), cx: Math.max(0, Math.min(GRID_W - 1, of.cx)), cz: Math.max(0, Math.min(GRID_H - 1, of.cz)), ox: of.ox, oz: of.oz, rot: getPendingRot(), y };
    pushLayoutHistory();                    // undoable prop drop
    layout.push(item);
    addFurnitureGroup(item);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
    sfx('place');
    toast('+1 ' + itemTypeLabel(item).toUpperCase() + ' PLACED');
    return item;
  }

  // Wall item: snap to the nearest wall plane (north z=-halfH, south z=+halfH,
  // west x=-halfW, east x=+halfW), at the pointer height clamped to [0.9, 2.3]
  // (doors anchor at the floor, y=0), defaulting to defaultWallY.
  function wallPickAtPointer(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const candidates = [
      { mesh: wallPickN, wall: 'north' },
      { mesh: wallPickS, wall: 'south' },
      { mesh: wallPickW, wall: 'west' },
      { mesh: wallPickE, wall: 'east' },
    ];
    let best = null;
    for (const c of candidates) {
      const hits = raycaster.intersectObject(c.mesh, false);
      if (hits[0] && (!best || hits[0].distance < best.distance)) {
        best = { p: hits[0].point, wall: c.wall, rot: WALL_DEFS[c.wall].rot };
      }
    }
    return best;
  }

  function placeWallAtPointer(e) {
    const wp = wallPickAtPointer(e);
    if (!wp) return null;
    const type = getPendingType();
    const item = wallItemFromPick(wp, type);
    item.id = nextItemId++;
    pushLayoutHistory();                    // undoable wall place
    layout.push(item);
    addFurnitureGroup(item);
    recomputeBlocked(layout);
    rebuildInteractables();
    saveLayout();
    sfx('place');
    toast('+1 ' + itemTypeLabel(item).toUpperCase() + ' PLACED');
    return item;
  }

  function findItemAtPointer(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const meshes = [];
    furnitureGroups.forEach(rec => rec.group.traverse(o => { if (o.isMesh) meshes.push(o); }));
    const hits = raycaster.intersectObjects(meshes, false);
    if (!hits.length) return null;
    let obj = hits[0].object;
    while (obj && obj.userData.itemId === undefined) obj = obj.parent;
    return obj ? obj.userData.itemId : null;
  }

  function cellAtPointer(e, type) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(groundPick, false);
    if (!hits.length) return null;
    const p = hits[0].point;
    const t = FURNITURE_TYPES[type || getPendingType()];
    const r = ((getPendingRot() || 0) % 360 + 360) % 360;
    let w = t.w, h = t.h;
    if (r === 90 || r === 270) { const tmp = w; w = h; h = tmp; }
    const cx = Math.round(p.x + halfW - w / 2);
    const cz = Math.round(p.z + halfH - h / 2);
    return { cx, cz };
  }

  function handleDesignPointerDown(e) {
    const itemId = findItemAtPointer(e);
    if (itemId !== null) {
      const hit = itemById(itemId);
      const pendMount = typeMount(getPendingType());
      const hitMount = typeMount(hit.type);
      // Free placements (surface/wall) defer to placement when the pointer hits
      // a host (floor item or, for surface, any furniture); clicking a peer of
      // the same mount selects it instead.
      if (pendMount !== 'floor' &&
          (hitMount === 'floor' || (pendMount === 'surface' && hitMount === 'wall'))) {
        dragItemId = null; dragGrip = null; return;
      }
      setSelectedItem(itemId);
      dragItemId = itemId;
      dragMoved = false;
      dragHistorySnapshot = snapshotState();   // one undo step per completed drag
      const it = itemById(itemId);
      dragStart = { cx: it.cx, cz: it.cz };
      // remember where the item was grabbed, relative to the hit point, so a
      // surface item doesn't jump when dragged to a new support
      dragGrip = null;
      const rec = furnitureGroups.get(itemId);
      if (rec && isFreePlacement(it.type)) {
        const target = pointAtPointer(e);
        if (target) dragGrip = { x: rec.group.position.x - target.x, z: rec.group.position.z - target.z, y: rec.group.position.y - target.y };
        else dragGrip = { x: 0, z: 0, y: 0 };
      }
    } else {
      dragItemId = null;
      dragGrip = null;
    }
  }

  function handleDesignPointerMove(e) {
    if (dragItemId !== null) {
      const it = itemById(dragItemId);
      if (!it) return;
      const gp = furnitureGroups.get(dragItemId);
      if (!gp) return;
      if (isFreePlacement(it.type)) {
        // surface/wall drag: follow the pointer's world point
        const target = pointAtPointer(e);
        let p;
        if (target) p = { x: target.x, z: target.z };
        else {
          const c = cellAtPointer(e, it.type);
          if (!c) return;
          p = { x: c.cx - halfW + 0.5, z: c.cz - halfH + 0.5 };
        }
        const gx = p.x + (dragGrip ? dragGrip.x : 0);
        const gz = p.z + (dragGrip ? dragGrip.z : 0);
        if (isWallType(it.type)) {
          // wall item: keep height, track along the item's OWN wall plane
          // (rot encodes the wall); reuse the commit transform so a dragged
          // item stays flush and at its height
          const wall = wallFromRot(it.rot);
          const mesh = wall === 'north' ? wallPickN : wall === 'south' ? wallPickS : wall === 'west' ? wallPickW : wallPickE;
          pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
          pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
          raycaster.setFromCamera(pointer, camera);
          const hits = raycaster.intersectObject(mesh, false);
          const wp = hits[0] ? { p: hits[0].point, wall } : null;
          if (wp) {
            const def = WALL_DEFS[wall];
            const { w, h } = itemDims(it.type, def.rot);
            const along = def.along === 'x' ? wp.p.x : wp.p.z;
            if (def.along === 'x') {
              const of = offsetOf(along, 0);
              it.cx = Math.max(0, Math.min(GRID_W - w, of.cx)); it.ox = of.ox;
            } else {
              const of = offsetOf(0, along);
              it.cz = Math.max(0, Math.min(GRID_H - h, of.cz)); it.oz = of.oz;
            }
            const tr = wallMountPlacement(it);
            gp.group.position.set(tr.x, tr.y, tr.z);
          }
        } else {
          const sup = supportHeightAt(gx, gz, it.id);
          it.y = sup != null ? sup : 0;
          const of = offsetOf(gx, gz);
          it.ox = of.ox; it.oz = of.oz;
          it.cx = Math.max(0, Math.min(GRID_W - 1, of.cx));
          it.cz = Math.max(0, Math.min(GRID_H - 1, of.cz));
          gp.group.position.set(it.cx - halfW + it.ox, it.y, it.cz - halfH + it.oz);
        }
        updateSelectionRing();
        return;
      }
      // floor drag: cell-snapped
      const t = FURNITURE_TYPES[it.type];
      const c0 = cellAtPointer(e, it.type);
      if (!c0) return;
      const { w, h } = rotSize(it);
      const cx = Math.max(0, Math.min(GRID_W - w, c0.cx));
      const cz = Math.max(0, Math.min(GRID_H - h, c0.cz));
      it.cx = cx; it.cz = cz;                // persist the move (not just the mesh)
      it.ox = 0.5; it.oz = 0.5;
      gp.group.position.set(cx - halfW + w / 2, 0, cz - halfH + h / 2);
      dragMoved = dragMoved || (cx !== dragStart.cx || cz !== dragStart.cz);
      updateHighlight({ cx, cz }, it.type, dragItemId, it.rot);
      return;
    }
    // hover preview for the pending type
    if (isWallType(getPendingType())) { updateWallHighlight(e); return; }
    if (isFreePlacement(getPendingType())) { updateSurfaceHighlight(e); return; }
    const cell = cellAtPointer(e);
    if (cell) updateHighlight(cell, getPendingType(), null);
  }

  function handleDesignPointerUp(e) {
    const wasDragging = dragItemId !== null;
    const itemId = dragItemId;
    dragItemId = null; dragMoved = false; dragStart = null;
    dragGrip = null;
    highlight.visible = false;
    hideMountHighlights();

    if (!downPos) return;
    const dx = e.clientX - downPos[0], dy = e.clientY - downPos[1];
    downPos = null;
    const small = Math.hypot(dx, dy) <= 5;

    if (wasDragging && itemId !== null) {
      const it = itemById(itemId);
      if (it) {
        // commit the final placement (already mirrored on the group) as one
        // undoable drag; a click that never moved leaves the history untouched
        {
          const prevSnap = dragHistorySnapshot ? dragHistorySnapshot.layout.find(s => s.id === itemId) : null;
          const ser = x => JSON.stringify([x.cx || 0, x.cz || 0, Math.round((x.ox != null ? x.ox : 0.5) * 100), Math.round((x.oz != null ? x.oz : 0.5) * 100), x.rot || 0, Math.round((x.y || 0) * 100), x.facing || '']);
          if (dragHistorySnapshot && (!prevSnap || ser(prevSnap) !== ser(it))) pushLayoutHistory(dragHistorySnapshot);
        }
        dragHistorySnapshot = null;
        saveLayout();
        recomputeBlocked(layout);
        rebuildInteractables();
        updateSelectionRing();
      }
      return;
    }

    if (!small) return;

    const itemIdAtClick = findItemAtPointer(e);
    const pendMount = typeMount(getPendingType());
    if (pendMount === 'floor') {
      if (itemIdAtClick !== null) { setSelectedItem(itemIdAtClick); return; }
      const cell = cellAtPointer(e);
      if (cell) {
        const placed = placeFloor(getPendingType(), cell.cx, cell.cz);
        setSelectedItem(placed ? layout[layout.length - 1].id : null);
        return;
      }
      setSelectedItem(null);
      return;
    }
    // surface / wall pending: clicking an existing item of the same mount
    // selects it; otherwise place at the pointer.
    const hit = itemIdAtClick !== null ? itemById(itemIdAtClick) : null;
    if (hit && typeMount(hit.type) === pendMount) { setSelectedItem(itemIdAtClick); return; }
    if (isWallType(getPendingType())) {
      const pl = placeWallAtPointer(e);
      setSelectedItem(pl ? layout[layout.length - 1].id : null);
    } else {
      const pl = placeSurfaceAtPointer(e);
      setSelectedItem(pl ? layout[layout.length - 1].id : null);
    }
    hideMountHighlights();
  }
  function nextId() { return nextItemId++; }

  function init(d) {
    sfx = d.sfx;
    toast = d.toast;
    agents = d.agents;
    closeMenu = d.closeMenu;
    itemTypeLabel = d.itemTypeLabel;
    getObjectsView = d.getObjectsView;
    getPendingType = d.getPendingType;
    getPendingRot = d.getPendingRot;
    setPendingRot = d.setPendingRot;
    onDesignMode = d.onDesignMode;
    onSelected = d.onSelected;
    rebuildFurniture();
  }

  return {
    init, nextId,
    FURNITURE_TYPES, typeEntry, typeMount, typeSupport, typeBlocks, typeSnap, typeWallY,
    isFreePlacement, isWallType, WALL_DEFS, wallFromRot, wallBBox, wallMountPlacement,
    itemDims, rotSize, footprintCenter, cellsFree, itemById,
    addFurnitureGroup, removeFurnitureGroup, rebuildFurniture, rebuildInteractables,
    saveLayout, loadLayout, normalizeItem, pushLayoutHistory, undoLayout, redoLayout,
    undoStack, redoStack, snapshotState, deleteItem, rotateSelected,
    setSelectedItem, setDesignMode, updateHint, updateRotateLabel,
    findItemAtPointer, findAgentAtPointer, updateHover,
    handleDesignPointerDown, handleDesignPointerMove, handleDesignPointerUp,
    wallMeshes, placeFloor, placeSurfaceAtPointer, placeWallAtPointer, wallPickAtPointer,
    supportHeightAt, offsetOf, allFurnitureMeshes,
    get layout() { return layout; },
    get interactables() { return interactables; },
  };
})();