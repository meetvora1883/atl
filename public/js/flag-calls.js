// ============================================================
// FLAG CALLS — CLIENT (final, with Pickr fix)
// ============================================================
(function() {
  'use strict';

  // ---- CONFIG ----
  const API_BASE = '/api/warboard/flags';
  let csrfToken = window.__CSRF_TOKEN__ || '';

  // ---- STATE ----
  const state = {
    messages: [],
    currentEditId: null,
    currentButtons: [],
    currentVotes: [],
    loadingForm: false,
    originalEditorState: null,
    unsaved: false,
    modalOpen: false,
    dropdowns: {
      channel: null,
      guild: null,
      statusFilter: null,
      channelFilter: null,
      mobileStatusFilter: null,
      mobileChannelFilter: null,
      sort: null,
    },
    loading: false,
    channelPermissions: {},
    syncInterval: null,
    resultsInterval: null,
    pickrInstance: null,
    pickrColor: '#2ecc71',
    isSaving: false,
    sortableInstance: null,
    longPressData: null,
    customGhost: null,
    ghostOffsetX: 0,
    ghostOffsetY: 0,
    ghostListenersAttached: false,
    emojiPickerInstance: null,
  };

  // ---- HELPERS ----
  function apiFetch(path, options) {
    options = options || {};
    const url = API_BASE + path;
    return fetch(url, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-csrf-token': csrfToken,
        ...(options.headers || {}),
      },
      credentials: 'include',
      body: options.body || undefined,
    })
      .then(res => res.text())
      .then(text => {
        let data;
        try { data = JSON.parse(text); } catch (e) { throw new Error('Invalid JSON'); }
        if (!data.ok) throw new Error(data.message || 'API error');
        return data;
      });
  }

  function showConfirm(title, message, options = {}) {
    return new Promise((resolve) => {
      const modal = document.getElementById('confirmModal');
      document.getElementById('confirmTitle').textContent = title;
      document.getElementById('confirmMessage').textContent = message;
      const okBtn = document.getElementById('confirmOkBtn');
      const typeWrap = document.getElementById('confirmTypeWrap');
      const typeInput = document.getElementById('confirmTypeInput');
      const expectedWord = document.getElementById('confirmExpectedWord');
      const requiredText = options.requireConfirmText || null;

      okBtn.textContent = options.confirmText || 'Confirm';

      if (typeWrap && typeInput) {
        if (requiredText) {
          if (expectedWord) expectedWord.textContent = requiredText;
          typeInput.value = '';
          typeInput.placeholder = requiredText;
          typeWrap.style.display = 'block';
          okBtn.disabled = true;
          okBtn.style.opacity = '0.5';
          okBtn.style.cursor = 'not-allowed';
          typeInput.oninput = () => {
            const matched = typeInput.value.trim() === requiredText;
            okBtn.disabled = !matched;
            okBtn.style.opacity = matched ? '1' : '0.5';
            okBtn.style.cursor = matched ? 'pointer' : 'not-allowed';
          };
          setTimeout(() => typeInput.focus(), 50);
        } else {
          typeWrap.style.display = 'none';
          typeInput.oninput = null;
          okBtn.disabled = false;
          okBtn.style.opacity = '1';
          okBtn.style.cursor = 'pointer';
        }
      }

      modal.classList.add('open');
      lockBodyScroll();
      const close = () => {
        modal.classList.remove('open');
        unlockBodyScroll();
        resolve(false);
      };
      okBtn.onclick = () => {
        if (requiredText && typeInput && typeInput.value.trim() !== requiredText) return;
        modal.classList.remove('open');
        unlockBodyScroll();
        resolve(true);
      };
      modal.querySelector('.close-btn').onclick = close;
      modal.querySelector('.btn-ghost').onclick = close;
      modal.onclick = (e) => { if (e.target === modal) close(); };
    });
  }

  function debounce(fn, delay) {
    let timer = null;
    return function(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  function getChannelName(id) {
    if (!window.discordChannels) return null;
    const ch = window.discordChannels.find(c => c.id === id);
    return ch ? ch.name : null;
  }

  function getDisplayName(vote) {
    if (vote.nickname) return vote.nickname;
    if (vote.global_name) return vote.global_name;
    return vote.username || vote.discord_id;
  }

  function normalizeColor(hex) {
    if (!hex) return '#2ecc71';
    let c = hex.replace(/^#/, '');
    if (c.length === 8) c = c.substring(0, 6);
    if (c.length === 3) c = c.split('').map(ch => ch + ch).join('');
    if (c.length === 6 && /^[0-9a-f]{6}$/i.test(c)) {
      return '#' + c;
    }
    return '#2ecc71';
  }

  // ---- TOAST ----
  function showToast(type, title, message) {
    const container = document.querySelector('.toast-container') || (() => {
      const div = document.createElement('div');
      div.className = 'toast-container';
      document.body.appendChild(div);
      return div;
    })();
    const toast = document.createElement('div');
    toast.className = 'toast';
    const icon = type === 'success' ? '✅' : type === 'error' ? '❌' : type === 'warning' ? '⚠️' : 'ℹ️';
    toast.innerHTML = `
      <span>${icon}</span>
      <div><strong>${title}</strong><br><span style="font-size:0.85rem;">${message}</span></div>
      <button class="toast-close">&times;</button>
    `;
    container.appendChild(toast);
    setTimeout(() => toast.classList.add('show'), 10);
    toast.querySelector('.toast-close').onclick = () => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); };
    setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, 4000);
  }
  window.showToast = showToast;

  // ---- BODY SCROLL LOCK ----
  let bodyScrollLocks = 0;

  function lockBodyScroll() {
    bodyScrollLocks++;
    if (bodyScrollLocks > 1) return;
    document.documentElement.classList.add('modal-open');
    document.body.classList.add('modal-open');
  }

  function unlockBodyScroll() {
    bodyScrollLocks = Math.max(0, bodyScrollLocks - 1);
    if (bodyScrollLocks !== 0) return;
    document.documentElement.classList.remove('modal-open');
    document.body.classList.remove('modal-open');
  }

  // ---- EDITOR STATE ----
  function buildEditorState() {
    return JSON.stringify({
      form: {
        title: document.getElementById('msgTitle').value,
        description: document.getElementById('msgDescription').value,
        footer: document.getElementById('msgFooter').value,
        embedColor: normalizeColor(document.getElementById('msgColorPicker').value),
        channelId: state.dropdowns.channel ? state.dropdowns.channel.getValue() || null : null,
        guildId: state.dropdowns.guild ? state.dropdowns.guild.getValue() || null : null,
        locked: document.getElementById('msgLocked').checked,
      },
      buttons: state.currentButtons.map(b => ({
        id: b.id,
        label: b.label,
        emoji: b.emoji,
        style: b.style,
        value: b.value,
      })),
    });
  }

  function hasChanges() {
    if (state.loadingForm) return false;
    if (!state.originalEditorState) return false;
    return buildEditorState() !== state.originalEditorState;
  }

  function updateUnsavedState() {
    if (state.loadingForm) return;
    state.unsaved = hasChanges();
    const el = document.getElementById('unsavedIndicator');
    if (el) el.style.display = state.unsaved ? 'flex' : 'none';
  }

  // ---- PICKR (fixed: change only updates preview, not value) ----
  function initPickr(initialColor) {
    if (state.pickrInstance) {
      const normalized = normalizeColor(initialColor || '#2ecc71');
      state.pickrInstance.setColor(normalized);
      state.pickrColor = normalized;
      document.getElementById('msgColorPicker').value = normalized;
      document.getElementById('msgColorSwatch').style.background = normalized;
      return;
    }

    const container = document.getElementById('pickrContainer');
    if (!container) return;
    container.innerHTML = '<div id="pickrElement"></div>';
    const el = document.getElementById('pickrElement');

    if (typeof Pickr === 'undefined') {
      console.warn('Pickr not loaded. Using native input fallback.');
      const hiddenInput = document.getElementById('msgColorPicker');
      if (hiddenInput) {
        hiddenInput.style.display = 'inline-block';
        hiddenInput.type = 'color';
        hiddenInput.addEventListener('input', function() {
          const val = normalizeColor(this.value);
          document.getElementById('msgColorPicker').value = val;
          document.getElementById('msgColorSwatch').style.background = val;
          updatePreview();
          updateUnsavedState();
        });
      }
      return;
    }

    const pickr = Pickr.create({
      el: el,
      theme: 'monolith',
      default: initialColor || '#2ecc71',
      swatches: [
        '#5865F2', '#57F287', '#ED4245', '#FEE75C', '#EB459E',
        '#00D4FF', '#3B82F6', '#8B5CF6', '#F59E0B', '#EF4444', '#10B981',
        '#2ECC71', '#E74C3C', '#3498DB', '#F1C40F'
      ],
      components: {
        preview: true,
        opacity: false,
        hue: true,
        interaction: {
          hex: true,
          rgba: true,
          hsla: true,
          hsva: true,
          input: true,
          clear: false,
          save: true,
          cancel: true,
        }
      },
      i18n: {
        'btn:save': 'Save',
        'btn:cancel': 'Cancel'
      },
      closeOnSet: false,
      closeOnCancel: false,
      closeOnClickOutside: false,
      showAlways: false,
    });

    // ---- Only update preview, not the actual form value ----
    pickr.on('change', (color, instance) => {
      const hex = color ? color.toHEXA().toString() : '#2ecc71';
      const normalized = normalizeColor(hex);
      // Update the swatch and preview, but do NOT change the hidden input value
      // We only show the preview; the actual value is committed on 'save'
      document.getElementById('msgColorSwatch').style.background = normalized;
      // Update preview embed color
      document.getElementById('previewEmbed').style.borderLeftColor = normalized;
    });

    pickr.on('save', (color, instance) => {
      const hex = color ? color.toHEXA().toString() : '#2ecc71';
      const normalized = normalizeColor(hex);
      state.pickrColor = normalized;
      // Commit the value to the hidden input and swatch
      document.getElementById('msgColorPicker').value = normalized;
      document.getElementById('msgColorSwatch').style.background = normalized;
      // Update preview fully
      updatePreview();
      updateUnsavedState();
      instance.hide();
      unlockBodyScroll();
    });

    pickr.on('cancel', (instance) => {
      // Revert to the last committed color (state.pickrColor)
      const original = state.pickrColor || '#2ecc71';
      // Set the picker back, but prevent it from firing change events that would alter preview
      instance.setColor(original, true); // silent = true to avoid change event
      document.getElementById('msgColorPicker').value = original;
      document.getElementById('msgColorSwatch').style.background = original;
      updatePreview();
      updateUnsavedState();
      instance.hide();
      unlockBodyScroll();
    });

    pickr.on('show', () => { lockBodyScroll(); });
    pickr.on('hide', () => { unlockBodyScroll(); });

    state.pickrInstance = pickr;
    const normalized = normalizeColor(initialColor || '#2ecc71');
    pickr.setColor(normalized);
    state.pickrColor = normalized;
    document.getElementById('msgColorPicker').value = normalized;
    document.getElementById('msgColorSwatch').style.background = normalized;

    const swatch = document.getElementById('msgColorSwatch');
    swatch.addEventListener('click', function() {
      if (!state.pickrInstance) return;
      // Set the picker to the current committed color before showing
      state.pickrInstance.setColor(state.pickrColor, true); // silent
      state.pickrInstance.show();

      requestAnimationFrame(() => {
        const app = document.querySelector('.pcr-app.visible');
        if (!app) return;
        const rect = swatch.getBoundingClientRect();
        const isMobile = window.innerWidth < 768;
        if (isMobile) {
          app.style.position = 'fixed';
          app.style.left = '0';
          app.style.right = '0';
          app.style.bottom = '0';
          app.style.top = 'auto';
          app.style.width = '100%';
          app.style.maxWidth = 'none';
          app.style.borderRadius = '20px 20px 0 0';
          app.style.transform = 'none';
          app.style.zIndex = '100000';
        } else {
          app.style.position = 'fixed';
          app.style.left = rect.left + 'px';
          app.style.top = (rect.bottom + 10) + 'px';
          app.style.transform = 'none';
          app.style.zIndex = '100000';
          app.style.width = 'auto';
          app.style.maxWidth = '380px';
          app.style.borderRadius = '12px';
        }
      });
    });
  }

  function destroyPickr() {
    if (state.pickrInstance) {
      state.pickrInstance.hide();
      unlockBodyScroll();
    }
  }

  // ---- SAVE ----
  function saveMessageAndClose() {
    if (state.isSaving) return;
    const id = document.getElementById('editMessageId').value;
    const data = {
      title: document.getElementById('msgTitle').value,
      description: document.getElementById('msgDescription').value,
      footer: document.getElementById('msgFooter').value,
      embedColor: normalizeColor(document.getElementById('msgColorPicker').value),
      channelId: state.dropdowns.channel ? state.dropdowns.channel.getValue() || null : null,
      guildId: state.dropdowns.guild ? state.dropdowns.guild.getValue() || null : null,
      locked: document.getElementById('msgLocked').checked,
    };

    if (!data.title) {
      showToast('warning', 'Title required', 'Please enter a title.');
      return;
    }
    if (!data.channelId) {
      showToast('warning', 'Channel required', 'Please select a channel.');
      return;
    }

    const method = id ? 'PUT' : 'POST';
    const url = id ? '/messages/' + id : '/messages';

    state.isSaving = true;
    const saveBtn = document.getElementById('saveMessageBtn');
    const originalText = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner"></span> Saving…';

    apiFetch(url, { method, body: JSON.stringify(data) })
      .then(res => {
        const newId = res.message?.id || id;
        const savedData = res.message || { ...data, id: newId };
        const existing = state.messages.find(m => m.id === newId);
        if (existing) {
          Object.assign(existing, savedData);
          existing.embedColor = normalizeColor(savedData.embedColor || '#2ecc71');
        } else {
          state.messages.push(savedData);
        }
        const buttonIds = state.currentButtons.map(b => b.id);
        if (buttonIds.length) {
          return apiFetch('/buttons/reorder', {
            method: 'POST',
            body: JSON.stringify({ messageId: newId, buttonIds: buttonIds }),
          }).then(() => newId);
        }
        return newId;
      })
      .then(newId => {
        // Refresh to get server-side normalized data, then snapshot
        return refreshCurrentMessage(newId).then(() => newId);
      })
      .then(newId => {
        // Take snapshot after refresh
        state.originalEditorState = buildEditorState();
        state.unsaved = false;
        document.getElementById('unsavedIndicator').style.display = 'none';
        state.pickrColor = normalizeColor(data.embedColor || '#2ecc71');
        if (state.pickrInstance) {
          state.pickrInstance.setColor(state.pickrColor, true);
        }
        showToast('success', 'Saved', 'Flag call saved successfully.');
        reallyCloseModal();
        renderMessages();
        updateStats();
      })
      .catch(err => {
        showToast('error', 'Save failed', err.message);
      })
      .finally(() => {
        state.isSaving = false;
        saveBtn.disabled = false;
        saveBtn.innerHTML = originalText;
        setTimeout(() => {
          saveBtn.disabled = false;
        }, 300);
      });
  }

  // ---- SEND TO DISCORD ----
  function sendToDiscord() {
    const id = document.getElementById('editMessageId').value;
    if (!id) {
      showToast('warning', 'No message', 'Please save the message first.');
      return;
    }
    if (state.currentButtons.length === 0) {
      showToast('warning', 'No buttons', 'Add at least one button before sending to Discord.');
      return;
    }
    sendMessage(id);
  }

  // ---- LOAD / REFRESH ----
  function loadMessages() {
    if (state.loading) return Promise.resolve();
    state.loading = true;
    return apiFetch('/messages')
      .then(data => {
        state.messages = data.messages || [];
        renderMessages();
        updateStats();
      })
      .catch(err => {
        showToast('error', 'Failed to load', err.message);
        console.error('loadMessages error:', err);
      })
      .finally(() => { state.loading = false; });
  }

  function loadChannels() {
    return apiFetch('/channels')
      .then(data => {
        window.discordChannels = data.channels || [];
        state.channelPermissions = {};
        window.discordChannels.forEach(c => {
          state.channelPermissions[c.id] = { canSend: c.canSend, missing: c.missing || [] };
        });
        const channelItems = [
          { label: 'All Channels', value: 'all' },
          ...window.discordChannels.map(c => ({
            label: '#' + c.name + (c.canSend ? ' ✅' : ' ❌'),
            value: c.id,
            data: { canSend: c.canSend, missing: c.missing },
          })),
        ];
        if (state.dropdowns.channel) state.dropdowns.channel.setItems(channelItems);
        if (state.dropdowns.channelFilter) state.dropdowns.channelFilter.setItems(channelItems);
        if (state.dropdowns.mobileChannelFilter) state.dropdowns.mobileChannelFilter.setItems(channelItems);
        return window.discordChannels;
      })
      .catch(err => {
        showToast('error', 'Failed to load channels', err.message);
        console.error('loadChannels error:', err);
        return [];
      });
  }

  function refreshCurrentMessage(id) {
    if (!id) id = document.getElementById('editMessageId').value;
    if (!id) return Promise.resolve();
    return Promise.all([
      apiFetch('/messages/' + id + '/buttons'),
      apiFetch('/messages/' + id + '/votes'),
    ]).then(([buttonsData, votesData]) => {
      state.currentButtons = buttonsData.buttons.map(b => ({ ...b }));
      state.currentVotes = votesData.votes || [];
      const msg = state.messages.find(m => m.id === id);
      if (msg) {
        msg.totalVotes = state.currentVotes.length;
        msg.embedColor = normalizeColor(msg.embedColor || '#2ecc71');
      }
      renderButtons();
      renderResultsModal();
      updatePreview();
      updatePreviewStats();
      updateButtonWarning();
    }).catch(err => {
      showToast('error', 'Failed to refresh', err.message);
      console.error('refreshCurrentMessage error:', err);
    });
  }

  // ---- RENDER MESSAGES ----
  function renderMessages() {
    const grid = document.getElementById('messageGrid');
    const empty = document.getElementById('emptyState');
    if (!grid) return;

    const search = document.getElementById('searchInput')?.value.toLowerCase().trim() || '';
    const sortValue = state.dropdowns.sort ? state.dropdowns.sort.getValue() : 'created_at_desc';
    const statusFilter = state.dropdowns.statusFilter ? state.dropdowns.statusFilter.getValue() : 'all';
    const channelFilter = state.dropdowns.channelFilter ? state.dropdowns.channelFilter.getValue() : 'all';

    let filtered = state.messages.filter(msg => {
      if (statusFilter === 'active' && (msg.deleted || msg.locked)) return false;
      if (statusFilter === 'locked' && (!msg.locked || msg.deleted)) return false;
      if (statusFilter === 'deleted' && !msg.deleted) return false;
      if (channelFilter !== 'all' && msg.channelId !== channelFilter) return false;
      if (search && !msg.title.toLowerCase().includes(search)) return false;
      return true;
    });

    filtered.sort((a, b) => {
      switch (sortValue) {
        case 'created_at_desc': return new Date(b.created_at) - new Date(a.created_at);
        case 'created_at_asc': return new Date(a.created_at) - new Date(b.created_at);
        case 'title_asc': return a.title.localeCompare(b.title);
        case 'title_desc': return b.title.localeCompare(a.title);
        case 'votes_desc': return (b.totalVotes || 0) - (a.totalVotes || 0);
        case 'votes_asc': return (a.totalVotes || 0) - (b.totalVotes || 0);
        default: return 0;
      }
    });

    if (!filtered.length) {
      grid.innerHTML = '';
      if (empty) empty.style.display = 'block';
      return;
    }
    if (empty) empty.style.display = 'none';

    let html = '';
    filtered.forEach(msg => {
      const isLocked = !!msg.locked;
      const isDeleted = !!msg.deleted;
      const statusClass = isDeleted ? 'badge-deleted' : (isLocked ? 'badge-locked' : 'badge-active');
      const statusText = isDeleted ? 'Deleted' : (isLocked ? 'Locked' : 'Active');
      const votes = msg.totalVotes || 0;
      const btnCount = (msg.buttons || []).length;
      const synced = msg.runtime && msg.runtime.discord_message_id;
      const syncClass = synced ? 'badge-synced' : (msg.message_id ? 'badge-unsynced' : 'badge-pending');
      const syncText = synced ? '🟢 Synced' : (msg.message_id ? '🔴 Deleted' : '🟡 Not Sent');

      html += `<div class="message-card" data-id="${msg.id}">
        <div class="top">
          <div class="title"><span>🏳</span> ${msg.title || 'Untitled'} <span class="badge ${statusClass}">${statusText}</span></div>
          <span class="badge ${syncClass}">${syncText}</span>
        </div>
        <div class="meta">
          <span><i class="bi bi-hash"></i> ${msg.channelId ? '#' + (getChannelName(msg.channelId) || msg.channelId) : 'No channel'}</span>
          <span><i class="bi bi-clock"></i> ${window.formatRelativeTime ? window.formatRelativeTime(msg.updated_at || msg.created_at) : (msg.updated_at || msg.created_at)}</span>
          <span><i class="bi bi-person"></i> Created by ${msg.created_by || 'System'}</span>
          ${msg.runtime && msg.runtime.discord_message_id ? `<span><i class="bi bi-hash"></i> ${msg.runtime.discord_message_id.slice(0,10)}…</span>` : ''}
        </div>
        <div class="stats">
          <span class="stat"><i class="bi bi-hand-thumbs-up"></i> ${votes} votes</span>
          <span class="stat"><i class="bi bi-grid"></i> ${btnCount} buttons</span>
        </div>
        <div class="actions" onclick="event.stopPropagation();">
          <button class="btn btn-sm btn-ghost" data-action="edit" data-id="${msg.id}"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-sm btn-primary" data-action="send" data-id="${msg.id}"><i class="bi bi-send"></i></button>
          ${!isDeleted ? `<button class="btn btn-sm ${isLocked ? 'btn-success' : 'btn-primary'}" data-action="toggleLock" data-id="${msg.id}"><i class="bi ${isLocked ? 'bi-unlock' : 'bi-lock'}"></i></button>` : ''}
          <button class="btn btn-sm btn-ghost" data-action="results" data-id="${msg.id}" title="View Results"><i class="bi bi-bar-chart"></i></button>
          <button class="btn btn-sm btn-danger" data-action="resetVotes" data-id="${msg.id}" title="Reset Results (remove all votes)"><i class="bi bi-arrow-counterclockwise"></i></button>
          <button class="btn btn-sm btn-ghost" data-action="duplicate" data-id="${msg.id}" title="Duplicate"><i class="bi bi-copy"></i></button>
          <button class="btn btn-sm btn-ghost" data-action="delete" data-id="${msg.id}" title="Delete"><i class="bi bi-trash"></i></button>
        </div>
      </div>`;
    });
    grid.innerHTML = html;

    grid.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', function(e) {
        e.stopPropagation();
        const action = this.dataset.action;
        const id = this.dataset.id;
        switch (action) {
          case 'edit': openEditModal(id); break;
          case 'send': sendMessage(id); break;
          case 'toggleLock': toggleLock(id); break;
          case 'results': viewResultsFromCard(id); break;
          case 'resetVotes': resetVotesForMessage(id); break;
          case 'duplicate': duplicateMessage(id); break;
          case 'delete': deleteMessageCard(id); break;
        }
      });
    });
  }

  // ---- STATS ----
  function updateStats() {
    const total = state.messages.length;
    const active = state.messages.filter(m => !m.deleted && !m.locked).length;
    const locked = state.messages.filter(m => !m.deleted && m.locked).length;
    const deleted = state.messages.filter(m => m.deleted).length;
    const votes = state.messages.reduce((sum, m) => sum + (m.totalVotes || 0), 0);
    document.getElementById('statTotal').textContent = total;
    document.getElementById('statActive').textContent = active;
    document.getElementById('statLocked').textContent = locked;
    document.getElementById('statDeleted').textContent = deleted;
    document.getElementById('statVotes').textContent = votes;
  }

  // ---- EDIT MODAL ----
  async function openEditModal(id) {
    if (state.modalOpen) return;

    state.loadingForm = true;
    state.currentEditId = id || null;
    const modal = document.getElementById('editModal');
    state.modalOpen = true;
    modal.classList.add('open');
    lockBodyScroll();

    const msg = state.messages.find(m => m.id === id);
    let initialColor = '#2ecc71';

    if (id && msg) {
      document.getElementById('editModalTitle').textContent = '✏️ Edit Flag Call';
      document.getElementById('deleteMessageBtn').style.display = 'inline-flex';
      populateEditForm(msg);
      await refreshCurrentMessage(id);
      initialColor = msg.embedColor || '#2ecc71';
    } else {
      document.getElementById('editModalTitle').textContent = '📝 New Flag Call';
      document.getElementById('deleteMessageBtn').style.display = 'none';
      document.getElementById('editMessageId').value = '';
      document.getElementById('msgTitle').value = 'Flag Call Results';
      document.getElementById('msgDescription').value = 'Live voting results…';
      document.getElementById('msgFooter').value = 'Click a button to vote';
      document.getElementById('msgColorPicker').value = '#2ecc71';
      document.getElementById('msgColorSwatch').style.background = '#2ecc71';
      document.getElementById('msgLocked').checked = false;
      if (state.dropdowns.channel) state.dropdowns.channel.setValue('');
      if (state.dropdowns.guild) state.dropdowns.guild.setValue('');
      state.currentButtons = [];
      state.currentVotes = [];
      initialColor = '#2ecc71';
    }

    await loadChannels();
    initPickr(initialColor);
    attachChangeListeners();

    if (state.syncInterval) clearInterval(state.syncInterval);
    state.syncInterval = setInterval(() => {
      if (state.currentEditId) checkSync();
    }, 30000);
    if (state.resultsInterval) clearInterval(state.resultsInterval);

    updateButtonWarning();
    const channelId = document.getElementById('channelDropdown')?.value || '';
    if (channelId) updateChannelPermissionIndicator(channelId);

    const saveBtn = document.getElementById('saveMessageBtn');
    saveBtn.disabled = false;
    saveBtn.innerHTML = '<i class="bi bi-check-lg"></i> Save';

    // Single snapshot after everything loads
    requestAnimationFrame(() => {
      state.originalEditorState = buildEditorState();
      state.loadingForm = false;
      state.unsaved = false;
      document.getElementById('unsavedIndicator').style.display = 'none';
    });
  }

  function populateEditForm(msg) {
    document.getElementById('editMessageId').value = msg.id;
    document.getElementById('msgTitle').value = msg.title || '';
    document.getElementById('msgDescription').value = msg.description || '';
    document.getElementById('msgFooter').value = msg.footer || '';
    const color = normalizeColor(msg.embedColor || '#2ecc71');
    document.getElementById('msgColorPicker').value = color;
    document.getElementById('msgColorSwatch').style.background = color;
    document.getElementById('msgLocked').checked = !!msg.locked;
    if (state.dropdowns.channel) state.dropdowns.channel.setValue(msg.channelId || '');
    if (state.dropdowns.guild) state.dropdowns.guild.setValue(msg.guildId || '');
    updateCounters();
  }

  function updateSyncStatus(msg) {
    const container = document.getElementById('syncStatus');
    const dot = container.querySelector('.dot');
    const text = document.getElementById('syncText');
    const synced = msg.runtime && msg.runtime.discord_message_id;
    if (synced) { dot.className = 'dot online'; text.textContent = 'Synced'; } else if (msg.message_id) { dot.className = 'dot offline'; text.textContent = 'Deleted on Discord'; } else { dot.className = 'dot pending'; text.textContent = 'Not Sent'; }
    container.style.display = 'flex';
  }

  function updateHealthTab(msg) {
    if (!msg) {
      document.getElementById('healthStatus').textContent = '🟡 Not Created';
      document.getElementById('healthGuild').textContent = '—';
      document.getElementById('healthChannel').textContent = '—';
      document.getElementById('healthMessageId').textContent = '—';
      document.getElementById('healthButtons').textContent = '0 / 25';
      document.getElementById('healthVotes').textContent = '0';
      document.getElementById('healthLastSync').textContent = '—';
      document.getElementById('healthBotStatus').textContent = '🟢 Online';
      return;
    }
    const btnCount = (msg.buttons || []).length;
    document.getElementById('healthStatus').textContent = msg.runtime && msg.runtime.discord_message_id ? '🟢 Synced' : '🔴 Not Sent';
    document.getElementById('healthGuild').textContent = msg.guildId || '—';
    document.getElementById('healthChannel').textContent = msg.channelId || '—';
    document.getElementById('healthMessageId').textContent = msg.runtime?.discord_message_id || '—';
    document.getElementById('healthButtons').textContent = btnCount + ' / 25';
    document.getElementById('healthVotes').textContent = msg.totalVotes || 0;
    document.getElementById('healthLastSync').textContent = msg.runtime?.last_sync || '—';
    document.getElementById('healthBotStatus').textContent = '🟢 Online';
  }

  function updateChannelPermissionIndicator(channelId) {
    const perms = state.channelPermissions[channelId];
    const indicator = document.getElementById('permIndicator');
    const text = document.getElementById('permText');
    if (!perms) {
      indicator.className = 'dot yellow';
      text.textContent = 'Unknown channel';
      return;
    }
    if (perms.canSend) {
      indicator.className = 'dot green';
      text.textContent = '✅ Ready to send';
    } else {
      indicator.className = 'dot red';
      text.textContent = '❌ Missing: ' + (perms.missing || []).join(', ');
    }
  }

  let changeListenersAttached = false;

  function attachChangeListeners() {
    if (changeListenersAttached) return;
    changeListenersAttached = true;

    const fields = ['msgTitle', 'msgDescription', 'msgFooter', 'msgColorPicker', 'msgLocked'];
    fields.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', function() {
        if (!state.loadingForm) {
          updateUnsavedState();
          updateCounters();
        }
      });
      if (el.type === 'checkbox') {
        el.addEventListener('change', function() {
          if (!state.loadingForm) {
            updateUnsavedState();
          }
        });
      }
    });

    if (state.dropdowns.channel) {
      const origSelect = state.dropdowns.channel.onSelect;
      state.dropdowns.channel.onSelect = function(value, data) {
        if (origSelect) origSelect(value, data);
        if (!state.loadingForm) {
          updateUnsavedState();
          if (value) updateChannelPermissionIndicator(value);
        }
      };
    }
    if (state.dropdowns.guild) {
      const origSelect = state.dropdowns.guild.onSelect;
      state.dropdowns.guild.onSelect = function(value, data) {
        if (origSelect) origSelect(value, data);
        if (!state.loadingForm) {
          updateUnsavedState();
        }
      };
    }
  }

  function switchTab(tabId) {
    document.querySelectorAll('#editTabs .tab').forEach(t => t.classList.remove('active'));
    document.querySelector(`#editTabs .tab[data-tab="${tabId}"]`).classList.add('active');
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    document.getElementById(tabId).classList.add('active');

    if (tabId === 'tabButtons') {
      const id = document.getElementById('editMessageId').value;
      if (id) {
        refreshCurrentMessage(id);
      }
      updateButtonWarning();
    } else if (tabId === 'tabHealth' && state.currentEditId) {
      const msg = state.messages.find(m => m.id === state.currentEditId);
      if (msg) updateHealthTab(msg);
    } else if (tabId === 'tabPreview') {
      updatePreviewStats();
    }
  }

  document.querySelectorAll('#editTabs .tab').forEach(tab => {
    tab.addEventListener('click', function() { switchTab(this.dataset.tab); });
  });

  function updateCounters() {
    document.getElementById('titleCounter').textContent = document.getElementById('msgTitle').value.length + '/256';
    document.getElementById('descCounter').textContent = document.getElementById('msgDescription').value.length + '/4096';
    document.getElementById('footerCounter').textContent = document.getElementById('msgFooter').value.length + '/2048';
  }

  function updateButtonWarning() {
    const warning = document.getElementById('noMessageWarning');
    const addBtn = document.getElementById('addButtonBtn');
    const msgId = document.getElementById('editMessageId').value;
    if (!msgId) {
      if (warning) warning.style.display = 'block';
      if (addBtn) addBtn.disabled = true;
    } else {
      if (warning) warning.style.display = 'none';
      if (addBtn) addBtn.disabled = false;
    }
    const count = state.currentButtons.length;
    document.getElementById('buttonCount').textContent = count + ' / 25 buttons';
    if (count >= 25 && addBtn) {
      addBtn.disabled = true;
      showToast('warning', 'Button limit', 'Maximum 25 buttons reached.');
    }
  }

  // ---- RENDER BUTTONS ----
  function renderButtons() {
    const container = document.getElementById('buttonEditorList');
    if (!container) return;
    const search = document.getElementById('buttonSearch')?.value.toLowerCase().trim() || '';
    const filtered = state.currentButtons.filter(b => b.label.toLowerCase().includes(search));
    document.getElementById('buttonCount').textContent = filtered.length + ' / 25 buttons';

    if (!filtered.length) {
      container.innerHTML = '<div class="text-muted" style="font-size:0.85rem;padding:8px;">No buttons found.</div>';
      if (state.sortableInstance) {
        state.sortableInstance.destroy();
        state.sortableInstance = null;
      }
      return;
    }

    let html = '';
    filtered.forEach((btn, index) => {
      const styleMap = { 1: 'Primary', 2: 'Secondary', 3: 'Success', 4: 'Danger' };
      const styleClass = ['primary', 'secondary', 'success', 'danger'][btn.style - 1] || 'primary';
      const count = state.currentVotes.filter(v => v.button_id === btn.id).length;
      html += `<div class="button-editor-item" data-id="${btn.id}" data-index="${index}">
        <div class="row-progress-track">
          <div class="row-progress-fill"></div>
        </div>
        <div class="row-bg-fill"></div>
        <div class="sparkle-container"></div>

        <div class="row-content">
          <span class="drag-handle" data-longpress="true">
            <span class="handle-icon">⠿</span>
            <span class="handle-liquid-fill"></span>
            <span class="handle-progress-bar">
              <span class="progress-fill"></span>
            </span>
            <span class="ready-indicator">✓</span>
          </span>
          <span class="btn-info">
            ${btn.emoji ? btn.emoji + ' ' : ''}${btn.label}
            <span class="badge-style">${styleMap[btn.style]}</span>
            <span class="vote-count">${count} votes</span>
          </span>
          <div class="btn-actions">
            <button class="btn btn-sm btn-ghost" data-action="editButton" data-id="${btn.id}">✏️</button>
            <button class="btn btn-sm btn-ghost" data-action="deleteButton" data-id="${btn.id}">×</button>
          </div>
        </div>
      </div>`;
    });
    container.innerHTML = html;

    container.querySelectorAll('[data-action="editButton"]').forEach(btn => {
      btn.addEventListener('click', function(e) {
        e.stopPropagation();
        openButtonModal(this.dataset.id);
      });
    });
    container.querySelectorAll('[data-action="deleteButton"]').forEach(btn => {
      btn.addEventListener('click', function(e) {
        e.stopPropagation();
        deleteButton(this.dataset.id);
      });
    });

    if (typeof Sortable !== 'undefined') {
      if (state.sortableInstance) {
        state.sortableInstance.destroy();
        state.sortableInstance = null;
      }

      const handles = container.querySelectorAll('.drag-handle');
      handles.forEach(handle => {
        handle.removeEventListener('pointerdown', startLongPress);
        handle.removeEventListener('pointerup', cancelLongPress);
        handle.removeEventListener('touchstart', startLongPress);
        handle.removeEventListener('touchend', cancelLongPress);

        handle.addEventListener('pointerdown', startLongPress);
        handle.addEventListener('pointerup', cancelLongPress);
        handle.addEventListener('touchstart', startLongPress);
        handle.addEventListener('touchend', cancelLongPress);
      });

      state.sortableInstance = new Sortable(container, {
        handle: '.drag-handle',
        delay: 2000,
        delayOnTouchOnly: true,
        touchStartThreshold: 100,
        animation: 150,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        forceFallback: true,
        fallbackOnBody: true,
        fallbackTolerance: 0,
        ghostClass: 'sortable-ghost',
        chosenClass: 'sortable-chosen',
        dragClass: 'sortable-drag',
        scroll: true,
        scrollSensitivity: 40,
        scrollSpeed: 12,
        setData: function(dataTransfer, dragEl) {
          dataTransfer.setData('Text', dragEl.dataset.id || '');
        },
        onChoose: function(evt) {
          const item = evt.item;
          if (item) {
            if (!item.classList.contains('long-press-ready')) {
              item.classList.remove('long-press-active');
              item.classList.add('long-press-ready');
              createSparkles(item);
              if (navigator.vibrate) navigator.vibrate(50);
            }
            createCustomGhost(item, evt.originalEvent);
            attachGhostMoveListeners();
          }
          cleanupLongPress(false);
        },
        onEnd: function(evt) {
          removeCustomGhost();
          detachGhostMoveListeners();

          document.querySelectorAll('.button-editor-item').forEach(el => {
            el.classList.remove('long-press-active', 'long-press-ready');
            const liquidFill = el.querySelector('.handle-liquid-fill');
            const progressFill = el.querySelector('.progress-fill');
            const rowProgress = el.querySelector('.row-progress-fill');
            const rowBg = el.querySelector('.row-bg-fill');
            if (liquidFill) liquidFill.style.height = '0%';
            if (progressFill) progressFill.style.width = '0%';
            if (rowProgress) rowProgress.style.width = '0%';
            if (rowBg) rowBg.style.width = '0%';
            const sparkleContainer = el.querySelector('.sparkle-container');
            if (sparkleContainer) sparkleContainer.innerHTML = '';
          });

          const item = evt.item;
          if (item) {
            item.style.opacity = '';
            item.style.visibility = '';
          }
          if (item) {
            item.classList.add('drop-bounce');
            setTimeout(() => {
              item.classList.remove('drop-bounce');
            }, 280);
          }

          if (evt.oldIndex === evt.newIndex) {
            if (!state.loadingForm) updateUnsavedState();
            return;
          }

          const items = evt.from.querySelectorAll('.button-editor-item');
          const newOrder = [];
          items.forEach(el => {
            const id = el.dataset.id;
            if (id) newOrder.push(id);
          });
          const oldButtons = [...state.currentButtons];
          state.currentButtons = newOrder.map(id => oldButtons.find(b => b.id === id)).filter(Boolean);

          updatePreview();
          if (!state.loadingForm) updateUnsavedState();

          const messageId = document.getElementById('editMessageId').value;
          if (!messageId) {
            showToast('warning', 'No message', 'Cannot reorder without a message ID.');
            return;
          }
          const ids = state.currentButtons.map(b => b.id);
          apiFetch('/buttons/reorder', {
            method: 'POST',
            body: JSON.stringify({ messageId: messageId, buttonIds: ids }),
          })
            .then(() => {
              refreshCurrentMessage(messageId);
              showToast('success', 'Reordered', 'Button order saved.');
            })
            .catch(err => showToast('error', 'Failed to save reorder', err.message));
        },
        onCancel: function(evt) {
          removeCustomGhost();
          detachGhostMoveListeners();
          const item = evt.item;
          if (item) {
            item.style.opacity = '';
            item.style.visibility = '';
          }
        },
      });
    } else {
      console.warn('SortableJS not loaded. Drag & drop disabled.');
    }
  }

  // ---- CUSTOM GHOST ----
  function createCustomGhost(item, event) {
    removeCustomGhost();

    const ghost = item.cloneNode(true);
    ghost.classList.add('custom-drag-ghost');
    ghost.style.position = 'fixed';
    ghost.style.pointerEvents = 'none';
    ghost.style.zIndex = '99999';
    ghost.style.width = item.offsetWidth + 'px';
    ghost.style.height = item.offsetHeight + 'px';
    ghost.style.transform = 'scale(1.03) rotate(0.3deg)';
    ghost.style.boxShadow = '0 20px 60px rgba(0,0,0,0.6)';
    ghost.style.borderColor = 'var(--accent-cyan)';
    ghost.style.background = 'var(--glass-strong)';
    ghost.style.opacity = '0.95';
    ghost.style.transition = 'none';
    ghost.style.willChange = 'transform, left, top';
    document.body.appendChild(ghost);
    state.customGhost = ghost;

    const touch = getPointerEvent(event);
    if (touch) {
      const rect = item.getBoundingClientRect();
      state.ghostOffsetX = touch.clientX - rect.left;
      state.ghostOffsetY = touch.clientY - rect.top;
      ghost.style.left = (touch.clientX - state.ghostOffsetX) + 'px';
      ghost.style.top = (touch.clientY - state.ghostOffsetY) + 'px';
    }

    item.style.opacity = '0';
    item.style.visibility = 'hidden';
  }

  function attachGhostMoveListeners() {
    if (state.ghostListenersAttached) return;
    document.addEventListener('pointermove', moveGhost);
    document.addEventListener('touchmove', moveGhost, { passive: false });
    state.ghostListenersAttached = true;
  }

  function detachGhostMoveListeners() {
    if (!state.ghostListenersAttached) return;
    document.removeEventListener('pointermove', moveGhost);
    document.removeEventListener('touchmove', moveGhost);
    state.ghostListenersAttached = false;
  }

  function moveGhost(e) {
    if (!state.customGhost) return;
    const p = (e.touches && e.touches.length > 0) ? e.touches[0] : e;
    if (!p) return;
    state.customGhost.style.left = (p.clientX - state.ghostOffsetX) + 'px';
    state.customGhost.style.top = (p.clientY - state.ghostOffsetY) + 'px';
  }

  function removeCustomGhost() {
    if (state.customGhost) {
      state.customGhost.remove();
      state.customGhost = null;
    }
    state.ghostOffsetX = 0;
    state.ghostOffsetY = 0;
    detachGhostMoveListeners();
  }

  function getPointerEvent(event) {
    if (event.touches && event.touches.length > 0) {
      return event.touches[0];
    }
    if (event.changedTouches && event.changedTouches.length > 0) {
      return event.changedTouches[0];
    }
    return event;
  }

  // ---- LONG PRESS ----
  function startLongPress(e) {
    const handle = e.currentTarget;
    if (state.longPressData) return;

    const row = handle.closest('.button-editor-item');
    if (!row) return;

    const data = {
      handle: handle,
      row: row,
      timer: null,
      rafId: null,
    };
    state.longPressData = data;

    row.classList.add('long-press-active');

    const liquidFill = handle.querySelector('.handle-liquid-fill');
    const progressFill = handle.querySelector('.progress-fill');
    const rowProgress = row.querySelector('.row-progress-fill');
    const rowBg = row.querySelector('.row-bg-fill');

    if (liquidFill) liquidFill.style.height = '0%';
    if (progressFill) progressFill.style.width = '0%';
    if (rowProgress) rowProgress.style.width = '0%';
    if (rowBg) rowBg.style.width = '0%';

    const startAnim = performance.now();
    const totalDuration = 2000;

    function animate(now) {
      const elapsed = now - startAnim;
      const progress = Math.min(elapsed / totalDuration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const pct = eased * 100;

      if (liquidFill) liquidFill.style.height = pct + '%';
      if (progressFill) progressFill.style.width = pct + '%';
      if (rowProgress) rowProgress.style.width = pct + '%';
      if (rowBg) rowBg.style.width = pct + '%';

      if (progress < 1) {
        data.rafId = requestAnimationFrame(animate);
      } else {
        row.classList.remove('long-press-active');
        row.classList.add('long-press-ready');
        createSparkles(row);
        if (navigator.vibrate) navigator.vibrate(50);
        data.rafId = null;
      }
    }
    data.rafId = requestAnimationFrame(animate);
  }

  function cancelLongPress(e) {
    cleanupLongPress(true);
  }

  function cleanupLongPress(removeClasses = true) {
    const data = state.longPressData;
    if (!data) return;

    if (data.timer) {
      clearTimeout(data.timer);
      data.timer = null;
    }
    if (data.rafId) {
      cancelAnimationFrame(data.rafId);
      data.rafId = null;
    }

    if (removeClasses) {
      const row = data.row;
      if (row) {
        row.classList.remove('long-press-active', 'long-press-ready');
        const handle = data.handle;
        const liquidFill = handle?.querySelector('.handle-liquid-fill');
        const progressFill = handle?.querySelector('.progress-fill');
        const rowProgress = row.querySelector('.row-progress-fill');
        const rowBg = row.querySelector('.row-bg-fill');
        if (liquidFill) liquidFill.style.height = '0%';
        if (progressFill) progressFill.style.width = '0%';
        if (rowProgress) rowProgress.style.width = '0%';
        if (rowBg) rowBg.style.width = '0%';
        const sparkleContainer = row.querySelector('.sparkle-container');
        if (sparkleContainer) sparkleContainer.innerHTML = '';
      }
    }

    state.longPressData = null;
  }

  function createSparkles(row) {
    const container = row.querySelector('.sparkle-container');
    if (!container) return;
    const rect = row.getBoundingClientRect();
    const numSparkles = 8;
    for (let i = 0; i < numSparkles; i++) {
      const sparkle = document.createElement('div');
      sparkle.className = 'sparkle';
      const angle = (i / numSparkles) * 2 * Math.PI;
      const radius = 40 + Math.random() * 30;
      const x = rect.width/2 + Math.cos(angle) * radius;
      const y = rect.height/2 + Math.sin(angle) * radius;
      sparkle.style.left = x + 'px';
      sparkle.style.top = y + 'px';
      sparkle.style.animationDelay = (i * 0.05) + 's';
      sparkle.style.width = (4 + Math.random() * 6) + 'px';
      sparkle.style.height = sparkle.style.width;
      container.appendChild(sparkle);
    }
    setTimeout(() => {
      container.innerHTML = '';
    }, 800);
  }

  function destroySortable() {
    if (state.sortableInstance) {
      state.sortableInstance.destroy();
      state.sortableInstance = null;
    }
    removeCustomGhost();
    cleanupLongPress(true);
  }

  // ---- BUTTON MODAL ----
  function openButtonModal(buttonId) {
    const messageId = document.getElementById('editMessageId').value;
    if (!messageId) {
      showToast('warning', 'Save first', 'Please save the message before adding buttons.');
      return;
    }
    if (state.currentButtons.length >= 25) {
      showToast('warning', 'Limit reached', 'Maximum 25 buttons.');
      return;
    }
    const modal = document.getElementById('buttonModal');
    const title = document.getElementById('buttonModalTitle');
    const idField = document.getElementById('editButtonId');
    const parentField = document.getElementById('buttonParentMessageId');
    const labelField = document.getElementById('btnLabel');
    const emojiField = document.getElementById('btnEmoji');
    const valueField = document.getElementById('btnValue');
    const styleField = document.getElementById('btnStyle');
    const deleteBtn = document.getElementById('deleteButtonBtn');

    parentField.value = messageId;

    if (buttonId) {
      const btn = state.currentButtons.find(b => b.id === buttonId);
      if (!btn) return;
      title.textContent = '✏️ Edit Button';
      idField.value = btn.id;
      labelField.value = btn.label || '';
      emojiField.value = btn.emoji || '';
      valueField.value = btn.value !== null && btn.value !== undefined ? btn.value : '';
      styleField.value = btn.style || 1;
      deleteBtn.style.display = 'inline-flex';
      deleteBtn.onclick = function() {
        closeModal('buttonModal');
        deleteButton(btn.id);
      };
    } else {
      title.textContent = '➕ Add Button';
      idField.value = '';
      labelField.value = '';
      emojiField.value = '';
      valueField.value = '';
      styleField.value = 1;
      deleteBtn.style.display = 'none';
    }
    updateButtonPreview();
    modal.classList.add('open');
    lockBodyScroll();

    setTimeout(() => {
      initEmojiPicker();
    }, 100);
  }

  document.getElementById('btnLabel').addEventListener('input', updateButtonPreview);
  document.getElementById('btnEmoji').addEventListener('input', updateButtonPreview);
  document.getElementById('btnStyle').addEventListener('change', updateButtonPreview);

  function updateButtonPreview() {
    const label = document.getElementById('btnLabel').value || 'Button';
    const emoji = document.getElementById('btnEmoji').value || '';
    const style = parseInt(document.getElementById('btnStyle').value, 10) || 1;
    const styleClass = ['primary', 'secondary', 'success', 'danger'][style - 1] || 'primary';
    document.getElementById('btnPreviewEmoji').textContent = emoji || '🏳';
    const previewBtn = document.getElementById('btnPreviewStyle');
    previewBtn.textContent = label;
    previewBtn.className = 'preview-btn ' + styleClass;
  }

  document.getElementById('saveButtonBtn').addEventListener('click', function() {
    const id = document.getElementById('editButtonId').value;
    const messageId = document.getElementById('buttonParentMessageId').value;
    if (!messageId) { showToast('warning', 'No message', 'Please save first.'); return; }
    const data = {
      label: document.getElementById('btnLabel').value.trim(),
      emoji: document.getElementById('btnEmoji').value.trim() || null,
      value: document.getElementById('btnValue').value ? parseInt(document.getElementById('btnValue').value, 10) : null,
      style: parseInt(document.getElementById('btnStyle').value, 10) || 1,
    };
    if (!data.label) { showToast('warning', 'Label required', 'Enter a label.'); return; }
    if (state.currentButtons.some(b => b.label === data.label && b.id !== id)) {
      showToast('error', 'Duplicate label', 'A button with this label already exists.');
      return;
    }
    if (id) {
      apiFetch('/buttons/' + id, { method: 'PUT', body: JSON.stringify(data) })
        .then(() => {
          const btn = state.currentButtons.find(b => b.id === id);
          if (btn) { btn.label = data.label; btn.emoji = data.emoji; btn.value = data.value; btn.style = data.style; }
          renderButtons();
          updatePreview();
          if (!state.loadingForm) updateUnsavedState();
          closeModal('buttonModal');
          showToast('success', 'Updated', 'Button updated.');
          refreshCurrentMessage(messageId);
        })
        .catch(err => showToast('error', 'Update failed', err.message));
    } else {
      apiFetch('/messages/' + messageId + '/buttons', { method: 'POST', body: JSON.stringify(data) })
        .then(() => {
          refreshCurrentMessage(messageId);
          // After adding, update state and unsaved (the button is now in the server, but local array reflects it)
          // We already updated state.currentButtons via refresh, so update unsaved
          if (!state.loadingForm) updateUnsavedState();
          closeModal('buttonModal');
          showToast('success', 'Added', 'Button added.');
        })
        .catch(err => showToast('error', 'Add failed', err.message));
    }
  });

  function deleteButton(buttonId) {
    showConfirm('Delete Button?', 'This button will be permanently removed.', { requireConfirmText: 'CONFIRM', confirmText: 'Delete' }).then(ok => {
      if (!ok) return;
      apiFetch('/buttons/' + buttonId, { method: 'DELETE' })
        .then(() => {
          state.currentButtons = state.currentButtons.filter(b => b.id !== buttonId);
          renderButtons();
          updatePreview();
          if (!state.loadingForm) updateUnsavedState();
          showToast('success', 'Deleted', 'Button removed.');
          const id = document.getElementById('editMessageId').value;
          if (id) refreshCurrentMessage(id);
        })
        .catch(err => showToast('error', 'Delete failed', err.message));
    });
  }

  document.getElementById('addButtonBtn').addEventListener('click', function() {
    openButtonModal(null);
  });

  // ---- Emoji Picker ----
  function initEmojiPicker() {
    const trigger = document.getElementById('emojiPickerTrigger');
    const emojiInput = document.getElementById('btnEmoji');

    if (!trigger || !emojiInput) return;
    if (state.emojiPickerInstance) return;
    if (typeof EmojiButton === 'undefined') {
      console.warn('EmojiButton not loaded');
      return;
    }

    const picker = new EmojiButton({
      emojiSize: 28,
      emojiPerRow: 8,
      rows: 7,
      theme: 'dark',
    });

    picker.on('emoji', function(emoji) {
      emojiInput.value = emoji;
      if (typeof updateButtonPreview === 'function') {
        updateButtonPreview();
      }
    });

    trigger.addEventListener('click', function(e) {
      e.stopPropagation();
      picker.togglePicker(trigger);
    });

    state.emojiPickerInstance = picker;

    const buttonModal = document.getElementById('buttonModal');
    if (buttonModal) {
      const observer = new MutationObserver(function() {
        if (!buttonModal.classList.contains('open')) {
          if (picker.pickerVisible) {
            picker.hidePicker();
          }
        }
      });
      observer.observe(buttonModal, { attributes: true, attributeFilter: ['class'] });
    }
  }

  // ---- PREVIEW ----
  function updatePreview() {
    const title = document.getElementById('msgTitle').value || 'Flag Call';
    const desc = document.getElementById('msgDescription').value || '';
    const footer = document.getElementById('msgFooter').value || 'Click a button to vote';
    const color = normalizeColor(document.getElementById('msgColorPicker').value || '#2ecc71');

    document.getElementById('previewTitle').textContent = title;
    document.getElementById('previewDesc').textContent = desc;
    document.getElementById('previewFooter').textContent = footer;
    document.getElementById('previewEmbed').style.borderLeftColor = color;
    document.getElementById('previewTimestamp').textContent = new Date().toLocaleString();

    let fieldsHtml = '';
    state.currentButtons.forEach(btn => {
      const voters = state.currentVotes.filter(v => v.button_id === btn.id);
      const count = voters.length;
      const names = voters.map(v => getDisplayName(v)).join(' • ');
      const display = names || 'No votes yet';
      fieldsHtml += `<div class="field"><div class="fname">${btn.emoji || ''} ${btn.label} (${count})</div><div class="fvalue"><span class="voter-name">${display}</span></div></div>`;
    });
    document.getElementById('previewFields').innerHTML = fieldsHtml;

    let btnHtml = '';
    state.currentButtons.forEach(btn => {
      const styleClass = ['primary', 'secondary', 'success', 'danger'][btn.style - 1] || 'primary';
      btnHtml += `<span class="btn-preview ${styleClass}">${btn.emoji || ''} ${btn.label}</span>`;
    });
    document.getElementById('previewButtons').innerHTML = btnHtml;

    updatePreviewStats();
  }

  function updatePreviewStats() {
    const btnCount = state.currentButtons.length;
    const voteCount = state.currentVotes.length;
    const userSet = new Set(state.currentVotes.map(v => v.discord_id));
    const userCount = userSet.size;
    const lastVote = state.currentVotes.length ? state.currentVotes.reduce((a, b) => new Date(a.submitted_at) > new Date(b.submitted_at) ? a : b) : null;
    document.getElementById('previewBtnCount').textContent = btnCount;
    document.getElementById('previewVoteCount').textContent = voteCount;
    document.getElementById('previewUserCount').textContent = userCount;
    document.getElementById('previewLastVote').textContent = lastVote ? window.formatRelativeTime ? window.formatRelativeTime(lastVote.submitted_at) : lastVote.submitted_at : '—';
    const statusEl = document.getElementById('previewStatus');
    const locked = document.getElementById('msgLocked').checked;
    statusEl.textContent = locked ? '🔴 Locked' : '🟢 Live';
    statusEl.className = locked ? 'badge badge-locked' : 'badge badge-active';
  }

  const debouncedPreview = debounce(updatePreview, 150);
  document.querySelectorAll('#msgTitle, #msgDescription, #msgFooter, #msgColorPicker').forEach(el => {
    if (!el) return;
    el.addEventListener('input', function() {
      debouncedPreview();
      if (!state.loadingForm) {
        updateUnsavedState();
        updateCounters();
      }
    });
  });
  document.getElementById('msgColorPicker').addEventListener('input', function() {
    document.getElementById('msgColorSwatch').style.background = normalizeColor(this.value);
    debouncedPreview();
    if (!state.loadingForm) {
      updateUnsavedState();
    }
  });

  // ---- RESULTS MODAL ----
  function renderResultsModal() {
    const container = document.getElementById('resultsModalContainer');
    if (!container) return;
    const search = document.getElementById('resultsSearch')?.value.toLowerCase().trim() || '';

    const groups = {};
    state.currentButtons.forEach(btn => {
      let voters = state.currentVotes.filter(v => v.button_id === btn.id);
      if (search) {
        voters = voters.filter(v => getDisplayName(v).toLowerCase().includes(search) || v.discord_id.includes(search));
      }
      if (voters.length > 0) {
        groups[btn.id] = { button: btn, voters };
      }
    });

    if (Object.keys(groups).length === 0) {
      container.innerHTML = '<div class="text-muted">No votes found.</div>';
      return;
    }

    let html = '';
    for (const btnId in groups) {
      const { button, voters } = groups[btnId];
      html += `<div class="result-group">
        <div class="result-header"><span>${button.emoji || ''} ${button.label}</span><span>${voters.length} votes</span></div>
        <div class="result-voters">`;
      voters.forEach(v => {
        const avatar = v.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png';
        const timeAgo = window.formatRelativeTime ? window.formatRelativeTime(v.submitted_at) : v.submitted_at;
        const displayName = getDisplayName(v);
        html += `<div class="voter-item">
          <img src="${avatar}" onerror="this.src='https://cdn.discordapp.com/embed/avatars/0.png'" />
          <div class="voter-info">
            <span class="voter-name">${displayName}</span>
            <span class="voter-time">Voted ${timeAgo}</span>
          </div>
        </div>`;
      });
      html += `</div></div>`;
    }
    container.innerHTML = html;
  }

  function openResultsModalDirect(id) {
    if (id) {
      state.currentEditId = id;
      refreshCurrentMessage(id);
    }
    document.getElementById('resultsModal').classList.add('open');
    lockBodyScroll();
    if (state.resultsInterval) clearInterval(state.resultsInterval);
    state.resultsInterval = setInterval(() => {
      if (state.currentEditId) refreshCurrentMessage(state.currentEditId);
    }, 25000);
  }

  document.getElementById('viewResultsBtn').addEventListener('click', function() {
    const id = document.getElementById('editMessageId').value;
    if (!id) { showToast('warning', 'No message', 'Please save first.'); return; }
    openResultsModalDirect(id);
  });

  document.getElementById('refreshResultsModalBtn').addEventListener('click', function() {
    const id = state.currentEditId;
    if (id) refreshCurrentMessage(id);
  });

  document.getElementById('resultsSearch').addEventListener('input', renderResultsModal);

  document.getElementById('exportResultsBtn').addEventListener('click', function() {
    const data = JSON.stringify(state.currentVotes, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'flag_call_results.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'Exported', 'Results exported.');
  });

  function resetVotesForMessage(id) {
    if (!id) { showToast('warning', 'No message', 'Please save first.'); return; }
    showConfirm('Reset Results?', 'All votes for this flag call will be permanently removed.', {
      requireConfirmText: 'CONFIRM',
      confirmText: 'Reset Results'
    }).then(ok => {
      if (!ok) return;
      apiFetch('/messages/' + id + '/votes', { method: 'DELETE', query: { hard: 'true' } })
        .then(() => {
          state.currentVotes = [];
          renderResultsModal();
          updatePreview();
          showToast('success', 'Reset', 'All votes removed.');
          if (state.currentEditId === id) refreshCurrentMessage(id);
          return loadMessages();
        })
        .catch(err => showToast('error', 'Reset failed', err.message));
    });
  }

  document.getElementById('resetVotesModalBtn').addEventListener('click', function() {
    resetVotesForMessage(state.currentEditId);
  });

  document.getElementById('resetVotesEditBtn')?.addEventListener('click', function() {
    const id = document.getElementById('editMessageId').value || state.currentEditId;
    resetVotesForMessage(id);
  });

  // ---- QUICK ACTIONS ----
  function viewResultsFromCard(id) {
    openResultsModalDirect(id);
  }

  function toggleLock(id) {
    const msg = state.messages.find(m => m.id === id);
    if (!msg) return;
    const isLocked = !!msg.locked;
    apiFetch('/messages/' + id + '/' + (isLocked ? 'unlock' : 'lock'), { method: 'POST' })
      .then(() => {
        showToast('success', isLocked ? 'Unlocked' : 'Locked', '');
        return loadMessages();
      })
      .catch(err => showToast('error', 'Toggle lock failed', err.message));
  }

  function sendMessage(id) {
    const msg = state.messages.find(m => m.id === id);
    if (!msg) return;
    const perms = state.channelPermissions[msg.channelId];
    if (!perms || !perms.canSend) {
      showToast('error', 'Cannot send', 'Bot cannot send in the message channel.');
      return;
    }
    apiFetch('/messages/' + id + '/send', { method: 'POST', body: JSON.stringify({ mode: 'update' }) })
      .then(() => {
        showToast('success', 'Sent', 'Discord message updated.');
        refreshCurrentMessage(id);
        return loadMessages();
      })
      .catch(err => showToast('error', 'Send failed', err.message));
  }

  function deleteMessageCard(id) {
    showConfirm('Delete Flag Call?', 'This flag call and all its votes will be permanently deleted.', {
      requireConfirmText: 'CONFIRM',
      confirmText: 'Delete'
    }).then(ok => {
      if (!ok) return;
      apiFetch('/messages/' + id, { method: 'DELETE', query: { hard: 'true' } })
        .then(() => {
          showToast('success', 'Deleted', '');
          return loadMessages();
        })
        .catch(err => showToast('error', 'Delete failed', err.message));
    });
  }

  function duplicateMessage(id) {
    const msg = state.messages.find(m => m.id === id);
    if (!msg) return;
    const newData = {
      title: msg.title + ' (copy)',
      description: msg.description,
      footer: msg.footer,
      embedColor: normalizeColor(msg.embedColor || '#2ecc71'),
      channelId: msg.channelId,
      guildId: msg.guildId,
      locked: false,
    };
    apiFetch('/messages', { method: 'POST', body: JSON.stringify(newData) })
      .then(res => {
        const newId = res.message.id;
        const promises = (msg.buttons || []).map(btn => {
          return apiFetch('/messages/' + newId + '/buttons', {
            method: 'POST',
            body: JSON.stringify({ label: btn.label, emoji: btn.emoji, style: btn.style, value: btn.value }),
          });
        });
        return Promise.all(promises).then(() => newId);
      })
      .then(newId => {
        showToast('success', 'Duplicated', 'Flag call duplicated.');
        closeModal('editModal');
        return loadMessages().then(() => openEditModal(newId));
      })
      .catch(err => showToast('error', 'Duplicate failed', err.message));
  }

  // ---- SYNC CHECK ----
  function checkSync() {
    const id = state.currentEditId;
    if (!id) return;
    apiFetch('/messages/' + id + '/status')
      .then(data => {
        const msg = state.messages.find(m => m.id === id);
        if (msg) {
          msg.runtime = data.runtime;
          updateSyncStatus(msg);
          updateHealthTab(msg);
        }
        showToast('info', 'Sync check', data.messageExists ? '✅ Message exists.' : '⚠️ Message not found on Discord.');
      })
      .catch(err => showToast('error', 'Sync check failed', err.message));
  }

  document.getElementById('checkSyncBtn').addEventListener('click', checkSync);

  // ---- EXPORT / IMPORT ----
  document.getElementById('exportBtn').addEventListener('click', function() {
    const data = JSON.stringify(state.messages, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'flag_calls_backup.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'Exported', 'Flag calls exported.');
  });

  document.getElementById('importBtn').addEventListener('click', function() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json';
    input.onchange = function(e) {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async function(ev) {
        try {
          const data = JSON.parse(ev.target.result);
          if (!Array.isArray(data)) throw new Error('Invalid format');
          for (const msg of data) {
            await apiFetch('/messages', {
              method: 'POST',
              body: JSON.stringify({
                title: msg.title,
                description: msg.description,
                footer: msg.footer,
                embedColor: normalizeColor(msg.embedColor || '#2ecc71'),
                channelId: msg.channelId,
                guildId: msg.guildId,
                locked: msg.locked,
              }),
            });
          }
          showToast('success', 'Imported', 'Flag calls imported.');
          loadMessages();
        } catch (err) {
          showToast('error', 'Import failed', err.message);
        }
      };
      reader.readAsText(file);
    };
    input.click();
  });

  // ---- MODAL CLOSE ----
  function closeModal(id) {
    if (id === 'editModal') {
      if (!hasChanges()) {
        reallyCloseModal();
        return;
      }
      showConfirm('Discard changes?', 'You have unsaved changes. Are you sure you want to discard them?')
        .then(ok => {
          if (ok) {
            reallyCloseModal();
          }
        });
      return;
    }
    document.getElementById(id).classList.remove('open');
    unlockBodyScroll();
  }

  function reallyCloseModal() {
    document.getElementById('editModal').classList.remove('open');
    state.modalOpen = false;
    if (state.syncInterval) clearInterval(state.syncInterval);
    if (state.resultsInterval) clearInterval(state.resultsInterval);
    if (state.pickrInstance) {
      state.pickrInstance.hide();
      unlockBodyScroll();
    }
    destroySortable();
    removeCustomGhost();
    state.unsaved = false;
    document.getElementById('unsavedIndicator').style.display = 'none';
    unlockBodyScroll();
    state.loadingForm = false;
  }

  document.querySelectorAll('[data-close]').forEach(el => {
    el.addEventListener('click', function(e) {
      e.stopPropagation();
      closeModal(this.dataset.close);
    });
  });
  document.querySelectorAll('.modal-overlay').forEach(el => {
    el.addEventListener('click', function(e) {
      if (e.target === this) {
        closeModal(this.id);
      }
    });
  });

  // ---- SAVE BUTTON ----
  document.getElementById('saveMessageBtn').addEventListener('click', saveMessageAndClose);

  // ---- SEND TO DISCORD ----
  document.getElementById('sendToDiscordBtn').addEventListener('click', sendToDiscord);

  // ---- TOOLBAR EVENTS ----
  document.getElementById('searchInput').addEventListener('input', renderMessages);

  document.getElementById('newFlagCallBtn').addEventListener('click', function() { openEditModal(null); });
  document.getElementById('emptyCreateBtn').addEventListener('click', function() { openEditModal(null); });

  // ---- MOBILE FILTERS ----
  document.getElementById('mobileFiltersBtn').addEventListener('click', function() {
    const sheet = document.getElementById('filterSheet');
    const overlay = document.getElementById('filterOverlay');
    if (!sheet || !overlay) return;
    sheet.classList.toggle('open');
    if (sheet.classList.contains('open')) {
      lockBodyScroll();
      overlay.style.display = 'block';
      setTimeout(() => { overlay.style.opacity = '1'; }, 10);
    } else {
      unlockBodyScroll();
      overlay.style.opacity = '0';
      setTimeout(() => { overlay.style.display = 'none'; }, 300);
    }
  });

  document.getElementById('filterOverlay').addEventListener('click', function() {
    this.style.opacity = '0';
    setTimeout(() => { this.style.display = 'none'; }, 300);
    document.getElementById('filterSheet').classList.remove('open');
    unlockBodyScroll();
  });

  document.getElementById('applyFiltersBtn').addEventListener('click', function() {
    const status = state.dropdowns.mobileStatusFilter ? state.dropdowns.mobileStatusFilter.getValue() : 'all';
    const channel = state.dropdowns.mobileChannelFilter ? state.dropdowns.mobileChannelFilter.getValue() : 'all';
    const sort = document.getElementById('mobileSortSelect').value;
    if (state.dropdowns.statusFilter) state.dropdowns.statusFilter.setValue(status);
    if (state.dropdowns.channelFilter) state.dropdowns.channelFilter.setValue(channel);
    if (state.dropdowns.sort) state.dropdowns.sort.setValue(sort);
    renderMessages();
    document.getElementById('filterOverlay').click();
    unlockBodyScroll();
  });

  // ---- DROPDOWNS ----
  function initDropdowns() {
    if (typeof HyperCity === 'undefined' || typeof HyperCity.Dropdown !== 'function') {
      console.error('HyperCity.Dropdown not available');
      return;
    }

    const statusContainer = document.getElementById('statusFilterContainer');
    if (statusContainer) {
      if (!document.getElementById('statusFilterDropdown')) {
        const div = document.createElement('div');
        div.id = 'statusFilterDropdown';
        statusContainer.appendChild(div);
      }
      state.dropdowns.statusFilter = HyperCity.Dropdown({
        id: 'statusFilterDropdown',
        placeholder: 'Status',
        items: [
          { label: 'All', value: 'all' },
          { label: 'Active', value: 'active' },
          { label: 'Locked', value: 'locked' },
          { label: 'Deleted', value: 'deleted' },
        ],
        labelKey: 'label',
        valueKey: 'value',
        minWidth: 120,
        searchable: false,
        onSelect: function() { renderMessages(); },
      });
      state.dropdowns.statusFilter.setValue('all');
    }

    const channelFilterContainer = document.getElementById('channelFilterContainer');
    if (channelFilterContainer) {
      if (!document.getElementById('channelFilterDropdown')) {
        const div2 = document.createElement('div');
        div2.id = 'channelFilterDropdown';
        channelFilterContainer.appendChild(div2);
      }
      state.dropdowns.channelFilter = HyperCity.Dropdown({
        id: 'channelFilterDropdown',
        placeholder: 'Channel',
        items: [{ label: 'All Channels', value: 'all' }],
        labelKey: 'label',
        valueKey: 'value',
        minWidth: 140,
        searchable: true,
        onSelect: function() { renderMessages(); },
      });
      state.dropdowns.channelFilter.setValue('all');
    }

    const sortContainer = document.getElementById('sortDropdownContainer');
    if (sortContainer) {
      if (!document.getElementById('sortDropdown')) {
        const divSort = document.createElement('div');
        divSort.id = 'sortDropdown';
        sortContainer.appendChild(divSort);
      }
      state.dropdowns.sort = HyperCity.Dropdown({
        id: 'sortDropdown',
        placeholder: 'Sort',
        items: [
          { label: 'Newest', value: 'created_at_desc' },
          { label: 'Oldest', value: 'created_at_asc' },
          { label: 'Title A-Z', value: 'title_asc' },
          { label: 'Title Z-A', value: 'title_desc' },
          { label: 'Most Votes', value: 'votes_desc' },
          { label: 'Least Votes', value: 'votes_asc' }
        ],
        labelKey: 'label',
        valueKey: 'value',
        minWidth: 130,
        searchable: false,
        onSelect: function() { renderMessages(); },
      });
      state.dropdowns.sort.setValue('created_at_desc');
    }

    const channelContainer = document.getElementById('channelDropdownContainer');
    if (channelContainer) {
      if (!document.getElementById('channelDropdown')) {
        const div3 = document.createElement('div');
        div3.id = 'channelDropdown';
        channelContainer.appendChild(div3);
      }
      state.dropdowns.channel = HyperCity.Dropdown({
        id: 'channelDropdown',
        placeholder: 'Select channel…',
        emptyText: 'No channels available',
        items: [],
        labelKey: 'label',
        valueKey: 'value',
        minWidth: 200,
        searchable: true,
        onSelect: function(value, data) {
          if (!state.loadingForm) {
            debouncedPreview();
            updateUnsavedState();
            if (value) updateChannelPermissionIndicator(value);
          }
        },
      });
    }

    const guildContainer = document.getElementById('guildDropdownContainer');
    if (guildContainer) {
      if (!document.getElementById('guildDropdown')) {
        const div4 = document.createElement('div');
        div4.id = 'guildDropdown';
        guildContainer.appendChild(div4);
      }
      state.dropdowns.guild = HyperCity.Dropdown({
        id: 'guildDropdown',
        placeholder: 'Select guild…',
        emptyText: 'No guilds available',
        items: [],
        labelKey: 'label',
        valueKey: 'value',
        minWidth: 200,
        searchable: true,
        onSelect: function(value, data) {
          if (!state.loadingForm) {
            debouncedPreview();
            updateUnsavedState();
          }
        },
      });
    }

    const mobileStatusContainer = document.getElementById('mobileStatusFilterContainer');
    if (mobileStatusContainer) {
      if (!document.getElementById('mobileStatusFilterDropdown')) {
        const div5 = document.createElement('div');
        div5.id = 'mobileStatusFilterDropdown';
        mobileStatusContainer.appendChild(div5);
      }
      state.dropdowns.mobileStatusFilter = HyperCity.Dropdown({
        id: 'mobileStatusFilterDropdown',
        placeholder: 'Status',
        items: [
          { label: 'All', value: 'all' },
          { label: 'Active', value: 'active' },
          { label: 'Locked', value: 'locked' },
          { label: 'Deleted', value: 'deleted' },
        ],
        labelKey: 'label',
        valueKey: 'value',
        minWidth: '100%',
        searchable: false,
      });
      state.dropdowns.mobileStatusFilter.setValue('all');
    }

    const mobileChannelContainer = document.getElementById('mobileChannelFilterContainer');
    if (mobileChannelContainer) {
      if (!document.getElementById('mobileChannelFilterDropdown')) {
        const div6 = document.createElement('div');
        div6.id = 'mobileChannelFilterDropdown';
        mobileChannelContainer.appendChild(div6);
      }
      state.dropdowns.mobileChannelFilter = HyperCity.Dropdown({
        id: 'mobileChannelFilterDropdown',
        placeholder: 'Channel',
        items: [{ label: 'All Channels', value: 'all' }],
        labelKey: 'label',
        valueKey: 'value',
        minWidth: '100%',
        searchable: true,
      });
      state.dropdowns.mobileChannelFilter.setValue('all');
    }
  }

  // ---- SKELETON ----
  function showSkeletons(count) {
    const grid = document.getElementById('messageGrid');
    if (!grid) return;
    let html = '';
    for (let i = 0; i < count; i++) {
      html += '<div class="skeleton-card"><div class="line" style="width:40%;"></div><div class="line short"></div><div class="line medium"></div><div class="line" style="width:30%;"></div></div>';
    }
    grid.innerHTML = html;
  }

  // ---- INIT ----
  document.addEventListener('DOMContentLoaded', function() {
    showSkeletons(6);

    try {
      initDropdowns();
    } catch (err) {
      console.error('initDropdowns error:', err);
    }

    loadChannels().then(() => {
      loadMessages();
    });

    try {
      initEmojiPicker();
    } catch (err) {
      console.warn('Emoji picker init error:', err);
    }

    setInterval(function() {
      if (!state.modalOpen) {
        loadMessages().catch(e => console.warn('Auto-refresh error:', e));
      }
    }, 30000);
  });

  window.updateButtonPreview = updateButtonPreview;
})();