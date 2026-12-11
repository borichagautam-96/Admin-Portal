/**
 * Corporate Admin Services Portal - Enterprise Split-Screen Login Component
 * L&T Precision Engineering & Systems
 */

const LoginComponent = {
  demoAccordionOpen: false,

  init() {
    this.render();
    this.bindEvents();
    this.applyServerConfig();
  },

  /* "Good morning" / "Good afternoon" / "Good evening" by the local clock, and today's date above it. */
  greeting(now = new Date()) {
    const h = now.getHours();
    return h < 12 ? 'Good morning' : (h < 17 ? 'Good afternoon' : 'Good evening');
  },

  todayText(now = new Date()) {
    try {
      return now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    } catch (e) {
      return now.toDateString();
    }
  },

  /* Demo shortcuts exist only when the server runs in development mode; the first-time hint only where accounts are
     created automatically from the domain (real sign-in, not the development shortcut). */
  async applyServerConfig() {
    try {
      const cfg = await API.getAuthConfig();
      const hint = document.getElementById('firstTimeHint');
      if (hint) hint.style.display = (cfg.mode !== 'development' && cfg.auto_create_accounts) ? '' : 'none';
      if (cfg.mode === 'development') {
        const note = document.getElementById('devNote');
        const demo = document.getElementById('demoAccordion');
        if (note) note.style.display = '';
        if (demo) demo.style.display = '';
      }
    } catch (e) { /* stay in the safe (hidden) state */ }
  },

  render() {
    const container = document.getElementById('loginView');
    if (!container) return;

    const greetingText = this.greeting();
    const todayText = this.todayText();
    // the old "Remember PS number" option is gone: forget anything it stored on this computer
    try { localStorage.removeItem('ad_remembered_emp_id'); } catch (e) { /* storage blocked: nothing to clear */ }

    container.innerHTML = `
      <div class="auth-split-screen">
        <!-- ================= LEFT BRANDING / VISUAL AREA (54%) ================= -->
        <div class="auth-brand-pane">
          <!-- Background Grid & Lighting Effects -->
          <div class="auth-brand-grid"></div>
          <div class="auth-brand-glow"></div>
          <div class="auth-brand-glow-bottom"></div>

          <!-- SVG Technical Blueprint Background Overlay -->
          <svg class="auth-brand-tech-lines" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <pattern id="diagLines" width="60" height="60" patternUnits="userSpaceOnUse">
                <path d="M 0 60 L 60 0 M 0 0 L 60 60" fill="none" stroke="rgba(255,255,255,0.03)" stroke-width="1"/>
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#diagLines)" />
            <circle cx="85%" cy="20%" r="140" fill="none" stroke="rgba(56,189,248,0.08)" stroke-width="1.5" stroke-dasharray="6,6"/>
            <circle cx="85%" cy="20%" r="220" fill="none" stroke="rgba(56,189,248,0.05)" stroke-width="1"/>
            <circle cx="15%" cy="85%" r="180" fill="none" stroke="rgba(59,130,246,0.07)" stroke-width="1.5" stroke-dasharray="4,8"/>
          </svg>

          <!-- Top Brand Header -->
          <div class="auth-brand-top">
            <div class="auth-brand-logo-wrap">
              <img src="assets/lt_symbol.png" alt="Larsen & Toubro" class="auth-brand-logo-img">
            </div>
            <div>
              <div class="auth-company-title">L&T Precision Engineering & Systems</div>
              <div class="auth-company-sub">Larsen & Toubro Limited</div>
            </div>
          </div>

          <!-- Center Hero Presentation -->
          <div class="auth-brand-content">
            <h1 class="auth-portal-title">Strategic Systems Complex <span>(SSC Admin Portal), Talegaon</span></h1>

            <ul class="auth-modules">
              <li><strong>Conference rooms</strong><span>Book rooms and check live availability</span></li><li><strong>Pantry</strong><span>Request refreshments for meetings</span></li><li><strong>Flag-off</strong><span>Plan ceremonies and approvals</span></li><li><strong>Factory Acceptance Tests (FAT) Arrangements</strong><span>Arrange factory acceptance tests</span></li><li><strong>Industrial visits</strong><span>Schedule and track visitor arrangements</span></li><li><strong>Stationery</strong><span>Raise and track supply requests</span></li>
            </ul>
          </div>

          <!-- Bottom Footer -->
          <div class="auth-brand-footer">
            <span>Corporate Admin & Facilities</span>
            <span>Version 4.1</span>
          </div>
        </div>

        <!-- ================= RIGHT LOGIN AREA (46%) ================= -->
        <div class="auth-form-pane">
          <div class="auth-form-container auth-card-login">
            <div class="auth-card-band">
              <img src="assets/lt_symbol.png" alt="" class="auth-card-logo">
              <div class="auth-card-band-text"><strong>Strategic Systems Complex (SSC)</strong><span>Talegaon &middot; Admin Services</span></div>
              <span class="ad-security-badge"><span class="ad-pulse-dot"></span><span>Domain login</span></span>
            </div>
            <div class="auth-card-body">
            <!-- Mobile Brand Header (Visible only on mobile) -->
            <div class="auth-mobile-header">
              <div class="auth-brand-logo-wrap" style="width: 44px; height: 44px; margin: 0 auto 6px;">
                <img src="assets/lt_symbol.png" alt="L&T Logo" class="auth-brand-logo-img">
              </div>
              <div style="font-weight: 700; color: #0F172A; font-size: 0.95rem;">L&T Precision Engineering & Systems</div>
              <div style="font-size: 0.8rem; color: #0066CC; font-weight: 600;">Strategic Systems Complex (SSC), Talegaon</div>
            </div>

            <!-- Login Welcome Header -->
            <div class="auth-form-header">
              <div class="auth-welcome-date" id="loginDate">${esc(todayText)}</div>
              <h2 class="auth-welcome-title" id="loginGreeting">${esc(greetingText)}</h2>
              <p class="auth-welcome-subtitle">Sign in with your PS number and password.</p>
            </div>

            <!-- Dynamic Alert Box -->
            <div id="loginAlertBox" class="login-alert" style="display: none;"></div>

            <!-- Login Form -->
            <form id="adLoginForm" class="auth-form" novalidate>
              <!-- Employee ID Input -->
              <div class="auth-input-group">
                <label for="loginEmployeeId" class="auth-label">PS Number</label>
                <div class="auth-input-box">
                  <svg class="auth-field-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                  <input 
                    type="text" 
                    class="auth-input" 
                    id="loginEmployeeId" 
                    placeholder="Enter your PS number" 
                    required 
                    autocomplete="username"
                    autocapitalize="off"
                    spellcheck="false"
                  >
                  <svg class="auth-field-tick" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke-width="2"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>
                </div>
              </div>

              <!-- Domain Password Input -->
              <div class="auth-input-group">
                <div class="auth-label-row">
                  <label for="loginPassword" class="auth-label">Password</label>
                </div>
                <div class="auth-input-box">
                  <svg class="auth-field-icon auth-lock" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g class="lock-shackle-wrap"><path class="lock-shackle lock-shut" d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path class="lock-shackle lock-ajar" d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7"/></g><rect class="lock-body" x="4.5" y="10.5" width="15" height="10" rx="2.5"/><circle class="lock-keyhole" cx="12" cy="15" r="1.1" fill="currentColor" stroke="none"/><path class="lock-keyhole" d="M12 15.6v1.9"/></svg>
                  <input 
                    type="password" 
                    class="auth-input auth-input-password" 
                    id="loginPassword" 
                    placeholder="Enter your password" 
                    required 
                    autocomplete="current-password"
                    aria-describedby="loginPasswordHelp"
                  >
                  <button type="button" id="togglePasswordBtn" class="auth-eye-btn" aria-label="Show password" aria-pressed="false" title="Show / hide password">
                    <span class="auth-eye" aria-hidden="true">
                      <svg class="eye-open" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3.1"/></svg>
                      <svg class="eye-shut" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10c2.3 3.1 5.3 4.7 9 4.7s6.7-1.6 9-4.7"/><path d="M6.6 13.4l-1.7 2.3M12 14.8v2.9M17.4 13.4l1.7 2.3"/></svg>
                    </span>
                  </button>
                </div>
              </div>

              <p class="auth-field-help" id="loginPasswordHelp">Use your domain password, or the one your admin set for you.</p>

              <div class="auth-caps" id="capsHint" role="status" aria-live="polite">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 9h-5v5H9v-5H4z"/><path d="M9 21h6"/></svg>
                <span>Caps Lock is on</span>
              </div>

              <!-- Primary Submit Button -->
              <button type="submit" class="auth-submit-btn" id="loginSubmitBtn">
                <span>Login</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
              </button>
            </form>

            <!-- First-time hint (shown by applyServerConfig where accounts are created automatically) -->
            <div class="auth-first-time" id="firstTimeHint" style="display: none;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
              <span><strong>First time here?</strong> Sign in with your PS number and domain password. Your account is set up automatically.</span>
            </div>

            <!-- Collapsible Developer / Demo Access Section -->
            <div class="auth-demo-note" id="devNote" style="display: none;">Development mode: passwords are not checked.</div>
            <div class="auth-demo-accordion" id="demoAccordion" style="display: none;">
              <button type="button" class="auth-demo-header" id="demoAccordionToggle" data-onclick="LoginComponent.toggleDemoAccordion()">
                <div style="display: flex; align-items: center; gap: 6px;">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
                  <span>Developer / Demo Access</span>
                </div>
                <svg id="demoChevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="transition: transform 0.2s;"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              
              <div class="auth-demo-body" id="demoAccordionBody" style="display: none;">
                <button type="button" class="auth-demo-card" data-onclick="LoginComponent.quickLogin('EMP101', 'Rahul Sharma')">
                  <span class="auth-demo-empid">EMP101</span>
                  <span class="auth-demo-name">Rahul Sharma</span>
                  <span class="auth-demo-role">Employee (ENG)</span>
                </button>
                <button type="button" class="auth-demo-card" data-onclick="LoginComponent.quickLogin('ADM201', 'Ananya Roy')">
                  <span class="auth-demo-empid">ADM201</span>
                  <span class="auth-demo-name">Ananya Roy</span>
                  <span class="auth-demo-role">Admin Executive</span>
                </button>
                <button type="button" class="auth-demo-card" data-onclick="LoginComponent.quickLogin('MGR301', 'Vikram Malhotra')">
                  <span class="auth-demo-empid">MGR301</span>
                  <span class="auth-demo-name">Vikram Malhotra</span>
                  <span class="auth-demo-role">Admin Manager</span>
                </button>
                <button type="button" class="auth-demo-card" data-onclick="LoginComponent.quickLogin('SADM001', 'Rajesh Gupta')">
                  <span class="auth-demo-empid">SADM001</span>
                  <span class="auth-demo-name">Rajesh Gupta</span>
                  <span class="auth-demo-role">Super Admin</span>
                </button>
              </div>
            </div>

            <!-- Page Footer Notice -->
            <div class="auth-page-footer">
              <span>&copy; L&T Precision Engineering & Systems</span>
              <span class="auth-page-footer-lock"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>Authorized personnel only</span>
            </div>
            </div>

          </div>
        </div>
      </div>
    `;
  },

  bindEvents() {
    const capsPass = document.getElementById('loginPassword');
    const capsHint = document.getElementById('capsHint');
    if (capsPass && capsHint) {
      const sync = (e) => capsHint.classList.toggle('is-on', !!(e.getModifierState && e.getModifierState('CapsLock')));
      capsPass.addEventListener('keydown', sync);
      capsPass.addEventListener('keyup', sync);
      capsPass.addEventListener('blur', () => capsHint.classList.remove('is-on'));
    }
    const form = document.getElementById('adLoginForm');
    if (form) {
      form.addEventListener('submit', (e) => this.handleLogin(e));
    }

    const toggleBtn = document.getElementById('togglePasswordBtn');
    const passInput = document.getElementById('loginPassword');
    if (toggleBtn && passInput) {
      toggleBtn.addEventListener('click', () => {
        const reveal = passInput.type === 'password';
        passInput.type = reveal ? 'text' : 'password';
        toggleBtn.classList.toggle('is-revealed', reveal);       // CSS: the open eye gives way to the eye shut
        const box = passInput.closest('.auth-input-box');
        if (box) box.classList.toggle('is-unlocked', reveal);    // CSS: the padlock opens
        toggleBtn.setAttribute('aria-pressed', reveal ? 'true' : 'false');
        toggleBtn.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
        passInput.focus();
      });
    }

    // a green tick once the PS number has text; typing in a field clears its error
    const psInput = document.getElementById('loginEmployeeId');
    const syncTick = () => {
      if (!psInput) return;
      const box = psInput.closest('.auth-input-box');
      if (box) box.classList.toggle('is-filled', psInput.value.trim().length > 0);
    };
    [psInput, passInput].forEach((el) => {
      if (!el) return;
      el.addEventListener('input', () => { this.setFieldError(el, false); syncTick(); });
    });
    if (psInput) {
      psInput.addEventListener('change', syncTick);
      psInput.addEventListener('blur', syncTick);
      syncTick();
      setTimeout(syncTick, 400);                                  // browser autofill arrives a moment after the page
    }
  },

  /* Mark one field as wrong or empty: red border and a short shake (clears when the person types in it). */
  setFieldError(input, on) {
    if (!input) return;
    const group = input.closest('.auth-input-group');
    const box = input.closest('.auth-input-box');
    input.setAttribute('aria-invalid', on ? 'true' : 'false');
    if (group) group.classList.toggle('has-error', !!on);
    if (box) {
      box.classList.remove('is-shaking');
      if (on) {
        void box.offsetWidth;                                      // restart the animation when it is already running
        box.classList.add('is-shaking');
      }
    }
  },

  toggleDemoAccordion() {
    const body = document.getElementById('demoAccordionBody');
    const chevron = document.getElementById('demoChevron');
    if (!body) return;

    this.demoAccordionOpen = !this.demoAccordionOpen;
    if (this.demoAccordionOpen) {
      body.style.display = 'grid';
      if (chevron) chevron.style.transform = 'rotate(180deg)';
    } else {
      body.style.display = 'none';
      if (chevron) chevron.style.transform = 'rotate(0deg)';
    }
  },

  async handleLogin(e) {
    if (e) e.preventDefault();

    const empIdInput = document.getElementById('loginEmployeeId');
    const passInput = document.getElementById('loginPassword');
    const submitBtn = document.getElementById('loginSubmitBtn');
    const alertBox = document.getElementById('loginAlertBox');

    const empId = empIdInput ? empIdInput.value.trim() : '';
    const password = passInput ? passInput.value : '';

    this.setFieldError(empIdInput, false);
    this.setFieldError(passInput, false);
    if (!empId) {
      this.showAlert('Please enter your PS number.', 'error');
      this.setFieldError(empIdInput, true);
      if (empIdInput) empIdInput.focus();
      return;
    }

    if (!password) {
      this.showAlert('Please enter your password.', 'error');
      this.setFieldError(passInput, true);
      if (passInput) passInput.focus();
      return;
    }

    if (alertBox) alertBox.style.display = 'none';
    const idleMarkup = submitBtn ? submitBtn.innerHTML : '';
    const startedAt = performance.now();
    let succeeded = false;
    if (submitBtn) {
      submitBtn.disabled = true;
      this.setBtnState(submitBtn, 'processing', 'Connecting to domain…');
    }
    const stageTimer = setTimeout(() => this.setBtnLabel(submitBtn, 'Verifying credentials…'), 900);

    try {
      const res = await API.login({
        employee_id: empId,
        password: password
      });
      clearTimeout(stageTimer);

      // Let the spinner be seen, then confirm before moving on.
      await this.wait(Math.max(0, 700 - (performance.now() - startedAt)));
      succeeded = true;
      this.setBtnState(submitBtn, 'success', 'Logged In Successfully');
      await this.wait(600);

      if (/^Local password/i.test(res.auth_source || '')) {
        State.showToast('Logged in with your local password: the domain server could not be reached.', 'info');
      }
      // Lookup lists are only available to a signed-in user: load them now.
      await State.loadReferenceData();
      State.setUser(res.user);
      if (res.user && Number(res.user.profile_completed) === 0) {
        // First sign-in: confirm the profile before the app is revealed.
        const loginView = document.getElementById('loginView');
        if (loginView) loginView.style.display = 'none';
        await ProfileSetupComponent.show(res.ldap_profile);
      } else {
        // Smooth handover: the login screen fades away, then the module hub
        // rises in (CSS: body.logging-in, glass.css section 20).
        document.body.classList.add('logging-in');
        await this.wait(440);
        this.hide();
        State.setView('dashboard');
        window.HubComponent?.clearModule();
        window.HubComponent?.open();
      }
    } catch (err) {
      clearTimeout(stageTimer);
      this.showAlert(err.message || 'Unable to log in. Please verify your credentials and try again.', 'error');
      // the server cannot say which of the two was wrong; an unknown PS number is the one it can tell apart
      const psProblem = /not registered|valid PS/i.test(String(err.message || ''));
      this.setFieldError(psProblem ? empIdInput : passInput, true);
      if (!psProblem && passInput) { passInput.focus(); passInput.select(); }
    } finally {
      if (submitBtn) {
        const reset = () => {
          this.setBtnState(submitBtn, 'idle');
          submitBtn.innerHTML = idleMarkup;
          submitBtn.disabled = false;
        };
        // After a success the login screen is hidden; reset quietly once it is gone.
        if (succeeded) setTimeout(reset, 600); else reset();
      }
    }
  },

  /* Button state machine: idle -> processing (spinner) -> success (green check). */
  _btnMarkup: {
    processing: (label) => `<span class="btn-state-spin" aria-hidden="true"></span><span>${esc(label)}</span>`,
    success: (label) => `<svg class="btn-state-check" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span>${esc(label)}</span>`
  },

  setBtnState(btn, state, label) {
    if (!btn) return;
    btn.classList.remove('is-processing', 'is-success');
    if (state === 'processing' || state === 'success') {
      btn.classList.add(state === 'processing' ? 'is-processing' : 'is-success');
      btn.innerHTML = this._btnMarkup[state](label);
    }
  },

  setBtnLabel(btn, text) {
    const label = btn && btn.querySelector('span:last-child');
    if (label) label.textContent = text;
  },

  wait(ms) { return new Promise((r) => setTimeout(r, ms)); },

  quickLogin(empId, personaName) {
    const empInput = document.getElementById('loginEmployeeId');
    if (empInput) empInput.value = empId;
    this.handleLogin(null);
  },

  showAlert(message, type = 'error') {
    const alertBox = document.getElementById('loginAlertBox');
    if (!alertBox) return;
    alertBox.className = `login-alert ${type}`;
    alertBox.innerHTML = `
      <div style="display: flex; align-items: center; gap: 8px;">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        <span>${esc(message)}</span>
      </div>
    `;
    alertBox.style.display = 'block';
  },

  show() {
    const loginView = document.getElementById('loginView');
    const appSidebar = document.getElementById('appSidebar');
    const appNavbar = document.querySelector('.app-navbar');
    const mainShell = document.querySelector('.app-main');

    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    if (loginView) {
      loginView.style.display = 'block';
      loginView.style.height = '100vh';
      loginView.style.maxHeight = '100vh';
      loginView.style.overflow = 'hidden';
    }
    if (appSidebar) appSidebar.style.display = 'none';
    if (appNavbar) appNavbar.style.display = 'none';
    if (mainShell) {
      mainShell.style.marginLeft = '0';
      mainShell.style.width = '100vw';
      mainShell.style.height = '100vh';
      mainShell.style.overflow = 'hidden';
    }
    document.querySelectorAll('.view-panel').forEach(p => p.classList.remove('active'));
    this.render();
    this.bindEvents();
    this.applyServerConfig();
  },

  hide() {
    const loginView = document.getElementById('loginView');
    const appSidebar = document.getElementById('appSidebar');
    const appNavbar = document.querySelector('.app-navbar');
    const mainShell = document.querySelector('.app-main');

    // Clear the sign-out / sign-in choreography so the shell comes back
    // clean next time
    document.body.classList.remove('signing-out', 'just-logged-out', 'logging-in', 'signout-from-hub');

    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';

    if (loginView) {
      loginView.style.display = 'none';
      loginView.style.height = '';
      loginView.style.maxHeight = '';
      loginView.style.overflow = '';
    }
    if (appSidebar) appSidebar.style.display = '';
    if (appNavbar) appNavbar.style.display = '';
    if (mainShell) {
      mainShell.style.marginLeft = '';
      mainShell.style.width = '';
      mainShell.style.height = '';
      mainShell.style.overflow = '';
    }
    window.playSidebarIntro?.();
  },

  async logout() {
    try {
      await API.logout();
    } catch (e) {}
    State.clearSession();
    window.HubComponent?.clearModule();
    window.HubComponent?.close(true);
    // The login screen rises back in with its own entrance animation
    document.body.classList.add('just-logged-out');
    this.show();
  }
};

window.LoginComponent = LoginComponent;