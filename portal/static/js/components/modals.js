/**
 * Corporate Admin Services Portal - Modals Component
 */

const ModalsComponent = {
  activeModalId: null,

  init() {
    this.createModalContainers();
    this.bindEvents();
  },

  createModalContainers() {
    let container = document.getElementById('globalModalsContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'globalModalsContainer';
      document.body.appendChild(container);
    }

    container.innerHTML = `
      <!-- Universal Modal Dialog Shell -->
      <div class="modal-overlay" id="universalModalOverlay">
        <div class="modal-dialog" id="universalModalDialog">
          <div class="modal-header">
            <h3 class="modal-title" id="universalModalTitle">Action Modal</h3>
            <button class="btn btn-icon btn-outline" id="universalModalCloseBtn">&times;</button>
          </div>
          <div class="modal-body" id="universalModalBody">
            <!-- Modal form content -->
          </div>
          <div class="modal-footer" id="universalModalFooter">
            <!-- Action buttons -->
          </div>
        </div>
      </div>
    `;
  },

  showModal(title, bodyHtml, footerButtonsHtml) {
    const overlay = document.getElementById('universalModalOverlay');
    const titleEl = document.getElementById('universalModalTitle');
    const bodyEl = document.getElementById('universalModalBody');
    const footerEl = document.getElementById('universalModalFooter');

    if (titleEl) titleEl.textContent = title;
    if (bodyEl) bodyEl.innerHTML = bodyHtml;
    if (footerEl) footerEl.innerHTML = footerButtonsHtml || '';

    clearTimeout(this._closeTimer);            // opened again while the last one was still sinking away
    overlay?.classList.remove('is-closing');
    overlay?.classList.add('active');
  },

  openCustomModal(title, bodyHtml) {
    this.showModal(title, bodyHtml, '');
  },

  openGenericModal(config) {
    const { title, content, body, confirmLabel = 'Confirm', confirmClass = 'btn-primary', cancelLabel = 'Cancel', onConfirm, customFooter } = config || {};
    
    let footerHtml = '';
    if (customFooter) {
      footerHtml = customFooter;
    } else {
      footerHtml = `
        <button type="button" class="btn btn-secondary" id="genericModalCancelBtn">${esc(cancelLabel)}</button>
        <button type="button" class="btn ${esc(confirmClass)}" id="genericModalConfirmBtn">${esc(confirmLabel)}</button>
      `;
    }

    this.showModal(title || 'Action Modal', content || body || '', footerHtml);

    const cancelBtn = document.getElementById('genericModalCancelBtn');
    const confirmBtn = document.getElementById('genericModalConfirmBtn');

    if (cancelBtn) {
      cancelBtn.onclick = () => this.closeModal();
    }
    if (confirmBtn) {
      confirmBtn.onclick = () => {
        if (typeof onConfirm === 'function') {
          onConfirm();
        } else {
          this.closeModal();
        }
      };
    }
  },

  // The dialog sinks back for 200 ms (CSS: .is-closing) before it is really closed. Opening another one in that time
  // (showModal) cancels the pending close, so a "confirm, then show the next dialog" flow is not cut short.
  closeModal() {
    const overlay = document.getElementById('universalModalOverlay');
    if (!overlay || !overlay.classList.contains('active')) return;
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    clearTimeout(this._closeTimer);
    if (calm) { overlay.classList.remove('active', 'is-closing'); return; }
    overlay.classList.add('is-closing');
    this._closeTimer = setTimeout(() => overlay.classList.remove('active', 'is-closing'), 200);
  },

  // 1. Approve Modal
  openApproveModal(reqId) {
    const body = `
      <div class="form-group">
        <label class="form-label">Approval Remarks & Setup Instructions</label>
        <textarea class="form-textarea" id="approveRemarksInput" placeholder="e.g. Approved. Setup Ganga VC and prepare badges."></textarea>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-success" data-onclick="ModalsComponent.submitApprove(${jsArg(reqId)})">Confirm Approval</button>
    `;
    this.showModal('Approve Service Request', body, footer);
  },

  async submitApprove(reqId) {
    const remarks = document.getElementById('approveRemarksInput')?.value || '';
    try {
      await API.executeRequestAction(reqId, 'APPROVE', remarks);
      State.showToast('Request approved successfully!', 'success');
      this.closeModal();
      window.RequestsComponent?.openRequestDrawer(reqId);
      window.RequestsComponent?.loadTableData();
    } catch (e) {
      State.showToast(e.message || 'Failed to approve request', 'error');
    }
  },

  // 2. Reject Modal
  openRejectModal(reqId) {
    const body = `
      <div class="form-group">
        <label class="form-label">Rejection Reason <span class="required">*</span></label>
        <textarea class="form-textarea" id="rejectReasonInput" placeholder="e.g. Schedule clash with high-priority executive review / Room under maintenance"></textarea>
        <span class="form-help">The requester will be notified with this specific reason.</span>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-danger" data-onclick="ModalsComponent.submitReject(${jsArg(reqId)})">Confirm Rejection</button>
    `;
    this.showModal('Reject Service Request', body, footer);
  },

  async submitReject(reqId) {
    const reason = document.getElementById('rejectReasonInput')?.value.trim();
    if (!reason) {
      State.showToast('Rejection reason is mandatory.', 'error');
      return;
    }
    try {
      await API.executeRequestAction(reqId, 'REJECT', '', reason);
      State.showToast('Request rejected.', 'success');
      this.closeModal();
      window.RequestsComponent?.openRequestDrawer(reqId);
      window.RequestsComponent?.loadTableData();
    } catch (e) {
      State.showToast(e.message || 'Failed to reject request', 'error');
    }
  },

  // 3. Return for Correction Modal
  openReturnModal(reqId) {
    const body = `
      <div class="form-group">
        <label class="form-label">Correction Instructions <span class="required">*</span></label>
        <textarea class="form-textarea" id="returnRemarksInput" placeholder="e.g. Please clarify visitor names and update dietary counts for lunch."></textarea>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-warning" data-onclick="ModalsComponent.submitReturn(${jsArg(reqId)})">Return to Requester</button>
    `;
    this.showModal('Return Request for Correction', body, footer);
  },

  async submitReturn(reqId) {
    const remarks = document.getElementById('returnRemarksInput')?.value.trim();
    if (!remarks) {
      State.showToast('Correction instructions are required.', 'error');
      return;
    }
    try {
      await API.executeRequestAction(reqId, 'RETURN_FOR_CORRECTION', remarks, remarks);
      State.showToast('Request returned for correction.', 'success');
      this.closeModal();
      window.RequestsComponent?.openRequestDrawer(reqId);
      window.RequestsComponent?.loadTableData();
    } catch (e) {
      State.showToast(e.message || 'Failed to return request', 'error');
    }
  },

  // 4. Assign To Modal
  openAssignModal(reqId) {
    const admins = State.allUsers.filter(u => ['ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR'].includes(u.role_name));

    const body = `
      <div class="form-group">
        <label class="form-label">Assign To Executive <span class="required">*</span></label>
        <select class="form-select" id="assignUserSelect">
          ${admins.map(a => `<option value="${esc(a.id)}">${esc(a.name)} (${esc(a.role_display_name)})</option>`).join('')}
        </select>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-primary" data-onclick="ModalsComponent.submitAssign(${jsArg(reqId)})">Assign Request</button>
    `;
    this.showModal('Assign Request to Admin Executive', body, footer);
  },

  async submitAssign(reqId) {
    const assignedToId = parseInt(document.getElementById('assignUserSelect')?.value || 0);
    if (!assignedToId) return;

    try {
      await API.executeRequestAction(reqId, 'ASSIGN', '', '', { assigned_to_id: assignedToId });
      State.showToast('Request assigned successfully.', 'success');
      this.closeModal();
      window.RequestsComponent?.openRequestDrawer(reqId);
      window.RequestsComponent?.loadTableData();
    } catch (e) {
      State.showToast(e.message || 'Failed to assign request', 'error');
    }
  },

  // 5. Add Task Modal
  openAddTaskModal(reqId) {
    const admins = State.allUsers.filter(u => ['ADMIN_EXECUTIVE', 'ADMIN_MANAGER', 'ADMIN_SUPERVISOR'].includes(u.role_name));

    const body = `
      <div class="form-grid">
        <div class="form-group full-width">
          <label class="form-label">Task Description <span class="required">*</span></label>
          <input type="text" class="form-input" id="modalTaskName" placeholder="e.g. Setup VC cameras and check wireless mics">
        </div>
        <div class="form-group">
          <label class="form-label">Assignee</label>
          <select class="form-select" id="modalTaskAssignee">
            ${admins.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Priority</label>
          <select class="form-select" id="modalTaskPriority">
            <option value="NORMAL">Normal</option>
            <option value="HIGH">High</option>
            <option value="URGENT">Urgent</option>
          </select>
        </div>
        <div class="form-group full-width">
          <label class="form-label">Due Date</label>
          <input type="date" class="form-input" id="modalTaskDueDate" value="${esc(new Date().toISOString().split('T')[0])}">
        </div>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-primary" data-onclick="ModalsComponent.submitAddTask(${jsArg(reqId)})">Create Task</button>
    `;
    this.showModal('Add Operational Task', body, footer);
  },

  async submitAddTask(reqId) {
    const name = document.getElementById('modalTaskName')?.value.trim();
    const assignee = parseInt(document.getElementById('modalTaskAssignee')?.value || 4);
    const priority = document.getElementById('modalTaskPriority')?.value || 'NORMAL';
    const dueDate = document.getElementById('modalTaskDueDate')?.value;

    if (!name) {
      State.showToast('Task description cannot be empty.', 'error');
      return;
    }

    try {
      await API.addTask(reqId, name, assignee, priority, dueDate);
      State.showToast('Task created successfully!', 'success');
      this.closeModal();
      window.RequestsComponent?.openRequestDrawer(reqId);
    } catch (e) {
      State.showToast(e.message || 'Failed to create task', 'error');
    }
  },

  // 6. Upload Attachment Modal: pick a real file from this computer
  attachmentRules: {
    maxBytes: 5 * 1024 * 1024,
    extensions: ['.pdf', '.png', '.jpg', '.jpeg', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.csv', '.txt']
  },

  openAttachmentModal(reqId) {
    const body = `
      <div class="form-group full-width">
        <label class="form-label" for="attFile">File <span class="required">*</span></label>
        <input type="file" class="form-input att-file-input" id="attFile" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt" data-onchange="ModalsComponent.attachmentChosen()">
        <div class="att-file-info" id="attFileInfo" role="status">Nothing chosen yet.</div>
        <div class="att-file-hint">PDF, PNG/JPG images, Word, Excel, PowerPoint, CSV or text. Up to 5 MB.</div>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-primary" id="attUploadBtn" data-onclick="ModalsComponent.submitAttachment(${jsArg(reqId)})">Upload Document</button>
    `;
    this.showModal('Attach Supporting Document', body, footer);
  },

  // null when the file is acceptable, otherwise the sentence to show (the server checks again; this saves a round trip)
  attachmentProblem(file) {
    const rules = this.attachmentRules;
    const dot = file.name.lastIndexOf('.');
    const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
    if (!rules.extensions.includes(ext)) return 'That file type is not allowed. Choose a PDF, image, Word, Excel, PowerPoint, CSV or text file.';
    if (file.size === 0) return 'That file is empty.';
    if (file.size > rules.maxBytes) return `That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is 5 MB.`;
    return null;
  },

  attachmentChosen() {
    const file = document.getElementById('attFile')?.files?.[0];
    const info = document.getElementById('attFileInfo');
    if (!info) return;
    if (!file) { info.textContent = 'Nothing chosen yet.'; info.classList.remove('is-bad'); return; }
    const problem = this.attachmentProblem(file);
    info.classList.toggle('is-bad', Boolean(problem));
    info.textContent = problem || `${file.name} (${file.size >= 1048576 ? (file.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(file.size / 1024)) + ' KB'})`;
  },

  async submitAttachment(reqId) {
    const file = document.getElementById('attFile')?.files?.[0];
    if (!file) {
      State.showToast('Choose a file to upload.', 'error');
      return;
    }
    const problem = this.attachmentProblem(file);
    if (problem) {
      State.showToast(problem, 'error');
      return;
    }

    const btn = document.getElementById('attUploadBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Uploading...'; }
    try {
      await API.uploadAttachment(reqId, file);
      State.showToast('Document attached successfully!', 'success');
      this.closeModal();
      window.RequestsComponent?.openRequestDrawer(reqId);
    } catch (e) {
      State.showToast(e.message || 'Failed to attach document', 'error');
      if (btn) { btn.disabled = false; btn.textContent = 'Upload Document'; }
    }
  },

  // 7. Add / Edit Conference Room Modal
  openAddRoomModal() {
    const commonFeatures = [
      'Dual 4K Displays',
      'Video Conference (Zoom/Teams)',
      'Digital Whiteboard',
      'Wireless Presentation',
      'High-Gain Microphones',
      'Polycom VC Bar',
      'LED Video Wall',
      'Stage Podiums',
      'Acoustic Wall Panels',
      'Air Purifier',
      'Touch Interactive Display',
      'Executive Leather Seating'
    ];

    const body = `
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label">Room Name <span class="required">*</span></label>
          <input type="text" class="form-input" id="newRoomName" placeholder="e.g. Narmada / Executive Boardroom">
        </div>
        <div class="form-group">
          <label class="form-label">Room Code</label>
          <input type="text" class="form-input" id="newRoomCode" placeholder="e.g. CR-NARM">
        </div>
        <div class="form-group full-width">
          <label class="form-label">Location <span class="required">*</span></label>
          <input type="text" class="form-input" id="newRoomLoc" placeholder="e.g. Main Building - 2nd Floor">
        </div>
        <div class="form-group">
          <label class="form-label">Seating Capacity <span class="required">*</span></label>
          <input type="number" min="1" class="form-input" id="newRoomCap" value="20">
        </div>
        <div class="form-group">
          <label class="form-label">Badge Color</label>
          <input type="color" class="form-input" id="newRoomColor" value="#2563EB" style="height: 42px; padding: 2px;">
        </div>
        <div class="form-group">
          <label class="form-label">Almond &amp; Cashew Bowls</label>
          <input type="number" min="0" max="200" class="form-input" id="newRoomBowls" value="0">
          <span class="form-help">Bowls served in this room when customers attend (0 = chosen by the person booking)</span>
        </div>
        <div class="form-group full-width">
          <label class="form-label">Features & Facilities of Conference Room</label>
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; margin-top: 4px; max-height: 150px; overflow-y: auto; background-color: var(--bg-subtle); padding: 10px; border-radius: var(--radius-md);">
            ${commonFeatures.map(f => `
              <label style="display: flex; align-items: center; gap: 6px; font-size: 0.8rem; cursor: pointer;">
                <input type="checkbox" name="roomFeaturesCheck" value="${esc(f)}">
                <span>${esc(f)}</span>
              </label>
            `).join('')}
          </div>
          <input type="text" class="form-input" id="newRoomExtraFeatures" placeholder="Additional custom features (comma-separated)" style="margin-top: 8px;">
        </div>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-primary" data-onclick="ModalsComponent.submitAddRoom()">Save Conference Room</button>
    `;
    this.showModal('Add Conference Room Master', body, footer);
  },

  async openEditRoomModal(roomId) {
    const room = State.conferenceRooms.find(r => r.id === roomId);
    if (!room) return;

    const commonFeatures = [
      'Dual 4K Displays',
      'Video Conference (Zoom/Teams)',
      'Digital Whiteboard',
      'Wireless Presentation',
      'High-Gain Microphones',
      'Polycom VC Bar',
      'LED Video Wall',
      'Stage Podiums',
      'Acoustic Wall Panels',
      'Air Purifier',
      'Touch Interactive Display',
      'Executive Leather Seating'
    ];

    const currentFacs = Array.isArray(room.facilities) ? room.facilities : (typeof room.facilities === 'string' ? JSON.parse(room.facilities || '[]') : []);

    const body = `
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label">Room Name <span class="required">*</span></label>
          <input type="text" class="form-input" id="editRoomName" value="${esc(room.room_name)}">
        </div>
        <div class="form-group">
          <label class="form-label">Room Code</label>
          <input type="text" class="form-input" id="editRoomCode" value="${esc(room.room_code)}">
        </div>
        <div class="form-group full-width">
          <label class="form-label">Location <span class="required">*</span></label>
          <input type="text" class="form-input" id="editRoomLoc" value="${esc(room.location)}">
        </div>
        <div class="form-group">
          <label class="form-label">Seating Capacity <span class="required">*</span></label>
          <input type="number" min="1" class="form-input" id="editRoomCap" value="${esc(room.capacity)}">
        </div>
        <div class="form-group">
          <label class="form-label">Badge Color</label>
          <input type="color" class="form-input" id="editRoomColor" value="${esc(room.color_code || '#2563EB')}" style="height: 42px; padding: 2px;">
        </div>
        <div class="form-group">
          <label class="form-label">Almond &amp; Cashew Bowls</label>
          <input type="number" min="0" max="200" class="form-input" id="editRoomBowls" value="${esc(room.cashew_bowls || 0)}">
          <span class="form-help">Bowls served in this room when customers attend (0 = chosen by the person booking)</span>
        </div>
        <div class="form-group full-width">
          <label class="form-label">Features & Facilities of Conference Room</label>
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; margin-top: 4px; max-height: 150px; overflow-y: auto; background-color: var(--bg-subtle); padding: 10px; border-radius: var(--radius-md);">
            ${commonFeatures.map(f => `
              <label style="display: flex; align-items: center; gap: 6px; font-size: 0.8rem; cursor: pointer;">
                <input type="checkbox" name="editRoomFeaturesCheck" value="${esc(f)}" ${currentFacs.includes(f) ? 'checked' : ''}>
                <span>${esc(f)}</span>
              </label>
            `).join('')}
          </div>
          <input type="text" class="form-input" id="editRoomExtraFeatures" placeholder="Additional custom features (comma-separated)" value="${esc(currentFacs.filter(f => !commonFeatures.includes(f)).join(', '))}" style="margin-top: 8px;">
        </div>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-success" data-onclick="ModalsComponent.submitEditRoom(${jsArg(roomId)})">Update Conference Room</button>
    `;
    this.showModal(`Edit Conference Room: ${room.room_name}`, body, footer);
  },

  async submitEditRoom(roomId) {
    const name = document.getElementById('editRoomName')?.value.trim();
    const code = document.getElementById('editRoomCode')?.value.trim();
    const location = document.getElementById('editRoomLoc')?.value.trim();
    const capacity = parseInt(document.getElementById('editRoomCap')?.value || 10);
    const color = document.getElementById('editRoomColor')?.value || '#2563EB';
    const cashewBowls = parseInt(document.getElementById('editRoomBowls')?.value || 0) || 0;

    const checkedFeatures = Array.from(document.querySelectorAll('input[name="editRoomFeaturesCheck"]:checked')).map(cb => cb.value);
    const extraFeatures = document.getElementById('editRoomExtraFeatures')?.value.split(',').map(s => s.trim()).filter(Boolean) || [];
    const allFeatures = Array.from(new Set([...checkedFeatures, ...extraFeatures]));

    if (!name || !location) {
      State.showToast('Room name and location are required.', 'error');
      return;
    }

    try {
      await API.updateRoom(roomId, {
        room_name: name,
        room_code: code,
        location: location,
        capacity: capacity,
        facilities: allFeatures,
        color_code: color,
        cashew_bowls: cashewBowls
      });

      State.showToast(`Conference Room '${name}' updated successfully!`, 'success');
      this.closeModal();
      
      const rRes = await API.getConferenceRooms();
      State.conferenceRooms = rRes.rooms || [];
      window.MasterDataComponent?.loadTabContent();
    } catch (e) {
      State.showToast(e.message || 'Failed to update room', 'error');
    }
  },

  async submitAddRoom() {
    const name = document.getElementById('newRoomName')?.value.trim();
    const code = document.getElementById('newRoomCode')?.value.trim() || `CR-${name.toUpperCase().substring(0, 4)}`;
    const location = document.getElementById('newRoomLoc')?.value.trim();
    const capacity = parseInt(document.getElementById('newRoomCap')?.value || 10);
    const color = document.getElementById('newRoomColor')?.value || '#2563EB';
    const cashewBowls = parseInt(document.getElementById('newRoomBowls')?.value || 0) || 0;

    const checkedFeatures = Array.from(document.querySelectorAll('input[name="roomFeaturesCheck"]:checked')).map(cb => cb.value);
    const extraFeatures = document.getElementById('newRoomExtraFeatures')?.value.split(',').map(s => s.trim()).filter(Boolean) || [];
    const allFeatures = Array.from(new Set([...checkedFeatures, ...extraFeatures]));

    if (!name || !location) {
      State.showToast('Room name and location are required.', 'error');
      return;
    }

    try {
      await API.addRoom({
        room_name: name,
        room_code: code,
        location: location,
        capacity: capacity,
        facilities: allFeatures.length > 0 ? allFeatures : ['Display Screen', 'Video Conferencing', 'Whiteboard'],
        color_code: color,
        cashew_bowls: cashewBowls
      });

      State.showToast(`Conference Room '${name}' created!`, 'success');
      this.closeModal();
      
      const rRes = await API.getConferenceRooms();
      State.conferenceRooms = rRes.rooms || [];
      window.MasterDataComponent?.loadTabContent();
    } catch (e) {
      State.showToast(e.message || 'Failed to create room', 'error');
    }
  },

  // 8. Add / Edit Pantry Item Modal
  openAddPantryItemModal() {
    const body = `
      <div class="form-grid">
        <div class="form-group full-width">
          <label class="form-label">Item Display Name <span class="required">*</span></label>
          <input type="text" class="form-input" id="newPantryName" placeholder="e.g. Masala Chai / Roasted Almonds / Filter Coffee">
        </div>
        <div class="form-group">
          <label class="form-label">Item Category <span class="required">*</span></label>
          <select class="form-select" id="newPantryType">
            <option value="1">Beverage (Shared Attendee Quota)</option>
            <option value="0">Snack / Refreshment / Accompaniment</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Default Serving Unit</label>
          <input type="text" class="form-input" id="newPantryUnit" placeholder="Cups / Platters / Packets" value="Cups">
        </div>
        <div class="form-group">
          <label class="form-label">Icon / Emoji</label>
          <input type="text" class="form-input" id="newPantryIcon" placeholder="e.g. ☕ / 🫖 / 🍪 / 🥟" value="☕">
        </div>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-primary" data-onclick="ModalsComponent.submitAddPantryItem()">Save Item</button>
    `;
    this.showModal('Add Master Pantry Item', body, footer);
  },

  async submitAddPantryItem() {
    const name = document.getElementById('newPantryName')?.value.trim();
    const isBeverage = parseInt(document.getElementById('newPantryType')?.value || 1) === 1;
    const unit = document.getElementById('newPantryUnit')?.value.trim() || (isBeverage ? 'Cups' : 'Platters');
    const icon = document.getElementById('newPantryIcon')?.value.trim() || (isBeverage ? '☕' : '🍪');

    if (!name) {
      State.showToast('Please enter an item name.', 'error');
      return;
    }

    try {
      await API.addPantryItem({
        display_name: name,
        default_unit: unit,
        is_beverage: isBeverage,
        icon: icon
      });
      State.showToast(`Pantry item '${name}' added to Master catalog!`, 'success');
      this.closeModal();
      window.MasterDataComponent?.loadTabContent();
    } catch (e) {
      State.showToast(e.message || 'Failed to add pantry item', 'error');
    }
  },

  openEditPantryItemModal(itemId, escapedData) {
    let item = {};
    try {
      item = JSON.parse(unescape(escapedData));
    } catch (e) {}

    let isBeverage = true;
    let icon = '☕';
    if (item.extra_data) {
      try {
        const ed = typeof item.extra_data === 'string' ? JSON.parse(item.extra_data) : item.extra_data;
        if (ed.is_beverage !== undefined) isBeverage = ed.is_beverage;
        if (ed.icon) icon = ed.icon;
      } catch (e) {}
    }

    const body = `
      <div class="form-grid">
        <div class="form-group full-width">
          <label class="form-label">Item Display Name <span class="required">*</span></label>
          <input type="text" class="form-input" id="editPantryName" value="${esc(item.display_name || '')}">
        </div>
        <div class="form-group">
          <label class="form-label">Item Category <span class="required">*</span></label>
          <select class="form-select" id="editPantryType">
            <option value="1" ${isBeverage ? 'selected' : ''}>Beverage (Shared Attendee Quota)</option>
            <option value="0" ${!isBeverage ? 'selected' : ''}>Snack / Refreshment / Accompaniment</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Default Serving Unit</label>
          <input type="text" class="form-input" id="editPantryUnit" value="${esc(item.default_unit || 'Units')}">
        </div>
        <div class="form-group">
          <label class="form-label">Icon / Emoji</label>
          <input type="text" class="form-input" id="editPantryIcon" value="${esc(icon)}">
        </div>
        <div class="form-group">
          <label class="form-label">Status</label>
          <select class="form-select" id="editPantryStatus">
            <option value="1" ${item.is_active ? 'selected' : ''}>Active</option>
            <option value="0" ${!item.is_active ? 'selected' : ''}>Inactive</option>
          </select>
        </div>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-success" data-onclick="ModalsComponent.submitEditPantryItem(${jsArg(itemId)})">Update Item</button>
    `;
    this.showModal(`Edit Pantry Item: ${item.display_name || ''}`, body, footer);
  },

  async submitEditPantryItem(itemId) {
    const name = document.getElementById('editPantryName')?.value.trim();
    const isBeverage = parseInt(document.getElementById('editPantryType')?.value || 1) === 1;
    const unit = document.getElementById('editPantryUnit')?.value.trim() || 'Units';
    const icon = document.getElementById('editPantryIcon')?.value.trim() || '☕';
    const isActive = parseInt(document.getElementById('editPantryStatus')?.value || 1);

    if (!name) {
      State.showToast('Please enter an item name.', 'error');
      return;
    }

    try {
      await API.updatePantryItem(itemId, {
        display_name: name,
        default_unit: unit,
        is_beverage: isBeverage,
        icon: icon,
        is_active: isActive
      });
      State.showToast('Pantry item updated successfully!', 'success');
      this.closeModal();
      window.MasterDataComponent?.loadTabContent();
    } catch (e) {
      State.showToast(e.message || 'Failed to update pantry item', 'error');
    }
  },

  // 9. Add / Edit Delivery Location Modal
  openAddLocationModal() {
    const body = `
      <div class="form-grid">
        <div class="form-group full-width">
          <label class="form-label">Delivery Location Name <span class="required">*</span></label>
          <input type="text" class="form-input" id="newLocName" placeholder="e.g. Innovation Hub - 5th Floor / Training Hall B">
        </div>
        <div class="form-group full-width">
          <label class="form-label">Location Code / Identifier</label>
          <input type="text" class="form-input" id="newLocCode" placeholder="e.g. LOC-HUB5">
        </div>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-primary" data-onclick="ModalsComponent.submitAddLocation()">Save Location</button>
    `;
    this.showModal('Add Delivery Location Master', body, footer);
  },

  async submitAddLocation() {
    const name = document.getElementById('newLocName')?.value.trim();
    const code = document.getElementById('newLocCode')?.value.trim() || `LOC-${name.toUpperCase().substring(0, 4)}`;

    if (!name) {
      State.showToast('Please enter a location name.', 'error');
      return;
    }

    try {
      await API.addLocation({ name, code });
      State.showToast(`Delivery Location '${name}' added!`, 'success');
      this.closeModal();
      
      const locRes = await API.getLocations();
      State.locations = locRes.locations || [];
      window.MasterDataComponent?.loadTabContent();
    } catch (e) {
      State.showToast(e.message || 'Failed to add location', 'error');
    }
  },

  openEditLocationModal(locId, escapedData) {
    let loc = {};
    try {
      loc = JSON.parse(unescape(escapedData));
    } catch (e) {}

    const body = `
      <div class="form-grid">
        <div class="form-group full-width">
          <label class="form-label">Delivery Location Name <span class="required">*</span></label>
          <input type="text" class="form-input" id="editLocName" value="${esc(loc.name || '')}">
        </div>
        <div class="form-group">
          <label class="form-label">Location Code</label>
          <input type="text" class="form-input" id="editLocCode" value="${esc(loc.code || '')}">
        </div>
        <div class="form-group">
          <label class="form-label">Status</label>
          <select class="form-select" id="editLocStatus">
            <option value="1" ${loc.is_active ? 'selected' : ''}>Active</option>
            <option value="0" ${!loc.is_active ? 'selected' : ''}>Inactive</option>
          </select>
        </div>
      </div>
    `;
    const footer = `
      <button class="btn btn-secondary" data-onclick="ModalsComponent.closeModal()">Cancel</button>
      <button class="btn btn-success" data-onclick="ModalsComponent.submitEditLocation(${jsArg(locId)})">Update Location</button>
    `;
    this.showModal(`Edit Delivery Location: ${loc.name || ''}`, body, footer);
  },

  async submitEditLocation(locId) {
    const name = document.getElementById('editLocName')?.value.trim();
    const code = document.getElementById('editLocCode')?.value.trim();
    const isActive = parseInt(document.getElementById('editLocStatus')?.value || 1);

    if (!name) {
      State.showToast('Please enter a location name.', 'error');
      return;
    }

    try {
      await API.updateLocation(locId, { name, code, is_active: isActive });
      State.showToast('Delivery location updated successfully!', 'success');
      this.closeModal();

      const locRes = await API.getLocations();
      State.locations = locRes.locations || [];
      window.MasterDataComponent?.loadTabContent();
    } catch (e) {
      State.showToast(e.message || 'Failed to update location', 'error');
    }
  },

  bindEvents() {
    document.getElementById('universalModalCloseBtn')?.addEventListener('click', () => this.closeModal());
    document.getElementById('universalModalOverlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'universalModalOverlay') {
        this.closeModal();
      }
    });
  }
};

window.ModalsComponent = ModalsComponent;
