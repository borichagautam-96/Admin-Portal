// Dashboard + "Book again" + cancel/edit: rendering, button rules, the five forms loading a copy,
// and that a copy is never wiped (or mistaken for an edit).
// Run with: node tests/test_dashboard_ui.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..', 'portal', 'static', 'js');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plusDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return keyOf(d); };

function makeSandbox(files, userOverrides) {
  const listeners = [];
  const toasts = [];
  const apiCalls = [];
  const views = [];
  const sandbox = {
    console, setTimeout, clearTimeout, Set,
    document: { getElementById: () => null, querySelectorAll: () => [] },
    confirm: () => true,
    State: {
      currentUser: { id: 5, name: 'Asha', employee_id: 'E5', department_id: 1, role_name: 'EMPLOYEE', ...(userOverrides || {}) },
      conferenceRooms: [{ id: 1, room_name: 'Ganga' }, { id: 2, room_name: 'Godavari' }],
      locations: [], odcPackages: [],
      isAdmin: () => false,
      subscribe: (_event, cb) => listeners.push(cb),
      setView: (viewName) => { views.push(viewName); listeners.slice().forEach((cb) => cb({ viewName, params: {} })); },
      showToast: (m, t) => toasts.push([t, m]),
      formatDate: (s) => String(s), formatRequestNumber: (s) => String(s || ''),
      todayKey: () => keyOf(new Date()),
    },
    API: {
      executeRequestAction: async (...args) => { apiCalls.push(['action', ...args]); return { success: true }; },
      getRequestDetail: async (id) => ({ request: sandbox.__detail(id) }),
    },
    __toasts: toasts, __api: apiCalls, __views: views, __detail: () => { throw new Error('no detail'); },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('security.js'), sandbox);
  for (const f of files) vm.runInContext(read(f), sandbox);
  return sandbox;
}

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

(async () => {
  const today = keyOf(new Date());

  // ===================================================================== dashboard rendering
  {
    const sb = makeSandbox(['components/dashboard.js']);
    const D = sb.window.DashboardComponent;
    const evil = '<script>alert(1)</script>';
    const reqs = [
      { id: 1, request_number: 'CR-2026-0007', request_type: 'CONFERENCE_ROOM', status: 'UNDER_REVIEW', meeting_title: evil, request_date: today, start_time: '10:00', end_time: '11:00', conf_room_name: 'Ganga' },
      { id: 2, request_number: 'PAN-2026-0002', request_type: 'PANTRY', status: 'APPROVED', meeting_title: 'Tea', request_date: plusDays(1), start_time: '09:30', end_time: '10:00' },
      { id: 3, request_number: 'ST-3', request_type: 'STATIONERY', status: 'IN_PROGRESS', meeting_title: 'Pens', request_date: plusDays(6) },
      { id: 4, request_number: 'X-4', request_type: 'WEIRD', status: 'RETURNED_FOR_CORRECTION', meeting_title: null, request_date: plusDays(6), start_time: '08:00' },
      { id: 5, request_number: 'X-5', request_type: 'FAT', status: 'DRAFT', meeting_title: 'Draft', request_date: plusDays(6) },
      { id: 6, request_number: 'X-6', request_type: 'FAT', status: 'COMPLETED', meeting_title: 'Done', request_date: plusDays(-3) },
      { id: 7, request_number: 'X-7', request_type: 'FAT', status: 'SUBMITTED', meeting_title: 'Seventh', request_date: plusDays(6), start_time: '17:00' },
      { id: 8, request_number: 'X-8', request_type: 'FAT', status: 'RE_SUBMITTED', meeting_title: 'Eighth', request_date: plusDays(6), start_time: '18:00' },
    ];
    const container = { innerHTML: '' };
    D.renderEmployeeDashboard(container, reqs);
    const html = container.innerHTML;

    assert.ok(balanced(html), 'employee dashboard markup is balanced');
    assert.ok(!/<div class="(kpi-card|quick-action-card)"/.test(html), 'cards are buttons');
    assert.strictEqual((html.match(/<button type="button" class="kpi-card"/g) || []).length, 6);
    assert.strictEqual((html.match(/<button type="button" class="quick-action-card"/g) || []).length, 10, 'nine launchers plus Check Room Availability');
    assert.ok(html.includes('AvailabilityComponent.open()'));
    assert.ok(!/(kpi-icon-pill|kpi-value|quick-action-icon)[^>]*style=/.test(html), 'no inline colours on cards');
    assert.ok(!html.includes(evil) && html.includes('&lt;script&gt;'), 'titles are escaped');
    assert.ok(html.includes('Today · ') && html.includes('Tomorrow · '));
    assert.ok(!html.includes('>Done<'), 'finished requests are not "upcoming"');
    assert.strictEqual((html.match(/class="agenda-item"/g) || []).length, 5, 'agenda is capped at five');
    assert.ok(html.indexOf('CR-2026-0007') < html.indexOf('PAN-2026-0002'), 'sorted by date');
    // the pending card counts SUBMITTED + RE_SUBMITTED + UNDER_REVIEW = 3
    assert.ok(/>3<\/span>\s*<span class="kpi-subtext">Under review with Admin/.test(html));

    // ---- Edit / Cancel only on requests still waiting for a decision
    const item = (r) => D.renderAgendaItem(r);
    for (const status of ['SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW']) {
      const h = item({ ...reqs[0], status });
      assert.ok(h.includes('modifyBooking(1)') && h.includes('DashboardComponent.cancelRequest(1, &quot;CR-2026-0007&quot;)'), status + ' offers Edit and Cancel');
    }
    for (const status of ['APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED', 'CANCELLED', 'DRAFT', 'RETURNED_FOR_CORRECTION']) {
      const h = item({ ...reqs[0], status });
      assert.ok(!h.includes('agenda-cancel') && !h.includes('modifyBooking'), status + ' offers neither');
      assert.ok(h.includes('openRequestDrawer(1)'), status + ' can still be viewed');
    }
    assert.ok(balanced(item(reqs[0])));
    assert.ok(item({ id: 9 }).includes('Untitled request'), 'sparse data does not throw');

    // ---- tracker rules
    const t = (s) => D.renderStatusTracker(s);
    const count = (h, c) => (h.match(new RegExp('trk-step ' + c, 'g')) || []).length;
    assert.deepStrictEqual([count(t('SUBMITTED'), 'is-done'), count(t('SUBMITTED'), 'is-current')], [0, 1]);
    assert.deepStrictEqual([count(t('UNDER_REVIEW'), 'is-done'), count(t('UNDER_REVIEW'), 'is-current')], [1, 1]);
    assert.deepStrictEqual([count(t('IN_PROGRESS'), 'is-done'), count(t('IN_PROGRESS'), 'is-current')], [3, 1]);
    assert.deepStrictEqual([count(t('COMPLETED'), 'is-done'), count(t('COMPLETED'), 'is-current')], [5, 0]);
    assert.ok(t('REJECTED').includes('is-bad') && !t('REJECTED').includes('trk-step'));
    assert.strictEqual(t('constructor') + t('toString') + t(undefined) + t('???'), '', 'unknown statuses draw nothing');

    // ---- empty state and skeleton
    const empty = D.renderUpcomingAgenda([], today);
    assert.ok(empty.includes('No upcoming requests') && empty.includes('Book a room') && balanced(empty));
    const skel = D.renderSkeleton();
    assert.ok(balanced(skel) && skel.includes('role="status"') && skel.includes('Loading dashboard'));

    // ---- row action: Book again appears in tables only for the owner's finished/past requests
    sb.window.RequestsComponent = { canBookAgain: (r) => r.id === 99 };
    const table = D.renderRequestsTable([{ id: 99, request_number: 'A', status: 'COMPLETED', request_type: 'PANTRY', request_date: today, meeting_title: 'x' },
                                         { id: 98, request_number: 'B', status: 'COMPLETED', request_type: 'PANTRY', request_date: today, meeting_title: 'y' }], true);
    assert.strictEqual((table.match(/RequestsComponent\?\.bookAgain\(/g) || []).length, 1);
    assert.ok(table.includes('bookAgain(99)'));
  }

  // ===================================================================== cancelRequest
  {
    const sb = makeSandbox(['components/dashboard.js']);
    const D = sb.window.DashboardComponent;
    let renders = 0;
    D.render = async () => { renders++; };

    sb.confirm = () => false;
    sb.window.confirm = sb.confirm;
    await D.cancelRequest(5, 'CR-1');
    assert.strictEqual(sb.__api.length, 0, 'declining the confirmation sends nothing');

    sb.window.confirm = () => true;
    await D.cancelRequest(5, 'CR-1');
    assert.deepStrictEqual(plain(sb.__api), [['action', 5, 'CANCEL', '', 'Cancelled by user']]);
    assert.strictEqual(renders, 1, 'the dashboard refreshes');
    assert.ok(sb.__toasts.some(([t, m]) => t === 'success' && m === 'Request cancelled.'));
    assert.strictEqual(D._cancelling.size, 0);

    // a double click while the first request is still on its way sends only one
    let release; sb.API.executeRequestAction = (...a) => { sb.__api.push(['action', ...a]); return new Promise((r) => { release = r; }); };
    sb.__api.length = 0;
    const first = D.cancelRequest(6, 'CR-2');
    await D.cancelRequest(6, 'CR-2');
    release({}); await first;
    assert.strictEqual(sb.__api.length, 1, 'only one cancel is sent for a double click');

    // a refusal from the server is shown and the guard is released so it can be retried
    sb.API.executeRequestAction = async () => { throw { message: 'This request can no longer be cancelled.' }; };
    sb.__toasts.length = 0;
    await D.cancelRequest(7, 'CR-3');
    assert.deepStrictEqual(plain(sb.__toasts), [['error', 'This request can no longer be cancelled.']]);
    assert.strictEqual(D._cancelling.size, 0, 'can be tried again');
  }

  // ===================================================================== Book again rules
  {
    const sb = makeSandbox(['components/requests.js']);
    const R = sb.window.RequestsComponent;
    const own = { created_by_id: 5, request_type: 'CONFERENCE_ROOM', status: 'COMPLETED', request_date: plusDays(-2) };

    assert.strictEqual(R.canBookAgain(own), true, 'own, completed');
    assert.strictEqual(R.canBookAgain({ ...own, status: 'CANCELLED' }), true);
    assert.strictEqual(R.canBookAgain({ ...own, status: 'REJECTED' }), true);
    assert.strictEqual(R.canBookAgain({ ...own, status: 'APPROVED' }), true, 'approved but already in the past');
    assert.strictEqual(R.canBookAgain({ ...own, status: 'APPROVED', request_date: plusDays(2) }), false, 'still upcoming');
    assert.strictEqual(R.canBookAgain({ ...own, status: 'SUBMITTED', request_date: today }), false, 'today and live');
    assert.strictEqual(R.canBookAgain({ ...own, created_by_id: 6 }), false, "someone else's request");
    assert.strictEqual(R.canBookAgain({ ...own, request_type: 'STATIONERY' }), false, 'a type with no form');
    assert.strictEqual(R.canBookAgain({ ...own, request_type: 'constructor' }), false, 'prototype keys are not types');
    assert.strictEqual(R.canBookAgain(null), false);
    sb.State.currentUser = null;
    assert.strictEqual(R.canBookAgain(own), false, 'signed out');
  }

  // ===================================================================== the five forms
  const FORMS = [
    { type: 'CONFERENCE_ROOM', file: 'conference.js', name: 'ConferenceComponent', view: 'conference' },
    { type: 'PANTRY', file: 'pantry.js', name: 'PantryComponent', view: 'pantry' },
    { type: 'FLAG_OFF', file: 'flagoff.js', name: 'FlagOffComponent', view: 'flagoff' },
    { type: 'FAT', file: 'fat.js', name: 'FatComponent', view: 'fat' },
    { type: 'INDUSTRIAL_VISIT', file: 'industrialVisit.js', name: 'IndustrialVisitComponent', view: 'industrialVisit' },
  ];
  const old = plusDays(-20);
  const detail = (type) => ({
    id: 41, request_number: 'X-2026-0041', request_type: type, created_by_id: 5, status: 'COMPLETED', department_id: 2,
    meeting_title: 'Quarterly review', project_code: 'PRJ-9', request_date: old, start_time: '14:00', end_time: '15:30', location: 'Hall',
    conference_booking: { conference_room_id: 2, total_attendees: 9 }, pantry_request: {}, fat_request: { puja_date: old, fat_date_to: old }, industrial_visit_request: {},
    flag_off_request: { attendee_count: 30 },
  });

  for (const form of FORMS) {
    const sb = makeSandbox(['components/' + form.file]);
    const C = sb.window[form.name];
    C.render = () => { C.rendered = (C.rendered || 0) + 1; };      // the view drawing itself is not under test
    C.init();
    const req = detail(form.type);

    // -- editing keeps the id and the old date (unchanged behaviour)
    C.loadForEdit(req);
    assert.strictEqual(C.editRequestId, 41, form.name + ': edit keeps the request id');
    assert.strictEqual(C.formData.request_date, old, form.name + ': edit keeps the date');
    assert.strictEqual(C.formData.meeting_title, 'Quarterly review');

    // -- a copy is a NEW booking: no id, today's date, details kept, and the view does not wipe it
    C.resetForm();
    C.loadForEdit(req, true);
    assert.strictEqual(C.editRequestId, null, form.name + ': a copy has no request id');
    assert.strictEqual(C.editRequestNumber, null);
    assert.strictEqual(C.formData.meeting_title, 'Quarterly review', form.name + ': details are copied');
    assert.strictEqual(C.formData.project_code, 'PRJ-9');
    assert.strictEqual(C.formData.request_date, today, form.name + ': the date is today, not the old date');
    assert.strictEqual(C._keepForm, false, form.name + ': the keep flag is used up by the view change');
    assert.ok(C.rendered >= 2, form.name + ': the form was drawn');
    assert.strictEqual(sb.__views[sb.__views.length - 1], form.view);

    if (form.type === 'CONFERENCE_ROOM') {
      assert.strictEqual(C.formData.start_time, '', 'no time carried over: the room must be re-checked');
      assert.strictEqual(C.formData.end_time, '');
      assert.strictEqual(C.selectionPhase, 0);
      assert.strictEqual(C.firstSlot, null);
      assert.strictEqual(C.formData.conference_room_id, 2, 'the room is remembered');
      assert.strictEqual(C.formData.total_attendees, 9);
    } else {
      assert.strictEqual(C.formData.start_time, '14:00', form.name + ': times are kept');
    }
    if (form.type === 'FAT') {
      assert.strictEqual(C.formData.fat_date_to, today);
      assert.strictEqual(C.formData.puja_date, today);
    }

    // -- later, opening the form from the menu starts clean
    sb.State.setView(form.view);
    assert.strictEqual(C.formData.meeting_title, '', form.name + ': a normal visit resets the form');
    assert.strictEqual(C.editRequestId, null);

    // -- and a plain "edit" still survives the view change
    C.loadForEdit(req);
    sb.State.setView(form.view);
    assert.strictEqual(C.editRequestId, 41, form.name + ': edit mode survives');
    assert.strictEqual(C.formData.meeting_title, 'Quarterly review');
  }

  // ===================================================================== bookAgain end to end
  {
    const sb = makeSandbox(['components/requests.js', 'components/pantry.js']);
    const R = sb.window.RequestsComponent;
    const P = sb.window.PantryComponent;
    P.render = () => {};
    P.init();
    sb.__detail = () => detail('PANTRY');
    R.closeDrawer = () => {};
    await R.bookAgain(41);
    assert.strictEqual(P.editRequestId, null);
    assert.strictEqual(P.formData.meeting_title, 'Quarterly review');
    assert.strictEqual(P.formData.request_date, today);
    assert.ok(sb.__toasts.some(([t, m]) => t === 'info' && m.includes('Details copied')));

    // someone else's request (e.g. an admin looking at it) is refused
    sb.__toasts.length = 0;
    sb.__detail = () => ({ ...detail('PANTRY'), created_by_id: 77 });
    P.resetForm();
    await R.bookAgain(41);
    assert.strictEqual(P.formData.meeting_title, '', 'nothing was copied');
    assert.ok(sb.__toasts.some(([t]) => t === 'error'));

    // a server error is reported, not thrown
    sb.__toasts.length = 0;
    sb.__detail = () => { throw { message: 'Request not found.' }; };
    await R.bookAgain(41);
    assert.deepStrictEqual(plain(sb.__toasts), [['error', 'Request not found.']]);
  }

  console.log('dashboard ui: all assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
