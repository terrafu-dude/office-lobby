# Feature #5 — Seek the user persona: design spec (seek → prompt → deliver)

> **Status:** DESIGN SPEC — implementation is **blocked on #3** (persona existing as an
> entity); see §10 "Blocked on #3". The spec itself is complete: a fresh worker can
> implement #5 against a stub persona before #3 lands, and integration is then just
> flipping `resolvePersona()` from null to real.
> **Feature:** FUTURE-FEATURES §5 — "Bots seek the user: when a bot needs to talk with
> the real user, it walks to the user's persona and prompts them, rather than only
> showing a floating bubble."
> **Author:** @coder, task t_754e483b, 2026-12-10. Repo state at authoring: main
> `c38df3f`.
> **Audit companion:** `docs/design/future-features-5-audit.md` (verbatim copy of the
> t_94cebdfe BubbleAnchor/behavior-stack audit — the INPUT for this spec).
> **Depends on:** #3 persona + walk-to integration (`docs/specs/persona-walkto.md`,
> committed `a172441`) — decisions D1–D5 and guards G1–G6 there.
> **Converges with:** §6 event-timeline/pacing (`docs/FUTURE-FEATURES.md` §6, commit
> `4086bf3`) — §9 below explains the migration path; §6's open question Q5 is answered here.

---

## 0. TL;DR

Today a bot that has something to say to the real user drops a feed line (`pushMessage`)
and a floating bubble (`setBubble`) and nothing else. #5 adds one arc on top of that:

1. **Trigger** — a `message.delta` addressed `to: 'you'` passes a gate table
   (§3): importance heuristic, cooldown, freshness, bot/persona availability.
2. **Seek** — the bot arms a `talk-user` walk goal at a **stand-off cell adjacent to
   the persona** and walks there via the existing `startWalk`/`pathFor`/roam stack (§6).
3. **Prompt** — on arrival a new `converse` behavior shows the message as the bot's own
   bubble and arms the existing agent-menu `#talk-input` as the reply affordance (§7).
4. **Deliver** — the user's reply is captured and sent through the **real** delivery
   loop `source.talk(bot, text)` → `POST /api/chat` → the bot's actual Hermes session
   (§7), then the bot restores its prior behavior (§4).

Every gate failure degrades to exactly today's behavior (feed + bubble). No new
plumbing is needed: the audit (companion doc) verified all reuse points exist and are
pinned by tests. The only genuinely new code is feature glue: a `seekuser.js` module,
a `converse` behavior, one `arriveAtGoal` branch, and ~40 lines of wiring.

---

## 1. Goal / non-goals

**Goal.** When a bot needs the real user (a question, a decision, an approval, an answer
that matters), the bot walks to the user's persona, stands at a respectful distance,
prompts with bubble + reply affordance, captures the reply, delivers it back into the
bot's real session, and returns to whatever it was doing.

**Non-goals.**

- No new network protocol. The reply rides the existing `source.talk()` →
  `POST /api/chat` path (`dashboard/web/source.js` L754–766). The bot's *real* Hermes
  session receives the reply — delivery is real, not simulated.
- No combat/priority-preemption system. None exists; §6 owns any future priority model.
  #5 defines abort-on-interrupt for the interrupts that *do* exist (§8).
- No multi-persona, no persona locomotion/behavior changes — that is #3's scope. #5
  only consumes the persona entity.
- No changes to feed/bubble semantics for non-`'you'` messages, and no changes to the
  agent→agent chat flow.
- No production code in this task — spec only (acceptance criterion).

---

## 2. Current message paths (audit summary)

Verified anchors (full detail + test pins in the companion audit doc):

| # | Path | Anchors | Role in #5 |
|---|------|---------|------------|
| 1 | **Bot → user (live poll).** `HermesAdapter.refreshMessages` polls sessions every 5 s → `entriesFromMessages` marks user-facing entries `to: 'you'` → feed array → `roster.updateLiveBubbles` bubbles them on the bot. | source.js L535–564, L635+; roster.js L179–183 (`pushMessage`), L187–217 (`updateLiveBubbles`) | Ambient activity. **Stays bubble-only** — not a #5 trigger. |
| 2 | **Bot → user (event).** `source.talk()` emits `message.delta { from, to: 'you', text }` for the agent's reply (source.js L772; offline ack L777; simulated adapter L200). `applyEvent` in app.js: `pushMessage` to feed (L1014) + `setBubble` on the **sender** bot (L1018–1021). `toA = agents.find(a => a.def.name === d.to)` → `null` for `'you'` → no walk today. | app.js message.delta case L1012–1043 | **#5's single trigger insertion point** (§3). |
| 3 | **User → bot.** Agent-menu `#talk-input` + `#talk-send` (index.html L681–684) → `sendTalkInstruction` (ui.js L897–927) → `source.talk(profile, text)` → `POST /api/chat { profile, message }` → the agent's real Hermes session. Offline: ack path (source.js L777). | ui.js L897–927, L1233–1236 (keydown); source.js L754–784 | **#5's reply-capture + delivery path** (§7). |
| 4 | **Agent → agent chat (precedent).** `message.delta` with a real `toA` makes `fromA` walk to `toA` (app.js L1028–1039), including the seated-engaged exception (L1022–1027). | app.js L1012–1043 | Working walk-to-an-entity precedent #5 mirrors for `to: 'you'`. |

**Reuse table** (audit-verified; every row exists today — #5 adds glue, not plumbing):

| Capability | Anchor | Note for #5 |
|------------|--------|-------------|
| Entity-referenceable bubble anchor | `OL.bubbles` `BubbleAnchor.bind(target, offsetY)` / `worldPos` (bubbles.js ~L137–148); pinned by check.mjs §26 | Not needed in v1 — the bot prompts with its **own** bubble (self-anchored), which also sidesteps audit risk #5 (cross-entity occlusion fade). |
| `talk` goal kind | `AgentBehavior.seek` talk branch (agents.js L540–545) | agent→agent chat hold; **not reused** — #5 adds a separate `converse` behavior (§4, decision D1). |
| Seek-to-entity movement | `findPathToTarget` (pathfinding.js L312), `adjacentCellsToTarget` (L293), `pathFor` (L147), `startWalk` (agents.js L423), `repathAgent` (L442) | stand-off = walkable adjacent cell baked into the goal (§5–6). |
| Separation | `Separation.apply` / `nudgeAgent` (pathfinding.js L249–269), `MIN_SEP = 0.8` (L183) | persona-as-agent (#3) ⇒ automatically in the separation set; **no changes needed** (§6). |
| Entity-targeting walk precedent | `OL.agents.walkTo` (t_b035f4c6) resolves approach cells via `adjacentCellsToTarget` | same convention #5 uses for stand-off resolution. |
| Reply input affordance | `#talk-input` (index.html L681), `sendTalkInstruction` (ui.js L897) | repurposed as the reply capture UI (§7, decision D6). |
| Real delivery loop | `source.talk` → `POST /api/chat` (source.js L754–766) | the user's reply reaches the bot's real session. |
| Fallback = today's behavior | `pushMessage` (roster.js L179), `setBubble` (bubbles.js ~L71, chat kind, dedup, cap 2/agent) | every gate failure degrades here automatically. |

---

## 3. Trigger — when to seek vs. stay with a bubble

**Insertion point (single).** app.js `applyEvent`, `message.delta` case, after the
existing feed + sender-bubble handling:

```js
// existing: pushMessage(fromA, d) and setBubble(fromA, d.text, 'chat', 2.6) already ran
if (!toA && d.to === 'you' && fromA) {
  OL.seekUser.request(fromA, {
    from: d.from, to: d.to, text: d.text, ts: d.ts,
    importance: d.importance,          // future bridge flag; undefined today
  });
}
```

`OL.seekUser` is guarded (`OL.seekUser && …` in the wiring, or the module always loads —
repo convention is plain scripts in fixed order, so it always loads; the guard is only
for test harnesses that stub it).

### Gate table (evaluated in order; first failure → bubble-only fallback)

The fallback is **not new code**: the message is already in the feed (L1014) and already
bubbled on the sender bot (L1018–1021) before `request()` runs. Every rejection is
therefore exactly today's behavior.

| # | Gate | Pass condition | Fail behavior |
|---|------|----------------|---------------|
| G1 | **Persona exists** | `resolvePersona()` non-null (§5): an agent record with `def.persona`, a mesh, and live `cx/cz` | bubble-only. Pre-#3 / sim / offline this is the normal case — #5 degrades to today's behavior with **no feature flag**. |
| G2 | **Addressed** | `d.to === 'you'` and `fromA` is a real agent | structural (the insertion point already checks this). |
| G3 | **Importance** | text ends with `?` OR matches `NEEDS_INPUT_RE` OR `d.importance === 'ask'` (future bridge flag — data-only extension, no code change) | bubble-only (informational chatter stays ambient). |
| G4 | **Freshness** | message not in the dedup ring (key `from|text`, 64 entries); AND the user has not instructed this bot within `RECENT_USER_TALK_MS` (20 s — stamped via `noteUserTalk`, below) | bubble-only. The recency gate prevents "bot walks across the office to tell the user what it just told the user in the menu". |
| G5 | **Cooldown / one-per-bot** | no seek-user conversation for this bot within `SEEK_COOLDOWN_MS` (60 s); bot has no active conversation (max 1 per bot) | bubble-only (later messages still hit the feed). |
| G6 | **Bot availability** | bot not seated, not holding `toolInst` / `doorInst`, not on a door walk, not already `conversing` | bubble-only (chatting-from-the-chair is today's behavior — app.js L1022–1027 precedent). |
| G7 | **Persona available + reachable** | `persona._talkClaim` free (first-wins, T2.5 ObjectInteraction contract shape); AND a stand-off cell exists: at least one cell in `adjacentCellsToTarget({ cx: persona.cx, cz: persona.cz })` has a `findPath` from the bot's cell of length ≥ 1 | bubble-only. Claim held ⇒ another bot is prompting the user right now. |
| G8 | **Distance (optimization)** | Chebyshev distance(bot cell, persona cell) ≤ 1 ⇒ skip APPROACH, arm `converse` directly (pathFor would return a <2-step path anyway) | n/a — this gate only shortens the arc. |

### Importance heuristic (G3) — config, not code

```js
// seekuser.js
const SEEK_USER_IMPORTANCE = {
  questionSuffix: true,   // text.trim().endsWith('?')
  needsInputRe: /\b(need|needs|confirm|approve|permission|which|should i|waiting on you|your call)\b/i,
  bridgeFlag: 'ask',      // future: d.importance === 'ask' set by the bridge
};
```

Honest limitation: text heuristics are noisy in both directions. The cooldown (G5) and
recency (G4) gates bound the noise; the `bridgeFlag` path means that once the server can
mark a message "needs user input", enabling it is a one-line config change.

### Recency stamp (G4) — zero new wiring

`source.talk()` already emits a `thinking.delta` ('⚡ ' + text) when the user instructs
an agent (source.js L756), and app.js already has a `thinking.delta` case (L1002). One
line there: `OL.seekUser && OL.seekUser.noteUserTalk(d.name)` stamps
`_lastUserTalkAt[botName] = now`. No new event, no new DOM.

### What never triggers

- `thought` / `tool` feed entries (informational; path 1 stays bubble-only).
- agent→agent messages (`to` is a real agent name — path 4 owns those).
- live-poll feed entries (ambient activity reports, not requests to the user).
- anything while the persona's talk claim is held, or while the bot is mid-conversation.

---

## 4. State machine

**Decision D1:** new goal kind `talk-user` + new `AgentBehavior.converse` (agent state
`conversing`). The existing `seek` behavior's `talk` kind (agents.js L540–545) is
**not** reused: it is an agent→agent chat *hold* with no reply lifecycle, whereas #5
needs prompt → await → capture → deliver phases. `arriveAtGoal` gets exactly one new
branch; `BEHAVIOR_BY_STATE` (agents.js L590) gets `conversing: 'converse'`.

```
                    message.delta to:'you', gates G1–G8 pass
  [prior behavior] ────────SEEK (synchronous arm)───────────▶ claim + pendingGoal
        ▲                                                        + startWalk
        │                                                              │
        │                                                              ▼
   restore prior                                              APPROACH  (state 'walking',
        │                                                     behavior roam, path to
        │                                                     stand-off cell)
        │                                                              │
        │            path exhausted → arriveAtGoal('talk-user')       │
        │            or persona moves → re-approach (same state)      │
        │                                                              ▼
        │◀──────────────────────────────────────────────────── ARRIVED (converse 'arrived', 0.8 s beat)
        │                                                              │ beat done
        │                                                          PROMPT (bot bubble = message text;
        │                                                              │  reply affordance armed; 5 s)
        │            reply at any point ───────────────┐              │ 5 s, no reply
        │                                              ▼              ▼
        │◀── DELIVER (ack bubble + feed entry    AWAITING (40 s window; nudge bubble
        │        + source.talk → real session)        @20 s)
        │                                              │ reply ──▶ DELIVER
        │                                              │ timeout / persona away (>3 cells) / despawn
        └──────────────── TIMEOUT / ABORT ◀───────────┘
              (release claim; message already in feed — nothing is lost)
```

### State table

| State | Where it lives | Entry condition | Exit condition(s) | Timeout | Side effects on exit |
|-------|----------------|-----------------|-------------------|---------|----------------------|
| **S0 PRIOR** (implicit) | `agent._seekUser.prior = { priorState, priorWalkGoal }` | saved at arm time | restored when the conversation ends | — | — |
| **S1 SEEK** | `OL.seekUser.request()` (synchronous, no agent state change yet) | trigger fires; gates G1–G8 evaluated | all pass → arm → S2; any fails → bubble-only fallback | none (instant) | claim taken on persona (`_talkClaim = { bot, since }`); prior saved; `pendingGoal` set; `startWalk` called |
| **S2 APPROACH** | `agent.state = 'walking'`, behavior `roam`; `walkGoal.kind = 'talk-user'` | `startWalk` consumed the `talk-user` pendingGoal and produced a path ≥ 2 | path exhausted → `arriveAtGoal` → S3; persona cell changed → re-approach (§6, stays in S2); timeout → S7; external interrupt → S7 | `APPROACH_TIMEOUT_S = 25` | — |
| **S3 ARRIVED** | behavior `converse`, phase `'arrived'` | `arriveAtGoal` branch: `goal.kind === 'talk-user'` → `setBehavior(agent, 'converse', goal)` | phase beat done → S4 | `ARRIVED_BEAT_S = 0.8` | bot faces the persona (mesh rotation toward persona cell) |
| **S4 PROMPT** | `converse` phase `'prompt'` | beat done | reply captured → S6; phase done → S5; persona away/despawn → S7 | `PROMPT_PHASE_S = 5` | `setBubble(bot, text, 'chat', 8)`; menu opened + `#talk-input` focused with `Reply to <bot>…` placeholder (§7) |
| **S5 AWAITING** | `converse` phase `'awaiting'` | prompt phase done | reply → S6; window done → S7; persona > `AWAY_CELLS` (3) or despawned → S7 | `AWAIT_WINDOW_S = 40` (total prompt window 45 s; nudge bubble at 20 s) | one nudge `setBubble(bot, '↑ reply when you can', 'chat', 4)` at 20 s if still unanswered |
| **S6 DELIVER** | `OL.seekUser.captureReply()` + converse exit | user submits a reply | ack bubble + feed entry + `source.talk(bot, text)`; restore prior → S0 | none (instant) | claim released; `agent.task` cleared |
| **S7 TIMEOUT/ABORT** | `OL.seekUser.endConversation(agent, reason)` | any timeout/abort condition fires | claim released; restore prior → S0 | none (instant) | message already in the feed at trigger time — **nothing is lost**; no auto-retry (cooldown still applies) |

### Timeout rationale

- **25 s approach**: full-grid traversal on the 26×18 grid (core.js L4–5) at agent
  speed 2.2–3.0 u/s is ≤ ~9 s worst-case Manhattan; 25 s leaves generous margin for
  detours around furniture plus one full re-approach.
- **45 s total prompt window** (5 s prompt phase + 40 s awaiting): enough to read a
  bubble and type a short reply; the 20 s nudge gives exactly one reminder.
- All constants live in one config table (`SEEK_USER_CONFIG` in seekuser.js) so tuning
  never touches logic.

### Prior-behavior restore (S6/S7 → S0)

At arm time save `{ priorState: agent.state, priorWalkGoal: agent.walkGoal }`. On end:

- `priorState === 'walking' && priorWalkGoal` → resume the interrupted walk:
  `agent.pendingGoal = priorWalkGoal; OL.agents.startWalk(agent)` (startWalk is
  idempotent re-arm: recomputes path, resets `walkGoal`/`navVersion`, behavior roam).
- otherwise → `setBehavior(agent, 'idle'); agent.stateTimer = 0.8 + Math.random() * 1.5`
  (the same idle-exit pattern as the seek talk branch, agents.js L540–545).

Documented simplification: prior `interacting`/`thinking` telemetry states are **not**
re-entered manually — if they are still true, the next telemetry event re-asserts them
(the `agent.state` case, app.js ~L948–981, is the source of truth).

---

## 5. Targeting — persona resolution and fallbacks

```js
// seekuser.js
function resolvePersona() {
  return OL.agents.agents.find(a => a.def && a.def.persona && a.mesh) || null;
}
```

- **v1: a single persona** ("the user") — the first agent record carrying the
  `def.persona` flag. The flag's exact shape/naming is decided by #3
  (`docs/specs/persona-walkto.md` D1 + open question Q1); #5 consumes whatever marker
  #3 lands. If #3 lands a different marker, only `resolvePersona()` changes (one line).
- **Target cell:** `{ cx: persona.cx, cz: persona.cz }` — read live every `tick`, never
  cached (the persona may move).
- **Stand-off cell** (computed at arm and at every re-approach):
  1. `adj = OL.pathfinding.adjacentCellsToTarget({ cx: persona.cx, cz: persona.cz })`
     (walkable orthogonal neighbors of the persona's cell — the same exported helper
     `OL.agents.walkTo` uses for entity targeting).
  2. For each `c` in `adj`: `p = OL.pathfinding.findPath({cx: bot.cx, cz: bot.cz}, c)`;
     pick the `c` with the shortest `p` (deterministic tie-break: list order).
  3. Result becomes `walkGoal.cx/cz` — **the stand-off cell is baked into the goal**,
     because `pathFor` (pathfinding.js L147) paths *directly to* `goal.cx/cz`; a goal
     on the persona's own cell would walk the bot on top of the persona.
  4. If no `adj` cell is reachable → G7 fails → bubble-only fallback (no claim taken).

### Fallback matrix

| Persona condition | Detection | #5 behavior |
|-------------------|-----------|-------------|
| **Missing** (pre-#3, simulated mode, offline) | `resolvePersona()` null | `request()` no-ops → today's behavior. No feature flag needed — natural degradation. |
| **Despawned mid-conversation** | `resolvePersona()` null in `tick` | ABORT (S7) for every conversation on that persona; claim released; message stays in feed. |
| **Unreachable** (sealed off / no reachable adjacent cell) | arm-time stand-off resolution returns nothing | bubble-only fallback; no claim taken; no walk. |
| **Walks away during APPROACH** | persona cell changed ⇒ stand-off recomputed each tick | **re-approach** — keep walking after them until `APPROACH_TIMEOUT_S` (see asymmetry policy below). |
| **Walks away during PROMPT/AWAITING** | Chebyshev distance(bot, persona) > `AWAY_CELLS` (3) | ABORT (S7) — "user left mid-conversation". |
| **Seated persona** | `persona.state === 'seated'` | no special case — the bot stands adjacent and prompts. (#3 may exclude the persona from seating, persona-walkto Q2; if it does sit, this still works.) |

**Asymmetric away policy (decision D8):** during APPROACH the bot keeps re-approaching
until the 25 s timeout (walking after someone who is still on the floor is cheap and
natural); after arrival, > 3 cells means the user has left, and standing next to an
empty chair is not. Abort releases the claim immediately so another bot can take it.

---

## 6. Movement — reuse, stand-off distance, Separation

### Arm sequence (S1 → S2), all existing code

1. Stand-off cell resolved per §5 (no seat interaction — the bot stands; `startWalk`
   releases any `seatSnap` anyway, agents.js L426).
2. `agent.pendingGoal = { kind: 'talk-user', id: 'persona', label: 'talking to you',
   cx: standOff.cx, cz: standOff.cz }`.
3. `OL.agents.startWalk(agent)` (L423): consumes `pendingGoal` → `pathFor` paths to the
   **stand-off cell** → path ≥ 2 → sets `walkGoal` (kind preserved), `navVersion`,
   behavior `roam`, `intent`/`interactTarget`. Path < 2 (already adjacent, G8) →
   `arriveAtGoal` → `converse` directly.
4. `roam.update` walks the path (existing); `Separation.apply` runs every frame in the
   app loop (app.js L1131) — the persona, being an agent after #3, is automatically in
   the separation set. **No movement code is new.**

### Stand-off distance and why Separation needs no changes

- Stand-off = **1 cell = 1.0 world unit** (`CELL = 1.0`, core.js L5).
- `MIN_SEP = 0.8` (pathfinding.js L183) ⇒ a bot standing adjacent to the persona is
  1.0 u > 0.8 u apart — **Separation can never push the prompting bot off its stand-off
  cell**. No suppression or relaxation is needed (audit conclusion, confirmed).
- Multi-bot geometry: talk exclusivity (G7) means only one bot converses with the
  persona at a time, so two bots never legitimately target the same stand-off cell. If
  a claim edge case ever put two bots on one cell, Separation resolves them at ≥ 0.8 u;
  `nudgeAgent` (pathfinding.js L249–257) keeps `cx/cz` bookkeeping truthful after any
  nudge, so pathfinding stays correct.
- `Separation.excludes` (seated/seatSnap agents) is untouched — the persona is neither
  while being prompted (and if #3 seats the persona, the bot's stand-off cell is still
  a legal adjacent cell).

### Re-approach (persona moves during APPROACH)

`seekUser.tick(dt)` detects `persona.cx/cz` changed since the last tick ⇒ recompute the
stand-off cell (§5) ⇒ `agent.pendingGoal = { kind: 'talk-user', …newCell };
OL.agents.startWalk(agent)`. `startWalk` is an idempotent re-arm (same pattern
`repathAgent` uses internally, agents.js L442–462 — note `repathAgent` is **not**
exported, so seekUser re-arms through `startWalk`, the exported entry). If the new
stand-off is already adjacent, `startWalk`'s < 2-step branch lands `converse`
immediately. No new pathfinding code.

### Unchanged modules

pathfinding.js, seats.js, bubbles.js (anchor code), camera, roster.js — **zero changes**.

---

## 7. Prompt UX + reply capture/delivery

### Bubbles (bot's own record — self-anchored)

All prompts bubble on the **bot's** record via `OL.bubbles.setBubble(bot, text, 'chat',
ttl)`. Self-anchoring avoids the cross-entity occlusion-fade semantics the audit
flagged as risk #5, and the 2-bubbles-per-agent cap is unaffected (the bot typically
holds ≤ 1 bubble during a conversation).

| Moment | Bubble | TTL |
|--------|--------|-----|
| S4 PROMPT entry | the message text itself (`d.text`) | 8 s (bubbles.js dedups identical text) |
| S5 nudge (@20 s unanswered) | `'↑ reply when you can'` | 4 s — exactly one reminder |
| S6 DELIVER | `'✓ got it'` ack | 3 s |

The bot's **real** reply (when its Hermes session answers the user's reply) arrives
later as its own feed entry / `message.delta` — the full round trip happens through the
real session, unprompted.

### Reply affordance — reuse the agent-menu input, zero new DOM

- On the S3→S4 transition: open the prompting bot's agent menu (the same path a
  click-to-select uses — `OL.ui` menu open) and focus `#talk-input`
  (index.html L681), with the placeholder swapped to `Reply to <bot>…`.
- The user types + Enter/Send → `sendTalkInstruction` (ui.js L897) gains a
  **conversing branch**: if `selectedAgent.state === 'conversing'`, route to
  `OL.seekUser.captureReply(selectedAgent, text)` and **skip the normal instruction
  path's random-walk side effect** (ui.js L908–924) — the bot is mid-conversation, not
  receiving a movement order. (~10 lines; the empty-text guard already exists.)
- `captureReply(bot, text)`:
  1. `source.talk(bot.def.name, text)` → `POST /api/chat { profile, message }` → the
     reply is delivered into the bot's **real** Hermes session (source.js L754–766).
     Offline: the existing ack path (source.js L777) covers degradation.
  2. `pushMessage({ from: 'you', to: bot.def.name, text })` — feed entry for the record.
  3. ack bubble + S6 exit (claim release, prior restore).
- **Menu closed during AWAITING is NOT an abort** — the window stays open until timeout;
  the user can reopen the menu and reply. (Polish, out of v1 scope: re-arming the
  placeholder when the menu reopens for a conversing bot.)
- **Camera is never forced.** The user can Focus/Follow manually (`__hermes.focusAgent`
  exists). No camera changes.

**Why not a new overlay input:** repo convention is reuse-first; `#talk-input` already
has styling, `maxlength`, the send button, offline handling, and the `source.talk`
delivery path. The only glue is the conversing-state branch in `sendTalkInstruction`.

---

## 8. Failure modes and edge cases

| Case | Handling |
|------|----------|
| **User walks away mid-conversation** | `AWAY_CELLS = 3` during PROMPT/AWAITING ⇒ ABORT (S7); claim released immediately; message stays in feed; **no auto-retry** (cooldown still applies; the user can always reply manually from the menu at any time). |
| **Persona despawns mid-conversation** | `tick` sees `resolvePersona()` null ⇒ ABORT all conversations on that persona; claim released. |
| **Multiple bots seeking simultaneously** | `persona._talkClaim` first-wins — the T2.5 ObjectInteraction contract shape (claim() the only take path, holder-only release, `holderOf()` view). The loser gets the bubble-only fallback. Claim is released on S6/S7/abort **and on the bot's despawn** (`despawnAgent` hook — checklist C7). |
| **One bot, multiple messages** | max 1 active conversation per bot (G5); later messages while active ⇒ bubble-only (feed still receives them all). |
| **Combat / high-priority interrupt** | No combat system exists (documented fact, not an omission). The real interrupts are: (a) `task.assigned` to the bot, (b) tool routing `routeToolStart` (app.js L844), (c) external `agent.state: 'walking'` telemetry (app.js L980 `startWalk(a)`), (d) user walk-to command (app.js L1314). **Policy (decision D9): all four ABORT the conversation (S7)** — work and tool routing win over socializing; the message stays in feed. Implementation: one-line `OL.seekUser.abortIfConversing(a)` guard at each entry. |
| **Reply arrives after timeout** | Window closed; the reply goes through the normal instruction path (`sendTalkInstruction` non-conversing branch) — still reaches the bot's session via `source.talk`. No special handling needed. |
| **Empty / whitespace reply** | Existing guard (`sendTalkInstruction` returns on empty text). |
| **Dedup / event replay** | 64-entry ring keyed `from|text` in seekuser.js. §6 convergence: when the bridge carries a `msgId`, the ring keys on it instead (payload field already shaped for it, §9). |
| **Bubble cap / stacking** | Prompt bubbles are on the bot's own record; cap 2/agent unaffected. |
| **Seated bot** | G6 ⇒ bubble-only (chatting from the chair is today's behavior). |
| **Seated persona** | Works — bot stands adjacent; no special case. |
| **Simulated / offline mode** | No persona ⇒ `request()` no-ops ⇒ exactly today's behavior; `source.talk` offline ack exists. #5 is fully backward-compatible pre-#3. |
| **Bot despawns mid-conversation** | `despawnAgent` (agents.js ~L294) already frees tool claims and bubbles; the new claim-release hook (C7) runs in the same place. Prior-restore is skipped (the agent is gone). |

---

## 9. Convergence with §6 (event timeline / pacing)

§6 (`docs/FUTURE-FEATURES.md` §6, commit `4086bf3`) splits the message flow into
(a) event log, (b) timeline, (c) agenda, (d) a pacing layer with seek→prompt→deliver
semantics for `to: 'you'` messages. #5 and §6(d) answer the same question from
opposite ends:

- **#5 v1** puts the trigger in `applyEvent` (message.delta case). API shape:
  `request(agent, { from, to, text, ts, msgId? })` — the field set matches §6's event
  payload, including the optional `msgId`.
- **When §6(d) lands:** the pacing layer calls `OL.seekUser.request(...)` for `to: 'you'`
  messages instead of `applyEvent`. Migration = call-site swap; no module change.
- **§6's open question Q5** ("who owns `to: 'you'` delivery?") is answered here:
  `seekUser` owns the persona-side arc (seek → prompt → deliver); the pacing layer owns
  *when* the arc is offered (ordering, batching, suppression under load).
- **Recommendation:** #5 does **not** wait for §6 — it is implementable and testable
  standalone against a stub persona (§10). If §6 lands first, #5's `request()` simply
  gets called from there instead of from `applyEvent`.

---

## 10. Implementation plan

### Files and changes (work order)

| # | File | Change | Est. size |
|---|------|--------|-----------|
| 1 | `dashboard/web/seekuser.js` **(new)** | `OL.seekUser` module: `SEEK_USER_CONFIG` (every constant from §4), `SEEK_USER_IMPORTANCE` (§3), `resolvePersona` (§5), gate evaluation `request()` (§3), claim registry (`_talkClaim` on the persona record, T2.5 shape), `noteUserTalk()`, dedup ring, conversation records, `tick(dt)` (approach timeout, re-approach on persona move, away/despawn abort, phase supervision), `endConversation()` (claim release + prior restore), `captureReply()` (§7), `abortIfConversing()` | ~200–260 lines |
| 2 | `dashboard/web/agents.js` | (a) `arriveAtGoal` (L407): new branch `goal.kind === 'talk-user'` → `setBehavior(agent, 'converse', goal)` before the generic seek fallthrough (L420); (b) `AgentBehavior.converse`: state `conversing`, phase machine `arrived → prompt → awaiting` driven by `stateTimer` + `OL.seekUser` callbacks (nudge/abort), enter sets `agent.task = 'talking to you'`, bot faces the persona; (c) `BEHAVIOR_BY_STATE` (L590): `conversing: 'converse'`; (d) no seat-snap consumption in the talk-user branch | ~60–80 lines |
| 3 | `dashboard/web/app.js` | (a) message.delta case: the `to: 'you'` request call (§3); (b) thinking.delta case (L1002): `noteUserTalk` stamp; (c) abort guards `OL.seekUser.abortIfConversing(a)` at the four interrupt entries (L980 telemetry walk, `routeToolStart` L844, task.assigned path, walk-to command L1314); (d) loop(): `OL.seekUser.tick(dt)` next to `ambientChat(dt)` (L1135); (e) `__hermes` debug hook: seekUser dump (active conversations, claims, persona ref) for check.mjs; (f) `stateBucket` (L129): verify `conversing` buckets as `idle` (socializing ≠ work; check the `agentHasWork` path, L115) | ~30–40 lines |
| 4 | `dashboard/web/ui.js` | `sendTalkInstruction` (L897): conversing branch → `OL.seekUser.captureReply(selectedAgent, text)`, skip random walk (~10 lines); menu-open + focus + placeholder helper for prompt arming (called from the converse behavior's PROMPT entry via seekUser) | ~15–25 lines |
| 5 | `tests/check.mjs` | new section **32** — see §11 test plan | ~80–120 lines |
| 6 | `qa/seek-user/unit_seekuser_test.mjs` (untracked per repo QA convention) | Node-vm harness unit tests for gates/claims/phases with a stub persona | — |

**Order:** 1 → 2 → 3 → 4 → 5 → 6. `node --check` clean after each file; `tests/check.mjs`
green after each step (existing 287 `ok()` pins must not regress).

### Blocked on #3 (explicit list)

- [ ] **B1** — persona exists as an agent record with the `def.persona` flag
  (persona-walkto D1). Until then `resolvePersona()` is null and all of #5 degrades to
  today's behavior.
- [ ] **B2** — persona has live `cx/cz` + mesh (cell bookkeeping) for stand-off
  resolution and pathfinding.
- [ ] **B3** — persona is in the `agents` array ⇒ Separation set, anchor pass, bubble
  layout, roster-sync membership.
- [ ] **B4** — roster-sync despawn guard (persona-walkto **G4**): without it, the first
  roster `CHANGED` event despawns the persona mid-conversation.
- [ ] **B5** — persona despawn semantics: `despawnAgent` cleanup (bubbles, tool claim,
  camera follow — existing) plus the new #5 talk-claim release in the same hook (C7).
- [ ] **B6** — persona identity source (name / "You") settled by persona-walkto open
  question Q1. #5's `resolvePersona()` consumes whatever marker #3 lands; a different
  marker changes one line.

**NOT blocked on #3:** seekuser.js gates/claims/phases/timeouts, the `converse`
behavior, reply-capture wiring, feed/bubble paths, and **all tests** (a stub persona —
a fake agent record with `def.persona` spawned by the test harness — exercises the full
arc). #5 can land completely before #3; integration is B1–B6 flipping `resolvePersona()`
from null to real.

### Task-sized checklist (for the implementer)

- [ ] **C1** `seekuser.js` skeleton + config + `resolvePersona` + gate table + claim
      registry + dedup ring; unit pins with stub persona.
- [ ] **C2** `converse` behavior in agents.js + `arriveAtGoal` talk-user branch +
      `BEHAVIOR_BY_STATE` + `stateBucket` verification.
- [ ] **C3** app.js wiring: message.delta request call, thinking.delta stamp, four
      abort guards, loop `tick`, `__hermes` hook.
- [ ] **C4** ui.js: conversing reply branch + prompt arming (menu open, focus,
      placeholder swap).
- [ ] **C5** `tick()`: approach timeout, re-approach on persona move, away/despawn
      abort, nudge timing.
- [ ] **C6** `captureReply`: `source.talk` + `pushMessage` + ack + prior restore.
- [ ] **C7** `despawnAgent` talk-claim release hook.
- [ ] **C8** `tests/check.mjs` §32 + full suite green (287 existing pins intact).
- [ ] **C9** manual smoke: `?source=simulated` with a stub persona — trigger → walk →
      prompt → reply → deliver → restore. (Harness notes: smoke needs
      `?source=simulated`; `#boot` hides on keydown/pointerdown — send Shift first.)
- [ ] **C10** docs: **no FUTURE-FEATURES edits** — the §5 update is owned by the writer
      task t_d55fc51e, which links to this spec.

---

## 11. Test plan

`tests/check.mjs` section **32**, following the §26 BubbleAnchor pattern (static wiring
pins + Node-vm runtime harness):

**Static pins**

- `seekuser.js` exists; exposes `request` / `tick` / `captureReply` /
  `abortIfConversing` / `noteUserTalk`.
- app.js message.delta case contains the `to === 'you'` request call, positioned
  **after** the existing `pushMessage` + `setBubble` lines (regression pin: the
  fallback path must never be removed).
- agents.js `arriveAtGoal` has a `talk-user` branch; `BEHAVIOR_BY_STATE` has
  `conversing`; `converse` is registered in `AgentBehavior`.
- ui.js `sendTalkInstruction` has a conversing branch routing to `captureReply`.
- the app loop calls `OL.seekUser.tick`.

**Runtime pins** (stub-persona harness)

- Gate order: no persona ⇒ `request()` no-ops (message still fed + bubbled); cooldown
  blocks a second seek from the same bot; a held claim blocks a second bot.
- `talk-user` goal ⇒ `converse` behavior; phases `arrived → prompt → awaiting` advance
  on the config timers.
- Reply ⇒ `captureReply` ⇒ `source.talk` called with `(botName, text)` + feed entry +
  claim released + prior behavior restored.
- Timeout ⇒ abort + claim released + message still in feed.
- Persona despawn ⇒ abort.
- Persona cell change during APPROACH ⇒ re-approach (walkGoal cell updates, path
  recomputed).
- Back-compat: sim mode without a persona ⇒ message.delta behaves **exactly** as today
  (feed + bubble, no state change) — pins the "no feature flag needed" claim.

---

## 12. Decisions log (settled in this spec)

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | New goal kind `talk-user` + `converse` behavior; do **not** reuse seek's `talk` kind | seek's talk is an agent→agent chat hold with no reply lifecycle; `arriveAtGoal` gets exactly one new branch. |
| D2 | Trigger = `message.delta` with `to: 'you'` in `applyEvent`; single insertion point | the only event path that means "a bot addressed the user"; live-poll feed entries stay ambient bubble-only. |
| D3 | Importance = question suffix + keyword regex + future bridge flag, all config-driven | honest v1 heuristic; the bridge flag is a zero-code extension once the server can mark messages. |
| D4 | Stand-off = 1 adjacent cell baked into `walkGoal.cx/cz` | `pathFor` paths directly to the goal cell; `adjacentCellsToTarget` is the exported convention (walkTo precedent). |
| D5 | No Separation suppression/relaxation | 1.0 u stand-off > `MIN_SEP` 0.8 u ⇒ structurally safe; audit conclusion confirmed. |
| D6 | Reply affordance = reuse `#talk-input` (agent menu) + conversing branch in `sendTalkInstruction` | zero new DOM; delivery is the real `source.talk` → `/api/chat` loop. |
| D7 | Talk exclusivity = `persona._talkClaim` first-wins (T2.5 contract shape) | matches the repo's established claim contract (ObjectInteraction). |
| D8 | Asymmetric away policy: re-approach during APPROACH (until timeout); abort > 3 cells after arrival | walking after someone is cheap; standing next to an empty chair is not. |
| D9 | Interrupts (task assignment / tool routing / external walk telemetry / user walk-to) abort the conversation | work wins over socializing; the message is never lost (feed-first). |
| D10 | Prior restore = resume `priorWalkGoal` if walking, else idle timer | honest "return to prior behavior" without re-deriving intent. |
| D11 | No forced camera, no new overlay input | repo reuse-first convention; the user can Focus manually. |
| D12 | #5 does not wait for §6; `request()` API shaped for the §6(d) migration | implementable + testable standalone; later migration is a call-site swap (§9). |