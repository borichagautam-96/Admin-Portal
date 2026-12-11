/**
 * Corporate Admin Services Portal - Master Data Component
 * Provides comprehensive management for Conference Rooms, Pantry Items, Locations,
 * ODC External Catering Packages, Stationery Items Master, and IT Team Notifications.
 */

const MasterDataComponent = {
  containerId: 'masterdataView',
  activeTab: 'rooms',
  cachedStationeryMaster: [],

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'masterdata') {
        this.render();
      }
    });

    State.subscribe('userChanged', () => {
      if (State.activeView === 'masterdata') {
        this.render();
      }
    });
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    if (!State.isAdmin()) {
      container.innerHTML = `
        <div class="card-table-wrapper" style="padding: 48px; text-align: center;">
          <h2 style="color: #DC2626; margin-bottom: 8px;">Admin Access Required</h2>
          <p style="color: var(--text-muted);">You need Admin or Super Admin privileges (e.g. Vikram Malhotra or Rajesh Gupta) to manage master data.</p>
        </div>
      `;
      return;
    }

    const addBtnLabels = {
      'rooms': 'Add Conference Room',
      'pantry': 'Add Pantry Item',
      'locations': 'Add Delivery Location',
      'users': 'Add User',
      'stationery_items': 'Add Stationery Item'
    };

    const isAddHidden = (this.activeTab === 'odc_packages' || this.activeTab === 'it_email');
    const currentAddLabel = addBtnLabels[this.activeTab] || 'Add Item';

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Master Data Administration</h1>
          <p class="page-subtitle">Configure conference rooms, seating capacities, pantry catalog, delivery locations, ODC packages & stationery item master</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" id="masterAddBtn" style="${isAddHidden ? 'display: none;' : ''}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
            <span id="masterAddBtnLabel">${esc(currentAddLabel)}</span>
          </button>
        </div>
      </div>

      <div class="card-table-wrapper">
        <div class="table-toolbar">
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button class="btn btn-secondary btn-sm ${this.activeTab === 'rooms' ? 'active' : ''}" data-onclick="MasterDataComponent.setTab('rooms')">
              Conference Rooms & Features
            </button>
            <button class="btn btn-secondary btn-sm ${this.activeTab === 'pantry' ? 'active' : ''}" data-onclick="MasterDataComponent.setTab('pantry')">
              Pantry Items Master
            </button>
            <button class="btn btn-secondary btn-sm ${this.activeTab === 'odc_packages' ? 'active' : ''}" data-onclick="MasterDataComponent.setTab('odc_packages')">
              ODC Catering Packages & Rates
            </button>
            <button class="btn btn-secondary btn-sm ${this.activeTab === 'locations' ? 'active' : ''}" data-onclick="MasterDataComponent.setTab('locations')">
              Locations Master
            </button>
            <button class="btn btn-secondary btn-sm ${this.activeTab === 'users' ? 'active' : ''}" data-onclick="MasterDataComponent.setTab('users')">
              Users & Roles
            </button>
            <button class="btn btn-secondary btn-sm ${this.activeTab === 'stationery_items' ? 'active' : ''}" data-onclick="MasterDataComponent.setTab('stationery_items')">
              Stationery Item Master
            </button>
            <button class="btn btn-secondary btn-sm ${this.activeTab === 'it_email' ? 'active' : ''}" data-onclick="MasterDataComponent.setTab('it_email')">
              IT Sound System Email Notification
            </button>
          </div>
        </div>

        <div id="masterTabContent" style="padding: 20px;">
          <div style="padding: 30px; text-align: center; color: var(--text-muted);">Loading master data...</div>
        </div>
      </div>
    `;

    this.bindEvents();
    await this.loadTabContent();
  },

  setTab(tab) {
    this.activeTab = tab;
    this.render();
  },

  async loadTabContent() {
    const container = document.getElementById('masterTabContent');
    const addBtnLabel = document.getElementById('masterAddBtnLabel');
    const masterAddBtn = document.getElementById('masterAddBtn');
    if (!container) return;

    if (masterAddBtn) {
      masterAddBtn.style.display = (this.activeTab === 'odc_packages' || this.activeTab === 'it_email') ? 'none' : '';
    }

    if (this.activeTab === 'rooms') {
      if (addBtnLabel) addBtnLabel.textContent = 'Add Conference Room';
      const roomsRes = await API.getConferenceRooms();
      const rooms = roomsRes.rooms || [];
      State.conferenceRooms = rooms;

      container.innerHTML = `
        <div style="margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center;">
          <span style="font-weight: 600; font-size: 0.9rem; color: var(--text-secondary);">Active Conference Rooms (${esc(rooms.length)})</span>
          <span style="font-size: 0.8rem; color: var(--text-muted);">Includes capacity thresholds, color tags & AV features</span>
        </div>
        <div style="overflow-x: auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Room Name</th>
                <th>Room Code</th>
                <th>Location</th>
                <th>Capacity</th>
                <th>Almond &amp; Cashew</th>
                <th>Features & Facilities</th>
                <th>Status</th>
                <th style="text-align: right;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rooms.map(r => {
                const facs = Array.isArray(r.facilities) ? r.facilities : (typeof r.facilities === 'string' ? JSON.parse(r.facilities || '[]') : []);
                return `
                  <tr>
                    <td>
                      <div style="font-weight: 700; display: flex; align-items: center; gap: 8px;">
                        <span style="width: 12px; height: 12px; border-radius: 50%; background-color: ${esc(r.color_code || '#2563EB')}; flex-shrink: 0;"></span>
                        <span>${esc(r.room_name)}</span>
                      </div>
                    </td>
                    <td><span style="font-family: 'IBM Plex Mono', monospace; font-size: 0.82rem;">${esc(r.room_code)}</span></td>
                    <td>${esc(r.location)}</td>
                    <td><strong style="font-size: 0.95rem; color: var(--primary);">${esc(r.capacity)}</strong> Seats</td>
                    <td>${r.cashew_bowls ? `<strong>${esc(r.cashew_bowls)}</strong> bowls` : '<span style="color: var(--text-muted);">Chosen at booking</span>'}</td>
                    <td style="max-width: 320px;">
                      <div style="display: flex; flex-wrap: wrap; gap: 4px;">
                        ${facs.map(f => `<span class="nav-badge" style="background-color: var(--primary-subtle); color: var(--primary); border: 1px solid var(--border-subtle); font-size: 0.74rem; font-weight: 600; padding: 3px 8px;">${esc(f)}</span>`).join('')}
                      </div>
                    </td>
                    <td><span class="status-pill status-${r.is_active ? 'APPROVED' : 'REJECTED'}">${r.is_active ? 'Active' : 'Inactive'}</span></td>
                    <td style="text-align: right;">
                      <div style="display: flex; gap: 6px; justify-content: flex-end;">
                        <button class="btn btn-secondary btn-sm" data-onclick="window.ModalsComponent?.openEditRoomModal(${jsArg(r.id)})">Edit</button>
                        <button class="btn btn-outline btn-sm" data-onclick="MasterDataComponent.toggleRoomActive(${jsArg(r.id)}, ${r.is_active ? 0 : 1})">${r.is_active ? 'Deactivate' : 'Activate'}</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (this.activeTab === 'pantry') {
      if (addBtnLabel) addBtnLabel.textContent = 'Add Pantry Item';
      const pRes = await API.getMasterData('pantry_item');
      const items = pRes.master_data || [];

      container.innerHTML = `
        <div style="margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center;">
          <span style="font-weight: 600; font-size: 0.9rem; color: var(--text-secondary);">Configured Pantry Refreshments (${esc(items.length)})</span>
          <span style="font-size: 0.8rem; color: var(--text-muted);">Master items applicable to both Conference Room & Pantry requests</span>
        </div>
        <div style="overflow-x: auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Item Name</th>
                <th>Category</th>
                <th>Serving Unit</th>
                <th>Status</th>
                <th style="text-align: right;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${items.map(i => {
                let isBev = false;
                let icon = '🍪';
                if (i.extra_data) {
                  try {
                    const ed = typeof i.extra_data === 'string' ? JSON.parse(i.extra_data) : i.extra_data;
                    if (ed.is_beverage !== undefined) isBev = Boolean(ed.is_beverage);
                    if (ed.icon) icon = ed.icon;
                  } catch (e) {}
                }
                const text = (String(i.item_key || '') + ' ' + String(i.display_name || '')).toUpperCase();
                const snackKeywords = ['BISCUIT', 'COOKIE', 'SNACK', 'SAVORY', 'SAVOURY', 'NUT', 'ALMOND', 'CASHEW', 'DRY_FRUIT', 'DRY FRUIT', 'FRUIT', 'CANDY', 'MINT', 'SAMOSA', 'SANDWICH', 'SWEET', 'POHA', 'PUFF'];
                if (snackKeywords.some(k => text.includes(k))) {
                  isBev = false;
                } else if (!i.extra_data || JSON.parse(i.extra_data || '{}').is_beverage === undefined) {
                  const bevKeywords = ['TEA', 'COFFEE', 'CHAI', 'JUICE', 'WATER', 'BEVERAGE', 'DRINK', 'BUTTERMILK', 'SODA', 'LATTE', 'ESPRESSO', 'SMOOTHIE'];
                  if (bevKeywords.some(k => text.includes(k))) isBev = true;
                }

                const iconMap = { 'coffee': '☕', 'tea': '🫖', 'cookie': '🍪', 'biscuit': '🍪', 'biscuits': '🍪', 'droplets': '💧', 'water': '💧', 'nut': '🥜', 'nuts': '🥜', 'sandwich': '🥟', 'snack': '🥟', 'cup-soda': '🥛', 'glass-water': '🥤' };
                if (iconMap[String(icon).toLowerCase()]) icon = iconMap[String(icon).toLowerCase()];

                return `
                  <tr>
                    <td>
                      <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 1.2rem;">${esc(icon)}</span>
                        <strong>${esc(i.display_name)}</strong>
                      </div>
                    </td>
                    <td>
                      <span class="nav-badge ${isBev ? 'badge-primary' : 'badge-warning'}" style="font-size: 0.72rem;">
                        ${isBev ? 'Beverage (Capped to Attendees)' : 'Snack / Accompaniment'}
                      </span>
                    </td>
                    <td><code>${esc(i.default_unit || 'Nos')}</code></td>
                    <td><span class="status-pill status-${i.is_active ? 'APPROVED' : 'REJECTED'}">${i.is_active ? 'Active' : 'Inactive'}</span></td>
                    <td style="text-align: right;">
                      <div style="display: flex; gap: 6px; justify-content: flex-end;">
                        <button class="btn btn-secondary btn-sm" data-onclick="window.ModalsComponent?.openEditPantryItemModal(${jsArg(i.id)}, '${esc(escape(JSON.stringify(i)))}')">Edit</button>
                        <button class="btn btn-outline btn-sm" data-onclick="MasterDataComponent.togglePantryItemActive(${jsArg(i.id)}, ${i.is_active ? 0 : 1})">${i.is_active ? 'Deactivate' : 'Activate'}</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (this.activeTab === 'odc_packages') {
      if (addBtnLabel) addBtnLabel.textContent = 'Add Package';
      const odcRes = await API.getOdcPackages();
      const packages = odcRes.packages || [];
      State.odcPackages = packages;

      container.innerHTML = `
        <div style="margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
          <div>
            <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin-bottom: 2px;">
              ODC External Catering Packages Master
            </h3>
            <p style="font-size: 0.82rem; color: var(--text-muted); margin: 0;">
              Define food dishes for each catering course and set Rate per Plate (₹/Plate) for external catering billing.
            </p>
          </div>
          <div class="nav-badge badge-primary" style="font-size: 0.8rem; padding: 6px 12px; font-weight: 600;">
            Fixed Logistics: ₹3,000 + GST
          </div>
        </div>

        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 18px;">
          ${packages.map(pkg => {
            const isVeg = pkg.food_type === 'VEG';
            return `
              <div class="card-table-wrapper" style="padding: 18px; display: flex; flex-direction: column; justify-content: space-between; border: 1.5px solid var(--border-subtle); border-radius: var(--radius-lg); background: var(--bg-surface);">
                <div>
                  <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px;">
                    <div>
                      <span class="nav-badge ${isVeg ? 'badge-success' : 'badge-primary'}" style="font-size: 0.72rem; font-weight: 700; text-transform: uppercase;">
                        ${esc(pkg.tag_badge || (isVeg ? 'Pure Vegetarian' : 'Non-Veg & Veg'))}
                      </span>
                      <h4 style="font-size: 1.05rem; font-weight: 800; color: var(--text-main); margin-top: 6px; margin-bottom: 2px;">
                        ${esc(pkg.name)}
                      </h4>
                      <div style="font-size: 0.78rem; color: var(--text-muted); font-weight: 500;">
                        ${esc(pkg.short_name)}
                      </div>
                    </div>
                    
                    <div style="text-align: right; background: var(--bg-subtle); border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: 6px 10px;">
                      <div style="font-size: 0.68rem; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Rate / Plate</div>
                      <div style="font-size: 1.15rem; font-weight: 800; color: ${isVeg ? '#16A34A' : '#0066CC'};">
                        ₹${esc(pkg.rate_per_plate)}
                        <span style="font-size: 0.7rem; font-weight: 600; color: var(--text-muted);">+ GST</span>
                      </div>
                    </div>
                  </div>

                  <div style="border-top: 1px solid var(--border-subtle); padding-top: 10px; margin-top: 8px;">
                    <table class="odc-menu-table" style="width: 100%; font-size: 0.8rem;">
                      <tbody>
                        <tr><td class="menu-category" style="width: 38%; font-weight: 600; color: var(--text-muted);">Soup:</td><td class="menu-dish">${esc(pkg.soup || '—')}</td></tr>
                        <tr><td class="menu-category" style="font-weight: 600; color: var(--text-muted);">Salad:</td><td class="menu-dish">${esc(pkg.salad || '—')}</td></tr>
                        <tr><td class="menu-category" style="font-weight: 600; color: var(--text-muted);">Curd / Accomp.:</td><td class="menu-dish">${esc(pkg.curd_accompaniments || '—')}</td></tr>
                        <tr><td class="menu-category" style="font-weight: 600; color: var(--text-muted);">Non-Veg Starter:</td><td class="menu-dish" style="${!pkg.non_veg_starter || pkg.non_veg_starter === '—' ? 'color: var(--text-muted); font-style: italic;' : ''}">${esc(pkg.non_veg_starter || '—')}</td></tr>
                        <tr><td class="menu-category" style="font-weight: 600; color: var(--text-muted);">Veg Starter:</td><td class="menu-dish" style="${!pkg.veg_starter || pkg.veg_starter === '—' ? 'color: var(--text-muted); font-style: italic;' : ''}">${esc(pkg.veg_starter || '—')}</td></tr>
                        <tr><td class="menu-category" style="font-weight: 600; color: var(--text-muted);">Non-Veg Main:</td><td class="menu-dish" style="${!pkg.non_veg_main || pkg.non_veg_main === '—' ? 'color: var(--text-muted); font-style: italic;' : ''}">${esc(pkg.non_veg_main || '—')}</td></tr>
                        <tr><td class="menu-category" style="font-weight: 600; color: var(--text-muted);">Veg Main:</td><td class="menu-dish">${esc(pkg.veg_main || '—')}</td></tr>
                        <tr><td class="menu-category" style="font-weight: 600; color: var(--text-muted);">Rice & Dal:</td><td class="menu-dish">${esc(pkg.rice_dal || '—')}</td></tr>
                        <tr><td class="menu-category" style="font-weight: 600; color: var(--text-muted);">Bread:</td><td class="menu-dish">${esc(pkg.bread || '—')}</td></tr>
                        <tr><td class="menu-category" style="font-weight: 600; color: var(--text-muted);">Dessert:</td><td class="menu-dish">${esc(pkg.dessert || '—')}</td></tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <div style="margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--border-subtle); display: flex; justify-content: flex-end;">
                  <button class="btn btn-secondary btn-sm" style="width: 100%; font-weight: 600; justify-content: center;" data-onclick="MasterDataComponent.openEditOdcModal(${jsArg(pkg.id)})">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right: 6px;"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    Edit Package & Rate
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else if (this.activeTab === 'locations') {
      if (addBtnLabel) addBtnLabel.textContent = 'Add Delivery Location';
      const locRes = await API.getLocations();
      const locs = locRes.locations || [];
      State.locations = locs;

      container.innerHTML = `
        <div style="margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center;">
          <span style="font-weight: 600; font-size: 0.9rem; color: var(--text-secondary);">Configured Delivery Locations (${esc(locs.length)})</span>
          <span style="font-size: 0.8rem; color: var(--text-muted);">Pantry, catering & ceremony drop points</span>
        </div>
        <div style="overflow-x: auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Location Name</th>
                <th>Location Code</th>
                <th>Status</th>
                <th style="text-align: right;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${locs.map(l => `
                <tr>
                  <td><strong>${esc(l.name)}</strong></td>
                  <td><code>${esc(l.code || 'N/A')}</code></td>
                  <td><span class="status-pill status-${l.is_active ? 'APPROVED' : 'REJECTED'}">${l.is_active ? 'Active' : 'Inactive'}</span></td>
                  <td style="text-align: right;">
                    <div style="display: flex; gap: 6px; justify-content: flex-end;">
                      <button class="btn btn-secondary btn-sm" data-onclick="window.ModalsComponent?.openEditLocationModal(${jsArg(l.id)}, '${esc(escape(JSON.stringify(l)))}')">Edit</button>
                      <button class="btn btn-outline btn-sm" data-onclick="MasterDataComponent.toggleLocationActive(${jsArg(l.id)}, ${l.is_active ? 0 : 1})">${l.is_active ? 'Deactivate' : 'Activate'}</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (this.activeTab === 'users') {
      if (addBtnLabel) addBtnLabel.textContent = 'Add User';
      const [uRes, rRes, dRes] = await Promise.all([
        API.getUsers(true),
        API.getRoles(),
        API.getDepartments()
      ]);
      const users = uRes.users || [];
      const roles = rRes.roles || [];
      const depts = dRes.departments || [];
      this.cachedUsers = users;
      this.cachedRoles = roles;
      this.cachedDepartments = depts;

      container.innerHTML = `
        <!-- Policy & Overview Card -->
        <div style="background: linear-gradient(135deg, #EFF6FF 0%, #F0FDF4 100%); border: 1px solid #BFDBFE; border-radius: var(--radius-lg); padding: 18px 22px; margin-bottom: 20px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px;">
            <div>
              <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px;">
                                <h3 style="font-size: 1.05rem; font-weight: 800; color: #1E3A8A; margin: 0;">User Role Access & Permission Provisioning</h3>
              </div>
              <p style="font-size: 0.84rem; color: var(--text-secondary); margin: 0; line-height: 1.5;">
                <strong>Default Policy:</strong> All new employees registered or logging in via Active Directory automatically receive 
                <span class="nav-badge badge-neutral" style="font-weight: 700;">Employee Role</span> (can submit & track requests). 
                Super Admins and Admin Managers can upgrade role privileges or manage access permissions below.
              </p>
            </div>
            <button class="btn btn-primary btn-sm" data-onclick="MasterDataComponent.openAddUserModal()">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
              Add User
            </button>
          </div>
        </div>

        <!-- Search & Filter Controls -->
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 16px;">
          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap; flex: 1;">
            <input type="text" class="form-input" id="userMasterSearch" placeholder="Search by name, employee ID, email, or dept..." style="max-width: 320px; font-size: 0.85rem;" data-oninput="MasterDataComponent.filterUsers()">
            <select class="form-select" id="userRoleFilter" style="max-width: 200px; font-size: 0.85rem;" data-onchange="MasterDataComponent.filterUsers()">
              <option value="">All Roles (All Privileges)</option>
              ${roles.map(r => `<option value="${esc(r.name)}">${esc(r.display_name)}</option>`).join('')}
            </select>
            <select class="form-select" id="userStatusFilter" style="max-width: 150px; font-size: 0.85rem;" data-onchange="MasterDataComponent.filterUsers()">
              <option value="">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="inactive">Inactive Only</option>
            </select>
          </div>
          <span style="font-size: 0.82rem; color: var(--text-muted);" id="userCountBadge">Showing ${esc(users.length)} registered users</span>
        </div>

        <!-- Users Table -->
        <div class="data-table-container" style="margin-bottom: 28px;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Employee ID</th>
                <th>Full Name</th>
                <th>Department</th>
                <th>Designation</th>
                <th>Assigned Role Access</th>
                <th>Status</th>
                <th style="text-align: right;">Actions</th>
              </tr>
            </thead>
            <tbody id="userMasterTbody">
              ${this.renderUserRows(users, roles)}
            </tbody>
          </table>
        </div>

        <!-- Role Definition & Permission Matrix -->
        <div style="background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 22px; margin-top: 16px;">
          <h4 style="font-size: 1rem; font-weight: 800; color: var(--text-main); margin-bottom: 6px; display: flex; align-items: center; gap: 8px;">
            Role Definitions & Access Matrix
          </h4>
          <p style="font-size: 0.82rem; color: var(--text-muted); margin-bottom: 16px;">
            Reference guide of functional boundaries and capabilities across portal roles.
          </p>

          <div style="overflow-x: auto;">
            <table class="data-table" style="font-size: 0.84rem;">
              <thead>
                <tr style="background: var(--bg-subtle);">
                  <th style="width: 22%;">Role</th>
                  <th style="width: 48%;">Functional Access & Capabilities</th>
                  <th style="width: 30%;">Access Level</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <div style="font-weight: 700; color: var(--text-main);">Employee</div>
                    <span style="font-size: 0.76rem; color: #16A34A; font-weight: 600;">(Default For All Users)</span>
                  </td>
                  <td>Create service requests (Conference, Pantry, Flag-Off, FATs, Stationery), track personal bookings, cancel own pending requests.</td>
                  <td><span class="status-pill status-APPROVED">Standard User</span></td>
                </tr>
                <tr>
                  <td>
                    <div style="font-weight: 700; color: var(--text-main);">Admin Executive</div>
                    <span style="font-size: 0.76rem; color: var(--text-muted);">Operations Staff</span>
                  </td>
                  <td>All Employee rights + view all portal requests, assign & execute operational tasks, dispatch hospitality & fulfill stationery requirements.</td>
                  <td><span class="status-pill status-PARTIAL_APPROVED">Operational Staff</span></td>
                </tr>
                <tr>
                  <td>
                    <div style="font-weight: 700; color: var(--text-main);">Admin Manager</div>
                    <span style="font-size: 0.76rem; color: var(--text-muted);">Management & Approver</span>
                  </td>
                  <td>All Executive rights + approve, reject, or return requests, manage priority SLAs, review expenditure, and access full reports & analytics.</td>
                  <td><span class="status-pill status-SUBMITTED">Managerial Access</span></td>
                </tr>
                <tr>
                  <td>
                    <div style="font-weight: 700; color: var(--text-main);">Admin Supervisor</div>
                    <span style="font-size: 0.76rem; color: var(--text-muted);">Team Supervision</span>
                  </td>
                  <td>All Employee rights + view all portal requests, supervise fulfillment, assign & follow up operational tasks. No approvals or user management.</td>
                  <td><span class="status-pill status-PARTIAL_APPROVED">Supervisory Staff</span></td>
                </tr>
                <tr>
                  <td>
                    <div style="font-weight: 700; color: var(--text-main);">Super Admin</div>
                    <span style="font-size: 0.76rem; color: #DC2626; font-weight: 600;">Full System Control</span>
                  </td>
                  <td>Unrestricted access: master data catalogs, define role access for all users, audit log tracking, IT notifications & system configuration.</td>
                  <td><span class="status-pill status-COMPLETED">Administrative Master</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (this.activeTab === 'stationery_items') {
      if (addBtnLabel) addBtnLabel.textContent = 'Add Stationery Item';

      try {
        const res = await API.getStationeryItems(false); // get all including inactive
        const items = res.items || [];
        this.cachedStationeryMaster = items;

        container.innerHTML = `
          <div style="margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
            <div>
              <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin-bottom: 2px;">
                Stationery Items Master Catalog (${esc(items.length)})
              </h3>
              <p style="font-size: 0.82rem; color: var(--text-muted); margin: 0;">
                Define approved corporate stationery items, units of measurement (UOM), and rate per unit.
              </p>
            </div>
            
            <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
              <input type="text" class="form-input" id="stnMasterSearch" placeholder="Search item, code, or category..." style="width: 260px; font-size: 0.84rem;" data-oninput="MasterDataComponent.filterStationeryMaster()">
              <button class="btn btn-primary btn-sm" data-onclick="MasterDataComponent.openAddStationeryModal()">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
                Add Stationery Item
              </button>
            </div>
          </div>

          <div class="data-table-container">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Item Code</th>
                  <th>Item Name</th>
                  <th>Category</th>
                  <th>UOM</th>
                  <th style="text-align: right;">Rate / UOM (₹)</th>
                  <th style="text-align: center;">Status</th>
                  <th style="text-align: right;">Actions</th>
                </tr>
              </thead>
              <tbody id="stnMasterTbody">
                ${this.renderStationeryMasterRows(items)}
              </tbody>
            </table>
          </div>
        `;
      } catch (err) {
        container.innerHTML = `<div style="color: #DC2626; padding: 20px;">Error loading stationery items: ${esc(err.message || err)}</div>`;
      }
    } else if (this.activeTab === 'it_email') {
      if (addBtnLabel) addBtnLabel.textContent = 'Save Email Config';
      
      try {
        const notifRes = await API.getItNotificationSettings();
        const cfg = notifRes.config || {};
        const recipients = notifRes.recipient_emails || [];
        const logsRes = await API.getEmailLogs();
        const logs = logsRes.logs || [];

        container.innerHTML = `
          <div style="margin-bottom: 20px;">
            <h3 style="font-size: 1.05rem; font-weight: 700; color: var(--text-main); margin-bottom: 2px;">
              IT Sound System & AV Email Notification Mailer Settings
            </h3>
            <p style="font-size: 0.82rem; color: var(--text-muted); margin: 0;">
              The IT team is emailed whenever a request needs IT support: a Conference Room booking with IT Sound System &amp; PA Audio, or a Flag Off with PA System. They are told when it is submitted, when its date, time or place changes, and when it is cancelled or rejected. No other email goes to these addresses.
            </p>
          </div>

          <div class="card-table-wrapper" style="padding: 20px; margin-bottom: 24px; border: 1px solid var(--border-subtle); border-radius: var(--radius-md); background: var(--bg-surface);">
            <div class="form-grid">
              <div class="form-group full-width">
                <label class="form-label">IT Audio / Sound Team Recipient Email IDs (Comma Separated) <span class="required">*</span></label>
                <input type="text" class="form-input" id="it_email_recipients" value="${esc(recipients.join(', '))}" placeholder="e.g. G.udaykiran@larsentoubro.com, Talegaon.helpdesk@larsentoubro.com" required>
                <span class="form-help">Enter one or multiple email addresses separated by commas. All of them are in To.</span>
              </div>

              <div class="form-group full-width" style="border-top: 1px dashed var(--border-subtle); padding-top: 14px; margin-top: 4px;">
                <label class="form-label" style="font-size: 0.95rem;">Shop Round email</label>
                <span class="form-help">Sent automatically when a conference booking asks for a Shop Round. Nothing is sent until at least one To address is entered.</span>
              </div>
              <div class="form-group">
                <label class="form-label">Shop Round: To (comma separated)</label>
                <input type="text" class="form-input" id="shop_round_to" value="${esc((cfg.shop_round_to || []).join(', '))}" placeholder="e.g. shop-head@lntpes.com">
              </div>
              <div class="form-group">
                <label class="form-label">Shop Round: Cc (comma separated)</label>
                <input type="text" class="form-input" id="shop_round_cc" value="${esc((cfg.shop_round_cc || []).join(', '))}" placeholder="e.g. security@lntpes.com, admin-head@lntpes.com">
              </div>
              <div class="form-group">
                <label class="form-label">Shop Round email</label>
                <select class="form-select" id="shop_round_notify">
                  <option value="1" ${cfg.shop_round_notify !== false ? 'selected' : ''}>On: send when a booking has a Shop Round</option>
                  <option value="0" ${cfg.shop_round_notify === false ? 'selected' : ''}>Off</option>
                </select>
              </div>

              <div class="form-group full-width" style="border-top: 1px dashed var(--border-subtle); padding-top: 14px; margin-top: 4px;">
                <label class="form-label" style="font-size: 0.95rem;">Admin team email</label>
                <span class="form-help">New requests, revised bookings and new stationery requirements are one letter: To these people, with the requester in Cc. Later mails to a requester (approved, rejected, assigned, reminder and so on) copy everyone in both lists. If no To address is entered, the Admin Manager is emailed personally instead.</span>
              </div>
              <div class="form-group">
                <label class="form-label">Admin: To (comma separated)</label>
                <input type="text" class="form-input" id="admin_to" value="${esc((cfg.admin_to || []).join(', '))}" placeholder="e.g. Talegaon.admin@larsentoubro.com">
              </div>
              <div class="form-group">
                <label class="form-label">Admin: Cc (comma separated)</label>
                <input type="text" class="form-input" id="admin_cc" value="${esc((cfg.admin_cc || []).join(', '))}" placeholder="e.g. name@larsentoubro.com">
              </div>
              <div class="form-group">
                <label class="form-label">Admin team email</label>
                <select class="form-select" id="admin_notify">
                  <option value="1" ${cfg.admin_notify !== false ? 'selected' : ''}>On: mail and copy the To / Cc list</option>
                  <option value="0" ${cfg.admin_notify === false ? 'selected' : ''}>Off: no copies, Admin Manager mailed personally</option>
                </select>
              </div>

              <div class="form-group">
                <label class="form-label">Sender Email Address (From)</label>
                <input type="email" class="form-input" id="it_smtp_from"  value="${esc(cfg.smtp_from || 'admin-portal@lntpes.com')}">
              </div>

              <div class="form-group">
                <label class="form-label">SMTP Relay Host (Intranet / Exchange)</label>
                <input type="text" class="form-input" id="it_smtp_host" value="${esc(cfg.smtp_host || 'localhost')}">
              </div>

              <div class="form-group">
                <label class="form-label">SMTP Port</label>
                <input type="number" class="form-input" id="it_smtp_port" value="${esc(cfg.smtp_port || 587)}">
              </div>

              <div class="form-group">
                <label class="form-label">SMTP Dispatch Mode</label>
                <select class="form-select" id="it_smtp_enabled">
                  <option value="0" ${!cfg.smtp_enabled ? 'selected' : ''}>Internal Mock Mailer (Logs only - Safe for Dev)</option>
                  <option value="1" ${cfg.smtp_enabled ? 'selected' : ''}>Active SMTP Relay Server (Send Live Emails)</option>
                </select>
              </div>
            </div>

            <div style="display: flex; justify-content: flex-end; gap: 12px; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border-subtle);">
              <button class="btn btn-secondary" data-onclick="MasterDataComponent.sendTestItEmail()">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                Send Test Email
              </button>
              <button class="btn btn-primary" data-onclick="MasterDataComponent.saveItEmailSettings()">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                Save Settings
              </button>
            </div>
          </div>

          <div style="margin-top: 24px;">
            <h4 style="font-size: 0.95rem; font-weight: 700; margin-bottom: 10px;">Recent IT Notification Email Dispatch Logs (${esc(logs.length)})</h4>
            <div class="data-table-container">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Recipients</th>
                    <th>Subject</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${logs.length === 0 ? '<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 20px;">No email dispatch logs yet.</td></tr>' : logs.slice(0, 10).map(l => `
                      <tr>
                        <td style="font-size: 0.8rem; white-space: nowrap; color: var(--text-muted);">${esc(l.sent_at)}</td>
                        <td style="font-size: 0.84rem; font-weight: 600;">${esc(l.recipient_emails)}</td>
                        <td style="font-size: 0.84rem;">${esc(l.subject)}</td>
                        <td><span class="nav-badge badge-success" style="font-size: 0.72rem;">${esc(l.status)}</span></td>
                      </tr>
                    `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      } catch (err) {
        container.innerHTML = `<div style="color: #DC2626; padding: 20px;">Error loading IT mailer settings: ${esc(err.message || err)}</div>`;
      }
    }
  },

  renderStationeryMasterRows(items) {
    if (items.length === 0) {
      return `<tr><td colspan="7" style="text-align: center; padding: 24px; color: var(--text-muted);">No stationery items found.</td></tr>`;
    }

    return items.map(item => `
      <tr>
        <td style="font-family: 'IBM Plex Mono', monospace; font-weight: 700; font-size: 0.85rem; color: var(--primary);">
          ${esc(item.item_code)}
        </td>
        <td>
          <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-main);">${esc(item.item_name)}</div>
        </td>
        <td>
          <span class="nav-badge" style="background: var(--bg-surface); color: var(--text-main); font-size: 0.76rem; border: 1px solid var(--border-subtle);">
            ${esc(item.category || 'General')}
          </span>
        </td>
        <td style="font-weight: 600; font-size: 0.84rem;">${esc(item.uom)}</td>
        <td style="text-align: right; font-weight: 800; font-family: 'IBM Plex Mono', monospace; font-size: 0.88rem;">
          ₹${esc(item.rate_per_uom.toLocaleString('en-IN', { minimumFractionDigits: 2 }))}
        </td>
        <td style="text-align: center;">
          <span class="nav-badge ${item.is_active ? 'badge-success' : 'badge-danger'}" style="font-size: 0.72rem; font-weight: 700;">
            ${item.is_active ? 'ACTIVE' : 'INACTIVE'}
          </span>
        </td>
        <td style="text-align: right;">
          <button class="btn btn-outline btn-sm" data-onclick="MasterDataComponent.openEditStationeryModal(${jsArg(item.id)})">
            Edit
          </button>
        </td>
      </tr>
    `).join('');
  },

  filterStationeryMaster() {
    const q = document.getElementById('stnMasterSearch')?.value?.toLowerCase().trim() || '';
    let filtered = this.cachedStationeryMaster || [];
    if (q) {
      filtered = filtered.filter(i => 
        i.item_name.toLowerCase().includes(q) || 
        i.item_code.toLowerCase().includes(q) ||
        (i.category && i.category.toLowerCase().includes(q))
      );
    }
    const tbody = document.getElementById('stnMasterTbody');
    if (tbody) tbody.innerHTML = this.renderStationeryMasterRows(filtered);
  },

  openAddStationeryModal() {
    ModalsComponent.openGenericModal({
      title: 'Add New Stationery Item to Master',
      content: `
        <form id="addStnItemForm" data-onsubmit="event.preventDefault(); MasterDataComponent.saveNewStationeryItem();">
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label">Item Code <span class="required">*</span></label>
              <input type="text" class="form-input" id="newStnCode" placeholder="e.g. STN-PAP-05" required style="font-family: 'IBM Plex Mono', monospace;">
            </div>
            <div class="form-group">
              <label class="form-label">Item Name <span class="required">*</span></label>
              <input type="text" class="form-input" id="newStnName" placeholder="e.g. A4 Copier Paper 75 GSM (500 Sheets)" required>
            </div>
            <div class="form-group">
              <label class="form-label">Category</label>
              <select class="form-select" id="newStnCategory">
                <option value="Paper Products">Paper Products</option>
                <option value="Writing Instruments">Writing Instruments</option>
                <option value="Desk Accessories">Desk Accessories</option>
                <option value="Filing & Storage">Filing & Storage</option>
                <option value="Office Equipment">Office Equipment</option>
                <option value="General Office Supplies">General Office Supplies</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Unit of Measurement (UOM) <span class="required">*</span></label>
              <select class="form-select" id="newStnUom" required>
                <option value="Nos.">Nos. (Individual Units)</option>
                <option value="Box">Box</option>
                <option value="Packet">Packet</option>
                <option value="Ream">Ream (500 Sheets)</option>
                <option value="Set">Set</option>
                <option value="Roll">Roll</option>
                <option value="Pad">Pad</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Rate per UOM (₹) <span class="required">*</span></label>
              <input type="number" step="0.01" min="0" class="form-input" id="newStnRate" placeholder="0.00" required>
            </div>
            <div class="form-group">
              <label class="form-label">Status</label>
              <select class="form-select" id="newStnActive">
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
            </div>
          </div>
        </form>
      `,
      confirmLabel: 'Add Item to Master',
      confirmClass: 'btn-primary',
      onConfirm: () => this.saveNewStationeryItem()
    });
  },

  async saveNewStationeryItem() {
    const code = document.getElementById('newStnCode')?.value?.trim().toUpperCase();
    const name = document.getElementById('newStnName')?.value?.trim();
    const cat = document.getElementById('newStnCategory')?.value?.trim() || 'General Office Supplies';
    const uom = document.getElementById('newStnUom')?.value || 'Nos.';
    const rate = parseFloat(document.getElementById('newStnRate')?.value || 0);
    const active = document.getElementById('newStnActive')?.value === '1';

    if (!code || !name) {
      State.showToast('Item Code and Item Name are required.', 'error');
      return;
    }

    try {
      await API.addStationeryItem({
        item_code: code,
        item_name: name,
        category: cat,
        uom: uom,
        rate_per_uom: rate,
        is_active: active
      });
      State.showToast(`Stationery item '${name}' added to master catalog.`, 'success');
      ModalsComponent.closeModal();
      this.loadTabContent();
    } catch (err) {
      State.showToast(err.message || 'Failed to add stationery item.', 'error');
    }
  },

  openEditStationeryModal(itemId) {
    const item = (this.cachedStationeryMaster || []).find(i => i.id === itemId);
    if (!item) return;

    ModalsComponent.openGenericModal({
      title: `Edit Stationery Item: ${item.item_code}`,
      content: `
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Item Code</label>
            <input type="text" class="form-input" value="${esc(item.item_code)}" readonly style="background: var(--bg-surface); font-family: 'IBM Plex Mono', monospace;">
          </div>
          <div class="form-group">
            <label class="form-label">Item Name <span class="required">*</span></label>
            <input type="text" class="form-input" id="editStnName" value="${esc(item.item_name)}" required>
          </div>
          <div class="form-group">
            <label class="form-label">Category</label>
            <select class="form-select" id="editStnCategory">
              <option value="Paper Products" ${item.category === 'Paper Products' ? 'selected' : ''}>Paper Products</option>
              <option value="Writing Instruments" ${item.category === 'Writing Instruments' ? 'selected' : ''}>Writing Instruments</option>
              <option value="Desk Accessories" ${item.category === 'Desk Accessories' ? 'selected' : ''}>Desk Accessories</option>
              <option value="Filing & Storage" ${item.category === 'Filing & Storage' ? 'selected' : ''}>Filing & Storage</option>
              <option value="Office Equipment" ${item.category === 'Office Equipment' ? 'selected' : ''}>Office Equipment</option>
              <option value="General Office Supplies" ${item.category === 'General Office Supplies' ? 'selected' : ''}>General Office Supplies</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Unit of Measurement (UOM) <span class="required">*</span></label>
            <select class="form-select" id="editStnUom" required>
              <option value="Nos." ${item.uom === 'Nos.' ? 'selected' : ''}>Nos. (Individual Units)</option>
              <option value="Box" ${item.uom === 'Box' ? 'selected' : ''}>Box</option>
              <option value="Packet" ${item.uom === 'Packet' ? 'selected' : ''}>Packet</option>
              <option value="Ream" ${item.uom === 'Ream' ? 'selected' : ''}>Ream (500 Sheets)</option>
              <option value="Set" ${item.uom === 'Set' ? 'selected' : ''}>Set</option>
              <option value="Roll" ${item.uom === 'Roll' ? 'selected' : ''}>Roll</option>
              <option value="Pad" ${item.uom === 'Pad' ? 'selected' : ''}>Pad</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Rate per UOM (₹) <span class="required">*</span></label>
            <input type="number" step="0.01" min="0" class="form-input" id="editStnRate" value="${esc(item.rate_per_uom)}" required>
          </div>
          <div class="form-group">
            <label class="form-label">Status</label>
            <select class="form-select" id="editStnActive">
              <option value="1" ${item.is_active ? 'selected' : ''}>Active</option>
              <option value="0" ${!item.is_active ? 'selected' : ''}>Inactive</option>
            </select>
          </div>
        </div>
      `,
      confirmLabel: 'Save Changes',
      confirmClass: 'btn-primary',
      onConfirm: () => this.saveEditStationeryItem(itemId)
    });
  },

  async saveEditStationeryItem(itemId) {
    const name = document.getElementById('editStnName')?.value?.trim();
    const cat = document.getElementById('editStnCategory')?.value?.trim();
    const uom = document.getElementById('editStnUom')?.value;
    const rate = parseFloat(document.getElementById('editStnRate')?.value || 0);
    const active = document.getElementById('editStnActive')?.value === '1';

    try {
      await API.updateStationeryItem(itemId, {
        item_name: name,
        category: cat,
        uom: uom,
        rate_per_uom: rate,
        is_active: active
      });
      State.showToast('Stationery item updated in master catalog.', 'success');
      ModalsComponent.closeModal();
      this.loadTabContent();
    } catch (err) {
      State.showToast(err.message || 'Failed to update stationery item.', 'error');
    }
  },

  async openEditOdcModal(pkgId) {
    const pkg = (State.odcPackages || []).find(p => p.id === pkgId);
    if (!pkg) {
      State.showToast('ODC Package not found.', 'error');
      return;
    }

    const modalBody = `
      <form id="editOdcPackageForm" data-onsubmit="event.preventDefault(); MasterDataComponent.saveOdcPackage(${jsArg(pkg.id)});">
        <div class="form-grid" style="grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 12px;">
          <div class="form-group">
            <label class="form-label">Package Name</label>
            <input type="text" class="form-input" id="odc_name" value="${esc(pkg.name || '')}" required>
          </div>
          <div class="form-group">
            <label class="form-label">Rate / Plate (₹) <span class="required">*</span></label>
            <input type="number" step="1" min="100" class="form-input" id="odc_rate" value="${esc(pkg.rate_per_plate || 1050)}" required style="font-weight: 700; color: var(--primary);">
          </div>
        </div>

        <div class="form-grid" style="grid-template-columns: 1.4fr 1fr 1fr; gap: 14px; margin-bottom: 16px;">
          <div class="form-group">
            <label class="form-label">Short Name / Package Title</label>
            <input type="text" class="form-input" id="odc_short_name" value="${esc(pkg.short_name || '')}">
          </div>
          <div class="form-group">
            <label class="form-label">Tag Badge</label>
            <input type="text" class="form-input" id="odc_tag_badge" value="${esc(pkg.tag_badge || '')}">
          </div>
          <div class="form-group">
            <label class="form-label">Food Type</label>
            <select class="form-select" id="odc_food_type">
              <option value="MIXED" ${pkg.food_type === 'MIXED' ? 'selected' : ''}>Mixed (Veg & Non-Veg)</option>
              <option value="VEG" ${pkg.food_type === 'VEG' ? 'selected' : ''}>Pure Vegetarian</option>
            </select>
          </div>
        </div>

        <h4 style="font-size: 0.92rem; font-weight: 700; color: var(--text-main); margin-bottom: 10px; border-bottom: 1px solid var(--border-subtle); padding-bottom: 4px;">
          Define Food Items by Category
        </h4>

        <div class="form-grid" style="grid-template-columns: 1fr 1fr; gap: 12px;">
          <div class="form-group">
            <label class="form-label">Soup</label>
            <input type="text" class="form-input" id="odc_soup" value="${esc(pkg.soup || '')}">
          </div>
          <div class="form-group">
            <label class="form-label">Salad</label>
            <input type="text" class="form-input" id="odc_salad" value="${esc(pkg.salad || '')}">
          </div>

          <div class="form-group">
            <label class="form-label">Curd / Accompaniments</label>
            <input type="text" class="form-input" id="odc_curd" value="${esc(pkg.curd_accompaniments || '')}">
          </div>
          <div class="form-group">
            <label class="form-label">Dessert</label>
            <input type="text" class="form-input" id="odc_dessert" value="${esc(pkg.dessert || '')}">
          </div>

          <div class="form-group">
            <label class="form-label">Non-Veg Starter</label>
            <input type="text" class="form-input" id="odc_non_veg_starter" value="${esc(pkg.non_veg_starter || '')}" placeholder="Leave — if none">
          </div>
          <div class="form-group">
            <label class="form-label">Veg Starter</label>
            <input type="text" class="form-input" id="odc_veg_starter" value="${esc(pkg.veg_starter || '')}" placeholder="Leave — if none">
          </div>

          <div class="form-group">
            <label class="form-label">Non-Veg Main</label>
            <input type="text" class="form-input" id="odc_non_veg_main" value="${esc(pkg.non_veg_main || '')}" placeholder="Leave — if none">
          </div>
          <div class="form-group">
            <label class="form-label">Veg Main</label>
            <input type="text" class="form-input" id="odc_veg_main" value="${esc(pkg.veg_main || '')}">
          </div>

          <div class="form-group">
            <label class="form-label">Rice & Dal</label>
            <input type="text" class="form-input" id="odc_rice_dal" value="${esc(pkg.rice_dal || '')}">
          </div>
          <div class="form-group">
            <label class="form-label">Bread</label>
            <input type="text" class="form-input" id="odc_bread" value="${esc(pkg.bread || '')}">
          </div>
        </div>

        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px; border-top: 1px solid var(--border-subtle); padding-top: 14px;">
          <button type="button" class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary" id="saveOdcBtn">Save Package & Rates</button>
        </div>
      </form>
    `;

    if (window.ModalsComponent) {
      window.ModalsComponent.openCustomModal(`Edit ODC Catering Package - ${pkg.name}`, modalBody);
    }
  },

  async saveOdcPackage(pkgId) {
    const saveBtn = document.getElementById('saveOdcBtn');
    if (saveBtn) saveBtn.disabled = true;

    const payload = {
      name: document.getElementById('odc_name')?.value?.trim() || 'Option 1',
      rate_per_plate: parseFloat(document.getElementById('odc_rate')?.value || 1050),
      short_name: document.getElementById('odc_short_name')?.value?.trim() || '',
      tag_badge: document.getElementById('odc_tag_badge')?.value?.trim() || '',
      food_type: document.getElementById('odc_food_type')?.value || 'MIXED',
      soup: document.getElementById('odc_soup')?.value?.trim() || '—',
      salad: document.getElementById('odc_salad')?.value?.trim() || '—',
      curd_accompaniments: document.getElementById('odc_curd')?.value?.trim() || '—',
      non_veg_starter: document.getElementById('odc_non_veg_starter')?.value?.trim() || '—',
      veg_starter: document.getElementById('odc_veg_starter')?.value?.trim() || '—',
      non_veg_main: document.getElementById('odc_non_veg_main')?.value?.trim() || '—',
      veg_main: document.getElementById('odc_veg_main')?.value?.trim() || '—',
      rice_dal: document.getElementById('odc_rice_dal')?.value?.trim() || '—',
      bread: document.getElementById('odc_bread')?.value?.trim() || '—',
      dessert: document.getElementById('odc_dessert')?.value?.trim() || '—'
    };

    try {
      await API.updateOdcPackage(pkgId, payload);
      State.showToast(`ODC Package '${payload.name}' updated with Rate ₹${payload.rate_per_plate}/plate!`, 'success');
      if (window.ModalsComponent) window.ModalsComponent.closeModal();
      
      const res = await API.getOdcPackages();
      State.odcPackages = res.packages || [];
      this.loadTabContent();
    } catch (err) {
      State.showToast(err.message || 'Failed to update ODC package.', 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  },

  async saveItEmailSettings() {
    const rawEmails = document.getElementById('it_email_recipients')?.value || '';
    const emails = rawEmails.split(',').map(e => e.trim()).filter(Boolean);
    if (emails.length === 0) {
      State.showToast('Please specify at least one valid IT Team recipient email address.', 'error');
      return;
    }

    const listOf = (id) => (document.getElementById(id)?.value || '').split(/[,;]/).map(e => e.trim()).filter(Boolean);
    const payload = {
      emails: emails,
      shop_round_to: listOf('shop_round_to'),
      shop_round_cc: listOf('shop_round_cc'),
      shop_round_notify: document.getElementById('shop_round_notify')?.value !== '0',
      admin_to: listOf('admin_to'),
      admin_cc: listOf('admin_cc'),
      admin_notify: document.getElementById('admin_notify')?.value !== '0',
      smtp_from: document.getElementById('it_smtp_from')?.value || 'admin-portal@lntpes.com',
      smtp_host: document.getElementById('it_smtp_host')?.value || 'localhost',
      smtp_port: parseInt(document.getElementById('it_smtp_port')?.value || 587),
      smtp_user: document.getElementById('it_smtp_user')?.value || '',
      smtp_enabled: document.getElementById('it_smtp_enabled')?.value === '1',
      auto_notify_on_submission: true
    };

    try {
      await API.updateItNotificationSettings(payload);
      State.showToast(`Saved IT notification recipients (${emails.length} email addresses configured).`, 'success');
      this.loadTabContent();
    } catch (err) {
      State.showToast(err.message || 'Failed to save settings.', 'error');
    }
  },

  async sendTestItEmail() {
    const rawEmails = document.getElementById('it_email_recipients')?.value || '';
    const emails = rawEmails.split(',').map(e => e.trim()).filter(Boolean);
    
    try {
      State.showToast('Dispatching test notification email...', 'info');
      const res = await API.sendTestItEmail(emails);
      State.showToast(`Test email successfully sent to ${res.recipients.join(', ')}!`, 'success');
      this.loadTabContent();
    } catch (err) {
      State.showToast(err.message || 'Failed to send test email.', 'error');
    }
  },

  async toggleRoomActive(roomId, newActiveState) {
    try {
      await API.updateRoom(roomId, { is_active: newActiveState });
      State.showToast(`Room ${newActiveState ? 'activated' : 'deactivated'} successfully.`, 'success');
      this.loadTabContent();
    } catch (e) {
      State.showToast('Failed to update room status: ' + (e.message || e), 'error');
    }
  },

  async togglePantryItemActive(itemId, newActiveState) {
    try {
      await API.updatePantryItem(itemId, { is_active: newActiveState });
      State.showToast(`Pantry item ${newActiveState ? 'activated' : 'deactivated'} successfully.`, 'success');
      this.loadTabContent();
    } catch (e) {
      State.showToast('Failed to update item status: ' + (e.message || e), 'error');
    }
  },

  async toggleLocationActive(locId, newActiveState) {
    try {
      await API.updateLocation(locId, { is_active: newActiveState });
      State.showToast(`Delivery location ${newActiveState ? 'activated' : 'deactivated'} successfully.`, 'success');
      const locRes = await API.getLocations();
      State.locations = locRes.locations || [];
      this.loadTabContent();
    } catch (e) {
      State.showToast('Failed to update location status: ' + (e.message || e), 'error');
    }
  },


  renderUserRows(users, roles) {
    if (!users || users.length === 0) {
      return `<tr><td colspan="7" style="text-align: center; color: var(--text-muted); padding: 24px;">No users found matching filter criteria.</td></tr>`;
    }
    const currentIsSuper = State.currentUser?.role_name === 'SUPER_ADMIN';
    const currentIsAdmin = State.isAdmin();

    return users.map(u => {
      const isCurrent = State.currentUser?.id === u.id;
      const roleColor = u.role_name === 'SUPER_ADMIN' ? 'badge-primary' : 
                        u.role_name === 'ADMIN_MANAGER' ? 'badge-secondary' : 
                        u.role_name === 'ADMIN_EXECUTIVE' ? 'badge-warning' :
                        u.role_name === 'ADMIN_SUPERVISOR' ? 'badge-secondary' :
                        u.role_name === 'DEPARTMENT_HEAD' ? 'badge-primary' : 'badge-neutral';

      return `
        <tr>
          <td>
            <strong style="font-family: 'IBM Plex Mono', monospace; font-size: 0.88rem;">${esc(u.employee_id)}</strong>
            ${isCurrent ? '<span style="font-size: 0.72rem; color: var(--primary); margin-left: 4px; font-weight: 700;">(You)</span>' : ''}
          </td>
          <td>
            <div style="display: flex; align-items: center; gap: 8px;">
              <div style="width: 28px; height: 28px; border-radius: 50%; background: var(--primary-light); color: var(--primary); display: flex; align-items: center; justify-content: center; font-size: 0.76rem; font-weight: 700;">
                ${esc(u.avatar_url || (u.employee_id ? u.employee_id.slice(0, 2).toUpperCase() : 'EM'))}
              </div>
              <div>
                <span style="font-weight: 600;">${esc(u.name)}</span>
                <div style="font-size: 0.76rem; color: var(--text-muted);">${esc(u.email)}</div>
              </div>
            </div>
          </td>
          <td>${esc(u.department_name || '—')}</td>
          <td><span style="font-size: 0.82rem; color: var(--text-secondary);">${esc(u.designation || 'Staff')}</span></td>
          <td>
            ${currentIsAdmin ? `
              <select class="form-select form-select-sm" style="font-size: 0.82rem; font-weight: 600; min-width: 140px;" data-onchange="MasterDataComponent.changeUserRole(${jsArg(u.id)}, this.value)">
                ${roles.map(r => `
                  <option value="${esc(r.id)}" ${r.id === u.role_id ? 'selected' : ''}>${esc(r.display_name)}</option>
                `).join('')}
              </select>
            ` : `
              <span class="nav-badge ${esc(roleColor)}">${esc(u.role_display_name)}</span>
            `}
          </td>
          <td>
            <span class="status-pill status-${u.is_active ? 'APPROVED' : 'REJECTED'}">
              ${u.is_active ? 'Active' : 'Inactive'}
            </span>
          </td>
          <td style="text-align: right;">
            <div style="display: flex; gap: 6px; justify-content: flex-end;">
              <button class="btn btn-secondary btn-sm" data-onclick="MasterDataComponent.openEditUserModal(${jsArg(u.id)})">Edit</button>
              ${!isCurrent ? `
                <button class="btn btn-outline btn-sm" data-onclick="MasterDataComponent.toggleUserActive(${jsArg(u.id)}, ${u.is_active ? 0 : 1})">
                  ${u.is_active ? 'Deactivate' : 'Activate'}
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  filterUsers() {
    const q = document.getElementById('userMasterSearch')?.value?.toLowerCase().trim() || '';
    const roleFilter = document.getElementById('userRoleFilter')?.value || '';
    const statusFilter = document.getElementById('userStatusFilter')?.value || '';

    let filtered = this.cachedUsers || [];

    if (q) {
      filtered = filtered.filter(u => 
        (u.name && u.name.toLowerCase().includes(q)) ||
        (u.employee_id && u.employee_id.toLowerCase().includes(q)) ||
        (u.email && u.email.toLowerCase().includes(q)) ||
        (u.department_name && u.department_name.toLowerCase().includes(q)) ||
        (u.designation && u.designation.toLowerCase().includes(q))
      );
    }

    if (roleFilter) {
      filtered = filtered.filter(u => u.role_name === roleFilter);
    }

    if (statusFilter === 'active') {
      filtered = filtered.filter(u => u.is_active === 1 || u.is_active === true);
    } else if (statusFilter === 'inactive') {
      filtered = filtered.filter(u => u.is_active === 0 || u.is_active === false);
    }

    const tbody = document.getElementById('userMasterTbody');
    if (tbody) tbody.innerHTML = this.renderUserRows(filtered, this.cachedRoles || []);

    const countBadge = document.getElementById('userCountBadge');
    if (countBadge) countBadge.textContent = `Showing ${filtered.length} of ${(this.cachedUsers || []).length} registered users`;
  },

  async changeUserRole(userId, newRoleId) {
    try {
      const res = await API.updateUserRole(userId, parseInt(newRoleId));
      State.showToast(res.message || 'User role updated successfully.', 'success');
      
      // If current user updated their own role, refresh session
      if (State.currentUser && State.currentUser.id === userId) {
        const uRes = await API.getCurrentUser();
        State.setUser(uRes.user);
      }
      this.loadTabContent();
    } catch (err) {
      State.showToast(err.message || 'Failed to update user role.', 'error');
      this.loadTabContent();
    }
  },

  async toggleUserActive(userId, newActiveState) {
    try {
      await API.toggleUserActive(userId, newActiveState);
      State.showToast(`User ${newActiveState ? 'activated' : 'deactivated'} successfully.`, 'success');
      this.loadTabContent();
    } catch (err) {
      State.showToast(err.message || 'Failed to update user status.', 'error');
    }
  },

  openAddUserModal() {
    const roles = this.cachedRoles || [];
    const depts = this.cachedDepartments || [];

    ModalsComponent.openGenericModal({
      title: 'Register New User & Define Role Access',
      content: `
        <form id="addUserForm" data-onsubmit="event.preventDefault(); MasterDataComponent.saveNewUser();">
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label">Employee ID <span class="required">*</span></label>
              <input type="text" class="form-input" id="newUserEmpId" placeholder="e.g. EMP205 or ADM108" required style="font-family: 'IBM Plex Mono', monospace; text-transform: uppercase;">
              <span class="form-help">Unique corporate identity / AD username</span>
            </div>

            <div class="form-group">
              <label class="form-label">Full Name <span class="required">*</span></label>
              <input type="text" class="form-input" id="newUserName" placeholder="e.g. Rohan Joshi" required>
            </div>

            <div class="form-group full-width">
              <label class="form-label">Corporate Email Address <span class="required">*</span></label>
              <input type="email" class="form-input" id="newUserEmail" placeholder="e.g. rohan.joshi@ltpes.larsentoubro.com" required>
            </div>

            <div class="form-group">
              <label class="form-label">Department</label>
              <select class="form-select" id="newUserDept">
                ${depts.map(d => `<option value="${esc(d.id)}">${esc(d.department_name)} (${esc(d.department_code)})</option>`).join('')}
              </select>
            </div>

            <div class="form-group">
              <label class="form-label">Designation / Title</label>
              <input type="text" class="form-input" id="newUserDesig" placeholder="e.g. Senior Project Lead, Executive">
            </div>

            <div class="form-group full-width">
              <label class="form-label">Assigned Role Access <span class="required">*</span></label>
              <select class="form-select" id="newUserRole" required style="font-weight: 700;">
                ${roles.map(r => `
                  <option value="${esc(r.id)}" ${r.id === 1 ? 'selected' : ''}>
                    ${esc(r.display_name)} ${r.id === 1 ? '— (Default for all users)' : ''}
                  </option>
                `).join('')}
              </select>
              <span class="form-help">Employees get standard request access by default. Admin roles grant operations, approval & configuration rights.</span>
            </div>
          </div>
        </form>
      `,
      confirmLabel: 'Create User & Assign Role',
      confirmClass: 'btn-primary',
      onConfirm: () => this.saveNewUser()
    });
  },

  async saveNewUser() {
    const empId = document.getElementById('newUserEmpId')?.value?.trim().toUpperCase();
    const name = document.getElementById('newUserName')?.value?.trim();
    const email = document.getElementById('newUserEmail')?.value?.trim();
    const deptId = parseInt(document.getElementById('newUserDept')?.value || 1);
    const desig = document.getElementById('newUserDesig')?.value?.trim() || 'Staff';
    const roleId = parseInt(document.getElementById('newUserRole')?.value || 1);

    if (!empId || !name || !email) {
      State.showToast('Employee ID, Name, and Email are required.', 'error');
      return;
    }

    try {
      await API.createUser({
        employee_id: empId,
        name: name,
        email: email,
        department_id: deptId,
        designation: desig,
        role_id: roleId
      });
      State.showToast(`User '${name}' registered with role access.`, 'success');
      ModalsComponent.closeModal();
      this.loadTabContent();
    } catch (err) {
      State.showToast(err.message || 'Failed to create user.', 'error');
    }
  },

  openEditUserModal(userId) {
    const user = (this.cachedUsers || []).find(u => u.id === userId);
    if (!user) return;
    const roles = this.cachedRoles || [];
    const depts = this.cachedDepartments || [];

    ModalsComponent.openGenericModal({
      title: `Edit User & Role Access: ${user.name} (${user.employee_id})`,
      content: `
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Employee ID</label>
            <input type="text" class="form-input" value="${esc(user.employee_id)}" readonly style="background: var(--bg-surface); font-family: 'IBM Plex Mono', monospace;">
          </div>

          <div class="form-group">
            <label class="form-label">Full Name <span class="required">*</span></label>
            <input type="text" class="form-input" id="editUserName" value="${esc(user.name)}" required>
          </div>

          <div class="form-group full-width">
            <label class="form-label">Corporate Email</label>
            <input type="email" class="form-input" value="${esc(user.email)}" readonly style="background: var(--bg-surface);">
          </div>

          <div class="form-group">
            <label class="form-label">Department</label>
            <select class="form-select" id="editUserDept">
              ${depts.map(d => `<option value="${esc(d.id)}" ${d.id === user.department_id ? 'selected' : ''}>${esc(d.department_name)} (${esc(d.department_code)})</option>`).join('')}
            </select>
          </div>

          <div class="form-group">
            <label class="form-label">Designation / Title</label>
            <input type="text" class="form-input" id="editUserDesig" value="${esc(user.designation || 'Staff')}">
          </div>

          <div class="form-group">
            <label class="form-label">Role Access Privilege <span class="required">*</span></label>
            <select class="form-select" id="editUserRole" required style="font-weight: 700;">
              ${roles.map(r => `<option value="${esc(r.id)}" ${r.id === user.role_id ? 'selected' : ''}>${esc(r.display_name)} ${r.id === 1 ? '(Default)' : ''}</option>`).join('')}
            </select>
          </div>

          <div class="form-group">
            <label class="form-label">Status</label>
            <select class="form-select" id="editUserActive">
              <option value="1" ${user.is_active ? 'selected' : ''}>Active</option>
              <option value="0" ${!user.is_active ? 'selected' : ''}>Inactive</option>
            </select>
          </div>
        </div>
      `,
      confirmLabel: 'Save User Changes',
      confirmClass: 'btn-primary',
      onConfirm: () => this.saveEditUser(userId)
    });
  },

  async saveEditUser(userId) {
    const name = document.getElementById('editUserName')?.value?.trim();
    const deptId = parseInt(document.getElementById('editUserDept')?.value || 1);
    const desig = document.getElementById('editUserDesig')?.value?.trim();
    const roleId = parseInt(document.getElementById('editUserRole')?.value || 1);
    const active = parseInt(document.getElementById('editUserActive')?.value || 1);

    if (!name) {
      State.showToast('User name is required.', 'error');
      return;
    }

    try {
      await API.updateUser(userId, {
        name: name,
        department_id: deptId,
        designation: desig,
        role_id: roleId,
        is_active: active
      });
      State.showToast('User profile & role access updated successfully.', 'success');
      ModalsComponent.closeModal();

      if (State.currentUser && State.currentUser.id === userId) {
        const uRes = await API.getCurrentUser();
        State.setUser(uRes.user);
      }

      this.loadTabContent();
    } catch (err) {
      State.showToast(err.message || 'Failed to update user.', 'error');
    }
  },

  bindEvents() {
    const addBtn = document.getElementById('masterAddBtn');
    if (addBtn) {
      addBtn.onclick = () => {
        if (this.activeTab === 'rooms') {
          window.ModalsComponent?.openAddRoomModal();
        } else if (this.activeTab === 'pantry') {
          window.ModalsComponent?.openAddPantryItemModal();
        } else if (this.activeTab === 'locations') {
          window.ModalsComponent?.openAddLocationModal();
        } else if (this.activeTab === 'stationery_items') {
          this.openAddStationeryModal();
        } else if (this.activeTab === 'users') {
          this.openAddUserModal();
        } else {
          State.showToast(`Add entry for ${this.activeTab}`, 'info');
        }
      };
    }
  }
};

window.MasterDataComponent = MasterDataComponent;
