// Feature #2 prototype — tool→world-state rule engine (kanban t_e7855b0f).
//
// STATUS: PROTOTYPE. Ships behind `OfficeRules.enabled`, default **false**
// (§5.6). This branch is prep work only — not merged to a release path. When
// #1a (states-as-data) lands, the remaining work is a thin adapter: implement
// the three provider ops (get_state / can_transition / set_state, design spec
// §7), inject with OfficeRules.setProvider(), wire the rule-table load
// (OfficeRules.loadFromFile), flip the flag. Seam documented in README.md.
//
// Frozen contract (docs/design/future-features-2-rule-engine.md, commit
// 4da8ae6):
// - Rules are data: {id, tool, object, on, state, when?} — JSON schema v1.
// - evaluate(ctx) is PURE: it never calls set_state; the routing layer
//   (app.js) applies transition outcomes at the gate.
// - First full match in file order wins; no fallback chaining (§3.3, §6.1).
// - The engine never throws and never fails a tool call (§6.3): every failure
//   degrades to a noop outcome plus a deduplicated `[rules]` warning.
// - The state provider is duck-typed and injected. This module has NO
//   dependency on #1a's types, and never touches OfficeObjects — the caller
//   builds the evaluation context (§5.2) and applies outcomes (§5.4/§5.5).
(function () {
  'use strict';

  var RULE_FIELDS = { id: true, tool: true, object: true, on: true, state: true, when: true };
  var GUARD_FIELDS = { agent_states: true, instance_states: true };
  var VALID_ON = { start: true, end: true };

  var rules = [];          // valid rules, file order (significant — §3.1)
  var malformed = false;   // file-level structural rejection (§4.1)
  var provider = null;     // injected state provider (§7); null until set
  var warned = {};         // dedupe key → true (§6.3), bounded

  var api = {
    enabled: false,        // §5.6 — PROTOTYPE ships OFF. Set true to arm.
    lastOutcome: null      // debug/QA: outcome of the most recent evaluate()
  };

  function warnOnce(key, msg) {
    if (warned[key]) return;
    var n = 0;
    for (var k in warned) { n++; if (n >= 64) { warned = {}; break; } }
    warned[key] = true;
    console.warn('[rules] ' + msg);
  }

  function nonEmptyString(v) { return typeof v === 'string' && v.length > 0; }
  function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  // ---------- loader (§4) ----------

  // validateRule(raw) → null when the rule is well-formed, else a reason
  // string. Strict (§4.4): unknown fields reject the rule rather than being
  // ignored — a typo'd guard must fail safe (rule never fires), not fire
  // unguarded.
  function validateRule(raw) {
    if (!isPlainObject(raw)) return 'not an object';
    for (var f in raw) {
      if (!RULE_FIELDS[f]) return 'unknown field "' + f + '" (strict schema §4.4)';
    }
    if (!nonEmptyString(raw.id)) return 'id must be a non-empty string';
    if (!nonEmptyString(raw.tool)) return 'tool must be a non-empty string';
    if (!nonEmptyString(raw.object)) return 'object must be a non-empty string';
    if (!nonEmptyString(raw.state)) return 'state must be a non-empty string';
    if (raw.on !== undefined && !VALID_ON[raw.on]) {
      return 'on must be "start" or "end" (got ' + JSON.stringify(raw.on) + ')';
    }
    if (raw.when !== undefined) {
      if (!isPlainObject(raw.when)) return 'when must be an object';
      for (var g in raw.when) {
        if (!GUARD_FIELDS[g]) return 'unknown guard "' + g + '" (v1 allows agent_states, instance_states)';
        var v = raw.when[g];
        if (!Array.isArray(v) || v.length === 0) return 'guard "' + g + '" must be a non-empty array';
        for (var j = 0; j < v.length; j++) {
          if (!nonEmptyString(v[j])) return 'guard "' + g + '" must contain non-empty strings';
        }
      }
    }
    return null;
  }

  // parseTable(value) — pure validation of a parsed rule table. Returns
  // { status: 'loaded'|'empty'|'rejected', rules: [...], warnings: [...] }.
  // 'rejected' = file-level structural error, whole table dropped (§4.1);
  // per-rule problems skip that rule only (§4.2) and land in `warnings`.
  function parseTable(value) {
    var out = { status: 'empty', rules: [], warnings: [] };
    if (!isPlainObject(value)) {
      out.status = 'rejected';
      out.warnings.push({ code: 'structure', ruleId: null, message: 'rule table is not a JSON object — whole file rejected' });
      return out;
    }
    if (value.version !== 1) {
      out.status = 'rejected';
      out.warnings.push({ code: 'version', ruleId: null, message: 'unsupported version ' + JSON.stringify(value.version) + ' (need 1) — whole file rejected' });
      return out;
    }
    if (!Array.isArray(value.rules)) {
      out.status = 'rejected';
      out.warnings.push({ code: 'structure', ruleId: null, message: '"rules" is not an array — whole file rejected' });
      return out;
    }
    var seenIds = {};
    var tripleSigs = {};   // "tool|object|on" → [when-signatures] (dead-shadow check, §4.3)
    for (var i = 0; i < value.rules.length; i++) {
      var raw = value.rules[i];
      var rid = (isPlainObject(raw) && typeof raw.id === 'string' && raw.id) ? raw.id : null;
      var where = 'rules[' + i + ']' + (rid ? ' (id "' + rid + '")' : '');
      var err = validateRule(raw);
      if (err) {
        out.warnings.push({ code: 'rule', ruleId: rid, message: 'skipping ' + where + ': ' + err });
        continue;
      }
      if (seenIds[raw.id]) {
        out.warnings.push({ code: 'dup-id', ruleId: raw.id, message: 'skipping ' + where + ': duplicate id' });
        continue;
      }
      seenIds[raw.id] = true;
      var rule = {
        id: raw.id, tool: raw.tool, object: raw.object,
        on: (raw.on === undefined) ? 'start' : raw.on,   // §3.1 default
        state: raw.state,
        when: isPlainObject(raw.when) ? raw.when : null
      };
      // Dead shadowing (§4.3): identical (tool, object, on) triple AND guards
      // as an earlier rule can never match — warn, keep the table loaded.
      // Guarded ladders (different `when`) are legal and stay silent.
      var tkey = rule.tool + '|' + rule.object + '|' + rule.on;
      var wsig = rule.when ? JSON.stringify(rule.when) : '';
      if (!tripleSigs[tkey]) tripleSigs[tkey] = [];
      if (tripleSigs[tkey].indexOf(wsig) !== -1) {
        out.warnings.push({ code: 'dead-shadow', ruleId: rule.id, message: 'rule "' + rule.id + '" is dead code: identical (tool, object, on) triple and guards as an earlier rule — kept loaded, will never match' });
      } else {
        tripleSigs[tkey].push(wsig);
      }
      out.rules.push(rule);
    }
    out.status = out.rules.length ? 'loaded' : 'empty';
    return out;
  }

  // Soft cross-file warnings (§4.3) — never reject. `loadCtx` is optional:
  // { objectKeys: string[], statesOf: function(objectKey) → string[]|null }.
  // Absent keys/states usually mean the other config changes at runtime
  // (OfficeObjects.configure), so the rule is kept and simply never matches.
  function softWarnings(parsed, loadCtx) {
    if (!loadCtx) return;
    if (Array.isArray(loadCtx.objectKeys)) {
      for (var i = 0; i < parsed.rules.length; i++) {
        var r = parsed.rules[i];
        if (loadCtx.objectKeys.indexOf(r.object) === -1) {
          warnOnce('soft-object|' + r.id, 'rule "' + r.id + '": object "' + r.object + '" is not a configured object key — kept, will not match until the binding exists');
        }
      }
    }
    if (typeof loadCtx.statesOf === 'function') {
      for (var j = 0; j < parsed.rules.length; j++) {
        var rule = parsed.rules[j];
        var states = loadCtx.statesOf(rule.object);
        if (!Array.isArray(states)) continue;
        if (states.indexOf(rule.state) === -1) {
          warnOnce('soft-state|' + rule.id, 'rule "' + rule.id + '": state "' + rule.state + '" is not among the declared states of "' + rule.object + '" — kept (can_transition is the runtime authority)');
        }
        if (rule.when) {
          ['agent_states', 'instance_states'].forEach(function (gk) {
            var vals = rule.when[gk];
            if (!Array.isArray(vals)) return;
            for (var m = 0; m < vals.length; m++) {
              // agent_states names agent states, not object states — only
              // instance_states is checked against the object vocabulary.
              if (gk === 'instance_states' && states.indexOf(vals[m]) === -1) {
                warnOnce('soft-guard|' + rule.id + '|' + gk, 'rule "' + rule.id + '": guard value "' + vals[m] + '" is not among the declared states of "' + rule.object + '" — kept');
              }
            }
          });
        }
      }
    }
  }

  // configure(table, loadCtx) — load a parsed table object, or a JSON string.
  // Returns { status: 'loaded'|'empty'|'rejected'|'absent', ruleCount,
  // warnings }. Absent/unparsable input is silent (§4.1: missing = feature
  // not configured). Structural rejection empties the table (§4.1).
  function configure(table, loadCtx) {
    var value = table;
    if (typeof table === 'string') {
      try { value = JSON.parse(table); }
      catch (e) { value = null; }   // unparsable = not configured (§4.1), silent
    }
    rules = [];
    malformed = false;
    if (value === null || value === undefined) {
      return { status: 'absent', ruleCount: 0, rules: [], warnings: [] };
    }
    var parsed = parseTable(value);
    if (parsed.status === 'rejected') malformed = true;
    rules = parsed.rules;
    for (var i = 0; i < parsed.warnings.length; i++) {
      var w = parsed.warnings[i];
      warnOnce('load|' + w.code + '|' + (w.ruleId || '-') + '|' + i, w.message);
    }
    if (parsed.status !== 'rejected') softWarnings(parsed, loadCtx);
    return { status: parsed.status, ruleCount: parsed.rules.length, rules: parsed.rules.slice(), warnings: parsed.warnings };
  }

  // loadFromFile(url) — sync XHR, fail-soft like objects.js loadConfig().
  // Absent/unreadable/unparsable → { status: 'absent' }, no warning (§4.1).
  // NOTE: not wired into boot by the prototype — the table-load wiring lands
  // with the #1a adapter (see README.md).
  function loadFromFile(url) {
    var text = null;
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url, false);
      xhr.send(null);
      if (xhr.status === 200) text = xhr.responseText;
    } catch (e) { /* absent/unreadable = not configured (§4.1): silent */ }
    if (text === null) return { status: 'absent', ruleCount: 0, rules: [], warnings: [] };
    return configure(text);
  }

  // ---------- evaluation (§5) ----------

  // guardsPass — every guard in `when` must pass (AND, §3.2). An unmatched
  // guard value (including a null agentState/currentState) is a guard
  // failure, never an error.
  function guardsPass(r, ctx) {
    var w = r.when;
    if (!w) return true;
    if (w.agent_states && w.agent_states.indexOf(ctx.agentState) === -1) return false;
    if (w.instance_states && w.instance_states.indexOf(ctx.currentState) === -1) return false;
    return true;
  }

  // decide — a rule fully matched (key + guards). First match wins outright;
  // an unreachable transition does NOT fall through to the next rule (§6.1).
  function decide(r, ctx) {
    var cur = ctx.currentState;
    if (cur == null) {
      warnOnce('instance-gone|' + r.id, 'rule "' + r.id + '": instance ' + ctx.instanceId + ' is unregistered (no current state) — conflict, applying nothing');
      return { kind: 'conflict', ruleId: r.id, reason: 'instance-gone' };
    }
    if (r.state === cur) {
      // Deliberate hold (§5.3): transition out with state == current; the
      // caller skips set_state. can_transition(x, x) is not load-bearing (§7).
      return { kind: 'transition', ruleId: r.id, state: r.state };
    }
    if (!provider || typeof provider.can_transition !== 'function') {
      warnOnce('engine-error|no-provider|' + r.id, 'rule "' + r.id + '" matched but no state provider is set — degrading to noop (gate default behavior)');
      return { kind: 'noop', reason: 'engine-error' };
    }
    var can = false;
    try { can = provider.can_transition(ctx.objectKey, cur, r.state) === true; }
    catch (pe) {
      warnOnce('engine-error|provider|' + r.id, 'state provider can_transition threw for rule "' + r.id + '" — degrading to noop (gate default behavior)');
      return { kind: 'noop', reason: 'engine-error' };
    }
    if (!can) {
      warnOnce('unreachable|' + r.id, 'rule "' + r.id + '": ' + cur + ' → ' + r.state + ' is not a declared transition for "' + ctx.objectKey + '" — conflict, applying nothing');
      return { kind: 'conflict', ruleId: r.id, reason: 'unreachable' };
    }
    return { kind: 'transition', ruleId: r.id, state: r.state };
  }

  function evaluateInner(ctx) {
    if (!api.enabled) return { kind: 'noop', reason: 'flag-off' };   // §5.6: before any work
    if (malformed) return { kind: 'noop', reason: 'table-malformed' };
    if (!ctx || typeof ctx !== 'object') throw new Error('evaluate: ctx must be an object');
    if (ctx.phase !== 'start' && ctx.phase !== 'end') throw new Error('evaluate: ctx.phase must be "start" or "end"');
    if (rules.length === 0) return { kind: 'noop', reason: 'no-rule' };
    var keySeen = false;
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.tool !== ctx.tool || r.object !== ctx.objectKey || r.on !== ctx.phase) continue;
      keySeen = true;
      if (!guardsPass(r, ctx)) continue;   // guard ladder: keep scanning (§3.3)
      return decide(r, ctx);               // first full match wins — no chaining (§6.1)
    }
    if (!keySeen) return { kind: 'noop', reason: 'no-rule' };
    return { kind: 'noop', reason: 'guard-failed' };   // §6.3: silent/debug level
  }

  // evaluate(ctx) → { kind: 'transition'|'noop'|'conflict', ... } (§5.3).
  // Pure with respect to state: never calls set_state. Never throws — any
  // internal failure degrades to noop/engine-error (§6.3); the call-site
  // try/catch in app.js is belt-and-braces.
  function evaluate(ctx) {
    var out;
    try { out = evaluateInner(ctx); }
    catch (e) {
      warnOnce('engine-error|throw', 'engine error: ' + ((e && e.message) ? e.message : String(e)));
      out = { kind: 'noop', reason: 'engine-error' };
    }
    api.lastOutcome = out;
    return out;
  }

  // ---------- provider seam (§7) ----------

  // setProvider(p) — inject the state provider. Duck-typed: anything with a
  // can_transition function qualifies; get_state/set_state are the caller's
  // (OfficeObjects') ops today, the provider's after #1a. Returns the
  // accepted provider (null when refused).
  function setProvider(p) {
    provider = (p && typeof p.can_transition === 'function') ? p : null;
    return provider;
  }
  function getProvider() { return provider; }

  // ---------- TEST-ONLY fake provider ----------
  // In-memory provider for unit tests ONLY — never wire this into the app.
  // The real provider arrives with #1a (states-as-data) via setProvider().
  // opts: {
  //   instances:     { [id]: { objectKey, state } },
  //   vocabularies:  { [objectKey]: [stateName, ...] },
  //   edges:         { [objectKey]: { [fromState]: [toState, ...] } }
  // }
  function createMemoryProvider(opts) {
    opts = opts || {};
    var instances = {};
    var vocab = opts.vocabularies || {};
    var edges = opts.edges || {};
    if (opts.instances) {
      for (var id in opts.instances) {
        var rec = opts.instances[id];
        instances[id] = { objectKey: rec.objectKey, state: rec.state };
      }
    }
    return {
      _instances: instances,
      addInstance: function (id, objectKey, state) { instances[id] = { objectKey: objectKey, state: state }; },
      removeInstance: function (id) { delete instances[id]; },
      get_state: function (instanceId) {
        var rec = instances[instanceId];
        return rec ? rec.state : null;
      },
      can_transition: function (objectKey, fromState, toState) {
        var v = vocab[objectKey];
        if (Array.isArray(v) && v.indexOf(toState) === -1) return false;   // unknown target (§7)
        var byFrom = edges[objectKey];
        if (!byFrom) return false;
        var tos = byFrom[fromState];
        return Array.isArray(tos) && tos.indexOf(toState) !== -1;
      },
      set_state: function (instanceId, toState) {
        var rec = instances[instanceId];
        if (!rec) return false;
        var v = vocab[rec.objectKey];
        if (Array.isArray(v) && v.indexOf(toState) === -1) return false;
        rec.state = toState;
        return true;
      }
    };
  }

  // reset() — back to factory state (tests only).
  function reset() {
    api.enabled = false;
    api.lastOutcome = null;
    rules = [];
    malformed = false;
    provider = null;
    warned = {};
  }

  api.configure = configure;
  api.loadFromFile = loadFromFile;
  api.setProvider = setProvider;
  api.getProvider = getProvider;
  api.evaluate = evaluate;
  api.createMemoryProvider = createMemoryProvider;
  api.reset = reset;
  api.ruleCount = function () { return rules.length; };

  window.OfficeRules = api;
})();