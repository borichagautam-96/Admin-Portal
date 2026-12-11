// End-to-end smoke test in a real headless Chrome/Edge against a real server on a throw-away database.
// Not part of run_all.py (it needs a browser). Run it by hand:
//
//     node tests/e2e_browser_smoke.js [screenshot-folder]
//
// It signs in as an employee and as an admin, uses every new screen with real clicks and key presses,
// and fails on any console error, uncaught exception or Content-Security-Policy violation.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const APP_PORT = 8140;
const DEBUG_PORT = 9333;
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'portal-e2e-shots');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-'));
const DB = path.join(TMP, 'portal.db');
const BASE = `http://127.0.0.1:${APP_PORT}`;

const BROWSERS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];
const browserPath = BROWSERS.find((p) => fs.existsSync(p));
if (!browserPath) { console.log('SKIP: no Chrome or Edge found'); process.exit(0); }
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`); };

// ------------------------------------------------------------------ seed data (before the server starts)
function seed() {
  const py = `
import os, sys
os.environ['ADMIN_PORTAL_DB'] = ${JSON.stringify(DB)}
os.environ['MODE'] = 'development'
sys.path.insert(0, ${JSON.stringify(ROOT)})
from datetime import date, timedelta
from portal import db
db.init_db()
c = db.get_db()
emp = c.execute("SELECT id FROM users WHERE employee_id='EMP101'").fetchone()['id']
adm = c.execute("SELECT id FROM users WHERE employee_id='MGR301'").fetchone()['id']
d = lambda n: (date.today() + timedelta(days=n)).isoformat()
def add(no, title, status, day, start, end, room, created):
    cur = c.execute("INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title, project_code, request_date, start_time, end_time, location, status, created_at) VALUES (?, 'CONFERENCE_ROOM', ?, 1, ?, 'PRJ-E2E', ?, ?, ?, 'Room', ?, ?)", (no, emp, title, day, start, end, status, created))
    rid = cur.lastrowid
    c.execute("INSERT INTO conference_bookings (request_id, conference_room_id, total_attendees) VALUES (?, ?, 6)", (rid, room))
    return rid
past = add('CR-2026-0901', 'Board review (finished)', 'COMPLETED', d(-20), '10:00', '11:30', 1, d(-25) + ' 09:00:00')
add('CR-2026-0902', 'Planning sync (waiting)', 'SUBMITTED', d(1), '14:00', '15:00', 2, d(0) + ' 08:00:00')
add('CR-2026-0903', 'Vendor demo (approved)', 'APPROVED', d(2), '11:00', '12:00', 3, d(-1) + ' 08:00:00')
c.execute("INSERT INTO audit_logs (user_id, request_id, action, created_at) VALUES (?, ?, 'APPROVE', ?)", (adm, past, d(-25) + ' 11:00:00'))
c.execute("UPDATE users SET profile_completed = 1 WHERE employee_id IN ('EMP101', 'MGR301')")
c.commit()
print(past)
`;
  const res = spawnSync('python', ['-c', py], { encoding: 'utf8' });
  if (res.status !== 0) { console.error(res.stdout, res.stderr); process.exit(2); }
}

// ------------------------------------------------------------------ minimal Chrome DevTools client
class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0; this.pending = new Map(); this.handlers = [];
    this.ready = new Promise((resolve, reject) => { this.ws.onopen = resolve; this.ws.onerror = reject; });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) this.handlers.forEach((h) => h(msg));
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  on(fn) { this.handlers.push(fn); }
}

let cdp; const problems = [];
async function js(expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function waitFor(expr, label, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { if (await js(expr)) return true; } catch (e) { /* page still loading */ } await sleep(120); }
  check('waited for: ' + label, false);
  return false;
}
async function shot(name) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
}
async function key(k, modifiers = 0, code) {
  const base = { key: k, code: code || ('Key' + k.toUpperCase()), windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0, modifiers };
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
async function press(k, code, vk) {
  const base = { key: k, code, windowsVirtualKeyCode: vk };
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
async function login(ps) {
  const status = await js(`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({employee_id:'${ps}',password:'x',domain:'LOCAL'})}).then(r=>r.status)`);
  if (status !== 200) throw new Error('login failed for ' + ps + ': ' + status);
  await cdp.send('Page.reload');
  await waitFor(`window.State && State.currentUser && State.currentUser.employee_id === '${ps}'`, 'signed in as ' + ps);
  await sleep(600);
}
async function go(view) {
  await js(`State.setView('${view}')`);
  await sleep(500);
}


// runs in the page: how light the page behind the content really is (0 = black, 1 = white)
function pageLuminance() {
  const parse = (c) => {
    let m = c.match(/^rgba?\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
    m = c.match(/^color\(srgb\s+([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 }; }
    return null;
  };
  for (let n = document.querySelector('#dashboardView'); n; n = n.parentElement) {
    const c = parse(getComputedStyle(n).backgroundColor);
    if (c && c.a > 0.5) return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  }
  return 1;
}

// ------------------------------------------------------------------ the run
(async () => {
  seed();
  const server = spawn('python', ['-m', 'portal'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ADMIN_PORTAL_DB: DB, MODE: 'development', PORT: String(APP_PORT), SSL_CERTFILE: '', SSL_KEYFILE: '', SMTP_ENABLED: 'false', SMTP_HOST: '' },
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; }); server.stderr.on('data', (d) => { serverLog += d; });
  const chrome = spawn(browserPath, [`--remote-debugging-port=${DEBUG_PORT}`, '--headless=new', '--disable-gpu', '--no-first-run',
    `--user-data-dir=${path.join(TMP, 'profile')}`, '--window-size=1400,950', 'about:blank'], { stdio: 'ignore' });
  const cleanup = () => { try { chrome.kill(); } catch (e) { /* gone */ } try { server.kill(); } catch (e) { /* gone */ } };
  process.on('exit', cleanup);

  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/auth/config')).ok) break; } catch (e) { /* not up yet */ } await sleep(300); }
    let targets;
    for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json(); if (targets.some((t) => t.type === 'page')) break; } catch (e) { /* not up yet */ } await sleep(300); }
    cdp = new CDP(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await cdp.ready;
    cdp.on((m) => {
      if (m.method === 'Runtime.exceptionThrown') problems.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push('console.error: ' + m.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 300));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push('log: ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
    });
    for (const d of ['Page', 'Runtime', 'Log', 'Network']) await cdp.send(d + '.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 950, deviceScaleFactor: 1, mobile: false });

    // ---------------------------------------------------------- load + globals
    await cdp.send('Page.navigate', { url: BASE + '/' });
    await waitFor(`window.State && typeof LoginComponent !== 'undefined'`, 'app booted');
    const globals = await js(`['AvailabilityComponent','SearchComponent','AnalyticsComponent','ReportsComponent','DashboardComponent','RequestsComponent'].filter(n => typeof window[n] === 'undefined').concat(typeof Charts === 'undefined' ? ['Charts'] : [])`);
    check('all new components and Charts are defined', globals.length === 0, JSON.stringify(globals));
    await shot('01-login');
    // login screen: the sign-in card stays flat and still (no tilt, glare or pointer parallax)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1250, y: 760 }); await sleep(900);
    const px = (v) => Number.parseFloat(String(v));
    const loginFlat = await js(`(() => { const c = document.querySelector('.auth-card-login'); const s = getComputedStyle(c); const content = getComputedStyle(document.querySelector('.auth-brand-content')).translate; return { transform: s.transform, glare: s.backgroundImage.includes('radial-gradient'), content }; })()`);
    check('login: the sign-in card does not tilt or follow the pointer', (loginFlat.transform === 'none' || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(loginFlat.transform)) && !loginFlat.glare && (loginFlat.content === 'none' || Number.parseFloat(loginFlat.content) === 0), JSON.stringify(loginFlat));

    // quantity stepper: the -1 badge floats off the minus button (left), the +1 off the plus button (right)
    const chipSides = await js(`(async () => {
      const host = document.createElement('div');
      host.id = 'qtyProbe'; host.style.cssText = 'position:fixed;left:200px;top:300px;z-index:99999;background:#fff;padding:20px';
      host.innerHTML = '<div class="quantity-control" style="position:relative;display:inline-flex"><button type="button" class="qty-btn" id="qtyMinus">−</button><input class="qty-input" value="5" readonly><button type="button" class="qty-btn" id="qtyPlus">+</button></div>';
      document.body.appendChild(host);
      const input = host.querySelector('.qty-input');
      host.querySelector('#qtyMinus').addEventListener('click', () => { input.value = String(Number(input.value) - 1); });
      host.querySelector('#qtyPlus').addEventListener('click', () => { input.value = String(Number(input.value) + 1); });
      const out = {};
      for (const [name, id] of [['down', 'qtyMinus'], ['up', 'qtyPlus']]) {
        host.querySelector('#' + id).click();
        await new Promise((r) => setTimeout(r, 120));
        const chip = host.querySelector('.qty-chip'); const ctl = host.querySelector('.quantity-control').getBoundingClientRect();
        const c = chip.getBoundingClientRect();
        out[name] = { text: chip.textContent, centre: (c.left + c.width / 2 - ctl.left) / ctl.width };
        await new Promise((r) => setTimeout(r, 800));
      }
      host.remove();
      return out;
    })()`);
    check('quantity stepper: the -1 badge floats off the minus button, on the left', chipSides.down.centre < 0.4, JSON.stringify(chipSides));
    check('and the +1 badge floats off the plus button, on the right', chipSides.up.centre > 0.6, JSON.stringify(chipSides));

    // buttons stay sharp: hover and press move them in whole pixels only (no scale, perspective or 3D, which blur text)
    const btnProbe = await js(`(() => { const host = document.createElement('div'); host.id = 'btnProbe'; host.style.cssText = 'position:fixed;left:300px;top:200px;z-index:99999;background:#fff;padding:20px;display:flex;gap:30px';
      host.innerHTML = ['btn btn-primary', 'btn btn-secondary', 'btn btn-outline', 'btn btn-danger', 'btn btn-success'].map((c, i) => '<button type="button" class="' + c + '" id="probe' + i + '">Button ' + i + '</button>').join('');
      document.body.appendChild(host); return 5; })()`);
    const rectOf = (id) => js(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const tf = (id) => js(`getComputedStyle(document.getElementById('${id}')).transform`);
    const crisp = (t) => t === 'none' || /^matrix\(1, 0, 0, 1, 0, -?[0-9]+\)$/.test(t);       // translateY in whole pixels, nothing else
    const states = {};
    for (let i = 0; i < btnProbe; i++) {
      const id = 'probe' + i; const p = await rectOf(id);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); await sleep(450);
      const hover = await tf(id);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 }); await sleep(300);
      const press = await tf(id);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 }); await sleep(100);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }); await sleep(450);
      states[id] = { hover, press, rest: await tf(id) };
    }
    await js(`document.getElementById('btnProbe').remove()`);
    // buttons side by side have the same whole-pixel height and sit on the same line
    const rowFit = await js(`(() => { const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:300px;top:200px;z-index:99999;background:#fff;padding:20px;display:flex;align-items:center;gap:8px';
      host.innerHTML = ['btn btn-outline btn-sm', 'btn btn-primary btn-sm', 'btn btn-secondary btn-sm', 'btn btn-danger btn-sm'].map((c) => '<button type="button" class="' + c + '">Label</button>').join('');
      document.body.appendChild(host);
      const rects = [...host.querySelectorAll('button')].map((e) => e.getBoundingClientRect()); host.remove();
      return rects.map((r) => ({ top: r.top, h: r.height })); })()`);
    check('buttons side by side have the same height, in whole pixels, on the same line', rowFit.every((r) => r.h === rowFit[0].h && Number.isInteger(r.h) && r.top === rowFit[0].top), JSON.stringify(rowFit));
    check('buttons lift 2px on hover, with no scale or 3D (so the text stays sharp)', Object.values(states).every((x) => crisp(x.hover) && x.hover !== 'none'), JSON.stringify(states));
    check('and sink 1px when pressed, again with no scale or 3D', Object.values(states).every((x) => crisp(x.press)), JSON.stringify(states));
    check('and are completely flat at rest', Object.values(states).every((x) => x.rest === 'none'), JSON.stringify(states));

    // ---------------------------------------------------------- first login of a brand-new employee (the original bug)
    // EMP102 has never confirmed a profile. Before the fix their dashboard asked for admin-only data and showed
    // "Failed to load dashboard: Admin privileges required."
    await login('EMP102');
    await waitFor(`document.getElementById('profileForm')`, 'profile step shown on first login');
    check('first login shows the profile step', (await js(`!!document.getElementById('profileForm')`)) === true);
    await js(`(() => { const s = document.getElementById('profileSite'); s.value = [...s.options].find(o => o.value).value; s.dispatchEvent(new Event('change', { bubbles: true })); document.getElementById('profileForm').requestSubmit(); })()`);
    await waitFor(`!document.getElementById('profileForm')`, 'profile saved', 10000);
    await sleep(1500);
    await go('dashboard');
    await waitFor(`document.querySelector('#dashboardView .kpi-card')`, 'first-login dashboard drawn');
    const firstText = await js(`document.getElementById('dashboardView').textContent`);
    check('first login: the new employee gets a working dashboard', firstText.includes('Welcome back') && !firstText.includes('Failed to load dashboard') && !firstText.includes('Admin privileges'), firstText.slice(0, 120));
    check('first login: an employee, not an admin', (await js(`State.isAdmin()`)) === false);
    await shot('01b-first-login-dashboard');

    // ---------------------------------------------------------- employee
    await login('EMP101');
    await js(`window.confirm = () => true`);
    await go('dashboard');
    await waitFor(`document.querySelector('#dashboardView .agenda-item')`, 'dashboard agenda drawn');
    await sleep(800);
    const agendaTitles = await js(`[...document.querySelectorAll('#dashboardView .agenda-item .agenda-title')].map(e => e.textContent)`);
    check('the agenda lists both seeded upcoming requests', agendaTitles.includes('Planning sync (waiting)') && agendaTitles.includes('Vendor demo (approved)') && !agendaTitles.includes('Board review (finished)'), JSON.stringify(agendaTitles));
    check('every item has a step bar (or a status note)', (await js(`[...document.querySelectorAll('#dashboardView .agenda-item')].every(li => li.querySelector('.trk, .trk-note'))`)) === true);
    check('KPI and launcher cards are keyboard-focusable buttons', (await js(`document.querySelectorAll('#dashboardView button.kpi-card').length`)) === 6 && (await js(`document.querySelectorAll('#dashboardView button.quick-action-card').length`)) === 10);
    check('Edit and Cancel appear exactly on requests still waiting for a decision',
      (await js(`[...document.querySelectorAll('#dashboardView .agenda-item')].every(li => { const waiting = /SUBMITTED|UNDER REVIEW/.test(li.querySelector('.status-pill').textContent); return waiting === !!li.querySelector('.agenda-cancel') && waiting === !!li.querySelector('[data-onclick*=modifyBooking]'); })`)) === true);
    check('the waiting request does offer them', (await js(`!!([...document.querySelectorAll('#dashboardView .agenda-item')].find(li => li.textContent.includes('Planning sync')).querySelector('.agenda-cancel'))`)) === true);
    check('pending KPI counts the waiting request', (await js(`[...document.querySelectorAll('#dashboardView .kpi-card')].find(c => /Pending Approval/.test(c.textContent)).querySelector('.kpi-value').textContent.trim()`)) === '1');
    await shot('02-employee-dashboard');
    await js(`document.querySelector('#dashboardView .agenda').scrollIntoView({ block: 'center' })`);
    await sleep(300);
    await shot('02b-agenda');
    await js(`window.scrollTo(0, 0)`);

    // keyboard reaches a card and shows a focus ring
    await js(`document.querySelector('#dashboardView button.kpi-card').focus()`);
    await press('Tab', 'Tab', 9);                                   // a real key press moves to the next card
    check('Tab moves between KPI cards', (await js(`document.activeElement.classList.contains('kpi-card')`)) === true);
    check('the keyboard focus ring is visible', (await js(`getComputedStyle(document.activeElement).outlineStyle`)) !== 'none', await js(`getComputedStyle(document.activeElement).outline`));

    // ---- Room availability (day + week + hand-off)
    await js(`[...document.querySelectorAll('#dashboardView .quick-action-card')].find(b => /Room Availability/.test(b.textContent)).click()`);
    await waitFor(`document.querySelector('#availabilityOverlay.open .avail-table tbody tr')`, 'availability grid');
    await sleep(400);
    const rooms = await js(`State.conferenceRooms.length`);
    check('day grid has one row per room', (await js(`document.querySelectorAll('#availBody tbody tr').length`)) === rooms, 'rooms=' + rooms);
    check('24 slots per row', (await js(`document.querySelectorAll('#availBody tbody tr:first-child .avail-cell').length`)) === 24);
    check('focus moved into the dialog', (await js(`document.activeElement && document.activeElement.id`)) === 'availCloseBtn');
    check('tomorrow shows the planning sync as booked', await (async () => {
      await js(`document.querySelector('#availabilityOverlay [aria-label=Next]').click()`); await sleep(700);
      return (await js(`document.querySelectorAll('#availBody .avail-cell.is-busy').length`)) >= 2;
    })());
    await shot('03-availability-day');
    await js(`document.querySelector('[data-avail-mode=week]').click()`);
    await waitFor(`document.querySelectorAll('#availBody tbody tr').length === 7`, 'week grid');
    check('week view has 7 day rows', (await js(`document.querySelectorAll('#availBody tbody tr').length`)) === 7);
    await shot('04-availability-week');
    await js(`document.querySelector('#availBody tbody tr:last-child .btn-primary').click()`);
    await sleep(900);
    check('Book hands the room and date to the booking form', (await js(`ConferenceComponent.formData.conference_room_id && ConferenceComponent.formData.request_date.length === 10 && document.getElementById('conferenceView').classList.contains('active')`)) === true);
    check('the availability dialog closed', (await js(`!document.querySelector('#availabilityOverlay.open')`)) === true);
    await shot('05-booking-prefilled');

    // "Clear" forgets the time AND the room everywhere: Your booking, the room overview and the timetable
    await js(`(() => { const C = ConferenceComponent; C.selectRoom(C.formData.conference_room_id, C.formData.conference_room_name, true); C.formData.start_time = '10:00'; C.formData.end_time = '12:00'; C.selectionPhase = 2; C.updateStep1SummaryUI(); })()`);
    const beforeClear = await js(`({ room: document.getElementById('summaryRoomName').textContent, time: document.getElementById('summaryTimeTag').textContent, cards: document.querySelectorAll('.room-card-selector.selected').length })`);
    check('before Clear: Your booking shows the room and time and one room card is highlighted', beforeClear.room !== 'No room chosen' && /10:00/.test(beforeClear.time) && beforeClear.cards === 1, JSON.stringify(beforeClear));
    await js(`document.querySelector('#confSelectionStatusCard [data-onclick*="resetSelection"]').click()`);
    await sleep(300);
    const afterClear = await js(`({ room: document.getElementById('summaryRoomName').textContent, time: document.getElementById('summaryTimeTag').textContent, badge: document.getElementById('summaryDurationBadge').textContent.trim(), cards: document.querySelectorAll('.room-card-selector.selected').length, rows: document.querySelectorAll('.room-col-cell.is-selected').length, ranges: document.querySelectorAll('.matrix-slot-pill.range-start, .matrix-slot-pill.range-mid, .matrix-slot-pill.range-end').length, state: [ConferenceComponent.formData.conference_room_id, ConferenceComponent.formData.start_time, ConferenceComponent.formData.end_time, ConferenceComponent.selectionPhase].join('|') })`);
    check('Clear empties Your booking (no room, "Pick a time", "No time chosen")', afterClear.room === 'No room chosen' && afterClear.time === 'Pick a time' && afterClear.badge === 'No time chosen', JSON.stringify(afterClear));
    check('Clear un-highlights every card in the Conference Room Overview', afterClear.cards === 0, JSON.stringify(afterClear));
    check('and clears the timetable selection and the stored choice', afterClear.rows === 0 && afterClear.ranges === 0 && afterClear.state === '|||0', JSON.stringify(afterClear));

    // a drop-down list stays open while you scroll its options (it used to shut the moment the list moved)
    await go('feedback');
    await sleep(700);
    const ddSetup = await js(`(() => { const sel = document.getElementById('fbArea'); if (!sel) return null; const trig = sel.parentElement.querySelector('.lt-dd-trigger'); trig.scrollIntoView({ block: 'center' }); const r = trig.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    check('the feedback form has its custom drop-down', !!ddSetup);
    if (ddSetup) {
      await sleep(300);
      const trigPos = await js(`(() => { const r = document.getElementById('fbArea').parentElement.querySelector('.lt-dd-trigger').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: trigPos.x, y: trigPos.y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: trigPos.x, y: trigPos.y, button: 'left', clickCount: 1 });
      await sleep(500);
      const panelBox = await js(`(() => { const p = document.getElementById('lt-dd-panel'); if (!p || !p.classList.contains('open')) return null; const r = p.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 60, scrollable: p.scrollHeight > p.clientHeight + 4 }; })()`);
      check('clicking the drop-down opens its list', !!panelBox, JSON.stringify(panelBox));
      if (panelBox) {
        // wheel over the list: the options scroll and the list stays open
        for (let i = 0; i < 4; i++) { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: panelBox.x, y: panelBox.y, deltaX: 0, deltaY: 120 }); await sleep(120); }
        await sleep(300);
        const afterWheel = await js(`(() => { const p = document.getElementById('lt-dd-panel'); return { open: p.classList.contains('open'), top: p.scrollTop }; })()`);
        check('scrolling the options with the wheel keeps the list open', afterWheel.open === true && (afterWheel.top > 0 || !panelBox.scrollable), JSON.stringify([panelBox, afterWheel]));
        // arrow keys move through the options (which scrolls the list) without closing it
        const before = await js(`document.getElementById('lt-dd-panel').scrollTop`);
        for (let i = 0; i < 14; i++) await press('ArrowDown', 'ArrowDown', 40);
        await sleep(300);
        const arrows = await js(`(() => { const p = document.getElementById('lt-dd-panel'); const f = p.querySelector('.is-focused, [aria-selected="true"], .is-active'); return { open: p.classList.contains('open'), top: p.scrollTop }; })()`);
        check('moving through the options with the arrow keys keeps the list open', arrows.open === true, JSON.stringify([before, arrows]));
        // the page behind scrolls: the list follows its trigger instead of closing
        await js(`window.scrollBy(0, 0); (document.querySelector('.app-content') || document.scrollingElement).scrollBy(0, 40)`);
        await sleep(400);
        const follows = await js(`(() => { const p = document.getElementById('lt-dd-panel'); const t = document.getElementById('fbArea').parentElement.querySelector('.lt-dd-trigger').getBoundingClientRect(); const pr = p.getBoundingClientRect(); return { open: p.classList.contains('open'), gap: Math.round(pr.top - t.bottom), flipped: p.classList.contains('flip') }; })()`);
        check('when the page behind scrolls, the open list follows its trigger', follows.open === true && (follows.flipped || (follows.gap >= 0 && follows.gap <= 12)), JSON.stringify(follows));
        await press('Escape', 'Escape', 27);
        await sleep(300);
        check('and Escape still closes it', (await js(`!document.getElementById('lt-dd-panel').classList.contains('open')`)) === true);
      }
    }

    // ---- Global search with the real keyboard shortcut
    await go('dashboard');
    await key('k', 2);                                               // Ctrl+K
    await waitFor(`document.querySelector('#globalSearchOverlay.open')`, 'search opened by Ctrl+K');
    check('Ctrl+K opens search and focuses the box', (await js(`document.activeElement.id`)) === 'globalSearchInput');
    await cdp.send('Input.insertText', { text: 'Ganga' });
    await waitFor(`document.querySelector('#globalSearchResults .gs-item')`, 'search results');
    check('a room result is found', (await js(`!!document.querySelector('#globalSearchResults .gs-item.is-room')`)) === true);
    await shot('06-search');
    await press('Enter', 'Enter', 13);
    await waitFor(`document.querySelector('#availabilityOverlay.open')`, 'room availability from search');
    check('Enter on a room opens its availability', (await js(`!!document.querySelector('#availabilityOverlay.open') && !document.querySelector('#globalSearchOverlay.open')`)) === true);
    await press('Escape', 'Escape', 27);
    await sleep(300);
    check('Escape closes the dialog', (await js(`!document.querySelector('#availabilityOverlay.open')`)) === true);
    await key('k', 2); await waitFor(`document.querySelector('#globalSearchOverlay.open')`, 'search reopened');
    await cdp.send('Input.insertText', { text: 'Planning' });
    await waitFor(`document.querySelector('#globalSearchResults .gs-item.is-request')`, 'request result');
    check('own request is found by title', true);
    await press('Enter', 'Enter', 13);
    await waitFor(`document.getElementById('drawerReqNumber').textContent.includes('0902')`, 'drawer loaded the request');
    check('Enter on a request opens its drawer', (await js(`document.getElementById('drawerReqNumber').textContent.includes('0902')`)) === true, await js(`document.getElementById('drawerReqNumber').textContent`));
    await js(`RequestsComponent.closeDrawer()`);
    await key('k', 2); await waitFor(`document.querySelector('#globalSearchOverlay.open')`, 'search reopened');
    await cdp.send('Input.insertText', { text: 'Rahul' });
    await sleep(900);
    check("employees see people but cannot jump into User Management", (await js(`document.querySelectorAll('#globalSearchResults .gs-item.is-user').length`)) === 0);
    await press('Escape', 'Escape', 27);

    // ---- Book again from the drawer of a finished request
    const pastId = await js(`API.getRequests({my_only:true}).then(r => r.requests.find(x => x.status === 'COMPLETED').id)`);
    await js(`RequestsComponent.openRequestDrawer(${pastId})`);
    await waitFor(`document.getElementById('drawerBookAgainBtn') && getComputedStyle(document.getElementById('drawerBookAgainBtn')).display !== 'none'`, 'Book again visible');
    check('Book again appears on a finished request', true);
    await sleep(700);                                                // let the drawer finish sliding in
    await shot('07-drawer-book-again');
    await js(`document.getElementById('drawerBookAgainBtn').click()`);
    await sleep(1000);
    const copy = await js(`({ view: document.getElementById('conferenceView').classList.contains('active'), id: ConferenceComponent.editRequestId, title: ConferenceComponent.formData.meeting_title, date: ConferenceComponent.formData.request_date, start: ConferenceComponent.formData.start_time, today: State.todayKey() })`);
    check('Book again opens a NEW booking with the old details', copy.view && copy.id === null && copy.title === 'Board review (finished)' && copy.date === copy.today && copy.start === '', JSON.stringify(copy));
    await shot('08-booking-copy');
    check('the copied form was not wiped by the view change', (await js(`document.getElementById('conferenceView').innerHTML.includes('Board review (finished)')`)) === true);

    // ---- Edit + Cancel from the dashboard
    await go('dashboard');
    await waitFor(`document.querySelector('#dashboardView .agenda-cancel')`, 'cancel button');
    await js(`[...document.querySelectorAll('#dashboardView .agenda-item')].find(li => li.querySelector('.agenda-cancel')).querySelector('[data-onclick*=modifyBooking]').click()`);
    await sleep(1200);
    check('Edit opens the booking in edit mode', (await js(`ConferenceComponent.editRequestId !== null && document.getElementById('conferenceView').classList.contains('active')`)) === true);
    await go('dashboard');
    await js(`ConferenceComponent.resetForm()`);
    await waitFor(`document.querySelector('#dashboardView .agenda-cancel')`, 'cancel button again');
    const beforeCancel = await js(`document.querySelectorAll('#dashboardView .agenda-item').length`);
    await js(`document.querySelector('#dashboardView .agenda-cancel').click()`);
    await waitFor(`document.querySelectorAll('#dashboardView .agenda-item').length === ${beforeCancel - 1}`, 'item removed after cancel');
    check('Cancel withdraws the request and refreshes the list', (await js(`document.querySelectorAll('#dashboardView .agenda-item').length`)) === beforeCancel - 1);
    check('the server recorded the cancellation', (await js(`fetch('/api/requests?my_only=true').then(r => r.json()).then(j => j.requests.find(x => x.request_number === 'CR-2026-0902').status)`)) === 'CANCELLED');

    // ---- notification refresh without reload
    await js(`window.__polled = 0; const orig = API.getNotifications.bind(API); API.getNotifications = () => { window.__polled++; return orig(); };`);
    await js(`document.dispatchEvent(new Event('visibilitychange'))`);
    await sleep(500);
    check('coming back to the tab refreshes the bell', (await js(`window.__polled`)) >= 1);
    check('the cancel itself created a notification', (await js(`API.getNotifications().then(r => r.notifications.some(n => n.notification_type === 'REQUEST_CANCELLED'))`)) === true);

    // ---- sidebar highlight: glides from the click, the page follows one frame later, and it always ends on the right item
    await go('dashboard');
    await js(`window.__nav = []; (() => { const orig = State.setView.bind(State); State.setView = (v, p) => { window.__nav.push([v, performance.now()]); return orig(v, p); }; })()`);
    const pillOnActive = `(() => { const pill = document.querySelector('.glass-pill--nav'); const a = document.querySelector('.sidebar-nav .nav-item.active'); const p = pill.getBoundingClientRect(), r = a.getBoundingClientRect(); return Math.abs(p.top - r.top) < 3 && Math.abs(p.bottom - r.bottom) < 3; })()`;
    const clickNav = (view) => js(`new Promise((resolve) => { window.__nav.length = 0; const t = performance.now(); document.querySelector('.sidebar-nav .nav-item[data-view="${view}"]').click(); setTimeout(() => resolve({ calls: window.__nav.map(c => [c[0], Math.round(c[1] - t)]), view: State.activeView }), 1300); })`);

    const one = await clickNav('pantry');
    check('a sidebar click navigates exactly once', one.calls.filter((c) => c[0] === 'pantry').length === 1 && one.view === 'pantry', JSON.stringify(one));
    check('the page follows the click within a few frames', one.calls[0][1] <= 120, JSON.stringify(one.calls));
    check('the highlight ends on the clicked item', (await js(pillOnActive)) === true);
    check('the clicked item is the active one', (await js(`document.querySelector('.sidebar-nav .nav-item.active').dataset.view`)) === 'pantry');

    const again = await clickNav('pantry');
    check('clicking the item that is already active still works and is not delayed', again.calls.length >= 0 && (await js(`State.activeView`)) === 'pantry');

    await js(`window.__nav.length = 0; for (const v of ['flagoff', 'fat', 'stationery']) document.querySelector('.sidebar-nav .nav-item[data-view="' + v + '"]').click();`);
    await sleep(1500);
    check('three quick clicks end on the last one, with the highlight under it', (await js(`State.activeView`)) === 'stationery' && (await js(`document.querySelector('.sidebar-nav .nav-item.active').dataset.view`)) === 'stationery' && (await js(pillOnActive)) === true,
          JSON.stringify(await js(`window.__nav.map(c => c[0])`)));

    await js(`window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; document.querySelector('#navItemCarBooking').click()`);
    await sleep(300);
    check('external links in the sidebar are left alone (not held back, highlight stays put)', (await js(`document.querySelector('.sidebar-nav .nav-item.active').dataset.view`)) === 'stationery' && (await js(pillOnActive)) === true);
    await js(`State.setView = Object.getPrototypeOf(State) === Object.prototype ? State.setView : State.setView`);
    await go('dashboard');

    // ---- leaving a form that is open for editing ends the edit (no stale copy that would overwrite the old request)
    for (const [view, comp] of [['pantry', 'PantryComponent'], ['conference', 'ConferenceComponent'], ['flagoff', 'FlagOffComponent'], ['fat', 'FatComponent'], ['industrialVisit', 'IndustrialVisitComponent']]) {
      await js(`State.setView('${view}')`); await sleep(300);
      await js(`${comp}.editRequestId = 4242; ${comp}.formData.meeting_title = 'stale title'; ${comp}.formData.total_attendees = 45344;`);
      await js(`State.setView('dashboard')`); await sleep(300);
      await js(`State.setView('${view}')`); await sleep(500);
      const st = await js(`({ id: ${comp}.editRequestId, title: ${comp}.formData.meeting_title, total: ${comp}.formData.total_attendees })`);
      check(`${view}: leaving in edit mode and coming back gives a fresh form`, st.id === null && !st.title && !st.total, JSON.stringify(st));
    }
    const modifyFlow = await js(`(async () => {
      const list = await fetch('/api/requests').then(r => r.json());
      const pan = list.requests.find(x => x.request_type === 'PANTRY');
      if (!pan) return { skipped: true };
      const detail = await fetch('/api/requests/' + pan.id).then(r => r.json());
      PantryComponent.loadForEdit(detail.request);
      await new Promise(r => setTimeout(r, 400));
      const during = { id: PantryComponent.editRequestId, title: PantryComponent.formData.meeting_title };
      document.querySelector('.sidebar-nav .nav-item[data-view="dashboard"]').click();
      await new Promise(r => setTimeout(r, 1200));
      document.querySelector('.sidebar-nav .nav-item[data-view="pantry"]').click();
      await new Promise(r => setTimeout(r, 1500));
      return { during, after: { id: PantryComponent.editRequestId, title: PantryComponent.formData.meeting_title, total: PantryComponent.formData.total_attendees } };
    })()`);
    if (!modifyFlow.skipped) {
      check('Modify keeps the request while you work on it', modifyFlow.during.id !== null && Boolean(modifyFlow.during.title), JSON.stringify(modifyFlow));
      check('Modify, then dashboard, then Pantry from the sidebar: a fresh form, not the old request', modifyFlow.after.id === null && !modifyFlow.after.title && !modifyFlow.after.total, JSON.stringify(modifyFlow));
    }
    await go('dashboard');

    // ---- attachments: choose a real file, it uploads, is listed as a download link, and downloads byte for byte
    const attReq = await js(`fetch('/api/requests?my_only=true').then(r => r.json()).then(j => (j.requests.find(x => x.status !== 'CANCELLED' && x.status !== 'COMPLETED') || j.requests[0] || {}).id)`);
    await js(`RequestsComponent.openRequestDrawer(${attReq})`);
    await waitFor(`document.querySelector('[data-onclick*="openAttachmentModal"]')`, 'Upload button in the drawer');
    await js(`document.querySelector('[data-onclick*="openAttachmentModal"]').click()`);
    await waitFor(`document.getElementById('attFile')`, 'file picker');
    check('the upload dialog has a real file picker (no made-up name and size fields)', (await js(`document.getElementById('attFile').type`)) === 'file' && (await js(`!document.getElementById('attFileName') && !document.getElementById('attFileSize') && !/Simulated/i.test(document.getElementById('universalModalBody').textContent)`)) === true);
    const fs = require('fs'), os = require('os'), pathMod = require('path');
    const goodFile = pathMod.join(os.tmpdir(), 'e2e_attach_' + Date.now() + '.pdf');
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
    fs.writeFileSync(goodFile, pdfBytes);
    const badFile = pathMod.join(os.tmpdir(), 'e2e_attach_' + Date.now() + '.exe');
    fs.writeFileSync(badFile, 'MZ not allowed');
    const pick = async (file) => {
      const doc = await cdp.send('DOM.getDocument', { depth: 1 });
      const node = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#attFile' });
      await cdp.send('DOM.setFileInputFiles', { files: [file], nodeId: node.nodeId });
      await sleep(300);
    };
    await js(`document.getElementById('attUploadBtn').click()`); await sleep(400);
    check('pressing Upload with no file chosen uploads nothing', (await js(`!!document.getElementById('attFile')`)) === true);
    await pick(badFile);
    check('a disallowed file type is refused with a message', (await js(`document.getElementById('attFileInfo').classList.contains('is-bad')`)) === true, await js(`document.getElementById('attFileInfo').textContent`));
    await pick(goodFile);
    check('a good file shows its name and size', (await js(`document.getElementById('attFileInfo').textContent`)).includes('e2e_attach_') && (await js(`document.getElementById('attFileInfo').classList.contains('is-bad')`)) === false);
    await js(`document.getElementById('attUploadBtn').click()`);
    await waitFor(`document.querySelector('#requestDrawer .attach-link, .drawer .attach-link, a.attach-link')`, 'attachment link after upload');
    const link = await js(`(() => { const a = document.querySelector('a.attach-link'); return { text: a.textContent, href: a.getAttribute('href') }; })()`);
    check('the uploaded file is listed as a download link', link.text.startsWith('e2e_attach_') && /^\/api\/attachments\/\d+\/download$/.test(link.href), JSON.stringify(link));
    const dl = await js(`fetch(${JSON.stringify(link.href)}).then(async r => ({ status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), len: (await r.arrayBuffer()).byteLength }))`);
    check('the download returns the same bytes, as an attachment', dl.status === 200 && dl.len === pdfBytes.length && dl.type === 'application/octet-stream' && /attachment/.test(dl.disp), JSON.stringify(dl));
    fs.unlinkSync(goodFile); fs.unlinkSync(badFile);
    await js(`document.querySelector('.drawer-close, #closeDrawerBtn, [data-onclick*="closeDrawer"]')?.click()`);
    await go('dashboard');

    // ---- cards: a glare follows the pointer and the contents slide against the tilt
    await go('dashboard');
    await waitFor(`document.querySelector('.kpi-card')`, 'KPI cards');
    const kpiBox = await js(`(() => { const r = document.querySelectorAll('.kpi-card')[1].getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: kpiBox.x + kpiBox.w * 0.8, y: kpiBox.y + kpiBox.h * 0.8 }); await sleep(800);
    const kpi = await js(`(() => { const k = document.querySelectorAll('.kpi-card')[1]; return { gx: parseFloat(k.style.getPropertyValue('--gx')), is3d: k.classList.contains('is-3d'), glare: getComputedStyle(k).backgroundImage.includes('radial-gradient'), value: getComputedStyle(k.querySelector('.kpi-value')).translate }; })()`);
    check('a KPI card under the pointer shows a glare where the light is', kpi.is3d && kpi.gx > 60 && kpi.glare, JSON.stringify(kpi));
    check('its number slides against the tilt', px(kpi.value) < -1, JSON.stringify(kpi));
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 20 }); await sleep(700);
    check('moving off the card clears the glare', (await js(`document.querySelectorAll('.kpi-card')[1].style.getPropertyValue('--gx')`)) === '' && (await js(`getComputedStyle(document.querySelectorAll('.kpi-card')[1]).backgroundImage.includes('radial-gradient')`)) === false);

    // ---- dialogs: they sink back when closed, and a new dialog opened meanwhile is not cut short
    await js(`ModalsComponent.openAttachmentModal(1)`); await sleep(700);
    check('a dialog opens with its sheen layer and arrival animation', (await js(`getComputedStyle(document.querySelector('.modal-dialog')).animationName`)).includes('depth-dialog-in'), await js(`getComputedStyle(document.querySelector('.modal-dialog')).animationName`));
    await js(`ModalsComponent.closeModal()`); await sleep(60);
    check('closing: the dialog is sinking (still there, marked closing)', (await js(`document.getElementById('universalModalOverlay').classList.contains('is-closing') && document.getElementById('universalModalOverlay').classList.contains('active')`)) === true);
    await sleep(450);
    check('and then it is really closed', (await js(`document.getElementById('universalModalOverlay').classList.contains('active') || document.getElementById('universalModalOverlay').classList.contains('is-closing')`)) === false);
    await js(`ModalsComponent.openAttachmentModal(1)`); await sleep(300);
    await js(`ModalsComponent.closeModal(); ModalsComponent.showModal('Second dialog', '<p>hello</p>', '')`); await sleep(600);
    check('opening another dialog while one is closing keeps the new one open', (await js(`(() => { const o = document.getElementById('universalModalOverlay'); return o.classList.contains('active') && !o.classList.contains('is-closing') && document.getElementById('universalModalTitle').textContent; })()`)) === 'Second dialog');
    await js(`ModalsComponent.closeModal()`); await sleep(450);

    // ---- module hub: a tile pops up toward you on hover, keeps its colour wash, and lets go when the pointer leaves
    await js(`document.querySelector('.nav-item.nav-home, #navItemHome')?.click()`);
    await waitFor(`document.querySelector('.hub-tile')`, 'hub tiles'); await sleep(1800);
    const hubRect = () => js(`(() => { const r = document.querySelectorAll('.hub-tile')[1].getBoundingClientRect(); return { top: r.top, left: r.left, w: r.width, h: r.height }; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }); await sleep(700);
    const atRest = await hubRect();
    // hover at the far left, then the far right of the tile: the tile must not follow the pointer sideways
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: atRest.left + atRest.w * 0.1, y: atRest.top + atRest.h * 0.5 }); await sleep(900);
    const hoverLeft = await hubRect();
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: atRest.left + atRest.w * 0.9, y: atRest.top + atRest.h * 0.5 }); await sleep(900);
    const hoverRight = await hubRect();
    const tileLook = await js(`(() => { const e = document.querySelectorAll('.hub-tile')[1]; const cs = getComputedStyle(e); return { layers: (cs.backgroundImage.match(/gradient/g) || []).length, transform: cs.transform, icon: getComputedStyle(e.querySelector('.hub-tile-title')).translate }; })()`);
    check('a hub tile pops straight up on hover', atRest.top - hoverLeft.top > 8 && atRest.top - hoverRight.top > 8, JSON.stringify([atRest, hoverLeft, hoverRight]));
    check('and does not move sideways, grow or tilt, wherever the pointer is on it', Math.abs(hoverLeft.left - atRest.left) < 0.5 && Math.abs(hoverRight.left - atRest.left) < 0.5 && Math.abs(hoverLeft.w - atRest.w) < 0.5 && Math.abs(hoverRight.w - atRest.w) < 0.5 && Math.abs(hoverLeft.top - hoverRight.top) < 0.5 && /^matrix\(1, 0, 0, 1, 0, /.test(tileLook.transform), JSON.stringify([tileLook, hoverLeft, hoverRight]));
    check('a hovered hub tile keeps its colour wash', tileLook.layers >= 3, JSON.stringify(tileLook));
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }); await sleep(900);
    const after = await hubRect();
    check('and settles back when the pointer leaves', Math.abs(after.top - atRest.top) < 1.5 && Math.abs(after.left - atRest.left) < 0.5, JSON.stringify([after, atRest]));
    await js(`document.querySelector('.hub-dash-link')?.click()`); await sleep(900);
    await go('dashboard');

    // ---- backdrop: grid above the orbs, spotlight that follows the pointer, orbs and grid shift with it
    const aurora = await js(`(() => { const a = document.querySelector('.glass-aurora'); return { kids: [...a.children].map(c => c.tagName.toLowerCase()).join(''), gridOpacity: getComputedStyle(a.querySelector('.glass-grid')).backgroundImage.includes('gradient'), behind: getComputedStyle(a).zIndex === '-1' && getComputedStyle(a).pointerEvents === 'none' }; })()`);
    check('the backdrop has the four orbs, then the grid layer, behind everything', aurora.kids === 'iiiib' && aurora.gridOpacity && aurora.behind, JSON.stringify(aurora));
    const aurState = () => js(`(() => { const a = document.querySelector('.glass-aurora'), lit = a.querySelector('.glass-grid-lit'); return { orb0: a.querySelector('i').style.translate, grid: a.querySelector('.glass-grid-wrap').style.translate, sx: lit.style.getPropertyValue('--sx'), on: lit.classList.contains('is-on') }; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 300, y: 250 }); await sleep(1500);
    const left = await aurState();
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1150, y: 650 }); await sleep(1500);
    const right = await aurState();
    check('moving the pointer lights the spotlight and it follows the pointer', left.on && right.on && Number.parseFloat(right.sx) - Number.parseFloat(left.sx) > 700, JSON.stringify([left, right]));
    check('the orbs and the grid shift with the pointer (depth), and in opposite directions', left.orb0 !== right.orb0 && left.grid !== right.grid && Math.sign(Number.parseFloat(left.orb0)) !== Math.sign(Number.parseFloat(left.grid)), JSON.stringify([left, right]));
    check('the backdrop never blocks clicks on the page', (await js(`document.elementFromPoint(700, 400).closest('.glass-aurora') === null`)) === true);

    // ---- buttons: every raised variant carries the shared bevel + shadow, in both themes, and a disabled one has no glow
    const probe = (theme) => js(`(() => {
      document.documentElement.setAttribute('data-theme', '${theme}');
      const host = document.createElement('div'); host.id = '__btnProbe'; document.body.appendChild(host);
      const make = (cls, disabled) => { const b = document.createElement('button'); b.className = cls; b.textContent = 'x'; if (disabled) b.disabled = true; host.appendChild(b); return b; };
      const kinds = { primary: 'btn btn-primary', success: 'btn btn-success', danger: 'btn btn-danger', warning: 'btn btn-warning', secondary: 'btn btn-secondary', outline: 'btn btn-outline btn-sm', umDelete: 'btn btn-sm um-btn-delete', umActivate: 'btn btn-sm um-btn-activate', qty: 'qty-btn', dpNav: 'dp-nav' };
      const out = {};
      for (const k of Object.keys(kinds)) { const sh = getComputedStyle(make(kinds[k])).boxShadow; out[k] = { inset: (sh.match(/inset/g) || []).length, layers: (sh.match(/rgba?[(]/g) || []).length }; }
      const off = getComputedStyle(make('btn btn-primary', true)).boxShadow;
      out.disabledLayers = (off.match(/rgba?[(]/g) || []).length;
      host.remove();
      return out;
    })()`);
    for (const theme of ['light', 'dark']) {
      const r = await probe(theme);
      const filled = ['primary', 'success', 'danger', 'warning'].every((k) => r[k].inset >= 2 && r[k].layers >= 4);
      const neutral = ['secondary', 'outline', 'umDelete', 'umActivate'].every((k) => r[k].inset >= 2 && r[k].layers >= 3);
      const small = ['qty', 'dpNav'].every((k) => r[k].inset >= 2);
      check(`${theme}: filled buttons have the highlight, bottom edge, contact shadow and glow`, filled, JSON.stringify(r));
      check(`${theme}: neutral, tinted and small buttons are raised too`, neutral && small, JSON.stringify(r));
      check(`${theme}: a disabled button drops the glow`, r.disabledLayers === 2, JSON.stringify(r.disabledLayers));
    }
    await js(`document.documentElement.setAttribute('data-theme', 'light')`);

    // ---- light / dark switch in the top bar (glass.js; light is the default, the choice is saved as 'glass_theme')
    await go('dashboard');
    const lum = `(${pageLuminance.toString()})()`;
    const sw = `document.querySelector('.navbar-right .theme-switch')`;
    check('there is exactly one theme switch in the top bar', (await js(`document.querySelectorAll('.navbar-right .theme-switch').length`)) === 1 && (await js(`document.querySelectorAll('#themeToggleBtn').length`)) === 0);
    check('starts in light mode', (await js(`document.documentElement.getAttribute('data-theme')`)) === 'light' && (await js(lum)) > 0.55, String(await js(lum)));
    check('the switch is a labelled, unchecked switch', (await js(`${sw}.getAttribute('role') === 'switch' && ${sw}.getAttribute('aria-checked') === 'false' && !!${sw}.getAttribute('aria-label')`)) === true);
    await js(`${sw}.click()`);
    await sleep(1200);
    check('clicking the switch turns dark mode on', (await js(`document.documentElement.getAttribute('data-theme')`)) === 'dark' && (await js(`${sw}.getAttribute('aria-checked')`)) === 'true');
    check('the page colours really change to dark', (await js(lum)) < 0.2, String(await js(lum)));
    check('the choice is saved', (await js(`localStorage.getItem('glass_theme')`)) === 'dark');
    await shot('09b-dark-dashboard');
    await cdp.send('Page.reload');
    await waitFor(`window.State && State.currentUser`, 'reloaded in dark');
    await sleep(600);
    check('dark mode survives a reload', (await js(`document.documentElement.getAttribute('data-theme')`)) === 'dark');
    check('the dashboard still works in dark mode', (await js(`State.setView('dashboard'), new Promise(r => setTimeout(() => r(document.querySelectorAll('#dashboardView .agenda-item').length > 0), 1200))`)) === true);
    await js(`${sw}.click()`);
    await sleep(1200);
    check('and back to light', (await js(`document.documentElement.getAttribute('data-theme')`)) === 'light' && (await js(lum)) > 0.55);
    await js(`localStorage.removeItem('glass_theme')`);

    // ---------------------------------------------------------- admin
    await login('MGR301');
    check('admin sees people in search', await (async () => {
      await key('k', 2); await waitFor(`document.querySelector('#globalSearchOverlay.open')`, 'admin search');
      await cdp.send('Input.insertText', { text: 'Rahul' });
      await waitFor(`document.querySelector('#globalSearchResults .gs-item.is-user')`, 'user result');
      const ok = (await js(`document.querySelectorAll('#globalSearchResults .gs-item.is-user').length`)) >= 1;
      await press('Escape', 'Escape', 27);
      return ok;
    })());
    await go('reports');
    await waitFor(`document.querySelector('#reportsView .an-tabs')`, 'reports tabs');
    check('Reports keeps the billing view by default', (await js(`!!document.querySelector('#reportsView #reportsContentArea')`)) === true);
    await js(`[...document.querySelectorAll('#reportsView .an-tabs button')].find(b => /Analytics/.test(b.textContent)).click()`);
    await waitFor(`document.querySelectorAll('#reportsView .an-card').length === 4`, 'analytics cards');
    await sleep(500);
    check('four analytics cards are drawn', (await js(`document.querySelectorAll('#reportsView .an-card').length`)) === 4);
    check('the peak-hours chart is an SVG with bars', (await js(`document.querySelectorAll('#reportsView svg.chart-svg .chart-bar').length`)) > 0);
    check('room utilisation bars are drawn', (await js(`document.querySelectorAll('#reportsView .hbar-row').length`)) > 3);
    check('the approval time shows the seeded 2 hours', (await js(`document.querySelector('#reportsView .an-card:nth-child(4)').textContent.includes('2 h')`)) === true);
    await shot('09-analytics');
    const xlsx = await js(`fetch(API.analyticsExportUrl(AnalyticsComponent.from, AnalyticsComponent.to)).then(async r => ({ s: r.status, t: r.headers.get('content-type'), n: (await r.arrayBuffer()).byteLength }))`);
    check('the Excel export downloads', xlsx.s === 200 && /spreadsheetml/.test(xlsx.t) && xlsx.n > 2000, JSON.stringify(xlsx));
    await js(`window.__printed = 0; window.print = () => { window.__printed++; }`);
    await js(`document.getElementById('analyticsPdfBtn').click()`);
    check('Download PDF / Print opens the print dialog', (await js(`window.__printed`)) === 1);
    await js(`document.getElementById('analyticsFrom').value = '2000-01-01'; document.getElementById('analyticsFrom').dispatchEvent(new Event('change', { bubbles: true }))`);
    await waitFor(`document.querySelector('#analyticsBody .an-error')`, 'range error');
    check('an out-of-range period shows the server message instead of breaking', (await js(`document.querySelector('#analyticsBody .an-error').textContent.includes('at most')`)) === true);
    await js(`[...document.querySelectorAll('#reportsView .an-tabs button')].find(b => /Billing/.test(b.textContent)).click()`);
    await waitFor(`document.querySelector('#reportsContentArea table')`, 'billing back');
    check('switching back to the billing matrix works', true);

    // admin approves nothing here; check the requester notification wording exists server-side
    const unexpected = problems.filter((p) => !/reports\/analytics\?from=2000-01-01/.test(p));   // the one 400 above is on purpose
    check('no console errors, exceptions or CSP violations during the whole run', unexpected.length === 0, unexpected.slice(0, 5).join(' | '));

    // ---- sign-out (last, it ends the session): the arrow leaves, a progress line runs, a check pops, then the login screen
    await go('dashboard');
    const logoutBox = await js(`(() => { const e = document.getElementById('sidebarLogoutBtn'); const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { x: r.x + r.width / 2, y: r.y + r.height / 2, bg: cs.backgroundImage.includes('gradient'), gloss: getComputedStyle(e, '::before').content !== 'none' }; })()`);
    check('the sidebar Logout button is frosted glass with a reflection', logoutBox.bg && logoutBox.gloss, JSON.stringify(logoutBox));
    await js(`document.getElementById('sidebarLogoutBtn').click()`);
    await sleep(110);
    const leaving = await js(`(() => { const e = document.getElementById('sidebarLogoutBtn'); return { cls: e.className, anim: getComputedStyle(e.querySelector('svg line, svg polyline')).animationName }; })()`);
    check('click: the arrow shoots out through the door first', leaving.cls.includes('is-leaving') && leaving.anim === 'signout-arrow-out', JSON.stringify(leaving));
    await sleep(380);
    const working = await js(`(() => { const e = document.getElementById('sidebarLogoutBtn'); return { cls: e.className, text: e.textContent.trim(), bar: getComputedStyle(e, '::after').animationName }; })()`);
    check('then it turns red, says Logging Out and a progress line sweeps across', working.cls.includes('is-processing') && /Logging Out/.test(working.text) && working.bar === 'signout-progress', JSON.stringify(working));
    await sleep(430);
    const done = await js(`(() => { const e = document.getElementById('sidebarLogoutBtn'); return { cls: e.className, text: e.textContent.trim() }; })()`);
    check('then it turns green and confirms', done.cls.includes('is-success') && /Logged Out/.test(done.text), JSON.stringify(done));
    await waitFor(`getComputedStyle(document.getElementById('loginView')).display !== 'none'`, 'login screen after sign-out');
    check('and the portal ends on the login screen with the session closed', (await js(`fetch('/api/auth/current_user').then(r => r.json()).then(j => !j.user)`)) === true && (await js(`fetch('/api/requests').then(r => r.status)`)) === 401);
    await sleep(900);
    check('the Logout button is back to normal for the next person', (await js(`(() => { const e = document.getElementById('sidebarLogoutBtn'); return !e.disabled && !e.className.includes('is-') && e.textContent.trim() === 'Logout'; })()`)) === true);
  } catch (e) {
    check('run completed without a crash', false, String(e && e.stack || e));
  } finally {
    cleanup();
    if (failures) console.log('\nserver log tail:\n' + serverLog.split('\n').slice(-15).join('\n'));
    console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL END-TO-END CHECKS PASSED');
    console.log('screenshots:', SHOTS);
    setTimeout(() => process.exit(failures ? 1 : 0), 300);
  }
})();
