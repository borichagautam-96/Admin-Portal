/**
 * Corporate Admin Services Portal - Room Availability
 *
 * A read-only browser for free and booked slots: a day view (every room) and a week view
 * (one room, seven days). It reads /api/conference-rooms/availability, which already hides
 * other people's meeting details from employees, and hands a chosen room and date to the
 * booking form. Booking itself is still checked by the server, so a slot taken in the
 * meantime is refused there (no double booking).
 */

const AvailabilityComponent = {
  mode: 'day',          // 'day' (all rooms) | 'week' (one room)
  date: '',             // YYYY-MM-DD, the day shown (first day of the week view)
  roomId: null,         // room shown in the week view
  _opener: null,        // element to give focus back to on close
  _token: 0,            // ignores answers that arrive after a newer request was made
  dayData: [],
  weekData: [],

  /* ---------- dates (local calendar day, never UTC) ---------- */
  pad(n) { return String(n).padStart(2, '0'); },

  localKey(d) {
    return `${d.getFullYear()}-${this.pad(d.getMonth() + 1)}-${this.pad(d.getDate())}`;
  },

  isValidKey(key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(key || ''))) return false;
    const d = this.parseKey(key);
    return !Number.isNaN(d.getTime()) && this.localKey(d) === key;
  },

  parseKey(key) {
    const p = String(key).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  },

  shift(key, days) {
    const d = this.parseKey(key);
    d.setDate(d.getDate() + days);
    return this.localKey(d);
  },

  todayKey() { return this.localKey(new Date()); },

  dayLabel(key) {
    const wd = this.parseKey(key).toLocaleDateString('en-IN', { weekday: 'short' });
    return `${wd} ${State.formatDate(key)}`;
  },

  toMinutes(hhmm) {
    const p = String(hhmm || '').split(':');
    return Number(p[0]) * 60 + Number(p[1] || 0);
  },

  /* ---------- open / close ---------- */
  open(opts = {}) {
    this._opener = document.activeElement;
    this.mode = opts.mode === 'week' ? 'week' : 'day';
    this.date = this.isValidKey(opts.date) ? opts.date : this.todayKey();
    const rooms = State.conferenceRooms || [];
    const wanted = rooms.find(r => String(r.id) === String(opts.roomId));
    this.roomId = wanted ? wanted.id : (rooms[0] ? rooms[0].id : null);

    const overlay = this.ensureOverlay();
    overlay.classList.add('open');
    this.syncControls();
    this.load();
    overlay.querySelector('#availCloseBtn')?.focus();
  },

  close() {
    const overlay = document.getElementById('availabilityOverlay');
    if (!overlay || !overlay.classList.contains('open')) return;
    overlay.classList.remove('open');
    this._token++;                       // drop any answer still on its way
    if (this._opener && document.contains(this._opener) && this._opener.focus) this._opener.focus();
    this._opener = null;
  },

  isOpen() {
    return !!document.getElementById('availabilityOverlay')?.classList.contains('open');
  },

  ensureOverlay() {
    let overlay = document.getElementById('availabilityOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'availabilityOverlay';
    overlay.className = 'avail-overlay';
    overlay.innerHTML = this.renderShell();
    document.body.appendChild(overlay);

    // backdrop click closes; Escape closes; Tab stays inside the sheet
    overlay.addEventListener('click', (e) => { if (e.target === overlay) this.close(); });
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); this.close(); return; }
      if (e.key !== 'Tab') return;
      const focusable = Array.from(overlay.querySelectorAll('button:not([disabled]), select, input')).filter(el => el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    return overlay;
  },

  /* ---------- state changes ---------- */
  setMode(mode) {
    this.mode = mode === 'week' ? 'week' : 'day';
    this.syncControls();
    this.load();
  },

  setDate(value) {
    if (!this.isValidKey(value)) return;      // a cleared date input sends ''
    this.date = value;
    this.syncControls();
    this.load();
  },

  step(direction) {
    const size = this.mode === 'week' ? 7 : 1;
    this.date = this.shift(this.date, direction * size);
    this.syncControls();
    this.load();
  },

  goToday() {
    this.date = this.todayKey();
    this.syncControls();
    this.load();
  },

  setRoom(value) {
    const room = (State.conferenceRooms || []).find(r => String(r.id) === String(value));
    if (!room) return;
    this.roomId = room.id;
    this.syncControls();
    this.load();
  },

  // Hand a room and date to the booking form (the slot itself is picked there, where it is re-checked).
  bookRoom(roomId, roomName, date) {
    if (!this.isValidKey(date) || date < this.todayKey()) return;
    this.close();
    if (window.ConferenceComponent) {
      window.ConferenceComponent.startBooking({ date, roomId, roomName });
    } else {
      State.setView('conference');
    }
  },

  /* ---------- data ---------- */
  async load() {
    const token = ++this._token;
    this.setBody(this.renderLoading());
    try {
      if (this.mode === 'day') {
        const res = await API.getRoomAvailability(null, null, this.date);
        if (token !== this._token) return;
        this.dayData = res.rooms_availability || [];
      } else {
        const days = Array.from({ length: 7 }, (_, i) => this.shift(this.date, i));
        const results = await Promise.all(days.map(d => API.getRoomAvailability(null, null, d)));
        if (token !== this._token) return;
        this.weekData = days.map((d, i) => {
          const entry = (results[i].rooms_availability || []).find(x => String(x.room.id) === String(this.roomId));
          return { date: d, room: entry ? entry.room : null, timeline: entry ? entry.timeline : [] };
        });
      }
      this.setBody(this.mode === 'day' ? this.renderDay() : this.renderWeek());
    } catch (e) {
      if (token !== this._token) return;
      this.setBody(this.renderError(e && e.message));
    }
  },

  setBody(html) {
    const body = document.getElementById('availBody');
    if (body) body.innerHTML = html;
  },

  // Keep the controls in step with the state without rebuilding them (rebuilding would drop keyboard focus).
  syncControls() {
    const overlay = document.getElementById('availabilityOverlay');
    if (!overlay) return;
    overlay.querySelectorAll('[data-avail-mode]').forEach(btn => {
      const on = btn.dataset.availMode === this.mode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const label = overlay.querySelector('#availDateLabel');
    if (label) {
      label.textContent = this.mode === 'week'
        ? `${State.formatDate(this.date)} - ${State.formatDate(this.shift(this.date, 6))}`
        : this.dayLabel(this.date);
    }
    const input = overlay.querySelector('#availDateInput');
    if (input) input.value = this.date;
    const roomWrap = overlay.querySelector('#availRoomWrap');
    if (roomWrap) roomWrap.hidden = this.mode !== 'week';
    const select = overlay.querySelector('#availRoomSelect');
    if (select && this.roomId !== null) select.value = String(this.roomId);
  },

  /* ---------- rendering ---------- */
  renderShell() {
    const rooms = State.conferenceRooms || [];
    const roomOptionsHtml = rooms.map(r => `<option value="${esc(r.id)}">${esc(r.room_name)}</option>`).join('');
    return `
      <div class="avail-sheet" role="dialog" aria-modal="true" aria-labelledby="availTitle">
        <div class="avail-head">
          <div>
            <h2 class="avail-title" id="availTitle">Room availability</h2>
            <p class="avail-sub">Free and booked slots, 08:00 - 20:00. Other people's meeting details stay private.</p>
          </div>
          <button type="button" class="btn btn-icon btn-outline" id="availCloseBtn" aria-label="Close room availability" data-onclick="AvailabilityComponent.close()">&times;</button>
        </div>

        <div class="avail-controls">
          <div class="avail-nav">
            <button type="button" class="btn btn-secondary btn-sm" aria-label="Previous" data-onclick="AvailabilityComponent.step(-1)">&lsaquo;</button>
            <span class="avail-date-label" id="availDateLabel" aria-live="polite"></span>
            <button type="button" class="btn btn-secondary btn-sm" aria-label="Next" data-onclick="AvailabilityComponent.step(1)">&rsaquo;</button>
            <button type="button" class="btn btn-secondary btn-sm" data-onclick="AvailabilityComponent.goToday()">Today</button>
            <input type="date" class="form-input avail-date-input" id="availDateInput" aria-label="Pick a date" data-onchange="AvailabilityComponent.setDate(this.value)">
          </div>
          <div class="avail-modes" role="group" aria-label="View">
            <button type="button" class="btn btn-secondary btn-sm" data-avail-mode="day" aria-pressed="true" data-onclick="AvailabilityComponent.setMode('day')">Day - all rooms</button>
            <button type="button" class="btn btn-secondary btn-sm" data-avail-mode="week" aria-pressed="false" data-onclick="AvailabilityComponent.setMode('week')">Week - one room</button>
          </div>
          <label class="avail-room-wrap" id="availRoomWrap" hidden>
            <span class="avail-room-label">Room</span>
            <select class="form-select" id="availRoomSelect" data-onchange="AvailabilityComponent.setRoom(this.value)">${roomOptionsHtml}</select>
          </label>
        </div>

        <div class="avail-legend" aria-hidden="true">
          <span><i class="avail-key is-free"></i>Free</span>
          <span><i class="avail-key is-busy"></i>Booked</span>
          <span><i class="avail-key is-past"></i>Passed</span>
        </div>

        <div class="avail-body" id="availBody" aria-live="polite"></div>
      </div>
    `;
  },

  renderLoading() {
    return '<div class="avail-note" role="status">Loading availability...</div>';
  },

  renderError(message) {
    return `<div class="avail-note is-error" role="alert">Could not load availability. ${esc(message || '')}</div>`;
  },

  renderEmpty(text) {
    return `<div class="avail-note">${esc(text)}</div>`;
  },

  // A slot is "passed" only when the day shown is today and the slot has already ended.
  isPast(dateKey, slot) {
    const today = this.todayKey();
    if (dateKey < today) return true;
    if (dateKey > today) return false;
    const now = new Date();
    return this.toMinutes(slot.end_time) <= now.getHours() * 60 + now.getMinutes();
  },

  renderCell(slot, dateKey) {
    const busy = !slot.is_available;
    const past = !busy && this.isPast(dateKey, slot);
    const state = busy ? 'is-busy' : (past ? 'is-past' : 'is-free');
    const word = busy ? 'Booked' : (past ? 'Passed' : 'Free');
    const range = `${slot.start_time} - ${slot.end_time}`;
    const tip = busy ? `${range} - ${slot.meeting_title || 'Reserved'}` : `${range} - ${word.toLowerCase()}`;
    return `<td class="avail-cell ${esc(state)}" title="${esc(tip)}"><span class="avail-sr">${esc(range)} ${esc(word)}</span></td>`;
  },

  // Free half-hours still ahead -> "5 h 30 m free"
  freeSummary(timeline, dateKey) {
    const free = timeline.filter(s => s.is_available && !this.isPast(dateKey, s)).length;
    if (free === 0) return 'No free slots';
    const mins = free * 30;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h ? `${h} h` : ''}${h && m ? ' ' : ''}${m ? `${m} m` : ''} free`;
  },

  renderHeaderRow(sampleTimeline, firstLabel) {
    // one header cell per hour, spanning its two half-hour slots
    const hours = [];
    for (let i = 0; i < sampleTimeline.length; i += 2) hours.push(sampleTimeline[i].start_time);
    const cellsHtml = hours.map(t => `<th class="avail-hour" colspan="2" scope="col">${esc(t.slice(0, 2))}</th>`).join('');
    return `<tr><th class="avail-first" scope="col">${esc(firstLabel)}</th>${cellsHtml}<th class="avail-last" scope="col"><span class="avail-sr">Action</span></th></tr>`;
  },

  renderBookButton(roomId, roomName, dateKey) {
    if (dateKey < this.todayKey()) return '';
    return `<button type="button" class="btn btn-primary btn-sm" data-onclick="AvailabilityComponent.bookRoom(${jsArg(roomId)}, ${jsArg(roomName)}, ${jsArg(dateKey)})">Book</button>`;
  },

  renderDay() {
    const rooms = this.dayData;
    if (!rooms.length) return this.renderEmpty('No active conference rooms.');
    const headHtml = this.renderHeaderRow(rooms[0].timeline || [], 'Room');
    const rowsHtml = rooms.map(ra => {
      const r = ra.room;
      const cellsHtml = (ra.timeline || []).map(s => this.renderCell(s, this.date)).join('');
      return `
        <tr>
          <th class="avail-first" scope="row">
            <span class="avail-room-name">${esc(r.room_name)}</span>
            <span class="avail-room-meta">${esc(r.capacity)} seats &bull; ${esc(this.freeSummary(ra.timeline || [], this.date))}</span>
          </th>
          ${cellsHtml}
          <td class="avail-last">${this.renderBookButton(r.id, r.room_name, this.date)}</td>
        </tr>`;
    }).join('');
    return `<div class="avail-scroll"><table class="avail-table"><caption class="avail-sr">Room availability for ${esc(this.dayLabel(this.date))}</caption><thead>${headHtml}</thead><tbody>${rowsHtml}</tbody></table></div>`;
  },

  renderWeek() {
    const days = this.weekData;
    const room = (days.find(d => d.room) || {}).room;
    if (!room) return this.renderEmpty('Pick a room to see its week.');
    const headHtml = this.renderHeaderRow((days[0] && days[0].timeline) || [], room.room_name);
    const rowsHtml = days.map(d => {
      const cellsHtml = d.timeline.map(s => this.renderCell(s, d.date)).join('');
      return `
        <tr>
          <th class="avail-first" scope="row">
            <span class="avail-room-name">${esc(this.dayLabel(d.date))}</span>
            <span class="avail-room-meta">${esc(this.freeSummary(d.timeline, d.date))}</span>
          </th>
          ${cellsHtml}
          <td class="avail-last">${this.renderBookButton(room.id, room.room_name, d.date)}</td>
        </tr>`;
    }).join('');
    return `<div class="avail-scroll"><table class="avail-table"><caption class="avail-sr">Weekly availability for ${esc(room.room_name)}</caption><thead>${headHtml}</thead><tbody>${rowsHtml}</tbody></table></div>`;
  }
};

window.AvailabilityComponent = AvailabilityComponent;
