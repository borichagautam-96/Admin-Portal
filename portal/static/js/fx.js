/**
 * FX layer: additive, observer-based animations. It decorates what the
 * components already render and never changes what they do.
 *
 *  1. KPI cards rise in turn
 *  2. (hub tile launch lives in hub.js)
 *  3. A status pill that changed since it was last seen flips (approved glows
 *     green, rejected shakes)
 *  4. A submitted booking gets a drawn tick and a summary card
 *  5. New table rows flash; a removed row collapses instead of vanishing
 *  6. "Loading..." placeholders become shimmering skeletons
 *  7. Request drawer content fades in section by section
 *  8. The bell swings and the badge bumps when the unread count rises
 *  9. Billing matrix: hover crosshair, totals count up
 * 12. Calendar: month/week changes slide in the direction of travel, events pop
 * 13. Quota bars: fill in, turn amber near the limit, pulse when full
 * Everything is skipped under prefers-reduced-motion.
 */
(function () {
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return;

  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  /* ---------------------------------------------------------------- 1. KPI */
  function scanKpis() {
    $$('.kpi-grid:not([data-fx])').forEach((grid) => {
      grid.dataset.fx = '1';
      $$('.kpi-card', grid).forEach((card, i) => {
        card.style.setProperty('--i', i);
        card.classList.add('fx-rise');
      });
      setTimeout(() => $$('.kpi-card', grid).forEach((c) => c.classList.remove('fx-rise')), 3200);
    });
  }

  /* ------------------------------------------------------ 3. Status changes */
  const seenStatus = new Map();
  const GOOD = /^(APPROVED|COMPLETED|ISSUED|ASSIGNED|ACTIVE)$/;
  const BAD = /^(REJECTED|CANCELLED)$/;

  function statusOf(pill) {
    const m = /\bstatus-([A-Z_]+)/.exec(pill.className);
    return m ? m[1] : null;
  }
  function pillKey(pill) {
    if (pill.id === 'drawerStatusBadge') return 'drawer:' + text(document.getElementById('drawerReqNumber'));
    const tr = pill.closest('tr');
    if (!tr || !tr.cells.length) return null;
    const panel = pill.closest('.view-panel');
    const first = text(tr.cells[0]);
    return first ? (panel ? panel.id : '') + ':' + first : null;
  }
  function scanStatus() {
    $$('.status-pill').forEach((pill) => {
      const status = statusOf(pill);
      const key = pillKey(pill);
      if (!status || !key) return;
      const prev = seenStatus.get(key);
      if (prev === status) return;
      seenStatus.set(key, status);
      if (seenStatus.size > 3000) seenStatus.delete(seenStatus.keys().next().value);
      if (!prev) return;                                  // first sighting: nothing changed
      const kind = GOOD.test(status) ? 'fx-status-good' : BAD.test(status) ? 'fx-status-bad' : 'fx-status-flip';
      pill.classList.remove('fx-status-good', 'fx-status-bad', 'fx-status-flip');
      void pill.offsetWidth;
      pill.classList.add(kind);
      setTimeout(() => pill.classList.remove(kind), 1500);
    });
  }

  /* --------------------------------------------------- 4. Submission moment */
  let celebrateEl = null;
  function celebrate(title, ref, note) {
    if (celebrateEl) celebrateEl.remove();
    const el = document.createElement('div');
    el.className = 'fx-celebrate';
    el.setAttribute('role', 'status');
    el.innerHTML = `
      <div class="fx-celebrate-card">
        <svg class="fx-tick" width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <circle class="fx-tick-ring" cx="32" cy="32" r="28"/>
          <path class="fx-tick-mark" d="M19 33.5l9.5 9.5L46 24"/>
        </svg>
        <div class="fx-celebrate-title"></div>
        ${ref ? '<div class="fx-celebrate-ref"></div>' : ''}
        <div class="fx-celebrate-note"></div>
      </div>`;
    el.querySelector('.fx-celebrate-title').textContent = title;
    if (ref) el.querySelector('.fx-celebrate-ref').textContent = ref;
    el.querySelector('.fx-celebrate-note').textContent = note;
    el.addEventListener('click', () => leave(el));
    document.body.appendChild(el);
    celebrateEl = el;
    setTimeout(() => leave(el), 2800);
  }
  function leave(el) {
    if (!el.isConnected || el.classList.contains('is-leaving')) return;
    el.classList.add('is-leaving');
    setTimeout(() => { el.remove(); if (celebrateEl === el) celebrateEl = null; }, 260);
  }
  function maybeCelebrate(msg) {
    if (/updated/i.test(msg)) return;
    if (!/(submitted successfully|created successfully|saved as draft)/i.test(msg)) return;
    if (/^(User|Task|Account|Pantry item|Delivery|ODC|Stationery item|Conference Room ')/i.test(msg)) return;
    const ref = (/\b[A-Z]{2,4}-\d{4}-\d{3,5}\b/.exec(msg) || [])[0] || '';
    const draft = /saved as draft/i.test(msg);
    celebrate(draft ? 'Draft saved' : 'Request submitted', ref, 'Track it any time under My Requests.');
  }
  function hookToast() {
    if (!window.State || State.__fxToast) return;
    const orig = State.showToast;
    State.showToast = function (message, type) {
      const out = orig.apply(this, arguments);
      try { if (type === 'success') maybeCelebrate(String(message)); } catch (e) {}
      return out;
    };
    State.__fxToast = true;
  }

  /* ----------------------------------------------- 5. New rows / removed rows */
  const tableSnap = new Map();
  const rowKey = (tr) => {
    if (tr.classList.contains('fx-ghost') || tr.cells.length < 2) return null;
    return text(tr.cells[0]) || null;
  };

  function scanRows() {
    $$('.view-panel.active table.data-table').forEach((table, ti) => {
      const tbody = table.tBodies[0];
      if (!tbody) return;
      const rows = Array.from(tbody.rows).filter((r) => rowKey(r) !== null);
      if (!rows.length || rows.length > 200) return;
      const id = table.closest('.view-panel').id + '|' + ti;
      const prev = tableSnap.get(id);
      if (prev && prev.tbody === tbody) return;           // untouched since last scan

      const keys = rows.map(rowKey);
      if (prev) {
        const added = keys.filter((k) => !prev.keys.includes(k));
        const removed = prev.keys.filter((k) => !keys.includes(k));
        if (!removed.length && added.length > 0 && added.length <= 3) {
          rows.forEach((r) => { if (added.includes(rowKey(r))) r.classList.add('fx-row-new'); });
          setTimeout(() => $$('.fx-row-new', tbody).forEach((r) => r.classList.remove('fx-row-new')), 2400);
        } else if (!added.length && removed.length > 0 && removed.length <= 2) {
          removed.forEach((k) => {
            const idx = prev.keys.indexOf(k);
            const h = prev.heights[idx];
            if (!h) return;
            const tr = document.createElement('tr');
            tr.className = 'fx-ghost';
            tr.setAttribute('aria-hidden', 'true');
            const td = document.createElement('td');
            td.colSpan = (table.tHead && table.tHead.rows[0]) ? table.tHead.rows[0].cells.length : 20;
            const box = document.createElement('div');
            box.className = 'fx-ghost-box';
            box.style.height = h + 'px';
            td.appendChild(box);
            tr.appendChild(td);
            const ref = rows.find((r) => prev.keys.indexOf(rowKey(r)) > idx) || null;
            tbody.insertBefore(tr, ref);
            requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add('is-collapsing')));
            setTimeout(() => tr.remove(), 420);
          });
        }
      }
      tableSnap.set(id, { tbody, keys, heights: rows.map((r) => r.offsetHeight) });
    });
  }

  /* ------------------------------------------------------- 6. Skeletons */
  const LOADING = /^(Loading|Aggregating)\b.{0,70}(\.\.\.|…)$/;
  function skeletonHtml() {
    return '<span class="fx-skel-bar is-title"></span>' +
      Array.from({ length: 5 }, (_, i) => `<span class="fx-skel-bar" style="--w:${[100, 92, 96, 84, 90][i]}%; --i:${i}"></span>`).join('');
  }
  function scanSkeletons() {
    $$('.view-panel div:not(:has(*)), #drawerBodyContent div:not(:has(*)), .um-loading').forEach((el) => {
      if (el.dataset.fxSkel) return;
      const t = text(el);
      if (!t || t.length > 90 || !LOADING.test(t)) return;
      el.dataset.fxSkel = '1';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-label', t);
      el.classList.add('fx-skel');
      el.innerHTML = skeletonHtml();
    });
  }

  /* ------------------------------------------------- 7. Drawer sections */
  function scanDrawer() {
    const body = document.getElementById('drawerBodyContent');
    if (!body) return;
    Array.from(body.children).forEach((child, i) => {
      if (child.dataset.fx || child.classList.contains('fx-skel')) return;
      child.dataset.fx = '1';
      child.style.setProperty('--i', Math.min(i, 9));
      child.classList.add('fx-sec');
    });
  }

  /* ------------------------------------------------------ 8. Notification bell */
  let lastUnread = null;
  function scanBell() {
    const badge = document.getElementById('notifBadge');
    if (!badge) return;
    const shown = badge.style.display !== 'none';
    const n = shown ? parseInt(text(badge), 10) || 0 : 0;
    if (lastUnread !== null && n > lastUnread) {
      const bell = document.getElementById('notifBellBtn');
      if (bell) { bell.classList.remove('fx-bell'); void bell.offsetWidth; bell.classList.add('fx-bell'); setTimeout(() => bell.classList.remove('fx-bell'), 1000); }
      badge.classList.remove('fx-bump'); void badge.offsetWidth; badge.classList.add('fx-bump');
    }
    lastUnread = n;
  }

  /* ------------------------------------------------- 9. Billing matrix */
  const NUM = /^([^\d-]*)(-?[\d,]*\.?\d+)(.*)$/s;
  function countTo(el) {
    const m = NUM.exec(text(el));
    if (!m) return;
    const target = parseFloat(m[2].replace(/,/g, ''));
    if (!isFinite(target) || target === 0) return;
    const decimals = (m[2].split('.')[1] || '').length;
    const grouped = m[2].includes(',') || m[1].includes('₹');
    const fmt = (v) => grouped
      ? v.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      : v.toFixed(decimals);
    const start = performance.now(), duration = 800;
    const frame = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      el.textContent = m[1] + fmt(target * eased) + m[3];
      if (t < 1) requestAnimationFrame(frame);
    };
    el.textContent = m[1] + fmt(0) + m[3];
    requestAnimationFrame(frame);
  }
  function scanMatrix() {
    const table = document.getElementById('projectBillingTable');
    if (!table || !table.tBodies[0]) return;
    const filter = document.getElementById('billingSearchInput');
    if (filter && filter.value) return;                    // typing a filter must not replay it
    const last = table.tBodies[0].rows[table.tBodies[0].rows.length - 1];
    if (!last || last.dataset.fx || !/TOTAL/i.test(text(last.cells[0]))) return;
    last.dataset.fx = '1';
    Array.from(last.cells).slice(2).forEach(countTo);
  }

  let hotCol = -1;
  function setHotColumn(table, idx) {
    if (idx === hotCol) return;
    hotCol = idx;
    $$('.fx-col-hot', table).forEach((c) => c.classList.remove('fx-col-hot'));
    if (idx < 0) return;
    Array.from(table.tBodies[0].rows).forEach((r) => { if (r.cells[idx]) r.cells[idx].classList.add('fx-col-hot'); });
  }
  document.addEventListener('mouseover', (e) => {
    const td = e.target.closest && e.target.closest('#projectBillingTable tbody td');
    const table = document.getElementById('projectBillingTable');
    if (!table) return;
    setHotColumn(table, td ? td.cellIndex : -1);
  });
  document.addEventListener('mouseleave', () => {
    const table = document.getElementById('projectBillingTable');
    if (table) setHotColumn(table, -1);
  }, true);

  /* -------------------------------------------------------- 12. Calendar */
  let calDir = '', calAt = 0;
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('#calPrevBtn, #calNextBtn');
    if (!b) return;
    calDir = b.id === 'calNextBtn' ? 'next' : 'prev';
    calAt = performance.now();
  }, true);

  function scanCalendar() {
    const grid = document.getElementById('calendarGridContainer');
    if (!grid) return;
    const view = grid.firstElementChild;
    if (view && !view.dataset.fxSlide) {
      view.dataset.fxSlide = '1';
      if (calDir && performance.now() - calAt < 2500) {
        view.classList.add(calDir === 'next' ? 'fx-slide-next' : 'fx-slide-prev');
        setTimeout(() => view.classList.remove('fx-slide-next', 'fx-slide-prev'), 500);
      }
    }
    $$('.calendar-event-pill:not([data-fx])', grid).forEach((pill, i) => {
      pill.dataset.fx = '1';
      pill.style.setProperty('--i', Math.min(i, 14));
      pill.classList.add('fx-pop');
    });
  }

  /* ----------------------------------------------------- 13. Quota bars */
  function updateQuota(bar) {
    const pct = parseFloat(bar.style.width) || 0;
    bar.classList.toggle('fx-q-warn', pct >= 80 && pct < 100);
    const full = pct >= 100;
    if (full && !bar.classList.contains('fx-q-full')) {
      bar.classList.add('fx-q-full', 'fx-q-pulse');
      setTimeout(() => bar.classList.remove('fx-q-pulse'), 900);
    } else if (!full) {
      bar.classList.remove('fx-q-full', 'fx-q-pulse');
    }
  }
  function scanQuota() {
    $$('#confQuotaBar:not([data-fx]), #panQuotaBar:not([data-fx])').forEach((bar) => {
      bar.dataset.fx = '1';
      bar.classList.add('fx-fill');
      updateQuota(bar);
      new MutationObserver(() => updateQuota(bar)).observe(bar, { attributes: true, attributeFilter: ['style'] });
    });
  }

  /* ------------------------------------------------------------- driver */
  let timer = null, lastRun = 0;
  function runAll() {
    scanSkeletons(); scanStatus(); scanRows(); scanDrawer();
    scanBell(); scanMatrix(); scanCalendar(); scanQuota();
  }
  // Throttled: count-up frames and typing mutate the DOM constantly
  function schedule() {
    if (timer) return;
    const wait = Math.max(16, 120 - (performance.now() - lastRun));
    timer = setTimeout(() => {
      timer = null;
      requestAnimationFrame(() => { lastRun = performance.now(); runAll(); });
    }, wait);
  }

  function init() {
    hookToast();
    if (window.State && State.subscribe) State.subscribe('viewChanged', () => tableSnap.clear());
    // KPI cards must be read the moment they render, before the count-up resets the numbers
    new MutationObserver(scanKpis).observe(document.body, { childList: true, subtree: true });
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    const badge = document.getElementById('notifBadge');
    if (badge) new MutationObserver(schedule).observe(badge, { attributes: true, attributeFilter: ['style'] });
    scanKpis();
    schedule();
  }

  /* 14. Buttons marked data-fx-click play their press animation (is-fx) for a second whenever they are clicked. */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('[data-fx-click]');
    if (!btn || btn.disabled) return;
    btn.classList.remove('is-fx');
    void btn.offsetWidth;                                  // restart the animation if it is clicked again
    btn.classList.add('is-fx');
    setTimeout(() => btn.classList.remove('is-fx'), 1000);
  });

  window.FX = { celebrate, countTo };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
