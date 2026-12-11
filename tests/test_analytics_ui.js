// Analytics tab: rendering from server data, empty periods, range checks, Excel download outcomes.
// Run with: node tests/test_analytics_ui.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..', 'portal', 'static', 'js');

function make() {
  const els = {};
  const toasts = [];
  const loads = [];
  const downloads = [];
  const el = (id) => els[id] || (els[id] = { id, innerHTML: '', value: '', textContent: '', disabled: false });
  const sandbox = {
    console, setTimeout, clearTimeout, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    document: {
      getElementById: el, title: 'Portal',
      createElement: () => ({ click() { downloads.push(this.download); }, remove() {}, set href(v) { this._h = v; }, get href() { return this._h; } }),
      body: { appendChild() {} },
    },
    State: { formatDate: (s) => String(s), showToast: (m, t) => toasts.push([t, m]) },
    API: {
      getAnalytics: async (f, t) => { loads.push([f, t]); return sandbox.__next(f, t); },
      analyticsExportUrl: (f, t) => `/api/reports/analytics/export?from=${f}&to=${t}`,
    },
    __els: els, __toasts: toasts, __loads: loads, __downloads: downloads,
    __next: () => { throw new Error('no data'); },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const f of ['security.js', 'charts.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox);
  sandbox.ReportsComponent = { renderTabs: () => '<div class="an-tabs"></div>' };
  vm.runInContext(fs.readFileSync(path.join(root, 'components', 'analytics.js'), 'utf8'), sandbox);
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

const evil = '<img src=x onerror=alert(1)>';
const hours = Array.from({ length: 12 }, (_, i) => ({ hour: 8 + i, label: String(8 + i).padStart(2, '0') + ':00', bookings: i === 2 ? 5 : i % 3 }));
const data = {
  range: { from: '2026-03-01', to: '2026-03-31' },
  summary: { total_requests: 42, room_bookings: 17, avg_utilisation_pct: 12.5 },
  peak_hours: hours,
  room_utilisation: [{ room: evil, capacity: 20, bookings: 9, booked_hours: 14, bookable_hours: 264, utilisation_pct: 5.3 }, { room: 'Yamuna', capacity: 8, bookings: 1, booked_hours: 1, bookable_hours: 264, utilisation_pct: 0.4 }],
  department_requests: Array.from({ length: 13 }, (_, i) => ({ department: i === 0 ? evil : `Dept ${i}`, total: 13 - i, pending: 1, approved_or_done: 2, rejected_or_cancelled: 0 })),
  approval_time: { sample: 6, avg_hours: 3.4, median_hours: 2.5, waiting_now: 4, buckets: [{ label: 'Under 1 hour', count: 1 }, { label: '1 - 4 hours', count: 4 }, { label: '4 - 24 hours', count: 1 }, { label: '1 - 2 days', count: 0 }, { label: 'Over 2 days', count: 0 }] },
};

(async () => {
  // ---- helpers
  const A = make().window.AnalyticsComponent;
  assert.strictEqual(A.formatHours(null), 'n/a');
  assert.strictEqual(A.formatHours(0.5), '30 min');
  assert.strictEqual(A.formatHours(3.4), '3.4 h');
  assert.strictEqual(A.formatHours(72), '3.0 days');
  const r = A.presetRange(30);
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(r.from) && /^\d{4}-\d{2}-\d{2}$/.test(r.to));
  assert.strictEqual(Math.round((new Date(r.to) - new Date(r.from)) / 86400000), 29, 'a 30-day preset spans 30 calendar days inclusive');

  // ---- full render from data
  const html = A.renderBody(data);
  assert.ok(balanced(html), 'markup is balanced');
  assert.ok(!html.includes('<img'), 'room and department names are escaped');
  assert.ok(html.includes('Peak hours') && html.includes('Room utilisation') && html.includes('Requests by department') && html.includes('Approval time'));
  assert.ok(html.includes('Busiest hour: <strong>10:00</strong> (5 bookings)'));
  assert.ok(html.includes('3.4 h') && html.includes('2.5 h') && html.includes('4 waiting'));
  assert.ok(html.includes('3 more are in the Excel download'), 'only the top 10 departments are charted');
  assert.strictEqual((html.match(/class="hbar-row"/g) || []).length, 2 + 10 + 5, 'rooms + top-10 departments + approval buckets');
  assert.ok(html.includes('class="chart-bar"'));
  assert.ok(html.includes('role="img"'), 'column chart has a text label');

  // ---- an empty period still renders sensible messages
  const empty = A.renderBody({
    range: data.range, summary: { total_requests: 0, room_bookings: 0, avg_utilisation_pct: 0 },
    peak_hours: hours.map((h) => ({ ...h, bookings: 0 })), room_utilisation: [], department_requests: [],
    approval_time: { sample: 0, avg_hours: null, median_hours: null, waiting_now: 0, buckets: data.approval_time.buckets.map((b) => ({ ...b, count: 0 })) },
  });
  assert.ok(balanced(empty));
  assert.ok(empty.includes('No room bookings in this period.') && empty.includes('No requests in this period.') && empty.includes('No approvals in this period.'));
  assert.ok(empty.includes('n/a') && empty.includes('no approvals yet'));
  assert.ok(!/NaN|undefined|null/.test(empty.replace(/class="[^"]*"/g, '')), 'no stray NaN / undefined / null text');

  // ---- page shell
  const shell = A.renderPage();
  assert.ok(balanced(shell));
  assert.ok(shell.includes('AnalyticsComponent.setPreset(30)') && shell.includes('AnalyticsComponent.setPreset(365)'));
  assert.ok(shell.includes('data-onchange="AnalyticsComponent.setFrom(this.value)"'));

  // ---- loading: server range becomes the shown range; stale answers are dropped
  {
    const sb = make(); const C = sb.window.AnalyticsComponent;
    sb.__next = () => data;
    await C.load('2026-03-01', '2026-03-31');
    assert.strictEqual(C.from, '2026-03-01'); assert.strictEqual(C.to, '2026-03-31');
    assert.strictEqual(sb.__els.analyticsFrom.value, '2026-03-01');
    assert.strictEqual(sb.__els.analyticsExcelBtn.disabled, false, 'download buttons are enabled once data is shown');
    assert.strictEqual(sb.__els.analyticsPdfBtn.disabled, false);
    assert.ok(sb.__els.analyticsBody.innerHTML.includes('an-stats'));

    // a slow first answer must not overwrite a newer one
    let release; const slow = new Promise((res) => { release = res; });
    sb.__next = (f) => (f === 'slow' ? slow : { ...data, range: { from: '2026-04-01', to: '2026-04-30' } });
    const first = C.load('slow', 'x');
    await C.load('2026-04-01', '2026-04-30');
    release({ ...data, range: { from: '2000-01-01', to: '2000-01-02' } });
    await first;
    assert.strictEqual(C.from, '2026-04-01', 'the older answer was ignored');

    // an error shows a message and clears the data
    sb.__next = () => { throw new Error('Admin privileges required.'); };
    await C.load('2026-04-01', '2026-04-30');
    assert.ok(sb.__els.analyticsBody.innerHTML.includes('Admin privileges required.'));
    assert.strictEqual(C.data, null);
    assert.strictEqual(sb.__els.analyticsExcelBtn.disabled, true, 'and disabled again after a failed load');
    assert.strictEqual(sb.__els.analyticsPdfBtn.disabled, true);
  }

  // ---- range input rules
  {
    const sb = make(); const C = sb.window.AnalyticsComponent;
    sb.__next = () => data;
    C.from = '2026-03-01'; C.to = '2026-03-31'; C.data = data;
    C.setFrom('');                       // cleared date input
    C.setTo('not-a-date');
    C.setFrom('2026-04-15');             // after the end date
    assert.strictEqual(sb.__loads.length, 0, 'nothing is requested for bad input');
    assert.ok(sb.__toasts.some(([t, m]) => t === 'error' && m.includes('start date')));
    C.setFrom('2026-03-10');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.__loads)), [['2026-03-10', '2026-03-31']]);
  }

  // ---- Excel download: success names the file from the server header; failure shows the server message
  {
    const sb = make(); const C = sb.window.AnalyticsComponent;
    C.data = data; C.from = '2026-03-01'; C.to = '2026-03-31';
    sb.fetch = async (url) => {
      assert.strictEqual(url, '/api/reports/analytics/export?from=2026-03-01&to=2026-03-31');
      return { ok: true, headers: { get: () => 'attachment; filename="Admin_Analytics_2026-03-01_to_2026-03-31.xlsx"' }, blob: async () => ({}) };
    };
    await C.exportExcel();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.__downloads)), ['Admin_Analytics_2026-03-01_to_2026-03-31.xlsx']);
    assert.ok(sb.__toasts.some(([t]) => t === 'success'));
    assert.strictEqual(C._busy, false);

    sb.__toasts.length = 0;
    sb.fetch = async () => ({ ok: false, json: async () => ({ error: 'Admin privileges required.' }) });
    await C.exportExcel();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.__toasts)), [['error', 'Admin privileges required.']]);
    assert.strictEqual(sb.__downloads.length, 1, 'no file on failure');
    assert.strictEqual(C._busy, false, 'the button is usable again');

    // nothing to export before data has loaded
    C.data = null; sb.__toasts.length = 0;
    await C.exportExcel();
    assert.strictEqual(sb.__toasts.length, 0);
  }

  console.log('analytics ui: all assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
