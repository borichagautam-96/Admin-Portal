/**
 * Corporate Admin Services Portal - Digital Time Picker
 *
 * Replaces the browser's native time dropdown with a compact popup that
 * matches the portal design: a preview row (pending time + clock icon),
 * three scrollable columns (HOUR 01-12, MINUTE 00-59, PERIOD AM/PM) and a
 * Cancel / Done footer. Selected pill = flat teal (var(--primary)) with
 * white text, pale-teal hover for the rest.
 *
 * How it stays 100% compatible with every existing form:
 *  - The original <input type="time"> is KEPT in the DOM with the same id,
 *    value format (HH:MM, 24-hour), min, max, required attribute and inline
 *    onchange handler. It is visually hidden (shared .dp-hidden-real styles,
 *    see calendar.css) and only receives a new value + dispatched
 *    input/change events when the popup closes WITH an actual selection
 *    ("Done" or clicking outside after picking). Opening the popup alone
 *    never commits anything - the default shown for an empty field is only
 *    a preview until the user actively chooses something.
 *  - A read-only companion input with the SAME classes shows the time as
 *    "hh:mm AM/PM" and opens the popup (mouse + keyboard).
 *  - Cancel / Escape simply re-displays the untouched original value
 *    (nothing was written, so nothing can be "accidentally changed").
 *  - A MutationObserver re-enhances time inputs created later (view
 *    re-renders, wizard steps, modals) so no time field is ever missed.
 *  - min/max attributes and the Start/End pairings are honored by disabling
 *    out-of-range options. The existing submit-time validations (e.g.
 *    "End time must be after Start time.") remain the final authority -
 *    no new blocking logic is added, values stay in native HH:MM format.
 *
 * The conference-room timetable slot selection is a separate mechanism
 * (buttons, not inputs) and is intentionally untouched by this component.
 */

const TimePickerComponent = {
  popup: null,
  real: null,      // the original <input type="time"> being edited
  disp: null,      // the visible companion input
  pending: null,   // {h: 1-12, m: 0-59, p: 'AM'|'PM'} chosen inside the popup
  dirty: false,    // user actively clicked an option (guards premature commits)
  bounds: { min: '', max: '' },
  _closing: false,
  _hideTimer: null,
  _scanTimer: null,
  _inited: false,

  // Start -> End field pairings used for the "End >= Start on the same
  // booking date" guard. All these forms are single-date requests, so
  // start/end always refer to the same booking date.
  PAIRS: {
    ivEndTime: 'ivStartTime',
    foEndTime: 'foStartTime',
    panEndTime: 'panStartTime',
    fat_end_time: 'fat_start_time'
  },

  COMMON_MINUTES: [0, 15, 30, 45],
  SLOT_STEP: 15, // minutes between quick-pick times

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

    // Forms/views re-render their markup: enhance any time input added later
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

    // Watchdog: shortly after load, any time input still unenhanced means the
    // first pass missed it (half-loaded page, slow view render) - try again.
    setTimeout(() => {
      try {
        if (document.querySelector('input[type="time"]:not([data-tp-done])')) this.scan();
      } catch (e) { /* never let the watchdog break the page */ }
    }, 2000);
    setTimeout(() => {
      try {
        if (document.querySelector('input[type="time"]:not([data-tp-done])')) this.scan();
      } catch (e) { /* never let the watchdog break the page */ }
    }, 6000);

    // Permanent safety net 1: a light periodic re-scan. One querySelectorAll
    // every 700ms costs nothing when there is nothing to enhance, and it
    // guarantees late-rendered forms (slow machines, throttled tabs, a heavy
    // first load right after login) are picked up even if every event-based
    // mechanism above was missed.
    setInterval(() => {
      try {
        if (document.querySelector('input[type="time"]:not([data-tp-done])')) this.scan();
      } catch (e) { /* never break the page */ }
    }, 700);

    // Permanent safety net 2: enhance at the moment of interaction. If the
    // user ever clicks or tabs into a still-native time field, it is converted
    // in the capture phase BEFORE the browser can react, so the native picker
    // can never appear - whatever failed earlier (script timing, observers,
    // event races). The subsequent click re-targets to the new companion
    // (.dp-hidden-real is pointer-events:none) and opens the custom popup.
    const rescue = (e) => {
      try {
        const t = e.target;
        if (t && t.matches && t.matches('input[type="time"]:not([data-tp-done])')) this.scan();
      } catch (e2) { /* never break the page */ }
    };
    document.addEventListener('pointerdown', rescue, true);
    document.addEventListener('mousedown', rescue, true);
    document.addEventListener('focusin', rescue, true);

    // Dismiss on outside click (accepts a pending selection), Escape (cancels)
    document.addEventListener('mousedown', (e) => {
      if (!this.isOpen()) return;
      if (this.popup.contains(e.target)) return;      // clicks inside the popup
      if (this.disp && this.disp.contains(e.target)) return; // field itself toggles
      this.close(true, false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close(false, true);
    });
    window.addEventListener('resize', () => this.close(true, false));
    // Close when the PAGE scrolls (popup is anchored). Scrolls inside the
    // popup's own columns must keep it open.
    window.addEventListener('scroll', (e) => {
      if (!this.isOpen()) return;
      if (e.target && this.popup.contains(e.target)) return;
      this.close(true, false);
    }, true);
  },

  isOpen() {
    return !!this.popup && (!this.popup.hidden || this._closing);
  },

  /* ------------------------------------------------------------------ */
  /* Enhancement of native time inputs                                   */
  /* ------------------------------------------------------------------ */

  scan() {
    // Self-heal: rebuild the popup if it was lost (partial page load, cleanup)
    if (!this.popup || !document.body.contains(this.popup)) {
      try { this.buildPopup(); } catch (e) { /* keep scanning regardless */ }
    }
    document.querySelectorAll('input[type="time"]:not([data-tp-done])').forEach(i => this.enhance(i));
    // Keep companions in sync (covers programmatic .value assignments),
    // except the one currently being edited - it shows the pending preview.
    document.querySelectorAll('input.tp-companion').forEach(d => {
      if (d._tpReal && d !== this.disp) this.syncDisplay(d);
    });
  },

  enhance(input) {
    input.setAttribute('data-tp-done', '1');

    const disp = document.createElement('input');
    disp.type = 'text';
    disp.readOnly = true;
    disp.className = (input.className || '').replace(/\btp-hidden-real\b/g, '').trim() + ' tp-companion';
    disp.setAttribute('autocomplete', 'off');
    disp.setAttribute('placeholder', 'hh:mm AM/PM');
    disp.setAttribute('aria-haspopup', 'dialog');
    disp.setAttribute('aria-expanded', 'false');
    disp.setAttribute('aria-label', input.getAttribute('aria-label') || input.getAttribute('name') || input.id || 'Choose time');
    disp.title = 'Click or press Enter to pick a time';
    input.insertAdjacentElement('afterend', disp);

    disp._tpReal = input;
    input._tpDisp = disp;

    // Visually hide the real input but keep it in the DOM (id, value,
    // min/max, required, onchange all preserved)
    input.classList.add('dp-hidden-real'); // shared 1px/opacity-0 styles in calendar.css
    input.tabIndex = -1;
    this.syncDisplay(disp);

    disp.addEventListener('click', () => this.handleActivate(input, disp));
    disp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === ' ') {
        e.preventDefault();
        this.handleActivate(input, disp);
      }
    });
    // Follow any external value changes (inline onchange handlers may
    // clamp the value, e.g. ConferenceComponent.updateMealTime)
    input.addEventListener('change', () => this.syncDisplay(disp));
    input.addEventListener('input', () => this.syncDisplay(disp));
  },

  // Clicking/pressing the field while its popup is open toggles it closed
  // (accepting a pending selection, like clicking outside)
  handleActivate(input, disp) {
    if (this.isOpen() && this.real === input) this.close(true, true);
    else this.open(input, disp);
  },

  syncDisplay(disp) {
    const real = disp._tpReal;
    if (!real) return;
    disp.value = real.value ? this.formatDisplay(real.value) : '';
  },

  /* ------------------------------------------------------------------ */
  /* Popup                                                               */
  /* ------------------------------------------------------------------ */

  buildPopup() {
    const hoursHtml = [];
    for (let h = 1; h <= 12; h++) {
      hoursHtml.push(`<button type="button" role="option" class="tp-opt" data-h="${esc(h)}" tabindex="-1" aria-selected="false">${esc(this.pad(h))}</button>`);
    }
    const minutesHtml = [];
    for (let m = 0; m < 60; m++) {
      const common = this.COMMON_MINUTES.includes(m) ? ' is-common' : '';
      minutesHtml.push(`<button type="button" role="option" class="tp-opt${esc(common)}" data-m="${esc(m)}" tabindex="-1" aria-selected="false">${esc(this.pad(m))}</button>`);
    }

    const slotsHtml = [];
    for (let t = 0; t < 24 * 60; t += this.SLOT_STEP) {
      const v = `${this.pad(Math.floor(t / 60))}:${this.pad(t % 60)}`;
      slotsHtml.push(`<button type="button" role="option" class="tp-slot" data-v="${esc(v)}" tabindex="-1" aria-selected="false">${esc(this.formatDisplay(v))}</button>`);
    }

    const slotListHtml = slotsHtml.join('');
    const hourListHtml = hoursHtml.join('');
    const minuteListHtml = minutesHtml.join('');

    const pop = document.createElement('div');
    pop.className = 'tp-popup';
    pop.id = 'timePickerPopup';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'false');
    pop.setAttribute('aria-label', 'Choose time');
    pop.hidden = true;
    pop.innerHTML = `
      <div class="tp-preview">
        <span class="tp-preview-time" aria-live="polite"></span>
        <svg class="tp-preview-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>
        </svg>
      </div>
      <div class="tp-slots" role="listbox" aria-label="Time">${slotListHtml}</div>
      <div class="tp-cols">
        <div class="tp-col" data-col="h">
          <div class="tp-col-label">Hour</div>
          <div class="tp-scroll" role="listbox" aria-label="Hour" aria-orientation="vertical">${hourListHtml}</div>
        </div>
        <div class="tp-col" data-col="m">
          <div class="tp-col-label">Minute</div>
          <div class="tp-scroll" role="listbox" aria-label="Minute" aria-orientation="vertical">${minuteListHtml}</div>
        </div>
        <div class="tp-col" data-col="p">
          <div class="tp-col-label">Period</div>
          <div class="tp-scroll" role="listbox" aria-label="Period" aria-orientation="vertical">
            <button type="button" role="option" class="tp-opt" data-p="AM" tabindex="-1" aria-selected="false">AM</button>
            <button type="button" role="option" class="tp-opt" data-p="PM" tabindex="-1" aria-selected="false">PM</button>
          </div>
        </div>
      </div>
      <div class="tp-footer">
        <button type="button" class="tp-cancel-btn">Cancel</button>
        <button type="button" class="tp-custom-btn">Custom time…</button>
        <button type="button" class="tp-back-btn">← Time list</button>
        <button type="button" class="tp-done-btn">Done</button>
      </div>
    `;
    document.body.appendChild(pop);
    this.popup = pop;

    pop.addEventListener('click', (e) => {
      const slot = e.target.closest('.tp-slot');
      if (slot) {
        if (!slot.disabled) this.pickSlot(slot.dataset.v);
        return;
      }
      if (e.target.closest('.tp-custom-btn')) { this.setMode('custom'); return; }
      if (e.target.closest('.tp-back-btn')) { this.setMode('slots'); return; }
      const opt = e.target.closest('.tp-opt');
      if (opt) {
        if (!opt.disabled) this.selectOption(opt);
        return;
      }
      if (e.target.closest('.tp-done-btn')) { this.close(true, true); return; }
      if (e.target.closest('.tp-cancel-btn')) { this.close(false, true); return; }
    });

    // Keyboard navigation across the three columns
    pop.addEventListener('keydown', (e) => {
      const slotEl = e.target.closest && e.target.closest('.tp-slot');
      if (slotEl) {
        const grid = slotEl.parentElement;
        const list = Array.from(grid.querySelectorAll('.tp-slot:not(:disabled)'));
        const idx = list.indexOf(slotEl);
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3, PageDown: 12, PageUp: -12 }[e.key];
        let next = null;
        if (step != null) next = list[Math.max(0, Math.min(list.length - 1, idx + step))];
        else if (e.key === 'Home') next = list[0];
        else if (e.key === 'End') next = list[list.length - 1];
        if (next) {
          e.preventDefault();
          list.forEach(b => { b.tabIndex = -1; });
          next.tabIndex = 0;
          next.focus({ preventScroll: true });
          this.ensureVisible(grid, next, true);
        }
        return;
      }
      const opt = e.target.closest && e.target.closest('.tp-opt');
      if (!opt) return; // footer buttons keep native Enter/Space behavior
      const scroll = opt.closest('.tp-scroll');
      const col = opt.closest('.tp-col');
      const enabled = () => Array.from(scroll.querySelectorAll('.tp-opt:not(:disabled)'));
      const focusAt = (list, i) => {
        const el = list[Math.max(0, Math.min(list.length - 1, i))];
        if (el) { el.focus(); this.ensureVisible(scroll, el, true); }
      };

      switch (e.key) {
        case 'ArrowDown':
        case 'ArrowUp': {
          e.preventDefault();
          const list = enabled();
          const idx = list.indexOf(opt);
          if (idx < 0) focusAt(list, 0);
          else focusAt(list, idx + (e.key === 'ArrowDown' ? 1 : -1));
          break;
        }
        case 'ArrowRight':
        case 'ArrowLeft': {
          e.preventDefault();
          const cols = Array.from(pop.querySelectorAll('.tp-col'));
          const ncol = cols[cols.indexOf(col) + (e.key === 'ArrowRight' ? 1 : -1)];
          if (ncol) {
            const ns = ncol.querySelector('.tp-scroll');
            const t = ns.querySelector('.tp-opt.is-selected:not(:disabled)') || ns.querySelector('.tp-opt:not(:disabled)');
            if (t) { t.focus(); this.ensureVisible(ns, t, true); }
          }
          break;
        }
        case 'Home':
          e.preventDefault(); focusAt(enabled(), 0); break;
        case 'End': {
          e.preventDefault();
          const list = enabled(); focusAt(list, list.length - 1);
          break;
        }
        case 'PageDown':
        case 'PageUp': {
          e.preventDefault();
          const list = enabled();
          const idx = list.indexOf(opt);
          focusAt(list, (idx < 0 ? 0 : idx) + (e.key === 'PageDown' ? 5 : -5));
          break;
        }
      }
    });
  },

  open(real, disp) {
    if (!this.popup) return;
    clearTimeout(this._hideTimer);
    // Switching to another time field while one is open: accept the
    // previous pending selection, then reuse the same popup element
    if (this.real && this.real !== real) this.close(true, false);
    clearTimeout(this._hideTimer);
    this._closing = false;
    this.popup.classList.remove('tp-anim-out');
    this.popup.style.pointerEvents = '';

    this.real = real;
    this.disp = disp;
    this.dirty = false;
    this.bounds = this.boundsFor(real);

    // Initialize from the current value, or a sensible default (now,
    // clamped into min/max) that is NOT committed until the user picks
    const v = real.value && /^\d{1,2}:\d{2}$/.test(real.value)
      ? this.parse(real.value)
      : this.clampDefault(this.parse(this.nowKey()));
    this.pending = v;

    disp.setAttribute('aria-expanded', 'true');
    this.popup.hidden = false;
    this.setMode('slots', true);

    // Entrance: fade in + 6px rise, 180ms (scoped to no-preference)
    this.popup.classList.remove('tp-anim-in');
    void this.popup.offsetWidth; // force reflow so the animation restarts
    this.popup.classList.add('tp-anim-in');

    this.focusInitial();
  },

  /* Quick-pick list (default) or the hour / minute / period wheel ("Custom time") */
  setMode(mode, opening) {
    const pop = this.popup;
    if (!pop || !this.real) return;
    const custom = mode === 'custom';
    pop.classList.toggle('tp-mode-custom', custom);

    if (custom) {
      this.render(); // wheel columns + live preview
      pop.querySelectorAll('.tp-col').forEach(col => {
        const sc = col.querySelector('.tp-scroll');
        this.ensureVisible(sc, sc.querySelector('.tp-opt.is-selected') || sc.querySelector('.tp-opt'), false);
      });
    } else {
      this.renderSlots();
    }
    this.position(this.disp);
    if (!opening) this.focusInitial();
  },

  renderSlots() {
    const pop = this.popup, b = this.bounds, grid = pop.querySelector('.tp-slots');
    const cur = this.real.value && /^\d{1,2}:\d{2}$/.test(this.real.value) ? this.real.value.padStart(5, '0') : '';

    grid.querySelectorAll('.tp-slot.is-extra').forEach(el => el.remove());
    const slots = Array.from(grid.querySelectorAll('.tp-slot'));

    // A stored time that is not on the 15-minute grid (e.g. 09:31) gets its own entry
    if (cur && !slots.some(el => el.dataset.v === cur)) {
      const extra = document.createElement('button');
      extra.type = 'button';
      extra.className = 'tp-slot is-extra';
      extra.setAttribute('role', 'option');
      extra.dataset.v = cur;
      extra.textContent = this.formatDisplay(cur);
      const before = slots.find(el => el.dataset.v > cur);
      grid.insertBefore(extra, before || null);
      slots.push(extra);
    }

    const all = Array.from(grid.querySelectorAll('.tp-slot'));
    all.forEach(el => {
      const sel = el.dataset.v === cur;
      el.classList.toggle('is-selected', sel);
      el.setAttribute('aria-selected', sel ? 'true' : 'false');
      el.disabled = !this.inBounds(el.dataset.v, b) && !sel;
      el.tabIndex = -1;
    });

    // Landing spot: the current value, else the allowed time nearest to now
    let target = all.find(el => el.classList.contains('is-selected'));
    if (!target) {
      const want = this.valueKey(this.clampDefault(this.parse(this.nowKey())));
      target = all.find(el => !el.disabled && el.dataset.v >= want) || all.find(el => !el.disabled);
    }
    if (target) { target.tabIndex = 0; this.ensureVisible(grid, target, false); }

    pop.querySelector('.tp-preview-time').textContent = cur ? this.formatDisplay(cur) : 'Select a time';
  },

  pickSlot(v) {
    this.pending = this.parse(v);
    this.dirty = true;
    this.close(true, true);
  },

  close(commit, refocus) {
    if (!this.popup || this.popup.hidden || this._closing) return;

    // Commit only when the user actually chose something (commit=true).
    // Cancel/non-commit re-displays the untouched original value - it was
    // never written, so nothing can be lost or changed accidentally.
    if (commit && this.dirty && this.real) this.commit();
    if (this.disp) this.syncDisplay(this.disp); // always end on the real value

    const disp = this.disp;
    this.real = null;
    this.disp = null;
    this.dirty = false;
    if (disp) disp.setAttribute('aria-expanded', 'false');

    // Fade out, but never delay the form: pointer-events are disabled
    // immediately so the very next click reaches the page underneath
    this._closing = true;
    this.popup.style.pointerEvents = 'none';
    this.popup.classList.remove('tp-anim-in');
    this.popup.classList.add('tp-anim-out');
    clearTimeout(this._hideTimer);
    this._hideTimer = setTimeout(() => this.finishHide(), 130);

    if (refocus && disp && disp.isConnected) disp.focus({ preventScroll: true });
  },

  finishHide() {
    this.popup.hidden = true;
    this.popup.classList.remove('tp-anim-out');
    this.popup.style.pointerEvents = '';
    this._closing = false;
  },

  position(disp) {
    const pop = this.popup;
    const r = disp.getBoundingClientRect();
    const w = pop.offsetWidth, h = pop.offsetHeight;
    let left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6); // flip above
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  },

  /* ------------------------------------------------------------------ */
  /* Selection + rendering                                               */
  /* ------------------------------------------------------------------ */

  selectOption(opt) {
    const col = opt.closest('.tp-col').dataset.col;
    if (col === 'h') this.pending.h = +opt.dataset.h;
    else if (col === 'm') this.pending.m = +opt.dataset.m;
    else this.pending.p = opt.dataset.p;

    this.dirty = true; // an active choice - now a close may commit
    this.clampPending(); // keep the pending time valid after hour/period changes
    this.render();

    const scroll = opt.closest('.tp-scroll');
    const selected = scroll.querySelector('.tp-opt.is-selected');
    if (selected) this.ensureVisible(scroll, selected, true);
  },

  render() {
    const pd = this.pending, b = this.bounds;
    if (!pd || !this.popup) return;

    const text = this.formatDisplay(this.valueKey(pd));
    this.popup.querySelector('.tp-preview-time').textContent = text;
    // The field itself shows the pending selection live; the real input is
    // only written on a committing close (Done / outside click)
    if (this.disp) this.disp.value = text;

    const apply = (selector, isEnabled, isSelected) => {
      this.popup.querySelectorAll(selector).forEach(btn => {
        const sel = isSelected(btn);
        const en = isEnabled(btn);
        btn.classList.toggle('is-selected', sel);
        btn.setAttribute('aria-selected', sel ? 'true' : 'false');
        btn.disabled = !en;
      });
    };

    apply('[data-h]', b2 => this.hourEnabled(+b2.dataset.h, pd.p, b), b2 => +b2.dataset.h === pd.h);
    apply('[data-m]', b2 => this.minuteEnabled(pd.h, +b2.dataset.m, pd.p, b), b2 => +b2.dataset.m === pd.m);
    apply('[data-p]', b2 => this.periodEnabled(b2.dataset.p, b), b2 => b2.dataset.p === pd.p);

    // Roving tabindex per column (selected if focusable, else first enabled)
    this.popup.querySelectorAll('.tp-col').forEach(col => {
      const target = col.querySelector('.tp-opt.is-selected:not(:disabled)')
        || col.querySelector('.tp-opt:not(:disabled)');
      col.querySelectorAll('.tp-opt').forEach(btn => { btn.tabIndex = -1; });
      if (target) target.tabIndex = 0;
    });
  },

  focusInitial() {
    if (!this.popup.classList.contains('tp-mode-custom')) {
      const t = this.popup.querySelector('.tp-slot[tabindex="0"]');
      if (t) t.focus({ preventScroll: true });
      return;
    }
    const col = this.popup.querySelector('.tp-col[data-col="h"] .tp-scroll');
    const target = col.querySelector('.tp-opt[tabindex="0"]');
    if (target) target.focus({ preventScroll: true });
  },

  ensureVisible(scroll, item, smooth) {
    if (!scroll || !item) return;
    const top = Math.max(0, item.offsetTop - (scroll.clientHeight - item.offsetHeight) / 2);
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 'auto' = instant (no CSS scroll-behavior set on the container)
    scroll.scrollTo({ top, behavior: (smooth && !reduced) ? 'smooth' : 'auto' });
  },

  commit() {
    const real = this.real;
    if (!real || !this.pending) return;
    const v = this.valueKey(this.pending);
    if (real.value !== v) {
      real.value = v; // native HH:MM format - payloads/validation unchanged
      real.dispatchEvent(new Event('input', { bubbles: true }));
      real.dispatchEvent(new Event('change', { bubbles: true })); // fires inline onchange
    }
    if (this.disp) this.syncDisplay(this.disp);
  },

  /* ------------------------------------------------------------------ */
  /* Bounds: min/max attributes + Start/End pairings                     */
  /* ------------------------------------------------------------------ */

  boundsFor(real) {
    let min = real.getAttribute('min') || '';
    let max = real.getAttribute('max') || '';
    const startId = this.PAIRS[real.id];
    if (startId) {
      const start = document.getElementById(startId);
      const sv = start && start.value;
      // Stricter of attribute-min and start-time (HH:MM compares lexically)
      if (sv && /^\d{1,2}:\d{2}$/.test(sv) && (!min || sv > min)) min = sv;
    }
    return { min, max };
  },

  hourEnabled(h, p, b) {
    const H = this.h24(h, p);
    if (b.min && H < +b.min.slice(0, 2)) return false;
    if (b.max && H > +b.max.slice(0, 2)) return false;
    return true;
  },

  minuteEnabled(h, m, p, b) {
    return this.inBounds(this.valueKey({ h, m, p }), b);
  },

  periodEnabled(p, b) {
    for (let h = 1; h <= 12; h++) if (this.hourEnabled(h, p, b)) return true;
    return false;
  },

  inBounds(key, b) {
    return (!b.min || key >= b.min) && (!b.max || key <= b.max);
  },

  // Keep the PENDING choice selectable after an hour/period change.
  // Never touches the stored value - Cancel/Escape discards everything.
  clampPending() {
    const b = this.bounds, pd = this.pending;
    if (!pd) return;
    if (!this.periodEnabled(pd.p, b)) {
      const other = pd.p === 'AM' ? 'PM' : 'AM';
      if (this.periodEnabled(other, b)) pd.p = other;
    }
    if (!this.hourEnabled(pd.h, pd.p, b)) {
      const cur = this.h24(pd.h, pd.p);
      let best = null, bestD = Infinity;
      for (let h = 1; h <= 12; h++) {
        if (this.hourEnabled(h, pd.p, b)) {
          const d = Math.abs(this.h24(h, pd.p) - cur);
          if (d < bestD) { bestD = d; best = h; }
        }
      }
      if (best != null) pd.h = best;
    }
    const key = this.valueKey(pd);
    if (b.min && key < b.min) pd.m = +b.min.slice(3);
    if (b.max && key > b.max) pd.m = +b.max.slice(3);
  },

  // Default for an empty field: now, clamped into the allowed range
  clampDefault(pd) {
    const b = this.bounds, k = this.valueKey(pd);
    if (b.min && k < b.min) return this.parse(b.min);
    if (b.max && k > b.max) return this.parse(b.max);
    return pd;
  },

  /* ------------------------------------------------------------------ */
  /* Date-time helpers (no timezone involvement: plain clock times)      */
  /* ------------------------------------------------------------------ */

  pad(n) { return String(n).padStart(2, '0'); },

  // "HH:MM" (24h) -> {h: 1-12, m, p}
  parse(hhmm) {
    const [H, m] = hhmm.split(':').map(Number);
    if (isNaN(H) || isNaN(m)) return { h: 12, m: 0, p: 'AM' };
    return { h: (H % 12) || 12, m, p: H < 12 ? 'AM' : 'PM' };
  },

  // {h, m, p} -> h24
  h24(h, p) { return p === 'AM' ? (h % 12) : ((h % 12) + 12); },

  // {h, m, p} -> "HH:MM" (native input value)
  valueKey(pd) { return `${this.pad(this.h24(pd.h, pd.p))}:${this.pad(pd.m)}`; },

  // "HH:MM" -> "hh:mm AM/PM" (companion display)
  formatDisplay(hhmm) {
    try {
      const { h, m, p } = this.parse(hhmm);
      return `${this.pad(h)}:${this.pad(m)} ${p}`;
    } catch (e) {
      return hhmm;
    }
  },

  nowKey() {
    const d = new Date();
    return `${this.pad(d.getHours())}:${this.pad(d.getMinutes())}`;
  }
};

window.TimePickerComponent = TimePickerComponent;

document.addEventListener('DOMContentLoaded', () => TimePickerComponent.init());
if (document.readyState !== 'loading') TimePickerComponent.init();
