/**
 * Corporate Admin Services Portal - Dashboard Component
 */

const DashboardComponent = {
  containerId: 'dashboardView',

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'dashboard') {
        this.render();
      }
    });
    State.subscribe('userChanged', () => {
      if (State.activeView === 'dashboard') {
        this.render();
      }
    });
  },

  // Grey placeholder shapes that mirror the real layout: header, KPI strip, launcher cards, list.
  renderSkelBar(width, height) {
    return `<span class="dash-skel-bar" style="--w: ${esc(width)}; --h: ${esc(height)};"></span>`;
  },

  renderSkeleton() {
    const cellHtml = `<div class="dash-skel-cell">${this.renderSkelBar('55%', '12px')}${this.renderSkelBar('40%', '34px')}${this.renderSkelBar('70%', '10px')}</div>`;
    const cardHtml = `
      <div class="dash-skel-card">
        <span class="dash-skel-bar dash-skel-icon" style="--h: 46px;"></span>
        <div class="dash-skel-card-text">${this.renderSkelBar('60%', '14px')}${this.renderSkelBar('90%', '10px')}</div>
      </div>`;
    const rowHtml = `<div class="dash-skel-row">${this.renderSkelBar('30%', '14px')}${this.renderSkelBar('55%', '10px')}${this.renderSkelBar('100%', '14px')}</div>`;
    const cellsHtml = cellHtml.repeat(6);
    const cardsHtml = cardHtml.repeat(3);
    const rowsHtml = rowHtml.repeat(3);

    return `
      <div class="dash-skel" role="status" aria-busy="true">
        <span class="dash-sr-only">Loading dashboard</span>
        <div class="dash-skel-head">${this.renderSkelBar('280px', '26px')}${this.renderSkelBar('190px', '12px')}</div>
        <div class="dash-skel-strip">${cellsHtml}</div>
        <div class="dash-skel-cards">${cardsHtml}</div>
        <div class="dash-skel-list">${rowsHtml}</div>
      </div>
    `;
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    container.innerHTML = this.renderSkeleton();

    try {
      const user = State.currentUser;
      const isAdmin = State.isAdmin();

      // Fetch requests and metrics
      // /api/reports is admin-only; only admins need (and may fetch) it.
      const [reqRes, repRes] = await Promise.all([
        API.getRequests({ my_only: !isAdmin }),
        isAdmin ? API.getReports() : Promise.resolve(null)
      ]);

      const requests = reqRes.requests || [];

      if (isAdmin) {
        this.renderAdminDashboard(container, requests, repRes);
      } else {
        this.renderEmployeeDashboard(container, requests);
      }
      if (window.RatingsComponent) RatingsComponent.mount(isAdmin);
    } catch (e) {
      console.error(e);
      container.innerHTML = `<div class="toast-error" style="padding: 16px; border-radius: 8px;">Failed to load dashboard: ${esc(e.message || e)}</div>`;
    }
  },

  renderEmployeeDashboard(container, requests) {
    const user = State.currentUser;

    // Calculate personal stats
    const total = requests.length;
    const pending = requests.filter(r => ['SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW'].includes(r.status)).length;
    const approved = requests.filter(r => r.status === 'APPROVED').length;
    const inProgress = requests.filter(r => ['IN_PROGRESS', 'ASSIGNED'].includes(r.status)).length;
    const completed = requests.filter(r => r.status === 'COMPLETED').length;
    const rejected = requests.filter(r => ['REJECTED', 'CANCELLED'].includes(r.status)).length;

    // Upcoming requests (dates are compared as the user's local calendar day, not UTC)
    const todayStr = this.localDateStr(new Date());
    const upcoming = requests.filter(r => this.dateKey(r.request_date) >= todayStr && !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(r.status));

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Welcome back, ${esc(user.name)}</h1>
          <p class="page-subtitle">${esc(user.department_name || 'Corporate Employee')} &bull; ID: ${esc(user.employee_id)}</p>
        </div>
      </div>

      <div id="ratingsPrompt"></div>

      <!-- Metric Cards Grid -->
      <div class="kpi-grid">
        <button type="button" class="kpi-card" data-onclick="State.setView('my-requests', { status: 'ALL', date: '', type: '', department_id: '', search: '' })" title="Click to view all your raised requests">
          <span class="kpi-card-header">
            <span class="kpi-label">Total Requests</span>
            <span class="kpi-icon-pill">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            </span>
          </span>
          <span class="kpi-value">${esc(total)}</span>
          <span class="kpi-subtext">Lifetime requests raised</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('my-requests', { status: 'PENDING_APPROVAL', date: '', type: '', department_id: '', search: '' })" title="Click to view requests awaiting approval">
          <span class="kpi-card-header">
            <span class="kpi-label">Pending Approval</span>
            <span class="kpi-icon-pill tone-amber">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            </span>
          </span>
          <span class="kpi-value tone-amber">${esc(pending)}</span>
          <span class="kpi-subtext">Under review with Admin</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('my-requests', { status: 'APPROVED', date: '', type: '', department_id: '', search: '' })" title="Click to view approved requests">
          <span class="kpi-card-header">
            <span class="kpi-label">Approved</span>
            <span class="kpi-icon-pill tone-green">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
            </span>
          </span>
          <span class="kpi-value tone-green">${esc(approved)}</span>
          <span class="kpi-subtext">Confirmed & scheduled</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('my-requests', { status: 'IN_PROGRESS', date: '', type: '', department_id: '', search: '' })" title="Click to view requests currently in progress">
          <span class="kpi-card-header">
            <span class="kpi-label">In Progress</span>
            <span class="kpi-icon-pill tone-blue">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            </span>
          </span>
          <span class="kpi-value tone-blue">${esc(inProgress)}</span>
          <span class="kpi-subtext">Currently being fulfilled</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('my-requests', { status: 'COMPLETED', date: '', type: '', department_id: '', search: '' })" title="Click to view completed requests">
          <span class="kpi-card-header">
            <span class="kpi-label">Completed</span>
            <span class="kpi-icon-pill tone-green">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
            </span>
          </span>
          <span class="kpi-value">${esc(completed)}</span>
          <span class="kpi-subtext">Fulfilled successfully</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('my-requests', { status: 'REJECTED', date: '', type: '', department_id: '', search: '' })" title="Click to view rejected/cancelled requests">
          <span class="kpi-card-header">
            <span class="kpi-label">Rejected / Cancelled</span>
            <span class="kpi-icon-pill tone-red">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
            </span>
          </span>
          <span class="kpi-value tone-red">${esc(rejected)}</span>
          <span class="kpi-subtext">Unsuccessful requests</span>
        </button>
      </div>

      <!-- Quick Actions Launchpad -->
      <h3 style="font-size: 1.05rem; font-weight: 700; margin-bottom: 12px; color: var(--text-main);">Start a request</h3>
      <div class="quick-launch-grid">
        <button type="button" class="quick-action-card" data-onclick="State.setView('conference')">
          <span class="quick-action-icon tone-blue">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Book Conference Room</span>
            <span class="quick-action-desc">Reserve Ganga, Godavari, or Yamuna with VC, catering, and guest amenities.</span>
          </span>
        </button>

        <button type="button" class="quick-action-card" data-onclick="AvailabilityComponent.open()">
          <span class="quick-action-icon tone-green">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Check Room Availability</span>
            <span class="quick-action-desc">See which rooms are free today or this week before you book.</span>
          </span>
        </button>

        <button type="button" class="quick-action-card" data-onclick="State.setView('pantry')">
          <span class="quick-action-icon tone-amber">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Request Pantry Service</span>
            <span class="quick-action-desc">Tea, coffee, snacks and water for meetings.</span>
          </span>
        </button>

        <button type="button" class="quick-action-card" data-onclick="State.setView('flagoff')">
          <span class="quick-action-icon tone-violet">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Request Flag Off Ceremony</span>
            <span class="quick-action-desc">Arrange project launch garland vehicles, traditional sweets, coconuts, lamp & IT audio.</span>
          </span>
        </button>

                <button type="button" class="quick-action-card" data-onclick="State.setView('fat')">
          <span class="quick-action-icon tone-navy">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Request FATs Arrangements</span>
            <span class="quick-action-desc">Coordinate table/chairs setup, puja items, inhouse photographer, tea/coffee & evening snacks.</span>
          </span>
        </button>

        <button type="button" class="quick-action-card" data-onclick="State.setView('industrialVisit')">
          <span class="quick-action-icon tone-violet">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 20h20"/><path d="M6 20V8l6-4 6 4v12"/><path d="M10 12h4"/></svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Industrial Visit</span>
            <span class="quick-action-desc">Coordinate VIP delegations, plant route passes, mementos, dining, tea serving & media coverage.</span>
          </span>
        </button>

        <button type="button" class="quick-action-card" data-onclick="State.setView('stationery')">
          <span class="quick-action-icon tone-green">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Request Stationery</span>
            <span class="quick-action-desc">Order paper reams, pens, markers, desk accessories & files from the approved master catalog.</span>
          </span>
        </button>

        <button type="button" class="quick-action-card" data-onclick="window.open('https://vpwpdecom.ltdic.com/portal/Car-Booking/#/login', '_blank', 'noopener,noreferrer')">
          <span class="quick-action-icon tone-blue">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/>
              <circle cx="7" cy="17" r="2"/>
              <path d="M9 17h6"/>
              <circle cx="17" cy="17" r="2"/>
            </svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Car Booking <span style="font-size: 0.75rem; opacity: 0.7;">↗</span></span>
            <span class="quick-action-desc">Direct access to the official portal for corporate car booking and vehicle arrangements.</span>
          </span>
        </button>

        <button type="button" class="quick-action-card" data-onclick="window.open('https://vpwpdecom.ltdic.com/portal/ECBS', '_blank', 'noopener,noreferrer')">
          <span class="quick-action-icon tone-orange">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="4" y="3" width="16" height="15" rx="2"/>
              <path d="M4 10h16"/>
              <circle cx="8" cy="14" r="1"/>
              <circle cx="16" cy="14" r="1"/>
              <path d="M6 18v2.5"/>
              <path d="M18 18v2.5"/>
            </svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Employee Bus Booking Portal <span style="font-size: 0.75rem; opacity: 0.7;">↗</span></span>
            <span class="quick-action-desc">Direct access to the Employee Commute & Bus Booking Service (ECBS) portal.</span>
          </span>
        </button>

        <button type="button" class="quick-action-card" data-onclick="State.setView('deviceForms')">
          <span class="quick-action-icon tone-bronze">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="2" y="5" width="14" height="10" rx="1.5"/>
              <path d="M1 19h16"/>
              <rect x="18" y="8" width="4.5" height="9" rx="1"/>
            </svg>
          </span>
          <span class="quick-action-info">
            <span class="quick-action-title">Laptop & Mobile Forms</span>
            <span class="quick-action-desc">Laptop gate pass and mobile permission forms with DH approval and validity tracking.</span>
          </span>
        </button>
      </div>

      <!-- Upcoming bookings agenda -->
      <div class="card-table-wrapper" style="margin-top: 24px;">
        <div class="table-toolbar">
          <div style="font-weight: 700; font-size: 1rem;">My Upcoming Activities</div>
          <button class="btn btn-secondary btn-sm" data-onclick="State.setView('my-requests')">View All History</button>
        </div>
        ${this.renderUpcomingAgenda(upcoming, todayStr)}
      </div>
    `;
  },

  /* ---------- date helpers (local calendar day, never UTC) ---------- */
  localDateStr(d) {
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
  },

  dateKey(value) {
    return String(value || '').slice(0, 10);
  },

  /* ---------- status tracker ---------- */
  TRACKER_STEPS: ['Submitted', 'Under review', 'Approved', 'In progress', 'Completed'],

  // status -> index of the step the request is on (5 = every step done)
  TRACKER_INDEX: {
    SUBMITTED: 0, RE_SUBMITTED: 0, UNDER_REVIEW: 1,
    APPROVED: 2, ASSIGNED: 2, IN_PROGRESS: 3, COMPLETED: 5
  },

  // statuses that are off the happy path get a single note instead of the step bar
  TRACKER_NOTES: {
    DRAFT: { text: 'Draft - not submitted yet', cls: '' },
    RETURNED_FOR_CORRECTION: { text: 'Returned for correction', cls: 'is-warn' },
    REJECTED: { text: 'Rejected', cls: 'is-bad' },
    CANCELLED: { text: 'Cancelled', cls: 'is-bad' }
  },

  renderStatusTracker(status) {
    const key = String(status || '');
    const steps = this.TRACKER_STEPS;

    if (Object.prototype.hasOwnProperty.call(this.TRACKER_NOTES, key)) {
      const note = this.TRACKER_NOTES[key];
      return `<span class="trk-note ${esc(note.cls)}">${esc(note.text)}</span>`;
    }
    if (!Object.prototype.hasOwnProperty.call(this.TRACKER_INDEX, key)) return '';

    const cur = this.TRACKER_INDEX[key];
    const summary = cur >= steps.length
      ? 'All steps complete'
      : `Step ${cur + 1} of ${steps.length}: ${steps[cur]}`;

    return `
      <ol class="trk" aria-label="Request progress. ${esc(summary)}">
        ${steps.map((label, i) => {
          const state = i < cur ? 'is-done' : (i === cur ? 'is-current' : '');
          return `<li class="trk-step ${esc(state)}"${i === cur ? ' aria-current="step"' : ''}><span class="trk-dot" aria-hidden="true"></span><span class="trk-label">${esc(label)}</span></li>`;
        }).join('')}
      </ol>
    `;
  },

  /* ---------- change or withdraw a pending request ---------- */
  PENDING_STATUSES: ['SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW'],
  _cancelling: new Set(),     // request ids being cancelled right now (a double click must not send twice)

  async cancelRequest(reqId, label) {
    if (this._cancelling.has(reqId)) return;
    if (!window.confirm(`Cancel request ${label}? This cannot be undone.`)) return;
    this._cancelling.add(reqId);
    try {
      await API.executeRequestAction(reqId, 'CANCEL', '', 'Cancelled by user');
      State.showToast('Request cancelled.', 'success');
      await this.render();
    } catch (e) {
      State.showToast((e && e.message) || 'Could not cancel the request.', 'error');
    } finally {
      this._cancelling.delete(reqId);
    }
  },

  /* ---------- upcoming bookings agenda ---------- */
  AGENDA_TYPES: {
    CONFERENCE_ROOM: { label: 'Room', tone: 'blue' },
    PANTRY: { label: 'Pantry', tone: 'amber' },
    FLAG_OFF: { label: 'Flag Off', tone: 'violet' },
    FAT: { label: 'FATs', tone: 'navy' },
    INDUSTRIAL_VISIT: { label: 'Industrial Visit', tone: 'violet' },
    STATIONERY: { label: 'Stationery', tone: 'green' }
  },

  agendaDayLabel(key, todayStr, tomorrowStr) {
    const parts = key.split('-');
    let datePart = key;
    if (parts.length === 3) {
      // build from parts so the weekday is the local one (new Date('YYYY-MM-DD') is UTC)
      const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      const weekday = d.toLocaleDateString('en-IN', { weekday: 'short' });
      datePart = `${weekday} · ${State.formatDate(key)}`;
    }
    if (key === todayStr) return `Today · ${State.formatDate(key)}`;
    if (key === tomorrowStr) return `Tomorrow · ${State.formatDate(key)}`;
    return datePart;
  },

  renderUpcomingAgenda(list, todayStr) {
    if (!list || list.length === 0) {
      return `
        <div class="agenda-empty">
          <div class="agenda-empty-title">No upcoming requests</div>
          <div class="agenda-empty-text">Book a room or raise a request and it will show up here.</div>
          <button type="button" class="btn btn-primary btn-sm" data-onclick="State.setView('conference')">Book a room</button>
        </div>
      `;
    }

    const sorted = [...list].sort((a, b) =>
      this.dateKey(a.request_date).localeCompare(this.dateKey(b.request_date)) ||
      String(a.start_time || '').localeCompare(String(b.start_time || '')) ||
      (a.id || 0) - (b.id || 0)
    );
    const shown = sorted.slice(0, 5);

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = this.localDateStr(tomorrow);

    // group by day, keeping the sorted order
    const groups = [];
    shown.forEach(r => {
      const key = this.dateKey(r.request_date);
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) {
        g = { key, items: [] };
        groups.push(g);
      }
      g.items.push(r);
    });

    const groupsHtml = groups.map(g => this.renderAgendaGroup(g, todayStr, tomorrowStr)).join('');
    return `<div class="agenda">${groupsHtml}</div>`;
  },

  renderAgendaGroup(g, todayStr, tomorrowStr) {
    const itemsHtml = g.items.map(r => this.renderAgendaItem(r)).join('');
    return `
      <section class="agenda-group">
        <h4 class="agenda-day${g.key === todayStr ? ' is-today' : ''}">${esc(this.agendaDayLabel(g.key, todayStr, tomorrowStr))}</h4>
        <ul class="agenda-list">${itemsHtml}</ul>
      </section>
    `;
  },

  renderAgendaItem(r) {
    const type = this.AGENDA_TYPES[r.request_type] || { label: String(r.request_type || 'Request').replace(/_/g, ' '), tone: 'navy' };
    const place = r.conf_room_name || r.location || '';
    const reqNum = State.formatRequestNumber(r.request_number);
    const status = String(r.status || '');
    const time = r.start_time
      ? (r.end_time ? `${r.start_time} – ${r.end_time}` : String(r.start_time))
      : '—';

    // a request that is still waiting for a decision can be changed or withdrawn right here
    const actionsHtml = this.PENDING_STATUSES.includes(status) ? `
          <button type="button" class="btn btn-outline btn-sm" data-onclick="window.RequestsComponent?.modifyBooking(${jsArg(r.id)})" aria-label="Edit request ${esc(reqNum || r.id)}">Edit</button>
          <button type="button" class="btn btn-outline btn-sm agenda-cancel" data-onclick="DashboardComponent.cancelRequest(${jsArg(r.id)}, ${jsArg(reqNum || String(r.id))})" aria-label="Cancel request ${esc(reqNum || r.id)}">Cancel</button>` : '';

    return `
      <li class="agenda-item">
        <div class="agenda-time">${esc(time)}</div>
        <div class="agenda-main">
          <div class="agenda-title">${esc(r.meeting_title || 'Untitled request')}</div>
          <div class="agenda-meta">
            <span class="agenda-type tone-${esc(type.tone)}">${esc(type.label)}</span>
            ${place ? `<span>${esc(place)}</span>` : ''}
            ${reqNum ? `<span class="agenda-reqno">${esc(reqNum)}</span>` : ''}
          </div>
        </div>
        <div class="agenda-side">
          <span class="status-pill status-${esc(status)}">${esc(status.replace(/_/g, ' '))}</span>
          <button type="button" class="btn btn-secondary btn-sm" data-onclick="window.RequestsComponent?.openRequestDrawer(${jsArg(r.id)})" aria-label="View request ${esc(reqNum || r.id)}">View</button>${actionsHtml}
        </div>
        <div class="agenda-track">${this.renderStatusTracker(status)}</div>
      </li>
    `;
  },

  renderAdminDashboard(container, requests, repRes) {
    const user = State.currentUser;
    const kpis = repRes.kpi_counts || {};
    const workload = repRes.workload || [];
    const sla = repRes.sla_metrics || {};

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Admin Operations Command Center</h1>
          <p class="page-subtitle">${esc(user.role_display_name)} &bull; Live Operations & Schedule Management</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-onclick="State.setView('requests', { status: 'PENDING_APPROVAL', date: '', type: '', department_id: '', search: '' })">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
            Review Approvals (${esc(kpis.pending_approval || 0)})
          </button>
        </div>
      </div>

      <!-- Admin KPI Summary Grid -->
      <div class="kpi-grid">
        <button type="button" class="kpi-card" data-onclick="State.setView('requests', { date: 'TODAY', status: 'ALL', type: '', department_id: '', search: '' })" title="Click to filter today's scheduled requests">
          <span class="kpi-card-header">
            <span class="kpi-label">Today's Requests</span>
            <span class="kpi-icon-pill"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></span>
          </span>
          <span class="kpi-value">${esc(kpis.today_total || 0)}</span>
          <span class="kpi-subtext">Events scheduled for today</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('requests', { status: 'PENDING_APPROVAL', date: '', type: '', department_id: '', search: '' })" title="Click to filter pending approval requests">
          <span class="kpi-card-header">
            <span class="kpi-label">Pending Approval</span>
            <span class="kpi-icon-pill tone-amber"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></span>
          </span>
          <span class="kpi-value tone-amber">${esc(kpis.pending_approval || 0)}</span>
          <span class="kpi-subtext">Awaiting manager review</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('requests', { type: 'CONFERENCE_ROOM', date: 'TODAY', status: 'ALL', department_id: '', search: '' })" title="Click to filter today's conference room bookings">
          <span class="kpi-card-header">
            <span class="kpi-label">Room Bookings</span>
            <span class="kpi-icon-pill tone-blue"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg></span>
          </span>
          <span class="kpi-value tone-blue">${esc(kpis.today_room_bookings || 0)}</span>
          <span class="kpi-subtext">Rooms reserved today</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('requests', { type: 'PANTRY', date: 'TODAY', status: 'ALL', department_id: '', search: '' })" title="Click to filter today's pantry requests">
          <span class="kpi-card-header">
            <span class="kpi-label">Pantry Requests</span>
            <span class="kpi-icon-pill tone-amber"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/></svg></span>
          </span>
          <span class="kpi-value">${esc(kpis.today_pantry || 0)}</span>
          <span class="kpi-subtext">Beverage deliveries</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('requests', { type: 'FLAG_OFF', date: '', status: 'ALL', department_id: '', search: '' })" title="Click to filter all flag off ceremony requests">
          <span class="kpi-card-header">
            <span class="kpi-label">Flag Off Events</span>
            <span class="kpi-icon-pill tone-violet"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg></span>
          </span>
          <span class="kpi-value tone-violet">${esc(kpis.flag_off_total || 0)}</span>
          <span class="kpi-subtext">Total ceremonies</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('requests', { status: 'IN_PROGRESS', date: '', type: '', department_id: '', search: '' })" title="Click to filter in-progress requests">
          <span class="kpi-card-header">
            <span class="kpi-label">In Progress</span>
            <span class="kpi-icon-pill tone-blue"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg></span>
          </span>
          <span class="kpi-value tone-blue">${esc(kpis.in_progress || 0)}</span>
          <span class="kpi-subtext">Being fulfilled now</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('reports')" title="Click to view SLA analytics in Reports">
          <span class="kpi-card-header">
            <span class="kpi-label">SLA Adherence</span>
            <span class="kpi-icon-pill tone-green"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg></span>
          </span>
          <span class="kpi-value tone-green">${esc(sla.sla_met_pct != null ? sla.sla_met_pct + '%' : '—')}</span>
          <span class="kpi-subtext">Avg response: ${esc(sla.avg_response_mins != null ? sla.avg_response_mins + 'm' : '—')}</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('requests', { status: 'OVERDUE', date: '', type: '', department_id: '', search: '' })" title="Click to filter overdue requests needing attention">
          <span class="kpi-card-header">
            <span class="kpi-label">Overdue</span>
            <span class="kpi-icon-pill tone-red"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></span>
          </span>
          <span class="kpi-value tone-red">${esc(kpis.overdue || 0)}</span>
          <span class="kpi-subtext">Needs urgent action</span>
        </button>

        <button type="button" class="kpi-card" data-onclick="State.setView('stationery-manage')" title="Click to manage stationery requirement approvals & issuance">
          <span class="kpi-card-header">
            <span class="kpi-label">Stationery Approval</span>
            <span class="kpi-icon-pill tone-green"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></span>
          </span>
          <span class="kpi-value tone-green">${esc((repRes.stationery_summary?.pending_approval || 0))}</span>
          <span class="kpi-subtext">Pending approval &bull; ${esc((repRes.stationery_summary?.pending_issue || 0))} to issue</span>
        </button>
      </div>

      <div id="satisfactionPanel" style="margin-top: 24px;"></div>

      <!-- Top Requested Stationery Items Widget -->
      ${(() => {
        const stnSummary = repRes.stationery_summary || {};
        const topItems = stnSummary.top_items || [];
        if (topItems.length === 0) return '';
        return `
          <div class="card-table-wrapper" style="margin-top: 24px;">
            <div class="table-toolbar">
              <div style="font-weight: 700; font-size: 1rem; color: var(--text-main);">
                Top Requested Stationery Items (Corporate Store)
              </div>
              <button class="btn btn-secondary btn-sm" data-onclick="State.setView('stationery-manage')">Manage All Requirements</button>
            </div>
            <div class="data-table-container">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Item Description</th>
                    <th>UOM</th>
                    <th style="text-align: center;">Total Qty Requested</th>
                    <th style="text-align: right;">Total Estimated Spend (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  ${topItems.map((it, idx) => `
                    <tr>
                      <td style="font-weight: 700; font-size: 0.88rem;">
                        <span style="display: inline-block; width: 20px; color: var(--primary);">#${esc(idx + 1)}</span> ${esc(it.item_name)}
                      </td>
                      <td style="font-size: 0.84rem; color: var(--text-secondary);">${esc(it.uom)}</td>
                      <td style="text-align: center; font-weight: 800; font-size: 0.92rem; color: #2563EB;">${esc(it.total_qty)}</td>
                      <td style="text-align: right; font-weight: 800; font-family: 'IBM Plex Mono', monospace; font-size: 0.9rem;">
                        ₹${esc((it.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 }))}
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      })()}

      <!-- Operational Schedule & Workload Row -->
      <div class="dash-schedule-row" style="display: grid; grid-template-columns: 2.2fr 1fr; gap: 24px; margin-top: 24px;">
        <!-- Today's Schedule Table -->
        <div class="card-table-wrapper">
          <div class="table-toolbar">
            <div style="font-weight: 700; font-size: 1rem;">Operations Schedule</div>
            <div style="display: flex; gap: 8px;">
              <button class="btn btn-secondary btn-sm active" id="filterTodayBtn">Today</button>
              <button class="btn btn-secondary btn-sm" id="filterTomorrowBtn">Tomorrow</button>
              <button class="btn btn-secondary btn-sm" id="filterWeekBtn">This Week</button>
              <button class="btn btn-secondary btn-sm" id="filterAllBtn">All</button>
            </div>
          </div>
          <div id="adminScheduleTableContainer">
            ${this.renderRequestsTable(requests.filter(r => r.request_date === new Date().toISOString().split('T')[0]), true, true)}
          </div>
        </div>

        <!-- Workload Distribution Column -->
        <div class="card-table-wrapper" style="padding: 20px;">
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px;">
            <div style="font-weight: 700; font-size: 1rem;">Admin Team Workload</div>
            <button class="btn btn-outline btn-sm" data-onclick="State.setView('tasks')">Task Board</button>
          </div>

          <div class="dash-scroll" style="display: flex; flex-direction: column; gap: 12px;">
            ${workload.map(w => `
              <div style="background-color: var(--bg-subtle); padding: 12px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                  <span style="font-weight: 600; font-size: 0.86rem;">${esc(w.admin_name)}</span>
                  <span class="nav-badge badge-primary">${esc(w.active_tasks || 0)} Active</span>
                </div>
                <div style="display: flex; gap: 12px; font-size: 0.76rem; color: var(--text-muted);">
                  <span>Total: ${esc(w.total_tasks)}</span>
                  <span>Pending: ${esc(w.pending_tasks || 0)}</span>
                  <span style="color: #059669;">Done: ${esc(w.completed_tasks || 0)}</span>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;

    this.bindScheduleFilterEvents(requests);
  },

  renderRequestsTable(requestsList, showAdminActions = false, scrollable = false) {
    if (!requestsList || requestsList.length === 0) {
      return '<div style="padding: 32px; text-align: center; color: var(--text-muted); font-size: 0.88rem;">No requests found for this period.</div>';
    }

    const pendingSet = new Set(['SUBMITTED', 'RE_SUBMITTED', 'UNDER_REVIEW']);
    const sortedList = [...requestsList].sort((a, b) => {
      const isPenA = pendingSet.has(a.status);
      const isPenB = pendingSet.has(b.status);
      if (isPenA && !isPenB) return -1;
      if (!isPenA && isPenB) return 1;
      if (isPenA && isPenB) {
        // Oldest request date first for admin action
        const dateA = a.request_date || '';
        const dateB = b.request_date || '';
        if (dateA !== dateB) return dateA.localeCompare(dateB);
        const timeA = a.start_time || '';
        const timeB = b.start_time || '';
        if (timeA !== timeB) return timeA.localeCompare(timeB);
        const tA = new Date(a.created_at || '').getTime();
        const tB = new Date(b.created_at || '').getTime();
        return tA - tB;
      }
      const dateA = new Date(a.request_date || '').getTime();
      const dateB = new Date(b.request_date || '').getTime();
      if (dateB !== dateA) return dateB - dateA;
      return (b.id || 0) - (a.id || 0);
    });

    const typeBadges = {
      'CONFERENCE_ROOM': `
        <span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px; background-color: #EFF6FF; color: #1D4ED8; font-weight: 600; font-size: 0.78rem; border: 1px solid #BFDBFE; white-space: nowrap;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
          <span>Room</span>
        </span>
      `,
      'PANTRY': `
        <span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px; background-color: #FEF3C7; color: #B45309; font-weight: 600; font-size: 0.78rem; border: 1px solid #FDE68A; white-space: nowrap;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>
          <span>Pantry</span>
        </span>
      `,
      'FLAG_OFF': `
        <span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px; background-color: #F5F3FF; color: #6D28D9; font-weight: 600; font-size: 0.78rem; border: 1px solid #DDD6FE; white-space: nowrap;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
          <span>Flag Off</span>
        </span>
      `,
      'FAT': `
        <span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px; background-color: #E8EEF6; color: #174C86; font-weight: 600; font-size: 0.78rem; border: 1px solid #B5C7DE; white-space: nowrap;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
          <span>FATs</span>
        </span>
      `,
      'INDUSTRIAL_VISIT': `
        <span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px; background-color: #EDE9FE; color: #5B21B6; font-weight: 600; font-size: 0.78rem; border: 1px solid #C4B5FD; white-space: nowrap;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 20h20"/><path d="M6 20V8l6-4 6 4v12"/><path d="M10 12h4"/></svg>
          <span>Industrial Visit</span>
        </span>
      `,
      'STATIONERY': `
        <span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px; background-color: #ECFDF5; color: #047857; font-weight: 600; font-size: 0.78rem; border: 1px solid #A7F3D0; white-space: nowrap;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          <span>Stationery</span>
        </span>
      `
    };

    return `
      <div class="${scrollable ? 'dash-scroll' : ''}"${scrollable ? '' : ' style="overflow-x: auto;"'}>
        <table class="data-table">
          ${scrollable ? `
          <!-- Preferred column widths: keeps the auto-layout from hoarding
               space in Status/Action while Title/Location starve.
               Min-content still acts as a hard floor for nowrap badges/buttons. -->
          <colgroup>
            <col style="width: 10%;">  <!-- Request ID -->
            <col style="width: 14%;">  <!-- Type -->
            <col style="width: 20%;">  <!-- Event / Title -->
            <col style="width: 9%;">   <!-- Date -->
            <col style="width: 10%;">  <!-- Time -->
            <col style="width: 13%;">  <!-- Location -->
            <col style="width: 12%;">  <!-- Status -->
            <col style="width: 12%;">  <!-- Action -->
          </colgroup>` : ''}
          <thead>
            <tr>
              <th>Request ID</th>
              <th>Type</th>
              <th>Event / Title</th>
              <th>Date</th>
              <th>Time</th>
              <th>Location</th>
              <th>Status</th>
              <th style="text-align: right;">Action</th>
            </tr>
          </thead>
          <tbody>
            ${sortedList.map(r => {
              const reqNum = State.formatRequestNumber(r.request_number);
              const dateDisplay = State.formatDate(r.request_date);
              const timeDisplay = String(r.start_time) + ' - ' + String(r.end_time);       // plain text: escaped once, where it is printed
              return `
                <tr>
                  <td>
                    <span style="font-weight: 700; font-family: 'IBM Plex Mono', monospace; font-size: 0.82rem;">${esc(reqNum)}</span>
                    ${r.priority === 'URGENT' ? '<span class="priority-badge priority-URGENT" style="margin-left: 4px;">URGENT</span>' : ''}
                  </td>
                  <td>${typeBadges[r.request_type] || esc(r.request_type)}</td>
                  <td>
                    <div style="font-weight: 600; color: var(--text-main);">${esc(r.meeting_title)}</div>
                    <div style="font-size: 0.74rem; color: var(--text-muted);">By ${esc(r.created_by_name || 'Requester')}</div>
                  </td>
                  <td>
                    <div style="font-weight: 600; color: var(--text-main);">${esc(dateDisplay)}</div>
                  </td>
                  <td>
                    <div style="font-size: 0.8rem; font-weight: 500; color: var(--text-secondary);">${esc(timeDisplay)}</div>
                  </td>
                  <td><span style="font-weight: 500;">${esc(r.location)}</span></td>
                  <td><span class="status-pill status-${esc(r.status)}">${esc(r.status.replace(/_/g, ' '))}</span></td>
                  <td style="text-align: right; white-space: nowrap;">
                    <button class="btn btn-secondary btn-sm" data-onclick="window.RequestsComponent?.openRequestDrawer(${jsArg(r.id)})" style="margin-right: 4px;">
                      View
                    </button>
                    ${!['CANCELLED', 'REJECTED', 'COMPLETED'].includes(r.status) ? `
                      <button class="btn btn-outline btn-sm" data-onclick="window.RequestsComponent?.modifyBooking(${jsArg(r.id)})" title="Modify this booking" style="color: var(--primary); border-color: var(--border-medium);">
                        Modify
                      </button>
                    ` : ''}
                    ${window.RequestsComponent?.canBookAgain(r) ? `
                      <button class="btn btn-outline btn-sm" data-onclick="window.RequestsComponent?.bookAgain(${jsArg(r.id)})" title="Start a new request from this one" style="margin-left: 4px;">
                        Book again
                      </button>
                    ` : ''}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  },

  bindScheduleFilterEvents(allRequests) {
    const todayBtn = document.getElementById('filterTodayBtn');
    const tomorrowBtn = document.getElementById('filterTomorrowBtn');
    const weekBtn = document.getElementById('filterWeekBtn');
    const allBtn = document.getElementById('filterAllBtn');
    const container = document.getElementById('adminScheduleTableContainer');
    if (!container) return;

    const todayStr = new Date().toISOString().split('T')[0];
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = tomorrow.toISOString().split('T')[0];
    // current week: Monday .. Sunday (ISO strings compare correctly)
    const now = new Date();
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7)); // back to Monday
    const weekStartStr = weekStart.toISOString().split('T')[0];
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6); // Sunday
    const weekEndStr = weekEnd.toISOString().split('T')[0];

    const applyFilter = (btn, list) => {
      [todayBtn, tomorrowBtn, weekBtn, allBtn].forEach(b => b?.classList.remove('active'));
      btn?.classList.add('active');
      container.innerHTML = this.renderRequestsTable(list, true, true);
    };

    if (todayBtn) {
      todayBtn.addEventListener('click', () => {
        const filtered = allRequests.filter(r => r.request_date === todayStr);
        applyFilter(todayBtn, filtered);
      });
    }

    if (tomorrowBtn) {
      tomorrowBtn.addEventListener('click', () => {
        const filtered = allRequests.filter(r => r.request_date === tomorrowStr);
        applyFilter(tomorrowBtn, filtered);
      });
    }

    if (weekBtn) {
      weekBtn.addEventListener('click', () => {
        const filtered = allRequests.filter(r => r.request_date && r.request_date >= weekStartStr && r.request_date <= weekEndStr);
        applyFilter(weekBtn, filtered);
      });
    }

    if (allBtn) {
      allBtn.addEventListener('click', () => {
        // every request in the schedule, regardless of date
        applyFilter(allBtn, allRequests);
      });
    }
  }
};

window.DashboardComponent = DashboardComponent;
