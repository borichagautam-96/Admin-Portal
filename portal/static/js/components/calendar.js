/**
 * Corporate Admin Services Portal - Unified Calendar Component
 */

const CalendarComponent = {
  containerId: 'calendarView',
  currentDate: new Date(),
  currentViewMode: 'month', // 'day', 'week', 'month'
  selectedRoomId: '',
  selectedType: '',
  events: [],

  // Local-timezone YYYY-MM-DD key. toISOString() converts to UTC, which
  // shifts midnight-anchored dates back one day for timezones ahead of UTC
  // (IST) -- that misplaced every month cell, the event pills and the
  // "today" ring by one day. Use this key everywhere dates are compared.
  dateKey(d) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  },

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'calendar') {
        this.render();
      }
    });
  },

  // Room Availability: the clock hands whirl once as the panel opens
  openAvailability(btn) {
    if (btn) { btn.classList.add('is-opening'); setTimeout(() => btn.classList.remove('is-opening'), 700); }
    window.AvailabilityComponent?.open();
  },

  // Book Room: the plus spins a quarter turn and the button pulses, then the booking page opens
  bookRoom(btn) {
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!btn || calm) { State.setView('conference'); return; }
    if (btn.classList.contains('is-going')) return;
    btn.classList.add('is-going');
    setTimeout(() => { State.setView('conference'); btn.classList.remove('is-going'); }, 320);
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    const rooms = State.conferenceRooms || [];

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Operational Schedule & Calendar</h1>
          <p class="page-subtitle">Unified view of room bookings, pantry dispatches, and ceremonial flag-off schedules</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary cal-avail-btn" data-onclick="CalendarComponent.openAvailability(this)">
            <svg class="cal-clock-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line class="cal-clock-hr" x1="12" y1="12" x2="16" y2="14"/><line class="cal-clock-min" x1="12" y1="12" x2="12" y2="6"/></svg>
            Room Availability
          </button>
          <button class="btn btn-primary cal-book-btn" data-onclick="CalendarComponent.bookRoom(this)">
            <svg class="cal-plus-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            Book Room
          </button>
        </div>
      </div>

      <div class="calendar-wrapper">
        <!-- Calendar Toolbar -->
        <div class="calendar-controls">
          <div class="calendar-nav-group">
            <button class="dp-nav cal-nav-btn" id="calPrevBtn" aria-label="Previous">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            <span class="calendar-current-title" id="calTitleDisplay">August 2026</span>
            <button class="dp-nav cal-nav-btn" id="calNextBtn" aria-label="Next">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
            <button class="btn btn-secondary btn-sm" id="calTodayBtn">Today</button>
          </div>

          <!-- View Mode Toggle -->
          <div class="calendar-view-toggle">
            <button class="view-toggle-btn ${this.currentViewMode === 'day' ? 'active' : ''}" id="modeDayBtn">Day</button>
            <button class="view-toggle-btn ${this.currentViewMode === 'week' ? 'active' : ''}" id="modeWeekBtn">Week</button>
            <button class="view-toggle-btn ${this.currentViewMode === 'month' ? 'active' : ''}" id="modeMonthBtn">Month</button>
          </div>

          <!-- Filter Chips -->
          <div class="calendar-filters">
            <span class="filter-chip ${!this.selectedRoomId && !this.selectedType ? 'active' : ''}" data-onclick="CalendarComponent.setFilter('', '')">
              All Events
            </span>
            ${rooms.map(r => `
              <span class="filter-chip ${this.selectedRoomId == r.id ? 'active' : ''}" data-onclick="CalendarComponent.setFilter(${jsArg(r.id)}, 'CONFERENCE_ROOM')">
                <span class="filter-dot" style="background-color: ${esc(r.color_code || '#2563EB')};"></span>
                ${esc(r.room_name)}
              </span>
            `).join('')}
            <span class="filter-chip ${this.selectedType === 'PANTRY' ? 'active' : ''}" data-onclick="CalendarComponent.setFilter('', 'PANTRY')">
              <span class="filter-dot" style="background-color: #D97706;"></span>
              Pantry
            </span>
            <span class="filter-chip ${this.selectedType === 'FLAG_OFF' ? 'active' : ''}" data-onclick="CalendarComponent.setFilter('', 'FLAG_OFF')">
              <span class="filter-dot" style="background-color: #DB2777;"></span>
              Flag Off
            </span>
            <span class="filter-chip ${this.selectedType === 'FAT' ? 'active' : ''}" data-onclick="CalendarComponent.setFilter('', 'FAT')">
              <span class="filter-dot" style="background-color: #174C86;"></span>
              FATs Arrangements
            </span>
            <span class="filter-chip ${this.selectedType === 'INDUSTRIAL_VISIT' ? 'active' : ''}" data-onclick="CalendarComponent.setFilter('', 'INDUSTRIAL_VISIT')">
              <span class="filter-dot" style="background-color: #7C3AED;"></span>
              Industrial Visit
            </span>
          </div>
        </div>

        <!-- Main Calendar Body Grid -->
        <div id="calendarGridContainer" style="min-height: 540px;">
          <!-- Rendered dynamically -->
        </div>
      </div>
    `;

    this.bindEvents();
    await this.fetchAndRenderEvents();
  },

  async fetchAndRenderEvents() {
    const gridContainer = document.getElementById('calendarGridContainer');
    const titleDisplay = document.getElementById('calTitleDisplay');
    if (!gridContainer) return;

    // Calculate start and end range
    let startD, endD;
    const year = this.currentDate.getFullYear();
    const month = this.currentDate.getMonth();

    if (this.currentViewMode === 'month') {
      const firstDay = new Date(year, month, 1);
      const lastDay = new Date(year, month + 1, 0);
      startD = new Date(firstDay);
      startD.setDate(firstDay.getDate() - firstDay.getDay());
      endD = new Date(lastDay);
      endD.setDate(lastDay.getDate() + (6 - lastDay.getDay()));

      if (titleDisplay) {
        titleDisplay.textContent = this.currentDate.toLocaleString('default', { month: 'long', year: 'numeric' });
      }
    } else if (this.currentViewMode === 'week') {
      const curr = new Date(this.currentDate);
      const first = curr.getDate() - curr.getDay();
      startD = new Date(curr.setDate(first));
      endD = new Date(curr.setDate(first + 6));

      if (titleDisplay) {
        titleDisplay.textContent = `Week of ${startD.toLocaleDateString('default', { month: 'short', day: 'numeric' })} - ${endD.toLocaleDateString('default', { month: 'short', day: 'numeric', year: 'numeric' })}`;
      }
    } else {
      startD = new Date(this.currentDate);
      endD = new Date(this.currentDate);
      if (titleDisplay) {
        titleDisplay.textContent = this.currentDate.toLocaleDateString('default', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      }
    }

    const startStr = this.dateKey(startD);
    const endStr = this.dateKey(endD);

    try {
      const res = await API.getCalendarEvents({
        start: startStr,
        end: endStr,
        room_id: this.selectedRoomId,
        type: this.selectedType
      });
      this.events = res.events || [];

      if (this.currentViewMode === 'month') {
        this.renderMonthView(gridContainer, startD, endD);
      } else if (this.currentViewMode === 'week') {
        this.renderWeekView(gridContainer, startD);
      } else {
        this.renderDayView(gridContainer, this.currentDate);
      }
    } catch (e) {
      gridContainer.innerHTML = `<div class="toast-error" style="margin: 20px; padding: 16px;">Failed to load calendar events: ${esc(e.message || e)}</div>`;
    }
  },

  renderMonthView(container, startD, endD) {
    const weekdays = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
    const todayStr = this.dateKey(new Date());
    const currentMonth = this.currentDate.getMonth();

    let html = `
      <div class="month-grid">
        ${weekdays.map(w => `<div class="month-weekday-header">${esc(w)}</div>`).join('')}
    `;

    let iter = new Date(startD);
    while (iter <= endD) {
      const iterStr = this.dateKey(iter);
      const isOtherMonth = iter.getMonth() !== currentMonth;
      const isToday = iterStr === todayStr;
      const dayEvents = this.events.filter(e => e.request_date === iterStr);

      const hiddenCount = Math.max(0, dayEvents.length - 3);
      const moreHtml = hiddenCount > 0
        ? `<button type="button" class="calendar-more-btn" data-more="${esc(hiddenCount)}" data-onclick="CalendarComponent.toggleDay(this)">+${esc(hiddenCount)} more</button>`
        : '';
      html += `
        <div class="month-day-cell ${isOtherMonth ? 'other-month' : ''} ${isToday ? 'today' : ''}">
          <div class="month-day-number">${esc(iter.getDate())}</div>
          <div class="month-day-events">
            ${dayEvents.map((e, idx) => {
              let cls = 'event-conf-ganga';
              if (e.request_type === 'CONFERENCE_ROOM') {
                if (e.room_name === 'Godavari') cls = 'event-conf-godavari';
                else if (e.room_name === 'Yamuna') cls = 'event-conf-yamuna';
              } else if (e.request_type === 'PANTRY') {
                cls = 'event-pantry';
              } else if (e.request_type === 'FLAG_OFF') {
                cls = 'event-flagoff';
              } else if (e.request_type === 'FAT') {
                cls = 'event-fat';
              } else if (e.request_type === 'INDUSTRIAL_VISIT') {
                cls = 'event-iv';
              }

              return `
                <div class="calendar-event-pill ${esc(cls)}${idx >= 3 ? ' is-extra' : ''}" data-onclick="window.RequestsComponent?.openRequestDrawer(${jsArg(e.id)})" title="${esc(e.meeting_title)} (${esc(e.start_time)} - ${esc(e.end_time)})">
                  <strong>${esc(e.start_time)}</strong> ${esc(e.room_name || e.request_type.substring(0, 4))}: ${esc(e.meeting_title)}
                </div>
              `;
            }).join('')}
            ${moreHtml}
          </div>
        </div>
      `;
      iter.setDate(iter.getDate() + 1);
    }

    html += `</div>`;
    container.innerHTML = html;
  },

  /** A busy day shows its first three bookings; "+N more" opens the rest in place. */
  toggleDay(btn) {
    const cell = btn.closest('.month-day-cell');
    if (!cell) return;
    const open = cell.classList.toggle('expanded');
    btn.textContent = open ? 'Show less' : `+${btn.dataset.more} more`;
  },

  renderWeekView(container, startD) {
    const todayStr = this.dateKey(new Date());
    const days = [];
    let iter = new Date(startD);
    for (let i = 0; i < 7; i++) {
      days.push(new Date(iter));
      iter.setDate(iter.getDate() + 1);
    }

    container.innerHTML = `
      <div class="timeline-calendar-view">
        <div class="timeline-columns-wrapper">
          ${days.map(d => {
            const dStr = this.dateKey(d);
            const isToday = dStr === todayStr;
            const dayEvents = this.events.filter(e => e.request_date === dStr);

            return `
              <div class="timeline-column ${isToday ? 'today' : ''}">
                <div class="timeline-col-header" style="${isToday ? 'background-color: #EFF6FF; color: var(--primary); font-weight: 800;' : ''}">
                  ${esc(d.toLocaleDateString('default', { weekday: 'short' }))} ${esc(d.getDate())}
                </div>
                <div style="padding: 10px; display: flex; flex-direction: column; gap: 8px; min-height: 480px; background-color: var(--bg-surface);">
                  ${dayEvents.length === 0 ? '<div style="font-size: 0.76rem; color: var(--text-muted); text-align: center; margin-top: 40px;">No events</div>' : dayEvents.map(e => `
                    <div class="detail-section" style="padding: 10px; cursor: pointer; border-left: 3px solid var(--primary);" data-onclick="window.RequestsComponent?.openRequestDrawer(${jsArg(e.id)})">
                      <div style="font-weight: 700; font-size: 0.8rem; color: var(--primary);">${esc(e.start_time)} - ${esc(e.end_time)}</div>
                      <div style="font-weight: 600; font-size: 0.84rem; margin-top: 2px;">${esc(e.meeting_title)}</div>
                      <div style="font-size: 0.74rem; color: var(--text-muted);">${esc(e.location)} &bull; ${esc(e.department_name || '')}</div>
                    </div>
                  `).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  },

  renderDayView(container, currDate) {
    const dStr = this.dateKey(currDate);
    const dayEvents = this.events.filter(e => e.request_date === dStr);

    container.innerHTML = `
      <div style="padding: 24px; max-width: 800px; margin: 0 auto;">
        <h3 style="font-size: 1.1rem; font-weight: 700; margin-bottom: 16px;">Schedule for ${esc(currDate.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}</h3>
        ${dayEvents.length === 0 ? `
          <div style="background-color: var(--bg-subtle); padding: 48px; border-radius: var(--radius-lg); text-align: center; color: var(--text-muted);">
            No bookings or ceremonies scheduled for this day.
          </div>
        ` : `
          <div style="display: flex; flex-direction: column; gap: 12px;">
            ${dayEvents.map(e => `
              <div class="detail-section" style="cursor: pointer; display: flex; justify-content: space-between; align-items: center;" data-onclick="window.RequestsComponent?.openRequestDrawer(${jsArg(e.id)})">
                <div>
                  <div style="font-size: 0.8rem; font-weight: 700; color: var(--primary);">${esc(e.start_time)} - ${esc(e.end_time)} (${esc(e.location)})</div>
                  <div style="font-size: 0.95rem; font-weight: 700; margin-top: 2px;">${esc(e.meeting_title)}</div>
                  <div style="font-size: 0.78rem; color: var(--text-muted);">Dept: ${esc(e.department_name)} &bull; Requester: ${esc(e.created_by_name)}</div>
                </div>
                <span class="status-pill status-${esc(e.status)}">${esc(e.status)}</span>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    `;
  },

  setFilter(roomId, type) {
    this.selectedRoomId = roomId;
    this.selectedType = type;
    this.render();
  },

  bindEvents() {
    document.getElementById('calPrevBtn')?.addEventListener('click', () => {
      if (this.currentViewMode === 'month') {
        this.currentDate.setMonth(this.currentDate.getMonth() - 1);
      } else if (this.currentViewMode === 'week') {
        this.currentDate.setDate(this.currentDate.getDate() - 7);
      } else {
        this.currentDate.setDate(this.currentDate.getDate() - 1);
      }
      this.fetchAndRenderEvents();
    });

    document.getElementById('calNextBtn')?.addEventListener('click', () => {
      if (this.currentViewMode === 'month') {
        this.currentDate.setMonth(this.currentDate.getMonth() + 1);
      } else if (this.currentViewMode === 'week') {
        this.currentDate.setDate(this.currentDate.getDate() + 7);
      } else {
        this.currentDate.setDate(this.currentDate.getDate() + 1);
      }
      this.fetchAndRenderEvents();
    });

    document.getElementById('calTodayBtn')?.addEventListener('click', () => {
      this.currentDate = new Date();
      this.fetchAndRenderEvents();
    });

    document.getElementById('modeDayBtn')?.addEventListener('click', () => {
      this.currentViewMode = 'day';
      this.render();
    });

    document.getElementById('modeWeekBtn')?.addEventListener('click', () => {
      this.currentViewMode = 'week';
      this.render();
    });

    document.getElementById('modeMonthBtn')?.addEventListener('click', () => {
      this.currentViewMode = 'month';
      this.render();
    });
  }
};

window.CalendarComponent = CalendarComponent;
