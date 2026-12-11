// The smart room finder in a real browser: type "12 people, tomorrow 2 pm, projector" in the conference booking, see what was
// understood and the free rooms, and pick one with "Use this room".
//
//     node tests/e2e_roomfinder.js [screenshot-folder]
//
// Relies on the demo data: Godavari (12 seats, 3rd floor) is booked tomorrow 14:00-15:00; Ganga (20) and Yamuna (30) are free.
// Exit code 1 when any check fails.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startPortal, sleep } = require('./browser_harness');

let failures = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && (!ok || process.env.VERBOSE) ? '  ' + detail : '')); if (!ok) failures++; };

(async () => {
  const shots = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'finder-shots-'));
  fs.mkdirSync(shots, { recursive: true });
  const b = await startPortal({ appPort: 8187, debugPort: 9387 });
  const ask = async (sentence) => {
    await b.js(`(() => { const i = document.getElementById('finderInput'); i.value = ${JSON.stringify(sentence)}; document.querySelector('.finder-form').requestSubmit(); })()`);
    await b.waitFor(`document.querySelector('#finderResult .finder-row, #finderResult .finder-empty') && !document.getElementById('finderGo').classList.contains('is-loading')`, 'the answer to: ' + sentence);
    await sleep(350);
  };
  const shot = async (name) => {
    await b.js(`window.scrollTo({ top: document.getElementById('roomFinder').getBoundingClientRect().top + window.scrollY - 90, behavior: 'instant' })`);
    await sleep(500);
    await b.shot(path.join(shots, name));
  };
  const rows = () => b.js(`[...document.querySelectorAll('#finderResult .finder-row')].map(r => ({ name: r.querySelector('.finder-room').textContent, when: r.querySelector('.finder-when strong').textContent, shift: (r.querySelector('.finder-shift') || {}).textContent || '', fit: r.querySelector('.finder-fit').textContent, text: r.innerText.replace(/\\s+/g, ' ') }))`);
  const chips = () => b.js(`[...document.querySelectorAll('#finderResult .finder-chip')].map(c => c.textContent.replace(/\\s+/g, ' ').trim())`);
  const tomorrow = new Date(Date.now() + 86400000);
  const tomorrowIso = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  try {
    await b.open(b.base + '/');
    await b.login('EMP101');
    await b.waitFor(`window.ConferenceComponent && window.RoomFinderComponent`, 'components');
    await b.js(`ConferenceComponent.startBooking({})`);
    await b.waitFor(`document.getElementById('roomFinder') && document.querySelector('#matrixTableWrapper table')`, 'booking step 1 with the finder');

    check('step 1 of the booking has the finder box, a text field and a button', await b.js(`!!document.getElementById('finderInput') && !!document.getElementById('finderGo') && document.querySelectorAll('.finder-example').length === 3`));
    check('nothing is shown before the first search', await b.js(`document.getElementById('finderResult').offsetHeight === 0`));
    await shot('01-finder-empty.png');

    // ---- an empty search asks for words instead of calling the server
    await b.js(`document.querySelector('.finder-form').requestSubmit()`);
    await sleep(300);
    check('searching with nothing typed asks for a description', await b.js(`/Describe what you need/.test(document.getElementById('toastContainer').innerText)`));

    // ---- the example from the brief
    await ask('12 people, tomorrow 2 pm, projector');
    const c1 = await chips();
    check('it shows what it understood: head count, day, time, equipment', c1.some((c) => c.startsWith('12 people')) && c1.some((c) => /14:00 – 15:00/.test(c)) && c1.some((c) => /Projector/.test(c)), JSON.stringify(c1));
    check('the day chip is tomorrow, not from the form', await b.js(`!/from the form/.test([...document.querySelectorAll('#finderResult .finder-chip')][1].textContent)`));
    const r1 = await rows();
    check('Godavari (booked at that time) is left out; Ganga and Yamuna are offered', r1.length === 2 && !r1.some((r) => r.name === 'Godavari') && r1[0].name === 'Ganga' && r1[1].name === 'Yamuna', JSON.stringify(r1));
    check('the tightest fit comes first and each row shows the time asked for', r1[0].when === '14:00 – 15:00' && r1[0].shift === '', JSON.stringify(r1[0]));
    check('the headline counts the free rooms', await b.js(`/2 rooms are free/.test(document.querySelector('.finder-headline').textContent)`));
    await shot('02-finder-exact.png');

    // ---- "Use this room" fills the booking form
    await b.js(`document.querySelector('#finderResult .finder-use').click()`);
    await b.waitFor(`ConferenceComponent.selectionPhase === 2`, 'room chosen');
    await sleep(500);
    const form = await b.js(`({ room: ConferenceComponent.formData.conference_room_name, start: ConferenceComponent.formData.start_time, end: ConferenceComponent.formData.end_time, date: ConferenceComponent.formData.request_date, dateInput: document.getElementById('confDate').value, total: document.getElementById('confTotalAtt').value, summary: document.getElementById('summaryRoomName').textContent + ' ' + document.getElementById('summaryTimeTag').textContent, ranges: document.querySelectorAll('.matrix-slot-pill.range-start, .matrix-slot-pill.range-mid, .matrix-slot-pill.range-end').length, selectedRow: document.querySelectorAll('.room-col-cell.is-selected').length })`);
    check('the booking now has that room, day and time', form.room === 'Ganga' && form.start === '14:00' && form.end === '15:00' && form.date === tomorrowIso && form.dateInput === tomorrowIso, JSON.stringify(form));
    check('"Your booking" and the timetable show the same choice', /Ganga/.test(form.summary) && /14:00/.test(form.summary) && form.ranges >= 2 && form.selectedRow === 1, JSON.stringify(form));
    check('the head count typed in the sentence fills the empty form', form.total === '12', JSON.stringify(form));
    await shot('03-finder-used.png');

    // ---- Clear forgets the choice; the finder keeps its answer
    await b.js(`document.querySelector('#confSelectionStatusCard [data-onclick*="resetSelection"]').click()`);
    await sleep(300);
    check('Clear empties the booking but leaves the finder\'s answer to pick again', await b.js(`document.getElementById('summaryRoomName').textContent === 'No room chosen' && document.querySelectorAll('#finderResult .finder-row').length === 2`));

    check('with no room chosen there is no occupancy advice about a room nobody picked', await b.js(`document.getElementById('confOccupancyBannerContainer').innerText.trim() === ''`));

    // ---- nothing free at that time: the nearest slots, with how far off they are
    await ask('third floor tomorrow 2 pm');
    const r2 = await rows();
    check('when the only matching room is busy it offers the nearest times, and says how far off', r2.length >= 1 && r2.every((r) => r.name === 'Godavari' && /earlier|later/.test(r.shift)), JSON.stringify(r2));
    check('the headline explains it', await b.js(`/No room is free at 14:00/.test(document.querySelector('.finder-headline').textContent)`));
    await shot('04-finder-nearest.png');
    await b.js(`document.querySelector('#finderResult .finder-use').click()`);
    await b.waitFor(`ConferenceComponent.selectionPhase === 2`, 'nearest slot chosen');
    check('choosing a nearby slot books exactly that time, not the one asked for', await b.js(`ConferenceComponent.formData.conference_room_name === 'Godavari' && ConferenceComponent.formData.start_time !== '14:00' && ConferenceComponent.isRoomFreeForSelection(ConferenceComponent.formData.conference_room_id)`));

    // ---- too big, equipment nobody has
    await ask('80 people tomorrow 2 pm');
    check('too many people: says so, with the largest room', await b.js(`/largest seats 30/.test(document.querySelector('#finderResult .finder-empty').textContent)`));
    await ask('10 people tomorrow 11 am podium whiteboard');
    check('equipment no single room has: warns, and each room lists what it lacks', await b.js(`!!document.querySelector('#finderResult .finder-warn') && document.querySelectorAll('#finderResult .finder-row .finder-missing').length >= 2`));
    await shot('05-finder-relaxed.png');

    // ---- an example chip runs the search; the sentence survives a redraw of the step; a new booking starts clean
    await b.js(`document.querySelector('.finder-example').click()`);
    await b.waitFor(`document.querySelector('#finderResult .finder-row')`, 'example answered');
    check('an example chip fills the field and searches', await b.js(`document.getElementById('finderInput').value === '10 people tomorrow 10 am'`));
    await b.js(`ConferenceComponent.render()`);
    await sleep(500);
    check('the sentence and its answer survive when the step is redrawn', await b.js(`document.getElementById('finderInput').value === '10 people tomorrow 10 am' && document.querySelectorAll('#finderResult .finder-row').length > 0`));
    await b.js(`ConferenceComponent.startBooking({})`);
    await sleep(600);
    check('a new booking starts with an empty finder', await b.js(`document.getElementById('finderInput').value === '' && document.getElementById('finderResult').offsetHeight === 0`));

    // ---- looks: crisp, fits, readable at phone width
    await ask('12 people tomorrow 3 pm');
    const look = await b.js(`(() => {
      const card = document.getElementById('roomFinder').getBoundingClientRect();
      const btn = document.querySelector('.finder-use'); const cs = getComputedStyle(btn);
      const go = getComputedStyle(document.getElementById('finderGo'));
      const small = [...document.querySelectorAll('#roomFinder *')].filter(e => e.children.length === 0 && e.textContent.trim() && parseFloat(getComputedStyle(e).fontSize) < 12).length;
      return { cardRight: card.right, vw: document.documentElement.clientWidth, btnT: cs.transform, goT: go.transform, btnH: btn.getBoundingClientRect().height, small };
    })()`);
    check('buttons sit flat at rest (no blur) and have whole-pixel heights', look.btnT === 'none' && look.goT === 'none' && Number.isInteger(look.btnH), JSON.stringify(look));
    check('no text in the finder is smaller than 12px', look.small === 0, JSON.stringify(look));
    await b.cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    const phone = await b.js(`({ overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, cardRight: document.getElementById('roomFinder').getBoundingClientRect().right, vw: document.documentElement.clientWidth, rowRight: Math.max(...[...document.querySelectorAll('.finder-row')].map(r => r.getBoundingClientRect().right)) })`);
    check('at phone width the finder stays inside the screen', !phone.overflow && phone.cardRight <= phone.vw && phone.rowRight <= phone.vw, JSON.stringify(phone));
    await b.js(`document.getElementById('roomFinder').scrollIntoView({ block: 'start' })`);
    await sleep(400);
    await shot('06-finder-phone.png');
    await b.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

    check('no console errors or exceptions during the run', b.problems.length === 0, b.problems.join(' || '));
  } catch (e) {
    check('the run finished', false, e.stack || String(e));
  } finally {
    b.stop();
  }
  console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL ROOM FINDER CHECKS PASSED');
  console.log('screenshots: ' + shots);
  process.exit(failures ? 1 : 0);
})();
