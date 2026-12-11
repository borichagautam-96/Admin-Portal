// The Cancel / Save Draft / Submit bar (device forms) and the "Your booking" bar (conference) are part of the page: they do not
// float over the bottom of the screen and cover the fields scrolling underneath.
//
//     node tests/e2e_actionbars.js
//
// Exit code 1 when any check fails.
const { startPortal, sleep } = require('./browser_harness');

let failures = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && (!ok || process.env.VERBOSE) ? '  ' + detail : '')); if (!ok) failures++; };

(async () => {
  const b = await startPortal({ appPort: 8189, debugPort: 9389, height: 650 });      // a short window: a floating bar would sit over the form
  // how much of `bar` overlaps any of the other blocks in `selector`, at the current scroll position
  const overlap = (barSel, blocksSel) => b.js(`(() => {
    const bar = document.querySelector(${JSON.stringify(barSel)}).getBoundingClientRect();
    return [...document.querySelectorAll(${JSON.stringify(blocksSel)})].filter(e => !e.contains(document.querySelector(${JSON.stringify(barSel)})) && !document.querySelector(${JSON.stringify(barSel)}).contains(e)).map(e => e.getBoundingClientRect())
      .filter(r => r.height > 0 && r.top < bar.bottom - 1 && r.bottom > bar.top + 1 && r.left < bar.right - 1 && r.right > bar.left + 1).length;
  })()`);
  const scrollTo = async (y) => { await b.js(`window.scrollTo({ top: ${y}, behavior: 'instant' }); document.querySelectorAll('.main-content, .content-area, main').forEach(e => { e.scrollTop = ${y}; })`); await sleep(250); };

  try {
    await b.open(b.base + '/');
    await b.login('EMP101');
    await b.waitFor(`window.DeviceFormsComponent && window.ConferenceComponent`, 'components');

    // ---- device forms: every form type has the bar
    await b.js(`State.setView('deviceForms')`);
    await b.waitFor(`DeviceFormsComponent.meta`, 'device forms meta', 8000);
    const types = await b.js(`DeviceFormsComponent.meta.form_types.map(t => t.key)`);
    check('there are device forms to check', types.length >= 2, JSON.stringify(types));
    for (const key of types) {
      await b.js(`DeviceFormsComponent.mode = 'list'; DeviceFormsComponent.go('new'); DeviceFormsComponent.start(${JSON.stringify(key)})`);
      await b.waitFor(`document.querySelector('.dfe-bar')`, 'the form for ' + key, 6000);
      await sleep(500);
      const pos = await b.js(`getComputedStyle(document.querySelector('.dfe-bar')).position`);
      check(`${key}: the Cancel / Save Draft / Submit bar is not pinned to the screen`, pos !== 'sticky' && pos !== 'fixed', pos);
      let covered = 0, scrolled = 0;
      const total = await b.js(`Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll('.main-content, .content-area, main')].map(e => e.scrollHeight))`);
      for (let y = 0; y <= total; y += 300) {
        await scrollTo(y);
        covered += await overlap('.dfe-bar', '.dfe-card, .dfe-head, .dfe-side');
        scrolled++;
      }
      check(`${key}: scrolling the whole form, the bar never sits over a section`, covered === 0 && scrolled > 2, `covered=${covered} steps=${scrolled}`);

      // approver cards: flat at rest, up by exactly 3px under the mouse (a whole pixel keeps the text sharp), and the chosen one is marked
      const cards = await b.js(`document.querySelectorAll('.dfe-appr').length`);
      check(`${key}: the approver list has Department Heads to choose from`, cards >= 2, 'cards=' + cards);
      if (cards >= 2 && key === types[0]) {
        await b.js(`document.querySelector('.dfe-appr-grid').scrollIntoView({ block: 'center' })`);
        await sleep(400);
        const rest = await b.js(`(() => { const e = document.querySelector('.dfe-appr'); const r = e.getBoundingClientRect(); return { top: r.top, x: r.left + r.width / 2, y: r.top + r.height / 2, transform: getComputedStyle(e).transform, role: !!e.querySelector('.dfe-role') }; })()`);
        check(`${key}: approver cards show each person's role`, rest.role === true);
        check(`${key}: only Department Heads are offered (no admins)`, await b.js(`[...document.querySelectorAll('.dfe-appr .dfe-role')].every(e => e.textContent.trim() === 'Department Head')`));
        check(`${key}: an approver card is flat when the mouse is elsewhere`, rest.transform === 'none', rest.transform);
        await b.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rest.x, y: rest.y });
        await sleep(450);
        const hover = await b.js(`(() => { const e = document.querySelector('.dfe-appr'); return { top: e.getBoundingClientRect().top, transform: getComputedStyle(e).transform, shadow: getComputedStyle(e).boxShadow }; })()`);
        check(`${key}: the card under the mouse pops up by exactly 3px`, hover.transform === 'matrix(1, 0, 0, 1, 0, -3)' && Math.abs((rest.top - hover.top) - 3) < 0.01, JSON.stringify(hover));
        await b.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
        await sleep(450);
        check(`${key}: and settles back flat (no leftover blur) when the mouse leaves`, (await b.js(`getComputedStyle(document.querySelector('.dfe-appr')).transform`)) === 'none');
        await b.js(`document.querySelectorAll('.dfe-appr')[1].click()`);
        await b.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
        await sleep(450);
        const marked = await b.js(`(() => { const on = document.querySelector('.dfe-appr.is-on'), off = document.querySelector('.dfe-appr:not(.is-on)'); return { on: getComputedStyle(on).borderTopColor, off: getComputedStyle(off).borderTopColor, onBg: getComputedStyle(on).backgroundColor, offBg: getComputedStyle(off).backgroundColor }; })()`);
        check(`${key}: the chosen approver is clearly marked (own border and tint)`, marked.on !== marked.off && marked.onBg !== marked.offBg, JSON.stringify(marked));
      }
      const place = await b.js(`(() => { const bar = document.querySelector('.dfe-bar').getBoundingClientRect(); const cards = [...document.querySelectorAll('.dfe-card')].map(e => e.getBoundingClientRect()); return { barAfterLastCard: cards.every(c => c.bottom <= bar.top + 1 || c.left >= bar.right - 1 || c.right <= bar.left + 1) }; })()`);
      check(`${key}: the bar sits at the end of the form, after the last section`, place.barAfterLastCard, JSON.stringify(place));
      await scrollTo(0);
    }

    // ---- conference: "Your booking"
    await b.js(`ConferenceComponent.startBooking({})`);
    await b.waitFor(`document.getElementById('confSelectionStatusCard') && document.querySelector('#matrixTableWrapper table')`, 'booking step 1');
    const cpos = await b.js(`getComputedStyle(document.getElementById('confSelectionStatusCard')).position`);
    check('conference: the "Your booking" bar is not pinned to the screen', cpos !== 'sticky' && cpos !== 'fixed', cpos);
    let seen = 0;
    const ctotal = await b.js(`Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll('.main-content, .content-area, main')].map(e => e.scrollHeight))`);
    for (let y = 0; y <= ctotal; y += 300) {
      await scrollTo(y);
      seen += await overlap('#confSelectionStatusCard', '#confHelperNotice, .room-selection-grid, .multi-room-matrix-container, .form-grid, #roomFinder');
    }
    check('conference: scrolling the step, "Your booking" never sits over the timetable or the room cards', seen === 0, 'overlaps=' + seen);

    check('no console errors or exceptions during the run', b.problems.length === 0, b.problems.join(' || '));
  } catch (e) {
    check('the run finished', false, e.stack || String(e));
  } finally {
    b.stop();
  }
  console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL ACTION BAR CHECKS PASSED');
  process.exit(failures ? 1 : 0);
})();
