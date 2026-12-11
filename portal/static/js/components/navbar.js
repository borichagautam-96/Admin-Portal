/**
 * Corporate Admin Services Portal - Navbar Component
 */

const NavbarComponent = {
  POLL_MS: 60000,        // how often the bell checks for new notifications
  _pollTimer: null,

  init() {
    this.render();
    this.bindEvents();
    this.startPolling();
    State.subscribe('userChanged', () => this.render());
    State.subscribe('viewChanged', (data) => this.updateBreadcrumb(data.viewName));
  },

  // Keep the bell current without a page reload: poll while the tab is visible and
  // refresh as soon as the user comes back to it. Nothing runs while signed out.
  startPolling() {
    if (this._pollTimer) return;
    this._pollTimer = setInterval(() => {
      if (document.hidden || !State.currentUser) return;
      this.updateNotificationBadge();
    }, this.POLL_MS);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && State.currentUser) this.updateNotificationBadge();
    });
  },

  render() {
    const user = State.currentUser;
    if (!user) return;


    this.updateNotificationBadge();
  },

  updateBreadcrumb(viewName) {
    const breadcrumbEl = document.getElementById('navBreadcrumbCurrent');
    if (!breadcrumbEl) return;

    const titles = {
      'dashboard': 'Dashboard',
      'conference': 'Conference Room Booking',
      'pantry': 'Pantry Service Request',
      'flagoff': 'Flag Off Ceremony Request',
      'requests': 'All Requests & Approvals',
      'my-requests': 'My Requests',
      'calendar': 'Schedule & Calendar',
      'tasks': 'Operations & Task Management',
      'reports': 'Reports & Analytics',
      'masterdata': 'Master Data Administration',
      'usermanagement': 'User Management',
      'audit': 'System Audit Logs'
    };
    breadcrumbEl.textContent = titles[viewName] || 'Dashboard';
  },

  async updateNotificationBadge() {
    try {
      const res = await API.getNotifications();
      State.notifications = res.notifications || [];
      State.unreadNotificationCount = res.unread_count || 0;

      const badge = document.getElementById('notifBadge');
      if (badge) {
        if (State.unreadNotificationCount > 0) {
          badge.textContent = State.unreadNotificationCount;
          badge.style.display = 'inline-flex';
        } else {
          badge.style.display = 'none';
        }
      }

      this.renderNotificationList();
    } catch (e) {
      console.warn('Could not fetch notifications:', e);
    }
  },

  renderNotificationList() {
    const listEl = document.getElementById('notifListContainer');
    if (!listEl) return;

    if (State.notifications.length === 0) {
      listEl.innerHTML = '<div style="padding: 24px; text-align: center; color: var(--text-muted); font-size: 0.85rem;">No notifications yet.</div>';
      return;
    }

    listEl.innerHTML = State.notifications.map(n => `
      <div class="notif-item ${!n.is_read ? 'unread' : ''}" data-id="${esc(n.id)}" data-req-id="${esc(n.request_id || '')}" data-type="${esc(n.notification_type || '')}">
        <div class="notif-title">${esc(n.title)}</div>
        <div class="notif-msg">${esc(n.message)}</div>
        <div class="notif-time">${esc(n.created_at)}</div>
      </div>
    `).join('');
  },

  bindEvents() {
    // Notification dropdown toggle
    const bellBtn = document.getElementById('notifBellBtn');
    const notifDropdown = document.getElementById('notifDropdown');
    if (bellBtn && notifDropdown) {
      bellBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        notifDropdown.classList.toggle('active');
      });

      document.addEventListener('click', (e) => {
        if (!notifDropdown.contains(e.target) && !bellBtn.contains(e.target)) {
          notifDropdown.classList.remove('active');
        }
      });
    }

    // Mark all read
    const markAllBtn = document.getElementById('markAllReadBtn');
    if (markAllBtn) {
      markAllBtn.addEventListener('click', async () => {
        try {
          await API.markAllNotificationsRead();
          this.updateNotificationBadge();
          State.showToast('All notifications marked as read.', 'success');
        } catch (e) {
          console.error(e);
        }
      });
    }

    // Click notification item to view request
    const listEl = document.getElementById('notifListContainer');
    if (listEl) {
      listEl.addEventListener('click', async (e) => {
        const item = e.target.closest('.notif-item');
        if (!item) return;
        const notifId = item.dataset.id;
        const reqId = item.dataset.reqId;
        const notifType = item.dataset.type;

        if (notifId) {
          await API.markNotificationRead(notifId);
          this.updateNotificationBadge();
        }

        if (notifType === 'DEVICE_FORM') {
          document.getElementById('notifDropdown')?.classList.remove('active');
          State.setView('deviceForms');
        } else if (reqId) {
          document.getElementById('notifDropdown')?.classList.remove('active');
          window.RequestsComponent?.openRequestDrawer(reqId);
        }
      });
    }

    // Navigation sidebar toggle
    const navSidebarToggleBtn = document.getElementById('navSidebarToggleBtn');
    const mobileToggle = document.getElementById('mobileSidebarToggle');
    const sidebar = document.getElementById('appSidebar');

    if (navSidebarToggleBtn) {
      navSidebarToggleBtn.addEventListener('click', () => {
        if (window.innerWidth <= 992) {
          sidebar?.classList.toggle('open');
        } else {
          window.SidebarComponent?.toggleCollapse();
        }
      });
    }

    if (mobileToggle && sidebar) {
      mobileToggle.addEventListener('click', () => {
        sidebar.classList.toggle('open');
      });
    }
  }
};

window.NavbarComponent = NavbarComponent;
