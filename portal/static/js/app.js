/**
 * Corporate Admin Services Portal - Main Application Bootstrapper
 */

/**
 * View transition controller: fades the outgoing panel out while the
 * incoming panel fades in from opacity 0 / translateY(14px) over 280ms.
 * Only page content animates -- the app shell, navbar and sidebar never
 * do. Rapid navigation is de-duplicated so animations can never stack
 * or flicker.
 */
const ViewTransitions = {
  currentId: null,
  leaveTimer: null,

  lastView: null,

  // Sidebar order decides the direction of travel: lower entries arrive from
  // below, higher entries from above. Views outside the sidebar get no direction.
  directionFor(viewName) {
    const order = Array.from(document.querySelectorAll('.nav-item[data-view]')).map(el => el.dataset.view);
    const base = (v) => (v && v.indexOf('stationery') !== -1) ? 'stationery' : v;
    const from = order.indexOf(base(this.lastView));
    const to = order.indexOf(base(viewName));
    this.lastView = viewName;
    if (from < 0 || to < 0 || from === to) return '';
    return to > from ? 'down' : 'up';
  },

  switchTo(targetId, viewName) {
    const next = document.getElementById(targetId);
    if (!next) return;
    const dir = this.directionFor(viewName);
    if (dir) next.dataset.dir = dir; else delete next.dataset.dir;

    // Finish any in-flight leave instantly (prevents stacked timers when
    // the user clicks through several sections rapidly).
    if (this.leaveTimer) {
      clearTimeout(this.leaveTimer);
      this.leaveTimer = null;
    }
    document.querySelectorAll('.view-panel.view-leaving').forEach(p => p.classList.remove('view-leaving'));

    const prevId = this.currentId;
    const prev = (prevId && prevId !== targetId) ? document.getElementById(prevId) : null;

    // Re-selecting the current section: replay only the entrance animation.
    if (prevId === targetId) {
      next.classList.remove('active');
      void next.offsetWidth; // force reflow so the animation restarts cleanly
      next.classList.add('active');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    // Hide every panel except the outgoing and the incoming one.
    document.querySelectorAll('.view-panel').forEach(p => {
      if (p !== next && p !== prev) p.classList.remove('active');
    });

    // Outgoing: fades out in place over 180ms (absolute positioning keeps
    // it out of the flow, so the incoming panel can never shift). The
    // cleanup timer must outlast that fade (300ms) or the panel would be
    // stripped mid-crossfade.
    if (prev) {
      prev.classList.remove('active');
      prev.classList.add('view-leaving');
      this.leaveTimer = setTimeout(() => {
        prev.classList.remove('view-leaving');
        this.leaveTimer = null;
      }, 200);
    }

    // Incoming: fades in while rising 14px (CSS animation on .active).
    next.classList.remove('view-leaving');
    next.classList.add('active');
    window.scrollTo({ top: 0, behavior: 'instant' });
    this.currentId = targetId;
  }
};

window.ViewTransitions = ViewTransitions;

document.addEventListener('DOMContentLoaded', async () => {
  console.log('Bootstrapping Corporate Admin Services Portal v1.0...');

  try {
    // 1. Fetch initial metadata
    // Only the session check is public; every other list needs a signed-in user.
    const userRes = await API.getCurrentUser();
    State.init(userRes.user);
    if (userRes.user) await State.loadReferenceData();

    // 2. Initialize Components
    LoginComponent.init();
    ModalsComponent.init();
    NavbarComponent.init();
    SidebarComponent.init();
    HubComponent.init();
    DashboardComponent.init();
    ConferenceComponent.init();
    PantryComponent.init();
    FlagOffComponent.init();
    FatComponent.init();
    IndustrialVisitComponent.init();
    StationeryComponent.init();
    DeviceFormsComponent.init();
    FeedbackComponent.init();
    RequestsComponent.init();
    CalendarComponent.init();
    TasksComponent.init();
    MasterDataComponent.init();
    UserManagementComponent.init();
    ReportsComponent.init();
    AuditComponent.init();
    SearchComponent.init();

    // 3. View Router listener (animated panel switch)
    State.subscribe('viewChanged', (data) => {
      const { viewName } = data;

      // Map view name to element ID
      const viewMap = {
        'dashboard': 'dashboardView',
        'conference': 'conferenceView',
        'pantry': 'pantryView',
        'flagoff': 'flagoffView',
        'fat': 'fatView',
        'industrialVisit': 'industrialVisitView',
        'stationery': 'stationeryView',
        'stationery-new': 'stationeryView',
        'stationery-list': 'stationeryView',
        'my-stationery': 'stationeryView',
        'stationery-manage': 'stationeryView',
        'deviceForms': 'deviceFormsView',
        'feedback': 'feedbackView',
        'requests': 'requestsView',
        'my-requests': 'requestsView',
        'calendar': 'calendarView',
        'tasks': 'tasksView',
        'reports': 'reportsView',
        'masterdata': 'masterdataView',
        'usermanagement': 'userManagementView',
        'audit': 'auditView'
      };

      const targetId = viewMap[viewName] || 'dashboardView';
      ViewTransitions.switchTo(targetId, viewName);
    });

    // 4. Global keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ModalsComponent.closeModal();
        RequestsComponent.closeDrawer();
        document.getElementById('notifDropdown')?.classList.remove('active');
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
        if (activeTag !== 'input' && activeTag !== 'textarea') {
          e.preventDefault();
          window.toggleAppSidebar?.();
        }
      }
    });

    // 5. Initial Auth & View State
    if (!userRes.user) {
      LoginComponent.show();
    } else if (Number(userRes.user.profile_completed) === 0) {
      // Signed in but never confirmed a profile (e.g. page reloaded mid-setup).
      LoginComponent.show();
      const loginView = document.getElementById('loginView');
      if (loginView) loginView.style.display = 'none';
      ProfileSetupComponent.show(userRes.ldap_profile);
    } else {
      LoginComponent.hide();
      HubComponent.restoreOrOpen();
      console.log('Application initialized successfully. Active user:', State.currentUser?.name);
    }

  } catch (err) {
    console.error('Fatal initialization error:', err);
    document.body.innerHTML = `
      <div style="padding: 40px; text-align: center; font-family: sans-serif;">
        <h2 style="color: #DC2626;">Initialization Error</h2>
        <p>Could not start the Corporate Admin Services Portal: ${esc(err.message || err)}</p>
        <button data-onclick="window.location.reload()" style="padding: 8px 16px; margin-top: 16px; font-weight: bold;">Reload</button>
      </div>
    `;
  }
});
