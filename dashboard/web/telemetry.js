/* Hermes Office — telemetry event schema v2 (task t_58d30051).
 *
 * Canonical event schema for the office event stream: the envelope contract,
 * the event-type catalog, and the FUTURE-FEATURES §7 stat-card telemetry
 * fields (steps taken, tool calls, tokens used, time-on-task) captured at
 * WRITE time, per docs/telemetry-event-audit.md recommendations R2–R5.
 *
 * WHY THIS FILE EXISTS
 *   The event model was documented only in source.js header comments; the
 *   nominal home (docs/CONTRACT.md) never existed (audit §1.1, R8). The §7
 *   RPG stat cards need steps / tool-calls / tokens / time-on-task captured
 *   when events are WRITTEN so the stats layer never re-infers them. This
 *   module is the single source of truth for that schema: field names,
 *   units, defaults, validation, serialization, and typed accessors. It is
 *   schema-only — it never emits events (emitter wiring is task t_77fad746)
 *   and never mutates sim state (audit §5.7).
 *
 * ENVELOPE (v1 — unchanged, still the wire format; source.js envelope())
 *   { type: string, ts: number, data: object }
 *   ts = epoch MILLISECONDS of event occurrence.
 *
 * SCHEMA VERSION 2 — ADDITIVE OVER V1
 *   v2 adds OPTIONAL telemetry payload fields and two new event types
 *   (usage.snapshot, agent.steps). Every v2 field is optional-with-defaults:
 *   every v1 event remains a valid v2 event, no consumer breaks, and no
 *   stored-event migration is needed (the bus is ephemeral — audit §5.1).
 *   The event store is not versioned/persisted today; EVENT_SCHEMA_VERSION
 *   is introduced here so future persistence (audit R7, the §6 EventLog) can
 *   stamp it. Forward compatibility: the §6 scope doc
 *   (docs/FUTURE-FEATURES-6-SCOPE.md §2.1) plans envelope v2
 *   {id, seq, ts, actor, type, payload, parent, origin} — every payload
 *   field below maps 1:1 into that `payload`; nothing here is discarded by
 *   that migration.
 *
 * UNITS (the one real footgun — audit §4)
 *   - envelope ts:                       epoch ms
 *   - task lifecycle startedAt / completedAt / run_started_at /
 *     duration_ms:                      epoch ms / ms duration (lobby
 *                                       convention — app.js compares these
 *                                       against Date.now())
 *   - usage.snapshot session *_at fields and first_session_at:
 *                                       epoch SECONDS (upstream
 *                                       /api/sessions + kanban convention —
 *                                       pass raw values; convert with
 *                                       toEpochMs() at consume time)
 *
 * FIELD CATALOG — telemetry additions (all optional; normalizeEvent()
 * applies the defaults; TYPE_FIELDS below is the machine-readable table)
 *   tool.start     + session_id (string|number|null — joins the event to
 *                     /api/sessions, audit R2), step_index (int|null)
 *   tool.end       + session_id, step_index, duration_ms (number|null —
 *                     elapsed since tool.start, computed at write time when
 *                     the start ts is known; audit R2)
 *   task.started   + run_started_at (ms|null — the current-run clock,
 *                     retry-aware; tasks.started_at is first-ever, so use
 *                     this for time-on-task; audit §2.4/R4), step_index
 *   task.completed + who (string|null), startedAt (ms|null), completedAt
 *                     (ms|null), duration_ms (number|null — completedAt −
 *                     startedAt when both are known, computed at write time;
 *                     audit R4), step_index
 *   usage.snapshot (NEW — audit R3): per-profile cumulative usage read from
 *                     the /api/sessions rows the adapter already fetches and
 *                     today discards (audit §2.2). Covers the EXACT tool-call
 *                     count, tokens, cost, message and API-call counts
 *                     (§7 rows 5–8) with zero backend change.
 *   agent.steps    (NEW — audit R5): cumulative in-world cell steps for one
 *                     agent since page load; the render-side record lives on
 *                     agent.stats.steps (§7 "Steps Taken" reading (a)). Work
 *                     steps (reading (b)) come from usage.snapshot's
 *                     message_count / api_call_count.
 *
 * step_index (any telemetry-bearing payload, optional)
 *   Per-agent monotonic sequence number (int >= 0) stamped by the producer
 *   at write time. Orders and dedupes that agent's events within a stream.
 *   Producers without a counter omit it — v1 unordered-stream behavior.
 *
 * TOKEN FIELD NAMING
 *   input_tokens == prompt tokens, output_tokens == completion tokens
 *   (upstream /api/sessions names); total_tokens = input + output, computed
 *   at write time when both are known.
 *
 * TYPED ACCESSORS
 *   actorOf(ev)                    data.name || data.from || data.who || null
 *                                  (the de-facto actor key until envelope v2)
 *   toEpochMs(t)                   seconds / ISO string / number -> epoch ms
 *   usageTotals(snapshotPayload)  summed session counters + cost totals
 *   taskDurationMs(payload)       duration_ms ?? completedAt - startedAt
 *   toolDurationMs(startEv, endEv) end.ts - start.ts when both are known
 *
 * Load order: after source.js, before app.js (index.html). Exposed as
 * window.OL.telemetry (and module.exports for Node tests).
 */
window.OL = window.OL || {};
(function (global) {
  'use strict';

  var EVENT_SCHEMA_VERSION = 2; // wire schema this module describes
  var EVENT_SCHEMA_V1 = 1;      // pre-telemetry schema: {type, ts, data} only

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function isInt(v) { return isNum(v) && Math.floor(v) === v; }

  // ---- event-type catalog (the schema, machine-readable) -----------------
  // Full catalog of known event types. `added` = the schema version that
  // introduced the type. `fields` maps payload field name -> [kind, default]:
  //   kind: 'string' | 'number' | 'int' | 'array' | 'obj' | 'any'
  //         ('ms' / 'sec' are documentation-only time units; values are
  //         numbers — see UNITS above)
  //   default: value normalizeEvent() fills when the producer omits the
  //         field. null = unknown/unstamped; 0 = "none recorded".
  // Fields not listed are preserved untouched — the schema is open (the
  // nominal CONTRACT.md never existed, audit §1.1; consumers must tolerate
  // drift, and unknown fields must survive serialization).
  var EVENT_TYPES = {
    'bridge.mode': { added: 1, fields: { mode: ['string', null] } },
    'bridge.roster': { added: 1, fields: { roster: ['array', null], count: ['int', null] } },
    'bridge.status': { added: 1, fields: { online: ['any', null], reason: ['any', null], adapter: ['any', null] } },
    'task.created': { added: 1, fields: { id: ['any', null], title: ['string', null], who: ['string', null], col: ['string', null] } },
    'task.assigned': { added: 1, fields: { id: ['any', null], who: ['string', null] } },
    // v2 telemetry: run_started_at + step_index (audit R4)
    'task.started': { added: 1, fields: {
      id: ['any', null], who: ['string', null],
      startedAt: ['ms', null],        // epoch ms, occurrence time
      run_started_at: ['ms', null],   // v2 — current-run clock (retry-aware)
      step_index: ['int', null]       // v2 — optional per-agent sequence
    } },
    // v2 telemetry: who/startedAt/completedAt/duration_ms + step_index (R4)
    'task.completed': { added: 1, fields: {
      id: ['any', null],
      who: ['string', null],          // v2 — optional assignee echo
      startedAt: ['ms', null],        // v2 — when work began (null = unknown)
      completedAt: ['ms', null],      // v2 — when work ended
      duration_ms: ['number', null],  // v2 — completedAt - startedAt at write time
      step_index: ['int', null]
    } },
    'agent.state': { added: 1, fields: { name: ['string', null], state: ['string', null], task: ['string', null] } },
    'agent.context': { added: 1, fields: { name: ['string', null], ctx: ['number', null] } },
    // v2 NEW (audit R5) — cumulative in-world steps, §7 "Steps Taken" (a)
    'agent.steps': { added: 2, fields: {
      name: ['string', null],
      steps: ['int', 0],              // cumulative cell steps since page load
      step_index: ['int', null]
    } },
    'thinking.delta': { added: 1, fields: { name: ['string', null], text: ['string', null] } },
    // v2 telemetry: session_id + step_index (audit R2)
    'tool.start': { added: 1, fields: {
      name: ['string', null], tool: ['string', null], label: ['string', null],
      call_id: ['any', null],
      session_id: ['any', null],      // v2 — joinable to /api/sessions (R2)
      step_index: ['int', null]
    } },
    // v2 telemetry: session_id + duration_ms + step_index (audit R2)
    'tool.end': { added: 1, fields: {
      name: ['string', null], tool: ['string', null], call_id: ['any', null],
      session_id: ['any', null],      // v2 (R2)
      duration_ms: ['number', null],  // v2 — elapsed since tool.start (R2)
      step_index: ['int', null]
    } },
    'message.delta': { added: 1, fields: { from: ['string', null], to: ['string', null], text: ['string', null] } },
    // v2 NEW (audit R3) — tokens / exact tool calls / cost / message + API
    // counts per profile, read from the /api/sessions rows the adapter
    // already fetches (audit §2.2). Zero backend change.
    'usage.snapshot': { added: 2, fields: {
      name: ['string', null],
      sessions: ['array', null],      // session rows — USAGE_SESSION_FIELDS
      first_session_at: ['sec', null] // v2 — oldest session started_at (Age
                                      // proxy, audit R6 interim; epoch seconds)
    } }
  };

  // usage.snapshot session row fields. The upstream /api/sessions list row
  // already carries every one of these (audit §2.2 — today DISCARDED).
  // *_at fields are epoch SECONDS (upstream convention — keep raw).
  var USAGE_SESSION_FIELDS = {
    session_id: ['any', null],
    input_tokens: ['int', 0],         // prompt tokens
    output_tokens: ['int', 0],        // completion tokens
    total_tokens: ['int', null],      // input + output — computed at write time
    reasoning_tokens: ['int', 0],
    cache_read_tokens: ['int', 0],
    cache_write_tokens: ['int', 0],
    tool_call_count: ['int', 0],      // exact tool calls (server-authoritative)
    message_count: ['int', 0],        // work-step proxy (§7 reading (b))
    api_call_count: ['int', 0],
    estimated_cost_usd: ['number', null],
    actual_cost_usd: ['number', null],
    started_at: ['sec', null],
    last_activity_at: ['sec', null],
    ended_at: ['sec', null]
  };

  var USAGE_COUNT_FIELDS = [
    'input_tokens', 'output_tokens', 'reasoning_tokens',
    'cache_read_tokens', 'cache_write_tokens',
    'tool_call_count', 'message_count', 'api_call_count'
  ];
  var USAGE_COST_FIELDS = ['estimated_cost_usd', 'actual_cost_usd'];

  // ---- normalization (v1 event -> v2-complete record) --------------------
  // Copies known fields, fills defaults for omitted ones, preserves unknown
  // fields untouched. Never mutates the input. Idempotent. Returns null for
  // input that is not an event-shaped object (use validateEvent for errors).
  function fillFields(target, source, table) {
    var k, def;
    source = (source && typeof source === 'object' && !Array.isArray(source)) ? source : {};
    for (k in table) {
      if (!Object.prototype.hasOwnProperty.call(table, k)) continue;
      def = table[k][1];
      target[k] = (Object.prototype.hasOwnProperty.call(source, k) && source[k] !== undefined)
        ? source[k] : def;
    }
    // open schema: carry over fields the catalog does not know about
    for (k in source) {
      if (!Object.prototype.hasOwnProperty.call(source, k)) continue;
      if (!Object.prototype.hasOwnProperty.call(target, k)) target[k] = source[k];
    }
    return target;
  }

  function normalizeUsageRow(row) {
    var out = fillFields({}, row, USAGE_SESSION_FIELDS);
    // computed at write time: total = input + output when both are known
    if (out.total_tokens == null && isNum(out.input_tokens) && isNum(out.output_tokens)) {
      out.total_tokens = out.input_tokens + out.output_tokens;
    }
    return out;
  }

  function normalizeTaskCompleted(data) {
    var out = fillFields({}, data, EVENT_TYPES['task.completed'].fields);
    // computed at write time: duration = completedAt - startedAt when both
    // are known (negative -> null, a clock skew is not a duration)
    if (out.duration_ms == null && isNum(out.startedAt) && isNum(out.completedAt)) {
      var d = out.completedAt - out.startedAt;
      out.duration_ms = (d >= 0) ? d : null;
    }
    return out;
  }

  function normalizeEvent(ev) {
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return null;
    if (typeof ev.type !== 'string' || !ev.type) return null;
    var ts = (ev.ts == null) ? null : Number(ev.ts);
    var data;
    if (ev.type === 'usage.snapshot') {
      data = fillFields({}, ev.data, EVENT_TYPES['usage.snapshot'].fields);
      var rows = Array.isArray(data.sessions) ? data.sessions : [];
      data.sessions = rows.map(normalizeUsageRow);
    } else if (ev.type === 'task.completed') {
      data = normalizeTaskCompleted(ev.data);
    } else {
      var spec = EVENT_TYPES[ev.type];
      data = fillFields({}, ev.data, spec ? spec.fields : {});
    }
    return { type: ev.type, ts: ts, data: data };
  }

  // ---- validation ----------------------------------------------------------
  // Pure check — never mutates. ok:false only for envelope-shape violations;
  // unknown types and unknown/odd payload fields are WARNINGS (the schema is
  // open and additive — a warning never rejects an event).
  function kindOk(kind, v) {
    if (v === null || v === undefined) return true; // optional field
    switch (kind) {
      case 'string': return typeof v === 'string';
      case 'number': case 'ms': case 'sec': return isNum(v);
      case 'int': return isInt(v);
      case 'array': return Array.isArray(v);
      case 'obj': return typeof v === 'object' && !Array.isArray(v);
      default: return true; // 'any'
    }
  }

  function validatePayloadFields(data, table, where, warnings) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    for (var k in table) {
      if (!Object.prototype.hasOwnProperty.call(table, k)) continue;
      if (!kindOk(table[k][0], data[k])) {
        warnings.push(where + '.' + k + ' should be ' + table[k][0] +
          ' (got ' + JSON.stringify(data[k]) + ')');
      }
    }
  }

  function validateEvent(ev) {
    var errors = [], warnings = [];
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
      return { ok: false, errors: ['event is not an object'], warnings: warnings };
    }
    if (typeof ev.type !== 'string' || !ev.type) errors.push('type must be a non-empty string');
    if (ev.ts == null || !isFinite(Number(ev.ts))) errors.push('ts must be a finite number (epoch ms)');
    if (ev.data != null && (typeof ev.data !== 'object' || Array.isArray(ev.data))) {
      errors.push('data must be an object');
    }
    if (errors.length) return { ok: false, errors: errors, warnings: warnings };
    var spec = EVENT_TYPES[ev.type];
    if (!spec) {
      warnings.push('unknown event type "' + ev.type +
        '" — not in the schema catalog; consumers must tolerate it');
      return { ok: true, errors: errors, warnings: warnings };
    }
    validatePayloadFields(ev.data, spec.fields, ev.type, warnings);
    if (ev.type === 'usage.snapshot' && Array.isArray(ev.data && ev.data.sessions)) {
      ev.data.sessions.forEach(function (row, i) {
        validatePayloadFields(row, USAGE_SESSION_FIELDS, ev.type + '.sessions[' + i + ']', warnings);
      });
    }
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  // ---- serialization -------------------------------------------------------
  // Stable key order (type, ts, data, then any future envelope fields in
  // insertion order) so serialize(parse(x)) === serialize(x). serializeEvent
  // does NOT normalize — a v1 event round-trips byte-identically; call
  // normalizeEvent() first when you want the v2-complete form. parseEvent
  // returns null on invalid JSON.
  function serializeEvent(ev) {
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return null;
    var env = {};
    if ('type' in ev) env.type = ev.type;
    if ('ts' in ev) env.ts = ev.ts;
    if ('data' in ev) env.data = ev.data;
    for (var k in ev) {
      if (!Object.prototype.hasOwnProperty.call(ev, k)) continue;
      if (!(k in env)) env[k] = ev[k];
    }
    return JSON.stringify(env);
  }

  function parseEvent(str) {
    try {
      var ev = JSON.parse(str);
      return (ev && typeof ev === 'object' && !Array.isArray(ev)) ? ev : null;
    } catch (e) { return null; }
  }

  // ---- typed accessors -----------------------------------------------------
  // The de-facto actor key until envelope v2 carries `actor` (§6 scope §2.1):
  // producers name the agent as data.name (agent/tool events), data.from
  // (message.delta) or data.who (task events).
  function actorOf(ev) {
    var d = (ev && ev.data) || {};
    return d.name || d.from || d.who || null;
  }

  // Upstream timestamps are epoch seconds; envelope ts is epoch ms. This
  // converts either (or an ISO string) to epoch ms. Numbers < 1e12 are
  // seconds (same rule as source.js isoMs()).
  function toEpochMs(t) {
    var n = Number(t);
    if (isFinite(n)) return (n > 0 && n < 1e12) ? n * 1000 : n;
    var ms = new Date(t).getTime();
    return isFinite(ms) ? ms : null;
  }

  // Sum a usage.snapshot payload's session rows: every counter field, plus
  // cost totals (null when no row carried a cost value — unknown != $0).
  // total_tokens sums per row: the row's total when present, else
  // input + output when both are known.
  function usageTotals(snapshotPayload) {
    var totals = { session_count: 0 };
    var i, k;
    for (i = 0; i < USAGE_COUNT_FIELDS.length; i++) totals[USAGE_COUNT_FIELDS[i]] = 0;
    totals.total_tokens = 0;
    var est = 0, act = 0, haveEst = false, haveAct = false;
    var rows = (snapshotPayload && Array.isArray(snapshotPayload.sessions)) ? snapshotPayload.sessions : [];
    for (i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      totals.session_count++;
      for (var f = 0; f < USAGE_COUNT_FIELDS.length; f++) {
        k = USAGE_COUNT_FIELDS[f];
        if (isNum(row[k])) totals[k] += row[k];
      }
      if (isNum(row.total_tokens)) totals.total_tokens += row.total_tokens;
      else if (isNum(row.input_tokens) && isNum(row.output_tokens)) {
        totals.total_tokens += row.input_tokens + row.output_tokens;
      }
      if (isNum(row.estimated_cost_usd)) { est += row.estimated_cost_usd; haveEst = true; }
      if (isNum(row.actual_cost_usd)) { act += row.actual_cost_usd; haveAct = true; }
    }
    totals.estimated_cost_usd = haveEst ? est : null;
    totals.actual_cost_usd = haveAct ? act : null;
    return totals;
  }

  // Time-on-task for a task.completed payload: the write-time duration_ms
  // when present, else completedAt - startedAt, else null (never guess).
  function taskDurationMs(data) {
    if (!data || typeof data !== 'object') return null;
    if (isNum(data.duration_ms)) return data.duration_ms;
    if (isNum(data.startedAt) && isNum(data.completedAt)) {
      var d = data.completedAt - data.startedAt;
      return (d >= 0) ? d : null;
    }
    return null;
  }

  // Tool-call duration from a tool.start/tool.end envelope pair.
  function toolDurationMs(startEv, endEv) {
    if (!startEv || !endEv) return null;
    var a = Number(startEv.ts), b = Number(endEv.ts);
    if (!isFinite(a) || !isFinite(b)) return null;
    var d = b - a;
    return (d >= 0) ? d : null;
  }

  function knownTypes() { return Object.keys(EVENT_TYPES); }
  function fieldsFor(type) { return EVENT_TYPES[type] ? EVENT_TYPES[type].fields : null; }

  var api = {
    EVENT_SCHEMA_VERSION: EVENT_SCHEMA_VERSION,
    EVENT_SCHEMA_V1: EVENT_SCHEMA_V1,
    EVENT_TYPES: EVENT_TYPES,
    USAGE_SESSION_FIELDS: USAGE_SESSION_FIELDS,
    normalizeEvent: normalizeEvent,
    validateEvent: validateEvent,
    serializeEvent: serializeEvent,
    parseEvent: parseEvent,
    actorOf: actorOf,
    toEpochMs: toEpochMs,
    usageTotals: usageTotals,
    taskDurationMs: taskDurationMs,
    toolDurationMs: toolDurationMs,
    knownTypes: knownTypes,
    fieldsFor: fieldsFor
  };

  global.OL.telemetry = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);