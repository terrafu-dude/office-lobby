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
 *
 * Events use the envelope { type, ts, data } (ts = epoch ms) defined in
 * docs/CONTRACT.md. Configuration is read from globals so a future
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

    // Synchronous GET (same seam as loadFixture) so the scene's FIRST call to
    // roster()/tasks() can serve real data immediately. Returns parsed JSON or
    // null on any failure.
    function syncGet(url) {
      try {
        if (typeof XMLHttpRequest === 'undefined') return null;
        var xhr = new XMLHttpRequest();
        xhr.open('GET', statusOrigin + url, false);
        xhr.withCredentials = true;
        var h = buildHeaders();
        for (var k in h) xhr.setRequestHeader(k, h[k]);
        xhr.send(null);
        if (xhr.status < 200 || xhr.status >= 300) return null;
        return JSON.parse(xhr.responseText);
      } catch (e) {
        if (typeof XMLHttpRequest !== 'undefined' && e && e.message) {
          console.warn('[source] GET ' + url + ' failed: ' + e.message);
        }
        return null;
      }
    }

    // Async GET for the polling paths. Returns Promise<parsed|null>.
    function getJSON(url) {
      if (typeof fetch !== 'function') return Promise.resolve(syncGet(url));
      return fetch(statusOrigin + url, {
        method: 'GET', credentials: 'include', headers: buildHeaders()
      }).then(function (r) {
        if (!r.ok) return null;
        return r.json().catch(function () { return null; });
      }).catch(function () { return null; });
    }

    function goReal() {
      if (bus.getMode() === 'real') return;
      bus.setMode('real');
      bus.emit(envelope('bridge.mode', { mode: 'real' }));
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
    function refreshProfiles() {
      var d = syncGet(base + '/' + PROFILES_PATH);
      if (d && Array.isArray(d.profiles) && d.profiles.length) {
        roster = agentsFromProfiles(d);
        if (roster.length) goReal();
        return true;
      }
      return false;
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
          latest_summary: t.latest_summary
        }
      };
    }
    function refreshTasks() {
      var d = syncGet(base + '/' + KANBAN_BASE + '/board');
      var live = [];
      if (d && Array.isArray(d.columns)) {
        d.columns.forEach(function (col) {
          (col.tasks || []).forEach(function (t) { live.push(fromHermesTask(t)); });
        });
        tasks.splice(0, tasks.length);
        for (var i = 0; i < live.length; i++) tasks.push(live[i]);
        if (d.columns.length) goReal();
        return true;
      }
      return false;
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
    // Poll every profile's recent sessions, fetch their latest messages, build
    // the feed (most recent active first, capped), newest feed first.
    var refreshing = false;
    function refreshMessages() {
      if (refreshing) return;
      refreshing = true;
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
        var detailJobs = picked.map(function (s) {
          return getJSON(base + '/' + SESSIONS_PATH + '/' + encodeURIComponent(s._pid) +
            '/messages?profile=' + encodeURIComponent(s.profile))
            .then(function (d) {
              s._messages = (d && d.messages) || [];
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

    // ---- live commands (POST / PATCH to the real board) ----
    function findTaskById(id) {
      for (var i = 0; i < tasks.length; i++) if (String(tasks[i].id) === String(id)) return tasks[i];
      return null;
    }
    function kanbanRequest(method, suffix, body) {
      try {
        if (typeof XMLHttpRequest === 'undefined') return null;
        var xhr = new XMLHttpRequest();
        xhr.open(method, base + '/' + KANBAN_BASE + suffix, false);
        xhr.withCredentials = true;
        var h = buildHeaders({ 'Content-Type': 'application/json' });
        var t = sessionToken;
        if (t) h['Authorization'] = 'Bearer ' + t;
        for (var k in h) xhr.setRequestHeader(k, h[k]);
        xhr.send(body !== undefined ? JSON.stringify(body) : null);
        if (xhr.status < 200 || xhr.status >= 300) return null;
        return JSON.parse(xhr.responseText);
      } catch (e) {
        return null;
      }
    }
    function createTask(input) {
      input = input || {};
      var payload = { title: (input.title || '').trim() || 'Untitled task' };
      if (input.who && input.who !== 'unassigned') payload.assignee = input.who;
      if (input.body) payload.body = input.body;
      var d = kanbanRequest('POST', '/tasks', payload);
      if (!d || !d.task) {
        var f = { id: input.id != null ? input.id : Date.now(), title: payload.title, who: input.who || 'unassigned', status: 'todo', col: 'todo', startedAt: input.startedAt || null };
        tasks.push(f);
        bus.emit(envelope('task.created', { id: f.id, title: f.title, who: f.who, col: 'todo' }));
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
      if (cur) { cur.who = t.who; cur.col = t.col; cur.status = t.status; cur.startedAt = t.startedAt; cur.real = t.real; t = cur; }
      else tasks.push(t);
      bus.emit(envelope('task.assigned', { id: t.id, who: t.who }));
      return t;
    }
    function talk(profile, text) {
      if (!profile || !text) return Promise.resolve(false);
      bus.emit(envelope('thinking.delta', { name: profile, text: '⚡ ' + text }));
      var path = (global && global.HERMES_TALK_PATH) || '/api/chat';
      try {
        if (typeof fetch === 'function' && sessionToken) {
          return fetch(statusOrigin + path, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + sessionToken },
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

    function startPolling() {
      if (started) return;
      started = true;
      // immediate first pass (sync where possible so the first render is real)
      refreshProfiles();
      refreshTasks();
      refreshMessages();
      // then poll: roster 15s, tasks 3s, messages 5s
      timers.push(setInterval(refreshMessages, 5000));
      timers.push(setInterval(refreshTasks, 3000));
      timers.push(setInterval(refreshProfiles, 15000));
    }

    function start() {
      if (!started) startPolling();
    }

    return {
      adapter: 'hermes',
      roster: function () { if (!roster.length) refreshProfiles(); return roster; },
      tasks: function () { refreshTasks(); return tasks; },
      messages: function () { refreshMessages(); return feed; },
      createTask: createTask,
      assign: assign,
      talk: talk,
      subscribe: function (fn) { return bus.subscribe(fn); },
      start: start,
      getMode: function () { return bus.getMode(); },
      getState: function () {
        return { adapter: 'hermes', base: base, mode: bus.getMode(), roster: roster, tasks: tasks, messages: feed, knownSessions: knownSessions };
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
    // touches it, so nothing demo leaks into the real dashboard UI.
    if (adapterName === 'simulated') {
      var fixtureUrl = options.fixtureUrl || global.HERMES_SOURCE_FIXTURE || DEFAULT_FIXTURE;
      return SimulatedAdapter(loadFixture(fixtureUrl));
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