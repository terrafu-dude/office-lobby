# Rule-engine prototype — README / adapter note (t_e7855b0f)

Prototype implementation of feature #2 (tool → object → state rules), built
against the frozen design spec `docs/design/future-features-2-rule-engine.md`
(commit `4da8ae6`) so that when #1a (object state model) lands, the remaining
work is a thin adapter, not a build.

**Status: prep work only.** Branch `feature/t2-rule-engine-proto`, flag OFF by
default (`OfficeRules.enabled = false`), never merged to a release path.

## What ships

| File | Role |
| --- | --- |
| `dashboard/web/rules.js` | `window.OfficeRules` — loader (schema validation, per-rule rejection, soft warnings, dead-shadow detection), pure evaluator (`evaluate(ctx)` → `{transition\|noop\|conflict}`), first-match conflict resolution, TEST-ONLY `createMemoryProvider`. |
| `dashboard/web/app.js` | Hook at the two routing gates: `routeToolStart` (after `claim()` succeeds) and `endToolCall` (before `releaseToolClaim`). Walk-branch outcome is stashed on `toolInst.ruleState` (spec §5.4). |
| `dashboard/web/agents.js` | `seek.enter` applies `toolInst.ruleState ?? 'interacting'` — the walk-branch application point. |
| `dashboard/web/index.html` | Loads `rules.js` after `objects.js`, before `app.js`. |
| `qa/rule-engine/unit_rule_engine_test.mjs` | 84 runtime checks (vm context, no DOM): loader, evaluator, purity, never-throw, provider contract, flag-off no-op. |
| `tests/check.mjs` §32 | Static wiring + bare-vm smoke (sample table loads, flag-off silent noop, armed engine fires the §3.4 parity pair). |

Flag-off parity is structural: with `enabled === false`, `evaluate()` returns
`{kind: 'noop', reason: 'flag-off'}` before any work; every gate then takes
today's default path (`ruleState` stays `null` → `setState(id, 'interacting')`
/ release-to-idle). No behavior change is possible from the hook.

## The adapter #1a must provide (the seam)

The engine talks to state **only** through an injected, duck-typed provider
(`OfficeRules.setProvider(p)`). It never imports or references `OfficeObjects`
or any #1a type — verified by check.mjs §32 and the unit tests.

Once #1a lands, the adapter is ~15 lines mapping the three spec ops (§7):

```js
// dashboard/web/objects.js (or a new adapter file) — DO NOT write this yet.
window.OfficeRules.setProvider({
  get_state: (instanceId) => window.OfficeObjects.stateOf(instanceId),   // null if gone
  can_transition: (objectKey, from, to) =>
    !!window.OfficeObjects.canTransition(objectKey, from, to),           // edge set from #1a
  set_state: (instanceId, to) => window.OfficeObjects.setState(instanceId, to)
});
```

Requirements the real provider must meet (spec §7):

- `get_state(instanceId)` → current state string, or `null` when the instance
  is unregistered/gone (the engine turns `null` into an `instance-gone`
  conflict, never a throw).
- `can_transition(objectKey, from, to)` → `true` only for declared edges.
  Must not throw; the engine catches anyway and degrades to noop.
- `set_state(instanceId, to)` → the engine never calls this itself (purity,
  §5.3); the routing layer applies outcomes. The adapter still implements it
  so #1a's write path and the rule path agree on one op surface.
- Holds (`rule.state === currentState`) short-circuit before `can_transition`,
  so the provider does not need `can_transition(x, x) === true`.

When #1a lands: keep everything above, replace `createMemoryProvider` usage
with the real adapter, and the sample table
(`docs/design/tool-rules.sample.json`, rules 1–2 designed as the
byte-for-byte parity pair, §3.4) becomes the first live rule set.

## Turning the flag on (testing only)

No UI surface ships. To exercise the engine in a browser session:

1. `OfficeRules.loadFromFile('assets/tool-rules.json')` — or
   `OfficeRules.configure(<table>)` with a sample-table-shaped object.
2. `OfficeRules.setProvider(<adapter>)`.
3. `OfficeRules.enabled = true`.

With no provider set and a matching rule, the engine degrades to a silent
`noop` (`engine-error` warning once per rule, §6.3) — gate defaults apply.

## Verification

- `node qa/rule-engine/unit_rule_engine_test.mjs` → 84/84.
- `node tests/check.mjs` → all sections incl. §32.
- `node --check` on `rules.js`, `app.js`, `agents.js`.