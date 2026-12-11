/* object-states-editor.js — state-machine editor for object TYPES
 * (kanban t_e68b8d09, built on states-as-data t_f63e202a).
 *
 * The design-bar Objects view renders object-config.json types as state
 * machines: a type picker on the left; for the selected type a state list
 * (add / rename / reorder / delete, exactly one default state), per-state
 * frame assignment + cycle behavior (loop, tick rate), state-to-action links
 * (onEnter / onExit, validated against known tool/action names), and a live
 * canvas preview of the selected state's frame cycle.
 *
 * Data model: the draft is ALWAYS schema v2 (open states map + isDefault +
 * initialState + per-state frames / onEnter / onExit). v1 configs are
 * upgraded by migrateToV2() when the editor opens — behavior-preserving
 * (same records, same default state, same declaration order; the runtime
 * normalizes both forms identically). Edits mutate the draft in place;
 * ui.js owns Apply / persist (OfficeObjects.configure + localStorage
 * override) and re-validates with validateObjectConfig before applying.
 *
 * The pure draft operations (migrateToV2, addState, renameState, moveState,
 * deleteState, setDefaultState, addFrame, removeFrame, moveFrame,
 * setStateField, validateLinks, statePlayback, defaultStateIdRaw) touch no
 * DOM and are unit-tested in tests/object-states-editor.test.mjs.
 *
 * Frame refs are DATA: no voxel frame assets exist yet, so the preview draws
 * deterministic placeholder tiles per ref (hash -> hue) with the frame
 * index. Scene-level frame swapping lands with the voxel-editor card.
 */
(function () {
  'use strict';
  window.OL = window.OL || {};

  const MAX_NAME = 64;
  const MAX_LABEL = 120;
  const MAX_REF = 256;
  const DEFAULT_FPS = 6; // mirrors objects.js DEFAULT_FRAME_FPS

  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  // slugify — display label / catalog id -> type-key candidate: lowercase
  // letters, digits, '-' and '_', trimmed of edge dashes (matches the type
  // form's /^[a-z0-9][a-z0-9_-]*$/ key rule; may still come back empty, in
  // which case the form requires manual input).
  function slugify(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
  }

  // hashStr — djb2 string hash, unsigned. Used for deterministic preview
  // hues (same ref -> same tile colors every render).
  function hashStr(s) {
    let h = 5381;
    const str = String(s == null ? '' : s);
    for (let i = 0; i < str.length; i++) h = (((h << 5) + h) ^ str.charCodeAt(i)) >>> 0;
    return h >>> 0;
  }

  // ============================================================
  // Pure draft operations (no DOM — unit-testable)
  // ============================================================

  // migrateToV2(cfg) — idempotent upgrade of a raw config to schema v2.
  // v1 closed {idle, interacting, active} recipes become an open states map:
  // records are kept as-is, 'idle' (else the first declared state) becomes
  // the default (isDefault + initialState). v2 input passes through with the
  // default resolved the same way (isDefault flag, then initialState, then
  // first declared). An object with no states gets a bare 'idle' so every
  // type always has at least one state.
  function migrateToV2(cfg) {
    const out = JSON.parse(JSON.stringify(cfg || {}));
    out.version = 2;
    const objs = out.objects;
    if (!isObj(objs)) { out.objects = {}; return out; }
    Object.keys(objs).forEach((key) => {
      const o = objs[key];
      if (!isObj(o)) {
        objs[key] = { label: key, match: {}, tools: [], initialState: 'idle', states: { idle: { isDefault: true } } };
        return;
      }
      const src = isObj(o.states) ? o.states : {};
      const ids = Object.keys(src);
      const next = {};
      ids.forEach((sid) => {
        const rec = isObj(src[sid]) ? JSON.parse(JSON.stringify(src[sid])) : {};
        delete rec.isDefault; // re-derived below — exactly one default
        next[sid] = rec;
      });
      let defId = null;
      if (ids.length) {
        defId = ids.find((sid) => src[sid] && src[sid].isDefault === true) || null;
        if (!defId && typeof o.initialState === 'string' && has(src, o.initialState)) defId = o.initialState;
        if (!defId && has(src, 'idle')) defId = 'idle';
        if (!defId) defId = ids[0];
      } else {
        next.idle = {};
        defId = 'idle';
      }
      next[defId].isDefault = true;
      o.states = next;
      o.initialState = defId;
    });
    return out;
  }

  // defaultStateIdRaw(obj) — which state the runtime treats as default for a
  // RAW (as-written) object record: isDefault flag, then initialState, then
  // first declared. Mirrors OfficeObjects.defaultStateId for normalized
  // configs, but works on draft data before normalize.
  function defaultStateIdRaw(obj) {
    if (!isObj(obj) || !isObj(obj.states)) return null;
    const ids = Object.keys(obj.states);
    if (!ids.length) return null;
    const flagged = ids.find((sid) => isObj(obj.states[sid]) && obj.states[sid].isDefault === true);
    if (flagged) return flagged;
    if (typeof obj.initialState === 'string' && has(obj.states, obj.initialState)) return obj.initialState;
    return ids[0];
  }

  function addState(obj, id) {
    const name = String(id == null ? '' : id).trim();
    if (!name) return { ok: false, error: 'state name is required' };
    if (name.length > MAX_NAME) return { ok: false, error: 'state name is too long (max ' + MAX_NAME + ' chars)' };
    if (!isObj(obj.states)) obj.states = {};
    if (has(obj.states, name)) return { ok: false, error: 'state "' + name + '" already exists' };
    obj.states[name] = {};
    return { ok: true };
  }

  // renameState — new id takes the old position in declaration order;
  // initialState and transition edges (source keys + `to` targets) follow.
  function renameState(obj, oldId, newId) {
    const name = String(newId == null ? '' : newId).trim();
    if (!isObj(obj.states) || !has(obj.states, oldId)) {
      return { ok: false, error: 'unknown state "' + oldId + '"' };
    }
    if (!name) return { ok: false, error: 'state name is required' };
    if (name.length > MAX_NAME) return { ok: false, error: 'state name is too long (max ' + MAX_NAME + ' chars)' };
    if (name === oldId) return { ok: true };
    if (has(obj.states, name)) return { ok: false, error: 'state "' + name + '" already exists' };
    const next = {};
    Object.keys(obj.states).forEach((sid) => {
      if (sid === oldId) next[name] = obj.states[oldId];
      else next[sid] = obj.states[sid];
    });
    obj.states = next;
    if (obj.initialState === oldId) obj.initialState = name;
    if (isObj(obj.transitions)) {
      const nt = {};
      Object.keys(obj.transitions).forEach((from) => {
        const val = obj.transitions[from];
        const edges = Array.isArray(val) ? val : [val];
        nt[from === oldId ? name : from] = edges.map((e) => {
          if (!isObj(e)) return e;
          const ne = JSON.parse(JSON.stringify(e));
          if (ne.to === oldId) ne.to = name;
          return ne;
        });
      });
      obj.transitions = nt;
    }
    return { ok: true };
  }

  // moveState — dir -1 (earlier) / +1 (later); declaration order = object
  // key order, so the states map is rebuilt in the new sequence.
  function moveState(obj, id, dir) {
    if (!isObj(obj.states) || !has(obj.states, id)) return { ok: false, error: 'unknown state' };
    const ids = Object.keys(obj.states);
    const i = ids.indexOf(id);
    const j = i + (dir < 0 ? -1 : 1);
    if (j < 0) return { ok: false, error: 'state is already first' };
    if (j >= ids.length) return { ok: false, error: 'state is already last' };
    const ordered = ids.filter((s) => s !== id);
    ordered.splice(j, 0, id);
    const next = {};
    ordered.forEach((sid) => { next[sid] = obj.states[sid]; });
    obj.states = next;
    return { ok: true };
  }

  // deleteState — guarded: never the last state, never the default (set
  // another default first), never a state referenced by a transition edge
  // (as source or as a `to` target) — those must be removed first.
  function deleteState(obj, id) {
    if (!isObj(obj.states) || !has(obj.states, id)) {
      return { ok: false, error: 'unknown state "' + id + '"' };
    }
    const ids = Object.keys(obj.states);
    if (ids.length <= 1) {
      return { ok: false, error: 'cannot delete the last state — an object type needs at least one state' };
    }
    if (defaultStateIdRaw(obj) === id) {
      return { ok: false, error: 'state "' + id + '" is the default — set another default state first' };
    }
    const refs = [];
    if (isObj(obj.transitions)) {
      if (has(obj.transitions, id)) refs.push(id);
      Object.keys(obj.transitions).forEach((from) => {
        const val = obj.transitions[from];
        (Array.isArray(val) ? val : [val]).forEach((e) => {
          if (isObj(e) && e.to === id && refs.indexOf(from + ' -> ' + id) === -1) {
            refs.push(from + ' -> ' + id);
          }
        });
      });
    }
    if (refs.length) {
      return { ok: false, error: 'state "' + id + '" is referenced by transitions (' + refs.join(', ') + ') — remove those edges first' };
    }
    delete obj.states[id];
    return { ok: true };
  }

  // setDefaultState — exclusive: the marked state gets isDefault + becomes
  // initialState; every other state loses the flag.
  function setDefaultState(obj, id) {
    if (!isObj(obj.states) || !has(obj.states, id)) return { ok: false, error: 'unknown state' };
    Object.keys(obj.states).forEach((sid) => {
      const st = obj.states[sid];
      if (!isObj(st)) return;
      if (sid === id) st.isDefault = true;
      else if (st.isDefault !== undefined) delete st.isDefault;
    });
    obj.initialState = id;
    return { ok: true };
  }

  function addFrame(obj, stateId, ref, at) {
    const name = String(ref == null ? '' : ref).trim();
    if (!isObj(obj.states) || !has(obj.states, stateId)) return { ok: false, error: 'unknown state' };
    if (!name) return { ok: false, error: 'frame reference is required' };
    if (name.length > MAX_REF) return { ok: false, error: 'frame reference is too long (max ' + MAX_REF + ' chars)' };
    const st = obj.states[stateId];
    if (!Array.isArray(st.frames)) st.frames = [];
    // duplicates allowed on purpose — an animation may revisit a frame
    if (typeof at === 'number' && at >= 0 && at <= st.frames.length) st.frames.splice(at, 0, name);
    else st.frames.push(name);
    return { ok: true };
  }

  function removeFrame(obj, stateId, idx) {
    if (!isObj(obj.states) || !has(obj.states, stateId)) return { ok: false, error: 'unknown state' };
    const st = obj.states[stateId];
    if (!Array.isArray(st.frames) || !(idx >= 0 && idx < st.frames.length)) {
      return { ok: false, error: 'no such frame' };
    }
    st.frames.splice(idx, 1);
    if (!st.frames.length) delete st.frames; // empty list == static state
    return { ok: true };
  }

  function moveFrame(obj, stateId, idx, dir) {
    if (!isObj(obj.states) || !has(obj.states, stateId)) return { ok: false, error: 'unknown state' };
    const st = obj.states[stateId];
    if (!Array.isArray(st.frames)) return { ok: false, error: 'no frames' };
    const j = idx + (dir < 0 ? -1 : 1);
    if (j < 0 || j >= st.frames.length) return { ok: false, error: 'frame is already at the edge' };
    const tmp = st.frames[idx];
    st.frames[idx] = st.frames[j];
    st.frames[j] = tmp;
    return { ok: true };
  }

  // setStateField — typed field setter for a state record. Empty strings
  // clear optional fields; invalid values are rejected with a message.
  function setStateField(obj, stateId, field, value) {
    if (!isObj(obj.states) || !has(obj.states, stateId)) return { ok: false, error: 'unknown state' };
    const st = obj.states[stateId];
    switch (field) {
      case 'label': {
        const s = String(value == null ? '' : value).trim();
        if (!s) { delete st.label; return { ok: true }; }
        if (s.length > MAX_LABEL) return { ok: false, error: 'state label is too long (max ' + MAX_LABEL + ' chars)' };
        st.label = s;
        return { ok: true };
      }
      case 'anim': {
        const s = String(value == null ? '' : value);
        if (!s || s === 'none') { delete st.anim; return { ok: true }; }
        st.anim = s;
        return { ok: true };
      }
      case 'screen': {
        const s = String(value == null ? '' : value);
        if (!s) { delete st.screen; return { ok: true }; }
        st.screen = s;
        return { ok: true };
      }
      case 'duration': {
        if (value === '' || value == null) { delete st.duration; return { ok: true }; }
        const v = Number(value);
        if (!isFinite(v) || v <= 0) return { ok: false, error: 'duration must be a positive number' };
        st.duration = v;
        return { ok: true };
      }
      case 'loop': {
        st.loop = value === true;
        return { ok: true };
      }
      case 'tickRate': {
        if (value === '' || value == null) { delete st.tickRate; return { ok: true }; }
        const v = Number(value);
        if (!isFinite(v) || v <= 0) return { ok: false, error: 'tick rate must be a positive number (fps)' };
        st.tickRate = v;
        return { ok: true };
      }
      case 'onEnter':
      case 'onExit': {
        const s = String(value == null ? '' : value).trim();
        if (!s) { delete st[field]; return { ok: true }; }
        if (s.length > MAX_NAME) return { ok: false, error: 'action name is too long (max ' + MAX_NAME + ' chars)' };
        st[field] = s;
        return { ok: true };
      }
      default:
        return { ok: false, error: 'unknown field "' + field + '"' };
    }
  }

  // validateLinks — onEnter/onExit must name a known action (when a known
  // list is supplied). Mirrors the Apply-time check in ui.js.
  function validateLinks(obj, knownActions) {
    const errors = [];
    if (!isObj(obj) || !isObj(obj.states)) return errors;
    Object.keys(obj.states).forEach((sid) => {
      const st = obj.states[sid];
      if (!isObj(st)) return;
      ['onEnter', 'onExit'].forEach((f) => {
        const v = st[f];
        if (typeof v === 'string' && v.length &&
            Array.isArray(knownActions) && knownActions.indexOf(v) === -1) {
          errors.push('state "' + sid + '": ' + f + ' action "' + v + '" is not a known tool/action');
        }
      });
    });
    return errors;
  }

  // statePlayback — playback data for a state straight from the RAW draft
  // record (inline frames win, then the frameCycles registry ref). Same
  // resolution rules as OfficeObjects.frameCycleFor: { frames, tickMs, loop }
  // or null. The editor preview uses this so it reflects unapplied edits.
  function statePlayback(obj, stateId) {
    if (!isObj(obj) || !isObj(obj.states) || !has(obj.states, stateId)) return null;
    const st = obj.states[stateId];
    if (!isObj(st)) return null;
    let frames = Array.isArray(st.frames) ? st.frames : null;
    let cycle = null;
    if (!frames && typeof st.frameCycle === 'string' && isObj(obj.frameCycles)) {
      cycle = isObj(obj.frameCycles[st.frameCycle]) ? obj.frameCycles[st.frameCycle] : null;
    }
    if (!frames && cycle && Array.isArray(cycle.frames)) frames = cycle.frames;
    if (!frames || !frames.length) return null;
    const fps = (typeof st.tickRate === 'number' && st.tickRate > 0) ? st.tickRate
      : (cycle && typeof cycle.fps === 'number' && cycle.fps > 0) ? cycle.fps
      : DEFAULT_FPS;
    const loop = (typeof st.loop === 'boolean') ? st.loop : (cycle ? cycle.loop === true : false);
    return { frames, tickMs: 1000 / fps, loop };
  }

  // ============================================================
  // Preview painting (pure — takes a 2d context; unit-testable)
  // ============================================================

  // drawPreviewTile(g, w, h, ref, idx, n, playback) — one placeholder frame:
  // deterministic checker per frame ref (djb2 hash -> hue), the ref label,
  // the frame counter, and an END badge when a one-shot cycle ends.
  function drawPreviewTile(g, w, h, ref, idx, n, playback) {
    const hue = hashStr(String(ref)) % 360;
    g.fillStyle = 'hsl(' + hue + ', 30%, 14%)';
    g.fillRect(0, 0, w, h);
    const cell = Math.max(8, Math.floor(Math.min(w, h) / 6));
    const seed = hashStr(String(ref));
    for (let y = 0; y < h; y += cell) {
      for (let x = 0; x < w; x += cell) {
        if (((x / cell) + (y / cell)) % 2 === 0) {
          g.fillStyle = 'hsl(' + hue + ', 45%, ' + (20 + ((seed + x + y) % 16)) + '%)';
          g.fillRect(x, y, cell, cell);
        }
      }
    }
    g.fillStyle = '#e8e6e0';
    g.font = '10px monospace';
    g.textAlign = 'center';
    const label = String(ref).length > 18 ? String(ref).slice(0, 17) + '...' : String(ref);
    g.fillText(label, w / 2, h / 2 + 3);
    g.textAlign = 'left';
    g.fillText((idx + 1) + '/' + n, 6, h - 7);
    if (playback && playback.loop === false && n > 1 && idx === n - 1) {
      g.fillStyle = '#ffcc54';
      g.textAlign = 'right';
      g.fillText('END', w - 6, h - 7);
    }
  }

  // ============================================================
  // DOM layer
  // ============================================================

  const sel = { type: null, state: null };
  let addTypeOpen = false;
  let addStateOpen = false;
  let opError = '';
  let lastCtx = null;
  let previewCanvas = null;
  let previewRAF = 0;
  let previewT0 = 0;
  let previewSel = null;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function btn(cls, text, title) {
    const b = el('button', cls, text);
    b.type = 'button';
    if (title) b.title = title;
    return b;
  }

  function inputEl(placeholder, cls) {
    const i = document.createElement('input');
    i.type = 'text';
    if (cls) i.className = cls;
    if (placeholder) i.placeholder = placeholder;
    i.autocomplete = 'off';
    return i;
  }

  function field(labelText, control) {
    const wrap = el('label', 'se-field');
    wrap.appendChild(el('span', 'se-field-label', labelText));
    wrap.appendChild(control);
    return wrap;
  }

  function doSfx(ctx, name) {
    if (ctx && typeof ctx.sfx === 'function') {
      try { ctx.sfx(name); } catch (e) { /* sfx is decorative */ }
    }
  }

  function applyOp(ctx, result) {
    if (!result.ok) { opError = result.error; doSfx(ctx, 'error'); }
    else { opError = ''; }
    ctx.onMutate();
  }

  // ---------- top-level render ----------

  function render(root, ctx) {
    lastCtx = ctx;
    const draft = ctx && ctx.draft;
    if (!draft || !isObj(draft.objects)) return;
    const keys = Object.keys(draft.objects);

    // reconcile selection against the draft
    if (sel.type && !has(draft.objects, sel.type)) sel.type = null;
    if (!sel.type) sel.type = keys.length ? keys[0] : null;
    const obj = sel.type ? draft.objects[sel.type] : null;
    if (obj) {
      const ids = isObj(obj.states) ? Object.keys(obj.states) : [];
      if (!sel.state || ids.indexOf(sel.state) === -1) {
        sel.state = (typeof obj.initialState === 'string' && ids.indexOf(obj.initialState) !== -1)
          ? obj.initialState
          : (ids[0] || null);
      }
    } else {
      sel.state = null;
    }

    root.innerHTML = '';

    // datalists: known actions + frame refs used anywhere in the type
    const dlA = document.createElement('datalist');
    dlA.id = 'se-dl-actions';
    (Array.isArray(ctx.knownActions) ? ctx.knownActions : []).forEach((a) => {
      const op = document.createElement('option');
      op.value = a;
      dlA.appendChild(op);
    });
    root.appendChild(dlA);
    const dlF = document.createElement('datalist');
    dlF.id = 'se-dl-frames';
    const frameRefs = [];
    if (obj && isObj(obj.states)) {
      Object.keys(obj.states).forEach((sid) => {
        const fr = obj.states[sid] && obj.states[sid].frames;
        if (Array.isArray(fr)) fr.forEach((r) => { if (frameRefs.indexOf(r) === -1) frameRefs.push(r); });
      });
    }
    frameRefs.forEach((r) => {
      const op = document.createElement('option');
      op.value = r;
      dlF.appendChild(op);
    });
    root.appendChild(dlF);

    const layout = el('div', 'se-layout');
    layout.appendChild(buildTypesPane(ctx, keys));
    layout.appendChild(buildEditPane(ctx, obj));
    root.appendChild(layout);
  }

  // ---------- left pane: type picker ----------

  function buildTypesPane(ctx, keys) {
    const pane = el('div', 'se-types');
    pane.appendChild(el('div', 'se-pane-head', 'Object types'));
    keys.forEach((key) => {
      const o = ctx.draft.objects[key];
      const nStates = (o && isObj(o.states)) ? Object.keys(o.states).length : 0;
      const item = btn('se-type' + (key === sel.type ? ' active' : ''));
      item.appendChild(el('div', 'se-type-label', (o && typeof o.label === 'string' && o.label) ? o.label : key));
      let metaTxt = key + ' \u00b7 ' + nStates + ' state' + (nStates === 1 ? '' : 's');
      if (typeof ctx.countInstances === 'function') {
        const n = ctx.countInstances(key);
        if (n) metaTxt += ' \u00b7 ' + n + ' placed';
      }
      item.appendChild(el('div', 'se-type-meta', metaTxt));
      item.addEventListener('click', () => {
        sel.type = key;
        sel.state = null;
        opError = '';
        doSfx(ctx, 'select');
        ctx.onMutate();
      });
      pane.appendChild(item);
    });
    if (!addTypeOpen) {
      const add = btn('se-add', '+ New type', 'Add an object type (catalog model or role)');
      add.addEventListener('click', () => { addTypeOpen = true; ctx.onMutate(); });
      pane.appendChild(add);
    } else {
      pane.appendChild(buildTypeForm(ctx));
    }
    return pane;
  }

  function buildTypeForm(ctx) {
    const form = el('div', 'se-typeform');
    form.appendChild(el('div', 'se-form-title', 'New object type'));
    const models = Array.isArray(ctx.catalogModels) ? ctx.catalogModels : [];

    const modelSel = document.createElement('select');
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = '\u2014 none (use role) \u2014';
    modelSel.appendChild(ph);
    models.forEach((m) => {
      const op = document.createElement('option');
      op.value = m.id;
      op.textContent = (m.label || m.id) + (m.category ? ' (' + m.category + ')' : '');
      modelSel.appendChild(op);
    });

    const labelInput = inputEl('display label, e.g. Microwave');
    const keyInput = inputEl('type key, e.g. microwave');
    const roleInput = inputEl('role match, e.g. microwave', 'se-input');
    let keyEdited = false;
    keyInput.addEventListener('input', () => { keyEdited = true; });
    labelInput.addEventListener('input', () => {
      if (!keyEdited) keyInput.value = slugify(labelInput.value);
    });
    modelSel.addEventListener('change', () => {
      const m = models.find((x) => x.id === modelSel.value);
      if (!m) return;
      if (!labelInput.value) labelInput.value = m.label || m.id;
      if (!keyEdited) keyInput.value = slugify(m.id);
    });

    form.appendChild(field('Catalog model', modelSel));
    form.appendChild(field('Label', labelInput));
    form.appendChild(field('Type key', keyInput));
    form.appendChild(field('Role (optional)', roleInput));

    const err = el('div', 'se-form-err');
    const row = el('div', 'se-form-row');
    const create = btn('primary', 'Create type');
    const cancel = btn('', 'Cancel');
    create.addEventListener('click', () => {
      const key = keyInput.value.trim();
      const label = labelInput.value.trim();
      const role = roleInput.value.trim();
      const catalogId = modelSel.value;
      if (!key) { err.textContent = 'type key is required'; return; }
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(key)) {
        err.textContent = 'type key must be lowercase letters/numbers (starting alphanumeric), - and _ only';
        return;
      }
      if (has(ctx.draft.objects, key)) { err.textContent = 'type key "' + key + '" already exists'; return; }
      if (!catalogId && !role) { err.textContent = 'pick a catalog model or enter a role'; return; }
      if (!label) { err.textContent = 'display label is required'; return; }
      const match = {};
      if (catalogId) match.catalogId = catalogId;
      if (role) match.role = role;
      ctx.draft.objects[key] = {
        label,
        match,
        tools: [],
        initialState: 'idle',
        states: { idle: { isDefault: true } },
      };
      sel.type = key;
      sel.state = 'idle';
      addTypeOpen = false;
      opError = '';
      doSfx(ctx, 'select');
      ctx.onMutate();
    });
    cancel.addEventListener('click', () => { addTypeOpen = false; ctx.onMutate(); });
    row.appendChild(create);
    row.appendChild(cancel);
    form.appendChild(err);
    form.appendChild(row);
    return form;
  }

  // ---------- right pane: type editor ----------

  function buildEditPane(ctx, obj) {
    const pane = el('div', 'se-edit');
    if (!obj) {
      pane.appendChild(el('div', 'se-empty',
        'No object type selected. Pick a type on the left or create one with "+ New type".'));
      return pane;
    }
    const key = sel.type;

    // header: key + label + meta + revert
    const head = el('div', 'se-edit-head');
    const titleWrap = el('div', 'se-title-wrap');
    titleWrap.appendChild(el('div', 'se-key', key));
    const labelInput = inputEl('label', 'se-input se-label');
    labelInput.value = (typeof obj.label === 'string') ? obj.label : '';
    labelInput.title = 'display label';
    labelInput.addEventListener('change', () => {
      const v = labelInput.value.trim();
      if (!v) { labelInput.value = obj.label || ''; return; }
      if (v.length > MAX_LABEL) { opError = 'label is too long (max ' + MAX_LABEL + ' chars)'; ctx.onMutate(); return; }
      obj.label = v;
      opError = '';
      ctx.onMutate();
    });
    titleWrap.appendChild(labelInput);
    head.appendChild(titleWrap);

    const metaBits = [];
    const m = obj.match || {};
    if (typeof m.catalogId === 'string' && m.catalogId) metaBits.push('match ' + m.catalogId);
    else if (typeof m.role === 'string' && m.role) metaBits.push('role:' + m.role);
    else metaBits.push('no match');
    if (typeof ctx.countInstances === 'function') metaBits.push(ctx.countInstances(key) + ' placed');
    head.appendChild(el('div', 'se-meta', metaBits.join(' \u00b7 ')));

    const revert = btn('se-btn', 'Revert type', 'Restore this type to the saved file definition');
    revert.addEventListener('click', () => {
      const base = ctx.base && ctx.base[key];
      if (base) ctx.draft.objects[key] = JSON.parse(JSON.stringify(base));
      else delete ctx.draft.objects[key];
      sel.state = null;
      opError = '';
      doSfx(ctx, 'select');
      ctx.onMutate();
    });
    head.appendChild(revert);
    pane.appendChild(head);

    if (opError) pane.appendChild(el('div', 'se-op-err', opError));

    pane.appendChild(buildToolsSection(ctx, obj, key));
    pane.appendChild(buildStatesSection(ctx, obj, key));
    return pane;
  }

  function buildToolsSection(ctx, obj, key) {
    const sec = el('div', 'se-section');
    sec.appendChild(el('div', 'se-section-title', 'Tools'));
    if (!Array.isArray(obj.tools)) obj.tools = [];
    const chips = el('div', 'se-chips');
    if (obj.tools.length) {
      obj.tools.forEach((t) => {
        const chip = el('span', 'chip');
        chip.appendChild(el('span', null, t));
        const rm = btn('', '\u2715', 'Unbind ' + t);
        rm.addEventListener('click', () => {
          obj.tools = obj.tools.filter((v) => v !== t);
          doSfx(ctx, 'delete');
          ctx.onMutate();
        });
        chip.appendChild(rm);
        chips.appendChild(chip);
      });
    } else {
      chips.appendChild(el('span', 'se-muted', 'none bound'));
    }
    sec.appendChild(chips);

    const row = el('div', 'se-bind-row');
    const sel2 = document.createElement('select');
    sel2.title = 'known tool/action';
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = 'known tool\u2026';
    sel2.appendChild(ph);
    (Array.isArray(ctx.knownActions) ? ctx.knownActions : []).forEach((t) => {
      const op = document.createElement('option');
      op.value = t;
      op.textContent = t;
      sel2.appendChild(op);
    });
    const free = inputEl('or type a tool name');
    free.maxLength = MAX_NAME;
    const bind = btn('primary', '+ Bind');
    const doBind = () => {
      const v = String(sel2.value || free.value || '').trim();
      if (!v) return;
      if (typeof ctx.onBindTool === 'function') ctx.onBindTool(key, v);
      else {
        if (obj.tools.indexOf(v) === -1 && v.length <= MAX_NAME) obj.tools.push(v);
        ctx.onMutate();
      }
    };
    bind.addEventListener('click', doBind);
    free.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doBind(); } });
    row.appendChild(sel2);
    row.appendChild(free);
    row.appendChild(bind);
    sec.appendChild(row);
    return sec;
  }

  // ---------- states ----------

  function buildStatesSection(ctx, obj, key) {
    const sec = el('div', 'se-section');
    const head = el('div', 'se-sec-head');
    head.appendChild(el('div', 'se-section-title', 'States'));
    const addBtn = btn('se-btn', '+ Add state', 'Add a named state');
    addBtn.addEventListener('click', () => { addStateOpen = !addStateOpen; ctx.onMutate(); });
    head.appendChild(addBtn);
    sec.appendChild(head);
    sec.appendChild(el('div', 'se-hint',
      'Click a state to edit its frames, cycle and action links. \u2605 = default (where released objects land).'));

    const ids = isObj(obj.states) ? Object.keys(obj.states) : [];
    const list = el('div', 'se-state-list');
    ids.forEach((sid, i) => {
      list.appendChild(buildStateRow(ctx, obj, sid, i, ids.length));
      if (sid === sel.state) list.appendChild(buildStateDetail(ctx, obj, sid));
    });
    sec.appendChild(list);
    if (addStateOpen) sec.appendChild(buildAddStateForm(ctx, obj));
    return sec;
  }

  function buildStateRow(ctx, obj, sid, i, total) {
    const st = isObj(obj.states[sid]) ? obj.states[sid] : {};
    const isDef = defaultStateIdRaw(obj) === sid;
    const row = el('div', 'se-state-row' + (sid === sel.state ? ' active' : ''));
    row.addEventListener('click', () => {
      if (sel.state !== sid) {
        sel.state = sid;
        opError = '';
        ctx.onMutate();
      }
    });

    const star = btn('se-star' + (isDef ? ' on' : ''), isDef ? '\u2605' : '\u2606',
      isDef ? 'default state' : 'set as default state');
    star.addEventListener('click', (e) => {
      e.stopPropagation();
      applyOp(ctx, setDefaultState(obj, sid));
      doSfx(ctx, 'select');
    });
    row.appendChild(star);

    const nameInput = inputEl('state name', 'se-state-name-input');
    nameInput.value = sid;
    nameInput.maxLength = MAX_NAME;
    nameInput.title = 'state name — edit to rename';
    nameInput.addEventListener('click', (e) => e.stopPropagation());
    nameInput.addEventListener('keydown', (e) => { e.stopPropagation(); });
    nameInput.addEventListener('change', () => {
      const target = nameInput.value.trim();
      if (target === sid) return;
      const r = renameState(obj, sid, target);
      if (!r.ok) { opError = r.error; doSfx(ctx, 'error'); ctx.onMutate(); return; }
      if (sel.state === sid) sel.state = target;
      opError = '';
      doSfx(ctx, 'select');
      ctx.onMutate();
    });
    row.appendChild(nameInput);

    const badges = el('span', 'se-badges');
    const pb = statePlayback(obj, sid);
    if (pb) {
      badges.appendChild(el('span', 'se-badge',
        pb.frames.length + 'f \u00b7 ' + (pb.loop ? 'loop' : 'once') + ' \u00b7 ' + Math.round(1000 / pb.tickMs) + 'fps'));
    }
    if (typeof st.onExit === 'string' && st.onExit) badges.appendChild(el('span', 'se-badge badge-out', '\u2190 ' + st.onExit));
    if (typeof st.onEnter === 'string' && st.onEnter) badges.appendChild(el('span', 'se-badge badge-in', '\u2192 ' + st.onEnter));
    row.appendChild(badges);

    const up = btn('se-mini', '\u2191', 'move earlier');
    up.disabled = i === 0;
    up.addEventListener('click', (e) => { e.stopPropagation(); applyOp(ctx, moveState(obj, sid, -1)); });
    const down = btn('se-mini', '\u2193', 'move later');
    down.disabled = i === total - 1;
    down.addEventListener('click', (e) => { e.stopPropagation(); applyOp(ctx, moveState(obj, sid, 1)); });
    const del = btn('se-mini se-danger', '\u00d7', 'delete state');
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      const r = deleteState(obj, sid);
      if (!r.ok) { opError = r.error; doSfx(ctx, 'error'); ctx.onMutate(); return; }
      if (sel.state === sid) sel.state = null;
      opError = '';
      doSfx(ctx, 'delete');
      ctx.onMutate();
    });
    row.appendChild(up);
    row.appendChild(down);
    row.appendChild(del);
    return row;
  }

  function buildAddStateForm(ctx, obj) {
    const form = el('div', 'se-addform');
    const inp = inputEl('state name, e.g. open (item)');
    inp.maxLength = MAX_NAME;
    const err = el('div', 'se-form-err');
    const add = btn('primary', 'Add');
    const doAdd = () => {
      const r = addState(obj, inp.value);
      if (!r.ok) { err.textContent = r.error; doSfx(ctx, 'error'); return; }
      sel.state = inp.value.trim();
      addStateOpen = false;
      opError = '';
      doSfx(ctx, 'select');
      ctx.onMutate();
    };
    add.addEventListener('click', doAdd);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    form.appendChild(inp);
    form.appendChild(add);
    form.appendChild(err);
    return form;
  }

  function buildStateDetail(ctx, obj, sid) {
    const st = isObj(obj.states[sid]) ? obj.states[sid] : {};
    const wrap = el('div', 'se-state-detail');
    const known = Array.isArray(ctx.knownActions) ? ctx.knownActions : null;

    // label
    const labelInput = inputEl('state label (optional)');
    labelInput.value = (typeof st.label === 'string') ? st.label : '';
    labelInput.addEventListener('change', () => {
      applyOp(ctx, setStateField(obj, sid, 'label', labelInput.value));
    });
    wrap.appendChild(field('Label', labelInput));

    // frames
    wrap.appendChild(buildFramesEditor(ctx, obj, sid, st));

    // cycle behavior
    const cycRow = el('div', 'se-field-row');
    const loopChk = document.createElement('input');
    loopChk.type = 'checkbox';
    loopChk.checked = st.loop === true;
    loopChk.title = 'loop the frame cycle (unchecked = play once and hold the last frame)';
    loopChk.addEventListener('change', () => {
      applyOp(ctx, setStateField(obj, sid, 'loop', loopChk.checked));
    });
    cycRow.appendChild(field('Loop', loopChk));
    const tickInput = document.createElement('input');
    tickInput.type = 'number';
    tickInput.min = '1';
    tickInput.step = '1';
    tickInput.placeholder = String(DEFAULT_FPS);
    tickInput.title = 'tick rate in frames per second (empty = ' + DEFAULT_FPS + ' default)';
    if (typeof st.tickRate === 'number') tickInput.value = String(st.tickRate);
    tickInput.addEventListener('change', () => {
      applyOp(ctx, setStateField(obj, sid, 'tickRate', tickInput.value.trim()));
    });
    cycRow.appendChild(field('Tick rate (fps)', tickInput));
    wrap.appendChild(cycRow);

    // recipe (anim / screen / duration) — the v1 editor fields, kept
    const recRow = el('div', 'se-field-row');
    const animSel = document.createElement('select');
    animSel.title = 'anim recipe (procedural)';
    const aNone = document.createElement('option');
    aNone.value = '';
    aNone.textContent = '\u2014';
    animSel.appendChild(aNone);
    ['door_open', 'door_close', 'screen_busy', 'pulse'].forEach((a) => {
      const op = document.createElement('option');
      op.value = a;
      op.textContent = a;
      animSel.appendChild(op);
    });
    animSel.value = (typeof st.anim === 'string' && st.anim !== 'none') ? st.anim : '';
    animSel.addEventListener('change', () => {
      applyOp(ctx, setStateField(obj, sid, 'anim', animSel.value));
    });
    recRow.appendChild(field('Anim', animSel));

    const screenSel = document.createElement('select');
    screenSel.title = 'screen mode (\u2014 = no screen)';
    const sNone = document.createElement('option');
    sNone.value = '';
    sNone.textContent = '\u2014';
    screenSel.appendChild(sNone);
    ['off', 'idle', 'typing', 'busy'].forEach((mm) => {
      const op = document.createElement('option');
      op.value = mm;
      op.textContent = mm;
      screenSel.appendChild(op);
    });
    screenSel.value = (typeof st.screen === 'string') ? st.screen : '';
    screenSel.addEventListener('change', () => {
      applyOp(ctx, setStateField(obj, sid, 'screen', screenSel.value));
    });
    recRow.appendChild(field('Screen', screenSel));

    const durInput = document.createElement('input');
    durInput.type = 'number';
    durInput.step = '0.1';
    durInput.min = '0.1';
    durInput.placeholder = 'dur';
    durInput.title = 'duration seconds (empty = recipe default)';
    if (typeof st.duration === 'number') durInput.value = String(st.duration);
    durInput.addEventListener('change', () => {
      applyOp(ctx, setStateField(obj, sid, 'duration', durInput.value.trim()));
    });
    recRow.appendChild(field('Duration', durInput));
    wrap.appendChild(recRow);

    // action links (onEnter / onExit) with inline validation
    const actRow = el('div', 'se-field-row');
    const enterInput = inputEl('action invoked on enter');
    enterInput.value = (typeof st.onEnter === 'string') ? st.onEnter : '';
    enterInput.setAttribute('list', 'se-dl-actions');
    enterInput.addEventListener('change', () => {
      applyOp(ctx, setStateField(obj, sid, 'onEnter', enterInput.value));
    });
    actRow.appendChild(field('On enter', enterInput));
    const exitInput = inputEl('action invoked on exit');
    exitInput.value = (typeof st.onExit === 'string') ? st.onExit : '';
    exitInput.setAttribute('list', 'se-dl-actions');
    exitInput.addEventListener('change', () => {
      applyOp(ctx, setStateField(obj, sid, 'onExit', exitInput.value));
    });
    actRow.appendChild(field('On exit', exitInput));
    wrap.appendChild(actRow);

    ['onEnter', 'onExit'].forEach((f) => {
      const v = st[f];
      if (typeof v === 'string' && v.length && known && known.indexOf(v) === -1) {
        wrap.appendChild(el('div', 'se-inline-err',
          f + ' action "' + v + '" is not a known tool/action — pick one from the list or register it'));
      }
    });

    // live preview of this state's frame cycle
    const pv = el('div', 'se-preview');
    const canvas = document.createElement('canvas');
    canvas.width = 176;
    canvas.height = 112;
    canvas.className = 'se-canvas';
    pv.appendChild(canvas);
    const pb = statePlayback(obj, sid);
    pv.appendChild(el('div', 'se-preview-cap',
      pb
        ? pb.frames.length + ' frames \u00b7 ' + (pb.loop ? 'loop' : 'one-shot') + ' \u00b7 ' + Math.round(1000 / pb.tickMs) + ' fps'
        : 'no frames assigned — static state'));
    wrap.appendChild(pv);
    startPreview(canvas, obj, sid);
    return wrap;
  }

  function buildFramesEditor(ctx, obj, sid, st) {
    const sec = el('div', 'se-frames');
    sec.appendChild(el('div', 'se-frames-title', 'Frames'));
    const frames = Array.isArray(st.frames) ? st.frames : null;
    const chips = el('div', 'se-chips');
    if (frames && frames.length) {
      frames.forEach((ref, i) => {
        const chip = el('span', 'chip se-frame-chip');
        chip.appendChild(el('span', null, ref));
        const up = btn('', '\u2191', 'move earlier');
        up.disabled = i === 0;
        up.addEventListener('click', () => { moveFrame(obj, sid, i, -1); ctx.onMutate(); });
        const down = btn('', '\u2193', 'move later');
        down.disabled = i === frames.length - 1;
        down.addEventListener('click', () => { moveFrame(obj, sid, i, 1); ctx.onMutate(); });
        const rm = btn('', '\u00d7', 'remove frame');
        rm.addEventListener('click', () => { removeFrame(obj, sid, i); ctx.onMutate(); });
        chip.appendChild(up);
        chip.appendChild(down);
        chip.appendChild(rm);
        chips.appendChild(chip);
      });
    } else {
      chips.appendChild(el('span', 'se-muted', 'no frames — static state'));
    }
    sec.appendChild(chips);

    const row = el('div', 'se-bind-row');
    const addInput = inputEl('frame ref, e.g. computer_c0.vox');
    addInput.setAttribute('list', 'se-dl-frames');
    const addBtn = btn('primary', 'Add frame');
    const doAdd = () => {
      const r = addFrame(obj, sid, addInput.value);
      if (!r.ok) { opError = r.error; doSfx(ctx, 'error'); ctx.onMutate(); return; }
      addInput.value = '';
      opError = '';
      ctx.onMutate();
    };
    addBtn.addEventListener('click', doAdd);
    addInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    row.appendChild(addInput);
    row.appendChild(addBtn);
    sec.appendChild(row);

    if (typeof st.frameCycle === 'string' && st.frameCycle) {
      sec.appendChild(el('div', 'se-muted',
        'inherits frame cycle "' + st.frameCycle + '" from the registry when no frames are listed'));
    }
    return sec;
  }

  // ---------- preview runtime ----------

  function startPreview(canvas, obj, sid) {
    stopPreview();
    previewCanvas = canvas;
    previewSel = { obj, sid };
    previewT0 = nowMs();
    const step = () => {
      const c = previewCanvas;
      if (!c || !c.isConnected || typeof c.getContext !== 'function') { previewRAF = 0; return; }
      const g = c.getContext('2d');
      if (!g) { previewRAF = 0; return; }
      const pb = previewSel ? statePlayback(previewSel.obj, previewSel.sid) : null;
      if (pb) {
        const t = Math.max(0, nowMs() - previewT0);
        let idx = Math.floor(t / pb.tickMs);
        idx = pb.loop ? idx % pb.frames.length : Math.min(idx, pb.frames.length - 1);
        drawPreviewTile(g, c.width, c.height, pb.frames[idx], idx, pb.frames.length, pb);
      } else {
        g.fillStyle = '#14141c';
        g.fillRect(0, 0, c.width, c.height);
        g.fillStyle = '#8a8a96';
        g.font = '10px monospace';
        g.textAlign = 'center';
        g.fillText('no frames', c.width / 2, c.height / 2);
      }
      previewRAF = requestAnimationFrame(step);
    };
    previewRAF = requestAnimationFrame(step);
  }

  function stopPreview() {
    if (previewRAF && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(previewRAF);
    previewRAF = 0;
    previewCanvas = null;
    previewSel = null;
  }

  // close() — called when the Objects view closes: stop the preview loop and
  // reset transient UI state (selection, open forms, pending op error).
  function close() {
    stopPreview();
    sel.type = null;
    sel.state = null;
    addTypeOpen = false;
    addStateOpen = false;
    opError = '';
    lastCtx = null;
  }

  window.OL.statesEditor = {
    // pure draft operations (unit-tested, no DOM)
    migrateToV2,
    defaultStateIdRaw,
    addState,
    renameState,
    moveState,
    deleteState,
    setDefaultState,
    addFrame,
    removeFrame,
    moveFrame,
    setStateField,
    validateLinks,
    statePlayback,
    slugify,
    // preview painting (pure, takes a 2d context)
    drawPreviewTile,
    hashStr,
    // DOM layer
    render,
    close,
  };
})();