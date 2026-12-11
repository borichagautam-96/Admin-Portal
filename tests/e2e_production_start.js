// A real deployment, start to finish, in a real browser: production mode (real sign-in, no demo shortcuts), a brand-new
// empty database with NO demo people or requests, and the first Super Admin created from BOOTSTRAP_ADMIN_PS /
// BOOTSTRAP_ADMIN_PASSWORD. The domain server is unreachable here, so signing in exercises the local-password fallback.
//
//     node tests/e2e_production_start.js
//
// Exit code 1 when any check fails.
const { startPortal, sleep } = require('./browser_harness');

let failures = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && (!ok || process.env.VERBOSE) ? '  ' + detail : '')); if (!ok) failures++; };

(async () => {
  const b = await startPortal({
    appPort: 8175, debugPort: 9375, seed: false, mode: '',
    env: {
      SEED_DEMO_DATA: 'false', BOOTSTRAP_ADMIN_PS: '123456', BOOTSTRAP_ADMIN_PASSWORD: 'Admin@123',
      LOCAL_FALLBACK: 'true', LDAP_URI_DIC: 'ldap://127.0.0.1:1', LDAP_URI_LTSB: 'ldap://127.0.0.1:1', LDAP_CONNECT_TIMEOUT: '1',
    },
  });
  const type = (id, value) => b.js(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.focus(); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const post = (path, body) => b.js(`fetch(${JSON.stringify(path)}, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': API.csrfToken || '' }, body: JSON.stringify(${JSON.stringify(body)}) }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) }))`);
  const signInViaForm = async (ps, pw) => {
    await type('loginEmployeeId', ps); await type('loginPassword', pw);
    await b.js(`document.getElementById('loginSubmitBtn').click()`);
  };
  try {
    await b.open(b.base + '/');
    await sleep(800);

    // ---- production mode, not development
    const cfg = await b.js(`fetch('/api/auth/config').then(r => r.json())`);
    check('the server is in production mode (domain login, not the development shortcut)', cfg.mode === 'ldap', JSON.stringify(cfg));
    check('the login page shows no demo shortcuts (they are hidden outside development mode)', (await b.js(`(() => { const d = document.getElementById('demoAccordion'); return !d || getComputedStyle(d).display === 'none'; })()`)) === true);

    // ---- the sign-in card: greeting + date, a first-time hint, one password field with an honest label, no "remember" box
    const card = await b.js(`(() => ({
      greeting: (document.getElementById('loginGreeting') || {}).textContent,
      date: (document.getElementById('loginDate') || {}).textContent,
      hintShown: (() => { const h = document.getElementById('firstTimeHint'); return !!h && getComputedStyle(h).display !== 'none'; })(),
      hintText: (document.getElementById('firstTimeHint') || {}).textContent,
      passwordLabel: (document.querySelector('label[for="loginPassword"]') || {}).textContent,
      remember: !!document.getElementById('loginRememberMe'),
      help: (document.getElementById('loginPasswordHelp') || {}).textContent,
      dash: getComputedStyle(document.querySelector('.auth-welcome-title'), '::before').display,
    }))()`);
    const hour = new Date().getHours();
    const expected = hour < 12 ? 'Good morning' : (hour < 17 ? 'Good afternoon' : 'Good evening');
    check('the card greets by the time of day', card.greeting === expected, JSON.stringify(card));
    check("and shows today's date", /\d{4}/.test(card.date || '') && new RegExp(new Date().toLocaleDateString('en-IN', { month: 'long' })).test(card.date || ''), JSON.stringify(card));
    check('a first-time hint explains that the account is set up automatically', card.hintShown && /First time/.test(card.hintText || '') && /automatically/.test(card.hintText || ''), JSON.stringify(card));
    check('the password label no longer insists on a domain password, and a help line says both work', card.passwordLabel === 'Password' && /domain password/.test(card.help || '') && /admin/.test(card.help || ''), JSON.stringify(card));
    check('there is no "Remember PS number" box', card.remember === false, JSON.stringify(card));
    check('the small dash above the title is gone (one accent only)', card.dash === 'none', JSON.stringify(card));
    await b.shot(require('path').join(process.env.SHOTS || require('os').tmpdir(), 'login-polish.png'));
    // pressing the button sinks it a little
    const press = await b.js(`(() => { const btn = document.getElementById('loginSubmitBtn'); btn.classList.add('probe'); return getComputedStyle(btn).transitionProperty; })()`);
    check('the sign-in button animates its press', /transform/.test(press), press);

    // ---- the sign-in fields: focus, tick, errors, eye
    const css = (sel, prop, pseudo) => b.js(`getComputedStyle(document.querySelector(${JSON.stringify(sel)}), ${JSON.stringify(pseudo || null)}).getPropertyValue(${JSON.stringify(prop)})`);
    await b.js(`document.getElementById('loginEmployeeId').focus()`);
    await sleep(500);
    const focus = await b.js(`(() => { const box = document.getElementById('loginEmployeeId').closest('.auth-input-box'); const label = document.querySelector('label[for="loginEmployeeId"]'); return { transform: getComputedStyle(box).transform, label: getComputedStyle(label).color, ring: getComputedStyle(document.getElementById('loginEmployeeId')).boxShadow }; })()`);
    check('focusing a field lifts it 1px', /matrix\(1, 0, 0, 1, 0, -1\)/.test(focus.transform), JSON.stringify(focus));
    check('and the label turns blue and a glow appears', focus.label !== 'rgb(15, 23, 42)' && /rgba?\(/.test(focus.ring) && focus.ring !== 'none', JSON.stringify(focus));

    const tickOpacity = () => b.js(`getComputedStyle(document.querySelector('#loginEmployeeId').closest('.auth-input-box').querySelector('.auth-field-tick')).opacity`);
    check('no tick while the PS number is empty', Number(await tickOpacity()) === 0);
    await type('loginEmployeeId', '123456'); await sleep(450);
    check('a green tick appears once the PS number has text', Number(await tickOpacity()) === 1);
    await type('loginEmployeeId', ''); await sleep(450);
    check('and goes again when it is emptied', Number(await tickOpacity()) === 0);

    // empty PS number -> that field shakes and turns red, the password field stays calm
    await b.js(`document.getElementById('loginSubmitBtn').click()`);
    await sleep(450);       // the border fades to red over ~220ms
    const err1 = await b.js(`(() => { const g = (id) => document.getElementById(id).closest('.auth-input-group'); return { psErr: g('loginEmployeeId').classList.contains('has-error'), psShake: document.getElementById('loginEmployeeId').closest('.auth-input-box').classList.contains('is-shaking'), passErr: g('loginPassword').classList.contains('has-error'), border: getComputedStyle(document.getElementById('loginEmployeeId')).borderColor, invalid: document.getElementById('loginEmployeeId').getAttribute('aria-invalid') }; })()`);
    check('an empty PS number shakes and turns red, only that field', err1.psErr && err1.psShake && !err1.passErr && /220, 38, 38/.test(err1.border) && err1.invalid === 'true', JSON.stringify(err1));
    await type('loginEmployeeId', '1');
    check('typing in the field clears its error', (await b.js(`!document.getElementById('loginEmployeeId').closest('.auth-input-group').classList.contains('has-error')`)) === true);
    // PS number there, password empty -> the password field
    await type('loginEmployeeId', '123456');
    await b.js(`document.getElementById('loginSubmitBtn').click()`);
    await sleep(450);       // the border fades to red over ~220ms
    const err2 = await b.js(`(() => { const g = (id) => document.getElementById(id).closest('.auth-input-group'); return { psErr: g('loginEmployeeId').classList.contains('has-error'), passErr: g('loginPassword').classList.contains('has-error') }; })()`);
    check('an empty password shakes the password field, not the PS number', err2.passErr && !err2.psErr, JSON.stringify(err2));
    await b.shot(require('path').join(process.env.SHOTS || require('os').tmpdir(), 'login-error.png'));

    // the eye cross-fades between its two icons and switches the field
    await type('loginPassword', 'Secret#123');
    const eye = () => b.js(`(() => { const btn = document.getElementById('togglePasswordBtn'); const box = document.getElementById('loginPassword').closest('.auth-input-box'); const gs = (sel, p) => getComputedStyle(box.querySelector(sel))[p]; return { type: document.getElementById('loginPassword').type, open: gs('.eye-open', 'opacity'), shut: gs('.eye-shut', 'opacity'), shackle: gs('.lock-shackle-wrap', 'transform'), ajar: gs('.lock-ajar', 'opacity'), unlocked: box.classList.contains('is-unlocked'), pressed: btn.getAttribute('aria-pressed') }; })()`);
    const e0 = await eye();
    await b.js(`document.getElementById('togglePasswordBtn').click()`); await sleep(600);
    const e1 = await eye();
    await b.shot(require('path').join(process.env.SHOTS || require('os').tmpdir(), 'login-unlocked.png'));
    await b.js(`document.getElementById('togglePasswordBtn').click()`); await sleep(600);
    const e2 = await eye();
    check('showing the password: the open eye gives way to the eye shut', e0.type === 'password' && Number(e0.open) === 1 && Number(e0.shut) === 0 && e1.type === 'text' && Number(e1.open) === 0 && Number(e1.shut) === 1 && e1.pressed === 'true', JSON.stringify([e0, e1]));
    check('and the padlock opens (the shackle lifts and swaps to the ajar one)', e0.unlocked === false && Number(e0.ajar) === 0 && e1.unlocked === true && Number(e1.ajar) === 1 && /matrix/.test(e1.shackle), JSON.stringify([e0, e1]));
    check('hiding it again closes the padlock and opens the eye', e2.type === 'password' && e2.unlocked === false && Number(e2.ajar) === 0 && Number(e2.open) === 1 && Number(e2.shut) === 0 && e2.pressed === 'false', JSON.stringify(e2));
    await type('loginEmployeeId', ''); await type('loginPassword', ''); await sleep(300);

    // ---- nobody exists except the bootstrap admin: the demo people are not there
    check('a demo person cannot sign in (EMP101 / SADM001 do not exist)', (await b.js(`Promise.all(['EMP101', 'SADM001', 'MGR301'].map(ps => fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employee_id: ps, password: 'x' }) }).then(r => r.status)))`)).every((s) => s === 401));

    // ---- wrong password, through the real form
    await signInViaForm('123456', 'Wrong@999');
    await b.waitFor(`document.getElementById('loginAlertBox') && getComputedStyle(document.getElementById('loginAlertBox')).display !== 'none'`, 'error shown');
    check('a wrong password is refused on the form', (await b.js(`document.getElementById('loginAlertBox').textContent`)).length > 5 && (await b.js(`!!document.getElementById('loginEmployeeId')`)) === true);
    check('and the password field is marked wrong (the PS number is not)', (await b.js(`(() => { const g = (id) => document.getElementById(id).closest('.auth-input-group'); return g('loginPassword').classList.contains('has-error') && !g('loginEmployeeId').classList.contains('has-error'); })()`)) === true);
    await sleep(1300);

    // ---- the example credentials, through the real form: domain unreachable, so the local password signs in
    await signInViaForm('123456', 'Admin@123');
    const reachedProfile = await b.waitFor(`document.getElementById('profileForm')`, 'first-login profile step', 15000);
    check('PS 123456 / Admin@123 signs in with the local password (first login shows the profile step)', reachedProfile);

    await type('profileName', 'Production Admin'); await type('profileEmail', 'prod.admin@larsentoubro.com');
    await b.js(`document.getElementById('profileSite').selectedIndex = 1; document.getElementById('profileSite').dispatchEvent(new Event('change', { bubbles: true }))`);
    await b.js(`document.getElementById('profileSubmitBtn').click()`);
    const hub = await b.waitFor(`document.querySelector('.hub-tile')`, 'hub after the profile step', 15000);
    check('after the profile step the module hub opens', hub);
    const me = await b.js(`fetch('/api/auth/current_user').then(r => r.json())`);
    check('signed in as a Super Admin', me.user && me.user.employee_id === '123456' && me.user.role_name === 'SUPER_ADMIN', JSON.stringify(me.user && { id: me.user.employee_id, role: me.user.role_name }));

    // ---- the empty database: reference data is there, demo data is not
    const data = await b.js(`(async () => {
      const get = (u) => fetch(u).then(r => r.json());
      const users = await get('/api/users?include_inactive=true');
      const reqs = await get('/api/requests');
      const rooms = await get('/api/conference-rooms').catch(() => ({}));
      const depts = await get('/api/departments').catch(() => ({}));
      return { users: (users.users || []).map(u => u.employee_id), requests: (reqs.requests || []).length, rooms: (rooms.rooms || rooms || []).length, depts: (depts.departments || depts || []).length };
    })()`);
    check('the only person is the bootstrap admin', JSON.stringify(data.users) === '["123456"]', JSON.stringify(data));
    check('there are no demo requests', data.requests === 0, JSON.stringify(data));
    check('reference data (rooms, departments) is present so the forms work', data.rooms > 0 && data.depts > 0, JSON.stringify(data));

    // ---- every screen works on an empty database, with no errors
    await b.js(`document.querySelector('.hub-dash-link')?.click()`); await sleep(1500);
    const before = b.problems.length;
    const bad = [];
    for (const view of ['dashboard', 'conference', 'pantry', 'flagoff', 'fat', 'industrialVisit', 'requests', 'calendar', 'stationery', 'reports', 'usermanagement', 'masterdata', 'deviceForms', 'feedback', 'tasks', 'audit']) {
      try { await b.js(`State.setView('${view}')`); } catch (e) { bad.push(view + ': ' + e.message); continue; }
      await sleep(1100);
      const text = await b.js(`(() => { const v = document.querySelector('.view-panel.active, .view-panel[style*="block"]') || document.body; return v.innerText.slice(0, 4000); })()`);
      if (/Failed to load|Admin privileges required|undefined|NaN|\[object Object\]/.test(text)) bad.push(view + ': ' + (text.match(/Failed to load[^\n]*|Admin privileges required|undefined|NaN|\[object Object\]/) || [''])[0]);
    }
    check('every screen opens on an empty database without an error message', bad.length === 0, bad.join(' | '));
    check('and with no console errors or exceptions', b.problems.length === before, b.problems.slice(before, before + 4).join(' | '));

    // ---- the admin adds people with local passwords: LDAP is asked first (here unreachable), then the database
    const created = await post('/api/users', { employee_id: 'EMP9001', name: 'Test Employee', email: 'test.employee@larsentoubro.com', role_id: 1, local_password: 'Tr1al#Pass88x' });
    check('the admin can add a person with a local password', created.s === 200, JSON.stringify(created));
    await b.js(`fetch('/api/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': API.csrfToken || '' } })`); await sleep(500);
    const asEmployee = await b.js(`fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employee_id: 'EMP9001', password: 'Tr1al#Pass88x' }) }).then(async r => ({ s: r.status, src: (await r.json()).auth_source }))`);
    check('that person signs in with their local password', asEmployee.s === 200, JSON.stringify(asEmployee));
    const asWrong = await b.js(`fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employee_id: 'EMP9001', password: 'Tr1al#Pass88y' }) }).then(r => r.status)`);
    check('and a wrong password is refused', asWrong === 401, String(asWrong));
    const unknown = await b.js(`fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employee_id: 'NOBODY1', password: 'Tr1al#Pass88x' }) }).then(r => r.status)`);
    check('a PS number that is in neither the domain nor the database is refused', unknown === 401, String(unknown));
  } catch (e) {
    check('run completed without a crash', false, String((e && e.stack) || e));
  } finally {
    b.stop();
    console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL PRODUCTION START-UP CHECKS PASSED');
    setTimeout(() => process.exit(failures ? 1 : 0), 300);
  }
})();
