// The booking changes asked for by the business, in a real browser:
//   - the room-size pop-up comes once for a room and head-count, not on every edit / step
//   - "Other than Customers" next to Visitors, counted in the total
//   - beverage servings (tabs with a time each), Almond & Cashew bowls fixed by the room
//   - stationery: no "Required By" box, a Download button in Manage & Issue
//   - feedback inside a request, in My Requests
//
//     node tests/e2e_booking_changes.js [screenshot-dir]
//
// Exit code 1 when any check fails.
const fs = require('fs');
const path = require('path');
const { startPortal, sleep } = require('./browser_harness');

let failures = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && (!ok || process.env.VERBOSE) ? '  ' + detail : '')); if (!ok) failures++; };
const shotDir = process.argv[2];

(async () => {
  const b = await startPortal({ appPort: 8197, debugPort: 9397 });
  const shot = async (name) => { if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); await b.shot(path.join(shotDir, name)); } };
  const modalOpen = () => b.js(`!!document.querySelector('.modal-overlay.active, .modal-overlay.open, #genericModalOverlay.active')`);
  const closeModals = async () => { await b.js(`window.ModalsComponent && ModalsComponent.closeModal()`); await sleep(350); };

  // fill step 1 of the conference form with a room, a time and head-count the way a person would
  const startForm = async (roomName, internal, customer) => {
    await b.js(`(() => { const C = ConferenceComponent; C.resetForm(); C.currentStep = 1; })()`);
    await b.js(`State.setView('conference')`);
    await b.waitFor(`document.getElementById('confInternalAtt')`, 'step 1');
    await sleep(500);
    await b.js(`(() => {
      const C = ConferenceComponent, room = State.conferenceRooms.find(r => r.room_name === ${JSON.stringify(roomName)});
      const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); };
      set('confTitle', 'Pop-up check'); set('confProjectCode', 'PRJ-POP');
      set('confInternalAtt', ${internal}); set('confCustomerAtt', ${customer || 0});
      C.formData.start_time = '10:00'; C.formData.end_time = '11:00';
      C.formData.conference_room_id = room.id; C.formData.conference_room_name = room.room_name;
      C.selectionPhase = 2;
    })()`);
  };

  try {
    await b.open(b.base + '/');
    await b.login('EMP101');
    await b.waitFor(`window.ConferenceComponent && State.conferenceRooms && State.conferenceRooms.length`, 'components');

    // ---------------------------------------------------------------- the room-size pop-up
    await startForm('Yamuna', 4, 0);                       // 4 people in the 30-seat room: a smaller free room exists
    await b.js(`(() => { const e = document.getElementById('confInternalAtt'); e.dispatchEvent(new Event('change', { bubbles: true })); e.dispatchEvent(new Event('blur', { bubbles: true })); })()`);
    await sleep(500);
    check('editing the head-count (change + blur) does not open the room pop-up', !(await modalOpen()));
    await b.js(`ConferenceComponent.selectRoom(State.conferenceRooms.find(r => r.room_name === 'Yamuna').id, 'Yamuna')`);
    await sleep(500);
    check('choosing a room does not open it either (the banner under the fields carries the advice)', !(await modalOpen()));
    check('that banner offers the suggestion', await b.js(`!!document.querySelector('#confOccupancyBannerContainer [data-onclick*="showOccupancySuggestionModal"]')`));

    let moved = await b.js(`ConferenceComponent.validateCurrentStep()`);
    await sleep(500);
    check('"Next" asks once whether to keep the room (and does not move on yet)', moved === false && await modalOpen());
    await shot('room-popup.png');
    await b.js(`[...document.querySelectorAll('button')].find(x => /^Keep Yamuna/.test(x.textContent.trim())).click()`);
    await sleep(600);
    check('"Keep Yamuna" carries on to step 2', await b.js(`ConferenceComponent.currentStep === 2`));

    await b.js(`(() => { ConferenceComponent.currentStep = 1; ConferenceComponent.render(); })()`);
    await b.waitFor(`document.getElementById('confInternalAtt')`, 'step 1 again');
    await sleep(500);
    moved = await b.js(`ConferenceComponent.validateCurrentStep()`);
    await sleep(400);
    check('going back and pressing Next again does NOT ask again (the choice was remembered)', moved === true && !(await modalOpen()));

    await b.js(`(() => { ConferenceComponent.currentStep = 1; ConferenceComponent.render(); })()`);
    await b.waitFor(`document.getElementById('confInternalAtt')`, 'step 1 third time');
    await sleep(500);
    await b.js(`(() => { const e = document.getElementById('confInternalAtt'); e.value = 5; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    moved = await b.js(`ConferenceComponent.validateCurrentStep()`);
    await sleep(500);
    check('a different head-count is a new question: it asks once more', moved === false && await modalOpen());
    await closeModals();

    // ---------------------------------------------------------------- Other than Customers
    await startForm('Ganga', 4, 1);
    check('"Other than Customers" sits right after Visitors / External Guests', await b.js(`(() => { const ids = [...document.querySelectorAll('.form-grid input[type=number]')].map(i => i.id); const v = ids.indexOf('confVisitorAtt'); return v >= 0 && ids[v + 1] === 'confOtherAtt'; })()`));
    await b.js(`(() => { const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; set('confVisitorAtt', 2); set('confOtherAtt', 3); })()`);
    check('the total counts them (4 + 1 + 2 + 3 = 10)', (await b.js(`document.getElementById('confTotalAtt').value`)) === '10');
    await shot('other-than-customers.png');

    // ---------------------------------------------------------------- step 2: servings and cashew bowls
    await b.js(`(() => { const C = ConferenceComponent; C.saveStepInputs(); C.formData.internal_attendees = 5; C.formData.customer_attendees = 1; C.formData.visitor_attendees = 0; C.formData.other_attendees = 0; C.formData.total_attendees = 6; C.formData.conference_room_name = 'Godavari'; C.formData.conference_room_id = State.conferenceRooms.find(r => r.room_name === 'Godavari').id; C.currentStep = 2; C.activeServing = 0; C.render(); })()`);
    await b.waitFor(`document.getElementById('confServingTabs')`, 'serving tabs');
    await sleep(400);
    check('the beverages have a Serving 1 tab showing its time', await b.js(`(() => { const t = [...document.querySelectorAll('#confServingTabs .um-tab')].map(x => x.textContent.trim()); return t.length === 1 && /^Serving 1 · 10:00$/.test(t[0]); })()`));
    check('and an "+ Additional serving" button', await b.js(`[...document.querySelectorAll('button')].some(x => /Additional serving/.test(x.textContent))`));

    const bump = async (key, n) => { for (let i = 0; i < n; i++) await b.js(`ConferenceComponent.changeStep2Qty(${JSON.stringify(key)}, 1)`); };
    await bump('TEA_COFFEE', 4);
    await b.js(`ConferenceComponent.addServing()`);
    await sleep(500);
    check('an additional serving adds a tab with its own time (two hours on, kept inside the meeting)', await b.js(`(() => { const t = [...document.querySelectorAll('#confServingTabs .um-tab')].map(x => x.textContent.trim()); return t.length === 2 && /^Serving 2 · 11:00$/.test(t[1]); })()`), await b.js(`JSON.stringify([...document.querySelectorAll('#confServingTabs .um-tab')].map(x => x.textContent.trim()))`));
    check('serving 2 starts empty: its own quota', (await b.js(`document.getElementById('confBevSum').textContent`)) === '0');
    await b.js(`(() => { const t = document.getElementById('confServeTime'); t.value = '10:30'; t.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await bump('TEA_COFFEE', 6);
    check('serving 2 may use all 6 as well (the limit is per serving)', (await b.js(`(document.getElementById('confQuotaBadge').textContent.match(/Sum:[ ]*([0-9]+)/) || [])[1]`)) === '6');
    await b.js(`ConferenceComponent.changeStep2Qty('MILK_COFFEE', 1)`);
    check('but not 7 in one serving', (await b.js(`ConferenceComponent.getConferenceBeverageSum(1)`)) === 6);
    await shot('serving-tabs.png');

    // Almond & Cashew: fixed by the room
    check('Almond & Cashew in Godavari is added as a whole: "Add 4 bowls"', await b.js(`[...document.querySelectorAll('button')].some(x => x.textContent.trim() === 'Add 4 bowls')`));
    await b.js(`[...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Add 4 bowls').click()`);
    await sleep(400);
    check('and it adds exactly 4 bowls', (await b.js(`ConferenceComponent.formData.pantry_services.DRY_FRUITS`)) === 4);
    await b.js(`(() => { const C = ConferenceComponent; C.formData.conference_room_name = 'Yamuna'; C.formData.conference_room_id = State.conferenceRooms.find(r => r.room_name === 'Yamuna').id; C.render(); })()`);
    await sleep(400);
    check('move to Yamuna and it becomes 12 bowls', (await b.js(`ConferenceComponent.formData.pantry_services.DRY_FRUITS`)) === 12);
    await shot('cashew-by-room.png');
    await b.js(`(() => { const C = ConferenceComponent; C.formData.customer_attendees = 0; C.render(); })()`);
    await sleep(300);
    check('with no customer guests the cashew goes again', (await b.js(`ConferenceComponent.formData.pantry_services.DRY_FRUITS`)) === 0);
    await b.js(`(() => { const C = ConferenceComponent; C.formData.customer_attendees = 1; C.formData.conference_room_name = 'Godavari'; C.formData.conference_room_id = State.conferenceRooms.find(r => r.room_name === 'Godavari').id; C.render(); })()`);
    await sleep(300);

    // what is sent: beverages carry their serving and time, cashew the room's bowls
    await b.js(`(() => { window.__sent = null; API.checkConflicts = async () => ({ has_conflicts: false, has_warnings: false, conflicts: [], warnings: [] }); API.createRequest = async (p) => { window.__sent = p; return { request_number: 'CR-TEST' }; };
      const C = ConferenceComponent; C.formData.meeting_title = 'Payload'; C.formData.project_code = 'P'; C.formData.request_date = '2031-03-03'; C.formData.pantry_services.DRY_FRUITS = 4; C.currentStep = 5; })()`);
    await b.js(`ConferenceComponent.submitBooking(false)`);
    await sleep(700);
    const sent = await b.js(`JSON.stringify(window.__sent && window.__sent.services)`);
    const services = JSON.parse(sent || 'null') || [];
    check('serving 1 beverages are sent with serving 1 and a time', services.some(s => s.service_type === 'TEA_COFFEE' && s.serving_no === 1 && s.serve_time === '10:00' && s.quantity === 4), sent);
    check('serving 2 beverages are sent with serving 2 and its time', services.some(s => s.service_type === 'TEA_COFFEE' && s.serving_no === 2 && s.serve_time === '10:30' && s.quantity === 6), sent);
    check('the cashew goes as the room\'s bowls', services.some(s => /DRY/.test(s.service_type) && s.quantity === 4), sent);
    check('and the booking carries the guests who are not customers', await b.js(`window.__sent && window.__sent.other_attendees === 0`));

    // ---------------------------------------------------------------- stationery
    await b.js(`State.setView('stationery')`);
    await b.waitFor(`document.getElementById('stnProjectCode')`, 'stationery form');
    await sleep(500);
    check('the "Required By Date" box is gone from the stationery form', await b.js(`!document.getElementById('stnRequiredByDate') && !/Required By Date/.test(document.getElementById('stationeryView').textContent)`));
    check('it says when the stationery is expected (request date + 10 days)', await b.js(`/\\d/.test(document.getElementById('stnExpectedBy').textContent) && /within 10 days/.test(document.getElementById('stationeryView').textContent)`));
    await shot('stationery-form.png');

    // ---------------------------------------------------------------- feedback inside My Requests
    const waiting = await b.js(`fetch('/api/requests').then(r => r.json()).then(d => d.requests.find(r => r.request_number === 'CR-2026-0902').id)`);
    await b.js(`State.setView('my-requests')`);
    await sleep(600);
    await b.js(`RequestsComponent.openRequestDrawer(${waiting})`);
    await b.waitFor(`document.getElementById('reqFeedbackForm')`, 'feedback card');
    check('the owner sees "Give feedback on this request" in the request', await b.js(`/Give feedback on this request/.test(document.getElementById('reqFeedbackForm').textContent)`));
    await b.js(`document.getElementById('reqFbSend').click()`);
    await sleep(300);
    check('sending without a rating is refused', await b.js(`!!document.getElementById('reqFeedbackForm')`));
    await b.js(`document.querySelector('#reqFeedbackForm .req-fb-star[data-star="4"]').click()`);
    check('tapping the 4th star lights four and says "Very good"', await b.js(`document.querySelectorAll('#reqFeedbackForm .req-fb-star.is-on').length === 4 && document.getElementById('reqFbWord').textContent === 'Very good'`));
    await b.js(`document.getElementById('reqFbMessage').value = 'The room was ready and the tea arrived on time.'`);
    await shot('request-feedback-form.png');
    await b.js(`document.getElementById('reqFbSend').click()`);
    await b.waitFor(`document.querySelector('.req-fb-given')`, 'feedback shown back', 6000);
    check('afterwards the request shows the feedback that was sent, with its reference', await b.js(`/The room was ready/.test(document.querySelector('.req-feedback').textContent) && /FB-/.test(document.querySelector('.req-feedback').textContent) && document.querySelector('.req-fb-given').textContent.trim().length === 5`));
    await shot('request-feedback-sent.png');

    check('no console errors or exceptions during the run', b.problems.length === 0, b.problems.join(' || '));

    // ---------------------------------------------------------------- an administrator: download button, room bowls, shop round settings
    await b.open(b.base + '/');
    await b.login('MGR301');
    await b.js(`State.setView('stationery')`);
    await b.waitFor(`window.StationeryComponent && document.getElementById('stationeryView')`, 'stationery');
    await b.js(`StationeryComponent.setTab('manage')`);
    await b.waitFor(`document.getElementById('stnExportBtn')`, 'download button');
    check('Manage & Issue Requirements has the download button', await b.js(`/Download Requirements/.test(document.getElementById('stnExportBtn').textContent)`));
    await shot('stationery-download.png');
    const status = await b.js(`fetch('/api/stationery/export').then(r => r.status + ' ' + r.headers.get('content-type'))`);
    check('which serves an Excel file', /^200 .*spreadsheetml/.test(status), status);

    await b.js(`State.setView('masterdata')`);
    await b.waitFor(`document.querySelector('#masterDataView table.data-table, .data-table')`, 'rooms table');
    await sleep(600);
    const bowls = await b.js(`[...document.querySelectorAll('.data-table tbody tr')].map(tr => tr.textContent.replace(/\\s+/g, ' ').trim()).filter(t => /(Godavari|Yamuna|Ganga).*bowls/.test(t)).map(t => (t.match(/(\\d+) bowls/) || [])[1]).join(',')`);
    check('Master Data > rooms shows the bowls of each room (Ganga 10, Godavari 4, Yamuna 12)', bowls === '10,4,12', bowls);
    await b.js(`MasterDataComponent.setTab('it_email')`);
    await b.waitFor(`document.getElementById('shop_round_to')`, 'shop round settings');
    check('the e-mail settings have Shop Round To / Cc fields', await b.js(`!!document.getElementById('shop_round_cc') && !!document.getElementById('shop_round_notify')`));
    await shot('shop-round-settings.png');

    check('no console errors or exceptions as the administrator', b.problems.length === 0, b.problems.join(' || '));
  } catch (e) {
    check('the run finished', false, e.stack || String(e));
  } finally {
    b.stop();
  }
  console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL BOOKING-CHANGE CHECKS PASSED');
  process.exit(failures ? 1 : 0);
})();
