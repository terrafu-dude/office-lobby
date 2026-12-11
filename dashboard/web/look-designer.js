/* Hermes Office — look designer controller (t_e1e08d55).
 *
 * Pure editing logic for the avatar designer UI (avatar-designer.js is the
 * DOM layer). A designer session holds TWO look schema v2 documents:
 *   baseline — the agent's look as resolved when the designer opened
 *              (stored document, predefined setup, or legacy-pick override);
 *   draft    — the working copy every edit mutates.
 * Neither is persisted by this module: the UI layer asks candidate() for the
 * normalized draft and only hands it to the store on confirm.
 *
 * Validation rule (the ticket's contract): every mutation is checked against
 * the schema vocabulary here (hair styles, build presets, scale bounds,
 * accessory slots come from the part registry), and candidate() runs the
 * document through LookSchema.normalize — so an invalid combination can
 * never reach the persistence layer from this module.
 *
 * DOM-free: loadable in a Node vm harness next to look-schema.js.
 */
(function (global) {
  'use strict';

  function LS() { return global.LookSchema; }

  function round3(n) { return Math.round(n * 1000) / 1000; }

  /*
   * open(baselineLook, opts) -> session | null
   * opts.accessorySlots: { itemName -> socket } — the item vocabulary the
   * render layer actually supports (ModularAvatarBuilder._parts.accessories).
   * Items outside that map can never be toggled on, so the draft can only
   * hold accessories the builder knows.
   */
  function open(baselineLook, opts) {
    var schema = LS();
    if (!schema) return null;
    var base = schema.normalize(baselineLook);
    if (!base) return null;
    return {
      baseline: base,
      draft: schema.cloneDoc(base),
      accessorySlots: (opts && opts.accessorySlots) || {},
    };
  }

  function setHairStyle(session, style) {
    var schema = LS();
    if (!session || !schema || schema.HAIR_STYLES.indexOf(style) < 0) return false;
    session.draft.hair.style = style;
    return true;
  }

  /*
   * setHairColor(session, color)
   *   null/'' -> keep the character's baked palette color;
   *   string  -> accepted raw here; candidate() runs it through
   *              LookSchema.normalize (malformed colors become baked + warn),
   *              so the draft can never carry a color the renderer rejects.
   */
  function setHairColor(session, color) {
    if (!session) return false;
    session.draft.hair.color = (color == null || color === '') ? null : String(color);
    return true;
  }

  function hasAccessory(session, item) {
    if (!session) return false;
    for (var i = 0; i < session.draft.accessories.length; i++) {
      if (session.draft.accessories[i].item === item) return true;
    }
    return false;
  }

  /*
   * toggleAccessory(session, item) -> boolean
   * The socket is taken from the registry (never chosen by the caller), so
   * slot/item mismatches — which the builder would skip — cannot be created.
   */
  function toggleAccessory(session, item) {
    var schema = LS();
    if (!session || !schema || !item) return false;
    var slot = session.accessorySlots[item];
    if (!slot || schema.SOCKETS.indexOf(slot) < 0) return false;
    var idx = -1;
    for (var i = 0; i < session.draft.accessories.length; i++) {
      if (session.draft.accessories[i].item === item) { idx = i; break; }
    }
    if (idx >= 0) session.draft.accessories.splice(idx, 1);
    else session.draft.accessories.push({ slot: slot, item: item });
    return true;
  }

  function setBuildVariant(session, variant) {
    var schema = LS();
    if (!session || !schema || schema.BUILDS.indexOf(variant) < 0) return false;
    session.draft.build.variant = variant;
    return true;
  }

  /*
   * setScale(session, axis, value) — axis is 'height' | 'bulk'; out-of-range
   * and non-finite values are clamped/rejected with the schema bounds.
   */
  function setScale(session, axis, value) {
    var schema = LS();
    if (!session || !schema || (axis !== 'height' && axis !== 'bulk')) return false;
    var n = Number(value);
    if (!isFinite(n)) return false;
    session.draft.build[axis] = round3(Math.min(schema.MAX_SCALE, Math.max(schema.MIN_SCALE, n)));
    return true;
  }

  /* Replace the draft with the agent's deterministic predefined setup. */
  function resetToPredefined(session, role, index) {
    var schema = LS();
    if (!session || !schema) return false;
    var doc = schema.setupDoc(role, index);
    if (!doc) return false;
    session.draft = doc;
    return true;
  }

  /* The normalized draft — the only form the UI may preview or persist. */
  function candidate(session) {
    var schema = LS();
    if (!session || !schema) return null;
    return schema.normalize(session.draft);
  }

  /* True when the draft differs from the look the agent had on open. */
  function isDirty(session) {
    var schema = LS();
    if (!session || !schema) return false;
    return schema.serialize(session.draft) !== schema.serialize(session.baseline);
  }

  /*
   * validateForPersist(session, catalogNames) -> { ok, doc?, reason? }
   * The save gate: normalized draft + a base the (resolved) catalog knows.
   * catalogNames null/empty = catalog unresolved -> base check skipped.
   */
  function validateForPersist(session, catalogNames) {
    var doc = candidate(session);
    if (!doc) return { ok: false, reason: 'The draft is not a valid look document.' };
    if (catalogNames && catalogNames.length && catalogNames.indexOf(doc.base) < 0) {
      return { ok: false, reason: 'Base model "' + doc.base + '" is not in the crew catalog.' };
    }
    return { ok: true, doc: doc };
  }

  global.LookDesigner = {
    open: open,
    setHairStyle: setHairStyle,
    setHairColor: setHairColor,
    hasAccessory: hasAccessory,
    toggleAccessory: toggleAccessory,
    setBuildVariant: setBuildVariant,
    setScale: setScale,
    resetToPredefined: resetToPredefined,
    candidate: candidate,
    isDirty: isDirty,
    validateForPersist: validateForPersist,
  };
})(typeof window !== 'undefined' ? window : globalThis);