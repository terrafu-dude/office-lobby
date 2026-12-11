/* AvatarBuilder — the seam behind agent appearance construction.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * Every place that gives an agent a look (the boot batch load, the live
 * dropdown swap in app.js) used to call the GLB loader (Crew.load) and the
 * model-swap primitive (OL.agents.applyCrewModel) directly. That made the
 * loading path an implementation detail callers could see. This module
 * introduces the AvatarBuilder seam (docs/REFACTOR-PLAN.md:126,
 * docs/avatar-modularity-spike.md §4): call sites build ONE thing from ONE
 * config object and never touch a loader, a URL, or a cache again.
 *
 * THE SEAM INTERFACE
 * ------------------
 *   AvatarBuilder.build(look) -> Promise<AvatarHandle>
 *     The single entry point. `look` is the appearance config (below).
 *     Resolves with a handle that owns everything a caller needs to install
 *     and lifetime-manage the look.
 *
 *   AvatarHandle = {
 *     kind,        // builder id that produced the handle ('monolithic-glb')
 *     look,        // the normalized config the handle was built from
 *     modelName,   // resolved predefined-look name (== look.base today)
 *     url,         // asset URL the look was loaded from (diagnostics only)
 *     model,       // parsed model payload: { scene, clips, height, size }
 *                  //   — consumed by OL.agents.applyCrewModel(), which stays
 *                  //     the internal install primitive (clone + 1.8 m scale
 *                  //     + mixer + agentRef flags), unchanged.
 *     retain(),    // take one reference for one installation
 *     release(),   // drop one reference; the loader disposes the model at 0
 *     dispose(),   // destroy: drop ALL references this handle still holds
 *                  //   (idempotent; equivalent to release() x retain count)
 *   }
 *
 *   AvatarBuilder.register(builder) / AvatarBuilder.use(id)
 *     Builder slot-in. A builder is { id, build(look) -> Promise<handle> }.
 *     register() adds one to the registry; the first registered builder (or
 *     one passed with `asDefault`) is what build() dispatches to. Call sites
 *     keep calling AvatarBuilder.build(look) — swapping the default builder
 *     never touches them.
 *
 * THE LOOK CONFIG (v1 — "which predefined look" only)
 * ---------------------------------------------------
 *   { base: 'Nova' }   // a predefined look = one crew catalog model name
 *
 * v1 can ONLY express which predefined look an agent wears. The reserved
 * fields below are validated-but-ignored today; a future part-based builder
 * reads them from the SAME document, so call sites and the persistence
 * schema gain new dimensions without changing shape again:
 *
 *   {
 *     base: 'Nova',                 // predefined look (required, v1)
 *     palette: { skin, hair, … },   // RESERVED: semantic-color overrides
 *     attachments: [ { id, file, socket } ],  // RESERVED: node-attach parts
 *     build: 'standard',            // RESERVED: discrete proportion variant
 *     kind: 'monolithic-glb',       // RESERVED: explicit builder selection
 *   }
 *
 * UPDATE (t_4e60a3e0): the look schema v2 document ({ version: 2, base,
 * hair: {style, color}, accessories: [{slot, item}], build: {variant,
 * height, bulk} }) is defined in look-schema.js and rendered by
 * ModularAvatarBuilder in avatar-look-builder.js — which is registered as
 * the DEFAULT builder, so build(look) dispatches to it. This module's v1
 * normalizeLook only runs on the explicit monolithic path
 * (AvatarBuilder.use('monolithic-glb')), where v2-only fields warn-once.
 *
 * HOW A MODULAR BUILDER WOULD IMPLEMENT THE SEAM
 * ----------------------------------------------
 * A part-based builder (the avatar-designer follow-up) registers itself with
 * AvatarBuilder.register({ id: 'modular', build }, { asDefault: true }) and:
 *   1. reads look.base, loads the base body through Crew.load (ref-counted,
 *      same cache — the monolithic GLBs stay the base bodies);
 *   2. loads each look.attachments[i].file as its own small Crew model
 *      (one material per file keeps the crew.js reader rule intact) and
 *      parents a clone at inst.getObjectByName(socket) on the base clone —
 *      named-joint clips then animate the parts for free;
 *   3. applies look.palette overrides (client-side 32x32 palette-PNG regen
 *      or a material tint) and look.build as a discrete variant swap;
 *   4. flags every attached mesh userData.agentRef = true (click-selection
 *      parity with applyCrewModel) and returns a handle of the same shape —
 *      its `model` may be the composed scene, its retain/release/dispose
 *      ref-count base + every part it loaded.
 * Because handles are the only thing call sites hold, swapping the default
 * builder changes every agent's appearance pipeline with zero call-site
 * edits. See docs/avatar-modularity-spike.md §4 for the full migration path.
 */
(function (global) {
  'use strict';

  // ---------- look config (v1) ----------
  // Reserved-for-the-future keys: present in the document but not expressible
  // by the monolithic builder. Warn once per key (fail-soft philosophy: never
  // a throw, never a broken agent — same contract as the crew config layers).
  // 'hair'/'accessories' joined the list with the look schema v2 work
  // (t_4e60a3e0): the modular builder consumes them, so a v2 document
  // switched back to this path stays diagnostic-friendly instead of silent.
  var RESERVED_LOOK_KEYS = ['palette', 'attachments', 'build', 'kind', 'hair', 'accessories'];
  var warnedReserved = {};

  // Normalize a look document: v1 accepts exactly { base: <non-empty string> }.
  // Returns the normalized { base } or null when the document is missing,
  // malformed, or names no look — callers fail soft (the agent keeps its
  // procedural fallback body, exactly as a failed load does today).
  function normalizeLook(look) {
    if (!look || typeof look !== 'object' || Array.isArray(look)) return null;
    if (typeof look.base !== 'string' || !look.base) return null;
    for (var i = 0; i < RESERVED_LOOK_KEYS.length; i++) {
      var k = RESERVED_LOOK_KEYS[i];
      if (look[k] != null && !warnedReserved[k]) {
        warnedReserved[k] = true;
        console.warn('[avatar] look.' + k + ' is reserved for a future part-based builder — ignored (v1 looks express only the predefined base)');
      }
    }
    return { base: look.base };
  }

  // ---------- handle factory ----------
  // The handle tracks the references IT holds so dispose() can destroy the
  // whole installation without the caller counting. retain/release delegate
  // to the Crew ref-counted cache with unchanged semantics (the model is
  // disposed + evicted when the last reference goes).
  function makeHandle(kind, look, url, model) {
    var refs = 0;
    return {
      kind: kind,
      look: look,
      modelName: look.base,
      url: url,
      model: model,
      retain: function () { refs++; return global.Crew.retain(model); },
      release: function () {
        if (refs <= 0) return false;
        refs--;
        return global.Crew.release(model);
      },
      dispose: function () {
        while (refs > 0) { refs--; global.Crew.release(model); }
      },
    };
  }

  // ---------- the first implementation: today's path, unchanged ----------
  // MonolithicGLBAvatarBuilder wraps the existing loading path byte-for-byte:
  // the same URL convention, the same Crew.load parse cache, the same
  // { scene, clips, height, size } payload. It adds no behavior — it only
  // owns the knowledge that used to live in app.js (the assets/crew/ URL).
  var CREW_DIR = 'assets/crew/';

  // The URL convention lives HERE now (moved out of app.js when this seam
  // was extracted, t_d3ca6e34). Every builder that loads a crew body goes
  // through urlFor() so the convention stays single-sourced — the modular
  // builder (avatar-look-builder.js) uses it for the look's base body.
  function urlFor(base) { return CREW_DIR + base + '.json'; }

  var MonolithicGLBAvatarBuilder = {
    id: 'monolithic-glb',
    build: function (look) {
      var L = normalizeLook(look);
      if (!L) return Promise.reject(new Error('AvatarBuilder: look must be { base: <crew model name> }'));
      if (!global.Crew) return Promise.reject(new Error('AvatarBuilder: Crew loader not available'));
      var url = urlFor(L.base);
      return global.Crew.load(url).then(function (model) {
        return makeHandle(MonolithicGLBAvatarBuilder.id, L, url, model);
      });
    },
  };

  // ---------- registry ----------
  var builders = {};
  var defaultBuilder = null;

  function register(builder, opts) {
    if (!builder || typeof builder.id !== 'string' || !builder.id ||
        typeof builder.build !== 'function') {
      throw new Error('AvatarBuilder.register: builder must be { id, build(look) }');
    }
    builders[builder.id] = builder;
    if (!defaultBuilder || (opts && opts.asDefault)) defaultBuilder = builder;
    return builder;
  }

  function use(id) {
    if (builders[id]) { defaultBuilder = builders[id]; return true; }
    return false;
  }

  // The ONE entry point every call site uses. Dispatches to the default
  // builder; a future modular builder slots in via register/use without any
  // call-site change (see the header block).
  function build(look) {
    var b = defaultBuilder || MonolithicGLBAvatarBuilder;
    return b.build(look);
  }

  register(MonolithicGLBAvatarBuilder);   // first registered = default

  global.AvatarBuilder = {
    build: build,
    register: register,
    use: use,
    urlFor: urlFor,
    normalizeLook: normalizeLook,
    // exposed for tests + diagnostics; NOT a call-site path
    _builders: builders,
    _monolithic: MonolithicGLBAvatarBuilder,
  };
})(window);