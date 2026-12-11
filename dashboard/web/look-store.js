/* Hermes Office — look overlay store (t_4e60a3e0).
 *
 * Persistence for look schema v2 documents: the per-agent map
 * { agentKey -> look document } stored under localStorage['hermes-office-look-v1']
 * as { version: 2, assignments: {...} }. The schema itself is pure and
 * DOM-free (look-schema.js); this module owns only the storage layer so
 * app.js stays a slim composition root.
 *
 * Fail-soft rules (same philosophy as the crew/seats overlays):
 *   - storage unavailable (private mode, quota) -> everything is a no-op;
 *   - no overlay yet -> normal first run; the first-start migration writes
 *     it on first resolution (see app.js lookForAgent);
 *   - overlay malformed or version-drifted -> `untouchable`: every stored
 *     document is ignored (agents render their predefined setups in memory)
 *     and NOTHING is ever written back — a newer build's data must not be
 *     clobbered by an older one;
 *   - individual documents failing LookSchema.normalize are dropped one by
 *     one (warn-once count), the rest survive.
 *
 * Writes are debounced (queueSave) and flushed on pagehide (flushSave) so
 * the boot-time migration burst is a single localStorage write.
 */
(function (global) {
  'use strict';

  var LS_KEY = 'hermes-office-look-v1';
  var DEBOUNCE_MS = 250;

  var assignments = {};          // agentKey -> normalized v2 look document
  var untouchable = false;      // overlay present but unreadable/drifted
  var saveTimer = null;

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(LS_KEY); } catch (e) { return; }  // storage unavailable — non-fatal
    if (!raw) return;           // no overlay yet — normal first run; migration writes it
    var doc = null;
    try { doc = JSON.parse(raw); } catch (e) { doc = null; }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) ||
        doc.version !== global.LookSchema.VERSION ||
        !doc.assignments || typeof doc.assignments !== 'object' || Array.isArray(doc.assignments)) {
      untouchable = true;
      console.warn('[look] overlay ' + LS_KEY + ' is malformed or version-drifted — rendering predefined setups in memory, overlay left untouched');
      return;
    }
    var clean = {};
    var bad = 0;
    for (var k in doc.assignments) {
      if (!Object.prototype.hasOwnProperty.call(doc.assignments, k)) continue;
      var L = global.LookSchema.normalize(doc.assignments[k]);
      if (L) clean[k] = L;
      else bad++;
    }
    assignments = clean;
    if (bad) console.warn('[look] ' + bad + ' stored look document(s) failed validation — those agents fall back to predefined setups');
  }

  function save() {
    if (untouchable) return;    // never clobber an overlay we cannot read
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ version: global.LookSchema.VERSION, assignments: assignments }));
    } catch (e) { /* storage unavailable — non-fatal */ }
  }

  function queueSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { saveTimer = null; save(); }, DEBOUNCE_MS);
  }

  function flushSave() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    save();
  }

  /*
   * setLook(key, doc, catalogNames) -> normalized doc | null
   *
   * The designer's confirm path (t_e1e08d55): validate `doc` through
   * LookSchema.normalize, refuse bases the resolved catalog does not know
   * (catalogNames null/empty = unresolved -> allowed), store and queue the
   * debounced write. Untouchable overlays and invalid documents are refused
   * (null) — the stored state is never half-written.
   */
  function setLook(key, doc, catalogNames) {
    var LS = global.LookSchema;
    if (!key || untouchable) return null;
    var L = LS.normalize(doc);
    if (!L) return null;
    if (catalogNames && catalogNames.length && catalogNames.indexOf(L.base) < 0) return null;
    assignments[key] = L;
    queueSave();
    return L;
  }

  /*
   * resolveLook(opts)
   *   -> { look, provenance }
   *
   * The look RESOLUTION layer (pure — no DOM): overlay document ->
   * predefined setup -> legacy base pick override, in that order.
   *
   * First-start migration lives here: an agent without a stored v2
   * document gets its deterministic predefined setup (LookSchema.setupDoc)
   * assigned; when `key` is set and the overlay is writable, the result is
   * stored in the assignments map and queued for debounced persistence —
   * the same mapping every later boot reproduces, never random. `key` may
   * be null (no stable agent key): the result then stays in memory only.
   *
   * `legacyPick` (a v1 crew assignment) overrides the document's `base`
   * when it names a catalog model; the stored document is never mutated —
   * the override lives only in the resolved copy. `catalogNames` (null =
   * catalog unresolved) also guards the document's own base: a stored doc
   * naming a model that left the catalog falls back to the role setup.
   */
  function resolveLook(opts) {
    var LS = global.LookSchema;
    var doc = opts.key ? assignments[opts.key] : null;
    var provenance = doc ? 'overlay' : 'setup';
    if (!doc) {
      doc = LS.setupDoc(opts.role, opts.index);
      if (opts.key && !untouchable) {
        assignments[opts.key] = doc;   // migration result — persisted via the debounce
        queueSave();
      }
    }
    if (opts.legacyPick && opts.legacyPick !== doc.base &&
        (!opts.catalogNames || opts.catalogNames.indexOf(opts.legacyPick) >= 0)) {
      doc = Object.assign({}, doc, { base: opts.legacyPick });
      provenance += ' + legacy base pick';
    }
    if (opts.catalogNames && opts.catalogNames.indexOf(doc.base) < 0) {
      doc = LS.setupDoc(opts.role, opts.index);
      provenance = 'setup (base not in catalog)';
    }
    return { look: doc, provenance: provenance };
  }

  global.LookStore = {
    LS_KEY: LS_KEY,
    load: load,
    save: save,
    queueSave: queueSave,
    flushSave: flushSave,
    resolveLook: resolveLook,
    setLook: setLook,
    getAssignments: function () { return assignments; },
    isUntouchable: function () { return untouchable; },
  };
})(typeof window !== 'undefined' ? window : globalThis);