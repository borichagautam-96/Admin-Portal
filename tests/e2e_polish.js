// Keyboard access to the sidebar, the dashboard Time column, and removing an attachment from a request.
//
//     node tests/e2e_polish.js [screenshot-dir]
//
// Exit code 1 when any check fails.
const fs = require('fs');
const path = require('path');
const { startPortal, sleep } = require('./browser_harness');

let failures = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && (!ok || process.env.VERBOSE) ? '  ' + detail : '')); if (!ok) failures++; };
const shotDir = process.argv[2];
const PDF = '%PDF-1.4\\n1 0 obj<<>>endobj\\ntrailer<<>>\\n%%EOF\\n';

(async () => {
  const b = await startPortal({ appPort: 8192, debugPort: 9392 });
  const shot = async (name) => { if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); await b.shot(path.join(shotDir, name)); } };
  const tab = async () => { await b.press('Tab', 'Tab', 9); await sleep(60); };
  const reqId = (number) => b.js(`fetch('/api/requests').then(r => r.json()).then(d => d.requests.find(r => r.request_number === ${JSON.stringify(number)}).id)`);

  try {
    await b.open(b.base + '/');
    await b.login('EMP101');
    await b.waitFor(`window.SidebarComponent && document.querySelector('.nav-item[data-view]')`, 'sidebar');

    // ---- the Time column prints the time as written, escaped once
    await b.waitFor(`window.DashboardComponent`, 'dashboard');
    const html = await b.js(`DashboardComponent.renderRequestsTable([{ id: 1, request_number: 'CR-2026-0001', request_type: 'PANTRY', meeting_title: 'Check', created_by_name: 'A', request_date: '2026-11-25', start_time: "9:00 A'M", end_time: '10:00 & more', location: 'Room', status: 'SUBMITTED' }])`);
    check('the Time column escapes once (an apostrophe is not shown as &#39;)', html.includes('9:00 A&#39;M - 10:00 &amp; more') && !html.includes('&amp;#39;') && !html.includes('&amp;amp;'), html.match(/9:00[^<]*/)?.[0]);
    const cell = await b.js(`(() => { const d = document.createElement('div'); d.innerHTML = DashboardComponent.renderRequestsTable([{ id: 1, request_number: 'CR-2026-0001', request_type: 'PANTRY', meeting_title: 'Check', created_by_name: 'A', request_date: '2026-11-25', start_time: "9:00 A'M", end_time: '10:00', location: 'Room', status: 'SUBMITTED' }]); return d.querySelectorAll('tbody td')[4].textContent.trim(); })()`);
    check('and a person reads the apostrophe itself', cell === "9:00 A'M - 10:00", cell);

    // ---- sidebar: reachable and operable with the keyboard
    const total = await b.js(`[...document.querySelectorAll('.nav-item')].filter(e => getComputedStyle(e).display !== 'none').length`);
    check('every visible sidebar item is a link with an address', await b.js(`[...document.querySelectorAll('.nav-item[data-view]')].every(e => e.hasAttribute('href'))`));
    await b.js(`document.activeElement && document.activeElement.blur(); document.getElementById('navItemHome').scrollIntoView(); window.focus()`);
    await b.js(`document.querySelector('.sidebar-header, #appSidebar').focus?.()`);
    const reached = new Set();
    let ringOk = true, ringDetail = '';
    for (let i = 0; i < 60 && reached.size < total; i++) {
      await tab();
      const cur = await b.js(`(() => { const e = document.activeElement; return e && e.classList.contains('nav-item') ? { id: e.id, outline: getComputedStyle(e).outlineStyle, width: getComputedStyle(e).outlineWidth, vis: e.matches(':focus-visible') } : null; })()`);
      if (cur) {
        reached.add(cur.id);
        if (cur.outline === 'none' || parseFloat(cur.width) < 2 || !cur.vis) { ringOk = false; ringDetail = JSON.stringify(cur); }
      }
    }
    check('Tab reaches every sidebar item', reached.size === total, `reached ${reached.size} of ${total}`);
    check('the focused item shows a clear ring', ringOk && reached.size > 0, ringDetail);

    await b.js(`document.getElementById('navItemCalendar').focus()`);
    await shot('sidebar-focus.png');
    await b.press('Enter', 'Enter', 13);
    await b.waitFor(`State.activeView === 'calendar'`, 'calendar view', 4000);
    check('Enter on a focused item opens that page', await b.js(`State.activeView === 'calendar'`));
    check('and the page is marked as current (aria-current)', await b.js(`document.getElementById('navItemCalendar').getAttribute('aria-current') === 'page' && document.querySelectorAll('.nav-item[aria-current]').length === 1`));

    // ---- remove an attachment
    const waiting = await reqId('CR-2026-0902');
    const done = await reqId('CR-2026-0901');
    await b.js(`API.uploadAttachment(${waiting}, new File(['${PDF}'], 'plan.pdf', { type: 'application/pdf' }))`);
    await b.js(`API.uploadAttachment(${done}, new File(['${PDF}'], 'minutes.pdf', { type: 'application/pdf' }))`);

    await b.js(`RequestsComponent.openRequestDrawer(${done})`);
    await b.waitFor(`document.querySelector('.attach-row')`, 'drawer with the attachment');
    check('on a finished request a normal user has no Remove button', await b.js(`document.querySelectorAll('.attach-remove').length === 0`));
    await b.js(`document.getElementById('requestDrawerOverlay')?.click()`);

    await b.js(`RequestsComponent.openRequestDrawer(${waiting})`);
    await b.waitFor(`document.querySelector('.attach-remove')`, 'Remove button');
    check('on a waiting request the owner sees a Remove button', await b.js(`document.querySelectorAll('.attach-remove').length === 1`));
    check('the button names the file for screen readers', /plan\.pdf/.test(await b.js(`document.querySelector('.attach-remove').getAttribute('aria-label')`)));
    await shot('attachment-remove.png');
    await b.js(`document.querySelector('.attach-remove').click()`);
    await b.waitFor(`document.getElementById('genericModalConfirmBtn')`, 'confirm dialog');
    check('it asks before deleting', /plan\.pdf/.test(await b.js(`document.querySelector('.modal-overlay, #genericModal, body').textContent`)));
    await b.js(`document.getElementById('genericModalConfirmBtn').click()`);
    await b.waitFor(`document.querySelectorAll('.attach-row').length === 0 && /No attached documents/.test(document.getElementById('drawerBodyContent').textContent)`, 'attachment gone', 6000);
    check('the file disappears from the request', await b.js(`/No attached documents/.test(document.getElementById('drawerBodyContent').textContent)`));
    check('and the server no longer has it', await b.js(`fetch('/api/requests/${waiting}').then(r => r.json()).then(d => (d.request.attachments || []).length === 0)`));

    check('no console errors or exceptions during the run', b.problems.length === 0, b.problems.join(' || '));
  } catch (e) {
    check('the run finished', false, e.stack || String(e));
  } finally {
    b.stop();
  }
  console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL POLISH CHECKS PASSED');
  process.exit(failures ? 1 : 0);
})();
