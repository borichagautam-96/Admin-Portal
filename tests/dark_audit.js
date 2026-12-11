// Theme audit. Opens every screen of the real portal in a real browser in the chosen theme (the glass
// theme switch's saved choice), then reports (1) text whose contrast against its actual background is too
// low, (2) bright "white boxes" left over in dark mode, and saves a screenshot of each screen.
// Text on plain colours is judged from computed styles; text over gradients, glass and the animated
// backdrop is judged from the real pixels behind it (the page is scrolled and photographed).
//
//     node tests/dark_audit.js [screenshot-folder] [--theme=dark|light] [--json=file]
//
// Exit code 1 when any text is below its WCAG contrast threshold (4.5:1, or 3:1 for large text).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startPortal, sleep } = require('./browser_harness');

const args = process.argv.slice(2);
const SHOTS = args.find((a) => !a.startsWith('--')) || path.join(os.tmpdir(), 'portal-dark-shots');
const THEME = (args.find((a) => a.startsWith('--theme=')) || '--theme=dark').split('=')[1];
const JSON_OUT = (args.find((a) => a.startsWith('--json=')) || '').split('=')[1];
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').split('=')[1] || '';   // measure only scenes whose name contains this
fs.mkdirSync(SHOTS, { recursive: true });

// ------------------------------------------------------------------ runs inside the page
function auditPage() {
  const parseColor = (str) => {
    let m = String(str).match(/^rgba?\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
    m = String(str).match(/^color\(srgb\s+([^)]+)\)$/);
    if (m) { const parts = m[1].split(/\s*\/\s*/); const rgb = parts[0].trim().split(/\s+/).map(Number); return { r: rgb[0] * 255, g: rgb[1] * 255, b: rgb[2] * 255, a: parts[1] !== undefined ? Number(parts[1]) : 1 }; }
    return null;
  };
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
  const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const canvasDefault = isDark ? { r: 11, g: 17, b: 32, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };

  // the colour actually behind an element: stack the translucent backgrounds up to the first opaque one
  const backdrop = (el) => {
    const dfHost = el.closest('.df-tabs.has-ind');          // the device-forms tabs run their own pill
    if (dfHost && el.closest('.um-tab.active') && dfHost.querySelector(':scope > .df-tab-ind')) {
      const stops = (getComputedStyle(dfHost.querySelector(':scope > .df-tab-ind')).backgroundImage.match(/rgba?\([^)]+\)/g) || []).map(parseColor).filter(Boolean);
      if (stops.length) {
        const avg = stops.reduce((a, c) => ({ r: a.r + c.r / stops.length, g: a.g + c.g / stops.length, b: a.b + c.b / stops.length }), { r: 0, g: 0, b: 0 });
        return { color: { r: avg.r, g: avg.g, b: avg.b, a: 1 }, image: false };
      }
    }
    const host = el.closest('.has-pill');
    if (host) {
      let item = el;
      while (item && item.parentElement !== host) item = item.parentElement;
      const pill = host.querySelector(':scope > .glass-pill');
      if (item && pill && item.matches('.active, .is-active') && pill.classList.contains('is-on') && Number(getComputedStyle(pill).opacity) > 0.5) {
        const stops = (getComputedStyle(pill).backgroundImage.match(/rgba?\([^)]+\)/g) || []).map(parseColor).filter(Boolean);
        if (stops.length) {
          const avg = stops.reduce((a, c) => ({ r: a.r + c.r / stops.length, g: a.g + c.g / stops.length, b: a.b + c.b / stops.length }), { r: 0, g: 0, b: 0 });
          return { color: { r: avg.r, g: avg.g, b: avg.b, a: 1 }, image: false };
        }
      }
    }
    const layers = [];
    let image = false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (/gradient|url\(/.test(cs.backgroundImage)) { image = true; }
      const c = parseColor(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; }
    }
    let base = canvasDefault;
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return { color: base, image };
  };

  const signature = (el) => {
    const cls = [...el.classList].slice(0, 3).join('.');
    const parent = el.parentElement ? [...el.parentElement.classList].slice(0, 2).join('.') : '';
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${parent ? '  < ' + parent : ''}`;
  };

  const filtered = (el) => { for (let n = el; n && n.nodeType === 1; n = n.parentElement) { if (getComputedStyle(n).filter !== 'none') return true; } return false; };
  const front = ['.df-doc-overlay', '.modal-overlay.active .modal-dialog', '.avail-overlay.open .avail-sheet', '.gs-overlay.open .gs-dialog', '.drawer-panel.open', '.module-hub.is-open']
    .map((sel) => document.querySelector(sel)).find(Boolean) || null;
  const issues = new Map();
  const bright = new Map();
  const pending = [];                      // text over gradients / glass: measured from pixels by the caller
  let pendingId = window.__auditSeq || 0;      // unique across screens: stale tags from earlier screens must never match
  let total = 0, unknown = 0, overImage = 0;

  document.body.querySelectorAll('*').forEach((el) => {
    if (/^(SCRIPT|STYLE|NOSCRIPT|OPTION|TITLE)$/.test(el.tagName)) return;
    if (front && !front.contains(el)) return;
    if (el.closest(':disabled, [aria-disabled="true"]')) return;      // disabled controls are exempt from contrast rules and dim by design
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility !== 'visible' || Number(cs.opacity) === 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;
    if (el.closest('[aria-hidden="true"], [hidden], .avail-sr, .dash-sr-only')) return;

    // bright surfaces left over in dark mode
    if (isDark && !el.closest('svg') && rect.width * rect.height > 500 && !/^(IMG|CANVAS|SVG|VIDEO)$/i.test(el.tagName)) {
      const bg = parseColor(cs.backgroundColor);
      if (bg && bg.a > 0.6 && lum(bg) > 0.45) {
        const key = signature(el) + ' ' + hex(bg);
        const e = bright.get(key) || { sig: signature(el), bg: hex(bg), count: 0, sample: (el.textContent || '').trim().slice(0, 40) };
        e.count++; bright.set(key, e);
      }
    }

    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) return;
    total++;
    const fg0 = parseColor(cs.color);
    const back = backdrop(el);
    if (!fg0) { unknown++; return; }
    if (filtered(el)) { overImage++; return; }
    const size0 = parseFloat(cs.fontSize);
    const weight0 = Number(cs.fontWeight) || 400;
    if (back.image) {
      const id = String(++pendingId);
      el.setAttribute('data-audit-id', id);
      const large0 = size0 >= 24 || (size0 >= 18.66 && weight0 >= 700);
      pending.push({ id, fg: fg0, need: large0 ? 3 : 4.5, sig: signature(el), sample: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 44) });
      return;
    }
    const fg = fg0.a < 1 ? over(fg0, back.color) : fg0;
    const r = ratio(fg, back.color);
    const size = parseFloat(cs.fontSize);
    const weight = Number(cs.fontWeight) || 400;
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const need = large ? 3 : 4.5;
    if (r < need) {
      const key = signature(el) + ' ' + hex(fg) + ' on ' + hex(back.color);
      const e = issues.get(key) || { sig: signature(el), fg: hex(fg), bg: hex(back.color), ratio: Math.round(r * 100) / 100, need, count: 0, sample: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 44) };
      e.count++; issues.set(key, e);
    }
  });

  window.__auditSeq = pendingId;
  return {
    theme: document.documentElement.getAttribute('data-theme'),
    total, unknown, overImage, pending,
    issues: [...issues.values()].sort((a, b) => a.ratio - b.ratio),
    bright: [...bright.values()].sort((a, b) => b.count - a.count),
  };
}

// ------------------------------------------------------------------ pixels (node side)
const zlib = require('zlib');

function decodePng(buf) {
  let pos = 8, width = 0, height = 0, depth = 0, colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; colorType = data[9]; if (data[12] !== 0) throw new Error('interlaced PNG'); }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (depth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error('unsupported PNG ' + depth + '/' + colorType);
  const bpp = colorType === 6 ? 4 : 3, stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[dst + x - bpp] : 0, b = y ? out[dst - stride + x] : 0, c = x >= bpp && y ? out[dst - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      out[dst + x] = v & 255;
    }
  }
  return { width, height, bpp, data: out };
}

// the colour that fills most of a rectangle (text covers little of it, so this is the background)
function dominantColor(img, x, y, w, h) {
  const bins = new Map();
  const x1 = Math.min(img.width, Math.floor(x + w)), y1 = Math.min(img.height, Math.floor(y + h));
  for (let j = Math.max(0, Math.floor(y)); j < y1; j++) {
    for (let i = Math.max(0, Math.floor(x)); i < x1; i++) {
      const o = (j * img.width + i) * img.bpp;
      const r = img.data[o], g = img.data[o + 1], b = img.data[o + 2];
      const key = (r >> 3) << 10 | (g >> 3) << 5 | (b >> 3);
      const e = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += g; e.b += b; bins.set(key, e);
    }
  }
  let best = null;
  bins.forEach((e) => { if (!best || e.n > best.n) best = e; });
  return best ? { r: best.r / best.n, g: best.g / best.n, b: best.b / best.n } : null;
}

const lumOf = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
const ratioOf = (a, b) => { const l1 = lumOf(a), l2 = lumOf(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
const hexOf = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

// in the page: where are these tagged elements right now (viewport coordinates)?
function rectsFor(ids) {
  return ids.map((id) => {
    const el = document.querySelector('[data-audit-id="' + id + '"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const visible = cs.visibility === 'visible' && cs.display !== 'none' && Number(cs.opacity) > 0;
    return { id, x: r.left, y: r.top, w: r.width, h: r.height, visible };
  });
}

// ------------------------------------------------------------------ the run
(async () => {
  const b = await startPortal();
  const results = [];
  let worst = 0;

  async function audit(name, note) {
    if (ONLY && !name.includes(ONLY)) return null;
    await sleep(1400);
    if (process.env.AUDIT_DEBUG) console.log('   debug', name, JSON.stringify(await b.js(process.env.AUDIT_DEBUG)));
    const r = await b.js(`(${auditPage.toString()})()`);
    await b.shot(path.join(SHOTS, `${THEME}-${name}.png`));

    // text over gradients / glass: scroll through the page and measure the pixels behind each piece of text
    let unmeasured = 0;
    if (r.pending.length) {
      const todo = new Map(r.pending.map((p) => [p.id, p]));
      const [vh, total] = await b.js(`[window.innerHeight, document.documentElement.scrollHeight]`);
      const step = Math.max(200, Math.floor(vh * 0.7));
      for (let y = 0; y < Math.max(1, total) && todo.size; y += step) {
        await b.js(`window.scrollTo(0, ${y})`);
        await sleep(220);
        const shot = await b.cdp.send('Page.captureScreenshot', { format: 'png' });
        const img = decodePng(Buffer.from(shot.data, 'base64'));
        const rects = await b.js(`(${rectsFor.toString()})(${JSON.stringify([...todo.keys()])})`);
        for (const rc of rects) {
          if (!rc || !rc.visible || rc.w < 4 || rc.h < 4) continue;
          const cx0 = Math.max(0, rc.x), cy0 = Math.max(0, rc.y), cx1 = Math.min(img.width, rc.x + rc.w), cy1 = Math.min(img.height, rc.y + rc.h);
          if ((cx1 - cx0) * (cy1 - cy0) < 0.9 * rc.w * rc.h) continue;       // not fully on screen yet: next scroll position
          const p = todo.get(rc.id);
          todo.delete(rc.id);
          const bg = dominantColor(img, cx0, cy0, cx1 - cx0, cy1 - cy0);
          if (!bg) continue;
          const fg = p.fg.a < 1 ? { r: p.fg.r * p.fg.a + bg.r * (1 - p.fg.a), g: p.fg.g * p.fg.a + bg.g * (1 - p.fg.a), b: p.fg.b * p.fg.a + bg.b * (1 - p.fg.a) } : p.fg;
          const ratio = ratioOf(fg, bg);
          if (ratio < p.need) {
            const key = p.sig + ' ' + hexOf(fg) + ' on ' + hexOf(bg);
            const found = r.issues.find((i) => i.key === key);
            if (found) found.count++;
            else r.issues.push({ key, sig: p.sig, fg: hexOf(fg), bg: hexOf(bg), ratio: Math.round(ratio * 100) / 100, need: p.need, count: 1, sample: p.sample });
          }
        }
      }
      unmeasured = todo.size;
      await b.js(`window.scrollTo(0, 0)`);
      r.issues.sort((a, c) => a.ratio - c.ratio);
    }
    r.unmeasured = unmeasured;
    results.push({ name, ...r });
    worst += r.issues.length;
    const tag = r.issues.length === 0 && r.bright.length === 0 ? 'ok ' : '!! ';
    console.log(`${tag}${name.padEnd(26)} text checked ${String(r.total).padStart(4)}  low-contrast ${String(r.issues.length).padStart(3)}  bright boxes ${String(r.bright.length).padStart(3)}  (pixel-measured ${r.pending.length - unmeasured}, skipped ${unmeasured + r.overImage})${note ? '  ' + note : ''}`);
    return r;
  }
  const go = async (view, readyExpr) => {
    await b.js(`State.setView('${view}')`);
    if (readyExpr) await b.waitFor(readyExpr, view, 9000);
    await sleep(400);
  };

  try {
    await b.open(b.base + '/');
    // glass puts `transition: all` on everything; measuring mid-fade would report colours nobody sees at rest
    await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '*, *::before, *::after { transition: none !important; }'; document.head.appendChild(s); });` });
    // the glass theme switch saves its choice under 'glass_theme'; set it the way the switch would, then reload
    await b.js(`localStorage.setItem('glass_theme', '${THEME}')`);
    await b.cdp.send('Page.reload');
    await b.waitFor(`window.State && typeof LoginComponent !== 'undefined'`, 'reloaded');
    const theme = await b.js(`document.documentElement.getAttribute('data-theme')`);
    console.log(`saved theme: ${THEME}; page is showing: ${theme}\n`);

    // ---- signed out + first login
    await audit('login');
    await b.js(`document.querySelector('.auth-demo-header')?.click()`);
    await sleep(700);
    await audit('login-demo-open');
    await b.login('EMP102');
    await b.waitFor(`document.getElementById('profileForm')`, 'profile step');
    await audit('first-login-profile');

    // ---- employee
    await b.login('EMP101');
    await b.js(`window.confirm = () => true`);
    await go('dashboard', `document.querySelector('#dashboardView .agenda-item')`);
    await audit('employee-dashboard');
    await b.js(`document.querySelector('#dashboardView .agenda').scrollIntoView({ block: 'center' })`);
    await audit('employee-agenda');
    await b.js(`window.scrollTo(0, 0)`);
    await go('conference', `document.querySelector('#conferenceView .availability-matrix-table, #conferenceView .form-input')`);
    await audit('conference-step1');
    for (const n of [2, 3, 4, 5]) {
      await b.js(`ConferenceComponent.currentStep = ${n}; ConferenceComponent.render()`);
      await sleep(900);
      await audit('conference-step' + n);
    }
    await b.js(`ConferenceComponent.currentStep = 1`);
    for (const [view, id] of [['pantry', 'pantryView'], ['flagoff', 'flagoffView'], ['fat', 'fatView'], ['industrialVisit', 'industrialVisitView'], ['stationery', 'stationeryView'], ['deviceForms', 'deviceFormsView'], ['feedback', 'feedbackView'], ['my-requests', 'requestsView'], ['calendar', 'calendarView']]) {
      await go(view, `document.getElementById('${id}') && document.getElementById('${id}').children.length > 0`);
      await audit(view);
    }
    await go('dashboard', `document.querySelector('#dashboardView .agenda-item')`);
    await b.js(`AvailabilityComponent.open()`);
    await b.waitFor(`document.querySelector('#availBody .avail-table')`, 'availability');
    await audit('availability-day');
    await b.js(`document.querySelector('[data-avail-mode=week]').click()`);
    await b.waitFor(`document.querySelectorAll('#availBody tbody tr').length === 7`, 'week');
    await audit('availability-week');
    await b.js(`AvailabilityComponent.close()`);
    await b.js(`SearchComponent.open()`);
    await b.cdp.send('Input.insertText', { text: 'Ga' });
    await b.waitFor(`document.querySelector('#globalSearchResults .gs-item')`, 'search results');
    await audit('search-palette');
    await b.press('Escape', 'Escape', 27);
    await b.js(`document.getElementById('notifBellBtn').click()`);
    await audit('notifications-dropdown');
    await b.js(`document.getElementById('notifBellBtn').click()`);
    const reqId = await b.js(`API.getRequests({my_only:true}).then(r => r.requests.find(x => x.status === 'COMPLETED').id)`);
    await b.js(`RequestsComponent.openRequestDrawer(${reqId})`);
    await b.waitFor(`document.getElementById('drawerReqNumber').textContent.includes('0901')`, 'drawer');
    await sleep(700);
    await audit('request-drawer');
    await b.js(`RequestsComponent.closeDrawer()`);
    await b.js(`State.showToast('Request submitted successfully.', 'success'); State.showToast('Something went wrong.', 'error')`);
    await audit('toasts');


    // ================= employee: every other state of every section =================
    // module hub (the Home / Switch Module page)
    await b.js(`HubComponent.open()`);
    await b.waitFor(`document.querySelector('.hub-tile')`, 'hub', 6000);
    await audit('hub');
    await b.js(`HubComponent.close(true)`);

    // Laptop & Mobile Forms: the list with data, the type chooser, the editor of every type, every status, the paper form
    await go('deviceForms', `document.getElementById('deviceFormsView').children.length > 0`);
    await b.waitFor(`window.DeviceFormsComponent && DeviceFormsComponent.meta`, 'device forms meta', 6000);
    await b.js(`DeviceFormsComponent.go('mine')`);
    await sleep(900);
    await audit('devforms-my-forms');
    await b.js(`DeviceFormsComponent.go('new')`);
    await sleep(700);
    await audit('devforms-new');
    const formTypes = await b.js(`DeviceFormsComponent.meta.form_types.map(t => t.key)`);
    for (const key of formTypes) {
      await b.js(`DeviceFormsComponent.mode = 'list'; DeviceFormsComponent.start(${JSON.stringify(key)})`);
      await sleep(900);
      await audit('devforms-edit-' + key);
    }
    const formIds = await b.js(`DeviceFormsComponent.call('GET', '').then(r => (r.forms || []).map(f => ({ id: f.id, status: f.status, ref: f.reference_no })))`);
    for (const f of formIds) {
      await b.js(`DeviceFormsComponent.mode = 'list'; DeviceFormsComponent.go('mine'); DeviceFormsComponent.view(${f.id})`);
      await sleep(1200);
      await audit('devforms-' + f.status + '-' + f.ref.slice(-4));
    }
    const approvedId = (formIds.find((f) => f.status === 'approved') || {}).id;
    if (approvedId) {
      await b.js(`DeviceFormsComponent.call('GET', '/${approvedId}').then(r => DeviceFormsComponent.showDocument(r.form))`);
      await sleep(900);
      await audit('devforms-official-form');
      await b.js(`document.querySelector('.df-doc-overlay')?.remove(); document.body.classList.remove('df-doc-open')`);
    }
    await b.js(`DeviceFormsComponent.mode = 'list'`);

    // date picker and time picker popups
    await go('conference', `document.querySelector('#conferenceView input.dp-companion')`);
    await b.js(`document.querySelector('#conferenceView input.dp-companion').click()`);
    await b.waitFor(`document.querySelector('.dp-popup')`, 'date popup', 4000);
    await audit('datepicker-popup');
    await b.press('Escape', 'Escape', 27);
    await go('pantry', `document.querySelector('#pantryView input.tp-companion')`);
    await b.js(`document.querySelector('#pantryView input.tp-companion').click()`);
    await b.waitFor(`document.querySelector('.tp-popup')`, 'time popup', 4000);
    await audit('timepicker-popup');
    await b.press('Escape', 'Escape', 27);

    // stationery: new, my requirements, list
    for (const view of ['stationery-new', 'my-stationery', 'stationery-list']) {
      await go(view, `document.getElementById('stationeryView').children.length > 0`);
      await sleep(600);
      await audit(view);
    }

    // feedback: every tab this user has
    await go('feedback', `document.getElementById('feedbackView').children.length > 0`);
    for (const tab of await b.js(`[...document.querySelectorAll('#feedbackView .fb-tab')].map(t => (t.getAttribute('data-onclick') || '').match(/setTab\\('(\\w+)'\\)/)?.[1]).filter(Boolean)`)) {
      await b.js(`FeedbackComponent.setTab('${tab}')`);
      await sleep(800);
      await audit('feedback-' + tab);
    }

    // calendar: day and week views
    for (const mode of ['week', 'day']) {
      await b.js(`State.setView('calendar'); CalendarComponent.currentViewMode = '${mode}'; CalendarComponent.render()`);
      await sleep(1400);
      await audit('calendar-' + mode);
    }
    await b.js(`CalendarComponent.currentViewMode = 'month'`);

    // ---- admin
    await b.login('MGR301');
    await go('requests', `document.querySelector('#requestsView tbody tr')`);
    await audit('admin-requests');
    const pendingId = await b.js(`API.getRequests({}).then(r => (r.requests.find(x => x.status === 'SUBMITTED') || r.requests[0]).id)`);
    await b.js(`RequestsComponent.openRequestDrawer(${pendingId})`);
    await b.waitFor(`document.getElementById('actionApproveBtn')`, 'admin drawer');
    await sleep(700);
    await audit('admin-drawer');
    await b.js(`document.getElementById('actionApproveBtn').click()`);
    await sleep(600);
    await audit('approve-modal');
    for (const [name, call] of [['reject-modal', `ModalsComponent.openRejectModal(${pendingId})`], ['assign-modal', `ModalsComponent.openAssignModal(${pendingId})`], ['task-modal', `ModalsComponent.openAddTaskModal(${pendingId})`]]) {
      await b.js(`(ModalsComponent.closeModal(), clearTimeout(ModalsComponent._closeTimer), document.getElementById('universalModalOverlay')?.classList.remove('active', 'is-closing')); ${call}`);
      await sleep(500);
      await audit(name);
    }
    await b.js(`(ModalsComponent.closeModal(), clearTimeout(ModalsComponent._closeTimer), document.getElementById('universalModalOverlay')?.classList.remove('active', 'is-closing')); RequestsComponent.closeDrawer()`);
    await go('dashboard', `document.querySelector('#dashboardView .kpi-card')`);
    await sleep(900);
    await audit('admin-dashboard');
    await go('tasks', `document.getElementById('tasksView').children.length > 0`);
    await audit('tasks');
    await go('reports', `document.querySelector('#reportsContentArea table')`);
    await audit('reports-billing');
    await b.js(`[...document.querySelectorAll('#reportsView .an-tabs button')].find(x => /Analytics/.test(x.textContent)).click()`);
    await b.waitFor(`document.querySelectorAll('#reportsView .an-card').length === 4`, 'analytics');
    await audit('reports-analytics');
    for (const [view, id] of [['masterdata', 'masterdataView'], ['usermanagement', 'userManagementView'], ['audit', 'auditView'], ['stationery-manage', 'stationeryView']]) {
      await go(view, `document.getElementById('${id}') && document.getElementById('${id}').children.length > 0`);
      await sleep(500);
      await audit(view);
    }

    await go('usermanagement', `document.querySelector('#userManagementView tbody tr')`);
    await b.js(`UserManagementComponent.openAddModal()`);
    await sleep(600);
    await audit('add-user-modal');
    await b.js(`(ModalsComponent.closeModal(), clearTimeout(ModalsComponent._closeTimer), document.getElementById('universalModalOverlay')?.classList.remove('active', 'is-closing')); document.querySelector('.modal-overlay.active, .um-modal-overlay')?.remove?.()`);
    await go('masterdata', `document.getElementById('masterdataView').children.length > 0`);
    await b.js(`ModalsComponent.openAddRoomModal()`);
    await sleep(600);
    await audit('add-room-modal');
    await b.js(`(ModalsComponent.closeModal(), clearTimeout(ModalsComponent._closeTimer), document.getElementById('universalModalOverlay')?.classList.remove('active', 'is-closing'))`);


    // ================= admin: every other state of every section =================
    // master data: every tab
    for (const tab of ['rooms', 'pantry', 'locations', 'stationery_items', 'odc_packages', 'it_email', 'users']) {
      await b.js(`State.setView('masterdata'); MasterDataComponent.setTab('${tab}')`);
      await sleep(1000);
      await audit('masterdata-' + tab);
    }
    // user management: edit dialog
    await go('usermanagement', `document.querySelector('#userManagementView tbody tr')`);
    const someUser = await b.js(`UserManagementComponent.cachedUsers.find(u => u.employee_id === 'EMP102').id`);
    await b.js(`UserManagementComponent.openEditModal(${someUser})`);
    await sleep(700);
    await audit('edit-user-modal');
    await b.js(`(ModalsComponent.closeModal(), clearTimeout(ModalsComponent._closeTimer), document.getElementById('universalModalOverlay')?.classList.remove('active', 'is-closing')); document.querySelector('.modal-overlay.active, .um-modal-overlay')?.remove?.()`);
    // device forms as an approver / admin: approvals, security console, access
    await go('deviceForms', `document.getElementById('deviceFormsView').children.length > 0`);
    await b.waitFor(`window.DeviceFormsComponent && DeviceFormsComponent.meta`, 'device forms meta (admin)', 6000);
    for (const tab of ['approvals', 'security', 'access']) {
      const allowed = await b.js(`!!({ approvals: DeviceFormsComponent.meta.can_approve, security: DeviceFormsComponent.meta.can_security, access: DeviceFormsComponent.meta.is_admin })['${tab}']`);
      if (!allowed) continue;
      await b.js(`DeviceFormsComponent.mode = 'list'; DeviceFormsComponent.go('${tab}')`);
      await sleep(1200);
      await audit('devforms-admin-' + tab);
    }
    // ... and as the Department Head, the only role that approves: the approvals list
    await b.login('EMP103');
    await go('deviceForms', `document.getElementById('deviceFormsView').children.length > 0`);
    await b.waitFor(`window.DeviceFormsComponent && DeviceFormsComponent.meta && DeviceFormsComponent.meta.can_approve`, 'device forms meta (DH)', 6000);
    await b.js(`DeviceFormsComponent.mode = 'list'; DeviceFormsComponent.go('approvals')`);
    await sleep(1200);
    await audit('devforms-dh-approvals');
    await b.login('MGR301');
    // the request drawer for each kind of request
    const ofType = await b.js(`API.getRequests({}).then(r => Object.fromEntries(['PANTRY', 'FLAG_OFF', 'FAT', 'INDUSTRIAL_VISIT', 'CONFERENCE_ROOM'].map(t => [t, (r.requests.find(x => x.request_type === t) || {}).id]).filter(([, v]) => v)))`);
    for (const [type, id] of Object.entries(ofType)) {
      await b.js(`RequestsComponent.openRequestDrawer(${id})`);
      await b.waitFor(`document.getElementById('drawerReqNumber').textContent.trim() !== 'REQ-000'`, 'drawer ' + type, 5000);
      await sleep(800);
      await audit('drawer-' + type.toLowerCase());
      await b.js(`RequestsComponent.closeDrawer()`);
    }
    // stationery approvals and the other admin schedule filters
    await go('dashboard', `document.querySelector('#dashboardView .kpi-card')`);
    for (const id of ['filterTomorrowBtn', 'filterWeekBtn', 'filterAllBtn']) {
      await b.js(`document.getElementById('${id}')?.click()`);
      await sleep(900);
      await audit('admin-schedule-' + id.replace('filter', '').replace('Btn', '').toLowerCase());
    }

    // ---- the glass theme switch: click it, the choice is saved and survives a reload
    await go('dashboard');
    const before = await b.js(`document.documentElement.getAttribute('data-theme')`);
    await b.js(`document.querySelector('.navbar-right .theme-switch').click()`);
    await sleep(900);
    const after = await b.js(`document.documentElement.getAttribute('data-theme')`);
    const saved = await b.js(`localStorage.getItem('glass_theme')`);
    await b.cdp.send('Page.reload');
    await b.waitFor(`window.State && State.currentUser`, 'reload');
    const afterReload = await b.js(`document.documentElement.getAttribute('data-theme')`);
    console.log(`\nswitch: ${before} -> ${after}, saved "${saved}", after reload "${afterReload}"`);
  } catch (e) {
    console.log('AUDIT CRASHED:', e && e.stack || e);
    worst = worst || 1;
  } finally {
    const errors = b.problems.filter((p) => !/Failed to load resource.*(40[0-9])/.test(p));
    if (errors.length) console.log('\nconsole problems:\n  ' + errors.slice(0, 6).join('\n  '));
    b.stop();
  }

  // ---- details, worst first
  const merged = new Map();
  results.forEach((r) => r.issues.forEach((i) => {
    const key = i.sig + '|' + i.fg + '|' + i.bg;
    const m = merged.get(key) || { ...i, views: new Set(), count: 0 };
    m.count += i.count; m.views.add(r.name); merged.set(key, m);
  }));
  const list = [...merged.values()].sort((a, b) => a.ratio - b.ratio);
  console.log(`\n=== ${list.length} distinct low-contrast text styles (${worst} occurrences across screens)`);
  list.slice(0, 60).forEach((i) => console.log(`${String(i.ratio).padStart(5)}:1 (need ${i.need})  ${i.fg} on ${i.bg}  x${i.count}  ${i.sig}  "${i.sample}"  [${[...i.views].slice(0, 3).join(', ')}${i.views.size > 3 ? ', ...' : ''}]`));

  const brightMerged = new Map();
  results.forEach((r) => r.bright.forEach((i) => {
    const key = i.sig + '|' + i.bg;
    const m = brightMerged.get(key) || { ...i, views: new Set(), count: 0 };
    m.count += i.count; m.views.add(r.name); brightMerged.set(key, m);
  }));
  const blist = [...brightMerged.values()].sort((a, b) => b.count - a.count);
  console.log(`\n=== ${blist.length} bright surfaces still showing in dark mode`);
  blist.slice(0, 50).forEach((i) => console.log(`${i.bg}  x${i.count}  ${i.sig}  "${i.sample}"  [${[...i.views].slice(0, 3).join(', ')}${i.views.size > 3 ? ', ...' : ''}]`));

  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(results, null, 1));
  console.log('\nscreenshots:', SHOTS);
  setTimeout(() => process.exit(worst ? 1 : 0), 300);
})();
