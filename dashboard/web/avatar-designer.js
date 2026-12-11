/* Hermes Office — avatar designer UI (t_e1e08d55).
 *
 * The look editor panel: hair style/color, accessories (checkboxes per part
 * registry) and build (preset + height/bulk sliders) for ONE agent, with a
 * live preview — every accepted edit is normalized (look-schema.js) and
 * rebuilt through the AvatarBuilder seam via the app.js previewAgentLook
 * bridge, so the focused agent wears the draft immediately.
 *
 * Save/cancel contract (the ticket):
 *   - edits mutate only the in-memory draft (LookDesigner session);
 *   - Save re-validates (LookDesigner.validateForPersist: schema normalize +
 *     catalog base check), persists through app.js commitAgentLook ->
 *     LookStore.setLook, and only then closes;
 *   - Cancel / Esc / the ✕ button discard the draft and restore the stored
 *     look (app.js restoreAgentLook);
 *   - Reset swaps the draft for the agent's deterministic predefined setup
 *     (LookSchema.setupDoc) — it still needs Save to persist.
 *
 * Pure editing logic lives in look-designer.js; this module is DOM + wiring.
 * Deps are injected by app.js (the composition root owns the scene bridges).
 */
(function (global) {
  'use strict';
  var OL = global.OL = global.OL || {};

  var PREVIEW_DEBOUNCE_MS = 90;

  var deps = null;          // injected by app.js init()
  var session = null;       // active LookDesigner session
  var agent = null;         // the agent being designed
  var el = {};              // cached DOM nodes
  var previewTimer = null;  // debounce timer for slider/color churn
  var pendingDoc = null;    // latest normalized draft awaiting preview
  var previewToken = 0;     // guards status updates against late results
  var lastHairColor = null; // remembers the last non-baked color choice

  function LD() { return global.LookDesigner; }
  function LS() { return global.LookSchema; }

  function init(d) {
    deps = d;
    cacheDom();
    wire();
  }

  function isOpen() { return !!session; }

  /* ------------------------------------------------------------------ DOM */

  function cacheDom() {
    el.panel = document.getElementById('designer');
    el.close = document.getElementById('designer-close');
    el.name = document.getElementById('designer-name');
    el.hairStyle = document.getElementById('designer-hair-style');
    el.hairBaked = document.getElementById('designer-hair-baked');
    el.hairColor = document.getElementById('designer-hair-color');
    el.accessories = document.getElementById('designer-accessories');
    el.buildVariant = document.getElementById('designer-build-variant');
    el.height = document.getElementById('designer-height');
    el.heightVal = document.getElementById('designer-height-val');
    el.bulk = document.getElementById('designer-bulk');
    el.bulkVal = document.getElementById('designer-bulk-val');
    el.status = document.getElementById('designer-status');
    el.reset = document.getElementById('designer-reset');
    el.cancel = document.getElementById('designer-cancel');
    el.save = document.getElementById('designer-save');
  }

  function wire() {
    if (el.close) el.close.addEventListener('click', cancel);
    if (el.cancel) el.cancel.addEventListener('click', cancel);
    if (el.save) el.save.addEventListener('click', save);
    if (el.reset) el.reset.addEventListener('click', reset);
    if (el.hairStyle) el.hairStyle.addEventListener('change', function () {
      if (LD().setHairStyle(session, el.hairStyle.value)) onEdit();
    });
    if (el.hairBaked) el.hairBaked.addEventListener('change', function () {
      if (el.hairBaked.checked) {
        LD().setHairColor(session, null);
        if (el.hairColor) el.hairColor.disabled = true;
      } else {
        var color = (el.hairColor && el.hairColor.value) || lastHairColor || '#7a3b2e';
        LD().setHairColor(session, color);
        if (el.hairColor) { el.hairColor.disabled = false; el.hairColor.value = color; }
      }
      onEdit();
    });
    if (el.hairColor) el.hairColor.addEventListener('input', function () {
      lastHairColor = el.hairColor.value;
      LD().setHairColor(session, el.hairColor.value);
      onEdit();
    });
    if (el.buildVariant) el.buildVariant.addEventListener('change', function () {
      if (LD().setBuildVariant(session, el.buildVariant.value)) onEdit();
    });
    if (el.height) el.height.addEventListener('input', function () {
      if (LD().setScale(session, 'height', el.height.value)) {
        renderScaleLabels();
        onEdit();
      }
    });
    if (el.bulk) el.bulk.addEventListener('input', function () {
      if (LD().setScale(session, 'bulk', el.bulk.value)) {
        renderScaleLabels();
        onEdit();
      }
    });
  }

  /* ------------------------------------------------------------- render */

  function hairStyleLabel(style) {
    if (style === 'default') return 'Baked (default)';
    return style.charAt(0).toUpperCase() + style.slice(1);
  }

  function renderHair() {
    var schema = LS();
    if (!schema || !el.hairStyle) return;
    if (el.hairStyle.options.length !== schema.HAIR_STYLES.length) {
      el.hairStyle.innerHTML = '';
      for (var i = 0; i < schema.HAIR_STYLES.length; i++) {
        var opt = document.createElement('option');
        opt.value = schema.HAIR_STYLES[i];
        opt.textContent = hairStyleLabel(schema.HAIR_STYLES[i]);
        el.hairStyle.appendChild(opt);
      }
    }
    el.hairStyle.value = session.draft.hair.style;
    var baked = session.draft.hair.color == null;
    if (el.hairBaked) el.hairBaked.checked = baked;
    if (el.hairColor) {
      el.hairColor.disabled = baked;
      if (!baked) { el.hairColor.value = session.draft.hair.color; lastHairColor = session.draft.hair.color; }
      else if (lastHairColor) el.hairColor.value = lastHairColor;
    }
  }

  /*
   * Accessories: one checkbox per registry item, grouped under its socket.
   * The registry (ModularAvatarBuilder._parts.accessories, injected as
   * accessorySlots) is the vocabulary — items the render layer does not know
   * are not offered, and the socket comes from the registry, so the draft can
   * only hold valid slot/item pairs.
   */
  function renderAccessories() {
    var schema = LS();
    if (!schema || !el.accessories) return;
    el.accessories.innerHTML = '';
    var slots = deps.accessorySlots ? deps.accessorySlots() : {};
    var items = [];
    for (var item in slots) {
      if (Object.prototype.hasOwnProperty.call(slots, item)) items.push({ item: item, slot: slots[item] });
    }
    if (!items.length) {
      var note = document.createElement('div');
      note.className = 'd-note';
      note.textContent = 'No accessory parts are registered — nothing to add.';
      el.accessories.appendChild(note);
      return;
    }
    // Group by socket, sockets in schema order (Head, Torso, ...).
    var ordered = schema.SOCKETS.filter(function (s) {
      return items.some(function (it) { return it.slot === s; });
    });
    ordered.forEach(function (socket) {
      var head = document.createElement('div');
      head.className = 'd-slot';
      head.textContent = socket;
      el.accessories.appendChild(head);
      items.filter(function (it) { return it.slot === socket; }).forEach(function (it) {
        var label = document.createElement('label');
        label.className = 'd-check';
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = LD().hasAccessory(session, it.item);
        cb.addEventListener('change', function () {
          LD().toggleAccessory(session, it.item);
          onEdit();
        });
        label.appendChild(cb);
        label.appendChild(document.createTextNode(' ' + it.item));
        el.accessories.appendChild(label);
      });
    });
  }

  function renderBuild() {
    var schema = LS();
    if (!schema || !el.buildVariant) return;
    if (el.buildVariant.options.length !== schema.BUILDS.length) {
      el.buildVariant.innerHTML = '';
      for (var i = 0; i < schema.BUILDS.length; i++) {
        var opt = document.createElement('option');
        opt.value = schema.BUILDS[i];
        opt.textContent = hairStyleLabel(schema.BUILDS[i]);
        el.buildVariant.appendChild(opt);
      }
    }
    el.buildVariant.value = session.draft.build.variant;
    if (el.height) {
      el.height.min = String(schema.MIN_SCALE);
      el.height.max = String(schema.MAX_SCALE);
      el.height.value = String(session.draft.build.height);
    }
    if (el.bulk) {
      el.bulk.min = String(schema.MIN_SCALE);
      el.bulk.max = String(schema.MAX_SCALE);
      el.bulk.value = String(session.draft.build.bulk);
    }
    renderScaleLabels();
  }

  function renderScaleLabels() {
    if (el.heightVal) el.heightVal.textContent = '×' + Number(session.draft.build.height).toFixed(2);
    if (el.bulkVal) el.bulkVal.textContent = '×' + Number(session.draft.build.bulk).toFixed(2);
  }

  function renderControls() {
    renderHair();
    renderAccessories();
    renderBuild();
  }

  function setStatus(text, isErr) {
    if (!el.status) return;
    el.status.textContent = text;
    el.status.classList.toggle('err', !!isErr);
  }

  function provenanceText(provenance) {
    if (provenance === 'overlay') return 'saved look';
    if (provenance === 'setup') return 'predefined setup';
    return provenance || 'unknown source';
  }

  /* ------------------------------------------------------------- preview */

  function onEdit() {
    if (!session) return;
    var cand = LD().candidate(session);
    if (!cand) {
      setStatus('That combination is not a valid look — fix the field and try again.', true);
      return;
    }
    pendingDoc = cand;
    setStatus('Previewing…', false);
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(function () { previewTimer = null; runPreview(); }, PREVIEW_DEBOUNCE_MS);
  }

  function runPreview(doc) {
    var target = doc || pendingDoc;
    if (!target || !agent || !deps.previewLook) return;
    var token = ++previewToken;
    Promise.resolve(deps.previewLook(agent, target)).then(function (ok) {
      if (token !== previewToken) return; // a newer edit superseded this result
      if (ok) setStatus('Live preview — nothing is stored until you press Save.', false);
      else setStatus('Preview failed — the agent keeps its previous look.', true);
    });
  }

  /* -------------------------------------------------------------- actions */

  function open(a) {
    if (!deps || !LD() || !LS()) return false;
    if (!a || (deps.isAlive && !deps.isAlive(a))) return false;
    if (session) {
      // Already designing someone else — discard that draft first.
      var prev = agent;
      closePanel();
      if (prev && deps.isAlive && deps.isAlive(prev)) deps.restoreLook(prev);
    }
    var resolved = deps.resolvedLook(a);
    session = LD().open(resolved.look, { accessorySlots: deps.accessorySlots ? deps.accessorySlots() : {} });
    if (!session) {
      if (deps.toast) deps.toast('Designer unavailable — look schema missing.');
      return false;
    }
    agent = a;
    if (el.name) el.name.textContent = deps.agentName ? deps.agentName(a) : '—';
    renderControls();
    if (el.panel) { el.panel.classList.add('open'); el.panel.setAttribute('aria-hidden', 'false'); }
    if (deps.focusAgent) deps.focusAgent(a, true);
    setStatus('Editing — source: ' + provenanceText(resolved.provenance) +
      '. Edits preview live; nothing is stored until Save.', false);
    return true;
  }

  function closePanel() {
    if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
    pendingDoc = null;
    previewToken++; // invalidate any in-flight preview status update
    session = null;
    agent = null;
    if (el.panel) { el.panel.classList.remove('open'); el.panel.setAttribute('aria-hidden', 'true'); }
  }

  /* Cancel (button / Esc / ✕): discard the draft, restore the stored look. */
  function cancel() {
    if (!session) return;
    var a = agent;
    closePanel();
    if (a && deps.isAlive && deps.isAlive(a)) deps.restoreLook(a);
  }

  /* Save: validate once more, persist, close. On refusal the panel stays
     open with the reason and the agent reverts to the stored look. */
  function save() {
    if (!session || !agent) return;
    if (deps.isAlive && !deps.isAlive(agent)) { closePanel(); return; }
    var v = LD().validateForPersist(session, deps.catalogNames ? deps.catalogNames() : null);
    if (!v.ok) { setStatus(v.reason, true); return; }
    var res = deps.commitLook ? deps.commitLook(agent, v.doc) : null;
    if (!res || !res.ok) {
      setStatus((res && res.reason) || 'Could not persist the look.', true);
      if (deps.isAlive && deps.isAlive(agent)) deps.restoreLook(agent);
      return;
    }
    var name = deps.agentName ? deps.agentName(agent) : '';
    closePanel();
    if (deps.toast) deps.toast('Appearance saved for ' + name + '.');
  }

  /* Reset: draft := the agent's deterministic predefined setup (not yet stored). */
  function reset() {
    if (!session || !agent) return;
    if (!LD().resetToPredefined(session, deps.roleFor(agent), deps.indexFor(agent))) {
      setStatus('No predefined setup exists for this agent.', true);
      return;
    }
    renderControls();
    var cand = LD().candidate(session);
    if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
    runPreview(cand);
    setStatus('Predefined setup loaded — press Save to keep it.', false);
  }

  OL.designer = {
    init: init,
    open: open,
    cancel: cancel,
    save: save,
    reset: reset,
    isOpen: isOpen,
  };
})(typeof window !== 'undefined' ? window : globalThis);