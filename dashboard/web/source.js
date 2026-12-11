/* Hermes Office — data source adapter layer.
 *
 * One interface, two implementations (see docs/CONTRACT.md):
 *   - simulated : replays fixtures/hermes-sample.json offline (explicit only)
 *   - hermes    : live Hermes dashboard — roster, kanban board, session feed
 *
 * The scene (app.js) reads ALL office data and events through this layer, so
 * milestones D1–D5 never have to touch the 3D/game code beyond what it
 * already consumes here.
 *
 * Public interface (exposed as `window.source`):
 *   roster()               -> Array<{name, role, color?, skin?, sysop?}>
 *   tasks()                -> Array<{id, title, who, col, status, startedAt?}>
 *   messages()             -> Array<{from, to, kind, text, at, ts?}>
 *   createTask(input)      -> task        (mutates + emits task.created)
 *   assign(taskId, who)    -> task|null   (mutates + emits task.assigned)
 *   talk(profile, text)    -> Promise     (emits thinking.delta + message.delta)
 *   subscribe(fn)          -> unsubscribe (replays current bridge.mode)
 *   start()   getMode()    getState()
 *   getApiStatus()         -> {reachable, reason, at} | null
 *                             (hermes adapter only; null on simulated)
 *
 * Events use the envelope { type, ts, data } (ts = epoch ms) defined in
 * docs/CONTRACT.md. Live adapters additionally emit:
 *   bridge.roster  { roster, count }        — roster changed (late-arriving or
 *                                            profile add/remove); the scene syncs
 *                                            agents without a reload.
 *   bridge.status  { online, reason, ... } — API reachability TRANSITION
 *                                            (reason: timeout|network|http:<code>|
 *                                            bad-json|no-fetch); drives the visible
 *                                            offline state instead of a silent
 *                                            empty office. Configuration is read from globals so a future
 * dashboard build can switch adapters without editing this file:
 *   window.HERMES_SOURCE_ADAPTER   'simulated' | 'hermes'
 *   window.HERMES_SOURCE_FIXTURE   fixture URL       (default fixtures/hermes-sample.json)
 *   window.HERMES_API_BASE         hermes API base   (default '/api')
 *
 * DEFAULT ADAPTER RESOLUTION: whenever the page is served by the dashboard
 * (embedded on a /dashboard-plugins/... or /plugins/... path) the live
 * `hermes` adapter is the default and the fixture is NEVER fetched. The
 * `simulated` fixture path is only reached through an explicit
 * `?source=simulated` (or window.HERMES_SOURCE_ADAPTER='simulated') for
 * offline/testing.
 */
(function (global) {
  'use strict';

  var DEFAULT_FIXTURE = 'fixtures/hermes-sample.json';
  var DEFAULT_ADAPTER = 'hermes';
  var DEFAULT_BASE = '/api';
  var REPLAY_GAP_MS = 1500; // pace between fixture events on replay
  // AbortController timeout for EVERY dashboard fetch (profiles, kanban board,
  // sessions, mutations, fixture). A hung /api/* endpoint can never leave a
  // request pending forever, and nothing in this file blocks the main thread.
  var FETCH_TIMEOUT_MS = 4000;

  // Fallback snapshot so the simulated page still renders if the fixture
  // cannot be fetched (e.g. file:// or an offline/instrumented environment).
  // The live `hermes` adapter deliberately never touches this — it shows
  // honest empty states instead of inventing content.
  var FALLBACK = {
    roster: [
      { name: 'Ada', role: 'Coder', color: 0x4f8fd0, skin: 0xf2c9a0 },
      { name: 'Bo', role: 'Tool Caller', color: 0x4fa06a, skin: 0xe0b08a },
      { name: 'Cy', role: 'Graphic Artist', color: 0xd06a9c, skin: 0xf2d2b0 },
      { name: 'Dev', role: 'Writer', color: 0xd0a04f, skin: 0xdba67e },
      { name: 'Sam', role: 'Sysop', color: 0x9a6ad0, skin: 0xe8c49a, sysop: true }
    ],
    tasks: [
      { id: 1, title: 'Wire Hermes kanban bindings', who: 'Ada', col: 'doing', startedAt: -840000 },
      { id: 2, title: 'Polish copy-room interaction', who: 'Bo', col: 'doing', startedAt: -360000 },
      { id: 3, title: 'Sketch lobby sofa assets', who: 'Cy', col: 'todo', startedAt: null },
      { id: 4, title: 'Write DEVLOG milestone notes', who: 'Dev', col: 'todo', startedAt: null },
      { id: 5, title: 'Milestone 1: three.js scene', who: 'Ada', col: 'done', startedAt: -5700000 },
      { id: 6, title: 'Milestone 1: agents + bubbles', who: 'Dev', col: 'done', startedAt: -4800000 }
    ],
    messages: [
      { from: 'Ada', to: 'Bo', text: 'ping!', at: '09:12:04' },
      { from: 'Bo', to: 'Cy', text: 'on my way!', at: '09:12:31' },
      { from: 'Cy', to: 'Dev', text: 'mockups nearly done — take a look?', at: '09:13:05' },
      { from: 'Dev', to: 'Ada', text: 'DEVLOG entry drafted, almost ready', at: '09:14:18' },
      { from: 'Sam', to: 'Ada', text: 'hand-off complete — paper received', at: '09:15:02' },
      { from: 'Ada', to: 'Sam', text: 'thanks, back to the board', at: '09:15:40' }
    ],
    events: []
  };

  // ---- event envelope ----
  function envelope(type, data, ts) {
    return { type: type, ts: (ts == null ? Date.now() : ts), data: data || {} };
  }

  function cloneArray(arr) {
    return (arr || []).map(function (item) { return JSON.parse(JSON.stringify(item)); });
  }

  // ---- tiny event bus (subscriber side of the contract) ----
  function makeBus(startMode) {
    var listeners = [];
    var mode = startMode || 'simulated';
    // Telemetry schema v2 (audit R2-R5, t_77fad746): per-agent write-time
    // step_index sequence. The bus is the single emit chokepoint, so stamping
    // here guarantees EVERY counter-bearing event type (tool.start/end,
    // task.started/completed, agent.steps) gets a monotonic per-agent
    // sequence whatever producer emits it — no emitter path stays unstamped.
    // Types whose catalog does not declare step_index (e.g. usage.snapshot)
    // are never stamped; events already carrying a step_index keep it
    // (hand-stamped fixture events survive). Stamping must never break an
    // emit, so it is fully guarded.
    var stepCounters = {};
    function stampStepIndex(ev) {
      try {
        var tel = global.OL && global.OL.telemetry;
        if (!tel || typeof tel.fieldsFor !== 'function') return;
        var fields = tel.fieldsFor(ev.type);
        if (!fields || fields.step_index === undefined) return;
        var d = ev.data;
        if (!d || d.step_index != null) return;
        var actor = (d.name != null) ? d.name : ((d.who != null) ? d.who : null);
        if (actor == null) return;
        var n = stepCounters[actor] || 0;
        stepCounters[actor] = n + 1;
        d.step_index = n;
      } catch (e) { /* stamping must never break an emit */ }
    }
    return {
      getMode: function () { return mode; },
      setMode: function (m) { mode = m; },
      emit: function (ev) {
        stampStepIndex(ev);
        listeners.forEach(function (fn) {
          try { fn(ev); } catch (e) { console.error('[source] listener error:', e); }
        });
      },
      subscribe: function (fn) {
        if (typeof fn !== 'function') return function () {};
        listeners.push(fn);
        // replay current mode so new subscribers see it immediately
        try { fn(envelope('bridge.mode', { mode: mode })); } catch (e) { console.error('[source] mode replay error:', e); }
        return function () {
          var i = listeners.indexOf(fn);
          if (i >= 0) listeners.splice(i, 1);
        };
      }
    };
  }

  // Load the fixture ASYNCHRONOUSLY so even the simulated adapter never blocks
  // the main thread on I/O (the old synchronous XHR froze the page whenever the
  // server was slow). The scene builds immediately from the inline FALLBACK
  // snapshot and adopts the fixture via SimulatedAdapter.adoptFixture() when it
  // lands — same roster, no reload, no black screen.
  function loadFixtureAsync(url) {
    if (typeof fetch !== 'function') return Promise.resolve(null); // node --check / non-browser
    var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, FETCH_TIMEOUT_MS) : null;
    function done(res) { if (timer) clearTimeout(timer); return res; }
    return fetch(url, { method: 'GET' }).then(function (r) {
      if (!r.ok) {
        console.warn('[source] fixture ' + url + ' -> HTTP ' + r.status + '; using inline fallback');
        return done(null);
      }
      return r.json().then(function (d) { return done(d); }, function () { return done(null); });
    }, function (e) {
      console.warn('[source] failed to load fixture ' + url + ': ' + (e && e.message));
      return done(null);
    });
  }

  // ---- simulated adapter: replays fixtures/hermes-sample.json ----
  function SimulatedAdapter(doc) {
    var bus = makeBus('simulated');
    var snapshot = doc || FALLBACK;
    var roster = cloneArray(snapshot.roster);
    var tasks = cloneArray(snapshot.tasks).map(rebaseStartedAt);
    var messages = cloneArray(snapshot.messages);
    var events = cloneArray(snapshot.events);
    var nextId = 100;
    var started = false;
    var timer = null;

    // Fixture timestamps are relative ms offsets (negative = past); resolve
    // them to epoch ms now so the demo reads as live.
    function rebaseStartedAt(t) {
      t.startedAt = (t.startedAt == null || t.startedAt === null) ? null : Date.now() + Number(t.startedAt);
      return t;
    }
    function findTask(id) {
      for (var i = 0; i < tasks.length; i++) if (tasks[i].id === id) return tasks[i];
      return null;
    }
    function stashState() {
      return {
        adapter: 'simulated', mode: bus.getMode(),
        roster: roster, tasks: tasks, messages: messages,
        events: events, started: started
      };
    }

    function createTask(input) {
      input = input || {};
      var t = {
        id: (input.id != null) ? input.id : nextId++,
        title: input.title || 'Untitled task',
        who: input.who || 'unassigned',
        col: input.col || 'todo',
        startedAt: input.startedAt || null
      };
      tasks.push(t);
      bus.emit(envelope('task.created', { id: t.id, title: t.title, who: t.who, col: t.col }));
      return t;
    }

    function assign(id, who) {
      var t = findTask(id);
      if (!t) return null;
      t.who = who;
      bus.emit(envelope('task.assigned', { id: t.id, who: who }));
      return t;
    }

    function talk(profile, text) {
      if (!profile || !text) return Promise.resolve(false);
      bus.emit(envelope('thinking.delta', { name: profile, text: '⚡ ' + text }));
      setTimeout(function () {
        bus.emit(envelope('message.delta', { from: profile, to: 'you', text: 'on it — routing through the source adapter.' }));
      }, 900);
      return Promise.resolve(true);
    }

    function startEventReplay() {
      if (timer) { clearTimeout(timer); timer = null; }
      var idx = 0;
      (function step() {
        var ev = events[idx++];
        if (!ev) { timer = null; return; }
        // rebase fixture offset -> epoch ms at time of emission
        bus.emit(envelope(ev.type, ev.data || {}, Date.now() + Number(ev.ts || 0)));
        if (idx < events.length) timer = setTimeout(step, REPLAY_GAP_MS);
      })();
    }

    function start() {
      if (started) return;
      started = true;
      bus.setMode('simulated');
      bus.emit(envelope('bridge.mode', { mode: 'simulated' }));
      if (events.length) startEventReplay();
    }

    function stop() { if (timer) { clearTimeout(timer); timer = null; } }

    // Adopt a late-arriving fixture (loaded async): swap the bootstrap snapshot
    // in place and let the scene sync via bridge.roster — no reload, no
    // blocking I/O. FALLBACK content is identical to the fixture, so the office
    // looks the same either way; adoptFixture only matters when the fixture
    // carries a richer roster than the inline fallback.
    function adoptFixture(doc) {
      if (!doc) return false;
      var nextRoster = cloneArray(doc.roster || FALLBACK.roster);
      var nextTasks = cloneArray(doc.tasks || FALLBACK.tasks).map(rebaseStartedAt);
      var nextMessages = cloneArray(doc.messages || FALLBACK.messages);
      roster.splice(0, roster.length);
      nextRoster.forEach(function (a) { roster.push(a); });
      tasks.splice(0, tasks.length);
      nextTasks.forEach(function (t) { tasks.push(t); });
      messages.length = 0;
      nextMessages.forEach(function (m) { messages.push(m); });
      events.length = 0;
      cloneArray(doc.events || []).forEach(function (e) { events.push(e); });
      bus.emit(envelope('bridge.roster', { roster: cloneArray(roster), count: roster.length }));
      if (started && events.length) startEventReplay();
      return true;
    }

    // auto-start on construction so the office comes alive immediately
    start();

    return {
      adapter: 'simulated',
      roster: function () { return roster; },
      tasks: function () { return tasks; },
      messages: function () { return messages; },
      // v2 telemetry (audit P8): inject a contract event THROUGH the bus so
      // it is stamped like any producer emit (debug hooks, QA harnesses).
      emit: function (ev) { bus.emit(ev); },
      createTask: createTask,
      assign: assign,
      talk: talk,
      subscribe: function (fn) { return bus.subscribe(fn); },
      start: start,
      stop: stop,
      adoptFixture: adoptFixture,
      getMode: function () { return bus.getMode(); },
      getApiStatus: function () { return null; },
      getState: stashState
    };
  }

  // ---- hermes adapter: real endpoints (live dashboard) ----
  var STATUS_PATH = 'status';
  var PROFILES_PATH = 'profiles';
  var SESSIONS_PATH = 'sessions';
  // Same-origin: the app is served BY the dashboard, so the /api routes
  // resolve against the dashboard that embedded it.
  var STATUS_ORIGIN = '';
  var KANBAN_BASE = 'plugins/kanban';
  var DASHBOARD_USER = 'local';
  var DASHBOARD_PASS = 'local-demo-pass';

  // Stable palette so a profile keeps its colour/skin across polls and rebuilds.
  var PROFILE_PALETTE = [
    { color: 0x4567b7, skin: 0xf2c9a0 },
    { color: 0x2e7d4f, skin: 0xe0b08a },
    { color: 0xc4526e, skin: 0xf2d2b0 },
    { color: 0xb8860b, skin: 0xdba67e },
    { color: 0x6f42a8, skin: 0xe8c49a },
    { color: 0x3a7ca5, skin: 0xf0dcc0 },
    { color: 0xc77f2f, skin: 0xf2d8b8 },
    { color: 0x5a6b46, skin: 0xe8c6a6 }
  ];

  // Human role label from a profile name (role/colour is derived from the
  // name by app.js's role palette; fall back to the profile name title-cased).
  function roleForProfileName(name) {
    if (!name) return 'Agent';
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  function HermesAdapter(opts) {
    var base = (opts && opts.base) || (global.HERMES_API_BASE) || DEFAULT_BASE;
    var statusOrigin = (opts && opts.statusOrigin) || (global.HERMES_DASHBOARD_ORIGIN) || STATUS_ORIGIN;
    var user = (opts && opts.user) || DASHBOARD_USER;
    var pass = (opts && opts.pass) || DASHBOARD_PASS;
    var sessionToken = (opts && opts.sessionToken) ||
      (global.HERMES_DASHBOARD_SESSION_TOKEN) || '';

    var bus = makeBus('simulated');
    var roster = [];   // real profiles only — empty drives an honest empty state
    var tasks = [];    // real kanban board — empty drives "no live tasks"
    var feed = [];     // session feed, newest first
    var knownSessions = {}; // profile -> { sessionId: true } for parent resolution
    var started = false;
    var timers = [];

    // Base64 for the basic-auth header. btoa exists in browsers; the standalone /
    // node path (no btoa) just can't authenticate and falls back gracefully.
    function b64(str) {
      if (typeof btoa === 'function') return btoa(str);
      var out = '';
      for (var i = 0; i < str.length; i++) out += String.fromCharCode(str.charCodeAt(i));
      return out.replace(/[\s\S]/g, function (c) {
        var b = (c.charCodeAt(0).toString(2) + '0000000').slice(0, 6);
        return 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'[parseInt(b, 2)];
      });
    }

    // Headers for authenticated dashboard requests. The provisioned session
    // token (X-Hermes-Session-Token) is the primary credential; basic auth is
    // a documented fallback, and withCredentials ships the session cookie too.
    function buildHeaders(extra) {
      var h = { 'Accept': 'application/json' };
      if (sessionToken) h['X-Hermes-Session-Token'] = sessionToken;
      h['Authorization'] = 'Basic ' + b64(user + ':' + pass);
      if (extra) { for (var k in extra) h[k] = extra[k]; }
      return h;
    }

    // Every dashboard GET goes through here: async, credentials, auth headers,
    // and an AbortController timeout so a hung /api/* endpoint can never leave a
    // request pending forever. There is NO synchronous XHR anywhere in this
    // file — a slow backend must never freeze the scene (black-screen bug).
    // Resolves { ok, data, error } — error ∈ 'timeout' | 'network' |
    // 'http:<code>' | 'bad-json' | 'no-fetch'.
    function fetchJSON(url, timeoutMs) {
      var t = (timeoutMs == null) ? FETCH_TIMEOUT_MS : timeoutMs;
      if (typeof fetch !== 'function') return Promise.resolve({ ok: false, error: 'no-fetch', data: null });
      var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, t) : null;
      function done(res) { if (timer) clearTimeout(timer); return res; }
      return fetch(statusOrigin + url, {
        method: 'GET', credentials: 'include', headers: buildHeaders(),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (!r.ok) return done({ ok: false, error: 'http:' + r.status, data: null });
        return r.json().then(
          function (d) { return done({ ok: true, error: null, data: d }); },
          function () { return done({ ok: false, error: 'bad-json', data: null }); }
        );
      }, function (e) {
        var aborted = e && (e.name === 'AbortError' || /abort/i.test(String((e && e.message) || '')));
        return done({ ok: false, error: aborted ? 'timeout' : 'network', data: null });
      });
    }

    // Async GET for the polling paths. Returns Promise<parsed|null>.
    function getJSON(url) {
      return fetchJSON(url).then(function (res) { return res.ok ? res.data : null; });
    }

    function goReal() {
      if (bus.getMode() === 'real') return;
      bus.setMode('real');
      bus.emit(envelope('bridge.mode', { mode: 'real' }));
    }

    // ---- API reachability (visible failure state) ----
    // reachable: null = not yet resolved, true = last fetch got a 2xx,
    // false = timeout/network/HTTP error. bridge.status is emitted on every
    // TRANSITION only (no toast spam while the API stays down), so the scene
    // can show a toast + honest offline label instead of a silent empty office.
    var apiStatus = { reachable: null, reason: null, at: 0 };
    function setApiStatus(reachable, reason) {
      reason = reason || null;
      if (apiStatus.reachable === reachable && apiStatus.reason === reason) return;
      apiStatus.reachable = reachable;
      apiStatus.reason = reason;
      apiStatus.at = Date.now();
      bus.emit(envelope('bridge.status', {
        online: !!reachable, reason: apiStatus.reason, adapter: 'hermes'
      }));
    }

    // ---- roster from /api/profiles (keeps colours stable by name) ----
    function agentsFromProfiles(data) {
      var ps = data && data.profiles;
      if (!Array.isArray(ps) || !ps.length) return null;
      return ps.filter(function (p) { return p && p.name; }).map(function (p, i) {
        var pal = PROFILE_PALETTE[i % PROFILE_PALETTE.length];
        var agent = {
          name: p.name,
          role: roleForProfileName(p.name),
          color: pal.color,
          skin: pal.skin,
          model: p.model || '',
          gateway_running: !!p.gateway_running,
          description: p.description || '',
          display_name: p.display_name || ''
        };
        if (p.name === 'sysop') agent.sysop = true;
        return agent;
      });
    }
    var profilesInFlight = false;
    var lastRosterSig = '';
    function rosterSignature(list) {
      return (list || []).map(function (a) { return a.name; }).join('|');
    }
    // Async refresh: fetch with timeout, cache, and emit bridge.roster when the
    // roster actually CHANGES (late-arriving profiles, add/remove). Never blocks
    // the caller; on failure the cached roster stands and bridge.status carries
    // the visible failure state.
    function refreshProfilesAsync() {
      if (profilesInFlight) return Promise.resolve(false);
      profilesInFlight = true;
      return fetchJSON(base + '/' + PROFILES_PATH).then(function (res) {
        profilesInFlight = false;
        if (!res.ok) { setApiStatus(false, res.error); return false; }
        setApiStatus(true, null);
        var next = (res.data && Array.isArray(res.data.profiles) && res.data.profiles.length)
          ? agentsFromProfiles(res.data) : null;
        if (!next) return false; // honest empty state: keep whatever roster we have
        roster = next;
        if (roster.length) goReal();
        var sig = rosterSignature(roster);
        if (sig !== lastRosterSig) {
          lastRosterSig = sig;
          bus.emit(envelope('bridge.roster', { roster: cloneArray(roster), count: roster.length }));
        }
        return true;
      });
    }

    // ---- kanban board from /api/plugins/kanban/board (8 columns) ----
    function fromHermesTask(t) {
      var started = (t && (t.current_run_started_at || t.started_at || t.created_at)) || null;
      var status = String((t && t.status) || 'todo');
      var startedMilli = (started || (t && t.created_at)) ? Number(started || (t && t.created_at)) * 1000 : null;
      return {
        id: t.id,
        title: t.title || 'Untitled task',
        who: t.assignee || 'unassigned',
        status: status,
        col: status,   // grouped by the live status for the 8-column rail
        startedAt: startedMilli,
        priority: t.priority,
        comment_count: t.comment_count,
        progress: t.progress,
        real: {
          status: t.status, assignee: t.assignee, priority: t.priority, body: t.body,
          created_at: t.created_at, started_at: t.started_at, completed_at: t.completed_at,
          // v2 telemetry (audit R4): the current-run clock, kept raw (epoch s)
          // so task.started can emit run_started_at alongside startedAt.
          current_run_started_at: t.current_run_started_at,
          latest_summary: t.latest_summary
        }
      };
    }
    // ---- v2 telemetry (audit R4): task lifecycle events ----
    // The board poll diffs previous vs new state per task id and emits
    // task.started / task.completed with server-clock timestamps, so §7
    // "Tasks Completed" and "Time spent working" are event-derivable with no
    // inference. ts = occurrence (server clock), so a late detection (or a
    // poll that failed in between) still carries the true startedAt /
    // completedAt — time-on-task is not lost across poll failures. Tasks
    // leaving running WITHOUT reaching done (→ blocked/todo/triage) emit
    // nothing: the schema has no non-completion end type and emitting
    // task.completed would move the card in the scene; the board stays the
    // authority, and if the task later reaches done the running→done diff
    // still fires (state is tracked per id across polls).
    function isRunningStatus(t) { var s = String((t && t.status) || ''); return s === 'running' || s === 'in_progress'; }
    function isDoneStatus(t) { var s = String((t && t.status) || ''); return s === 'done' || s === 'closed' || s === 'archived'; }
    var prevTaskStates = {};   // String(id) -> { running, done, who, startedAtMs, runStartedAtMs }
    function snapshotTaskStates(live) {
      var next = {};
      live.forEach(function (t) {
        next[String(t.id)] = {
          running: isRunningStatus(t),
          done: isDoneStatus(t),
          who: t.who,
          startedAtMs: t.startedAt,
          runStartedAtMs: (t.real.current_run_started_at != null) ? t.real.current_run_started_at * 1000 : null
        };
      });
      prevTaskStates = next;   // ids gone from the board drop out automatically
    }
    function emitTaskLifecycleEvents(live) {
      live.forEach(function (t) {
        var prev = prevTaskStates[String(t.id)];
        if (!prev) return;   // first poll / brand-new id: baseline only, never replayed
        var running = isRunningStatus(t);
        var done = isDoneStatus(t);
        if (!prev.running && running) {
          var startTs = (t.startedAt != null) ? t.startedAt : Date.now();
          bus.emit(envelope('task.started', {
            id: t.id, who: t.who,
            startedAt: (t.startedAt != null) ? t.startedAt : null,
            run_started_at: (t.real.current_run_started_at != null) ? t.real.current_run_started_at * 1000 : null
          }, startTs));
        } else if (prev.running && done) {
          var completedAt = (t.real.completed_at != null) ? t.real.completed_at * 1000 : null;
          var startedAt = (t.startedAt != null) ? t.startedAt : null;
          // duration_ms computed at write time from the server clock (never
          // guessed; null when a clock is missing or the order is implausible)
          var dur = (completedAt != null && startedAt != null && completedAt >= startedAt)
            ? completedAt - startedAt : null;
          bus.emit(envelope('task.completed', {
            id: t.id, who: t.who,
            startedAt: startedAt,
            completedAt: completedAt,
            duration_ms: dur
          }, (completedAt != null) ? completedAt : Date.now()));
        }
      });
    }
    var tasksInFlight = false;
    // Async board poll with timeout. Mutates `tasks` IN PLACE — app.js holds
    // this exact array (source.tasks()), so live updates need no reload.
    function refreshTasksAsync() {
      if (tasksInFlight) return Promise.resolve(false);
      tasksInFlight = true;
      return fetchJSON(base + '/' + KANBAN_BASE + '/board').then(function (res) {
        tasksInFlight = false;
        if (!res.ok) { setApiStatus(false, res.error); return false; }
        setApiStatus(true, null);
        var d = res.data;
        if (!d || !Array.isArray(d.columns)) return false;
        var live = [];
        d.columns.forEach(function (col) {
          (col.tasks || []).forEach(function (t) { live.push(fromHermesTask(t)); });
        });
        emitTaskLifecycleEvents(live);
        snapshotTaskStates(live);
        tasks.splice(0, tasks.length);
        for (var i = 0; i < live.length; i++) tasks.push(live[i]);
        if (d.columns.length) goReal();
        return true;
      });
    }

    // ---- session feed (thoughts + messages + agent-to-agent) ----
    function trunc(s, n) {
      s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
      if (s.length <= n) return s;
      return s.slice(0, n).replace(/[\s,;:-]+$/, '') + '…';
    }
    function locTime(t) {
      var d = t ? new Date(t) : new Date();
      if (isNaN(+d)) d = new Date();
      return d.toLocaleTimeString();
    }
    function isoMs(t) {
      var n = Number(t);
      if (!isNaN(n)) {
        if (n < 1e12) n *= 1000; // epoch seconds -> ms
      } else {
        n = new Date(t).getTime();
      }
      if (isNaN(n)) n = Date.now();
      return n;
    }
    function toolNameOf(tc) {
      if (!tc) return 'tool';
      if (typeof tc === 'string') return tc;
      if (typeof tc.name === 'string') return tc.name;
      if (typeof tc.function === 'object' && tc.function && tc.function.name) return tc.function.name;
      return 'tool';
    }
    // to = 'you' for a human-originated session (webui/telegram/cli/tui); the
    // parent session's profile when parent_session_id resolves to ANOTHER
    // profile -> that is an agent-to-agent message. Same-profile / unknown
    // parents fall back to 'you' (the agent working for the orchestrator).
    function resolveTo(sess) {
      var pid = sess && sess.parent_session_id;
      var myProfile = sess && (sess.profile || sess.profile_name);
      if (pid) {
        for (var p in knownSessions) {
          if (p === myProfile || !knownSessions[p]) continue;
          if (knownSessions[p][pid]) return p;
        }
      }
      var src = String((sess && (sess.source || sess.created_source)) || '');
      return (/^(webui|telegram|cli|tui)$/.test(src) || !src) ? 'you' : 'you';
    }
    // Build feed entries from one session's messages (assistant activity).
    function entriesFromMessages(sess) {
      var msgs = (sess && sess._messages) || [];
      var out = [];
      var from = sess && (sess.profile || sess.profile_name);
      if (!from) return out;
      var to = resolveTo(sess);
      (msgs || []).forEach(function (m) {
        if (!m) return;
        var role = String(m.role || '');
        // Only the agent's own activity becomes feed entries (assistant
        // reasoning/content/tool calls). User prompts, system scaffolding and
        // tool results are the context the agent reacted to, not feed items.
        if (role === 'user' || role === 'system' || role === 'session_meta' ||
            role === 'rights' || role === 'tool' || role === 'agent') return;
        var r = m.reasoning_content || m.reasoning || '';
        var content = (typeof m.content === 'string') ? m.content : '';
        var ts = isoMs(m.timestamp);
        if (r) {
          out.push({ from: from, to: to, kind: 'thought', text: trunc(r, 140), at: locTime(ts), ts: ts });
        }
        if (content) {
          out.push({ from: from, to: to, kind: 'message', text: trunc(content, 220), at: locTime(ts), ts: ts });
        }
        if (!r && !content && (m.tool_name || (Array.isArray(m.tool_calls) && m.tool_calls.length))) {
          var tn = m.tool_name || toolNameOf((m.tool_calls && m.tool_calls[0]));
          out.push({ from: from, to: to, kind: 'tool', text: '→ ' + tn, at: locTime(ts), ts: ts });
        }
      });
      return out;
    }
    function activeTs(s) {
      var a = s && s.last_activity_at, st = s && s.started_at;
      if (a != null) return Number(a);
      if (st != null) return Number(st);
      return 0;
    }
    // ---- live tool-call derivation (Objects E pilot) ----
    // The live feed shows tool calls as rail rows, but the object system needs
    // contract tool.start/tool.end envelopes. Derive them from NEWLY ARRIVED
    // messages only: an assistant message carrying tool_calls emits one
    // tool.start per call; the matching role:'tool' result (matched by
    // tool_call_id) emits tool.end. The first poll per session is a baseline —
    // history is marked seen, never replayed as events. If a call's start and
    // its result land in the SAME poll batch, the end is deferred one batch
    // (~5s) so the object state machine gets at least one visible cycle of
    // typing/busy. Events are never invented or dropped — only paced to the
    // poll grid; the agent-side hold expiry stays the ultimate safety net.
    var seenMsgIds = {};          // session id -> { message id: true }
    var baselinedSessions = {};   // session id -> true
    // profile -> { call_id: { tool, ts } } — v2 telemetry keeps the occurrence
    // ts so tool.end can compute duration_ms at write time (audit R2).
    var openToolCalls = {};
    var deferredToolEnds = [];    // ends whose start landed in the same batch
    var liveToolEmitted = 0;      // whole-page runaway cap
    var LIVE_TOOL_EMIT_CAP = 200;
    // Audit §5.5 TTL: open tool.start entries older than this are dropped
    // WITHOUT an event — the result never arrived as far as we know, and
    // fabricating an end would corrupt durations; exact tool-call counts still
    // come from usage.snapshot (R3). Bounds memory now that events feed stats.
    var TOOL_OPEN_TTL_MS = 600000;
    function deriveToolEvents(profile, sessId, msgs, pass) {
      if (!sessId || !Array.isArray(msgs) || !msgs.length) return;
      var seen = seenMsgIds[sessId] || (seenMsgIds[sessId] = {});
      if (!baselinedSessions[sessId]) {
        baselinedSessions[sessId] = true;
        for (var b = 0; b < msgs.length; b++) {
          if (msgs[b] && msgs[b].id != null) seen[msgs[b].id] = true;
        }
        return;
      }
      var opens = openToolCalls[profile] || (openToolCalls[profile] = {});
      // TTL sweep (audit §5.5): stale opens expire, no event emitted.
      var nowMs = Date.now();
      for (var oid in opens) {
        if (opens[oid] && nowMs - opens[oid].ts > TOOL_OPEN_TTL_MS) delete opens[oid];
      }
      var sessIdField = (sessId != null) ? sessId : null;   // v2 R2: joinable to /api/sessions
      for (var i = 0; i < msgs.length; i++) {
        var m = msgs[i];
        if (!m || m.id == null || seen[m.id]) continue;
        seen[m.id] = true;
        var mTs = isoMs(m.timestamp);   // occurrence time (stored message clock)
        if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
          for (var k = 0; k < m.tool_calls.length; k++) {
            var tc = m.tool_calls[k];
            var callId = (tc && (tc.call_id || tc.id)) || null;
            var tn = toolNameOf(tc);
            if (callId) {
              opens[callId] = { tool: tn, ts: mTs };
              if (pass) pass.started[callId] = true;
            }
            if (liveToolEmitted >= LIVE_TOOL_EMIT_CAP) continue;
            liveToolEmitted++;
            bus.emit(envelope('tool.start',
              { name: profile, tool: tn, label: tn, call_id: callId, session_id: sessIdField },
              mTs));
          }
        } else if (m.role === 'tool' && m.tool_call_id && opens[m.tool_call_id]) {
          var openEntry = opens[m.tool_call_id];
          delete opens[m.tool_call_id];
          // v2 R2: duration_ms computed at write time from the two occurrence
          // timestamps (never from arrival/deferral time); null when unknown.
          var dur = (openEntry && typeof openEntry.ts === 'number') ? mTs - openEntry.ts : null;
          if (dur != null && dur < 0) dur = null;
          var endEnv = envelope('tool.end',
            {
              name: profile, tool: openEntry.tool, call_id: m.tool_call_id,
              session_id: sessIdField, duration_ms: dur
            },
            mTs);
          if (pass && pass.started[m.tool_call_id]) deferredToolEnds.push(endEnv);
          else bus.emit(endEnv);
        }
      }
      // keep the seen-map bounded (numeric ids sort ascending = oldest first)
      var keys = Object.keys(seen);
      if (keys.length > 400) {
        keys.sort(function (x, y) { return Number(x) - Number(y); });
        for (var s = 0; s < keys.length - 200; s++) delete seen[keys[s]];
      }
    }
    // Poll every profile's recent sessions, fetch their latest messages, build
    // the feed (most recent active first, capped), newest feed first.
    var refreshing = false;
    function refreshMessages() {
      if (refreshing) return;
      refreshing = true;
      // flush tool.ends deferred by the previous batch (their start landed in
      // the same batch there; this batch is ~5s later = one display cycle)
      var dueEnds = deferredToolEnds;
      deferredToolEnds = [];
      dueEnds.forEach(function (env) { bus.emit(env); });
      var profileNames = roster.map(function (a) { return a.name; });
      if (!profileNames.length) { refreshing = false; return; }
      var jobs = profileNames.map(function (name) {
        return getJSON(base + '/' + SESSIONS_PATH + '?profile=' + encodeURIComponent(name) + '&order=recent&limit=4')
          .then(function (d) {
            var list = (d && d.sessions) || [];
            return list.filter(function (s) { return s && s.id; }).map(function (s) {
              var s2 = Object.assign({}, s);
              s2.profile = name;
              s2._pid = s.id;
              return s2;
            });
          });
      });
      Promise.all(jobs).then(function (perProfile) {
        var all = [];
        var known = {};
        perProfile.forEach(function (list, i) {
          var name = profileNames[i];
          known[name] = {};
          list.forEach(function (s) { if (s._pid) known[name][s._pid] = true; });
          all = all.concat(list);
        });
        knownSessions = known;
        // most recently active sessions first, cap ~6 for detail fetches
        all.sort(function (a, b) { return activeTs(b) - activeTs(a); });
        var picked = all.slice(0, 6);
        var pass = { started: {} };
        var detailJobs = picked.map(function (s) {
          return getJSON(base + '/' + SESSIONS_PATH + '/' + encodeURIComponent(s._pid) +
            '/messages?profile=' + encodeURIComponent(s.profile))
            .then(function (d) {
              s._messages = (d && d.messages) || [];
              deriveToolEvents(s.profile, s._pid, s._messages, pass);
              return s;
            });
        });
        return Promise.all(detailJobs).then(function () {
          var next = [];
          picked.forEach(function (s) { next = next.concat(entriesFromMessages(s)); });
          next.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
          feed = next.slice(0, 80);
          refreshing = false;
        });
      }).catch(function () { refreshing = false; });
    }

    // ---- v2 telemetry (audit R3): usage.snapshot ----
    // Token / tool-call / cost counts live on the session LIST rows
    // (/api/sessions?profile=<p> — the rows already carry input_tokens,
    // tool_call_count, api_call_count, cost fields; zero backend change).
    // The adapter polls those rows on the roster cadence (15 s) and emits
    // ONE usage.snapshot carrying the per-session rows; stats derive per
    // session and sum per profile (R6: first_session_at folds into the same
    // snapshot). The roster's own 4-session display poll stays untouched —
    // usage needs the full list, not the display slice.
    var USAGE_POLL_MS = 15000;
    // Cap: totals are cumulative per session; 200 covers realistic fleets.
    // Sessions beyond the cap are simply not in the snapshot (the stats
    // layer can request a larger window if it ever needs to).
    var USAGE_SESSIONS_LIMIT = 200;
    // Catalog order (mirrors OL.telemetry.USAGE_SESSION_FIELDS). *_at fields
    // stay raw epoch seconds — no ms conversion anywhere in this snapshot.
    var USAGE_SESSION_FIELDS = ['session_id', 'input_tokens', 'output_tokens', 'total_tokens',
      'reasoning_tokens', 'cache_read_tokens', 'cache_write_tokens',
      'tool_call_count', 'message_count', 'api_call_count',
      'estimated_cost_usd', 'actual_cost_usd',
      'started_at', 'last_activity_at', 'ended_at'];
    function usageSessionRow(s) {
      if (!s || typeof s !== 'object') return null;
      var row = {};
      // Session-list rows key the id as `id` (the roster poll reads s.id);
      // normalize both spellings into the catalog's `session_id`.
      row.session_id = (s.session_id != null) ? s.session_id : (s.id != null ? s.id : null);
      for (var i = 0; i < USAGE_SESSION_FIELDS.length; i++) {
        var f = USAGE_SESSION_FIELDS[i];
        if (f === 'session_id') continue;
        if (s[f] != null) row[f] = s[f];
      }
      // total_tokens computed at write time (catalog: input + output) —
      // upstream rows do not carry the field.
      if (row.total_tokens == null && row.input_tokens != null && row.output_tokens != null) {
        row.total_tokens = row.input_tokens + row.output_tokens;
      }
      return row;
    }
    var usageInFlight = false;
    var lastUsageEmitAt = 0;
    function refreshUsageSnapshots() {
      var profileNames = roster.map(function (a) { return a.name; });
      if (!profileNames.length || usageInFlight) return;
      usageInFlight = true;
      var pending = profileNames.length;
      var rows = [];
      var okCount = 0;
      profileNames.forEach(function (name) {
        getJSON(base + '/' + SESSIONS_PATH + '?profile=' + encodeURIComponent(name) +
            '&order=recent&limit=' + USAGE_SESSIONS_LIMIT)
          .then(function (d) {
            okCount++;
            var list = (d && Array.isArray(d.sessions)) ? d.sessions : [];
            for (var i = 0; i < list.length; i++) {
              var row = usageSessionRow(list[i]);
              if (row) rows.push(row);
            }
          })
          .catch(function () {})
          .then(function () { if (--pending === 0) flushUsage(); });
      });
      function flushUsage() {
        usageInFlight = false;
        // No profile answered at all → transient outage; emit nothing rather
        // than overwrite good downstream totals with an empty snapshot.
        if (okCount === 0) return;
        var now = Date.now();
        if (now - lastUsageEmitAt < USAGE_POLL_MS) return;   // rate guard, belt & braces
        lastUsageEmitAt = now;
        // first_session_at (schema v2): earliest session start across the
        // polled rows, raw epoch seconds per the catalog (audit R6 folded in).
        var first = null;
        for (var i = 0; i < rows.length; i++) {
          var st = rows[i].started_at;
          if (typeof st === 'number' && (first === null || st < first)) first = st;
        }
        bus.emit(envelope('usage.snapshot', { sessions: rows, first_session_at: first }, now));
      }
    }

    // ---- live commands (POST / PATCH to the real board) ----
    function findTaskById(id) {
      for (var i = 0; i < tasks.length; i++) if (String(tasks[i].id) === String(id)) return tasks[i];
      return null;
    }
    // Async kanban mutation with timeout (no synchronous XHR: a hung board
    // endpoint must never freeze a click handler or the main thread).
    function kanbanRequestAsync(method, suffix, body) {
      if (typeof fetch !== 'function') return Promise.resolve(null);
      var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, FETCH_TIMEOUT_MS) : null;
      var h = buildHeaders({ 'Content-Type': 'application/json' });
      if (sessionToken) h['Authorization'] = 'Bearer ' + sessionToken;
      function done(res) { if (timer) clearTimeout(timer); return res; }
      return fetch(base + '/' + KANBAN_BASE + suffix, {
        method: method, credentials: 'include', headers: h,
        body: body !== undefined ? JSON.stringify(body) : null,
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (!r.ok) return done(null);
        return r.json().then(function (d) { return done(d); }, function () { return done(null); });
      }, function () { return done(null); });
    }
    function createTask(input) {
      input = input || {};
      var payload = { title: (input.title || '').trim() || 'Untitled task' };
      if (input.who && input.who !== 'unassigned') payload.assignee = input.who;
      if (input.body) payload.body = input.body;
      // Optimistic local task: the contract returns the task SYNCHRONOUSLY and
      // emits task.created. The POST is fire-and-forget (timeout-guarded); the
      // 3s board poll reconciles with server truth, and if the POST fails the
      // local task simply stays (the offline fallback the contract already
      // defined — behaviour unchanged, just no longer blocking).
      var f = {
        id: input.id != null ? input.id : Date.now(),
        title: payload.title, who: input.who || 'unassigned',
        status: 'todo', col: 'todo', startedAt: input.startedAt || null
      };
      if (!findTaskById(f.id)) tasks.push(f);
      bus.emit(envelope('task.created', { id: f.id, title: f.title, who: f.who, col: 'todo' }));
      kanbanRequestAsync('POST', '/tasks', payload).then(function (d) {
        if (!d || !d.task) return;
        var t = fromHermesTask(d.task);
        var cur = findTaskById(f.id);
        if (cur) {
          cur.id = t.id; cur.title = t.title; cur.who = t.who;
          cur.col = t.col; cur.status = t.status; cur.startedAt = t.startedAt; cur.real = t.real;
        } else if (!findTaskById(t.id)) {
          tasks.push(t);
        }
      }).catch(function () { /* offline ack: keep the optimistic task */ });
      return f;
    }
    function assign(id, who) {
      var t = findTaskById(id);
      if (!t) return null;
      // Optimistic local assignment + event (contract: synchronous return +
      // task.assigned); PATCH is fire-and-forget, the board poll reconciles.
      t.who = who || 'unassigned';
      bus.emit(envelope('task.assigned', { id: t.id, who: who }));
      kanbanRequestAsync('PATCH', '/tasks/' + encodeURIComponent(String(id)), { assignee: who || null })
        .catch(function () { /* offline ack */ });
      return t;
    }
    function talk(profile, text) {
      if (!profile || !text) return Promise.resolve(false);
      bus.emit(envelope('thinking.delta', { name: profile, text: '⚡ ' + text }));
      var path = (global && global.HERMES_TALK_PATH) || '/api/chat';
      try {
        if (typeof fetch === 'function' && sessionToken) {
          var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
          var talkTimer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, FETCH_TIMEOUT_MS) : null;
          return fetch(statusOrigin + path, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + sessionToken },
            body: JSON.stringify({ profile: profile, message: text }),
            signal: ctrl ? ctrl.signal : undefined
          }).then(function (r) {
            if (talkTimer) clearTimeout(talkTimer);
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json().catch(function () { return {}; });
          }).then(function (d) {
            var reply = (d && (d.reply || d.text || d.message)) || 'sent';
            bus.emit(envelope('message.delta', { from: profile, to: 'you', text: String(reply).slice(0, 400) }));
            return true;
          }).catch(function (e) {
            if (talkTimer) clearTimeout(talkTimer);
            console.warn('[source] talk ' + path + ' failed: ' + e.message + '; offline ack');
            bus.emit(envelope('message.delta', { from: profile, to: 'you', text: 'ack (offline — talk endpoint not wired)' }));
            return false;
          });
        }
      } catch (e) { /* fall through to the ack below */ }
      setTimeout(function () { bus.emit(envelope('message.delta', { from: profile, to: 'you', text: 'ack (offline adapter stub).' })); }, 600);
      return Promise.resolve(false);
    }

    function startPolling() {
      if (started) return;
      started = true;
      // First pass is fully async — nothing here blocks the main thread. The
      // scene renders immediately from cached state and fills in as polls land.
      refreshProfilesAsync();
      refreshTasksAsync();
      refreshMessages();
      refreshUsageSnapshots();
      // then poll: roster 15s, tasks 3s, messages 5s, usage 15s (each fetch
      // timeout-guarded; usage rides the roster cadence per audit R3 #3)
      timers.push(setInterval(refreshMessages, 5000));
      timers.push(setInterval(refreshTasksAsync, 3000));
      timers.push(setInterval(refreshProfilesAsync, 15000));
      timers.push(setInterval(refreshUsageSnapshots, USAGE_POLL_MS));
    }

    function start() {
      if (!started) startPolling();
    }

    return {
      adapter: 'hermes',
      // Cached-array contract: synchronous returns, non-blocking refreshes.
      roster: function () {
        if (!roster.length && !profilesInFlight) refreshProfilesAsync();
        return roster;
      },
      tasks: function () {
        if (!tasksInFlight) refreshTasksAsync();
        return tasks;
      },
      messages: function () {
        if (!refreshing) refreshMessages();
        return feed;
      },
      createTask: createTask,
      assign: assign,
      talk: talk,
      // v2 telemetry (audit P8): inject a contract event THROUGH the bus so
      // it is stamped like any producer emit (debug hooks, QA harnesses).
      emit: function (ev) { bus.emit(ev); },
      subscribe: function (fn) { return bus.subscribe(fn); },
      start: start,
      getMode: function () { return bus.getMode(); },
      getApiStatus: function () {
        return { reachable: apiStatus.reachable, reason: apiStatus.reason, at: apiStatus.at };
      },
      getState: function () {
        return {
          adapter: 'hermes', base: base, mode: bus.getMode(), api: apiStatus,
          roster: roster, tasks: tasks, messages: feed, knownSessions: knownSessions
        };
      }
    };
  }

  // ---- factory + default instance ----
  // Resolve the session/source token from the frame chain: the plugin iframe's
  // own window, then the dashboard parent (same-origin), then the top frame.
  function discoverToken() {
    try {
      var q = String((global.location && global.location.search) || '');
      var m = /[?&]token=([^&]+)/.exec(q);
      if (m) return decodeURIComponent(m[1]);
    } catch (e) { /* ignore */ }
    var seen = {};
    var frame = global;
    for (var guard = 0; frame && guard < 4 && !seen[frame]; guard++) {
      seen[frame] = true;
      var own = frame.HERMES_DASHBOARD_SESSION_TOKEN || frame.__HERMES_SESSION_TOKEN__;
      if (own) return own;
      frame = (frame.parent && frame.parent !== frame) ? frame.parent : null;
    }
    return '';
  }

  function create(options) {
    options = options || {};
    var discovered = discoverToken();
    // ?source=simulated (or window.HERMES_SOURCE_ADAPTER) is the ONLY way to
    // select the offline fixture/demo adapter explicitly. Absent that, live
    // `hermes` wins whenever the page is served by the dashboard.
    var sourceParam = '';
    try {
      var q = String((global.location && global.location.search) || '');
      var qm = /[?&]source=([^&]+)/.exec(q);
      if (qm) sourceParam = qm[1];
    } catch (e) { /* ignore */ }
    var requested = options.adapter || global.HERMES_SOURCE_ADAPTER || sourceParam || '';
    // Live adapter is the default whenever the page is served by the dashboard
    // (a /dashboard-plugins/... or /plugins/... path) or a session token is in
    // scope. The simulated fixture is ONLY an explicit offline/demo choice.
    var embedded = false;
    try {
      var p = String((global.location && global.location.pathname) || '');
      embedded = p.indexOf('/dashboard-plugins/') === 0 || p.indexOf('/plugins/') === 0;
    } catch (e) { /* ignore */ }
    var adapterName = requested || ((embedded || discovered) ? 'hermes' : DEFAULT_ADAPTER);
    // The fixture is fetched ONLY for the simulated adapter. Live mode never
    // touches it, so nothing demo leaks into the real dashboard UI. The fetch
    // is ASYNC: the adapter builds instantly from the inline FALLBACK (identical
    // content) and adopts the fixture via bridge.roster when it lands.
    if (adapterName === 'simulated') {
      var fixtureUrl = options.fixtureUrl || global.HERMES_SOURCE_FIXTURE || DEFAULT_FIXTURE;
      var sim = SimulatedAdapter(null);
      loadFixtureAsync(fixtureUrl).then(function (doc) { if (doc) sim.adoptFixture(doc); });
      return sim;
    }
    return HermesAdapter({
      base: options.base || global.HERMES_API_BASE || DEFAULT_BASE,
      statusOrigin: options.statusOrigin,
      user: options.user, pass: options.pass,
      sessionToken: options.sessionToken || discovered
    });
  }

  var current = global.source || create();
  if (!global.source) global.source = current;
  global.OfficeSource = { create: create, current: function () { return global.source; } };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create, envelope: envelope };
  }
})(typeof window !== 'undefined' ? window : this);