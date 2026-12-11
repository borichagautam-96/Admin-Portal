/**
 * Industrial Visit Service Component
 * Provides comprehensive event coordination for executive client delegations and plant industrial visits.
 * Managed by Admin Team and accessible to corporate requesters.
 */

const IndustrialVisitComponent = {
  containerId: 'industrialVisitView',
  editRequestId: null,
  editRequestNumber: null,

  formData: {},

  init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'industrialVisit') {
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
      department_id: State.currentUser?.department_id || 1,
      project_code: '',
      request_date: '',
      start_time: '',
      end_time: '',
      location: '',
      people_count: '',
      // Mementos
      memento_given: 0,
      memento_type: 'Executive Corporate Memento',
      memento_count: '',
      // Breakfast / Snacks
      breakfast_snacks_required: 0,
      breakfast_snacks_time: '',
      breakfast_snacks_count: '',
      breakfast_snacks_details: '',
      // Tea / Coffee
      tea_coffee_required: 0,
      tea_coffee_time: '',
      tea_coffee_frequency: 1,
      tea_coffee_count: '',
      tea_coffee_schedule: '',
      // Lunch / Dinner
      lunch_dinner_required: 0,
      meal_type: 'LUNCH',
      meal_source: 'INHOUSE',
      meal_time: '',
      meal_count: '',
      meal_package_option: '',
      // Media & AV
      photography_videography: 'NOT_REQUIRED',
      special_instructions: ''
    };
  },

  // asCopy: fill the form from an earlier request but start a NEW one ("Book again").
  loadForEdit(req, asCopy = false) {
    if (!req) return;
    this.editRequestId = asCopy ? null : req.id;
    this.editRequestNumber = asCopy ? null : req.request_number;

    const iv = req.industrial_visit_request || req.industrial_visit_details || {};

    this.formData = {
      meeting_title: req.meeting_title || '',
      department_id: req.department_id || 1,
      project_code: req.project_code || '',
      request_date: req.request_date || '',
      start_time: req.start_time || '',
      end_time: req.end_time || '',
      location: req.location || '',
      people_count: iv.people_count !== undefined && iv.people_count !== null ? iv.people_count : (req.attendee_count || ''),
      // Mementos
      memento_given: iv.memento_given ? 1 : 0,
      memento_type: iv.memento_type || 'Executive Corporate Memento',
      memento_count: iv.memento_count !== undefined && iv.memento_count !== null ? iv.memento_count : '',
      // Breakfast / Snacks
      breakfast_snacks_required: iv.breakfast_snacks_required ? 1 : 0,
      breakfast_snacks_time: iv.breakfast_snacks_time || '',
      breakfast_snacks_count: iv.breakfast_snacks_count !== undefined && iv.breakfast_snacks_count !== null ? iv.breakfast_snacks_count : '',
      breakfast_snacks_details: iv.breakfast_snacks_details || '',
      // Tea / Coffee
      tea_coffee_required: iv.tea_coffee_required ? 1 : 0,
      tea_coffee_time: iv.tea_coffee_time || '',
      tea_coffee_frequency: iv.tea_coffee_frequency || 1,
      tea_coffee_count: iv.tea_coffee_count !== undefined && iv.tea_coffee_count !== null ? iv.tea_coffee_count : '',
      tea_coffee_schedule: iv.tea_coffee_schedule || '',
      // Lunch / Dinner
      lunch_dinner_required: iv.lunch_dinner_required ? 1 : 0,
      meal_type: iv.meal_type || 'LUNCH',
      meal_source: iv.meal_source || 'INHOUSE',
      meal_time: iv.meal_time || '',
      meal_count: iv.meal_count !== undefined && iv.meal_count !== null ? iv.meal_count : '',
      meal_package_option: iv.meal_package_option || '',
      // Media
      photography_videography: iv.photography_videography || 'NOT_REQUIRED',
      special_instructions: iv.special_instructions || req.remarks || ''
    };

    if (asCopy) {
      this.formData.request_date = State.todayKey();
      this._keepForm = true;
    }
    State.setView('industrialVisit');
  },

  cancelEdit() {
    this.resetForm();
    State.setView('requests');
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    const isEdit = Boolean(this.editRequestId);
    const f = this.formData;

    const plantLocations = [
      'Main Manufacturing Plant (AIT-1)',
      'Systems Integration Bay (AIT-3)',
      'Heavy Fabrication Workshop',
      'Electronics & Clean Room Bay',
      'Corporate Design & Engineering Center',
      'Central Logistics & Testing Yard'
    ];

    const mementoOptions = [
      'Executive Corporate Memento',
      'Customized Brass Scale Model',
      'Silver Plated Commemorative Plaque',
      'L&T Corporate Pen & Desk Set',
      'Custom Plaque with Engraving'
    ];

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">
            ${isEdit ? `Modify Industrial Visit: <span style="color: var(--primary); font-family: 'IBM Plex Mono', monospace;">${esc(this.editRequestNumber)}</span>` : 'Industrial Visit Arrangement'}
          </h1>
          <p class="page-subtitle">VIP delegation itinerary, gate passes, mementos, dining, refreshments & photography coordination</p>
        </div>
        <div class="page-actions">
          ${isEdit ? `
            <button class="btn btn-secondary" data-onclick="IndustrialVisitComponent.cancelEdit()">
              Discard Edits
            </button>
          ` : `
            <button class="btn btn-secondary req-reset-btn" data-onclick="IndustrialVisitComponent.restartForm(this)">
              <svg class="req-reset-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><polyline points="3 3 3 9 9 9"/></svg>
              <span>Reset Form</span>
            </button>
          `}
          <button class="btn btn-outline act-save-btn" data-fx-click data-onclick="IndustrialVisitComponent.save(true)">
            <svg class="act-save-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><g class="act-save-body"><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></g></svg>
            <span>Save as Draft</span>
          </button>
          <button class="btn btn-primary act-send-btn" data-fx-click data-onclick="IndustrialVisitComponent.save(false)">
            <svg class="act-send-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            ${isEdit ? 'Update Industrial Visit' : 'Submit Visit Request'}
          </button>
        </div>
      </div>

      <div class="form-layout" style="display: grid; grid-template-columns: 2fr 1fr; gap: 24px;">
        <div class="form-main-column">
          <!-- 1. Visit Schedule & Delegation Details -->
          <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 18px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 12px;">
                            <div>
                <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">1. Delegation Schedule & Allocation Details</h3>
                <span style="font-size: 0.8rem; color: var(--text-muted);">Delegation organization, dates, headcounts, debit code and plant tour routes</span>
              </div>
            </div>

            <div class="form-grid">
              <div class="form-group full-width">
                <label class="form-label">Visit Title / Delegation Name <span class="required">*</span></label>
                <input type="text" class="form-input" id="ivTitle" placeholder="e.g. MoD High-Level Delegation Industrial Inspection Visit" value="${esc(f.meeting_title || '')}" data-oninput="IndustrialVisitComponent.updateLiveSummary()">
              </div>

              <div class="form-group">
                <label class="form-label">Project Code / Debit Code <span class="required">*</span></label>
                <input type="text" class="form-input" id="ivProjectCode" placeholder="e.g. PRJ-MOD-VISIT-2026" value="${esc(f.project_code || '')}" data-oninput="IndustrialVisitComponent.updateLiveSummary()">
              </div>

              <div class="form-group">
                <label class="form-label">No. of People / Delegation Size <span class="required">*</span></label>
                <input type="number" min="1" class="form-input" id="ivPeopleCount" placeholder="e.g. 15" value="${f.people_count !== undefined && f.people_count !== null ? esc(f.people_count) : ''}" data-oninput="IndustrialVisitComponent.syncHeadcounts(); IndustrialVisitComponent.updateLiveSummary()">
              </div>

              <div class="form-group">
                <label class="form-label">Visit Date <span class="required">*</span></label>
                <input type="date" class="form-input" id="ivDateFrom" min="${esc(new Date().toISOString().split('T')[0])}" value="${esc(f.request_date || '')}" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
              </div>

              <div class="form-group">
                <label class="form-label">Start Time <span class="required">*</span></label>
                <input type="time" class="form-input" id="ivStartTime" value="${esc(f.start_time || '')}" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
              </div>

              <div class="form-group">
                <label class="form-label">End Time <span class="required">*</span></label>
                <input type="time" class="form-input" id="ivEndTime" value="${esc(f.end_time || '')}" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
              </div>

              <div class="form-group full-width">
                <label class="form-label">Visit Location / Plant Route <span class="required">*</span></label>
                <input type="text" class="form-input" id="ivLocation" list="ivLocationList" placeholder="e.g. Main Manufacturing Plant (AIT-1), Workshop Bay-4 & Clean Room" value="${esc(f.location || '')}" data-oninput="IndustrialVisitComponent.updateLiveSummary()">
                <datalist id="ivLocationList">
                  ${plantLocations.map(l => `<option value="${esc(l)}">`).join('')}
                </datalist>
                <span class="form-help">Enter plant bay, facility tour route or shop floor building</span>
              </div>
            </div>
          </div>

          <!-- 2. Mementos & Ceremonial Protocol -->
          <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 18px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 12px;">
                            <div>
                <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">2. Corporate Mementos & Protocol</h3>
                <span style="font-size: 0.8rem; color: var(--text-muted);">Executive mementos and presentation packaging for dignitaries</span>
              </div>
            </div>

            <div class="form-grid">
              <div class="form-group">
                <label class="form-label">Memento Given <span class="required">*</span></label>
                <select class="form-select" id="ivMementoGiven" data-onchange="IndustrialVisitComponent.toggleMemento(); IndustrialVisitComponent.updateLiveSummary()">
                  <option value="0" ${!f.memento_given ? 'selected' : ''}>No - Not Required</option>
                  <option value="1" ${f.memento_given ? 'selected' : ''}>Yes - Required</option>
                </select>
              </div>

              <div class="form-group" id="ivMementoTypeGroup" style="display: ${f.memento_given ? 'block' : 'none'};">
                <label class="form-label">Memento Type</label>
                <select class="form-select" id="ivMementoType" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
                  ${mementoOptions.map(opt => `<option value="${esc(opt)}" ${f.memento_type === opt ? 'selected' : ''}>${esc(opt)}</option>`).join('')}
                </select>
              </div>

              <div class="form-group" id="ivMementoCountGroup" style="display: ${f.memento_given ? 'block' : 'none'};">
                <label class="form-label">Memento Quantity (Pcs)</label>
                <input type="number" min="1" class="form-input" id="ivMementoCount" placeholder="e.g. 5" value="${f.memento_count !== undefined && f.memento_count !== null ? esc(f.memento_count) : ''}" data-oninput="IndustrialVisitComponent.updateLiveSummary()">
              </div>
            </div>
          </div>

          <!-- 3. Hospitality, Dining & Refreshments -->
          <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 18px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 12px;">
                            <div>
                <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">3. Hospitality, Refreshments & Dining</h3>
                <span style="font-size: 0.8rem; color: var(--text-muted);">Tea/coffee serving with frequency (up to 4 times), breakfast/snacks, and executive meals</span>
              </div>
            </div>

            <!-- 3A. Tea / Coffee Refreshments -->
            <div style="background: var(--bg-app); border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: 18px; margin-bottom: 20px;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
                <h4 style="font-size: 0.95rem; font-weight: 700; margin: 0; color: var(--primary);">Tea / Coffee Serving Schedule</h4>
                <div style="display: flex; align-items: center; gap: 8px;">
                  <label class="form-label" style="margin: 0; font-size: 0.85rem;">Required:</label>
                  <select class="form-select" id="ivTeaRequired" style="width: 110px; padding: 4px 8px;" data-onchange="IndustrialVisitComponent.toggleTea(); IndustrialVisitComponent.updateLiveSummary()">
                    <option value="0" ${!f.tea_coffee_required ? 'selected' : ''}>No</option>
                    <option value="1" ${f.tea_coffee_required ? 'selected' : ''}>Yes</option>
                  </select>
                </div>
              </div>

              <div id="ivTeaFields" style="display: ${f.tea_coffee_required ? 'block' : 'none'};">
                <div class="form-grid">
                  <div class="form-group">
                    <label class="form-label">Tea Serving Time (Initial / Primary)</label>
                    <input type="time" class="form-input" id="ivTeaTime" value="${esc(f.tea_coffee_time || '')}" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
                  </div>

                  <div class="form-group">
                    <label class="form-label">Serving Frequency (Max to 4 times) <span class="required">*</span></label>
                    <select class="form-select" id="ivTeaFrequency" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
                      <option value="1" ${f.tea_coffee_frequency == 1 ? 'selected' : ''}>1 Time (Single Serving)</option>
                      <option value="2" ${f.tea_coffee_frequency == 2 ? 'selected' : ''}>2 Times (Morning & Afternoon)</option>
                      <option value="3" ${f.tea_coffee_frequency == 3 ? 'selected' : ''}>3 Times (Arrival, Mid-Day, Evening)</option>
                      <option value="4" ${f.tea_coffee_frequency == 4 ? 'selected' : ''}>4 Times (Max Full-Day Coverage)</option>
                    </select>
                    <span class="form-help">Pantry team will execute replenishment rounds</span>
                  </div>

                  <div class="form-group">
                    <label class="form-label">Beverage Count per Round (Cups)</label>
                    <input type="number" min="1" class="form-input" id="ivTeaCount" placeholder="e.g. 15" value="${f.tea_coffee_count !== undefined && f.tea_coffee_count !== null ? esc(f.tea_coffee_count) : ''}" data-oninput="IndustrialVisitComponent.updateLiveSummary()">
                  </div>

                  <div class="form-group">
                    <label class="form-label">Timing Slots / Schedule Remarks</label>
                    <input type="text" class="form-input" id="ivTeaSchedule" placeholder="e.g. 10:30 AM, 01:30 PM, 04:30 PM" value="${esc(f.tea_coffee_schedule || '')}">
                  </div>
                </div>
              </div>
            </div>

            <!-- 3B. Breakfast / Snacks -->
            <div style="background: var(--bg-app); border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: 18px; margin-bottom: 20px;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
                <h4 style="font-size: 0.95rem; font-weight: 700; margin: 0; color: var(--primary);">Breakfast / Snacks Arrangement</h4>
                <div style="display: flex; align-items: center; gap: 8px;">
                  <label class="form-label" style="margin: 0; font-size: 0.85rem;">Required:</label>
                  <select class="form-select" id="ivBkRequired" style="width: 110px; padding: 4px 8px;" data-onchange="IndustrialVisitComponent.toggleBreakfast(); IndustrialVisitComponent.updateLiveSummary()">
                    <option value="0" ${!f.breakfast_snacks_required ? 'selected' : ''}>No</option>
                    <option value="1" ${f.breakfast_snacks_required ? 'selected' : ''}>Yes</option>
                  </select>
                </div>
              </div>

              <div id="ivBkFields" style="display: ${f.breakfast_snacks_required ? 'block' : 'none'};">
                <div class="form-grid">
                  <div class="form-group">
                    <label class="form-label">Serving Time</label>
                    <input type="time" class="form-input" id="ivBkTime" value="${esc(f.breakfast_snacks_time || '')}" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
                  </div>

                  <div class="form-group">
                    <label class="form-label">Headcount (Pax)</label>
                    <input type="number" min="1" class="form-input" id="ivBkCount" placeholder="e.g. 15" value="${f.breakfast_snacks_count !== undefined && f.breakfast_snacks_count !== null ? esc(f.breakfast_snacks_count) : ''}" data-oninput="IndustrialVisitComponent.updateLiveSummary()">
                  </div>

                  <div class="form-group full-width">
                    <label class="form-label">Snacks Details / Menu Preference</label>
                    <input type="text" class="form-input" id="ivBkDetails" placeholder="e.g. High Tea Assorted Cookies, Veg Sandwiches, Samosa & Dry Fruits" value="${esc(f.breakfast_snacks_details || '')}" data-oninput="IndustrialVisitComponent.updateLiveSummary()">
                  </div>
                </div>
              </div>
            </div>

            <!-- 3C. Lunch / Dinner -->
            <div style="background: var(--bg-app); border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: 18px;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
                <h4 style="font-size: 0.95rem; font-weight: 700; margin: 0; color: var(--primary);">Lunch / Dinner Arrangement</h4>
                <div style="display: flex; align-items: center; gap: 8px;">
                  <label class="form-label" style="margin: 0; font-size: 0.85rem;">Required:</label>
                  <select class="form-select" id="ivMealRequired" style="width: 110px; padding: 4px 8px;" data-onchange="IndustrialVisitComponent.toggleMeal(); IndustrialVisitComponent.updateLiveSummary()">
                    <option value="0" ${!f.lunch_dinner_required ? 'selected' : ''}>No</option>
                    <option value="1" ${f.lunch_dinner_required ? 'selected' : ''}>Yes</option>
                  </select>
                </div>
              </div>

              <div id="ivMealFields" style="display: ${f.lunch_dinner_required ? 'block' : 'none'};">
                <div class="form-grid">
                  <div class="form-group">
                    <label class="form-label">Meal Type</label>
                    <select class="form-select" id="ivMealType" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
                      <option value="LUNCH" ${f.meal_type === 'LUNCH' ? 'selected' : ''}>Lunch</option>
                      <option value="DINNER" ${f.meal_type === 'DINNER' ? 'selected' : ''}>Dinner</option>
                      <option value="BOTH" ${f.meal_type === 'BOTH' ? 'selected' : ''}>Both (Lunch & Dinner)</option>
                    </select>
                  </div>

                  <div class="form-group">
                    <label class="form-label">Catering Source</label>
                    <select class="form-select" id="ivMealSource" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
                      <option value="INHOUSE" ${f.meal_source === 'INHOUSE' ? 'selected' : ''}>In-House Executive Cafeteria</option>
                      <option value="ODC" ${f.meal_source === 'ODC' ? 'selected' : ''}>ODC External Premium Catering</option>
                      <option value="EXECUTIVE_DINING" ${f.meal_source === 'EXECUTIVE_DINING' ? 'selected' : ''}>Director / VIP Dining Room</option>
                    </select>
                  </div>

                  <div class="form-group">
                    <label class="form-label">Serving Time</label>
                    <input type="time" class="form-input" id="ivMealTime" value="${esc(f.meal_time || '')}" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
                  </div>

                  <div class="form-group">
                    <label class="form-label">Headcount (Pax)</label>
                    <input type="number" min="1" class="form-input" id="ivMealCount" placeholder="e.g. 15" value="${f.meal_count !== undefined && f.meal_count !== null ? esc(f.meal_count) : ''}" data-oninput="IndustrialVisitComponent.updateLiveSummary()">
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 4. Media, Photography / Videography Support -->
          <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 18px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 12px;">
                            <div>
                <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin: 0;">4. Photography, Videography & Remarks</h3>
                <span style="font-size: 0.8rem; color: var(--text-muted);">Media coverage, VIP security clearance notes, and plant tour directives</span>
              </div>
            </div>

            <div class="form-grid">
              <div class="form-group full-width">
                <label class="form-label">Photography / Videography Given <span class="required">*</span></label>
                <select class="form-select" id="ivPhotoVideo" data-onchange="IndustrialVisitComponent.updateLiveSummary()">
                  <option value="NOT_REQUIRED" ${f.photography_videography === 'NOT_REQUIRED' || !f.photography_videography ? 'selected' : ''}>Not Required</option>
                  <option value="ADMIN_INHOUSE" ${f.photography_videography === 'ADMIN_INHOUSE' ? 'selected' : ''}>Admin In-House Team (Standard Still Photography)</option>
                  <option value="PROFESSIONAL" ${f.photography_videography === 'PROFESSIONAL' ? 'selected' : ''}>Professional Photographer (High-Res Event Coverage)</option>
                  <option value="VIDEO_PHOTO" ${f.photography_videography === 'VIDEO_PHOTO' ? 'selected' : ''}>Photography & Videography Combined (Full Video Documentation)</option>
                  <option value="DRONE_COVERAGE" ${f.photography_videography === 'DRONE_COVERAGE' ? 'selected' : ''}>Plant Drone Aerial & Videography Coverage</option>
                </select>
                <span class="form-help">Media team will accompany the delegation on authorized routes</span>
              </div>

              <div class="form-group full-width">
                <label class="form-label">Special Delegation Instructions / Plant Protocol Remarks</label>
                <textarea class="form-textarea" id="ivSpecialInstructions" rows="3" placeholder="e.g. VIP parking clearance required at Gate-2; Safety shoes and PPE gear needed for 15 delegates in workshop area.">${esc(f.special_instructions || '')}</textarea>
              </div>
            </div>
          </div>
        </div>

        <!-- Sidebar Summary Column -->
        <div class="form-sidebar-column">
          <div class="card-table-wrapper" style="padding: 20px; border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface); position: sticky; top: 88px;">
            <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin-bottom: 16px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 10px;">
              Visit Summary Checklist
            </h3>

            <div id="ivLiveSummary" style="font-size: 0.85rem; display: flex; flex-direction: column; gap: 12px;">
              <!-- Populated dynamically via updateLiveSummary() -->
            </div>

            <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 10px;">
              <button class="btn btn-primary act-send-btn" data-fx-click style="width: 100%;" data-onclick="IndustrialVisitComponent.save(false)">
                <svg class="act-send-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                ${isEdit ? 'Update Arrangement' : 'Submit Visit Request'}
              </button>
              <button class="btn btn-outline act-save-btn" data-fx-click style="width: 100%;" data-onclick="IndustrialVisitComponent.save(true)">
                <svg class="act-save-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><g class="act-save-body"><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></g></svg>
                Save Draft
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.updateLiveSummary();
  },

  syncHeadcounts() {
    const pCount = document.getElementById('ivPeopleCount')?.value;
    if (pCount && !isNaN(pCount)) {
      if (document.getElementById('ivMementoGiven')?.value == '1' && !document.getElementById('ivMementoCount')?.value) {
        document.getElementById('ivMementoCount').value = pCount;
      }
      if (document.getElementById('ivTeaRequired')?.value == '1' && !document.getElementById('ivTeaCount')?.value) {
        document.getElementById('ivTeaCount').value = pCount;
      }
      if (document.getElementById('ivBkRequired')?.value == '1' && !document.getElementById('ivBkCount')?.value) {
        document.getElementById('ivBkCount').value = pCount;
      }
      if (document.getElementById('ivMealRequired')?.value == '1' && !document.getElementById('ivMealCount')?.value) {
        document.getElementById('ivMealCount').value = pCount;
      }
    }
  },

  toggleMemento() {
    const req = document.getElementById('ivMementoGiven')?.value == '1';
    const typeGrp = document.getElementById('ivMementoTypeGroup');
    const cntGrp = document.getElementById('ivMementoCountGroup');
    if (typeGrp) typeGrp.style.display = req ? 'block' : 'none';
    if (cntGrp) cntGrp.style.display = req ? 'block' : 'none';
    if (req) this.syncHeadcounts();
  },

  toggleTea() {
    const req = document.getElementById('ivTeaRequired')?.value == '1';
    const flds = document.getElementById('ivTeaFields');
    if (flds) flds.style.display = req ? 'block' : 'none';
    if (req) this.syncHeadcounts();
  },

  toggleBreakfast() {
    const req = document.getElementById('ivBkRequired')?.value == '1';
    const flds = document.getElementById('ivBkFields');
    if (flds) flds.style.display = req ? 'block' : 'none';
    if (req) this.syncHeadcounts();
  },

  toggleMeal() {
    const req = document.getElementById('ivMealRequired')?.value == '1';
    const flds = document.getElementById('ivMealFields');
    if (flds) flds.style.display = req ? 'block' : 'none';
    if (req) this.syncHeadcounts();
  },

  updateLiveSummary() {
    const sumEl = document.getElementById('ivLiveSummary');
    if (!sumEl) return;

    const title = document.getElementById('ivTitle')?.value.trim();
    const pCode = document.getElementById('ivProjectCode')?.value.trim();
    const pCount = document.getElementById('ivPeopleCount')?.value.trim();
    const dDate = document.getElementById('ivDateFrom')?.value;
    const loc = document.getElementById('ivLocation')?.value.trim();

    const mementoReq = document.getElementById('ivMementoGiven')?.value == '1';
    const mementoType = document.getElementById('ivMementoType')?.value;
    const mementoCount = document.getElementById('ivMementoCount')?.value;

    const teaReq = document.getElementById('ivTeaRequired')?.value == '1';
    const teaFreq = document.getElementById('ivTeaFrequency')?.value || 1;
    const teaCount = document.getElementById('ivTeaCount')?.value;
    const teaTime = document.getElementById('ivTeaTime')?.value;

    const bkReq = document.getElementById('ivBkRequired')?.value == '1';
    const bkCount = document.getElementById('ivBkCount')?.value;
    const bkTime = document.getElementById('ivBkTime')?.value;

    const mealReq = document.getElementById('ivMealRequired')?.value == '1';
    const mealType = document.getElementById('ivMealType')?.value;
    const mealSource = document.getElementById('ivMealSource')?.value;
    const mealCount = document.getElementById('ivMealCount')?.value;

    const photoVideo = document.getElementById('ivPhotoVideo')?.value || 'NOT_REQUIRED';

    const dateDisplay = dDate ? State.formatDate(dDate) : 'Date Not Set';

    sumEl.innerHTML = `
      <div style="padding: 10px; background: var(--bg-app); border-radius: var(--radius-sm);">
        <div style="font-weight: 700; color: var(--text-main);">${esc(title || 'Untitled Industrial Visit')}</div>
        <div style="color: var(--text-muted); font-size: 0.8rem; margin-top: 2px;">
          ${esc(dateDisplay)} <br>
          ${pCount ? `${esc(pCount)} Delegates` : 'Headcount TBD'} | ${esc(pCode || 'No Debit Code')}
        </div>
        ${loc ? `<div style="color: var(--primary); font-size: 0.8rem; margin-top: 4px;">${esc(loc)}</div>` : ''}
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span>Mementos:</span>
          <strong>${mementoReq ? `${esc(mementoCount || 0)} pcs (${esc(mementoType)})` : '<span style="color: var(--text-muted);">None</span>'}</strong>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span>Tea / Coffee:</span>
          <strong>${teaReq ? `${esc(teaCount || 0)} Cups (${esc(teaFreq)}x frequency)` : '<span style="color: var(--text-muted);">None</span>'}</strong>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span>Breakfast/Snacks:</span>
          <strong>${bkReq ? `${esc(bkCount || 0)} Pax (${esc(bkTime || 'TBD')})` : '<span style="color: var(--text-muted);">None</span>'}</strong>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span>Lunch/Dinner:</span>
          <strong>${mealReq ? `${esc(mealCount || 0)} Pax (${esc(mealType)} - ${esc(mealSource)})` : '<span style="color: var(--text-muted);">None</span>'}</strong>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span>Media:</span>
          <span style="font-weight: 600; color: ${photoVideo !== 'NOT_REQUIRED' ? 'var(--primary)' : 'var(--text-muted)'};">
            ${photoVideo !== 'NOT_REQUIRED' ? esc(photoVideo.replace('_', ' ').toLowerCase()) : 'Not Required'}
          </span>
        </div>
      </div>
    `;
  },

  async save(isDraft = false) {
    const title = document.getElementById('ivTitle')?.value.trim();
    const pCode = document.getElementById('ivProjectCode')?.value.trim();
    const pCount = parseInt(document.getElementById('ivPeopleCount')?.value) || 0;
    const dDate = document.getElementById('ivDateFrom')?.value;
    const sTime = document.getElementById('ivStartTime')?.value || '10:00';
    const eTime = document.getElementById('ivEndTime')?.value || '16:00';
    const loc = document.getElementById('ivLocation')?.value.trim();

    if (!isDraft) {
      if (!title) {
        State.showToast('Please enter the Visit Title / Delegation Name.', 'error');
        document.getElementById('ivTitle')?.focus();
        return;
      }
      if (!pCode) {
        State.showToast('Project Code / Debit Code is required.', 'error');
        document.getElementById('ivProjectCode')?.focus();
        return;
      }
      if (!dDate) {
        State.showToast('Please specify the Visit Date.', 'error');
        document.getElementById('ivDateFrom')?.focus();
        return;
      }
      if (!loc) {
        State.showToast('Please enter the Visit Location / Plant Route.', 'error');
        document.getElementById('ivLocation')?.focus();
        return;
      }
      if (pCount <= 0) {
        State.showToast('Please specify a valid Delegation Size / Number of People.', 'error');
        document.getElementById('ivPeopleCount')?.focus();
        return;
      }
    }

    const mementoGiven = document.getElementById('ivMementoGiven')?.value == '1' ? 1 : 0;
    const mementoType = document.getElementById('ivMementoType')?.value || 'Executive Corporate Memento';
    const mementoCount = parseInt(document.getElementById('ivMementoCount')?.value) || (mementoGiven ? pCount : 0);

    const teaReq = document.getElementById('ivTeaRequired')?.value == '1' ? 1 : 0;
    const teaFreq = parseInt(document.getElementById('ivTeaFrequency')?.value) || 1;
    const teaCount = parseInt(document.getElementById('ivTeaCount')?.value) || (teaReq ? pCount : 0);
    const teaTime = document.getElementById('ivTeaTime')?.value || sTime;
    const teaSched = document.getElementById('ivTeaSchedule')?.value.trim() || '';

    const bkReq = document.getElementById('ivBkRequired')?.value == '1' ? 1 : 0;
    const bkCount = parseInt(document.getElementById('ivBkCount')?.value) || (bkReq ? pCount : 0);
    const bkTime = document.getElementById('ivBkTime')?.value || '09:30';
    const bkDetails = document.getElementById('ivBkDetails')?.value.trim() || '';

    const mealReq = document.getElementById('ivMealRequired')?.value == '1' ? 1 : 0;
    const mealType = document.getElementById('ivMealType')?.value || 'LUNCH';
    const mealSource = document.getElementById('ivMealSource')?.value || 'INHOUSE';
    const mealTime = document.getElementById('ivMealTime')?.value || '13:00';
    const mealCount = parseInt(document.getElementById('ivMealCount')?.value) || (mealReq ? pCount : 0);

    const photoVideo = document.getElementById('ivPhotoVideo')?.value || 'NOT_REQUIRED';
    const specInstructions = document.getElementById('ivSpecialInstructions')?.value.trim() || '';

    const payload = {
      request_type: 'INDUSTRIAL_VISIT',
      meeting_title: title || 'New Industrial Visit Request',
      project_code: pCode,
      request_date: dDate,
      start_time: sTime,
      end_time: eTime,
      location: loc,
      department_id: State.currentUser?.department_id || 1,
      priority: 'HIGH',
      is_draft: isDraft,
      industrial_visit_details: {
        visit_date_to: dDate,
        people_count: pCount,
        memento_given: mementoGiven,
        memento_type: mementoType,
        memento_count: mementoCount,
        breakfast_snacks_required: bkReq,
        breakfast_snacks_time: bkTime,
        breakfast_snacks_count: bkCount,
        breakfast_snacks_details: bkDetails,
        tea_coffee_required: teaReq,
        tea_coffee_time: teaTime,
        tea_coffee_frequency: teaFreq,
        tea_coffee_count: teaCount,
        tea_coffee_schedule: teaSched,
        lunch_dinner_required: mealReq,
        meal_type: mealType,
        meal_source: mealSource,
        meal_time: mealTime,
        meal_count: mealCount,
        photography_videography: photoVideo,
        special_instructions: specInstructions
      }
    };

    try {
      if (this.editRequestId) {
        const res = await API.updateRequest(this.editRequestId, payload);
        State.showToast(`Industrial Visit ${this.editRequestNumber || ''} updated successfully!`, 'success');
        this.editRequestId = null;
        this.editRequestNumber = null;
      } else {
        const res = await API.createRequest(payload);
        State.showToast(`Industrial Visit ${res.request_number || ''} submitted successfully!`, 'success');
      }

      this.resetForm();
      State.setView('requests');
      if (window.RequestsComponent) {
        RequestsComponent.fetchRequests();
      }
    } catch (err) {
      State.showToast(err.message || 'Error saving Industrial Visit request', 'error');
    }
  }
};

window.IndustrialVisitComponent = IndustrialVisitComponent;
