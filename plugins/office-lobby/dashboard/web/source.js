/* Hermes Office — data source adapter layer.
 *
 * One interface, two implementations (see docs/CONTRACT.md):
 *   - simulated : replays fixtures/hermes-sample.json offline (default)
 *   - hermes    : fetch stubs against the live Hermes dashboard (D2+)
 *
 * The scene (app.js) reads ALL office data and events through this layer, so
 * milestones D1–D5 never have to touch the 3D/game code beyond what it
 * already consumes here.
 *
 * Public interface (exposed as `window.source`):
 *   roster()               -> Array<{name, role, color?, skin?, sysop?}>
 *   tasks()                -> Array<{id, title, who, col, startedAt?}>
 *   messages()             -> Array<{from, to, text, at?}>
 *   createTask(input)      -> task        (mutates + emits task.created)
 *   assign(taskId, who)    -> task|null   (mutates + emits task.assigned)
 *   talk(profile, text)    -> Promise     (emits thinking.delta + message.delta)
 *   subscribe(fn)          -> unsubscribe (replays current bridge.mode)
 *   start()   getMode()    getState()
 *
 * Events use the envelope { type, ts, data } (ts = epoch ms) defined in
 * docs/CONTRACT.md. Configuration is read from globals so a future
 * dashboard build can switch adapters without editing this file:
 *   window.HERMES_SOURCE_ADAPTER   'simulated' | 'hermes'
 *   window.HERMES_SOURCE_FIXTURE   fixture URL       (default fixtures/hermes-sample.json)
 *   window.HERMES_API_BASE         hermes API base   (default '/api')
 */
(function (global) {
  'use strict';

  var DEFAULT_FIXTURE = 'fixtures/hermes-sample.json';
  var DEFAULT_ADAPTER = 'simulated';
  var DEFAULT_BASE = '/api';
  var REPLAY_GAP_MS = 1500; // pace between fixture events on replay

  // Fallback snapshot so the page still renders if the fixture cannot be
  // fetched (e.g. file:// or an offline/instrumented environment).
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
    return {
      getMode: function () { return mode; },
      setMode: function (m) { mode = m; },
      emit: function (ev) {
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

  // Synchronously load the fixture so it is in memory before app.js builds
  // the scene. Same-origin static file served alongside the page.
  function loadFixture(url) {
    if (typeof XMLHttpRequest === 'undefined') return null; // e.g. node --check / non-browser
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url, false);
      xhr.send(null);
      if (xhr.status >= 200 && xhr.status < 300) return JSON.parse(xhr.responseText);
      console.warn('[source] fixture ' + url + ' -> HTTP ' + xhr.status + '; using inline fallback');
    } catch (e) {
      console.warn('[source] failed to load fixture ' + url + ': ' + e.message);
    }
    return null;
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

    function start() {
      if (started) return;
      started = true;
      bus.setMode('simulated');
      bus.emit(envelope('bridge.mode', { mode: 'simulated' }));
      if (!events.length) return;
      var idx = 0;
      (function step() {
        var ev = events[idx++];
        if (!ev) { timer = null; return; }
        // rebase fixture offset -> epoch ms at time of emission
        bus.emit(envelope(ev.type, ev.data || {}, Date.now() + Number(ev.ts || 0)));
        if (idx < events.length) timer = setTimeout(step, REPLAY_GAP_MS);
      })();
    }

    function stop() { if (timer) { clearTimeout(timer); timer = null; } }

    // auto-start on construction so the office comes alive immediately
    start();

    return {
      adapter: 'simulated',
      roster: function () { return roster; },
      tasks: function () { return tasks; },
      messages: function () { return messages; },
      createTask: createTask,
      assign: assign,
      talk: talk,
      subscribe: function (fn) { return bus.subscribe(fn); },
      start: start,
      stop: stop,
      getMode: function () { return bus.getMode(); },
      getState: stashState
    };
  }

  // ---- hermes adapter: real endpoints (D2: roster from GET /api/status) ----
  // Keeps the same interface so app.js is agnostic. roster() reads the local
  // Hermes dashboard /api/status (basic auth + session token) and maps the
  // returned profiles to agents; when the dashboard is unreachable it keeps the
  // fixture/inline snapshot as the simulated fallback.
  var STATUS_PATH = '/api/status';
  // Same-origin: the app is served BY the dashboard, so /api/status and
  // /api/plugins/kanban resolve against the dashboard that embedded it.
  // Override for a remote gateway with window.HERMES_DASHBOARD_ORIGIN.
  var STATUS_ORIGIN = '';
  var KANBAN_BASE = '/api/plugins/kanban';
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

  // Human role label from a profile name (D2 says role/accent may later come from
  // SOUL/config; fall back to the profile name itself, title-cased).
  function roleForProfileName(name) {
    if (!name) return 'Agent';
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  // D2 state mapping: busy (active) session -> 'desk', idle -> 'lobby',
  // parked/no session -> 'roamer'. /api/status exposes per-profile busy only via
  // the namespaced <profile>:<platform> platform states; its top-level counts are
  // global, so idle is the default for a profile with no live platform entry.
  function zoneForProfile(name, status) {
    if (!status || typeof status !== 'object') return 'lobby';
    var parked = status.parked_profiles;
    if (Array.isArray(parked) && parked.indexOf(name) >= 0) return 'roamer';
    var plats = status.gateway_platforms;
    if (plats && typeof plats === 'object') {
      var key = name + ':';
      var live = { connected: true, running: true, ok: true };
      for (var k in plats) {
        if (k.indexOf(key) !== 0) continue;
        var st = String(((plats[k] || {}).state) || ((plats[k] || {}).status) || '').toLowerCase();
        if (live[st]) return 'desk';
      }
    }
    return 'lobby';
  }

  function HermesAdapter(opts) {
    var doc = (opts && opts.doc) || null;
    var base = (opts && opts.base) || (global.HERMES_API_BASE) || DEFAULT_BASE;
    var statusOrigin = (opts && opts.statusOrigin) || (global.HERMES_DASHBOARD_ORIGIN) || STATUS_ORIGIN;
    var user = (opts && opts.user) || DASHBOARD_USER;
    var pass = (opts && opts.pass) || DASHBOARD_PASS;
    var sessionToken = (opts && opts.sessionToken) ||
      (global.HERMES_DASHBOARD_SESSION_TOKEN) || '';
    var snap = doc || FALLBACK;
    var roster = cloneArray(snap.roster);
    var tasks = cloneArray(snap.tasks).map(function (t) {
      t.startedAt = (t.startedAt == null || t.startedAt === null) ? null : Date.now() + Number(t.startedAt);
      return t;
    });
    var messages = cloneArray(snap.messages);
    var bus = makeBus('simulated');
    var lastStatus = null;

    function stub(name) {
      console.info('[source] hermes adapter: ' + name + ' -> fetch(' + base + '/…) is a D3+ stub; serving fixture data offline');
    }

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

    // Map a /api/status body to roster agents. profiles (array of names) is the
    // authoritative fleet; gateway_shared_with is a same-list fallback.
    function agentsFromStatus(status) {
      var names = (Array.isArray(status.profiles) && status.profiles.length)
        ? status.profiles
        : (Array.isArray(status.gateway_shared_with) ? status.gateway_shared_with : null);
      if (!Array.isArray(names) || !names.length) return null;
      return names.filter(function (n) { return typeof n === 'string' && n; }).map(function (n, i) {
        var palette = PROFILE_PALETTE[i % PROFILE_PALETTE.length];
        var agent = {
          name: n,
          role: roleForProfileName(n),
          color: palette.color,
          skin: palette.skin,
          zone: zoneForProfile(n, status)
        };
        if (n === 'sysop') agent.sysop = true;
        return agent;
      });
    }

    // Fetch /api/status synchronously (same pattern as loadFixture) so roster()
    // can serve real profiles on the scene's first call. Unreachable / error ->
    // keep the snapshot and stay in simulated mode.
    function refreshRoster() {
      try {
        if (typeof XMLHttpRequest === 'undefined') return false; // e.g. node --check
        var xhr = new XMLHttpRequest();
        xhr.open('GET', statusOrigin + STATUS_PATH, false);
        xhr.withCredentials = true;
        xhr.setRequestHeader('Authorization', 'Basic ' + b64(user + ':' + pass));
        if (sessionToken) {
          xhr.setRequestHeader('X-Hermes-Session-Token', sessionToken);
        }
        xhr.send(null);
        if (xhr.status < 200 || xhr.status >= 300) {
          console.warn('[source] hermes /api/status -> HTTP ' + xhr.status + '; using simulated roster');
          bus.setMode('simulated');
          return false;
        }
        lastStatus = JSON.parse(xhr.responseText);
        var live = agentsFromStatus(lastStatus) || null;
        if (live) {
          roster = live;
          bus.setMode('real');
          bus.emit(envelope('bridge.mode', { mode: 'real' }));
          console.info('[source] hermes adapter: roster connected — ' + roster.length + ' profile(s) from /api/status');
          return true;
        }
        bus.setMode('simulated');
        return false;
      } catch (e) {
        // Cross-origin from a non-dashboard origin, dashboard down, or bad body.
        bus.setMode('simulated');
        if (typeof XMLHttpRequest !== 'undefined') {
          console.warn('[source] hermes /api/status unreachable: ' + e.message + '; using simulated roster');
        }
        return false;
      }
    }

    // ---- real kanban board (D3) ------------------------------------------
    // Same sync-XHR seam as roster() so tasks() serves the real board on the
    // scene's first call. Hermes statuses map to the office's 3 columns
    // (todo/doing/done); wire timestamps are epoch SECONDS, the office expects
    // epoch ms, so startedAt is rebased *1000.
    function officeColFor(hermesStatus) {
      var s = String(hermesStatus || 'todo');
      if (s === 'done' || s === 'archived') return 'done';
      if (s === 'running' || s === 'blocked' || s === 'review') return 'doing';
      return 'todo'; // todo, triage, scheduled, ready, unknown
    }
    function fromHermesTask(t) {
      var started = (t && (t.current_run_started_at || t.started_at || t.created_at)) || null;
      var office = {
        id: t.id,
        title: t.title || 'Untitled task',
        who: t.assignee || 'unassigned',
        col: officeColFor(t.status),
        startedAt: (officeColFor(t.status) === 'todo') ? null : (started ? Number(started) * 1000 : null)
      };
      // Keep the real Hermes fields for the card-detail drawer (app.js reads
      // this when a card is clicked) and for paper→task-id binding.
      office.real = {
        status: t.status, assignee: t.assignee, priority: t.priority, body: t.body,
        created_at: t.created_at, started_at: t.started_at, completed_at: t.completed_at,
        latest_summary: t.latest_summary
      };
      return office;
    }
    // One authenticated sync request. Returns parsed JSON, or null on any
    // failure (drops to simulated fallback). Auth matches what the deployment
    // gate expects: the provisioned session token as a Bearer credential (the
    // kanban plugin routes are cookie/bearer-gated, unlike public /api/status),
    // keeping the legacy basic-auth + X-Hermes-Session-Token header too.
    function token() { return sessionToken || ''; }
    function kanbanRequest(method, suffix, body) {
      try {
        if (typeof XMLHttpRequest === 'undefined') return null;
        var xhr = new XMLHttpRequest();
        xhr.open(method, statusOrigin + KANBAN_BASE + suffix, false);
        xhr.withCredentials = true;
        var t = token();
        if (t) xhr.setRequestHeader('Authorization', 'Bearer ' + t);
        else xhr.setRequestHeader('Authorization', 'Basic ' + b64(user + ':' + pass));
        if (sessionToken) xhr.setRequestHeader('X-Hermes-Session-Token', sessionToken);
        if (body !== undefined) xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.send(body !== undefined ? JSON.stringify(body) : null);
        if (xhr.status < 200 || xhr.status >= 300) {
          console.warn('[source] kanban ' + method + ' ' + suffix + ' -> HTTP ' + xhr.status + '; simulated fallback');
          // Don't downgrade bridge.mode here — roster connectivity owns it.
          return null;
        }
        return JSON.parse(xhr.responseText);
      } catch (e) {
        // Don't downgrade bridge.mode here — roster connectivity owns it.
        if (typeof XMLHttpRequest !== 'undefined') {
          console.warn('[source] kanban ' + method + ' unreachable: ' + e.message + '; simulated fallback');
        }
        return null;
      }
    }
    function findTaskById(id) {
      for (var i = 0; i < tasks.length; i++) if (String(tasks[i].id) === String(id)) return tasks[i];
      return null;
    }
    // Refresh the live board into the stable `tasks` array (same object, so the
    // scene's captured reference sees updates). Returns true when real board
    // took over; false keeps the snapshot/previous state and marks simulated.
    function refreshTasks() {
      var d = kanbanRequest('GET', '/board');
      if (!d) return false;
      var live = [];
      (d.columns || []).forEach(function (col) {
        (col.tasks || []).forEach(function (t) { live.push(fromHermesTask(t)); });
      });
      tasks.splice(0, tasks.length);
      for (var i = 0; i < live.length; i++) tasks.push(live[i]);
      bus.setMode('real');
      bus.emit(envelope('bridge.mode', { mode: 'real' }));
      return true;
    }

    function createTask(input) {
      input = input || {};
      var payload = { title: (input.title || '').trim() || 'Untitled task' };
      if (input.who && input.who !== 'unassigned') payload.assignee = input.who;
      if (input.body) payload.body = input.body;
      var d = kanbanRequest('POST', '/tasks', payload);
      if (!d || !d.task) {
        // fallback: mirror the simulated adapter's local create
        var f = { id: input.id != null ? input.id : Date.now(), title: payload.title, who: input.who || 'unassigned', col: input.col || 'todo', startedAt: input.startedAt || null };
        tasks.push(f);
        bus.emit(envelope('task.created', { id: f.id, title: f.title, who: f.who, col: f.col }));
        return f;
      }
      if (!findTaskById(d.task.id)) tasks.push(fromHermesTask(d.task));
      var t = fromHermesTask(d.task);
      bus.emit(envelope('task.created', { id: t.id, title: t.title, who: t.who, col: t.col }));
      return t;
    }
    function assign(id, who) {
      var d = kanbanRequest('PATCH', '/tasks/' + encodeURIComponent(String(id)), { assignee: who || null });
      if (!d || !d.task) {
        var t = findTaskById(id);
        if (!t) return null;
        t.who = who;
        bus.emit(envelope('task.assigned', { id: t.id, who: who }));
        return t;
      }
      var t = fromHermesTask(d.task);
      var cur = findTaskById(t.id);
      if (cur) { cur.who = t.who; cur.col = t.col; cur.startedAt = t.startedAt; cur.real = t.real; t = cur; }
      else tasks.push(t);
      bus.emit(envelope('task.assigned', { id: t.id, who: t.who }));
      return t;
    }
    function talk(profile, text) {
      if (!profile || !text) return Promise.resolve(false);
      // D4: send a real instruction to the profile's session. The exact
      // profile-turn route is deployment-specific, so it is configurable:
      //   window.HERMES_TALK_PATH   default '/api/chat'
      // Body: { profile, message }. Falls back to a visible offline ack.
      var path = (global && global.HERMES_TALK_PATH) || '/api/chat';
      bus.emit(envelope('thinking.delta', { name: profile, text: '⚡ ' + text }));
      try {
        if (typeof fetch === 'function' && sessionToken) {
          return fetch(statusOrigin + path, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + sessionToken
            },
            body: JSON.stringify({ profile: profile, message: text })
          }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json().catch(function () { return {}; });
          }).then(function (d) {
            var reply = (d && (d.reply || d.text || d.message)) || 'sent';
            bus.emit(envelope('message.delta', { from: profile, to: 'you', text: String(reply).slice(0, 400) }));
            return true;
          }).catch(function (e) {
            console.warn('[source] talk ' + path + ' failed: ' + e.message + '; offline ack');
            bus.emit(envelope('message.delta', { from: profile, to: 'you', text: 'ack (offline — talk endpoint not wired)' }));
            return false;
          });
        }
      } catch (e) { /* fall through to the ack below */ }
      setTimeout(function () { bus.emit(envelope('message.delta', { from: profile, to: 'you', text: 'ack (offline adapter stub).' })); }, 600);
      return Promise.resolve(false);
    }
    // ---- live event bridge (D5) --------------------------------------------
    // Subscribe to the dashboard WebSocket so scene updates are event-driven.
    // Falls back to polling when the socket is unavailable (offline, no token,
    // or a drop), and reconnects with exponential backoff.
    var ws = null;
    var wsRetry = 0;
    var pollTimer = null;
    var reconnectTimer = null;
    var OFFICE_EVENTS = {
      'agent.state': 1, 'agent.context': 1, 'context.update': 1,
      'task.created': 1, 'task.started': 1, 'task.completed': 1, 'task.assigned': 1,
      'message.delta': 1, 'thinking.delta': 1, 'reasoning.delta': 1, 'tool.start': 1
    };
    function wsUrl() {
      if (!sessionToken) return null;
      var proto = (String(statusOrigin).indexOf('https') === 0) ? 'wss:' : 'ws:';
      var host = String(statusOrigin).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      return proto + '//' + host + '/api/ws?token=' + encodeURIComponent(sessionToken);
    }
    // Tolerant mapper: accept {type,data}, {kind,payload} or a data.type shape.
    function mapServerEvent(msg) {
      if (!msg || typeof msg !== 'object') return null;
      var t = msg.type || msg.kind || (msg.data && msg.data.type) || '';
      if (!OFFICE_EVENTS[t]) return null;
      return envelope(t, msg.data || msg.payload || {}, msg.ts || Date.now());
    }
    function startPolling() {
      if (pollTimer) return;
      pollTimer = setInterval(function () { refreshRoster(); refreshTasks(); }, 15000);
    }
    function connectBridge() {
      if (typeof WebSocket === 'undefined') { startPolling(); return; }
      var url = wsUrl();
      if (!url) { startPolling(); return; }
      try { ws = new WebSocket(url); } catch (e) { startPolling(); return; }
      ws.onopen = function () {
        wsRetry = 0;
        bus.setMode('real');
        bus.emit(envelope('bridge.mode', { mode: 'real' }));
        console.info('[source] hermes bridge: websocket connected');
      };
      ws.onmessage = function (ev) {
        var msg = null;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        var mapped = mapServerEvent(msg);
        if (mapped) bus.emit(mapped);
      };
      ws.onclose = function () {
        ws = null;
        // The socket is only the live feed. Keep whatever the data layer
        // reports (roster/tasks set 'real' when they reach the dashboard);
        // polling keeps the board fresh while the socket is down.
        startPolling();
        var delay = Math.min(30000, 1000 * Math.pow(2, wsRetry++));
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectBridge, delay);
      };
      ws.onerror = function () { try { if (ws) ws.close(); } catch (e) { /* noop */ } };
    }

    function start() {
      if (!bus.getMode() || bus.getMode() === 'simulated') {
        bus.setMode('simulated');
      }
      refreshRoster();
      refreshTasks();
      connectBridge();
    }

    return {
      adapter: 'hermes',
      roster: function () { if (!lastStatus) refreshRoster(); return roster; },
      tasks: function () { refreshTasks(); return tasks; },
      messages: function () { return messages; },
      createTask: createTask,
      assign: assign,
      talk: talk,
      subscribe: function (fn) { return bus.subscribe(fn); },
      start: start,
      getMode: function () { return bus.getMode(); },
      getState: function () {
        return { adapter: 'hermes', base: base, mode: bus.getMode(), roster: roster, tasks: tasks, messages: messages };
      }
    };
  }

  // ---- factory + default instance ----
  // Resolve the session/source token from the frame chain: the plugin iframe's
  // own window, then the dashboard parent (same-origin), then the top frame.
  // The dashboard SPA exposes the token at window.__HERMES_SESSION_TOKEN__; the
  // standalone / harness path reads window.HERMES_DASHBOARD_SESSION_TOKEN.
  function discoverToken() {
    // Desktop host passes ?token=... on the iframe URL.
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
    // When loaded inside the dashboard with a session token available on a
    // parent frame, default to the live hermes adapter; otherwise stay
    // simulated (fully offline) unless an explicit adapter was requested.
    var discovered = discoverToken();
    var requested = options.adapter || global.HERMES_SOURCE_ADAPTER || '';
    // Embedded in the dashboard? /api/status is public, so real data needs no
    // token — default to the live adapter whenever we are served from a
    // dashboard plugin path. Standalone / file:// stays simulated.
    var embedded = false;
    try {
      var p = String((global.location && global.location.pathname) || '');
      embedded = p.indexOf('/dashboard-plugins/') === 0 || p.indexOf('/plugins/') === 0;
    } catch (e) { /* ignore */ }
    var adapterName = requested || ((embedded || discovered) ? 'hermes' : DEFAULT_ADAPTER);
    var fixtureUrl = options.fixtureUrl || global.HERMES_SOURCE_FIXTURE || DEFAULT_FIXTURE;
    var doc = loadFixture(fixtureUrl);
    if (adapterName === 'hermes') {
      return HermesAdapter({
        doc: doc,
        base: options.base || global.HERMES_API_BASE || DEFAULT_BASE,
        statusOrigin: options.statusOrigin,
        user: options.user, pass: options.pass,
        sessionToken: options.sessionToken || discovered
      });
    }
    return SimulatedAdapter(doc);
  }

  var current = global.source || create();
  if (!global.source) global.source = current;
  global.OfficeSource = { create: create, current: function () { return global.source; } };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create: create, envelope: envelope };
  }
})(typeof window !== 'undefined' ? window : this);
