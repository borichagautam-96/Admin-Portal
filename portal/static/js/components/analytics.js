/**
 * Corporate Admin Services Portal - Admin Analytics (Reports > Analytics tab)
 *
 * Peak hours, room utilisation, department-wise requests and approval time for a chosen
 * period, with an Excel download (built by the server) and a print-to-PDF layout.
 * The numbers come from /api/reports/analytics; the charts are drawn by js/charts.js.
 */

const AnalyticsComponent = {
  from: '',
  to: '',
  data: null,
  _token: 0,          // ignores answers that arrive after a newer request
  _busy: false,

  PRESETS: [
    { label: 'Last 30 days', days: 30 },
    { label: 'Last 90 days', days: 90 },
    { label: 'Last 12 months', days: 365 }
  ],
  TOP_DEPARTMENTS: 10,

  /* ---------- dates (local calendar day) ---------- */
  pad(n) { return String(n).padStart(2, '0'); },

  localKey(d) {
    return `${d.getFullYear()}-${this.pad(d.getMonth() + 1)}-${this.pad(d.getDate())}`;
  },

  isKey(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  },

  presetRange(days) {
    const end = new Date();
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days - 1));
    return { from: this.localKey(start), to: this.localKey(end) };
  },

  /* ---------- number words ---------- */
  formatHours(hours) {
    if (hours === null || hours === undefined) return 'n/a';
    if (hours < 1) return `${Math.round(hours * 60)} min`;
    if (hours < 48) return `${hours} h`;
    return `${(hours / 24).toFixed(1)} days`;
  },

  /* ---------- entry point ---------- */
  async render(container) {
    container.innerHTML = this.renderPage();
    this.setActionsEnabled(false);
    await this.load(this.from, this.to);
  },

  async load(from, to) {
    const token = ++this._token;
    this.setBody(this.renderLoading());
    try {
      const data = await API.getAnalytics(from, to);
      if (token !== this._token) return;
      this.data = data;
      this.from = data.range.from;
      this.to = data.range.to;
      this.syncInputs();
      this.setBody(this.renderBody(data));
      this.setActionsEnabled(true);
    } catch (e) {
      if (token !== this._token) return;
      this.data = null;
      this.setBody(this.renderError(e && e.message));
      this.setActionsEnabled(false);
    }
  },

  setBody(html) {
    const body = document.getElementById('analyticsBody');
    if (body) body.innerHTML = html;
  },

  setActionsEnabled(enabled) {
    ['analyticsExcelBtn', 'analyticsPdfBtn'].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = !enabled || this._busy;
    });
  },

  syncInputs() {
    const from = document.getElementById('analyticsFrom');
    const to = document.getElementById('analyticsTo');
    if (from) from.value = this.from;
    if (to) to.value = this.to;
    const period = document.getElementById('analyticsPrintPeriod');
    if (period) period.textContent = `${State.formatDate(this.from)} to ${State.formatDate(this.to)}`;
  },

  /* ---------- user actions ---------- */
  setPreset(days) {
    const range = this.presetRange(Number(days));
    this.load(range.from, range.to);
  },

  setFrom(value) { this.changeRange(value, this.to); },
  setTo(value) { this.changeRange(this.from, value); },

  changeRange(from, to) {
    if (!this.isKey(from) || !this.isKey(to)) { this.syncInputs(); return; }   // a cleared date input
    if (from > to) {
      State.showToast('The start date must not be after the end date.', 'error');
      this.syncInputs();
      return;
    }
    this.load(from, to);
  },

  async exportExcel() {
    if (!this.data || this._busy) return;
    this._busy = true;
    this.setActionsEnabled(true);
    const url = API.analyticsExportUrl(this.from, this.to);
    try {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw new Error(problem.error || 'The export could not be created.');
      }
      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') || '';
      const match = /filename="([^"]+)"/.exec(disposition);
      const name = match ? match[1] : `Admin_Analytics_${this.from}_to_${this.to}.xlsx`;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      State.showToast('Excel workbook downloaded.', 'success');
    } catch (e) {
      State.showToast((e && e.message) || 'The export could not be created.', 'error');
    } finally {
      this._busy = false;
      this.setActionsEnabled(!!this.data);
    }
  },

  printPdf() {
    if (!this.data) return;
    State.showToast('Choose "Save as PDF" as the printer.', 'info');
    const previous = document.title;
    document.title = `Admin analytics ${this.from} to ${this.to}`;   // becomes the suggested file name
    window.addEventListener('afterprint', () => { document.title = previous; }, { once: true });
    window.print();
  },

  /* ---------- rendering ---------- */
  renderPage() {
    const presetsHtml = this.PRESETS.map(p =>
      `<button type="button" class="btn btn-secondary btn-sm" data-onclick="AnalyticsComponent.setPreset(${jsArg(p.days)})">${esc(p.label)}</button>`
    ).join('');

    return `
      ${ReportsComponent.renderTabs()}
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Admin Analytics</h1>
          <p class="page-subtitle">Peak hours, room utilisation, department-wise requests and approval time</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-secondary" id="analyticsExcelBtn" data-onclick="AnalyticsComponent.exportExcel()" title="Download the numbers and every request in the period as an Excel workbook">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            Download Excel
          </button>
          <button type="button" class="btn btn-primary" id="analyticsPdfBtn" data-onclick="AnalyticsComponent.printPdf()" title="Open the print dialog and choose Save as PDF">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
            Download PDF / Print
          </button>
        </div>
      </div>

      <div class="print-header-banner">
        <h2 style="font-size: 14pt; margin: 0; font-weight: 800; color: #000;">CORPORATE ADMINISTRATION SERVICES</h2>
        <h3 style="font-size: 11pt; margin: 2px 0 0 0; font-weight: 600; color: #333;">Admin Analytics Report &bull; <span id="analyticsPrintPeriod"></span></h3>
        <div style="font-size: 8pt; color: #555; margin-top: 4px;">Generated ${esc(new Date().toLocaleString())}</div>
      </div>

      <div class="an-controls">
        <div class="an-presets" role="group" aria-label="Quick periods">${presetsHtml}</div>
        <label class="an-date"><span>From</span><input type="date" class="form-input" id="analyticsFrom" value="${esc(this.from)}" data-onchange="AnalyticsComponent.setFrom(this.value)"></label>
        <label class="an-date"><span>To</span><input type="date" class="form-input" id="analyticsTo" value="${esc(this.to)}" data-onchange="AnalyticsComponent.setTo(this.value)"></label>
      </div>

      <div id="analyticsBody" aria-live="polite">${this.renderLoading()}</div>
    `;
  },

  renderLoading() {
    return '<div class="an-loading" role="status">Loading analytics...</div>';
  },

  renderError(message) {
    return `<div class="an-error" role="alert">Could not load analytics. ${esc(message || '')}</div>`;
  },

  renderBody(data) {
    const s = data.summary;
    const a = data.approval_time;
    const statsHtml = [
      this.renderStat('Requests raised', s.total_requests, 'excluding drafts'),
      this.renderStat('Room bookings', s.room_bookings, 'approved, pending or done'),
      this.renderStat('Avg room utilisation', `${s.avg_utilisation_pct}%`, 'of weekday working hours'),
      this.renderStat('Avg approval time', this.formatHours(a.avg_hours), a.sample ? `from ${a.sample} approved` : 'no approvals yet')
    ].join('');

    const cardsHtml = [
      this.renderPeakCard(data.peak_hours),
      this.renderRoomCard(data.room_utilisation),
      this.renderDepartmentCard(data.department_requests),
      this.renderApprovalCard(a)
    ].join('');

    return `<div class="an-stats">${statsHtml}</div><div class="an-grid">${cardsHtml}</div>`;
  },

  renderStat(label, value, hint) {
    return `
      <div class="an-stat">
        <span class="an-stat-label">${esc(label)}</span>
        <span class="an-stat-value">${esc(value)}</span>
        <span class="an-stat-hint">${esc(hint)}</span>
      </div>`;
  },

  renderCard(title, bodyHtml, note) {
    return `
      <section class="an-card">
        <h3 class="an-card-title">${esc(title)}</h3>
        ${bodyHtml}
        <p class="an-note">${esc(note)}</p>
      </section>`;
  },

  renderPeakCard(hours) {
    const busiest = hours.reduce((best, h) => (h.bookings > best.bookings ? h : best), { bookings: 0 });
    const chartHtml = Charts.columns({
      data: hours.map(h => ({ label: h.label.slice(0, 2), value: h.bookings, title: `${h.label}: ${h.bookings} room booking${h.bookings === 1 ? '' : 's'}` })),
      ariaLabel: busiest.bookings ? `Room bookings by hour of day. Busiest hour ${busiest.label} with ${busiest.bookings}.` : 'Room bookings by hour of day. No bookings.',
      emptyText: 'No room bookings in this period.'
    });
    const lead = busiest.bookings ? `<p class="an-lead">Busiest hour: <strong>${esc(busiest.label)}</strong> (${esc(busiest.bookings)} booking${busiest.bookings === 1 ? '' : 's'})</p>` : '';
    return this.renderCard('Peak hours', `${lead}${chartHtml}`, 'Room bookings occupying each hour of the day. Drafts, rejected and cancelled requests are not counted.');
  },

  renderRoomCard(rooms) {
    const chartHtml = Charts.hbars({
      data: rooms.map(r => ({
        label: r.room, value: r.utilisation_pct, valueLabel: `${r.utilisation_pct}%`,
        sub: `${r.booked_hours} h of ${r.bookable_hours} h · ${r.bookings} booking${r.bookings === 1 ? '' : 's'}`
      })),
      max: 100,
      ariaLabel: 'Room utilisation',
      emptyText: 'No room bookings in this period.'
    });
    return this.renderCard('Room utilisation', chartHtml, 'Booked hours as a share of 12 working hours (08:00-20:00) on each weekday of the period.');
  },

  renderDepartmentCard(departments) {
    const top = departments.slice(0, this.TOP_DEPARTMENTS);
    const more = departments.length - top.length;
    const chartHtml = Charts.hbars({
      data: top.map(d => ({
        label: d.department, value: d.total, valueLabel: d.total,
        sub: `${d.pending} pending · ${d.approved_or_done} approved or done · ${d.rejected_or_cancelled} declined`
      })),
      ariaLabel: 'Requests by department',
      emptyText: 'No requests in this period.'
    });
    const note = more > 0
      ? `Top ${this.TOP_DEPARTMENTS} departments by requests raised. ${more} more are in the Excel download.`
      : 'Requests raised by each department (drafts excluded).';
    return this.renderCard('Requests by department', chartHtml, note);
  },

  renderApprovalCard(a) {
    const figures = a.sample
      ? `<p class="an-lead">Average <strong>${esc(this.formatHours(a.avg_hours))}</strong> &bull; median <strong>${esc(this.formatHours(a.median_hours))}</strong> &bull; ${esc(a.waiting_now)} waiting for a decision now</p>`
      : `<p class="an-lead">${esc(a.waiting_now)} waiting for a decision now</p>`;
    const chartHtml = Charts.hbars({
      data: a.buckets.map(b => ({ label: b.label, value: b.count, valueLabel: b.count })),
      ariaLabel: 'How quickly requests were approved',
      emptyText: 'No approvals in this period.'
    });
    return this.renderCard('Approval time', `${figures}${chartHtml}`, 'Time from creating a request to its first approval, for requests created in the period.');
  }
};

window.AnalyticsComponent = AnalyticsComponent;
