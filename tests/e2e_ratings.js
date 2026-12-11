// Service ratings in a real browser: the requester taps stars on the dashboard, the admin sees the satisfaction panel.
//
//     node tests/e2e_ratings.js [screenshot-folder]
//
// Exit code 1 when any check fails.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startPortal, sleep } = require('./browser_harness');

let failures = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && (!ok || process.env.VERBOSE) ? '  ' + detail : '')); if (!ok) failures++; };

(async () => {
  const shots = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'ratings-shots-'));
  fs.mkdirSync(shots, { recursive: true });
  // two more finished services for EMP101: a pantry service and a second room meeting
  const seedExtra = [
    "def pantry(no, title, day):",
    "    c.execute(\"INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title, request_date, start_time, end_time, location, status) VALUES (?, 'PANTRY', ?, 1, ?, ?, '15:00', '16:00', 'Talegaon', 'COMPLETED')\", (no, emp, title, d(day)))",
    "pantry('PN-2026-0901', 'Client tea service', -2)",
    "add('CR-2026-0906', 'Quarterly town hall', 'COMPLETED', d(-3), '09:00', '10:00', 2, d(-6) + ' 09:00:00')",
    "c.commit()",
  ].join('\n');
  const b = await startPortal({ appPort: 8177, debugPort: 9377, seedExtra });
  const click = async (selector) => {
    const box = await b.js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!box) throw new Error('nothing to click: ' + selector);
    await sleep(600);                                  // let any smooth scrolling settle
    const again = await b.js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await b.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: again.x, y: again.y });
    await b.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: again.x, y: again.y, button: 'left', clickCount: 1 });
    await b.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: again.x, y: again.y, button: 'left', clickCount: 1 });
  };
  const hover = async (selector) => {
    const box = await b.js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await b.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
    await sleep(250);
  };
  const api = (method, url, body) => b.js(`fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': API.csrfToken || '' }, body: ${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'} }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) }))`);

  try {
    await b.open(b.base + '/');
    await b.login('EMP101');
    await b.waitFor(`document.querySelector('#ratingsPrompt .rate-card')`, 'rating card on the dashboard', 12000);

    // ---- the requester is asked about a finished service
    const card = await b.js(`(() => { const c = document.querySelector('#ratingsPrompt .rate-card'); return c ? { items: c.querySelectorAll('.rate-item').length, text: c.innerText, stars: c.querySelectorAll('.rate-item .rate-star').length } : null; })()`);
    check('the dashboard asks "How was it?" about a finished service', !!card && card.items >= 1 && /How was it\?/.test(card.text), JSON.stringify(card));
    check('each service has five tappable stars', card && card.stars === card.items * 5, JSON.stringify(card));
    check('the finished services are named, rooms and pantry', /Board review/.test(card ? card.text : '') && /Client tea service/.test(card ? card.text : '') && card.items >= 3, card && card.text.slice(0, 300));    // 3 or more: the demo meeting booked for this morning is also over by the afternoon
    await b.shot(path.join(shots, 'rate-1-prompt.png'));

    // ---- hovering a star lights it and every star below it, not the ones above
    const firstItem = '#ratingsPrompt .rate-item:first-child';
    await hover(`${firstItem} .rate-star[aria-label="4 out of 5"]`);
    const lit = await b.js(`(() => [1,2,3,4,5].map(n => getComputedStyle(document.querySelector(${JSON.stringify(firstItem)} + ' .rate-star[aria-label="' + n + ' out of 5"]')).color))()`);
    const amber = (c) => /rgb\(245, 158, 11\)/.test(c);
    check('hovering the 4th star lights stars 1 to 4 and leaves 5 grey', lit.slice(0, 4).every(amber) && !amber(lit[4]), JSON.stringify(lit));
    await b.shot(path.join(shots, 'rate-2-hover.png'));

    // ---- one tap sends the rating
    const rid = await b.js(`document.querySelector(${JSON.stringify(firstItem)}).getAttribute('data-rate-id')`);
    await click(`${firstItem} .rate-star[aria-label="5 out of 5"]`);
    await b.waitFor(`document.querySelector('#ratingsPrompt .rate-item.is-rated')`, 'thank-you state');
    const thanks = await b.js(`document.querySelector('#ratingsPrompt .rate-item.is-rated').innerText`);
    check('one tap saves the rating and says thanks', /Thanks for rating/.test(thanks) && /5 out of 5/.test(thanks), thanks);
    const stored = await api('GET', '/api/ratings/pending');
    check('and the service is no longer waiting for a rating', stored.s === 200 && !stored.j.pending.some((p) => String(p.request_id) === String(rid)), JSON.stringify(stored.j.pending.map((p) => p.request_id)));
    await b.shot(path.join(shots, 'rate-3-thanks.png'));

    // ---- a comment can follow (Enter sends it)
    check('a comment box appears after the tap', (await b.js(`!!document.querySelector('#ratingsPrompt .rate-comment-input')`)) === true);
    await b.js(`(() => { const i = document.querySelector('#ratingsPrompt .rate-comment-input'); i.focus(); i.value = 'Great room, projector worked'; })()`);
    await b.press('Enter', 'Enter', 13);
    await b.waitFor(`/Comment sent/.test(document.querySelector('#ratingsPrompt').innerText)`, 'comment sent');
    check('pressing Enter sends the comment', /Comment sent/.test(await b.js(`document.querySelector('#ratingsPrompt').innerText`)));

    // ---- "Not now" hides a service for good; Done clears the thank-you row
    const remaining = await b.js(`document.querySelectorAll('#ratingsPrompt .rate-item:not(.is-rated)').length`);
    if (remaining) {
      const skipId = await b.js(`document.querySelector('#ratingsPrompt .rate-item:not(.is-rated)').getAttribute('data-rate-id')`);
      await click('#ratingsPrompt .rate-item:not(.is-rated) .rate-skip');
      await sleep(600);
      const after = await api('GET', '/api/ratings/pending');
      check('"Not now" hides a service and it is not asked about again', !(after.j.pending || []).some((p) => String(p.request_id) === String(skipId)), JSON.stringify(after.j));
    }
    await click('#ratingsPrompt .rate-item.is-rated .rate-skip');
    await sleep(300);
    check('"Done" removes the thank-you row', (await b.js(`document.querySelectorAll('#ratingsPrompt .rate-item.is-rated').length`)) === 0);

    // a low rating with a comment, for the admin's "needs attention" list
    const more = await api('GET', '/api/ratings/pending');
    if (more.j.pending && more.j.pending.length) {
      await api('POST', '/api/ratings', { request_id: more.j.pending[0].request_id, rating: 1, comment: 'Room was not cleaned' });
    }

    // ---- the admin sees the score
    await b.login('MGR301');
    await b.waitFor(`document.querySelector('#satisfactionPanel .sat-panel')`, 'satisfaction panel', 12000);
    const panel = await b.js(`(() => { const p = document.querySelector('#satisfactionPanel .sat-panel'); return p ? p.innerText : null; })()`);
    check('the admin dashboard shows "Customer satisfaction"', !!panel && /Customer satisfaction/.test(panel), panel);
    check('with the average out of 5, the share satisfied and the number of ratings', /\/5/.test(panel || '') && /satisfied/.test(panel || '') && /rating/.test(panel || ''), panel);
    check('split by service', /Conference room/.test(panel || '') && /Pantry service/.test(panel || ''), panel);
    check('and the low rating is listed with its comment', /needs attention/i.test(panel || '') && /Room was not cleaned/.test(panel || ''), panel);
    await b.shot(path.join(shots, 'rate-4-admin.png'));
    // an attention row opens the request
    await click('#satisfactionPanel .sat-att-item');
    check('a low rating opens its request', await b.waitFor(`!!document.querySelector('#requestDrawerPanel.open')`, 'request drawer', 6000));

    // ---- dark theme still reads well
    await b.js(`document.documentElement.setAttribute('data-theme', 'dark')`);
    await sleep(500);
    await b.js(`document.querySelector('.drawer-panel.open .drawer-close, .drawer-panel.open [data-onclick*="closeDrawer"]')?.click()`);
    await sleep(500);
    await b.js(`document.getElementById('satisfactionPanel').scrollIntoView({ block: 'center' })`);
    await sleep(500);
    await b.shot(path.join(shots, 'rate-5-admin-dark.png'));

    check('no console errors or exceptions in the whole run', b.problems.length === 0, b.problems.slice(0, 4).join(' | '));
  } catch (e) {
    check('run completed without a crash', false, String((e && e.stack) || e));
  } finally {
    b.stop();
    console.log('screenshots: ' + shots);
    console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL RATINGS CHECKS PASSED');
    setTimeout(() => process.exit(failures ? 1 : 0), 300);
  }
})();
