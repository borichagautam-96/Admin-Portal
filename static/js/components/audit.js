/**
 * Corporate Admin Services Portal - Audit Logs Component
 */

const AuditComponent = {
  containerId: 'auditView',

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'audit') {
        this.render();
      }
    });
  },

  async render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    container.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1 class="page-title">System Audit Trail & Compliance Logs</h1>
          <p class="page-subtitle">Every submission, approval and reassignment, in time order</p>
        </div>
      </div>

      <div class="card-table-wrapper">
        <div class="table-toolbar">
          <div style="font-weight: 700; font-size: 1rem;">Audit Events</div>
          <button class="btn btn-secondary btn-sm" data-onclick="AuditComponent.loadLogs()">Refresh Log</button>
        </div>

        <div id="auditTableContainer" style="padding: 0;">
          <div style="text-align: center; padding: 40px; color: var(--text-muted);">Loading audit records...</div>
        </div>
      </div>
    `;

    await this.loadLogs();
  },

  async loadLogs() {
    const container = document.getElementById('auditTableContainer');
    if (!container) return;

    try {
      const res = await API.getAuditLogs(100);
      const logs = res.audit_logs || [];

      if (logs.length === 0) {
        container.innerHTML = `<div style="padding: 32px; text-align: center; color: var(--text-muted);">No audit logs recorded yet.</div>`;
        return;
      }

      container.innerHTML = `
        <div style="overflow-x: auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>User / Actor</th>
                <th>Action</th>
                <th>Request ID</th>
                <th>Transition</th>
                <th>Remarks / Details</th>
                <th>IP Address</th>
              </tr>
            </thead>
            <tbody>
              ${logs.map(l => `
                <tr>
                  <td style="font-size: 0.78rem; color: var(--text-muted);">${esc(l.created_at)}</td>
                  <td><strong>${esc(l.user_name || 'System')}</strong> <span style="font-size: 0.75rem; color: var(--text-muted);">(${esc(l.employee_id || 'SYS')})</span></td>
                  <td><span class="nav-badge badge-primary">${esc(l.action)}</span></td>
                  <td>
                    ${l.request_number ? `<strong style="font-family: 'IBM Plex Mono', monospace; font-size: 0.82rem; color: var(--primary); cursor: pointer;" data-onclick="window.RequestsComponent?.openRequestDrawer(${jsArg(l.request_id)})">${esc(l.request_number)}</strong>` : '-'}
                  </td>
                  <td>
                    ${l.old_value || l.new_value ? `
                      <span style="font-size: 0.76rem; color: var(--text-muted);">${esc(l.old_value || 'None')}</span> &rarr; 
                      <strong style="font-size: 0.78rem;">${esc(l.new_value || 'None')}</strong>
                    ` : '-'}
                  </td>
                  <td style="font-size: 0.82rem; max-width: 250px;">${esc(l.remarks || '-')}</td>
                  <td><code>${esc(l.ip_address || '127.0.0.1')}</code></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (e) {
      container.innerHTML = `<div class="toast-error" style="padding: 16px;">Failed to load audit logs: ${esc(e.message || e)}</div>`;
    }
  }
};

window.AuditComponent = AuditComponent;
