/**
 * Corporate Admin Services Portal - Reports & Billing Analytics Component
 * Consolidated Project/Debit Code-wise Billing Matrix with dedicated columns
 * for each pantry item, refreshment, food arrangement, and flag off provision.
 */

const BILLING_ITEMS = [
  // 1. Pantry & Table Refreshments (11 Columns)
  { key: 'TEA_COFFEE', label: 'Fresh Milk Tea', shortLabel: 'Tea', group: 'pantry', unit: 'Cups', icon: '🫖' },
  { key: 'MILK_COFFEE', label: 'Milk Coffee', shortLabel: 'Coffee', group: 'pantry', unit: 'Cups', icon: '☕' },
  { key: 'GREEN_TEA', label: 'Green Tea & Herbal', shortLabel: 'Green Tea', group: 'pantry', unit: 'Cups', icon: '🍵' },
  { key: 'BLACK_COFFEE', label: 'Black Coffee', shortLabel: 'Blk Coffee', group: 'pantry', unit: 'Cups', icon: '☕' },
  { key: 'JUICES', label: 'Fruit Juices', shortLabel: 'Juices', group: 'pantry', unit: 'Glasses', icon: '🧃' },
  { key: 'BUTTERMILK', label: 'Spiced Buttermilk', shortLabel: 'Buttermilk', group: 'pantry', unit: 'Glasses', icon: '🥛' },
  { key: 'WATER', label: 'Mineral Water', shortLabel: 'Water', group: 'pantry', unit: 'Bottles', icon: '💧' },
  { key: 'COLD_BEVERAGES', label: 'Cold Drinks', shortLabel: 'Cold Drink', group: 'pantry', unit: 'Cans', icon: '🥤' },
  { key: 'COOKIES', label: 'Cookies / Biscuits', shortLabel: 'Cookies', group: 'pantry', unit: 'Pkts', icon: '🍪' },
  { key: 'SNACKS_SAVORY', label: 'Hot Savories', shortLabel: 'Savories', group: 'pantry', unit: 'Plates', icon: '🥟' },
  { key: 'DRY_FRUITS', label: 'Almond & Cashew', shortLabel: 'Almond/Cashew', group: 'pantry', unit: 'Bowls', icon: '🥜' },

  // 2. Food & Meal Arrangements (5 Columns)
  { key: 'BREAKFAST_WORKING', label: 'Working Breakfast', shortLabel: 'Working B\'fast', group: 'meals', unit: 'Meals', icon: '🥪' },
  { key: 'BREAKFAST_VIP', label: 'VIP Lounge Breakfast', shortLabel: 'VIP B\'fast', group: 'meals', unit: 'Meals', icon: '🍳' },
  { key: 'LUNCH', label: 'Lunch Meals', shortLabel: 'Lunch', group: 'meals', unit: 'Meals', icon: '🍱' },
  { key: 'DINNER', label: 'Dinner Meals', shortLabel: 'Dinner', group: 'meals', unit: 'Meals', icon: '🍛' },
  { key: 'HI_TEA', label: 'Hi-Tea Catering', shortLabel: 'Hi-Tea', group: 'meals', unit: 'Meals', icon: '🍰' },

  // 3. Flag Off Ceremonial Provisions (7 Columns)
  { key: 'GARLAND_VEHICLE', label: 'Vehicle Garlands', shortLabel: 'Veh. Garland', group: 'flagoff', unit: 'Pcs', icon: '🌸' },
  { key: 'GARLAND_STAGE', label: 'Stage Garlands', shortLabel: 'Stage Garland', group: 'flagoff', unit: 'Pcs', icon: '🌺' },
  { key: 'SWEETS', label: 'Sweets / Prasad', shortLabel: 'Sweets (Pcs)', group: 'flagoff', unit: 'Pcs', icon: '🍬' },
  { key: 'COCONUTS', label: 'Coconuts', shortLabel: 'Coconuts', group: 'flagoff', unit: 'Pcs', icon: '🥥' },
  { key: 'LAMP', label: 'Traditional Lamp', shortLabel: 'Puja Lamp', group: 'flagoff', unit: 'Units', icon: '🪔' },
  { key: 'DRONE', label: 'Drone Aerial Media', shortLabel: 'Drone', group: 'flagoff', unit: 'Events', icon: '🚁' },
  { key: 'PHOTOGRAPHER', label: 'Photographer', shortLabel: 'Photo', group: 'flagoff', unit: 'Events', icon: '📸' },

  // 4. Industrial Visit Arrangements (5 Columns)
  { key: 'IV_MEMENTO', label: 'Mementos Gifted', shortLabel: 'Mementos', group: 'visit', unit: 'Pcs', icon: '🏆' },
  { key: 'IV_BREAKFAST', label: 'Visit Breakfast / Snacks', shortLabel: 'B\'fast/Snacks', group: 'visit', unit: 'Plates', icon: '🥐' },
  { key: 'IV_TEA', label: 'Visit Tea / Coffee', shortLabel: 'Tea/Coffee', group: 'visit', unit: 'Cups', icon: '🍵' },
  { key: 'IV_MEALS', label: 'Visit Lunch / Dinner', shortLabel: 'Meals', group: 'visit', unit: 'Meals', icon: '🍽️' },
  { key: 'IV_PHOTO', label: 'Visit Photography / Videography', shortLabel: 'Photo/Video', group: 'visit', unit: 'Visits', icon: '🎥' },

  // 5. Stationery Requirements (2 Columns)
  { key: 'ST_ITEMS', label: 'Stationery Quantity', shortLabel: 'Quantity', group: 'stationery', unit: 'Qty', icon: '✏️' },
  { key: 'ST_AMOUNT', label: 'Stationery Value', shortLabel: 'Value (₹)', group: 'stationery', unit: 'INR', icon: '₹', money: true }
];

const BILLING_GROUPS = {
  pantry:     { label: 'Pantry & Table Refreshments', color: 'var(--primary)', bg: 'rgba(59, 130, 246, 0.12)', cell: '' },
  meals:      { label: 'Food & Meal Arrangements', color: '#D97706', bg: 'rgba(245, 158, 11, 0.12)', cell: 'background-color: rgba(245, 158, 11, 0.04);' },
  flagoff:    { label: 'Flag Off Ceremonial Provisions', color: '#7C3AED', bg: 'rgba(124, 58, 237, 0.12)', cell: 'background-color: rgba(124, 58, 237, 0.04);' },
  visit:      { label: 'Industrial Visit Services', color: '#0F766E', bg: 'rgba(15, 118, 110, 0.12)', cell: 'background-color: rgba(15, 118, 110, 0.04);' },
  stationery: { label: 'Stationery Requirements', color: '#4D7C0F', bg: 'rgba(77, 124, 15, 0.12)', cell: 'background-color: rgba(77, 124, 15, 0.04);' }
};

const billingCount = (group) => BILLING_ITEMS.filter(i => i.group === group).length;
const billingFmt = (item, v) => item.money ? '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : v;

// A spreadsheet treats a cell that starts with = + - @ (or a tab/CR) as a formula: neutralise it
// and keep the CSV quoting intact.
const csvCell = (value) => {
  let text = String(value === null || value === undefined ? '' : value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
};

const ReportsComponent = {
  containerId: 'reportsView',
  reportData: null,
  billingFilter: '',
  tab: 'billing',          // 'billing' (the billing matrix) | 'analytics' (charts)

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'reports') {
        this.render();
      }
    });
  },

  // The two tabs share this bar; each view draws it at the top.
  renderTabs() {
    const billingOn = this.tab !== 'analytics';
    return `
      <div class="an-tabs" role="group" aria-label="Report type">
        <button type="button" class="btn btn-secondary btn-sm ${billingOn ? 'active' : ''}" aria-pressed="${billingOn ? 'true' : 'false'}" data-onclick="ReportsComponent.setTab('billing')">Billing matrix</button>
        <button type="button" class="btn btn-secondary btn-sm ${billingOn ? '' : 'active'}" aria-pressed="${billingOn ? 'false' : 'true'}" data-onclick="ReportsComponent.setTab('analytics')">Analytics</button>
      </div>
    `;
  },

  setTab(tab) {
    const next = tab === 'analytics' ? 'analytics' : 'billing';
    if (next === this.tab) return;
    this.tab = next;
    this.render();
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    if (this.tab === 'analytics' && window.AnalyticsComponent) {
      await window.AnalyticsComponent.render(container);
      return;
    }

    container.innerHTML = `
      ${this.renderTabs()}
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Executive Reports & Billing Analytics</h1>
          <p class="page-subtitle">Consolidated debit code / project code billing matrix with column-wise breakdown of pantry refreshments, catering meals, flag off provisions, industrial visits and stationery requirements</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-dl" data-onclick="ReportsComponent.exportToCSV(this)" title="Download consolidated billing report as CSV spreadsheet">
            <svg class="dl-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <svg class="dl-tick" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 12.5 10 17.5 19 7"/></svg>
            <span class="dl-label">Download CSV</span>
          </button>
          <button class="btn btn-primary btn-dl" data-onclick="ReportsComponent.downloadPDF(this)" title="Download / Print consolidated billing report as PDF">
            <svg class="dl-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
            <svg class="dl-tick" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 12.5 10 17.5 19 7"/></svg>
            <span class="dl-label">Download PDF / Print</span>
          </button>
        </div>
      </div>

      <!-- Printable Banner for PDF Export -->
      <div class="print-header-banner">
        <div style="display: flex; justify-content: space-between; align-items: flex-end;">
          <div>
            <h2 style="font-size: 14pt; margin: 0; font-weight: 800; color: #000;">LARSEN & TOUBRO - CORPORATE ADMINISTRATION SERVICES</h2>
            <h3 style="font-size: 11pt; margin: 2px 0 0 0; font-weight: 600; color: #333;">Consolidated Project / Debit Code Billing Statement</h3>
          </div>
          <div style="text-align: right; font-size: 8pt; color: #555;">
            <div><strong>Generated:</strong> ${esc(new Date().toLocaleString())}</div>
            <div><strong>Scope:</strong> Pantry, Food, Flag Off, Industrial Visit & Stationery</div>
          </div>
        </div>
      </div>

      <div id="reportsContentArea">
        <div style="text-align: center; padding: 40px; color: var(--text-muted);">Aggregating consolidated billing matrix...</div>
      </div>
    `;

    await this.loadReportData();
  },

  async loadReportData() {
    const container = document.getElementById('reportsContentArea');
    if (!container) return;

    try {
      const rep = await API.getReports();
      this.reportData = rep;

      const rooms = rep.room_utilization || [];
      const billing = rep.project_billing_stats || [];
      const pantry = rep.pantry_summary || [];
      const fo = rep.flag_off_summary || {};
      const sla = rep.sla_metrics || {};

      const totalPantryUnits = pantry.reduce((acc, p) => acc + (p.total_quantity || 0), 0);
      const totalGarlands = fo.total_garland_vehicles || 0;
      const totalSweets = fo.total_sweets_pieces || 0;

      container.innerHTML = `
        <!-- High-level Metric Cards -->
        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Active Project / Debit Codes</span>
            <div class="kpi-value" style="color: #2563EB;">${esc(billing.length)}</div>
            <span class="kpi-subtext">Billing cost centers</span>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">Pantry Refreshments Served</span>
            <div class="kpi-value" style="color: #D97706;">${esc(totalPantryUnits)}</div>
            <span class="kpi-subtext">Beverages & table snacks</span>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">Flag Off Ceremonies</span>
            <div class="kpi-value" style="color: #7C3AED;">${esc(fo.total_ceremonies || 0)}</div>
            <span class="kpi-subtext">${esc(totalGarlands)} Garlands &bull; ${esc(totalSweets)} Sweets</span>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">SLA Compliance Rate</span>
            <div class="kpi-value" style="color: #059669;">${esc(sla.sla_met_pct != null ? sla.sla_met_pct + '%' : '—')}</div>
            <span class="kpi-subtext">Avg Response: ${esc(sla.avg_response_mins != null ? sla.avg_response_mins + ' mins' : '—')}</span>
          </div>
        </div>

        <!-- 1. CONSOLIDATED COLUMN-WISE BILLING MATRIX TABLE -->
        <div class="card-table-wrapper" style="margin-bottom: 24px;">
          <div class="table-toolbar">
            <div>
              <div style="font-weight: 700; font-size: 1.05rem; color: var(--text-main); display: flex; align-items: center; gap: 8px;">
                <span>Consolidated Project / Debit Code Billing Matrix</span>
                <span class="nav-badge badge-primary" style="font-size: 0.72rem;">${esc(billing.length)} Cost Centers</span>
              </div>
              <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 2px;">
                Consolidated billing register with individual columns for each pantry refreshment, breakfast/meal arrangement, flag off provision, industrial visit service and stationery requirement
              </div>
            </div>
            
            <div class="table-search-box" style="width: 260px;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--text-muted);"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" class="table-search-input" id="billingSearchInput" placeholder="Filter project code, dept..." value="${esc(this.billingFilter || '')}">
            </div>
          </div>

          <div style="overflow-x: auto; max-height: 540px; border-radius: var(--radius-md);">
            <table class="billing-matrix-table" id="projectBillingTable">
              <thead>
                <!-- Super Header Row -->
                <tr>
                  <th rowspan="2" class="sticky-col" style="min-width: 140px; text-align: left; vertical-align: middle;">Project / Debit Code</th>
                  <th rowspan="2" style="min-width: 65px; text-align: center; vertical-align: middle;">Dept</th>
                  <th rowspan="2" style="min-width: 60px; text-align: center; vertical-align: middle;">Total Reqs</th>
                  ${Object.keys(BILLING_GROUPS).map((g, i) => `
                  <th colspan="${esc(billingCount(g))}" style="background-color: ${esc(BILLING_GROUPS[g].bg)}; color: ${esc(BILLING_GROUPS[g].color)}; font-weight: 800; border-left: 1px solid var(--border-subtle);">
                    ${esc(BILLING_GROUPS[g].label)}
                  </th>`).join('')}
                </tr>
                <!-- Sub-header Row with Individual Item Columns -->
                <tr>
                  ${BILLING_ITEMS.map(item => `
                    <th style="font-size: 0.72rem; min-width: 58px; text-align: center;" title="${esc(item.label)} (${esc(item.unit)})">
                      <div>${esc(item.icon)}</div>
                      <div style="margin-top: 2px;">${esc(item.shortLabel)}</div>
                    </th>
                  `).join('')}
                </tr>
              </thead>
              <tbody id="billingTableBody">
                ${this.renderBillingTableBody(billing, this.billingFilter)}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Hidden Print Signatures for PDF -->
        <div class="print-footer-signatures">
          <div><strong>Prepared By:</strong> Corporate Admin Executive</div>
          <div><strong>Verified By:</strong> Finance & Cost Accounting</div>
          <div><strong>Approved By:</strong> Head of Corporate Administration</div>
        </div>

        <!-- 2. LOWER SECTION: CONFERENCE ROOM UTILIZATION & OVERALL CONSUMPTION -->
        <div style="display: grid; grid-template-columns: 1.1fr 0.9fr; gap: 24px; margin-bottom: 24px;">
          <!-- Conference Room Utilization Table -->
          <div class="card-table-wrapper" style="padding: 20px;">
            <div style="font-weight: 700; font-size: 1rem; margin-bottom: 4px;">Conference Room Utilization & Capacity</div>
            <div style="font-size: 0.78rem; color: var(--text-muted); margin-bottom: 14px;">Facility booking count, completion rate, and average attendee load</div>
            <table class="data-table">
              <thead>
                <tr>
                  <th>Room</th>
                  <th>Capacity</th>
                  <th>Total Bookings</th>
                  <th>Completed</th>
                  <th>Avg Attendees</th>
                </tr>
              </thead>
              <tbody>
                ${rooms.map(r => `
                  <tr>
                    <td><strong>${esc(r.room_name)}</strong></td>
                    <td>${esc(r.capacity)} Seats</td>
                    <td><span class="nav-badge badge-primary">${esc(r.total_bookings)}</span></td>
                    <td><span style="color: #059669; font-weight: 600;">${esc(r.completed_bookings || 0)}</span></td>
                    <td>${esc(r.avg_attendees || 0)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>

          <!-- Overall Pantry & Flag Off Catalog Totals -->
          <div style="display: flex; flex-direction: column; gap: 16px;">
            <!-- Pantry Summary -->
            <div class="card-table-wrapper" style="padding: 18px;">
              <div style="font-weight: 700; font-size: 0.95rem; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center;">
                <span>Master Pantry Catalog Summary</span>
                <span class="nav-badge" style="background-color: var(--primary-subtle); color: var(--primary); font-weight: 700;">${esc(totalPantryUnits)} Total Units</span>
              </div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                ${pantry.slice(0, 8).map(p => `
                  <div style="display: flex; justify-content: space-between; align-items: center; background-color: var(--bg-subtle); padding: 8px 12px; border-radius: var(--radius-md); font-size: 0.8rem;">
                    <span style="font-weight: 500; color: var(--text-secondary);">${esc(p.service_type.replace(/_/g, ' '))}</span>
                    <span style="font-weight: 700; color: var(--primary);">${esc(p.total_quantity)}</span>
                  </div>
                `).join('')}
              </div>
            </div>

            <!-- Flag Off Resource Summary -->
            <div class="card-table-wrapper" style="padding: 18px;">
              <div style="font-weight: 700; font-size: 0.95rem; margin-bottom: 12px;">Flag Off Ceremonial Resource Totals</div>
              <div class="detail-grid" style="grid-template-columns: repeat(3, 1fr); gap: 10px;">
                <div class="detail-item"><span class="detail-label">Ceremonies</span><span class="detail-value">${esc(fo.total_ceremonies || 0)}</span></div>
                <div class="detail-item"><span class="detail-label">Vehicle Garlands</span><span class="detail-value">${esc(fo.total_garland_vehicles || 0)}</span></div>
                <div class="detail-item"><span class="detail-label">Sweets / Prasad</span><span class="detail-value">${esc(fo.total_sweets_pieces || 0)} pcs</span></div>
                <div class="detail-item"><span class="detail-label">Coconuts</span><span class="detail-value">${esc(fo.total_coconuts || 0)}</span></div>
                <div class="detail-item"><span class="detail-label">Ceremonial Lamps</span><span class="detail-value">${fo.total_ceremonies ? esc(Math.min(fo.total_ceremonies, 4)) : 0}</span></div>
                <div class="detail-item"><span class="detail-label">Drone Coverages</span><span class="detail-value">${esc(fo.drone_ceremonies || 0)}</span></div>
              </div>
            </div>
          </div>
        </div>
      `;

      // Bind live search for billing table
      const searchInput = document.getElementById('billingSearchInput');
      if (searchInput) {
        searchInput.addEventListener('input', (e) => {
          this.billingFilter = e.target.value.trim().toLowerCase();
          const tbody = document.getElementById('billingTableBody');
          if (tbody) {
            tbody.innerHTML = this.renderBillingTableBody(this.reportData.project_billing_stats || [], this.billingFilter);
          }
        });
      }

    } catch (e) {
      container.innerHTML = `<div class="toast-error" style="padding: 16px;">Failed to load report analytics: ${esc(e.message || e)}</div>`;
    }
  },

  renderBillingTableBody(billingList, filterText = '') {
    const filtered = billingList.filter(b => {
      if (!filterText) return true;
      const code = String(b.project_code || '').toLowerCase();
      const depts = String(b.departments || '').toLowerCase();
      return code.includes(filterText) || depts.includes(filterText);
    });

    if (filtered.length === 0) {
      return `
        <tr>
          <td colspan="${esc(BILLING_ITEMS.length + 3)}" style="text-align: center; padding: 24px; color: var(--text-muted); font-size: 0.85rem;">
            No project / debit code billing records found matching "${esc(filterText)}".
          </td>
        </tr>
      `;
    }

    // Accumulators for footer total row
    let totalReqsSum = 0;
    const itemSums = {};
    BILLING_ITEMS.forEach(item => { itemSums[item.key] = 0; });

    const rowsHtml = filtered.map(b => {
      const counts = b.item_counts || {};
      totalReqsSum += (b.total_requests || 0);

      const itemCells = BILLING_ITEMS.map(item => {
        const val = counts[item.key] || 0;
        itemSums[item.key] += val;

        if (val > 0) {
          const g = BILLING_GROUPS[item.group];
          return `<td style="text-align: center; font-weight: 700; color: ${esc(g.color)}; ${esc(g.cell)}">${esc(billingFmt(item, val))}</td>`;
        } else {
          return `<td style="text-align: center; color: var(--text-muted); font-size: 0.75rem; opacity: 0.5;">-</td>`;
        }
      }).join('');

      return `
        <tr>
          <td class="sticky-col">
            <span style="font-family: 'IBM Plex Mono', monospace; font-weight: 700; font-size: 0.86rem; color: var(--primary);">
              ${esc(b.project_code)}
            </span>
          </td>
          <td style="text-align: center; font-size: 0.78rem; font-weight: 600; color: var(--text-secondary);">
            ${esc(b.departments || '-')}
          </td>
          <td style="text-align: center; font-weight: 700; color: var(--text-main);">
            ${esc(b.total_requests || 0)}
          </td>
          ${itemCells}
        </tr>
      `;
    }).join('');

    // Consolidated Total Summary Row
    const totalItemCells = BILLING_ITEMS.map(item => {
      const sum = itemSums[item.key] || 0;
      if (sum > 0) {
        return `<td style="text-align: center; font-weight: 800; color: ${esc(BILLING_GROUPS[item.group].color)};">${esc(billingFmt(item, sum))}</td>`;
      }
      return `<td style="text-align: center; color: var(--text-muted); font-weight: 700;">0</td>`;
    }).join('');

    const totalRow = `
      <tr style="background-color: var(--bg-subtle); border-top: 2px solid var(--border-strong); font-weight: 800;">
        <td class="sticky-col" style="font-weight: 800; color: var(--text-main); font-size: 0.82rem; background-color: var(--bg-subtle);">
          TOTAL CONSOLIDATED
        </td>
        <td style="text-align: center; font-size: 0.75rem; color: var(--text-muted);">ALL</td>
        <td style="text-align: center; font-weight: 800; color: var(--primary); font-size: 0.9rem;">${esc(totalReqsSum)}</td>
        ${totalItemCells}
      </tr>
    `;

    return rowsHtml + totalRow;
  },

  /**
   * Download button motion: the button fills with a progress sweep while the
   * file is prepared, the icon turns into a tick, then it settles back.
   * `work` runs once the sweep has had a moment to show.
   */
  _dlFx(btn, busyText, doneText, work) {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!btn || !btn.classList || reduce || btn.classList.contains('is-dl-busy')) { work(); return; }
    const label = btn.querySelector('.dl-label');
    const original = label ? label.textContent : '';
    // Pin the button's size so the label swap can't reflow the header
    btn.style.width = btn.getBoundingClientRect().width + 'px';
    btn.classList.add('is-dl-busy');
    if (label) label.textContent = busyText;
    setTimeout(() => {
      work();
      btn.classList.remove('is-dl-busy');
      btn.classList.add('is-dl-done');
      if (label) label.textContent = doneText;
      setTimeout(() => {
        btn.classList.remove('is-dl-done');
        btn.style.width = '';
        if (label) label.textContent = original;
      }, 1500);
    }, 700);
  },

  exportToCSV(btn) {
    if (!this.reportData) {
      State.showToast('No report data available to export.', 'error');
      return;
    }
    this._dlFx(btn, 'Preparing CSV…', 'Downloaded', () => this._exportCsvNow());
  },

  _exportCsvNow() {

    const billing = this.reportData.project_billing_stats || [];

    let csvContent = "data:text/csv;charset=utf-8,";
    
    // Header Line with all individual columns
    const headers = [
      "Project / Debit Code",
      "Department",
      "Total Requests",
      ...BILLING_ITEMS.map(item => csvCell(`${item.label} (${item.unit})`))
    ];
    csvContent += headers.join(",") + "\n";

    let totalReqsSum = 0;
    const itemSums = {};
    BILLING_ITEMS.forEach(item => { itemSums[item.key] = 0; });

    // Data Rows
    billing.forEach(b => {
      const counts = b.item_counts || {};
      totalReqsSum += (b.total_requests || 0);

      const row = [
        csvCell(b.project_code),
        csvCell(b.departments),
        b.total_requests || 0
      ];

      BILLING_ITEMS.forEach(item => {
        const val = counts[item.key] || 0;
        itemSums[item.key] += val;
        row.push(val);
      });

      csvContent += row.join(",") + "\n";
    });

    // Total Consolidated Summary Row
    const totalRow = [
      `"TOTAL CONSOLIDATED"`,
      `"ALL"`,
      totalReqsSum
    ];
    BILLING_ITEMS.forEach(item => {
      totalRow.push(itemSums[item.key] || 0);
    });
    csvContent += totalRow.join(",") + "\n";

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Consolidated_Billing_Report_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();

    State.showToast('Consolidated Billing Report exported to CSV successfully!', 'success');
  },

  downloadPDF(btn) {
    this._dlFx(btn, 'Preparing PDF…', 'Preview opened', () => {
      State.showToast('Opening PDF Print Preview...', 'info');
      window.print();
    });
  }
};

window.ReportsComponent = ReportsComponent;

