// Runtime contract test for OfficeRules — the feature #2 rule-engine prototype
// (kanban t_e7855b0f). Loads the REAL rules.js in a vm context (no DOM, no
// OfficeObjects, no #1a types — the engine must be independent) and exercises:
// the loader (sample table, structural + per-rule rejection, soft warnings,
// dead shadowing), the evaluator (flag-off no-op, match/no-match, guard
// ladder, first-match conflicts, unreachable + instance-gone, hold), purity
// (never set_state), the never-throw contract, warning dedupe, and the
// TEST-ONLY memory provider.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = readFileSync(path.join(root, 'dashboard/web/rules.js'), 'utf8');
const sample = readFileSync(path.join(root, 'docs/design/tool-rules.sample.json'), 'utf8');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('ok ' + msg); }
  else { fail++; console.log('FAIL ' + msg); }
}
function eq(a, b, msg) { ok(a === b, msg + ' (got ' + JSON.stringify(a) + ')'); }

// --- sandbox: real rules.js, captured console, no DOM/storage/XHR ---
let warns = [];
const sandbox = { console: { warn(m) { warns.push(String(m)); }, info() {}, error() {}, log() {} } };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'rules.js' });

const R = sandbox.window.OfficeRules;
ok(!!R, 'rules.js attaches window.OfficeRules');
if (!R) { console.error('no module — aborting'); process.exit(1); }

function fresh() { R.reset(); warns = []; }
function ctxOf(over) {
  return Object.assign({
    phase: 'start', tool: 'terminal', callId: null, agent: 'Ada',
    agentState: 'standing', objectKey: 'computer', instanceId: 7,
    currentState: 'idle', claimedBy: 'Ada'
  }, over || {});
}

// (A) module surface + shipped flag state (§5.6)
fresh();
eq(R.enabled, false, 'flag ships OFF by default (§5.6)');
ok(typeof R.configure === 'function' && typeof R.evaluate === 'function'
   && typeof R.setProvider === 'function' && typeof R.createMemoryProvider === 'function',
   'module exposes configure/evaluate/setProvider/createMemoryProvider');

// (B) flag-off no-op: a ctx that WOULD match returns noop flag-off, provider untouched
{
  fresh();
  const spy = R.createMemoryProvider({
    instances: { 7: { objectKey: 'computer', state: 'idle' } },
    vocabularies: { computer: ['idle', 'interacting', 'active'] },
    edges: { computer: { idle: ['interacting', 'active'] } }
  });
  let canCalls = 0, setCalls = 0;
  const wrapped = {
    get_state: spy.get_state,
    can_transition(k, f, t) { canCalls++; return spy.can_transition(k, f, t); },
    set_state(id, s) { setCalls++; return spy.set_state(id, s); }
  };
  R.setProvider(wrapped);
  R.configure({ version: 1, rules: [{ id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active' }] });
  const out = R.evaluate(ctxOf());
  eq(out.kind, 'noop', 'flag-off: kind is noop');
  eq(out.reason, 'flag-off', 'flag-off: reason is flag-off');
  eq(canCalls, 0, 'flag-off: provider.can_transition never called');
  eq(setCalls, 0, 'flag-off: provider.set_state never called');
  eq(warns.length, 0, 'flag-off: silent (no warnings)');
  eq(R.lastOutcome, out, 'lastOutcome records the flag-off noop');
}

// (C) loader: the frozen sample table loads whole (§4)
{
  fresh();
  const res = R.configure(JSON.parse(sample));
  eq(res.status, 'loaded', 'sample table status loaded');
  eq(res.ruleCount, 4, 'sample table loads 4 rules');
  eq(res.warnings.length, 0, 'sample table produces no warnings');
  eq(R.ruleCount(), 4, 'ruleCount() is 4 after loading the sample');
}

// (D) a matching rule fires (§5.3 transition)
{
  fresh();
  R.enabled = true;
  const spy = R.createMemoryProvider({
    instances: { 7: { objectKey: 'computer', state: 'idle' } },
    vocabularies: { computer: ['idle', 'interacting', 'active'] },
    edges: { computer: { idle: ['interacting', 'active'], interacting: ['active', 'idle'], active: ['idle'] } }
  });
  R.setProvider(spy);
  R.configure({ version: 1, rules: [
    { id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active', when: { agent_states: ['seated'] } }
  ] });
  const out = R.evaluate(ctxOf({ agentState: 'seated' }));
  eq(out.kind, 'transition', 'seated agent: matching rule fires (transition)');
  eq(out.ruleId, 'r1', 'outcome carries the matching ruleId');
  eq(out.state, 'active', 'outcome carries the target state');
  eq(spy.get_state(7), 'idle', 'purity: evaluate never wrote state (set_state not called)');
}

// (E) no rule matches → noop no-rule
{
  fresh();
  R.enabled = true;
  R.setProvider(R.createMemoryProvider({}));
  R.configure({ version: 1, rules: [{ id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active' }] });
  const out = R.evaluate(ctxOf({ tool: 'microwave', objectKey: 'microwave' }));
  eq(out.kind, 'noop', 'no-rule: kind is noop');
  eq(out.reason, 'no-rule', 'no-rule: reason is no-rule');
  eq(warns.length, 0, 'no-rule is silent (§6.3)');
}

// (F) guard ladder: first full match in file order wins; guards filter (§3.3)
{
  fresh();
  R.enabled = true;
  R.setProvider(R.createMemoryProvider({
    instances: { 7: { objectKey: 'computer', state: 'idle' } },
    vocabularies: { computer: ['idle', 'interacting', 'active'] },
    edges: { computer: { idle: ['interacting', 'active'] } }
  }));
  R.configure({ version: 1, rules: [
    { id: 'seated-busy', tool: 'terminal', object: 'computer', on: 'start', state: 'active', when: { agent_states: ['seated'] } },
    { id: 'standing-typing', tool: 'terminal', object: 'computer', on: 'start', state: 'interacting' }
  ] });
  const seated = R.evaluate(ctxOf({ agentState: 'seated' }));
  eq(seated.ruleId, 'seated-busy', 'ladder: seated agent matches the guarded rule first');
  const standing = R.evaluate(ctxOf({ agentState: 'standing' }));
  eq(standing.ruleId, 'standing-typing', 'ladder: standing agent falls through to the unguarded rule');
  eq(standing.state, 'interacting', 'ladder: fallback reproduces the shipped default (parity pair, §3.4)');
}

// (G) key matched, guard failed → noop guard-failed, silent
{
  fresh();
  R.enabled = true;
  R.setProvider(R.createMemoryProvider({}));
  R.configure({ version: 1, rules: [
    { id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active', when: { agent_states: ['seated'] } }
  ] });
  const out = R.evaluate(ctxOf({ agentState: 'walking' }));
  eq(out.kind, 'noop', 'guard-failed: kind is noop');
  eq(out.reason, 'guard-failed', 'guard-failed: reason is guard-failed');
  eq(warns.length, 0, 'guard-failed is silent (§6.3)');
}

// (H) conflicting rules: first match wins outright, NO fallback chaining (§6.1)
{
  fresh();
  R.enabled = true;
  const spy = R.createMemoryProvider({
    instances: { 7: { objectKey: 'computer', state: 'idle' } },
    vocabularies: { computer: ['idle', 'interacting', 'active'] },
    edges: { computer: {} }   // no edges at all → every transition unreachable
  });
  R.setProvider(spy);
  R.configure({ version: 1, rules: [
    { id: 'first', tool: 'terminal', object: 'computer', on: 'start', state: 'active', when: { agent_states: ['seated'] } },
    { id: 'second', tool: 'terminal', object: 'computer', on: 'start', state: 'interacting' }
  ] });
  const out = R.evaluate(ctxOf({ agentState: 'seated' }));
  eq(out.kind, 'conflict', 'unreachable first match → conflict (not a fallthrough)');
  eq(out.reason, 'unreachable', 'conflict reason is unreachable');
  eq(out.ruleId, 'first', 'conflict names the FIRST matching rule — the second is never consulted (§6.1)');
  ok(warns.some(w => w.indexOf('[rules]') === 0 && w.indexOf('first') !== -1), 'unreachable conflict warns once with a [rules] prefix naming the rule');
}

// (I) unreachable transition via the provider edge set (§6.2)
{
  fresh();
  R.enabled = true;
  R.setProvider(R.createMemoryProvider({
    instances: { 7: { objectKey: 'computer', state: 'idle' } },
    vocabularies: { computer: ['idle', 'interacting', 'active'] },
    edges: { computer: { idle: ['interacting'] } }   // idle → active NOT declared
  }));
  R.configure({ version: 1, rules: [{ id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active' }] });
  const out = R.evaluate(ctxOf());
  eq(out.kind, 'conflict', 'undeclared edge → conflict');
  eq(out.reason, 'unreachable', 'conflict reason unreachable');
}

// (J) instance gone: currentState null → conflict instance-gone (§6.2)
{
  fresh();
  R.enabled = true;
  R.setProvider(R.createMemoryProvider({}));   // instance 7 not registered
  R.configure({ version: 1, rules: [{ id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active' }] });
  const out = R.evaluate(ctxOf({ currentState: null }));
  eq(out.kind, 'conflict', 'null currentState → conflict');
  eq(out.reason, 'instance-gone', 'conflict reason is instance-gone');
}

// (K) hold: rule state == current state → transition, can_transition NOT consulted (§5.3, §7)
{
  fresh();
  R.enabled = true;
  let canCalls = 0;
  const spy = R.createMemoryProvider({
    instances: { 7: { objectKey: 'computer', state: 'active' } },
    vocabularies: { computer: ['idle', 'interacting', 'active'] },
    edges: { computer: {} }
  });
  const wrapped = { get_state: spy.get_state, set_state: spy.set_state,
    can_transition(k, f, t) { canCalls++; return spy.can_transition(k, f, t); } };
  R.setProvider(wrapped);
  R.configure({ version: 1, rules: [{ id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active' }] });
  const out = R.evaluate(ctxOf({ currentState: 'active' }));
  eq(out.kind, 'transition', 'hold (state == current) is a transition outcome');
  eq(out.state, 'active', 'hold carries the current state');
  eq(canCalls, 0, 'hold never consults can_transition (§7)');
}

// (L) malformed tables (§4.1 file-level, §4.2 per-rule, §4.3 soft)
{
  fresh();
  R.enabled = true;
  let res = R.configure({ version: 2, rules: [] });
  eq(res.status, 'rejected', 'version != 1 → whole file rejected');
  eq(res.ruleCount, 0, 'rejected file loads no rules');
  eq(R.evaluate(ctxOf()).reason, 'table-malformed', 'rejected table → evaluations return noop table-malformed');
  fresh(); R.enabled = true;
  res = R.configure({ version: 1, rules: 'nope' });
  eq(res.status, 'rejected', 'rules not an array → whole file rejected');
  fresh(); R.enabled = true;
  res = R.configure(42);
  eq(res.status, 'rejected', 'non-object table → whole file rejected');
  fresh(); R.enabled = true;
  warns = [];
  res = R.configure('{ not json');
  eq(res.status, 'absent', 'unparsable JSON → absent (fail-soft)');
  eq(res.ruleCount, 0, 'absent file loads no rules');
  eq(warns.length, 0, 'absent/unparsable is silent (§4.1)');
  eq(R.evaluate(ctxOf()).reason, 'no-rule', 'absent table → noop no-rule (engine inert)');
}

// (M) per-rule rejections: skip the rule, keep the rest, one warning each (§4.2)
{
  fresh();
  const res = R.configure({ version: 1, rules: [
    { id: '', tool: 'terminal', object: 'computer', state: 'active' },              // empty id
    { tool: 'terminal', object: 'computer', state: 'active' },                      // missing id
    { id: 'r2', tool: 'terminal', object: 'computer', state: '' },                  // empty state
    { id: 'r3', tool: 'terminal', object: 'computer', on: 'middle', state: 'active' }, // bad on
    { id: 'r4', tool: 'terminal', object: 'computer', state: 'active', priority: 2 },   // unknown field
    { id: 'r5', tool: 'terminal', object: 'computer', state: 'active', when: { mood: ['happy'] } }, // unknown guard
    { id: 'r6', tool: 'terminal', object: 'computer', state: 'active', when: { agent_states: [] } }, // empty guard array
    { id: 'r7', tool: 'terminal', object: 'computer', state: 'active', when: 'seated' },  // when not object
    { id: 'r8', tool: 'terminal', object: 'computer', state: 'active', when: { instance_states: ['idle', 3] } }, // non-string guard value
    { id: 'good', tool: 'terminal', object: 'computer', on: 'end', state: 'active' }     // the survivor
  ] });
  eq(res.ruleCount, 1, 'only the well-formed rule survives 9 malformed ones');
  eq(res.rules[0].id, 'good', 'the survivor is the well-formed rule');
  eq(res.warnings.length, 9, 'one warning per rejected rule');
  ok(res.warnings.every(w => w.message.indexOf('rules[') !== -1), 'each rejection warning names the rule index');
  eq(R.ruleCount(), 1, 'engine holds exactly the survivor');
}

// (N) duplicate id: second occurrence skipped (§4.2)
{
  fresh();
  const res = R.configure({ version: 1, rules: [
    { id: 'dupe', tool: 'terminal', object: 'computer', state: 'active' },
    { id: 'dupe', tool: 'terminal', object: 'computer', state: 'interacting' }
  ] });
  eq(res.ruleCount, 1, 'duplicate id: second rule skipped');
  eq(res.rules[0].state, 'active', 'first occurrence wins');
  ok(res.warnings.some(w => w.code === 'dup-id'), 'duplicate-id warning emitted');
}

// (O) dead shadowing: identical triple + guards → warn, keep loaded (§4.3)
{
  fresh();
  const res = R.configure({ version: 1, rules: [
    { id: 'a', tool: 'terminal', object: 'computer', on: 'start', state: 'active', when: { agent_states: ['seated'] } },
    { id: 'b', tool: 'terminal', object: 'computer', on: 'start', state: 'active', when: { agent_states: ['seated'] } },
    { id: 'c', tool: 'terminal', object: 'computer', on: 'start', state: 'active', when: { agent_states: ['walking'] } }
  ] });
  eq(res.ruleCount, 3, 'dead-shadowed rule is kept (warning only, §4.3)');
  ok(res.warnings.some(w => w.code === 'dead-shadow' && w.ruleId === 'b'), 'dead-shadow warning names rule b');
  ok(!res.warnings.some(w => w.code === 'dead-shadow' && w.ruleId === 'c'), 'guarded ladder (different guards) does NOT warn');
}

// (P) soft cross-file warnings: unknown object/state kept, warned (§4.3)
{
  fresh();
  warns = [];
  const res = R.configure(JSON.parse(sample), { objectKeys: ['computer', 'tv'], statesOf: (k) => (k === 'computer' ? ['idle', 'interacting', 'active'] : null) });
  eq(res.ruleCount, 4, 'soft warnings never reject — all 4 rules kept');
  ok(warns.some(w => w.indexOf('printer') !== -1 && w.indexOf('not a configured object key') !== -1), 'unknown object key (printer) warns softly');
  ok(warns.some(w => w.indexOf('microwave') !== -1), 'unknown object (microwave) warns softly');
}

// (Q) purity + never-throw contract (§5.3, §6.3)
{
  fresh();
  R.enabled = true;
  const spy = R.createMemoryProvider({
    instances: { 7: { objectKey: 'computer', state: 'idle' } },
    vocabularies: { computer: ['idle', 'interacting', 'active'] },
    edges: { computer: { idle: ['interacting', 'active'] } }
  });
  let setCalls = 0;
  const wrapped = { get_state: spy.get_state, can_transition: spy.can_transition,
    set_state(id, s) { setCalls++; return spy.set_state(id, s); } };
  R.setProvider(wrapped);
  R.configure({ version: 1, rules: [{ id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active' }] });
  R.evaluate(ctxOf());
  eq(setCalls, 0, 'evaluate never calls set_state (§5.3 purity)');
  eq(spy.get_state(7), 'idle', 'instance state untouched after evaluate');
  // garbage contexts degrade to engine-error, never throw (§6.3)
  const o1 = R.evaluate(null);
  eq(o1.kind, 'noop', 'evaluate(null) does not throw → noop');
  eq(o1.reason, 'engine-error', 'evaluate(null) reason engine-error');
  const o2 = R.evaluate({ phase: 'bogus' });
  eq(o2.reason, 'engine-error', 'bad phase → engine-error');
  // provider throwing is caught too
  const boom = { can_transition() { throw new Error('provider down'); } };
  R.setProvider(boom);
  const o3 = R.evaluate(ctxOf());
  eq(o3.kind, 'noop', 'throwing provider does not propagate');
  eq(o3.reason, 'engine-error', 'throwing provider → engine-error noop');
  // matched rule with no provider set degrades safely
  fresh(); R.enabled = true;
  R.configure({ version: 1, rules: [{ id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active' }] });
  const o4 = R.evaluate(ctxOf());
  eq(o4.kind, 'noop', 'no provider + matching rule → noop (no throw)');
  eq(o4.reason, 'engine-error', 'no provider → engine-error');
}

// (R) warnings dedupe per (ruleId, reason) (§6.3)
{
  fresh();
  R.enabled = true;
  R.setProvider(R.createMemoryProvider({
    instances: { 7: { objectKey: 'computer', state: 'idle' } },
    vocabularies: { computer: ['idle', 'interacting', 'active'] },
    edges: { computer: {} }
  }));
  R.configure({ version: 1, rules: [{ id: 'r1', tool: 'terminal', object: 'computer', on: 'start', state: 'active' }] });
  R.evaluate(ctxOf());
  R.evaluate(ctxOf());
  R.evaluate(ctxOf());
  eq(warns.length, 1, 'repeated identical conflict warns once per session');
}

// (S) TEST-ONLY memory provider contract (§7 ops)
{
  fresh();
  const p = R.createMemoryProvider({
    instances: { 1: { objectKey: 'computer', state: 'idle' } },
    vocabularies: { computer: ['idle', 'interacting', 'active'] },
    edges: { computer: { idle: ['interacting', 'active'], interacting: ['active', 'idle'], active: ['idle'] } }
  });
  eq(p.get_state(1), 'idle', 'memory provider get_state reads the instance');
  eq(p.get_state(99), null, 'memory provider get_state of an unregistered instance → null');
  eq(p.can_transition('computer', 'idle', 'active'), true, 'declared edge → true');
  eq(p.can_transition('computer', 'idle', 'broken'), false, 'unknown target state → false (§7)');
  eq(p.can_transition('computer', 'off', 'idle'), false, 'undeclared from-state → false');
  eq(p.can_transition('printer', 'idle', 'active'), false, 'unknown object key → false');
  eq(p.set_state(1, 'active'), true, 'set_state applies a declared state');
  eq(p.get_state(1), 'active', 'state applied');
  eq(p.set_state(1, 'broken'), false, 'set_state refuses an unknown state');
  eq(p.set_state(99, 'idle'), false, 'set_state refuses an unregistered instance');
  eq(p.get_state(1), 'active', 'refused set_state left the state unchanged');
}

// (T) reset() returns to factory state
{
  R.enabled = true;
  R.configure({ version: 1, rules: [{ id: 'r1', tool: 'terminal', object: 'computer', state: 'active' }] });
  R.setProvider(R.createMemoryProvider({}));
  R.reset();
  eq(R.enabled, false, 'reset: flag off again');
  eq(R.ruleCount(), 0, 'reset: rule table emptied');
  eq(R.getProvider(), null, 'reset: provider cleared');
}

console.log(fail ? `\n${fail} FAIL / ${pass} ok` : `\nall ${pass} unit checks passed`);
if (fail) process.exit(1);