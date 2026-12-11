// tests/object-states-editor.test.mjs
// t_e68b8d09 — object type states editor.
// Covers: pure draft operations (migrate/CRUD/frames/fields/links/playback),
// the acceptance scenarios (computer off/on/in-use, microwave 5-state
// machine) validated through the REAL ui.js validator, and a DOM-level
// smoke test driving the actual editor UI through a minimal fake DOM.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'dashboard', 'web');

let failed = 0;
const ok = (cond, label) => { console.log((cond ? 'ok   ' : 'FAIL ') + label); if (!cond) failed++; };
const eq = (a, b, label) => {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  ok(sa === sb, label + (sa === sb ? '' : ' — got ' + sa + ', want ' + sb));
};

// ---------------------------------------------------------------------------
// minimal fake DOM (enough for object-states-editor.js)
// ---------------------------------------------------------------------------
function makeEl(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    children: [],
    _listeners: {},
    _attrs: {},
    _cls: '',
    _text: null,
    style: {},
    dataset: {},
    value: '',
    checked: false,
    disabled: false,
    type: '',
    title: '',
    placeholder: '',
    maxLength: -1,
    min: '',
    step: '',
    autocomplete: '',
    isConnected: true,
    width: 0,
    height: 0,
    get className() { return el._cls; },
    set className(v) { el._cls = String(v == null ? '' : v); },
    get textContent() {
      if (el._text != null) return el._text;
      return el.children.map((c) => c.textContent).join('');
    },
    set textContent(v) { el._text = String(v); el.children = []; },
    set innerHTML(v) { if (v === '') { el.children = []; el._text = null; } },
    get innerHTML() { return ''; },
    appendChild(c) { el.children.push(c); c._parent = el; el._text = null; return c; },
    setAttribute(n, v) { el._attrs[n] = String(v); },
    getAttribute(n) { return Object.prototype.hasOwnProperty.call(el._attrs, n) ? el._attrs[n] : null; },
    addEventListener(t, fn) { (el._listeners[t] = el._listeners[t] || []).push(fn); },
    querySelectorAll() { return []; },
    getContext() { return null; }, // preview never steps under test
    dispatch(t, extra) {
      const ev = Object.assign({ type: t, target: el, preventDefault() {}, stopPropagation() {} }, extra || {});
      (el._listeners[t] || []).slice().forEach((fn) => fn(ev));
    },
  };
  return el;
}

function qa(root, cls) {
  const out = [];
  (function walk(n) {
    n.children.forEach((c) => {
      if (typeof c.className === 'string' && c.className.split(/\s+/).indexOf(cls) !== -1) out.push(c);
      walk(c);
    });
  })(root);
  return out;
}
const q = (root, cls) => qa(root, cls)[0] || null;
function qaTag(root, tag) {
  const out = [];
  const want = String(tag).toUpperCase();
  (function walk(n) {
    n.children.forEach((c) => {
      if (c.tagName === want) out.push(c);
      walk(c);
    });
  })(root);
  return out;
}
function byText(root, tag, text) {
  const all = qaTag(root, tag);
  for (let i = 0; i < all.length; i++) if (all[i].textContent === text) return all[i];
  return null;
}
function inputByPlaceholder(root, ph) {
  const inputs = qaTag(root, 'input');
  for (let i = 0; i < inputs.length; i++) if (inputs[i].placeholder === ph) return inputs[i];
  return null;
}
const fire = (el, type, extra) => el.dispatch(type, extra);

// ---------------------------------------------------------------------------
// module loaders
// ---------------------------------------------------------------------------
function loadEditor() {
  const src = readFileSync(join(WEB, 'object-states-editor.js'), 'utf8');
  const sandbox = {
    console,
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  sandbox.window = sandbox;
  sandbox.document = { createElement: (t) => makeEl(t) };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'object-states-editor.js' });
  return sandbox.window.OL.statesEditor;
}

function loadValidator() {
  const src = readFileSync(join(WEB, 'ui.js'), 'utf8');
  const sandbox = {
    console,
    document: { getElementById: () => null, querySelectorAll: () => [], createElement: (t) => makeEl(t) },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node-test' },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'ui.js' });
  return sandbox.window.OL.ui.validateObjectConfig;
}

const bundled = JSON.parse(readFileSync(join(WEB, 'assets', 'object-config.json'), 'utf8'));
const KNOWN_ACTIONS = ['terminal', 'microwave_start', 'microwave_stop', 'coffee_brew'];

// ---------------------------------------------------------------------------
console.log('\n== pure operations ==');
const SE = loadEditor();

// slugify / hashStr
eq(SE.slugify('Microwave!'), 'microwave', 'slugify lowercases + strips punctuation');
eq(SE.slugify('  Foo  Bar  '), 'foo-bar', 'slugify collapses runs and trims');
eq(SE.slugify('!!!'), '', 'slugify of nothing is empty');
ok(typeof SE.hashStr('x') === 'number' && SE.hashStr('x') >= 0, 'hashStr is an unsigned number');
eq(SE.hashStr('abc'), SE.hashStr('abc'), 'hashStr deterministic');
ok(SE.hashStr('abc') !== SE.hashStr('abd'), 'hashStr distinguishes inputs');

// migrateToV2
const mig = SE.migrateToV2(bundled);
eq(mig.version, 2, 'migrate bumps version to 2');
eq(mig.objects.computer.initialState, 'idle', 'migrate: idle becomes initialState');
eq(mig.objects.computer.states.idle.isDefault, true, 'migrate: idle flagged default');
eq(mig.objects.computer.states.interacting.isDefault, undefined, 'migrate: only one default');
eq(mig.objects.computer.states.interacting.screen, 'typing', 'migrate: recipe fields kept');
eq(SE.migrateToV2(mig), mig, 'migrate is idempotent on v2');
eq(bundled.version, 1, 'migrate does not mutate the source config');
const migNoIdle = SE.migrateToV2({ version: 1, objects: { x: { label: 'x', match: { role: 'r' }, tools: [], states: { open: { anim: 'none' }, close: {} } } } });
eq(migNoIdle.objects.x.initialState, 'open', 'migrate: no idle -> first state is default');
const migEmpty = SE.migrateToV2({ version: 2, objects: { x: { label: 'x', match: { role: 'r' }, tools: [], states: {} } } });
eq(Object.keys(migEmpty.objects.x.states), ['idle'], 'migrate: empty states get a bare idle');
eq(migEmpty.objects.x.states.idle.isDefault, true, 'migrate: bare idle is default');
const migFlag = SE.migrateToV2({ version: 2, objects: { x: { label: 'x', match: { role: 'r' }, tools: [], states: { a: {}, b: { isDefault: true } } } } });
eq(migFlag.objects.x.initialState, 'b', 'migrate: isDefault flag wins -> initialState');
const migInit = SE.migrateToV2({ version: 2, objects: { x: { label: 'x', match: { role: 'r' }, tools: [], initialState: 'a', states: { a: {}, b: {} } } } });
eq(migInit.objects.x.states.a.isDefault, true, 'migrate: initialState without flag -> flag derived');

// defaultStateIdRaw
const drw = { states: { a: {}, b: { isDefault: true } }, initialState: 'a' };
eq(SE.defaultStateIdRaw(drw), 'b', 'defaultStateIdRaw: flag wins');
eq(SE.defaultStateIdRaw({ states: { a: {}, b: {} }, initialState: 'b' }), 'b', 'defaultStateIdRaw: initialState next');
eq(SE.defaultStateIdRaw({ states: { a: {}, b: {} } }), 'a', 'defaultStateIdRaw: first declared last');
eq(SE.defaultStateIdRaw({ states: {} }), null, 'defaultStateIdRaw: empty -> null');

// addState
const t1 = { states: { off: {} }, initialState: 'off' };
ok(SE.addState(t1, 'on').ok, 'addState: plain add');
ok(!SE.addState(t1, '  ').ok, 'addState: blank name rejected');
ok(!SE.addState(t1, 'on').ok, 'addState: duplicate rejected');
ok(SE.addState(t1, 'open (item in)').ok, 'addState: names with spaces/parens OK');
ok(!SE.addState(t1, 'x'.repeat(65)).ok, 'addState: overlong name rejected');

// renameState — order, initialState and transitions follow
const t2 = {
  initialState: 'idle',
  states: { idle: { screen: 'idle' }, mid: {}, active: {} },
  transitions: { idle: { to: 'active', on: 'start' }, mid: [{ to: 'idle' }] },
};
ok(SE.renameState(t2, 'idle', 'off').ok, 'renameState: basic');
eq(Object.keys(t2.states), ['off', 'mid', 'active'], 'renameState: position kept');
eq(t2.initialState, 'off', 'renameState: initialState follows');
eq(t2.states.off.screen, 'idle', 'renameState: record kept');
// single edges normalize to arrays; the renamed state's own source key follows
eq(t2.transitions.off[0].to, 'active', 'renameState: transition source key follows');
eq(t2.transitions.off[0].on, 'start', 'renameState: edge fields kept');
// `to` targets pointing at the renamed state follow too
eq(t2.transitions.mid[0].to, 'off', 'renameState: `to` targets follow the rename');
ok(!SE.renameState(t2, 'off', 'mid').ok, 'renameState: duplicate rejected');
ok(SE.renameState(t2, 'off', 'off').ok, 'renameState: same name is a no-op');
ok(!SE.renameState(t2, 'nope', 'x').ok, 'renameState: unknown state rejected');

// moveState
const t3 = { states: { a: {}, b: {}, c: {} } };
ok(SE.moveState(t3, 'a', 1).ok, 'moveState: later');
eq(Object.keys(t3.states), ['b', 'a', 'c'], 'moveState: order changed');
ok(!SE.moveState(t3, 'b', -1).ok, 'moveState: already first rejected');
ok(!SE.moveState(t3, 'c', 1).ok, 'moveState: already last rejected');

// deleteState guards
const t4 = { states: { only: { isDefault: true }, other: {} }, initialState: 'only' };
ok(!SE.deleteState(t4, 'only').ok, 'deleteState: last state rejected');
ok(!SE.deleteState(t4, 'other').ok === false, 'deleteState: non-default delete allowed (default survives)');
eq(Object.keys(t4.states), ['only'], 'deleteState: non-default removed');
const t5 = {
  initialState: 'a',
  states: { a: { isDefault: true }, b: {}, c: {} },
  transitions: { b: { to: 'c' }, a: { to: 'b' } },
};
ok(!SE.deleteState(t5, 'c').ok, 'deleteState: transition target rejected');
const t5b = {
  initialState: 'a',
  states: { a: { isDefault: true }, b: {}, c: {} },
  transitions: { a: { to: 'b' } },
};
ok(!SE.deleteState(t5b, 'a').ok, 'deleteState: transition source rejected');
// (t5's 'c' is also a target; after removing edges both guards pass)
delete t5.transitions.b;
delete t5.transitions.a;
ok(SE.deleteState(t5, 'c').ok, 'deleteState: unreferenced non-default OK');
ok(!SE.deleteState(t5, 'nope').ok, 'deleteState: unknown rejected');

// setDefaultState
const t6 = { initialState: 'a', states: { a: { isDefault: true }, b: {} } };
ok(SE.setDefaultState(t6, 'b').ok, 'setDefaultState: switch');
eq(t6.initialState, 'b', 'setDefaultState: initialState follows');
eq(t6.states.a.isDefault, undefined, 'setDefaultState: old default cleared');
eq(t6.states.b.isDefault, true, 'setDefaultState: new default flagged');
ok(!SE.setDefaultState(t6, 'zz').ok, 'setDefaultState: unknown rejected');

// frames
const t7 = { states: { s: {} } };
ok(SE.addFrame(t7, 's', 'a.vox').ok, 'addFrame: appends');
ok(SE.addFrame(t7, 's', 'b.vox', 0).ok, 'addFrame: positional insert');
eq(t7.states.s.frames, ['b.vox', 'a.vox'], 'addFrame: insert order');
ok(!SE.addFrame(t7, 's', '  ').ok, 'addFrame: blank rejected');
ok(!SE.addFrame(t7, 'nope', 'x').ok, 'addFrame: unknown state rejected');
ok(SE.addFrame(t7, 's', 'a.vox').ok, 'addFrame: duplicates allowed (frame count matters)');
ok(SE.moveFrame(t7, 's', 2, -1).ok, 'moveFrame: earlier');
eq(t7.states.s.frames, ['b.vox', 'a.vox', 'a.vox'], 'moveFrame: order changed');
ok(!SE.moveFrame(t7, 's', 0, -1).ok, 'moveFrame: edge rejected');
ok(SE.removeFrame(t7, 's', 1).ok, 'removeFrame: removes');
eq(t7.states.s.frames, ['b.vox', 'a.vox'], 'removeFrame: result');
ok(!SE.removeFrame(t7, 's', 9).ok, 'removeFrame: out of range rejected');

// setStateField
const t8 = { states: { s: {} } };
ok(SE.setStateField(t8, 's', 'label', 'Heating').ok, 'setStateField: label');
eq(t8.states.s.label, 'Heating', 'setStateField: label stored');
ok(SE.setStateField(t8, 's', 'label', '').ok, 'setStateField: empty label clears');
eq('label' in t8.states.s, false, 'setStateField: cleared key removed');
ok(SE.setStateField(t8, 's', 'onEnter', 'microwave_start').ok, 'setStateField: onEnter (length-checked only)');
ok(SE.setStateField(t8, 's', 'onExit', '').ok, 'setStateField: onExit empty clears');
ok(!SE.setStateField(t8, 's', 'duration', -1).ok, 'setStateField: negative duration rejected');
ok(!SE.setStateField(t8, 's', 'duration', 'abc').ok, 'setStateField: NaN duration rejected');
ok(SE.setStateField(t8, 's', 'duration', 0.9).ok, 'setStateField: positive duration');
ok(!SE.setStateField(t8, 's', 'tickRate', 0).ok, 'setStateField: zero tickRate rejected');
ok(SE.setStateField(t8, 's', 'tickRate', 12).ok, 'setStateField: tickRate');
ok(SE.setStateField(t8, 's', 'loop', true).ok, 'setStateField: loop');
eq(t8.states.s.loop, true, 'setStateField: loop stored');
// anim/screen accept any string at the pure layer — unknown recipes are
// caught by the ui.js Apply-time validator (the editor UI only offers known
// recipes via its selects), so the setter stays permissive here.
ok(SE.setStateField(t8, 's', 'anim', 'nope_anim').ok, 'setStateField: anim accepted raw');
ok(SE.setStateField(t8, 's', 'screen', 'weird').ok, 'setStateField: screen accepted raw');
ok(!SE.setStateField(t8, 's', 'bogus', 1).ok, 'setStateField: unknown field rejected');
ok(!SE.setStateField(t8, 'nope', 'label', 'x').ok, 'setStateField: unknown state rejected');

// validateLinks
const t9 = { states: { a: { onEnter: 'terminal' }, b: { onExit: 'bogus' }, c: { onEnter: 'also_bogus' } } };
const linkErrs = SE.validateLinks(t9, KNOWN_ACTIONS);
eq(linkErrs.length, 2, 'validateLinks: flags both unknown actions');
ok(linkErrs[0].indexOf('state "b"') !== -1 && linkErrs[0].indexOf('bogus') !== -1, 'validateLinks: names state + action');
eq(SE.validateLinks(t9, []).length, 3, 'validateLinks: empty known list flags every link');
eq(SE.validateLinks(t9, undefined).length, 0, 'validateLinks: no list supplied -> no complaints');
eq(SE.validateLinks(t9, KNOWN_ACTIONS.concat(['bogus', 'also_bogus'])).length, 0, 'validateLinks: known list resolves');

// statePlayback (preview resolution rules)
const t10 = {
  frameCycles: { rot: { frames: ['r0', 'r1'], fps: 4, loop: true } },
  states: {
    inline: { frames: ['f0', 'f1', 'f2'], tickRate: 10, loop: false },
    ref: { frameCycle: 'rot' },
    missing: { frameCycle: 'nope' },
    plain: {},
  },
};
const pbInline = SE.statePlayback(t10, 'inline');
eq(pbInline.frames, ['f0', 'f1', 'f2'], 'statePlayback: inline frames');
eq(pbInline.tickMs, 100, 'statePlayback: tickRate -> tickMs');
eq(pbInline.loop, false, 'statePlayback: loop flag honored');
const pbRef = SE.statePlayback(t10, 'ref');
eq(pbRef.frames, ['r0', 'r1'], 'statePlayback: registry frames via frameCycle');
eq(pbRef.tickMs, 250, 'statePlayback: cycle fps -> tickMs');
eq(pbRef.loop, true, 'statePlayback: cycle loop honored');
eq(SE.statePlayback(t10, 'missing'), null, 'statePlayback: unknown cycle -> null');
eq(SE.statePlayback(t10, 'plain'), null, 'statePlayback: no frames -> null');
eq(SE.statePlayback(t10, 'nope'), null, 'statePlayback: unknown state -> null');
// inline frames win over a frameCycle ref
const t10b = { frameCycles: { rot: { frames: ['r0'] } }, states: { s: { frames: ['f0'], frameCycle: 'rot' } } };
eq(SE.statePlayback(t10b, 's').frames, ['f0'], 'statePlayback: inline beats registry');
// default fps when nothing specified
const t10c = { states: { s: { frames: ['f0', 'f1'] } } };
eq(SE.statePlayback(t10c, 's').tickMs, 1000 / 6, 'statePlayback: default 6 fps');

// ---------------------------------------------------------------------------
console.log('\n== acceptance: computer off/on/in-use (real validator) ==');
const validate = loadValidator();

const accDraft = SE.migrateToV2(bundled);
ok(SE.renameState(accDraft.objects.computer, 'idle', 'off').ok, 'computer: rename idle -> off');
ok(SE.renameState(accDraft.objects.computer, 'interacting', 'on').ok, 'computer: rename interacting -> on');
ok(SE.renameState(accDraft.objects.computer, 'active', 'in use').ok, 'computer: rename active -> in use');
eq(Object.keys(accDraft.objects.computer.states), ['off', 'on', 'in use'], 'computer: state order kept');
eq(accDraft.objects.computer.initialState, 'off', 'computer: default is off');
eq(accDraft.objects.computer.states['in use'].anim, 'screen_busy', 'computer: recipes survived renames');
const accV = validate(accDraft, KNOWN_ACTIONS);
ok(accV.ok, 'computer: config validates' + (accV.ok ? '' : ' — ' + accV.errors.join('; ')));

// edits survive reload (localStorage round-trip is JSON stringify/parse)
const reloaded = JSON.parse(JSON.stringify(accDraft));
eq(SE.migrateToV2(reloaded), reloaded, 'reload: re-migrate is a no-op (persisted shape stable)');
ok(validate(reloaded, KNOWN_ACTIONS).ok, 'reload: reloaded config still validates');

// ---------------------------------------------------------------------------
console.log('\n== acceptance: microwave 5-state machine (pure ops) ==');
const mwDraft = SE.migrateToV2(bundled);
mwDraft.objects.microwave = {
  label: 'microwave',
  match: { catalogId: 'Test/Microwave_01' },
  tools: [],
  initialState: 'off',
  states: { off: { label: 'Off', isDefault: true } },
};
const mw = mwDraft.objects.microwave;
['open', 'open (item in)', 'closed', 'closed (item in, rotating)'].forEach((s) => ok(SE.addState(mw, s).ok, 'microwave: add "' + s + '"'));
ok(SE.setDefaultState(mw, 'off').ok, 'microwave: off is default');
const rot = 'closed (item in, rotating)';
['spin0.vox', 'spin1.vox', 'spin2.vox'].forEach((f) => ok(SE.addFrame(mw, rot, f).ok, 'microwave: frame ' + f));
ok(SE.setStateField(mw, rot, 'loop', true).ok, 'microwave: rotating state loops');
ok(SE.setStateField(mw, rot, 'tickRate', 12).ok, 'microwave: rotating state 12 fps');
ok(SE.setStateField(mw, rot, 'onEnter', 'microwave_start').ok, 'microwave: onEnter linked');
ok(SE.setStateField(mw, rot, 'onExit', 'microwave_stop').ok, 'microwave: onExit linked');
eq(Object.keys(mw.states), ['off', 'open', 'open (item in)', 'closed', rot], 'microwave: full state list in order');
eq(SE.statePlayback(mw, rot).frames, ['spin0.vox', 'spin1.vox', 'spin2.vox'], 'microwave: preview resolves frames');
eq(SE.validateLinks(mw, KNOWN_ACTIONS).length, 0, 'microwave: links valid');
const mwV = validate(mwDraft, KNOWN_ACTIONS);
ok(mwV.ok, 'microwave: config validates' + (mwV.ok ? '' : ' — ' + mwV.errors.join('; ')));
// other types untouched by the microwave edit session
eq(mwDraft.objects.door, mig.objects.door, 'isolation: door untouched');
eq(mwDraft.objects.tv, mig.objects.tv, 'isolation: tv untouched');
eq(mwDraft.objects.computer, mig.objects.computer, 'isolation: computer untouched');
// invalid link is blocked with a message
mw.states[rot].onEnter = 'nope_not_a_tool';
const badLinks = SE.validateLinks(mw, KNOWN_ACTIONS);
eq(badLinks.length, 1, 'microwave: bogus onEnter flagged');
const mwBadV = validate(mwDraft, KNOWN_ACTIONS);
ok(!mwBadV.ok, 'microwave: bogus onEnter fails validation');
ok(mwBadV.errors.some((e) => e.indexOf('is not a known tool/action') !== -1), 'microwave: error message names the problem');
mw.states[rot].onEnter = 'microwave_start';
ok(validate(mwDraft, KNOWN_ACTIONS).ok, 'microwave: fixing the link restores validity');

// ---------------------------------------------------------------------------
console.log('\n== DOM layer: editor smoke test ==');
{
  const SE2 = loadEditor(); // fresh module state
  const draft = SE2.migrateToV2(bundled);
  const root = makeEl('div');
  let renders = 0;
  const ctx = {
    draft,
    base: bundled,
    knownActions: KNOWN_ACTIONS,
    countInstances: () => 0,
    onBindTool: (key, tool) => {
      const o = draft.objects[key];
      if (o && o.tools.indexOf(tool) === -1) o.tools.push(tool);
      ctx.onMutate();
    },
    catalogModels: [{ id: 'Test/Microwave_01', label: 'Microwave', category: 'Test' }],
    onMutate: () => { renders++; SE2.render(root, ctx); },
    sfx: undefined,
  };
  SE2.render(root, ctx);

  // 1. type picker lists catalog types
  eq(qa(root, 'se-type').length, 3, 'dom: type picker lists computer/door/tv');
  const labels = qa(root, 'se-type-label').map((e) => e.textContent);
  eq(labels, ['computer', 'door', 'tv'], 'dom: picker labels');

  // 2. create the microwave type through the form
  fire(byText(root, 'button', '+ New type'), 'click');
  eq(qa(root, 'se-typeform').length, 1, 'dom: type form opens');
  const form = q(root, 'se-typeform');
  const modelSel = qaTag(form, 'select')[0];
  const labelIn = inputByPlaceholder(form, 'display label, e.g. Microwave');
  const keyIn = inputByPlaceholder(form, 'type key, e.g. microwave');
  modelSel.value = 'Test/Microwave_01';
  fire(modelSel, 'change');
  eq(labelIn.value, 'Microwave', 'dom: catalog pick fills label');
  eq(keyIn.value, SE2.slugify('Test/Microwave_01'), 'dom: catalog pick fills slugified key');
  keyIn.value = 'microwave';
  fire(keyIn, 'input'); // marks keyEdited
  fire(byText(form, 'button', 'Create type'), 'click');
  ok(!!draft.objects.microwave, 'dom: type created');
  eq(draft.objects.microwave.initialState, 'idle', 'dom: created type has idle default');
  eq(draft.objects.microwave.match.catalogId, 'Test/Microwave_01', 'dom: catalog match stored');

  // 3. form validation blocks bad input with inline messages
  fire(byText(root, 'button', '+ New type'), 'click');
  const form2 = q(root, 'se-typeform');
  const err2 = q(form2, 'se-form-err');
  fire(byText(form2, 'button', 'Create type'), 'click');
  ok(err2.textContent.indexOf('type key is required') !== -1, 'dom: empty key blocked inline');
  const keyIn2 = inputByPlaceholder(form2, 'type key, e.g. microwave');
  keyIn2.value = 'MICRO WAVE';
  fire(byText(form2, 'button', 'Create type'), 'click');
  ok(err2.textContent.indexOf('must be lowercase') !== -1, 'dom: bad key chars blocked inline');
  keyIn2.value = 'computer';
  fire(byText(form2, 'button', 'Create type'), 'click');
  ok(err2.textContent.indexOf('already exists') !== -1, 'dom: duplicate key blocked inline');
  fire(byText(form2, 'button', 'Cancel'), 'click');
  eq(qa(root, 'se-typeform').length, 0, 'dom: cancel closes the form');

  // 4. add the five states through the add-state form
  const mwStates = ['off', 'open', 'open (item in)', 'closed', 'closed (item in, rotating)'];
  mwStates.forEach((s, i) => {
    fire(byText(root, 'button', '+ Add state'), 'click');
    const addIn = inputByPlaceholder(root, 'state name, e.g. open (item)');
    addIn.value = s;
    fire(addIn, 'keydown', { key: 'Enter' });
    ok(!!draft.objects.microwave.states[s], 'dom: state "' + s + '" added via form');
    if (i === 0) {
      // duplicate blocked inline
      fire(byText(root, 'button', '+ Add state'), 'click');
      const addIn2 = inputByPlaceholder(root, 'state name, e.g. open (item)');
      addIn2.value = s;
      fire(byText(root, 'button', 'Add'), 'click');
      const addErr = q(root, 'se-form-err');
      ok(addErr && addErr.textContent.indexOf('already exists') !== -1, 'dom: duplicate state blocked inline');
      fire(byText(root, 'button', '+ Add state'), 'click'); // toggle closed again
    }
  });
  // remove the auto-created idle default (non-default now? no — idle is default;
  // set off as default first, then delete idle)
  function rowFor(name) {
    const rows = qa(root, 'se-state-row');
    for (let i = 0; i < rows.length; i++) {
      const inp = rows[i].children.filter((c) => c.className === 'se-state-name-input')[0];
      if (inp && inp.value === name) return rows[i];
    }
    return null;
  }
  fire(qa(rowFor('off'), 'se-star')[0], 'click');
  eq(draft.objects.microwave.initialState, 'off', 'dom: star sets off as default');
  eq(draft.objects.microwave.states.off.isDefault, true, 'dom: isDefault flag set');
  // deleting the default is blocked inline
  const delBtns = rowFor('off').children.filter((c) => c.tagName === 'BUTTON');
  fire(delBtns[delBtns.length - 1], 'click');
  const opErr = q(root, 'se-op-err');
  ok(opErr && opErr.textContent.indexOf('is the default') !== -1, 'dom: default delete blocked inline');
  fire(rowFor('idle').children.filter((c) => c.tagName === 'BUTTON').pop(), 'click');
  ok(!draft.objects.microwave.states.idle, 'dom: non-default idle deleted');

  // 5. frames + cycle + links on the rotating state
  fire(rowFor('closed (item in, rotating)'), 'click'); // select the row
  ok(qa(root, 'se-state-detail').length === 1, 'dom: state detail opens');
  const frameIn = inputByPlaceholder(root, 'frame ref, e.g. computer_c0.vox');
  ['spin0.vox', 'spin1.vox', 'spin2.vox'].forEach((f) => {
    frameIn.value = f;
    fire(frameIn, 'keydown', { key: 'Enter' });
  });
  eq(draft.objects.microwave.states['closed (item in, rotating)'].frames,
    ['spin0.vox', 'spin1.vox', 'spin2.vox'], 'dom: frames added via form');
  eq(qa(root, 'se-frame-chip').length, 3, 'dom: frame chips rendered');
  // reorder: move chip 2 later
  const chip2 = qa(root, 'se-frame-chip')[1];
  fire(chip2.children.filter((c) => c.title === 'move later')[0], 'click');
  eq(draft.objects.microwave.states['closed (item in, rotating)'].frames,
    ['spin0.vox', 'spin2.vox', 'spin1.vox'], 'dom: frame reorder via chip button');
  // loop + tick rate
  const chk = qaTag(root, 'input').filter((i) => i.type === 'checkbox')[0];
  chk.checked = true;
  fire(chk, 'change');
  eq(draft.objects.microwave.states['closed (item in, rotating)'].loop, true, 'dom: loop checkbox');
  const tick = inputByPlaceholder(root, '6');
  tick.value = '12';
  fire(tick, 'change');
  eq(draft.objects.microwave.states['closed (item in, rotating)'].tickRate, 12, 'dom: tick rate input');
  tick.value = '0';
  fire(tick, 'change');
  ok(q(root, 'se-op-err') && q(root, 'se-op-err').textContent.indexOf('positive') !== -1, 'dom: bad tick rate blocked inline');
  tick.value = '12';
  fire(tick, 'change');
  // preview caption reflects the cycle
  const cap = q(root, 'se-preview-cap');
  ok(cap.textContent.indexOf('3 frames') !== -1 && cap.textContent.indexOf('loop') !== -1 && cap.textContent.indexOf('12 fps') !== -1,
    'dom: preview caption shows frames/loop/fps');

  // 6. action links with inline validation
  const enterIn = inputByPlaceholder(root, 'action invoked on enter');
  enterIn.value = 'microwave_start';
  fire(enterIn, 'change');
  eq(draft.objects.microwave.states['closed (item in, rotating)'].onEnter, 'microwave_start', 'dom: onEnter set');
  eq(qa(root, 'se-inline-err').length, 0, 'dom: no inline error for known action');
  enterIn.value = 'bogus_tool';
  fire(enterIn, 'change');
  const inline = q(root, 'se-inline-err');
  ok(inline && inline.textContent.indexOf('not a known tool/action') !== -1, 'dom: unknown action inline error');
  enterIn.value = 'microwave_start';
  fire(enterIn, 'change');
  eq(qa(root, 'se-inline-err').length, 0, 'dom: inline error clears when fixed');
  const exitIn = inputByPlaceholder(root, 'action invoked on exit');
  exitIn.value = 'microwave_stop';
  fire(exitIn, 'change');
  eq(draft.objects.microwave.states['closed (item in, rotating)'].onExit, 'microwave_stop', 'dom: onExit set');

  // 7. rename via the inline name input
  const nameIn = rowFor('open').children.filter((c) => c.className === 'se-state-name-input')[0];
  nameIn.value = 'open (door)';
  fire(nameIn, 'change');
  ok(!!draft.objects.microwave.states['open (door)'] && !draft.objects.microwave.states.open, 'dom: rename via name input');

  // 8. reorder states via row buttons
  const before = Object.keys(draft.objects.microwave.states);
  const rowOpen = rowFor('open (door)');
  fire(rowOpen.children.filter((c) => c.title === 'move later')[0], 'click');
  const after = Object.keys(draft.objects.microwave.states);
  ok(before.indexOf('open (door)') === 1 && after.indexOf('open (door)') === 2, 'dom: state reorder via row button');

  // 9. tool binding through the known-actions select
  const bindSel = qaTag(root, 'select').filter((s) => s.title === 'known tool/action')[0];
  bindSel.value = 'microwave_start';
  fire(byText(root, 'button', '+ Bind'), 'click');
  ok(draft.objects.microwave.tools.indexOf('microwave_start') !== -1, 'dom: tool bound via select');

  // 10. revert-to-base button restores the type's original record
  // (microwave did not exist in base -> revert removes it)
  const revertBtn = byText(root, 'button', 'Revert type');
  if (revertBtn) {
    fire(revertBtn, 'click');
    ok(!draft.objects.microwave, 'dom: revert removes a type absent from base');
  } else {
    ok(false, 'dom: revert button present');
  }

  // 11. final config validates through the real validator
  const fin = validate(draft, KNOWN_ACTIONS);
  ok(fin.ok, 'dom: final config validates' + (fin.ok ? '' : ' — ' + fin.errors.join('; ')));
  // source config untouched
  eq(bundled.version, 1, 'dom: source config still v1');
  eq(Object.keys(bundled.objects), ['computer', 'door', 'tv'], 'dom: source config untouched');
}

console.log('\n' + (failed ? failed + ' FAILURES' : 'all object-states-editor tests passed'));
process.exit(failed ? 1 : 0);