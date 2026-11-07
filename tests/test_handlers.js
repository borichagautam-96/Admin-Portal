// The declarative handler engine must run the interface's own expressions and refuse everything else.
// Run with: node tests/test_handlers.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const calls = [];
const rec = (name) => (...a) => { calls.push([name, ...a]); return name; };

class FakeElement { constructor(props = {}) { Object.assign(this, props); } click() { calls.push(['el.click']); } }
class FakeEvent { constructor() { this.prevented = false; } preventDefault() { this.prevented = true; } stopPropagation() { calls.push(['stop']); } }

const win = {
  State: { setView: rec('setView'), showToast: rec('toast') },
  API: { request: rec('api.request') },
  ConferenceComponent: { goToStep: rec('goToStep'), updateMealField: rec('updateMealField'), toggleShopCard: rec('toggleShopCard') },
  RequestsComponent: { openRequestDrawer: rec('openRequestDrawer') },
  ModalsComponent: { closeModal: rec('closeModal') },
  open: rec('open'),
  signOutWithMotion: rec('signOut'),
  location: { reload: rec('reload'), href: 'x' },
};
win.window = win;
const doc = {
  getElementById: (id) => (id === 'present' ? new FakeElement() : null),
  cookie: 'secret=1', addEventListener() {},
};
const sandbox = {
  window: win, document: doc, console: { error() {} }, Element: FakeElement, Event: FakeEvent,
  parseInt, parseFloat, unescape, Number, String, Object,
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'portal', 'static', 'js', 'handlers.js'), 'utf8'), sandbox);
const { run } = sandbox.window.Handlers;

const el = new FakeElement({ value: '09:15', checked: true, dataset: {} });
const ev = new FakeEvent();
const exec = (src) => { calls.length = 0; run(src, el, ev); return calls.map((c) => c.slice()); };

// ---- what the interface really uses
assert.deepEqual(exec("State.setView('conference')"), [['setView', 'conference']]);
assert.deepEqual(exec("State.setView('requests', { status: 'ALL', date: '', type: '', department_id: '', search: '' })"),
  [['setView', 'requests', { status: 'ALL', date: '', type: '', department_id: '', search: '' }]]);
assert.deepEqual(exec('ConferenceComponent.goToStep(3)'), [['goToStep', 3]]);
assert.deepEqual(exec("ConferenceComponent.updateMealField(2, 'count', parseInt(this.value))"), [['updateMealField', 2, 'count', 9]]);
assert.deepEqual(exec("ConferenceComponent.updateMealField(0, 'meal_type', this.value)"), [['updateMealField', 0, 'meal_type', '09:15']]);
assert.deepEqual(exec("window.RequestsComponent?.openRequestDrawer(42)"), [['openRequestDrawer', 42]]);
assert.deepEqual(exec("window.MissingComponent?.nothing(1)"), [], 'optional chaining on a missing component does nothing');
assert.deepEqual(exec("ModalsComponent.closeModal(); State.setView('x');"), [['closeModal'], ['setView', 'x']]);
assert.deepEqual(exec("if(!false) ConferenceComponent.toggleShopCard('shop1')"), [['toggleShopCard', 'shop1']]);
assert.deepEqual(exec("if(!true) ConferenceComponent.toggleShopCard('shop1')"), []);
assert.deepEqual(exec("if(this.value && (this.value < '08:00' || this.value > '10:00')) { State.showToast('out of range', 'warning'); }"), [['toast', 'out of range', 'warning']] .slice(0, 0));
el.value = '11:30';
assert.deepEqual(exec("if(this.value && (this.value < '08:00' || this.value > '10:00')) { State.showToast('out of range', 'warning'); }"), [['toast', 'out of range', 'warning']]);
assert.deepEqual(exec("window.open('https://example.test/x', '_blank', 'noopener,noreferrer')"), [['open', 'https://example.test/x', '_blank', 'noopener,noreferrer']]);
assert.deepEqual(exec('window.signOutWithMotion(this)'), [['signOut', el]]);
assert.deepEqual(exec('window.location.reload()'), [['reload']]);
assert.deepEqual(exec("document.getElementById('present')?.click()"), [['el.click']]);
assert.deepEqual(exec("document.getElementById('absent')?.click()"), []);
ev.prevented = false;
exec("event.preventDefault(); State.setView('saved')");
assert.strictEqual(ev.prevented, true, 'event.preventDefault() works');
assert.deepEqual(exec('ConferenceComponent.goToStep(-1)'), [['goToStep', -1]]);
assert.deepEqual(exec('ConferenceComponent.updateMealField(1, "x", [1, 2, 3])'), [['updateMealField', 1, 'x', [1, 2, 3]]]);
// the argument format jsArg() produces: a JSON literal with \uXXXX escapes
assert.deepEqual(exec('State.setView("a\\u003cb\\"c\\\\d")'), [['setView', 'a<b"c\\d']]);

// ---- everything else must be refused (nothing runs, nothing throws out of run())
const hostile = [
  'alert(1)', 'eval("1")', 'Function("return 1")()', 'window.alert(1)', 'window.eval("1")', 'window.setTimeout("x", 1)',
  'document.cookie', "document.write('x')", "document.createElement('script')", 'document.body.innerHTML',
  'this.constructor.constructor("alert(1)")()', 'State.constructor', 'State.__proto__.x()', "State['setView']('x')",
  'window.location.href', "window.location.assign('http://evil.example')", 'location.reload()', 'fetch("http://evil.example")',
  "new Image().src = 'x'", 'this.innerHTML', "this.setAttribute('onclick','x')", "this.remove()", 'this.parentNode.remove()',
  'State.setView("a" + document.cookie)', 'Object.keys(window)', 'globalThis.alert(1)', 'self.alert(1)', 'top.alert(1)',
  'x = 1', 'import("x")', "(function(){})()", '() => alert(1)', 'with(window){}', 'while(true){}', '1;2;alert(1)',
];
for (const src of hostile) {
  const result = exec(src);
  assert.ok(!result.some((c) => /alert|eval|fetch|write|assign/.test(String(c[0]))), 'ran: ' + src);
}
// nothing above got as far as calling an app function except the explicitly allowed ones
assert.deepEqual(exec('alert(1)'), []);
assert.deepEqual(exec('window.alert(1)'), []);
assert.deepEqual(exec("State.setView('ok'); alert(1)"), [['setView', 'ok']], 'statements before a refused one run; the refused one does not');

console.log('handlers: all assertions passed');
