/**
 * Corporate Admin Services Portal - Requests & Details Component
 */

const RequestsComponent = {
  containerId: 'requestsView',
  isMyOnly: false,
  filters: {
    type: '',
    status: 'ALL',
    department_id: '',
    assigned_to_id: '',
    date: '',
    search: ''
  },
  currentDetailRequest: null,

  async init() {
    this.ensureDrawerInDom();

    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'requests' || data.viewName === 'my-requests') {
        this.isMyOnly = data.viewName === 'my-requests';
        const defaultFilters = {
          type: '',
          status: 'ALL',
          department_id: '',
          assigned_to_id: '',
          date: '',
          search: ''
        };
        this.filters = data.params ? { ...defaultFilters, ...data.params } : defaultFilters;
        this.render();
      }
    });
    State.subscribe('userChanged', () => {
      if (State.activeView === 'requests' || State.activeView === 'my-requests') {
        this.render();
      }
    });

    // Close drawer on Escape key globally
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeDrawer();
      }
    });
  },

  ensureDrawerInDom() {
    let overlay = document.getElementById('requestDrawerOverlay');
    let panel = document.getElementById('requestDrawerPanel');
    if (!panel) {
      const drawerHtml = `
        <div class="drawer-overlay" id="requestDrawerOverlay" data-onclick="window.RequestsComponent?.closeDrawer()"></div>
        <div class="drawer-panel" id="requestDrawerPanel">
          <div class="drawer-header">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span style="font-weight: 800; font-family: 'IBM Plex Mono', monospace; font-size: 1.1rem;" id="drawerReqNumber">REQ-000</span>
              <span id="drawerStatusBadge" class="status-pill status-SUBMITTED">SUBMITTED</span>
              <span id="drawerPriorityBadge" class="priority-badge priority-NORMAL">NORMAL</span>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
              <button class="btn btn-outline btn-sm" id="drawerModifyBtn" style="display: none; color: var(--primary); border-color: var(--primary);" data-onclick="window.RequestsComponent?.modifyCurrentBooking()">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                Modify Booking
              </button>
              <button class="btn btn-icon btn-outline" id="closeDrawerBtn" data-onclick="window.RequestsComponent?.closeDrawer()">&times;</button>
            </div>
          </div>
          <div class="drawer-body" id="drawerBodyContent">
            <!-- Populated dynamically -->
          </div>
        </div>
      `;
      document.body.insertAdjacentHTML('beforeend', drawerHtml);
    }
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    const isAdmin = State.isAdmin();
    const title = this.isMyOnly ? 'My Service Requests' : 'All Requests & Approvals';
    const subtitle = this.isMyOnly 
      ? 'Track and manage your submitted conference bookings, pantry requests, and flag off arrangements'
      : 'Review, approve and assign incoming requests';

    const depts = State.departments || [];
    const users = State.allUsers || [];
    const adminUsers = users.filter(u => ['ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR'].includes(u.role_name));

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">${esc(title)}</h1>
          <p class="page-subtitle">${esc(subtitle)}</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-onclick="State.setView('conference')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
            New Request
          </button>
        </div>
      </div>

      <div class="card-table-wrapper">
        <!-- Filter Toolbar -->
        <div class="table-toolbar">
          <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap; flex: 1;">
            <!-- Search -->
            <div class="table-search-box">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--text-muted);"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" class="table-search-input" id="reqSearchInput" placeholder="Search ID, title, location, name..." value="${esc(this.filters.search || '')}">
            </div>

            <!-- Type Filter -->
            <select class="form-select" id="reqTypeFilter" style="width: auto; padding: 6px 12px; font-size: 0.82rem;">
              <option value="">All Request Types</option>
              <option value="CONFERENCE_ROOM" ${this.filters.type === 'CONFERENCE_ROOM' ? 'selected' : ''}>Conference Room</option>
              <option value="PANTRY" ${this.filters.type === 'PANTRY' ? 'selected' : ''}>Pantry Services</option>
              <option value="FLAG_OFF" ${this.filters.type === 'FLAG_OFF' ? 'selected' : ''}>Flag Off Ceremony</option>
              <option value="FAT" ${this.filters.type === 'FAT' ? 'selected' : ''}>FATs Arrangements</option>
              <option value="INDUSTRIAL_VISIT" ${this.filters.type === 'INDUSTRIAL_VISIT' ? 'selected' : ''}>Industrial Visit</option>
            </select>

            <!-- Status Filter -->
            <select class="form-select" id="reqStatusFilter" style="width: auto; padding: 6px 12px; font-size: 0.82rem;">
              <option value="ALL" ${this.filters.status === 'ALL' ? 'selected' : ''}>All Statuses</option>
              <option value="PENDING_APPROVAL" ${this.filters.status === 'PENDING_APPROVAL' ? 'selected' : ''}>Pending Approval</option>
              <option value="SUBMITTED" ${this.filters.status === 'SUBMITTED' ? 'selected' : ''}>Submitted</option>
              <option value="RE_SUBMITTED" ${this.filters.status === 'RE_SUBMITTED' ? 'selected' : ''}>Re-Submitted (Revisions)</option>
              <option value="UNDER_REVIEW" ${this.filters.status === 'UNDER_REVIEW' ? 'selected' : ''}>Under Review</option>
              <option value="APPROVED" ${this.filters.status === 'APPROVED' ? 'selected' : ''}>Approved</option>
              <option value="ASSIGNED" ${this.filters.status === 'ASSIGNED' ? 'selected' : ''}>Assigned</option>
              <option value="IN_PROGRESS" ${this.filters.status === 'IN_PROGRESS' ? 'selected' : ''}>In Progress</option>
              <option value="COMPLETED" ${this.filters.status === 'COMPLETED' ? 'selected' : ''}>Completed</option>
              <option value="OVERDUE" ${this.filters.status === 'OVERDUE' ? 'selected' : ''}>Overdue</option>
              <option value="REJECTED" ${this.filters.status === 'REJECTED' ? 'selected' : ''}>Rejected / Cancelled</option>
              <option value="DRAFT" ${this.filters.status === 'DRAFT' ? 'selected' : ''}>Draft</option>
            </select>

            <!-- Department Filter -->
            <select class="form-select" id="reqDeptFilter" style="width: auto; padding: 6px 12px; font-size: 0.82rem;">
              <option value="">All Departments</option>
              ${depts.map(d => `<option value="${esc(d.id)}" ${this.filters.department_id == d.id ? 'selected' : ''}>${esc(d.department_code || d.department_name)}</option>`).join('')}
            </select>

            <!-- Date Filter -->
            <select class="form-select" id="reqDateFilter" style="width: auto; padding: 6px 12px; font-size: 0.82rem;">
              <option value="" ${!this.filters.date ? 'selected' : ''}>All Dates</option>
              <option value="TODAY" ${this.filters.date === 'TODAY' ? 'selected' : ''}>Today</option>
              <option value="TOMORROW" ${this.filters.date === 'TOMORROW' ? 'selected' : ''}>Tomorrow</option>
              <option value="THIS_WEEK" ${this.filters.date === 'THIS_WEEK' ? 'selected' : ''}>This Week</option>
            </select>

            <button class="btn btn-outline btn-sm req-reset-btn" id="reqResetFiltersBtn" title="Reset Filters"><svg class="req-reset-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><polyline points="3 3 3 9 9 9"/></svg><span>Reset</span></button>

            ${isAdmin ? `
              <button class="btn btn-secondary btn-sm req-export-btn" id="reqExportAllBtn" data-onclick="RequestsComponent.exportAllTallies()" title="Export attendee name tallies for all requests">
                <svg class="req-export-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="req-export-tray" d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><g class="req-export-arrow"><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></g><polyline class="req-export-check" points="7 14 11 18 18 8"/></svg>
                <span>Export All Tallies (.xlsx)</span>
              </button>
            ` : ''}
          </div>
        </div>

        <!-- Table Container -->
        <div id="requestsTableContainer" style="min-height: 250px;">
          <div style="text-align: center; padding: 40px; color: var(--text-muted);">Loading requests...</div>
        </div>
      </div>
    `;

    this.bindEvents();
    this.loadTableData();
  },

  async loadTableData() {
    const tableContainer = document.getElementById('requestsTableContainer');
    if (!tableContainer) return;

    try {
      const params = {
        my_only: this.isMyOnly,
        ...this.filters
      };
      const res = await API.getRequests(params);
      const requests = res.requests || [];

      if (requests.length === 0) {
        tableContainer.innerHTML = `
          <div style="padding: 48px; text-align: center; color: var(--text-muted);">
            <div style="font-size: 1.1rem; font-weight: 600; margin-bottom: 6px;">No requests found</div>
            <p style="font-size: 0.85rem;">Try adjusting your filters or create a new service request.</p>
          </div>
        `;
        return;
      }

      tableContainer.innerHTML = window.DashboardComponent.renderRequestsTable(requests, true);
    } catch (err) {
      tableContainer.innerHTML = `<div class="toast-error" style="margin: 16px; padding: 12px;">Failed to load requests: ${esc(err.message || err)}</div>`;
    }
  },

  // One attachment in the drawer. A real upload is a download link; an older placeholder row has no file behind it.
  renderAttachmentRow(a, req) {
    const nameHtml = a.has_file
      ? `<a class="attach-link" href="/api/attachments/${esc(a.id)}/download" title="Download">${esc(a.file_name)}</a>`
      : `<strong>${esc(a.file_name)}</strong>`;
    const noteHtml = a.has_file ? '' : ' <span class="attach-note">no file stored</span>';
    // a finished request keeps its files unless an administrator removes them (the server enforces the same rule)
    const finished = ['COMPLETED', 'REJECTED', 'CANCELLED'].includes(req && req.status);
    const isAdmin = State.isAdmin();
    const removeHtml = (!finished || isAdmin)
      ? `<button type="button" class="attach-remove" data-onclick="window.RequestsComponent?.removeAttachment(${jsArg(a.id)}, ${jsArg(req.id)}, ${jsArg(a.file_name)})" aria-label="Remove ${esc(a.file_name)}" title="Remove this file">Remove</button>`
      : '';
    return `
      <div class="attach-row" style="display: flex; justify-content: space-between; align-items: center; gap: 8px; background-color: var(--bg-surface); padding: 6px 10px; border-radius: var(--radius-sm); border: 1px solid var(--border-subtle); font-size: 0.8rem;">
        <span>&#128196; ${nameHtml} (${esc(a.file_size)})${noteHtml}</span>
        <span style="display: inline-flex; align-items: center; gap: 10px; color: var(--text-muted); font-size: 0.72rem;">By ${esc(a.uploaded_by_name)}${removeHtml}</span>
      </div>
    `;
  },

  RATING_WORDS: ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'],
  _fbRating: 0,

  setFeedbackRating(n) {
    this._fbRating = n;
    document.querySelectorAll('#reqFeedbackForm .req-fb-star').forEach((btn) => {
      const on = Number(btn.dataset.star) <= n;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-checked', Number(btn.dataset.star) === n ? 'true' : 'false');
    });
    const word = document.getElementById('reqFbWord');
    if (word) word.textContent = this.RATING_WORDS[n - 1] || '';
  },

  async submitFeedback(reqId, requestNumber) {
    const message = (document.getElementById('reqFbMessage')?.value || '').trim();
    const category = document.getElementById('reqFbCategory')?.value || 'praise';
    if (!this._fbRating) {
      State.showToast('Please rate this request from 1 to 5 stars.', 'error');
      return;
    }
    if (message.length < 10) {
      State.showToast('Please write a few words (at least 10 characters).', 'error');
      document.getElementById('reqFbMessage')?.focus();
      return;
    }
    const btn = document.getElementById('reqFbSend');
    if (btn) btn.disabled = true;
    try {
      const res = await API.request('/feedback', {
        method: 'POST',
        body: { request_id: reqId, rating: this._fbRating, category, subject: 'Feedback on ' + requestNumber, message }
      });
      State.showToast(res.message || 'Thank you for your feedback.', 'success');
      this.openRequestDrawer(reqId);
    } catch (e) {
      State.showToast(e.message || 'Could not send your feedback.', 'error');
      if (btn) btn.disabled = false;
    }
  },

  removeAttachment(attachmentId, reqId, fileName) {
    window.ModalsComponent?.openGenericModal({
      title: 'Remove this file?',
      content: `<p>${esc(fileName)} will be deleted from this request. This cannot be undone.</p>`,
      confirmLabel: 'Remove',
      confirmClass: 'btn-danger',
      onConfirm: async () => {
        try {
          await API.deleteAttachment(attachmentId);
          window.ModalsComponent?.closeModal();
          State.showToast('File removed.', 'success');
        } catch (e) {
          window.ModalsComponent?.closeModal();
          State.showToast(e.message || 'Could not remove the file.', 'error');
        }
        RequestsComponent.openRequestDrawer(reqId);
      }
    });
  },

  async openRequestDrawer(reqId) {
    this.ensureDrawerInDom();

    const overlay = document.getElementById('requestDrawerOverlay');
    const panel = document.getElementById('requestDrawerPanel');
    const bodyContent = document.getElementById('drawerBodyContent');
    const reqNumEl = document.getElementById('drawerReqNumber');
    const statusBadge = document.getElementById('drawerStatusBadge');
    const priorityBadge = document.getElementById('drawerPriorityBadge');
    const modifyBtn = document.getElementById('drawerModifyBtn');

    if (!panel || !bodyContent) return;

    if (modifyBtn) modifyBtn.style.display = 'none';
    this.updateBookAgainButton(null);
    bodyContent.innerHTML = '<div style="text-align: center; padding: 40px; color: var(--text-muted);">Loading full details...</div>';
    overlay?.classList.add('active');
    panel.classList.add('open');

    try {
      const res = await API.getRequestDetail(reqId);
      const req = res.request;
      this.currentDetailRequest = req;

      if (reqNumEl) reqNumEl.textContent = State.formatRequestNumber(req.request_number);
      if (statusBadge) {
        statusBadge.className = `status-pill status-${req.status}`;
        statusBadge.textContent = req.status.replace(/_/g, ' ');
      }
      if (priorityBadge) {
        priorityBadge.className = `priority-badge priority-${req.priority}`;
        priorityBadge.textContent = req.priority;
      }

      if (modifyBtn) {
        const canModify = !['CANCELLED', 'REJECTED', 'COMPLETED'].includes(req.status) || State.isAdmin();
        modifyBtn.style.display = canModify ? 'inline-flex' : 'none';
      }
      this.updateBookAgainButton(req);

      bodyContent.innerHTML = this.renderDrawerContent(req);
      this.bindDrawerActions(req);
    } catch (err) {
      bodyContent.innerHTML = `<div class="toast-error" style="padding: 16px;">Failed to load request: ${esc(err.message || err)}</div>`;
    }
  },

  modifyCurrentBooking() {
    if (this.currentDetailRequest) {
      this.modifyBooking(this.currentDetailRequest.id);
    }
  },

  async modifyBooking(reqId) {
    this.closeDrawer();
    try {
      const res = await API.getRequestDetail(reqId);
      const req = res.request;
      if (req.request_type === 'CONFERENCE_ROOM') {
        window.ConferenceComponent?.loadForEdit(req);
      } else if (req.request_type === 'PANTRY') {
        window.PantryComponent?.loadForEdit(req);
      } else if (req.request_type === 'FLAG_OFF') {
        window.FlagOffComponent?.loadForEdit(req);
      } else if (req.request_type === 'FAT' || req.request_type === 'FAT_ARRANGEMENT' || req.request_type === 'FATS_ARRANGEMENT') {
        window.FatComponent?.loadForEdit(req);
      } else if (req.request_type === 'INDUSTRIAL_VISIT' || req.request_type === 'IV') {
        window.IndustrialVisitComponent?.loadForEdit(req);
      }
    } catch (err) {
      State.showToast(err.message || 'Failed to load booking for modification.', 'error');
    }
  },

  /* ---------- Book again: start a NEW request from an earlier one ---------- */
  BOOK_AGAIN_FORMS: {
    CONFERENCE_ROOM: 'ConferenceComponent',
    PANTRY: 'PantryComponent',
    FLAG_OFF: 'FlagOffComponent',
    FAT: 'FatComponent',
    FAT_ARRANGEMENT: 'FatComponent',
    FATS_ARRANGEMENT: 'FatComponent',
    INDUSTRIAL_VISIT: 'IndustrialVisitComponent',
    IV: 'IndustrialVisitComponent'
  },

  // Only your own requests, and only once they are finished or in the past.
  canBookAgain(req) {
    const me = State.currentUser;
    if (!me || !req || req.created_by_id !== me.id) return false;
    if (!Object.prototype.hasOwnProperty.call(this.BOOK_AGAIN_FORMS, req.request_type)) return false;
    const finished = ['COMPLETED', 'CANCELLED', 'REJECTED'].includes(req.status);
    return finished || String(req.request_date || '').slice(0, 10) < State.todayKey();
  },

  bookAgainCurrent() {
    if (this.currentDetailRequest) this.bookAgain(this.currentDetailRequest.id);
  },

  async bookAgain(reqId) {
    this.closeDrawer();
    try {
      const res = await API.getRequestDetail(reqId);
      const req = res.request;
      if (!this.canBookAgain(req)) {
        State.showToast('You can book again from your own finished or past requests.', 'error');
        return;
      }
      const form = window[this.BOOK_AGAIN_FORMS[req.request_type]];
      if (!form || typeof form.loadForEdit !== 'function') {
        State.showToast('Booking again is not available for this kind of request.', 'error');
        return;
      }
      form.loadForEdit(req, true);
      State.showToast('Details copied. Choose the date and time, then submit.', 'info');
    } catch (err) {
      State.showToast((err && err.message) || 'Could not copy this request.', 'error');
    }
  },

  // The drawer markup lives in two places (index.html and a fallback above), so the button is added here once.
  updateBookAgainButton(req) {
    const modifyBtn = document.getElementById('drawerModifyBtn');
    if (!modifyBtn) return;
    let btn = document.getElementById('drawerBookAgainBtn');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'drawerBookAgainBtn';
      btn.className = 'btn btn-outline btn-sm';
      btn.textContent = 'Book again';
      btn.title = 'Start a new request from this one';
      btn.setAttribute('data-onclick', 'window.RequestsComponent?.bookAgainCurrent()');
      modifyBtn.insertAdjacentElement('afterend', btn);
    }
    btn.style.display = req && this.canBookAgain(req) ? 'inline-flex' : 'none';
  },

  closeDrawer() {
    document.getElementById('requestDrawerOverlay')?.classList.remove('active');
    document.getElementById('requestDrawerPanel')?.classList.remove('open');
    this.currentDetailRequest = null;
  },

  renderDrawerContent(req) {
    const isAdmin = State.isAdmin();
    const isManager = State.isAdminManager();
    const isRequester = State.currentUser?.id === req.created_by_id;

    // Sub module section
    let subModuleHtml = '';
    if (req.request_type === 'CONFERENCE_ROOM') {
      const cb = req.conference_booking || {};
      const srvs = req.conference_services || [];
      const foods = req.food_arrangements || [];
      const add = req.additional_requirements || {};

      subModuleHtml = `
        <div class="detail-section">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <div class="detail-section-title">Conference Room & Facilities</div>
            ${isAdmin ? `
              <button class="btn btn-secondary btn-sm" data-onclick="RequestsComponent.exportSingleRequestTallies(${jsArg(req.id)})" style="background-color: #ECFDF5; color: #065F46; border-color: #A7F3D0;" title="Download desk card name tallies in formatted Excel (.xlsx)">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                Download Name Tallies (.xlsx)
              </button>
            ` : ''}
          </div>
          <div class="detail-grid">
            <div class="detail-item"><span class="detail-label">Room</span><span class="detail-value">${esc(cb.room_name || req.location)}</span></div>
            <div class="detail-item"><span class="detail-label">Attendees Breakdown</span><span class="detail-value">${esc(cb.total_attendees || 0)} Total (L&T Team: ${esc(cb.internal_attendees || 0)}, Customer: ${esc(cb.customer_attendees || 0)}, Visitors: ${esc(cb.visitor_attendees || 0)}, Other than customers: ${esc(cb.other_attendees || 0)}, Foreign: ${esc(cb.foreign_national_attendees || 0)})</span></div>
            <div class="detail-item"><span class="detail-label">Room Facilities</span><span class="detail-value" style="font-size: 0.8rem;">${Array.isArray(cb.facilities) ? esc(cb.facilities.join(', ')) : 'Standard Setup'}</span></div>
            <div class="detail-item"><span class="detail-label">Pantry Services</span><span class="detail-value">${srvs.length > 0 ? srvs.map(s => {
              let label = s.service_type === 'TEA_COFFEE' ? 'Tea / Coffee' : s.service_type.replace(/_/g, ' ');
              if (s.service_type === 'COOKIES') label = 'Cookies';
              if (s.service_type === 'MILK_COFFEE') label = 'Milk Coffee';
              if (s.service_type === 'DRY_FRUITS' || s.service_type === 'ALMOND_CASHEW') label = 'Almond & Cashew';
              const when = s.serve_time ? ' @ ' + s.serve_time + (Number(s.serving_no) > 1 ? ' (serving ' + s.serving_no + ')' : '') : '';
              return `<strong>${esc(s.quantity)}x</strong> ${esc(label)}${esc(when)}${s.other_description ? ` (${esc(s.other_description)})` : ''}`;
            }).join(', ') : '<span style="color: var(--text-muted);">None requested</span>'}</span></div>
          </div>
          ${cb.name_tallies ? `
            <div style="margin-top: 10px;">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span class="detail-label">Name Tallies with Designation:</span>
                ${isAdmin ? `<a href="/api/requests/${esc(req.id)}/export-tallies" target="_blank" style="font-size: 0.75rem; font-weight: 600; color: #059669;">Export to Excel (.xlsx)</a>` : ''}
              </div>
              <pre style="background-color: var(--bg-surface); padding: 8px; border-radius: var(--radius-sm); font-size: 0.78rem; margin-top: 4px; border: 1px solid var(--border-subtle);">${esc(cb.name_tallies)}</pre>
            </div>
          ` : ''}
          ${foods.length > 0 ? `
            <div style="margin-top: 10px;">
              <span class="detail-label">Food Arrangements:</span>
              <ul style="padding-left: 18px; font-size: 0.82rem; margin-top: 4px;">
                ${foods.map(f => {
                  if (f.meal_type === 'BREAKFAST') {
                    const loc = f.breakfast_location || f.cuisine || 'Working Breakfast';
                    return `<li><strong>Breakfast</strong> (${esc(f.count)} count, Location: <strong>${esc(loc)}</strong>) served at <strong>${esc(f.time_to_serve)}</strong></li>`;
                  }
                  if (f.source === 'ODC') {
                    const optLabel = f.odc_package_option === 'OPTION_3' ? 'Option 3: Classic Vegetarian (₹1050/plate + GST)' : (f.odc_package_option === 'OPTION_2' ? 'Option 2: Executive Non-Veg & Veg (₹1250/plate + GST)' : 'Option 1: Premium Banquet (₹1650/plate + GST)');
                    return `<li><strong>${esc(f.meal_type)} (ODC External Catering)</strong> &bull; <strong>${esc(optLabel)}</strong> (${esc(f.count)} count) served at <strong>${esc(f.time_to_serve)}</strong> &bull; Transportation: <strong>₹3,000 + GST</strong></li>`;
                  }
                  return `<li><strong>${esc(f.meal_type)}</strong> (${esc(f.count)} count, ${esc(f.food_type)}, ${esc(f.cuisine || 'Catering')}) served at <strong>${esc(f.time_to_serve)}</strong> [In-house]</li>`;
                }).join('')}
              </ul>
            </div>
          ` : ''}
          <div style="margin-top: 10px; font-size: 0.82rem;">
            <span class="detail-label">Additional Protocol & IT:</span>
            <div style="margin-top: 4px; color: var(--text-secondary);">
              IT Sound System: ${add.it_sound_system_required ? '<strong style="color: #2563EB;">Yes (Email to IT Team)</strong>' : '<strong>No</strong>'} &bull; 
              Photographer: <strong>${esc(add.photographer_type?.replace(/_/g, ' ') || 'None')}</strong> &bull; 
              Safety Helmets (Visitors): <strong>${esc(add.helmet_count || 0)}</strong> &bull; 
              Shop Round: <strong>${esc(add.shop_round || 'None')}</strong> &bull; 
              Memento: <strong>${esc(add.memento_option || 'None')}</strong>
              ${add.bouquet_required ? ` &bull; Bouquet: <strong>Yes (${esc(add.bouquet_count || 1)} Nos. ${add.bouquet_type ? ` - ${esc(add.bouquet_type)}` : ''})</strong>` : ''}
              ${add.tree_certificate_required ? ` &bull; Tree Plantation Cert (Name & Designation): <strong>Yes (${esc(add.tree_certificate_name || 'Recipient')})</strong>` : ''}
              ${add.visitor_book_required ? ` &bull; Visitor Book (Name & Designation): <strong>Yes (${esc(add.visitor_book_name || 'Guest')})</strong>` : ''}
            </div>
          </div>
        </div>
      `;
    } else if (req.request_type === 'PANTRY') {
      const pr = req.pantry_request || {};
      const srvs = req.pantry_services || [];

      subModuleHtml = `
        <div class="detail-section">
          <div class="detail-section-title">Pantry Provisioning Details</div>
          <div class="detail-grid">
            <div class="detail-item"><span class="detail-label">Delivery Location</span><span class="detail-value">${esc(req.location)}</span></div>
            <div class="detail-item"><span class="detail-label">Attendees Count</span><span class="detail-value">${esc(pr.total_attendees || 0)} (L&T Team: ${esc(pr.internal_attendees || 0)}, Customer: ${esc(pr.customer_attendees || 0)}, Visitors: ${esc(pr.visitor_attendees || 0)}, Other than customers: ${esc(pr.other_attendees || 0)})</span></div>
          </div>
          <div style="margin-top: 12px;">
            <span class="detail-label">Requested Items & Quantities:</span>
            <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px;">
              ${srvs.length > 0 ? srvs.map(s => {
                let label = s.service_type === 'TEA_COFFEE' ? 'Tea / Coffee' : s.service_type.replace(/_/g, ' ');
                if (s.service_type === 'COOKIES') label = 'Cookies';
                if (s.service_type === 'MILK_COFFEE') label = 'Milk Coffee';
                if (s.service_type === 'BISCUITS') label = 'Biscuits';
                if (s.service_type === 'BUTTERMILK') label = 'Buttermilk';
                if (s.service_type === 'WATER' || s.service_type === 'MINERAL_WATER') label = 'Water';
                if (s.service_type === 'DRY_FRUITS' || s.service_type === 'ALMOND_CASHEW') label = 'Almond & Cashew';
                return `
                  <span class="nav-badge" style="background-color: var(--bg-surface); border: 1px solid var(--border-strong); padding: 4px 10px; font-size: 0.8rem;">
                    <strong>${esc(s.quantity)}x</strong> ${esc(label)}
                  </span>
                `;
              }).join('') : '<div style="font-size: 0.8rem; color: var(--text-muted);">No items requested.</div>'}
            </div>
          </div>
          ${pr.special_instructions ? `
            <div style="margin-top: 10px;">
              <span class="detail-label">Special Instructions:</span>
              <p style="font-size: 0.82rem; margin-top: 2px;">${esc(pr.special_instructions)}</p>
            </div>
          ` : ''}
        </div>
      `;
    } else if (req.request_type === 'FLAG_OFF') {
        const srvs = req.flag_off_services || {};
        const it = req.flag_off_it_support || {};
        const add = req.flag_off_additional || {};
        const garlandQty = srvs.garland_count || (srvs.garland_big_count || srvs.garland_vehicle_count || 0) + (srvs.garland_small_count || 0);
        const paReq = it.pa_system_required === 1 || it.pa_system_required === true || it.pa_system_required === '1' || (it.speaker_count || 0) > 0;
        let photoLabel = 'Admin Photographer';
        if (add.photographer_type === 'PROFESSIONAL_PHOTOGRAPHER' || add.photographer_type === 'EXTERNAL') photoLabel = 'Professional Photographer';
        else if (add.photographer_type === 'NOT_REQUIRED') photoLabel = 'Not Required';
        else if (add.photographer_type === 'ADMIN_PHOTOGRAPHER' || add.photographer_type === 'INTERNAL') photoLabel = 'Admin Photographer';
        else if (add.photographer_type) photoLabel = add.photographer_type.replace(/_/g, ' ');

        let garlandDesc = `<strong>${esc(garlandQty)}</strong> Qty`;
        if (srvs.garland_type === 'BOTH') {
          garlandDesc = `<strong>${esc(srvs.garland_big_count || 0)} Big</strong> + <strong>${esc(srvs.garland_small_count || 0)} Small</strong> (${esc(garlandQty)} Total)`;
        } else if (srvs.garland_type === 'BIG') {
          garlandDesc = `<strong>${esc(srvs.garland_big_count || garlandQty)} Big</strong> Garlands`;
        } else if (srvs.garland_type === 'SMALL') {
          garlandDesc = `<strong>${esc(srvs.garland_small_count || garlandQty)} Small</strong> Garlands`;
        }

        subModuleHtml = `
          <div class="detail-section">
            <div class="detail-section-title">Flag Off Ceremony Requirements</div>
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">Location</span><span class="detail-value">${esc(req.location)}</span></div>
              <div class="detail-item"><span class="detail-label">Expected Attendees</span><span class="detail-value">${esc(req.flag_off_request?.attendee_count || 50)} Guests</span></div>
              <div class="detail-item"><span class="detail-label">Garlands Spec</span><span class="detail-value">${garlandDesc}</span></div>
              <div class="detail-item"><span class="detail-label">Sweets & Coconuts</span><span class="detail-value">${esc(srvs.sweets_count || 0)} Sweets &bull; ${esc(srvs.coconut_count || 0)} Coconuts</span></div>
              <div class="detail-item"><span class="detail-label">PA System</span><span class="detail-value">${paReq ? 'Required (Yes)' : 'Not Required (No)'}</span></div>
              <div class="detail-item"><span class="detail-label">Photographer</span><span class="detail-value">${esc(photoLabel)}</span></div>
            </div>
          </div>
        `;
    } else if (req.request_type === 'FAT' || req.request_type === 'FAT_ARRANGEMENT' || req.request_type === 'FATS_ARRANGEMENT') {
      const fat = req.fat_request || req.fat_details || {};
      const fatDateDisplay = State.formatDate(req.request_date) + (fat.fat_date_to && fat.fat_date_to !== req.request_date ? ` to ${State.formatDate(fat.fat_date_to)}` : '');
      const pujaDateDisplay = fat.puja_date ? State.formatDate(fat.puja_date) : State.formatDate(req.request_date);

      subModuleHtml = `
        <div class="detail-section">
          <div class="detail-section-title">FAT (Factory Acceptance Tests) Arrangements</div>
          
          <!-- Schedule Overview -->
          <div style="background: var(--bg-surface); padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); margin-bottom: 12px;">
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">FAT Inspection Dates</span><span class="detail-value"><strong>${esc(fatDateDisplay)}</strong></span></div>
              <div class="detail-item"><span class="detail-label">Debit Code</span><span class="detail-value" style="font-weight: 700; color: var(--primary);">${esc(req.project_code || '—')}</span></div>
            </div>
          </div>

          <!-- 1. Table & Chairs Setup -->
          <div style="background: var(--bg-surface); padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); margin-bottom: 12px;">
            <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              Table & Chairs Setup
            </div>
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">Setup Location</span><span class="detail-value">${esc(fat.table_chairs_location || req.location)}</span></div>
              <div class="detail-item"><span class="detail-label">Tables & Chairs</span><span class="detail-value"><strong>${esc(fat.table_count || 0)}</strong> Tables &bull; <strong>${esc(fat.chair_count || 0)}</strong> Chairs</span></div>
            </div>
          </div>

          <!-- 2. Puja Material & Ceremony Requisites -->
          <div style="background: var(--bg-surface); padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); margin-bottom: 12px;">
            <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              Puja Material & Ceremony Requisites
            </div>
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">Puja Date & Time</span><span class="detail-value">${esc(pujaDateDisplay)} @ ${esc(fat.puja_time || req.start_time)}</span></div>
              <div class="detail-item"><span class="detail-label">Garlands & Coconuts</span><span class="detail-value"><strong>${esc(fat.garland_count || 0)}</strong> Garlands &bull; <strong>${esc(fat.coconut_count || 0)}</strong> Coconuts</span></div>
              <div class="detail-item"><span class="detail-label">Sweets</span><span class="detail-value"><strong>${esc(fat.sweets_count || 0)}</strong> Packets/Pcs</span></div>
              <div class="detail-item"><span class="detail-label">Pooja Thali</span><span class="detail-value">${fat.pooja_thali_required ? '<strong style="color: #059669;">Yes (Required)</strong>' : 'No'}</span></div>
              <div class="detail-item"><span class="detail-label">Photographer</span><span class="detail-value">${fat.photographer_inhouse ? '<strong style="color: var(--primary);">Inhouse Photographer (Yes)</strong>' : 'Not Required'}</span></div>
            </div>
          </div>

          <!-- 3. Refreshments -->
          <div style="background: var(--bg-surface); padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); margin-bottom: 12px;">
            <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              Refreshments (Frequency: ${esc(fat.refreshments_frequency || 1)}x)
            </div>
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">Serving Location</span><span class="detail-value">${esc(fat.refreshments_location || req.location)}</span></div>
              <div class="detail-item"><span class="detail-label">Serving Time & Frequency</span><span class="detail-value">${esc(fat.refreshments_time || req.start_time)} (<strong>${esc(fat.refreshments_frequency || 1)}x</strong> times/day)</span></div>
              <div class="detail-item" style="grid-column: span 2;">
                <span class="detail-label">Refreshment Items:</span>
                <span class="detail-value">
                  <strong>${esc(fat.tea_count || 0)}</strong> Tea &bull; 
                  <strong>${esc(fat.coffee_count || 0)}</strong> Coffee &bull; 
                  <strong>${esc(fat.buttermilk_count || 0)}</strong> Butter Milk &bull; 
                  <strong>${esc(fat.biscuits_count || 0)}</strong> Biscuits &bull; 
                  <strong>${esc(fat.water_bottle_count || 0)}</strong> Mineral Water
                </span>
              </div>
            </div>
          </div>

          <!-- 4. Evening Snacks -->
          <div style="background: var(--bg-surface); padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle);">
            <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              Evening Snacks
            </div>
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">Serving Location</span><span class="detail-value">${esc(fat.snacks_location || req.location)}</span></div>
              <div class="detail-item"><span class="detail-label">Serving Time</span><span class="detail-value">${esc(fat.snacks_time || '17:30')}</span></div>
              <div class="detail-item"><span class="detail-label">Quantity</span><span class="detail-value"><strong>${esc(fat.snacks_count || 0)}</strong> Plates / Head count</span></div>
              <div class="detail-item"><span class="detail-label">Menu Arrangement</span><span class="detail-value" style="color: var(--text-muted); font-size: 0.78rem;">Decided by Admin based on daily fresh availability</span></div>
            </div>
          </div>
        </div>
      `;
    } else if (req.request_type === 'INDUSTRIAL_VISIT' || req.request_type === 'IV') {
      const iv = req.industrial_visit_request || req.industrial_visit_details || {};
      const mementoGiven = iv.memento_given == 1 || (iv.memento_count || 0) > 0;
      const teaReq = iv.tea_coffee_required == 1 || (iv.tea_coffee_count || 0) > 0;
      const bkReq = iv.breakfast_snacks_required == 1 || (iv.breakfast_snacks_count || 0) > 0;
      const mealReq = iv.lunch_dinner_required == 1 || (iv.meal_count || 0) > 0;
      const visitDateDisplay = State.formatDate(req.request_date) + (iv.visit_date_to && iv.visit_date_to !== req.request_date ? ` to ${State.formatDate(iv.visit_date_to)}` : '');

      subModuleHtml = `
        <div class="detail-section">
          <div class="detail-section-title">Industrial Visit Coordination Details</div>

          <!-- 1. Delegation & Schedule -->
          <div style="background: var(--bg-surface); padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); margin-bottom: 12px;">
            <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              Delegation & Route Details
            </div>
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">Visit Date</span><span class="detail-value"><strong>${esc(visitDateDisplay)}</strong></span></div>
              <div class="detail-item"><span class="detail-label">Delegation Size</span><span class="detail-value"><strong>${esc(iv.people_count || 1)}</strong> Pax / People</span></div>
              <div class="detail-item"><span class="detail-label">Debit / Project Code</span><span class="detail-value" style="font-weight: 700; color: var(--primary);">${esc(req.project_code || '—')}</span></div>
              <div class="detail-item"><span class="detail-label">Plant Route / Location</span><span class="detail-value">${esc(req.location)}</span></div>
            </div>
          </div>

          <!-- 2. Mementos & Protocol -->
          <div style="background: var(--bg-surface); padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); margin-bottom: 12px;">
            <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              Mementos & Dignitary Protocol
            </div>
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">Memento Given</span><span class="detail-value">${mementoGiven ? `<strong style="color: #059669;">Yes (${esc(iv.memento_count || iv.people_count || 1)} Pcs)</strong>` : 'No / Not Required'}</span></div>
              ${mementoGiven ? `<div class="detail-item"><span class="detail-label">Memento Type</span><span class="detail-value">${esc(iv.memento_type || 'Executive Corporate Memento')}</span></div>` : ''}
            </div>
          </div>

          <!-- 3. Refreshments & Dining -->
          <div style="background: var(--bg-surface); padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); margin-bottom: 12px;">
            <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              Refreshments & Dining
            </div>
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">Tea / Coffee Serving</span><span class="detail-value">${teaReq ? `<strong>${esc(iv.tea_coffee_count || iv.people_count)} Cups</strong> @ ${esc(iv.tea_coffee_time || req.start_time)} (<strong>${esc(iv.tea_coffee_frequency || 1)}x</strong> frequency)` : 'None'}</span></div>
              <div class="detail-item"><span class="detail-label">Breakfast / Snacks</span><span class="detail-value">${bkReq ? `<strong>${esc(iv.breakfast_snacks_count || iv.people_count)} Pax</strong> @ ${esc(iv.breakfast_snacks_time || '09:30')} (${esc(iv.breakfast_snacks_details || 'Snacks')})` : 'None'}</span></div>
              <div class="detail-item" style="grid-column: span 2;"><span class="detail-label">Lunch / Dinner</span><span class="detail-value">${mealReq ? `<strong>${esc(iv.meal_count || iv.people_count)} Pax</strong> &bull; ${esc(iv.meal_type || 'LUNCH')} (${esc(iv.meal_source || 'INHOUSE')}) @ ${esc(iv.meal_time || '13:00')}` : 'None'}</span></div>
            </div>
          </div>

          <!-- 4. Media & Remarks -->
          <div style="background: var(--bg-surface); padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle);">
            <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
              Media & Special Instructions
            </div>
            <div class="detail-grid">
              <div class="detail-item"><span class="detail-label">Photography / Videography</span><span class="detail-value">${iv.photography_videography && iv.photography_videography !== 'NOT_REQUIRED' ? `<strong style="color: var(--primary);">${esc(iv.photography_videography.replace(/_/g, ' '))}</strong>` : 'Not Required'}</span></div>
              ${iv.special_instructions ? `<div class="detail-item" style="grid-column: span 2;"><span class="detail-label">Special Remarks</span><span class="detail-value">${esc(iv.special_instructions)}</span></div>` : ''}
            </div>
          </div>
        </div>
      `;
    }

    // Tasks checklist
    const tasks = req.tasks || [];
    const tasksHtml = `
      <div class="detail-section">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <div class="detail-section-title">Operational Tasks Checklist (${esc(tasks.filter(t => t.status === 'COMPLETED').length)}/${esc(tasks.length)})</div>
          ${isAdmin ? `<button class="btn btn-outline btn-sm" data-onclick="window.ModalsComponent?.openAddTaskModal(${jsArg(req.id)})">&plus; Add Task</button>` : ''}
        </div>
        ${tasks.length === 0 ? '<div style="font-size: 0.8rem; color: var(--text-muted);">No tasks generated for this request.</div>' : `
          <div style="display: flex; flex-direction: column; gap: 8px;">
            ${tasks.map(t => `
              <div style="background-color: var(--bg-surface); padding: 8px 12px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); display: flex; align-items: center; justify-content: space-between; gap: 10px;">
                <div style="display: flex; align-items: center; gap: 8px; flex: 1;">
                  <input type="checkbox" ${t.status === 'COMPLETED' ? 'checked' : ''} ${!isAdmin ? 'disabled' : ''} data-onchange="RequestsComponent.toggleTaskStatus(${jsArg(t.id)}, this.checked)" style="cursor: pointer;">
                  <span style="font-size: 0.84rem; ${t.status === 'COMPLETED' ? 'text-decoration: line-through; color: var(--text-muted);' : 'font-weight: 600;'}">${esc(t.task_name)}</span>
                </div>
                <div style="display: flex; align-items: center; gap: 6px; font-size: 0.75rem; color: var(--text-muted);">
                  <span>${esc(t.assigned_to_name || 'Admin')}</span>
                  <span class="priority-badge priority-${esc(t.priority)}">${esc(t.priority)}</span>
                </div>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    `;

    // Activity Comments
    const comments = req.comments || [];
    const commentsHtml = `
      <div class="detail-section">
        <div class="detail-section-title">Discussion & Remarks Stream</div>
        <div style="display: flex; flex-direction: column; gap: 10px; max-height: 200px; overflow-y: auto; margin-bottom: 12px;">
          ${comments.length === 0 ? '<div style="font-size: 0.8rem; color: var(--text-muted);">No remarks yet.</div>' : comments.map(c => `
            <div style="background-color: var(--bg-surface); padding: 8px 12px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle);">
              <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                <strong style="font-size: 0.8rem;">${esc(c.user_name)} (${esc(c.user_role)})</strong>
                <span style="font-size: 0.7rem; color: var(--text-muted);">${esc(c.created_at)}</span>
              </div>
              <p style="font-size: 0.82rem; color: var(--text-secondary);">${esc(c.message)}</p>
            </div>
          `).join('')}
        </div>
        <div style="display: flex; gap: 8px;">
          <input type="text" class="form-input" id="drawerCommentInput" placeholder="Add an internal remark or reply..." style="padding: 6px 10px; font-size: 0.82rem;">
          <button class="btn btn-primary btn-sm" id="drawerSendCommentBtn">Send</button>
        </div>
      </div>
    `;

    // Attachments
    const attachments = req.attachments || [];
    const attachmentRowsHtml = attachments.length === 0
      ? '<div style="font-size: 0.8rem; color: var(--text-muted);">No attached documents.</div>'
      : attachments.map(a => RequestsComponent.renderAttachmentRow(a, req)).join('');
    const attachmentsHtml = `
      <div class="detail-section">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <div class="detail-section-title">Attachments (${esc(attachments.length)})</div>
          <button class="btn btn-outline btn-sm" data-onclick="window.ModalsComponent?.openAttachmentModal(${jsArg(req.id)})">Upload</button>
        </div>
        <div style="display: flex; flex-direction: column; gap: 6px;">
          ${attachmentRowsHtml}
        </div>
      </div>
    `;

    // Feedback about this request (its owner only). It is linked to the request, and the admin team reads it in the inbox.
    let feedbackHtml = '';
    if (isRequester && req.status !== 'DRAFT') {
      const fb = req.my_feedback;
      if (fb) {
        const stars = '\u2605'.repeat(fb.rating) + '\u2606'.repeat(5 - fb.rating);
        feedbackHtml = `
          <div class="detail-section req-feedback">
            <div class="detail-section-title">Your feedback</div>
            <div class="req-fb-given" aria-label="${esc(fb.rating)} out of 5">${esc(stars)}</div>
            <div style="font-size: 0.84rem; white-space: pre-line; margin-top: 4px;">${esc(fb.message)}</div>
            <div style="font-size: 0.74rem; color: var(--text-muted); margin-top: 6px;">Sent ${esc(fb.created_at)} &bull; Reference ${esc(fb.reference_no)} &bull; ${esc(fb.status_label)}</div>
          </div>`;
      } else {
        this._fbRating = 0;
        const starButtonsHtml = [1, 2, 3, 4, 5].map(n => `<button type="button" class="req-fb-star" data-star="${esc(n)}" role="radio" aria-checked="false" aria-label="${esc(n)} out of 5" data-onclick="RequestsComponent.setFeedbackRating(${jsArg(n)})">\u2605</button>`).join('');
        feedbackHtml = `
          <div class="detail-section req-feedback" id="reqFeedbackForm">
            <div class="detail-section-title">Give feedback on this request</div>
            <p style="font-size: 0.8rem; color: var(--text-muted); margin: 0 0 8px;">How did ${esc(req.request_number)} go? It is sent to the admin team together with this request.</p>
            <div class="req-fb-pick" role="radiogroup" aria-label="Rating">${starButtonsHtml}<span class="req-fb-word" id="reqFbWord" aria-live="polite"></span></div>
            <div class="form-grid" style="margin-top: 10px;">
              <div class="form-group">
                <label class="form-label" for="reqFbCategory">This is</label>
                <select class="form-select" id="reqFbCategory">
                  <option value="praise">Something that worked well</option>
                  <option value="suggestion">A suggestion</option>
                  <option value="problem">A problem</option>
                  <option value="question">A question</option>
                </select>
              </div>
              <div class="form-group full-width">
                <label class="form-label" for="reqFbMessage">Your feedback <span class="required">*</span></label>
                <textarea class="form-input" id="reqFbMessage" rows="3" maxlength="2000" placeholder="Tell us how this request went, what was good and what could be better."></textarea>
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; margin-top: 8px;">
              <button type="button" class="btn btn-primary btn-sm" id="reqFbSend" data-onclick="RequestsComponent.submitFeedback(${jsArg(req.id)}, ${jsArg(req.request_number)})">Send feedback</button>
            </div>
          </div>`;
      }
    }

    // Audit Trail
    const logs = req.audit_logs || [];
    const auditHtml = `
      <div class="detail-section">
        <div class="detail-section-title">Audit Trail & History</div>
        <div style="display: flex; flex-direction: column; gap: 6px; font-size: 0.78rem;">
          ${logs.map(l => `
            <div style="border-left: 2px solid var(--primary); padding-left: 8px;">
              <div><strong>${esc(l.action.replace(/_/g, ' '))}</strong> by ${esc(l.user_name || 'System')} <span style="color: var(--text-muted);">@ ${esc(l.created_at)}</span></div>
              ${l.remarks ? `<div style="color: var(--text-secondary);">${esc(l.remarks)}</div>` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;

    // Revisions Banner with Diff Highlighting
    let revisionsBannerHtml = '';
    const revisions = req.revisions || [];
    if (revisions.length > 0 || req.status === 'RE_SUBMITTED') {
      const latestRev = revisions[0] || {};
      const diffs = Array.isArray(latestRev.diff_summary) ? latestRev.diff_summary : [];
      const isReSubmitted = req.status === 'RE_SUBMITTED';

      revisionsBannerHtml = `
        <div class="revision-diff-banner">
          <div class="revision-diff-header">
            <div style="display: flex; align-items: center; gap: 8px;">
                            <div>
                <div style="font-weight: 800; font-size: 0.95rem; color: #4C1D95;">
                  ${isReSubmitted ? 'Re-Submitted Revision (Awaiting Approval)' : `Revision #${esc(latestRev.revision_number || 1)} Applied`}
                </div>
                <div style="font-size: 0.76rem; color: #6D28D9;">
                  Modified by <strong>${esc(latestRev.changed_by_name || req.created_by_name || 'Requester')}</strong> &bull; ${esc(latestRev.created_at || 'Recently')}
                </div>
              </div>
            </div>
            <span class="diff-tag">Rev #${esc(latestRev.revision_number || 1)} (${esc(diffs.length)} Change${diffs.length !== 1 ? 's' : ''})</span>
          </div>
          
          <div class="diff-list">
            ${diffs.length === 0 ? '<div style="font-size: 0.8rem; color: #6D28D9;">Booking details were updated by the requester and re-submitted for review.</div>' : diffs.map(d => `
              <div class="diff-item-row">
                <div class="diff-field-name">
                  <span style="color: #8B5CF6;">●</span> ${esc(d.field)}
                </div>
                <div class="diff-values-wrapper">
                  <span class="diff-old-val" title="Previous Value">${esc(d.old)}</span>
                  <span class="diff-arrow">&rarr;</span>
                  <span class="diff-new-val" title="New Value">${esc(d.new)}</span>
                </div>
              </div>
            `).join('')}
          </div>

          ${revisions.length > 1 ? `
            <details style="margin-top: 10px; font-size: 0.76rem; color: #6D28D9; cursor: pointer;">
              <summary style="font-weight: 600;">View Prior Revisions (${esc(revisions.length - 1)} earlier version${revisions.length > 2 ? 's' : ''})</summary>
              <div style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px;">
                ${revisions.slice(1).map(prev => `
                  <div style="background-color: rgba(255,255,255,0.8); padding: 6px 10px; border-radius: 4px; border: 1px solid #DDD6FE;">
                    <strong>Rev #${esc(prev.revision_number)}</strong> by ${esc(prev.changed_by_name || 'User')} @ ${esc(prev.created_at)}
                  </div>
                `).join('')}
              </div>
            </details>
          ` : ''}
        </div>
      `;
    }

    // Action buttons toolbar at bottom
    let actionButtonsHtml = '';
    if (isAdmin && ['SUBMITTED', 'UNDER_REVIEW', 'RE_SUBMITTED'].includes(req.status)) {
      const isReSub = req.status === 'RE_SUBMITTED';
      actionButtonsHtml = `
        <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-top: 10px;">
          <button class="btn btn-success" id="actionApproveBtn">${isReSub ? '✓ Approve Re-Submitted Booking' : 'Approve Request'}</button>
          <button class="btn btn-danger" id="actionRejectBtn">Reject Request</button>
          <button class="btn btn-warning" id="actionReturnBtn">Return for Correction</button>
          <button class="btn btn-secondary" id="actionAssignBtn">Assign To</button>
        </div>
      `;
    } else if (isAdmin && ['APPROVED', 'ASSIGNED', 'IN_PROGRESS'].includes(req.status)) {
      actionButtonsHtml = `
        <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-top: 10px;">
          ${req.status !== 'IN_PROGRESS' ? `<button class="btn btn-primary" id="actionInProgressBtn">Start Execution (In Progress)</button>` : ''}
          <button class="btn btn-success" id="actionCompleteBtn">Mark as Completed</button>
          <button class="btn btn-secondary" id="actionAssignBtn">Reassign</button>
        </div>
      `;
    } else if (isRequester && ['DRAFT', 'SUBMITTED', 'RETURNED_FOR_CORRECTION', 'RE_SUBMITTED'].includes(req.status)) {
      actionButtonsHtml = `
        <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-top: 10px;">
          <button class="btn btn-danger" id="actionCancelBtn">Cancel Request</button>
        </div>
      `;
    }

    return `
      ${revisionsBannerHtml}

      <!-- Main Overview Box -->
      <div class="detail-section">
        <div class="detail-section-title">Request Summary</div>
        <div class="detail-grid">
          <div class="detail-item"><span class="detail-label">Title</span><span class="detail-value">${esc(req.meeting_title)}</span></div>
          <div class="detail-item"><span class="detail-label">Date & Time</span><span class="detail-value">${esc(State.formatDate(req.request_date))} (${esc(req.start_time)} - ${esc(req.end_time)})</span></div>
          <div class="detail-item"><span class="detail-label">Requester</span><span class="detail-value">${esc(req.created_by_name)} (${esc(req.created_by_emp_id || 'ID')})</span></div>
          <div class="detail-item"><span class="detail-label">Department</span><span class="detail-value">${esc(req.department_name)}</span></div>
          <div class="detail-item"><span class="detail-label">Assigned Executive</span><span class="detail-value">${esc(req.assigned_to_name || 'Unassigned')}</span></div>
          <div class="detail-item"><span class="detail-label">Admin Remarks</span><span class="detail-value">${esc(req.admin_remarks || 'None')}</span></div>
        </div>
        ${req.rejection_reason ? `<div style="background-color: #FEE2E2; color: #991B1B; padding: 8px 12px; border-radius: var(--radius-sm); margin-top: 10px; font-size: 0.82rem;"><strong>Rejection Reason:</strong> ${esc(req.rejection_reason)}</div>` : ''}
        ${req.correction_remarks ? `<div style="background-color: #FEF3C7; color: #92400E; padding: 8px 12px; border-radius: var(--radius-sm); margin-top: 10px; font-size: 0.82rem;"><strong>Correction Requested:</strong> ${esc(req.correction_remarks)}</div>` : ''}
      </div>

      ${subModuleHtml}
      ${tasksHtml}
      ${attachmentsHtml}
      ${commentsHtml}
      ${feedbackHtml}
      ${auditHtml}

      ${actionButtonsHtml}
    `;
  },

  // Export Name Tallies with Designation for a Single Request (.xlsx)
  exportSingleRequestTallies(reqId) {
    const link = document.createElement("a");
    link.href = `/api/requests/${reqId}/export-tallies`;
    link.setAttribute("download", "");
    document.body.appendChild(link);
    link.click();
    link.remove();
    State.showToast('Downloading formatted Name Tallies (.xlsx)...', 'success');
  },

  // Export All Name Tallies with Designation (.xlsx)
  exportAllTallies() {
    const btn = document.getElementById('reqExportAllBtn');
    if (btn) {
      if (btn.classList.contains('is-exporting')) return;
      btn.classList.add('is-exporting');                         // the arrow drops into the tray, a line sweeps, then a tick
      setTimeout(() => { btn.classList.replace('is-exporting', 'is-exported'); }, 700);
      setTimeout(() => { btn.classList.remove('is-exported'); }, 2300);
    }
    const link = document.createElement("a");
    link.href = `/api/requests/export-all-tallies`;
    link.setAttribute("download", "");
    document.body.appendChild(link);
    link.click();
    link.remove();
    State.showToast('Downloading all formatted Name Tallies (.xlsx)...', 'success');
  },

  async toggleTaskStatus(taskId, isChecked) {
    try {
      await API.updateTask(taskId, isChecked ? 'COMPLETED' : 'IN_PROGRESS');
      State.showToast(`Task marked as ${isChecked ? 'Completed' : 'In Progress'}.`, 'success');
      if (this.currentDetailRequest) {
        this.openRequestDrawer(this.currentDetailRequest.id);
      }
    } catch (e) {
      State.showToast('Failed to update task: ' + (e.message || e), 'error');
    }
  },

  bindDrawerActions(req) {
    document.getElementById('closeDrawerBtn')?.addEventListener('click', () => this.closeDrawer());
    document.getElementById('requestDrawerOverlay')?.addEventListener('click', () => this.closeDrawer());

    // Comments
    const commentBtn = document.getElementById('drawerSendCommentBtn');
    const commentInput = document.getElementById('drawerCommentInput');
    if (commentBtn && commentInput) {
      commentBtn.addEventListener('click', async () => {
        const msg = commentInput.value.trim();
        if (!msg) return;
        try {
          await API.postComment(req.id, msg);
          this.openRequestDrawer(req.id);
        } catch (e) {
          State.showToast(e.message || 'Failed to post comment', 'error');
        }
      });
    }

    // Action handlers
    document.getElementById('actionApproveBtn')?.addEventListener('click', () => {
      window.ModalsComponent?.openApproveModal(req.id);
    });

    document.getElementById('actionRejectBtn')?.addEventListener('click', () => {
      window.ModalsComponent?.openRejectModal(req.id);
    });

    document.getElementById('actionReturnBtn')?.addEventListener('click', () => {
      window.ModalsComponent?.openReturnModal(req.id);
    });

    document.getElementById('actionAssignBtn')?.addEventListener('click', () => {
      window.ModalsComponent?.openAssignModal(req.id);
    });

    document.getElementById('actionInProgressBtn')?.addEventListener('click', async () => {
      try {
        await API.executeRequestAction(req.id, 'IN_PROGRESS');
        State.showToast('Request status changed to In Progress.', 'success');
        this.openRequestDrawer(req.id);
        this.loadTableData();
      } catch (e) {
        State.showToast(e.message || 'Failed to update', 'error');
      }
    });

    document.getElementById('actionCompleteBtn')?.addEventListener('click', async () => {
      try {
        await API.executeRequestAction(req.id, 'COMPLETE', 'Completed by Admin Executive');
        State.showToast('Request marked Completed successfully!', 'success');
        this.openRequestDrawer(req.id);
        this.loadTableData();
      } catch (e) {
        State.showToast(e.message || 'Failed to complete', 'error');
      }
    });

    document.getElementById('actionCancelBtn')?.addEventListener('click', async () => {
      if (confirm(`Are you sure you want to cancel request ${req.request_number}?`)) {
        try {
          await API.executeRequestAction(req.id, 'CANCEL', '', 'Cancelled by user');
          State.showToast('Request cancelled.', 'success');
          this.openRequestDrawer(req.id);
          this.loadTableData();
        } catch (e) {
          State.showToast(e.message || 'Failed to cancel', 'error');
        }
      }
    });
  },

  bindEvents() {
    const searchInput = document.getElementById('reqSearchInput');
    const typeFilter = document.getElementById('reqTypeFilter');
    const statusFilter = document.getElementById('reqStatusFilter');
    const deptFilter = document.getElementById('reqDeptFilter');
    const dateFilter = document.getElementById('reqDateFilter');
    const resetBtn = document.getElementById('reqResetFiltersBtn');

    let debounceTimer = null;
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          this.filters.search = e.target.value;
          this.loadTableData();
        }, 300);
      });
    }

    if (typeFilter) {
      typeFilter.addEventListener('change', (e) => {
        this.filters.type = e.target.value;
        this.loadTableData();
      });
    }

    if (statusFilter) {
      statusFilter.addEventListener('change', (e) => {
        this.filters.status = e.target.value;
        this.loadTableData();
      });
    }

    if (deptFilter) {
      deptFilter.addEventListener('change', (e) => {
        this.filters.department_id = e.target.value;
        this.loadTableData();
      });
    }

    if (dateFilter) {
      dateFilter.addEventListener('change', (e) => {
        this.filters.date = e.target.value;
        this.loadTableData();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (resetBtn.classList.contains('is-spinning')) return;
        const apply = () => {
          this.filters = { type: '', status: 'ALL', department_id: '', assigned_to_id: '', date: '', search: '' };
          this.render();
        };
        // let the arrow make its turn before the view redraws (nobody waits when motion is switched off)
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return; }
        resetBtn.classList.add('is-spinning');
        setTimeout(apply, 460);
      });
    }
  }
};

window.RequestsComponent = RequestsComponent;
