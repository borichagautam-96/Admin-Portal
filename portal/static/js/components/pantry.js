/**
 * Corporate Admin Services Portal - Pantry Service Request Component
 * Unified Pantry Master Integration: Beverage Quota strictly applies ONLY to beverages.
 */

const PantryComponent = {
  containerId: 'pantryView',
  pantryCatalog: [],

  formData: {
    meeting_title: '',
    department_id: '',
    project_code: '',
    request_date: '',
    location: '',
    start_time: '',
    end_time: '',
    internal_attendees: '',
    customer_attendees: '',
    visitor_attendees: '',
    other_attendees: '',
    total_attendees: '',
    pantry_services: {},
    special_instructions: ''
  },

  editRequestId: null,
  editRequestNumber: null,

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'pantry') {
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

  async fetchCatalog() {
    if (this.pantryCatalog && this.pantryCatalog.length > 0) return this.pantryCatalog;
    try {
      const items = await API.getPantryItems();
      this.pantryCatalog = items && items.length > 0 ? items : this.getDefaultCatalog();
    } catch (e) {
      this.pantryCatalog = this.getDefaultCatalog();
    }
    return this.pantryCatalog;
  },

  getDefaultCatalog() {
    return [
      { item_key: 'TEA', display_name: 'Special Tea', is_beverage: true, default_unit: 'Cups', icon: '☕' },
      { item_key: 'COFFEE', display_name: 'Filter Coffee', is_beverage: true, default_unit: 'Cups', icon: '☕' },
      { item_key: 'GREEN_TEA', display_name: 'Green Tea', is_beverage: true, default_unit: 'Cups', icon: '🍵' },
      { item_key: 'WATER_BOTTLE', display_name: 'Mineral Water (250ml)', is_beverage: true, default_unit: 'Bottles', icon: '💧' },
      { item_key: 'COOKIES', display_name: 'Assorted Cookies / Biscuits', is_beverage: false, default_unit: 'Packets', icon: '🍪' },
      { item_key: 'ALMOND_CASHEW', display_name: 'Roasted Almonds & Cashews', is_beverage: false, default_unit: 'Bowls', icon: '🥜' }
    ];
  },

  getBeverageSum() {
    let sum = 0;
    (this.pantryCatalog || []).forEach(item => {
      if (item.is_beverage) {
        sum += (parseInt(this.formData.pantry_services[item.item_key]) || 0);
      }
    });
    return sum;
  },

  isAlmondCashewItem(itemKey, displayName) {
    const text = (String(itemKey || '') + ' ' + String(displayName || '')).toUpperCase();
    return text.includes('ALMOND') || text.includes('CASHEW') || text.includes('DRY_FRUIT') || text.includes('DRY FRUIT');
  },

  // asCopy: fill the form from an earlier request but start a NEW one ("Book again").
  loadForEdit(req, asCopy = false) {
    this.editRequestId = asCopy ? null : req.id;
    this.editRequestNumber = asCopy ? null : req.request_number;
    const pr = req.pantry_request || {};
    const srvs = req.pantry_services || [];

    this.formData = {
      meeting_title: req.meeting_title || '',
      department_id: req.department_id || 1,
      project_code: req.project_code || '',
      request_date: req.request_date,
      location: req.location || pr.location || 'Central Atrium',
      start_time: req.start_time || '11:00',
      end_time: req.end_time || '12:00',
      internal_attendees: pr.internal_attendees || req.internal_attendees || 0,
      customer_attendees: pr.customer_attendees || req.customer_attendees || 0,
      visitor_attendees: pr.visitor_attendees || req.visitor_attendees || 0,
      other_attendees: pr.other_attendees || req.other_attendees || 0,
      total_attendees: pr.total_attendees || req.total_attendees || 1,
      tea_serving_time: pr.tea_serving_time || req.start_time || '11:00',
      tea_frequency: pr.tea_frequency || 1,
      pantry_services: {},
      special_instructions: pr.special_instructions || ''
    };

    srvs.forEach(s => {
      this.formData.pantry_services[s.service_type] = s.quantity;
    });

    if (asCopy) {
      this.formData.request_date = State.todayKey();
      this._keepForm = true;
    }
    State.setView('pantry');
  },

  resetForm() {
    this.editRequestId = null;
    this.editRequestNumber = null;

    this.formData = {
      meeting_title: '',
      department_id: State.currentUser?.department_id || 1,
      project_code: '',
      request_date: '',
      location: '',
      start_time: '',
      end_time: '',
      internal_attendees: '',
      customer_attendees: '',
      visitor_attendees: '',
      other_attendees: '',
      total_attendees: '',
      tea_serving_time: '',
      tea_frequency: 1,
      pantry_services: {},
      special_instructions: ''
    };
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    await this.fetchCatalog();

    const f = this.formData;
    const locations = State.locations && State.locations.length > 0 
      ? State.locations.filter(l => l.is_active !== 0) 
      : [{ name: 'Central Atrium' }, { name: 'Employee Cafeteria' }, { name: 'Executive Boardroom' }];

    const bevSum = this.getBeverageSum();
    const totalAtt = f.total_attendees || 1;
    const remaining = Math.max(0, totalAtt - bevSum);
    const percent = Math.min(100, Math.round((bevSum / totalAtt) * 100));

    const beverages = this.pantryCatalog.filter(i => i.is_beverage);
    const snacks = this.pantryCatalog.filter(i => !i.is_beverage);

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Pantry Service Request</h1>
          <p class="page-subtitle">Order drinks and snacks for a meeting or event</p>
        </div>
      </div>

      <div class="wizard-container" style="max-width: 980px;">
        <div style="padding: 28px;">
          <!-- Basic Info -->
          <h3 style="font-size: 1.1rem; font-weight: 700; margin-bottom: 16px;">1. Event & Schedule Information</h3>
          <div class="form-grid">
            <div class="form-group full-width">
              <label class="form-label">Meeting Title / Purpose <span class="required">*</span></label>
              <input type="text" class="form-input" id="panTitle" placeholder="e.g. Quarterly Budget Committee Refreshments" value="${esc(f.meeting_title || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">Project Code / Debit Code <span class="required">*</span></label>
              <input type="text" class="form-input" id="panProjectCode" placeholder="e.g. FIN-AUDIT-26" value="${esc(f.project_code || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">Date <span class="required">*</span></label>
              <input type="date" class="form-input" id="panDate" min="${esc(new Date().toISOString().split('T')[0])}" value="${esc(f.request_date || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">Delivery Location <span class="required">*</span></label>
              <select class="form-select" id="panLocation">
                <option value="" disabled ${!f.location ? 'selected' : ''}>Select Delivery Location...</option>
                ${locations.map(l => `<option value="${esc(l.name)}" ${l.name === f.location ? 'selected' : ''}>${esc(l.name)} ${l.code ? `(${esc(l.code)})` : ''}</option>`).join('')}
              </select>
            </div>

            <div class="form-group">
              <label class="form-label">Time From <span class="required">*</span></label>
              <input type="time" class="form-input" id="panStartTime" min="08:30" max="17:30" value="${esc(f.start_time || '')}">
              <span class="form-help">Pantry service hours: 8:30 AM to 5:30 PM</span>
            </div>

            <div class="form-group">
              <label class="form-label">Time To <span class="required">*</span></label>
              <input type="time" class="form-input" id="panEndTime" min="08:30" max="17:30" value="${esc(f.end_time || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">Time of Tea / Beverage Serving</label>
              <input type="time" class="form-input" id="panTeaTime" min="08:30" max="17:30" value="${esc(f.tea_serving_time || f.start_time || '')}">
            </div>

            <div class="form-group">
              <label class="form-label">Serving Frequency (Max to 4 times) <span class="required">*</span></label>
              <select class="form-select" id="panTeaFrequency">
                <option value="1" ${f.tea_frequency == 1 ? 'selected' : ''}>1 Time (Single Serving)</option>
                <option value="2" ${f.tea_frequency == 2 ? 'selected' : ''}>2 Times (Morning & Afternoon)</option>
                <option value="3" ${f.tea_frequency == 3 ? 'selected' : ''}>3 Times (Arrival, Mid-Session, Evening)</option>
                <option value="4" ${f.tea_frequency == 4 ? 'selected' : ''}>4 Times (Max Full-Day Coverage)</option>
              </select>
            </div>
          </div>

          <!-- Attendees -->
          <h3 style="font-size: 1.1rem; font-weight: 700; margin: 24px 0 16px 0;">2. Attendee Counts</h3>
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label">L&T Team Count</label>
              <input type="number" min="0" class="form-input" id="panInternalAtt" value="${f.internal_attendees !== undefined && f.internal_attendees !== null ? esc(f.internal_attendees) : ''}" placeholder="0">
            </div>
            <div class="form-group">
              <label class="form-label">Customer Guests</label>
              <input type="number" min="0" class="form-input" id="panCustomerAtt" value="${f.customer_attendees !== undefined && f.customer_attendees !== null && f.customer_attendees !== 0 ? esc(f.customer_attendees) : ''}" placeholder="0">
              <span class="form-help">Enables Almond & Cashew serving</span>
            </div>
            <div class="form-group">
              <label class="form-label">Visitor Guests</label>
              <input type="number" min="0" class="form-input" id="panVisitorAtt" value="${f.visitor_attendees !== undefined && f.visitor_attendees !== null ? esc(f.visitor_attendees) : ''}" placeholder="0">
            </div>
            <div class="form-group">
              <label class="form-label">Other than Customers</label>
              <input type="number" min="0" class="form-input" id="panOtherAtt" value="${f.other_attendees !== undefined && f.other_attendees !== null && f.other_attendees !== 0 ? esc(f.other_attendees) : ''}" placeholder="0">
              <span class="form-help">Guests who are neither customers nor visitors</span>
            </div>
            <div class="form-group">
              <label class="form-label">Total Attendees (Auto-calculated)</label>
              <input type="number" class="form-input" id="panTotalAtt" value="${esc(f.total_attendees || '')}" placeholder="0" readonly style="background-color: var(--bg-subtle); font-weight: 700; color: var(--primary);">
            </div>
          </div>

          <!-- Real-Time Combined Beverage Quota Meter -->
          <div id="beverageQuotaCard" style="background: linear-gradient(135deg, #F0FDF4 0%, #EFF6FF 100%); border: 1px solid #BFDBFE; border-radius: var(--radius-lg); padding: 18px 22px; margin-bottom: 24px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; flex-wrap: wrap; gap: 8px;">
              <div>
                <span style="font-weight: 700; font-size: 0.95rem; color: #1E3A8A; display: flex; align-items: center; gap: 6px;">
                  Beverage Quota Tracker (Beverages Only)
                </span>
                <span style="font-size: 0.78rem; color: var(--text-secondary); display: block; margin-top: 2px;">
                  The <strong>summation of all beverage items combined</strong> cannot exceed total attendees count. Snacks/refreshments are unrestricted.
                </span>
              </div>
              <div style="text-align: right;">
                <span id="panQuotaBadge" class="nav-badge ${bevSum >= totalAtt ? 'badge-primary' : 'badge-neutral'}" style="font-size: 0.88rem; font-weight: 700; padding: 6px 12px;">
                  Sum: <strong id="panBevSum">${esc(bevSum)}</strong> / <span id="panQuotaTotal">${esc(totalAtt)}</span> (${esc(remaining)} remaining)
                </span>
              </div>
            </div>

            <!-- Progress Bar -->
            <div style="width: 100%; height: 8px; background-color: #E2E8F0; border-radius: 4px; overflow: hidden;">
              <div id="panQuotaBar" style="height: 100%; width: ${esc(percent)}%; background: ${bevSum >= totalAtt ? '#2563EB' : '#10B981'}; transition: width 0.3s ease, background 0.3s ease;"></div>
            </div>
          </div>

          <!-- Section 3: Pantry Services & Quantities -->
          <h3 style="font-size: 1.1rem; font-weight: 700; margin: 24px 0 16px 0;">3. Pantry Services & Quantities (From Master Catalog)</h3>

          <!-- A. Beverages Grid -->
          <div style="margin-bottom: 24px;">
            <div style="font-weight: 600; font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between;">
              <span>Beverage Items (Shared Pool Quota: <strong id="panBevPoolLabel">${esc(totalAtt)} max total</strong>)</span>
              <span style="font-size: 0.76rem; color: var(--primary); font-weight: 600;">Subject to attendee quota</span>
            </div>
            <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px;">
              ${beverages.map(item => {
                const qty = f.pantry_services[item.item_key] || 0;
                return `
                  <div style="background-color: var(--bg-subtle); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 14px 18px; display: flex; align-items: center; justify-content: space-between;">
                    <div style="display: flex; align-items: center; gap: 10px;">
                      <span style="font-size: 1.3rem;">${esc(item.icon)}</span>
                      <div>
                        <div style="font-weight: 600; font-size: 0.88rem;">${esc(item.display_name)}</div>
                        <div style="font-size: 0.74rem; color: var(--text-muted);">Unit: ${esc(item.default_unit)}</div>
                      </div>
                    </div>
                    <div class="quantity-control">
                      <button class="qty-btn" data-onclick="PantryComponent.changeQty(${jsArg(item.item_key)}, -1)">&minus;</button>
                      <input type="text" class="qty-input" id="qty_${esc(item.item_key)}" value="${esc(qty)}" readonly>
                      <button class="qty-btn" data-onclick="PantryComponent.changeQty(${jsArg(item.item_key)}, 1)">&plus;</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <!-- B. Refreshments & Snacks Grid (Non-Beverage Items) -->
          <div>
            <div style="font-weight: 600; font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between;">
              <span>Refreshments & Snacks (Complimentary Accompaniments)</span>
              <span style="font-size: 0.76rem; color: #059669; font-weight: 600;">Independent Quantity (Exempt from beverage quota)</span>
            </div>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; margin-bottom: 24px;">
              ${snacks.map(item => {
                const isAlmondCashew = this.isAlmondCashewItem(item.item_key, item.display_name);
                const hasCustomers = (f.customer_attendees || 0) > 0;
                const isDisabled = isAlmondCashew && !hasCustomers;
                const qty = isDisabled ? 0 : (f.pantry_services[item.item_key] || 0);

                return `
                  <div class="pantry-item-card" id="card_${esc(item.item_key)}" style="background-color: ${isDisabled ? '#F8FAFC' : 'var(--bg-subtle)'}; border: 1px solid ${isDisabled ? '#E2E8F0' : 'var(--border-subtle)'}; border-radius: var(--radius-lg); padding: 14px 18px; display: flex; align-items: center; justify-content: space-between; opacity: ${isDisabled ? '0.7' : '1'}; transition: all 0.2s ease;">
                    <div style="display: flex; align-items: center; gap: 10px;">
                      <span style="font-size: 1.3rem;">${esc(item.icon)}</span>
                      <div>
                        <div style="font-weight: 600; font-size: 0.88rem; display: flex; align-items: center; gap: 6px;">
                          ${esc(item.display_name)}
                          ${isAlmondCashew ? (hasCustomers ? '<span class="nav-badge" style="background:#ECFDF5; color:#065F46; font-size:0.68rem; padding:2px 6px;">Customer Guests</span>' : '<span class="nav-badge" style="background:#FEF2F2; color:#991B1B; font-size:0.68rem; padding:2px 6px;">Customer Only</span>') : ''}
                        </div>
                        <div style="font-size: 0.74rem; color: var(--text-muted);">
                          Unit: ${esc(item.default_unit)}
                          ${isDisabled ? '<span style="color: #DC2626; display: block; font-weight: 500; font-size: 0.72rem;">(Enter Customer Guests count above to activate)</span>' : ''}
                        </div>
                      </div>
                    </div>
                    <div class="quantity-control">
                      <button class="qty-btn" ${isDisabled ? 'disabled style="cursor:not-allowed; opacity:0.4;"' : ''} data-onclick="PantryComponent.changeQty(${jsArg(item.item_key)}, -1)">&minus;</button>
                      <input type="text" class="qty-input" id="qty_${esc(item.item_key)}" value="${esc(qty)}" readonly ${isDisabled ? 'style="color:#94A3B8;"' : ''}>
                      <button class="qty-btn" ${isDisabled ? 'disabled style="cursor:not-allowed; opacity:0.4;"' : ''} data-onclick="PantryComponent.changeQty(${jsArg(item.item_key)}, 1)">&plus;</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Special Instructions -->
          <div class="form-group full-width">
            <label class="form-label">Special Instructions & Dietary Preferences</label>
            <textarea class="form-textarea" id="panInstructions" placeholder="e.g. Provide sugar-free cookies, decaf coffee options, extra napkins">${esc(f.special_instructions || '')}</textarea>
          </div>
        </div>

        <div class="wizard-footer">
          <button class="btn btn-secondary" data-onclick="State.setView('dashboard')">Cancel</button>
          <div style="display: flex; gap: 12px;">
            <button class="btn btn-outline" id="panDraftBtn">Save as Draft</button>
            <button class="btn btn-success btn-lg" id="panSubmitBtn">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
              Submit Pantry Request
            </button>
          </div>
        </div>
      </div>
    `;

    this.bindEvents();
  },

  updateQuotaUI() {
    const bevSum = this.getBeverageSum();
    const totalAtt = this.formData.total_attendees || 1;
    const remaining = Math.max(0, totalAtt - bevSum);
    const percent = Math.min(100, Math.round((bevSum / totalAtt) * 100));

    const sumEl = document.getElementById('panBevSum');
    const totalEl = document.getElementById('panQuotaTotal');
    const badgeEl = document.getElementById('panQuotaBadge');
    const barEl = document.getElementById('panQuotaBar');
    const poolLabel = document.getElementById('panBevPoolLabel');

    if (sumEl) sumEl.textContent = bevSum;
    if (totalEl) totalEl.textContent = totalAtt;
    if (poolLabel) poolLabel.textContent = `${totalAtt} max total`;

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

  changeQty(key, delta) {
    this.saveInputs();
    const itemDef = (this.pantryCatalog || []).find(i => i.item_key === key);
    const current = this.formData.pantry_services[key] || 0;
    const totalAtt = this.formData.total_attendees || 1;

    // Check Almond & Cashew Customer Only rule
    if (this.isAlmondCashewItem(key, itemDef?.display_name) && delta > 0) {
      const customerCount = this.formData.customer_attendees || 0;
      if (customerCount <= 0) {
        State.showToast(
          'Almond & Cashew is served strictly to Customer Guests. Please enter Customer Guests count above to activate.',
          'warning'
        );
        return;
      }
    }

    // Strict check ONLY for beverages
    if (itemDef?.is_beverage && delta > 0) {
      const currentBevSum = this.getBeverageSum();
      if (currentBevSum + delta > totalAtt) {
        State.showToast(
          `Total beverages combined (${currentBevSum + delta}) cannot exceed the total attendees count (${totalAtt}). Snacks/refreshments are unrestricted.`,
          'warning'
        );
        return;
      }
    }

    const next = Math.max(0, current + delta);
    this.formData.pantry_services[key] = next;
    const input = document.getElementById(`qty_${key}`);
    if (input) input.value = next;

    this.updateQuotaUI();
  },

  handleAttendeesChange() {
    const internal = parseInt(document.getElementById('panInternalAtt')?.value || 0);
    const customer = parseInt(document.getElementById('panCustomerAtt')?.value || 0);
    const visitor = parseInt(document.getElementById('panVisitorAtt')?.value || 0);
    const other = parseInt(document.getElementById('panOtherAtt')?.value || 0);
    const total = Math.max(0, internal) + Math.max(0, customer) + Math.max(0, visitor) + Math.max(0, other);

    const prevCustomer = this.formData.customer_attendees || 0;
    this.formData.internal_attendees = internal;
    this.formData.customer_attendees = customer;
    this.formData.visitor_attendees = visitor;
    this.formData.other_attendees = other;
    this.formData.total_attendees = total;

    const totalInput = document.getElementById('panTotalAtt');
    if (totalInput) totalInput.value = total;

    // If customer count is 0, clear any Almond & Cashew selected
    if (customer <= 0) {
      (this.pantryCatalog || []).forEach(item => {
        if (this.isAlmondCashewItem(item.item_key, item.display_name)) {
          this.formData.pantry_services[item.item_key] = 0;
        }
      });
    }

    // If Customer count toggled between 0 and >0, re-render to activate/deactivate cards
    const customerToggled = (prevCustomer === 0 && customer > 0) || (prevCustomer > 0 && customer === 0);
    if (customerToggled) {
      this.saveInputs();
      this.render();
      const custEl = document.getElementById('panCustomerAtt');
      if (custEl) {
        custEl.focus();
        custEl.setSelectionRange(custEl.value.length, custEl.value.length);
      }
      return;
    }

    // Auto-clamp beverages summation ONLY if it exceeds the new total
    let currentBevSum = this.getBeverageSum();
    let wasAdjusted = false;

    if (currentBevSum > total) {
      const beverageItems = this.pantryCatalog.filter(i => i.is_beverage);
      while (currentBevSum > total) {
        let maxItemKey = null;
        let maxQty = 0;
        for (const itm of beverageItems) {
          const q = this.formData.pantry_services[itm.item_key] || 0;
          if (q > maxQty) {
            maxQty = q;
            maxItemKey = itm.item_key;
          }
        }
        if (!maxItemKey || maxQty === 0) break;
        this.formData.pantry_services[maxItemKey] -= 1;
        currentBevSum -= 1;
        wasAdjusted = true;
      }

      beverageItems.forEach(itm => {
        const input = document.getElementById(`qty_${itm.item_key}`);
        if (input) input.value = this.formData.pantry_services[itm.item_key] || 0;
      });
    }

    if (wasAdjusted) {
      State.showToast(`Beverages combined sum auto-adjusted to match new attendee limit (${total}).`, 'info');
    }

    this.updateQuotaUI();
  },

  saveInputs() {
    this.formData.meeting_title = document.getElementById('panTitle')?.value || '';
    this.formData.department_id = State.currentUser?.department_id || 1;
    this.formData.project_code = document.getElementById('panProjectCode')?.value || '';
    this.formData.request_date = document.getElementById('panDate')?.value || '';
    this.formData.location = document.getElementById('panLocation')?.value || 'Central Atrium';
    this.formData.start_time = document.getElementById('panStartTime')?.value || '11:00';
    this.formData.end_time = document.getElementById('panEndTime')?.value || '12:00';
    this.formData.tea_serving_time = document.getElementById('panTeaTime')?.value || '';
    this.formData.tea_frequency = parseInt(document.getElementById('panTeaFrequency')?.value || 1);
    this.formData.internal_attendees = parseInt(document.getElementById('panInternalAtt')?.value || 0);
    this.formData.customer_attendees = parseInt(document.getElementById('panCustomerAtt')?.value || 0);
    this.formData.visitor_attendees = parseInt(document.getElementById('panVisitorAtt')?.value || 0);
    this.formData.other_attendees = parseInt(document.getElementById('panOtherAtt')?.value || 0);
    this.formData.total_attendees = this.formData.internal_attendees + this.formData.customer_attendees + this.formData.visitor_attendees + this.formData.other_attendees;
    this.formData.special_instructions = document.getElementById('panInstructions')?.value || '';
  },

  async submitRequest(isDraft = false) {
    this.saveInputs();

    if (!this.formData.meeting_title.trim()) {
      State.showToast('Please enter a Meeting Title.', 'error');
      return;
    }
    if (!this.formData.project_code || !this.formData.project_code.trim()) {
      State.showToast('Please enter a Project / Debit Code.', 'error');
      const pInput = document.getElementById('panProjectCode');
      if (pInput) pInput.focus();
      return;
    }
    if (!this.formData.request_date) {
      State.showToast('Please select a Date.', 'error');
      return;
    }
    // Pantry service runs 08:30-17:30 only (the server checks the same)
    const OPEN = '08:30', CLOSE = '17:30';
    if (this.formData.start_time < OPEN || this.formData.end_time > CLOSE) {
      State.showToast('Pantry service is available only between 8:30 AM and 5:30 PM.', 'error');
      return;
    }
    if (this.formData.start_time >= this.formData.end_time) {
      State.showToast('End time must be after Start time.', 'error');
      return;
    }
    const teaTime = this.formData.tea_serving_time;
    if (teaTime && (teaTime < OPEN || teaTime > CLOSE)) {
      State.showToast('Tea / beverage serving must be between 8:30 AM and 5:30 PM.', 'error');
      return;
    }
    if (this.formData.total_attendees <= 0) {
      State.showToast('Please enter at least 1 attendee.', 'error');
      return;
    }

    // Guard: Almond & Cashew only allowed if customer_attendees > 0
    if ((this.formData.customer_attendees || 0) <= 0) {
      (this.pantryCatalog || []).forEach(item => {
        if (this.isAlmondCashewItem(item.item_key, item.display_name)) {
          this.formData.pantry_services[item.item_key] = 0;
        }
      });
    }

    // Build pantry services array strictly from catalog items
    const servicesArray = [];
    (this.pantryCatalog || []).forEach(item => {
      const qty = this.formData.pantry_services[item.item_key] || 0;
      if (qty > 0) {
        servicesArray.push({ service_type: item.item_key, quantity: qty });
      }
    });

    if (servicesArray.length === 0 && !isDraft) {
      State.showToast('Please select at least one beverage or refreshment item.', 'error');
      return;
    }

    // Combined Beverage Sum Guardrail strictly for beverages
    const bevSum = this.getBeverageSum();
    if (bevSum > this.formData.total_attendees) {
      State.showToast(
        `Total combined beverages (${bevSum}) cannot exceed total attendees count (${this.formData.total_attendees}).`,
        'error'
      );
      return;
    }

    const payload = {
      request_type: 'PANTRY',
      meeting_title: this.formData.meeting_title,
      department_id: this.formData.department_id,
      project_code: this.formData.project_code,
      request_date: this.formData.request_date,
      location: this.formData.location,
      start_time: this.formData.start_time,
      end_time: this.formData.end_time,
      internal_attendees: this.formData.internal_attendees,
      customer_attendees: this.formData.customer_attendees,
      visitor_attendees: this.formData.visitor_attendees,
      other_attendees: this.formData.other_attendees || 0,
      total_attendees: this.formData.total_attendees,
      tea_serving_time: this.formData.tea_serving_time,
      tea_frequency: this.formData.tea_frequency,
      pantry_services: servicesArray,
      special_instructions: this.formData.special_instructions,
      is_draft: isDraft
    };

    try {
      if (this.editRequestId) {
        const res = await API.updateRequest(this.editRequestId, payload);
        State.showToast(`Pantry Request ${this.editRequestNumber || ''} updated successfully!`, 'success');
        this.editRequestId = null;
        this.editRequestNumber = null;
      } else {
        const res = await API.createRequest(payload);
        State.showToast(`Pantry Request ${res.request_number} submitted successfully!`, 'success');
      }
      State.setView('my-requests');
    } catch (err) {
      State.showToast(err.message || 'Failed to save pantry request.', 'error');
    }
  },

  bindEvents() {
    const internalInput = document.getElementById('panInternalAtt');
    const customerInput = document.getElementById('panCustomerAtt');
    const visitorInput = document.getElementById('panVisitorAtt');

    if (internalInput) internalInput.addEventListener('input', () => this.handleAttendeesChange());
    if (customerInput) customerInput.addEventListener('input', () => this.handleAttendeesChange());
    if (visitorInput) visitorInput.addEventListener('input', () => this.handleAttendeesChange());
    const otherInput = document.getElementById('panOtherAtt');
    if (otherInput) otherInput.addEventListener('input', () => this.handleAttendeesChange());

    const submitBtn = document.getElementById('panSubmitBtn');
    const draftBtn = document.getElementById('panDraftBtn');

    if (submitBtn) submitBtn.addEventListener('click', () => this.submitRequest(false));
    if (draftBtn) draftBtn.addEventListener('click', () => this.submitRequest(true));
  }
};

window.PantryComponent = PantryComponent;
