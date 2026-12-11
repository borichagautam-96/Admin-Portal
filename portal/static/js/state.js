/**
 * Corporate Admin Services Portal - Global State Store
 */

const State = {
  currentUser: null,
  allUsers: [],
  roles: [],
  departments: [],
  conferenceRooms: [],
  locations: [],
  masterData: [],
  
  activeView: 'dashboard',
  viewParams: {},

  unreadNotificationCount: 0,
  notifications: [],

  // 'light' or 'dark': light unless the user switched it (the sun/moon switch from glass.js, saved as localStorage 'glass_theme')
  theme: 'light',

  // Global listeners
  listeners: {},

  init(user) {
    this.currentUser = user;
    this.initTheme();
  },

  initTheme() {
    let t = 'light';
    try { if (localStorage.getItem('glass_theme') === 'dark') t = 'dark'; } catch (e) {}
    document.documentElement.setAttribute('data-theme', t);
  },

  subscribe(event, callback) {
    if (!this.listeners[event]) {
      this.listeners[event] = [];
    }
    this.listeners[event].push(callback);
  },

  emit(event, data) {
    if (this.listeners[event]) {
      this.listeners[event].forEach(cb => cb(data));
    }
  },

  setUser(user) {
    this.currentUser = user;
    this.emit('userChanged', user);
  },

  /** Lookup lists. They need a signed-in user, so they load after sign-in, never before. */
  async loadReferenceData() {
    const safe = (p, fallback) => p.catch(() => fallback);
    const [usersRes, deptsRes, roomsRes, locsRes, odcRes] = await Promise.all([
      safe(API.getUsers(), { users: [] }),
      safe(API.getDepartments(), { departments: [] }),
      safe(API.getConferenceRooms(), { rooms: [] }),
      safe(API.getLocations(), { locations: [] }),
      safe(API.getOdcPackages(), { packages: [] })
    ]);
    this.allUsers = usersRes.users || [];
    this.departments = deptsRes.departments || [];
    this.conferenceRooms = roomsRes.rooms || [];
    this.locations = locsRes.locations || [];
    this.odcPackages = odcRes.packages || [];
  },

  /** Forget everything that belonged to the signed-in user. */
  clearSession() {
    this.currentUser = null;
    this.allUsers = [];
    this.departments = [];
    this.conferenceRooms = [];
    this.locations = [];
    this.odcPackages = [];
    this.notifications = [];
    this.unreadNotificationCount = 0;
    if (window.API) API.csrfToken = null;
  },

  setView(viewName, params = {}) {
    this.activeView = viewName;
    this.viewParams = params;
    this.emit('viewChanged', { viewName, params });
  },

  hasRole(roleName) {
    if (!this.currentUser) return false;
    if (this.currentUser.role_name === 'SUPER_ADMIN') return true;
    return this.currentUser.role_name === roleName;
  },

  isAdmin() {
    if (!this.currentUser) return false;
    return ['ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR', 'SUPER_ADMIN'].includes(this.currentUser.role_name);
  },

  isAdminManager() {
    if (!this.currentUser) return false;
    return ['ADMIN_MANAGER', 'SUPER_ADMIN'].includes(this.currentUser.role_name);
  },

  isSuperAdmin() {
    if (!this.currentUser) return false;
    return this.currentUser.role_name === 'SUPER_ADMIN';
  },

  // Today as YYYY-MM-DD in the user's own calendar (toISOString would give the UTC day).
  todayKey() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  },

  formatDate(dateStr) {
    if (!dateStr) return '-';
    try {
      const parts = String(dateStr).split('T')[0].split('-');
      if (parts.length === 3) {
        const yr = parts[0];
        const moIdx = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        if (moIdx >= 0 && moIdx < 12) {
          return `${day} ${months[moIdx]} ${yr}`;
        }
      }
    } catch (e) {}
    return dateStr;
  },

  formatRequestNumber(reqNumber) {
    if (!reqNumber) return '';
    return String(reqNumber).replace(/^([A-Z]+-\d{4}-)(\d+)$/, (match, prefix, seq) => {
      return prefix + String(parseInt(seq, 10)).padStart(4, '0');
    });
  },

  // Toast Notification Helper
  showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    // Keep the stack short: drop an identical message, and never show more than two
    const MAX_TOASTS = 2;
    Array.from(container.children).forEach((el) => { if (el.dataset.msg === message) el.remove(); });
    while (container.children.length >= MAX_TOASTS) container.firstElementChild.remove();

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.dataset.msg = message;
    
    let iconSvg = '';
    if (type === 'success') {
      iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>';
    } else if (type === 'error') {
      iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>';
    } else {
      iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
    }

    toast.innerHTML = iconSvg;                 // fixed markup only
    const text = document.createElement('span');
    text.textContent = String(message);        // the message is text, never markup
    toast.appendChild(text);
    container.appendChild(toast);

    // Errors stay a little longer than confirmations
    const lifetime = type === 'error' || type === 'warning' ? 3200 : 2000;
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 200ms ease';
      setTimeout(() => toast.remove(), 200);
    }, lifetime);
  }
};

window.State = State;
