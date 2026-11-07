/**
 * Corporate Admin Services Portal - Operations & Tasks Board Component
 */

const TasksComponent = {
  containerId: 'tasksView',
  filterStatus: 'ALL',

  async init() {
    State.subscribe('viewChanged', (data) => {
      if (data.viewName === 'tasks') {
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
          <h1 class="page-title">Operations & Task Management</h1>
          <p class="page-subtitle">Coordinate and execute administrative tasks across room setups, pantry deliveries, and ceremonial events</p>
        </div>
      </div>

      <div class="card-table-wrapper">
        <div class="table-toolbar">
          <div style="font-weight: 700; font-size: 1rem;">Admin Team Tasks</div>
          <div style="display: flex; gap: 8px;">
            <button class="btn btn-secondary btn-sm ${this.filterStatus === 'ALL' ? 'active' : ''}" data-onclick="TasksComponent.setStatusFilter('ALL')">All Tasks</button>
            <button class="btn btn-secondary btn-sm ${this.filterStatus === 'PENDING' ? 'active' : ''}" data-onclick="TasksComponent.setStatusFilter('PENDING')">Pending</button>
            <button class="btn btn-secondary btn-sm ${this.filterStatus === 'IN_PROGRESS' ? 'active' : ''}" data-onclick="TasksComponent.setStatusFilter('IN_PROGRESS')">In Progress</button>
            <button class="btn btn-secondary btn-sm ${this.filterStatus === 'COMPLETED' ? 'active' : ''}" data-onclick="TasksComponent.setStatusFilter('COMPLETED')">Completed</button>
          </div>
        </div>

        <div id="tasksListContainer" style="padding: 20px;">
          <div style="text-align: center; color: var(--text-muted);">Loading operational tasks...</div>
        </div>
      </div>
    `;

    await this.loadTasks();
  },

  async loadTasks() {
    const container = document.getElementById('tasksListContainer');
    if (!container) return;

    try {
      const res = await API.getRequests();
      const requests = res.requests || [];
      
      // Extract all tasks across requests
      let allTasks = [];
      for (const r of requests.slice(0, 15)) {
        try {
          const detailRes = await API.getRequestDetail(r.id);
          const tasks = detailRes.request.tasks || [];
          tasks.forEach(t => {
            allTasks.push({
              ...t,
              request_number: r.request_number,
              meeting_title: r.meeting_title,
              request_type: r.request_type,
              request_date: r.request_date
            });
          });
        } catch (e) {}
      }

      if (this.filterStatus !== 'ALL') {
        allTasks = allTasks.filter(t => t.status === this.filterStatus);
      }

      if (allTasks.length === 0) {
        container.innerHTML = `<div style="text-align: center; padding: 32px; color: var(--text-muted);">No tasks found for current filter.</div>`;
        return;
      }

      container.innerHTML = `
        <div style="display: flex; flex-direction: column; gap: 10px;">
          ${allTasks.map(t => `
            <div style="background-color: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: 14px 18px; display: flex; align-items: center; justify-content: space-between; gap: 16px; box-shadow: var(--shadow-xs);">
              <div style="display: flex; align-items: center; gap: 12px; flex: 1;">
                <input type="checkbox" ${t.status === 'COMPLETED' ? 'checked disabled title="Completed tasks are locked"' : ''} data-onchange="TasksComponent.updateTaskStatus(${jsArg(t.id)}, this)" style="transform: scale(1.2); cursor: ${t.status === 'COMPLETED' ? 'not-allowed' : 'pointer'};">
                <div>
                  <div style="font-weight: 600; font-size: 0.92rem; ${t.status === 'COMPLETED' ? 'text-decoration: line-through; color: var(--text-muted);' : ''}">${esc(t.task_name)}</div>
                  <div style="font-size: 0.76rem; color: var(--text-muted); margin-top: 2px;">
                    For: <strong style="color: var(--primary); cursor: pointer;" data-onclick="window.RequestsComponent?.openRequestDrawer(${jsArg(t.request_id)})">${esc(t.request_number)} (${esc(t.meeting_title)})</strong> &bull; Due: ${esc(t.due_date || t.request_date)}
                  </div>
                </div>
              </div>

              <div style="display: flex; align-items: center; gap: 10px;">
                <span class="nav-badge">${esc(t.assigned_to_name || 'Admin Team')}</span>
                <span class="priority-badge priority-${esc(t.priority)}">${esc(t.priority)}</span>
                <span class="status-pill status-${esc(t.status)}">${esc(t.status)}</span>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } catch (e) {
      container.innerHTML = `<div class="toast-error" style="padding: 14px;">Failed to load tasks: ${esc(e.message || e)}</div>`;
    }
  },

  setStatusFilter(status) {
    this.filterStatus = status;
    this.render();
  },

  /** Ticking marks a task completed, and that is final: the box is locked afterwards and the server refuses to reopen it. */
  async updateTaskStatus(taskId, box) {
    if (!box.checked) return;
    box.disabled = true;
    try {
      await API.updateTask(taskId, 'COMPLETED');
      State.showToast('Task marked as completed.', 'success');
    } catch (e) {
      State.showToast(e.message || 'Failed to update task', 'error');
    }
    this.loadTasks();
  }
};

window.TasksComponent = TasksComponent;
