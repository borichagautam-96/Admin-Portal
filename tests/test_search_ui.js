// Search palette logic: result registration, per-role people rows, escaping, keyboard moves, hand-offs.
// Run with: node tests/test_search_ui.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..', 'portal', 'static', 'js');

function makeSandbox(isAdmin) {
  const els = {};
  const fake = (id) => els[id] || (els[id] = {
    id, innerHTML: '', attrs: {}, value: '', classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    querySelectorAll: () => [], focus() {},
  });
  const calls = [];
  const sandbox = {
    console, setTimeout, clearTimeout,
    document: { getElementById: fake, contains: () => false, addEventListener() {} },
    State: {
      currentUser: { id: 1 }, isAdmin: () => isAdmin,
      formatDate: (s) => String(s), formatRequestNumber: (s) => String(s || ''),
      setView: (v) => calls.push(['setView', v]),
    },
    API: {},
    __calls: calls, __els: els,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'security.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'components', 'search.js'), 'utf8'), sandbox);
  sandbox.window.RequestsComponent = { openRequestDrawer: (id) => calls.push(['drawer', id]) };
  sandbox.window.AvailabilityComponent = { open: (o) => calls.push(['availability', JSON.parse(JSON.stringify(o))]) };
  sandbox.window.UserManagementComponent = { searchQuery: '', activeFilter: 'x' };
  return sandbox;
}

const evil = '<img src=x onerror=alert(1)>';
const result = {
  requests: [{ id: 7, request_number: 'CR-2026-0007', meeting_title: evil, request_date: '2026-06-01', status: 'UNDER_REVIEW', requested_by: 'Asha' }],
  rooms: [{ id: 2, room_name: 'Godavari', location: 'Floor 2', capacity: 12 }],
  users: [{ id: 9, employee_id: 'PS123', name: 'Ravi <b>K</b>', department_name: 'Finance', designation: 'Lead' }],
};

// ---- admin: all three groups are selectable, in display order
{
  const sb = makeSandbox(true);
  const S = sb.window.SearchComponent;
  S.show(result, 'cr');
  const html = sb.__els.globalSearchResults.innerHTML;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.items.map((i) => i.kind))), ['request', 'room', 'user']);
  assert.strictEqual(S.active, 0, 'first result is highlighted');
  assert.ok(html.includes('id="gs-opt-0"') && html.includes('id="gs-opt-1"') && html.includes('id="gs-opt-2"'));
  assert.ok(html.indexOf('Requests') < html.indexOf('Rooms') && html.indexOf('Rooms') < html.indexOf('People'));
  assert.ok(!html.includes('<img') && !html.includes('<b>K</b>'), 'titles and names are escaped');
  assert.ok(html.includes('role="listbox"') === false, 'the listbox role is on the container, not repeated in results');
  assert.ok(html.includes('role="option"') && html.includes('role="group"'));
  assert.ok(html.includes('Asha'), 'staff see who raised the request');

  // activation hands off to the right place
  S.activate(0); S.activate(1); S.activate(2);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.__calls)), [
    ['drawer', 7], ['availability', { roomId: 2 }], ['setView', 'usermanagement'],
  ]);
  assert.strictEqual(sb.window.UserManagementComponent.searchQuery, 'PS123', 'user list opens filtered to that person');
  assert.strictEqual(sb.window.UserManagementComponent.activeFilter, 'all');
}

// ---- employee: people are information only (no option role, not selectable), requester name hidden
{
  const sb = makeSandbox(false);
  const S = sb.window.SearchComponent;
  S.show(result, 'cr');
  const html = sb.__els.globalSearchResults.innerHTML;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.items.map((i) => i.kind))), ['request', 'room']);
  assert.ok(html.includes('is-info') && !html.includes('User Management'));
  assert.ok(!html.includes('Asha'), 'the requester name is not shown to employees');
  assert.ok(!html.includes('Finance') && !html.includes('Lead'), 'no department or designation for employees');
  S.activate(5);                                              // out of range: nothing happens
  assert.strictEqual(sb.__calls.length, 0);
}

// ---- empty result shows the query, escaped
{
  const sb = makeSandbox(true);
  const S = sb.window.SearchComponent;
  S.show({ requests: [], rooms: [], users: [] }, evil);
  const html = sb.__els.globalSearchResults.innerHTML;
  assert.ok(html.includes('No matches') && !html.includes('<img'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.items)), []);
  assert.strictEqual(S.active, -1);
}

// ---- keyboard: arrows wrap, Enter opens the highlighted row, Escape closes without propagating
{
  const sb = makeSandbox(true);
  const S = sb.window.SearchComponent;
  S.show(result, 'cr');
  const key = (k) => { const e = { key: k, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } }; S.onKey(e); return e; };
  key('ArrowDown'); assert.strictEqual(S.active, 1);
  key('ArrowDown'); key('ArrowDown'); assert.strictEqual(S.active, 0, 'wraps from the last to the first');
  key('ArrowUp'); assert.strictEqual(S.active, 2, 'wraps from the first to the last');
  assert.ok(key('ArrowUp').prevented, 'arrows do not move the text caret');
  S.active = 1;                                               // the room row
  key('Enter');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.__calls)), [['availability', { roomId: 2 }]], 'Enter opens the highlighted row');
  assert.ok(key('Escape').stopped, 'Escape is handled here and does not also close the drawer behind');
}

// ---- hint and query handling
{
  const sb = makeSandbox(true);
  const S = sb.window.SearchComponent;
  let asked = 0;
  S.run = () => { asked++; };                                 // count how many searches would be sent
  S.schedule('a');                                            // too short: nothing is sent
  assert.ok(sb.__els.globalSearchResults.innerHTML.includes('at least 2 characters'));
  S.schedule('   ');                                          // blanks do not count
  S.schedule(' a ');
  assert.strictEqual(asked, 0);
  assert.strictEqual(S.items.length, 0);
}

console.log('search ui: all assertions passed');
