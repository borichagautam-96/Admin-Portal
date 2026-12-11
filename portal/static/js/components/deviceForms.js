/**
 * Corporate Admin Services Portal - Laptop & Mobile Forms
 *
 * Digital versions of four paper forms (Laptop Gate Pass, Smart Mobile Phone - EMP, Non-Smart Mobile
 * Phone (Without Camera), Smart Mobile Phone - TPC) with one Department-Head approval step, a printable official
 * form, a validity countdown and a Security Console. All rules are enforced by the server
 * (device_forms.py); this file only draws screens and sends what the person typed.
 */

const DeviceFormsComponent = {
  containerId: 'deviceFormsView',
  meta: null,
  tab: 'mine',          // mine | new | approvals | stuck | security | access
  mode: 'list',         // list | edit | detail | employee
  mine: [],
  approvals: [],
  stuck: [],
  current: null,        // the form shown in edit / detail mode
  security: { q: '', results: null, expiry: null, vfilter: 'all', registry: [], rstatus: 'all', rq: '', employee: null },
  access: { q: '', users: [] },
  busy: false,

  FORM_INFO: {
    laptop_gate_pass: { icon: 'laptop', color: '#A64D08', tint: '#FFF1E3',
      desc: 'Gate pass to carry an SSC laptop and its accessories in and out of the complex.' },
    mobile_emp: { icon: 'phone', color: '#174C86', tint: '#E8EEF6',
      desc: 'Permission for employees to bring a smart mobile phone inside SSC Talegaon. Valid for 1 year.' },
    mobile_tpc_nocam: { icon: 'phone-off', color: '#0F766E', tint: '#E3F4F1',
      desc: 'Contractor permission to bring a non-smart mobile phone (without camera) into the premises. Valid for 6 months.' },
    mobile_tpc01: { icon: 'phone', color: '#6D28D9', tint: '#F1EBFC',
      desc: 'Permission for TPC / contractor personnel to bring a smart mobile phone inside. Valid for 3 months.' }
  },

  ICONS: {
    laptop: '<rect x="2" y="5" width="20" height="12" rx="2"/><path d="M1 20h22"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="11" y1="18" x2="13" y2="18"/>',
    'phone-off': '<rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="11" y1="18" x2="13" y2="18"/><line x1="3" y1="3" x2="21" y2="21"/>'
  },

  DECLARATIONS: [
    'Rules / regulations per ILDC guidelines explained to the personnel.',
    'Smartphones permitted for 05 specific cases; briefed not to use the camera in premises.',
    'Not to carry cell phones inside shop floors.',
    'Present the phone for surprise check as and when asked by Security.'
  ],

  // the device category comes from the form itself; the validity is fixed by the category (set by the server)
  ROW_FIELDS: [['name', 'Name'], ['ps_no', 'PS No'], ['cadre', 'Cadre'], ['dh', 'DH'], ['landline', 'Landline No'],
    ['make', 'Make'], ['model', 'Model'], ['validity', 'Validity']],

  init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'deviceForms') this.open();
    });
    // field checks on leaving a field (focusout bubbles, blur does not) and clearing errors as you type
    document.addEventListener('focusout', (e) => this.onFocusOut(e));
    document.addEventListener('input', (e) => this.onFieldInput(e));
    document.addEventListener('change', (e) => this.onFieldInput(e));
  },

  /* ------------------------------------------------------------------ data */
  call(method, path, body) {
    return API.request('/device-forms' + path, body === undefined ? { method } : { method, body });
  },

  async open(tab) {
    const box = document.getElementById(this.containerId);
    if (!box) return;
    box.innerHTML = '<div class="df-loading">Loading forms…</div>';
    try {
      this.meta = await this.call('GET', '/meta');
    } catch (e) {
      box.innerHTML = `<div class="df-loading">${esc(e.message || 'Could not load the forms.')}</div>`;
      return;
    }
    await this.go(tab || this.tab);
  },

  async go(tab) {
    if (tab === 'approvals' && !this.meta.can_approve) tab = 'mine';
    if (tab === 'security' && !this.meta.can_security) tab = 'mine';
    if (tab === 'access' && !this.meta.is_admin) tab = 'mine';
    if (tab === 'stuck' && !this.meta.is_admin) tab = 'mine';
    this.tab = tab;
    this.mode = 'list';
    this.current = null;
    try {
      if (tab === 'mine') this.mine = (await this.call('GET', '?scope=mine')).forms;
      if (tab === 'approvals') this.approvals = (await this.call('GET', '?scope=approvals')).forms;
      if (tab === 'stuck') this.stuck = (await this.call('GET', '?scope=stuck')).forms;
      if (tab === 'security') await this.loadSecurity();
      if (tab === 'access') await this.loadAccess();
    } catch (e) {
      State.showToast(e.message || 'Could not load.', 'error');
    }
    this.render();
  },

  async loadSecurity() {
    const s = this.security;
    const [expiry, registry] = await Promise.all([
      this.call('GET', '/expiry'),
      this.call('GET', `?scope=registry&status=${encodeURIComponent(s.rstatus === 'all' ? '' : s.rstatus)}&q=${encodeURIComponent(s.rq)}`)
    ]);
    s.expiry = expiry;
    s.registry = registry.forms;
  },

  async loadAccess() {
    this.access.users = (await this.call('GET', `/access?q=${encodeURIComponent(this.access.q)}`)).users;
  },

  /* ------------------------------------------------------------------ helpers */
  fmtDate(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
    if (!m) return '';
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1];
    return `${m[3]}-${mon}-${m[1]}`;
  },

  fmtStamp(value) {
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(String(value || ''));
    return m ? `${this.fmtDate(m[1])} ${m[2]}` : this.fmtDate(value);
  },

  statusClass(status) {
    return ({ draft: 'DRAFT', pending_authority: 'PENDING', approved: 'APPROVED', rejected: 'REJECTED',
      returned: 'RETURNED_FOR_CORRECTION' })[status] || 'DRAFT';
  },

  statusPillHtml(f) {
    const stuckHtml = f.stuck ? ' <span class="df-stuck-tag" title="The chosen Department Head can no longer approve this form">Approver unavailable</span>' : '';
    return `<span class="status-pill status-${esc(this.statusClass(f.status))}">${esc(f.status_label)}</span>${stuckHtml}`;
  },

  validityPillHtml(v) {
    if (!v) return '<span class="df-muted">—</span>';
    return `<span class="df-vpill df-v-${esc(v.state)}" data-days="${esc(v.days)}" data-state="${esc(v.state)}" title="Valid ${esc(this.fmtDate(v.start))} to ${esc(this.fmtDate(v.end))}">${esc(v.label)}</span>
            <span class="df-muted df-vend">until ${esc(this.fmtDate(v.end))}</span>`;
  },

  iconHtml(name, size) {
    const px = size || 22;
    const innerHtml = this.ICONS[name] || this.ICONS.laptop;
    return `<svg width="${esc(px)}" height="${esc(px)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${innerHtml}</svg>`;
  },

  typeIconHtml(formType, size) {
    const info = this.FORM_INFO[formType] || this.FORM_INFO.laptop_gate_pass;
    return `<span class="df-type-ico" style="color:${esc(info.color)}; background:${esc(info.tint)}">${this.iconHtml(info.icon, size)}</span>`;
  },

  csvCell(value) {
    let text = String(value === null || value === undefined ? '' : value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;           // spreadsheet formula guard
    return '"' + text.replace(/"/g, '""') + '"';
  },

  /* ------------------------------------------------------------------ shell */
  render() {
    const box = document.getElementById(this.containerId);
    if (!box) return;
    let bodyHtml = '';
    if (this.mode === 'edit') bodyHtml = this.editHtml();
    else if (this.mode === 'detail') bodyHtml = this.detailHtml();
    else if (this.mode === 'employee') bodyHtml = this.employeeHtml();
    else if (this.tab === 'new') bodyHtml = this.newHtml();
    else if (this.tab === 'approvals') bodyHtml = this.approvalsHtml();
    else if (this.tab === 'stuck') bodyHtml = this.stuckHtml();
    else if (this.tab === 'security') bodyHtml = this.securityHtml();
    else if (this.tab === 'access') bodyHtml = this.accessHtml();
    else bodyHtml = this.mineHtml();

    box.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">Laptop &amp; Mobile Forms</h1>
          <p class="page-subtitle">Laptop gate passes and mobile phone permissions with Department Head approval, a printable official form and validity tracking</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-primary" data-onclick="DeviceFormsComponent.go('new')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            New Form
          </button>
        </div>
      </div>
      ${this.mode === 'list' ? this.tabsHtml() : ''}
      <div class="df-body">${bodyHtml}</div>`;
    this.afterRender();
  },

  tabsHtml() {
    const tabHtml = (key, label, count) => `
      <button type="button" class="um-tab ${this.tab === key ? 'active' : ''}" data-onclick="DeviceFormsComponent.go(${jsArg(key)})">
        ${esc(label)}${count ? ` <span class="um-tab-count">${esc(count)}</span>` : ''}
      </button>`;
    const tabButtonsHtml = [
      tabHtml('mine', 'My Forms'),
      tabHtml('new', 'New Form'),
      this.meta.can_approve ? tabHtml('approvals', 'Approvals', this.meta.pending_count) : '',
      this.meta.is_admin && (this.meta.stuck_count || this.tab === 'stuck') ? tabHtml('stuck', 'Needs an approver', this.meta.stuck_count) : '',
      this.meta.can_security ? tabHtml('security', 'Security Console') : '',
      this.meta.is_admin ? tabHtml('access', 'Access') : ''
    ].join('');
    return `<div class="um-tabs df-tabs">${tabButtonsHtml}<span class="df-tab-ind" aria-hidden="true"></span></div>`;
  },

  /* ------------------------------------------------------------------ lists */
  formRowsHtml(forms, opts) {
    const o = opts || {};
    return forms.map((f) => `
      <tr data-id="${esc(f.id)}">
        <td><button type="button" class="df-link" data-onclick="DeviceFormsComponent.view(${jsArg(f.id)})"><strong>${esc(f.reference_no)}</strong></button></td>
        <td><div class="df-cell-type">${this.typeIconHtml(f.form_type, 16)}<span>${esc(f.form_short)}</span></div></td>
        ${o.showOwner ? `<td>${esc(f.owner ? f.owner.name : '')}<div class="df-muted">${esc(f.owner ? f.owner.employee_id : '')}</div></td>` : ''}
        ${o.showApprover ? `<td>${esc(f.approver ? f.approver.name : '—')}</td>` : ''}
        <td>${this.statusPillHtml(f)}</td>
        <td>${this.validityPillHtml(f.validity)}</td>
        <td class="df-muted">${esc(this.fmtStamp(f.updated_at))}</td>
        <td class="df-actions">${this.rowActionsHtml(f, o)}</td>
      </tr>`).join('');
  },

  rowActionsHtml(f, o) {
    const openHtml = `<button type="button" class="btn btn-secondary df-btn-sm" data-onclick="DeviceFormsComponent.view(${jsArg(f.id)})">${o.review ? 'Review' : 'Open'}</button>`;
    if (o.review) return openHtml;
    if (f.status === 'draft' || f.status === 'returned') {
      return `<button type="button" class="btn btn-primary df-btn-sm" data-onclick="DeviceFormsComponent.edit(${jsArg(f.id)})">${f.status === 'draft' ? 'Continue' : 'Edit and Resubmit'}</button>${openHtml}`;
    }
    if (f.status === 'approved') {
      return `${openHtml}<button type="button" class="btn btn-secondary df-btn-sm" data-onclick="DeviceFormsComponent.printForm(${jsArg(f.id)})">Print</button>`;
    }
    return openHtml;
  },

  tableHtml(heads, rowsHtml) {
    return `<div class="um-table-card"><table class="um-table df-table">
      <thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rowsHtml}</tbody></table></div>`;
  },

  emptyHtml(title, text, ctaLabel, ctaTab) {
    return `<div class="df-empty">
      <div class="df-empty-ico">${this.iconHtml('laptop', 30)}</div>
      <h3>${esc(title)}</h3><p>${esc(text)}</p>
      ${ctaLabel ? `<button type="button" class="btn btn-primary" data-onclick="DeviceFormsComponent.go(${jsArg(ctaTab)})">${esc(ctaLabel)}</button>` : ''}
    </div>`;
  },

  mineHtml() {
    if (!this.mine.length) {
      return this.emptyHtml('No forms yet', 'Start a laptop gate pass or a mobile phone permission. Drafts are saved here until you submit them.', 'Start a new form', 'new');
    }
    return this.tableHtml(['Form No.', 'Form', 'Approver', 'Status', 'Validity', 'Updated', ''],
      this.formRowsHtml(this.mine, { showApprover: true }));
  },

  approvalsHtml() {
    if (!this.approvals.length) {
      return this.emptyHtml('Nothing waiting for you', 'Forms that people send to you for Department Head approval appear here.');
    }
    return this.tableHtml(['Form No.', 'Form', 'Requested by', 'Status', 'Validity', 'Submitted', ''],
      this.formRowsHtml(this.approvals, { showOwner: true, review: true }));
  },

  stuckHtml() {
    if (!this.stuck.length) {
      return this.emptyHtml('Every waiting form has an approver', 'Forms whose Department Head was deactivated or lost the role appear here so you can hand them to someone else.');
    }
    return this.tableHtml(['Form No.', 'Form', 'Requested by', 'Status', 'Validity', 'Submitted', ''],
      this.formRowsHtml(this.stuck, { showOwner: true, review: true }));
  },

  newHtml() {
    const cardsHtml = this.meta.form_types.map((t) => {
      const info = this.FORM_INFO[t.key] || this.FORM_INFO.laptop_gate_pass;
      return `
        <button type="button" class="df-type-card" style="--df-c:${esc(info.color)}" data-onclick="DeviceFormsComponent.start(${jsArg(t.key)})">
          ${this.typeIconHtml(t.key, 26)}
          <span class="df-type-title">${esc(t.title)}</span>
          <span class="df-type-desc">${esc(info.desc)}</span>
          <span class="df-type-go">Fill this form <span aria-hidden="true">→</span></span>
        </button>`;
    }).join('');
    return `<div class="df-flow">
        <span class="df-step is-on">1 Fill details</span><span class="df-arrow">→</span>
        <span class="df-step">2 DH approval</span><span class="df-arrow">→</span>
        <span class="df-step">3 Official form</span>
      </div>
      <div class="df-type-grid">${cardsHtml}</div>`;
  },

  /* ------------------------------------------------------------------ create / edit */
  /**
   * Open an empty form. Nothing is stored on the server until the person saves a draft or submits,
   * so abandoning the screen leaves no trace in My Forms.
   */
  start(formType) {
    const type = this.meta.form_types.find((t) => t.key === formType);
    if (!type) return;
    this.current = {
      id: null, form_type: type.key, form_title: type.title, status: 'draft', status_label: this.meta.status_labels.draft, reference_no: 'Draft', serial_no: null,
      data: type.kind === 'mobile' ? { dept_name: 'SSC Talegaon' } : {}, approver: null, last_comment: '', can_edit: true
    };
    if (type.kind === 'laptop') {          // save typing: the employee is usually the person filling the form
      const me = State.currentUser || {};
      this.current.data = { name: me.name || '', ps_no: me.employee_id || '' };
    }
    this.mode = 'edit';
    this.render();
    window.scrollTo?.(0, 0);
  },

  async edit(id) {
    try {
      this.current = (await this.call('GET', '/' + id)).form;
      if (!this.current.can_edit) { this.mode = 'detail'; this.render(); return; }
      this.mode = 'edit';
      this.render();
      window.scrollTo?.(0, 0);
    } catch (e) {
      State.showToast(e.message || 'Could not open the form.', 'error');
    }
  },

  fieldHtml(key, label, opts) {
    const o = opts || {};
    const d = this.current.data || {};
    return `<div class="dfe-field ${o.wide ? 'is-wide' : ''}">
      <label class="dfe-label" for="df_${esc(key)}">${esc(label)}${o.required ? ' <span class="dfe-req" title="Required">*</span>' : ''}</label>
      <input class="form-input dfe-input" id="df_${esc(key)}" data-k="${esc(key)}" type="${esc(o.type || 'text')}" value="${esc(d[key] || '')}"
             placeholder="${esc(o.placeholder || '')}" maxlength="${esc(o.max || 120)}" autocomplete="off">
      ${o.hint ? `<div class="dfe-hint">${esc(o.hint)}</div>` : ''}
    </div>`;
  },

  yesNoHtml(key, label) {
    const v = (this.current.data || {})[key] || '';
    const chip = (val) => `<button type="button" class="dfe-chip ${v === val ? 'is-on' : ''}" data-onclick="DeviceFormsComponent.setChip(${jsArg(key)}, ${jsArg(val)})">${esc(val)}</button>`;
    const yesHtml = chip('Yes');
    const noHtml = chip('No');
    return `<div class="dfe-field">
      <div class="dfe-label">${esc(label)}</div>
      <div class="dfe-chips" role="group" aria-label="${esc(label)}">${yesHtml}${noHtml}<input type="hidden" data-k="${esc(key)}" value="${esc(v)}"></div>
    </div>`;
  },

  sectionHtml(n, title, desc, bodyHtml) {
    return `<section class="dfe-sec">
      <header class="dfe-sec-head"><span class="dfe-num">${esc(n)}</span><div><h3>${esc(title)}</h3><p>${esc(desc)}</p></div></header>
      <div class="dfe-sec-body">${bodyHtml}</div>
    </section>`;
  },

  formKind() {
    return (this.meta.form_types.find((t) => t.key === this.current.form_type) || {}).kind;
  },

  sectionCount() {
    return this.formKind() === 'laptop' ? 4 : 3;
  },

  personCount() {
    const d = this.current.data || {};
    let n = 1;
    for (let i = 0; i < 5; i++) {
      if (this.ROW_FIELDS.some(([k]) => d['row_' + i + '_' + k])) n = i + 1;
    }
    return Math.max(n, this.current._persons || 1);
  },

  personFieldHtml(i, key, label, opts) {
    return this.fieldHtml('row_' + i + '_' + key, label, opts);
  },

  /* the fixed validity of a mobile category: EMP 1 Year, Non-Smart 6 Months, TPC 3 Months */
  validityLabel(formType) {
    return (this.meta.form_types.find((t) => t.key === formType) || {}).validity_label || '';
  },

  fixedValidityHtml() {
    const label = this.validityLabel(this.current.form_type);
    return `<div class="dfe-field">
      <span class="dfe-label">Validity</span>
      <div class="form-input dfe-input dfe-fixed" aria-readonly="true">${esc(label)}</div>
      <div class="dfe-hint">Fixed for this category, counted from the DH approval date</div>
    </div>`;
  },

  personsHtml() {
    const count = this.personCount();
    const cards = [];
    for (let i = 0; i < count; i++) {
      const removeHtml = i === count - 1 && i > 0
        ? `<button type="button" class="dfe-link-btn" data-onclick="DeviceFormsComponent.removePerson(${jsArg(i)})">Remove</button>` : '';
      cards.push(`<div class="dfe-person">
        <div class="dfe-person-head"><span class="dfe-person-no">${esc(i + 1)}</span><strong>Person ${esc(i + 1)}</strong><span class="df-spacer"></span>${removeHtml}</div>
        <div class="dfe-grid dfe-grid-3">
          ${this.personFieldHtml(i, 'name', 'Name', { required: i === 0 })}${this.personFieldHtml(i, 'ps_no', 'PS No')}${this.personFieldHtml(i, 'cadre', 'Cadre')}
          ${this.personFieldHtml(i, 'dh', 'DH')}${this.personFieldHtml(i, 'landline', 'Landline No')}${this.personFieldHtml(i, 'make', 'Make')}
          ${this.personFieldHtml(i, 'model', 'Model')}${this.fixedValidityHtml()}
        </div>
      </div>`);
    }
    const cardsHtml = cards.join('');
    const addHtml = count < 5
      ? `<button type="button" class="btn btn-secondary dfe-add" data-onclick="DeviceFormsComponent.addPerson()">+ Add another person (${esc(count)} of 5)</button>` : '';
    return `<div class="dfe-persons">${cardsHtml}</div>${addHtml}`;
  },

  editFieldsHtml() {
    const kind = this.formKind();
    const d = this.current.data || {};
    if (kind === 'laptop') {
      const validityHtml = `<div class="dfe-grid">
        ${this.fieldHtml('date_of_issue', 'Date of Issue', { type: 'date', required: true })}
        ${this.fieldHtml('valid_upto', 'Valid Upto', { type: 'date', required: true })}
        ${this.fieldHtml('pass_no', 'Laptop / Gate Pass No', { placeholder: 'e.g. LGP-1001', hint: 'Leave blank if Security has not given you one yet.' })}
      </div>`;
      const employeeHtml = `<div class="dfe-grid dfe-grid-3">
        ${this.fieldHtml('name', 'Name', { required: true, placeholder: 'Full name' })}
        ${this.fieldHtml('ps_no', 'PS No', { required: true, placeholder: 'e.g. EMP-1001' })}
        ${this.fieldHtml('dept_code', 'Dept Code', { placeholder: 'e.g. ENG' })}
      </div>`;
      const laptopHtml = `<div class="dfe-grid dfe-grid-3">
        ${this.fieldHtml('asset_no', 'Inventory / Asset No')}
        ${this.fieldHtml('serial_no', 'Laptop Serial No')}
        ${this.fieldHtml('make_model', 'Make / Model', { placeholder: 'e.g. Dell Latitude 5430' })}
      </div>`;
      const accessoriesHtml = `<div class="dfe-grid dfe-grid-3">
        ${this.yesNoHtml('accessory_power', 'Power cable')}
        ${this.yesNoHtml('accessory_mouse', 'Mouse')}
        ${this.fieldHtml('accessory_other', 'Anything else', { placeholder: 'e.g. Laptop bag, dongle' })}
      </div>`;
      return this.sectionHtml(1, 'Pass validity', 'When the pass starts and when it stops being valid.', validityHtml)
        + this.sectionHtml(2, 'Employee', 'Who will carry the laptop.', employeeHtml)
        + this.sectionHtml(3, 'Laptop', 'Identify the device so Security can match it at the gate.', laptopHtml)
        + this.sectionHtml(4, 'Accessories carried', 'Tap Yes or No for each item.', accessoriesHtml);
    }
    if (kind === 'tpc') {
      const companyHtml = `<div class="dfe-grid dfe-grid-3">
        ${this.fieldHtml('company_name', "Company's / Contractor's Name", { required: true })}
        ${this.fieldHtml('representative', 'Name of Representative', { required: true })}
        ${this.fieldHtml('vendor_code', 'Vendor Code')}
      </div>`;
      const deviceHtml = `<div class="dfe-grid dfe-grid-3">
        ${this.fieldHtml('mobile_number', 'Mobile Number', { placeholder: '10-digit number', max: 15 })}
        ${this.fieldHtml('make_model', 'Mobile Instrument Make / Model', { hint: 'The phone must have no camera.' })}
        ${this.fixedValidityHtml()}
      </div>`;
      const certHtml = `<label class="dfe-agree ${d.certification_agreed ? 'is-on' : ''}">
        <input type="checkbox" data-k="certification_agreed" ${d.certification_agreed ? 'checked' : ''}>
        <span><strong>I certify compliance with SSC Talegaon rules.</strong>
        <small>The mobile is brought into the premises for official use only. No picture or video will be taken inside the premises. The permission is valid for 6 months.</small></span>
      </label>`;
      return this.sectionHtml(1, 'Company', 'The contractor and the person bringing the phone.', companyHtml)
        + this.sectionHtml(2, 'Mobile device', 'The instrument that will be brought inside.', deviceHtml)
        + this.sectionHtml(3, 'Certification', 'Required before you can submit.', certHtml);
    }
    const deptHtml = `<div class="dfe-grid">
      ${this.fieldHtml('dept_name', 'Department Name', { placeholder: 'SSC Talegaon' })}
      ${this.fieldHtml('dept_code', 'Department Code')}
    </div>`;
    const personsHtml = this.personsHtml();
    const declHtml = `<ul class="dfe-decl">${this.DECLARATIONS.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <label class="dfe-agree ${d.declarations_agreed ? 'is-on' : ''}">
        <input type="checkbox" data-k="declarations_agreed" ${d.declarations_agreed ? 'checked' : ''}>
        <span><strong>I confirm the above declarations have been explained and agreed.</strong></span>
      </label>`;
    return this.sectionHtml(1, 'Department', 'The department the personnel belong to.', deptHtml)
      + this.sectionHtml(2, 'Personnel', 'Add up to 5 people who need a phone permission.', personsHtml)
      + this.sectionHtml(3, 'Declarations (Circular 04/19)', 'Required before you can submit.', declHtml);
  },

  approverSectionHtml() {
    const f = this.current;
    const list = this.meta.approvers;
    const selected = f.approver ? f.approver.id : '';
    const n = this.sectionCount() + 1;
    if (!list.length) {
      return this.sectionHtml(n, 'Approver (DH)', 'Who will approve this request.',
        '<div class="df-note">No Department Head is set up yet. Ask an administrator to give the Department Head role to the right person (User Management).</div>');
    }
    let pickerHtml;
    if (list.length <= 8) {
      const cardsHtml = list.map((a) => {
        const initials = a.name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
        return `<button type="button" class="dfe-appr ${a.id === selected ? 'is-on' : ''}" data-appr="${esc(a.id)}" data-onclick="DeviceFormsComponent.pickApprover(${jsArg(a.id)})">
          <span class="dfe-avatar">${esc(initials)}</span>
          <span class="dfe-appr-text"><strong>${esc(a.name)}</strong><span class="dfe-role">${esc(a.role || 'Approver')}</span><small>${esc(a.department || a.designation || '')}</small></span>
          <span class="dfe-tick" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 12.5 10 17.5 19 7"/></svg></span>
        </button>`;
      }).join('');
      pickerHtml = `<div class="dfe-appr-grid" role="group" aria-label="Approver">${cardsHtml}</div><input type="hidden" id="dfApprover" value="${esc(selected)}">`;
    } else {
      const optsHtml = list.map((a) => `<option value="${esc(a.id)}" ${a.id === selected ? 'selected' : ''}>${esc(a.name)}${esc(' — ' + (a.role || 'Approver') + (a.department ? ', ' + a.department : ''))}</option>`).join('');
      pickerHtml = `<select class="form-select dfe-input" id="dfApprover"><option value="">— Select a Department Head —</option>${optsHtml}</select>`;
    }
    return this.sectionHtml(n, 'Approver (DH)', 'Choose the Department Head who will approve this request.', pickerHtml);
  },

  editHtml() {
    const f = this.current;
    const info = this.FORM_INFO[f.form_type] || this.FORM_INFO.laptop_gate_pass;
    const type = this.meta.form_types.find((t) => t.key === f.form_type) || {};
    const kind = type.kind;
    const discardHtml = f.id
      ? `<button type="button" class="btn btn-danger" data-onclick="DeviceFormsComponent.confirmDelete(${jsArg(f.id)})">Delete</button>`
      : `<button type="button" class="btn btn-secondary" data-onclick="DeviceFormsComponent.go('mine')">Cancel</button>`;
    const returnedHtml = f.status === 'returned' ? `<div class="df-returned"><strong>↩ Returned by ${esc(f.approver ? f.approver.name : 'your DH')} — please correct and resubmit</strong>
      ${f.last_comment ? `<div>Remark: ${esc(f.last_comment)}</div>` : ''}<div class="df-muted">The same form number is kept.</div></div>` : '';
    const tip = kind === 'laptop' ? 'Gate passes are authorized only by Tier 3 and above. A copy is retained by Security at the Main Gate.'
      : (kind === 'tpc' ? 'Approval must come from Tier 3 and above. The permission is valid for 6 months.'
        : 'Smartphones are permitted for 05 specific cases. The camera must not be used inside the premises. Valid for ' + this.validityLabel(f.form_type).toLowerCase() + '.');
    const stepsHtml = ['Your Department Head reviews the form', 'You are notified when it is approved, returned or rejected', 'Print the official form for Security']
      .map((t, i) => `<li><span>${esc(i + 1)}</span>${esc(t)}</li>`).join('');
    const fieldsHtml = this.editFieldsHtml();
    const approverHtml = this.approverSectionHtml();
    const progressHtml = this.progressHtml();
    const stepperHtml = this.stepperHtml(this.stepStates(f.status));
    const submitLabel = f.status === 'draft' ? 'Submit for Approval' : 'Resubmit for Approval';
    return `
      <button type="button" class="df-back" data-onclick="DeviceFormsComponent.go('mine')">← Back to My Forms</button>
      <div class="dfe" style="--df-c:${esc(info.color)}; --df-t:${esc(info.tint)}">
        <div class="dfe-main" data-oninput="DeviceFormsComponent.refreshProgress()" data-onchange="DeviceFormsComponent.refreshProgress()">
          <header class="dfe-hero">
            ${this.typeIconHtml(f.form_type, 30)}
            <div class="dfe-hero-text">
              <h2>${esc(f.form_title)}</h2>
              <p>${esc(type.doc_no || '')}</p>
            </div>
            <div class="dfe-hero-meta"><span class="dfe-ref">${esc(f.reference_no)}</span>${this.statusPillHtml(f)}</div>
            ${stepperHtml}
          </header>
          ${returnedHtml}
          <div id="dfFields" class="dfe-form">${fieldsHtml}</div>
          <div id="dfApproverSec" class="dfe-form">${approverHtml}</div>
          <div class="dfe-bar">
            ${discardHtml}
            <span class="df-spacer"></span>
            <button type="button" class="btn btn-secondary" data-onclick="DeviceFormsComponent.save(false)">${f.status === 'draft' ? 'Save Draft' : 'Save Changes'}</button>
            <button type="button" class="btn btn-primary btn-dl" data-onclick="DeviceFormsComponent.confirmSubmit()"><span class="dl-label">${esc(submitLabel)} →</span><svg class="dl-tick" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 12.5 10 17.5 19 7"/></svg></button>
          </div>
        </div>
        <aside class="dfe-side">
          <div class="dfe-card">
            <div class="dfe-card-title">Ready to submit?</div>
            <div id="dfProgress">${progressHtml}</div>
          </div>
          <div class="dfe-card dfe-tip"><div class="dfe-card-title">Good to know</div><p>${esc(tip)}</p></div>
          <div class="dfe-card"><div class="dfe-card-title">What happens next</div><ol class="dfe-steps">${stepsHtml}</ol></div>
        </aside>
      </div>`;
  },

  /* ------------------------------------------------------------------ motion helpers */
  motionOk() {
    return !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  },

  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  },

  /** Runs after every full render: tab slider, count-ups, new-row flash, section ticks. */
  afterRender() {
    this.positionTabIndicator();
    if (!this.motionOk()) { this._flashId = null; if (this.mode === 'edit') this.baselineProgress(); return; }
    document.querySelectorAll('#deviceFormsView [data-count]').forEach((el) => this.countUp(el, 0, Number(el.dataset.count), 700, (n) => String(n)));
    document.querySelectorAll('#deviceFormsView .df-vpill[data-days]').forEach((el) => {
      const days = Number(el.dataset.days);
      if (!(days > 1) || el.dataset.state === 'expired') return;
      this.countUp(el, days + 30, days, 900, (n) => `${n} days left`);
    });
    if (this._flashId) {
      const row = document.querySelector(`#deviceFormsView tr[data-id="${this._flashId}"]`);
      if (row) row.classList.add('df-row-new');
      this._flashId = null;
    }
    if (this.mode === 'edit') this.baselineProgress();
  },

  countUp(el, from, to, duration, format) {
    const start = performance.now();
    const frame = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = format(Math.round(from + (to - from) * eased));
      if (t < 1) requestAnimationFrame(frame);
    };
    el.textContent = format(from);
    requestAnimationFrame(frame);
  },

  /** The tab pill glides from the previous tab to the new one. */
  positionTabIndicator() {
    const bar = document.querySelector('#deviceFormsView .df-tabs');
    if (!bar) { this._indRect = null; return; }
    const active = bar.querySelector('.um-tab.active');
    const ind = bar.querySelector('.df-tab-ind');
    if (!active || !ind) return;
    bar.classList.add('has-ind');
    const to = { left: active.offsetLeft, top: active.offsetTop, width: active.offsetWidth, height: active.offsetHeight };
    const from = this._indRect;
    const set = (r) => { ind.style.left = r.left + 'px'; ind.style.top = r.top + 'px'; ind.style.width = r.width + 'px'; ind.style.height = r.height + 'px'; };
    if (from && this.motionOk()) {
      ind.style.transition = 'none';
      set(from);
      void ind.offsetWidth;                       // commit the starting position
      ind.style.transition = '';
    }
    set(to);
    this._indRect = to;
  },

  /* ------------------------------------------------------------------ checklist, sections, validation */
  baselineProgress() {
    const items = this.progressItems();
    this._prevDone = new Set(items.filter((i) => i.done).map((i) => i.label));
    this._prevPct = Math.round((items.filter((i) => i.done).length / items.length) * 100);
    this.refreshSections(true);
  },

  sectionDone(sec) {
    const approver = sec.querySelector('#dfApprover');
    if (approver) return !!approver.value;
    const required = Array.from(sec.querySelectorAll('.dfe-field')).filter((f) => f.querySelector('.dfe-req'));
    if (required.length) return required.every((f) => { const i = f.querySelector('[data-k]'); return i && String(i.value).trim() !== ''; });
    const agree = sec.querySelector('.dfe-agree input');
    if (agree) return agree.checked;
    return Array.from(sec.querySelectorAll('[data-k]')).some((i) => String(i.value).trim() !== '');
  },

  refreshSections(silent) {
    document.querySelectorAll('#deviceFormsView .dfe-sec').forEach((sec) => {
      const done = this.sectionDone(sec);
      const was = sec.classList.contains('is-done');
      sec.classList.toggle('is-done', done);
      if (done && !was && !silent && this.motionOk()) {
        sec.classList.add('just-done');
        setTimeout(() => sec.classList.remove('just-done'), 900);
      }
    });
  },

  burst(host) {
    if (!host || !this.motionOk()) return;
    const colours = ['#F2B632', '#1F9D63', '#174C86', '#D64545', '#7C3AED'];
    for (let i = 0; i < 16; i++) {
      const p = document.createElement('i');
      p.className = 'dfe-confetti';
      const angle = (Math.PI * 2 * i) / 16;
      const dist = 46 + Math.random() * 36;
      p.style.setProperty('--dx', Math.round(Math.cos(angle) * dist) + 'px');
      p.style.setProperty('--dy', Math.round(Math.sin(angle) * dist - 10) + 'px');
      p.style.setProperty('--c', colours[i % colours.length]);
      host.appendChild(p);
      setTimeout(() => p.remove(), 1000);
    }
  },

  fieldMessage(input) {
    const wrap = input.closest('.dfe-field');
    if (!wrap) return '';
    const value = String(input.value || '').trim();
    const required = !!wrap.querySelector('.dfe-req');
    if (required && !value) return 'This field is required.';
    const key = input.dataset.k;
    if (key === 'mobile_number' && value && !/^[0-9+\-\s]{7,15}$/.test(value)) return 'Enter 7 to 15 digits.';
    if (key === 'valid_upto' && value) {
      const issue = document.getElementById('df_date_of_issue');
      if (issue && issue.value && value < issue.value) return 'Must be on or after the Date of Issue.';
    }
    return '';
  },

  setFieldState(input, message) {
    const wrap = input.closest('.dfe-field');
    if (!wrap) return;
    let err = wrap.querySelector('.dfe-error');
    wrap.classList.remove('is-invalid', 'is-valid');
    if (message) {
      if (!err) { err = document.createElement('div'); err.className = 'dfe-error'; err.setAttribute('role', 'alert'); wrap.appendChild(err); }
      err.textContent = message;
      void wrap.offsetWidth;                       // restart the shake
      wrap.classList.add('is-invalid');
    } else {
      if (err) err.remove();
      if (String(input.value || '').trim() !== '') wrap.classList.add('is-valid');
    }
  },

  onFocusOut(e) {
    let input = e.target;
    if (!(input instanceof Element) || !input.closest('#dfFields')) return;
    if (input.classList.contains('dp-companion') && input._dpReal) input = input._dpReal;
    if (!input.dataset || !input.dataset.k || input.type === 'checkbox' || input.type === 'hidden') return;
    this.setFieldState(input, this.fieldMessage(input));
  },

  onFieldInput(e) {
    const input = e.target;
    if (!(input instanceof Element) || !input.closest('#dfFields') || !input.dataset || !input.dataset.k) return;
    const wrap = input.closest('.dfe-field');
    if (wrap && wrap.classList.contains('is-invalid') && !this.fieldMessage(input)) this.setFieldState(input, '');
  },

  /** Flags every problem at once (the server still has the last word). Returns the first bad element. */
  validateAll() {
    let first = null;
    document.querySelectorAll('#dfFields .dfe-field [data-k]').forEach((input) => {
      if (input.type === 'checkbox' || input.type === 'hidden') return;
      const msg = this.fieldMessage(input);
      if (msg) {
        this.setFieldState(input, msg);
        if (!first) first = input.classList.contains('dp-companion') ? input : (input._dpDisp || input);
      }
    });
    const agree = document.querySelector('#dfFields .dfe-agree input');
    if (agree && !agree.checked) {
      const box = agree.closest('.dfe-agree');
      box.classList.remove('is-invalid'); void box.offsetWidth; box.classList.add('is-invalid');
      setTimeout(() => box.classList.remove('is-invalid'), 700);
      if (!first) first = agree;
    }
    return first;
  },

  /* ------------------------------------------------------------------ stepper */
  stepperHtml(states) {
    const labels = ['Fill details', 'DH approval', 'Official form'];
    const itemsHtml = labels.map((label, i) => `<li class="${esc(states[i] || '')}"><span class="dfe-dot" aria-hidden="true"></span><b>${esc(label)}</b></li>`).join('');
    return `<ol class="dfe-stepper">${itemsHtml}</ol>`;
  },

  stepStates(status) {
    if (status === 'pending_authority') return ['is-done', 'is-current', ''];
    if (status === 'approved') return ['is-done', 'is-done', 'is-done'];
    if (status === 'rejected') return ['is-done', 'is-rejected', ''];
    return ['is-current', '', ''];
  },

  advanceStepper() {
    const items = document.querySelectorAll('#deviceFormsView .dfe-stepper li');
    if (items.length < 3) return;
    items[0].className = 'is-done';
    items[1].className = 'is-current';
  },

  /* ------------------------------------------------------------------ decision seals */
  async sealFx(action) {
    if (!this.motionOk()) return;
    const cfg = {
      approve: { cls: 'is-approve', text: 'APPROVED', sub: 'Department Head' },
      return: { cls: 'is-return', text: 'RETURNED', sub: 'For correction' },
      reject: { cls: 'is-reject', text: 'REJECTED', sub: 'Department Head' }
    }[action];
    if (!cfg) return;
    const wrap = document.createElement('div');
    wrap.className = 'df-seal ' + cfg.cls;
    const mark = document.createElement('div');
    mark.className = 'df-seal-mark';
    const big = document.createElement('span');
    big.textContent = cfg.text;
    const small = document.createElement('small');
    small.textContent = cfg.sub;
    mark.appendChild(big);
    mark.appendChild(small);
    wrap.appendChild(mark);
    document.body.appendChild(wrap);
    await this.sleep(1250);
    wrap.classList.add('is-leaving');
    await this.sleep(240);
    wrap.remove();
  },

  /* ---- live checklist beside the form ---- */
  progressItems() {
    const kind = this.formKind();
    const { data, approver_id } = this.collect();
    let items;
    if (kind === 'laptop') {
      items = [['Date of Issue', data.date_of_issue], ['Valid Upto', data.valid_upto], ['Name', data.name], ['PS No', data.ps_no]];
    } else if (kind === 'tpc') {
      items = [["Company's name", data.company_name], ['Representative', data.representative], ['Certification', data.certification_agreed]];
    } else {
      items = [['At least one person', [0, 1, 2, 3, 4].some((i) => data['row_' + i + '_name'])], ['Declarations', data.declarations_agreed]];
    }
    items.push(['Approver (DH)', approver_id]);
    return items.map(([label, value]) => ({ label, done: !!value }));
  },

  progressHtml(items, fresh) {
    const list = items || this.progressItems();
    const isNew = fresh || [];
    const done = list.filter((i) => i.done).length;
    const pct = Math.round((done / list.length) * 100);
    const rowsHtml = list.map((i) => `<li class="${i.done ? 'is-done' : ''}${isNew.includes(i.label) ? ' is-new' : ''}"><span class="dfe-check" aria-hidden="true"></span>${esc(i.label)}</li>`).join('');
    return `<div class="dfe-meter ${pct === 100 ? 'is-full' : ''}" id="dfMeter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${esc(pct)}"><span style="width:${esc(pct)}%"></span></div>
      <div class="dfe-meter-text" id="dfMeterText">${esc(done)} of ${esc(list.length)} required items done</div>
      <ul class="dfe-list" id="dfList">${rowsHtml}</ul>`;
  },

  refreshProgress() {
    const items = this.progressItems();
    const doneLabels = items.filter((i) => i.done).map((i) => i.label);
    const pct = Math.round((doneLabels.length / items.length) * 100);
    const prev = this._prevDone;
    const fresh = prev ? doneLabels.filter((l) => !prev.has(l)) : [];
    const meter = document.getElementById('dfMeter');
    const list = document.getElementById('dfList');
    if (meter && list) {
      meter.firstElementChild.style.width = pct + '%';       // same element, so the bar slides
      meter.setAttribute('aria-valuenow', String(pct));
      meter.classList.toggle('is-full', pct === 100);
      document.getElementById('dfMeterText').textContent = `${doneLabels.length} of ${items.length} required items done`;
      list.innerHTML = this.progressItemsHtml(items, fresh);
      if (pct === 100 && (this._prevPct || 0) < 100) this.burst(meter.closest('.dfe-card'));
    }
    this._prevDone = new Set(doneLabels);
    this._prevPct = pct;
    document.querySelectorAll('.dfe-agree').forEach((el) => {
      const input = el.querySelector('input');
      if (input) el.classList.toggle('is-on', input.checked);
    });
    this.refreshSections(false);
  },

  progressItemsHtml(items, fresh) {
    return items.map((i) => `<li class="${i.done ? 'is-done' : ''}${fresh.includes(i.label) ? ' is-new' : ''}"><span class="dfe-check" aria-hidden="true"></span>${esc(i.label)}</li>`).join('');
  },

  setChip(key, value) {
    const input = document.querySelector(`#dfFields [data-k="${key}"]`);
    if (!input) return;
    input.value = input.value === value ? '' : value;
    input.parentElement.querySelectorAll('.dfe-chip').forEach((b) => b.classList.toggle('is-on', b.textContent === input.value));
    this.refreshProgress();
  },

  setValue(key, value) {
    const input = document.querySelector(`#dfFields [data-k="${key}"]`);
    if (input) { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }
  },

  pickApprover(id) {
    const hidden = document.getElementById('dfApprover');
    if (!hidden) return;
    hidden.value = hidden.value === String(id) ? '' : String(id);
    document.querySelectorAll('.dfe-appr').forEach((b) => b.classList.toggle('is-on', b.dataset.appr === hidden.value));
    this.refreshProgress();
  },

  rerenderFields() {
    this.current.data = this.collect().data;
    const box = document.getElementById('dfFields');
    if (box) box.innerHTML = this.editFieldsHtml();
    this.refreshProgress();
  },

  addPerson() {
    this.current.data = this.collect().data;
    this.current._persons = Math.min(5, this.personCount() + 1);
    this.rerenderFields();
    const cards = document.querySelectorAll('#dfFields .dfe-person');
    if (cards.length && this.motionOk()) cards[cards.length - 1].classList.add('is-new');
  },

  async removePerson(i) {
    const cards = document.querySelectorAll('#dfFields .dfe-person');
    if (cards.length && this.motionOk()) {
      const card = cards[cards.length - 1];
      card.style.setProperty('--h', card.offsetHeight + 'px');
      card.classList.add('is-leaving');
      await this.sleep(260);
    }
    const data = this.collect().data;
    this.ROW_FIELDS.forEach(([k]) => { data['row_' + i + '_' + k] = ''; });
    this.current.data = data;
    this.current._persons = i;
    this.rerenderFields();
  },

  collect() {
    if (!document.getElementById('dfFields')) {            // before the form is drawn: use what we were given
      const d = this.current && this.current.data ? this.current.data : {};
      return { data: d, approver_id: this.current && this.current.approver ? this.current.approver.id : null };
    }
    const data = {};
    document.querySelectorAll('#dfFields [data-k]').forEach((el) => {
      data[el.dataset.k] = el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value;
    });
    const sel = document.getElementById('dfApprover');
    return { data, approver_id: sel && sel.value ? Number(sel.value) : null };
  },

  async save(submit) {
    if (this.busy || !this.current) return;
    this.busy = true;
    try {
      const { data, approver_id } = this.collect();
      const btn = submit ? document.querySelector('.dfe-bar .btn-dl') : null;
      const fx = !!btn && this.motionOk();
      const startedAt = performance.now();
      if (fx) btn.classList.add('is-dl-busy');
      const res = this.current.id
        ? await this.call('POST', `/${this.current.id}/save`, { data, approver_id, submit: !!submit })
        : await this.call('POST', '', { form_type: this.current.form_type, data, approver_id, submit: !!submit });
      if (res.id) this.current.id = res.id;
      State.showToast(res.message || 'Saved.', 'success');
      ModalsComponent.closeModal();
      if (submit) {
        if (fx) {
          await this.sleep(Math.max(0, 700 - (performance.now() - startedAt)));
          btn.classList.remove('is-dl-busy');
          btn.classList.add('is-dl-done');
          this.advanceStepper();
          await this.sleep(700);
          document.querySelector('#deviceFormsView .dfe')?.classList.add('is-sending');
          await this.sleep(400);
        }
        window.FX?.celebrate?.('Form submitted', res.reference_no, `Sent to ${res.approver} for approval`);
        this._flashId = res.id || this.current.id;
        this.busy = false;
        await this.go('mine');
        this.refreshBadge();
        return;
      }
      this.current = (await this.call('GET', '/' + this.current.id)).form;
      this.mode = 'edit';
      this.render();
    } catch (e) {
      ModalsComponent.closeModal();
      document.querySelector('.dfe-bar .btn-dl')?.classList.remove('is-dl-busy', 'is-dl-done');
      State.showToast(e.message || 'Could not save the form.', 'error');
    }
    this.busy = false;
  },

  confirmSubmit() {
    const { approver_id } = this.collect();
    const bad = this.validateAll();
    if (bad) {
      State.showToast('Please complete the highlighted fields.', 'error');
      bad.scrollIntoView({ block: 'center', behavior: this.motionOk() ? 'smooth' : 'auto' });
      if (bad.focus) bad.focus({ preventScroll: true });
      return;
    }
    if (!approver_id) {
      const grid = document.querySelector('.dfe-appr-grid');
      if (grid && this.motionOk()) { grid.classList.remove('is-invalid'); void grid.offsetWidth; grid.classList.add('is-invalid'); setTimeout(() => grid.classList.remove('is-invalid'), 700); grid.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      State.showToast('Please select your approver (DH) before submitting.', 'error');
      document.getElementById('dfApprover')?.focus();
      return;
    }
    ModalsComponent.openGenericModal({
      title: 'Submit for approval?',
      content: '<p>Once submitted the form is locked and sent to your selected Department Head. You can edit it again only if it is returned to you.</p>',
      confirmLabel: 'Submit',
      onConfirm: () => this.save(true)
    });
  },

  confirmDelete(id) {
    ModalsComponent.openGenericModal({
      title: 'Delete this form?',
      content: '<p>This draft will be removed permanently.</p>',
      confirmLabel: 'Delete',
      confirmClass: 'btn-danger',
      onConfirm: async () => {
        try {
          await this.call('DELETE', '/' + id);
          ModalsComponent.closeModal();
          State.showToast('Form deleted.', 'info');
          await this.go('mine');
        } catch (e) {
          ModalsComponent.closeModal();
          State.showToast(e.message || 'Could not delete.', 'error');
        }
      }
    });
  },

  refreshBadge() {
    window.NavbarComponent?.updateNotificationBadge?.();
  },

  /* ------------------------------------------------------------------ detail */
  async view(id, back) {
    try {
      this.current = (await this.call('GET', '/' + id)).form;
      this.mode = 'detail';
      this.backTo = back || null;
      this.render();
      window.scrollTo?.(0, 0);
    } catch (e) {
      State.showToast(e.message || 'Could not open the form.', 'error');
    }
  },

  back() {
    if (this.backTo === 'employee' && this.security.employee) { this.mode = 'employee'; this.render(); return; }
    this.go(this.tab);
  },

  kvHtml(label, value) {
    return `<div class="detail-item"><span class="detail-label">${esc(label)}</span><span class="detail-value">${value ? esc(value) : '<span class="df-muted">—</span>'}</span></div>`;
  },

  dataHtml(f) {
    const d = f.data || {};
    const kind = (this.meta.form_types.find((t) => t.key === f.form_type) || {}).kind;
    if (kind === 'laptop') {
      return `<div class="detail-grid df-detail-grid">
        ${this.kvHtml('Date of Issue', this.fmtDate(d.date_of_issue))}${this.kvHtml('Valid Upto', this.fmtDate(d.valid_upto))}
        ${this.kvHtml('Laptop / Gate Pass No', d.pass_no)}${this.kvHtml('Name', d.name)}
        ${this.kvHtml('PS No', d.ps_no)}${this.kvHtml('Dept Code', d.dept_code)}
        ${this.kvHtml('Inventory / Asset No', d.asset_no)}${this.kvHtml('Laptop Serial No', d.serial_no)}
        ${this.kvHtml('Make / Model', d.make_model)}${this.kvHtml('Power Cable', d.accessory_power)}
        ${this.kvHtml('Mouse', d.accessory_mouse)}${this.kvHtml('Other accessories', d.accessory_other)}</div>`;
    }
    if (kind === 'tpc') {
      return `<div class="detail-grid df-detail-grid">
        ${this.kvHtml("Company's / Contractor's Name", d.company_name)}${this.kvHtml('Name of Representative', d.representative)}
        ${this.kvHtml('Vendor Code', d.vendor_code)}${this.kvHtml('Mobile Number', d.mobile_number)}
        ${this.kvHtml('Mobile Make / Model', d.make_model)}${this.kvHtml('Certification', d.certification_agreed ? 'Agreed' : 'Not agreed')}</div>`;
    }
    const rows = [0, 1, 2, 3, 4].filter((i) => this.ROW_FIELDS.some(([k]) => d['row_' + i + '_' + k]));
    return `<div class="detail-grid df-detail-grid">${this.kvHtml('Department Name', d.dept_name)}${this.kvHtml('Department Code', d.dept_code)}</div>
      <div class="df-rows-scroll"><table class="df-rows-table df-readonly">
        <thead><tr><th>Ser</th>${this.ROW_FIELDS.map(([, label]) => `<th>${esc(label)}</th>`).join('')}</tr></thead>
        <tbody>${rows.length ? rows.map((i) => `<tr><td class="df-ser">${esc(i + 1)}</td>${this.ROW_FIELDS.map(([k]) => `<td>${esc(d['row_' + i + '_' + k] || '')}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="10" class="df-muted">No personnel entered.</td></tr>`}</tbody></table></div>
      <div class="detail-grid df-detail-grid">${this.kvHtml('Declarations', d.declarations_agreed ? 'Confirmed' : 'Not confirmed')}</div>`;
  },

  detailHtml() {
    const f = this.current;
    const actions = [];
    if (f.can_edit) actions.push(`<button type="button" class="btn btn-primary" data-onclick="DeviceFormsComponent.edit(${jsArg(f.id)})">${f.status === 'draft' ? 'Continue editing' : 'Edit and Resubmit'}</button>`);
    if (f.serial_no) actions.push(`<button type="button" class="btn btn-secondary" data-onclick="DeviceFormsComponent.printForm(${jsArg(f.id)})">Print / Save as PDF</button>`);
    const stepperHtml = this.stepperHtml(this.stepStates(f.status));
    const actionButtonsHtml = actions.join('');
    const actionsHtml = actions.length ? `<div class="df-foot"><span class="df-spacer"></span>${actionButtonsHtml}</div>` : '';
    const actHtml = f.can_act ? `
      <div class="df-card df-act">
        <div class="df-sec-title">Your decision</div>
        <div class="form-group"><label class="form-label" for="dfRemarks">Remarks <span class="df-muted">(required to return or reject)</span></label>
          <textarea class="form-textarea" id="dfRemarks" maxlength="500" placeholder="Add a remark for the initiator"></textarea></div>
        <div class="df-foot">
          <button type="button" class="btn btn-danger" data-onclick="DeviceFormsComponent.decide('reject')">Reject</button>
          <button type="button" class="btn btn-secondary" data-onclick="DeviceFormsComponent.decide('return')">Return for correction</button>
          <span class="df-spacer"></span>
          <button type="button" class="btn btn-success" data-onclick="DeviceFormsComponent.decide('approve')">Approve</button>
        </div>
      </div>` : '';
    const stuckNoteHtml = f.stuck ? `<div class="df-returned df-stuck-note"><strong>Waiting on ${esc(f.approver ? f.approver.name : 'an approver')}, who can no longer approve this form.</strong>
      ${f.can_reassign ? 'Choose another Department Head below.' : 'Ask the person who submitted it, or an administrator, to choose another Department Head.'}</div>` : '';
    const reassignHtml = f.can_reassign ? this.reassignCardHtml(f) : '';
    const auditItemsHtml = (f.audit || []).map((a) => `
      <li><span class="df-audit-what">${esc(a.action)}</span> <span class="df-muted">by ${esc(a.user_name || 'System')} · ${esc(this.fmtStamp(a.created_at))}</span>
        ${a.details ? `<div class="df-audit-note">${esc(a.details)}</div>` : ''}</li>`).join('');
    const auditHtml = auditItemsHtml || '<li class="df-muted">No activity yet.</li>';
    return `
      <button type="button" class="df-back" data-onclick="DeviceFormsComponent.back()">← Back</button>
      <div class="df-card">
        <div class="df-card-head">
          <div class="df-cell-type">${this.typeIconHtml(f.form_type, 22)}<div><div class="df-card-title">${esc(f.form_title)}</div>
            <div class="df-muted">Form No. <strong>${esc(f.reference_no)}</strong></div></div></div>
          ${this.statusPillHtml(f)}
        </div>
        ${stepperHtml}
        <div class="detail-grid df-detail-grid">
          ${this.kvHtml('Requested by', f.owner ? f.owner.name + (f.owner.employee_id ? ' (' + f.owner.employee_id + ')' : '') : '')}
          ${this.kvHtml('Department', f.owner ? f.owner.department : '')}
          ${this.kvHtml('Approver (DH)', f.approver ? f.approver.name : '')}
          ${this.kvHtml('Submitted', this.fmtStamp(f.submitted_at))}
          ${this.kvHtml('Decision', this.fmtStamp(f.decision_at))}
          <div class="detail-item"><span class="detail-label">Validity</span><span class="detail-value">${this.validityPillHtml(f.validity)}</span></div>
        </div>
        ${stuckNoteHtml}
        ${f.last_comment && f.status !== 'draft' ? `<div class="df-returned df-remark"><strong>DH remark:</strong> ${esc(f.last_comment)}</div>` : ''}
        <div class="df-sec-title">Form details</div>
        ${this.dataHtml(f)}
        ${actionsHtml}
      </div>
      ${actHtml}
      ${reassignHtml}
      <div class="df-card"><div class="df-sec-title">History</div><ul class="df-audit">${auditHtml}</ul></div>`;
  },

  reassignCardHtml(f) {
    const opts = f.reassign_options || [];
    if (!opts.length) {
      return `<div class="df-card df-reassign"><div class="df-sec-title">Change the approver</div>
        <p class="df-muted">There is no other Department Head to hand this form to. Give the Department Head role to someone in User Management first.</p></div>`;
    }
    const optsHtml = opts.map((a) => {
      const label = [a.name, a.department, a.employee_id ? '(' + a.employee_id + ')' : ''].filter(Boolean).join(', ');
      return `<option value="${esc(a.id)}" data-name="${esc(a.name)}">${esc(label)}</option>`;
    }).join('');
    return `<div class="df-card df-reassign">
      <div class="df-sec-title">Change the approver</div>
      <div class="form-group"><label class="form-label" for="dfReassignTo">Send this form to</label>
        <select class="form-select dfe-input" id="dfReassignTo"><option value="">— Select a Department Head —</option>${optsHtml}</select></div>
      <div class="form-group"><label class="form-label" for="dfReassignWhy">Reason <span class="df-muted">(optional)</span></label>
        <input class="form-input dfe-input" id="dfReassignWhy" maxlength="200" placeholder="For example: the previous DH has moved departments"></div>
      <div class="df-foot"><span class="df-spacer"></span>
        <button type="button" class="btn btn-primary" data-onclick="DeviceFormsComponent.reassign()">Send to this Department Head</button></div>
    </div>`;
  },

  reassign() {
    const to = document.getElementById('dfReassignTo');
    const why = (document.getElementById('dfReassignWhy') || {}).value || '';
    if (!to || !to.value) {
      State.showToast('Choose a Department Head first.', 'error');
      to?.focus();
      return;
    }
    const name = to.options[to.selectedIndex].dataset.name || 'The chosen Department Head';
    ModalsComponent.openGenericModal({
      title: 'Change the approver?',
      content: `<p>${esc(name)} will be asked to approve this form, and the previous approver will no longer see it.</p>`,
      confirmLabel: 'Send',
      confirmClass: 'btn-primary',
      onConfirm: async () => {
        try {
          const r = await this.call('POST', `/${this.current.id}/reassign`, { approver_id: Number(to.value), reason: why });
          ModalsComponent.closeModal();
          State.showToast(r.message || 'Approver changed.', 'success');
          try { this.meta = await this.call('GET', '/meta'); } catch (e) { /* keep the old counts */ }
          await this.view(this.current.id);
        } catch (e) {
          ModalsComponent.closeModal();
          State.showToast(e.message || 'Could not change the approver.', 'error');
        }
      }
    });
  },

  decide(action) {
    const remarks = (document.getElementById('dfRemarks') || {}).value || '';
    if (action !== 'approve' && !remarks.trim()) {
      State.showToast('Please add a remark so the initiator knows why.', 'error');
      document.getElementById('dfRemarks')?.focus();
      return;
    }
    const verb = { approve: 'Approve', return: 'Return', reject: 'Reject' }[action];
    ModalsComponent.openGenericModal({
      title: `${verb} this form?`,
      content: `<p>${esc(action === 'approve' ? 'The initiator will be notified and the official form becomes available to print.' : 'The initiator will be notified with your remark.')}</p>`,
      confirmLabel: verb,
      confirmClass: action === 'approve' ? 'btn-success' : (action === 'reject' ? 'btn-danger' : 'btn-primary'),
      onConfirm: async () => {
        try {
          await this.call('POST', `/${this.current.id}/action`, { action, comments: remarks });
          ModalsComponent.closeModal();
          State.showToast(action === 'approve' ? 'Form approved.' : (action === 'return' ? 'Returned to the initiator.' : 'Form rejected.'), action === 'reject' ? 'error' : 'success');
          await this.sealFx(action);
          try { this.meta = await this.call('GET', '/meta'); } catch (e) { /* keep the old counts */ }
          await this.go('approvals');
        } catch (e) {
          ModalsComponent.closeModal();
          State.showToast(e.message || 'Could not record the decision.', 'error');
        }
      }
    });
  },

  /* ------------------------------------------------------------------ official form (print) */
  async printForm(id) {
    try {
      const f = (await this.call('GET', '/' + id)).form;
      this.showDocument(f);
    } catch (e) {
      State.showToast(e.message || 'Could not open the form.', 'error');
    }
  },

  paperHtml(value) {
    return value ? `<span class="dfd-fill">${esc(value)}</span>` : '<span class="dfd-blank">&nbsp;</span>';
  },

  documentBodyHtml(f) {
    const d = f.data || {};
    const ok = f.status === 'approved';
    const approver = f.approver ? f.approver.name : '';
    const sigHtml = ok ? esc(approver) : '';
    const decided = this.fmtDate(f.decision_at);
    const kind = (this.meta.form_types.find((t) => t.key === f.form_type) || {}).kind;
    if (kind === 'laptop') {
      return `
        <div class="dfd-circ">Refer Circular 12 Dated 02 Apr 16</div>
        <div class="dfd-title">Laptop Gate Pass &ndash; SSC Employees</div>
        <table class="dfd-grid">
          <tr><td colspan="3">Date of Issue : ${this.paperHtml(this.fmtDate(d.date_of_issue))} &nbsp;&nbsp;&nbsp; Valid Upto - ${this.paperHtml(this.fmtDate(d.valid_upto))}</td></tr>
          <tr><td style="width:34%"></td><td colspan="2">Laptop/ Gate Pass No : ${this.paperHtml(d.pass_no)}</td></tr>
          <tr><td>Name<br><br>${this.paperHtml(d.name)}</td><td>PS No : ${this.paperHtml(d.ps_no)}</td><td>Dept Code : ${this.paperHtml(d.dept_code)}</td></tr>
          <tr><td>Inventory/ Asset No<br><br>${this.paperHtml(d.asset_no)}</td><td>Laptop Serial No<br><br>${this.paperHtml(d.serial_no)}</td><td>Make/ Model<br><br>${this.paperHtml(d.make_model)}</td></tr>
          <tr><td>Accessories</td><td colspan="2">1.&nbsp; Power Cable ${this.paperHtml(d.accessory_power)}<br><br>2.&nbsp; Mouse ${this.paperHtml(d.accessory_mouse)}<br><br>3.&nbsp; Other ${this.paperHtml(d.accessory_other)}</td></tr>
          <tr><td>Authorized by</td><td colspan="2">Signature : <span class="dfd-sig">${sigHtml}</span><br><br>Name &nbsp;&nbsp;: <b>${esc(approver)}</b><br><br>Date &nbsp;&nbsp;&nbsp;: <b>${esc(decided)}</b></td></tr>
        </table>
        <div class="dfd-notes"><h4>Notes :</h4><ol type="a">
          <li>All gate passes will be authorized only by the Tier 3 and above.</li>
          <li>A copy to be filled and handed over to Security. Security will issue laminated laptop gate pass to the Individual and retain original copy at Main Gate for records.</li></ol></div>`;
    }
    if (kind === 'tpc') {
      return `
        <div class="dfd-title">PERMISSION FOR NON-SMART MOBILE PHONE (WITHOUT CAMERA)<br>INSIDE SSC TALEGAON PREMISES</div>
        <div class="dfd-sub">( Refer to circular 04/19 dated 20 Feb 2019)</div>
        <div class="dfd-line"><span class="dfd-num">1.</span><span class="dfd-lbl">Company&rsquo;s / Contractor&rsquo;s name :</span> ${this.paperHtml(d.company_name)}</div>
        <div class="dfd-line"><span class="dfd-num">2.</span><span class="dfd-lbl">Name of the Representative :</span> ${this.paperHtml(d.representative)}</div>
        <div class="dfd-line"><span class="dfd-num">3.</span><span class="dfd-lbl">Vendor Code</span> ${this.paperHtml(d.vendor_code)}</div>
        <div class="dfd-line"><span class="dfd-num">4.</span><span class="dfd-lbl">Mobile Number</span> ${this.paperHtml(d.mobile_number)}</div>
        <div class="dfd-line"><span class="dfd-num">5.</span><span class="dfd-lbl">Mobile Instrument Make/model :</span> ${this.paperHtml(d.make_model)}</div>
        <div class="dfd-line"><span class="dfd-num">6.</span><span class="dfd-lbl">Validity :</span> ${this.paperHtml(d.validity || this.validityLabel(f.form_type))}</div>
        <div class="dfd-cert">I certify that above said mobile is brought into company premises for official use and I will follow all rules/regulations and instructions being issued by SSC Talegaon. I will not take any picture or video in the premises.</div>
        <div class="dfd-sign"><div>Date : <b>${esc(this.fmtDate(f.submitted_at))}</b></div><div>Signature <span class="dfd-sig">${esc(f.owner ? f.owner.name : '')}</span></div></div>
        <div class="dfd-center dfd-b" style="margin-top:20px">Recommended</div>
        <div class="dfd-sign" style="margin-top:6px"><div>Signature <span class="dfd-sig">${sigHtml}</span></div><div>Name of Initiator <b>${esc(f.owner ? f.owner.name : '')}</b></div><div>Dept <b>${esc(f.owner ? f.owner.department : '')}</b></div></div>
        <div class="dfd-center dfd-b" style="margin-top:22px;font-size:15px">APPROVED / NOT APPROVED</div>
        <div class="dfd-center" style="font-size:13px">(To be approved on Tier 3 and above)</div>
        <div class="dfd-center" style="margin-top:14px">Signature <span class="dfd-sig">${sigHtml}</span></div>
        <div class="dfd-center" style="margin-top:12px">Name: <b>${esc(approver)}</b></div>
        <div class="dfd-notes" style="margin-top:20px"><b>Note.</b><ol type="a">
          <li>Approval to be obtained from Tier 3 and above.</li>
          <li>This requisition will be prepared in duplicate and to be submitted to Security Gate as applicable.</li>
          <li>Validity: 6 months from the date of approval.</li></ol></div>
        <div style="margin-top:18px;font-size:13.5px">Signature of Security Officer ______________________</div>
        <div class="dfd-foot">Doc. No: ${esc(f.doc_no)}</div>`;
    }
    // a person's row shows the category validity even on an older form saved before it was fixed
    const fixed = this.validityLabel(f.form_type);
    const cellText = (i, k) => d['row_' + i + '_' + k] || (k === 'validity' && d['row_' + i + '_name'] ? fixed : '');
    const rowsHtml = [0, 1, 2, 3, 4].map((i) => `<tr><td class="dfd-center">${esc(i + 1)}</td>${this.ROW_FIELDS.map(([k]) => `<td>${esc(cellText(i, k))}</td>`).join('')}</tr>`).join('');
    const docTitle = f.form_type === 'mobile_tpc01' ? 'Permission for Smart Mobile Phone - TPC' : 'Permission for Smart Mobile Phone - EMP';
    return `
      <div class="dfd-title">${esc(docTitle)} - SSC Talegaon</div>
      <div class="dfd-sub">(Refer to Circular 04/19 dated 20 Feb 2019)</div>
      <div style="margin:14px 0;font-size:14px"><b><i>Department Name:</i></b> ${this.paperHtml(d.dept_name)} &nbsp;&nbsp; <b><i>SSC Talegaon &nbsp;Dep. Code :</i></b> ${this.paperHtml(d.dept_code)}</div>
      <table class="dfd-grid"><thead><tr><th style="width:4%">Ser</th>${this.ROW_FIELDS.map(([, label]) => `<th>${esc(label)}</th>`).join('')}</tr></thead><tbody>${rowsHtml}</tbody></table>
      <div class="dfd-notes"><ol>
        <li>I have explained all rules/regulations/ instructions as per the ILDC guidelines for bringing mobile phone inside the premises to the above personnel.</li>
        <li>Use of Smart Phones has/have been permitted for 05 specific cases and they have been briefed / advised :-
          <ol type="a" style="margin-top:6px"><li>Not to use cell phone camera in the premises.</li><li>Not to carry cell phones inside the shop floors.</li><li>Present the phone for surprise check as and when asked by Security.</li></ol></li></ol></div>
      <div class="dfd-sign"><div>SSC Talegaon: <b>${esc(d.dept_name || 'Strategic Systems Complex - Talegaon')}</b></div><div>Signature : <span class="dfd-sig">${sigHtml}</span></div></div>
      <div class="dfd-sign" style="margin-top:14px"><div>Date: <b>${esc(this.fmtDate(f.submitted_at))}</b></div><div>Dept. Head: <b>${esc(approver)}</b></div></div>
      <div class="dfd-foot">Doc. No: ${esc(f.doc_no)}</div>`;
  },

  stampHtml(f) {
    const who = f.approver ? f.approver.name : '—';
    const when = this.fmtStamp(f.decision_at);
    let innerHtml;
    if (f.status === 'approved') {
      innerHtml = `<div class="t">✔ APPROVED ELECTRONICALLY</div><div class="m">Approved by <b>${esc(who)}</b>${f.approver && f.approver.department ? esc(' (' + f.approver.department + ')') : ''} on <b>${esc(when)}</b>.</div>
        ${f.validity ? `<div class="m">Valid from <b>${esc(this.fmtDate(f.validity.start))}</b> to <b>${esc(this.fmtDate(f.validity.end))}</b> &middot; ${esc(f.validity.label)}</div>` : ''}`;
    } else if (f.status === 'rejected') {
      innerHtml = `<div class="t">✘ REJECTED</div><div class="m">Rejected by <b>${esc(who)}</b> on <b>${esc(when)}</b>.</div>`;
    } else if (f.status === 'returned') {
      innerHtml = `<div class="t">↩ RETURNED FOR CORRECTION</div><div class="m">Returned by <b>${esc(who)}</b> on <b>${esc(when)}</b>.</div>`;
    } else {
      innerHtml = `<div class="t">PENDING DH APPROVAL</div><div class="m">Awaiting approval from <b>${esc(who)}</b>.</div>`;
    }
    return `<div class="dfd-stamp st-${esc(f.status)}">${innerHtml}
      <div class="m">Initiator: <b>${esc(f.owner ? f.owner.name : '')}</b> (${esc(f.owner ? f.owner.employee_id : '')}) &middot; Reference: <b>${esc(f.reference_no)}</b></div></div>`;
  },

  showDocument(f) {
    this.closeDocument();
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const printedAt = this.fmtStamp(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`);
    const wrap = document.createElement('div');
    wrap.id = 'dfDocOverlay';
    wrap.className = 'df-doc-overlay';
    wrap.innerHTML = `
      <div class="df-doc-bar no-print">
        <button type="button" class="btn btn-secondary" data-onclick="DeviceFormsComponent.closeDocument()">← Close</button>
        <span class="df-doc-ref">${esc(f.reference_no)}</span>
        <span class="df-spacer"></span>
        <button type="button" class="btn btn-primary" data-onclick="DeviceFormsComponent.printNow()">Print / Save as PDF</button>
      </div>
      <div class="df-doc-scroll"><div class="dfd-sheet">
        <div class="dfd-lh">
          <img src="assets/lt_logo.png" alt="L&amp;T">
          <div><div class="dfd-org">L&amp;T Precision Engineering &amp; Systems</div><div class="dfd-site">Strategic Systems Complex &ndash; Talegaon</div></div>
          <div class="dfd-meta"><div class="dfd-pn">Laptop &amp; Mobile Forms</div><div>Doc Ref: <b>${esc(f.reference_no)}</b></div><div>Printed: ${esc(printedAt)}</div></div>
        </div>
        ${this.documentBodyHtml(f)}
        ${this.stampHtml(f)}
        <div class="dfd-foot">This is a system-generated electronic form. Reference ${esc(f.reference_no)}.</div>
      </div></div>`;
    document.body.appendChild(wrap);
    document.body.classList.add('df-doc-open');
    this._docKey = (e) => { if (e.key === 'Escape') this.closeDocument(); };
    document.addEventListener('keydown', this._docKey);
  },

  printNow() {
    window.print();
  },

  closeDocument() {
    document.getElementById('dfDocOverlay')?.remove();
    document.body.classList.remove('df-doc-open');
    if (this._docKey) document.removeEventListener('keydown', this._docKey);
    this._docKey = null;
  },

  /* ------------------------------------------------------------------ security console */
  securityHtml() {
    const s = this.security;
    const c = (s.expiry && s.expiry.counts) || { valid: 0, expiring: 0, expired: 0 };
    const chipHtml = (key, label, n, cls) => `<button type="button" class="df-chip ${esc(cls)} ${s.vfilter === key ? 'is-on' : ''}" data-onclick="DeviceFormsComponent.setVFilter(${jsArg(key)})"><strong data-count="${esc(n)}">${esc(n)}</strong> ${esc(label)}</button>`;
    const total = c.valid + c.expiring + c.expired;
    const chipsHtml = [
      chipHtml('all', 'with a term', total, ''),
      chipHtml('valid', 'valid', c.valid, 'is-valid'),
      chipHtml('expiring', 'expiring (≤' + this.meta.warn_days + ' d)', c.expiring, 'is-expiring'),
      chipHtml('expired', 'expired', c.expired, 'is-expired')
    ].join('');
    let items = (s.expiry && s.expiry.items) || [];
    if (s.vfilter !== 'all') items = items.filter((x) => x.validity.state === s.vfilter);
    const statusOptsHtml = [['all', 'All statuses'], ['approved', 'Approved'], ['pending_authority', 'Pending DH Approval'], ['returned', 'Returned'], ['rejected', 'Rejected'], ['draft', 'Draft']]
      .map(([k, l]) => `<option value="${esc(k)}" ${s.rstatus === k ? 'selected' : ''}>${esc(l)}</option>`).join('');
    return `
      <div class="df-card">
        <div class="df-sec-title">Find an employee</div>
        <form class="df-search" data-onsubmit="event.preventDefault(); DeviceFormsComponent.searchEmployees()">
          <input class="form-input" id="dfSecQ" type="search" placeholder="Name, employee ID, department or email" value="${esc(s.q)}" maxlength="80" autocomplete="off">
          <button type="submit" class="btn btn-primary">Search</button>
        </form>
        ${s.results === null ? '' : (s.results.length ? this.tableHtml(['Employee', 'Department', 'Laptop passes', 'Mobile permissions', 'Pending', ''],
          s.results.map((r) => `<tr><td><strong>${esc(r.name)}</strong><div class="df-muted">${esc(r.employee_id)}</div></td><td>${esc(r.department)}</td>
            <td>${esc(r.counts.laptop)}</td><td>${esc(r.counts.mobile)}</td><td>${esc(r.counts.pending)}</td>
            <td class="df-actions"><button type="button" class="btn btn-secondary df-btn-sm" data-onclick="DeviceFormsComponent.openEmployee(${jsArg(r.id)})">View access</button></td></tr>`).join('')) : '<p class="df-muted">No employee matched that search.</p>')}
      </div>
      <div class="df-card">
        <div class="df-sec-title">Validity &amp; expiry <span class="df-muted">(countdown starts on the DH approval date)</span></div>
        <div class="df-chips">
          ${chipsHtml}
        </div>
        ${items.length ? this.tableHtml(['Form No.', 'Form', 'Holder', 'Device', 'Validity', 'Approved on', ''],
          items.map((f) => `<tr><td><button type="button" class="df-link" data-onclick="DeviceFormsComponent.view(${jsArg(f.id)})"><strong>${esc(f.reference_no)}</strong></button></td>
            <td>${esc(f.form_short)}</td><td>${esc(f.owner ? f.owner.name : '')}<div class="df-muted">${esc(f.owner ? f.owner.employee_id : '')}</div></td>
            <td class="df-muted">${esc(f.device || '—')}</td><td>${this.validityPillHtml(f.validity)}</td><td class="df-muted">${esc(this.fmtDate(f.decision_at))}</td>
            <td class="df-actions"><button type="button" class="btn btn-secondary df-btn-sm" data-onclick="DeviceFormsComponent.view(${jsArg(f.id)})">Open</button></td></tr>`).join('')) : '<p class="df-muted">Nothing in this group.</p>'}
      </div>
      <div class="df-card">
        <div class="df-sec-title">Permission registry</div>
        <form class="df-search" data-onsubmit="event.preventDefault(); DeviceFormsComponent.filterRegistry()">
          <input class="form-input" id="dfRegQ" type="search" placeholder="Form number, employee name or ID" value="${esc(s.rq)}" maxlength="80" autocomplete="off">
          <select class="form-select df-select" id="dfRegStatus" data-onchange="DeviceFormsComponent.filterRegistry()">${statusOptsHtml}</select>
          <button type="submit" class="btn btn-secondary">Filter</button>
          <button type="button" class="btn btn-secondary" data-onclick="DeviceFormsComponent.exportRegistry()">Download CSV</button>
        </form>
        ${s.registry.length ? this.tableHtml(['Form No.', 'Form', 'Holder', 'Approver', 'Status', 'Validity', 'Updated', ''],
          this.formRowsHtml(s.registry, { showOwner: true, showApprover: true })) : '<p class="df-muted">No forms match.</p>'}
      </div>`;
  },

  setVFilter(key) {
    this.security.vfilter = key;
    this.render();
  },

  async searchEmployees() {
    const q = (document.getElementById('dfSecQ') || {}).value || '';
    this.security.q = q.trim();
    try {
      this.security.results = this.security.q ? (await this.call('GET', `/security/search?q=${encodeURIComponent(this.security.q)}`)).results : null;
    } catch (e) {
      State.showToast(e.message || 'Search failed.', 'error');
    }
    this.render();
    document.getElementById('dfSecQ')?.focus();
  },

  async filterRegistry() {
    this.security.rq = ((document.getElementById('dfRegQ') || {}).value || '').trim();
    this.security.rstatus = (document.getElementById('dfRegStatus') || {}).value || 'all';
    try {
      await this.loadSecurity();
    } catch (e) {
      State.showToast(e.message || 'Could not load.', 'error');
    }
    this.render();
  },

  exportRegistry() {
    const rows = this.security.registry;
    if (!rows.length) { State.showToast('No forms to export.', 'error'); return; }
    const head = ['Reference', 'Category', 'Employee', 'Emp. ID', 'Department', 'Status', 'Approver', 'Submitted', 'Decision', 'Valid from', 'Expires', 'Validity', 'Device / Asset'];
    const lines = [head.map((h) => this.csvCell(h)).join(',')];
    rows.forEach((f) => {
      const v = f.validity;
      lines.push([f.reference_no, f.form_title, f.owner ? f.owner.name : '', f.owner ? f.owner.employee_id : '', f.owner ? f.owner.department : '',
        f.status_label, f.approver ? f.approver.name : '', this.fmtDate(f.submitted_at), this.fmtDate(f.decision_at),
        v ? this.fmtDate(v.start) : '', v ? this.fmtDate(v.end) : '', v ? v.label : '', f.device].map((x) => this.csvCell(x)).join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Laptop_Mobile_Forms_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    State.showToast('Registry exported to CSV.', 'success');
  },

  async openEmployee(id) {
    try {
      this.security.employee = await this.call('GET', `/security/employee/${id}`);
      this.mode = 'employee';
      this.render();
      window.scrollTo?.(0, 0);
    } catch (e) {
      State.showToast(e.message || 'Could not open the record.', 'error');
    }
  },

  employeeHtml() {
    const e = this.security.employee;
    const emp = e.employee;
    const approved = e.forms.filter((f) => f.status === 'approved');
    const group = (g) => approved.filter((f) => f.group === g);
    const listHtml = (title, forms) => `
      <div class="df-card"><div class="df-sec-title">${esc(title)} <span class="df-muted">(${esc(forms.length)})</span></div>
        ${forms.length ? this.tableHtml(['Form No.', 'Form', 'Device', 'Validity', ''], forms.map((f) => `<tr>
          <td><strong>${esc(f.reference_no)}</strong></td><td>${esc(f.form_short)}</td><td class="df-muted">${esc(f.device || '—')}</td>
          <td>${this.validityPillHtml(f.validity)}</td>
          <td class="df-actions"><button type="button" class="btn btn-secondary df-btn-sm" data-onclick="DeviceFormsComponent.view(${jsArg(f.id)}, 'employee')">Open</button></td></tr>`).join('')) : '<p class="df-muted">None approved.</p>'}</div>`;
    const laptopListHtml = listHtml('Laptop gate passes', group('laptop'));
    const mobileListHtml = listHtml('Mobile permissions', group('mobile'));
    const others = e.forms.filter((f) => f.status !== 'approved');
    const checkItemsHtml = e.checks.map((c) => `<li><span class="df-vpill df-v-${c.outcome === 'flagged' ? 'expired' : (c.outcome === 'cleared' ? 'valid' : 'expiring')}">${esc(c.outcome)}</span>
      <span class="df-muted">by ${esc(c.officer || '')} · ${esc(this.fmtStamp(c.created_at))}</span>${c.note ? `<div class="df-audit-note">${esc(c.note)}</div>` : ''}</li>`).join('');
    const checksHtml = checkItemsHtml || '<li class="df-muted">No checks recorded yet.</li>';
    return `
      <button type="button" class="df-back" data-onclick="DeviceFormsComponent.go('security')">← Back to Security Console</button>
      <div class="df-card"><div class="df-card-head"><div><div class="df-card-title">${esc(emp.name)}</div>
        <div class="df-muted">${esc(emp.employee_id)} · ${esc(emp.department)}${emp.designation ? esc(' · ' + emp.designation) : ''}</div></div></div></div>
      ${laptopListHtml}
      ${mobileListHtml}
      ${others.length ? `<div class="df-card"><div class="df-sec-title">Other forms</div>${this.tableHtml(['Form No.', 'Form', 'Status', ''], others.map((f) => `<tr><td><strong>${esc(f.reference_no)}</strong></td><td>${esc(f.form_short)}</td><td>${this.statusPillHtml(f)}</td>
        <td class="df-actions"><button type="button" class="btn btn-secondary df-btn-sm" data-onclick="DeviceFormsComponent.view(${jsArg(f.id)}, 'employee')">Open</button></td></tr>`).join(''))}</div>` : ''}
      <div class="df-card"><div class="df-sec-title">Record a gate check</div>
        <div class="form-group"><label class="form-label" for="dfCheckNote">Note <span class="df-muted">(optional)</span></label>
          <input class="form-input" id="dfCheckNote" maxlength="300" placeholder="e.g. Laptop serial matched at the main gate"></div>
        <div class="df-foot"><span class="df-spacer"></span>
          <button type="button" class="btn btn-danger" data-onclick="DeviceFormsComponent.recordCheck('flagged')">Flag</button>
          <button type="button" class="btn btn-success" data-onclick="DeviceFormsComponent.recordCheck('cleared')">Mark cleared</button></div>
        <div class="df-sec-title" style="margin-top:18px">Recent checks</div>
        <ul class="df-audit">${checksHtml}</ul></div>`;
  },

  async recordCheck(outcome) {
    const emp = this.security.employee.employee;
    try {
      await this.call('POST', `/security/employee/${emp.id}/check`, { outcome, note: (document.getElementById('dfCheckNote') || {}).value || '' });
      State.showToast('Verification recorded.', 'success');
      await this.openEmployee(emp.id);
    } catch (e) {
      State.showToast(e.message || 'Could not record the check.', 'error');
    }
  },

  /* ------------------------------------------------------------------ access (admins) */
  accessHtml() {
    const a = this.access;
    return `
      <div class="df-card">
        <div class="df-sec-title">Who is Security</div>
        <p class="df-muted">Only Department Heads can approve these forms (by role, set in User Management), and they appear in every initiator's
          "Approver" list. Administrators can always use the Security Console. Grant the same access to other people here.</p>
        <form class="df-search" data-onsubmit="event.preventDefault(); DeviceFormsComponent.searchAccess()">
          <input class="form-input" id="dfAccessQ" type="search" placeholder="Search by name, employee ID or department" value="${esc(a.q)}" maxlength="80" autocomplete="off">
          <button type="submit" class="btn btn-primary">Search</button>
        </form>
        ${a.users.length ? this.tableHtml(['Person', 'Department', 'Role', 'Security Console'], a.users.map((u) => `<tr>
          <td><strong>${esc(u.name)}</strong><div class="df-muted">${esc(u.employee_id)}</div></td><td>${esc(u.department)}</td>
          <td>${u.is_admin ? '<span class="df-muted">Administrator (always)</span>' : (u.is_dh ? '<span class="df-muted">Department Head (approves)</span>' : 'Employee')}</td>
          <td><label class="df-switch"><input type="checkbox" ${u.is_security || u.is_admin ? 'checked' : ''} ${u.is_admin ? 'disabled' : ''} data-onchange="DeviceFormsComponent.setAccess(${jsArg(u.id)}, 'is_security', this.checked)"><span></span></label></td></tr>`).join('')) : `<p class="df-muted">${a.q ? 'Nobody matched.' : 'Nobody has been given Security Console access yet. Search for a person to grant it.'}</p>`}
      </div>`;
  },

  async searchAccess() {
    this.access.q = ((document.getElementById('dfAccessQ') || {}).value || '').trim();
    try { await this.loadAccess(); } catch (e) { State.showToast(e.message || 'Search failed.', 'error'); }
    this.render();
  },

  async setAccess(userId, key, on) {
    try {
      await this.call('POST', '/access', { user_id: userId, [key]: !!on });
      State.showToast('Access updated.', 'success');
      this.meta = await this.call('GET', '/meta');
    } catch (e) {
      State.showToast(e.message || 'Could not update access.', 'error');
      await this.loadAccess();
      this.render();
    }
  }
};

window.DeviceFormsComponent = DeviceFormsComponent;
