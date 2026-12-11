/**
 * ODC External Catering Menu Packages & Rates (From Official Rate Matrix)
 */
const ODC_PACKAGES = [
  {
    id: 'OPTION_1',
    name: 'Option 1 (Per Plate - ₹1650 + GST)',
    shortName: 'Option 1: Premium Non-Veg & Veg Banquet',
    price: 1650,
    priceLabel: '₹1650 + GST',
    typeBadge: 'Non-Veg & Veg Banquet',
    typeBadgeClass: 'badge-primary',
    foodType: 'MIXED',
    color: '#2563EB',
    items: [
      { category: 'Soup', item: 'Veg Manchow Soup' },
      { category: 'Salad', item: 'Russian Salad & Pasta Salad' },
      { category: 'Curd / Accompaniments', item: 'Papad, Pickle' },
      { category: 'Non-Veg Starter', item: 'Chicken Tikka, Fish Finger' },
      { category: 'Veg Starter', item: 'Hara Bhara Kebab, Corn Cheese Balls' },
      { category: 'Non-Veg Main', item: 'Butter Chicken' },
      { category: 'Veg Main', item: 'Mix Veg Jalfrezi, Paneer Butter Masala' },
      { category: 'Rice & Dal', item: 'Jeera Rice & Dal Tadka' },
      { category: 'Bread', item: 'Chapati & Tawa Paratha' },
      { category: 'Dessert', item: 'Brownie + Vanilla Ice Cream' }
    ]
  },
  {
    id: 'OPTION_2',
    name: 'Option 2 (Per Plate - ₹1250 + GST)',
    shortName: 'Option 2: Executive Non-Veg & Veg Spread',
    price: 1250,
    priceLabel: '₹1250 + GST',
    typeBadge: 'Non-Veg & Veg Spread',
    typeBadgeClass: 'badge-primary',
    foodType: 'MIXED',
    color: '#174C86',
    items: [
      { category: 'Soup', item: 'Lemon Coriander Soup' },
      { category: 'Salad', item: 'Green Salad, Aloo Papdi' },
      { category: 'Curd / Accompaniments', item: 'Curd Rice + Papad, Pickle' },
      { category: 'Non-Veg Starter', item: '—' },
      { category: 'Veg Starter', item: '—' },
      { category: 'Non-Veg Main', item: 'Chicken Tikka Masala' },
      { category: 'Veg Main', item: 'Veg Kolhapuri, Paneer Tikka Masala' },
      { category: 'Rice & Dal', item: 'Veg Pulao & Dal Tadka' },
      { category: 'Bread', item: 'Chapati & Tawa Paratha' },
      { category: 'Dessert', item: 'Moong Dal Halwa' }
    ]
  },
  {
    id: 'OPTION_3',
    name: 'Option 3 (Per Plate - ₹1050 + GST)',
    shortName: 'Option 3: Classic Vegetarian Feast',
    price: 1050,
    priceLabel: '₹1050 + GST',
    typeBadge: 'Pure Vegetarian',
    typeBadgeClass: 'badge-success',
    foodType: 'VEG',
    color: '#16A34A',
    items: [
      { category: 'Soup', item: 'Sweet Corn Soup' },
      { category: 'Salad', item: 'Tandoori Salad' },
      { category: 'Curd / Accompaniments', item: 'Curd + Papad, Pickle' },
      { category: 'Non-Veg Starter', item: '—' },
      { category: 'Veg Starter', item: '—' },
      { category: 'Non-Veg Main', item: '—' },
      { category: 'Veg Main', item: 'Veg Jalfrezi, Palak Paneer' },
      { category: 'Rice & Dal', item: 'Jeera Rice & Dal Tadka' },
      { category: 'Bread', item: 'Chapati & Tawa Paratha' },
      { category: 'Dessert', item: 'Gulab Jamun' }
    ]
  }
];

const ODC_TRANSPORTATION_COST = 3000;

const ConferenceComponent = {
  containerId: 'conferenceView',
  currentStep: 1,
  totalSteps: 5,
  formData: {
    meeting_title: '',
    department_id: '',
    project_code: '',
    request_date: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10),
    start_time: '',
    end_time: '',
    conference_room_id: null,
    conference_room_name: '',
    internal_attendees: '',
    customer_attendees: '',
    visitor_attendees: '',
    other_attendees: '',
    foreign_national_attendees: '',
    total_attendees: '',
    name_tallies: '',
    services: [],
    pantry_services: {},
    beverage_serve_time: '',
    extra_servings: [],
    other_service_description: '',
    food_arrangements: [],
    additional_requirements: {
      photographer_type: 'NOT_REQUIRED',
      helmet_count: '',
      buggy_required: false,
      buggy_count: '',
      shop_round: 'None',
      memento_option: 'None',
      tree_certificate_required: false,
      tree_certificate_name: '',
      visitor_book_required: false,
      visitor_book_name: '',
      it_sound_system_required: false,
      bouquet_required: false,
      bouquet_count: '',
      bouquet_type: 'Standard Welcome Bouquet'
    }
  },
  allRoomsAvailability: [],
  selectionPhase: 0, // 0: none, 1: start clicked, 2: range selected
  firstSlot: null,
  secondSlot: null,
  editRequestId: null,
  editRequestNumber: null,
  // The room-size advice is shown ONCE for a given room and head-count. What the person decided (keep it, or switch) is
  // remembered for that pair, so the pop-up does not come back while they go back and forth between steps, re-select the same
  // room or touch an unrelated field. It is only shown again when the room or the number of attendees really changes.
  _occupancyAckKey: null,

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'conference') {
        // _keepForm: the form was just filled from an earlier request ("Book again"), so do not wipe it
        if (!this.editRequestId && !this._keepForm) {
          this.resetForm();
        }
        this._keepForm = false;
        this.applyPrefill();
        this.render();
      } else if (this.editRequestId) {
        // left the form without saving: that edit is over. Coming back starts a fresh form; keeping the old one would show
        // the previous request's numbers and a later Submit would quietly overwrite that request.
        this.resetForm();
      }
    });
  },

  // Start a fresh booking with a room and/or date already chosen (used by the availability browser).
  startBooking(opts) {
    this.resetForm();
    this._prefill = opts || null;
    State.setView('conference');
  },

  applyPrefill() {
    const p = this._prefill;
    this._prefill = null;
    if (!p || this.editRequestId) return;
    if (p.date) this.formData.request_date = p.date;
    if (p.roomId) {
      this.formData.conference_room_id = p.roomId;
      this.formData.conference_room_name = p.roomName || '';
    }
  },

  getOdcPackages() {
    if (State.odcPackages && State.odcPackages.length > 0) {
      return State.odcPackages.map(p => ({
        id: p.package_key,
        name: `${p.name} (Per Plate - ₹${p.rate_per_plate} + GST)`,
        shortName: p.short_name || p.name,
        price: parseFloat(p.rate_per_plate),
        priceLabel: `₹${p.rate_per_plate} + GST`,
        typeBadge: p.tag_badge || (p.food_type === 'VEG' ? 'Pure Vegetarian' : 'Non-Veg & Veg Banquet'),
        typeBadgeClass: p.food_type === 'VEG' ? 'badge-success' : 'badge-primary',
        foodType: p.food_type,
        color: p.food_type === 'VEG' ? '#16A34A' : (p.package_key === 'OPTION_2' ? '#174C86' : '#2563EB'),
        items: [
          { category: 'Soup', item: p.soup || '—' },
          { category: 'Salad', item: p.salad || '—' },
          { category: 'Curd / Accompaniments', item: p.curd_accompaniments || '—' },
          { category: 'Non-Veg Starter', item: p.non_veg_starter || '—' },
          { category: 'Veg Starter', item: p.veg_starter || '—' },
          { category: 'Non-Veg Main', item: p.non_veg_main || '—' },
          { category: 'Veg Main', item: p.veg_main || '—' },
          { category: 'Rice & Dal', item: p.rice_dal || '—' },
          { category: 'Bread', item: p.bread || '—' },
          { category: 'Dessert', item: p.dessert || '—' }
        ]
      }));
    }
    return ODC_PACKAGES;
  },

  isAlmondCashewItem(itemKey, displayName) {
    const text = (String(itemKey || '') + ' ' + String(displayName || '')).toUpperCase();
    return text.includes('ALMOND') || text.includes('CASHEW') || text.includes('DRY_FRUIT') || text.includes('DRY FRUIT');
  },

  // asCopy: fill the form from an earlier request but start a NEW booking ("Book again").
  loadForEdit(req, asCopy = false) {
    this.editRequestId = asCopy ? null : req.id;
    this.editRequestNumber = asCopy ? null : req.request_number;
    const cb = req.conference_booking || {};
    const add = req.additional_requirements || {};
    const srvs = req.conference_services || [];
    const foods = req.food_arrangements || [];

    const room = State.conferenceRooms?.find(r => r.id === (cb.conference_room_id || req.conference_room_id)) 
      || { id: cb.conference_room_id || 1, room_name: req.location || 'Ganga' };

    this.formData = {
      meeting_title: req.meeting_title || '',
      department_id: req.department_id || 1,
      project_code: req.project_code || '',
      request_date: req.request_date,
      start_time: req.start_time || '10:00',
      end_time: req.end_time || '11:30',
      conference_room_id: room.id,
      conference_room_name: room.room_name,
      internal_attendees: cb.internal_attendees || req.internal_attendees || 0,
      customer_attendees: cb.customer_attendees || req.customer_attendees || 0,
      visitor_attendees: cb.visitor_attendees || req.visitor_attendees || 0,
      other_attendees: cb.other_attendees || req.other_attendees || 0,
      foreign_national_attendees: cb.foreign_national_attendees || req.foreign_national_attendees || 0,
      total_attendees: cb.total_attendees || req.total_attendees || 1,
      name_tallies: cb.name_tallies || req.name_tallies || '',
      pantry_services: {},
      beverage_serve_time: '',
      extra_servings: [],
      other_service_description: '',
      food_arrangements: foods.map(f => ({
        meal_type: f.meal_type || 'LUNCH',
        breakfast_location: f.breakfast_location || (f.meal_type === 'BREAKFAST' ? (f.cuisine || 'Working Breakfast') : 'Working Breakfast'),
        source: f.source || 'INHOUSE',
        count: f.count || cb.total_attendees || 10,
        food_type: f.food_type || 'VEG',
        cuisine: f.cuisine || 'North Indian Executive Thali',
        time_to_serve: f.time_to_serve || (f.meal_type === 'BREAKFAST' ? '08:30' : '13:00')
      })),
      additional_requirements: {
        photographer_type: add.photographer_type || 'NOT_REQUIRED',
        helmet_count: add.helmet_count || 0,
        buggy_required: Boolean(add.buggy_required),
        buggy_count: add.buggy_count || 0,
        shop_round: add.shop_round || 'None',
        memento_option: add.memento_option || 'None',
        tree_certificate_required: Boolean(add.tree_certificate_required),
        tree_certificate_name: add.tree_certificate_name || '',
        visitor_book_required: Boolean(add.visitor_book_required),
        visitor_book_name: add.visitor_book_name || '',
        it_sound_system_required: Boolean(add.it_sound_system_required),
        bouquet_required: Boolean(add.bouquet_required),
        bouquet_count: add.bouquet_count || '',
        bouquet_type: add.bouquet_type || 'Standard Welcome Bouquet'
      }
    };

    srvs.forEach(s => {
      if (s.service_type === 'OTHERS') {
        this.formData.other_service_description = s.other_description || '';
      } else {
        const serving = parseInt(s.serving_no) || 1;
        if (serving > 1) {
          // an additional beverage serving: it has its own time and quantities
          const extras = this.formData.extra_servings;
          while (extras.length < serving - 1) extras.push({ time: '', items: {} });
          extras[serving - 2].items[s.service_type] = s.quantity;
          if (s.serve_time) extras[serving - 2].time = s.serve_time;
        } else {
          this.formData.pantry_services[s.service_type] = s.quantity;
          if (s.serve_time && !this.formData.beverage_serve_time) this.formData.beverage_serve_time = s.serve_time;
        }
      }
    });
    this.activeServing = 0;

    this.currentStep = 1;

    // Show the booking's current range as the active selection so it can be adjusted
    const toIdx = (t) => Math.round((this.timeToMinutes(t) - 8 * 60) / 30);
    const lo = toIdx(this.formData.start_time);
    const hi = toIdx(this.formData.end_time) - 1;
    if (lo >= 0 && hi >= lo) {
      this.firstSlot = { roomId: room.id, roomName: room.room_name, startTime: this.formData.start_time, endTime: this.formData.start_time, index: lo };
      this.secondSlot = { roomId: room.id, roomName: room.room_name, startTime: this.formData.end_time, endTime: this.formData.end_time, index: hi };
      this.selectionPhase = 2;
    }
    if (asCopy) {
      // a new booking: today, and no time chosen, because the room must be checked again
      this.formData.request_date = this.todayStr();
      this.formData.start_time = '';
      this.formData.end_time = '';
      this.firstSlot = null;
      this.secondSlot = null;
      this.selectionPhase = 0;
      this._occupancyAckKey = null;
      this._keepForm = true;
    }
    State.setView('conference');
  },

  resetForm() {
    this.editRequestId = null;
    this.editRequestNumber = null;
    this.currentStep = 1;
    this.activeServing = 0;
    this._occupancyAckKey = null;
    if (window.RoomFinderComponent) RoomFinderComponent.reset();

    this.formData = {
      meeting_title: '',
      department_id: State.currentUser?.department_id || 1,
      project_code: '',
      request_date: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10),
      start_time: '',
      end_time: '',
      conference_room_id: null,
      conference_room_name: '',
      internal_attendees: '',
      customer_attendees: '',
      visitor_attendees: '',
      other_attendees: '',
      foreign_national_attendees: '',
      total_attendees: '',
      name_tallies: '',
      services: [],
      pantry_services: {},
      beverage_serve_time: '',
      extra_servings: [],
      other_service_description: '',
      food_arrangements: [],
      additional_requirements: {
        photographer_type: 'NOT_REQUIRED',
        helmet_count: '',
        buggy_required: false,
        buggy_count: '',
        shop_round: 'None',
        memento_option: 'None',
        tree_certificate_required: false,
        tree_certificate_name: '',
        visitor_book_required: false,
        visitor_book_name: '',
        it_sound_system_required: false,
        bouquet_required: false,
        bouquet_count: '',
        bouquet_type: 'Standard Welcome Bouquet'
      }
    };

    this.selectionPhase = 0;
    this.firstSlot = null;
    this.secondSlot = null;
  },

  async render() {
    const prevStep = this._shownStep;
    const container = document.getElementById(this.containerId);
    if (!container) return;

    if (!this.pantryCatalog || this.pantryCatalog.length === 0) {
      await this.fetchPantryCatalog();
    }

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Conference Room Booking</h1>
          <p class="page-subtitle">Reserve executive meeting rooms with schedule timetable selection, attendee roster & hospitality</p>
        </div>
      </div>

      <div class="wizard-container">
        <!-- Stepper Header (5 Steps) -->
        <div class="wizard-stepper">
          <div class="step-item ${this.currentStep === 1 ? 'active' : esc((this.currentStep > 1 ? 'completed' : ''))}" data-onclick="ConferenceComponent.goToStep(1)">
            <div class="step-number">1</div>
            <span>Meeting, Room & Attendees</span>
          </div>
          <div class="step-item ${this.currentStep === 2 ? 'active' : esc((this.currentStep > 2 ? 'completed' : ''))}" data-onclick="ConferenceComponent.goToStep(2)">
            <div class="step-number">2</div>
            <span>Services</span>
          </div>
          <div class="step-item ${this.currentStep === 3 ? 'active' : esc((this.currentStep > 3 ? 'completed' : ''))}" data-onclick="ConferenceComponent.goToStep(3)">
            <div class="step-number">3</div>
            <span>Food Arrangement</span>
          </div>
          <div class="step-item ${this.currentStep === 4 ? 'active' : esc((this.currentStep > 4 ? 'completed' : ''))}" data-onclick="ConferenceComponent.goToStep(4)">
            <div class="step-number">4</div>
            <span>Additional Options</span>
          </div>
          <div class="step-item ${this.currentStep === 5 ? 'active' : ''}" data-onclick="ConferenceComponent.goToStep(5)">
            <div class="step-number">5</div>
            <span>Review & Submit</span>
          </div>
        </div>

        <!-- Wizard Panels Body -->
        <div class="wizard-body">
          <div id="confConflictAlert" style="display: none; margin-bottom: 20px;"></div>
          ${this.renderStepContent()}
        </div>

        <!-- Wizard Actions Footer -->
        <div class="wizard-footer">
          <button class="btn btn-secondary" id="confPrevBtn" ${this.currentStep === 1 ? 'disabled' : ''}>
            &larr; Previous Step
          </button>
          <div style="display: flex; gap: 12px;">
            <button class="btn btn-outline" id="confSaveDraftBtn">Save as Draft</button>
            ${this.currentStep < this.totalSteps ? `
              <button class="btn btn-primary" id="confNextBtn">
                Next Step &rarr;
              </button>
            ` : `
              <button class="btn btn-success btn-lg" id="confSubmitBtn">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
                Confirm & Submit Booking
              </button>
            `}
          </div>
        </div>
      </div>
    `;

    this.bindEvents();
    if (this.currentStep === 1) {
      this.updateMultiRoomAvailability();
    }

    // Slide the new step in from the direction of travel and let its blocks rise one by one
    if (prevStep && prevStep !== this.currentStep) {
      const forward = this.currentStep > prevStep;
      const body = container.querySelector('.wizard-body');
      if (body) {
        body.classList.add(forward ? 'step-enter-next' : 'step-enter-prev', 'step-stagger');
        Array.from(body.querySelectorAll(':scope > div:not(#confConflictAlert) > *')).slice(0, 10)
          .forEach((el, i) => el.style.setProperty('--i', i));
        setTimeout(() => body.classList.remove('step-enter-next', 'step-enter-prev', 'step-stagger'), 1000);
      }
      container.querySelector('.step-item.active')?.classList.add('step-just-active');
      container.querySelector('.wizard-container')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }
    this._shownStep = this.currentStep;
  },

  renderStepContent() {
    switch (this.currentStep) {
      case 1: return this.renderStep1();
      case 2: return this.renderStep2();
      case 3: return this.renderStep3();
      case 4: return this.renderStep4();
      case 5: return this.renderStep5();
      default: return this.renderStep1();
    }
  },

  /* =========================================================================
   * STEP 1: Merged Meeting, Schedule, Attendees & Room Selector
   * ========================================================================= */
  renderStep1() {
    const rooms = State.conferenceRooms || [];

    // Calculate duration in minutes/hours
    const hasTime = !!(this.formData.start_time && this.formData.end_time);
    const startMins = this.timeToMinutes(this.formData.start_time);
    const endMins = this.timeToMinutes(this.formData.end_time);
    const diffMins = Math.max(30, endMins - startMins);
    const hours = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    const durationLabel = hours > 0 ? (mins > 0 ? `${hours} hr ${mins} mins` : `${hours} hr${hours > 1 ? 's' : ''}`) : `${mins} mins`;
    const slotCount = Math.round(diffMins / 30);

    const selectedRoom = rooms.find(r => r.id == this.formData.conference_room_id) || { capacity: 20, room_name: 'Selected Room' };
    const isExceeded = (this.formData.total_attendees || 0) > selectedRoom.capacity;
    const finderHtml = window.RoomFinderComponent ? RoomFinderComponent.html() : '';

    return `
      <h3 style="font-size: 1.15rem; font-weight: 700; margin-bottom: 18px;">Step 1: Meeting, Schedule & Attendee Details</h3>

      <!-- Smart room finder: describe the meeting in words, get the free rooms -->
      ${finderHtml}

      <!-- Core Meeting & Attendee Grid -->
      <div class="form-grid" style="margin-bottom: 20px;">
        <div class="form-group" style="grid-column: span 2;">
          <label class="form-label">Meeting Title <span class="required">*</span></label>
          <input type="text" class="form-input" id="confTitle" placeholder="e.g. Q3 Architecture & Engineering Review" value="${esc(this.formData.meeting_title || '')}">
        </div>

        <div class="form-group">
          <label class="form-label">Project / Debit Code <span class="required">*</span></label>
          <input type="text" class="form-input" id="confProjectCode" placeholder="e.g. PRJ-NEO-2026" value="${esc(this.formData.project_code || '')}">
        </div>

        <div class="form-group">
          <label class="form-label">Booking Date <span class="required">*</span></label>
          <input type="date" class="form-input" id="confDate" min="${esc(new Date().toISOString().split('T')[0])}" value="${esc(this.formData.request_date)}">
        </div>

        <!-- Attendee Breakdown -->
        <div class="form-group">
          <label class="form-label">L&T Team Count</label>
          <input type="number" min="0" class="form-input" id="confInternalAtt" value="${esc(this.formData.internal_attendees)}">
        </div>

        <div class="form-group">
          <label class="form-label">Customer Guests</label>
          <input type="number" min="0" class="form-input" id="confCustomerAtt" value="${esc(this.formData.customer_attendees || 0)}">
          <span class="form-help">Enables Almond & Cashew serving</span>
        </div>

        <div class="form-group">
          <label class="form-label">Visitors / External Guests</label>
          <input type="number" min="0" class="form-input" id="confVisitorAtt" value="${esc(this.formData.visitor_attendees)}">
        </div>

        <div class="form-group">
          <label class="form-label">Other than Customers</label>
          <input type="number" min="0" class="form-input" id="confOtherAtt" value="${esc(this.formData.other_attendees || 0)}">
          <span class="form-help">Guests who are neither customers nor visitors</span>
        </div>

        <div class="form-group">
          <label class="form-label">Foreign Nationals</label>
          <input type="number" min="0" class="form-input" id="confForeignAtt" value="${esc(this.formData.foreign_national_attendees)}">
          <span class="form-help">Requires security pass</span>
        </div>

        <div class="form-group">
          <label class="form-label">Total Attendees (Auto-calculated)</label>
          <input type="number" class="form-input" id="confTotalAtt" value="${esc(this.formData.total_attendees)}" readonly style="background-color: var(--bg-subtle); font-weight: 700; color: var(--primary);">
        </div>

        <div class="form-group full-width">
          <label class="form-label">Name Tallies with Designation</label>
          <textarea class="form-textarea" id="confNameTallies" rows="3" placeholder="Example: Lt Gen Rajiv K Sahni&#10;AVSM, VSM, PhD, DGEME & Colonel Commandant&#10;&#10;Maj Gen Amit Sharma&#10;VSM, ADG (Procurement)">${esc(this.formData.name_tallies || '')}</textarea>
          <span class="form-help">Enter attendee names with designations (e.g. Name on line 1, Designation on line 2). Admins can export directly to formatted desk-card Excel (.xlsx).</span>
        </div>
      </div>

      <!-- Dynamic Occupancy & Capacity Advisory Banner -->
      <div id="confOccupancyBannerContainer">
        ${this.renderOccupancyBannerHtml(this.formData.total_attendees, this.formData.conference_room_id)}
      </div>

      <!-- 2-Click Selection Summary Card -->
      <div class="selection-status-card booking-bar${this.selectionPhase === 2 ? ' is-active' : ''}" id="confSelectionStatusCard">
        <div class="status-pill-info">
          <div style="display: flex; flex-direction: column;">
            <span style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px;">Your booking</span>
            <div style="font-weight: 700; font-size: 1.05rem; color: var(--text-main); display: flex; align-items: center; gap: 8px;">
              <span id="summaryRoomName">${esc(this.formData.conference_room_name || 'No room chosen')}</span>
              <span class="status-time-tag" id="summaryTimeTag">${hasTime ? `${esc(this.formData.start_time)} &ndash; ${esc(this.formData.end_time)}` : 'Pick a time'}</span>
            </div>
          </div>
        </div>

        <div style="display: flex; align-items: center; gap: 12px;">
          <span class="nav-badge badge-primary" id="summaryDurationBadge" style="font-size: 0.82rem; padding: 4px 10px;">
            ${hasTime ? `${esc(durationLabel)} (${esc(slotCount)} slot${slotCount > 1 ? 's' : ''})` : 'No time chosen'}
          </span>
          <button class="btn btn-outline btn-sm" data-onclick="ConferenceComponent.resetSelection()" title="Clear the chosen time">
            Clear
          </button>
          <button class="btn btn-primary btn-sm" data-onclick="document.getElementById('confNextBtn')?.click()">
            Continue &rarr;
          </button>
        </div>
      </div>

      <!-- Helper Notice -->
      <div id="confHelperNotice" style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: var(--radius-md); padding: 10px 14px; margin-top: 10px; font-size: 0.82rem; color: var(--text-secondary); display: flex; align-items: center; gap: 8px;">
                <span id="confHelperNoticeText">
          ${this.selectionPhase === 1 ? `
            <strong style="color: var(--primary);">Start time set to ${esc(this.formData.start_time)}. Now click the time you want to end at in ${esc(this.formData.conference_room_name)}.</strong>
          ` : `
            <strong>Pick a time:</strong> drag across free slots on the timetable below, or click the first slot, then the last slot you want (both are included).
          `}
        </span>
      </div>

      <!-- Interactive Conference Room Selection Cards -->
      <div style="margin-top: 18px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <label class="form-label" style="margin-bottom: 0;">Conference Room Overview</label>
          <span style="font-size: 0.76rem; color: var(--text-muted);">Capacity recommendations are optimized for your attendee count</span>
        </div>
        <div class="room-selection-grid">
          ${rooms.map(r => {
            const isSelected = r.id == this.formData.conference_room_id;
            const isFit = (this.formData.total_attendees || 0) <= r.capacity;
            return `
              <div class="room-card-selector ${isSelected ? 'selected' : ''}" data-onclick="ConferenceComponent.selectRoom(${jsArg(r.id)}, ${jsArg(r.room_name)})">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <div style="font-weight: 700; font-size: 0.96rem; display: flex; align-items: center; gap: 8px;">
                    <span style="width: 12px; height: 12px; border-radius: 50%; background-color: ${esc(r.color_code || '#2563EB')};"></span>
                    ${esc(r.room_name)}
                  </div>
                  <span class="nav-badge ${isFit ? 'badge-primary' : 'badge-danger'}" style="font-weight: 700;">${esc(r.capacity)} Seats</span>
                </div>
                <div style="font-size: 0.76rem; color: var(--text-muted); margin-top: 2px;">${esc(r.location)}</div>
                <div style="font-size: 0.72rem; color: var(--text-secondary); margin-top: 4px;">
                  ${Array.isArray(r.facilities) ? esc(r.facilities.slice(0, 3).join(' • ')) : 'AV Equipped'}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Live Multi-Room 30-Minute Availability Timetable -->
      <div class="multi-room-matrix-container">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
          <div>
            <span style="font-weight: 700; font-size: 0.92rem; color: var(--text-main);">
              Live 30-Minute Availability Timetable for <span id="matrixDateDisplay" style="color: var(--primary);">${esc(this.formData.request_date)}</span>
            </span>
            <div style="font-size: 0.76rem; color: var(--text-muted); margin-top: 2px;">
              Drag across free slots to pick a time range, or click a start slot, then the time you want to end at.
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 12px; font-size: 0.75rem;">
            <span style="display: flex; align-items: center; gap: 4px;">
              <span style="width: 12px; height: 12px; background-color: var(--bg-surface); border: 1px solid var(--border-strong); border-radius: 2px;"></span> Free
            </span>
            <span style="display: flex; align-items: center; gap: 4px;">
              <span style="width: 12px; height: 12px; background-color: var(--primary); border-radius: 2px;"></span> Your selection
            </span>
            <span style="display: flex; align-items: center; gap: 4px;">
              <span style="width: 12px; height: 12px; background-color: #C73E3E; border-radius: 2px;"></span> Booked
            </span>
            <span style="display: flex; align-items: center; gap: 4px;">
              <span style="width: 12px; height: 12px; background-color: var(--bg-subtle); border: 1px solid var(--border-subtle); border-radius: 2px;"></span> Time passed
            </span>
          </div>
        </div>

        <div class="matrix-tools">
          <label class="matrix-filter">Seats
            <select id="matrixSeatFilter" data-onchange="ConferenceComponent.setMatrixFilter()">
              <option value="0">Any</option>
              <option value="8">8+</option>
              <option value="12">12+</option>
              <option value="20">20+</option>
              <option value="30">30+</option>
            </select>
          </label>
          <label class="matrix-filter">Location
            <select id="matrixLocFilter" data-onchange="ConferenceComponent.setMatrixFilter()">
              <option value="">All floors &amp; wings</option>
              ${[...new Set(rooms.map(r => r.location).filter(Boolean))].map(l => `<option value="${esc(l)}">${esc(l)}</option>`).join('')}
            </select>
          </label>
          <button type="button" class="btn btn-outline btn-sm matrix-find" data-onclick="ConferenceComponent.findFreeRoom()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
            Find a free room now
          </button>
        </div>

        <div class="matrix-table-wrapper" id="matrixTableWrapper">
          <div style="padding: 24px; text-align: center; color: var(--text-muted);">Loading live timetable...</div>
        </div>
      </div>
    `;
  },

  timeToMinutes(timeStr) {
    if (!timeStr) return 0;
    const parts = timeStr.split(':').map(Number);
    return (parts[0] || 0) * 60 + (parts[1] || 0);
  },

  renderOccupancyBannerHtml(total, roomId) {
    if (!roomId) return '';             // no room chosen yet (or cleared): there is nothing to advise about
    const rec = this.getOccupancyRecommendation(total, roomId);
    if (!rec) {
      const rooms = State.conferenceRooms || [];
      const currentRoom = rooms.find(r => r.id == roomId) || { room_name: 'Selected Room', capacity: 20 };
      return `
        <div id="confOccupancyBanner" style="background-color: #F0FDF4; border: 1px solid #BBF7D0; border-radius: var(--radius-md); padding: 12px 16px; margin-bottom: 20px; display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 0.86rem; color: #166534;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
            <div><strong>Optimal Room Match:</strong> <strong>${esc(currentRoom.room_name)}</strong> (${esc(currentRoom.capacity)} seats) is well-suited for your <strong>${esc(total)}</strong> attendees.</div>
          </div>
          <span class="nav-badge badge-success" style="background: #DCFCE7; color: #15803D; font-weight: 700;">✓ Ideal Capacity</span>
        </div>
      `;
    }

    if (rec.type === 'OVER_OCCUPANCY' && !rec.recommendedRoom) {
      return `
        <div id="confOccupancyBanner" style="background-color: #FEF2F2; border: 1px solid #FECACA; border-radius: var(--radius-md); padding: 14px 18px; margin-bottom: 20px;">
          <div style="font-weight: 700; color: #991B1B; font-size: 0.92rem;">Room Over-Capacity Warning (${esc(rec.total)} attendees in ${esc(rec.currentRoom.room_name)} with ${esc(rec.currentRoom.capacity)} seats)</div>
          <div style="font-size: 0.82rem; color: #B91C1C; margin-top: 2px;">No larger room is free at ${esc(this.formData.start_time)} &ndash; ${esc(this.formData.end_time)}. Choose another time or reduce the attendee count.</div>
        </div>
      `;
    }

    if (rec.type === 'OVER_OCCUPANCY') {
      return `
        <div id="confOccupancyBanner" style="background-color: #FEF2F2; border: 1px solid #FECACA; border-radius: var(--radius-md); padding: 14px 18px; margin-bottom: 20px; display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap;">
          <div style="display: flex; align-items: center; gap: 10px;">
                        <div>
              <div style="font-weight: 700; color: #991B1B; font-size: 0.92rem;">Room Over-Capacity Warning (${esc(rec.total)} Attendees in ${esc(rec.currentRoom.room_name)} with ${esc(rec.currentRoom.capacity)} Seats)</div>
              <div style="font-size: 0.82rem; color: #B91C1C; margin-top: 2px;">This room cannot accommodate all attendees. <strong>${esc(rec.recommendedRoom.room_name)} (${esc(rec.recommendedRoom.capacity)} seats)</strong> is recommended.</div>
            </div>
          </div>
          <div style="display: flex; gap: 8px; align-items: center;">
            <button class="btn btn-outline btn-sm" style="border-color: #F87171; color: #991B1B;" data-onclick="ConferenceComponent.showOccupancySuggestionModal(ConferenceComponent.getOccupancyRecommendation(ConferenceComponent.formData.total_attendees, ConferenceComponent.formData.conference_room_id), false)">
              View Details
            </button>
            <button class="btn btn-primary btn-sm" data-onclick="ConferenceComponent.applyOccupancyRecommendation(${jsArg(rec.recommendedRoom.id)}, ${jsArg(rec.recommendedRoom.room_name)})">
              Switch to ${esc(rec.recommendedRoom.room_name)} (${esc(rec.recommendedRoom.capacity)} Seats)
            </button>
          </div>
        </div>
      `;
    }

    if (rec.type === 'UNDER_OCCUPANCY') {
      return `
        <div id="confOccupancyBanner" style="background-color: #EFF6FF; border: 1px solid #BFDBFE; border-radius: var(--radius-md); padding: 14px 18px; margin-bottom: 20px; display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap;">
          <div style="display: flex; align-items: center; gap: 10px;">
                        <div>
              <div style="font-weight: 700; color: #1E40AF; font-size: 0.92rem;">Room Utilization Suggestion (${esc(rec.total)} Attendees in ${esc(rec.currentRoom.room_name)} with ${esc(rec.currentRoom.capacity)} Seats)</div>
              <div style="font-size: 0.82rem; color: #1D4ED8; margin-top: 2px;">To optimize large hall availability across departments, <strong>${esc(rec.recommendedRoom.room_name)} (${esc(rec.recommendedRoom.capacity)} seats)</strong> is the optimal match.</div>
            </div>
          </div>
          <div style="display: flex; gap: 8px; align-items: center;">
            <button class="btn btn-outline btn-sm" style="border-color: #93C5FD; color: #1E40AF;" data-onclick="ConferenceComponent.showOccupancySuggestionModal(ConferenceComponent.getOccupancyRecommendation(ConferenceComponent.formData.total_attendees, ConferenceComponent.formData.conference_room_id), false)">
              View Suggestion
            </button>
            <button class="btn btn-primary btn-sm" data-onclick="ConferenceComponent.applyOccupancyRecommendation(${jsArg(rec.recommendedRoom.id)}, ${jsArg(rec.recommendedRoom.room_name)})">
              Switch to ${esc(rec.recommendedRoom.room_name)} (${esc(rec.recommendedRoom.capacity)} Seats)
            </button>
          </div>
        </div>
      `;
    }

    return '';
  },

  updateOccupancyBannerUI() {
    const container = document.getElementById('confOccupancyBannerContainer');
    if (container) {
      container.innerHTML = this.renderOccupancyBannerHtml(this.formData.total_attendees, this.formData.conference_room_id);
    }
  },

  updateStep1SummaryUI() {
    this.saveStepInputs();

    const roomEl = document.getElementById('summaryRoomName');
    const timeEl = document.getElementById('summaryTimeTag');
    const badgeEl = document.getElementById('summaryDurationBadge');
    const helperEl = document.getElementById('confHelperNoticeText');

    const hasTime = !!(this.formData.start_time && this.formData.end_time);
    const startMins = this.timeToMinutes(this.formData.start_time);
    const endMins = this.timeToMinutes(this.formData.end_time);
    const diffMins = Math.max(30, endMins - startMins);
    const hours = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    const durationLabel = hours > 0 ? (mins > 0 ? `${hours} hr ${mins} mins` : `${hours} hr${hours > 1 ? 's' : ''}`) : `${mins} mins`;
    const slotCount = Math.round(diffMins / 30);

    if (roomEl) roomEl.textContent = this.formData.conference_room_name || 'No room chosen';
    if (timeEl) timeEl.textContent = hasTime ? `${this.formData.start_time} – ${this.formData.end_time}` : 'Pick a time';
    if (badgeEl) badgeEl.textContent = hasTime ? `${durationLabel} (${slotCount} slot${slotCount > 1 ? 's' : ''})` : 'No time chosen';
    const bar = document.getElementById('confSelectionStatusCard');
    if (bar) {
      const wasActive = bar.classList.contains('is-active');
      bar.classList.toggle('is-active', this.selectionPhase === 2);
      if (this.selectionPhase === 2 && !wasActive) {
        bar.classList.remove('bar-pop'); void bar.offsetWidth; bar.classList.add('bar-pop');
      }
    }

    if (helperEl) {
      if (this.selectionPhase === 1) {
        helperEl.innerHTML = `<strong style="color: var(--primary);">Start time set to ${esc(this.formData.start_time)}. Now click the time you want to end at in ${esc(this.formData.conference_room_name)}.</strong>`;
      } else {
        helperEl.innerHTML = `<strong>Pick a time:</strong> drag across free slots on the timetable below, or click the first slot, then the last slot you want (both are included).`;
      }
    }

    // Update room card highlight without destroying cards
    document.querySelectorAll('.room-card-selector').forEach(card => {
      if (this.formData.conference_room_name && card.textContent.includes(this.formData.conference_room_name)) {
        card.classList.add('selected');
      } else {
        card.classList.remove('selected');
      }
    });

    this.renderMatrixSlots();
    this.updateOccupancyBannerUI();
  },

  /* "Clear": forget the whole choice, time AND room, so "Your booking", the Conference Room Overview and the timetable all
     go back to the way they look before anything is picked. (It used to clear only the timetable highlight.) */
  resetSelection() {
    this.saveStepInputs();
    this.selectionPhase = 0;
    this.firstSlot = null;
    this.secondSlot = null;
    this.formData.start_time = '';
    this.formData.end_time = '';
    this.formData.conference_room_id = null;
    this.formData.conference_room_name = '';
    this._occupancyAckKey = null;
    this.updateStep1SummaryUI();
  },

  /* =========================================================================
   * OCCUPANCY & CAPACITY ADVISORY POP-UP WINDOW
   * ========================================================================= */
  /* True when no booking overlaps the selected time in that room (unknown data counts as free). */
  isRoomFreeForSelection(roomId) {
    const start = this.timeToMinutes(this.formData.start_time);
    const end = this.timeToMinutes(this.formData.end_time);
    if (!this.formData.start_time || !this.formData.end_time || !(this.allRoomsAvailability || []).length) return true;
    const ra = this.allRoomsAvailability.find(x => x.room.id == roomId);
    if (!ra) return true;
    return ra.timeline.every((sl) => {
      const a = this.timeToMinutes(sl.start_time), b = this.timeToMinutes(sl.end_time);
      return !(a < end && b > start) || sl.is_available;
    });
  },

  getOccupancyRecommendation(total, roomId) {
    total = parseInt(total) || 1;
    const rooms = (State.conferenceRooms && State.conferenceRooms.length > 0)
      ? State.conferenceRooms 
      : [
          { id: 2, room_name: 'Godavari', capacity: 12 },
          { id: 3, room_name: 'Yamuna', capacity: 30 },
          { id: 1, room_name: 'Ganga', capacity: 35 }
        ];

    const currentRoom = rooms.find(r => r.id == roomId) || rooms[0];
    
    // Only rooms that are free for the chosen date and time may be suggested,
    // otherwise the user switches and is then told the slot is taken.
    const candidates = rooms.filter(r => r.id == currentRoom.id || this.isRoomFreeForSelection(r.id));
    const sorted = [...candidates].sort((a, b) => a.capacity - b.capacity);

    // Smallest free room that still fits everyone
    const recommended = sorted.find(r => r.capacity >= total) || null;

    // 1. Over-Occupancy Case: total attendees exceed current room's capacity
    if (total > currentRoom.capacity && !recommended) {
      // nothing else that fits is free at this time: warn, but there is nothing to switch to
      return { type: 'OVER_OCCUPANCY', currentRoom, recommendedRoom: null, diff: total - currentRoom.capacity, total };
    }
    if (!recommended) return null;
    if (total > currentRoom.capacity && recommended.id !== currentRoom.id) {
      return {
        type: 'OVER_OCCUPANCY',
        currentRoom,
        recommendedRoom: recommended,
        diff: total - currentRoom.capacity,
        total
      };
    }

    // 2. Under-Occupancy Case: current room is significantly larger than optimal room
    if (currentRoom.id !== recommended.id && currentRoom.capacity > recommended.capacity) {
      return {
        type: 'UNDER_OCCUPANCY',
        currentRoom,
        recommendedRoom: recommended,
        diff: currentRoom.capacity - total,
        total
      };
    }

    return null;
  },

  showOccupancySuggestionModal(info, onProceed = false) {
    if (!info) return;
    if (!info.recommendedRoom) {
      ModalsComponent.showModal('Conference Room Over-Occupancy Warning', `
        <div style="background-color: #FEF2F2; border: 1px solid #FECACA; border-radius: var(--radius-md); padding: 14px 16px; color: #991B1B; font-size: 0.9rem; line-height: 1.5;">
          <strong>${esc(info.total)} attendees</strong> exceed the <strong>${esc(info.currentRoom.capacity)} seats</strong> in <strong>${esc(info.currentRoom.room_name)}</strong>, and no larger room is free at ${esc(this.formData.start_time)} &ndash; ${esc(this.formData.end_time)}. Choose another time, or reduce the attendee count.
        </div>`, `
        <button class="btn btn-primary" data-onclick="ConferenceComponent.dismissOccupancyModal(${onProceed ? 'true' : 'false'})">${onProceed ? 'Continue anyway' : 'OK'}</button>`);
      return;
    }
    const isOver = info.type === 'OVER_OCCUPANCY';
    const title = isOver ? 'Conference Room Over-Occupancy Warning' : 'Optimal Room Allocation Suggestion';
    
    const bodyHtml = `
      <div style="display: flex; flex-direction: column; gap: 16px;">
        <div style="background-color: ${isOver ? '#FEF2F2' : '#EFF6FF'}; border: 1px solid ${isOver ? '#FECACA' : '#BFDBFE'}; border-radius: var(--radius-md); padding: 14px 16px; color: ${isOver ? '#991B1B' : '#1E40AF'}; font-size: 0.9rem; line-height: 1.5;">
          ${isOver ? `
            <strong>Room Over-Capacity Alert:</strong> You have specified <strong>${esc(info.total)} attendees</strong>, but the selected room <strong>${esc(info.currentRoom.room_name)}</strong> only accommodates up to <strong>${esc(info.currentRoom.capacity)} seats</strong> (${esc(info.diff)} attendees over capacity).
          ` : `
            <strong>Under-Occupancy Advisory:</strong> You have specified <strong>${esc(info.total)} attendees</strong> for <strong>${esc(info.currentRoom.room_name)}</strong> (Capacity: <strong>${esc(info.currentRoom.capacity)} seats</strong>). To ensure optimal hall utilization across all departments, <strong>${esc(info.recommendedRoom.room_name)} (${esc(info.recommendedRoom.capacity)} seats)</strong> is suggested.
          `}
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px;">
          <!-- Current Selected Room -->
          <div style="border: 1px solid var(--border-color); border-radius: var(--radius-md); padding: 14px; background: var(--bg-subtle);">
            <div style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px;">Current Selected Room</div>
            <div style="font-size: 1.1rem; font-weight: 700; color: var(--text-main); margin-top: 4px;">${esc(info.currentRoom.room_name)}</div>
            <div style="font-size: 0.84rem; color: var(--text-secondary); margin-top: 2px;">Capacity: <strong>${esc(info.currentRoom.capacity)} seats</strong></div>
            <div style="margin-top: 10px;">
              <span class="nav-badge ${isOver ? 'badge-danger' : 'badge-neutral'}" style="font-size: 0.78rem; font-weight: 600;">
                ${isOver ? `Exceeded by ${esc(info.diff)} seats` : `Low Occupancy (${esc(info.total)}/${esc(info.currentRoom.capacity)} seats)`}
              </span>
            </div>
          </div>

          <!-- Recommended Room -->
          <div style="border: 2px solid var(--primary); border-radius: var(--radius-md); padding: 14px; background: #F0FDF4;">
            <div style="font-size: 0.75rem; color: #166534; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">Recommended Optimal Match</div>
            <div style="font-size: 1.1rem; font-weight: 700; color: #15803D; margin-top: 4px;">${esc(info.recommendedRoom.room_name)}</div>
            <div style="font-size: 0.84rem; color: #166534; margin-top: 2px;">Capacity: <strong>${esc(info.recommendedRoom.capacity)} seats</strong></div>
            <div style="margin-top: 10px;">
              <span class="nav-badge badge-success" style="font-size: 0.78rem; font-weight: 700; background-color: #DCFCE7; color: #15803D;">
                ✓ Perfect Fit (${esc(info.total)} attendees)
              </span>
            </div>
          </div>
        </div>

        <div style="font-size: 0.82rem; color: var(--text-muted); text-align: center;">
          Clicking <strong>"Switch to ${esc(info.recommendedRoom.room_name)}"</strong> will instantly update your booking room and schedule slots.
        </div>
      </div>
    `;

    const footerHtml = `
      <button class="btn btn-secondary" data-onclick="ConferenceComponent.dismissOccupancyModal(${onProceed ? 'true' : 'false'})">
        Keep ${esc(info.currentRoom.room_name)} (${esc(info.currentRoom.capacity)} Seats)
      </button>
      <button class="btn btn-primary" data-onclick="ConferenceComponent.applyOccupancyRecommendation(${jsArg(info.recommendedRoom.id)}, ${jsArg(info.recommendedRoom.room_name)}, ${onProceed ? 'true' : 'false'})">
        Switch to ${esc(info.recommendedRoom.room_name)} (${esc(info.recommendedRoom.capacity)} Seats)
      </button>
    `;

    ModalsComponent.showModal(title, bodyHtml, footerHtml);
  },

  applyOccupancyRecommendation(roomId, roomName, proceedNext = false) {
    ModalsComponent.closeModal();
    this.selectRoom(roomId, roomName, true);
    this.acknowledgeOccupancy();
    State.showToast(`Switched booking to ${roomName}.`, 'success');
    if (proceedNext) {
      this.currentStep++;
      this.render();
    }
  },

  dismissOccupancyModal(proceedNext = false) {
    ModalsComponent.closeModal();
    this.acknowledgeOccupancy();
    if (proceedNext) {
      this.currentStep++;
      this.render();
    }
  },

  occupancyKey() {
    return `${this.formData.conference_room_id || ''}|${parseInt(this.formData.total_attendees) || 0}`;
  },
  isOccupancyAcknowledged() { return this._occupancyAckKey === this.occupancyKey(); },
  acknowledgeOccupancy() { this._occupancyAckKey = this.occupancyKey(); },

  checkOccupancy(force = false) {
    const total = this.formData.total_attendees || 0;
    const roomId = this.formData.conference_room_id;
    const rec = this.getOccupancyRecommendation(total, roomId);
    if (rec) {
      this.showOccupancySuggestionModal(rec, false);
    } else if (force) {
      State.showToast(`Selected room matches your attendee count perfectly!`, 'success');
    }
  },

  /* Drop the chosen time (keeps the room) and say why. */
  clearTimeSelection(message) {
    this.selectionPhase = 0;
    this.firstSlot = null;
    this.secondSlot = null;
    this.formData.start_time = '';
    this.formData.end_time = '';
    if (message) State.showToast(message, 'error');
  },

  selectRoom(roomId, roomName, skipModal = false) {
    this.saveStepInputs();
    const timeWasSet = !!(this.formData.start_time && this.formData.end_time);
    this.formData.conference_room_id = roomId;
    this.formData.conference_room_name = roomName;
    // the time picked for another room may already be taken in this one
    if (timeWasSet && !this.isRoomFreeForSelection(roomId)) {
      this.clearTimeSelection(`${roomName} is booked at that time. Pick another slot.`);
    }
    this.updateStep1SummaryUI();
    this.updateOccupancyBannerUI();
  },

  // 2-Click Slot Selection Engine
  handleSlotClick(roomId, roomName, slotStartTime, slotEndTime, slotIndex) {
    this.saveStepInputs();

    // 1. If currently no selection OR previous range was completed OR user clicked in a different room
    if (this.selectionPhase === 0 || this.selectionPhase === 2 || this.formData.conference_room_id !== roomId) {
      this.formData.conference_room_id = roomId;
      this.formData.conference_room_name = roomName;
      this.formData.start_time = slotStartTime;
      this.formData.end_time = slotEndTime; // default 30 mins
      this.firstSlot = { roomId, roomName, startTime: slotStartTime, endTime: slotEndTime, index: slotIndex };
      this.secondSlot = null;
      this.selectionPhase = 1;

      this.updateStep1SummaryUI();
      return;
    }

    // 2. Second Click in the SAME room
    if (this.selectionPhase === 1 && this.formData.conference_room_id === roomId) {
      const idx1 = this.firstSlot.index;
      const idx2 = slotIndex;

      const roomData = this.allRoomsAvailability.find(ra => ra.room.id === roomId);
      const timeline = roomData?.timeline || [];

      // Both clicked cells are part of the booking (the blue strip runs from the first
      // clicked cell to the second, inclusive), in either click order.
      const minIdx = Math.min(idx1, idx2);
      const maxIdx = Math.max(idx1, idx2);

      // Verify that NO slot in between is booked
      let hasBookedSlotInRange = false;
      for (let i = minIdx; i <= maxIdx; i++) {
        if (timeline[i] && !timeline[i].is_available) {
          hasBookedSlotInRange = true;
          break;
        }
      }

      if (hasBookedSlotInRange) {
        State.showToast('That range includes a booked slot.', 'error');
        return;
      }

      // Valid range
      const startSlot = timeline[minIdx];
      const endSlot = timeline[maxIdx];

      this.formData.start_time = startSlot.start_time;
      this.formData.end_time = endSlot.end_time;
      this.firstSlot = { roomId, roomName, startTime: startSlot.start_time, endTime: startSlot.end_time, index: minIdx };
      this.secondSlot = { roomId, roomName, startTime: endSlot.start_time, endTime: endSlot.end_time, index: maxIdx };
      this.selectionPhase = 2;

      this.updateStep1SummaryUI();
    }
  },

  todayStr() {
    return new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  },

  async updateMultiRoomAvailability() {
    const dateInput = document.getElementById('confDate');
    const dateStr = dateInput?.value || this.formData.request_date || this.todayStr();
    const dateDisplay = document.getElementById('matrixDateDisplay');
    if (dateDisplay) dateDisplay.textContent = State.formatDate(dateStr);
    if (dateInput && !dateInput.value) dateInput.value = dateStr;

    try {
      const res = await API.getRoomAvailability(null, null, dateStr, this.editRequestId);
      this.allRoomsAvailability = res.rooms_availability || [];
      if (this.formData.start_time && this.formData.end_time && this.formData.conference_room_id
          && !this.isRoomFreeForSelection(this.formData.conference_room_id)) {
        this.clearTimeSelection(`${this.formData.conference_room_name} is booked at that time on this date. Pick another slot.`);
        this.updateStep1SummaryUI();
        return;
      }
      this.renderMatrixSlots();
      const wrap = document.getElementById('matrixTableWrapper');
      if (wrap) {
        wrap.classList.add('slots-enter');
        setTimeout(() => wrap.classList.remove('slots-enter'), 1200);
      }
    } catch (e) {
      const wrapper = document.getElementById('matrixTableWrapper');
      if (wrapper) wrapper.innerHTML = '<div style="padding: 16px; color: #DC2626;">Could not fetch live schedule timetable.</div>';
    }
  },

  renderMatrixSlots() {
    const wrapper = document.getElementById('matrixTableWrapper');
    if (!wrapper || !this.allRoomsAvailability.length) return;

    const sampleTimeline = this.allRoomsAvailability[0]?.timeline || [];
    const pad = (n) => String(n).padStart(2, '0');
    const d0 = new Date();
    const todayStr = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}`;
    const dateStr = document.getElementById('confDate')?.value || this.formData.request_date;
    const nowMins = d0.getHours() * 60 + d0.getMinutes();
    const isToday = String(dateStr).slice(0, 10) === todayStr;
    const selMins = (this.firstSlot && this.formData.start_time)
      ? [this.timeToMinutes(this.formData.start_time), this.timeToMinutes(this.formData.end_time)] : null;

    let html = `
      <table class="availability-matrix-table" id="availabilityMatrix">
        <thead>
          <tr>
            <th class="room-col-header">Conference Room</th>
            ${sampleTimeline.map(s => `<th${s.start_time.endsWith(':30') ? ' class="half"' : ''}>${esc(s.start_time)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
      `;

    this.allRoomsAvailability.forEach((ra, rowIdx) => {
      const room = ra.room;
      const isSelectedRoom = room.id == this.formData.conference_room_id;
      const tl = ra.timeline;
      const booked = tl.filter(sl => !sl.is_available).length;
      const pct = tl.length ? Math.round((booked / tl.length) * 100) : 0;
      const current = isToday ? tl.find(sl => this.timeToMinutes(sl.start_time) <= nowMins && nowMins < this.timeToMinutes(sl.end_time)) : null;
      const status = current ? (current.is_available ? 'Free now' : 'Busy now') : `${pct}% booked`;

      html += `
        <tr style="--row:${esc(rowIdx)}" data-room="${esc(room.id)}"${this.roomMatchesFilter(room) ? '' : ' class="is-dim"'}>
          <td class="room-col-cell${isSelectedRoom ? ' is-selected' : ''}">
            <div class="room-cell-name">
              <span class="room-dot" style="background-color: ${esc(room.color_code || '#2563EB')};"></span>
              ${esc(room.room_name)}
              <span class="room-cell-status${current && current.is_available ? ' is-free' : ''}">${esc(status)}</span>
            </div>
            <div class="room-cell-meta">${esc(room.capacity)} seats &bull; ${esc(room.location)}</div>
            <div class="room-load" aria-hidden="true"><i style="width:${esc(pct)}%"></i></div>
          </td>
      `;

      for (let i = 0; i < tl.length; i++) {
        const slot = tl[i];
        if (!slot.is_available) {
          // consecutive slots of one booking become a single bar
          let span = 1;
          while (i + span < tl.length && !tl[i + span].is_available
                 && (tl[i + span].booked_by || '') === (slot.booked_by || '')
                 && (tl[i + span].booking_range || '') === (slot.booking_range || '')) span++;
          const bookerName = slot.booked_by || 'Booked';
          const title = `${slot.booking_range || ''}: Booked by ${bookerName} (${slot.meeting_title || 'Meeting'})`;
          html += `
            <td colspan="${esc(span)}" class="slot-booked-cell">
              <div class="matrix-slot-pill booked" title="${esc(title)}">
                <span class="slot-booker-name"><svg class="slot-lock" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>${esc(bookerName)}</span>
                <span class="slot-booked-time">${esc(slot.booking_range || '')}</span>
              </div>
            </td>`;
          i += span - 1;
          continue;
        }

        const slotStart = this.timeToMinutes(slot.start_time);
        const slotEnd = this.timeToMinutes(slot.end_time);
        const isPast = isToday && slotEnd <= nowMins;
        let rangeClass = '';
        let labelHtml = '';
        if (isSelectedRoom && selMins && slotStart >= selMins[0] && slotEnd <= selMins[1]) {
          const len = selMins[1] - selMins[0];
          rangeClass = len <= 30 ? 'range-single' : slotStart === selMins[0] ? 'range-start' : slotEnd === selMins[1] ? 'range-end' : 'range-mid';
          if (slotStart === selMins[0]) {
            const dur = len >= 60 ? `${Math.floor(len / 60)}h${len % 60 ? ' ' + (len % 60) + 'm' : ''}` : `${len}m`;
            labelHtml = this.selectionPhase === 1
              ? esc('Start')
              : `<b class="slot-range-time">${esc(slot.start_time)} – ${esc(this.formData.end_time)}</b><i class="slot-range-dur">${esc(dur)}</i>`;
          }
        }
        const isNow = isToday && slotStart <= nowMins && nowMins < slotEnd;

        html += `
          <td${isNow ? ` class="now-cell" style="--now:${esc(((nowMins - slotStart) / 30) * 100)}%"` : ''}>
            <div class="matrix-slot-pill available ${esc(rangeClass)}${isPast ? ' is-past' : ''}"
                 data-room="${esc(room.id)}" data-name="${esc(room.room_name)}" data-index="${esc(i)}"
                 data-start="${esc(slot.start_time)}" data-end="${esc(slot.end_time)}"
                 title="${isPast ? 'Time has passed' : `${esc(room.room_name)} · ${esc(slot.start_time)}`}">
              ${labelHtml ? `<span class="slot-range-label">${labelHtml}</span>` : ''}
            </div>
          </td>`;
      }
      html += `</tr>`;
    });

    html += `</tbody></table>`;
    wrapper.innerHTML = html;
    this.bindMatrixInteractions(wrapper);
  },

  matrixFilter: { seats: 0, location: '' },

  roomMatchesFilter(room) {
    const f = this.matrixFilter;
    return (!f.seats || Number(room.capacity) >= f.seats) && (!f.location || room.location === f.location);
  },

  setMatrixFilter() {
    this.matrixFilter = {
      seats: Number(document.getElementById('matrixSeatFilter')?.value || 0),
      location: document.getElementById('matrixLocFilter')?.value || ''
    };
    this.renderMatrixSlots();
  },

  /* Jump to the first room (matching the filters and attendee count) that is free for the
     length of the current selection, starting from now when the date is today. */
  findFreeRoom() {
    const dateStr = document.getElementById('confDate')?.value || this.formData.request_date;
    const d0 = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const isToday = String(dateStr).slice(0, 10) === `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}`;
    const nowMins = d0.getHours() * 60 + d0.getMinutes();
    const wantMins = this.selectionPhase === 2
      ? Math.max(30, this.timeToMinutes(this.formData.end_time) - this.timeToMinutes(this.formData.start_time)) : 60;
    const need = Math.round(wantMins / 30);
    const attendees = this.formData.total_attendees || 0;

    let best = null;
    for (const ra of this.allRoomsAvailability) {
      const room = ra.room;
      if (!this.roomMatchesFilter(room) || Number(room.capacity) < attendees) continue;
      const tl = ra.timeline;
      for (let i = 0; i + need <= tl.length; i++) {
        const window = tl.slice(i, i + need);
        if (window.every(sl => sl.is_available && (!isToday || this.timeToMinutes(sl.end_time) > nowMins))
            && (!isToday || this.timeToMinutes(window[0].start_time) >= nowMins - 29)) {
          const start = this.timeToMinutes(window[0].start_time);
          if (!best || start < best.start) best = { room, start, lo: i, hi: i + need - 1, tl };
          break;
        }
      }
    }
    if (!best) {
      State.showToast('No free room for that length of time.', 'error');
      return;
    }
    this.selectRange(best.room.id, best.room.room_name, best.lo, best.hi);
  },

  /* Choose a room and a run of slots (timeline indexes, both included) as if the person had dragged across them. */
  selectRange(roomId, roomName, lo, hi) {
    const tl = (this.allRoomsAvailability.find(ra => ra.room.id == roomId) || {}).timeline || [];
    if (!tl[lo] || !tl[hi]) return false;
    this.saveStepInputs();
    this.formData.conference_room_id = roomId;
    this.formData.conference_room_name = roomName;
    this.formData.start_time = tl[lo].start_time;
    this.formData.end_time = tl[hi].end_time;
    this.firstSlot = { roomId, roomName, startTime: tl[lo].start_time, endTime: tl[lo].end_time, index: lo };
    this.secondSlot = { roomId, roomName, startTime: tl[hi].start_time, endTime: tl[hi].end_time, index: hi };
    this.selectionPhase = 2;
    this.updateStep1SummaryUI();
    const pill = document.querySelector(`.matrix-slot-pill[data-room="${roomId}"][data-index="${lo}"]`);
    if (pill && pill.scrollIntoView) pill.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    return true;
  },

  /* "Use this room" on a smart room finder result: move to its day, fill in the head count when the form has none yet,
     and pick the room and time. Returns false when the slot was taken in the meantime (the finder then searches again). */
  async applyFinderChoice(choice, people) {
    this.saveStepInputs();
    this.clearTimeSelection();
    const dateInput = document.getElementById('confDate');
    if (dateInput && dateInput.value !== choice.date) {
      dateInput.value = choice.date;
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));     // refreshes the date picker's display
    }
    this.formData.request_date = choice.date;
    if (people) {
      const team = document.getElementById('confInternalAtt');
      if (this.formData.total_attendees > 0) {
        if (this.formData.total_attendees !== people) State.showToast(`The form says ${this.formData.total_attendees} attendees; the search was for ${people}.`, 'info');
      } else if (team) {
        team.value = people;
        team.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    await this.updateMultiRoomAvailability();
    const tl = (this.allRoomsAvailability.find(ra => ra.room.id == choice.room_id) || {}).timeline || [];
    const lo = tl.findIndex(sl => sl.start_time === choice.start_time);
    const hi = tl.findIndex(sl => sl.end_time === choice.end_time);
    if (lo < 0 || hi < lo || tl.slice(lo, hi + 1).some(sl => !sl.is_available)) {
      State.showToast('That slot has just been taken. Showing the latest options.', 'error');
      return false;
    }
    return this.selectRange(choice.room_id, choice.room_name, lo, hi);
  },

  /* Drag across free slots to pick a range; a plain click keeps the two-click flow. */
  bindMatrixInteractions(wrapper) {
    const slotOf = (el) => (el && el.closest ? el.closest('.matrix-slot-pill.available') : null);
    const timelineOf = (roomId) => (this.allRoomsAvailability.find(ra => ra.room.id === roomId) || {}).timeline || [];
    let drag = null;

    wrapper.onpointerdown = (e) => {
      const pill = slotOf(e.target);
      if (!pill || pill.classList.contains('is-past') || e.button !== 0) return;
      const idx = Number(pill.dataset.index);
      drag = { room: Number(pill.dataset.room), name: pill.dataset.name, from: idx, end: idx, moved: false };
    };

    wrapper.onpointerover = (e) => {
      if (!drag) return;
      const pill = slotOf(e.target);
      if (!pill || Number(pill.dataset.room) !== drag.room) return;
      const idx = Number(pill.dataset.index);
      const tl = timelineOf(drag.room);
      // the range stops at the first booked slot on the way
      const step = idx >= drag.from ? 1 : -1;
      let end = drag.from;
      for (let i = drag.from + step; step > 0 ? i <= idx : i >= idx; i += step) {
        if (!tl[i] || !tl[i].is_available) break;
        end = i;
      }
      if (end !== drag.from) drag.moved = true;
      drag.end = end;
      if (!drag.moved) return;
      const lo = Math.min(drag.from, end), hi = Math.max(drag.from, end);
      wrapper.querySelectorAll(`.matrix-slot-pill.available[data-room="${drag.room}"]`).forEach((el) => {
        const n = Number(el.dataset.index);
        el.classList.toggle('drag-range', n >= lo && n <= hi);
      });
    };

    const finish = () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      wrapper.querySelectorAll('.drag-range').forEach(el => el.classList.remove('drag-range'));
      if (!d.moved) return;
      const tl = timelineOf(d.room);
      const lo = Math.min(d.from, d.end), hi = Math.max(d.from, d.end);
      this.saveStepInputs();
      this.formData.conference_room_id = d.room;
      this.formData.conference_room_name = d.name;
      this.formData.start_time = tl[lo].start_time;
      this.formData.end_time = tl[hi].end_time;
      this.firstSlot = { roomId: d.room, roomName: d.name, startTime: tl[lo].start_time, endTime: tl[lo].end_time, index: lo };
      this.secondSlot = { roomId: d.room, roomName: d.name, startTime: tl[hi].start_time, endTime: tl[hi].end_time, index: hi };
      this.selectionPhase = 2;
      this._suppressClick = true;          // the click that follows a drag must not start a new range
      setTimeout(() => { this._suppressClick = false; }, 0);
      this.updateStep1SummaryUI();
    };
    wrapper.onpointerup = finish;
    wrapper.onpointerleave = finish;

    wrapper.onclick = (e) => {
      if (this._suppressClick) return;
      const pill = slotOf(e.target);
      if (pill) {
        if (pill.classList.contains('is-past')) { State.showToast('That time has already passed.', 'error'); return; }
        this.handleSlotClick(Number(pill.dataset.room), pill.dataset.name, pill.dataset.start, pill.dataset.end, Number(pill.dataset.index));
        return;
      }
      const bar = e.target.closest && e.target.closest('.matrix-slot-pill.booked');
      if (bar) {
        bar.classList.remove('field-shake');
        void bar.offsetWidth;
        bar.classList.add('field-shake');
      }
    };
  },

  /* =========================================================================
   * STEP 2: Pantry & Refreshment Services (From Master Catalog)
   * ========================================================================= */
  getIconEmoji(iconStr, fallback = '☕') {
    if (!iconStr) return fallback;
    const map = {
      'coffee': '☕',
      'tea': '🫖',
      'cookie': '🍪',
      'biscuit': '🍪',
      'biscuits': '🍪',
      'droplets': '💧',
      'water': '💧',
      'nut': '🥜',
      'nuts': '🥜',
      'sandwich': '🥟',
      'snack': '🥟',
      'savory': '🥟',
      'cup-soda': '🥛',
      'glass-water': '🥤',
      'fruit': '🍉'
    };
    const lower = String(iconStr).trim().toLowerCase();
    if (map[lower]) return map[lower];
    return iconStr;
  },

  isBeverageItem(itemKey, displayName, extraData) {
    if (extraData) {
      try {
        const ed = typeof extraData === 'string' ? JSON.parse(extraData) : extraData;
        if (ed.is_beverage === false || ed.is_beverage === 'false' || ed.is_beverage === 0 || ed.is_beverage === '0') {
          return false;
        }
        if (ed.is_beverage === true || ed.is_beverage === 'true' || ed.is_beverage === 1 || ed.is_beverage === '1') {
          return true;
        }
      } catch (e) {}
    }

    const text = (String(itemKey || '') + ' ' + String(displayName || '')).toUpperCase();
    const snackKeywords = ['BISCUIT', 'COOKIE', 'SNACK', 'SAVORY', 'SAVOURY', 'NUT', 'ALMOND', 'CASHEW', 'DRY_FRUIT', 'DRY FRUIT', 'FRUIT', 'CANDY', 'MINT', 'SAMOSA', 'SANDWICH', 'SWEET', 'POHA', 'PUFF'];
    if (snackKeywords.some(k => text.includes(k))) {
      return false;
    }

    const bevKeywords = ['TEA', 'COFFEE', 'CHAI', 'JUICE', 'WATER', 'BEVERAGE', 'DRINK', 'BUTTERMILK', 'SODA', 'LATTE', 'ESPRESSO', 'SMOOTHIE'];
    if (bevKeywords.some(k => text.includes(k))) {
      return true;
    }

    return false;
  },

  async fetchPantryCatalog() {
    try {
      const res = await API.getMasterData('pantry_item');
      const raw = res.master_data || [];
      if (raw.length > 0) {
        this.pantryCatalog = raw.filter(r => r.is_active !== 0).map(r => {
          const isBev = this.isBeverageItem(r.item_key, r.display_name, r.extra_data);
          let icon = isBev ? '☕' : '🍪';
          if (r.extra_data) {
            try {
              const ed = typeof r.extra_data === 'string' ? JSON.parse(r.extra_data) : r.extra_data;
              if (ed.icon) icon = ed.icon;
            } catch (e) {}
          }
          return {
            id: r.id,
            item_key: r.item_key,
            display_name: r.display_name,
            default_unit: r.default_unit || 'Units',
            is_beverage: isBev,
            icon: this.getIconEmoji(icon, isBev ? '☕' : '🍪')
          };
        });
      }
    } catch (e) {}

    if (!this.pantryCatalog || this.pantryCatalog.length === 0) {
      this.pantryCatalog = [
        { item_key: 'TEA_COFFEE', display_name: 'Fresh Milk Tea', default_unit: 'Cups', is_beverage: true, icon: '🫖' },
        { item_key: 'MILK_COFFEE', display_name: 'Milk Coffee', default_unit: 'Cups', is_beverage: true, icon: '☕' },
        { item_key: 'GREEN_TEA', display_name: 'Green Tea & Herbal Infusions', default_unit: 'Cups', is_beverage: true, icon: '🍵' },
        { item_key: 'BLACK_COFFEE', display_name: 'Black Coffee / Espresso', default_unit: 'Cups', is_beverage: true, icon: '☕' },
        { item_key: 'JUICES', display_name: 'Fresh Fruit Juices', default_unit: 'Glasses', is_beverage: true, icon: '🧃' },
        { item_key: 'COOKIES', display_name: 'Assorted Bakery Cookies', default_unit: 'Packets', is_beverage: false, icon: '🍪' },
        { item_key: 'SNACKS_SAVORY', display_name: 'Evening Hot Savories', default_unit: 'Plates', is_beverage: false, icon: '🥟' },
        { item_key: 'DRY_FRUITS', display_name: 'Premium Dry Fruits Assortment', default_unit: 'Bowls', is_beverage: false, icon: '🥜' }
      ];
    }
  },

  /* ---- Beverage servings ------------------------------------------------------------------------------------------
     Beverages can be served more than once: the main serving plus up to three additional ones, each with its own time and
     its own quantities. In every serving all beverages together are limited to the number of attendees. Snacks and
     Almond & Cashew are not tied to a serving. */
  MAX_SERVINGS: 4,
  activeServing: 0,                        // 0 = the main serving, 1.. = the additional servings

  servingCount() { return 1 + (this.formData.extra_servings || []).length; },

  servingItems(idx = this.activeServing) {
    if (idx === 0) return this.formData.pantry_services;
    const extra = (this.formData.extra_servings || [])[idx - 1];
    return extra ? extra.items : {};
  },

  servingTime(idx = this.activeServing) {
    if (idx === 0) return this.formData.beverage_serve_time || this.formData.start_time || '';
    const extra = (this.formData.extra_servings || [])[idx - 1];
    return extra ? extra.time : '';
  },

  getConferenceBeverageSum(idx = this.activeServing) {
    let sum = 0;
    const items = this.servingItems(idx);
    (this.pantryCatalog || []).forEach(item => {
      if (item.is_beverage) {
        sum += (items[item.item_key] || 0);
      }
    });
    return sum;
  },

  /* an additional serving starts two hours after the one before it, kept inside the meeting */
  suggestServingTime(previous) {
    const start = this.timeToMinutes(this.formData.start_time), end = this.timeToMinutes(this.formData.end_time);
    let minutes = this.timeToMinutes(previous || this.formData.start_time) + 120;
    if (end && minutes > end) minutes = end;
    if (start && minutes < start) minutes = start;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  },

  selectServing(index) {
    this.activeServing = index;
    this.render();
  },

  addServing() {
    if (this.servingCount() >= this.MAX_SERVINGS) {
      State.showToast(`A booking can have at most ${this.MAX_SERVINGS} beverage servings.`, 'warning');
      return;
    }
    this.formData.extra_servings = this.formData.extra_servings || [];
    this.formData.extra_servings.push({ time: this.suggestServingTime(this.servingTime(this.servingCount() - 1)), items: {} });
    this.activeServing = this.formData.extra_servings.length;
    this.render();
  },

  removeServing(index) {
    if (index < 1) return;
    this.formData.extra_servings.splice(index - 1, 1);
    this.activeServing = 0;
    this.render();
  },

  setServingTime(value) {
    if (this.activeServing === 0) this.formData.beverage_serve_time = value;
    else if (this.formData.extra_servings[this.activeServing - 1]) this.formData.extra_servings[this.activeServing - 1].time = value;
    // the tab shows the time: refresh its label without redrawing the step
    const tabs = document.querySelectorAll('#confServingTabs .um-tab');
    if (tabs[this.activeServing]) tabs[this.activeServing].textContent = `Serving ${this.activeServing + 1}${value ? ' \u00b7 ' + value : ''}`;
  },

  /* ---- Almond & Cashew: the number of bowls is fixed by the room (set per room under Master Data), not chosen ---------- */
  roomCashewBowls() {
    const room = (State.conferenceRooms || []).find(r => r.id == this.formData.conference_room_id);
    return room ? (parseInt(room.cashew_bowls) || 0) : 0;
  },

  /* keep Almond & Cashew in step with the room and the guests: customers only, and the room's own number of bowls */
  syncCashewToRoom() {
    const bowls = this.roomCashewBowls();
    const hasCustomers = (this.formData.customer_attendees || 0) > 0;
    (this.pantryCatalog || []).forEach(item => {
      if (!this.isAlmondCashewItem(item.item_key, item.display_name)) return;
      const current = this.formData.pantry_services[item.item_key] || 0;
      if (!hasCustomers) this.formData.pantry_services[item.item_key] = 0;
      else if (current > 0 && bowls > 0) this.formData.pantry_services[item.item_key] = bowls;
    });
  },

  changeStep2Qty(key, delta) {
    if (!this.formData.pantry_services) this.formData.pantry_services = {};
    const itemDef = (this.pantryCatalog || []).find(i => i.item_key === key);
    const isBeverage = !!(itemDef && itemDef.is_beverage);
    const isCashew = this.isAlmondCashewItem(key, itemDef?.display_name);
    // beverages belong to the serving being edited; everything else is a single entry
    const items = isBeverage ? this.servingItems() : this.formData.pantry_services;
    const current = items[key] || 0;
    const totalAtt = this.formData.total_attendees || 1;

    // Almond & Cashew Customer Only rule
    if (isCashew && delta > 0) {
      const customerCount = this.formData.customer_attendees || 0;
      if (customerCount <= 0) {
        State.showToast(
          'Almond & Cashew is served strictly to Customer Guests. Please enter Customer Guests in Step 1 to activate.',
          'warning'
        );
        return;
      }
    }

    // Strict check ONLY for beverages, serving by serving
    if (isBeverage && delta > 0) {
      const currentBevSum = this.getConferenceBeverageSum();
      if (currentBevSum + delta > totalAtt) {
        const which = this.servingCount() > 1 ? ` in serving ${this.activeServing + 1}` : '';
        State.showToast(
          `Total beverages combined${which} (${currentBevSum + delta}) cannot exceed total attendees count (${totalAtt}). Snacks/refreshments are unrestricted.`,
          'warning'
        );
        return;
      }
    }

    let next = Math.max(0, current + delta);
    const bowls = isCashew ? this.roomCashewBowls() : 0;
    if (isCashew && bowls > 0) next = delta > 0 ? bowls : 0;      // all or nothing: the room decides how many
    items[key] = next;

    // Sync legacy services array
    this.formData.services = Object.entries(this.formData.pantry_services)
      .filter(([k, v]) => v > 0)
      .map(([k, v]) => k);

    const input = document.getElementById(`conf_qty_${key}`);
    if (input) input.value = next;

    this.updateStep2QuotaUI();
    if (isCashew && bowls > 0) this.render();                      // the Add / Remove button changes
  },

  updateStep2QuotaUI() {
    const bevSum = this.getConferenceBeverageSum();
    const totalAtt = this.formData.total_attendees || 1;
    const remaining = Math.max(0, totalAtt - bevSum);
    const percent = Math.min(100, Math.round((bevSum / totalAtt) * 100));

    const sumEl = document.getElementById('confBevSum');
    const totalEl = document.getElementById('confQuotaTotal');
    const badgeEl = document.getElementById('confQuotaBadge');
    const barEl = document.getElementById('confQuotaBar');

    if (sumEl) sumEl.textContent = bevSum;
    if (totalEl) totalEl.textContent = totalAtt;

    if (badgeEl) {
      if (bevSum >= totalAtt) {
        badgeEl.className = 'nav-badge badge-primary';
        badgeEl.innerHTML = `Sum: <strong>${esc(bevSum)}</strong> / ${esc(totalAtt)} (Quota Full)`;
      } else {
        badgeEl.className = 'nav-badge badge-neutral';
        badgeEl.innerHTML = `Sum: <strong>${esc(bevSum)}</strong> / ${esc(totalAtt)} (${esc(remaining)} remaining)`;
      }
    }

    if (barEl) {
      barEl.style.width = `${percent}%`;
      barEl.style.background = bevSum >= totalAtt ? '#2563EB' : '#10B981';
    }
  },

  renderStep2() {
    if (!this.formData.pantry_services) this.formData.pantry_services = {};
    if (!this.formData.extra_servings) this.formData.extra_servings = [];
    if (this.activeServing >= this.servingCount()) this.activeServing = 0;
    this.syncCashewToRoom();

    const catalog = this.pantryCatalog || [];
    const beverages = catalog.filter(i => i.is_beverage);
    const snacks = catalog.filter(i => !i.is_beverage);

    const idx = this.activeServing;
    const servingItems = this.servingItems(idx);
    const bevSum = this.getConferenceBeverageSum(idx);
    const totalAtt = this.formData.total_attendees || 1;
    const remaining = Math.max(0, totalAtt - bevSum);
    const percent = Math.min(100, Math.round((bevSum / totalAtt) * 100));
    const bowls = this.roomCashewBowls();
    const roomName = this.formData.conference_room_name || 'the room';

    // one tab per serving, each showing when it is served
    const tabsHtml = Array.from({ length: this.servingCount() }, (_, i) => {
      const time = this.servingTime(i);
      const activeClass = i === idx ? ' active' : '';
      const label = `Serving ${i + 1}${time ? ' \u00b7 ' + time : ''}`;
      return `<button type="button" class="um-tab${esc(activeClass)}" data-onclick="ConferenceComponent.selectServing(${jsArg(i)})">${esc(label)}</button>`;
    }).join('');
    const addHtml = this.servingCount() < this.MAX_SERVINGS
      ? '<button type="button" class="btn btn-outline btn-sm" data-onclick="ConferenceComponent.addServing()">+ Additional serving</button>' : '';
    const removeHtml = idx > 0
      ? `<button type="button" class="btn btn-outline btn-sm" data-onclick="ConferenceComponent.removeServing(${jsArg(idx)})">Remove this serving</button>` : '';
    const timeValue = this.servingTime(idx);
    const timeMin = this.formData.start_time || '';
    const timeMax = this.formData.end_time || '';
    const servingTitle = idx === 0 ? 'Serving 1 (main)' : `Serving ${idx + 1}`;

    return `
      ${this.stepHead(2, 'Pantry & refreshment services', 'Choose quantities for beverages, table refreshments and snacks from the master catalogue. Beverages can be served more than once: add a serving for each time.')}

      <!-- Beverage servings: one tab per serving, with the time it is served -->
      <div class="serving-bar" style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 14px;">
        <div class="um-tabs" id="confServingTabs" role="tablist" aria-label="Beverage servings">${tabsHtml}</div>
        ${addHtml}
      </div>
      <div class="form-group" style="max-width: 320px; margin-bottom: 14px;">
        <label class="form-label" for="confServeTime">${esc(servingTitle)}: time of serving <span class="required">*</span></label>
        <input type="time" class="form-input" id="confServeTime" value="${esc(timeValue)}" min="${esc(timeMin)}" max="${esc(timeMax)}"
               data-onchange="ConferenceComponent.setServingTime(this.value)">
        <span class="form-help">When these beverages are served (meeting: ${esc(timeMin || '--')} to ${esc(timeMax || '--')})</span>
      </div>
      ${removeHtml}

      <!-- Real-Time Beverage Quota Meter -->
      <div id="confBeverageQuotaCard" class="quota-card">
        <div class="quota-top">
          <div>
            <span class="quota-title">Beverage quota</span>
            <span class="quota-note">
              All beverages in this serving combined cannot exceed the total attendees (<span id="confQuotaTotal">${esc(totalAtt)}</span>). Snacks are not limited.
            </span>
          </div>
          <div style="text-align: right;">
            <span id="confQuotaBadge" class="nav-badge quota-badge ${bevSum >= totalAtt ? 'badge-primary' : 'badge-neutral'}">
              Sum: <strong id="confBevSum">${esc(bevSum)}</strong> / ${esc(totalAtt)} (${esc(remaining)} remaining)
            </span>
          </div>
        </div>

        <!-- Progress Bar -->
        <div class="quota-track">
          <div id="confQuotaBar" style="height: 100%; width: ${esc(percent)}%; background: ${bevSum >= totalAtt ? '#2563EB' : '#10B981'}; transition: width 0.3s ease, background 0.3s ease;"></div>
        </div>
      </div>

      <!-- A. Beverages Grid -->
      <div class="pantry-section">
        <div class="pantry-section-head">
          <span>Hot &amp; cold beverages <em>shared pool, ${esc(totalAtt)} max per serving</em></span>
          <span class="pantry-tag is-quota">Counts toward quota</span>
        </div>
        <div class="pantry-grid">
          ${beverages.map(s => {
            const qty = servingItems[s.item_key] || 0;
            return `
              <div class="pantry-item-card" style="--i:${esc(beverages.indexOf(s))}">
                <div class="pantry-item-main">
                  <span class="pantry-icon">${esc(this.getIconEmoji(s.icon, '☕'))}</span>
                  <div>
                    <div style="font-weight: 600; font-size: 0.9rem; color: var(--text-main);">${esc(s.display_name)}</div>
                    <div style="font-size: 0.76rem; color: var(--text-muted);">Serving: ${esc(s.default_unit)}</div>
                  </div>
                </div>
                <div class="quantity-control">
                  <button class="qty-btn" data-onclick="ConferenceComponent.changeStep2Qty(${jsArg(s.item_key)}, -1)">&minus;</button>
                  <input type="text" class="qty-input" id="conf_qty_${esc(s.item_key)}" value="${esc(qty)}" readonly>
                  <button class="qty-btn" data-onclick="ConferenceComponent.changeStep2Qty(${jsArg(s.item_key)}, 1)">&plus;</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- B. Snacks & Refreshments Section -->
      <div class="pantry-section">
        <div class="pantry-section-head">
          <span>Refreshments &amp; snacks <em>complimentary accompaniments</em></span>
          <span class="pantry-tag is-free">Not counted in quota</span>
        </div>
        <div class="pantry-grid">
          ${snacks.map(s => {
            const isAlmondCashew = this.isAlmondCashewItem(s.item_key, s.display_name);
            const hasCustomers = (this.formData.customer_attendees || 0) > 0;
            const isDisabled = isAlmondCashew && !hasCustomers;
            const qty = isDisabled ? 0 : (this.formData.pantry_services[s.item_key] || 0);
            // Almond & Cashew in a room with a set number of bowls is added or removed as a whole
            const fixedBowls = isAlmondCashew && bowls > 0;
            const nextDelta = qty > 0 ? -1 : 1;
            const toggleClass = qty > 0 ? 'btn-secondary' : 'btn-primary';
            const toggleLabel = qty > 0 ? 'Remove' : 'Add ' + bowls + ' bowls';
            const disabledAttr = isDisabled ? 'disabled' : '';
            const unitText = fixedBowls ? bowls + ' ' + s.default_unit + ' in ' + roomName + ' (fixed for the room)' : 'Serving: ' + s.default_unit;
            const controlHtml = fixedBowls
              ? `<div class="quantity-control" style="gap: 8px;">
                   <span class="nav-badge badge-neutral" style="font-size: 0.74rem;">${esc(qty)} ${esc(s.default_unit)}</span>
                   <button type="button" class="btn btn-sm ${esc(toggleClass)}" ${esc(disabledAttr)} data-onclick="ConferenceComponent.changeStep2Qty(${jsArg(s.item_key)}, ${esc(nextDelta)})">${esc(toggleLabel)}</button>
                   <input type="hidden" id="conf_qty_${esc(s.item_key)}" value="${esc(qty)}">
                 </div>`
              : `<div class="quantity-control">
                   <button class="qty-btn" ${isDisabled ? 'disabled style="cursor:not-allowed; opacity:0.4;"' : ''} data-onclick="ConferenceComponent.changeStep2Qty(${jsArg(s.item_key)}, -1)">&minus;</button>
                   <input type="text" class="qty-input" id="conf_qty_${esc(s.item_key)}" value="${esc(qty)}" readonly ${isDisabled ? 'style="color:#94A3B8;"' : ''}>
                   <button class="qty-btn" ${isDisabled ? 'disabled style="cursor:not-allowed; opacity:0.4;"' : ''} data-onclick="ConferenceComponent.changeStep2Qty(${jsArg(s.item_key)}, 1)">&plus;</button>
                 </div>`;

            return `
              <div class="pantry-item-card${isDisabled ? ' is-disabled' : ''}" style="--i:${esc(snacks.indexOf(s))}">
                <div class="pantry-item-main">
                  <span class="pantry-icon">${esc(this.getIconEmoji(s.icon, '🍪'))}</span>
                  <div>
                    <div style="font-weight: 600; font-size: 0.9rem; color: var(--text-main); display: flex; align-items: center; gap: 6px;">
                      ${esc(s.display_name)}
                      ${isAlmondCashew ? (hasCustomers ? '<span class="nav-badge" style="background:#ECFDF5; color:#065F46; font-size:0.68rem; padding:2px 6px;">Customer Guests</span>' : '<span class="nav-badge" style="background:#FEF2F2; color:#991B1B; font-size:0.68rem; padding:2px 6px;">Customer Only</span>') : ''}
                    </div>
                    <div style="font-size: 0.76rem; color: var(--text-muted);">
                      ${esc(unitText)}
                      ${isDisabled ? '<span style="color: #DC2626; display: block; font-weight: 500; font-size: 0.72rem;">(Enter Customer Guests in Step 1 to activate)</span>' : ''}
                    </div>
                  </div>
                </div>
                ${controlHtml}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  },

  /* =========================================================================
   * STEP 3: Food & Meal Arrangements
   * ========================================================================= */
  stepHead(n, title, desc) {
    return `
      <div class="step-head">
        <span class="step-eyebrow">Step ${esc(n)} of 5</span>
        <h3 class="step-title">${esc(title)}</h3>
        ${desc ? `<p class="step-desc">${esc(desc)}</p>` : ''}
      </div>`;
  },

  renderStep3() {
    const foods = this.formData.food_arrangements || [];

    return `
      ${this.stepHead(3, 'Food & meal arrangements', 'Configure executive dining, lunch, breakfast or hi-tea buffets if required.')}

      <div class="step-toolbar">
        <span class="step-toolbar-label">Configured meals <b>${esc(foods.length)}</b></span>
        <button class="btn btn-primary btn-sm" data-onclick="ConferenceComponent.addMealArrangement()">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
          Add Meal Arrangement
        </button>
      </div>

      ${foods.length === 0 ? `
        <div class="step-empty">
          <p style="color: var(--text-muted); font-size: 0.88rem; margin-bottom: 12px;">No food arrangements added. If dining is not needed, you may proceed to the next step.</p>
          <button class="btn btn-secondary btn-sm" data-onclick="ConferenceComponent.addMealArrangement()">Add Lunch / Breakfast</button>
        </div>
      ` : `
        <div style="display: flex; flex-direction: column; gap: 16px;">
          ${foods.map((f, index) => {
            const packagesList = ConferenceComponent.getOdcPackages();
            const isBreakfast = f.meal_type === 'BREAKFAST';
            if (isBreakfast && !f.breakfast_location) {
              f.breakfast_location = 'Working Breakfast';
            }
            if (isBreakfast && (!f.time_to_serve || f.time_to_serve < '08:00' || f.time_to_serve > '10:00')) {
              f.time_to_serve = '08:30';
            }

            const isODC = !isBreakfast && f.source === 'ODC';
            if (isODC) {
              if (!f.odc_package_option) {
                f.odc_package_option = 'OPTION_1';
              }
              const activePkg = packagesList.find(p => p.id === f.odc_package_option) || packagesList[0];
              f.food_type = activePkg.foodType;
              f.cuisine = activePkg.shortName;
              f.transportation_cost = ODC_TRANSPORTATION_COST;
            }

            const selectedPkg = isODC ? (packagesList.find(p => p.id === f.odc_package_option) || packagesList[0]) : null;

            return `
              <div class="meal-card" style="--i:${esc(index)}">
                <div class="meal-card-head">
                  <div class="meal-card-title">
                    <span class="meal-num">${esc(index + 1)}</span>
                    <span class="meal-name">${esc(String(isBreakfast ? 'Breakfast' : f.meal_type).replace('_', '-'))}</span>
                    ${isODC ? `<span class="nav-badge badge-primary" style="font-size: 0.72rem; font-weight: 700;">ODC External Catering</span>` : ''}
                  </div>
                  <button class="meal-remove" data-onclick="ConferenceComponent.removeMealArrangement(${jsArg(index)})">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>
                    Remove
                  </button>
                </div>

                <div class="form-grid" style="margin-bottom: 0;">
                  <div class="form-group">
                    <label class="form-label">Meal Type</label>
                    <select class="form-select" data-onchange="ConferenceComponent.updateMealField(${jsArg(index)}, 'meal_type', this.value)">
                      <option value="BREAKFAST" ${f.meal_type === 'BREAKFAST' ? 'selected' : ''}>Breakfast</option>
                      <option value="LUNCH" ${f.meal_type === 'LUNCH' ? 'selected' : ''}>Lunch</option>
                      <option value="HI_TEA" ${f.meal_type === 'HI_TEA' ? 'selected' : ''}>Hi-Tea</option>
                      <option value="DINNER" ${f.meal_type === 'DINNER' ? 'selected' : ''}>Dinner</option>
                    </select>
                  </div>

                  ${isBreakfast ? `
                    <div class="form-group">
                      <label class="form-label">Breakfast Location <span class="required">*</span></label>
                      <select class="form-select" data-onchange="ConferenceComponent.updateMealField(${jsArg(index)}, 'breakfast_location', this.value)">
                        <option value="Working Breakfast" ${f.breakfast_location === 'Working Breakfast' ? 'selected' : ''}>1. Working Breakfast</option>
                        <option value="VIP Lounge" ${f.breakfast_location === 'VIP Lounge' ? 'selected' : ''}>2. VIP Lounge</option>
                      </select>
                    </div>

                    <div class="form-group">
                      <label class="form-label">Attendee Count</label>
                      <input type="number" min="1" class="form-input" value="${esc(f.count)}" data-onchange="ConferenceComponent.updateMealField(${jsArg(index)}, 'count', parseInt(this.value))">
                    </div>

                    <div class="form-group">
                      <label class="form-label">Time to Serve <span class="required">*</span> <span style="font-size: 0.75rem; color: var(--primary);">(08:00 AM - 10:00 AM)</span></label>
                      <input type="time" min="08:00" max="10:00" id="conf_meal_time_${esc(index)}" class="form-input" value="${esc(f.time_to_serve || '08:30')}" data-onchange="ConferenceComponent.updateMealTime(${jsArg(index)}, this.value)">
                      <span class="form-help" style="color: var(--primary); font-size: 0.75rem;">Service restricted strictly between 08:00 AM and 10:00 AM</span>
                    </div>
                  ` : `
                    <div class="form-group">
                      <label class="form-label">Source <span class="required">*</span></label>
                      <select class="form-select" data-onchange="ConferenceComponent.updateMealField(${jsArg(index)}, 'source', this.value)">
                        <option value="INHOUSE" ${f.source === 'INHOUSE' ? 'selected' : ''}>In-house Corporate Dining</option>
                        <option value="ODC" ${f.source === 'ODC' ? 'selected' : ''}>ODC External Catering</option>
                      </select>
                    </div>

                    <div class="form-group">
                      <label class="form-label">Attendee Count</label>
                      <input type="number" min="1" class="form-input" value="${esc(f.count)}" data-onchange="ConferenceComponent.updateMealField(${jsArg(index)}, 'count', parseInt(this.value))">
                    </div>

                    <div class="form-group">
                      <label class="form-label">Food Type ${isODC ? '<span style="font-size: 0.72rem; color: var(--text-muted); font-weight: 500;">(Disabled for ODC)</span>' : ''}</label>
                      ${isODC ? `
                        <select class="form-select" disabled style="background-color: var(--bg-subtle); color: var(--text-muted); cursor: not-allowed; opacity: 0.85;">
                          <option selected>${esc(selectedPkg?.typeBadge || 'Mixed (Veg & Non-Veg)')}</option>
                        </select>
                        <span class="form-help" style="color: var(--text-muted); font-size: 0.72rem;">Auto-assigned by selected ODC Package</span>
                      ` : `
                        <select class="form-select" data-onchange="ConferenceComponent.updateMealField(${jsArg(index)}, 'food_type', this.value)">
                          <option value="VEG" ${f.food_type === 'VEG' ? 'selected' : ''}>Vegetarian</option>
                          <option value="NON_VEG" ${f.food_type === 'NON_VEG' ? 'selected' : ''}>Non-Vegetarian</option>
                          <option value="MIXED" ${f.food_type === 'MIXED' ? 'selected' : ''}>Veg & Non-Veg Combination</option>
                        </select>
                      `}
                    </div>

                    <div class="form-group">
                      <label class="form-label">Cuisine ${isODC ? '<span style="font-size: 0.72rem; color: var(--text-muted); font-weight: 500;">(Disabled for ODC)</span>' : ''}</label>
                      ${isODC ? `
                        <input type="text" class="form-input" disabled style="background-color: var(--bg-subtle); color: var(--text-muted); cursor: not-allowed; opacity: 0.85;" value="${esc(selectedPkg?.shortName || 'ODC Catering Package')}">
                        <span class="form-help" style="color: var(--text-muted); font-size: 0.72rem;">Configured via ODC Package Menu</span>
                      ` : `
                        <input type="text" class="form-input" value="${esc(f.cuisine)}" placeholder="e.g. North Indian Executive Thali" data-onchange="ConferenceComponent.updateMealField(${jsArg(index)}, 'cuisine', this.value)">
                      `}
                    </div>

                    <div class="form-group">
                      <label class="form-label">Time to Serve <span class="required">*</span></label>
                      <input type="time" class="form-input" value="${esc(f.time_to_serve)}" data-onchange="ConferenceComponent.updateMealField(${jsArg(index)}, 'time_to_serve', this.value)">
                    </div>
                  `}
                </div>

                ${isODC ? `
                  <!-- ODC Catering Min 15 People Policy & Dedicated Approval Button Provision -->
                  ${(() => {
                    const countVal = parseInt(f.count) || 1;
                    const isUnderOrEqual15 = countVal <= 15;
                    const isApproved = Boolean(f.odc_min_count_approved);
                    const pkgPrice = selectedPkg?.price || 1650;
                    const min15Total = (15 * pkgPrice) + 3000;

                    if (isUnderOrEqual15) {
                      return `
                        <div id="odc_approval_card_${esc(index)}" style="margin-top: 14px; margin-bottom: 16px; border-radius: var(--radius-lg); overflow: hidden; border: 1.5px solid ${isApproved ? '#10B981' : '#F59E0B'}; background: ${isApproved ? 'linear-gradient(135deg, #ECFDF5 0%, #F0FDF4 100%)' : 'linear-gradient(135deg, #FFFBEB 0%, #FEF3C7 100%)'}; box-shadow: var(--shadow-sm); transition: all 200ms ease;">
                          <div style="padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px;">
                            <div style="display: flex; align-items: flex-start; gap: 14px; max-width: 650px;">
                              
                              <div>
                                <div style="font-weight: 800; font-size: 0.94rem; color: ${isApproved ? '#065F46' : '#92400E'}; display: flex; align-items: center; gap: 8px;">
                                  <span>ODC Catering Policy: Minimum 15 People Order</span>
                                  <span class="nav-badge ${isApproved ? 'badge-success' : 'badge-primary'}" style="font-size: 0.72rem; font-weight: 700; text-transform: uppercase;">
                                    ${isApproved ? '✓ APPROVED FOR MIN 15 CHARGES' : 'APPROVAL REQUIRED (COUNT ≤ 15)'}
                                  </span>
                                </div>
                                
                                <div style="font-size: 0.83rem; color: ${isApproved ? '#047857' : '#78350F'}; margin-top: 5px; line-height: 1.45;">
                                  ${isApproved ? `
                                    <strong>Approval Recorded:</strong> Proceeding with ODC external catering minimum 15 people billing (Total: <strong>₹${esc(min15Total.toLocaleString('en-IN'))} + GST</strong>). <strong>Your attendee count remains ${esc(countVal)}</strong> without any change.
                                  ` : `
                                    ODC external catering requires minimum 15 people billing. Your attendee count is <strong>${esc(countVal)}</strong> (&le; 15). Please click the approval button to proceed with minimum 15 people billing charges (Total: <strong>₹${esc(min15Total.toLocaleString('en-IN'))} + GST</strong>). <em>This does not change your actual attendee count (${esc(countVal)}).</em>
                                  `}
                                </div>
                              </div>
                            </div>

                            <div>
                              <button type="button" class="btn ${isApproved ? 'btn-success' : 'btn-primary'}" data-onclick="ConferenceComponent.toggleOdcApproval(${jsArg(index)})" style="padding: 10px 22px; font-weight: 700; font-size: 0.88rem; box-shadow: var(--shadow-sm); display: flex; align-items: center; gap: 8px; border-radius: var(--radius-md); cursor: pointer;">
                                ${isApproved ? `
                                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                                  <span>✓ Approved for Min 15 Pax Billing</span>
                                ` : `
                                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                                  <span>Approve Min 15 Pax Billing</span>
                                `}
                              </button>
                            </div>
                          </div>
                        </div>
                      `;
                    } else {
                      return `
                        <div style="background-color: #EFF6FF; border: 1px solid #BFDBFE; border-radius: var(--radius-md); padding: 10px 14px; margin-top: 12px; margin-bottom: 12px; display: flex; align-items: center; gap: 10px; font-size: 0.84rem; color: #1E40AF;">
                          <span style="font-size: 1.2rem;">ℹ</span>
                          <div>
                            <strong>ODC Catering Policy:</strong> ODC External Catering is for <strong>Min. 15 people</strong> (Your attendee count: <strong>${esc(countVal)}</strong>).
                          </div>
                        </div>
                      `;
                    }
                  })()}

                  <!-- ODC Catering Menu Package Selection (3 Options) -->
                  <div style="margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--border-color);">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-wrap: wrap; gap: 8px;">
                      <div>
                        <label class="form-label" style="margin-bottom: 2px; font-weight: 700; font-size: 0.92rem; color: var(--primary);">
                          Select ODC Catering Menu Package <span class="required">*</span>
                        </label>
                        <span style="font-size: 0.78rem; color: var(--text-muted);">Select one of the 3 predefined catering packages below:</span>
                      </div>
                      <span class="nav-badge badge-primary" style="font-size: 0.78rem; padding: 4px 10px; font-weight: 700;">
                        Active: ${esc(selectedPkg?.name?.split('(')[0]?.trim() || 'Option 1')}
                      </span>
                    </div>

                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; margin-bottom: 14px;">
                      ${packagesList.map(pkg => {
                        const isSelected = f.odc_package_option === pkg.id;
                        return `
                          <div class="odc-package-card ${isSelected ? 'selected' : ''}" data-onclick="ConferenceComponent.selectOdcPackage(${jsArg(index)}, ${jsArg(pkg.id)})">
                            <div>
                              <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
                                <div style="display: flex; align-items: center; gap: 8px;">
                                  <input type="radio" name="odc_package_${esc(index)}" value="${esc(pkg.id)}" ${isSelected ? 'checked' : ''} style="accent-color: var(--primary); cursor: pointer;">
                                  <strong style="font-size: 0.92rem; color: var(--text-main);">${esc(pkg.name.split('(')[0].trim())}</strong>
                                </div>
                                <span class="nav-badge ${esc(pkg.typeBadgeClass)}" style="font-size: 0.72rem; font-weight: 700;">
                                  ${esc(pkg.typeBadge)}
                                </span>
                              </div>
                              
                              <div style="background: var(--bg-subtle); border-radius: var(--radius-md); padding: 6px 10px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center;">
                                <span style="font-size: 0.76rem; color: var(--text-muted);">Rate per Plate:</span>
                                <span style="font-weight: 800; font-size: 0.95rem; color: ${esc(pkg.color)};">${esc(pkg.priceLabel)}</span>
                              </div>

                              <!-- Menu Items Breakdown -->
                              <table class="odc-menu-table">
                                <tbody>
                                  ${pkg.items.map(it => `
                                    <tr>
                                      <td class="menu-category">${esc(it.category)}</td>
                                      <td class="menu-dish" style="${it.item === '—' ? 'color: var(--text-muted); font-style: italic;' : ''}">${esc(it.item)}</td>
                                    </tr>
                                  `).join('')}
                                </tbody>
                              </table>
                            </div>

                            <div style="margin-top: 12px; padding-top: 8px; border-top: 1px solid var(--border-subtle); text-align: right;">
                              <button type="button" class="btn ${isSelected ? 'btn-primary' : 'btn-outline'} btn-sm" style="width: 100%; font-size: 0.8rem; font-weight: 600;">
                                ${isSelected ? '✓ Selected Package' : 'Select This Option'}
                              </button>
                            </div>
                          </div>
                        `;
                      }).join('')}
                    </div>

                    <!-- Fixed Transportation Cost & Live Billing Summary -->
                    <div style="background: linear-gradient(135deg, #FEF3C7 0%, #FFFBEB 100%); border: 1.5px solid #F59E0B; border-radius: var(--radius-lg); padding: 14px 18px;">
                      <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
                        <div style="display: flex; align-items: center; gap: 12px;">
                                                    <div>
                            <div style="font-weight: 800; font-size: 0.94rem; color: #92400E; display: flex; align-items: center; gap: 6px;">
                              Fixed Transportation Charge: ₹3,000 + GST
                            </div>
                            <div style="font-size: 0.82rem; color: #78350F; margin-top: 2px;">
                              On total catering bill, transportation and logistics cost will be charged: <strong>₹3,000 + GST</strong>.
                            </div>
                          </div>
                        </div>

                        <div style="background: #FFFFFF; border: 1px solid #FDE68A; border-radius: var(--radius-md); padding: 8px 16px; text-align: right;">
                          <div style="font-size: 0.72rem; color: #92400E; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">Estimated Catering Total</div>
                          <div style="font-size: 1.15rem; font-weight: 800; color: #B45309; margin-top: 2px;">
                            ₹${esc(((Math.max(f.count || 10, 15) * (selectedPkg?.price || 1650)) + 3000).toLocaleString('en-IN'))}
                            <span style="font-size: 0.74rem; font-weight: 600; color: #78350F;">+ GST</span>
                          </div>
                          <div style="font-size: 0.72rem; color: #78350F; margin-top: 2px;">
                            ${(f.count || 10) <= 15 ? `(Billed for Min. 15 plates &times; ₹${esc(selectedPkg?.price || 1650)} + ₹3,000 Transport) [Attendee count: ${esc(f.count || 10)}]` : `(${esc(f.count || 10)} plates &times; ₹${esc(selectedPkg?.price || 1650)} + ₹3,000 Transport)`}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      `}
    `;
  },

  /* =========================================================================
   * STEP 4: Additional Protocol & Logistics Requirements
   * ========================================================================= */
  renderStep4() {
    const add = this.formData.additional_requirements;
    const visitorCount = (this.formData.visitor_attendees || 0) + (this.formData.other_attendees || 0);
    const foreignCount = this.formData.foreign_national_attendees || 0;
    const maxHelmets = visitorCount + foreignCount;
    const hasForeignNationals = foreignCount > 0;

    const shopOptions = ['AIT-1', 'AIT-2', 'AIT-3', 'Electronics Shop'];

    let selectedShops = [];
    if (Array.isArray(add.shop_round)) {
      selectedShops = [...add.shop_round];
    } else if (typeof add.shop_round === 'string' && add.shop_round && add.shop_round !== 'None' && add.shop_round !== 'NONE') {
      selectedShops = add.shop_round.split(',').map(s => s.trim()).filter(Boolean);
    }

    // Automatically purge AIT-2 if foreign nationals are present
    if (hasForeignNationals) {
      selectedShops = selectedShops.filter(s => s !== 'AIT-2');
      add.shop_round = selectedShops.join(', ') || 'None';
    }

    // Ensure helmet count does not exceed max allowed
    if (add.helmet_count !== undefined && add.helmet_count > maxHelmets) {
      add.helmet_count = maxHelmets;
    }

    return `
      ${this.stepHead(4, 'Protocol & logistics', 'Audio, photography, safety, shop-floor visits and welcome items for your guests.')}

      <div class="form-grid">
        <div class="form-section-label full-width"><span>Audio, photography &amp; safety</span></div>
        <div class="form-group">
          <label class="form-label">IT Sound System & PA Audio <span class="required">*</span></label>
          <select class="form-select" id="confItSoundReq" data-onchange="ConferenceComponent.toggleItSoundField(this.value)">
            <option value="0" ${!add.it_sound_system_required ? 'selected' : ''}>No</option>
            <option value="1" ${add.it_sound_system_required ? 'selected' : ''}>Yes</option>
          </select>
          <span class="form-help">PA audio system, microphones, amplifier, and speakers for the session</span>
        </div>

        <div class="form-group full-width" id="confItSoundAlertGroup" style="${add.it_sound_system_required ? '' : 'display: none;'}">
          <div style="background-color: #EFF6FF; border: 1.5px solid #3B82F6; border-radius: var(--radius-md); padding: 12px 16px; display: flex; align-items: center; gap: 12px;">
                        <div>
              <strong style="color: #1E40AF; font-size: 0.88rem;">Automated IT Team Email Notification:</strong>
              <div style="font-size: 0.82rem; color: #1E3A8A; margin-top: 2px;">
                When this booking is submitted with <strong>IT Sound System = Yes</strong>, an automated email notification will be dispatched to the <strong>IT & AV Support Team</strong> for equipment setup and audio testing prior to the meeting.
              </div>
            </div>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Photographer</label>
          <select class="form-select" id="confPhotographer">
            <option value="NOT_REQUIRED" ${add.photographer_type === 'NOT_REQUIRED' ? 'selected' : ''}>Not Required</option>
            <option value="Admin Photographer" ${['Admin Photographer', 'ADMIN_PHOTOGRAPHER', 'INTERNAL'].includes(add.photographer_type) ? 'selected' : ''}>Admin Photographer</option>
            <option value="Professional Photographer" ${['Professional Photographer', 'PROFESSIONAL_PHOTOGRAPHER', 'EXTERNAL'].includes(add.photographer_type) ? 'selected' : ''}>Professional Photographer</option>
          </select>
        </div>

        <div class="form-group">
          <label class="form-label">Safety Helmets Count (Visitors & Foreign Nationals)</label>
          <input type="number" min="0" max="${esc(maxHelmets)}" class="form-input" id="confHelmets" 
                 value="${add.helmet_count !== undefined ? esc(Math.min(add.helmet_count, maxHelmets)) : esc(maxHelmets)}"
                 data-oninput="ConferenceComponent.validateHelmetsInput(this)">
          <span class="form-help">Safety helmets for non-internal guests (Max allowed: <strong>${esc(maxHelmets)}</strong> [${esc(visitorCount)} Visitors / other guests + ${esc(foreignCount)} Foreign Nationals])</span>
        </div>

        <!-- Shop Floor Round Multi-Select -->
        <div class="form-group full-width shop-panel">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 8px;">
            <div>
              <label class="form-label" style="margin-bottom: 2px; font-weight: 700;">Shop Floor Round (Multi-Select)</label>
              <span style="font-size: 0.78rem; color: var(--text-muted);">Select one or multiple manufacturing shops for the delegation round</span>
            </div>
            <div style="display: flex; gap: 8px;">
              <button type="button" class="btn btn-outline btn-sm" data-onclick="ConferenceComponent.selectAllShops(true)">Select All Available</button>
              <button type="button" class="btn btn-outline btn-sm" data-onclick="ConferenceComponent.selectAllShops(false)">Clear All</button>
            </div>
          </div>

          ${hasForeignNationals ? `
            <div style="background-color: #FEF2F2; border: 1px solid #FECACA; border-radius: var(--radius-md); padding: 10px 14px; margin-bottom: 12px; font-size: 0.82rem; color: #991B1B; display: flex; align-items: center; gap: 8px;">
                            <div>
                <strong>Security Policy Restriction:</strong> <strong>AIT-2</strong> is disabled because foreign nationals are attending (<strong>${esc(foreignCount)} Foreign National${foreignCount > 1 ? 's' : ''}</strong>). Non-Indian visitors are strictly prohibited from entering AIT-2.
              </div>
            </div>
          ` : ''}

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px;">
            ${shopOptions.map(shopId => {
              const isAIT2 = shopId === 'AIT-2';
              const isDisabled = isAIT2 && hasForeignNationals;
              const isChecked = selectedShops.includes(shopId) && !isDisabled;

              return `
                <div class="shop-round-card ${isChecked ? 'selected' : ''} ${isDisabled ? 'disabled' : ''}" style="--i:${esc(shopOptions.indexOf(shopId))}"
                     data-onclick="if(!${esc(isDisabled)}) ConferenceComponent.toggleShopCard(${jsArg(shopId)})">
                  <input type="checkbox" name="confShopRoundCheckbox" value="${esc(shopId)}" ${isChecked ? 'checked' : ''} ${isDisabled ? 'disabled' : ''} 
                         style="width: 16px; height: 16px; cursor: ${isDisabled ? 'not-allowed' : 'pointer'};"
                         data-onclick="event.stopPropagation();"
                         data-onchange="ConferenceComponent.handleShopCheckboxChange()">
                  <span style="font-weight: 700; font-size: 0.95rem; color: ${isDisabled ? 'var(--text-muted)' : esc((isChecked ? 'var(--primary)' : 'var(--text-main)'))}; display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    ${esc(shopId)}
                    ${isDisabled ? '<span class="nav-badge badge-danger" style="font-size: 0.65rem; padding: 1px 6px;">Restricted for Non-Indians</span>' : ''}
                  </span>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <div class="form-section-label full-width"><span>Mementos &amp; welcome items</span></div>
        <div class="form-group">
          <label class="form-label">Memento</label>
          <select class="form-select" id="confMemento">
            <option value="None" ${!add.memento_option || add.memento_option === 'NONE' || add.memento_option === 'None' ? 'selected' : ''}>None</option>
            <option value="SSC 3D Printed Emblem Plaque" ${add.memento_option === 'SSC 3D Printed Emblem Plaque' || add.memento_option === 'OPTION_1' ? 'selected' : ''}>SSC 3D Printed Emblem Plaque</option>
            <option value="SSC Wooden Emblem Plaque" ${add.memento_option === 'SSC Wooden Emblem Plaque' || add.memento_option === 'OPTION_2' ? 'selected' : ''}>SSC Wooden Emblem Plaque</option>
          </select>
        </div>

        <div class="form-group">
          <label class="form-label">Tree Plantation Certificate</label>
          <select class="form-select" id="confTreeReq" data-onchange="ConferenceComponent.toggleTreeField(this.value)">
            <option value="0" ${!add.tree_certificate_required ? 'selected' : ''}>No</option>
            <option value="1" ${add.tree_certificate_required ? 'selected' : ''}>Yes</option>
          </select>
        </div>

        <div class="form-group" id="confTreeNameGroup" style="${add.tree_certificate_required ? '' : 'display: none;'}">
          <label class="form-label">Name & desingation to be Written on Certificate/book <span class="required">*</span></label>
          <input type="text" class="form-input" id="confTreeName" placeholder="Enter recipient name & designation (e.g. Mr. John Doe - VP Operations)" value="${esc(add.tree_certificate_name || '')}">
          <span class="form-help">Specify recipient name and designation to be inscribed on the Certificate / Book</span>
        </div>

        <div class="form-group">
          <label class="form-label">Visitor Book</label>
          <select class="form-select" id="confVisitorBookReq" data-onchange="ConferenceComponent.toggleVisitorBookField(this.value)">
            <option value="0" ${!add.visitor_book_required ? 'selected' : ''}>No</option>
            <option value="1" ${add.visitor_book_required ? 'selected' : ''}>Yes</option>
          </select>
        </div>

        <div class="form-group" id="confVisitorBookNameGroup" style="${add.visitor_book_required ? '' : 'display: none;'}">
          <label class="form-label">Name & desingation to be Written on Certificate/book <span class="required">*</span></label>
          <input type="text" class="form-input" id="confVisitorBookName" placeholder="Enter dignitary / guest name & designation (e.g. Mr. John Doe - VP Operations)" value="${esc(add.visitor_book_name || '')}">
          <span class="form-help">Specify guest/dignitary name and designation to be recorded in the official Visitor Book / Certificate</span>
        </div>

        <div class="form-group">
          <label class="form-label">Bouquet</label>
          <select class="form-select" id="confBouquetReq" data-onchange="ConferenceComponent.toggleBouquetField(this.value)">
            <option value="0" ${!add.bouquet_required ? 'selected' : ''}>No</option>
            <option value="1" ${add.bouquet_required ? 'selected' : ''}>Yes</option>
          </select>
          <span class="form-help">Flower bouquet for welcoming guests / dignitaries</span>
        </div>

        <div class="form-group" id="confBouquetCountGroup" style="${add.bouquet_required ? '' : 'display: none;'}">
          <label class="form-label">Bouquet Quantity (Nos.) <span class="required">*</span></label>
          <input type="number" min="1" max="50" class="form-input" id="confBouquetCount" placeholder="e.g. 1" value="${esc(add.bouquet_count || 1)}">
          <span class="form-help">Specify number of welcome flower bouquets required</span>
        </div>

        <div class="form-group" id="confBouquetTypeGroup" style="${add.bouquet_required ? '' : 'display: none;'}">
          <label class="form-label">Bouquet Type</label>
          <select class="form-select" id="confBouquetType">
            <option value="Standard Welcome Bouquet" ${add.bouquet_type === 'Standard Welcome Bouquet' || !add.bouquet_type ? 'selected' : ''}>Standard Welcome Bouquet</option>
            <option value="VIP Executive Floral Bouquet" ${add.bouquet_type === 'VIP Executive Floral Bouquet' ? 'selected' : ''}>VIP Executive Floral Bouquet</option>
            <option value="Special Flower Basket" ${add.bouquet_type === 'Special Flower Basket' ? 'selected' : ''}>Special Flower Basket</option>
          </select>
        </div>
      </div>
    `;
  },

  validateHelmetsInput(input) {
    const visitorCount = (this.formData.visitor_attendees || 0) + (this.formData.other_attendees || 0);
    const foreignCount = this.formData.foreign_national_attendees || 0;
    const maxHelmets = visitorCount + foreignCount;
    let val = parseInt(input.value || 0);

    if (isNaN(val) || val < 0) {
      val = 0;
      input.value = 0;
    } else if (val > maxHelmets) {
      val = maxHelmets;
      input.value = maxHelmets;
      State.showToast(`Safety helmets count cannot exceed ${maxHelmets} (sum of ${visitorCount} Visitors / other guests + ${foreignCount} Foreign Nationals).`, 'warning');
    }
    this.formData.additional_requirements.helmet_count = val;
  },

  toggleShopCard(shopId) {
    const cb = document.querySelector(`input[name="confShopRoundCheckbox"][value="${shopId}"]`);
    if (cb && !cb.disabled) {
      cb.checked = !cb.checked;
      this.handleShopCheckboxChange();
    }
  },

  handleShopCheckboxChange() {
    const checked = Array.from(document.querySelectorAll('input[name="confShopRoundCheckbox"]:checked')).map(cb => cb.value);
    const hasForeign = (this.formData.foreign_national_attendees || 0) > 0;
    const finalShops = hasForeign ? checked.filter(s => s !== 'AIT-2') : checked;
    this.formData.additional_requirements.shop_round = finalShops.join(', ') || 'None';
    
    // Update card styling
    document.querySelectorAll('.shop-round-card').forEach(card => {
      const cb = card.querySelector('input[type="checkbox"]');
      if (cb && cb.checked) {
        card.classList.add('selected');
      } else if (cb && !cb.disabled) {
        card.classList.remove('selected');
      }
    });
  },

  selectAllShops(selectAll = true) {
    const hasForeign = (this.formData.foreign_national_attendees || 0) > 0;
    document.querySelectorAll('input[name="confShopRoundCheckbox"]').forEach(cb => {
      if (!cb.disabled) {
        cb.checked = selectAll;
      }
    });
    this.handleShopCheckboxChange();
  },

  /* =========================================================================
   * STEP 5: Review & Confirm Booking
   * ========================================================================= */
  renderStep5() {
    const f = this.formData;
    const add = f.additional_requirements;
    const dept = State.departments.find(d => d.id == f.department_id) || { department_name: 'General' };

    return `
      ${this.stepHead(5, 'Review & confirm booking', 'Check everything below, then submit to Admin for confirmation.')}

      <div class="review-hero">
        <div class="review-tile"><span>Room</span><strong>${esc(f.conference_room_name || '-')}</strong></div>
        <div class="review-tile"><span>Date</span><strong>${esc(State.formatDate(f.request_date))}</strong></div>
        <div class="review-tile"><span>Time</span><strong>${esc(f.start_time)} &ndash; ${esc(f.end_time)}</strong></div>
        <div class="review-tile"><span>Attendees</span><strong>${esc(f.total_attendees)}</strong></div>
      </div>

      <div class="review-sections">
        <!-- Meeting & Room Info Box -->
        <div class="detail-section">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <div class="detail-section-title">Meeting & Room Details</div>
            <button class="btn btn-outline btn-sm" data-onclick="ConferenceComponent.goToStep(1)">Edit</button>
          </div>
          <div class="detail-grid">
            <div class="detail-item"><span class="detail-label">Title</span><span class="detail-value">${esc(f.meeting_title || 'Untitled Meeting')}</span></div>
            <div class="detail-item"><span class="detail-label">Room</span><span class="detail-value">${esc(f.conference_room_name)}</span></div>
            <div class="detail-item"><span class="detail-label">Date</span><span class="detail-value">${esc(State.formatDate(f.request_date))}</span></div>
            <div class="detail-item"><span class="detail-label">Time</span><span class="detail-value">${esc(f.start_time)} - ${esc(f.end_time)}</span></div>
            <div class="detail-item"><span class="detail-label">Department</span><span class="detail-value">${esc(dept.department_name)}</span></div>
            <div class="detail-item"><span class="detail-label">Project Code / Debit Code</span><span class="detail-value">${esc(f.project_code || 'N/A')}</span></div>
          </div>
        </div>

        <!-- Attendees Box -->
        <div class="detail-section">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <div class="detail-section-title">Attendees Breakdown</div>
            <button class="btn btn-outline btn-sm" data-onclick="ConferenceComponent.goToStep(1)">Edit</button>
          </div>
          <div class="detail-grid">
            <div class="detail-item"><span class="detail-label">Total Attendees</span><span class="detail-value">${esc(f.total_attendees)} (L&T Team: ${esc(f.internal_attendees)}, Customer: ${esc(f.customer_attendees || 0)}, Visitors: ${esc(f.visitor_attendees)}, Other than customers: ${esc(f.other_attendees || 0)}, Foreign: ${esc(f.foreign_national_attendees)})</span></div>
            <div class="detail-item"><span class="detail-label">Name Tallies with Designation</span><span class="detail-value" style="white-space: pre-line; font-size: 0.8rem;">${esc(f.name_tallies || 'None provided')}</span></div>
          </div>
        </div>

        <!-- Services & Food Box -->
        <div class="detail-section">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <div class="detail-section-title">Pantry Services & Catering</div>
            <button class="btn btn-outline btn-sm" data-onclick="ConferenceComponent.goToStep(2)">Edit</button>
          </div>
          <div class="detail-grid">
            <div class="detail-item"><span class="detail-label">Pantry Services</span><span class="detail-value">${(() => {
              const items = [];
              (this.pantryCatalog || []).forEach(item => {
                const qty = f.pantry_services?.[item.item_key] || 0;
                if (qty > 0) {
                  const at = item.is_beverage && this.servingTime(0) ? ' @ ' + this.servingTime(0) : '';
                  items.push(`${esc(qty)}x ${esc(item.display_name)}${esc(at)}`);
                }
              });
              (f.extra_servings || []).forEach((extra, n) => {
                (this.pantryCatalog || []).forEach(item => {
                  const qty = extra.items?.[item.item_key] || 0;
                  if (qty > 0) items.push(`Serving ${esc(n + 2)} @ ${esc(extra.time)}: ${esc(qty)}\u00d7 ${esc(item.display_name)}`);
                });
              });
              if (f.other_service_description) items.push(`Other: ${esc(f.other_service_description)}`);
              const list = items.length > 0 ? items : f.services;
              return list.length > 0 ? `<span class="review-chips">${list.map(i => `<span class="review-chip">${esc(i.replace(/^(\d+)x /, '$1\u00d7 '))}</span>`).join('')}</span>` : 'None requested';
            })()}</span></div>
            <div class="detail-item"><span class="detail-label">Food Arrangements</span><span class="detail-value">${f.food_arrangements.length > 0 ? f.food_arrangements.map(m => {
              if (m.meal_type === 'BREAKFAST') {
                return `Breakfast [${esc(m.breakfast_location || 'Working Breakfast')}] (${esc(m.count)} count @ ${esc(m.time_to_serve)})`;
              }
              if (m.source === 'ODC') {
                const packagesList = ConferenceComponent.getOdcPackages();
                const pkg = packagesList.find(p => p.id === m.odc_package_option) || packagesList[0];
                const estTotal = (Math.max(m.count || 0, 15)) * pkg.price + 3000;
                return `<strong>${esc(m.meal_type)} (ODC External Catering)</strong>: ${esc(pkg.name.split('(')[0].trim())} (${esc(m.count)} count @ ${esc(m.time_to_serve)}) &bull; Transportation: ₹3,000 + GST [Est Total: ₹${esc(estTotal.toLocaleString('en-IN'))} + GST]`;
              }
              return `${esc(m.meal_type)} (${esc(m.count)} ${esc(m.food_type)}, ${esc(m.cuisine || 'Catering')} @ ${esc(m.time_to_serve)}) [In-house Dining]`;
            }).join('<br>') : 'No meal requested'}</span></div>
          </div>
        </div>

        <!-- Additional Requirements Box -->
        <div class="detail-section">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <div class="detail-section-title">Additional Logistics & Mementos</div>
            <button class="btn btn-outline btn-sm" data-onclick="ConferenceComponent.goToStep(4)">Edit</button>
          </div>
          <div class="detail-grid">
            <div class="detail-item"><span class="detail-label">IT Sound System</span><span class="detail-value">${add.it_sound_system_required ? '<span class="nav-badge badge-primary">Yes (Email to IT Team)</span>' : 'No'}</span></div>
            <div class="detail-item"><span class="detail-label">Photographer</span><span class="detail-value">${esc(add.photographer_type?.replace(/_/g, ' ') || 'None')}</span></div>
            <div class="detail-item"><span class="detail-label">Safety Helmets (Visitors & Foreign)</span><span class="detail-value">${esc(add.helmet_count || 0)} Helmets</span></div>
            <div class="detail-item"><span class="detail-label">Shop Round</span><span class="detail-value">${esc(add.shop_round || 'None')}</span></div>
            <div class="detail-item"><span class="detail-label">Memento</span><span class="detail-value">${esc(add.memento_option || 'None')}</span></div>
            <div class="detail-item"><span class="detail-label">Tree Plantation Cert</span><span class="detail-value">${add.tree_certificate_required ? esc((add.tree_certificate_name ? 'Yes (' + add.tree_certificate_name + ')' : 'Yes')) : 'No'}</span></div>
            <div class="detail-item"><span class="detail-label">Visitor Book</span><span class="detail-value">${add.visitor_book_required ? esc((add.visitor_book_name ? 'Yes (' + add.visitor_book_name + ')' : 'Yes')) : 'No'}</span></div>
            <div class="detail-item"><span class="detail-label">Bouquet</span><span class="detail-value">${add.bouquet_required ? `Yes (${esc(add.bouquet_count || 1)} Nos. - ${esc(add.bouquet_type || 'Standard Welcome Bouquet')})` : 'No'}</span></div>
          </div>
        </div>
      </div>
    `;
  },

  toggleOdcApproval(index) {
    if (this.formData.food_arrangements[index]) {
      const meal = this.formData.food_arrangements[index];
      meal.odc_min_count_approved = !meal.odc_min_count_approved;
      this.render();
      if (meal.odc_min_count_approved) {
        State.showToast(`Approved minimum 15 people billing for Meal #${index + 1}. (Attendee count remains ${meal.count})`, 'success');
      } else {
        State.showToast(`Approval removed for Meal #${index + 1}.`, 'info');
      }
    }
  },

  addMealArrangement() {
    this.formData.food_arrangements.push({
      meal_type: 'LUNCH',
      breakfast_location: 'Working Breakfast',
      source: 'INHOUSE',
      count: this.formData.total_attendees || 10,
      food_type: 'VEG',
      cuisine: 'North Indian Executive Thali',
      time_to_serve: '13:00',
      odc_package_option: null,
      transportation_cost: 0
    });
    this.render();
  },

  removeMealArrangement(index) {
    this.formData.food_arrangements.splice(index, 1);
    this.render();
  },

  selectOdcPackage(index, packageId) {
    if (this.formData.food_arrangements[index]) {
      const meal = this.formData.food_arrangements[index];
      const packagesList = this.getOdcPackages();
      const pkg = packagesList.find(p => p.id === packageId) || packagesList[0];
      meal.odc_package_option = packageId;
      meal.food_type = pkg.foodType;
      meal.cuisine = pkg.shortName;
      meal.transportation_cost = ODC_TRANSPORTATION_COST;
      this.render();
      State.showToast(`Selected ${pkg.name.split('(')[0].trim()} for Meal #${index + 1}.`, 'success');
    }
  },

  updateMealField(index, field, value) {
    if (this.formData.food_arrangements[index]) {
      const meal = this.formData.food_arrangements[index];
      meal[field] = value;

      if (field === 'count') {
        this.render();
        return;
      }

      if (field === 'meal_type') {
        if (value === 'BREAKFAST') {
          if (!meal.breakfast_location) {
            meal.breakfast_location = 'Working Breakfast';
          }
          const t = meal.time_to_serve;
          if (!t || t < '08:00' || t > '10:00') {
            meal.time_to_serve = '08:30';
          }
        }
        this.render();
      } else if (field === 'source') {
        if (value === 'ODC') {
          if (!meal.odc_package_option) {
            meal.odc_package_option = 'OPTION_1';
          }
          const packagesList = this.getOdcPackages();
          const pkg = packagesList.find(p => p.id === meal.odc_package_option) || packagesList[0];
          meal.food_type = pkg.foodType;
          meal.cuisine = pkg.shortName;
          meal.transportation_cost = ODC_TRANSPORTATION_COST;
        } else {
          meal.odc_package_option = null;
          meal.food_type = 'VEG';
          meal.cuisine = 'North Indian Executive Thali';
          meal.transportation_cost = 0;
        }
        this.render();
      }
    }
  },

  updateMealTime(index, value) {
    if (this.formData.food_arrangements[index]) {
      const meal = this.formData.food_arrangements[index];
      if (meal.meal_type === 'BREAKFAST') {
        if (value < '08:00' || value > '10:00') {
          State.showToast('Breakfast time to serve must be between 08:00 AM and 10:00 AM.', 'warning');
          if (value < '08:00') value = '08:00';
          if (value > '10:00') value = '10:00';
        }
      }
      meal.time_to_serve = value;
      const input = document.getElementById(`conf_meal_time_${index}`);
      if (input) input.value = value;
    }
  },

  toggleItSoundField(val) {
    const req = val === '1';
    this.formData.additional_requirements.it_sound_system_required = req;
    const el = document.getElementById('confItSoundAlertGroup');
    if (el) {
      el.style.display = req ? 'block' : 'none';
    }
  },

  toggleTreeField(val) {
    const req = val === '1';
    this.formData.additional_requirements.tree_certificate_required = req;
    const el = document.getElementById('confTreeNameGroup');
    if (el) {
      el.style.display = req ? 'block' : 'none';
      if (req) {
        const input = document.getElementById('confTreeName');
        if (input && !input.value.trim()) input.focus();
      }
    }
  },

  toggleVisitorBookField(val) {
    const req = val === '1';
    this.formData.additional_requirements.visitor_book_required = req;
    const el = document.getElementById('confVisitorBookNameGroup');
    if (el) {
      el.style.display = req ? 'block' : 'none';
      if (req) {
        const input = document.getElementById('confVisitorBookName');
        if (input && !input.value.trim()) input.focus();
      }
    }
  },

  toggleBouquetField(val) {
    const req = val === '1';
    this.formData.additional_requirements.bouquet_required = req;
    const cntEl = document.getElementById('confBouquetCountGroup');
    const typeEl = document.getElementById('confBouquetTypeGroup');
    if (cntEl) cntEl.style.display = req ? 'block' : 'none';
    if (typeEl) typeEl.style.display = req ? 'block' : 'none';
    if (req) {
      const cntInput = document.getElementById('confBouquetCount');
      if (cntInput && (!cntInput.value || parseInt(cntInput.value) <= 0)) {
        cntInput.value = 1;
      }
    }
  },

  goToStep(step) {
    if (step < this.currentStep || this.validateCurrentStep()) {
      this.saveStepInputs();
      this.currentStep = step;
      this.render();
    }
  },

  saveStepInputs() {
    if (this.currentStep === 1) {
      this.formData.meeting_title = document.getElementById('confTitle')?.value || '';
      this.formData.department_id = State.currentUser?.department_id || 1;
      this.formData.project_code = document.getElementById('confProjectCode')?.value || '';
      this.formData.request_date = document.getElementById('confDate')?.value || '';
      this.formData.internal_attendees = parseInt(document.getElementById('confInternalAtt')?.value || 0);
      this.formData.customer_attendees = parseInt(document.getElementById('confCustomerAtt')?.value || 0);
      this.formData.visitor_attendees = parseInt(document.getElementById('confVisitorAtt')?.value || 0);
      this.formData.other_attendees = parseInt(document.getElementById('confOtherAtt')?.value || 0);
      this.formData.foreign_national_attendees = parseInt(document.getElementById('confForeignAtt')?.value || 0);
      this.formData.total_attendees = this.formData.internal_attendees + this.formData.customer_attendees + this.formData.visitor_attendees + this.formData.other_attendees + this.formData.foreign_national_attendees;
      this.formData.name_tallies = document.getElementById('confNameTallies')?.value || '';
    } else if (this.currentStep === 2) {
      // Pantry quantities updated in place via changeStep2Qty
    } else if (this.currentStep === 3) {
      // Meal arrangements updated in place
    } else if (this.currentStep === 4) {
      const add = this.formData.additional_requirements;
      add.photographer_type = document.getElementById('confPhotographer')?.value || 'NOT_REQUIRED';
      
      const visitorCount = (this.formData.visitor_attendees || 0) + (this.formData.other_attendees || 0);
      const foreignCount = this.formData.foreign_national_attendees || 0;
      const maxHelmets = visitorCount + foreignCount;
      const rawHelmets = parseInt(document.getElementById('confHelmets')?.value || 0);
      add.helmet_count = Math.max(0, Math.min(rawHelmets, maxHelmets));
      
      add.buggy_required = false;
      add.buggy_count = 0;

      const checkedShops = Array.from(document.querySelectorAll('input[name="confShopRoundCheckbox"]:checked')).map(cb => cb.value);
      const hasForeign = foreignCount > 0;
      const finalShops = hasForeign ? checkedShops.filter(s => s !== 'AIT-2') : checkedShops;
      add.shop_round = finalShops.join(', ') || 'None';

      add.it_sound_system_required = document.getElementById('confItSoundReq')?.value === '1';
      add.memento_option = document.getElementById('confMemento')?.value || 'None';
      add.tree_certificate_required = document.getElementById('confTreeReq')?.value === '1';
      add.tree_certificate_name = document.getElementById('confTreeName')?.value || '';
      add.visitor_book_required = document.getElementById('confVisitorBookReq')?.value === '1';
      add.visitor_book_name = document.getElementById('confVisitorBookName')?.value || '';
      add.bouquet_required = document.getElementById('confBouquetReq')?.value === '1';
      add.bouquet_count = parseInt(document.getElementById('confBouquetCount')?.value) || (add.bouquet_required ? 1 : 0);
      add.bouquet_type = document.getElementById('confBouquetType')?.value || 'Standard Welcome Bouquet';
    }
  },

  validateCurrentStep() {
    this.saveStepInputs();

    if (this.currentStep === 1) {
      if (!this.formData.meeting_title.trim()) {
        State.showToast('Please enter a Meeting Title.', 'error');
        return false;
      }
      if (!this.formData.project_code || !this.formData.project_code.trim()) {
        State.showToast('Please enter a Project / Debit Code.', 'error');
        const pInput = document.getElementById('confProjectCode');
        if (pInput) pInput.focus();
        return false;
      }
      if (!this.formData.request_date) {
        State.showToast('Please choose a Date.', 'error');
        return false;
      }
      if (!this.formData.start_time || !this.formData.end_time || this.formData.start_time >= this.formData.end_time) {
        State.showToast('Please select a valid time range on the timetable.', 'error');
        return false;
      }
      if (!this.formData.conference_room_id) {
        State.showToast('Please select a Conference Room.', 'error');
        return false;
      }
      if (!this.isRoomFreeForSelection(this.formData.conference_room_id)) {
        State.showToast(`${this.formData.conference_room_name} is booked at ${this.formData.start_time} - ${this.formData.end_time}. Pick a free slot.`, 'error');
        return false;
      }
      if (this.formData.total_attendees <= 0) {
        State.showToast('At least 1 attendee must be entered.', 'error');
        return false;
      }

      // Check occupancy recommendation (both Over-Occupancy and Under-Occupancy) on Step 1 Next
      const rec = this.getOccupancyRecommendation(this.formData.total_attendees, this.formData.conference_room_id);
      if (rec && !this.isOccupancyAcknowledged()) {
        this.showOccupancySuggestionModal(rec, true);
        return false;
      }
    } else if (this.currentStep === 2) {
      // every beverage serving needs a time, and an extra serving with nothing in it is a mistake
      const mainTime = this.servingTime(0);
      if (this.getConferenceBeverageSum(0) > 0 && !mainTime) {
        State.showToast('Please enter the time of serving for the beverages (Serving 1).', 'error');
        this.activeServing = 0;
        this.render();
        return false;
      }
      for (let n = 1; n < this.servingCount(); n++) {
        if (this.getConferenceBeverageSum(n) === 0) {
          State.showToast(`Serving ${n + 1} has no beverages. Add some, or remove that serving.`, 'error');
          this.activeServing = n;
          this.render();
          return false;
        }
        if (!this.servingTime(n)) {
          State.showToast(`Please enter the time of serving for Serving ${n + 1}.`, 'error');
          this.activeServing = n;
          this.render();
          return false;
        }
      }
      if (this.formData.services.includes('OTHERS') && !this.formData.other_service_description?.trim()) {
        State.showToast('Please specify the "Other" service details.', 'error');
        return false;
      }
    } else if (this.currentStep === 3) {
      for (let i = 0; i < this.formData.food_arrangements.length; i++) {
        const meal = this.formData.food_arrangements[i];
        if (meal.source === 'ODC' && (parseInt(meal.count) || 0) <= 15 && !meal.odc_min_count_approved) {
          State.showToast(`Please click the "Approve Min 15 Pax Billing" button for Meal #${i + 1} (ODC Catering) to proceed.`, 'warning');
          const card = document.getElementById(`odc_approval_card_${i}`);
          if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card.style.outline = '3px solid #EF4444';
            setTimeout(() => { card.style.outline = 'none'; }, 3000);
          }
          return false;
        }
        if (!meal.time_to_serve) {
          State.showToast(`Please specify Time to Serve for Meal #${i + 1}.`, 'error');
          return false;
        }
        if (meal.meal_type === 'BREAKFAST') {
          if (meal.time_to_serve < '08:00' || meal.time_to_serve > '10:00') {
            State.showToast(`Meal #${i + 1} (Breakfast) Time to Serve must be between 08:00 AM and 10:00 AM.`, 'error');
            return false;
          }
          if (!meal.breakfast_location) {
            meal.breakfast_location = 'Working Breakfast';
          }
        }
      }
    } else if (this.currentStep === 4) {
      const add = this.formData.additional_requirements;
      const visitorCount = (this.formData.visitor_attendees || 0) + (this.formData.other_attendees || 0);
      const foreignCount = this.formData.foreign_national_attendees || 0;
      const maxHelmets = visitorCount + foreignCount;

      if (add.helmet_count > maxHelmets) {
        State.showToast(`Safety helmets count (${add.helmet_count}) cannot exceed the sum of visitors & foreign nationals (${maxHelmets}).`, 'error');
        const hInput = document.getElementById('confHelmets');
        if (hInput) {
          hInput.value = maxHelmets;
          hInput.focus();
        }
        return false;
      }
      if (add.helmet_count < 0) {
        State.showToast('Safety helmets count cannot be negative.', 'error');
        return false;
      }
      if (add.tree_certificate_required && !add.tree_certificate_name?.trim()) {
        State.showToast('Please enter the Name & Designation to be written on Certificate/Book.', 'error');
        return false;
      }
      if (add.visitor_book_required && !add.visitor_book_name?.trim()) {
        State.showToast('Please enter the Name & Designation to be written on Certificate/Book.', 'error');
        return false;
      }
    }
    return true;
  },

  async submitBooking(isDraft = false) {
    this.saveStepInputs();

    // Perform Conflict Check before submitting
    if (!isDraft) {
      try {
        const checkRes = await API.checkConflicts({
          room_id: this.formData.conference_room_id,
          room_name: this.formData.conference_room_name,
          request_date: this.formData.request_date,
          start_time: this.formData.start_time,
          end_time: this.formData.end_time,
          attendees: this.formData.total_attendees,
          exclude_request_id: this.editRequestId || undefined,
          photographer_type: this.formData.additional_requirements.photographer_type
        });

        if (checkRes.has_conflicts && !State.isAdminManager()) {
          const msg = checkRes.conflicts[0].message;
          State.showToast(msg, 'error');
          const alertEl = document.getElementById('confConflictAlert');
          if (alertEl) {
            alertEl.style.display = 'block';
            alertEl.innerHTML = `<div class="toast-error" style="padding: 14px; border-radius: 8px;">${esc(msg)}</div>`;
          }
          return;
        }
      } catch (e) {
        console.warn(e);
      }
    }

    // Guard: Almond & Cashew only allowed if customer_attendees > 0
    if ((this.formData.customer_attendees || 0) <= 0) {
      (this.pantryCatalog || []).forEach(item => {
        if (this.isAlmondCashewItem(item.item_key, item.display_name)) {
          this.formData.pantry_services[item.item_key] = 0;
        }
      });
    }

    // Almond & Cashew follows the room; beverages carry their serving number and time
    this.syncCashewToRoom();
    const servicesList = [];
    (this.pantryCatalog || []).forEach(item => {
      const qty = this.formData.pantry_services?.[item.item_key] || 0;
      if (qty > 0) {
        servicesList.push(item.is_beverage
          ? { service_type: item.item_key, quantity: qty, serving_no: 1, serve_time: this.servingTime(0) }
          : { service_type: item.item_key, quantity: qty });
      }
    });
    (this.formData.extra_servings || []).forEach((extra, n) => {
      (this.pantryCatalog || []).forEach(item => {
        const qty = extra.items?.[item.item_key] || 0;
        if (item.is_beverage && qty > 0) {
          servicesList.push({ service_type: item.item_key, quantity: qty, serving_no: n + 2, serve_time: extra.time });
        }
      });
    });

    const payload = {
      request_type: 'CONFERENCE_ROOM',
      meeting_title: this.formData.meeting_title,
      department_id: this.formData.department_id,
      project_code: this.formData.project_code,
      request_date: this.formData.request_date,
      start_time: this.formData.start_time,
      end_time: this.formData.end_time,
      location: this.formData.conference_room_name,
      conference_room_id: this.formData.conference_room_id,
      internal_attendees: this.formData.internal_attendees,
      customer_attendees: this.formData.customer_attendees,
      visitor_attendees: this.formData.visitor_attendees,
      other_attendees: this.formData.other_attendees || 0,
      foreign_national_attendees: this.formData.foreign_national_attendees,
      total_attendees: this.formData.total_attendees,
      name_tallies: this.formData.name_tallies,
      services: servicesList,
      food_arrangements: this.formData.food_arrangements,
      additional_requirements: this.formData.additional_requirements,
      is_draft: isDraft
    };

    try {
      if (this.editRequestId) {
        const res = await API.updateRequest(this.editRequestId, payload);
        State.showToast(`Conference Room Booking ${this.editRequestNumber || ''} updated successfully!`, 'success');
        this.editRequestId = null;
        this.editRequestNumber = null;
      } else {
        const res = await API.createRequest(payload);
        State.showToast(`Conference Room Booking ${res.request_number} created successfully!`, 'success');
      }
      State.setView('my-requests');
    } catch (err) {
      State.showToast(err.message || 'Failed to save booking.', 'error');
    }
  },

  bindEvents() {
    const titleInput = document.getElementById('confTitle');
    if (titleInput) {
      titleInput.addEventListener('input', (e) => {
        this.formData.meeting_title = e.target.value;
      });
    }

    const projInput = document.getElementById('confProjectCode');
    if (projInput) {
      projInput.addEventListener('input', (e) => {
        this.formData.project_code = e.target.value;
      });
    }

    const dInput = document.getElementById('confDate');
    if (dInput) dInput.addEventListener('change', () => this.updateMultiRoomAvailability());

    // Step 1 merged attendee calculations
    const internalInput = document.getElementById('confInternalAtt');
    const customerInput = document.getElementById('confCustomerAtt');
    const visitorInput = document.getElementById('confVisitorAtt');
    const otherInput = document.getElementById('confOtherAtt');
    const foreignInput = document.getElementById('confForeignAtt');
    const totalInput = document.getElementById('confTotalAtt');

    const updateAtt = () => {
      const i = parseInt(internalInput?.value || 0);
      const c = parseInt(customerInput?.value || 0);
      const v = parseInt(visitorInput?.value || 0);
      const o = parseInt(otherInput?.value || 0);
      const f = parseInt(foreignInput?.value || 0);
      const t = i + c + v + o + f;
      if (totalInput) totalInput.value = t;
      this.formData.internal_attendees = i;
      this.formData.customer_attendees = c;
      this.formData.visitor_attendees = v;
      this.formData.other_attendees = o;
      this.formData.foreign_national_attendees = f;
      this.formData.total_attendees = t;

      // Update occupancy banner in real time
      this.updateOccupancyBannerUI();

      // Update room badges
      const rooms = State.conferenceRooms || [];
      document.querySelectorAll('.room-card-selector').forEach((card, idx) => {
        const room = rooms[idx];
        if (room) {
          const badge = card.querySelector('.nav-badge');
          if (badge) {
            const isFit = t <= room.capacity;
            badge.className = `nav-badge ${isFit ? 'badge-primary' : 'badge-danger'}`;
          }
        }
      });
    };

    if (internalInput) {
      internalInput.addEventListener('input', updateAtt);
    }
    if (customerInput) {
      customerInput.addEventListener('input', updateAtt);
    }
    if (visitorInput) {
      visitorInput.addEventListener('input', updateAtt);
    }
    if (otherInput) {
      otherInput.addEventListener('input', updateAtt);
    }
    if (foreignInput) {
      foreignInput.addEventListener('input', updateAtt);
    }

    // Nav buttons
    const prevBtn = document.getElementById('confPrevBtn');
    const nextBtn = document.getElementById('confNextBtn');
    const submitBtn = document.getElementById('confSubmitBtn');
    const draftBtn = document.getElementById('confSaveDraftBtn');

    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (this.currentStep > 1) {
          this.saveStepInputs();
          this.currentStep--;
          this.render();
        }
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (this.validateCurrentStep()) {
          this.currentStep++;
          this.render();
        }
      });
    }

    if (submitBtn) {
      submitBtn.addEventListener('click', () => this.submitBooking(false));
    }

    if (draftBtn) {
      draftBtn.addEventListener('click', () => this.submitBooking(true));
    }
  }
};
window.ConferenceComponent = ConferenceComponent;
