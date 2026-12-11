/**
 * Corporate Admin Services Portal - Global Search (Ctrl+K)
 *
 * One box for requests, conference rooms and people. The server decides what each person may
 * find (employees only find their own requests and see names without contact details), so this
 * file only has to show what it is given.
 *
 * Keyboard: Ctrl/Cmd+K opens or closes, Up/Down move, Enter opens, Esc closes.
 * Screen readers: the input is a combobox, the results a listbox with named groups.
 */

const SearchComponent = {
  DEBOUNCE_MS: 200,
  MIN_CHARS: 2,

  items: [],          // the selectable results, in the order they are shown
  active: -1,         // index into items of the highlighted result
  _timer: null,
  _token: 0,          // ignores answers that arrive after a newer search
  _opener: null,
  _bound: false,

  init() {
    if (this._bound) return;
    this._bound = true;
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'k') return;
      if (!State.currentUser) return;                      // nothing to search before sign-in
      e.preventDefault();
      if (this.isOpen()) this.close(); else this.open();
    });
  },

  isOpen() {
    return !!document.getElementById('globalSearchOverlay')?.classList.contains('open');
  },

  open() {
    if (!State.currentUser || this.isOpen()) return;
    this._opener = document.activeElement;
    const overlay = this.ensureOverlay();
    overlay.classList.add('open');
    const input = overlay.querySelector('#globalSearchInput');
    input.value = '';
    this.showHint();
    input.focus();
  },

  close() {
    const overlay = document.getElementById('globalSearchOverlay');
    if (!overlay || !overlay.classList.contains('open')) return;
    overlay.classList.remove('open');
    clearTimeout(this._timer);
    this._token++;
    this.items = [];
    this.active = -1;
    if (this._opener && document.contains(this._opener) && this._opener.focus) this._opener.focus();
    this._opener = null;
  },

  ensureOverlay() {
    let overlay = document.getElementById('globalSearchOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'globalSearchOverlay';
    overlay.className = 'gs-overlay';
    overlay.innerHTML = this.renderShell();
    document.body.appendChild(overlay);

    const input = overlay.querySelector('#globalSearchInput');
    const list = overlay.querySelector('#globalSearchResults');

    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) this.close(); });
    input.addEventListener('input', () => this.schedule(input.value));
    overlay.addEventListener('keydown', (e) => this.onKey(e));
    list.addEventListener('click', (e) => {
      const li = e.target.closest('[data-gs-index]');
      if (li) this.activate(Number(li.dataset.gsIndex));
    });
    list.addEventListener('mousemove', (e) => {
      const li = e.target.closest('[data-gs-index]');
      if (li && Number(li.dataset.gsIndex) !== this.active) this.setActive(Number(li.dataset.gsIndex), false);
    });
    return overlay;
  },

  onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.items.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const next = this.active < 0 ? (step > 0 ? 0 : this.items.length - 1) : (this.active + step + this.items.length) % this.items.length;
      this.setActive(next, true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (this.active >= 0) this.activate(this.active);
    } else if (e.key === 'Tab') {
      // one control in the dialog: keep focus on the input
      e.preventDefault();
      document.getElementById('globalSearchInput')?.focus();
    }
  },

  schedule(value) {
    clearTimeout(this._timer);
    const q = String(value || '').trim();
    if (q.length < this.MIN_CHARS) {
      this._token++;
      this.showHint();
      return;
    }
    this._timer = setTimeout(() => this.run(q), this.DEBOUNCE_MS);
  },

  async run(q) {
    const token = ++this._token;
    try {
      const res = await API.search(q);
      if (token !== this._token || !this.isOpen()) return;
      this.show(res, q);
    } catch (e) {
      if (token !== this._token) return;
      this.setList(`<li class="gs-note" role="presentation">Search is unavailable right now. ${esc((e && e.message) || '')}</li>`);
      this.items = [];
      this.active = -1;
    }
  },

  /* ---------- results ---------- */
  show(res, q) {
    const isAdmin = State.isAdmin();
    this.items = [];
    const groups = [];

    const requests = res.requests || [];
    if (requests.length) {
      const rowsHtml = requests.map(r => this.renderRequestRow(r, this.register({ kind: 'request', id: r.id }))).join('');
      groups.push(this.renderGroup('Requests', rowsHtml));
    }
    const rooms = res.rooms || [];
    if (rooms.length) {
      const rowsHtml = rooms.map(r => this.renderRoomRow(r, this.register({ kind: 'room', id: r.id }))).join('');
      groups.push(this.renderGroup('Rooms', rowsHtml));
    }
    const users = res.users || [];
    if (users.length) {
      // staff can jump to the person in User Management; everyone else just reads the name and PS number
      const rowsHtml = users.map(u => isAdmin
        ? this.renderUserRow(u, this.register({ kind: 'user', id: u.id, ps: u.employee_id }))
        : this.renderInfoRow(u)).join('');
      groups.push(this.renderGroup('People', rowsHtml));
    }

    if (!groups.length) {
      this.setList(`<li class="gs-note" role="presentation">No matches for &ldquo;${esc(q)}&rdquo;.</li>`);
      this.active = -1;
      return;
    }
    this.setList(groups.join(''));
    this.setActive(this.items.length ? 0 : -1, false);
  },

  // Add a selectable row to the list and return its index.
  register(item) {
    this.items.push(item);
    return this.items.length - 1;
  },

  setList(html) {
    const list = document.getElementById('globalSearchResults');
    if (list) list.innerHTML = html;
    document.getElementById('globalSearchInput')?.setAttribute('aria-expanded', html ? 'true' : 'false');
    document.getElementById('globalSearchInput')?.removeAttribute('aria-activedescendant');
  },

  showHint() {
    this.items = [];
    this.active = -1;
    this.setList('<li class="gs-note" role="presentation">Type at least 2 characters to search requests, rooms and people.</li>');
  },

  setActive(index, scroll) {
    this.active = index;
    const list = document.getElementById('globalSearchResults');
    if (!list) return;
    list.querySelectorAll('[data-gs-index]').forEach(li => {
      const on = Number(li.dataset.gsIndex) === index;
      li.classList.toggle('is-active', on);
      li.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) {
        document.getElementById('globalSearchInput')?.setAttribute('aria-activedescendant', li.id);
        if (scroll) li.scrollIntoView({ block: 'nearest' });
      }
    });
  },

  activate(index) {
    const item = this.items[index];
    if (!item) return;
    this.close();
    if (item.kind === 'request') {
      window.RequestsComponent?.openRequestDrawer(item.id);
    } else if (item.kind === 'room') {
      window.AvailabilityComponent?.open({ roomId: item.id });
    } else if (item.kind === 'user' && State.isAdmin()) {
      window.UserManagementComponent.searchQuery = item.ps || '';
      window.UserManagementComponent.activeFilter = 'all';
      State.setView('usermanagement');
    }
  },

  /* ---------- rendering ---------- */
  renderShell() {
    return `
      <div class="gs-dialog" role="dialog" aria-modal="true" aria-label="Search">
        <div class="gs-inputrow">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="text" id="globalSearchInput" class="gs-input" role="combobox" aria-expanded="false" aria-controls="globalSearchResults" aria-autocomplete="list" autocomplete="off" spellcheck="false" maxlength="60" placeholder="Search requests, rooms and people" aria-label="Search requests, rooms and people">
          <kbd class="gs-kbd">Esc</kbd>
        </div>
        <ul class="gs-results" id="globalSearchResults" role="listbox" aria-label="Search results"></ul>
        <div class="gs-foot" aria-hidden="true"><span><kbd>&uarr;</kbd><kbd>&darr;</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Ctrl</kbd><kbd>K</kbd> toggle</span></div>
      </div>
    `;
  },

  renderGroup(label, rowsHtml) {
    return `<li role="presentation" class="gs-group"><div class="gs-group-label" role="presentation">${esc(label)}</div><ul role="group" aria-label="${esc(label)}">${rowsHtml}</ul></li>`;
  },

  renderRowOpen(index, extraClass) {
    return `<li class="gs-item ${esc(extraClass)}" id="gs-opt-${esc(index)}" role="option" aria-selected="false" data-gs-index="${esc(index)}">`;
  },

  renderRequestRow(r, index) {
    return `
      ${this.renderRowOpen(index, 'is-request')}
        <span class="gs-main">${esc(r.meeting_title || 'Untitled request')}</span>
        <span class="gs-meta">${esc(State.formatRequestNumber(r.request_number))} &bull; ${esc(State.formatDate(r.request_date))}${r.requested_by && State.isAdmin() ? ` &bull; ${esc(r.requested_by)}` : ''}</span>
        <span class="status-pill status-${esc(r.status)}">${esc(String(r.status || '').replace(/_/g, ' '))}</span>
      </li>`;
  },

  renderRoomRow(r, index) {
    return `
      ${this.renderRowOpen(index, 'is-room')}
        <span class="gs-main">${esc(r.room_name)}</span>
        <span class="gs-meta">${esc(r.location || '')} &bull; ${esc(r.capacity)} seats</span>
        <span class="gs-action">Availability</span>
      </li>`;
  },

  renderUserRow(u, index) {
    return `
      ${this.renderRowOpen(index, 'is-user')}
        <span class="gs-main">${esc(u.name)}</span>
        <span class="gs-meta">${esc(u.employee_id)}${u.department_name ? ` &bull; ${esc(u.department_name)}` : ''}${u.designation ? ` &bull; ${esc(u.designation)}` : ''}</span>
        <span class="gs-action">User Management</span>
      </li>`;
  },

  renderInfoRow(u) {
    return `<li class="gs-item is-info" role="presentation"><span class="gs-main">${esc(u.name)}</span><span class="gs-meta">${esc(u.employee_id)}</span></li>`;
  }
};

window.SearchComponent = SearchComponent;
