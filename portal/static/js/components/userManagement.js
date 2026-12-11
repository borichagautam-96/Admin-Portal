/**
 * Corporate Admin Services Portal - User Management Component
 * Dedicated admin page (Admin / Super Admin only): list, search, create,
 * edit and activate/deactivate users.
 */

const UserManagementComponent = {
  containerId: 'userManagementView',
  activeFilter: 'all',
  searchQuery: '',
  cachedUsers: [],
  cachedRoles: [],
  cachedDepartments: [],

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'usermanagement') {
        this.render();
      }
    });

    State.subscribe('userChanged', () => {
      if (State.activeView === 'usermanagement' && State.isAdmin()) {
        this.render();
      }
    });
  },

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    // Defense in depth: the sidebar hides this item, the server enforces
    // admin-only writes - double-check before rendering any user data.
    if (!State.isAdmin()) {
      container.innerHTML = `
        <div class="um-denied">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
          <h3>Access Restricted</h3>
          <p>User Management is available to Admin and Super Admin roles only.</p>
          <button class="btn btn-primary btn-sm" data-onclick="State.setView('dashboard')">Back to Dashboard</button>
        </div>`;
      return;
    }

    container.innerHTML = '<div class="um-loading">Loading user directory...</div>';

    try {
      const [uRes, rRes, dRes] = await Promise.all([
        API.getUsers(true),
        API.getRoles(),
        API.getDepartments()
      ]);
      this.cachedUsers = uRes.users || [];
      this.cachedRoles = rRes.roles || [];
      this.cachedDepartments = dRes.departments || [];
    } catch (err) {
      container.innerHTML = `<div class="um-denied"><h3>Could not load users</h3><p>${esc(err.message || err)}</p></div>`;
      return;
    }

    container.innerHTML = this.renderPage();
  },

  /** Admin roles run the portal; Department Heads and Employees are requesters. */
  isAdminRole(u) {
    return ['SUPER_ADMIN', 'ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR'].includes(u.role_name);
  },

  renderPage() {
    const users = this.cachedUsers;
    const allCount = users.length;
    const adminCount = users.filter(u => this.isAdminRole(u)).length;
    const empCount = users.filter(u => !this.isAdminRole(u)).length;
    const inactiveCount = users.filter(u => !u.is_active).length;

    return `
      <div class="um-page">
        <!-- Page Header Card -->
        <div class="um-header-card">
          <div class="um-header-text">
            <h2 class="um-title">User Management</h2>
            <p class="um-subtitle">Manage users, roles, and account access across the portal</p>
          </div>
          <button class="btn um-btn-success" data-onclick="UserManagementComponent.openAddModal()">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>
            Add New User
          </button>
        </div>

        <!-- Filter Tabs + Search -->
        <div class="um-tabs">
          <button class="um-tab ${this.activeFilter === 'all' ? 'active' : ''}" data-onclick="UserManagementComponent.setFilter('all')">
            All Users <span class="um-tab-count">${esc(allCount)}</span>
          </button>
          <button class="um-tab ${this.activeFilter === 'admin' ? 'active' : ''}" data-onclick="UserManagementComponent.setFilter('admin')">
            Admin Roles <span class="um-tab-count">${esc(adminCount)}</span>
          </button>
          <button class="um-tab ${this.activeFilter === 'employee' ? 'active' : ''}" data-onclick="UserManagementComponent.setFilter('employee')">
            Employees <span class="um-tab-count">${esc(empCount)}</span>
          </button>
          <button class="um-tab ${this.activeFilter === 'inactive' ? 'active' : ''}" data-onclick="UserManagementComponent.setFilter('inactive')">
            Inactive <span class="um-tab-count">${esc(inactiveCount)}</span>
          </button>
          <input type="text" class="form-input um-search" id="umSearchInput"
                 placeholder="Search PS number, name, email, role..."
                 value="${esc(this.searchQuery)}"
                 data-oninput="UserManagementComponent.onSearch(this.value)">
        </div>

        <!-- Users Table -->
        <div class="um-table-card">
          <table class="um-table">
            <thead>
              <tr>
                <th>PS Number</th>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Department</th>
                <th>Status</th>
                <th style="text-align: right;">Actions</th>
              </tr>
            </thead>
            <tbody id="umTableBody">
              ${this.renderRows()}
            </tbody>
          </table>
        </div>
      </div>`;
  },

  renderRows() {
    const list = this.getFilteredUsers();

    if (list.length === 0) {
      return `<tr><td colspan="7" class="um-empty">No users match the current filter.</td></tr>`;
    }

    const currentId = State.currentUser?.id;

    return list.map(u => {
      const roleClass = {
        'SUPER_ADMIN': 'um-role-superadmin',
        'ADMIN_MANAGER': 'um-role-manager',
        'ADMIN_EXECUTIVE': 'um-role-executive',
        'ADMIN_SUPERVISOR': 'um-role-supervisor',
        'DEPARTMENT_HEAD': 'um-role-dh'
      }[u.role_name] || 'um-role-employee';

      const isSelf = u.id === currentId;

      const actions = `
        <div class="um-actions">
          <button class="btn btn-primary btn-sm" data-onclick="UserManagementComponent.openEditModal(${jsArg(u.id)})">Edit</button>
          ${!isSelf ? `<button class="btn btn-sm um-btn-delete" data-onclick="UserManagementComponent.deleteUser(${jsArg(u.id)})">Delete</button>` : ''}
        </div>`;

      return `
        <tr class="${u.is_active ? '' : 'um-row-inactive'}">
          <td><span class="um-ps">${esc(u.employee_id)}</span></td>
          <td><span class="um-user-name">${esc(u.name)}</span></td>
          <td><span class="um-email">${esc(u.email || '-')}</span></td>
          <td><span class="um-role-badge ${esc(roleClass)}">${esc(u.role_display_name)}</span></td>
          <td><span class="um-dept">${u.department_code ? `${esc(u.department_name)} (${esc(u.department_code)})` : esc((u.department_name || '-'))}</span></td>
          <td><span class="um-status ${u.is_active ? 'um-status-active' : 'um-status-inactive'}">${u.is_active ? 'Active' : 'Inactive'}</span></td>
          <td style="text-align: right;">${actions}</td>
        </tr>`;
    }).join('');
  },

  getFilteredUsers() {
    let list = this.cachedUsers.slice();

    if (this.activeFilter === 'admin') {
      list = list.filter(u => this.isAdminRole(u));
    } else if (this.activeFilter === 'employee') {
      list = list.filter(u => !this.isAdminRole(u));
    } else if (this.activeFilter === 'inactive') {
      list = list.filter(u => !u.is_active);
    }

    const q = this.searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(u =>
        [u.employee_id, u.name, u.email, u.department_name, u.department_code, u.role_display_name]
          .filter(Boolean).join(' ').toLowerCase().includes(q)
      );
    }
    return list;
  },

  /* ------------------------------------------------------------------ */
  /* Interactions                                                        */
  /* ------------------------------------------------------------------ */

  setFilter(filter) {
    this.activeFilter = filter;
    const body = document.getElementById('umTableBody');
    if (body) body.innerHTML = this.renderRows();
    document.querySelectorAll('.um-tab').forEach(btn => {
      // markup uses data-onclick (CSP-safe handlers); the old 'onclick' lookup never matched
      const f = (btn.getAttribute('data-onclick') || btn.getAttribute('onclick') || '').match(/setFilter\('(\w+)'\)/);
      btn.classList.toggle('active', f && f[1] === filter);
    });
  },

  onSearch(value) {
    this.searchQuery = value || '';
    const body = document.getElementById('umTableBody');
    if (body) body.innerHTML = this.renderRows();
  },

  async toggleStatus(userId, makeActive) {
    const user = this.cachedUsers.find(u => u.id === userId);
    if (!user) return;

    if (!makeActive && userId === State.currentUser?.id) {
      State.showToast('You cannot deactivate your own account.', 'error');
      return;
    }

    const confirmMsg = makeActive
      ? `Activate account for ${user.name}?`
      : `Deactivate ${user.name}? They will no longer be able to log in to the portal.`;
    if (!window.confirm(confirmMsg)) return;

    try {
      await API.toggleUserActive(userId, !!makeActive);
      State.showToast(`Account ${makeActive ? 'activated' : 'deactivated'} for ${user.name}.`, 'success');
      await this.refreshDirectory();
    } catch (err) {
      State.showToast('Failed to update status: ' + (err.message || err), 'error');
    }
  },

  async deleteUser(userId) {
    const user = this.cachedUsers.find(u => u.id === userId);
    if (!user) return;
    if (userId === State.currentUser?.id) {
      State.showToast('You cannot delete your own account.', 'error');
      return;
    }
    const ok = window.confirm(
      `Delete ${user.name} (${user.employee_id})?\n\n` +
      `They will no longer be able to log in. Requests and history they created stay on record.\n` +
      `This cannot be undone.`
    );
    if (!ok) return;

    try {
      await API.deleteUser(userId);
      State.showToast(`${user.name} was deleted.`, 'success');
      await this.refreshDirectory();
    } catch (err) {
      State.showToast(err.message || 'Failed to delete user.', 'error');
    }
  },

  /* ------------------------------------------------------------------ */
  /* Add / Edit Modals                                                   */
  /* ------------------------------------------------------------------ */

  openAddModal() {
    const roles = this.cachedRoles || [];

    ModalsComponent.openGenericModal({
      title: 'Add New User',
      content: `
        <form id="umAddUserForm" data-onsubmit="event.preventDefault(); UserManagementComponent.saveNewUser();">
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label">PS / Employee Number <span class="required">*</span></label>
              <input type="text" class="form-input" id="umNewEmpId" placeholder="e.g. EMP205 or 20036997" required style="font-family: 'IBM Plex Mono', monospace; text-transform: uppercase;">
              <span class="form-help">Unique corporate identity / AD username</span>
            </div>
            <div class="form-group">
              <label class="form-label">Full Name <span class="required">*</span></label>
              <input type="text" class="form-input" id="umNewName" placeholder="e.g. Rohan Joshi" required>
            </div>
            <div class="form-group full-width">
              <label class="form-label">Corporate Email <span class="required">*</span></label>
              <input type="email" class="form-input" id="umNewEmail" placeholder="e.g. rohan.joshi@ltpes.larsentoubro.com" required>
            </div>
            <div class="form-group full-width">
              <label class="form-label">Local password <span style="font-weight: 400; color: var(--text-muted);">(optional)</span></label>
              <input type="password" class="form-input" id="umNewLocalPass" autocomplete="new-password" placeholder="At least 8 characters">
              <span class="form-help">Used only to log in when the domain server cannot be reached. Normal login uses the domain password.</span>
            </div>
            <div class="form-group full-width">
              <label class="form-label">Role <span class="required">*</span></label>
              <select class="form-select" id="umNewRole" required style="font-weight: 700;">
                ${roles.map(r => `<option value="${esc(r.id)}" ${r.id === 1 ? 'selected' : ''}>${esc(r.display_name)} ${r.id === 1 ? '— (default)' : ''}</option>`).join('')}
              </select>
              <span class="form-help">Employees get standard request access by default. Admin roles grant operations, approval &amp; configuration rights.</span>
            </div>
          </div>
        </form>`,
      confirmLabel: 'Create User',
      confirmClass: 'btn-primary',
      onConfirm: () => this.saveNewUser()
    });
  },

  async saveNewUser() {
    const empId = document.getElementById('umNewEmpId')?.value?.trim().toUpperCase();
    const name = document.getElementById('umNewName')?.value?.trim();
    const email = document.getElementById('umNewEmail')?.value?.trim();
    const roleId = parseInt(document.getElementById('umNewRole')?.value || 1);
    const localPass = document.getElementById('umNewLocalPass')?.value || '';

    if (!empId || !name || !email) {
      State.showToast('PS Number, Name, and Email are required.', 'error');
      return;
    }
    if (localPass && localPass.length < 8) {
      State.showToast('Local password must be at least 8 characters.', 'error');
      return;
    }

    try {
      await API.createUser({
        employee_id: empId, name, email,
        role_id: roleId,
        ...(localPass ? { local_password: localPass } : {})
      });
      State.showToast(`User '${name}' created successfully.`, 'success');
      ModalsComponent.closeModal();
      await this.refreshDirectory();
    } catch (err) {
      State.showToast(err.message || 'Failed to create user.', 'error');
    }
  },

  openEditModal(userId) {
    const user = this.cachedUsers.find(u => u.id === userId);
    if (!user) return;
    const roles = this.cachedRoles || [];

    ModalsComponent.openGenericModal({
      title: `Edit User: ${user.name}`,
      content: `
        <form id="umEditUserForm" data-onsubmit="event.preventDefault(); UserManagementComponent.saveEditedUser(${jsArg(userId)});">
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label">PS / Employee Number</label>
              <input type="text" class="form-input" value="${esc(user.employee_id)}" disabled
                     style="font-family: 'IBM Plex Mono', monospace; opacity: 0.7;">
              <span class="form-help">Locked identity - managed by IT / AD</span>
            </div>
            <div class="form-group">
              <label class="form-label">Full Name <span class="required">*</span></label>
              <input type="text" class="form-input" id="umEditName" value="${esc(user.name || '')}" required>
            </div>
            <div class="form-group full-width">
              <label class="form-label">Corporate Email</label>
              <input type="text" class="form-input" value="${esc(user.email || '')}" disabled style="opacity: 0.7;">
              <span class="form-help">Read-only - synced from Active Directory</span>
            </div>
            <div class="form-group">
              <label class="form-label">Role</label>
              <select class="form-select" id="umEditRole" style="font-weight: 700;">
                ${roles.map(r => `<option value="${esc(r.id)}" ${r.id === user.role_id ? 'selected' : ''}>${esc(r.display_name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Account Status</label>
              <select class="form-select" id="umEditStatus">
                <option value="1" ${user.is_active ? 'selected' : ''}>Active</option>
                <option value="0" ${!user.is_active ? 'selected' : ''}>Inactive</option>
              </select>
            </div>
            <div class="form-group full-width">
              <label class="form-label">Local password</label>
              <input type="password" class="form-input" id="umEditLocalPass" autocomplete="new-password"
                     placeholder="${user.has_local_password ? 'Set \u2013 type a new one to replace it' : 'Not set \u2013 type one to set it'}">
              <span class="form-help">Used only to log in when the domain server cannot be reached. Leave blank to keep it as it is.</span>
            </div>
          </div>
        </form>`,
      confirmLabel: 'Save Changes',
      confirmClass: 'btn-primary',
      onConfirm: () => this.saveEditedUser(userId)
    });
  },

  async saveEditedUser(userId) {
    const name = document.getElementById('umEditName')?.value?.trim();
    const roleId = parseInt(document.getElementById('umEditRole')?.value || 1);
    const isActive = parseInt(document.getElementById('umEditStatus')?.value || 1);
    const localPass = document.getElementById('umEditLocalPass')?.value || '';
    if (localPass && localPass.length < 8) {
      State.showToast('Local password must be at least 8 characters.', 'error');
      return;
    }

    if (!name) {
      State.showToast('Name is required.', 'error');
      return;
    }

    const target = this.cachedUsers.find(u => u.id === userId);
    if (target && target.id === State.currentUser?.id && isActive === 0) {
      State.showToast('You cannot deactivate your own account.', 'error');
      return;
    }

    try {
      await API.updateUser(userId, {
        name, role_id: roleId, is_active: isActive,
        ...(localPass ? { local_password: localPass } : {})
      });
      State.showToast(`Profile updated for ${name}.`, 'success');
      ModalsComponent.closeModal();
      await this.refreshDirectory();
    } catch (err) {
      State.showToast(err.message || 'Failed to update user.', 'error');
    }
  },

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */

  async refreshDirectory() {
    // Keep the global user list (sidebar switcher, assignee pickers) in sync
    try {
      const res = await API.getUsers(true);
      this.cachedUsers = res.users || [];
      State.allUsers = (await API.getUsers()).users || [];
      State.emit('userChanged', State.currentUser);
    } catch (e) { /* non-fatal */ }
    if (State.activeView === 'usermanagement') await this.render();
  }
};

window.UserManagementComponent = UserManagementComponent;
