// A Laptop & Mobile form waiting on a Department Head who can no longer approve it (deactivated, or no longer a DH) is not lost:
// the person who sent it, or an administrator, can hand it to another Department Head.
//
//     node tests/e2e_reassign.js [screenshot-dir]
//
// Exit code 1 when any check fails.
const fs = require('fs');
const path = require('path');
const { startPortal, sleep } = require('./browser_harness');

let failures = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && (!ok || process.env.VERBOSE) ? '  ' + detail : '')); if (!ok) failures++; };
const shotDir = process.argv[2];

// two forms waiting on ADM201, who is an administrator and so cannot approve
const SEED_EXTRA = `
ex = c.execute("SELECT id FROM users WHERE employee_id='ADM201'").fetchone()['id']
dev_form('LGP-2026-0091', 91, 'laptop_gate_pass', 'pending_authority', laptop(91, -2, 60), approver=ex)
dev_form('LGP-2026-0092', 92, 'laptop_gate_pass', 'pending_authority', laptop(92, -2, 60), approver=ex)
c.commit()
`;

(async () => {
  const b = await startPortal({ appPort: 8191, debugPort: 9391, seedExtra: SEED_EXTRA });
  const open = async (tab) => {
    await b.js(`State.setView('deviceForms')`);
    await b.waitFor(`DeviceFormsComponent.meta`, 'device forms meta', 8000);
    await b.js(`DeviceFormsComponent.open(${JSON.stringify(tab)})`);
    await sleep(700);
  };
  const tabs = () => b.js(`[...document.querySelectorAll('.df-tabs .um-tab')].map(t => t.textContent.replace(/\\s+/g, ' ').trim())`);
  const shot = async (name) => { if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); await b.shot(path.join(shotDir, name)); } };

  try {
    // ---- the administrator
    await b.open(b.base + '/');
    await b.login('MGR301');
    await b.waitFor(`window.DeviceFormsComponent`, 'components');
    await open('mine');
    let t = await tabs();
    check('an admin sees a "Needs an approver" tab with the count', t.some((x) => /^Needs an approver\s*2$/.test(x)), JSON.stringify(t));

    await b.js(`DeviceFormsComponent.go('stuck')`);
    await sleep(600);
    check('the tab lists both stuck forms', (await b.js(`document.querySelectorAll('.df-body tbody tr').length`)) === 2);
    check('each row says the approver is unavailable', (await b.js(`document.querySelectorAll('.df-body .df-stuck-tag').length`)) === 2);
    await shot('stuck-list.png');

    const id = await b.js(`DeviceFormsComponent.stuck[0].id`);
    await b.js(`DeviceFormsComponent.view(${id})`);
    await b.waitFor(`document.querySelector('.df-stuck-note')`, 'stuck banner');
    check('the form explains who it is waiting on and why', /can no longer approve/.test(await b.js(`document.querySelector('.df-stuck-note').textContent`)));
    check('the admin gets a "Change the approver" card', await b.js(`!!document.getElementById('dfReassignTo')`));
    check('only Department Heads are offered (not the admin it is stuck on)', await b.js(`[...document.querySelectorAll('#dfReassignTo option')].filter(o => o.value).every(o => /EMP10[23]/.test(o.textContent))`));
    check('the admin has no Approve / Reject buttons', (await b.js(`document.querySelectorAll('.df-act').length`)) === 0);
    await shot('stuck-detail.png');

    // sending without choosing is refused
    await b.js(`DeviceFormsComponent.reassign()`);
    await sleep(300);
    check('sending without choosing a Department Head is refused', (await b.js(`!document.getElementById('genericModalConfirmBtn')`)));

    await b.js(`(() => { const s = document.getElementById('dfReassignTo'); s.value = [...s.options].find(o => o.value).value; document.getElementById('dfReassignWhy').value = 'DH left the company'; })()`);
    await b.js(`DeviceFormsComponent.reassign()`);
    await b.waitFor(`document.getElementById('genericModalConfirmBtn')`, 'confirm dialog');
    await shot('stuck-confirm.png');
    await b.js(`document.getElementById('genericModalConfirmBtn').click()`);
    await b.waitFor(`!document.querySelector('.df-stuck-note') && document.querySelector('.df-back')`, 'form reloaded');
    await sleep(500);
    check('after sending, the form is no longer flagged', (await b.js(`!document.querySelector('.df-stuck-note')`)));
    check('the history records who changed it and why', await b.js(`/approver changed/.test(document.querySelector('.df-audit').textContent) && /DH left the company/.test(document.querySelector('.df-audit').textContent)`));
    await b.js(`DeviceFormsComponent.go('stuck')`);       // the tabs are only drawn in the list view
    await sleep(600);
    t = await tabs();
    check('the list now holds just the other form', (await b.js(`document.querySelectorAll('.df-body tbody tr').length`)) === 1);
    check('the tab count drops to 1', false === t.some((x) => /Needs an approver\s*2/.test(x)) && t.some((x) => /Needs an approver\s*1/.test(x)), JSON.stringify(t));

    // ---- the person who sent the other form
    await b.open(b.base + '/');
    await b.login('EMP101');
    await b.waitFor(`window.DeviceFormsComponent`, 'components');
    await open('mine');
    t = await tabs();
    check('an ordinary user has no "Needs an approver" tab', !t.some((x) => /Needs an approver/.test(x)), JSON.stringify(t));
    check('but their own stuck form is flagged in My Forms', (await b.js(`document.querySelectorAll('.df-body .df-stuck-tag').length`)) === 1);
    await shot('mine-flagged.png');
    const mineId = await b.js(`DeviceFormsComponent.mine.find(f => f.stuck).id`);
    await b.js(`DeviceFormsComponent.view(${mineId})`);
    await b.waitFor(`document.getElementById('dfReassignTo')`, 'reassign card');
    check('the sender can choose another Department Head', true);
    await b.js(`(() => { const s = document.getElementById('dfReassignTo'); s.value = [...s.options].find(o => o.value).value; })()`);
    await b.js(`DeviceFormsComponent.reassign()`);
    await b.waitFor(`document.getElementById('genericModalConfirmBtn')`, 'confirm dialog');
    await b.js(`document.getElementById('genericModalConfirmBtn').click()`);
    await b.waitFor(`!document.querySelector('.df-stuck-note') && document.querySelector('.df-back')`, 'form reloaded');
    await sleep(400);
    check('the flag is gone once a working Department Head has it', await b.js(`!document.querySelector('.df-stuck-note') && /Approver \\(DH\\)/.test(document.body.textContent)`));
    // a pending form that is not stuck still lets the sender change it
    check('a waiting form can still be passed on by the sender', await b.js(`!!document.getElementById('dfReassignTo') || /no other Department Head/.test(document.querySelector('.df-reassign')?.textContent || '')`));

    check('no console errors or exceptions during the run', b.problems.length === 0, b.problems.join(' || '));
  } catch (e) {
    check('the run finished', false, e.stack || String(e));
  } finally {
    b.stop();
  }
  console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL REASSIGN CHECKS PASSED');
  process.exit(failures ? 1 : 0);
})();
