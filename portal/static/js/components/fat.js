/**
 * Corporate Admin Services Portal - FATs Arrangements Component
 * Factory Acceptance Tests (FAT) Ceremony & Client Inspection Arrangements
 */

const FatComponent = {
  containerId: 'fatView',
  formData: {
    meeting_title: '',
    department_id: '',
    project_code: '',
    request_date: '',
    start_time: '',
    end_time: '',
    location: '',
    // 1. Table & Chairs
    table_chairs_location: '',
    table_count: '',
    chair_count: '',
    // 2. Puja Material
    puja_required: 0,
    puja_time: '',
    garland_count: '',
    coconut_count: '',
    sweets_count: '',
    pooja_thali_required: 0,
    photographer_inhouse: 0,
    // 3. Refreshments (Tea/Coffee, Butter Milk, Water)
    refreshments_location: '',
    refreshments_time: '',
    tea_count: '',
    coffee_count: '',
    buttermilk_count: '',
    biscuits_count: '',
    water_bottle_count: '',
    // 4. Evening Snacks
    snacks_required: 0,
    snacks_location: '',
    snacks_time: '',
    snacks_count: '',
    // 5. Special Instructions
    special_instructions: ''
  },

  editRequestId: null,
  editRequestNumber: null,

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'fat') {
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
    const fat = req.fat_request || req.fat_details || {};

    this.formData = {
      meeting_title: req.meeting_title || '',
      department_id: req.department_id || (State.currentUser?.department_id || 4),
      project_code: req.project_code || '',
      request_date: req.request_date || '',
      fat_date_to: fat.fat_date_to || req.request_date || '',
      start_time: req.start_time || '',
      end_time: req.end_time || '',
      location: req.location || '',
      // Table & Chairs
      table_chairs_location: fat.table_chairs_location || req.location || '',
      table_count: fat.table_count !== undefined && fat.table_count !== null ? fat.table_count : '',
      chair_count: fat.chair_count !== undefined && fat.chair_count !== null ? fat.chair_count : '',
      // Puja Material
      puja_required: fat.puja_required ? 1 : 0,
      puja_date: fat.puja_date || req.request_date || '',
      puja_time: fat.puja_time || '',
      garland_count: fat.garland_count !== undefined && fat.garland_count !== null ? fat.garland_count : '',
      coconut_count: fat.coconut_count !== undefined && fat.coconut_count !== null ? fat.coconut_count : '',
      sweets_count: fat.sweets_count !== undefined && fat.sweets_count !== null ? fat.sweets_count : '',
      pooja_thali_required: fat.pooja_thali_required ? 1 : 0,
      photographer_inhouse: fat.photographer_inhouse ? 1 : 0,
      // Refreshments
      refreshments_location: fat.refreshments_location || req.location || '',
      refreshments_time: fat.refreshments_time || '',
      refreshments_frequency: fat.refreshments_frequency || 1,
      tea_count: fat.tea_count !== undefined && fat.tea_count !== null ? fat.tea_count : '',
      coffee_count: fat.coffee_count !== undefined && fat.coffee_count !== null ? fat.coffee_count : '',
      buttermilk_count: fat.buttermilk_count !== undefined && fat.buttermilk_count !== null ? fat.buttermilk_count : '',
      biscuits_count: fat.biscuits_count !== undefined && fat.biscuits_count !== null ? fat.biscuits_count : '',
      water_bottle_count: fat.water_bottle_count !== undefined && fat.water_bottle_count !== null ? fat.water_bottle_count : '',
      // Evening Snacks
      snacks_required: fat.snacks_required ? 1 : 0,
      snacks_location: fat.snacks_location || req.location || '',
      snacks_time: fat.snacks_time || '',
      snacks_count: fat.snacks_count !== undefined && fat.snacks_count !== null ? fat.snacks_count : '',
      // Instructions
      special_instructions: fat.special_instructions || req.special_instructions || req.remarks || ''
    };

    if (asCopy) {
      const today = State.todayKey();
      this.formData.request_date = today;
      this.formData.fat_date_to = today;
      if (this.formData.puja_date) this.formData.puja_date = today;
      this._keepForm = true;
    }
    State.setView('fat');
  },

  // Reset Form: the arrow makes its turn, then the form clears (at once when motion is switched off)
  restartForm(btn) {
    const apply = () => { this.resetForm(); this.render(); };
    if (!btn || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) { apply(); return; }
    if (btn.classList.contains('is-spinning')) return;
    btn.classList.add('is-spinning');
    setTimeout(apply, 460);
  },

  resetForm() {
    this.editRequestId = null;
    this.editRequestNumber = null;

    this.formData = {
      meeting_title: '',
      department_id: State.currentUser?.department_id || 4,
      project_code: '',
      request_date: '',
      fat_date_to: '',
      start_time: '',
      end_time: '',
      location: '',
      table_chairs_location: '',
      table_count: '',
      chair_count: '',
      puja_required: 0,
      puja_date: '',
      puja_time: '',
      garland_count: '',
      coconut_count: '',
      sweets_count: '',
      pooja_thali_required: 0,
      photographer_inhouse: 0,
      refreshments_location: '',
      refreshments_time: '',
      refreshments_frequency: 1,
      tea_count: '',
      coffee_count: '',
      buttermilk_count: '',
      biscuits_count: '',
      water_bottle_count: '',
      snacks_required: 0,
      snacks_location: '',
      snacks_time: '',
      snacks_count: '',
      special_instructions: ''
    };
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    if (!State.locations || State.locations.length === 0) {
      try {
        const locRes = await API.getLocations();
        State.locations = locRes.locations || [];
      } catch (e) {
        console.error('Error fetching locations in FatComponent:', e);
      }
    }

    const locations = State.locations && State.locations.length > 0
      ? State.locations.filter(l => l.is_active !== 0)
      : [];

    const isEdit = Boolean(this.editRequestId);

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">
            ${isEdit ? `Modify FATs Arrangement: <span style="color: var(--primary); font-family: 'IBM Plex Mono', monospace;">${esc(this.editRequestNumber)}</span>` : 'Factory Acceptance Tests (FAT) Arrangements'}
          </h1>
          <p class="page-subtitle">Coordinate tables, chairs, puja requisites, inhouse photography, tea/coffee refreshments, and evening snacks for customer inspection</p>
        </div>
        <div class="page-actions">
          ${isEdit ? `
            <button class="btn btn-secondary" data-onclick="FatComponent.cancelEdit()">
              Discard Edits
            </button>
          ` : `
            <button class="btn btn-secondary req-reset-btn" data-onclick="FatComponent.restartForm(this)">
              <svg class="req-reset-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><polyline points="3 3 3 9 9 9"/></svg>
              <span>Reset Form</span>
            </button>
          `}
          <button class="btn btn-outline act-save-btn" data-fx-click data-onclick="FatComponent.save(true)">
            <svg class="act-save-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><g class="act-save-body"><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></g></svg>
            <span>Save as Draft</span>
          </button>
          <button class="btn btn-primary act-send-btn" data-fx-click data-onclick="FatComponent.save(false)">
            <svg class="act-send-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            ${isEdit ? 'Update Arrangement Request' : 'Submit FATs Request'}
          </button>
        </div>
      </div>

      <div class="form-layout" style="display: grid; grid-template-columns: 2fr 1fr; gap: 24px;">
        <div class="form-main-column">
          <!-- 1. Event & Project Identification -->
          <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 18px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 12px;">
                            <div>
                <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">1. Inspection & Project Details</h3>
                <span style="font-size: 0.8rem; color: var(--text-muted);">Customer FAT Title, Project allocation code & schedule</span>
              </div>
            </div>

            <div class="form-grid" style="grid-template-columns: 1.5fr 1fr; gap: 16px; margin-bottom: 16px;">
              <div class="form-group">
                <label class="form-label">FAT Event / Inspection Title <span class="required">*</span></label>
                <input type="text" class="form-input" id="fat_meeting_title" value="${esc(this.formData.meeting_title || '')}" placeholder="e.g. Client Final FAT Inspection - Defence Radar System" required>
              </div>

              <div class="form-group">
                <label class="form-label">Project / Debit Code <span class="required">*</span></label>
                <input type="text" class="form-input" id="fat_project_code" value="${esc(this.formData.project_code || '')}" placeholder="e.g. PRJ-PES-2026-01" required style="font-weight: 700; color: var(--primary); text-transform: uppercase;">
              </div>
            </div>

            <div class="form-grid" style="grid-template-columns: 1fr 1fr 1fr 1fr 1.2fr; gap: 16px;">
              <div class="form-group">
                <label class="form-label">FAT Date (From) <span class="required">*</span></label>
                <input type="date" class="form-input" id="fat_request_date" value="${esc(this.formData.request_date || '')}" required>
              </div>
              <div class="form-group">
                <label class="form-label">FAT Date (To) <span class="required">*</span></label>
                <input type="date" class="form-input" id="fat_date_to" value="${esc(this.formData.fat_date_to || this.formData.request_date || '')}" required>
              </div>
              <div class="form-group">
                <label class="form-label">Start Time <span class="required">*</span></label>
                <input type="time" class="form-input" id="fat_start_time" value="${esc(this.formData.start_time || '')}" required>
              </div>
              <div class="form-group">
                <label class="form-label">End Time <span class="required">*</span></label>
                <input type="time" class="form-input" id="fat_end_time" value="${esc(this.formData.end_time || '')}" required>
              </div>
              <div class="form-group">
                <label class="form-label">Primary Location / Bay <span class="required">*</span></label>
                <input type="text" class="form-input" id="fat_location" value="${esc(this.formData.location || '')}" placeholder="e.g. Shop Floor - Bay 1" required>
              </div>
            </div>
          </div>

          <!-- 2. Table & Chairs Requirement -->
          <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 18px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 12px;">
                            <div>
                <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">2. Table & Chairs Setup</h3>
                <span style="font-size: 0.8rem; color: var(--text-muted);">Inspection tables and seating arrangement on shop floor / bay</span>
              </div>
            </div>

            <div class="form-grid" style="grid-template-columns: 1.5fr 1fr 1fr; gap: 16px;">
              <div class="form-group">
                <label class="form-label">Setup Location <span class="required">*</span></label>
                <input type="text" class="form-input" id="fat_table_chairs_location" value="${esc(this.formData.table_chairs_location || '')}" placeholder="e.g. Shop Floor - Bay 1 (Inspection Stage)">
              </div>
              <div class="form-group">
                <label class="form-label">Table Quantity (Nos.) <span class="required">*</span></label>
                <input type="number" min="0" max="50" class="form-input" id="fat_table_count" value="${this.formData.table_count !== undefined && this.formData.table_count !== null ? esc(this.formData.table_count) : ''}" placeholder="0" required>
              </div>
              <div class="form-group">
                <label class="form-label">Chair Quantity (Nos.) <span class="required">*</span></label>
                <input type="number" min="0" max="200" class="form-input" id="fat_chair_count" value="${this.formData.chair_count !== undefined && this.formData.chair_count !== null ? esc(this.formData.chair_count) : ''}" placeholder="0" required>
              </div>
            </div>
          </div>

          <!-- 3. Puja Material & Ceremony Requisites -->
          <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 12px; flex-wrap: wrap; gap: 10px;">
              <div style="display: flex; align-items: center; gap: 10px;">
                                <div>
                  <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">3. Puja Material & Ceremony Requisites</h3>
                  <span style="font-size: 0.8rem; color: var(--text-muted);">Inauguration puja items, coconut, sweets, thali, and inhouse photography</span>
                </div>
              </div>
            </div>

            <div class="form-grid" style="grid-template-columns: 1fr 1fr 1fr 1fr 1fr; gap: 16px; margin-bottom: 16px;">
              <div class="form-group">
                <label class="form-label">Puja Scheduled Date</label>
                <input type="date" class="form-input" id="fat_puja_date" value="${esc(this.formData.puja_date || this.formData.request_date || '')}">
              </div>
              <div class="form-group">
                <label class="form-label">Puja Scheduled Time</label>
                <input type="time" class="form-input" id="fat_puja_time" value="${esc(this.formData.puja_time || '')}">
              </div>
              <div class="form-group">
                <label class="form-label">Garlands (Nos.)</label>
                <input type="number" min="0" max="50" class="form-input" id="fat_garland_count" value="${this.formData.garland_count !== undefined && this.formData.garland_count !== null ? esc(this.formData.garland_count) : ''}" placeholder="0">
              </div>
              <div class="form-group">
                <label class="form-label">Coconuts (Nos.)</label>
                <input type="number" min="0" max="50" class="form-input" id="fat_coconut_count" value="${this.formData.coconut_count !== undefined && this.formData.coconut_count !== null ? esc(this.formData.coconut_count) : ''}" placeholder="0">
              </div>
              <div class="form-group">
                <label class="form-label">Sweets (Packets / Pcs)</label>
                <input type="number" min="0" max="500" class="form-input" id="fat_sweets_count" value="${this.formData.sweets_count !== undefined && this.formData.sweets_count !== null ? esc(this.formData.sweets_count) : ''}" placeholder="0">
              </div>
            </div>

            <div class="form-grid" style="grid-template-columns: 1fr 1fr; gap: 16px;">
              <div class="form-group" style="background: var(--bg-subtle); padding: 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle);">
                <label class="form-label" style="margin-bottom: 6px; font-weight: 700;">Pooja Thali Required?</label>
                <div style="display: flex; gap: 20px; align-items: center; margin-top: 6px;">
                  <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 0.9rem; font-weight: 600;">
                    <input type="radio" name="pooja_thali_opt" value="1" ${this.formData.pooja_thali_required ? 'checked' : ''}> Yes, Arrange Pooja Thali
                  </label>
                  <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 0.9rem;">
                    <input type="radio" name="pooja_thali_opt" value="0" ${!this.formData.pooja_thali_required ? 'checked' : ''}> No
                  </label>
                </div>
              </div>

              <div class="form-group" style="background: var(--bg-subtle); padding: 14px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle);">
                <label class="form-label" style="margin-bottom: 6px; font-weight: 700;">Photographer (Inhouse)?</label>
                <div style="display: flex; gap: 20px; align-items: center; margin-top: 6px;">
                  <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 0.9rem; font-weight: 600;">
                    <input type="radio" name="photo_opt" value="1" ${this.formData.photographer_inhouse ? 'checked' : ''}> Yes, Inhouse Photographer
                  </label>
                  <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 0.9rem;">
                    <input type="radio" name="photo_opt" value="0" ${!this.formData.photographer_inhouse ? 'checked' : ''}> Not Required
                  </label>
                </div>
              </div>
            </div>
          </div>

          <!-- 4. Refreshments (Tea / Coffee, Butter Milk, Biscuits & Water) -->
          <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 18px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 12px;">
                            <div>
                <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">4. Tea / Coffee, Butter Milk, Biscuits & Water</h3>
                <span style="font-size: 0.8rem; color: var(--text-muted);">Serving location, delivery time, and refreshment counts</span>
              </div>
            </div>

            <div class="form-grid" style="grid-template-columns: 1.5fr 1fr 1fr; gap: 16px; margin-bottom: 16px;">
              <div class="form-group">
                <label class="form-label">Refreshments Serving Location <span class="required">*</span></label>
                <select class="form-select" id="fat_refreshments_location">
                  <option value="" disabled ${!this.formData.refreshments_location ? 'selected' : ''}>Select Serving Location...</option>
                  ${this.formData.refreshments_location && !locations.some(l => l.name === this.formData.refreshments_location) ? `<option value="${esc(this.formData.refreshments_location)}" selected>${esc(this.formData.refreshments_location)}</option>` : ''}
                  ${locations.map(l => `<option value="${esc(l.name)}" ${l.name === this.formData.refreshments_location ? 'selected' : ''}>${esc(l.name)} ${l.code ? `(${esc(l.code)})` : ''}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Scheduled Serving Time <span class="required">*</span></label>
                <input type="time" class="form-input" id="fat_refreshments_time" value="${esc(this.formData.refreshments_time || '')}">
              </div>
              <div class="form-group">
                <label class="form-label">Serving Frequency (Max to 4 times) <span class="required">*</span></label>
                <select class="form-select" id="fat_refreshments_frequency">
                  <option value="1" ${this.formData.refreshments_frequency == 1 ? 'selected' : ''}>1 Time (Single Serving)</option>
                  <option value="2" ${this.formData.refreshments_frequency == 2 ? 'selected' : ''}>2 Times</option>
                  <option value="3" ${this.formData.refreshments_frequency == 3 ? 'selected' : ''}>3 Times</option>
                  <option value="4" ${this.formData.refreshments_frequency == 4 ? 'selected' : ''}>4 Times</option>
                </select>
              </div>
            </div>

            <div class="form-grid" style="grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 16px;">
              <div class="form-group">
                <label class="form-label">Tea (Cups)</label>
                <input type="number" min="0" max="200" class="form-input" id="fat_tea_count" value="${this.formData.tea_count !== undefined && this.formData.tea_count !== null ? esc(this.formData.tea_count) : ''}" placeholder="0">
              </div>
              <div class="form-group">
                <label class="form-label">Coffee (Cups)</label>
                <input type="number" min="0" max="200" class="form-input" id="fat_coffee_count" value="${this.formData.coffee_count !== undefined && this.formData.coffee_count !== null ? esc(this.formData.coffee_count) : ''}" placeholder="0">
              </div>
              <div class="form-group">
                <label class="form-label">Butter Milk (Glasses)</label>
                <input type="number" min="0" max="200" class="form-input" id="fat_buttermilk_count" value="${this.formData.buttermilk_count !== undefined && this.formData.buttermilk_count !== null ? esc(this.formData.buttermilk_count) : ''}" placeholder="0">
              </div>
              <div class="form-group">
                <label class="form-label">Biscuits (Packets)</label>
                <input type="number" min="0" max="200" class="form-input" id="fat_biscuits_count" value="${this.formData.biscuits_count !== undefined && this.formData.biscuits_count !== null ? esc(this.formData.biscuits_count) : ''}" placeholder="0">
              </div>
              <div class="form-group">
                <label class="form-label">Mineral Water (Bottles)</label>
                <input type="number" min="0" max="200" class="form-input" id="fat_water_bottle_count" value="${this.formData.water_bottle_count !== undefined && this.formData.water_bottle_count !== null ? esc(this.formData.water_bottle_count) : ''}" placeholder="0">
              </div>
            </div>
          </div>

          <!-- 5. Evening Snacks -->
          <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 18px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 12px;">
                            <div>
                <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">5. Evening Snacks</h3>
                <span style="font-size: 0.8rem; color: var(--text-muted);">Serving location, delivery time, and head count</span>
              </div>
            </div>

            <div class="form-grid" style="grid-template-columns: 1.5fr 1fr 1fr; gap: 16px; margin-bottom: 14px;">
              <div class="form-group">
                <label class="form-label">Snacks Location <span class="required">*</span></label>
                <select class="form-select" id="fat_snacks_location">
                  <option value="" disabled ${!this.formData.snacks_location ? 'selected' : ''}>Select Serving Location...</option>
                  ${this.formData.snacks_location && !locations.some(l => l.name === this.formData.snacks_location) ? `<option value="${esc(this.formData.snacks_location)}" selected>${esc(this.formData.snacks_location)}</option>` : ''}
                  ${locations.map(l => `<option value="${esc(l.name)}" ${l.name === this.formData.snacks_location ? 'selected' : ''}>${esc(l.name)} ${l.code ? `(${esc(l.code)})` : ''}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Serving Time <span class="required">*</span></label>
                <input type="time" min="17:30" max="19:30" class="form-input" id="fat_snacks_time" value="${esc(this.formData.snacks_time || '')}" data-onchange="if(this.value && (this.value < '17:30' || this.value > '19:30')) { State.showToast('Evening snacks serving time must be between 5:30 PM and 7:30 PM', 'warning'); }">
                <small style="display: block; font-size: 0.75rem; color: var(--text-muted); margin-top: 4px;">Available 5:30 PM &ndash; 7:30 PM only</small>
              </div>
              <div class="form-group">
                <label class="form-label">Snacks Quantity (Plates/Nos.) <span class="required">*</span></label>
                <input type="number" min="0" max="200" class="form-input" id="fat_snacks_count" value="${this.formData.snacks_count !== undefined && this.formData.snacks_count !== null ? esc(this.formData.snacks_count) : ''}" placeholder="0" required>
              </div>
            </div>

            <div style="background: rgba(0, 102, 204, 0.05); border: 1px solid rgba(0, 102, 204, 0.2); border-radius: var(--radius-md); padding: 12px 16px; display: flex; align-items: center; gap: 10px;">
              <span style="font-size: 1.1rem; color: var(--primary);">ℹ</span>
              <span style="font-size: 0.84rem; color: var(--text-secondary); line-height: 1.4;">
                <strong>Note on Snack Items:</strong> Specific snack dish options are not required during submission; the menu is arranged by the Admin & Pantry team based on fresh raw material availability on the event date.
              </span>
            </div>
          </div>

          <!-- 6. Special Instructions -->
          <div class="card-table-wrapper" style="padding: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 14px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 10px;">
                            <div>
                <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">6. Special Instructions & Remarks</h3>
                <span style="font-size: 0.8rem; color: var(--text-muted);">Additional coordination instructions for shop floor & admin team</span>
              </div>
            </div>
            <textarea class="form-textarea" id="fat_special_instructions" rows="3" placeholder="e.g. VIP client arrival expected. Ensure tables are sanitized and photo coverage covers the prototype power-on.">${esc(this.formData.special_instructions || '')}</textarea>
          </div>
        </div>

        <!-- Sidebar Summary & Checklist Card -->
        <div class="form-sidebar-column">
          <div class="card-table-wrapper" style="padding: 22px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface); position: sticky; top: 80px;">
            <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin-bottom: 14px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 8px;">
              FAT Arrangement Checklist
            </h3>

            <div style="display: flex; flex-direction: column; gap: 14px; font-size: 0.86rem;">
              <div style="display: flex; justify-content: space-between; border-bottom: 1px dashed var(--border-subtle); padding-bottom: 8px;">
                <span style="color: var(--text-muted);">Tables / Chairs:</span>
                <strong id="summary_tc" style="color: var(--text-main);">—</strong>
              </div>
              <div style="display: flex; justify-content: space-between; border-bottom: 1px dashed var(--border-subtle); padding-bottom: 8px;">
                <span style="color: var(--text-muted);">Puja Requisites:</span>
                <strong id="summary_puja" style="color: var(--text-main);">—</strong>
              </div>
              <div style="display: flex; justify-content: space-between; border-bottom: 1px dashed var(--border-subtle); padding-bottom: 8px;">
                <span style="color: var(--text-muted);">Photography:</span>
                <strong id="summary_photo" style="color: var(--text-muted);">Not Required</strong>
              </div>
              <div style="display: flex; justify-content: space-between; border-bottom: 1px dashed var(--border-subtle); padding-bottom: 8px;">
                <span style="color: var(--text-muted);">Refreshments:</span>
                <strong id="summary_ref" style="color: var(--text-main);">—</strong>
              </div>
              <div style="display: flex; justify-content: space-between; border-bottom: 1px dashed var(--border-subtle); padding-bottom: 8px;">
                <span style="color: var(--text-muted);">Evening Snacks:</span>
                <strong id="summary_snk" style="color: var(--text-main);">—</strong>
              </div>
            </div>

            <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border-subtle);">
              <button class="btn btn-primary act-send-btn" data-fx-click style="width: 100%; justify-content: center; margin-bottom: 10px; font-weight: 700;" data-onclick="FatComponent.save(false)">
                <svg class="act-send-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                ${isEdit ? 'Update Request' : 'Submit FATs Request'}
              </button>
              <button class="btn btn-outline act-save-btn" data-fx-click style="width: 100%; justify-content: center;" data-onclick="FatComponent.save(true)">
                <svg class="act-save-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><g class="act-save-body"><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></g></svg>
                Save as Draft
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindEvents();
    this.updateSummaryLabels();
  },

  bindEvents() {
    const inputs = ['fat_table_count', 'fat_chair_count', 'fat_garland_count', 'fat_coconut_count', 'fat_tea_count', 'fat_coffee_count', 'fat_buttermilk_count', 'fat_biscuits_count', 'fat_water_bottle_count', 'fat_snacks_count'];
    inputs.forEach(id => {
      document.getElementById(id)?.addEventListener('input', () => this.updateSummaryLabels());
    });

    document.querySelectorAll('input[name="photo_opt"]').forEach(r => {
      r.addEventListener('change', () => this.updateSummaryLabels());
    });

    document.querySelectorAll('input[name="pooja_thali_opt"]').forEach(r => {
      r.addEventListener('change', () => this.updateSummaryLabels());
    });
  },

  updateSummaryLabels() {
    const tCount = parseInt(document.getElementById('fat_table_count')?.value) || 0;
    const cCount = parseInt(document.getElementById('fat_chair_count')?.value) || 0;
    const gCount = parseInt(document.getElementById('fat_garland_count')?.value) || 0;
    const cocCount = parseInt(document.getElementById('fat_coconut_count')?.value) || 0;
    const photo = document.querySelector('input[name="photo_opt"]:checked')?.value === '1';
    const thali = document.querySelector('input[name="pooja_thali_opt"]:checked')?.value === '1';
    const tea = parseInt(document.getElementById('fat_tea_count')?.value) || 0;
    const cof = parseInt(document.getElementById('fat_coffee_count')?.value) || 0;
    const bm = parseInt(document.getElementById('fat_buttermilk_count')?.value) || 0;
    const bisc = parseInt(document.getElementById('fat_biscuits_count')?.value) || 0;
    const wat = parseInt(document.getElementById('fat_water_bottle_count')?.value) || 0;
    const snk = parseInt(document.getElementById('fat_snacks_count')?.value) || 0;

    const elTc = document.getElementById('summary_tc');
    if (elTc) {
      elTc.textContent = (tCount > 0 || cCount > 0) ? `${tCount} Tables, ${cCount} Chairs` : '—';
    }

    const elPuja = document.getElementById('summary_puja');
    if (elPuja) {
      if (gCount > 0 || cocCount > 0 || thali) {
        let parts = [];
        if (gCount > 0) parts.push(`${gCount} Garlands`);
        if (cocCount > 0) parts.push(`${cocCount} Coconuts`);
        if (thali) parts.push('Thali');
        elPuja.textContent = parts.join(', ');
      } else {
        elPuja.textContent = '—';
      }
    }

    const elPhoto = document.getElementById('summary_photo');
    if (elPhoto) {
      elPhoto.textContent = photo ? 'Inhouse Included' : 'Not Required';
      elPhoto.style.color = photo ? 'var(--primary)' : 'var(--text-muted)';
    }

    const elRef = document.getElementById('summary_ref');
    if (elRef) {
      const cups = tea + cof;
      if (cups > 0 || wat > 0 || bm > 0 || bisc > 0) {
        let refParts = [];
        if (cups > 0) refParts.push(`${cups} Cups`);
        if (bm > 0) refParts.push(`${bm} BM`);
        if (bisc > 0) refParts.push(`${bisc} Biscuits`);
        if (wat > 0) refParts.push(`${wat} Water`);
        elRef.textContent = refParts.join(', ');
      } else {
        elRef.textContent = '—';
      }
    }

    const elSnk = document.getElementById('summary_snk');
    if (elSnk) {
      elSnk.textContent = snk > 0 ? `${snk} Head Count` : '—';
    }
  },

  cancelEdit() {
    this.resetForm();
    State.setView('requests');
  },

  async save(isDraft = false) {
    const title = document.getElementById('fat_meeting_title')?.value?.trim();
    const projCode = document.getElementById('fat_project_code')?.value?.trim().toUpperCase();
    const dateVal = document.getElementById('fat_request_date')?.value;
    const startTime = document.getElementById('fat_start_time')?.value || '09:30';
    const endTime = document.getElementById('fat_end_time')?.value || '17:30';
    const loc = document.getElementById('fat_location')?.value?.trim();

    if (!isDraft) {
      if (!title) {
        State.showToast('Please enter the FAT Event / Inspection Title.', 'error');
        document.getElementById('fat_meeting_title')?.focus();
        return;
      }
      if (!projCode) {
        State.showToast('Project / Debit Code is required for FAT arrangements.', 'error');
        document.getElementById('fat_project_code')?.focus();
        return;
      }
      if (!dateVal) {
        State.showToast('Please select the FAT Date.', 'error');
        return;
      }
      if (!loc) {
        State.showToast('Primary Location / Bay is required.', 'error');
        return;
      }

      // Evening Snacks Validation (5:30 PM to 7:30 PM only)
      const snackCount = parseInt(document.getElementById('fat_snacks_count')?.value) || 0;
      const snackTime = document.getElementById('fat_snacks_time')?.value?.trim();
      if (snackCount > 0 || snackTime) {
        if (!snackTime) {
          State.showToast('Please specify a Serving Time for evening snacks.', 'error');
          document.getElementById('fat_snacks_time')?.focus();
          return;
        }
        if (snackTime < '17:30' || snackTime > '19:30') {
          State.showToast('Evening snacks serving time must be between 5:30 PM and 7:30 PM (17:30 – 19:30).', 'error');
          document.getElementById('fat_snacks_time')?.focus();
          return;
        }
      }
    }

    const payload = {
      request_type: 'FAT',
      meeting_title: title || 'FAT Arrangement (Draft)',
      project_code: projCode || 'PRJ-PES-DRAFT',
      request_date: dateVal || new Date().toISOString().split('T')[0],
      fat_date_to: document.getElementById('fat_date_to')?.value || dateVal || '',
      start_time: startTime,
      end_time: endTime,
      location: loc || 'Shop Floor - Bay 1',
      is_draft: isDraft,
      // 1. Table & Chairs
      table_chairs_location: document.getElementById('fat_table_chairs_location')?.value?.trim() || loc,
      table_count: parseInt(document.getElementById('fat_table_count')?.value) || 0,
      chair_count: parseInt(document.getElementById('fat_chair_count')?.value) || 0,
      // 2. Puja Material
      puja_required: (parseInt(document.getElementById('fat_garland_count')?.value) || 0) > 0 || (parseInt(document.getElementById('fat_coconut_count')?.value) || 0) > 0 || (parseInt(document.getElementById('fat_sweets_count')?.value) || 0) > 0 || (document.querySelector('input[name="pooja_thali_opt"]:checked')?.value === '1') ? 1 : 0,
      puja_date: document.getElementById('fat_puja_date')?.value || dateVal || '',
      puja_time: document.getElementById('fat_puja_time')?.value || startTime,
      garland_count: parseInt(document.getElementById('fat_garland_count')?.value) || 0,
      coconut_count: parseInt(document.getElementById('fat_coconut_count')?.value) || 0,
      sweets_count: parseInt(document.getElementById('fat_sweets_count')?.value) || 0,
      pooja_thali_required: document.querySelector('input[name="pooja_thali_opt"]:checked')?.value === '1',
      photographer_inhouse: document.querySelector('input[name="photo_opt"]:checked')?.value === '1',
      // 3. Refreshments
      refreshments_location: document.getElementById('fat_refreshments_location')?.value?.trim() || loc,
      refreshments_time: document.getElementById('fat_refreshments_time')?.value || startTime,
      refreshments_frequency: parseInt(document.getElementById('fat_refreshments_frequency')?.value) || 1,
      tea_count: parseInt(document.getElementById('fat_tea_count')?.value) || 0,
      coffee_count: parseInt(document.getElementById('fat_coffee_count')?.value) || 0,
      buttermilk_count: parseInt(document.getElementById('fat_buttermilk_count')?.value) || 0,
      biscuits_count: parseInt(document.getElementById('fat_biscuits_count')?.value) || 0,
      water_bottle_count: parseInt(document.getElementById('fat_water_bottle_count')?.value) || 0,
      // 4. Evening Snacks
      snacks_required: (parseInt(document.getElementById('fat_snacks_count')?.value) || 0) > 0 ? 1 : 0,
      snacks_location: document.getElementById('fat_snacks_location')?.value?.trim() || loc,
      snacks_time: document.getElementById('fat_snacks_time')?.value || '17:30',
      snacks_count: parseInt(document.getElementById('fat_snacks_count')?.value) || 0,
      // 5. Special Instructions
      special_instructions: document.getElementById('fat_special_instructions')?.value?.trim() || ''
    };

    try {
      if (this.editRequestId) {
        await API.updateRequest(this.editRequestId, payload);
        State.showToast(`FAT Arrangement request ${this.editRequestNumber} updated successfully!`, 'success');
      } else {
        const res = await API.createRequest(payload);
        State.showToast(`FAT Arrangement request ${res.request_number} ${isDraft ? 'saved as draft' : 'submitted successfully'}!`, 'success');
      }

      this.resetForm();
      State.setView('requests');
    } catch (err) {
      State.showToast(err.message || 'Failed to save FAT arrangement request.', 'error');
    }
  }
};

window.FatComponent = FatComponent;
