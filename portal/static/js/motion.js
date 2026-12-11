/**
 * Motion layer: behaviours CSS alone can't do.
 *  - KPI numbers count up when a view renders
 *  - buttons that disable themselves right after a click show a spinner
 *  - failed validation shakes the first empty required field
 * Everything is skipped under prefers-reduced-motion.
 */
(function () {
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return;

  /* ---------- KPI count-up ---------- */
  const NUM = /^([^\d-]*)(-?[\d,]*\.?\d+)(.*)$/s;

  function countUp(el) {
    el.dataset.counted = '1';
    const text = el.textContent.trim();
    const m = NUM.exec(text);
    if (!m) return;
    const target = parseFloat(m[2].replace(/,/g, ''));
    if (!isFinite(target) || target === 0) return;
    const decimals = (m[2].split('.')[1] || '').length;
    const grouped = m[2].includes(',');
    const fmt = (v) => grouped
      ? v.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      : v.toFixed(decimals);
    const duration = 700;
    const start = performance.now();
    function frame(now) {
      const t = Math.min(1, (now - start) / duration);
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      el.textContent = m[1] + fmt(target * eased) + m[3];
      if (t < 1) requestAnimationFrame(frame);
    }
    el.textContent = m[1] + fmt(0) + m[3];
    requestAnimationFrame(frame);
  }

  let scheduled = false;
  function scanKpis() {
    scheduled = false;
    document.querySelectorAll('.kpi-value:not([data-counted])').forEach(countUp);
  }
  function scheduleScan() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(scanKpis);
  }

  /* ---------- Loading buttons ---------- */
  let lastClicked = null;
  let lastClickAt = 0;
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button.btn');
    if (b) { lastClicked = b; lastClickAt = performance.now(); }
  }, true);

  function watchDisabled(mutations) {
    for (const mu of mutations) {
      if (mu.type !== 'attributes' || mu.attributeName !== 'disabled') continue;
      const b = mu.target;
      if (!(b instanceof HTMLButtonElement) || !b.classList.contains('btn')) continue;
      if (b.disabled) {
        if (b === lastClicked && performance.now() - lastClickAt < 1500) b.classList.add('is-loading');
      } else {
        b.classList.remove('is-loading');
      }
    }
  }

  /* ---------- Validation shake ---------- */
  function shakeFirstEmptyRequired(scrollTo) {
    const root = document.querySelector('.view-panel.active') || document;
    let target = null;
    for (const star of root.querySelectorAll('.required')) {
      const box = star.closest('.form-group, .form-field, .form-row, div');
      const input = box && box.querySelector('input:not([type=hidden]), select, textarea');
      if (input && !input.value) { target = input; break; }
    }
    if (!target) return;
    // Date/time fields keep their real input hidden; shake the visible companion
    target = target._dpDisp || target._tpDisp || target;
    if (scrollTo && target.scrollIntoView) {
      const r = target.getBoundingClientRect();
      if (r.top < 80 || r.bottom > window.innerHeight - 40) target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    target.classList.remove('field-shake');
    void target.offsetWidth;
    target.classList.add('field-shake');
    target.addEventListener('animationend', () => target.classList.remove('field-shake'), { once: true });
  }

  function hookToast() {
    if (!window.State || State.__motionToast) return false;
    const orig = State.showToast;
    State.showToast = function (message, type) {
      if (type === 'error') shakeFirstEmptyRequired(/\b(please|required|must|enter|select|specify)\b/i.test(String(message)));
      return orig.apply(this, arguments);
    };
    State.__motionToast = true;
    return true;
  }


  /* ---------- Page-change choreography ----------
   * After a section change, whatever lands in the panel (the loading
   * placeholder, then the real content once data arrives) eases in block
   * by block instead of popping. Limited to the first 1.5s after navigating
   * so filters and in-page re-renders never replay it. */
  let lastNav = 0;
  const swaps = new WeakMap();

  function playSwap(panel) {
    // Headers stay static: they render instantly, the rest still cascades.
    const kids = Array.from(panel.children).slice(0, 8)
      .filter((el) => !el.classList.contains('page-header'));
    kids.forEach((el, i) => {
      el.classList.remove('lt-in');
      el.style.setProperty('--i', i);
    });
    void panel.offsetWidth;
    kids.forEach((el) => el.classList.add('lt-in'));
    setTimeout(() => kids.forEach((el) => el.classList.remove('lt-in')), 1000);
  }

  function watchPanels() {
    document.querySelectorAll('.view-panel').forEach((panel) => {
      new MutationObserver(() => {
        if (performance.now() - lastNav > 1500) return;
        if (!panel.classList.contains('active')) return;
        const n = (swaps.get(panel) || 0) + 1;
        if (n > 2) return;
        swaps.set(panel, n);
        playSwap(panel);
      }).observe(panel, { childList: true });
    });
    if (window.State && State.subscribe) {
      State.subscribe('viewChanged', () => {
        lastNav = performance.now();
        document.querySelectorAll('.view-panel').forEach((p) => swaps.delete(p));
      });
    }
  }


  /* ---------- Sidebar intro on sign-in ----------
   * Brand, then every nav entry, then the user card, top to bottom. */
  window.playSidebarIntro = function () {
    const side = document.getElementById('appSidebar');
    if (!side) return;
    const items = [
      side.querySelector('.sidebar-header'),
      ...Array.from(side.querySelectorAll('.sidebar-nav > :not(.nav-active-indicator):not(.glass-pill)')),
      side.querySelector('.sidebar-footer')
    ].filter(Boolean);
    items.forEach((el, i) => el.style.setProperty('--i', i));
    side.classList.remove('sidebar-intro');
    void side.offsetWidth;
    side.classList.add('sidebar-intro');
    clearTimeout(window.__sidebarIntroTimer);
    window.__sidebarIntroTimer = setTimeout(() => side.classList.remove('sidebar-intro'), 400 + items.length * 55 + 500);
  };

  /* ---------- Quantity steppers (+ / -) ----------
   * The pressed button squashes and flashes, the number rolls in from the
   * direction of the change, a small +1 / -1 chip floats off, and the control
   * keeps an accent while the quantity is above zero. */
  function setupQuantity() {
    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest && ev.target.closest('.qty-btn');
      if (!btn || btn.disabled) return;
      const ctl = btn.closest('.quantity-control');
      const input = ctl && ctl.querySelector('.qty-input');
      if (!input) return;
      const before = input.value;
      const isPlus = /[+\u002B]/.test(btn.textContent);

      btn.classList.remove('qty-press'); void btn.offsetWidth; btn.classList.add('qty-press');

      // the handler has run by the next frame; compare to see whether it was accepted
      requestAnimationFrame(() => {
        const after = ctl.querySelector('.qty-input');
        if (!after) return;                       // the view was re-rendered; nothing to animate
        syncQty(ctl, after);
        if (after.value === before) {             // rejected (limit reached): nudge instead
          ctl.classList.remove('qty-denied'); void ctl.offsetWidth; ctl.classList.add('qty-denied');
          return;
        }
        after.classList.remove('qty-roll-up', 'qty-roll-down'); void after.offsetWidth;
        after.classList.add(isPlus ? 'qty-roll-up' : 'qty-roll-down');
        const chip = document.createElement('span');
        chip.className = 'qty-chip ' + (isPlus ? 'is-up' : 'is-down');
        chip.textContent = isPlus ? '+1' : '\u22121';
        ctl.appendChild(chip);
        setTimeout(() => chip.remove(), 700);
        const card = ctl.closest('.service-card, .pantry-item-card, .item-card') || ctl.parentElement;
        if (card) { card.classList.remove('qty-card-flash'); void card.offsetWidth; card.classList.add('qty-card-flash'); }
      });
    }, true);

    const syncQty = (ctl, input) => ctl.classList.toggle('has-qty', Number(input.value) > 0);
    const scanQty = () => document.querySelectorAll('.quantity-control').forEach((c) => {
      const i = c.querySelector('.qty-input');
      if (i) syncQty(c, i);
    });
    new MutationObserver(scanQty).observe(document.body, { childList: true, subtree: true });
    scanQty();
  }

  function init() {
    setupQuantity();
    const content = document.querySelector('.app-content');
    if (content) new MutationObserver(scheduleScan).observe(content, { childList: true, subtree: true });
    new MutationObserver(watchDisabled).observe(document.body, { attributes: true, attributeFilter: ['disabled'], subtree: true });
    hookToast();
    watchPanels();
    scheduleScan();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
