// Room availability component: date maths, slot states, escaping, booking hand-off guard.
// Run with: node tests/test_availability.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..', 'portal', 'static', 'js');
const started = [];
const sandbox = {
  console,
  document: { getElementById: () => null, contains: () => false },
  State: {
    conferenceRooms: [{ id: 1, room_name: 'Ganga' }, { id: 2, room_name: 'Godavari' }],
    formatDate: (s) => String(s),
    setView: () => {},
  },
  API: {},
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'security.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'components', 'availability.js'), 'utf8'), sandbox);
sandbox.window.ConferenceComponent = { startBooking: (o) => started.push(o) };
const A = sandbox.window.AvailabilityComponent;

const VOID = new Set(['br', 'hr', 'img', 'input', 'path', 'circle', 'rect', 'line', 'polyline', 'meta']);
function balanced(html) {
  const stack = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/?)>/g;
  let m;
  while ((m = re.exec(html))) {
    const [, close, tag, self] = m;
    const t = tag.toLowerCase();
    if (VOID.has(t) || self) continue;
    if (!close) stack.push(t);
    else if (stack.pop() !== t) return false;
  }
  return stack.length === 0;
}

// ---- date helpers
assert.strictEqual(A.isValidKey('2026-02-28'), true);
assert.strictEqual(A.isValidKey('2026-02-30'), false, 'impossible day');
assert.strictEqual(A.isValidKey('2026-13-01'), false, 'impossible month');
for (const bad of ['', null, undefined, '26-02-28', '2026/02/28', '2026-2-8', "2026-02-28'; drop", 20260228]) {
  assert.strictEqual(A.isValidKey(bad), false, 'rejects ' + String(bad));
}
assert.strictEqual(A.shift('2026-01-31', 1), '2026-02-01');
assert.strictEqual(A.shift('2026-03-01', -1), '2026-02-28');
assert.strictEqual(A.shift('2026-12-31', 1), '2027-01-01');
assert.strictEqual(A.shift('2026-03-29', 1), '2026-03-30', 'clock-change weekends do not skip a day');
assert.strictEqual(A.shift('2026-10-25', 1), '2026-10-26');
assert.strictEqual(A.todayKey(), (() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; })());

// ---- slot helpers
const slots = (n, free = true, title = null) => Array.from({ length: n }, (_, i) => {
  const mins = 8 * 60 + i * 30;
  const f = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return { start_time: f(mins), end_time: f(mins + 30), is_available: free, meeting_title: title };
});
const future = A.shift(A.todayKey(), 3);
const past = A.shift(A.todayKey(), -3);

assert.strictEqual(A.freeSummary(slots(24), future), '12 h free');
assert.strictEqual(A.freeSummary(slots(3), future), '1 h 30 m free');
assert.strictEqual(A.freeSummary(slots(1), future), '30 m free');
assert.strictEqual(A.freeSummary(slots(24, false), future), 'No free slots');
assert.strictEqual(A.freeSummary(slots(24), past), 'No free slots', 'past days have nothing left to book');

assert.strictEqual(A.isPast(past, slots(1)[0]), true);
assert.strictEqual(A.isPast(future, slots(1)[0]), false);

// ---- cells: booked beats passed, titles are escaped
const evil = '<img src=x onerror=alert(1)>';
const busyCell = A.renderCell({ ...slots(1)[0], is_available: false, meeting_title: evil }, past);
assert.ok(busyCell.includes('is-busy'), 'a booked slot stays booked even in the past');
assert.ok(!busyCell.includes('<img'), 'meeting title is escaped');
assert.ok(A.renderCell(slots(1)[0], past).includes('is-past'));
assert.ok(A.renderCell(slots(1)[0], future).includes('is-free'));
assert.ok(A.renderCell({ ...slots(1)[0], is_available: false, meeting_title: null }, future).includes('Reserved'));

// ---- day view
A.date = future;
A.dayData = [
  { room: { id: 1, room_name: 'Ganga <b>', capacity: 20 }, timeline: slots(24) },
  { room: { id: 2, room_name: "Go'davari", capacity: 8 }, timeline: slots(24, false, evil) },
];
let html = A.renderDay();
assert.ok(balanced(html), 'day view markup is balanced');
assert.ok(!html.includes('<b>') && !html.includes('<img'), 'room and meeting names are escaped');
assert.ok(html.includes('12 h free') && html.includes('No free slots'));
assert.strictEqual((html.match(/avail-cell/g) || []).length, 48, '24 slots x 2 rooms');
assert.strictEqual((html.match(/AvailabilityComponent\.bookRoom\(/g) || []).length, 2, 'future day offers Book on each row');
A.date = past;
assert.strictEqual((A.renderDay().match(/AvailabilityComponent\.bookRoom\(/g) || []).length, 0, 'no Book button for a past day');
A.dayData = [];
assert.ok(A.renderDay().includes('No active conference rooms'));

// ---- week view
A.roomId = 1;
A.weekData = Array.from({ length: 7 }, (_, i) => ({ date: A.shift(A.todayKey(), i - 1), room: { id: 1, room_name: 'Ganga', capacity: 20 }, timeline: slots(24) }));
html = A.renderWeek();
assert.ok(balanced(html), 'week view markup is balanced');
assert.strictEqual((html.match(/<tr>/g) || []).length, 8, 'header + 7 days');
assert.strictEqual((html.match(/AvailabilityComponent\.bookRoom\(/g) || []).length, 6, 'yesterday has no Book, the other six do');
A.weekData = [{ date: future, room: null, timeline: [] }];
assert.ok(A.renderWeek().includes('Pick a room'));

// ---- shell
const shell = A.renderShell();
assert.ok(balanced(shell), 'shell markup is balanced');
assert.ok(shell.includes('role="dialog"') && shell.includes('aria-modal="true"') && shell.includes('aria-labelledby="availTitle"'));
assert.ok(shell.includes('<option value="1">Ganga</option>'));

// ---- booking hand-off: only a valid, non-past date reaches the booking form
A.bookRoom(1, 'Ganga', past);
A.bookRoom(1, 'Ganga', 'not-a-date');
A.bookRoom(1, 'Ganga', "2026-01-01'); alert(1);//");
assert.strictEqual(started.length, 0, 'past / invalid dates are refused');
A.bookRoom(2, 'Godavari', future);
assert.strictEqual(started.length, 1);
assert.deepStrictEqual(JSON.parse(JSON.stringify(started[0])), { date: future, roomId: 2, roomName: 'Godavari' });

// setDate ignores junk (a cleared date input sends an empty string)
A.date = future;
A.setDate('');
A.setDate('2026-02-30');
assert.strictEqual(A.date, future, 'junk dates leave the view unchanged');

console.log('availability: all assertions passed');
