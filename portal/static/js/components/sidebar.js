/**
 * Corporate Admin Services Portal - Sidebar Component
 */

const SidebarComponent = {
  init() {
    // Restore sidebar state
    try {
      const savedCollapsed = localStorage.getItem('app_sidebar_collapsed');
      if (savedCollapsed === 'true') {
        document.documentElement.classList.add('sidebar-collapsed');
        document.body.classList.add('sidebar-collapsed');
      }
    } catch (e) {}

    this.render();
    this.bindEvents();
    State.subscribe('userChanged', () => this.render());
    State.subscribe('viewChanged', (data) => this.setActiveItem(data.viewName));
  },

  toggleCollapse() {
    const isCurrentlyCollapsed = document.documentElement.classList.contains('sidebar-collapsed') || document.body.classList.contains('sidebar-collapsed');
    const newState = !isCurrentlyCollapsed;
    
    if (newState) {
      document.documentElement.classList.add('sidebar-collapsed');
      document.body.classList.add('sidebar-collapsed');
    } else {
      document.documentElement.classList.remove('sidebar-collapsed');
      document.body.classList.remove('sidebar-collapsed');
    }
    
    try {
      localStorage.setItem('app_sidebar_collapsed', newState ? 'true' : 'false');
    } catch (e) {}

    // Item geometry changes when collapsed: realign the sliding indicator
    this.realignIndicatorAfterTransition();
  },

  // Re-aligns the sliding indicator now AND keeps tracking the active item
  // while the sidebar's width transition (~250ms) runs. During collapse the
  // item glides horizontally (centered in a shrinking sidebar), so offsetLeft
  // read once at t=0 goes stale immediately -- we re-read every frame for
  // ~320ms, then do one final settle pass (the setTimeout also covers
  // background tabs where requestAnimationFrame is paused).
  realignIndicatorAfterTransition() {
    this.updateActiveIndicator();

    cancelAnimationFrame(this._indicatorRaf);
    clearTimeout(this._indicatorTimer);
    const start = performance.now();
    const track = () => {
      this.updateActiveIndicator();
      if (performance.now() - start < 320) {
        this._indicatorRaf = requestAnimationFrame(track);
      }
    };
    this._indicatorRaf = requestAnimationFrame(track);
    this._indicatorTimer = setTimeout(() => {
      cancelAnimationFrame(this._indicatorRaf);
      this.updateActiveIndicator();
    }, 340);
  },

  render() {
    const user = State.currentUser;
    if (!user) return;

    const isAdmin = State.isAdmin();
    const isSuperAdmin = State.isSuperAdmin();

    // Bottom user card
    const nameEl = document.getElementById('sidebarUserName');
    const roleEl = document.getElementById('sidebarUserRole');
    const avatarEl = document.getElementById('sidebarUserAvatar');
    if (nameEl) nameEl.textContent = user.name;
    if (roleEl) roleEl.textContent = `${user.role_display_name}`;
    if (avatarEl) avatarEl.textContent = user.avatar_url || user.name.substring(0, 2).toUpperCase();

    // Toggle admin-only navigation sections
    document.querySelectorAll('.nav-admin-only').forEach(el => {
      el.style.display = isAdmin ? 'flex' : 'none';
    });

    document.querySelectorAll('.nav-superadmin-only').forEach(el => {
      el.style.display = (isAdmin || isSuperAdmin) ? 'flex' : 'none';
    });
  },

  setActiveItem(viewName) {
    document.querySelectorAll('.nav-item').forEach(el => {
      if (el.dataset.view === viewName) {
        el.classList.add('active');
        el.setAttribute('aria-current', 'page');         // read out as "current page" by screen readers
      } else {
        el.classList.remove('active');
        el.removeAttribute('aria-current');
      }
    });

    // Close mobile drawer on navigation
    document.getElementById('appSidebar')?.classList.remove('open');

    // Glide the sliding active indicator to the newly selected item
    this.updateActiveIndicator();
  },

  // Positions the single sliding indicator on the active nav item.
  // Same geometry the old per-item ::before bar had (6px inset top/bottom);
  // collapsed sidebar uses a 4px bar 4px outside the icon, as before.
  updateActiveIndicator() {
    const indicator = document.getElementById('navActiveIndicator');
    if (!indicator) return;

    const active = document.querySelector('.nav-item.active');
    // Hide when there is no active item or it is hidden (role-restricted nav)
    if (!active || getComputedStyle(active).display === 'none') {
      indicator.classList.remove('is-visible');
      return;
    }

    const collapsed = document.documentElement.classList.contains('sidebar-collapsed') || document.body.classList.contains('sidebar-collapsed');
    indicator.style.left = `${active.offsetLeft + (collapsed ? -4 : 0)}px`;
    indicator.style.width = collapsed ? '4px' : '3px';
    indicator.style.height = `${Math.max(0, active.offsetHeight - 12)}px`;
    indicator.style.transform = `translateY(${active.offsetTop + 6}px)`;
    indicator.classList.add('is-visible');
  },

  bindEvents() {
    // Nav items click
    document.querySelectorAll('.nav-item[data-view]').forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        const targetView = item.dataset.view;
        State.setView(targetView);
      });
    });

    // Sidebar collapse button
    // NOTE: #sidebarCollapseBtn and #sidebarBrandGroup are handled by the
    // inline data-onclick="window.toggleAppSidebar()" -- do NOT add a second
    // listener here (duplicate toggles cancel each other out).
    // NOTE: The Ctrl+B shortcut lives in app.js (single global handler).
  }
};

window.SidebarComponent = SidebarComponent;
