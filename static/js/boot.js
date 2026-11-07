/**
 * Boot script (runs before the page paints): forces the light theme, restores the collapsed-sidebar
 * state to avoid a flash, and defines the global sign-out and sidebar-toggle helpers.
 * It lives in a file because the Content-Security-Policy forbids inline scripts.
 */
(function() {
  try {
    // light mode only
    localStorage.removeItem('app_theme');
    document.documentElement.setAttribute('data-theme', 'light');
    
    const savedCollapsed = localStorage.getItem('app_sidebar_collapsed');
    if (savedCollapsed === 'true') {
      document.documentElement.classList.add('sidebar-collapsed');
    }
  } catch (e) {}
})();

// Sign-out button: processing -> success, then run the real logout.
window.signOutWithMotion = function(btn) {
  if (btn.dataset.busy) return;
  btn.dataset.busy = '1';
  const idle = btn.innerHTML;
  const LC = window.LoginComponent;
  btn.disabled = true;
  LC.setBtnState(btn, 'processing', 'Logging Out…');
  LC.wait(850).then(function() {
    LC.setBtnState(btn, 'success', 'Logged Out Successfully');
    return LC.wait(750);
  }).then(function() {
    return LC.logout();
  }).finally(function() {
    setTimeout(function() {
      LC.setBtnState(btn, 'idle');
      btn.innerHTML = idle;
      btn.disabled = false;
      delete btn.dataset.busy;
    }, 500);
  });
};

window.toggleAppSidebar = function() {
  // Drawer mode (mobile / narrow windows): the sidebar is an off-canvas
  // drawer -- toggle its visibility instead of the desktop collapse state.
  if (window.innerWidth <= 992) {
    document.getElementById('appSidebar')?.classList.toggle('open');
    return;
  }
  const isCurrentlyCollapsed = document.documentElement.classList.contains('sidebar-collapsed') || document.body.classList.contains('sidebar-collapsed');
  const newState = !isCurrentlyCollapsed;
  if (newState) {
    document.documentElement.classList.add('sidebar-collapsed');
    document.body.classList.add('sidebar-collapsed');
  } else {
    document.documentElement.classList.remove('sidebar-collapsed');
    document.body.classList.remove('sidebar-collapsed');
  }
  // Item geometry changes when collapsed: realign the sliding indicator
  // now and again after the sidebar width transition (~250ms) settles
  window.SidebarComponent?.realignIndicatorAfterTransition?.();
  try {
    localStorage.setItem('app_sidebar_collapsed', newState ? 'true' : 'false');
  } catch (e) {}
};
  
