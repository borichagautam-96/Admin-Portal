/**
 * Corporate Admin Services Portal - Styled Date Picker
 *
 * Replaces the browser's native date calendar with a custom popup that
 * matches the portal design: month header with chevron buttons, Su-Sa
 * weekday row, muted adjacent-month days, outlined "today" circle, and a
 * Today / Clear footer.
 *
 * How it stays 100% compatible with all existing forms:
 *  - The original <input type="date"> is KEPT in the DOM with the same id,
 *    name, value format (YYYY-MM-DD), min, required attribute and inline
 *    onchange handler. It is visually hidden (1px, opacity 0) and still
 *    receives the value plus dispatched input/change events, so every
 *    piece of existing logic that reads getElementById('panDate').value
 *    keeps working unchanged.
 *  - A read-only companion input with the SAME classes displays the
 *    formatted date and opens the popup (mouse + keyboard).
 *  - A MutationObserver re-enhances date inputs created later (view
 *    re-renders, modals, wizard steps) so no date field is ever missed.
 */

const DatePickerComponent = {
  popup: null,
  real: null,     // the original <input type="date"> being edited
  disp: null,     // the visible companion input
  viewMonth: null, // Date whose month/year is displayed in the popup
  _scanTimer: null,
  _inited: false,

  init() {
    if (this._inited) return;
    this._inited = true;

    // Build the popup defensively: if it fails once (e.g. the page was only
    // half loaded), retry a few times instead of leaving native pickers up.
    try {
      this.buildPopup();
    } catch (e) {
      this._inited = false;
      setTimeout(() => this.init(), 700);
      return;
    }
    this.scan();

    // Forms/views re-render their markup: enhance any date input added later
    const mo = new MutationObserver(() => {
      clearTimeout(this._scanTimer);
      this._scanTimer = setTimeout(() => this.scan(), 30);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    // viewChanged re-scan. state.js loads before this file so State is
    // normally ready here; poll defensively in case it ever is not.
    if (window.State && State.subscribe) {
      State.subscribe('viewChanged', () => this.scan());
    } else {
      const subPoll = setInterval(() => {
        if (window.State && State.subscribe) {
          State.subscribe('viewChanged', () => this.scan());
          clearInterval(subPoll);
        }
      }, 400);
      setTimeout(() => clearInterval(subPoll), 20000);
    }

    // Watchdog: shortly after load, any date input still unenhanced means the
    // first pass missed it (half-loaded page, slow view render) - try again.
    setTimeout(() => {
      try {
        if (document.querySelector('input[type="date"]:not([data-dp-done])')) this.scan();
      } catch (e) { /* never let the watchdog break the page */ }
    }, 2000);
    setTimeout(() => {
      try {
        if (document.querySelector('input[type="date"]:not([data-dp-done])')) this.scan();
      } catch (e) { /* never let the watchdog break the page */ }
    }, 6000);

    // Permanent safety net 1: a light periodic re-scan. One querySelectorAll
    // every 700ms costs nothing when there is nothing to enhance, and it
    // guarantees late-rendered forms (slow machines, throttled tabs, a heavy
    // first load right after login) are picked up even if every event-based
    // mechanism above was missed.
    setInterval(() => {
      try {
        if (document.querySelector('input[type="date"]:not([data-dp-done])')) this.scan();
      } catch (e) { /* never break the page */ }
    }, 700);

    // Permanent safety net 2: enhance at the moment of interaction. If the
    // user ever clicks or tabs into a still-native date field, it is converted
    // in the capture phase BEFORE the browser can react, so the native picker
    // can never appear - whatever failed earlier (script timing, observers,
    // event races). The subsequent click re-targets to the new companion
    // (.dp-hidden-real is pointer-events:none) and opens the custom popup.
    const rescue = (e) => {
      try {
        const t = e.target;
        if (t && t.matches && t.matches('input[type="date"]:not([data-dp-done])')) this.scan();
      } catch (e2) { /* never break the page */ }
    };
    document.addEventListener('pointerdown', rescue, true);
    document.addEventListener('mousedown', rescue, true);
    document.addEventListener('focusin', rescue, true);

    // Dismiss on outside click / Escape / resize / scroll (anchored popup)
    document.addEventListener('mousedown', (e) => {
      if (!this.popup || this.popup.hidden) return;
      if (this.popup.contains(e.target)) return;
      if (this.disp && this.disp.contains(e.target)) return;
      this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close(true);
    });
    window.addEventListener('resize', () => this.close());
    window.addEventListener('scroll', () => this.close(), true);
  },

  /* ------------------------------------------------------------------ */
  /* Enhancement of native date inputs                                   */
  /* ------------------------------------------------------------------ */

  scan() {
    // Self-heal: rebuild the popup if it was lost (partial page load, cleanup)
    if (!this.popup || !document.body.contains(this.popup)) {
      try { this.buildPopup(); } catch (e) { /* keep scanning regardless */ }
    }
    document.querySelectorAll('input[type="date"]:not([data-dp-done])').forEach(i => this.enhance(i));
    // Keep companions in sync (covers programmatic .value assignments)
    document.querySelectorAll('input.dp-companion').forEach(d => { if (d._dpReal) this.syncDisplay(d); });
  },

  enhance(input) {
    input.setAttribute('data-dp-done', '1');

    const disp = document.createElement('input');
    disp.type = 'text';
    disp.readOnly = true;
    disp.className = (input.className || '').replace(/\bdp-hidden-real\b/g, '').trim() + ' dp-companion';
    disp.setAttribute('autocomplete', 'off');
    disp.setAttribute('placeholder', 'dd Mmm yyyy');
    disp.setAttribute('aria-label', input.getAttribute('aria-label') || input.getAttribute('name') || 'Choose date');
    disp.title = 'Click or press Enter to pick a date';
    input.insertAdjacentElement('afterend', disp);

    disp._dpReal = input;
    input._dpDisp = disp;

    // Visually hide the real input but keep it focusable/validatable
    input.classList.add('dp-hidden-real');
    input.tabIndex = -1;
    this.syncDisplay(disp);

    disp.addEventListener('click', () => this.open(input, disp));
    disp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === ' ') {
        e.preventDefault();
        this.open(input, disp);
      }
    });
    // Follow any external value changes
    input.addEventListener('change', () => this.syncDisplay(disp));
    input.addEventListener('input', () => this.syncDisplay(disp));
  },

  syncDisplay(disp) {
    const real = disp._dpReal;
    if (!real) return;
    disp.value = real.value ? this.formatDisplay(real.value) : '';
  },

  /* ------------------------------------------------------------------ */
  /* Popup                                                               */
  /* ------------------------------------------------------------------ */

  buildPopup() {
    const pop = document.createElement('div');
    pop.className = 'dp-popup';
    pop.id = 'datePickerPopup';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Choose date');
    pop.hidden = true;
    pop.innerHTML = `
      <div class="dp-header">
        <button type="button" class="dp-nav" data-dp-nav="-1" aria-label="Previous month">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <div class="dp-title" aria-live="polite"></div>
        <button type="button" class="dp-nav" data-dp-nav="1" aria-label="Next month">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
        </button>
      </div>
      <div class="dp-weekdays" aria-hidden="true">
        <span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span>
      </div>
      <div class="dp-days"></div>
      <div class="dp-footer">
        <div class="dp-quick">
          <button type="button" class="dp-chip dp-today-btn" data-quick="today">Today</button>
          <button type="button" class="dp-chip" data-quick="tomorrow">Tomorrow</button>
          <button type="button" class="dp-chip" data-quick="monday">Next Mon</button>
        </div>
        <button type="button" class="dp-clear-btn">Clear</button>
      </div>
    `;
    document.body.appendChild(pop);
    this.popup = pop;

    pop.addEventListener('click', (e) => {
      const nav = e.target.closest('[data-dp-nav]');
      if (nav) {
        this.viewMonth.setMonth(this.viewMonth.getMonth() + parseInt(nav.dataset.dpNav, 10));
        this.render();
        return;
      }
      const day = e.target.closest('.dp-day');
      if (day && !day.disabled) { this.select(day.dataset.date); return; }
      const chip = e.target.closest('[data-quick]');
      if (chip) {
        if (!chip.disabled) this.select(chip.dataset.date);
        return;
      }
      if (e.target.closest('.dp-clear-btn')) {
        this.setValue('');
        this.close(true);
      }
    });

    // Keyboard grid navigation
    pop.addEventListener('keydown', (e) => {
      const days = Array.from(pop.querySelectorAll('.dp-day:not(:disabled)'));
      const idx = days.indexOf(document.activeElement);
      if (idx < 0) return;
      let ni = null;
      if (e.key === 'ArrowRight') ni = Math.min(days.length - 1, idx + 1);
      else if (e.key === 'ArrowLeft') ni = Math.max(0, idx - 1);
      else if (e.key === 'ArrowDown') ni = Math.min(days.length - 1, idx + 7);
      else if (e.key === 'ArrowUp') ni = Math.max(0, idx - 7);
      else if (e.key === 'Home') ni = 0;
      else if (e.key === 'End') ni = days.length - 1;
      else if (e.key === 'PageDown') { e.preventDefault(); this.viewMonth.setMonth(this.viewMonth.getMonth() + 1); this.render(); return; }
      else if (e.key === 'PageUp') { e.preventDefault(); this.viewMonth.setMonth(this.viewMonth.getMonth() - 1); this.render(); return; }
      if (ni !== null && ni !== idx) {
        e.preventDefault();
        days.forEach(d => { d.tabIndex = -1; });
        days[ni].tabIndex = 0;
        days[ni].focus();
      }
    });
  },

  open(real, disp) {
    this.close(); // never stack two popups
    this.real = real;
    this.disp = disp;
    disp.setAttribute('aria-expanded', 'true');

    const v = real.value && /^\d{4}-\d{2}-\d{2}$/.test(real.value) ? real.value : '';
    this.viewMonth = v ? this.parse(v) : new Date();
    if (!v) {
      // Nearly at month end with nothing left to pick: open on the next month
      const min = real.getAttribute('min') || '';
      const left = this.selectableInMonth(this.viewMonth, min);
      if (min && left <= 3) this.viewMonth = new Date(this.viewMonth.getFullYear(), this.viewMonth.getMonth() + 1, 1);
    }

    const pop = this.popup;
    pop.hidden = false;
    this.render();
    this.position(disp);
    pop.classList.remove('dp-anim-in');
    void pop.offsetWidth;
    pop.classList.add('dp-anim-in');
  },

  position(disp) {
    const pop = this.popup;
    const r = disp.getBoundingClientRect();
    const w = pop.offsetWidth, h = pop.offsetHeight;
    let left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  },

  close(refocus) {
    if (!this.popup || this.popup.hidden) return;
    this.popup.hidden = true;
    if (this.disp) {
      this.disp.setAttribute('aria-expanded', 'false');
      if (refocus) this.disp.focus();
    }
    this.real = null;
    this.disp = null;
  },

  render() {
    const pop = this.popup;
    const m = this.viewMonth;
    pop.querySelector('.dp-title').textContent = m.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

    const todayIso = this.format(new Date());
    const value = (this.real && this.real.value) || '';
    const min = (this.real && this.real.getAttribute('min')) || '';

    const first = new Date(m.getFullYear(), m.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay()); // start at the Sunday of that week

    let html = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const iso = this.format(d);
      const cls = [
        'dp-day',
        d.getMonth() !== m.getMonth() ? 'other' : '',
        iso === todayIso ? 'dp-today' : '',
        iso === value ? 'dp-selected' : '',
        (d.getDay() === 0 || d.getDay() === 6) ? 'dp-weekend' : ''
      ].filter(Boolean).join(' ');
      const blocked = this.isBlocked(iso, min);
      html += `<button type="button" class="${esc(cls)}" data-date="${esc(iso)}" tabindex="-1"
        ${blocked ? 'disabled ' : ''}aria-label="${esc(d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}"
        ${iso === todayIso ? 'aria-current="date"' : ''}>${esc(d.getDate())}</button>`;
    }
    const daysEl = pop.querySelector('.dp-days');
    daysEl.innerHTML = html;
    this.updateQuick(min);

    // Roving focus: start on the selected day, else today, else first day
    const focusEl = daysEl.querySelector('.dp-selected:not(:disabled)')
      || daysEl.querySelector('.dp-today:not(:disabled)')
      || daysEl.querySelector('.dp-day:not(:disabled)');
    if (focusEl) { focusEl.tabIndex = 0; focusEl.focus({ preventScroll: true }); }
  },

  selectableInMonth(m, min) {
    const last = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    let n = 0;
    for (let d = new Date(m.getFullYear(), m.getMonth(), 1), i = 0; i < last; i++, d.setDate(d.getDate() + 1)) {
      if (!this.isBlocked(this.format(d), min) && this.format(d) >= this.format(new Date())) n++;
    }
    return n;
  },

  updateQuick(min) {
    const t = new Date();
    const tomorrow = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
    const monday = new Date(t.getFullYear(), t.getMonth(), t.getDate() + (((8 - t.getDay()) % 7) || 7));
    const map = { today: t, tomorrow, monday };
    this.popup.querySelectorAll('[data-quick]').forEach(btn => {
      const iso = this.format(map[btn.dataset.quick]);
      btn.dataset.date = iso;
      btn.disabled = this.isBlocked(iso, min);
      btn.title = this.formatDisplay(iso);
    });
  },

  select(iso) {
    this.setValue(iso);
    this.close(true);
  },

  setValue(iso) {
    if (!this.real) return;
    this.real.value = iso;
    this.real.dispatchEvent(new Event('input', { bubbles: true }));
    this.real.dispatchEvent(new Event('change', { bubbles: true })); // fires inline onchange handlers
    if (this.disp) this.syncDisplay(this.disp);
  },

  isBlocked(iso, min) {
    const m = min || (this.real && this.real.getAttribute('min')) || '';
    return !!m && iso < m; // ISO strings compare correctly as strings
  },

  /* ------------------------------------------------------------------ */
  /* Date helpers (local-timezone safe)                                  */
  /* ------------------------------------------------------------------ */

  parse(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  },

  format(dt) {
    const p = n => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
  },

  formatDisplay(iso) {
    try {
      return this.parse(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
    } catch (e) {
      return iso;
    }
  }
};

window.DatePickerComponent = DatePickerComponent;

document.addEventListener('DOMContentLoaded', () => DatePickerComponent.init());
if (document.readyState !== 'loading') DatePickerComponent.init();
