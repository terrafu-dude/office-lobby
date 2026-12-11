window.OL = window.OL || {};
OL.ui = (function () {
  'use strict';

  let agents, sfx, toast, CATALOG, FURNITURE_TYPES, MODEL_BY_TYPE, CREW_CAST, roleKey, GRID_W, GRID_H, isBlocked, pathFor, undoStack, redoStack;
  let stateBucket, itemById, typeMount, crewAssignmentFor, crewKnownNames, agentKeyFor, queueCrewSave, applyAgentCrew, startHandoff, updateHint, updateRotateLabel, updateTaskPapers;
  let setCameraPreset, focusAgent, seatItemForAgent, seatKeyOf, isSeatableItem, assignSeat, releaseSeat, updateRosterSelection, renderMessages;
  let getHandoffAnim, getKanbanTasks, getCrewUserAssignments, getSysopName, isDesignMode, getPendingType, setPendingType, setPendingRot, seenTools;

  function init(d) {
    agents = d.agents;
    sfx = d.sfx;
    toast = d.toast;
    CATALOG = d.CATALOG;
    FURNITURE_TYPES = d.FURNITURE_TYPES;
    MODEL_BY_TYPE = d.MODEL_BY_TYPE;
    CREW_CAST = d.CREW_CAST;
    roleKey = d.roleKey;
    GRID_W = d.GRID_W;
    GRID_H = d.GRID_H;
    isBlocked = d.isBlocked;
    pathFor = d.pathFor;
    undoStack = d.undoStack;
    redoStack = d.redoStack;
    stateBucket = d.stateBucket;
    itemById = d.itemById;
    typeMount = d.typeMount;
    crewAssignmentFor = d.crewAssignmentFor;
    crewKnownNames = d.crewKnownNames;
    agentKeyFor = d.agentKeyFor;
    queueCrewSave = d.queueCrewSave;
    applyAgentCrew = d.applyAgentCrew;
    startHandoff = d.startHandoff;
    updateHint = d.updateHint;
    updateRotateLabel = d.updateRotateLabel;
    updateTaskPapers = d.updateTaskPapers;
    setCameraPreset = d.setCameraPreset;
    focusAgent = d.focusAgent;
    seatItemForAgent = d.seatItemForAgent;
    seatKeyOf = d.seatKeyOf;
    isSeatableItem = d.isSeatableItem;
    assignSeat = d.assignSeat;
    releaseSeat = d.releaseSeat;
    updateRosterSelection = d.updateRosterSelection;
    renderMessages = d.renderMessages;
    getHandoffAnim = d.getHandoffAnim;
    getKanbanTasks = d.getKanbanTasks;
    getCrewUserAssignments = d.getCrewUserAssignments;
    getSysopName = d.getSysopName;
    isDesignMode = d.isDesignMode;
    openDesigner = d.openDesigner;
    getPendingType = d.getPendingType;
    setPendingType = d.setPendingType;
    setPendingRot = d.setPendingRot;
    seenTools = d.seenTools;
  }

  // ---------- Catalog browser (categories + search + model list) ----------
  // Replaces the legacy procedural palette. Every tab + list entry derives
  // from catalog.json, so nothing procedural can be placed from design mode.
  let activeCategory = null;
  let catalogSearch = '';
  const DEFAULT_CATEGORY_ORDER = ['Chairs', 'Tables', 'Cubicles', 'Misc'];

  function catalogCategories() {
    if (!CATALOG || !Array.isArray(CATALOG.models)) return [];
    const order = {};
    DEFAULT_CATEGORY_ORDER.forEach((c, i) => { order[c] = i; });
    const set = CATALOG.models.reduce((acc, e) => { acc.add(e.category); return acc; }, new Set());
    return Array.from(set).sort((a, b) => (order[a] != null ? order[a] : 99) - (order[b] != null ? order[b] : 99) || (a < b ? -1 : 1));
  }

  function renderCatalogTabs() {
    const tabs = document.getElementById('cat-tabs');
    if (!tabs) return;
    tabs.innerHTML = '';
    const cats = catalogCategories();
    if (!cats.length) return;
    if (activeCategory === null || !cats.includes(activeCategory)) activeCategory = cats[0];
    const sel = activeCategory;
    cats.forEach(c => {
      const b = document.createElement('button');
      b.className = 'cat-tab' + (c === sel ? ' active' : '');
      b.textContent = c;
      b.type = 'button';
      b.addEventListener('click', () => {
        sfx('select');
        activeCategory = c;
        renderCatalogTabs();
        renderModelList();
      });
      tabs.appendChild(b);
    });
  }

  function mountBadgeLabel(mount) {
    return mount === 'surface' ? 'Surface' : mount === 'wall' ? 'Wall' : 'Floor';
  }

  function clickModel(type) {
    setPendingType(type);
    setPendingRot(0);
    updateRotateLabel();
    document.querySelectorAll('#design-bar .model-btn').forEach(b => b.classList.toggle('active', b.dataset.type === type));
    document.querySelectorAll('#design-bar .cat-tab').forEach(b => b.classList.remove('active'));
    if (isDesignMode()) updateHint();
  }

  function renderModelList() {
    const list = document.getElementById('model-list');
    if (!list) return;
    list.innerHTML = '';
    if (!CATALOG || !Array.isArray(CATALOG.models)) {
      const e = document.createElement('div');
      e.className = 'mod-empty';
      e.textContent = 'Catalog unavailable';
      list.appendChild(e);
      return;
    }
    const q = catalogSearch.trim().toLowerCase();
    const models = CATALOG.models.filter(e => e.category === activeCategory);
    const filtered = q ? models.filter(e => (e.label || '').toLowerCase().includes(q)) : models;
    if (!filtered.length) {
      const e = document.createElement('div');
      e.className = 'mod-empty';
      e.textContent = 'No matches';
      list.appendChild(e);
      return;
    }
    filtered.forEach(e => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'model-btn' + (getPendingType() === 'm:' + e.id ? ' active' : '');
      b.dataset.type = 'm:' + e.id;
      const icon = document.createElement('span');
      icon.className = 'm-icon ' + (e.mount || 'floor');
      const cap = document.createElement('span');
      cap.className = 'm-cap';
      cap.textContent = e.label;
      const badge = document.createElement('span');
      badge.className = 'm-badge ' + (e.mount || 'floor');
      badge.textContent = mountBadgeLabel(e.mount || 'floor');
      b.appendChild(icon); b.appendChild(cap); b.appendChild(badge);
      b.addEventListener('click', () => clickModel('m:' + e.id));
      list.appendChild(b);
    });
  }

  // ---------- Objects bindings editor (card F) ----------
  // "Objects" view of the design-catalog panel: lists every object-config.json
  // entry (key, label, match, placed instances, bound tools, state recipes)
  // with bind/unbind + recipe editing. Edits are validated client-side against
  // the check.mjs section 5 rules (+ section 7 screen coverage), applied live
  // through OfficeObjects.configure(), and persisted via the SAME mechanism
  // the catalog layout uses — localStorage (the key lives in objects.js as
  // OVERRIDE_KEY; loadConfig() prefers it over the bundled file). The
  // dashboard is static gateway content with no disk-write channel, so there
  // is NO write-back to assets/object-config.json from the browser: the
  // Export JSON view + Copy button produce the exact file contents to paste
  // back into the repo.
  const OBJ_CFG_KEY=(function () {
    const OO = window.OfficeObjects;
    if (OO && typeof OO.configOverrideKey === 'function') return OO.configOverrideKey();
    return null;
  })();
  const OBJ_STATES = ['idle', 'interacting', 'active'];
  const OBJ_KNOWN_ANIMS = ['none', 'door_open', 'door_close', 'screen_busy', 'pulse'];
  const OBJ_KNOWN_SCREENS = ['off', 'idle', 'typing', 'busy'];
  let objectsView = false;
  let objectsDraft = null;         // deep-cloned working config (raw schema v1)
  let objectsExportOpen = false;
  let objectsErrMsg = '';
  // states-machine editor mode (t_e68b8d09): the Objects panel can switch
  // between the v1 type cards and the state-machine editor (OL.statesEditor).
  let objectsStatesMode = false;

  function objectsDeepClone(c) { return JSON.parse(JSON.stringify(c)); }

  // The config as currently loaded (file or override), in raw schema form —
  // the editor's revert/reset baseline.
  function objectsBaseConfig() {
    if (window.OfficeObjects && window.OfficeObjects.rawConfig) {
      return objectsDeepClone(window.OfficeObjects.rawConfig());
    }
    return { version: 1, objects: {} };
  }

  function objectsOverrideActive() {
    if (!OBJ_CFG_KEY) return false;
    try { return localStorage.getItem(OBJ_CFG_KEY) !== null; } catch (e) { return false; }
  }

  // Mirrors tests/check.mjs section 5 (+ section 7 screen-coverage rule),
  // extended for schema v2 states-as-data (t_f63e202a): v1 keeps the closed
  // three-state rules exactly; v2 allows an OPEN named states map plus
  // initialState / frameCycles / transitions / per-state frame data.
  // knownActions (optional): when given, onEnter/onExit links must name an
  // entry — the states editor passes the known tool/action union so unknown
  // action links block Apply (t_e68b8d09).
  // Returns { ok, errors } — Apply is blocked while errors is non-empty.
  function validateObjectConfig(cfg, knownActions) {
    const errors = [];
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    if (!isObj(cfg)) return { ok: false, errors: ['config is not an object'] };
    if (cfg.version !== 1 && cfg.version !== 2) errors.push('version must be 1 or 2');
    if (!isObj(cfg.objects)) return { ok: false, errors: errors.concat(['objects missing or not an object']) };
    const keys = Object.keys(cfg.objects);
    if (!keys.length) errors.push('objects is empty');
    keys.forEach((key) => {
      const where = 'objects.' + key;
      const o = cfg.objects[key];
      if (!isObj(o)) { errors.push(where + ' is not an object'); return; }
      if (!(typeof o.label === 'string' && o.label.length)) errors.push(where + ': label must be a non-empty string');
      const m = o.match;
      if (!(isObj(m) && ((typeof m.catalogId === 'string' && m.catalogId.length) || (typeof m.role === 'string' && m.role.length)))) {
        errors.push(where + ': match needs a catalogId or a role');
      }
      if (!(Array.isArray(o.tools) && o.tools.every((t) => typeof t === 'string' && t.length))) {
        errors.push(where + ': tools must be an array of non-empty strings');
      }
      if (!isObj(o.states)) { errors.push(where + ': states missing or not an object'); return; }
      const stateIds = Object.keys(o.states);
      if (!stateIds.length) errors.push(where + ': states is empty');
      // v1: the closed three-state vocabulary must be fully covered.
      if (cfg.version === 1) {
        const badStates = OBJ_STATES.filter((s) => !isObj(o.states[s]));
        if (badStates.length) errors.push(where + ': states missing/invalid: ' + badStates.join(', '));
      }
      // per-state records: legacy recipe fields + v2 frame data.
      stateIds.forEach((s) => {
        const v = o.states[s];
        if (!isObj(v)) { errors.push(where + '.' + s + ': state record is not an object'); return; }
        if (v.label !== undefined && !(typeof v.label === 'string' && v.label.length)) errors.push(where + '.' + s + ': label must be a non-empty string');
        if (v.anim !== undefined && OBJ_KNOWN_ANIMS.indexOf(v.anim) === -1) errors.push(where + '.' + s + ': unknown anim "' + v.anim + '"');
        if (v.screen !== undefined && OBJ_KNOWN_SCREENS.indexOf(v.screen) === -1) errors.push(where + '.' + s + ': unknown screen "' + v.screen + '"');
        if (v.duration !== undefined && !(typeof v.duration === 'number' && isFinite(v.duration) && v.duration > 0)) {
          errors.push(where + '.' + s + ': duration must be a positive number');
        }
        if (v.loop !== undefined && typeof v.loop !== 'boolean') errors.push(where + '.' + s + ': loop must be a boolean');
        if (v.frames !== undefined && !(Array.isArray(v.frames) && v.frames.length && v.frames.every((f) => typeof f === 'string' && f.length))) {
          errors.push(where + '.' + s + ': frames must be a non-empty array of strings');
        }
        if (v.frameCycle !== undefined && !(typeof v.frameCycle === 'string' && v.frameCycle.length)) errors.push(where + '.' + s + ': frameCycle must be a non-empty string');
        if (v.tickRate !== undefined && !(typeof v.tickRate === 'number' && isFinite(v.tickRate) && v.tickRate > 0)) {
          errors.push(where + '.' + s + ': tickRate must be a positive number');
        }
        if (v.isDefault !== undefined && typeof v.isDefault !== 'boolean') errors.push(where + '.' + s + ': isDefault must be a boolean');
        // state→action links (t_e68b8d09): non-empty strings; when a known
        // action list is supplied the name must resolve.
        ['onEnter', 'onExit'].forEach((f) => {
          if (v[f] === undefined) return;
          if (!(typeof v[f] === 'string' && v[f].length)) {
            errors.push(where + '.' + s + ': ' + f + ' must be a non-empty string');
            return;
          }
          if (Array.isArray(knownActions) && knownActions.indexOf(v[f]) === -1) {
            errors.push(where + '.' + s + ': ' + f + ' action "' + v[f] + '" is not a known tool/action');
          }
        });
      });
      // v2 extras: initialState, frameCycles registry, transitions edges.
      if (cfg.version === 2) {
        if (o.initialState !== undefined && !(typeof o.initialState === 'string' && stateIds.indexOf(o.initialState) !== -1)) {
          errors.push(where + ': initialState must name a declared state');
        }
        if (o.frameCycles !== undefined) {
          if (!isObj(o.frameCycles)) errors.push(where + ': frameCycles must be an object');
          else Object.keys(o.frameCycles).forEach((cn) => {
            const c = o.frameCycles[cn];
            const w2 = where + '.frameCycles.' + cn;
            if (!isObj(c)) { errors.push(w2 + ': not an object'); return; }
            if (!(Array.isArray(c.frames) && c.frames.length && c.frames.every((f) => typeof f === 'string' && f.length))) {
              errors.push(w2 + ': frames must be a non-empty array of strings');
            }
            if (c.fps !== undefined && !(typeof c.fps === 'number' && isFinite(c.fps) && c.fps > 0)) errors.push(w2 + ': fps must be a positive number');
            if (c.loop !== undefined && typeof c.loop !== 'boolean') errors.push(w2 + ': loop must be a boolean');
          });
        }
        if (o.transitions !== undefined) {
          if (!isObj(o.transitions)) errors.push(where + ': transitions must be an object');
          else Object.keys(o.transitions).forEach((from) => {
            if (stateIds.indexOf(from) === -1) { errors.push(where + '.transitions.' + from + ': unknown source state'); return; }
            const val = o.transitions[from];
            const edges = Array.isArray(val) ? val : [val];
            edges.forEach((e, i) => {
              const w2 = where + '.transitions.' + from + (Array.isArray(val) ? '[' + i + ']' : '');
              if (!isObj(e)) { errors.push(w2 + ': not an object'); return; }
              if (!(typeof e.to === 'string' && stateIds.indexOf(e.to) !== -1)) errors.push(w2 + ': to must name a declared state');
              if (e.on !== undefined && !(typeof e.on === 'string' && e.on.length)) errors.push(w2 + ': on must be a non-empty string');
            });
          });
        }
        // a state referencing a frameCycle must resolve in the registry
        stateIds.forEach((s) => {
          const v = o.states[s];
          if (isObj(v) && typeof v.frameCycle === 'string' &&
              (!isObj(o.frameCycles) || !o.frameCycles[v.frameCycle])) {
            errors.push(where + '.' + s + ': frameCycle "' + v.frameCycle + '" is not declared in frameCycles');
          }
        });
      }
      // section 7 rule: a screen declared on ANY state must be declared (and
      // known) on ALL of them — the screen material is per-object, shared.
      // v1 checks the closed three; v2 checks every declared state.
      const coverStates = cfg.version === 1 ? OBJ_STATES : stateIds;
      if (coverStates.some((s) => isObj(o.states[s]) && o.states[s].screen)) {
        const miss = coverStates.filter((s) => !(isObj(o.states[s]) && OBJ_KNOWN_SCREENS.indexOf(o.states[s].screen) !== -1));
        if (miss.length) errors.push(where + ': screen coverage incomplete — declares a screen but not on ' + miss.join(', '));
      }
    });
    return { ok: errors.length === 0, errors };
  }

  function objectsInstanceCount(key) {
    if (!window.OfficeObjects || !window.OfficeObjects.list) return 0;
    return window.OfficeObjects.list().filter((i) => i.key === key).length;
  }

  // Union of tools observed via tool.start this session, tools bound anywhere
  // in the draft, and tools bound to user-created types (their own namespace —
  // the dropdown resolves from the whole catalog, not just the built-in draft).
  function observedToolOptions() {
    const set = new Set(seenTools());
    const objs = (objectsDraft && objectsDraft.objects) || {};
    Object.keys(objs).forEach((k) => {
      const tools = objs[k] && objs[k].tools;
      if (Array.isArray(tools)) tools.forEach((t) => set.add(t));
    });
    const OO = window.OfficeObjects;
    if (OO && typeof OO.userTypes === 'function') {
      const uobjs = (OO.userTypes().objects) || {};
      Object.keys(uobjs).forEach((k) => {
        const tools = uobjs[k] && uobjs[k].tools;
        if (Array.isArray(tools)) tools.forEach((t) => set.add(t));
      });
    }
    return Array.from(set).sort();
  }

  // knownActionNames() — everything a state's onEnter/onExit link may name:
  // observed tools + draft-bound tools + existing link values (so they don't
  // self-error) + actions registered with OfficeObjects (registerAction).
  // The states editor validates links against this and Apply blocks unknowns.
  function knownActionNames() {
    const set = new Set(observedToolOptions());
    const objs = (objectsDraft && objectsDraft.objects) || {};
    Object.keys(objs).forEach((k) => {
      const st = objs[k] && objs[k].states;
      if (!st || typeof st !== 'object') return;
      Object.keys(st).forEach((s) => {
        const rec = st[s];
        if (!rec || typeof rec !== 'object') return;
        ['onEnter', 'onExit'].forEach((f) => {
          if (typeof rec[f] === 'string' && rec[f].length) set.add(rec[f]);
        });
      });
    });
    const OO = window.OfficeObjects;
    if (OO && typeof OO.listActions === 'function') {
      try { OO.listActions().forEach((a) => set.add(a)); } catch (e) { /* registry unavailable */ }
    }
    return Array.from(set).sort();
  }

  function showObjError(msg) { objectsErrMsg = msg; }

  function addToolBinding(key, name) {
    name = String(name || '').trim();
    if (!name) { showObjError('enter a tool name (or pick an observed tool)'); renderObjectsPanel(); return; }
    if (name.length > 64) { showObjError('tool name too long'); renderObjectsPanel(); return; }
    const o = objectsDraft.objects[key];
    if (!Array.isArray(o.tools)) o.tools = [];
    if (o.tools.indexOf(name) !== -1) { showObjError('"' + name + '" is already bound to ' + key); renderObjectsPanel(); return; }
    o.tools.push(name);
    objectsErrMsg = '';
    renderObjectsPanel();
  }

  function applyObjectsDraft() {
    if (!objectsDraft) return false;
    if (!OBJ_CFG_KEY || !window.OfficeObjects || !window.OfficeObjects.configure) {
      showObjError('editor unavailable: OfficeObjects missing');
      renderObjectsPanel();
      return false;
    }
    const v = validateObjectConfig(objectsDraft, knownActionNames());
    if (!v.ok) {
      showObjError(v.errors.join(' · '));
      renderObjectsPanel();
      toast('CONFIG INVALID');
      sfx('error');
      return false;
    }
    if (!window.OfficeObjects.configure(JSON.parse(JSON.stringify(objectsDraft)))) {
      showObjError('configure() rejected the draft');
      renderObjectsPanel();
      toast('CONFIG REJECTED');
      sfx('error');
      return false;
    }
    try {
      localStorage.setItem(OBJ_CFG_KEY, JSON.stringify(objectsDraft));
    } catch (e) {
      toast('STORAGE UNAVAILABLE — NOT PERSISTED');
    }
    // object keys resolve at registration: re-match instances (also resets
    // instance states to idle; active tool claims expire on their own).
    rebuildFurniture();
    objectsErrMsg = '';
    toast('OBJECTS APPLIED');
    sfx('select');
    renderObjectsPanel();
    return true;
  }

  function discardObjectsEdits() {
    objectsDraft = objectsBaseConfig();
    objectsErrMsg = '';
    renderObjectsPanel();
  }

  function resetObjectsToFile() {
    if (OBJ_CFG_KEY) {
      try { localStorage.removeItem(OBJ_CFG_KEY); } catch (e) { /* nothing to clear */ }
    }
    if (window.OfficeObjects && window.OfficeObjects.reloadConfig) window.OfficeObjects.reloadConfig();
    rebuildFurniture();
    objectsDraft = objectsBaseConfig();
    objectsErrMsg = '';
    toast('CONFIG RESET TO FILE');
    sfx('select');
    renderObjectsPanel();
  }

  function copyObjectsJson() {
    const text = JSON.stringify(objectsDraft || objectsBaseConfig(), null, 2);
    const done = (msg) => { toast(msg); sfx('select'); };
    const fallback = () => {
      // clipboard API unavailable (headless / insecure context): open the
      // export view with the JSON selected so Ctrl+C works.
      objectsExportOpen = true;
      renderObjectsPanel();
      const pre = document.getElementById('obj-export-pre');
      if (pre && window.getSelection) {
        const r = document.createRange();
        r.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      }
      done('SELECTED — PRESS CTRL+C');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => done('CONFIG JSON COPIED'), fallback);
    } else fallback();
  }

  function buildObjToolChip(key, tool, idx) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    const label = document.createElement('span');
    label.textContent = tool;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '\u2715';
    rm.title = 'Unbind ' + tool;
    rm.addEventListener('click', () => {
      objectsDraft.objects[key].tools.splice(idx, 1);
      sfx('delete');
      renderObjectsPanel();
    });
    chip.appendChild(label);
    chip.appendChild(rm);
    return chip;
  }

  function buildObjStateRow(key, stateName) {
    const row = document.createElement('div');
    row.className = 'obj-state';
    const name = document.createElement('span');
    name.className = 'st-name';
    name.textContent = stateName;
    row.appendChild(name);
    const o = objectsDraft.objects[key];
    if (!o.states || typeof o.states[stateName] !== 'object' || o.states[stateName] === null) {
      if (!o.states || typeof o.states !== 'object') o.states = {};
      o.states[stateName] = {};
    }
    const st = o.states[stateName];

    const anim = document.createElement('select');
    anim.title = 'anim recipe (procedural)';
    OBJ_KNOWN_ANIMS.forEach((a) => {
      const opt = document.createElement('option');
      opt.value = a; opt.textContent = a;
      anim.appendChild(opt);
    });
    anim.value = (typeof st.anim === 'string' && OBJ_KNOWN_ANIMS.indexOf(st.anim) !== -1) ? st.anim : 'none';
    anim.addEventListener('change', () => { st.anim = anim.value; });
    row.appendChild(anim);

    const scr = document.createElement('select');
    scr.title = 'screen mode (\u2014 = no screen)';
    const noneOpt = document.createElement('option');
    noneOpt.value = ''; noneOpt.textContent = '\u2014';
    scr.appendChild(noneOpt);
    OBJ_KNOWN_SCREENS.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m; opt.textContent = m;
      scr.appendChild(opt);
    });
    scr.value = (typeof st.screen === 'string' && OBJ_KNOWN_SCREENS.indexOf(st.screen) !== -1) ? st.screen : '';
    scr.addEventListener('change', () => {
      if (scr.value) st.screen = scr.value; else delete st.screen;
    });
    row.appendChild(scr);

    const dur = document.createElement('input');
    dur.type = 'number'; dur.step = '0.1'; dur.min = '0.1'; dur.placeholder = 'dur';
    dur.title = 'duration seconds (empty = recipe default)';
    if (typeof st.duration === 'number') dur.value = String(st.duration);
    dur.addEventListener('change', () => {
      if (dur.value === '') { delete st.duration; return; }
      const v = parseFloat(dur.value);
      if (isFinite(v) && v > 0) { st.duration = v; }
      else { delete st.duration; dur.value = ''; showObjError('duration must be a positive number — cleared'); }
    });
    row.appendChild(dur);
    return row;
  }

  function buildObjCard(key) {
    const card = document.createElement('div');
    card.className = 'obj-card';
    const o = objectsDraft.objects[key];

    const title = document.createElement('div');
    title.className = 'obj-title';
    title.textContent = key;
    card.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'obj-meta';
    const m = o.match || {};
    const matchTxt = m.catalogId ? m.catalogId : (m.role ? 'role:' + m.role : 'no match');
    const toolCount = Array.isArray(o.tools) ? o.tools.length : 0;
    meta.textContent = (typeof o.label === 'string' && o.label ? o.label + ' · ' : '') + 'match ' + matchTxt +
      ' · ' + objectsInstanceCount(key) + ' placed · ' + toolCount + ' tool(s)';
    card.appendChild(meta);

    // tools: chips + add row
    const tools = document.createElement('div');
    tools.className = 'obj-tools';
    const toolsLabel = document.createElement('span');
    toolsLabel.className = 'st-name';
    toolsLabel.textContent = 'tools';
    tools.appendChild(toolsLabel);
    if (Array.isArray(o.tools) && o.tools.length) {
      o.tools.forEach((t, idx) => tools.appendChild(buildObjToolChip(key, t, idx)));
    } else {
      const none = document.createElement('span');
      none.className = 'obj-meta';
      none.textContent = 'none';
      tools.appendChild(none);
    }
    card.appendChild(tools);

    const addRow = document.createElement('div');
    addRow.className = 'obj-add';
    const sel = document.createElement('select');
    sel.title = 'observed tool (from recent tool.start events)';
    const ph = document.createElement('option');
    ph.value = ''; ph.textContent = 'observed tool\u2026';
    sel.appendChild(ph);
    observedToolOptions().forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t; opt.textContent = t;
      sel.appendChild(opt);
    });
    const free = document.createElement('input');
    free.type = 'text';
    free.placeholder = 'or type a tool name';
    free.maxLength = 64;
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.textContent = '+ Bind';
    const doAdd = () => addToolBinding(key, sel.value || free.value);
    addBtn.addEventListener('click', doAdd);
    free.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    addRow.appendChild(sel);
    addRow.appendChild(free);
    addRow.appendChild(addBtn);
    card.appendChild(addRow);

    // state recipes
    const states = document.createElement('div');
    states.className = 'obj-states';
    // state recipes — one row per DECLARED state (catalog-driven: v2 and
    // user recipes are not forced onto the legacy closed triple). Objects
    // with no declared states fall back to auto-creating the legacy three.
    const declaredStates = Object.keys(((objectsDraft.objects[key] || {}).states) || {});
    const stateRows = declaredStates.length ? declaredStates : OBJ_STATES;
    stateRows.forEach((s) => states.appendChild(buildObjStateRow(key, s)));
    card.appendChild(states);

    // per-object revert
    const foot = document.createElement('div');
    foot.className = 'obj-foot';
    const rv = document.createElement('button');
    rv.type = 'button';
    rv.textContent = 'Revert ' + key;
    rv.title = 'Restore this object from the loaded config';
    rv.addEventListener('click', () => {
      const base = objectsBaseConfig();
      if (base.objects[key]) objectsDraft.objects[key] = objectsDeepClone(base.objects[key]);
      else delete objectsDraft.objects[key];
      sfx('select');
      renderObjectsPanel();
    });
    foot.appendChild(rv);
    card.appendChild(foot);
    return card;
  }

  // ---------- state-machine editor mode (t_e68b8d09) ----------
  // The Objects panel has two views: the classic v1 type cards and the
  // state-machine editor (OL.statesEditor) that configures object TYPES as
  // named state machines. The editor works on the SAME objectsDraft and
  // shares the Apply / Discard / Export header. Entering states mode upgrades
  // the draft to schema v2 (migrateToV2 — behavior-preserving; the runtime
  // normalizes v1 and v2 identically, so nothing else changes).
  function statesEditorAvailable() {
    return !!(window.OL && window.OL.statesEditor && typeof window.OL.statesEditor.render === 'function');
  }

  function toggleObjectsStatesMode() {
    objectsStatesMode = !objectsStatesMode;
    if (objectsStatesMode && !statesEditorAvailable()) objectsStatesMode = false;
    if (!objectsStatesMode && statesEditorAvailable()) window.OL.statesEditor.close(); // stop preview loop
    objectsErrMsg = '';
    sfx('select');
    renderObjectsPanel();
  }

  function renderStatesEditor(root) {
    const cat = window.OL && window.OL.catalog;
    const ctx = {
      draft: objectsDraft,
      base: objectsBaseConfig(),               // revert baseline (as-loaded config)
      knownActions: knownActionNames(),        // onEnter/onExit validation source
      countInstances: objectsInstanceCount,
      onBindTool: addToolBinding,
      catalogModels: (cat && cat.data && Array.isArray(cat.data.models)) ? cat.data.models : [],
      onMutate: renderObjectsPanel,
      sfx: sfx,
    };
    window.OL.statesEditor.render(root, ctx);
  }

  function renderObjectsPanel() {
    const root = document.getElementById('objects-panel');
    if (!root) return;
    root.innerHTML = '';
    if (!objectsDraft) objectsDraft = objectsBaseConfig();
    if (!objectsDraft.objects || typeof objectsDraft.objects !== 'object') objectsDraft.objects = {};
    // states mode needs schema v2 draft data — migrate once, idempotently
    if (objectsStatesMode && objectsDraft.version !== 2 &&
        statesEditorAvailable() && typeof window.OL.statesEditor.migrateToV2 === 'function') {
      objectsDraft = window.OL.statesEditor.migrateToV2(objectsDraft);
    }

    // header: source status + actions
    const head = document.createElement('div');
    head.className = 'obj-head';
    const status = document.createElement('span');
    const edited = objectsOverrideActive();
    status.className = 'obj-status' + (edited ? ' edited' : '');
    status.textContent = edited ? 'EDITED \u2014 local override active' : 'FILE \u2014 assets/object-config.json';
    head.appendChild(status);
    const actions = document.createElement('div');
    actions.className = 'obj-actions';
    const mkBtn = (label, title, fn, primary) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (title) b.title = title;
      if (primary) b.className = 'primary';
      b.addEventListener('click', fn);
      actions.appendChild(b);
      return b;
    };
    if (statesEditorAvailable()) {
      mkBtn(objectsStatesMode ? 'Type cards' : 'State machines',
        objectsStatesMode
          ? 'back to the classic type cards'
          : 'open the state-machine editor (named states, frames, action links)',
        toggleObjectsStatesMode);
    }
    mkBtn('Apply', 'validate + apply live + persist locally', applyObjectsDraft, true);
    mkBtn('Discard edits', 'revert the draft to the loaded config', discardObjectsEdits);
    mkBtn(objectsExportOpen ? 'Hide JSON' : 'Export JSON', 'show the exact file contents for write-back', () => { objectsExportOpen = !objectsExportOpen; renderObjectsPanel(); });
    mkBtn('Copy JSON', 'copy the draft config JSON to the clipboard', copyObjectsJson);
    mkBtn('Reset to file', 'clear the local override and reload the bundled file', resetObjectsToFile);
    head.appendChild(actions);
    root.appendChild(head);

    if (objectsErrMsg) {
      const err = document.createElement('div');
      err.className = 'obj-err';
      err.textContent = objectsErrMsg;
      root.appendChild(err);
    }

    const keys = Object.keys(objectsDraft.objects);
    if (objectsStatesMode && statesEditorAvailable()) {
      // state-machine editor view (t_e68b8d09): type picker + state machine
      const seRoot = document.createElement('div');
      seRoot.className = 'se-root';
      root.appendChild(seRoot);
      renderStatesEditor(seRoot);
    } else {
      if (!keys.length) {
        const empty = document.createElement('div');
        empty.className = 'obj-empty';
        empty.textContent = 'No objects configured.';
        root.appendChild(empty);
      }
      keys.forEach((k) => root.appendChild(buildObjCard(k)));
    }

    if (objectsExportOpen) {
      const pre = document.createElement('pre');
      pre.className = 'obj-export';
      pre.id = 'obj-export-pre';
      pre.textContent = JSON.stringify(objectsDraft, null, 2);
      root.appendChild(pre);
    }
  }

  function setObjectsView(on) {
    objectsView = !!on;
    const btn = document.getElementById('objects-btn');
    const modelRow = document.getElementById('model-row');
    const objRow = document.getElementById('objects-row');
    const search = document.getElementById('cat-search');
    if (btn) btn.classList.toggle('active', objectsView);
    if (modelRow) modelRow.style.display = objectsView ? 'none' : '';
    if (search) search.style.display = objectsView ? 'none' : '';
    if (objRow) objRow.classList.toggle('open', objectsView);
    if (objectsView) {
      objectsDraft = objectsBaseConfig();
      objectsExportOpen = false;
      objectsErrMsg = '';
      renderObjectsPanel();
    } else if (statesEditorAvailable()) {
      window.OL.statesEditor.close(); // panel hidden — stop the preview loop
    }
    updateHint();
  }

  // ---------- Shortcut sheet ----------
  const shortcutsEl = document.getElementById('shortcuts');
  let shortcutsOpen = false;
  function toggleShortcuts() { shortcutsOpen = !shortcutsOpen; shortcutsEl.classList.toggle('open', shortcutsOpen); }
  function hideShortcuts() { shortcutsOpen = false; shortcutsEl.classList.remove('open'); }

  // Esc: back out of the panel ▶ selection first, then close the shortcut
  // sheet / coach / rail, then (second press) clear selection + return the
  // camera to preset 2.
  function handleEscape() {
    if (railOpen && railNavIndex >= 0) { resetRailNav(); sfx('hover'); return; }
    if (shortcutsOpen) { hideShortcuts(); return; }
    if (coachVisible) { hideCoach(); return; }
    if (railOpen) { closeRail(); return; }
    if (selectedAgent !== null || OL.camera.follow !== null || OL.camera.camFocused) {
      selectedAgent = null;
      OL.camera.setFollow(null);
      syncFollowToggle();
      // If the camera is sitting on a focus, Escape returns to the preset that
      // was active before the focus; otherwise it snaps back to iso (1).
      setCameraPreset(OL.camera.camFocused ? OL.camera.prevPreset : OL.camera.currentPreset);
      OL.camera.camFocused = false;
    }
  }

  // ---------- First-run coach marks ----------
  const coachEl = document.getElementById('coach');
  let coachVisible = false;
  let coachTimer = null;
  function hideCoach() {
    coachVisible = false;
    coachEl.classList.remove('open');
    if (coachTimer) { clearTimeout(coachTimer); coachTimer = null; }
  }
  function maybeCoach() {
    if (!coachEl) return;
    let done = false;
    try { done = localStorage.getItem('office.coached') === '1'; } catch (_) {}
    if (done) return;
    coachTimer = setTimeout(hideCoach, 8000);
    coachEl.classList.add('open');
    coachVisible = true;
    coachEl.querySelectorAll('.tip').forEach(t => t.addEventListener('click', () => {
      try { localStorage.setItem('office.coached', '1'); } catch (_) {}
      hideCoach();
    }));
  }

  // ---------- Right rail (Agent · Item · Kanban · Messages) ----------
  const el = id => document.getElementById(id);
  const railEl = document.getElementById('rail');
  const menuPanel = document.getElementById('menu');
  const itemPanel = document.getElementById('item-panel');
  const messagesPanel = document.getElementById('messages');
  const kanbanPanel = document.getElementById('kanban');
  const railTabs = Array.prototype.slice.call(document.querySelectorAll('#rail-tabs .tab'));
  let selectedAgent = null;
  let openDesigner = null;   // injected: opens the avatar designer for an agent
  let inspectedItemId = null;
  let railOpen = false;
  let railTab = 'agent';
  // Panel key navigation state: the visible "▶" selection inside the active
  // rail list (agent picker, seat rows, task cards, messages).
  let railNavIndex = -1;
  function railNavRows() {
    if (!railOpen) return [];
    const active = document.querySelector('#rail .rail-panel.active');
    if (!active) return [];
    return Array.prototype.slice.call(active.querySelectorAll('.sel-row'));
  }
  function syncRailNav() {
    const rows = railNavRows();
    rows.forEach((r, i) => r.classList.toggle('sel', i === railNavIndex));
    const cur = railNavIndex >= 0 ? rows[railNavIndex] : null;
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }
  function resetRailNav() { railNavIndex = -1; syncRailNav(); }
  function railOn(tab) { return railOpen && railTab === tab; }
  function setRailTab(tab) {
    railTab = tab;
    railTabs.forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    menuPanel.classList.toggle('active', tab === 'agent');
    itemPanel.classList.toggle('active', tab === 'item');
    messagesPanel.classList.toggle('active', tab === 'messages');
    kanbanPanel.classList.toggle('active', tab === 'kanban');
    // The rail hosts four sections; only the active one may render (the .active
    // class alone had no display rule, so all stacked). Set it explicitly.
    [[menuPanel, 'agent'], [itemPanel, 'item'], [messagesPanel, 'messages'], [kanbanPanel, 'kanban']].forEach(([p, key]) => {
      if (p) p.style.display = (key === tab) ? (key === 'item' ? 'block' : 'flex') : 'none';
    });
    railNavIndex = -1;
    if (tab === 'agent') refreshMenu();
    if (tab === 'item') renderItemInspector();
    if (tab === 'kanban') renderKanban();
    if (tab === 'messages') renderMessages();
    syncRailNav();
  }
  function openRail(tab) {
    railOpen = true;
    railEl.classList.add('open');
    setRailTab(tab || railTab);
  }
  function closeRail() {
    railOpen = false;
    railEl.classList.remove('open');
    railNavIndex = -1;
    selectedAgent = null;
    inspectedItemId = null;
    updateRosterSelection();
    syncRailNav();
  }

  function openMenu(agent) {
    selectedAgent = agent;
    openRail('agent');
    updateRosterSelection();
    refreshMenu();
  }
  function closeMenu() { closeRail(); }

  // ---------- Item inspector (right rail "Item" tab) ----------
  // Opens when a placed furniture item is clicked outside design mode. Shows
  // catalog identity + placement facts, and seat-assignment actions for
  // chairs/workstations (catalog role "chair" + cubicle pods).
  const SEAT_ORDER = ['default', 'coder', 'researcher', 'sysop', 'writer'];
  function itemTypeLabel(item) {
    const t = FURNITURE_TYPES[item.type];
    return (t && t.label) || item.type;
  }
  function itemCategoryLabel(item) {
    const e = MODEL_BY_TYPE[item.type];
    if (e && e.category) return e.category;
    return 'Procedural';
  }
  function openItemInspector(itemId) {
    inspectedItemId = itemId;
    selectedAgent = null;
    updateRosterSelection();
    openRail('item');
    renderItemInspector();
  }
  function renderItemInspector() {
    const box = document.getElementById('item-inspector');
    if (!box) return;
    const item = inspectedItemId != null ? itemById(inspectedItemId) : null;
    if (!item) {
      box.innerHTML = '<div class="ae-hint">Click a furniture item in the scene to inspect it here.</div>';
      return;
    }
    const t = FURNITURE_TYPES[item.type];
    const mount = typeMount(item.type);
    const mountPhrase = mount === 'wall' ? 'Wall' : mount === 'surface' ? 'Surface' : 'Floor';
    const rot = ((item.rot || 0) % 360 + 360) % 360;
    const seatable = isSeatableItem(item);
    const assigned = seatKeyOf(item.id);
    const e = MODEL_BY_TYPE[item.type];
    const cat = (e && e.category) || 'Furniture';

    let html = '';
    html += '<h2>' + escHtml(itemTypeLabel(item)) + '</h2>';
    html += '<div class="role">' + escHtml(cat) + '</div>';
    html += '<div class="item-id">id #' + item.id + '</div>';
    html += '<div class="stat-row"><span>Category</span><span class="v">' + escHtml(cat) + '</span></div>';
    html += '<div class="stat-row"><span>Mount</span><span class="v">' + mountPhrase + '</span></div>';
    html += '<div class="stat-row"><span>Cell</span><span class="v">(' + item.cx + ', ' + item.cz + ')</span></div>';
    html += '<div class="stat-row"><span>Offset</span><span class="v">' + (item.ox != null ? item.ox.toFixed(2) : '0.50') + ' , ' + (item.oz != null ? item.oz.toFixed(2) : '0.50') + '</span></div>';
    html += '<div class="stat-row"><span>Rotation</span><span class="v">' + rot + '°</span></div>';
    if (item.y) html += '<div class="stat-row"><span>Height</span><span class="v">' + item.y.toFixed(2) + '</span></div>';

    if (seatable) {
      html += '<div class="sec">Assign seat</div>';
      html += '<div class="seat-note">Claim this chair for an agent — the agent will walk over and sit. A taken chair moves to the new agent.</div>';
      SEAT_ORDER.forEach(key => {
        const who = agents.filter(a => roleKey(a.def) === key).map(a => a.def.name).join(', ');
        const color = '#' + ('000000' + (ROLE_COLORS[key] || ROLE_COLORS.default).toString(16)).slice(-6);
        const checked = assigned === key ? ' checked' : '';
        const cur = assigned === key ? '<span class="cur">current</span>' : '';
        html += '<label class="seat-row sel-row">'
          + '<input type="radio" name="seat-' + item.id + '" value="' + key + '"' + checked + '>'
          + '<span class="dot" style="background:' + color + '"></span>'
          + '<span class="who">' + key + '</span>'
          + (who ? '<span class="key">· ' + escHtml(who) + '</span>' : '')
          + cur
          + '</label>';
      });
      const unchecked = assigned == null ? ' checked' : '';
      const curNone = assigned == null ? '<span class="cur">current</span>' : '';
      html += '<label class="seat-row sel-row">'
        + '<input type="radio" name="seat-' + item.id + '" value=""' + unchecked + '>'
        + '<span class="key">(unassigned)</span>' + curNone
        + '</label>';
    } else {
      html += '<div class="sec">Actions</div>';
      html += '<div class="placeholder">No actions for this item type.</div>';
    }

    box.innerHTML = html;
    // wire the seat radios
    if (seatable) {
      box.querySelectorAll('input[name="seat-' + item.id + '"]').forEach(inp => {
        inp.addEventListener('change', () => {
          if (inp.value) assignSeat(item.id, inp.value);
          else releaseSeat(item.id);
          renderItemInspector();
        });
      });
    }
    syncRailNav();
  }
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Focus / follow controls in the Agent tab.

  const followToggle = document.getElementById('follow-toggle');

  function syncFollowToggle() {
    if (followToggle) followToggle.checked = !!OL.camera.follow;
  }

  let _crewOptsSrc = null, _crewOptsSorted = null;
  let _crewSelAgent = null, _crewSelCur = null, _crewSelRole = null;
  function crewSortedKnown() {
    const known = crewKnownNames();
    if (known !== _crewOptsSrc) {
      _crewOptsSrc = known;
      _crewOptsSorted = known.slice().sort((x, y) => x.localeCompare(y));
    }
    return _crewOptsSorted;
  }
  function refreshMenu() {
    const empty = document.getElementById('agent-empty');
    const details = document.getElementById('menu-details');
    if (!selectedAgent) {
      if (empty) empty.style.display = '';
      if (details) details.style.display = 'none';
      return;
    }
    if (empty) empty.style.display = 'none';
    if (details) details.style.display = '';
    const a = selectedAgent;
    el('menu-name').textContent = a.def.name;
    el('menu-role').textContent = a.def.role;
    el('menu-status').textContent = a.state;   // exact state; topbar uses stateBucket()
    const zone = a.interactTarget ? a.interactTarget.label : (a.state === 'walking' ? 'walking' : 'idle');
    el('menu-loc').textContent = 'cell (' + a.cx + ',' + a.cz + ') · ' + zone;
    // Seat row: the chair the agent holds (if any) + a release button.
    const seatItem = seatItemForAgent(a);
    const seatEl = el('menu-seat');
    const releaseBtn = document.getElementById('release-seat-btn');
    if (seatItem) {
      const t = FURNITURE_TYPES[seatItem.type];
      const label = (t && t.label) || seatItem.type;
      if (seatEl) seatEl.textContent = label + ' (#' + seatItem.id + ')';
      if (releaseBtn) {
        releaseBtn.style.display = '';
        releaseBtn.dataset.itemId = seatItem.id;
      }
    } else {
      if (seatEl) seatEl.textContent = '—';
      if (releaseBtn) { releaseBtn.style.display = 'none'; releaseBtn.dataset.itemId = ''; }
    }
    // Crew model dropdown (crew-selection card): catalog-driven options —
    // every model in assets/crew/catalog.json (scan-generated, so future cast
    // additions appear automatically) plus a "Default (role)" entry that
    // clears the user assignment and falls back to CREW_CAST[roleKey].
    const crewSel = document.getElementById('menu-crew');
    if (crewSel) {
      const cur = crewAssignmentFor(a);
      const known = crewKnownNames();
      const sorted = crewSortedKnown();
      const roleDef = CREW_CAST[roleKey(a.def)];
      if (_crewSelAgent !== a || _crewSelCur !== cur || _crewOptsSorted !== sorted || _crewSelRole !== roleDef) {
        _crewSelAgent = a; _crewSelCur = cur; _crewSelRole = roleDef;
        crewSel.replaceChildren();
        const defOpt = document.createElement('option');
        defOpt.value = '';
        defOpt.textContent = 'Default (role' + (roleDef ? ': ' + roleDef : '') + ')';
        crewSel.appendChild(defOpt);
        for (let i = 0; i < sorted.length; i++) {
          const o = document.createElement('option');
          o.value = sorted[i];
          o.textContent = sorted[i];
          crewSel.appendChild(o);
        }
        crewSel.onchange = () => {
          const key = agentKeyFor(a);
          if (!key) return;
          const v = crewSel.value;
          if (v) getCrewUserAssignments()[key] = v;
          else delete getCrewUserAssignments()[key];
          queueCrewSave();         // debounced persistence write (coalesces rapid changes)
          applyAgentCrew(a);          // live swap — the agent's crew changes now
          refreshMenu();
        };
      }
      crewSel.value = cur && known.indexOf(cur) >= 0 ? cur : '';
    }
    el('menu-ctx').textContent = a.ctx + '%';
    el('menu-ctx-bar').style.width = a.ctx + '%';
    el('menu-tasks').textContent = String(a.tasksToday);
    el('menu-task').textContent = a.carrying ? 'carrying: ' + a.carrying + (a.task !== '—' ? ' · ' + a.task : '') : (a.task !== '—' ? a.task : '— (no active task)');
    el('menu-msgs').textContent = a.bubbleTimer > 0 && a.bubbleKind === 'chat' ? '“' + a.bubbleText + '”' : '(no live messages yet)';
    const btn = document.getElementById('handoff-btn');
    const carrying = a.carrying && !(getHandoffAnim() && getHandoffAnim().fromAgent === a);
    const isSysop = a.def.name === getSysopName();
    const inFlight = getHandoffAnim() && (getHandoffAnim().fromAgent === a || getHandoffAnim().toAgent === a);
    btn.disabled = !carrying || isSysop || !!inFlight;
    btn.textContent = inFlight ? 'Handing off…' : (isSysop ? 'Sysop — receiving hand-offs' : 'Hand off to Sysop');
    syncFollowToggle();
  }

  // ---------- Talk / instructions ----------
  function sendTalkInstruction() {
    const a = selectedAgent;
    if (!a) return;
    const input = el('talk-input');
    const text = (input.value || '').trim();
    if (!text) return;
    // Route the instruction through the source adapter (emits thinking.delta +
    // message.delta, which the scene renders as a bubble + log entry). The
    // walk below is game behaviour and stays local.
    if (window.source && window.source.talk) window.source.talk(a.def.name, text);
    a.interactTarget = null;
    // walk toward a random free target cell
    let target = null;
    for (let i = 0; i < 12; i++) {
      const cx = 1 + Math.floor(Math.random() * (GRID_W - 2));
      const cz = 1 + Math.floor(Math.random() * (GRID_H - 2));
      if (!isBlocked(cx, cz) && !(cx === a.cx && cz === a.cz)) { target = { cx, cz }; break; }
    }
    let walked = false;
    if (target) {
      const path = pathFor(a, target);
      if (path && path.length >= 2) {
        a.path = path; a.pathIndex = 1;
        a.state = 'walking';
        walked = true;
      }
    }
    if (!walked) { a.state = 'thinking'; a.stateTimer = 1.6; }
    input.value = '';
    refreshMenu();
  }

  // ---------- Clock ----------
  let _clockSec = -1;
  function updateClock() {
    const d = new Date();
    const sec = d.getSeconds();
    if (sec === _clockSec) return;
    _clockSec = sec;
    el('clock').textContent = d.toLocaleTimeString();
  }

  // ---------- Kanban board (live — 8 Hermes columns) ----------

  const KANBAN_COLS = ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done'];
  const COL_LABEL = {
    triage: 'Triage', todo: 'To Do', scheduled: 'Scheduled', ready: 'Ready',
    running: 'Running', blocked: 'Blocked', review: 'Review', done: 'Done'
  };
  const STATUS_ACCENT = {
    triage: 'rgb(139,139,148)', todo: 'rgb(107,114,128)', scheduled: 'rgb(148,163,184)',
    ready: 'rgb(14,165,233)', running: 'rgb(34,197,94)', blocked: 'rgb(239,68,68)',
    review: 'rgb(245,158,11)', done: 'rgb(59,130,246)'
  };
  function colLabel(col) { return COL_LABEL[col] || (String(col || '').slice(0, 1).toUpperCase() + String(col || '').slice(1)); }
  function initialsOf(name) {
    return String(name || '?').split(/[\s_\-]+/).filter(Boolean).map(w => w[0]).join('').slice(0, 3).toUpperCase();
  }

  const kanbanEl = document.getElementById('kanban');
  function fmtElapsed(ms) {
    const m = Math.floor(ms / 60000);
    if (m < 1) return '<1m';
    const h = Math.floor(m / 60);
    if (h < 1) return m + 'm';
    return h + 'h ' + (m % 60) + 'm';
  }
  function renderKanban() {
    const detailEl = document.getElementById('kanban-detail');
    const colsEl = document.getElementById('kanban-cols');
    if (!colsEl) return;
    colsEl.replaceChildren();
    let total = 0;
    KANBAN_COLS.forEach(col => {
      const list = getKanbanTasks().filter(t => t.col === col);
      total += list.length;
      const colDiv = document.createElement('div');
      colDiv.className = 'col';
      colDiv.dataset.col = col;
      const accent = STATUS_ACCENT[col] || 'rgb(148,163,184)';
      const head = document.createElement('h3');
      head.style.borderLeft = '3px solid ' + accent;
      head.style.paddingLeft = '6px';
      const nameSpan = document.createElement('span'); nameSpan.className = 'col-name'; nameSpan.textContent = colLabel(col);
      const cnt = document.createElement('span'); cnt.className = 'col-count'; cnt.dataset.col = col; cnt.textContent = String(list.length);
      cnt.style.color = accent;
      head.appendChild(nameSpan); head.appendChild(document.createTextNode(' ')); head.appendChild(cnt);
      const body = document.createElement('div');
      body.className = 'col-body';
      body.dataset.col = col;
      if (!list.length) {
        const empty = document.createElement('div'); empty.className = 'col-empty'; empty.textContent = '—';
        body.appendChild(empty);
      }
      list.forEach(t => {
        const card = document.createElement('div');
        card.className = 'task-card sel-row' + (col === 'done' ? ' done' : '');
        card.tabIndex = 0;
        const startedBase = t.startedAt || ((t.real && t.real.created_at) ? Number(t.real.created_at) * 1000 : null);
        const elapsed = startedBase ? fmtElapsed(Date.now() - startedBase) : '—';
        const tDiv = document.createElement('div'); tDiv.className = 't'; tDiv.textContent = t.title;
        const meta = document.createElement('div'); meta.className = 'meta';
        const whoWrap = document.createElement('span'); whoWrap.className = 'who-wrap';
        const whoText = String(t.who || 'unassigned');
        const ini = document.createElement('span'); ini.className = 'ini'; ini.textContent = initialsOf(whoText);
        const who = document.createElement('span'); who.className = 'who'; who.textContent = whoText;
        whoWrap.appendChild(ini); whoWrap.appendChild(who);
        const el = document.createElement('span'); el.className = 'elapsed'; el.textContent = elapsed;
        meta.appendChild(whoWrap); meta.appendChild(el);
        card.appendChild(tDiv); card.appendChild(meta);
        // Click a card -> show the real Hermes ticket fields (id/assignee/
        // status/priority/dates/body), reusing the `real` block the adapter
        // attaches. Falls back to the office task shape when offline.
        const showDetail = () => { renderTaskDetail(t, detailEl); };
        card.addEventListener('click', showDetail);
        card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(); } });
        body.appendChild(card);
      });
      colDiv.appendChild(head); colDiv.appendChild(body);
      colsEl.appendChild(colDiv);
    });
    syncRailNav();
    const note = document.getElementById('kanban-note');
    if (note) note.textContent = total === 0
      ? 'No live tasks — the Hermes board is empty.'
      : 'Live Hermes board · ' + total + ' task' + (total === 1 ? '' : 's');
  }
  // Render a ticket's real Hermes fields into the kanban detail drawer.
  function renderTaskDetail(t, el) {
    if (!el) return;
    const r = (t && t.real) || {};
    const rows = [
      ['Task', t && t.id != null ? String(t.id) : '—'],
      ['Assignee', r.assignee || t.who || 'unassigned'],
      ['Status', r.status || (t && t.col) || '—'],
      ['Priority', r.priority != null ? String(r.priority) : '—'],
      ['Created', r.created_at ? new Date(r.created_at * 1000).toLocaleString() : '—'],
      ['Started', (t && t.startedAt) ? new Date(t.startedAt).toLocaleString() : '—'],
      ['Completed', r.completed_at ? new Date(r.completed_at * 1000).toLocaleString() : '—']
    ];
    el.classList.remove('hidden');
    el.replaceChildren();
    const h = document.createElement('h4'); h.textContent = (t && t.title) || 'Ticket';
    el.appendChild(h);
    rows.forEach(([k, v]) => {
      const row = document.createElement('div'); row.className = 'kdt';
      const kk = document.createElement('span'); kk.className = 'k'; kk.textContent = k;
      const vv = document.createElement('span'); vv.className = 'v'; vv.textContent = v || '—';
      row.appendChild(kk); row.appendChild(vv); el.appendChild(row);
    });
    if (r.body) {
      const b = document.createElement('div'); b.className = 'kdt';
      const bk = document.createElement('span'); bk.className = 'k'; bk.textContent = 'Body';
      const bv = document.createElement('span'); bv.className = 'v'; bv.textContent = r.body;
      b.appendChild(bk); b.appendChild(bv); el.appendChild(b);
    }
    const close = document.createElement('button'); close.className = 'kclose'; close.textContent = 'Close';
    close.addEventListener('click', () => el.classList.add('hidden'));
    el.appendChild(close);
  }
  function toggleKanban() {
    railOn('kanban') ? closeRail() : openRail('kanban');
  }
  function toggleMessages() {
    railOn('messages') ? closeRail() : openRail('messages');
  }

  // Create a new ticket from the office. Routes through the source adapter so a
  // connected hermes adapter POSTs to /api/plugins/kanban/tasks; offline, the
  // adapter keeps the local simulated board.
  const kanbanNewTitle = document.getElementById('kanban-new-title');

  // ---------- Plugin status indicator (topbar) ----------
  const statusEl = document.getElementById('plugin-status');
  const statusLabel = document.getElementById('plugin-status-label');
  // API reachability (bridge.status from the hermes adapter). Tracked so the
  // chip/label can say WHY agents are missing instead of silently showing an
  // empty office — the honest-empty-state requirement (t_b1dab1b7).
  let apiUnreachable = false;
  function apiOfflineToastText(reason) {
    if (reason === 'timeout') return 'HERMES API TIMEOUT — OFFICE OFFLINE';
    if (reason && String(reason).indexOf('http:') === 0) return 'HERMES API ' + String(reason).slice(5).toUpperCase() + ' — OFFICE OFFLINE';
    return 'HERMES API UNREACHABLE — OFFICE OFFLINE';
  }
  function handleApiStatus(d) {
    const online = !!(d && d.online);
    const was = apiUnreachable;
    apiUnreachable = !online;
    // refresh the chip with the CURRENT mode (mode may still be 'real' with a
    // cached roster while the API is down — the chip must then say Offline).
    renderPluginStatus((window.source && window.source.getMode) ? window.source.getMode() : 'simulated');
    if (!online && !was) {
      toast(apiOfflineToastText(d && d.reason));
      const note = document.getElementById('kanban-note');
      if (note) note.textContent = 'Hermes API unreachable — offline office (no agents).';
    } else if (online && was) {
      toast('HERMES API RECONNECTED');
    }
  }
  function renderPluginStatus(mode) {
    if (!statusEl) return;
    const hermes = !!(window.source && window.source.adapter === 'hermes');
    // 'real' only while the API is actually reachable; a cached roster behind a
    // dead API is still an offline office.
    const real = mode === 'real' && !apiUnreachable;
    const offline = !real && apiUnreachable && hermes;
    statusEl.classList.toggle('real', real);
    statusEl.classList.toggle('simulated', !real && !offline);
    if (statusLabel) statusLabel.textContent = real ? 'Plugin: Connected' : (offline ? 'Plugin: Offline' : 'Plugin: Simulated');
    statusEl.title = real ? 'Plugin status: connected to Hermes'
      : offline ? 'Plugin status: Hermes API unreachable — offline office'
      : 'Plugin status: simulation mode';
    // In live mode renderKanban owns the note (task count / empty). Offline we
    // say so explicitly rather than pretending.
    if (!real) {
      const note = document.getElementById('kanban-note');
      if (note) note.textContent = offline
        ? 'Hermes API unreachable — offline office (no agents).'
        : 'Simulated board — Hermes kanban not reachable.';
    }
  }

  // ---------- Honest status line ----------
  // "N profiles · M working · K idle · connected|offline". Working = agents
  // actively on a task (interacting/thinking at a desk); idle = settled/resting;
  // agents in transit between spots (walking) are neither and fill out N.
  // The bridge word comes from source.js and "simulated" is printed ONLY when
  // the bridge is offline (never when connected).
  let _ssSub = null, _ssN = -1, _ssW = -1, _ssI = -1, _ssU = -1, _ssR = -1, _ssSelf = null;
  function renderStatusSub() {
    const sub = document.getElementById('status-sub');
    if (!sub) return;
    const N = agents.length;
    let working = 0, idle = 0;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      if (stateBucket(a.state, a) === 'working') working++;
      else idle++;
    }
    const mode = (window.source && window.source.getMode) ? window.source.getMode() : 'simulated';
    // API-aware honesty: a cached roster behind a dead API is still offline,
    // and the suffix says WHY (timeout/unreachable/connecting/no profiles).
    const api = (window.source && window.source.getApiStatus) ? window.source.getApiStatus() : null;
    const hermes = !!(window.source && window.source.adapter === 'hermes');
    const unreachable = hermes && api && api.reachable === false;
    const connecting = hermes && (!api || api.reachable == null);
    const connected = mode === 'real' && !unreachable;
    let s = N + ' profiles · ' + working + ' working · ' + idle + ' idle · ' + (connected ? 'connected' : 'offline');
    if (!connected) {
      if (unreachable) s += ' · API unreachable';
      else if (connecting) s += ' · connecting…';
      else if (hermes) s += ' · no profiles';
      else s += ' · simulated';
    }
    if (s !== _ssSub) { _ssSub = s; sub.textContent = s; }
    // Top-bar pixel status chips
    const cN = document.getElementById('chip-count');
    const cW = document.getElementById('chip-working');
    const cI = document.getElementById('chip-idle');
    const cU = document.getElementById('chip-undo');
    const cS = document.getElementById('chip-self');
    if (N !== _ssN) { _ssN = N; if (cN) cN.textContent = String(N); }
    if (working !== _ssW) { _ssW = working; if (cW) cW.textContent = String(working); }
    if (idle !== _ssI) { _ssI = idle; if (cI) cI.textContent = String(idle); }
    if (undoStack.length !== _ssU || redoStack.length !== _ssR) {
      _ssU = undoStack.length; _ssR = redoStack.length;
      if (cU) cU.textContent = '\u21b6 ' + _ssU + ' \u21b7 ' + _ssR;
    }
    const self = (window.source && window.source.selfName) ? 'P1 ' + window.source.selfName() : 'P1';
    if (self !== _ssSelf) { _ssSelf = self; if (cS) cS.textContent = self; }
  }


  function handleRailNavKey(e) {
    if (!railOpen || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Enter')) return false;
    const rows = railNavRows();
    if (!rows.length) return false;
    e.preventDefault();
    if (e.key === 'ArrowDown') railNavIndex = (railNavIndex + 1) % rows.length;
    else if (e.key === 'ArrowUp') railNavIndex = (railNavIndex - 1 + rows.length) % rows.length;
    else if (e.key === 'Enter' && railNavIndex >= 0) { rows[railNavIndex].click(); sfx('select'); return true; }
    if (railNavIndex < 0) railNavIndex = 0;
    syncRailNav();
    sfx('hover');
    return true;
  }

  function getSelectedAgent() { return selectedAgent; }
  function setSelectedAgent(a) { selectedAgent = a; }
  function getRailOpen() { return railOpen; }
  function getRailTab() { return railTab; }
  function getRailNavIndex() { return railNavIndex; }
  function getObjectsView() { return objectsView; }
  function getObjectsDraftRaw() { return objectsDraft; }

  function boot() {

    const tabs = document.getElementById('cat-tabs');
    const list = document.getElementById('model-list');
    const search = document.getElementById('cat-search');
    if (tabs) renderCatalogTabs();
    if (list) renderModelList();
    if (search) search.addEventListener('input', () => {
      catalogSearch = search.value;
      renderModelList();
    });

    const btn = document.getElementById('objects-btn');
    if (btn) btn.addEventListener('click', () => { sfx('select'); setObjectsView(!objectsView); });

    shortcutsEl.addEventListener('click', hideShortcuts);

    railTabs.forEach(b => b.addEventListener('click', () => { sfx('select'); openRail(b.dataset.tab); }));

    document.getElementById('menu-close').addEventListener('click', closeRail);
    document.getElementById('item-close').addEventListener('click', closeRail);
    document.getElementById('messages-close').addEventListener('click', closeRail);
    document.getElementById('kanban-close').addEventListener('click', closeRail);

    document.getElementById('focus-btn').addEventListener('click', () => {
      if (selectedAgent) focusAgent(selectedAgent, true);
    });

    followToggle.addEventListener('change', () => {
      if (selectedAgent) OL.camera.setFollow(followToggle.checked ? selectedAgent : null);
    });

    document.getElementById('handoff-btn').addEventListener('click', () => {
      if (selectedAgent) startHandoff(selectedAgent);
    });

    // Avatar designer entry point (t_e1e08d55): hidden when the designer
    // module did not load, otherwise opens the look editor for the selection.
    const designerBtn = document.getElementById('designer-btn');
    if (designerBtn) {
      if (!openDesigner) designerBtn.style.display = 'none';
      else designerBtn.addEventListener('click', () => {
        if (!selectedAgent) return;
        sfx('select');
        openDesigner(selectedAgent);
      });
    }
    document.getElementById('release-seat-btn').addEventListener('click', () => {
      const b = document.getElementById('release-seat-btn');
      const id = b && b.dataset.itemId;
      if (id !== undefined && id !== '') releaseSeat(Number(id));
    });

    document.getElementById('talk-send').addEventListener('click', sendTalkInstruction);
    document.getElementById('talk-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') sendTalkInstruction();
    });

    document.getElementById('kanban-btn').addEventListener('click', toggleKanban);
    document.getElementById('messages-btn').addEventListener('click', toggleMessages);
    setInterval(() => { if (railOn('kanban')) renderKanban(); }, 1000);

    document.getElementById('kanban-new-add').addEventListener('click', () => {
      const title = (kanbanNewTitle.value || '').trim();
      if (!title) return;
      if (window.source && window.source.createTask) {
        const t = window.source.createTask({ title: title, who: getSysopName() });
        if (t && !getKanbanTasks().some(x => String(x.id) === String(t.id))) {
          getKanbanTasks().push({ id: t.id, title: t.title, who: t.who, col: t.col, startedAt: t.startedAt, real: t.real });
        }
      } else {
        getKanbanTasks().push({ id: Date.now(), title: title, who: 'unassigned', col: 'todo', startedAt: null });
      }
      kanbanNewTitle.value = '';
      renderKanban();
      updateTaskPapers();
    });
    kanbanNewTitle.addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('kanban-new-add').click(); });

  }

  return {
    init: init, boot: boot,
    openMenu: openMenu, closeMenu: closeMenu, refreshMenu: refreshMenu,
    renderItemInspector: renderItemInspector, openItemInspector: openItemInspector,
    itemTypeLabel: itemTypeLabel, itemCategoryLabel: itemCategoryLabel,
    renderKanban: renderKanban, renderTaskDetail: renderTaskDetail,
    toggleKanban: toggleKanban, toggleMessages: toggleMessages,
    handleEscape: handleEscape, handleRailNavKey: handleRailNavKey,
    toggleShortcuts: toggleShortcuts, syncFollowToggle: syncFollowToggle,
    renderStatusSub: renderStatusSub, updateClock: updateClock,
    renderPluginStatus: renderPluginStatus, handleApiStatus: handleApiStatus,
    setObjectsView: setObjectsView, validateObjectConfig: validateObjectConfig,
    applyObjectsDraft: applyObjectsDraft, copyObjectsJson: copyObjectsJson,
    observedToolOptions: observedToolOptions, renderObjectsPanel: renderObjectsPanel,
    catalogCategories: catalogCategories, renderModelList: renderModelList,
    clickModel: clickModel, maybeCoach: maybeCoach, hideCoach: hideCoach,
    railNavRows: railNavRows, syncRailNav: syncRailNav, railOn: railOn,
    getSelectedAgent: getSelectedAgent, setSelectedAgent: setSelectedAgent,
    getRailOpen: getRailOpen, getRailTab: getRailTab,
    getRailNavIndex: getRailNavIndex, getObjectsView: getObjectsView,
    getObjectsDraftRaw: getObjectsDraftRaw,
    KANBAN_COLS: KANBAN_COLS, COL_LABEL: COL_LABEL, STATUS_ACCENT: STATUS_ACCENT,
    colLabel: colLabel, initialsOf: initialsOf, escHtml: escHtml,
    sendTalkInstruction: sendTalkInstruction, fmtElapsed: fmtElapsed,
    SEAT_ORDER: SEAT_ORDER,
  };
})();

