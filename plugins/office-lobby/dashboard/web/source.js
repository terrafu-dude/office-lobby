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
  var STATUS_ORIGIN = 'http://127.0.0.1:9120';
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

    function createTask(input) {
      stub('createTask');
      input = input || {};
      var t = { id: input.id != null ? input.id : Date.now(), title: input.title || 'Untitled task', who: input.who || 'unassigned', col: input.col || 'todo', startedAt: input.startedAt || null };
      tasks.push(t);
      bus.emit(envelope('task.created', { id: t.id, title: t.title, who: t.who, col: t.col }));
      return t;
    }
    function assign(id, who) {
      stub('assign');
      var t = null;
      for (var i = 0; i < tasks.length; i++) if (tasks[i].id === id) { t = tasks[i]; break; }
      if (!t) return null;
      t.who = who;
      bus.emit(envelope('task.assigned', { id: t.id, who: who }));
      return t;
    }
    function talk(profile, text) {
      stub('talk');
      if (!profile || !text) return Promise.resolve(false);
      bus.emit(envelope('thinking.delta', { name: profile, text: '⚡ ' + text }));
      setTimeout(function () { bus.emit(envelope('message.delta', { from: profile, to: 'you', text: 'ack (offline adapter stub).' })); }, 900);
      return Promise.resolve(true);
    }
    function start() {
      if (!bus.getMode() || bus.getMode() === 'simulated') {
        bus.setMode('simulated');
      }
      refreshRoster();
    }

    return {
      adapter: 'hermes',
      roster: function () { if (!lastStatus) refreshRoster(); return roster; },
      tasks: function () { return tasks; },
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
  function create(options) {
    options = options || {};
    var adapterName = options.adapter || global.HERMES_SOURCE_ADAPTER || DEFAULT_ADAPTER;
    var fixtureUrl = options.fixtureUrl || global.HERMES_SOURCE_FIXTURE || DEFAULT_FIXTURE;
    var doc = loadFixture(fixtureUrl);
    if (adapterName === 'hermes') {
      return HermesAdapter({
        doc: doc,
        base: options.base || global.HERMES_API_BASE || DEFAULT_BASE,
        statusOrigin: options.statusOrigin,
        user: options.user, pass: options.pass, sessionToken: options.sessionToken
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
