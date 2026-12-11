/**
 * Corporate Admin Services Portal - Module Hub
 *
 * Full-screen tile picker shown after sign-in and from the sidebar's
 * "Home / Switch Module" button. Picking a tile scopes the sidebar to that
 * service; Car Booking and Bus Booking open their own portals in a new tab.
 */

const HubComponent = {
  activeModule: null,
  isOpen: false,

  modules: [
    { id: 'conference', view: 'conference', title: 'Conference Room', color: '#174C86',
      desc: 'Check live availability and book meeting rooms by the half hour.',
      icon: '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>' },
    { id: 'pantry', view: 'pantry', title: 'Pantry Services', color: '#B45309',
      desc: 'Order tea, coffee, snacks and refreshments for your meetings.',
      icon: '<path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/>' },
    { id: 'flagoff', view: 'flagoff', title: 'Flag Off Ceremony', color: '#B91C1C',
      desc: 'Plan stage, seating, guests and logistics for a flag off event.',
      icon: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>' },
    { id: 'fat', view: 'fat', title: 'FATs Arrangements', color: '#0F766E',
      desc: 'Arrange Factory Acceptance Tests: visitors, venue, meals and transport.',
      icon: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>' },
    { id: 'industrialVisit', view: 'industrialVisit', title: 'Industrial Visit', color: '#6D28D9',
      desc: 'Host groups at the complex with guides, safety and hospitality.',
      icon: '<path d="M2 20h20"/><path d="M6 20V8l6-4 6 4v12"/><path d="M10 12h4"/>' },
    { id: 'stationery', view: 'stationery', title: 'Stationery Requirement', color: '#4D7C0F',
      desc: 'Raise requests for stationery and office supplies, and track them.',
      icon: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>' },
    { id: 'laptopMobile', view: 'deviceForms', title: 'Laptop & Mobile Forms', color: '#BE5B0C',
      desc: 'Laptop gate pass and mobile phone permission forms with DH approval.',
      icon: '<rect x="2" y="5" width="14" height="10" rx="1.5"/><path d="M1 19h16"/><rect x="18" y="8" width="4.5" height="9" rx="1"/><line x1="19.8" y1="15" x2="20.7" y2="15"/>' },
    { id: 'car', external: 'https://vpwpdecom.ltdic.com/portal/Car-Booking/#/login', title: 'Car Booking', color: '#0369A1',
      desc: 'Opens the official portal for corporate car and vehicle booking.',
      icon: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>' },
    { id: 'bus', external: 'https://vpwpdecom.ltdic.com/portal/ECBS', title: 'Employee Bus Booking', color: '#A21CAF',
      desc: 'Opens the Employee Commute and Bus Booking Service (ECBS) portal.',
      icon: '<rect x="4" y="3" width="16" height="15" rx="2"/><path d="M4 10h16"/><circle cx="8" cy="14" r="1"/><circle cx="16" cy="14" r="1"/><path d="M6 18v2.5"/><path d="M18 18v2.5"/>' }
  ],

  init() {
    this.el = document.createElement('div');
    this.el.id = 'moduleHub';
    this.el.className = 'module-hub';
    this.el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(this.el);

    // Keep the sidebar scope in step when a view is opened from elsewhere
    // (dashboard quick actions, notifications, etc).
    State.subscribe('viewChanged', (data) => {
      const m = this.moduleForView(data.viewName);
      if (m) this.setModule(m.id);
    });

    document.getElementById('navItemHome')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.open();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen && this.activeModule) this.close();
    });
  },

  moduleForView(viewName) {
    if (!viewName) return null;
    const key = viewName.indexOf('stationery') !== -1 || viewName === 'my-stationery' ? 'stationery' : viewName;
    return this.modules.find((m) => m.view === key) || null;
  },

  /** Scope the sidebar to one module: show only its service item and name it. */
  setModule(id) {
    this.activeModule = id;
    // All modules stay listed in the sidebar; the active one is highlighted
    // by the normal nav-item active state.
    document.querySelectorAll('.nav-item[data-module]').forEach((el) => el.classList.remove('is-module-hidden'));
    const title = document.getElementById('navModuleTitle');
    if (title) title.textContent = 'Service Requests';
    window.SidebarComponent?.updateActiveIndicator?.();
  },

  clearModule() {
    this.activeModule = null;
    this.setModule(null);
  },

  /** Page reload with a live session: land on the Dashboard (no remembered module). */
  restoreOrOpen() {
    this.clearModule();
    State.setView('dashboard');
  },

  render() {
    const user = State.currentUser || {};
    const first = String(user.name || '').trim().split(/\s+/)[0] || 'there';
    const greeting = (window.LoginComponent && LoginComponent.greeting) ? LoginComponent.greeting() : 'Welcome';
    const today = (window.LoginComponent && LoginComponent.todayText) ? LoginComponent.todayText() : '';
    const tiles = this.modules.map((m, i) => `
      <button type="button" class="hub-tile${m.id === this.activeModule ? ' is-current' : ''}" data-id="${esc(m.id)}"
              style="--tile:${esc(m.color)}; --i:${esc(i)}">
        <span class="hub-tile-icon">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${m.icon}</svg>
        </span>
        <span class="hub-tile-title">${esc(m.title)}</span>
        <span class="hub-tile-desc">${esc(m.desc)}</span>
        <span class="hub-tile-go">${m.external ? 'Open portal' : 'Open'}<span class="hub-arrow" aria-hidden="true">${m.external ? '↗' : '→'}</span></span>
      </button>`).join('');

    this.el.innerHTML = `
      <header class="hub-top">
        <div class="hub-brand">
          <img src="assets/lt_logo.png" alt="L&amp;T">
          <span>SSC Admin Portal</span>
        </div>
        <div class="hub-top-actions">
          <button type="button" class="btn btn-secondary hub-feedback" id="hubFeedbackBtn" title="Tell us what you think of the portal">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            <span>Feedback</span>
          </button>
          <button type="button" class="btn btn-danger hub-logout" id="hubLogoutBtn" data-onclick="window.signOutWithMotion(this)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
            <span>Logout</span>
          </button>
        </div>
      </header>
      <section class="hub-body">
        <h1 class="hub-welcome">${esc(greeting)}, ${esc(first)}</h1>
        <p class="hub-sub">${esc(today)} &middot; What would you like to arrange today?</p>
        <div class="hub-day" id="hubDay" aria-live="polite"></div>
        <div class="hub-rate" id="hubRatingsPrompt"></div>
        <div class="hub-grid">${tiles}</div>
        <div class="hub-actions">
        <button type="button" class="hub-dash-link" id="hubDashLink">
          <svg class="hub-dash-ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>
          <span class="hub-dash-text"><strong>Go to Dashboard</strong><small>Overview, approvals and activity</small></span>
          <span class="hub-dash-arrow" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg></span>
        </button>
        <button type="button" class="hub-approvals" id="hubApprovalsBtn" style="display: none;" data-onclick="HubComponent.openApprovals()"></button>
        </div>
      </section>`;

    this.el.querySelectorAll('.hub-tile').forEach((btn) => {
      btn.addEventListener('click', () => this.pick(btn.dataset.id));
    });
    this.el.querySelector('#hubFeedbackBtn').addEventListener('click', () => {
      this.clearModule();
      State.setView('feedback');
      this.close();
    });
    this.el.querySelector('#hubDashLink').addEventListener('click', () => {
      this.clearModule();
      State.setView('dashboard');
      this.close();
    });
    this.loadSummary();
    if (window.RatingsComponent) RatingsComponent.loadPending();
  },

  /* ---------- what needs the person's attention: tile badges, "your day" strip, admin approvals button ---------- */
  async loadSummary() {
    const token = (this._summaryToken = (this._summaryToken || 0) + 1);
    try {
      const data = await API.request('/hub/summary');
      if (token !== this._summaryToken || !this.isOpen) return;     // the hub was closed or redrawn meanwhile
      this.paintBadges(data.badges || {});
      this.paintDay(data.your_day || {});
      this.paintApprovals(data);
    } catch (e) {
      console.warn('Home summary unavailable:', e && e.message);     // the tiles work without it
    }
  },

  paintBadges(badges) {
    this.el.querySelectorAll('.hub-tile').forEach((tile) => {
      tile.querySelector('.hub-tile-badge')?.remove();
      const b = badges[tile.dataset.id];
      if (!b || !b.count) return;
      const span = document.createElement('span');
      span.className = 'hub-tile-badge is-' + String(b.tone).replace(/[^a-z]/g, '');
      span.textContent = b.count + ' ' + b.label;
      span.setAttribute('title', b.count + ' ' + b.label);
      tile.appendChild(span);
    });
  },

  whenText(item) {
    if (item.is_today) return 'Today';
    try {
      return new Date(item.date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    } catch (e) {
      return item.date;
    }
  },

  renderDayCard(kind, label, main, sub, clickHtml, iconHtml) {
    return `
      <button type="button" class="hub-day-card is-${esc(kind)}" data-onclick="${clickHtml}">
        <span class="hub-day-ico"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconHtml}</svg></span>
        <span class="hub-day-text">
          <span class="hub-day-label">${esc(label)}</span>
          <span class="hub-day-main">${esc(main)}</span>
          <span class="hub-day-sub">${esc(sub)}</span>
        </span>
      </button>`;
  },

  paintDay(day) {
    const host = this.el.querySelector('#hubDay');
    if (!host) return;
    const cards = [];
    const nxt = day.next;
    if (nxt) {
      const parts = [this.whenText(nxt), `${nxt.start_time}\u2013${nxt.end_time}`];
      if (nxt.place) parts.push(nxt.place);
      const clickHtml = 'HubComponent.openRequest(' + jsArg(nxt.request_id) + ')';
      cards.push(this.renderDayCard('next', nxt.in_progress ? 'Happening now' : 'Next up', nxt.title, parts.join(' \u00b7 '), clickHtml,
        '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>'));
    }
    if (day.pending_approval > 0) {
      const n = day.pending_approval;
      cards.push(this.renderDayCard('wait', 'Waiting for approval', n + (n === 1 ? ' request' : ' requests'), 'Tap to follow them up',
        'HubComponent.openMyRequests()', '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4a2 2 0 0 0-.6 1.4V22"/><path d="M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4A2 2 0 0 0 17 6.2V2"/>'));
    }
    const att = (day.attention || [])[0];
    if (att) {
      const more = day.attention_total > 1 ? ` \u00b7 +${day.attention_total - 1} more` : '';
      const clickHtml = 'HubComponent.openRequest(' + jsArg(att.request_id) + ')';
      cards.push(this.renderDayCard('act', 'Needs your action', att.title, `${att.status_label} \u00b7 ${att.request_number}${more}`, clickHtml,
        '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>'));
    }
    const cardsHtml = cards.join('');
    host.innerHTML = cardsHtml;
    host.classList.toggle('has-cards', cards.length > 0);
  },

  paintApprovals(data) {
    const btn = this.el.querySelector('#hubApprovalsBtn');
    if (!btn) return;
    if (!data.is_admin) { btn.style.display = 'none'; return; }
    const n = Number(data.pending_approvals || 0);
    btn.style.display = '';
    btn.classList.toggle('has-pending', n > 0);
    const subText = n > 0 ? 'Waiting for your decision' : 'Nothing waiting for review';
    btn.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg><span class="hub-approvals-text"><strong>Pending approvals</strong><small>${esc(subText)}</small></span><b class="hub-approvals-n">${esc(n)}</b>`;
  },

  /* ---------- where the hub's shortcuts lead ---------- */
  openRequest(id) {
    this.clearModule();
    State.setView('my-requests', { status: 'ALL', date: '', type: '', department_id: '', search: '' });
    this.close();
    setTimeout(() => window.RequestsComponent?.openRequestDrawer(id), 450);
  },

  openMyRequests() {
    this.clearModule();
    State.setView('my-requests', { status: 'PENDING_APPROVAL', date: '', type: '', department_id: '', search: '' });
    this.close();
  },

  openApprovals() {
    this.clearModule();
    State.setView('requests', { status: 'PENDING_APPROVAL', date: '', type: '', department_id: '', search: '' });
    this.close();
  },

  esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },

  pick(id) {
    const mod = this.modules.find((m) => m.id === id);
    if (!mod) return;
    if (mod.external) {
      window.open(mod.external, '_blank', 'noopener,noreferrer');
      return;
    }
    if (this._picking) return;
    const go = () => {
      this._picking = false;
      this.setModule(mod.id);
      State.setView(mod.view);
      this.close();
      window.playSidebarIntro?.();
    };
    const tile = this.el.querySelector(`.hub-tile[data-id="${id}"]`);
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!tile || reduce) { go(); return; }
    // The chosen tile swells and floods with its colour while the rest recede
    this._picking = true;
    this.el.classList.add('is-launching');
    tile.classList.add('is-launch');
    setTimeout(go, 320);
  },

  open() {
    if (!State.currentUser) return;
    this.render();
    this.isOpen = true;
    this.el.setAttribute('aria-hidden', 'false');
    this.el.classList.remove('is-leaving', 'is-launching');
    this.el.classList.add('is-open');
    document.body.classList.add('hub-open');
    this.el.scrollTop = 0;
    this.el.querySelector('.hub-tile')?.focus({ preventScroll: true });
  },

  close(immediate) {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('hub-open');
    if (immediate) {
      this.el.classList.remove('is-open', 'is-leaving');
      return;
    }
    this.el.classList.add('is-leaving');
    setTimeout(() => {
      if (!this.isOpen) this.el.classList.remove('is-open', 'is-leaving');
    }, 260);
  }
};

window.HubComponent = HubComponent;
