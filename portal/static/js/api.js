/**
 * Corporate Admin Services Portal - API Client
 */

const API = {
  baseUrl: '/api',
  csrfToken: null,   // per-session token the server expects on every state-changing request

  async request(endpoint, options = {}) {
    const url = `${this.baseUrl}${endpoint}`;
    const defaultHeaders = {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    };
    if (this.csrfToken) defaultHeaders['X-CSRF-Token'] = this.csrfToken;

    const config = {
      ...options,
      headers: {
        ...defaultHeaders,
        ...options.headers
      }
    };

    if (config.body && typeof config.body === 'object') {
      config.body = JSON.stringify(config.body);
    }

    try {
      let response = await fetch(url, config);
      // Told to slow down: wait the time the server asks for (at most 8 s) and try a read once more
      if (response.status === 429 && (!config.method || config.method === 'GET') && !options._retried) {
        const wait = Math.min(8, Math.max(1, Number(response.headers.get('Retry-After')) || 2));
        await new Promise((resolve) => setTimeout(resolve, wait * 1000));
        response = await fetch(url, config);
      }
      const data = await response.json().catch(() => ({}));
      if (data && data.csrf_token) this.csrfToken = data.csrf_token;
      
      if (response.status === 401 && endpoint !== '/auth/login' && window.State && State.currentUser) {
        // Session ended (idle timeout or server restart): back to the login screen.
        State.clearSession();
        window.LoginComponent?.show();
      }

      if (!response.ok) {
        throw {
          status: response.status,
          message: data.error || 'An unexpected error occurred.',
          details: data.details
        };
      }
      return data;
    } catch (err) {
      console.error(`API Error on ${endpoint}:`, err);
      throw err;
    }
  },

  // Auth & Users
  getCurrentUser() {
    return this.request('/auth/current_user');
  },

  login(credentials) {
    return this.request('/auth/login', {
      method: 'POST',
      body: credentials
    });
  },

  getAuthConfig() {
    return this.request('/auth/config');
  },

  getSites() {
    return this.request('/sites');
  },

  completeProfile(profile) {
    return this.request('/auth/complete-profile', {
      method: 'POST',
      body: profile
    });
  },

  logout() {
    return this.request('/auth/logout', {
      method: 'POST'
    });
  },

  getUsers(includeInactive = false) {
    return this.request(`/users?include_inactive=${includeInactive ? 'true' : 'false'}`);
  },

  createUser(payload) {
    return this.request('/users', {
      method: 'POST',
      body: payload
    });
  },

  updateUser(id, payload) {
    return this.request(`/users/${id}`, {
      method: 'PUT',
      body: payload
    });
  },

  updateUserRole(id, roleId) {
    return this.request(`/users/${id}/role`, {
      method: 'PUT',
      body: { role_id: roleId }
    });
  },

  deleteAttachment(id) {
    return this.request(`/attachments/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  deleteUser(id) {
    return this.request(`/users/${id}`, { method: 'DELETE' });
  },

  toggleUserActive(id, isActive) {
    return this.request(`/users/${id}/toggle-active`, {
      method: 'PUT',
      body: { is_active: isActive }
    });
  },

  getRoles() {
    return this.request('/roles');
  },

  getDepartments() {
    return this.request('/departments');
  },

  // Conference Rooms & Availability
  getConferenceRooms() {
    return this.request('/conference-rooms');
  },

  getRoomAvailability(roomId, roomName, dateStr, excludeRequestId) {
    let q = `?date=${encodeURIComponent(dateStr || '')}`;
    if (excludeRequestId) q += `&exclude_request_id=${encodeURIComponent(excludeRequestId)}`;
    if (roomId) q += `&room_id=${roomId}`;
    if (roomName) q += `&room_name=${encodeURIComponent(roomName)}`;
    return this.request(`/conference-rooms/availability${q}`);
  },

  checkConflicts(payload) {
    return this.request('/conflict-check', {
      method: 'POST',
      body: payload
    });
  },

  // Requests
  getRequests(params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/requests?${q}`);
  },

  getRequestDetail(id) {
    return this.request(`/requests/${id}`);
  },

  createRequest(payload) {
    return this.request('/requests', {
      method: 'POST',
      body: payload
    });
  },

  updateRequest(id, payload) {
    return this.request(`/requests/${id}`, {
      method: 'PUT',
      body: payload
    });
  },

  executeRequestAction(id, action, remarks, reason, extra = {}) {
    return this.request(`/requests/${id}/action`, {
      method: 'POST',
      body: {
        action,
        remarks,
        reason,
        ...extra
      }
    });
  },

  // Tasks
  addTask(reqId, taskName, assignedToId, priority, dueDate) {
    return this.request(`/requests/${reqId}/tasks`, {
      method: 'POST',
      body: { task_name: taskName, assigned_to_id: assignedToId, priority, due_date: dueDate }
    });
  },

  updateTask(taskId, status, remarks, assignedToId) {
    return this.request(`/tasks/${taskId}`, {
      method: 'PUT',
      body: { status, remarks, assigned_to_id: assignedToId }
    });
  },

  // Comments
  postComment(reqId, message) {
    return this.request(`/requests/${reqId}/comments`, {
      method: 'POST',
      body: { message }
    });
  },

  // Attachments: the file itself is the request body (not JSON); its name travels in a header
  async uploadAttachment(reqId, file) {
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Accept': 'application/json',
      'X-File-Name': encodeURIComponent(file.name)
    };
    if (this.csrfToken) headers['X-CSRF-Token'] = this.csrfToken;
    let response;
    try {
      response = await fetch(`${this.baseUrl}/requests/${encodeURIComponent(reqId)}/attachments`, { method: 'POST', headers, body: file });
    } catch (e) {
      throw { status: 0, message: 'Could not reach the server. Check your connection and try again.' };
    }
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && window.State && State.currentUser) {
      State.clearSession();
      window.LoginComponent?.show();
    }
    if (!response.ok) throw { status: response.status, message: data.error || 'The upload failed. Please try again.' };
    return data;
  },

  // Calendar
  getCalendarEvents(params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/calendar?${q}`);
  },

  // Notifications
  getNotifications() {
    return this.request('/notifications');
  },

  markNotificationRead(id) {
    return this.request(`/notifications/${id}/read`, { method: 'POST' });
  },

  markAllNotificationsRead() {
    return this.request('/notifications/read_all', { method: 'POST' });
  },

  // Audit Logs
  getAuditLogs(limit = 50) {
    return this.request(`/audit-logs?limit=${limit}`);
  },

  // Reports
  getReports() {
    return this.request('/reports');
  },

  // Analytics (admin): from / to are YYYY-MM-DD, both optional (the server defaults to the last 90 days)
  analyticsQuery(from, to) {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    const text = q.toString();
    return text ? `?${text}` : '';
  },

  getAnalytics(from, to) {
    return this.request(`/reports/analytics${this.analyticsQuery(from, to)}`);
  },

  analyticsExportUrl(from, to) {
    return `${this.baseUrl}/reports/analytics/export${this.analyticsQuery(from, to)}`;
  },

  // Global search (Ctrl+K)
  search(text) {
    return this.request(`/search?q=${encodeURIComponent(text)}`);
  },

  // Master Data
  getMasterData(category) {
    const q = category ? `?category=${category}` : '';
    return this.request(`/master-data${q}`);
  },

  getPantryItems() {
    return this.getMasterData('PANTRY');
  },

  getLocations() {
    return this.request('/locations');
  },

  addRoom(room) {
    return this.request('/master-data/rooms', { method: 'POST', body: room });
  },

  updateRoom(id, room) {
    return this.request(`/master-data/rooms/${id}`, { method: 'PUT', body: room });
  },

  addPantryItem(item) {
    return this.request('/master-data/pantry-items', { method: 'POST', body: item });
  },

  updatePantryItem(id, item) {
    return this.request(`/master-data/pantry-items/${id}`, { method: 'PUT', body: item });
  },

  addLocation(location) {
    return this.request('/master-data/locations', { method: 'POST', body: location });
  },

  updateLocation(id, location) {
    return this.request(`/master-data/locations/${id}`, { method: 'PUT', body: location });
  },

  addMasterItem(item) {
    return this.request('/master-data/items', { method: 'POST', body: item });
  },

  // ODC External Catering Packages Master
  getOdcPackages() {
    return this.request('/master/odc_packages');
  },

  updateOdcPackage(id, pkgData) {
    return this.request(`/master/odc_packages/${id}`, { method: 'PUT', body: pkgData });
  },

  // IT Team Notification Settings & Email Logs
  getItNotificationSettings() {
    return this.request('/settings/it-notification');
  },

  updateItNotificationSettings(settings) {
    return this.request('/settings/it-notification', { method: 'PUT', body: settings });
  },

  sendTestItEmail(emails) {
    return this.request('/settings/it-notification/test', { method: 'POST', body: { emails } });
  },

  getEmailLogs() {
    return this.request('/email-logs');
  },

  // Stationery Item Master & Requirements API
  getStationeryItems(activeOnly = false) {
    return this.request(`/stationery/items${activeOnly ? '?active_only=1' : ''}`);
  },

  addStationeryItem(itemData) {
    return this.request('/stationery/items', { method: 'POST', body: itemData });
  },

  updateStationeryItem(id, itemData) {
    return this.request(`/stationery/items/${id}`, { method: 'PUT', body: itemData });
  },

  getStationeryRequirements(params = {}) {
    const q = new URLSearchParams();
    if (params.my_only) q.append('my_only', '1');
    if (params.status && params.status !== 'ALL') q.append('status', params.status);
    if (params.date_from) q.append('date_from', params.date_from);
    if (params.date_to) q.append('date_to', params.date_to);
    if (params.search) q.append('search', params.search);
    if (params.location) q.append('location', params.location);
    if (params.project_code) q.append('project_code', params.project_code);
    const queryStr = q.toString();
    return this.request(`/stationery/requirements${queryStr ? `?${queryStr}` : ''}`);
  },

  getStationeryRequirement(id) {
    return this.request(`/stationery/requirements/${id}`);
  },

  createStationeryRequirement(data) {
    return this.request('/stationery/requirements', { method: 'POST', body: data });
  },

  actionStationeryRequirement(id, data) {
    return this.request(`/stationery/requirements/${id}/action`, { method: 'POST', body: data });
  }
};

window.API = API;
