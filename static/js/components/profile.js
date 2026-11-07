/**
 * Corporate Admin Services Portal - First-login profile setup
 * Shown once, right after a user's first successful sign-in.
 */

const ProfileSetupComponent = {
  containerId: 'profileSetupView',
  sites: [],
  saving: false,
  ldap: null,
  autoEmail: false,

  ensureContainer() {
    let el = document.getElementById(this.containerId);
    if (!el) {
      el = document.createElement('div');
      el.id = this.containerId;
      el.style.display = 'none';
      document.body.appendChild(el);
    }
    return el;
  },

  esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },

  async show(ldapProfile) {
    this.ldap = ldapProfile || null;
    const user = State.currentUser;
    if (!user) return;
    try {
      const res = await API.getSites();
      this.sites = res.sites || [];
    } catch (e) {
      this.sites = [];
    }
    const el = this.ensureContainer();
    el.innerHTML = this.template(user);
    el.style.display = 'block';
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    this.bind();
    this.playFetch();
  },

  /* Placeholders created with an account ("Employee 123456", "123456@pending.local") are not real values. */
  isPlaceholderName(name, ps) {
    const n = String(name || '').trim();
    return !n || /^employee\s+\S+$/i.test(n) || n.toUpperCase() === String(ps || '').toUpperCase();
  },

  isPlaceholderEmail(email, ps) {
    const e = String(email || '').trim().toLowerCase();
    return !e || /@pending\.local$/.test(e) || e.split('@')[0] === String(ps || '').toLowerCase();
  },

  titleCase(text) {
    return String(text || '').replace(/\s+/g, ' ').trimStart().replace(/(^|[\s'-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());
  },

  /* first.last@larsentoubro.com from a full name (null until there are two words) */
  suggestEmail(name) {
    const words = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[A-Za-z]+/g) || [];
    if (words.length < 2) return null;
    return `${words[0].toLowerCase()}.${words[words.length - 1].toLowerCase()}@larsentoubro.com`;
  },

  /* Pick the site that matches the directory's location (e.g. "Powai"), if any. */
  matchSite(location) {
    const loc = String(location || '').toLowerCase();
    return this.sites.find((s) => loc && loc.includes(s.toLowerCase())) || '';
  },

  fromDomainTag(show) {
    return show ? '<span class="from-domain">From domain</span>' : '';
  },

  /* Shimmer while "fetching", then reveal the values and the confirmation chip. */
  playFetch() {
    const form = document.getElementById('profileForm');
    const chip = document.getElementById('profileFetch');
    if (!this.ldap || !form || !chip) {
      document.querySelector('#profileName')?.focus();
      return;
    }
    form.classList.add('is-fetching');
    window.setTimeout(() => {
      form.classList.remove('is-fetching');
      form.classList.add('is-fetched');
      chip.classList.add('is-done');
      chip.querySelector('.profile-fetch-text').textContent = 'Details loaded from your domain account';
      document.querySelector('#profileName')?.focus();
    }, 1100);
  },

  template(user) {
    const ldap = this.ldap || {};
    const ps = user.employee_id;
    const nameVal = ldap.name || (this.isPlaceholderName(user.name, ps) ? '' : user.name);
    const emailVal = ldap.email || (this.isPlaceholderEmail(user.email, ps) ? '' : user.email);
    this.autoEmail = !emailVal;
    const siteVal = this.matchSite(ldap.location) || user.site || '';
    const noSites = this.sites.length === 0;
    const options = this.sites.map((s) => `<option value="${esc(s)}" ${siteVal === s ? 'selected' : ''}>${esc(s)}</option>`).join('');
    const icon = (d) => `<svg class="auth-field-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${esc(d)}</svg>`;
    return `
      <div class="auth-split-screen profile-setup">
        <div class="auth-brand-pane">
          <div class="auth-brand-grid"></div>
          <div class="auth-brand-glow"></div>
          <div class="auth-brand-top">
            <div class="auth-brand-logo-wrap"><img src="assets/lt_symbol.png" alt="Larsen & Toubro" class="auth-brand-logo-img"></div>
            <div>
              <div class="auth-company-title">L&T Precision Engineering & Systems</div>
              <div class="auth-company-sub">Larsen & Toubro Limited</div>
            </div>
          </div>

          <div class="auth-brand-content">
            <h1 class="auth-portal-title">Welcome to the <span>SSC Admin Portal</span></h1>
            <p class="profile-lede">Confirm your details once and you are ready to book rooms, order pantry service and raise requests.</p>

            <ol class="profile-steps">
              <li class="done"><span class="profile-step-dot"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
                <div><strong>Logged in</strong><span>Your domain password was verified.</span></div></li>
              <li class="current"><span class="profile-step-dot">2</span>
                <div><strong>Confirm your profile</strong><span>Your PS number is <b class="profile-empid">${esc(user.employee_id)}</b>.</span></div></li>
              <li><span class="profile-step-dot">3</span>
                <div><strong>Open your dashboard</strong><span>Your requests and bookings, in one place.</span></div></li>
            </ol>
          </div>

          <div class="auth-brand-footer"><span>Corporate Admin & Facilities</span><span>First login</span></div>
        </div>

        <div class="auth-form-pane">
          <div class="auth-form-container">
            <div class="auth-form-header">
              <h2 class="auth-welcome-title">Complete your profile</h2>
              <p class="auth-welcome-subtitle">Please confirm your name and email to continue.</p>
              ${this.ldap ? `<div class="profile-fetch" id="profileFetch"><span class="profile-fetch-spin"></span><svg class="profile-fetch-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span class="profile-fetch-text">Fetching your details from the domain…</span></div>` : ''}
            </div>

            <div id="profileAlert" class="login-alert" style="display: none;"></div>

            <form id="profileForm" class="auth-form" novalidate>
              <div class="auth-input-group">
                <label for="profileName" class="auth-label">Full Name ${esc(this.fromDomainTag(!!ldap.name))}</label>
                <div class="auth-input-box">
                  ${icon('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>')}
                  <input type="text" class="auth-input" id="profileName" value="${esc(nameVal)}" placeholder="e.g. Rahul Sharma" autocomplete="name" required>
                </div>
              </div>

              <div class="auth-input-group">
                <label for="profileEmail" class="auth-label">Email Address ${esc(this.fromDomainTag(!!ldap.email))}</label>
                <div class="auth-input-box">
                  ${icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>')}
                  <input type="email" class="auth-input" id="profileEmail" value="${esc(emailVal)}" placeholder="name.surname@larsentoubro.com" autocomplete="email" required>
                </div>
              </div>

              <div class="auth-input-group">
                <label for="profileSite" class="auth-label">Location / Site ${esc(this.fromDomainTag(!!siteVal && !!ldap.location))}</label>
                <div class="auth-input-box">
                  ${icon('<path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>')}
                  <select class="auth-input profile-select" id="profileSite" required>
                    <option value="">${noSites ? 'No locations available' : 'Select your location…'}</option>
                    ${options}
                  </select>
                </div>
              </div>

              <button type="submit" class="auth-submit-btn" id="profileSubmitBtn">
                <span>Continue</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
              </button>
            </form>
          </div>
        </div>
      </div>
    `;
  },

  bind() {
    document.getElementById('profileForm')?.addEventListener('submit', (e) => this.submit(e));

    const nameEl = document.getElementById('profileName');
    const emailEl = document.getElementById('profileEmail');
    // Typing the name fills the email as first.last@larsentoubro.com until the email is edited by hand.
    nameEl?.addEventListener('input', () => {
      if (!this.autoEmail || !emailEl) return;
      emailEl.value = this.suggestEmail(nameEl.value) || '';
    });
    emailEl?.addEventListener('input', () => { this.autoEmail = emailEl.value.trim() === ''; });
    // Tidy capitalisation when leaving the name field ("rahul sharma" -> "Rahul Sharma").
    nameEl?.addEventListener('blur', () => {
      const v = nameEl.value.trim();
      nameEl.value = (v === v.toLowerCase() || v === v.toUpperCase()) ? this.titleCase(v.toLowerCase()) : v;
    });
  },

  fieldError(id, message) {
    const input = document.getElementById(id);
    const alert = document.getElementById('profileAlert');
    if (alert) {
      alert.className = 'login-alert error';
      alert.textContent = message;
      alert.style.display = 'block';
    }
    if (input) {
      input.classList.remove('field-shake');
      void input.offsetWidth;
      input.classList.add('field-shake');
      input.focus();
    }
  },

  async submit(e) {
    e.preventDefault();
    if (this.saving) return;
    const name = document.getElementById('profileName').value.trim();
    const email = document.getElementById('profileEmail').value.trim();
    const site = document.getElementById('profileSite').value;
    const alert = document.getElementById('profileAlert');
    if (alert) alert.style.display = 'none';

    if (name.length < 2) return this.fieldError('profileName', 'Please enter your full name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return this.fieldError('profileEmail', 'Please enter a valid email address.');
    if (!site) return this.fieldError('profileSite', this.sites.length ? 'Please select your location / site.' : 'Locations could not be loaded. Please restart the portal server and try again.');

    const btn = document.getElementById('profileSubmitBtn');
    const idle = btn.innerHTML;
    const startedAt = performance.now();
    this.saving = true;
    btn.disabled = true;
    LoginComponent.setBtnState(btn, 'processing', 'Saving…');
    let saved = false;

    try {
      const res = await API.completeProfile({ name, email, site });
      await LoginComponent.wait(Math.max(0, 600 - (performance.now() - startedAt)));
      saved = true;
      LoginComponent.setBtnState(btn, 'success', 'Profile Saved');
      await LoginComponent.wait(750);

      State.setUser(res.user);
      this.hide();
      LoginComponent.hide();
      State.setView('dashboard');
      window.HubComponent?.clearModule();
      window.HubComponent?.open();
    } catch (err) {
      this.fieldError('profileEmail', err.message || 'Could not save your profile. Please try again.');
    } finally {
      this.saving = false;
      const reset = () => {
        LoginComponent.setBtnState(btn, 'idle');
        btn.innerHTML = idle;
        btn.disabled = false;
      };
      if (saved) setTimeout(reset, 600); else reset();
    }
  },

  hide() {
    const el = document.getElementById(this.containerId);
    if (el) {
      el.style.display = 'none';
      el.innerHTML = '';
    }
  }
};

window.ProfileSetupComponent = ProfileSetupComponent;
