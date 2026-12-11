// Shared helper for browser-driven scripts: seeds a throw-away database, starts the real portal server,
// launches headless Chrome/Edge and returns a small DevTools client. Used by dark_audit.js.
// (e2e_browser_smoke.js has its own copy of this; it was left alone on purpose.)
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BROWSERS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const SEED = (db, root) => `
import os, sys
os.environ['ADMIN_PORTAL_DB'] = ${JSON.stringify(db)}
os.environ['MODE'] = 'development'
sys.path.insert(0, ${JSON.stringify(root)})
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
add('CR-2026-0904', 'Audit walkthrough (rejected)', 'REJECTED', d(3), '09:00', '10:00', 1, d(-1) + ' 08:00:00')
add('CR-2026-0905', 'Team offsite (in progress)', 'IN_PROGRESS', d(0), '12:00', '13:00', 2, d(-2) + ' 08:00:00')
c.execute("INSERT INTO audit_logs (user_id, request_id, action, created_at) VALUES (?, ?, 'APPROVE', ?)", (adm, past, d(-25) + ' 11:00:00'))
c.execute("UPDATE users SET profile_completed = 1 WHERE employee_id IN ('EMP101', 'MGR301', 'EMP103')")

# Laptop & Mobile forms in every status / validity state, so the audit can open each of them. Only a Department Head approves them.
import json
c.execute("UPDATE users SET role_id = (SELECT id FROM roles WHERE name = 'DEPARTMENT_HEAD') WHERE employee_id IN ('EMP102', 'EMP103')")
dh = c.execute("SELECT id FROM users WHERE employee_id='EMP103'").fetchone()['id']
def dev_form(ref, serial, ftype, status, data, comment=None, approver=None, decided=None):
    c.execute("INSERT INTO device_forms (reference_no, serial_no, form_type, user_id, approver_id, status, form_data, last_comment, submitted_at, decision_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
              (ref, serial, ftype, emp, approver, status, json.dumps(data), comment, d(-12) + ' 10:00:00' if status != 'draft' else None, decided))
laptop = lambda n, issue, upto: {'name': 'Rahul Sharma', 'ps_no': 'EMP101', 'date_of_issue': d(issue), 'valid_upto': d(upto), 'pass_no': 'LGP-%d' % n, 'make': 'Dell', 'model': 'Latitude', 'serial': 'SN%d' % n}
dev_form('LGP-2026-0001', None, 'laptop_gate_pass', 'draft', laptop(1, 0, 90))
dev_form('LGP-2026-0002', None, 'laptop_gate_pass', 'pending_authority', laptop(2, -5, 60), approver=dh)
dev_form('LGP-2026-0003', 3, 'laptop_gate_pass', 'approved', laptop(3, -30, 60), approver=dh, decided=d(-10) + ' 12:00:00')
dev_form('LGP-2026-0004', 4, 'laptop_gate_pass', 'approved', laptop(4, -60, 4), approver=dh, decided=d(-20) + ' 12:00:00')
dev_form('LGP-2026-0005', 5, 'laptop_gate_pass', 'approved', laptop(5, -90, -10), approver=dh, decided=d(-80) + ' 12:00:00')
dev_form('LGP-2026-0006', None, 'laptop_gate_pass', 'rejected', laptop(6, -5, 30), comment='Please attach the asset tag number.', approver=dh, decided=d(-3) + ' 09:00:00')
dev_form('LGP-2026-0007', None, 'laptop_gate_pass', 'returned', laptop(7, -5, 30), comment='Valid-upto date is beyond the allowed period.', approver=dh, decided=d(-2) + ' 09:00:00')
c.commit()
`;

// seed: false starts on an empty database (the server creates it itself); mode: '' runs in production mode (real sign-in);
// env: extra environment for the server.
// seedExtra: extra Python run after the standard seed (variables c, emp, adm, d(), add() are in scope; end with c.commit()).
async function startPortal({ appPort = 8141, debugPort = 9334, width = 1400, height = 950, colorScheme = null, seed = true, mode = 'development', env = {}, seedExtra = '' } = {}) {
  const browserPath = BROWSERS.find((p) => fs.existsSync(p));
  if (!browserPath) throw new Error('no Chrome or Edge found');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-browser-'));
  const db = path.join(tmp, 'portal.db');
  const base = `http://127.0.0.1:${appPort}`;

  if (seed) {
    const seeded = spawnSync('python', ['-c', SEED(db, ROOT) + '\n' + seedExtra], { encoding: 'utf8' });
    if (seeded.status !== 0) throw new Error('seeding failed: ' + seeded.stderr);
  }

  const server = spawn('python', ['-m', 'portal'], {
    cwd: ROOT, stdio: 'ignore',
    env: (() => { const e = { ...process.env, ADMIN_PORTAL_DB: db, MODE: mode, PORT: String(appPort), SSL_CERTFILE: '', SSL_KEYFILE: '', SMTP_ENABLED: 'false', SMTP_HOST: '', ...env }; if (!e.MODE) delete e.MODE; return e; })(),
  });
  const chrome = spawn(browserPath, [`--remote-debugging-port=${debugPort}`, '--headless=new', '--disable-gpu', '--no-first-run',
    `--user-data-dir=${path.join(tmp, 'profile')}`, `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  const stop = () => { try { chrome.kill(); } catch (e) { /* gone */ } try { server.kill(); } catch (e) { /* gone */ } };
  process.on('exit', stop);

  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/auth/config')).ok) break; } catch (e) { /* not up yet */ } await sleep(300); }
  let targets;
  for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json(); if (targets.some((t) => t.type === 'page')) break; } catch (e) { /* not up yet */ } await sleep(300); }
  const cdp = new CDP(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await cdp.ready;
  const problems = [];
  cdp.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') problems.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push('console.error: ' + m.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 300));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push('log: ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
  });
  for (const dom of ['Page', 'Runtime', 'Log', 'Network']) await cdp.send(dom + '.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  if (colorScheme) await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: colorScheme }] });

  const api = {
    cdp, base, problems, stop,
    async js(expr) {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async waitFor(expr, label, timeout = 8000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) { try { if (await api.js(expr)) return true; } catch (e) { /* page still loading */ } await sleep(120); }
      console.log('  (timed out waiting for: ' + label + ')');
      return false;
    },
    async shot(file) {
      const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async press(key, code, vk) {
      const k = { key, code, windowsVirtualKeyCode: vk };
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    },
    async open(url) {
      await cdp.send('Page.navigate', { url });
      await api.waitFor(`window.State && typeof LoginComponent !== 'undefined'`, 'app booted');
    },
    async login(ps) {
      const status = await api.js(`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({employee_id:'${ps}',password:'x',domain:'LOCAL'})}).then(r=>r.status)`);
      if (status !== 200) throw new Error('login failed for ' + ps);
      await cdp.send('Page.reload');
      await api.waitFor(`window.State && State.currentUser && State.currentUser.employee_id === '${ps}'`, 'signed in as ' + ps);
      await sleep(600);
    },
    sleep,
  };
  return api;
}

module.exports = { startPortal, sleep, ROOT };
