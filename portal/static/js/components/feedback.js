/**
 * Corporate Admin Services Portal - Feedback
 *
 * Everyone can send feedback about the portal. Only admins see the inbox:
 * ratings summary, filters, a status + internal note per message, and a CSV export.
 */

const FeedbackComponent = {
  containerId: 'feedbackView',
  meta: null,
  tab: 'give',            // 'give' | 'inbox' (the inbox tab exists for admins only)
  form: null,
  sent: null,             // { reference_no } once a message has been sent
  data: null,             // inbox payload
  filters: { status: '', category: '', area: '', rating: '', q: '' },
  searchTimer: null,
  sending: false,

  RATING_WORDS: ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'],
  HINTS: {
    problem: 'What were you trying to do, what happened, and what did you expect instead?',
    suggestion: 'What would you like the portal to do, and how would it help you?',
    praise: 'What worked well for you? It helps us keep it that way.',
    question: 'What would you like to know or get help with?',
    other: 'Tell us what is on your mind.'
  },

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'feedback') this.open();
    });
  },

  freshForm() {
    return { rating: 0, category: '', area: '', subject: '', message: '' };
  },

  async open() {
    if (!this.form) this.form = this.freshForm();
    try {
      if (!this.meta) this.meta = await API.request('/feedback/meta');
    } catch (e) {
      this.paint(`<div class="fb-wrap"><div class="toast-error" style="padding:14px;">${esc(e.message || 'Could not open feedback.')}</div></div>`);
      return;
    }
    // Admins come here to read: start on the inbox
    this.tab = this.meta.is_admin ? 'inbox' : 'give';
    this.sent = null;
    this.render();
    if (this.tab === 'inbox') this.loadInbox();
  },

  paint(markup) {
    const container = document.getElementById(this.containerId);
    if (container) container.innerHTML = markup;
  },

  render() {
    const isAdmin = !!(this.meta && this.meta.is_admin);
    const newCount = this.data ? this.data.summary.new : 0;
    const tabsHtml = isAdmin ? `
      <div class="fb-tabs" role="tablist">
        <button type="button" class="fb-tab${this.tab === 'inbox' ? ' is-active' : ''}" role="tab" aria-selected="${esc(this.tab === 'inbox')}" data-onclick="FeedbackComponent.setTab('inbox')">
          Feedback inbox${newCount ? `<span class="fb-tab-count">${esc(newCount)}</span>` : ''}
        </button>
        <button type="button" class="fb-tab${this.tab === 'give' ? ' is-active' : ''}" role="tab" aria-selected="${esc(this.tab === 'give')}" data-onclick="FeedbackComponent.setTab('give')">Give feedback</button>
      </div>` : '';
    const subtitle = this.tab === 'inbox'
      ? 'Everything people have told us about the portal. Only admins can see this page.'
      : 'Tell us what works, what does not and what you would like to see. Your feedback goes to the admin team only.';
    this.paint(`
      <div class="fb-wrap">
        <div class="page-header">
          <div class="page-title-group">
            <h1 class="page-title">Feedback</h1>
            <p class="page-subtitle">${esc(subtitle)}</p>
          </div>
        </div>
        ${tabsHtml}
        <div id="fbBody">${this.tab === 'inbox' ? this.inboxLoadingHtml() : this.giveHtml()}</div>
      </div>`);
  },

  setTab(tab) {
    if (tab === this.tab || !this.meta) return;
    this.tab = tab;
    this.render();
    if (tab === 'inbox') this.loadInbox();
  },

  // ------------------------------------------------------------------ give feedback
  giveHtml() {
    if (this.sent) return this.thanksHtml();
    const f = this.form;
    const m = this.meta;
    const facesHtml = this.RATING_WORDS.map((word, i) => `
      <button type="button" class="fb-star${f.rating >= i + 1 ? ' is-on' : ''}" role="radio" aria-checked="${esc(f.rating === i + 1)}" aria-label="${esc(i + 1)} out of 5, ${esc(word)}" data-onclick="FeedbackComponent.pickRating(${jsArg(i + 1)})">
        ${this.starHtml()}
      </button>`).join('');
    const kindsHtml = m.categories.map((c) => `
      <button type="button" class="fb-chip${f.category === c.key ? ' is-on' : ''}" role="radio" aria-checked="${esc(f.category === c.key)}" data-key="${esc(c.key)}" data-onclick="FeedbackComponent.pickCategory(${jsArg(c.key)})">${esc(c.label)}</button>`).join('');
    const areaOptionsHtml = m.areas.map((a) => `<option value="${esc(a.key)}"${f.area === a.key ? ' selected' : ''}>${esc(a.label)}</option>`).join('');
    return `
      <div class="fb-grid">
        <form class="fb-card" id="fbForm" novalidate data-onsubmit="FeedbackComponent.submit(event)">
          <div class="fb-field">
            <div class="fb-label" id="fbRatingLabel">How was your overall experience? <span class="required">*</span></div>
            <div class="fb-stars" role="radiogroup" aria-labelledby="fbRatingLabel">${facesHtml}</div>
            <div class="fb-rating-word" id="fbRatingWord">${f.rating ? esc(this.RATING_WORDS[f.rating - 1]) : 'Select a rating'}</div>
          </div>

          <div class="fb-field">
            <div class="fb-label" id="fbKindLabel">What kind of feedback is this? <span class="required">*</span></div>
            <div class="fb-chips" role="radiogroup" aria-labelledby="fbKindLabel">${kindsHtml}</div>
          </div>

          <div class="fb-field">
            <label class="form-label" for="fbArea">Which part of the portal is it about? <span class="required">*</span></label>
            <select class="form-select" id="fbArea">
              <option value="">Choose one</option>${areaOptionsHtml}
            </select>
          </div>

          <div class="fb-field">
            <label class="form-label" for="fbSubject">Subject <span class="required">*</span></label>
            <input class="form-input" id="fbSubject" type="text" maxlength="${esc(m.limits.subject)}" autocomplete="off" placeholder="A few words that sum it up" value="${esc(f.subject)}" data-oninput="FeedbackComponent.onType(this)">
            <div class="fb-count" id="fbSubjectCount">${esc(f.subject.length)} / ${esc(m.limits.subject)}</div>
          </div>

          <div class="fb-field">
            <label class="form-label" for="fbMessage">Details <span class="required">*</span></label>
            <textarea class="form-textarea" id="fbMessage" rows="6" maxlength="${esc(m.limits.message)}" placeholder="${esc(this.HINTS[f.category] || this.HINTS.other)}" data-oninput="FeedbackComponent.onType(this)">${esc(f.message)}</textarea>
            <div class="fb-count" id="fbMessageCount">${esc(f.message.length)} / ${esc(m.limits.message)}</div>
          </div>

          <div class="fb-error" id="fbError" role="alert" hidden></div>
          <div class="fb-actions">
            <button type="submit" class="btn btn-primary" id="fbSend">Send feedback</button>
          </div>
        </form>

        <aside class="fb-side">
          <h2>What happens next</h2>
          <ol>
            <li>The admin team reads every message.</li>
            <li>Problems and ideas are reviewed and, where possible, planned or fixed.</li>
            <li>The admin team can see who sent each message, so they can get back to you if needed.</li>
          </ol>
          <h2>Helpful to include</h2>
          <ul>
            <li>The screen or module you were using</li>
            <li>What you clicked or typed</li>
            <li>The message you saw, if any</li>
          </ul>
          <p class="fb-side-note">Please do not put passwords or personal details in your message.</p>
        </aside>
      </div>`;
  },

  starHtml() {
    return '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
  },

  smallStarsHtml(rating) {
    let starsHtml = '';
    for (let i = 1; i <= 5; i++) {
      starsHtml += `<svg class="fb-mini${i <= rating ? ' is-on' : ''}" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    }
    return `<span class="fb-mini-stars" role="img" aria-label="${esc(rating)} out of 5">${starsHtml}</span>`;
  },

  thanksHtml() {
    return `
      <div class="fb-card fb-thanks">
        <div class="fb-thanks-mark" aria-hidden="true"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>
        <h2>Thank you for your feedback</h2>
        <p>The admin team has received it. Your reference is <strong>${esc(this.sent.reference_no)}</strong>.</p>
        <button type="button" class="btn btn-secondary" data-onclick="FeedbackComponent.another()">Send more feedback</button>
      </div>`;
  },

  another() {
    this.form = this.freshForm();
    this.sent = null;
    this.render();
  },

  pickRating(n) {
    this.form.rating = n;
    document.querySelectorAll('#fbForm .fb-star').forEach((btn, i) => {
      btn.classList.toggle('is-on', i < n);
      btn.setAttribute('aria-checked', String(i + 1 === n));
    });
    const word = document.getElementById('fbRatingWord');
    if (word) word.textContent = this.RATING_WORDS[n - 1];
    this.clearError();
  },

  pickCategory(key) {
    this.form.category = key;
    document.querySelectorAll('#fbForm .fb-chip').forEach((btn) => {
      const on = btn.dataset.key === key;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const box = document.getElementById('fbMessage');
    if (box) box.placeholder = this.HINTS[key] || this.HINTS.other;
    this.clearError();
  },

  onType(el) {
    if (el.id === 'fbSubject') {
      this.form.subject = el.value;
      const c = document.getElementById('fbSubjectCount');
      if (c) c.textContent = `${el.value.length} / ${this.meta.limits.subject}`;
    } else if (el.id === 'fbMessage') {
      this.form.message = el.value;
      const c = document.getElementById('fbMessageCount');
      if (c) c.textContent = `${el.value.length} / ${this.meta.limits.message}`;
    }
    this.clearError();
  },

  showError(text) {
    const box = document.getElementById('fbError');
    if (!box) return;
    box.textContent = text;
    box.hidden = false;
  },

  clearError() {
    const box = document.getElementById('fbError');
    if (box) box.hidden = true;
  },

  async submit(event) {
    if (event && event.preventDefault) event.preventDefault();
    if (this.sending) return;
    const f = this.form;
    f.area = document.getElementById('fbArea').value;
    f.subject = document.getElementById('fbSubject').value.trim();
    f.message = document.getElementById('fbMessage').value.trim();
    if (!f.rating) return this.showError('Please rate your overall experience.');
    if (!f.category) return this.showError('Please choose what kind of feedback this is.');
    if (!f.area) return this.showError('Please choose which part of the portal this is about.');
    if (!f.subject) return this.showError('Please add a short subject.');
    if (f.message.length < this.meta.limits.message_min) return this.showError(`Please describe your feedback in a few words (at least ${this.meta.limits.message_min} characters).`);

    this.sending = true;
    const btn = document.getElementById('fbSend');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
    try {
      const res = await API.request('/feedback', { method: 'POST', body: {
        rating: f.rating, category: f.category, area: f.area, subject: f.subject, message: f.message
      } });
      this.sent = { reference_no: res.reference_no };
      this.form = this.freshForm();
      this.data = null;
      this.render();
    } catch (e) {
      this.showError(e.message || 'Could not send your feedback. Please try again.');
      if (btn) { btn.disabled = false; btn.textContent = 'Send feedback'; }
    } finally {
      this.sending = false;
    }
  },

  // ------------------------------------------------------------------ admin inbox
  inboxLoadingHtml() {
    return '<div class="fb-empty">Loading feedback...</div>';
  },

  async loadInbox() {
    const params = new URLSearchParams();
    Object.entries(this.filters).forEach(([k, v]) => { if (v) params.set(k, v); });
    try {
      this.data = await API.request('/feedback' + (params.toString() ? '?' + params.toString() : ''));
    } catch (e) {
      const body = document.getElementById('fbBody');
      if (body) body.innerHTML = `<div class="toast-error" style="padding:14px;">${esc(e.message || 'Could not load feedback.')}</div>`;
      return;
    }
    if (this.tab !== 'inbox') return;
    const body = document.getElementById('fbBody');
    if (body) body.innerHTML = this.inboxHtml();
    // keep the tab badge in step
    const badge = document.querySelector('.fb-tabs .fb-tab-count');
    const first = document.querySelector('.fb-tabs .fb-tab');
    if (first && this.data.summary.new) {
      if (badge) badge.textContent = this.data.summary.new;
      else first.insertAdjacentHTML('beforeend', `<span class="fb-tab-count">${esc(this.data.summary.new)}</span>`);
    } else if (badge) {
      badge.remove();
    }
  },

  whenText(stamp) {
    const d = new Date(String(stamp || '').replace(' ', 'T'));
    if (isNaN(d)) return String(stamp || '');
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  },

  inboxHtml() {
    const s = this.data.summary;
    const total = s.total || 0;
    const distHtml = [5, 4, 3, 2, 1].map((n) => {
      const count = s.by_rating[String(n)] || 0;
      const pct = total ? Math.round((count / total) * 100) : 0;
      return `<div class="fb-dist-row"><span>${esc(n)}</span><div class="fb-dist-bar"><i style="width:${esc(pct)}%"></i></div><b>${esc(count)}</b></div>`;
    }).join('');
    const ratings = [5, 4, 3, 2, 1].map((n) => `<option value="${esc(n)}"${String(this.filters.rating) === String(n) ? ' selected' : ''}>${esc(n)} star${n > 1 ? 's' : ''}</option>`).join('');
    const m = this.meta;
    const rows = this.data.feedback;
    const listHtml = rows.length
      ? rows.map((r) => this.cardHtml(r)).join('')
      : `<div class="fb-empty">${total ? 'No feedback matches these filters.' : 'No feedback has been sent yet.'}</div>`;
    return `
      <div class="fb-summary">
        <div class="fb-stat"><span>Total</span><strong>${esc(total)}</strong></div>
        <div class="fb-stat${s.new ? ' is-attention' : ''}"><span>New</span><strong>${esc(s.new)}</strong></div>
        <div class="fb-stat"><span>Average rating</span><strong>${total ? esc(Number(s.average_rating).toFixed(1)) : '-'}<small> / 5</small></strong></div>
        <div class="fb-stat"><span>Resolved</span><strong>${esc(s.by_status.resolved || 0)}</strong></div>
        <div class="fb-dist" aria-label="Ratings">${distHtml}</div>
      </div>

      <div class="fb-filters">
        <input class="form-input" type="search" id="fbSearch" placeholder="Search subject, message or name" value="${esc(this.filters.q)}" data-oninput="FeedbackComponent.onSearch(this)">
        <select class="form-select" data-onchange="FeedbackComponent.setFilter('status', this.value)" aria-label="Status">${this.optionsHtml(m.statuses, this.filters.status, 'All statuses')}</select>
        <select class="form-select" data-onchange="FeedbackComponent.setFilter('category', this.value)" aria-label="Kind">${this.optionsHtml(m.categories, this.filters.category, 'All kinds')}</select>
        <select class="form-select" data-onchange="FeedbackComponent.setFilter('area', this.value)" aria-label="Part of the portal">${this.optionsHtml(m.areas, this.filters.area, 'All areas')}</select>
        <select class="form-select" data-onchange="FeedbackComponent.setFilter('rating', this.value)" aria-label="Rating"><option value="">All ratings</option>${esc(ratings)}</select>
        <button type="button" class="btn btn-secondary btn-sm" data-onclick="FeedbackComponent.exportCsv()">Export CSV</button>
      </div>

      <div class="fb-list">${listHtml}</div>
      ${this.data.shown >= 500 ? '<p class="fb-more">Showing the newest 500. Use the filters to narrow down.</p>' : ''}`;
  },

  optionsHtml(list, current, label) {
    return `<option value="">${esc(label)}</option>` +
      list.map((x) => `<option value="${esc(x.key)}"${current === x.key ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
  },

  cardHtml(r) {
    const whoHtml = r.anonymous
      ? '<span class="fb-who is-anon">Anonymous</span>'
      : `<span class="fb-who">${esc(r.user_name || 'Unknown')}${r.user_ps ? ` <span class="fb-ps">(${esc(r.user_ps)})</span>` : ''}${r.user_department ? ` &middot; ${esc(r.user_department)}` : ''}</span>`;
    const statusOptionsHtml = this.meta.statuses.map((x) => `<option value="${esc(x.key)}"${r.status === x.key ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
    const handledHtml = r.handled_by_name ? `<div class="fb-handled">Last updated by ${esc(r.handled_by_name)}, ${esc(this.whenText(r.handled_at))}</div>` : '';
    const long = String(r.message || '').length > 320;
    return `
      <article class="fb-item fb-status-${esc(r.status)}" data-id="${esc(r.id)}">
        <header class="fb-item-head">
          <div class="fb-item-title">${this.smallStarsHtml(r.rating)}<h3>${esc(r.subject)}</h3></div>
          <span class="fb-pill fb-pill-${esc(r.status)}">${esc(r.status_label)}</span>
        </header>
        <div class="fb-item-meta">
          <span class="fb-kind fb-kind-${esc(r.category)}">${esc(r.category_label)}</span>
          <span>${esc(r.area_label)}</span>
          ${whoHtml}
          <span>${esc(this.whenText(r.created_at))}</span>
          <span class="fb-ref">${esc(r.reference_no)}</span>
          ${r.request_number ? `<span class="fb-ref">Request ${esc(r.request_number)}</span>` : ''}
        </div>
        <p class="fb-message${long ? ' is-clamped' : ''}">${esc(r.message)}</p>
        ${long ? '<button type="button" class="fb-toggle" data-onclick="FeedbackComponent.toggleMessage(this)">Show more</button>' : ''}
        <footer class="fb-item-foot">
          <select class="form-select fb-status-select" aria-label="Status">${statusOptionsHtml}</select>
          <textarea class="form-textarea fb-note" rows="1" maxlength="${esc(this.meta.limits.note)}" placeholder="Internal note (only admins see this)" aria-label="Internal note">${esc(r.admin_note || '')}</textarea>
          <button type="button" class="btn btn-primary btn-sm" data-onclick="FeedbackComponent.saveStatus(${jsArg(r.id)}, this)">Save</button>
        </footer>
        ${handledHtml}
      </article>`;
  },

  toggleMessage(btn) {
    const text = btn.previousElementSibling;
    if (!text) return;
    const open = text.classList.toggle('is-clamped');
    btn.textContent = open ? 'Show more' : 'Show less';
  },

  setFilter(name, value) {
    this.filters[name] = value;
    this.loadInbox();
  },

  onSearch(input) {
    this.filters.q = input.value.trim();
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(async () => {
      const keepFocus = document.activeElement && document.activeElement.id === 'fbSearch';
      const caret = input.selectionStart;
      await this.loadInbox();
      if (keepFocus) {
        const again = document.getElementById('fbSearch');
        if (again) { again.focus(); try { again.setSelectionRange(caret, caret); } catch (e) { /* not supported */ } }
      }
    }, 300);
  },

  async saveStatus(id, btn) {
    const card = btn.closest('.fb-item');
    if (!card) return;
    const status = card.querySelector('.fb-status-select').value;
    const note = card.querySelector('.fb-note').value;
    btn.disabled = true;
    try {
      await API.request(`/feedback/${id}/status`, { method: 'POST', body: { status, admin_note: note } });
      State.showToast('Feedback updated.', 'success');
      await this.loadInbox();
    } catch (e) {
      State.showToast(e.message || 'Could not update this feedback.', 'error');
      btn.disabled = false;
    }
  },

  // ------------------------------------------------------------------ export
  csvCell(value) {
    let text = String(value == null ? '' : value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;   // stop spreadsheet formulas
    return '"' + text.replace(/"/g, '""') + '"';
  },

  exportCsv() {
    if (!this.data || !this.data.feedback.length) {
      State.showToast('There is no feedback to export.', 'error');
      return;
    }
    const head = ['Reference', 'Request', 'Date', 'Rating', 'Kind', 'Area', 'Subject', 'Message', 'From', 'PS number', 'Department', 'Status', 'Internal note'];
    const lines = [head.map((h) => this.csvCell(h)).join(',')];
    this.data.feedback.forEach((r) => {
      lines.push([r.reference_no, r.request_number || '', r.created_at, r.rating, r.category_label, r.area_label, r.subject, r.message,
        r.anonymous ? 'Anonymous' : r.user_name, r.anonymous ? '' : r.user_ps, r.anonymous ? '' : r.user_department,
        r.status_label, r.admin_note].map((v) => this.csvCell(v)).join(','));
    });
    const blob = new Blob([String.fromCharCode(0xFEFF) + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `feedback-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
};

window.FeedbackComponent = FeedbackComponent;
