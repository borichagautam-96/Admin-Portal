// The stationery processing dialog offers only the step a requirement is at: approve once, then issue, then close.
//
//     node tests/e2e_stationery_flow.js [screenshot-dir]
//
// Exit code 1 when any check fails.
const fs = require('fs');
const path = require('path');
const { startPortal, sleep } = require('./browser_harness');

let failures = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && (!ok || process.env.VERBOSE) ? '  ' + detail : '')); if (!ok) failures++; };
const shotDir = process.argv[2];

(async () => {
  const b = await startPortal({ appPort: 8196, debugPort: 9396 });
  const shot = async (name) => { if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); await b.shot(path.join(shotDir, name)); } };
  const buttons = () => b.js(`[...document.querySelectorAll('#genericModalFooter button, .modal-footer button, .modal-overlay button')].map(x => x.textContent.trim()).filter(t => /^(Reject|Approve Items|Issue Items|Mark Completed|Close)$/.test(t))`);
  const openModal = async (id) => {
    await b.js(`StationeryComponent.openProcessModal(${id})`);
    await b.waitFor(`document.getElementById('genericModalConfirmBtn') || [...document.querySelectorAll('button')].some(x => x.textContent.trim() === 'Close')`, 'modal');
    await sleep(300);
  };
  const closeModal = async () => { await b.js(`ModalsComponent.closeModal()`); await sleep(300); };

  try {
    // a requirement raised by an employee
    await b.open(b.base + '/');
    await b.login('EMP101');
    const rid = await b.js(`(async () => {
      const items = (await API.getStationeryItems()).items;
      const r = await API.createStationeryRequirement({ project_debit_code: 'FLOW-1', delivery_location: 'Wing', items: [{ stationery_item_id: items[0].id, requested_qty: 4 }] });
      return r.requirement_id; })()`);

    await b.open(b.base + '/');
    await b.login('MGR301');
    await b.waitFor(`window.StationeryComponent`, 'component');

    await openModal(rid);
    let t = await buttons();
    check('a new requirement offers Reject and Approve Items, not Issue', t.includes('Approve Items') && t.includes('Reject') && !t.includes('Issue Items') && !t.includes('Mark Completed'), JSON.stringify(t));
    check('and has no Issued column yet', await b.js(`![...document.querySelectorAll('th')].some(h => /Issued Qty/.test(h.textContent))`));
    await shot('stationery-submitted.png');
    await b.js(`[...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Approve Items').click()`);
    await sleep(900);

    await openModal(rid);
    t = await buttons();
    check('once approved, Approve Items is gone', !t.includes('Approve Items'), JSON.stringify(t));
    check('Issue Items and Reject remain', t.includes('Issue Items') && t.includes('Reject'), JSON.stringify(t));
    check('the approved quantity is shown as plain text, not an input', await b.js(`!document.querySelector('input[id^="proc_appr_"]') && !!document.querySelector('input[id^="proc_issue_"]')`));
    await shot('stationery-approved.png');
    await b.js(`[...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Issue Items').click()`);
    await sleep(900);

    await openModal(rid);
    t = await buttons();
    check('once issued, only Mark Completed and Close are left', t.includes('Mark Completed') && !t.includes('Approve Items') && !t.includes('Issue Items') && !t.includes('Reject'), JSON.stringify(t));
    await shot('stationery-issued.png');
    await b.js(`[...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Mark Completed').click()`);
    await sleep(900);

    await openModal(rid);
    t = await buttons();
    check('a completed requirement can only be closed', JSON.stringify(t) === JSON.stringify(['Close']), JSON.stringify(t));
    await closeModal();

    check('the queue labels each step (Review & Approve / Issue / Close / View)', await b.js(`StationeryComponent.processActions('SUBMITTED').approve && StationeryComponent.processActions('APPROVED').issue && StationeryComponent.processActions('ISSUED').complete && !Object.values(StationeryComponent.processActions('COMPLETED')).some(Boolean)`));
    check('no console errors or exceptions during the run', b.problems.length === 0, b.problems.join(' || '));
  } catch (e) {
    check('the run finished', false, e.stack || String(e));
  } finally {
    b.stop();
  }
  console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL STATIONERY FLOW CHECKS PASSED');
  process.exit(failures ? 1 : 0);
})();
