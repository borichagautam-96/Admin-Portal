// The home screen in a real browser: greeting and date, a badge on each tile that needs attention, the "your day" strip,
// the slim rating bar, and the admin's "Pending approvals" button.
//
//     node tests/e2e_hub.js [screenshot-folder]
//
// Exit code 1 when any check fails.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startPortal, sleep } = require('./browser_harness');

let failures = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && (!ok || process.env.VERBOSE) ? '  ' + detail : '')); if (!ok) failures++; };

(async () => {
  const shots = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'hub-shots-'));
  fs.mkdirSync(shots, { recursive: true });
  // EMP101: a pantry service that is over (to rate), a rejected pantry request, and a meeting later today
  const seedExtra = [
    "def pantry(no, title, day, status):",
    "    c.execute(\"INSERT INTO requests (request_number, request_type, created_by_id, department_id, meeting_title, request_date, start_time, end_time, location, status) VALUES (?, 'PANTRY', ?, 1, ?, ?, '15:00', '16:00', 'Talegaon', ?)\", (no, emp, title, d(day), status))",
    "pantry('PN-2026-0901', 'Client tea service', -2, 'COMPLETED')",
    "pantry('PN-2026-0902', 'Vendor snacks', 3, 'REJECTED')",
    "add('CR-2026-0906', 'Late review', 'APPROVED', d(0), '23:30', '23:59', 2, d(-6) + ' 09:00:00')",
    "c.commit()",
  ].join('\n');
  const b = await startPortal({ appPort: 8186, debugPort: 9386, seedExtra });
  const click = async (selector) => {
    await b.js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
    await sleep(500);
    const p = await b.js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await b.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
    await b.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await b.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  };
  const openHub = async () => { await b.js(`HubComponent.clearModule(); HubComponent.open()`); await sleep(1800); };
  const text = (sel) => b.js(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`);

  try {
    await b.open(b.base + '/');
    await b.login('EMP101');
    await b.waitFor(`window.HubComponent`, 'hub component');
    await openHub();

    // ---- greeting and date
    const hour = new Date().getHours();
    const expected = hour < 12 ? 'Good morning' : (hour < 17 ? 'Good afternoon' : 'Good evening');
    const head = await b.js(`({ h1: document.querySelector('.hub-welcome').textContent, sub: document.querySelector('.hub-sub').textContent })`);
    check('the home screen greets by the time of day, by first name', head.h1 === expected + ', Rahul', JSON.stringify(head));
    check("and shows today's date", /\d{4}/.test(head.sub) && head.sub.includes(new Date().toLocaleDateString('en-IN', { month: 'long' })), JSON.stringify(head));

    // ---- badges on the tiles
    const badges = await b.js(`Object.fromEntries([...document.querySelectorAll('.hub-tile-badge')].map(e => [e.closest('.hub-tile').dataset.id, e.textContent]))`);
    check('the Pantry tile shows the rejected request as "need action"', /1 need action/.test(badges.pantry || ''), JSON.stringify(badges));
    check('a tile with nothing waiting has no badge (Flag Off, Car Booking)', !badges.flagoff && !badges.car, JSON.stringify(badges));
    check('badges are readable (white on a solid colour) and sit inside their tile', await b.js(`[...document.querySelectorAll('.hub-tile-badge')].every(e => { const t = e.closest('.hub-tile').getBoundingClientRect(); const r = e.getBoundingClientRect(); return r.right <= t.right && r.top >= t.top && getComputedStyle(e).color === 'rgb(255, 255, 255)'; })`));

    // ---- the "your day" strip
    const strip = await b.js(`[...document.querySelectorAll('.hub-day-card')].map(e => e.innerText.replace(/\\n+/g, ' | '))`);
    check('your day: the next booking is shown with its time and place', strip.some((s) => /(NEXT UP|HAPPENING NOW)/i.test(s) && /\d\d:\d\d/.test(s)), JSON.stringify(strip));
    check('your day: waiting-for-approval and needs-action cards are shown', strip.some((s) => /WAITING FOR APPROVAL/i.test(s)) && strip.some((s) => /NEEDS YOUR ACTION/i.test(s) && /Rejected/.test(s)), JSON.stringify(strip));
    await b.shot(path.join(shots, 'hub-employee.png'));

    // ---- the rating bar: one slim row, one tap
    const bar = await b.js(`(() => { const r = document.getElementById('hubRatingsPrompt'); return { text: r.innerText, stars: r.querySelectorAll('.rate-star').length, height: r.getBoundingClientRect().height }; })()`);
    check('the home screen asks "How was it?" about a finished service in one slim row', /How was/.test(bar.text) && bar.stars === 5 && bar.height < 80, JSON.stringify(bar));
    const waiting = await b.js(`fetch('/api/ratings/pending').then(r => r.json()).then(j => j.pending.map(p => p.request_id))`);
    const firstTitle = await b.js(`document.querySelector('#hubRatingsPrompt .rate-bar-q strong').textContent`);
    await click('#hubRatingsPrompt .rate-star[aria-label="5 out of 5"]');
    await b.waitFor(`/Thanks for rating/.test(document.getElementById('hubRatingsPrompt').innerText)`, 'thanks');
    check('one tap rates it', /Thanks for rating/.test(await text('#hubRatingsPrompt')));
    const stored = await b.js(`fetch('/api/ratings/pending').then(r => r.json()).then(j => j.pending.map(p => p.request_id))`);
    check('and that service is no longer waiting for a rating', waiting.length >= 2 && stored.length === waiting.length - 1 && !stored.includes(waiting[0]), JSON.stringify([waiting, stored]));
    await click('#hubRatingsPrompt .rate-skip');
    await sleep(300);
    const nextTitle = await b.js(`(document.querySelector('#hubRatingsPrompt .rate-bar-q strong') || {}).textContent || ''`);
    check('"Next" moves on to the next service waiting', nextTitle !== '' && nextTitle !== firstTitle, JSON.stringify([firstTitle, nextTitle]));

    // ---- the cards lead somewhere
    await click('.hub-day-card.is-act');
    check('the "needs your action" card opens that request', await b.waitFor(`!!document.querySelector('#requestDrawerPanel.open')`, 'request drawer', 8000));
    check('and the home screen closes behind it', (await b.js(`!document.body.classList.contains('hub-open')`)) === true);

    // ---- an employee has no approvals button
    await openHub();
    check('an employee sees no "Pending approvals" button', (await b.js(`getComputedStyle(document.getElementById('hubApprovalsBtn')).display`)) === 'none');

    // ---- the admin
    await b.login('MGR301');
    await b.waitFor(`window.HubComponent`, 'hub');
    await openHub();
    const admin = await b.js(`({ btn: document.getElementById('hubApprovalsBtn').innerText, shown: getComputedStyle(document.getElementById('hubApprovalsBtn')).display !== 'none', badges: Object.fromEntries([...document.querySelectorAll('.hub-tile-badge')].map(e => [e.closest('.hub-tile').dataset.id, e.textContent])) })`);
    check('an admin sees "Pending approvals" with the portal-wide count', admin.shown && /Pending approvals/.test(admin.btn) && /\d/.test(admin.btn), JSON.stringify(admin));
    check('and "to review" badges on the tiles where requests wait', Object.values(admin.badges).some((t) => /to review/.test(t)), JSON.stringify(admin.badges));
    const pair = await b.js(`(() => { const a = document.getElementById('hubDashLink').getBoundingClientRect(), p = document.getElementById('hubApprovalsBtn').getBoundingClientRect(); return { dash: [a.width, a.height, a.top], appr: [p.width, p.height, p.top], font: getComputedStyle(document.querySelector('#hubApprovalsBtn strong')).fontSize + '|' + getComputedStyle(document.querySelector('#hubDashLink strong')).fontSize }; })()`);
    check('"Pending approvals" is the same height, and in line with, "Go to Dashboard"', pair.dash[1] === pair.appr[1] && pair.dash[2] === pair.appr[2], JSON.stringify(pair));
    check('and its text is the same size', pair.font.split('|')[0] === pair.font.split('|')[1], JSON.stringify(pair));
    await b.shot(path.join(shots, 'hub-admin.png'));
    await click('#hubApprovalsBtn');
    check('the button opens All Requests filtered to pending approval', await b.waitFor(`State.activeView === 'requests'`, 'requests view', 6000));
    check('and the home screen closes', (await b.js(`!document.body.classList.contains('hub-open')`)) === true);

    check('no console errors or exceptions in the whole run', b.problems.length === 0, b.problems.slice(0, 4).join(' | '));
  } catch (e) {
    check('run completed without a crash', false, String((e && e.stack) || e));
  } finally {
    b.stop();
    console.log('screenshots: ' + shots);
    console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL HOME SCREEN CHECKS PASSED');
    setTimeout(() => process.exit(failures ? 1 : 0), 300);
  }
})();
