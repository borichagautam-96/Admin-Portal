/**
 * Corporate Admin Services Portal - smart room finder (step 1 of the conference room booking)
 *
 * The person types what they need in plain words ("12 people, tomorrow 3 pm, projector"). The server reads the
 * sentence and answers with the free rooms that fit or, when nothing is free then, the nearest free slots. This file
 * draws the box, shows what was understood (so a misreading is easy to spot) and the matching rooms, and hands the
 * chosen one to the booking form with "Use this room".
 */
const RoomFinderComponent = {
  results: [],
  understood: null,
  mode: '',
  relaxed: false,
  note: '',
  asked: false,
  lastText: '',
  _token: 0,
  examples: ['10 people tomorrow 10 am', '6 people today for 1 hour', '20 people friday afternoon, video call'],

  /* the box, drawn into step 1 of the booking form; the last answer is kept when the step is redrawn */
  html() {
    const exampleHtml = this.examples.map((e, i) =>
      `<button type="button" class="finder-example" data-onclick="RoomFinderComponent.tryExample(${esc(i)})">${esc(e)}</button>`).join('');
    return `
      <div class="finder-card" id="roomFinder">
        <div class="finder-head">
          <span class="finder-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/><path d="M11 8v6M8 11h6"/></svg>
          </span>
          <div>
            <div class="finder-title">Not sure which room? Just describe it</div>
            <div class="finder-sub">Say how many people, when, and what you need. We will find the rooms that are free.</div>
          </div>
        </div>
        <form class="finder-form" data-onsubmit="event.preventDefault(); RoomFinderComponent.search()">
          <input type="text" class="form-input finder-input" id="finderInput" maxlength="200" autocomplete="off"
                 aria-label="Describe the room you need" placeholder="e.g. 12 people, tomorrow 3 pm, projector" value="${esc(this.lastText)}">
          <button type="submit" class="btn btn-primary" id="finderGo">Find rooms</button>
        </form>
        <div class="finder-examples">Try: ${exampleHtml}</div>
        <div id="finderResult" class="finder-result" aria-live="polite">${this.asked ? this.renderResult() : ''}</div>
      </div>`;
  },

  /* a new booking starts from a clean box */
  reset() {
    this.results = [];
    this.understood = null;
    this.mode = '';
    this.relaxed = false;
    this.note = '';
    this.asked = false;
    this.lastText = '';
    this._token++;
  },

  tryExample(i) {
    const input = document.getElementById('finderInput');
    if (!input || !this.examples[i]) return;
    input.value = this.examples[i];
    this.search();
  },

  async search() {
    const input = document.getElementById('finderInput');
    const go = document.getElementById('finderGo');
    const text = (input && input.value || '').trim();
    if (!text) {
      State.showToast('Describe what you need, for example: 12 people, tomorrow 3 pm, projector.', 'error');
      if (input) input.focus();
      return;
    }
    this.lastText = text;
    const form = (window.ConferenceComponent && ConferenceComponent.formData) || {};
    const dateInput = document.getElementById('confDate');
    let q = `?q=${encodeURIComponent(text)}`;
    const day = (dateInput && dateInput.value) || form.request_date;
    if (day) q += `&date=${encodeURIComponent(day)}`;
    const total = parseInt((document.getElementById('confTotalAtt') || {}).value, 10) || 0;
    if (total > 0) q += `&attendees=${total}`;

    const token = ++this._token;
    if (go) go.classList.add('is-loading');
    try {
      const res = await API.request(`/rooms/find${q}`);
      if (token !== this._token) return;                       // a newer search is already running
      this.results = res.results || [];
      this.understood = res.understood || null;
      this.mode = res.mode || 'none';
      this.relaxed = !!res.relaxed;
      this.note = res.note || '';
      this.asked = true;
      this.paint();
    } catch (e) {
      if (token === this._token) State.showToast((e && e.message) || 'Could not search for rooms. Try again.', 'error');
    } finally {
      if (token === this._token && go) go.classList.remove('is-loading');
    }
  },

  paint() {
    const box = document.getElementById('finderResult');
    if (!box) return;
    box.innerHTML = this.renderResult();
    box.classList.remove('finder-in'); void box.offsetWidth; box.classList.add('finder-in');
  },

  /* ---------- what was understood: one chip per thing, with a hint when it came from the form or was guessed ---------- */
  renderChip(text, hint) {
    return `<span class="finder-chip">${esc(text)}${hint ? `<i>${esc(hint)}</i>` : ''}</span>`;
  },

  renderUnderstood() {
    const u = this.understood;
    if (!u) return '';
    const assumed = u.assumed || [];
    const chips = [];
    chips.push(u.people ? this.renderChip(`${u.people} ${u.people === 1 ? 'person' : 'people'}`, assumed.includes('people') ? 'from the form' : '')
                        : this.renderChip('Any size', 'add a head count to filter by seats'));
    chips.push(this.renderChip(u.day_label, assumed.includes('day') ? 'from the form' : ''));
    chips.push(u.start_time ? this.renderChip(`${u.start_time} – ${u.end_time}`, assumed.includes('length') ? `${u.length_label} assumed` : '')
                            : this.renderChip(u.length_label, 'any time'));
    (u.equipment || []).forEach((e) => chips.push(this.renderChip(e, '')));
    if (u.floor) chips.push(this.renderChip(u.floor === 'ground' ? 'Ground floor' : `Floor ${u.floor}`, ''));
    const chipsHtml = chips.join('');
    return `<div class="finder-understood"><span class="finder-label">Looking for</span>${chipsHtml}</div>`;
  },

  /* ---------- the answer ---------- */
  shiftText(minutes) {
    const m = Math.abs(minutes);
    const h = Math.floor(m / 60), r = m % 60;
    const span = h ? (r ? `${h} hr ${r} min` : `${h} hr`) : `${r} min`;
    return `${span} ${minutes < 0 ? 'earlier' : 'later'}`;
  },

  renderRow(r, i) {
    const fitLabel = { snug: 'Snug fit', roomy: 'Roomy', good: 'Good fit' }[r.fit] || 'Good fit';
    const day = r.moved_day ? `${r.day_label}, ` : '';
    const when = `${day}${r.start_time} – ${r.end_time}`;
    const shiftHtml = r.shift_minutes ? `<span class="finder-shift">${esc(this.shiftText(r.shift_minutes))}</span>` : '';
    const missingHtml = (r.missing || []).map((m) => `<span class="finder-missing">No ${esc(m.toLowerCase())}</span>`).join('');
    const facilities = (r.facilities || []).join(' · ');
    return `
      <div class="finder-row">
        <span class="finder-dot" style="background-color: ${esc(r.color || '#2563EB')};" aria-hidden="true"></span>
        <div class="finder-row-main">
          <div class="finder-row-top">
            <strong class="finder-room">${esc(r.room_name)}</strong>
            <span class="finder-seats">${esc(r.capacity)} seats</span>
            <span class="finder-fit finder-fit-${esc(r.fit)}">${esc(fitLabel)}</span>
            ${missingHtml}
          </div>
          <div class="finder-row-meta">${esc(r.location)}${facilities ? ` · ${esc(facilities)}` : ''}</div>
        </div>
        <div class="finder-when">
          <strong>${esc(when)}</strong>
          ${shiftHtml}
        </div>
        <button type="button" class="btn btn-primary btn-sm finder-use" data-onclick="RoomFinderComponent.use(${esc(i)})">Use this room</button>
      </div>`;
  },

  headlineText() {
    const u = this.understood || {};
    const first = this.results[0] || {};
    if (this.mode === 'exact') {
      const n = this.results.length;
      return `${n} ${n === 1 ? 'room is' : 'rooms are'} free ${u.day_label}, ${u.start_time} – ${u.end_time}`;
    }
    if (this.mode === 'nearest') {
      return first.moved_day
        ? `Nothing is free on ${u.day_label}. The first day with space is ${first.day_label}`
        : `No room is free at ${u.start_time}. The closest free times on ${u.day_label}`;
    }
    if (this.mode === 'earliest') return `Earliest free ${u.length_label} on ${u.day_label}`;
    return this.note || 'No room found.';
  },

  renderResult() {
    if (!this.asked) return '';
    const leadHtml = this.relaxed && this.results.length ? '<div class="finder-warn">No room has everything you asked for. These come closest.</div>' : '';
    if (!this.results.length) {
      return `${this.renderUnderstood()}<div class="finder-empty">${esc(this.headlineText())}</div>`;
    }
    const rowsHtml = this.results.map((r, i) => this.renderRow(r, i)).join('');
    return `${this.renderUnderstood()}${leadHtml}<div class="finder-headline">${esc(this.headlineText())}</div><div class="finder-rows">${rowsHtml}</div>`;
  },

  /* ---------- "Use this room" ---------- */
  async use(i) {
    const choice = this.results[i];
    if (!choice || !window.ConferenceComponent) return;
    const btn = document.querySelectorAll('#finderResult .finder-use')[i];
    if (btn) btn.classList.add('is-loading');
    try {
      const people = this.understood && !(this.understood.assumed || []).includes('people') ? this.understood.people : 0;
      const ok = await ConferenceComponent.applyFinderChoice(choice, people);
      if (ok) {
        State.showToast(`${choice.room_name} chosen for ${choice.start_time} – ${choice.end_time}.`, 'success');
      } else {
        await this.search();
      }
    } finally {
      if (btn) btn.classList.remove('is-loading');
    }
  }
};
window.RoomFinderComponent = RoomFinderComponent;
