/*
 * Look schema v2 — composable avatar appearance data.
 *
 * A LOOK is a small serializable JSON document describing one agent's
 * appearance. It is the input to the AvatarBuilder seam
 * (avatar-builder.js); this module owns the vocabulary, validation,
 * canonical (re)serialization, and the predefined setup looks. Rendering
 * lives in avatar-look-builder.js — nothing here touches THREE.
 *
 * Document shape (all keys after `version` are optional except `base`):
 *
 *   {
 *     "version": 2,                    // schema version of THIS document
 *     "base": "Byte",                  // required — crew catalog model name
 *                                      //   (the base body mesh; today the
 *                                      //   monolithic GLB name, see crew.js)
 *     "hair": {
 *       "style": "default",            // default|crop|buzz|bun|ponytail|long
 *                                      //   'default' = the baked sculpt hair;
 *                                      //   the rest are part slots (placeholder
 *                                      //   art until real parts exist)
 *       "color": "#59c2a8"             // '#rgb' or '#rrggbb'; overrides the
 *                                      //   hair palette texel. null/absent =
 *                                      //   keep the baked color (no texture
 *                                      //   work at all)
 *     },
 *     "accessories": [                 // list of {slot, item}
 *       { "slot": "Head", "item": "cap" }
 *     ],                               //   slot ∈ Head|Torso|ArmL|ArmR|ThighL|
 *                                      //   ThighR|Body (the GLB rig nodes);
 *                                      //   item ∈ the part registry in
 *                                      //   avatar-look-builder.js. Unknown
 *                                      //   items warn-once and are skipped.
 *     "build": {
 *       "variant": "standard",         // standard|broad|slim (preset bulk)
 *       "height": 1,                   // multiplier [0.85, 1.15], default 1
 *       "bulk": 1                      // multiplier [0.85, 1.15], default 1
 *     }                               // effective = preset × multipliers
 *   }
 *
 * Versioning / forward compatibility:
 *   - `version` is REQUIRED and must equal 2 for this build. Documents of
 *     any other version are rejected by normalize() (warn-once) and the
 *     caller fail-softs to a predefined setup — a look document is never
 *     half-applied.
 *   - Unknown EXTRA keys are ignored (not copied) so older builds tolerate
 *     documents from newer ones as long as the known fields still validate.
 *   - Unknown VALUES (hair style, build variant) fall back to the default
 *     with a warn-once; unknown accessories are skipped individually.
 *   - New enum members may be added in future versions; consumers must
 *     treat every vocabulary here as open-ended.
 *
 * Serialization is canonical: normalize() emits every key in a fixed order
 * (color null when unset), so serialize(parse(serialize(doc))) ===
 * serialize(doc) byte-for-byte, and normalize is idempotent.
 *
 * Predefined setups: one per cast member (5), keyed by role, covering the
 * current crew 1:1 with their baked appearance (hair colors are the exact
 * baked palette texels, extracted from the GLB textures). setupDoc(role,
 * index) is the deterministic first-start mapping — stable, never random:
 * known role -> its setup; unknown role -> SETUP_NAMES[index % 5].
 */
(function (global) {
  'use strict';

  var VERSION = 2;

  // Vocabularies (open-ended: unknown values warn-once and fall back).
  var HAIR_STYLES = ['default', 'crop', 'buzz', 'bun', 'ponytail', 'long'];
  var SOCKETS = ['Head', 'Torso', 'ArmL', 'ArmR', 'ThighL', 'ThighR', 'Body'];
  var BUILDS = ['standard', 'broad', 'slim'];
  var BUILD_PRESETS = {
    standard: { height: 1, bulk: 1 },
    broad:    { height: 1, bulk: 1.12 },
    slim:     { height: 1, bulk: 0.9 },
  };
  var MIN_SCALE = 0.85, MAX_SCALE = 1.15;

  // Predefined setup looks — cover the current cast exactly. `hair.color`
  // equals each base's baked palette texel (foundry semantic index 1), so
  // rendering a setup is a no-op against today's monolithic art; changing
  // the color visibly recolors hair through the palette texture.
  var SETUPS = {
    'office-default': { version: VERSION, base: 'Atlas',
      hair: { style: 'default', color: '#7a3b2e' },
      accessories: [],
      build: { variant: 'standard', height: 1, bulk: 1 } },
    'coder': { version: VERSION, base: 'Byte',
      hair: { style: 'default', color: '#59c2a8' },
      accessories: [],
      build: { variant: 'standard', height: 1, bulk: 1 } },
    'researcher': { version: VERSION, base: 'Nova',
      hair: { style: 'default', color: '#17181c' },
      accessories: [],
      build: { variant: 'standard', height: 1, bulk: 1 } },
    'sysop': { version: VERSION, base: 'Sentry',
      hair: { style: 'default', color: '#211d1a' },
      accessories: [],
      build: { variant: 'standard', height: 1, bulk: 1 } },
    'writer': { version: VERSION, base: 'Quill',
      hair: { style: 'default', color: '#b3542e' },
      accessories: [],
      build: { variant: 'standard', height: 1, bulk: 1 } },
  };
  var SETUP_NAMES = ['office-default', 'coder', 'researcher', 'sysop', 'writer'];

  // Role -> setup name. Mirrors CREW_CAST in app.js (roleKey vocabulary).
  var SETUP_ROLES = {
    default: 'office-default',
    coder: 'coder',
    researcher: 'researcher',
    sysop: 'sysop',
    writer: 'writer',
  };

  var warned = {};
  function warnOnce(key, msg) {
    if (!warned[key]) { warned[key] = true; console.warn(msg); }
  }

  function round3(n) { return Math.round(n * 1000) / 1000; }

  function normColor(v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (/^#?[0-9a-f]{6}$/.test(s)) return s.charAt(0) === '#' ? s : '#' + s;
    if (/^#?[0-9a-f]{3}$/.test(s)) {
      s = s.charAt(0) === '#' ? s.slice(1) : s;
      return '#' + s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    }
    return null;
  }

  function clampScale(n) {
    return round3(Math.min(MAX_SCALE, Math.max(MIN_SCALE, n)));
  }

  /*
   * normalize(doc) -> canonical look document, or null when the document
   * is unusable (null / non-object / wrong version / missing base).
   * Unusable-in-part fields degrade individually (warn-once):
   *   hair.style unknown      -> 'default'
   *   hair.color malformed    -> null (keep baked)
   *   accessory slot unknown  -> item skipped
   *   accessory item missing  -> skipped
   *   build.variant unknown   -> 'standard'
   *   build.height/bulk bad   -> 1
   * Output always carries every key in fixed order (canonical form).
   */
  function normalize(doc) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
    if (doc.version !== VERSION) {
      warnOnce('version',
        '[look-schema] look document version ' + JSON.stringify(doc.version) +
        ' != ' + VERSION + ' — look ignored (falling back to a predefined setup)');
      return null;
    }
    if (typeof doc.base !== 'string' || !doc.base) {
      warnOnce('base', '[look-schema] look document missing a base model name');
      return null;
    }
    var out = { version: VERSION, base: doc.base, hair: null, accessories: [], build: null };

    // hair
    var hair = { style: 'default', color: null };
    var h = doc.hair;
    if (h && typeof h === 'object' && !Array.isArray(h)) {
      if (h.style != null) {
        if (HAIR_STYLES.indexOf(h.style) >= 0) hair.style = h.style;
        else warnOnce('hair-style',
          '[look-schema] unknown hair style "' + h.style + '" — using "default"');
      }
      if (h.color != null) {
        var c = normColor(h.color);
        if (c) hair.color = c;
        else warnOnce('hair-color',
          '[look-schema] malformed hair color ' + JSON.stringify(h.color) +
          ' — keeping the baked color');
      }
    }
    out.hair = hair;

    // accessories
    if (Array.isArray(doc.accessories)) {
      for (var i = 0; i < doc.accessories.length; i++) {
        var it = doc.accessories[i];
        if (!it || typeof it !== 'object' || Array.isArray(it)) {
          warnOnce('acc-shape', '[look-schema] malformed accessory entry — skipped');
          continue;
        }
        if (SOCKETS.indexOf(it.slot) < 0) {
          warnOnce('acc-slot',
            '[look-schema] unknown accessory slot "' + it.slot + '" — item skipped');
          continue;
        }
        if (typeof it.item !== 'string' || !it.item) {
          warnOnce('acc-item', '[look-schema] accessory without an item name — skipped');
          continue;
        }
        out.accessories.push({ slot: it.slot, item: it.item });
      }
    }

    // build
    var build = { variant: 'standard', height: 1, bulk: 1 };
    var b = doc.build;
    if (b && typeof b === 'object' && !Array.isArray(b)) {
      if (b.variant != null) {
        if (BUILDS.indexOf(b.variant) >= 0) build.variant = b.variant;
        else warnOnce('build-variant',
          '[look-schema] unknown build variant "' + b.variant + '" — using "standard"');
      }
      if (b.height != null) {
        var hv = Number(b.height);
        if (isFinite(hv)) build.height = clampScale(hv);
        else warnOnce('build-height',
          '[look-schema] build.height must be a number — using 1');
      }
      if (b.bulk != null) {
        var bv = Number(b.bulk);
        if (isFinite(bv)) build.bulk = clampScale(bv);
        else warnOnce('build-bulk',
          '[look-schema] build.bulk must be a number — using 1');
      }
    }
    out.build = build;
    return out;
  }

  /* Canonical serialization: fixed key order, every key present.
   * Returns null for unusable documents (same rule as normalize). */
  function serialize(doc) {
    var L = normalize(doc);
    return L ? JSON.stringify(L) : null;
  }

  /* Parse + validate a stored/transported look string. */
  function parse(text) {
    var doc = null;
    try { doc = JSON.parse(text); } catch (e) { doc = null; }
    return normalize(doc);
  }

  /* Deep copy of a look document (normalize output or raw). */
  function cloneDoc(doc) {
    var L = normalize(doc);
    if (!L) return null;
    return {
      version: L.version,
      base: L.base,
      hair: { style: L.hair.style, color: L.hair.color },
      accessories: L.accessories.map(function (a) { return { slot: a.slot, item: a.item }; }),
      build: { variant: L.build.variant, height: L.build.height, bulk: L.build.bulk },
    };
  }

  /* Deterministic predefined-look mapping (first-start migration + role
   * fallback). Known role -> its setup; otherwise cycle by roster index.
   * Same (role, index) always yields the same document — never random. */
  function setupDoc(role, index) {
    var name = SETUP_ROLES[role];
    if (!name) {
      var n = SETUP_NAMES.length;
      var i = ((index | 0) % n + n) % n;
      name = SETUP_NAMES[i];
    }
    return cloneDoc(SETUPS[name]);
  }

  function setupByName(name) {
    return SETUPS[name] ? cloneDoc(SETUPS[name]) : null;
  }

  global.LookSchema = {
    VERSION: VERSION,
    HAIR_STYLES: HAIR_STYLES,
    SOCKETS: SOCKETS,
    BUILDS: BUILDS,
    BUILD_PRESETS: BUILD_PRESETS,
    MIN_SCALE: MIN_SCALE,
    MAX_SCALE: MAX_SCALE,
    SETUPS: SETUPS,
    SETUP_NAMES: SETUP_NAMES,
    SETUP_ROLES: SETUP_ROLES,
    normalize: normalize,
    serialize: serialize,
    parse: parse,
    cloneDoc: cloneDoc,
    setupDoc: setupDoc,
    setupByName: setupByName,
  };
})(typeof window !== 'undefined' ? window : globalThis);