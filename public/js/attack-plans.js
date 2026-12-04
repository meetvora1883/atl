(function () {
  'use strict';

  const API_BASE = '/api/attack-plans';
  const csrfToken = (window.__ATTACK_PLANNING__ || {}).csrfToken || '';

  // ---------- DOM refs ----------
  const el = {
    buildingContainer: document.getElementById('ap-building-dropdown'),
    slots: document.getElementById('ap-slots'),
    backups: document.getElementById('ap-backups'),
    addBackupBtn: document.getElementById('ap-add-backup'),
    tableBody: document.getElementById('ap-table-body'),
    tableBackupsList: document.getElementById('ap-table-backups-list'),
    previewContainer: document.getElementById('ap-preview-container'),
    copyBtn: document.getElementById('ap-copy'),
    clearAllBtn: document.getElementById('ap-clear-all'),
    clearModal: document.getElementById('ap-clear-modal'),
    clearModalClose: document.querySelector('.ap-clear-modal-close'),
    clearCancel: document.getElementById('ap-clear-cancel'),
    clearConfirmInput: document.getElementById('ap-clear-confirm-input'),
    clearDeleteBtn: document.getElementById('ap-clear-delete-btn'),
    clearLoading: document.getElementById('ap-clear-loading'),
    clearError: document.getElementById('ap-clear-error'),
    filledCount: document.getElementById('ap-filled-count'),
    exportModeMention: document.getElementById('ap-export-mode-mention'),
    exportModeUsername: document.getElementById('ap-export-mode-username'),
    includeBackupHeader: document.getElementById('ap-include-backup-header'),
    // Modal
    modalOverlay: document.getElementById('ap-player-modal'),
    modalSearch: document.getElementById('ap-player-search'),
    modalResults: document.getElementById('ap-player-results'),
    modalClose: document.querySelector('.ap-modal-close'),
  };

  // ---------- State ----------
  let state = {
    buildings: [],
    currentBuildingId: null,
    plan: null,
    allPlayers: [],
    filteredPlayers: [],
    isModalOpen: false,
    selectedIndex: -1,
    modalTarget: null,
    isClearing: false,
    exportMode: 'mention',
    includeBackupHeader: true,
    playersNeedRefresh: false, // flag to force reload on next modal open
  };

  let buildingDropdown = null;
  let lastBuildingState = '';
  const saveTimers = new Map();

  // ---------- Helpers ----------
  function showToast(message, type = 'info') {
    if (typeof window.showToast === 'function') {
      window.showToast(message, type);
    } else {
      const container = document.getElementById('toast-container') || document.body;
      const toast = document.createElement('div');
      toast.className = `toast toast-${type}`;
      toast.innerHTML = `
        <i class="bi bi-${type === 'success' ? 'check-circle' : type === 'error' ? 'exclamation-circle' : 'info-circle'}"></i>
        <div><div class="toast-title">${type.charAt(0).toUpperCase() + type.slice(1)}</div><div class="toast-msg">${message}</div></div>
        <button class="toast-close">&times;</button>
      `;
      container.appendChild(toast);
      setTimeout(() => toast.classList.add('show'), 10);
      setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
      }, 3000);
    }
  }

  function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function avatarUrl(player) {
    return player?.avatar || '/img/default-avatar.png';
  }

  function formatMight(val) {
    if (!val) return '';
    const num = parseFloat(val.replace(/,/g, ''));
    if (isNaN(num)) return val;
    if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return num.toString();
  }

  // ---------- API (with logging) ----------
  async function api(path, options = {}) {
    const res = await fetch(API_BASE + path, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: options.body ? JSON.stringify(options.body) : undefined
    });

    let data = null;
    let text = '';
    try {
      text = await res.text();
      data = JSON.parse(text);
    } catch (err) {
      console.error('[API] Response is not JSON');
      console.error('[API] Status:', res.status);
      console.error('[API] URL:', res.url);
      console.error('[API] Response text (first 200 chars):', text.substring(0, 200));
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${text.substring(0, 100)}`);
      }
    }

    if (!res.ok) {
      const message = (data && data.error) || `HTTP ${res.status}`;
      throw new Error(message);
    }
    return data;
  }

  // ---------- Building dropdown ----------
  function initBuildingDropdown() {
    if (!el.buildingContainer) return;
    buildingDropdown = HyperCity.Dropdown({
      id: 'ap-building-dropdown',
      placeholder: 'Select Building...',
      emptyText: 'No buildings available',
      items: state.buildings.map(b => ({
        value: b.id,
        label: `${b.name} (${b.filledSlots}/${b.capacity})`,
        icon: 'bi bi-building',
        suffix: `${b.filledSlots}/${b.capacity}`,
        data: b
      })),
      onSelect: function(value, data) {
        if (value) selectBuilding(value);
      }
    });
    lastBuildingState = state.buildings.map(b => `${b.id}:${b.filledSlots}`).join('|');
  }

  function updateBuildingDropdown() {
    if (!buildingDropdown) return;
    const currentState = state.buildings.map(b => `${b.id}:${b.filledSlots}`).join('|');
    if (currentState !== lastBuildingState) {
      const items = state.buildings.map(b => ({
        value: b.id,
        label: `${b.name} (${b.filledSlots}/${b.capacity})`,
        icon: 'bi bi-building',
        suffix: `${b.filledSlots}/${b.capacity}`,
        data: b
      }));
      buildingDropdown.setItems(items);
      if (state.currentBuildingId) {
        buildingDropdown.setValue(state.currentBuildingId);
      }
      lastBuildingState = currentState;
    }
  }

  function selectBuilding(buildingId) {
    state.currentBuildingId = buildingId;
    loadPlan(buildingId);
  }

  // ---------- Load buildings ----------
  async function loadBuildings() {
    try {
      const data = await api('/');
      state.buildings = data.buildings;
      if (state.buildings.length) {
        if (!state.currentBuildingId || !state.buildings.some(b => b.id === state.currentBuildingId)) {
          state.currentBuildingId = state.buildings[0].id;
        }
        if (!buildingDropdown) {
          initBuildingDropdown();
        }
        updateBuildingDropdown();
        await loadPlan(state.currentBuildingId);
      } else {
        el.buildingContainer.innerHTML = '<span class="text-muted">No buildings</span>';
      }
    } catch (e) {
      showToast('Failed to load buildings: ' + e.message, 'error');
    }
  }

  // ---------- Load plan ----------
  async function loadPlan(buildingId) {
    try {
      const plan = await api('/' + buildingId);
      state.plan = plan;
      const building = state.buildings.find(b => b.id === buildingId);
      if (building) {
        building.filledSlots = plan.slots.filter(s => s.player).length;
      }
      renderAll();
    } catch (e) {
      showToast('Failed to load plan: ' + e.message, 'error');
    }
  }

  // Helper to reload current plan
  async function reloadPlan() {
    if (state.currentBuildingId) {
      await loadPlan(state.currentBuildingId);
    }
  }

  // ---------- Render all ----------
  function renderAll() {
    renderSlots();
    renderBackups();
    renderTable();
    renderPreview();
    updateFilledCount();
    updateBuildingDropdown();
    // Invalidate player cache so modal reloads fresh data on next open
    state.playersNeedRefresh = true;
    if (state.isModalOpen) {
      refreshPlayerModalIfOpen();
    }
  }

  function updateFilledCount() {
    if (!state.plan) return;
    const filled = state.plan.slots.filter(s => s.player).length;
    const total = state.plan.building.capacity;
    el.filledCount.textContent = `${filled} / ${total}`;
  }

  function slotByPosition(position) {
    if (!state.plan) return null;
    return state.plan.slots.find(s => s.position === position) || null;
  }

  // ---------- Render slots ----------
  function renderSlots() {
    if (!state.plan) return;
    const { building, slots } = state.plan;
    let html = '';
    for (let position = 0; position < building.capacity; position++) {
      const slot = slotByPosition(position);
      const filled = !!slot?.player;
      html += `
        <div class="ap-slot ${filled ? 'is-filled' : ''}" data-position="${position}">
          <div class="ap-slot-label">Attacker ${position + 1}</div>
          <div class="ap-slot-player ${filled ? '' : 'is-empty'}" data-action="pick-player" data-position="${position}">
            ${filled ? `
              <img class="ap-avatar" src="${avatarUrl(slot.player)}" alt="">
              <span class="ap-slot-name">${escapeHtml(slot.player.username)}</span>
              ${slot.player.storedMight ? `<span class="ap-slot-stored-might">${escapeHtml(formatMight(slot.player.storedMight))}</span>` : ''}
            ` : `<span>+ Select Player</span>`}
          </div>
          <div class="ap-slot-inputs">
            <div class="ap-input-group">
              <label>Opponent Might</label>
              <input type="text" class="ap-input" data-field="opponentMight" data-position="${position}"
                     value="${escapeHtml(slot?.opponentMight || '')}" ${filled ? '' : 'disabled'} placeholder="e.g. 4.2k">
            </div>
          </div>
          ${filled ? `<button class="ap-slot-remove" data-action="remove-slot" data-position="${position}">
            <i class="bi bi-trash3"></i> Remove
          </button>` : ''}
        </div>
      `;
    }
    el.slots.innerHTML = html;
  }

  // ---------- Render backups ----------
  function renderBackups() {
    if (!state.plan) return;
    const { backups } = state.plan;
    if (!backups.length) {
      el.backups.innerHTML = `<span class="ap-empty-hint">No backup players added yet.</span>`;
      return;
    }
    el.backups.innerHTML = backups.map(b => `
      <div class="ap-backup-chip" data-backup-id="${b.backupId}">
        <img class="ap-avatar" src="${avatarUrl(b.player)}" alt="">
        <span class="ap-slot-name">${escapeHtml(b.player.username)}</span>
        <button class="ap-backup-remove" data-action="remove-backup" data-backup-id="${b.backupId}">
          <i class="bi bi-x-lg"></i>
        </button>
      </div>
    `).join('');
  }

  // ---------- Render table ----------
  function renderTable() {
    if (!state.plan) return;
    const filled = state.plan.slots.filter(s => s.player);
    if (!filled.length) {
      el.tableBody.innerHTML = `<tr><td colspan="3" class="ap-empty-hint">No attackers assigned yet.</td></tr>`;
    } else {
      el.tableBody.innerHTML = filled.map(s => `
        <tr>
          <td>${s.position + 1}</td>
          <td>
            <div class="ap-table-player">
              <img class="ap-avatar" src="${avatarUrl(s.player)}" alt="">
              <span>${escapeHtml(s.player.username)}</span>
            </div>
          </td>
          <td>${escapeHtml(s.opponentMight || '—')}</td>
        </tr>
      `).join('');
    }
    el.tableBackupsList.innerHTML = state.plan.backups.length
      ? state.plan.backups.map(b => `<li>${escapeHtml(b.player.username)}</li>`).join('')
      : `<li class="ap-empty-hint">None</li>`;
  }

  // ---------- Export / Preview ----------
  function buildExportText() {
    if (!state.plan) return '';
    const { building, slots, backups } = state.plan;
    const mode = state.exportMode;
    const includeHeader = state.includeBackupHeader;

    const playerMap = new Map();
    const order = [];

    slots.forEach(s => {
      if (!s.player) return;
      const id = s.player.discordId;
      if (!playerMap.has(id)) {
        playerMap.set(id, {
          player: s.player,
          opponentMights: []
        });
        order.push(id);
      }
      if (s.opponentMight) {
        playerMap.get(id).opponentMights.push(s.opponentMight);
      }
    });

    let lines = [`## ${building.name}`, ''];
    order.forEach(id => {
      const entry = playerMap.get(id);
      if (!entry) return;
      const player = entry.player;
      const mights = entry.opponentMights;
      const displayName = mode === 'mention' ? `<@${player.discordId}>` : player.username;
      let line = displayName;
      if (mights.length) {
        line += ' ' + mights.join(' & ');
        if (mights.length > 1) {
          line += ` (${mights.length} Attacks)`;
        }
      }
      lines.push(line);
    });

    if (backups.length) {
      lines.push('');
      lines.push(includeHeader ? `## Backups ${building.name}` : '## Backups');
      lines.push('');
      backups.forEach(b => {
        const displayName = mode === 'mention' ? `<@${b.player.discordId}>` : b.player.username;
        lines.push(displayName);
      });
    }

    return lines.join('\n');
  }

  function renderPreview() {
    if (!state.plan) {
      el.previewContainer.innerHTML = '<p class="text-muted">No plan loaded.</p>';
      return;
    }
    const { building, slots, backups } = state.plan;
    const mode = state.exportMode;

    const playerMap = new Map();
    const order = [];
    slots.forEach(s => {
      if (!s.player) return;
      const id = s.player.discordId;
      if (!playerMap.has(id)) {
        playerMap.set(id, {
          player: s.player,
          opponentMights: []
        });
        order.push(id);
      }
      if (s.opponentMight) {
        playerMap.get(id).opponentMights.push(s.opponentMight);
      }
    });

    let html = `<div class="ap-preview-discord">`;
    html += `<div class="ap-preview-building">🏰 ${escapeHtml(building.name)}</div>`;
    if (order.length === 0) {
      html += `<div class="ap-preview-empty">No attackers assigned.</div>`;
    } else {
      order.forEach(id => {
        const entry = playerMap.get(id);
        if (!entry) return;
        const player = entry.player;
        const mights = entry.opponentMights;
        const displayName = mode === 'mention' ? `<@${player.discordId}>` : player.username;
        html += `<div class="ap-preview-player">`;
        html += `<img src="${avatarUrl(player)}" class="ap-preview-avatar" alt="">`;
        html += `<div class="ap-preview-info">`;
        html += `<div class="ap-preview-name">${escapeHtml(displayName)}</div>`;
        html += `<div class="ap-preview-mights">`;
        if (mights.length) {
          html += `<span class="ap-preview-label">Opponent Might:</span>`;
          html += `<span class="ap-preview-values">${mights.map(m => escapeHtml(m)).join(' • ')}</span>`;
          if (mights.length > 1) {
            html += `<span class="ap-preview-count">${mights.length} Attacks</span>`;
          }
        } else {
          html += `<span class="ap-preview-label">No opponent might set.</span>`;
        }
        html += `</div></div></div>`;
      });
    }
    if (backups.length) {
      html += `<div class="ap-preview-backups">`;
      html += `<div class="ap-preview-backup-label">🔁 Backups</div>`;
      backups.forEach(b => {
        const displayName = mode === 'mention' ? `<@${b.player.discordId}>` : b.player.username;
        html += `<div class="ap-preview-backup">${escapeHtml(displayName)}</div>`;
      });
      html += `</div>`;
    }
    html += `</div>`;
    el.previewContainer.innerHTML = html;
  }

  // ---------- Copy ----------
  el.copyBtn.addEventListener('click', async () => {
    const text = buildExportText();
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied to clipboard', 'success');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast('Copied to clipboard', 'success');
    }
  });

  // ---------- Export mode and backup header ----------
  el.exportModeMention.addEventListener('change', function() {
    if (this.checked) state.exportMode = 'mention';
    renderAll();
  });
  el.exportModeUsername.addEventListener('change', function() {
    if (this.checked) state.exportMode = 'username';
    renderAll();
  });
  el.includeBackupHeader.addEventListener('change', function() {
    state.includeBackupHeader = this.checked;
    renderAll();
  });

  // ---------- Slot interactions ----------
  el.slots.addEventListener('click', function(e) {
    const pickTarget = e.target.closest('[data-action="pick-player"]');
    if (pickTarget) {
      openPlayerModal({ type: 'slot', position: Number(pickTarget.dataset.position) });
      return;
    }
    const removeTarget = e.target.closest('[data-action="remove-slot"]');
    if (removeTarget) {
      removeSlot(Number(removeTarget.dataset.position));
    }
  });

  el.slots.addEventListener('input', function(e) {
    const input = e.target.closest('.ap-input');
    if (!input) return;
    const position = Number(input.dataset.position);
    const field = input.dataset.field;
    const slot = slotByPosition(position);
    if (!slot) return;
    if (field === 'opponentMight') {
      slot.opponentMight = input.value;
    }
    renderPreview();
    renderTable();
    debouncedSave(`slot-${position}`, () => saveSlot(position));
  });

  async function saveSlot(position) {
    const slot = slotByPosition(position);
    if (!slot || !slot.player) return;
    try {
      const plan = await api('', {
        method: 'PUT',
        body: { buildingId: state.plan.building.id, position, opponentMight: slot.opponentMight }
      });
      state.plan = plan;
      renderPreview();
      renderTable();
      updateFilledCount();
      updateBuildingDropdown();
      state.playersNeedRefresh = true;
      if (state.isModalOpen) {
        refreshPlayerModalIfOpen();
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function removeSlot(position) {
    try {
      const plan = await api(`/${state.plan.building.id}/${position}`, { method: 'DELETE' });
      state.plan = plan;
      renderAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // ---------- Backups ----------
  el.addBackupBtn.addEventListener('click', () => openPlayerModal({ type: 'backup' }));

  el.backups.addEventListener('click', function(e) {
    const btn = e.target.closest('[data-action="remove-backup"]');
    if (!btn) return;
    const backupId = Number(btn.dataset.backupId);
    console.log('[Attack Plans] Removing backup ID:', backupId);
    removeBackup(backupId);
  });

  async function addBackup(userId) {
    try {
      const result = await api('/backups', {
        method: 'POST',
        body: { buildingId: state.plan.building.id, userId }
      });
      if (result && result.building && result.slots) {
        state.plan = result;
        renderAll();
      } else {
        await reloadPlan();
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function removeBackup(backupId) {
    try {
      const result = await api(`/backups/${backupId}`, { method: 'DELETE' });
      console.log('[Attack Plans] DELETE /backups response:', result);
      if (result && result.building && result.slots) {
        state.plan = result;
        renderAll();
      } else {
        await reloadPlan();
      }
    } catch (err) {
      console.error('[Attack Plans] Error removing backup:', err);
      showToast(err.message, 'error');
    }
  }

  // ---------- Player modal (refreshed on open) ----------
  function attachModalListeners() {
    el.modalClose.addEventListener('click', closePlayerModal);
    el.modalOverlay.addEventListener('click', (e) => {
      if (e.target === el.modalOverlay) closePlayerModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.isModalOpen) closePlayerModal();
    });

    let searchTimer = null;
    el.modalSearch.addEventListener('input', function(e) {
      clearTimeout(searchTimer);
      const q = this.value;
      searchTimer = setTimeout(() => filterPlayers(q), 150);
    });

    el.modalResults.addEventListener('click', function(e) {
      const item = e.target.closest('.ap-player-result');
      if (!item) return;
      const userId = item.dataset.userId;
      if (state.plan.slots.some(s => s.player && s.player.userId == userId)) {
        showToast('Player already assigned to this building.', 'warning');
        return;
      }
      selectPlayer(userId);
    });

    el.modalResults.addEventListener('keydown', function(e) {
      const items = el.modalResults.querySelectorAll('.ap-player-result:not([data-disabled="true"])');
      if (!items.length) return;
      let idx = state.selectedIndex;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        idx = (idx + 1) % items.length;
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        idx = (idx - 1 + items.length) % items.length;
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const selected = items[idx];
        if (selected) {
          const userId = selected.dataset.userId;
          selectPlayer(userId);
        }
        return;
      } else {
        return;
      }
      state.selectedIndex = idx;
      items.forEach((el, i) => {
        el.tabIndex = i === idx ? 0 : -1;
        if (i === idx) el.focus();
      });
    });
  }

  function openPlayerModal(target) {
    state.modalTarget = target;
    state.isModalOpen = true;
    el.modalOverlay.hidden = false;
    el.modalSearch.value = '';
    el.modalResults.innerHTML = '';
    state.selectedIndex = -1;
    document.body.style.overflow = 'hidden';

    // Always reload players if cache is stale or empty
    if (state.playersNeedRefresh || state.allPlayers.length === 0) {
      state.playersNeedRefresh = false;
      showLoadingSkeletons();
      loadAllPlayers().then(() => {
        filterPlayers('');
      }).catch(err => {
        showToast(err.message, 'error');
        el.modalResults.innerHTML = `<div class="ap-empty-state"><i class="bi bi-exclamation-triangle"></i><p>Failed to load players.</p></div>`;
      });
    } else {
      filterPlayers('');
    }
    setTimeout(() => el.modalSearch.focus(), 100);
  }

  function closePlayerModal() {
    state.isModalOpen = false;
    el.modalOverlay.hidden = true;
    state.modalTarget = null;
    state.selectedIndex = -1;
    document.body.style.overflow = '';
  }

  async function loadAllPlayers() {
    const data = await api('/players?q=');
    state.allPlayers = data.players;
    state.playersNeedRefresh = false;
  }

  function showLoadingSkeletons() {
    const skeletons = Array.from({ length: 5 }, () => `
      <div class="ap-skeleton">
        <div class="ap-skeleton-avatar"></div>
        <div style="flex:1; display:flex; flex-direction:column; gap:6px;">
          <div class="ap-skeleton-line"></div>
          <div class="ap-skeleton-line" style="width:40%;"></div>
        </div>
      </div>
    `).join('');
    el.modalResults.innerHTML = skeletons;
  }

  function filterPlayers(query) {
    const q = query.trim().toLowerCase();
    let filtered = state.allPlayers;
    if (q) {
      filtered = state.allPlayers.filter(p =>
        p.username.toLowerCase().includes(q) ||
        (p.discordId && p.discordId.includes(q)) ||
        (p.storedMight && p.storedMight.toLowerCase().includes(q))
      );
    }
    state.filteredPlayers = filtered;
    renderPlayerResults(filtered);
  }

  function renderPlayerResults(players) {
    if (!players.length) {
      el.modalResults.innerHTML = `
        <div class="ap-empty-state">
          <i class="bi bi-search"></i>
          <p>No Players Found</p>
          <p class="ap-empty-sub">Try another search.</p>
        </div>
      `;
      return;
    }

    const assignedUserIds = state.plan.slots.filter(s => s.player).map(s => s.player.userId);

    const items = players.map(p => {
      const assigned = assignedUserIds.includes(p.userId);
      const attackAssignments = p.attackAssignments || [];
      const backupAssignments = p.backupAssignments || [];

      let assignmentsHtml = '';
      if (attackAssignments.length || backupAssignments.length) {
        if (attackAssignments.length) {
          assignmentsHtml += `<div class="ap-assignment-group"><span class="ap-badge-attack">ATTACKING</span> ${attackAssignments.map(name => `<span class="ap-building-name">${escapeHtml(name)}</span>`).join(', ')}</div>`;
        }
        if (backupAssignments.length) {
          assignmentsHtml += `<div class="ap-assignment-group"><span class="ap-badge-backup">BACKUP</span> ${backupAssignments.map(name => `<span class="ap-building-name">${escapeHtml(name)}</span>`).join(', ')}</div>`;
        }
      } else {
        assignmentsHtml = `<div class="ap-assignment-group" style="color:var(--text-muted);">No current assignments</div>`;
      }

      return `
        <li class="ap-player-result" data-user-id="${p.userId}" data-disabled="${assigned}" tabindex="0" role="option">
          <img class="ap-avatar" src="${avatarUrl(p)}" alt="">
          <div class="ap-info">
            <div>
              <span class="ap-slot-name">${escapeHtml(p.username)}</span>
              ${p.storedMight ? `<span class="ap-slot-stored-might">${escapeHtml(formatMight(p.storedMight))}</span>` : ''}
            </div>
            <div class="ap-discord-id">${p.discordId ? `ID: ${escapeHtml(p.discordId)}` : ''}</div>
            ${assignmentsHtml}
          </div>
          ${assigned ? `<span class="ap-assigned-badge">Assigned</span>` : `<button class="ap-select-btn">Select</button>`}
        </li>
      `;
    });

    el.modalResults.innerHTML = items.join('');
  }

  async function selectPlayer(userId) {
    const target = state.modalTarget;
    if (!target) return;
    if (state.plan.slots.some(s => s.player && s.player.userId == userId)) {
      showToast('Player already assigned to this building.', 'warning');
      closePlayerModal();
      return;
    }
    closePlayerModal();
    if (target.type === 'backup') {
      await addBackup(userId);
    } else if (target.type === 'slot') {
      await pickPlayerForSlot(target.position, userId);
    }
  }

  async function pickPlayerForSlot(position, userId) {
    const found = state.allPlayers.find(p => p.userId == userId);
    const ourMight = found?.storedMight || '';
    try {
      const plan = await api('', {
        method: 'POST',
        body: {
          buildingId: state.plan.building.id,
          position,
          userId,
          ourMight: '',
          opponentMight: slotByPosition(position)?.opponentMight || ''
        }
      });
      state.plan = plan;
      renderAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function refreshPlayerModalIfOpen() {
    if (state.isModalOpen) {
      state.playersNeedRefresh = true;
      await loadAllPlayers();
      filterPlayers(el.modalSearch.value);
    }
  }

  attachModalListeners();

  // ---------- Debounce ----------
  function debouncedSave(key, fn, delay = 500) {
    clearTimeout(saveTimers.get(key));
    saveTimers.set(key, setTimeout(fn, delay));
  }

  // ---------- Clear All ----------
  el.clearAllBtn.addEventListener('click', () => {
    el.clearModal.hidden = false;
    el.clearConfirmInput.value = '';
    el.clearDeleteBtn.disabled = true;
    el.clearLoading.style.display = 'none';
    el.clearError.style.display = 'none';
    document.body.style.overflow = 'hidden';
    el.clearConfirmInput.focus();
  });

  function closeClearModal() {
    el.clearModal.hidden = true;
    document.body.style.overflow = '';
  }

  el.clearModalClose.addEventListener('click', closeClearModal);
  el.clearCancel.addEventListener('click', closeClearModal);
  el.clearModal.addEventListener('click', (e) => {
    if (e.target === el.clearModal) closeClearModal();
  });

  el.clearConfirmInput.addEventListener('input', () => {
    el.clearDeleteBtn.disabled = el.clearConfirmInput.value !== 'CONFIRM';
  });

  el.clearDeleteBtn.addEventListener('click', async () => {
    if (el.clearDeleteBtn.disabled || state.isClearing) return;
    state.isClearing = true;
    el.clearDeleteBtn.disabled = true;
    el.clearLoading.style.display = 'block';
    el.clearError.style.display = 'none';

    try {
      await api('/clear', { method: 'POST' });
      showToast('Attack Planning has been cleared successfully.', 'success');
      closeClearModal();
      await loadBuildings();
      if (state.isModalOpen) {
        await loadAllPlayers();
        filterPlayers(el.modalSearch.value);
      }
    } catch (err) {
      el.clearError.textContent = err.message || 'Failed to clear attack planning.';
      el.clearError.style.display = 'block';
      showToast(err.message, 'error');
    } finally {
      state.isClearing = false;
      el.clearLoading.style.display = 'none';
      el.clearDeleteBtn.disabled = false;
    }
  });

  // ---------- Init ----------
  loadBuildings();

  // Defaults
  el.exportModeMention.checked = true;
  state.exportMode = 'mention';
  el.includeBackupHeader.checked = true;
  state.includeBackupHeader = true;

  window.__attackPlans = { state, renderAll, loadBuildings };
})();