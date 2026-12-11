/**
 * Corporate Admin Services Portal - Flag Off Ceremony Request Component
 * Refined Ceremonial Requisites & Protocol Items
 */

const FlagOffComponent = {
  containerId: 'flagoffView',
  formData: {
    meeting_title: '',
    department_id: '',
    project_code: '',
    request_date: '',
    start_time: '',
    end_time: '',
    location: '',
    attendee_count: '',
    flag_off_services: {
      garland_count: '',
      sweets_count: '',
      coconut_count: ''
    },
    flag_off_it_support: {
      pa_system_required: false,
      other_equipment: ''
    },
    flag_off_additional: {
      photographer_type: 'NOT_REQUIRED'
    }
  },

  editRequestId: null,
  editRequestNumber: null,

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'flagoff') {
        if (!this.editRequestId && !this._keepForm) {
          this.resetForm();
        }
        this._keepForm = false;
        this.render();
      } else if (this.editRequestId) {
        // left the form without saving: that edit is over. Coming back starts a fresh form; keeping the old one would show
        // the previous request's numbers and a later Submit would quietly overwrite that request.
        this.resetForm();
      }
    });
  },

  // asCopy: fill the form from an earlier request but start a NEW one ("Book again").
  loadForEdit(req, asCopy = false) {
    this.editRequestId = asCopy ? null : req.id;
    this.editRequestNumber = asCopy ? null : req.request_number;
    const fo = req.flag_off_request || {};
    const srvs = req.flag_off_services || {};
    const it = req.flag_off_it_support || {};
    const add = req.flag_off_additional || {};

    const garlandBig = srvs.garland_big_count !== undefined && srvs.garland_big_count !== null ? srvs.garland_big_count : (srvs.garland_vehicle_count || 0);
    const garlandSmall = srvs.garland_small_count !== undefined && srvs.garland_small_count !== null ? srvs.garland_small_count : 0;
    const garlandType = srvs.garland_type || (garlandBig > 0 && garlandSmall > 0 ? 'BOTH' : (garlandBig > 0 ? 'BIG' : (garlandSmall > 0 ? 'SMALL' : 'NONE')));
    const garlandQty = srvs.garland_count || (garlandBig + garlandSmall);
    const paReq = it.pa_system_required === 1 || it.pa_system_required === true || it.pa_system_required === '1' || (it.speaker_count || 0) > 0;

    this.formData = {
      meeting_title: req.meeting_title || '',
      department_id: req.department_id || 4,
      project_code: req.project_code || '',
      request_date: req.request_date,
      start_time: req.start_time || '09:30',
      end_time: req.end_time || '11:00',
      location: req.location || 'Flag off near Fountain',
      attendee_count: fo.attendee_count || req.attendee_count || 50,
      flag_off_services: {
        garland_type: garlandType,
        garland_big_count: garlandBig,
        garland_small_count: garlandSmall,
        garland_count: garlandQty,
        sweets_count: srvs.sweets_count || 0,
        coconut_count: srvs.coconut_count || 0
      },
      flag_off_it_support: {
        pa_system_required: paReq,
        other_equipment: it.other_equipment || 'PA Sound System & Podium'
      },
      flag_off_additional: {
        photographer_type: add.photographer_type || 'ADMIN_PHOTOGRAPHER'
      }
    };

    if (asCopy) {
      this.formData.request_date = State.todayKey();
      this._keepForm = true;
    }
    State.setView('flagoff');
  },

  resetForm() {
    this.editRequestId = null;
    this.editRequestNumber = null;

    this.formData = {
      meeting_title: '',
      department_id: State.currentUser?.department_id || 4, // Projects
      project_code: '',
      request_date: '',
      start_time: '',
      end_time: '',
      location: '',
      attendee_count: '',
      flag_off_services: {
        garland_type: 'NONE',
        garland_big_count: '',
        garland_small_count: '',
        garland_count: '',
        sweets_count: '',
        coconut_count: ''
      },
      flag_off_it_support: {
        pa_system_required: false,
        other_equipment: ''
      },
      flag_off_additional: {
        photographer_type: 'NOT_REQUIRED'
      }
    };
  },

  render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    const f = this.formData;
    const srv = f.flag_off_services;
    const it = f.flag_off_it_support;
    const add = f.flag_off_additional;

    const locations = [
      'Flag off near Fountain',
      'AIT1',
      'AIT2',
      'AIT3',
      'Electronics Shop'
    ];

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Flag Off Ceremony Request</h1>
          <p class="page-subtitle">Project launch & vehicle dispatch ceremony arrangements (Garlands, Sweets, PA Sound, Photography)</p>
        </div>
      </div>

      <div class="wizard-container" style="max-width: 980px;">
        <div style="padding: 28px;">
          <!-- 1. Ceremony & Basic Info -->
          <h3 style="font-size: 1.1rem; font-weight: 700; margin-bottom: 16px;">1. Ceremony Schedule & Location</h3>
          <div class="form-grid">
            <div class="form-group full-width">
              <label class="form-label">Ceremony / Project Title <span class="required">*</span></label>
              <input type="text" class="form-input" id="foTitle" placeholder="e.g. Heavy Vehicle Fleet Phase-1 Flag Off Ceremony" value="${esc(f.meeting_title || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">Project Code / Debit Code <span class="required">*</span></label>
              <input type="text" class="form-input" id="foProjectCode" placeholder="e.g. PRJ-FLEET-X" value="${esc(f.project_code || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">Date <span class="required">*</span></label>
              <input type="date" class="form-input" id="foDate" min="${esc(new Date().toISOString().split('T')[0])}" value="${esc(f.request_date || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">Flag Off Location <span class="required">*</span></label>
              <select class="form-select" id="foLocation">
                <option value="" disabled ${!f.location ? 'selected' : ''}>Select Flag Off Location...</option>
                ${locations.map(loc => `<option value="${esc(loc)}" ${f.location === loc ? 'selected' : ''}>${esc(loc)}</option>`).join('')}
              </select>
            </div>

            <div class="form-group">
              <label class="form-label">Start Time <span class="required">*</span></label>
              <input type="time" class="form-input" id="foStartTime" value="${esc(f.start_time || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">End Time <span class="required">*</span></label>
              <input type="time" class="form-input" id="foEndTime" value="${esc(f.end_time || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">Expected Attendees Count</label>
              <input type="number" min="1" class="form-input" id="foAttendees" value="${f.attendee_count !== undefined && f.attendee_count !== null ? esc(f.attendee_count) : ''}" placeholder="e.g. 50">
            </div>
          </div>

          <!-- 2. Ceremonial Requisites & Protocol Items -->
          <h3 style="font-size: 1.1rem; font-weight: 700; margin: 28px 0 16px 0;">2. Ceremonial Requisites & Protocol Items</h3>
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label">Garland Type Option</label>
              <select class="form-select" id="foGarlandType" data-onchange="FlagOffComponent.toggleGarlandFields()">
                <option value="NONE" ${srv.garland_type === 'NONE' || !srv.garland_type ? 'selected' : ''}>None / Not Required</option>
                <option value="BIG" ${srv.garland_type === 'BIG' ? 'selected' : ''}>Big Garland Only (For Vehicles / Equipment)</option>
                <option value="SMALL" ${srv.garland_type === 'SMALL' ? 'selected' : ''}>Small Garland Only (For Dignitaries / Stage)</option>
                <option value="BOTH" ${srv.garland_type === 'BOTH' ? 'selected' : ''}>Both (Big & Small Garlands)</option>
              </select>
              <span class="form-help">Select ceremonial garland specification</span>
            </div>

            <div class="form-group" id="foGarlandBigGroup" style="display: ${srv.garland_type === 'BIG' || srv.garland_type === 'BOTH' ? 'block' : 'none'};">
              <label class="form-label">Big Garland Qty (Vehicles / Large)</label>
              <input type="number" min="0" class="form-input" id="foGarlandBig" value="${srv.garland_big_count !== undefined && srv.garland_big_count !== null ? esc(srv.garland_big_count) : ''}" placeholder="0">
            </div>

            <div class="form-group" id="foGarlandSmallGroup" style="display: ${srv.garland_type === 'SMALL' || srv.garland_type === 'BOTH' ? 'block' : 'none'};">
              <label class="form-label">Small Garland Qty (Dignitaries / VIPs)</label>
              <input type="number" min="0" class="form-input" id="foGarlandSmall" value="${srv.garland_small_count !== undefined && srv.garland_small_count !== null ? esc(srv.garland_small_count) : ''}" placeholder="0">
            </div>

            <div class="form-group">
              <label class="form-label">Sweets / Prasad (Pieces Count)</label>
              <input type="number" min="0" class="form-input" id="foSweets" value="${srv.sweets_count !== undefined && srv.sweets_count !== null ? esc(srv.sweets_count) : ''}" placeholder="0">
            </div>

            <div class="form-group">
              <label class="form-label">Coconuts Count</label>
              <input type="number" min="0" class="form-input" id="foCoconuts" value="${srv.coconut_count !== undefined && srv.coconut_count !== null ? esc(srv.coconut_count) : ''}" placeholder="0">
            </div>
          </div>

          <!-- 3. IT PA Sound System & Photography Support -->
          <h3 style="font-size: 1.1rem; font-weight: 700; margin: 28px 0 16px 0;">3. IT Sound System & Photography Support</h3>
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label">PA System Required <span class="required">*</span></label>
              <select class="form-select" id="foPaSystem">
                <option value="0" ${!it.pa_system_required ? 'selected' : ''}>No</option>
                <option value="1" ${it.pa_system_required ? 'selected' : ''}>Yes</option>
              </select>
              <span class="form-help">Public Address sound system, podium & microphones. Yes emails the IT team when the request is submitted.</span>
            </div>

            <div class="form-group">
              <label class="form-label">Photographer Requirement <span class="required">*</span></label>
              <select class="form-select" id="foPhoto">
                <option value="NOT_REQUIRED" ${add.photographer_type === 'NOT_REQUIRED' || !add.photographer_type ? 'selected' : ''}>Not Required</option>
                <option value="ADMIN_PHOTOGRAPHER" ${add.photographer_type === 'ADMIN_PHOTOGRAPHER' ? 'selected' : ''}>Admin Photographer</option>
                <option value="PROFESSIONAL_PHOTOGRAPHER" ${add.photographer_type === 'PROFESSIONAL_PHOTOGRAPHER' ? 'selected' : ''}>Professional Photographer</option>
              </select>
              <span class="form-help">Corporate media coverage</span>
            </div>
          </div>

          <!-- Preview of Auto-Generated Tasks -->
          <div style="background-color: var(--bg-subtle); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 18px; margin-top: 24px;">
            <div style="font-weight: 700; font-size: 0.86rem; margin-bottom: 8px; color: var(--primary);">
              Automated Admin Task Execution Plan
            </div>
            <p style="font-size: 0.78rem; color: var(--text-muted); margin-bottom: 10px;">
              Submitting this Flag Off request will automatically generate coordinated tasks for the Admin operations team:
            </p>
            <ul style="padding-left: 20px; font-size: 0.8rem; color: var(--text-secondary); line-height: 1.6;">
              <li>Garlands & Florist Procurement (Garland Qty)</li>
              <li>Sweets & Traditional Coconuts Procurement</li>
              <li>PA Audio Sound System Setup & Testing (if required)</li>
              <li>Photographer Assignment & Coordination (Admin / Professional)</li>
            </ul>
          </div>
        </div>

        <div class="wizard-footer">
          <button class="btn btn-secondary" data-onclick="State.setView('dashboard')">Cancel</button>
          <div style="display: flex; gap: 12px;">
            <button class="btn btn-outline" id="foDraftBtn">Save as Draft</button>
            <button class="btn btn-success btn-lg" id="foSubmitBtn">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
              Submit Flag Off Request
            </button>
          </div>
        </div>
      </div>
    `;

    this.bindEvents();
  },

  toggleGarlandFields() {
    const gType = document.getElementById('foGarlandType')?.value || 'NONE';
    const bigGrp = document.getElementById('foGarlandBigGroup');
    const smGrp = document.getElementById('foGarlandSmallGroup');
    if (bigGrp) bigGrp.style.display = (gType === 'BIG' || gType === 'BOTH') ? 'block' : 'none';
    if (smGrp) smGrp.style.display = (gType === 'SMALL' || gType === 'BOTH') ? 'block' : 'none';
  },

  saveInputs() {
    this.formData.meeting_title = document.getElementById('foTitle')?.value || '';
    this.formData.department_id = State.currentUser?.department_id || 1;
    this.formData.project_code = document.getElementById('foProjectCode')?.value || '';
    this.formData.request_date = document.getElementById('foDate')?.value || '';
    this.formData.location = document.getElementById('foLocation')?.value || '';
    this.formData.start_time = document.getElementById('foStartTime')?.value || '';
    this.formData.end_time = document.getElementById('foEndTime')?.value || '';
    this.formData.attendee_count = parseInt(document.getElementById('foAttendees')?.value || 0);

    const garlandType = document.getElementById('foGarlandType')?.value || 'NONE';
    const bigCount = parseInt(document.getElementById('foGarlandBig')?.value || 0);
    const smallCount = parseInt(document.getElementById('foGarlandSmall')?.value || 0);
    const totalGarlands = (garlandType === 'BIG') ? bigCount : (garlandType === 'SMALL' ? smallCount : (garlandType === 'BOTH' ? (bigCount + smallCount) : 0));

    this.formData.flag_off_services = {
      garland_type: garlandType,
      garland_big_count: bigCount,
      garland_small_count: smallCount,
      garland_count: totalGarlands,
      garland_vehicle_count: bigCount, // keep for backward compatibility
      sweets_count: parseInt(document.getElementById('foSweets')?.value || 0),
      coconut_count: parseInt(document.getElementById('foCoconuts')?.value || 0),
      lamp_required: false
    };

    const paRequired = document.getElementById('foPaSystem')?.value === '1';
    this.formData.flag_off_it_support = {
      pa_system_required: paRequired,
      laptop_count: 0,
      speaker_count: paRequired ? 2 : 0,
      microphone_count: paRequired ? 2 : 0,
      other_equipment: paRequired ? 'PA Sound System & Podium' : 'None'
    };

    this.formData.flag_off_additional = {
      photographer_type: document.getElementById('foPhoto')?.value || 'NOT_REQUIRED'
    };
  },

  async submitRequest(isDraft = false) {
    this.saveInputs();

    if (!this.formData.meeting_title.trim()) {
      State.showToast('Please enter a Ceremony / Project Title.', 'error');
      return;
    }
    if (!this.formData.project_code || !this.formData.project_code.trim()) {
      State.showToast('Please enter a Project / Debit Code.', 'error');
      const pInput = document.getElementById('foProjectCode');
      if (pInput) pInput.focus();
      return;
    }
    if (!this.formData.request_date) {
      State.showToast('Please select a Date.', 'error');
      return;
    }
    if (this.formData.start_time >= this.formData.end_time) {
      State.showToast('End time must be after Start time.', 'error');
      return;
    }

    const payload = {
      request_type: 'FLAG_OFF',
      meeting_title: this.formData.meeting_title,
      department_id: this.formData.department_id,
      project_code: this.formData.project_code,
      request_date: this.formData.request_date,
      start_time: this.formData.start_time,
      end_time: this.formData.end_time,
      location: this.formData.location,
      attendee_count: this.formData.attendee_count,
      flag_off_services: this.formData.flag_off_services,
      flag_off_it_support: this.formData.flag_off_it_support,
      flag_off_additional: this.formData.flag_off_additional,
      is_draft: isDraft
    };

    try {
      if (this.editRequestId) {
        const res = await API.updateRequest(this.editRequestId, payload);
        State.showToast(`Flag Off Request ${this.editRequestNumber || ''} updated successfully!`, 'success');
        this.editRequestId = null;
        this.editRequestNumber = null;
      } else {
        const res = await API.createRequest(payload);
        State.showToast(`Flag Off Request ${res.request_number} submitted successfully!`, 'success');
      }
      State.setView('my-requests');
    } catch (err) {
      State.showToast(err.message || 'Failed to save flag off request.', 'error');
    }
  },

  bindEvents() {
    const submitBtn = document.getElementById('foSubmitBtn');
    const draftBtn = document.getElementById('foDraftBtn');

    if (submitBtn) submitBtn.addEventListener('click', () => this.submitRequest(false));
    if (draftBtn) draftBtn.addEventListener('click', () => this.submitRequest(true));
  }
};

window.FlagOffComponent = FlagOffComponent;
