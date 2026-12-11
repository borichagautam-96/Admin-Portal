/**
 * Boot script (runs before the page paints): forces the light theme, restores the collapsed-sidebar
 * state to avoid a flash, and defines the global sign-out and sidebar-toggle helpers.
 * It lives in a file because the Content-Security-Policy forbids inline scripts.
 */
(function() {
  try {
    // light mode only
    localStorage.removeItem('app_theme');
    // light by default; dark only if the user chose it with the theme switch (glass.js)
    document.documentElement.setAttribute('data-theme', localStorage.getItem('glass_theme') === 'dark' ? 'dark' : 'light');
    
    const savedCollapsed = localStorage.getItem('app_sidebar_collapsed');
    if (savedCollapsed === 'true') {
      document.documentElement.classList.add('sidebar-collapsed');
    }
  } catch (e) {}
})();

// Sign-out button: brief processing -> quick check, then one calm fade out.
window.signOutWithMotion = function(btn) {
  if (btn.dataset.busy) return;
  btn.dataset.busy = '1';
  const idle = btn.innerHTML;
  const LC = window.LoginComponent;
  // First the arrow leaves through the door (CSS: .is-leaving, ~300 ms), then the spinner and progress line take over.
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  btn.classList.add('is-leaving');
  (calm ? Promise.resolve() : LC.wait(300)).then(function() {
    btn.classList.remove('is-leaving');
    btn.disabled = true;
    LC.setBtnState(btn, 'processing', 'Logging Out…');
    return LC.wait(500);
  }).then(function() {
    LC.setBtnState(btn, 'success', 'Logged Out Successfully');
    return LC.wait(320);
  }).then(function() {
    // Gentle exit: everything fades away as one layer, then the login
    // screen fades back in (CSS: body.signing-out in glass.css).
    // From the hub: remember it, so the app behind the hub is hidden for
    // the whole sequence and never flashes through the dissolving hub.
    if (document.body.classList.contains('hub-open')) {
      document.body.classList.add('signout-from-hub');
    }
    document.body.classList.add('signing-out');
    return LC.wait(420);
  }).then(function() {
    return LC.logout();
  }).finally(function() {
    setTimeout(function() {
      btn.classList.remove('is-leaving');
      LC.setBtnState(btn, 'idle');
      btn.innerHTML = idle;
      btn.disabled = false;
      delete btn.dataset.busy;
    }, 500);
  });
};

/**
 * Fold the nav entries in 3D around the sidebar hinge: collapsing folds them
 * away (rotateY), expanding unfolds them back with a stagger.
 */
function foldSidebarNav(fold) {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const items = document.querySelectorAll('#appSidebar .sidebar-nav > .nav-item');
  if (!items.length) return;
  items.forEach((el, i) => {
    const away = { transform: 'perspective(900px) rotateY(-78deg) translateZ(-60px)', opacity: 0 };
    const back = { transform: 'perspective(900px) rotateY(0deg) translateZ(0)', opacity: 1 };
    const frames = fold ? [back, away] : [away, back];
    try {
      el.animate(frames, {
        duration: fold ? 240 : 420,
        delay: fold ? i * 10 : i * 20,
        easing: 'cubic-bezier(0.34, 1.32, 0.52, 1)',
        fill: 'none'
      });
    } catch (e) {}
  });
}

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
  // 3D: the nav entries fold away / unfold around the hinge
  foldSidebarNav(newState);
  // Item geometry changes when collapsed: realign the sliding indicator
  // now and again after the sidebar width transition (~250ms) settles
  window.SidebarComponent?.realignIndicatorAfterTransition?.();
  try {
    localStorage.setItem('app_sidebar_collapsed', newState ? 'true' : 'false');
  } catch (e) {}
};
  
