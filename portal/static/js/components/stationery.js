/**
 * Corporate Admin Services Portal - Stationery Requirement Component
 * Full-featured module for raising multi-item stationery requirements,
 * tracking request statuses, and admin/store approval & issuance workflows.
 */

const StationeryComponent = {
  containerId: 'stationeryView',
  activeTab: 'new', // 'new', 'my', 'manage'
  stationeryCatalog: [],
  selectedItems: {}, // { [itemId]: { qty: number, item: object } }
  searchQuery: '',
  selectedCategory: 'ALL',
  showSelectedOnly: false,
  isSubmitting: false,

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'stationery' || data.viewName === 'stationery-new') {
        this.activeTab = 'new';
        this.render();
      } else if (data.viewName === 'stationery-list' || data.viewName === 'my-stationery') {
        this.activeTab = 'my';
        this.render();
      } else if (data.viewName === 'stationery-manage') {
        this.activeTab = 'manage';
        this.render();
      }
    });

    State.subscribe('userChanged', () => {
      if (['stationery', 'stationery-new', 'stationery-list', 'my-stationery', 'stationery-manage'].includes(State.activeView)) {
        this.render();
      }
    });
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    const isAdmin = State.isAdmin();

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Stationery Requirement Management</h1>
          <p class="page-subtitle">Raise, approve, issue and track corporate stationery items from the approved master catalog</p>
        </div>
        <div class="page-actions">
          <button class="btn st-act-btn st-new-btn ${this.activeTab === 'new' ? 'btn-primary' : 'btn-outline'}" data-onclick="StationeryComponent.setTab('new')">
            <svg class="st-plus-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            New Requirement
          </button>
          <button class="btn st-act-btn st-my-btn ${this.activeTab === 'my' ? 'btn-primary' : 'btn-outline'}" data-onclick="StationeryComponent.setTab('my')">
            <svg class="st-doc-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line class="st-doc-line st-doc-line-1" x1="16" y1="13" x2="8" y2="13"/><line class="st-doc-line st-doc-line-2" x1="16" y1="17" x2="8" y2="17"/></svg>
            My Requirements
          </button>
          ${isAdmin ? `
            <button class="btn st-act-btn st-manage-btn ${this.activeTab === 'manage' ? 'btn-primary' : 'btn-outline'}" data-onclick="StationeryComponent.setTab('manage')">
              <svg class="st-check-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="st-check-tick" d="M9 11l3 3L22 4"/><path class="st-check-box" d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
              Manage & Issue Requirements
            </button>
          ` : ''}
        </div>
      </div>

      <div id="stationerySubViewContainer">
        <!-- Rendered dynamically -->
      </div>
    `;

    if (this.activeTab === 'new') {
      await this.renderNewRequirementView();
    } else if (this.activeTab === 'my') {
      await this.renderMyRequirementsView();
    } else if (this.activeTab === 'manage') {
      await this.renderManageRequirementsView();
    }
  },

  setTab(tab) {
    this.activeTab = tab;
    this.render();
  },

  /* =========================================================================
     1. NEW STATIONERY REQUIREMENT SCREEN
     ========================================================================= */
  async renderNewRequirementView() {
    const subContainer = document.getElementById('stationerySubViewContainer');
    if (!subContainer) return;

    subContainer.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--text-muted);">Loading stationery catalog...</div>`;

    try {
      const res = await API.getStationeryItems(true); // active items only
      this.stationeryCatalog = res.items || [];
      const categories = res.categories || [];
      const user = State.currentUser || {};
      const deptName = user.department_name || 'Engineering & Product';
      const todayStr = new Date().toISOString().split('T')[0];
      const todayDisplay = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

      // Default locations
      const locations = State.locations && State.locations.length > 0 
        ? State.locations 
        : [{ name: 'Admin Office - Ground Floor' }, { name: 'Main Plant / Workshop' }, { name: 'Engineering Wing - 2nd Floor' }, { name: 'Site Operations Gate 2' }, { name: 'Project Office' }];

      subContainer.innerHTML = `
        <div class="card-table-wrapper" style="padding: 24px; margin-bottom: 24px;">
          <!-- Section 1: Requirement Header Information -->
          <div style="border-bottom: 1.5px solid var(--border-subtle); padding-bottom: 16px; margin-bottom: 20px;">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 16px;">
              <div>
                <h3 style="font-size: 1.15rem; font-weight: 800; color: var(--text-main); margin-bottom: 4px;">
                  1. Requirement Information
                </h3>
                <p style="font-size: 0.84rem; color: var(--text-muted); margin: 0;">Specify project debit allocation and delivery location details</p>
              </div>
              <div style="background: var(--bg-surface); border: 1px dashed var(--primary); padding: 6px 14px; border-radius: var(--radius-md);">
                <span style="font-size: 0.8rem; color: var(--text-muted);">Reference No:</span>
                <strong style="font-family: 'IBM Plex Mono', monospace; color: var(--primary); font-size: 0.95rem;">STR-${esc(new Date().getFullYear())}-AUTO</strong>
              </div>
            </div>

            <div class="form-grid">
              <div class="form-group">
                <label class="form-label">Request Date</label>
                <input type="text" class="form-input" value="${esc(todayDisplay)}" readonly style="background-color: var(--bg-surface); font-weight: 600;">
              </div>

              <div class="form-group">
                <label class="form-label">Requested By</label>
                <input type="text" class="form-input" value="${esc(user.name)} (${esc(user.employee_id)})" readonly style="background-color: var(--bg-surface); font-weight: 600;">
              </div>

              <div class="form-group">
                <label class="form-label">Department</label>
                <input type="text" class="form-input" value="${esc(deptName)}" readonly style="background-color: var(--bg-surface); font-weight: 600;">
              </div>

              <div class="form-group">
                <label class="form-label">Project / Debit Code <span class="required">*</span></label>
                <input type="text" class="form-input" id="stnProjectCode" placeholder="e.g. PRJ-ENG-2026 or DB-4500" required>
                <span class="form-help">Mandatory department debit / project code for billing allocation</span>
              </div>

              <div class="form-group">
                <label class="form-label">Delivery Location <span class="required">*</span></label>
                <input type="text" class="form-input" id="stnLocation" placeholder="e.g. 3rd Floor - Bay 4, Desk 42, Workshop" required>
                <span class="form-help">Location/desk where stationery items are to be delivered</span>
              </div>

              <div class="form-group">
                <label class="form-label">Expected By</label>
                <div class="form-input" id="stnExpectedBy" style="background-color: var(--bg-subtle); font-weight: 700; color: var(--primary); display: flex; align-items: center;">${esc(this.expectedByText())}</div>
                <span class="form-help">Stationery is supplied within 10 days of the date the request is raised</span>
              </div>

              <div class="form-group full-width">
                <label class="form-label">Remarks / Purpose (Optional)</label>
                <textarea class="form-input" id="stnRemarks" rows="2" placeholder="Provide any special instructions, urgent event requirements, or purpose..."></textarea>
              </div>
            </div>
          </div>

          <!-- Section 2: Stationery Item Selection Table -->
          <div style="margin-top: 24px;">
            <div style="display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 12px; margin-bottom: 16px;">
              <div>
                <h3 style="font-size: 1.15rem; font-weight: 800; color: var(--text-main); margin-bottom: 4px;">
                  2. Select Stationery Items from Master Catalog
                </h3>
                <p style="font-size: 0.84rem; color: var(--text-muted); margin: 0;">Check items and enter desired quantities. Rates and UOMs are auto-populated from Admin Master.</p>
              </div>

              <!-- Search and Filter Toolbar -->
              <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
                <div style="position: relative; min-width: 220px;">
                  <input type="text" class="form-input" id="stnSearchInput" placeholder="Search item name or code..." style="padding-left: 32px; font-size: 0.84rem;" data-oninput="StationeryComponent.onSearchChange(this.value)">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-muted);"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                </div>

                <select class="form-select" id="stnCategoryFilter" style="min-width: 160px; font-size: 0.84rem;" data-onchange="StationeryComponent.onCategoryChange(this.value)">
                  <option value="ALL">All Categories (${esc(this.stationeryCatalog.length)})</option>
                  ${categories.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
                </select>

                <label style="display: flex; align-items: center; gap: 6px; font-size: 0.84rem; font-weight: 600; color: var(--text-secondary); cursor: pointer; user-select: none; background: var(--bg-surface); padding: 7px 12px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle);">
                  <input type="checkbox" id="stnShowSelectedOnly" data-onchange="StationeryComponent.onSelectedOnlyToggle(this.checked)">
                  <span>Selected Only</span>
                </label>
              </div>
            </div>

            <!-- Items Table -->
            <div class="data-table-container" style="border: 1px solid var(--border-subtle); border-radius: var(--radius-md); max-height: 480px; overflow-y: auto;">
              <table class="data-table" id="stationeryItemTable">
                <thead>
                  <tr style="position: sticky; top: 0; background: var(--bg-surface); z-index: 2; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">
                    <th style="width: 50px; text-align: center;">Select</th>
                    <th>Item Details</th>
                    <th>Category</th>
                    <th style="width: 100px;">UOM</th>
                    <th style="text-align: right; width: 110px;">Rate / UOM</th>
                    <th style="width: 140px; text-align: center;">Required Qty</th>
                    <th style="text-align: right; width: 130px;">Amount (₹)</th>
                  </tr>
                </thead>
                <tbody id="stationeryCatalogTbody">
                  <!-- Rendered dynamically -->
                </tbody>
              </table>
            </div>

            <!-- Section 3: Live Requirement Summary Bar -->
            <div style="background: linear-gradient(135deg, #002B49 0%, #0B4F6C 100%); color: #FFFFFF; border-radius: var(--radius-lg); padding: 18px 24px; margin-top: 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; box-shadow: 0 4px 12px rgba(0,43,73,0.15);">
              <div style="display: flex; gap: 28px; align-items: center; flex-wrap: wrap;">
                <div>
                  <span style="font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.85;">Selected Items</span>
                  <div style="font-size: 1.5rem; font-weight: 800; font-family: 'IBM Plex Mono', monospace;" id="stnSummaryItemsCount">0</div>
                </div>
                <div style="border-left: 1px solid rgba(255,255,255,0.2); padding-left: 28px;">
                  <span style="font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.85;">Total Quantity</span>
                  <div style="font-size: 1.5rem; font-weight: 800; font-family: 'IBM Plex Mono', monospace;" id="stnSummaryTotalQty">0</div>
                </div>
                <div style="border-left: 1px solid rgba(255,255,255,0.2); padding-left: 28px;">
                  <span style="font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.85;">Estimated Value</span>
                  <div style="font-size: 1.5rem; font-weight: 800; color: #6EE7B7; font-family: 'IBM Plex Mono', monospace;" id="stnSummaryTotalAmount">₹0.00</div>
                </div>
              </div>

              <!-- Section 4: Action Buttons -->
              <div style="display: flex; gap: 12px; align-items: center;">
                <button type="button" class="btn btn-outline" style="background: rgba(255,255,255,0.12) !important; color: #FFFFFF !important; border-color: rgba(255,255,255,0.5) !important;" data-onclick="StationeryComponent.saveRequirement(true)">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                  Save Draft
                </button>
                <button type="button" class="btn btn-success" id="stnSubmitBtn" style="padding: 10px 24px; font-weight: 700; font-size: 0.95rem;" data-onclick="StationeryComponent.confirmAndSubmitRequirement()">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
                  Submit Requirement
                </button>
              </div>
            </div>
          </div>
        </div>
      `;

      this.renderCatalogItemsTable();
      this.updateSummary();

    } catch (err) {
      subContainer.innerHTML = `<div style="color: #DC2626; padding: 20px;">Error loading stationery catalog: ${esc(err.message || err)}</div>`;
    }
  },

  renderCatalogItemsTable() {
    const tbody = document.getElementById('stationeryCatalogTbody');
    if (!tbody) return;

    let items = this.stationeryCatalog;

    // Apply search filter
    if (this.searchQuery) {
      const q = this.searchQuery.toLowerCase();
      items = items.filter(i => 
        i.item_name.toLowerCase().includes(q) || 
        i.item_code.toLowerCase().includes(q) ||
        (i.category && i.category.toLowerCase().includes(q))
      );
    }

    // Apply category filter
    if (this.selectedCategory && this.selectedCategory !== 'ALL') {
      items = items.filter(i => i.category === this.selectedCategory);
    }

    // Apply show selected only filter
    if (this.showSelectedOnly) {
      items = items.filter(i => this.selectedItems[i.id] && this.selectedItems[i.id].qty > 0);
    }

    if (items.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 36px; color: var(--text-muted);">
            No stationery items found matching your filter criteria.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = items.map(item => {
      const isSelected = !!this.selectedItems[item.id];
      const qty = isSelected ? this.selectedItems[item.id].qty : '';
      const amount = isSelected ? (qty * item.rate_per_uom) : 0;

      return `
        <tr class="${isSelected ? 'row-selected' : ''}" style="${isSelected ? 'background-color: #F0FDF4;' : ''}">
          <td style="text-align: center;">
            <input type="checkbox" id="stn_chk_${esc(item.id)}" ${isSelected ? 'checked' : ''} data-onchange="StationeryComponent.toggleItemSelection(${jsArg(item.id)}, this.checked)">
          </td>
          <td>
            <div style="font-weight: 700; color: var(--text-main); font-size: 0.9rem;">${esc(item.item_name)}</div>
            <div style="font-size: 0.75rem; color: var(--text-muted); font-family: 'IBM Plex Mono', monospace;">${esc(item.item_code)}</div>
          </td>
          <td>
            <span class="nav-badge" style="background: var(--bg-surface); color: var(--text-main); font-size: 0.75rem; border: 1px solid var(--border-subtle);">
              ${esc(item.category || 'General')}
            </span>
          </td>
          <td style="font-weight: 600; color: var(--text-secondary); font-size: 0.85rem;">${esc(item.uom)}</td>
          <td style="text-align: right; font-weight: 700; font-family: 'IBM Plex Mono', monospace; font-size: 0.88rem;">
            ₹${esc(item.rate_per_uom.toLocaleString('en-IN', { minimumFractionDigits: 2 }))}
          </td>
          <td style="text-align: center;">
            <input type="number" min="1" max="9999" id="stn_qty_${esc(item.id)}" 
                   class="form-input" style="width: 90px; text-align: center; font-weight: 700; display: inline-block; padding: 5px;" 
                   value="${esc(qty)}" 
                   placeholder="0"
                   ${!isSelected ? 'disabled' : ''} 
                   data-oninput="StationeryComponent.updateItemQty(${jsArg(item.id)}, this.value)">
          </td>
          <td style="text-align: right; font-weight: 800; font-family: 'IBM Plex Mono', monospace; color: ${isSelected ? '#059669' : 'var(--text-muted)'}; font-size: 0.9rem;" id="stn_amt_${esc(item.id)}">
            ₹${esc(amount.toLocaleString('en-IN', { minimumFractionDigits: 2 }))}
          </td>
        </tr>
      `;
    }).join('');
  },

  toggleItemSelection(itemId, isChecked) {
    const item = this.stationeryCatalog.find(i => i.id === itemId);
    if (!item) return;

    const qtyInput = document.getElementById(`stn_qty_${itemId}`);
    const amtCell = document.getElementById(`stn_amt_${itemId}`);

    if (isChecked) {
      const defaultQty = (qtyInput && parseInt(qtyInput.value) > 0) ? parseInt(qtyInput.value) : 1;
      this.selectedItems[itemId] = { qty: defaultQty, item: item };
      if (qtyInput) {
        qtyInput.disabled = false;
        qtyInput.value = defaultQty;
        qtyInput.focus();
      }
      if (amtCell) {
        amtCell.textContent = `₹${(defaultQty * item.rate_per_uom).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
        amtCell.style.color = '#059669';
      }
    } else {
      delete this.selectedItems[itemId];
      if (qtyInput) {
        qtyInput.disabled = true;
        qtyInput.value = '';
      }
      if (amtCell) {
        amtCell.textContent = `₹0.00`;
        amtCell.style.color = 'var(--text-muted)';
      }
    }

    this.updateSummary();
  },

  updateItemQty(itemId, val) {
    const item = this.stationeryCatalog.find(i => i.id === itemId);
    if (!item) return;

    let qty = parseInt(val);
    if (isNaN(qty) || qty <= 0) {
      qty = 0;
    }

    const amtCell = document.getElementById(`stn_amt_${itemId}`);
    if (qty > 0) {
      this.selectedItems[itemId] = { qty: qty, item: item };
      if (amtCell) {
        amtCell.textContent = `₹${(qty * item.rate_per_uom).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
        amtCell.style.color = '#059669';
      }
    } else {
      if (this.selectedItems[itemId]) {
        this.selectedItems[itemId].qty = 0;
      }
      if (amtCell) {
        amtCell.textContent = `₹0.00`;
        amtCell.style.color = 'var(--text-muted)';
      }
    }

    this.updateSummary();
  },

  updateSummary() {
    let count = 0;
    let totalQty = 0;
    let totalAmount = 0;

    Object.values(this.selectedItems).forEach(sel => {
      if (sel.qty > 0) {
        count++;
        totalQty += sel.qty;
        totalAmount += (sel.qty * sel.item.rate_per_uom);
      }
    });

    const itemsCountEl = document.getElementById('stnSummaryItemsCount');
    const totalQtyEl = document.getElementById('stnSummaryTotalQty');
    const totalAmountEl = document.getElementById('stnSummaryTotalAmount');

    if (itemsCountEl) itemsCountEl.textContent = count;
    if (totalQtyEl) totalQtyEl.textContent = totalQty;
    if (totalAmountEl) totalAmountEl.textContent = `₹${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
  },

  onSearchChange(query) {
    this.searchQuery = query.trim();
    this.renderCatalogItemsTable();
  },

  onCategoryChange(cat) {
    this.selectedCategory = cat;
    this.renderCatalogItemsTable();
  },

  onSelectedOnlyToggle(checked) {
    this.showSelectedOnly = checked;
    this.renderCatalogItemsTable();
  },

  confirmAndSubmitRequirement() {
    if (this.isSubmitting) return;

    const projectCode = document.getElementById('stnProjectCode')?.value?.trim();
    const location = document.getElementById('stnLocation')?.value?.trim();

    if (!projectCode) {
      State.showToast('Please enter mandatory Project / Debit Code.', 'error');
      document.getElementById('stnProjectCode')?.focus();
      return;
    }

    if (!location) {
      State.showToast('Please select or enter Delivery Location.', 'error');
      document.getElementById('stnLocation')?.focus();
      return;
    }

    const items = Object.entries(this.selectedItems)
      .filter(([_, sel]) => sel.qty > 0)
      .map(([id, sel]) => ({ stationery_item_id: parseInt(id), requested_qty: sel.qty }));

    if (items.length === 0) {
      State.showToast('Please select at least one stationery item with quantity greater than zero.', 'error');
      return;
    }

    let totalAmount = 0;
    items.forEach(it => {
      const cat = this.stationeryCatalog.find(c => c.id === it.stationery_item_id);
      if (cat) totalAmount += (it.requested_qty * cat.rate_per_uom);
    });

    // Confirmation Modal
    ModalsComponent.openGenericModal({
      title: 'Submit Stationery Requirement?',
      content: `
        <div style="padding: 6px 0;">
          <p style="font-size: 0.92rem; color: var(--text-main); margin-bottom: 14px;">
            You are about to submit a stationery requirement for <strong>${esc(items.length)} item(s)</strong> with an estimated total value of <strong style="color: #059669;">₹${esc(totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 }))}</strong>.
          </p>
          <div style="background: var(--bg-surface); padding: 12px 16px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); font-size: 0.84rem;">
            <div><strong>Project / Debit Code:</strong> ${esc(projectCode)}</div>
            <div style="margin-top: 4px;"><strong>Delivery Location:</strong> ${esc(location)}</div>
          </div>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-top: 14px; margin-bottom: 0;">
            Once submitted, this requirement will be queued for Admin approval and store dispatch.
          </p>
        </div>
      `,
      confirmLabel: 'Confirm & Submit',
      confirmClass: 'btn-success',
      onConfirm: () => this.saveRequirement(false)
    });
  },

  /* the date stationery is expected: the day the request is raised + 10 days (the server sets the same date on the request) */
  LEAD_DAYS: 10,
  expectedByText() {
    const due = new Date();
    due.setDate(due.getDate() + this.LEAD_DAYS);
    const iso = new Date(due.getTime() - due.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    return State.formatDate ? State.formatDate(iso) : iso;
  },

  async saveRequirement(isDraft) {
    if (this.isSubmitting) return;

    const projectCode = document.getElementById('stnProjectCode')?.value?.trim();
    const location = document.getElementById('stnLocation')?.value?.trim();
    const remarks = document.getElementById('stnRemarks')?.value?.trim();

    const items = Object.entries(this.selectedItems)
      .filter(([_, sel]) => sel.qty > 0)
      .map(([id, sel]) => ({ stationery_item_id: parseInt(id), requested_qty: sel.qty }));

    if (!isDraft) {
      if (!projectCode || !location || items.length === 0) {
        State.showToast('Please complete mandatory fields before submitting.', 'error');
        return;
      }
    }

    const payload = {
      project_debit_code: projectCode || 'DRAFT-PRJ',
      delivery_location: location || 'Admin Office',
      remarks: remarks,
      is_draft: isDraft,
      items: items
    };

    try {
      this.isSubmitting = true;
      const submitBtn = document.getElementById('stnSubmitBtn');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Submitting...';
      }

      const res = await API.createStationeryRequirement(payload);
      State.showToast(res.message || 'Requirement created successfully!', 'success');
      
      // Reset form state
      this.selectedItems = {};
      this.activeTab = 'my';
      this.render();
    } catch (err) {
      State.showToast(err.message || 'Failed to submit requirement.', 'error');
    } finally {
      this.isSubmitting = false;
      const submitBtn = document.getElementById('stnSubmitBtn');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit Requirement';
      }
    }
  },

  /* =========================================================================
     2. MY STATIONERY REQUIREMENTS SCREEN
     ========================================================================= */
  async renderMyRequirementsView() {
    const subContainer = document.getElementById('stationerySubViewContainer');
    if (!subContainer) return;

    subContainer.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--text-muted);">Loading your stationery requests...</div>`;

    try {
      const res = await API.getStationeryRequirements({ my_only: true });
      const reqs = res.requirements || [];

      subContainer.innerHTML = `
        <div class="card-table-wrapper">
          <div class="table-toolbar">
            <div class="filter-group" style="flex-wrap: wrap;">
              <input type="text" class="form-input" id="myStnSearch" placeholder="Filter by Ref No, Project, Location..." style="width: 260px; font-size: 0.84rem;" data-oninput="StationeryComponent.filterMyRequirements()">
              
              <select class="form-select" id="myStnStatusFilter" style="width: 180px; font-size: 0.84rem;" data-onchange="StationeryComponent.filterMyRequirements()">
                <option value="ALL">All Statuses (${esc(reqs.length)})</option>
                <option value="SUBMITTED">Submitted</option>
                <option value="UNDER_REVIEW">Under Review</option>
                <option value="APPROVED">Approved</option>
                <option value="PARTIALLY_APPROVED">Partially Approved</option>
                <option value="ISSUED">Issued</option>
                <option value="PARTIALLY_ISSUED">Partially Issued</option>
                <option value="COMPLETED">Completed</option>
                <option value="REJECTED">Rejected</option>
                <option value="DRAFT">Draft</option>
              </select>

              <button class="btn btn-secondary btn-sm" data-onclick="StationeryComponent.renderMyRequirementsView()">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                Refresh
              </button>
            </div>
          </div>

          <div class="data-table-container">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Requirement No</th>
                  <th>Request Date</th>
                  <th>Project / Debit Code</th>
                  <th>Delivery Location</th>
                  <th style="text-align: center;">Items</th>
                  <th style="text-align: right;">Est. Amount (₹)</th>
                  <th>Status</th>
                  <th style="text-align: right;">Action</th>
                </tr>
              </thead>
              <tbody id="myRequirementsTbody">
                ${this.renderRequirementsRowsHtml(reqs)}
              </tbody>
            </table>
          </div>
        </div>
      `;

      this.cachedMyReqs = reqs;
    } catch (err) {
      subContainer.innerHTML = `<div style="color: #DC2626; padding: 20px;">Error loading requirements: ${esc(err.message || err)}</div>`;
    }
  },

  renderRequirementsRowsHtml(reqs) {
    if (reqs.length === 0) {
      return `
        <tr>
          <td colspan="8" style="text-align: center; padding: 36px; color: var(--text-muted);">
            No stationery requirements found. Click "New Requirement" to raise a request.
          </td>
        </tr>
      `;
    }

    return reqs.map(r => {
      let badgeClass = 'badge-primary';
      if (['APPROVED', 'COMPLETED', 'ISSUED'].includes(r.status)) badgeClass = 'badge-success';
      else if (['SUBMITTED', 'UNDER_REVIEW', 'PARTIALLY_APPROVED', 'PARTIALLY_ISSUED'].includes(r.status)) badgeClass = 'badge-warning';
      else if (['REJECTED', 'CANCELLED'].includes(r.status)) badgeClass = 'badge-danger';

      return `
        <tr>
          <td>
            <strong style="font-family: 'IBM Plex Mono', monospace; color: var(--primary); font-size: 0.9rem;">${esc(r.requirement_no)}</strong>
          </td>
          <td style="font-size: 0.84rem; white-space: nowrap; color: var(--text-muted);">${esc(r.request_date)}</td>
          <td>
            <span style="font-weight: 700; font-size: 0.85rem;">${esc(r.project_debit_code)}</span>
          </td>
          <td style="font-size: 0.85rem;">${esc(r.delivery_location)}</td>
          <td style="text-align: center;">
            <span class="nav-badge" style="background: var(--bg-surface); color: var(--text-main); font-weight: 700;">${esc(r.item_count || 1)} Item(s) (${esc(r.total_qty || 0)} qty)</span>
          </td>
          <td style="text-align: right; font-weight: 800; font-family: 'IBM Plex Mono', monospace; font-size: 0.9rem;">
            ₹${esc((r.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 }))}
          </td>
          <td>
            <span class="status-pill status-${esc(r.status)}">${esc(r.status.replace(/_/g, ' '))}</span>
          </td>
          <td style="text-align: right;">
            <button class="btn btn-outline btn-sm" data-onclick="StationeryComponent.viewRequirementDetails(${jsArg(r.id)})">
              View Details
            </button>
          </td>
        </tr>
      `;
    }).join('');
  },

  filterMyRequirements() {
    const q = document.getElementById('myStnSearch')?.value?.toLowerCase().trim() || '';
    const st = document.getElementById('myStnStatusFilter')?.value || 'ALL';

    let filtered = this.cachedMyReqs || [];
    if (st !== 'ALL') {
      filtered = filtered.filter(r => r.status === st);
    }
    if (q) {
      filtered = filtered.filter(r => 
        r.requirement_no.toLowerCase().includes(q) ||
        r.project_debit_code.toLowerCase().includes(q) ||
        r.delivery_location.toLowerCase().includes(q)
      );
    }

    const tbody = document.getElementById('myRequirementsTbody');
    if (tbody) {
      tbody.innerHTML = this.renderRequirementsRowsHtml(filtered);
    }
  },

  /* =========================================================================
     3. MANAGE & ISSUE REQUIREMENTS SCREEN (ADMIN / STORE)
     ========================================================================= */
  async renderManageRequirementsView() {
    const subContainer = document.getElementById('stationerySubViewContainer');
    if (!subContainer) return;

    subContainer.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--text-muted);">Loading stationery queue...</div>`;

    try {
      const res = await API.getStationeryRequirements({ my_only: false });
      const reqs = res.requirements || [];

      subContainer.innerHTML = `
        <div class="card-table-wrapper">
          <div class="table-toolbar">
            <div class="filter-group" style="flex-wrap: wrap;">
              <input type="text" class="form-input" id="manageStnSearch" placeholder="Search by Requester, Ref No, Project..." style="width: 260px; font-size: 0.84rem;" data-oninput="StationeryComponent.filterManageRequirements()">
              
              <select class="form-select" id="manageStnStatusFilter" style="width: 200px; font-size: 0.84rem;" data-onchange="StationeryComponent.filterManageRequirements()">
                <option value="ALL">All Statuses (${esc(reqs.length)})</option>
                <option value="PENDING_APPROVAL">Pending Approval</option>
                <option value="PENDING_ISSUE">Pending Issue</option>
                <option value="ISSUED">Issued / In Progress</option>
                <option value="COMPLETED">Completed</option>
                <option value="REJECTED">Rejected</option>
              </select>

              <button class="btn btn-secondary btn-sm" data-onclick="StationeryComponent.renderManageRequirementsView()">Refresh Queue</button>

              <button class="btn btn-secondary btn-sm req-export-btn" id="stnExportBtn" data-onclick="StationeryComponent.downloadRequirements()" title="Download the stationery requirements with their items as an Excel file (uses the status and search above)">
                <svg class="req-export-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="req-export-tray" d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><g class="req-export-arrow"><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></g><polyline class="req-export-check" points="7 14 11 18 18 8"/></svg>
                <span>Download Requirements (.xlsx)</span>
              </button>
            </div>
          </div>

          <div class="data-table-container">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Req No</th>
                  <th>Date</th>
                  <th>Requester & Department</th>
                  <th>Project / Location</th>
                  <th style="text-align: center;">Items & Qty</th>
                  <th style="text-align: right;">Total (₹)</th>
                  <th>Status</th>
                  <th style="text-align: right;">Action</th>
                </tr>
              </thead>
              <tbody id="manageRequirementsTbody">
                ${this.renderManageRowsHtml(reqs)}
              </tbody>
            </table>
          </div>
        </div>
      `;

      this.cachedManageReqs = reqs;
    } catch (err) {
      subContainer.innerHTML = `<div style="color: #DC2626; padding: 20px;">Error loading queue: ${esc(err.message || err)}</div>`;
    }
  },

  renderManageRowsHtml(reqs) {
    if (reqs.length === 0) {
      return `
        <tr>
          <td colspan="8" style="text-align: center; padding: 36px; color: var(--text-muted);">
            No requirements in the processing queue.
          </td>
        </tr>
      `;
    }

    return reqs.map(r => {
      const can = this.processActions(r.status);
      const actLabel = can.approve ? 'Review & Approve' : can.issue ? 'Review & Issue' : can.complete ? 'Review & Close' : 'View';
      return `
        <tr>
          <td>
            <strong style="font-family: 'IBM Plex Mono', monospace; color: var(--primary); font-size: 0.9rem;">${esc(r.requirement_no)}</strong>
          </td>
          <td style="font-size: 0.84rem; white-space: nowrap; color: var(--text-muted);">${esc(r.request_date)}</td>
          <td>
            <div style="font-weight: 700; color: var(--text-main);">${esc(r.requested_by_name || 'Employee')}</div>
            <div style="font-size: 0.75rem; color: var(--text-muted);">${esc(r.department_name || 'Corporate')} (${esc(r.requested_by_emp_id || '—')})</div>
          </td>
          <td>
            <div style="font-weight: 700; font-size: 0.84rem;">${esc(r.project_debit_code)}</div>
            <div style="font-size: 0.78rem; color: var(--text-muted);">${esc(r.delivery_location)}</div>
          </td>
          <td style="text-align: center;">
            <span class="nav-badge" style="background: var(--bg-surface); color: var(--text-main); font-weight: 700;">${esc(r.item_count || 1)} Item(s) &bull; ${esc(r.total_qty || 0)} Qty</span>
          </td>
          <td style="text-align: right; font-weight: 800; font-family: 'IBM Plex Mono', monospace; font-size: 0.9rem;">
            ₹${esc((r.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 }))}
          </td>
          <td>
            <span class="status-pill status-${esc(r.status)}">${esc(r.status.replace(/_/g, ' '))}</span>
          </td>
          <td style="text-align: right; white-space: nowrap;">
            <button class="btn btn-primary btn-sm" data-onclick="StationeryComponent.openProcessModal(${jsArg(r.id)})">
              ${esc(actLabel)}
            </button>
          </td>
        </tr>
      `;
    }).join('');
  },

  /* one row per item: requirement, requester, project, location, item, quantities requested / approved / issued, amounts */
  downloadRequirements() {
    const btn = document.getElementById('stnExportBtn');
    if (btn) {
      if (btn.classList.contains('is-exporting')) return;
      btn.classList.add('is-exporting');
      setTimeout(() => { btn.classList.replace('is-exporting', 'is-exported'); }, 700);
      setTimeout(() => { btn.classList.remove('is-exported'); }, 2300);
    }
    const params = new URLSearchParams();
    const status = document.getElementById('manageStnStatusFilter')?.value || 'ALL';
    const search = document.getElementById('manageStnSearch')?.value?.trim() || '';
    if (status !== 'ALL') params.set('status', status);
    if (search) params.set('search', search);
    const link = document.createElement('a');
    link.href = '/api/stationery/export' + (params.toString() ? '?' + params.toString() : '');
    link.setAttribute('download', '');
    document.body.appendChild(link);
    link.click();
    link.remove();
    State.showToast('Downloading stationery requirements (.xlsx)...', 'success');
  },

  filterManageRequirements() {
    const q = document.getElementById('manageStnSearch')?.value?.toLowerCase().trim() || '';
    const st = document.getElementById('manageStnStatusFilter')?.value || 'ALL';

    let filtered = this.cachedManageReqs || [];
    if (st === 'PENDING_APPROVAL') {
      filtered = filtered.filter(r => ['SUBMITTED', 'UNDER_REVIEW'].includes(r.status));
    } else if (st === 'PENDING_ISSUE') {
      filtered = filtered.filter(r => ['APPROVED', 'PARTIALLY_APPROVED'].includes(r.status));
    } else if (st !== 'ALL') {
      filtered = filtered.filter(r => r.status === st);
    }

    if (q) {
      filtered = filtered.filter(r => 
        r.requirement_no.toLowerCase().includes(q) ||
        r.project_debit_code.toLowerCase().includes(q) ||
        r.delivery_location.toLowerCase().includes(q) ||
        (r.requested_by_name && r.requested_by_name.toLowerCase().includes(q))
      );
    }

    const tbody = document.getElementById('manageRequirementsTbody');
    if (tbody) {
      tbody.innerHTML = this.renderManageRowsHtml(filtered);
    }
  },

  /* =========================================================================
     4. REQUIREMENT DETAIL & PROCESSING DRAWERS
     ========================================================================= */
  async viewRequirementDetails(reqId) {
    try {
      const res = await API.getStationeryRequirement(reqId);
      const req = res.requirement;
      if (!req) return;

      const items = req.items || [];
      const history = req.history || [];

      ModalsComponent.openGenericModal({
        title: `Stationery Requirement: ${req.requirement_no}`,
        content: `
          <div style="padding: 4px 0;">
            <!-- Header Metadata Grid -->
            <div style="background: var(--bg-surface); padding: 14px 18px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); margin-bottom: 20px;">
              <div class="detail-grid">
                <div class="detail-item"><span class="detail-label">Status</span><span class="detail-value"><span class="status-pill status-${esc(req.status)}">${esc(req.status.replace(/_/g, ' '))}</span></span></div>
                <div class="detail-item"><span class="detail-label">Request Date</span><span class="detail-value">${esc(req.request_date)}</span></div>
                <div class="detail-item"><span class="detail-label">Requested By</span><span class="detail-value"><strong>${esc(req.requested_by_name)}</strong> (${esc(req.requested_by_emp_id)})</span></div>
                <div class="detail-item"><span class="detail-label">Department</span><span class="detail-value">${esc(req.department_name || 'Corporate')}</span></div>
                <div class="detail-item"><span class="detail-label">Project / Debit Code</span><span class="detail-value"><strong>${esc(req.project_debit_code)}</strong></span></div>
                <div class="detail-item"><span class="detail-label">Delivery Location</span><span class="detail-value">${esc(req.delivery_location)}</span></div>
                <div class="detail-item"><span class="detail-label">Expected By (request date + 10 days)</span><span class="detail-value">${esc(req.required_by_date || 'Standard')}</span></div>
                <div class="detail-item"><span class="detail-label">Total Value</span><span class="detail-value" style="font-weight: 800; color: #059669; font-family: 'IBM Plex Mono', monospace;">₹${esc((req.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 }))}</span></div>
              </div>
              ${req.remarks ? `<div style="margin-top: 10px; font-size: 0.84rem; border-top: 1px dashed var(--border-subtle); padding-top: 8px;"><strong>Remarks:</strong> ${esc(req.remarks)}</div>` : ''}
              ${req.admin_remarks ? `<div style="margin-top: 6px; font-size: 0.84rem; color: #1E40AF;"><strong>Admin Processing Remarks:</strong> ${esc(req.admin_remarks)}</div>` : ''}
            </div>

            <!-- Items Breakdown Table -->
            <h4 style="font-size: 0.95rem; font-weight: 700; margin-bottom: 8px;">Requested Items Breakdown (${esc(items.length)})</h4>
            <div class="data-table-container" style="border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); margin-bottom: 20px;">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Item Description</th>
                    <th style="width: 80px;">UOM</th>
                    <th style="text-align: right; width: 100px;">Rate (₹)</th>
                    <th style="text-align: center; width: 90px;">Req Qty</th>
                    <th style="text-align: center; width: 90px;">Appr Qty</th>
                    <th style="text-align: center; width: 90px;">Issued Qty</th>
                    <th style="text-align: right; width: 110px;">Amount (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  ${items.map(it => `
                    <tr>
                      <td>
                        <div style="font-weight: 700; font-size: 0.88rem;">${esc(it.item_name_snapshot)}</div>
                        <div style="font-size: 0.72rem; color: var(--text-muted); font-family: 'IBM Plex Mono', monospace;">${esc(it.item_code_snapshot)}</div>
                      </td>
                      <td style="font-size: 0.82rem;">${esc(it.uom_snapshot)}</td>
                      <td style="text-align: right; font-family: 'IBM Plex Mono', monospace; font-size: 0.84rem;">₹${esc(it.rate_per_uom_snapshot.toFixed(2))}</td>
                      <td style="text-align: center; font-weight: 800; font-size: 0.88rem;">${esc(it.requested_qty)}</td>
                      <td style="text-align: center; font-weight: 700; color: #2563EB;">${esc(it.approved_qty || 0)}</td>
                      <td style="text-align: center; font-weight: 700; color: #059669;">${esc(it.issued_qty || 0)}</td>
                      <td style="text-align: right; font-weight: 800; font-family: 'IBM Plex Mono', monospace; font-size: 0.88rem;">₹${esc(it.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 }))}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>

            <!-- Audit History Timeline -->
            ${history.length > 0 ? `
              <h4 style="font-size: 0.9rem; font-weight: 700; margin-bottom: 8px;">Activity & Approval Audit Trail</h4>
              <div style="display: flex; flex-direction: column; gap: 6px; font-size: 0.78rem;">
                ${history.map(h => `
                  <div style="border-left: 2px solid var(--primary); padding-left: 8px; background: var(--bg-surface); padding: 6px 10px; border-radius: var(--radius-sm);">
                    <div style="display: flex; justify-content: space-between;">
                      <strong>${esc(h.action.replace(/_/g, ' '))}</strong>
                      <span style="color: var(--text-muted);">${esc(h.action_at)}</span>
                    </div>
                    <div style="color: var(--text-secondary); margin-top: 2px;">
                      By <strong>${esc(h.action_by_name)}</strong> (${esc(h.action_by_emp_id)}) &bull; ${esc(h.remarks)}
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          </div>
        `,
        confirmLabel: 'Close',
        onConfirm: () => ModalsComponent.closeModal()
      });
    } catch (err) {
      State.showToast('Error loading details: ' + err.message, 'error');
    }
  },

  // What an administrator can do with a requirement depends on where it is in its life: it is approved once, then issued, then
  // closed. Offering a step that is already behind it (or not yet reached) is what left "Approve Items" showing under an
  // approved requirement. The server refuses those steps as well (STATIONERY_ACTION_STAGES in server.py).
  processActions(status) {
    return {
      approve: ['SUBMITTED', 'UNDER_REVIEW'].includes(status),
      issue: ['APPROVED', 'PARTIALLY_APPROVED', 'PARTIALLY_ISSUED'].includes(status),
      reject: ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'PARTIALLY_APPROVED'].includes(status),
      complete: ['ISSUED', 'PARTIALLY_ISSUED'].includes(status)
    };
  },

  async openProcessModal(reqId) {
    try {
      const res = await API.getStationeryRequirement(reqId);
      const req = res.requirement;
      if (!req) return;

      const items = req.items || [];
      const can = this.processActions(req.status);
      const editable = can.approve || can.issue;
      const idsArgHtml = esc(JSON.stringify(items.map(i => i.id)));
      const heading = can.approve ? 'Review & Approve Item Quantities' : can.issue ? 'Issue Approved Items' : 'Item Quantities';

      // Approve qty: typed in while approving, plain text afterwards. Issue qty: hidden until there is something to issue.
      const showIssueCol = !can.approve;
      const rowsHtml = items.map(it => {
        const requested = Number(it.requested_qty) || 0;
        const approved = Number(it.approved_qty) || 0;
        const issued = Number(it.issued_qty) || 0;
        const approveCellHtml = can.approve
          ? `<input type="number" min="0" max="${esc(requested)}" id="proc_appr_${esc(it.id)}" class="form-input" style="width: 75px; text-align: center; font-weight: 700; padding: 4px;" value="${esc(approved > 0 ? approved : requested)}">`
          : `<strong id="proc_appr_${esc(it.id)}">${esc(approved)}</strong>`;
        const issueCellHtml = can.issue
          ? `<input type="number" min="0" max="${esc(approved)}" id="proc_issue_${esc(it.id)}" class="form-input" style="width: 75px; text-align: center; font-weight: 700; padding: 4px;" value="${esc(issued > 0 ? issued : approved)}">`
          : `<strong>${esc(issued)}</strong>`;
        const issueTdHtml = showIssueCol ? `<td style="text-align: center;">${issueCellHtml}</td>` : '';
        return `
          <tr>
            <td>
              <div style="font-weight: 700; font-size: 0.86rem;">${esc(it.item_name_snapshot)}</div>
              <div style="font-size: 0.72rem; color: var(--text-muted); font-family: 'IBM Plex Mono', monospace;">${esc(it.item_code_snapshot)}</div>
            </td>
            <td style="font-size: 0.8rem;">${esc(it.uom_snapshot)}</td>
            <td style="text-align: right; font-family: 'IBM Plex Mono', monospace; font-size: 0.84rem;">₹${esc(Number(it.rate_per_uom_snapshot || 0).toFixed(0))}</td>
            <td style="text-align: center; font-weight: 800;" id="proc_req_${esc(it.id)}">${esc(requested)}</td>
            <td style="text-align: center;">${approveCellHtml}</td>
            ${issueTdHtml}
          </tr>`;
      }).join('');
      const issueHeadHtml = showIssueCol ? `<th style="text-align: center; width: 100px;">${can.issue ? 'Issue Qty' : 'Issued Qty'}</th>` : '';

      const remarksHtml = editable ? `
            <div class="form-group full-width">
              <label class="form-label">Admin / Store Processing Remarks</label>
              <textarea class="form-input" id="procRemarks" rows="2" placeholder="e.g. Approved as per department budget. Items dispatched via internal runner."></textarea>
            </div>` : (req.admin_remarks ? `
            <div class="form-group full-width">
              <label class="form-label">Admin / Store Processing Remarks</label>
              <div style="font-size: 0.86rem; color: var(--text-secondary);">${esc(req.admin_remarks)}</div>
            </div>` : '');

      // only the buttons for the step this requirement is at
      const rejectBtnHtml = can.reject ? `<button class="btn btn-danger btn-sm" data-onclick="StationeryComponent.actionReject(${jsArg(req.id)})">Reject</button>` : '';
      const approveBtnHtml = can.approve ? `<button class="btn btn-primary btn-sm" data-onclick="StationeryComponent.actionApprove(${jsArg(req.id)}, ${idsArgHtml})">Approve Items</button>` : '';
      const issueBtnHtml = can.issue ? `<button class="btn btn-success btn-sm" data-onclick="StationeryComponent.actionIssue(${jsArg(req.id)}, ${idsArgHtml})">Issue Items</button>` : '';
      const completeBtnHtml = can.complete ? `<button class="btn btn-success btn-sm" data-onclick="StationeryComponent.actionComplete(${jsArg(req.id)})">Mark Completed</button>` : '';

      ModalsComponent.openGenericModal({
        title: `Process Stationery Requirement: ${req.requirement_no}`,
        content: `
          <div style="padding: 4px 0;">
            <div style="background: var(--bg-surface); padding: 12px 16px; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); margin-bottom: 16px;">
              <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap;">
                <div>
                  <strong style="font-size: 0.95rem;">${esc(req.requested_by_name)}</strong> (${esc(req.department_name || 'Corporate')}) &bull; Project: <strong>${esc(req.project_debit_code)}</strong>
                  <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;">Delivery: ${esc(req.delivery_location)} | Date: ${esc(req.request_date)}</div>
                </div>
                <div>
                  <span class="status-pill status-${esc(req.status)}">${esc(req.status.replace(/_/g, ' '))}</span>
                </div>
              </div>
            </div>

            <h4 style="font-size: 0.95rem; font-weight: 700; margin-bottom: 8px;">${esc(heading)}</h4>
            <div class="data-table-container" style="border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); margin-bottom: 16px;">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th style="width: 70px;">UOM</th>
                    <th style="text-align: right; width: 80px;">Rate</th>
                    <th style="text-align: center; width: 75px;">Req Qty</th>
                    <th style="text-align: center; width: 100px;">Approve Qty</th>
                    ${issueHeadHtml}
                  </tr>
                </thead>
                <tbody>
                  ${rowsHtml}
                </tbody>
              </table>
            </div>

            ${remarksHtml}
          </div>
        `,
        customFooter: `
          <div style="display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; width: 100%;">
            ${rejectBtnHtml}
            ${approveBtnHtml}
            ${issueBtnHtml}
            ${completeBtnHtml}
            <button class="btn btn-outline btn-sm" data-onclick="ModalsComponent.closeModal()">Close</button>
          </div>
        `
      });
    } catch (err) {
      State.showToast('Error opening processing modal: ' + err.message, 'error');
    }
  },

  async actionComplete(reqId) {
    try {
      const res = await API.actionStationeryRequirement(reqId, { action: 'COMPLETE', remarks: 'Closed by administrator' });
      State.showToast(res.message || 'Requirement completed.', 'success');
      ModalsComponent.closeModal();
      this.render();
    } catch (err) {
      State.showToast(err.message || 'Failed to complete the requirement.', 'error');
    }
  },

  async actionApprove(reqId, itemIds) {
    const remarks = document.getElementById('procRemarks')?.value?.trim();
    const itemsPayload = itemIds.map(id => ({
      id: id,
      approved_qty: parseInt(document.getElementById(`proc_appr_${id}`)?.value || 0),
      requested_qty: parseInt(document.getElementById(`proc_req_${id}`)?.textContent || 0)
    }));

    try {
      const res = await API.actionStationeryRequirement(reqId, {
        action: 'APPROVE',
        remarks: remarks,
        items: itemsPayload
      });
      State.showToast(res.message || 'Requirement approved successfully!', 'success');
      ModalsComponent.closeModal();
      this.render();
    } catch (err) {
      State.showToast(err.message || 'Failed to approve requirement.', 'error');
    }
  },

  async actionIssue(reqId, itemIds) {
    const remarks = document.getElementById('procRemarks')?.value?.trim();
    const itemsPayload = itemIds.map(id => ({
      id: id,
      issued_qty: parseInt(document.getElementById(`proc_issue_${id}`)?.value || 0),
      approved_qty: parseInt(document.getElementById(`proc_appr_${id}`)?.value || 0)
    }));

    try {
      const res = await API.actionStationeryRequirement(reqId, {
        action: 'ISSUE',
        remarks: remarks,
        items: itemsPayload
      });
      State.showToast(res.message || 'Stationery items issued successfully!', 'success');
      ModalsComponent.closeModal();
      this.render();
    } catch (err) {
      State.showToast(err.message || 'Failed to issue items.', 'error');
    }
  },

  async actionReject(reqId) {
    const reason = prompt('Please enter the mandatory reason for rejection:');
    if (!reason || !reason.trim()) {
      State.showToast('Rejection reason is required.', 'warning');
      return;
    }

    try {
      const res = await API.actionStationeryRequirement(reqId, {
        action: 'REJECT',
        reason: reason.trim()
      });
      State.showToast(res.message || 'Requirement rejected.', 'info');
      ModalsComponent.closeModal();
      this.render();
    } catch (err) {
      State.showToast(err.message || 'Failed to reject requirement.', 'error');
    }
  }
};

window.StationeryComponent = StationeryComponent;
