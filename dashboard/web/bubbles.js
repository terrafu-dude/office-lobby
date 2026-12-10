window.OL = window.OL || {};
OL.bubbles = (function () {
  'use strict';

  let camera = null, agents = null, wallMeshes = null;
  let labelEntry = null, getSelectedAgent = null, getRailOpen = null;
  let LABEL_NEAR = 0, LABEL_FAR = 0;

  function init(deps) {
    camera = deps.camera; agents = deps.agents; wallMeshes = deps.wallMeshes;
    labelEntry = deps.labelEntry;
    getSelectedAgent = deps.getSelectedAgent; getRailOpen = deps.getRailOpen;
    LABEL_NEAR = deps.labelNear; LABEL_FAR = deps.labelFar;
  }

  // Bubble DOM elements
  function makeBubble() {
    const div = document.createElement('div');
    div.className = 'bubble';
    const span = document.createElement('span');
    span.className = 'bub-text';
    div.appendChild(span);
    div.style.opacity = '0';
    // Park off-screen until relayout places it: setBubble flips opacity to 1
    // immediately, and a fresh div without left/top would otherwise flash at
    // its static flow position (top-left corner) for a frame — reading as a
    // bubble "floating in space".
    div.style.left = '-9999px';
    div.style.top = '0px';
    document.body.appendChild(div);
    return div;
  }

  // Bubble display text: clamp by kind so a bubble never becomes a wall of
  // text. Tool = just the tool name; thought = short (2 lines); everything
  // else = 3 lines. Long unbroken tokens (pasteable paths) are truncated
  // mid-word so they collapse instead of blowing the bubble out.
  const BUBBLE_LIMIT = { tool: 26, thought: 68, chat: 92, thinking: 92, message: 92 };
  function clampBubbleText(text, kind) {
    let s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (kind === 'tool') {
      const name = s.replace(/^[▸→>:•\-\s]+/, '');
      return '▸ ' + (name || 'tool');
    }
    const limit = BUBBLE_LIMIT[kind] || BUBBLE_LIMIT.message;
    if (s.length <= limit) return s;
    // Break an over-long unbroken token (a pasted path) mid-word.
    s = s.replace(/(\S{40})(?=\S)/g, '$1 ');
    if (s.length <= limit) return s;
    let cut = limit;
    if (/\s/.test(s)) cut = s.lastIndexOf(' ', limit);
    if (cut < Math.floor(limit * 0.5)) cut = limit;
    return s.slice(0, cut).replace(/[\s,;.:!?…\-–—]+$/, '') + '…';
  }

  // Retro-safe bubble styling (CSS variables only — this file is the deploy
  // unit, so the clamp rules ship with bubbles.js, not just index.html).
  (function injectBubbleCSS() {
    if (document.getElementById('office-bubble-css')) return;
    const st = document.createElement('style');
    st.id = 'office-bubble-css';
    st.textContent =
      '.bubble { max-width: 220px; max-height: 15vh; overflow: hidden; word-break: break-all; overflow-wrap: anywhere; }' +
      '.bubble .bub-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }' +
      '.bubble.thought .bub-text { -webkit-line-clamp: 2; }' +
      '.bubble.tool { max-width: 140px; font-style: italic; opacity: .85; }' +
      '.bubble.tool .bub-text { -webkit-line-clamp: 1; }';
    document.head.appendChild(st);
  })();

  function setBubble(agent, text, kind, seconds, live) {
    if (!agent.bubbles) agent.bubbles = [];
    // Dedupe: an identical consecutive message on the most recent live bubble
    // just extends its lifetime — no second bubble, no stutter.
    const lastB = agent.bubbles[agent.bubbles.length - 1];
    if (lastB && lastB.timer > 0 && lastB.text === text && lastB.kind === kind) {
      // Same text already on screen: ignore. Extending the timer here let a
      // repeated poll/status emit hold a bubble open indefinitely.
      return;
    }
    // Cap at 2 bubbles per agent: drop the oldest live one before adding.
    if (agent.bubbles.length >= 2) {
      const old = agent.bubbles.shift();
      if (old.div && old.div.parentNode) old.div.parentNode.removeChild(old.div);
    }
    let rec = agent.bubbles.find(b => b.timer <= 0);
    if (!rec) {
      rec = { div: makeBubble(), text: '', kind: 'thinking', timer: 0 };
      agent.bubbles.push(rec);
    }
    rec.anchor = BubbleAnchor.bind(agent);
    rec.text = text;
    rec.kind = kind;
    rec.live = !!live;
    rec.timer = seconds;
    rec.display = clampBubbleText(text, kind);
    rec.div.title = text;                       // full text in the tooltip
    rec.div.querySelector('.bub-text').textContent = rec.display;
    rec.div.className = 'bubble' +
      (kind === 'thinking' ? ' thinking' : '') +
      (kind === 'thought' ? ' thought' : '') +
      (kind === 'tool' ? ' tool' : '');
    rec.div.style.opacity = '1';
    agent.bubbleText = text;
    agent.bubbleKind = kind;
    agent.bubbleTimer = seconds;
  }

  function tickBubbles(agent, dt) {
    // update each stacked bubble's timer; fade the div when one expires
    let anyActive = false;
    let maxT = 0;
    const list = agent.bubbles;
    if (list && list.length) {
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (b.timer <= 0) continue;
        b.timer -= dt;
        if (b.timer <= 0) {
          b.div.style.opacity = '0';
          b.text = '';
        } else {
          anyActive = true;
          if (b.timer > maxT) maxT = b.timer;
        }
      }
    }
    agent.bubbleTimer = anyActive ? maxT : 0;
  }

  function removeAgentBubbles(agent) {
    // remove DOM bubbles (the per-frame updater no longer sees this agent)
    (agent.bubbles || []).forEach(b => { if (b.div && b.div.parentNode) b.div.parentNode.remove(); });
    agent.bubbles = [];
  }

  const BUBBLE_LIFT = 0.58;
  const BubbleAnchor = {
    LIFT: BUBBLE_LIFT,
    bind(target, offsetY) {
      return { target: target, offsetY: offsetY == null ? BUBBLE_LIFT : offsetY };
    },
    worldPos(anchor, out) {
      const src = anchor.target.label || anchor.target;
      out.copy(src.position);
      out.y += anchor.offsetY;
      return out;
    },
  };

  const _projV = new THREE.Vector3();

  // ---------- Bubble & label layout (shared 2D declutter) ----------
  // Labels and bubbles are laid out together in screen space each frame:
  //  - hide (never clamp) an anchor that is behind the camera, off-frustum,
  //    behind the open rail, or occluded by a room wall (raycast),
  //  - clamp the rest into the canvas (minus the open rail width),
  //  - declutter: offset vertically (up to 3 stack slots, ~40 px margin);
  //    anything that still can't be placed fades to 0.25 instead of overlapping.
  // Priority: labels first, then bubbles by kind (message > thought > tool).
  const RAIL_W = 380;                 // CSS #rail width
  const LAYOUT_MARGIN = 40;           // ~40 px clearance between items
  const STACK_MAX = 3;                // up to 3 vertical stack slots
  const PRAGMA = { chat: 1, message: 1, thinking: 1, thought: 2, tool: 3, label: 0 };
  const _occlRay = new THREE.Raycaster();
  function occludedByWall(worldPos) {
    _occlRay.set(camera.position, _occlRay.ray.direction.copy(worldPos).sub(camera.position).normalize());
    const distCam = camera.position.distanceTo(worldPos);
    const hits = _occlRay.intersectObjects(wallMeshes, false);
    for (let i = 0; i < hits.length; i++) if (hits[i].distance < distCam - 0.05) return true;
    return false;
  }
  const _viewV = new THREE.Vector3();
  // Project a world position to screen px + view-space info. `z` is signed so
  // we can reject points behind the camera (positive z) and off-frustum.
  function projForLayout(pos, out) {
    // view-space z without disturbing pos (project() applies it internally too)
    _viewV.copy(pos).applyMatrix4(camera.matrixWorldInverse);
    const viewZ = _viewV.z;
    _projV.copy(pos).project(camera);                            // NDC (applies view+proj once)
    const x = (_projV.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-_projV.y * 0.5 + 0.5) * window.innerHeight;
    out.x = x; out.y = y; out.z = _projV.z; out.viewZ = viewZ;
    return out;
  }
  const updateBubbles = (() => {
    const L = { x: 0, y: 0, z: 0, viewZ: 0 };
    const _items = [];
    const _itemPool = [];
    const _placed = [];
    const _rectPool = [];
    let _rectCount = 0;
    const _anchorRows = [];
    let _anchorCount = 0;
    const _slotDy = [];
    const _anchorV = new THREE.Vector3();
    const OCCL_EPS = 0.05;
    let _occRow = null, _occSlot = 0;
    let _wallVer = 0, _wallSnapCount = 0;
    const _wallSnap = [];
    function newOcc() {
      return { camX: 0, camY: 0, camZ: 0, x: 0, y: 0, z: 0, wallVer: -1, hit: false, valid: false };
    }
    function wallVersion() {
      let changed = wallMeshes.length !== _wallSnapCount;
      _wallSnapCount = wallMeshes.length;
      for (let i = 0; i < wallMeshes.length; i++) {
        const e = wallMeshes[i].matrixWorld.elements;
        const base = i * 16;
        for (let k = 0; k < 16; k++) {
          const v = e[k];
          if (_wallSnap[base + k] !== v) { _wallSnap[base + k] = v; changed = true; }
        }
      }
      if (changed) _wallVer++;
      return _wallVer;
    }
    function occludedThrottled(worldPos) {
      const c = _occRow ? _occRow.occ[_occSlot] : null;
      const cp = camera.position;
      if (c && c.valid && c.wallVer === _wallVer &&
          Math.abs(cp.x - c.camX) <= OCCL_EPS && Math.abs(cp.y - c.camY) <= OCCL_EPS && Math.abs(cp.z - c.camZ) <= OCCL_EPS &&
          Math.abs(worldPos.x - c.x) <= OCCL_EPS && Math.abs(worldPos.y - c.y) <= OCCL_EPS && Math.abs(worldPos.z - c.z) <= OCCL_EPS) {
        return c.hit;
      }
      const hit = occludedByWall(worldPos);
      if (c) {
        c.camX = cp.x; c.camY = cp.y; c.camZ = cp.z;
        c.x = worldPos.x; c.y = worldPos.y; c.z = worldPos.z;
        c.wallVer = _wallVer; c.hit = hit; c.valid = true;
      }
      return hit;
    }
    function fadeOp(d) {
      if (d > LABEL_FAR) return 0;
      if (d > LABEL_NEAR) return 1 - (d - LABEL_NEAR) / (LABEL_FAR - LABEL_NEAR);
      return 1;
    }
    function visibleAt(worldPos, out) {
      if (_occRow && _occRow.cull) return null;
      projForLayout(worldPos, L);
      if (L.viewZ > 0.02) return null;
      if (L.z < -1 || L.z > 1 || L.x < 0 || L.x > window.innerWidth || L.y < 0 || L.y > window.innerHeight) return null;
      if (getRailOpen() && L.x > window.innerWidth - RAIL_W) return null;
      if (occludedThrottled(worldPos)) return null;
      out.x = L.x; out.y = L.y;
      return out;
    }
    function anchorRow(i) {
      let row = _anchorRows[i];
      if (!row) {
        row = { a: null, list: [], label: null, bubble: null, labelPos: { x: 0, y: 0 }, bubblePos: { x: 0, y: 0 }, stackUp: 0, cull: false, occ: [newOcc(), newOcc()] };
        _anchorRows[i] = row;
      }
      return row;
    }
    function anchorPass() {
      _anchorCount = 0;
      _wallVer = wallVersion();
      for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        const row = anchorRow(i);
        row.a = a;
        const list = row.list;
        list.length = 0;
        const bubbles = a.bubbles;
        if (bubbles) {
          for (let k = 0; k < bubbles.length; k++) if (bubbles[k].timer > 0) list.push(bubbles[k]);
        }
        _occRow = row;
        _occSlot = 0;
        row.cull = fadeOp(a._labelDist) <= 0.01;
        row.label = visibleAt(a.label.position, row.labelPos);
        row.bubble = null;
        if (list.length && list[0].anchor) {
          _occSlot = 1;
          BubbleAnchor.worldPos(list[0].anchor, _anchorV);
          row.bubble = visibleAt(_anchorV, row.bubblePos);
        }
        _anchorCount++;
      }
    }
    // world-Y -> screen px gradient at a label's depth (sprite up axis).
    function labelLiftGrad(label) {
      const a = projForLayout(label.position, L);
      _projV.copy(label.position); _projV.y += 4;
      const b = projForLayout(_projV, L);
      const dz = a.y - b.y;                                  // px higher per +4 world
      return Math.abs(dz) > 0.001 ? 4 / dz : 0.1;            // world units per px
    }
    function rectsOverlap(A, B) {
      const m = LAYOUT_MARGIN;
      return !(A.x1 > B.x2 + m || B.x1 > A.x2 + m || A.y1 > B.y2 + m || B.y1 > A.y2 + m);
    }
    function poolRect() {
      let r = _rectPool[_rectCount];
      if (!r) {
        r = { x1: 0, x2: 0, y1: 0, y2: 0, owner: null };
        _rectPool[_rectCount] = r;
      }
      _rectCount++;
      return r;
    }
    function pushRectIfFree(item, cx, cy) {
      if (cx < 0 || cx > window.innerWidth || cy < 0 || cy > window.innerHeight) return false;
      // viewport clamp for the right rail + a small margin
      const right = getRailOpen() ? window.innerWidth - RAIL_W - 8 : window.innerWidth - 8;
      const x1 = Math.max(8, cx - item.w / 2), x2 = Math.min(right, cx + item.w / 2);
      const y1 = Math.max(12, cy - item.h / 2), y2 = Math.min(window.innerHeight - 6, cy + item.h / 2);
      // keep the whole box on-screen: reject a candidate pushed past the top.
      if (cy - item.h / 2 < 12) return false;
      const r = poolRect();
      r.x1 = x1; r.x2 = x2; r.y1 = y1; r.y2 = y2; r.owner = item;
      for (let i = 0; i < _placed.length; i++) if (rectsOverlap(r, _placed[i])) return false;
      _placed.push(r);
      // store the final screen centre so the item can place its px without
      // another clamp; `py` is the box CENTRE in screen px.
      item.px = cx; item.py = cy;
      item.x1 = r.x1; item.x2 = r.x2; item.y1 = r.y1; item.y2 = r.y2;
      return true;
    }
    function poolItem() {
      let it = _itemPool[_items.length];
      if (!it) {
        it = { kind: '', a: null, b: null, prio: 0, sel: false, w: 0, h: 0, op: 1, cx: 0, cy: 0, placed: false, fade: false, px: 0, py: 0, x1: 0, x2: 0, y1: 0, y2: 0 };
        _itemPool[_items.length] = it;
      }
      it.placed = false; it.fade = false; it.sel = false;
      it.px = 0; it.py = 0; it.x1 = 0; it.x2 = 0; it.y1 = 0; it.y2 = 0;
      return it;
    }
    function itemPrioCmp(p, q) { return p.prio - q.prio || (q.sel ? 1 : 0) - (p.sel ? 1 : 0); }
    function collectLabel(row) {
      const a = row.a;
      const anc = row.label;
      const sel = a === getSelectedAgent();
      const d = a._labelDist;
      // distance fade (28 u hard, 16–28 ramp)
      let op = fadeOp(d);
      if (!anc || op <= 0.01) { a.label.visible = false; a.label.material.opacity = 0; a._placed = false; return; }
      if (sel) op = 1;
      // label screen size: sprite is 0.58 world tall, aspect from texture
      const ar = labelEntry(a.def.name).w / labelEntry(a.def.name).h;
      // measure via projecting sprite top edge (0.58 world units up)
      _projV.copy(a.label.position); _projV.y += 0.58;
      const t = projForLayout(_projV, L);
      const hpx = Math.min(64, Math.max(18, anc.y - t.y));
      const li = poolItem();
      li.kind = 'label'; li.a = a; li.b = null; li.prio = PRAGMA.label; li.sel = sel;
      li.w = hpx * ar || 60; li.h = hpx; li.op = op;
      li.cx = anc.x; li.cy = anc.y - hpx / 2;
      _items.push(li);
    }
    function collectBubbleItem(b, row, anc, op) {
      let kop = op;
      const kind = b.kind || 'chat';
      // thought bubbles dimmer + short are handled by CSS (italic) + clamp
      if (kind === 'thought') kop *= 0.9;
      if (b._placed && b.div.style.opacity === '0') kop = 0;
      if (!anc || kop <= 0.01) { b.div.style.opacity = '0'; b._placed = false; return; }
      const w = Math.max(60, b.div.offsetWidth || 160);
      const h = Math.max(24, b.div.offsetHeight || 30);
      // The tail must stay on the agent's head. If the box would have to be
      // pushed sideways to fit, hide it instead of sliding it away from the
      // agent it belongs to.
      const rightLimit = (getRailOpen() ? window.innerWidth - RAIL_W : window.innerWidth) - 8;
      if (anc.x - w / 2 < 8 || anc.x + w / 2 > rightLimit) {
        b.div.style.opacity = '0'; b._placed = false; return;
      }
      // Base slot: bottom edge on the previous bubble's top (label top for
      // the first bubble). Anchoring at the head (1.62) made every bubble's
      // base slot collide with its own label (40 px margin) and get
      // decluttered three slots (~210 px) up into empty space.
      const ay = anc.y - row.stackUp;
      row.stackUp += h + 4;
      const it = poolItem();
      it.kind = 'bubble'; it.b = b; it.a = row.a;
      it.prio = PRAGMA[kind] == null ? 1 : PRAGMA[kind];
      it.w = w; it.h = h; it.op = kop; it.cx = anc.x; it.cy = ay - h / 2;
      _items.push(it);
    }
    function collectBubbles(row) {
      const a = row.a;
      const list = row.list;
      // Project the label-top anchor ONCE per agent; stack each bubble's base
      // directly above the previous one in px (measured box heights + gap) so
      // stacked bubbles never fight each other for slots.
      const anc = row.bubble;
      const d = a._labelDist;
      let op = fadeOp(d);
      row.stackUp = 0;   // px of label-top already consumed by stacked bubbles
      for (let i = 0; i < list.length; i++) collectBubbleItem(list[i], row, anc, op);
    }
    function placeItem(it) {
      if (it.kind === 'bubble') {
        // Bubbles are ANCHORED to their agent: the tail must point at the
        // head, so a bubble never slides into a distant free slot — that
        // declutter push is what made bubbles "float in space" away from
        // their crew. Same-agent stacking is pre-spaced at collect time
        // (stackUp); boxes that overflow the viewport are clamped in apply().
        it.px = it.cx;
        it.py = it.cy;
        it.placed = true;
        return;
      }
      // candidate Offsets (cx,cy) delta in px, best-first. Vertical only: a
      // bubble tail must keep pointing at its agent's head, so horizontal
      // shakeouts would detach it.
      const step = it.h + LAYOUT_MARGIN;
      _slotDy.length = 0;
      _slotDy.push(0);
      for (let s = 1; s <= STACK_MAX; s++) { _slotDy.push(-s * step); }
      for (let k = 0; k < _slotDy.length; k++) {
        const cy = it.cy + _slotDy[k];
        if (pushRectIfFree(it, it.cx, cy)) { it.placed = true; break; }
      }
      if (!it.placed) { it.fade = true; it.px = it.cx; it.py = it.cy; }
    }
    function applyItem(it) {
      if (it.kind === 'label') {
        const a = it.a;
        const op = it.fade ? 0.25 : (it.op || 1);
        a.label.material.opacity = op;
        a.label.visible = op > 0.01;
        // lift sprite so its centre lands at the decluttered screen centre it.py
        const base = projForLayout(a.label.position, L);
        const grad = labelLiftGrad(a.label);          // world units per px up
        const upPx = it.fade ? 0 : Math.max(0, base.y - it.py);
        a.label.position.y = a.mesh.position.y + 1.92 + Math.max(0, upPx * grad);
        a._placed = true;
      } else {
        const b = it.b;
        // The bubble div is anchored bottom-centre (translate(-50%,-100%)):
        // `top` = the tail point (box centre it.py + half height).
        const h = b.div.offsetHeight || it.h || 30;
        const w = b.div.offsetWidth || it.w || 160;
        // Keep the WHOLE box inside the canvas minus the open rail (tail must
        // stay pointing at the agent, so clamp the centre by half the width).
        const leftEdge = 14, rightEdge = (getRailOpen() ? window.innerWidth - RAIL_W : window.innerWidth) - 14;
        const minCx = leftEdge + w / 2, maxCx = rightEdge - w / 2;
        const x = (it.px < minCx ? minCx : (it.px > maxCx ? maxCx : it.px));
        const topY = 34, bottomY = window.innerHeight - 12;
        const minCy = topY + h, maxCy = bottomY + h / 2;
        const y = it.py < minCy ? minCy : (it.py > maxCy ? maxCy : it.py);
        b.div.style.left = x + 'px';
        // translate(-50%,-100%) anchors the div by its BOTTOM edge, so `top`
        // must be the tail point = box centre + half height. Setting top to
        // the centre directly floated every bubble half a box-height above
        // its anchor and left the tail pointing at empty space.
        b.div.style.top = (y + h / 2) + 'px';
        const op = it.fade ? 0.25 : (it.op || 1);
        b.div.style.opacity = String(op);
        b._placed = true;
      }
    }
    function relayout() {
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      _items.length = 0;
      _placed.length = 0;
      _rectCount = 0;
      anchorPass();
      for (let i = 0; i < _anchorCount; i++) collectLabel(_anchorRows[i]);
      for (let i = 0; i < _anchorCount; i++) collectBubbles(_anchorRows[i]);
      // ---- place, highest priority first ----
      // Labels stack UPWARD (float above heads) and declutter against each
      // other. Bubbles are anchored straight onto their agent (placeItem) —
      // their tail must keep pointing DOWN at the head, so a declutter push
      // away from the agent is exactly the bug we're fixing.
      _items.sort(itemPrioCmp);
      for (let i = 0; i < _items.length; i++) placeItem(_items[i]);
      // ---- apply ----
      for (let i = 0; i < _items.length; i++) applyItem(_items[i]);
    }
    return relayout;
  })();

  return {
    init: init,
    BubbleAnchor: BubbleAnchor,
    makeBubble: makeBubble,
    clampBubbleText: clampBubbleText,
    setBubble: setBubble,
    tickBubbles: tickBubbles,
    removeAgentBubbles: removeAgentBubbles,
    occludedByWall: occludedByWall,
    projForLayout: projForLayout,
    updateBubbles: updateBubbles,
  };
})();