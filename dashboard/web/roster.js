window.OL = window.OL || {};
OL.roster = (function () {
  'use strict';

  let agents = null;
  let roleColorFor = null, sfx = null, stateBucket = null;
  let openMenu = null, focusAgent = null, setBubble = null;
  let getSelectedAgent = null, syncRailNav = null, cssHex = null, railOn = null;
  let spawnAgent = null, despawnAgent = null, popBlockedAgents = null;
  let sysopNameFor = null, setAgentDefs = null, setSysopName = null;
  let updateTaskPapers = null;

  let messages = [];

  function init(deps) {
    agents = deps.agents;
    roleColorFor = deps.roleColorFor; sfx = deps.sfx;
    stateBucket = deps.stateBucket;
    openMenu = deps.openMenu; focusAgent = deps.focusAgent;
    setBubble = deps.setBubble;
    getSelectedAgent = deps.getSelectedAgent; syncRailNav = deps.syncRailNav;
    cssHex = deps.cssHex; railOn = deps.railOn;
    spawnAgent = deps.spawnAgent; despawnAgent = deps.despawnAgent;
    popBlockedAgents = deps.popBlockedAgents;
    sysopNameFor = deps.sysopNameFor;
    setAgentDefs = deps.setAgentDefs; setSysopName = deps.setSysopName;
    updateTaskPapers = deps.updateTaskPapers;
    messages = (window.source && window.source.messages && window.source.messages()) || [];
  }

  // ---------- Live roster sync (bridge.roster) ----------
  // Agents are built once from the initial roster; when the source adapter
  // delivers a CHANGED roster (late-arriving /api/profiles data, profile
  // add/remove), this diffs and spawns/despawns agents without a reload.
  function syncAgentsToRoster(defs) {
    const next = (defs || []).filter(d => d && d.name);
    if (!next.length) return; // empty roster = honest empty state, never a wipe
    const have = new Set(agents.map(a => a.def.name));
    let changed = false;
    for (let i = agents.length - 1; i >= 0; i--) {
      // Personas are not roster members: they survive every roster CHANGED
      // diff (persona-walkto spec, gap G4) — a roster update must never
      // despawn the user entity. (A roster profile sharing the persona's
      // name also won't double-spawn: the persona holds the name in `have`.)
      if (agents[i].def.persona) continue;
      if (!next.some(d => d.name === agents[i].def.name)) {
        despawnAgent(agents[i]);
        agents.splice(i, 1);
        changed = true;
      }
    }
    next.forEach(d => {
      if (have.has(d.name)) return;
      agents.push(spawnAgent(d, agents.length));
      changed = true;
    });
    if (!changed) return;
    // re-index picking (userData.agentIndex) + seat indices after the diff
    agents.forEach((a, i) => { a.mesh.userData.agentIndex = i; a.seatIndex = i; });
    const defs2 = agents.map(a => a.def);
    setAgentDefs(defs2);
    setSysopName(sysopNameFor(defs2));
    popBlockedAgents();
    buildRoster();            // rebuild the DOM roster strip
    buildAgentEmptyRoster();  // keep the empty-state roster helper in sync
    updateTaskPapers();       // re-bind task papers to the new agent set
  }

  // ---------- Roster strip (role-coloured dot + name + state) ----------
  // Built once; states refresh every frame. Clicking an entry focuses the
  // agent and opens the Agent tab.
  const rosterEls = new Map();
  function buildRoster() {
    const roster = document.getElementById('roster');
    if (!roster) return;
    roster.replaceChildren();
    rosterEls.clear();
    agents.forEach(a => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'r-item';
      b.dataset.name = a.def.name;
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = '#' + ('000000' + roleColorFor(a.def).toString(16)).slice(-6);
      const nm = document.createElement('span');
      nm.textContent = a.def.name;
      const st = document.createElement('span');
      st.className = 'st';
      b.appendChild(dot); b.appendChild(nm); b.appendChild(st);
      b.addEventListener('click', () => { sfx('select'); openMenu(a); focusAgent(a, true); });
      roster.appendChild(b);
      rosterEls.set(a.def.name, { b, st });
    });
  }
  function updateRosterStates() {
    if (!rosterEls.size) return;
    const selected = getSelectedAgent();
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      const els = rosterEls.get(a.def.name);
      if (!els) continue;
      els.st.textContent = stateBucket(a.state, a);
      els.b.classList.toggle('selected', a === selected);
    }
  }
  function updateRosterSelection() {
    const roster = document.getElementById('roster');
    if (!roster) return;
    const selected = getSelectedAgent();
    agents.forEach(a => {
      const b = roster.querySelector('.r-item[data-name="' + a.def.name + '"]');
      if (b) b.classList.toggle('selected', a === selected);
    });
  }

  // Agent-tab empty state: a compact "pick a person" roster.
  function buildAgentEmptyRoster() {
    const list = document.getElementById('agent-empty-list');
    if (!list) return;
    list.replaceChildren();
    agents.forEach(a => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ae-item sel-row';
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = '#' + ('000000' + roleColorFor(a.def).toString(16)).slice(-6);
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = a.def.name;
      b.appendChild(dot); b.appendChild(nm);
      b.addEventListener('click', () => { sfx('select'); openMenu(a); });
      list.appendChild(b);
    });
    syncRailNav();
  }

  // ---------- Live session feed (thoughts + messages + agent-to-agent) ----------
  const messagesList = document.getElementById('messages-list');

  // Adopt the adapter's freshly-built feed (newest first) each poll.
  function syncMessagesFromSource() {
    if (window.source && window.source.messages) messages = window.source.messages() || [];
  }

  // Stable colour dot per agent (grey for a profile not in the roster).
  function agentColor(name) {
    const a = agents.find(x => x.def.name === name);
    return a ? roleColorFor(a.def) : 0x9ca3af;
  }

  function renderMessages() {
    messagesList.replaceChildren();
    if (!messages.length) {
      const e = document.createElement('div'); e.className = 'placeholder';
      e.textContent = 'No messages yet — the live session feed will appear here.';
      messagesList.appendChild(e);
      const note = document.getElementById('messages-note');
      if (note) note.textContent = 'No messages yet — watching Hermes sessions.';
      return;
    }
    const note = document.getElementById('messages-note');
    if (note) note.textContent = 'Live session feed · newest first';
    messages.forEach(m => {
      const div = document.createElement('div');
      div.className = 'msg sel-row' + (m.kind === 'thought' ? ' thought' : (m.kind === 'tool' ? ' tool' : ''));
      const head = document.createElement('div'); head.className = 'head';
      const dot = document.createElement('span'); dot.className = 'dot';
      dot.style.background = cssHex(agentColor(m.from));
      const who = document.createElement('span'); who.className = 'who';
      who.textContent = String(m.from) + ' → ' + String(m.to || 'you');
      const at = document.createElement('span'); at.className = 'at'; at.textContent = m.at || '';
      head.appendChild(dot); head.appendChild(who); head.appendChild(at);
      const body = document.createElement('div'); body.className = 'body'; body.textContent = m.text;
      div.appendChild(head); div.appendChild(body);
      if (m.kind === 'thought') { const k = document.createElement('div'); k.className = 'kind'; k.textContent = 'thought'; div.appendChild(k); }
      if (m.kind === 'tool') { const k = document.createElement('div'); k.className = 'kind'; k.textContent = 'tool'; div.appendChild(k); }
      messagesList.appendChild(div);
    });
    syncRailNav();
  }

  function pushMessage(m) {
    messages.push(m);
    if (messages.length > 60) messages.shift();
    if (railOn('messages')) renderMessages();
  }

  // Bubbles above each agent from the live feed: latest real `thought`
  // (styled dimmer/italic) + latest `message`, max 2 per agent.
  function updateLiveBubbles() {
    const per = {};
    messages.forEach(m => { (per[m.from] = per[m.from] || []).push(m); });
    agents.forEach(a => {
      const list = per[a.def.name] || [];
      let thought = null, msg = null, tool = null;
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m.kind === 'thought' && !thought) thought = m;
        else if (m.kind === 'message' && !msg) msg = m;
        else if (m.kind === 'tool' && !tool) tool = m;
        if (thought && msg) break;
      }
      // Priority: thought + message (2 bubbles). A tool call fills the second
      // slot only when there's no real message yet.
      // ONE transient bubble per agent, and only for something that just
      // arrived. This poll used to delete and re-create every live bubble on
      // each tick with a fresh 6 s timer, so a single old message stayed on
      // screen forever.
      const pick = msg || thought || tool;
      if (!pick) return;
      const ageSec = pick.ts ? (Date.now() / 1000 - pick.ts) : 0;
      if (ageSec > 900) return;                       // stale history: log it, don't bubble it
      const liveKey = [pick.from, pick.at, pick.kind, String(pick.text || '').slice(0, 48)].join('|');
      if (a._lastLiveKey === liveKey) return;         // already shown once; let the timer run out
      a._lastLiveKey = liveKey;
      const kind = pick.kind === 'thought' ? 'thought' : (pick.kind === 'tool' ? 'tool' : 'chat');
      const ttl = kind === 'thought' ? 5 : (kind === 'tool' ? 3.5 : 6);
      setBubble(a, pick.text, kind, ttl, true);
    });
  }

  // Every ~5s pull the live session feed into the messages list + bubbles.
  function tick() {
    syncMessagesFromSource();
    if (railOn('messages')) renderMessages();
    updateLiveBubbles();
  }

  return {
    init,
    syncAgentsToRoster,
    buildRoster,
    updateRosterStates,
    updateRosterSelection,
    buildAgentEmptyRoster,
    syncMessagesFromSource,
    agentColor,
    renderMessages,
    pushMessage,
    updateLiveBubbles,
    tick,
  };
})();