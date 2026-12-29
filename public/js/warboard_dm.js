/* ============================================================
   SEND DM MANAGEMENT CENTER — public/js/warboard_dm.js
   ============================================================ */
(function () {
  'use strict';

  const API = '/api/warboard/dm';
  const csrfToken = window.csrfToken || window.__CSRF_TOKEN__ || '';
  const headersJson = { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken };
  const headers = { 'x-csrf-token': csrfToken };

  function toast(type, msg) {
    if (window.showToast) window.showToast(type, msg);
  }

  function fmtMight(v) {
    if (!v) return '';
    const n = parseFloat(String(v).replace(/,/g, ''));
    if (isNaN(n)) return v;
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
    return String(n);
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  // ============================================================
  // STATE
  // ============================================================
  const state = {
    players: [],
    filtered: [],
    selected: new Set(),
    lastClickedIndex: null,
    showSelectedOnly: false,
    buildings: [],
    templates: [],
    presets: [],
    scheduled: [],
    attachments: [],
    draftTimer: null,
    undoStack: [],
    redoStack: [],
    logs: [],
    job: null,
    historyPage: 1,
    dashboardData: {}
  };

  function playerKey(p) { return (p.type || 'discord') + ':' + (p.discordId || p.id); }

  // ============================================================
  // STAT CARDS
  // ============================================================
  const STAT_DEFS = [
    { key: 'totalPlayers', label: 'Total Players', icon: 'bi-people' },
    { key: 'selectedPlayers', label: 'Selected Players', icon: 'bi-check2-square' },
    { key: 'withDiscord', label: 'With Discord', icon: 'bi-discord' },
    { key: 'withoutDiscord', label: 'Without Discord', icon: 'bi-person-dash' },
    { key: 'online', label: 'Online', icon: 'bi-broadcast' },
    { key: 'offline', label: 'Offline', icon: 'bi-power' },
    { key: 'garrisoned', label: 'Garrisoned', icon: 'bi-shield-check' },
    { key: 'ungarrisoned', label: 'Ungarrisoned', icon: 'bi-person-up' },
    { key: 'sentToday', label: 'Sent Today', icon: 'bi-send-check' },
    { key: 'failedToday', label: 'Failed Today', icon: 'bi-exclamation-triangle' },
    { key: 'queueSize', label: 'Queue Size', icon: 'bi-list-ol' },
    { key: 'avgSpeed', label: 'Avg Speed', icon: 'bi-speedometer2' },
    { key: 'avgTime', label: 'Avg Delivery Time', icon: 'bi-stopwatch' },
    { key: 'discordApi', label: 'Discord API', icon: 'bi-hdd-network' },
    { key: 'botStatus', label: 'Bot Status', icon: 'bi-robot' }
  ];

  function renderStatsSkeleton() {
    const grid = document.getElementById('dmcStatsGrid');
    if (grid) grid.innerHTML = STAT_DEFS.map(() => '<div class="dmc-skeleton-stat"></div>').join('');
  }

  function renderStats(data) {
    const grid = document.getElementById('dmcStatsGrid');
    if (!grid) return;
    state.dashboardData = { ...(data || {}), selectedPlayers: state.selected.size };
    grid.innerHTML = STAT_DEFS.map(def => {
      let val = state.dashboardData[def.key];
      if (val === undefined || val === null) val = '—';
      let cls = '';
      if (def.key === 'failedToday' && Number(val) > 0) cls = 'bad';
      if (def.key === 'online' || def.key === 'discordApi' || def.key === 'botStatus') {
        cls = ['Online', 'Connected', 'Ready'].includes(String(val)) || Number(val) > 0 ? 'good' : '';
      }
      return `
        <div class="dmc-stat-card" data-stat="${def.key}">
          <span class="label"><i class="bi ${def.icon}"></i> ${def.label}</span>
          <span class="value ${cls}">${escapeHtml(val)}</span>
        </div>`;
    }).join('');
  }

  async function loadDashboard() {
    renderStatsSkeleton();
    try {
      const res = await fetch(`${API}/dashboard`, { headers });
      if (!res.ok) throw new Error('bad status');
      const data = await res.json();
      renderStats(data);
      applyStatusData(data.status || {});
    } catch (e) {
      renderStats({});
      console.warn('[DMC] dashboard load failed', e);
    }
  }

  function applyStatusData(status) {
    setBadge('statDiscordApi', status.discordApi);
    setBadge('statBot', status.bot);
    setBadge('statDb', status.database || 'OK');
    setBadge('statSocket', socket && socket.connected ? 'Connected' : 'Disconnected');
    setBadge('statWorker', status.worker || (state.job ? 'Running' : 'Idle'));
    const tEl = document.getElementById('statServerTime');
    const gEl = document.getElementById('statGuild');
    const mEl = document.getElementById('statMemory');
    if (tEl) tEl.textContent = new Date().toLocaleTimeString();
    if (gEl) gEl.textContent = status.guild || '—';
    if (mEl) mEl.textContent = status.memory || '—';
  }

  function setBadge(id, value) {
    const el = document.getElementById(id);
    if (!el) return;
    const ok = ['ok', 'online', 'connected', 'running', 'ready'].includes(String(value).toLowerCase());
    const bad = ['down', 'offline', 'disconnected', 'error', 'missing token'].includes(String(value).toLowerCase());
    el.textContent = value || '—';
    el.className = 'dmc-status-badge ' + (ok ? 'ok' : bad ? 'bad' : 'warn');
  }

  // ============================================================
  // PLAYERS / RECIPIENT MANAGER
  // ============================================================
  async function loadPlayers() {
    const skel = document.getElementById('dmcTableSkeleton');
    const empty = document.getElementById('dmcTableEmpty');
    if (skel) skel.style.display = 'flex';
    if (empty) empty.style.display = 'none';
    try {
      const res = await fetch(`${API}/players`, { headers });
      if (!res.ok) throw new Error('bad status');
      const data = await res.json();
      state.players = data.players || data || [];
      state.buildings = data.buildings || deriveBuildings(state.players);
      populateBuildingFilter();
      applyFiltersAndRender();
    } catch (e) {
      state.players = [];
      applyFiltersAndRender();
      console.warn('[DMC] players load failed', e);
    } finally {
      if (skel) skel.style.display = 'none';
    }
  }

  function deriveBuildings(players) {
    const set = new Set();
    players.forEach(p => { if (p.building) set.add(p.building); });
    return Array.from(set);
  }

  function populateBuildingFilter() {
    const sel = document.getElementById('dmcFilterBuilding');
    if (!sel) return;
    const current = sel.value;
    sel.innerHTML = '<option value="">All Buildings</option>' +
      state.buildings.map(b => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
    sel.value = current;
  }

  function applyFiltersAndRender() {
    const q = document.getElementById('dmcSearchInput').value.trim().toLowerCase();
    const building = document.getElementById('dmcFilterBuilding').value;
    const statusF = document.getElementById('dmcFilterStatus').value;
    const discordF = document.getElementById('dmcFilterDiscord').value;
    const garrisonF = document.getElementById('dmcFilterGarrison').value;
    const mightMin = parseFloat(document.getElementById('dmcFilterMightMin').value);
    const mightMax = parseFloat(document.getElementById('dmcFilterMightMax').value);
    const sortBy = document.getElementById('dmcSortBy').value;

    const list = state.players.filter(p => {
      if (q) {
        const hay = [p.username, p.displayName, p.discordId, p.building, p.role, p.might]
          .join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (building && p.building !== building) return false;
      if (statusF === 'online' && !p.online) return false;
      if (statusF === 'offline' && p.online) return false;
      if (discordF === 'has' && !p.discordId) return false;
      if (discordF === 'none' && p.discordId) return false;
      if (garrisonF === 'garrisoned' && !p.garrisoned && !p.building) return false;
      if (garrisonF === 'ungarrisoned' && (p.garrisoned || p.building)) return false;
      const might = parseFloat(String(p.might || '0').replace(/,/g, '')) || 0;
      if (!isNaN(mightMin) && might < mightMin) return false;
      if (!isNaN(mightMax) && might > mightMax) return false;
      if (state.showSelectedOnly && !state.selected.has(playerKey(p))) return false;
      return true;
    });

    list.sort((a, b) => {
      const mightA = parseFloat(String(a.might || '0').replace(/,/g, '')) || 0;
      const mightB = parseFloat(String(b.might || '0').replace(/,/g, '')) || 0;
      switch (sortBy) {
        case 'username_desc': return (b.username || '').localeCompare(a.username || '');
        case 'might_desc': return mightB - mightA;
        case 'might_asc': return mightA - mightB;
        case 'last_active_desc': return new Date(b.lastActive || 0) - new Date(a.lastActive || 0);
        default: return (a.username || '').localeCompare(b.username || '');
      }
    });

    state.filtered = list;
    renderTable();
    updateRecipientCount();
    renderSelectedStrip();
    updateSummaryStrip();
  }

  function renderTable() {
    const tbody = document.getElementById('dmcPlayerTbody');
    const empty = document.getElementById('dmcTableEmpty');
    if (!tbody || !empty) return;
    if (state.filtered.length === 0) {
      tbody.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    empty.style.display = 'none';
    tbody.innerHTML = state.filtered.map((p, idx) => {
      const key = playerKey(p);
      const selected = state.selected.has(key);
      const avatar = p.avatar || (p.type === 'external' ? '/images/avatars/external.png' : 'https://cdn.discordapp.com/embed/avatars/0.png');
      return `
        <tr class="${selected ? 'selected' : ''}" data-key="${escapeHtml(key)}" data-idx="${idx}">
          <td><input type="checkbox" class="dmc-row-check" ${selected ? 'checked' : ''}></td>
          <td><img class="dmc-row-avatar" src="${escapeHtml(avatar)}" loading="lazy" onerror="this.src='https://cdn.discordapp.com/embed/avatars/0.png'"></td>
          <td>
            <div class="dmc-row-name">${escapeHtml(p.displayName || p.username || 'Unknown')}</div>
            <div class="dmc-row-sub">${escapeHtml(p.role || '')}</div>
          </td>
          <td class="dmc-row-sub">${p.discordId ? escapeHtml(p.discordId) : '<span class="text-muted">—</span>'}</td>
          <td>${escapeHtml(p.building || '—')}</td>
          <td>${p.might ? fmtMight(p.might) : '—'}</td>
          <td><span class="dmc-status-dot ${p.online ? 'online' : 'offline'}"></span>${p.online ? 'Online' : 'Offline'}</td>
        </tr>`;
    }).join('');
  }

  function updateRecipientCount() {
    const cEl = document.getElementById('dmcRecipientCount');
    const sEl = document.getElementById('dmcSelectedCount');
    if (cEl) cEl.textContent = state.filtered.length;
    if (sEl) sEl.textContent = state.selected.size;
    const statSel = document.querySelector('[data-stat="selectedPlayers"] .value');
    if (statSel) statSel.textContent = state.selected.size;
  }

  function renderSelectedStrip() {
    const strip = document.getElementById('dmcSelectedStrip');
    if (!strip) return;
    const selectedPlayers = getSelectedPlayers();
    if (selectedPlayers.length === 0) {
      strip.style.display = 'none';
      strip.innerHTML = '';
      return;
    }
    strip.style.display = 'flex';
    const preview = selectedPlayers.slice(0, 25);
    strip.innerHTML = preview.map(p => {
      const k = playerKey(p);
      return `<span class="dmc-sel-chip">${escapeHtml(p.displayName || p.username)}<button type="button" data-unselect="${escapeHtml(k)}" title="Remove">&times;</button></span>`;
    }).join('') + (selectedPlayers.length > 25 ? `<span class="dmc-row-sub">+${selectedPlayers.length - 25} more</span>` : '');

    strip.querySelectorAll('[data-unselect]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selected.delete(btn.dataset.unselect);
        applyFiltersAndRender();
        updatePreview();
      });
    });
  }

  function toggleSelection(key, checked) {
    if (checked) state.selected.add(key); else state.selected.delete(key);
  }

  // ============================================================
  // PRESETS & TEMPLATES
  // ============================================================
  async function loadPresets() {
    try {
      const res = await fetch(`${API}/selection`, { headers });
      if (!res.ok) return;
      const data = await res.json();
      state.presets = data.items || [];
      renderPresets();
    } catch (_) {}
  }

  function renderPresets() {
    const row = document.getElementById('dmcPresetsRow');
    if (!row) return;
    if (state.presets.length === 0) {
      row.style.display = 'none';
      return;
    }
    row.style.display = 'flex';
    row.innerHTML = '<span class="dmc-var-label">Saved Groups:</span>' + state.presets.map(pr => `
      <span class="dmc-sel-chip">
        <a href="#" data-apply-preset="${escapeHtml(pr.id)}" style="color:var(--accent-cyan);text-decoration:none;">${escapeHtml(pr.name)} (${pr.players.length})</a>
        <button type="button" data-del-preset="${escapeHtml(pr.id)}">&times;</button>
      </span>`).join('');

    row.querySelectorAll('[data-apply-preset]').forEach(a => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const preset = state.presets.find(p => p.id === a.dataset.applyPreset);
        if (!preset) return;
        state.selected = new Set(preset.players);
        applyFiltersAndRender();
        updatePreview();
        toast('info', `Loaded group "${preset.name}"`);
      });
    });
    row.querySelectorAll('[data-del-preset]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await fetch(`${API}/selection/${btn.dataset.delPreset}`, { method: 'DELETE', headers });
        loadPresets();
      });
    });
  }

  async function loadTemplates() {
    try {
      const res = await fetch(`${API}/templates`, { headers });
      if (!res.ok) return;
      const data = await res.json();
      state.templates = data.items || [];
      const sel = document.getElementById('dmcTemplateSelect');
      if (!sel) return;
      sel.innerHTML = '<option value="">-- Load Saved Template --</option>' +
        state.templates.map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
    } catch (_) {}
  }

  async function saveTemplate() {
    const content = input().value.trim();
    if (!content) { toast('warning', 'Write a message first'); return; }
    const name = prompt('Template name:');
    if (!name) return;
    try {
      const res = await fetch(`${API}/templates`, {
        method: 'POST', headers: headersJson,
        body: JSON.stringify({ name: name.trim(), content })
      });
      if (res.ok) {
        toast('success', 'Template saved');
        await loadTemplates();
      } else toast('error', 'Failed to save template');
    } catch (_) { toast('error', 'Network error'); }
  }

  async function deleteTemplate() {
    const sel = document.getElementById('dmcTemplateSelect');
    if (!sel || !sel.value) { toast('warning', 'Select a template to delete'); return; }
    try {
      const res = await fetch(`${API}/templates/${sel.value}`, { method: 'DELETE', headers });
      if (res.ok) {
        toast('success', 'Template deleted');
        await loadTemplates();
      }
    } catch (_) { toast('error', 'Delete failed'); }
  }

  // ============================================================
  // TABLE & FILTER EVENTS
  // ============================================================
  document.addEventListener('DOMContentLoaded', () => {
    const tbody = document.getElementById('dmcPlayerTbody');
    if (tbody) {
      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr');
        if (!tr) return;
        const idx = parseInt(tr.dataset.idx, 10);
        const key = tr.dataset.key;
        const isCheckboxClick = e.target.classList.contains('dmc-row-check');

        if (e.shiftKey && state.lastClickedIndex !== null) {
          const [start, end] = [state.lastClickedIndex, idx].sort((a, b) => a - b);
          for (let i = start; i <= end; i++) {
            state.selected.add(playerKey(state.filtered[i]));
          }
        } else if (e.ctrlKey || e.metaKey || isCheckboxClick) {
          toggleSelection(key, !state.selected.has(key));
        } else {
          state.selected.clear();
          state.selected.add(key);
        }
        state.lastClickedIndex = idx;
        // Update row selection classes in place instead of rebuilding full tbody HTML
        if (state.showSelectedOnly) {
          applyFiltersAndRender();
        } else {
          tbody.querySelectorAll('tr[data-key]').forEach(row => {
            const isSel = state.selected.has(row.dataset.key);
            row.classList.toggle('selected', isSel);
            const cb = row.querySelector('.dmc-row-check');
            if (cb) cb.checked = isSel;
          });
          updateRecipientCount();
          renderSelectedStrip();
          updateSummaryStrip();
        }
        updatePreview();
      });
    }

    document.getElementById('dmcSelectAllHeader')?.addEventListener('change', function () {
      if (this.checked) state.filtered.forEach(p => state.selected.add(playerKey(p)));
      else state.filtered.forEach(p => state.selected.delete(playerKey(p)));
      renderTable();
      updateRecipientCount();
      renderSelectedStrip();
      updateSummaryStrip();
      updatePreview();
    });

    let searchT;
    document.getElementById('dmcSearchInput')?.addEventListener('input', () => {
      clearTimeout(searchT);
      searchT = setTimeout(applyFiltersAndRender, 200);
    });
    ['dmcFilterBuilding', 'dmcFilterStatus', 'dmcFilterDiscord', 'dmcFilterGarrison', 'dmcSortBy'].forEach(id => {
      document.getElementById(id)?.addEventListener('change', applyFiltersAndRender);
    });
    ['dmcFilterMightMin', 'dmcFilterMightMax'].forEach(id => {
      let t;
      document.getElementById(id)?.addEventListener('input', () => { clearTimeout(t); t = setTimeout(applyFiltersAndRender, 250); });
    });
    document.getElementById('dmcShowSelectedOnly')?.addEventListener('change', function () {
      state.showSelectedOnly = this.checked;
      applyFiltersAndRender();
    });

    document.querySelectorAll('.dmc-select-toolbar .dmc-mini-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        if (action === 'select-all') state.players.forEach(p => state.selected.add(playerKey(p)));
        if (action === 'select-none') state.selected.clear();
        if (action === 'select-invert') {
          state.players.forEach(p => {
            const k = playerKey(p);
            if (state.selected.has(k)) state.selected.delete(k); else state.selected.add(k);
          });
        }
        if (action === 'select-visible') state.filtered.forEach(p => state.selected.add(playerKey(p)));
        if (action === 'select-discord') state.players.filter(p => p.discordId).forEach(p => state.selected.add(playerKey(p)));
        if (action === 'select-online') state.players.filter(p => p.online).forEach(p => state.selected.add(playerKey(p)));
        applyFiltersAndRender();
        updatePreview();
      });
    });

    document.getElementById('dmcCopyUsernames')?.addEventListener('click', () => {
      copyText(getSelectedPlayers().map(p => p.username || p.displayName).join('\n'), 'Usernames copied');
    });
    document.getElementById('dmcCopyIds')?.addEventListener('click', () => {
      copyText(getSelectedPlayers().map(p => p.discordId).filter(Boolean).join('\n'), 'Discord IDs copied');
    });
    document.getElementById('dmcExportCsv')?.addEventListener('click', () => exportSelected('csv'));
    document.getElementById('dmcExportJson')?.addEventListener('click', () => exportSelected('json'));
    document.getElementById('dmcClearSelection')?.addEventListener('click', () => {
      state.selected.clear();
      applyFiltersAndRender();
      updatePreview();
    });
    document.getElementById('dmcSaveSelection')?.addEventListener('click', saveSelection);

    // Templates
    document.getElementById('dmcTemplateSelect')?.addEventListener('change', function () {
      const tpl = state.templates.find(t => String(t.id) === this.value);
      if (!tpl) return;
      pushUndo();
      input().value = tpl.content;
      onMessageChanged();
      toast('info', `Loaded template "${tpl.name}"`);
    });
    document.getElementById('dmcSaveTemplateBtn')?.addEventListener('click', saveTemplate);
    document.getElementById('dmcDeleteTemplateBtn')?.addEventListener('click', deleteTemplate);
  });

  function getSelectedPlayers() {
    const keys = state.selected;
    return state.players.filter(p => keys.has(playerKey(p)));
  }

  function copyText(text, msg) {
    if (!text) { toast('warning', 'Nothing to copy'); return; }
    navigator.clipboard?.writeText(text).then(() => toast('success', msg)).catch(() => toast('error', 'Copy failed'));
  }

  function downloadFile(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }

  function exportSelected(format) {
    const players = getSelectedPlayers();
    if (players.length === 0) { toast('warning', 'No players selected'); return; }
    if (format === 'csv') {
      const header = 'username,discordId,building,might,online\n';
      const rows = players.map(p => [p.username, p.discordId, p.building, p.might, p.online].map(v => `"${v ?? ''}"`).join(',')).join('\n');
      downloadFile('dm_recipients.csv', header + rows, 'text/csv');
    } else {
      downloadFile('dm_recipients.json', JSON.stringify(players, null, 2), 'application/json');
    }
    toast('success', `Exported ${players.length} players as ${format.toUpperCase()}`);
  }

  async function saveSelection() {
    const players = getSelectedPlayers();
    if (players.length === 0) { toast('warning', 'No players selected'); return; }
    const name = prompt('Name this recipient group:');
    if (!name) return;
    try {
      const res = await fetch(`${API}/selection/save`, {
        method: 'POST', headers: headersJson,
        body: JSON.stringify({ name, players: players.map(playerKey) })
      });
      if (res.ok) {
        toast('success', 'Recipient group saved');
        await loadPresets();
      } else toast('error', 'Failed to save group');
    } catch (e) { toast('error', 'Network error'); }
  }

  // ============================================================
  // MESSAGE BUILDER & EMBED PREVIEW
  // ============================================================
  const input = () => document.getElementById('dmcMessageInput');

  function updateCharCounter() {
    const el = document.getElementById('dmcCharCounter');
    if (el && input()) el.textContent = `${input().value.length} / 4000`;
  }

  function insertAtCursor(text) {
    const el = input();
    const start = el.selectionStart, end = el.selectionEnd;
    pushUndo();
    el.value = el.value.slice(0, start) + text + el.value.slice(end);
    el.selectionStart = el.selectionEnd = start + text.length;
    el.focus();
    onMessageChanged();
  }

  function wrapSelection(marker) {
    const el = input();
    const start = el.selectionStart, end = el.selectionEnd;
    const selected = el.value.slice(start, end);
    pushUndo();
    el.value = el.value.slice(0, start) + marker + selected + marker + el.value.slice(end);
    el.selectionStart = start + marker.length;
    el.selectionEnd = end + marker.length;
    el.focus();
    onMessageChanged();
  }

  function pushUndo() {
    state.undoStack.push(input().value);
    if (state.undoStack.length > 100) state.undoStack.shift();
    state.redoStack = [];
  }

  function onMessageChanged() {
    updateCharCounter();
    updatePreview();
    scheduleAutosave();
  }

  function scheduleAutosave() {
    clearTimeout(state.draftTimer);
    const st = document.getElementById('dmcAutosaveStatus');
    if (st) st.textContent = 'Saving…';
    state.draftTimer = setTimeout(async () => {
      try {
        await fetch(`${API}/draft`, { method: 'POST', headers: headersJson, body: JSON.stringify({ content: input().value }) });
        if (st) st.textContent = 'Draft saved ' + new Date().toLocaleTimeString();
      } catch (e) {
        if (st) st.textContent = 'Autosave failed';
      }
    }, 900);
  }

  async function restoreDraft() {
    try {
      const res = await fetch(`${API}/draft`, { headers });
      if (!res.ok) { toast('info', 'No draft found'); return; }
      const data = await res.json();
      if (data && data.content) {
        pushUndo();
        input().value = data.content;
        onMessageChanged();
        toast('success', 'Draft restored');
      } else toast('info', 'No draft found');
    } catch (e) { toast('error', 'Failed to load draft'); }
  }

  async function clearDraft() {
    pushUndo();
    input().value = '';
    onMessageChanged();
    try { await fetch(`${API}/draft`, { method: 'DELETE', headers }); } catch (e) {}
  }

  const EMOJI_LIST = ['😀','😄','😁','😂','🤣','😊','😉','😍','😘','🤔','😎','🥳','😢','😭','😡','👍','👎','🙏','👏','🔥','⚔️','🛡️','🏰','⭐','✅','❌','⚠️','📢','🎉','💪'];

  document.addEventListener('DOMContentLoaded', () => {
    updateCharCounter();

    document.querySelectorAll('.dmc-editor-toolbar [data-md]').forEach(btn => {
      btn.addEventListener('click', () => wrapSelection(btn.dataset.md));
    });

    const emojiPicker = document.getElementById('dmcEmojiPicker');
    if (emojiPicker) {
      emojiPicker.innerHTML = EMOJI_LIST.map(e => `<span>${e}</span>`).join('');
      emojiPicker.addEventListener('click', (e) => {
        if (e.target.tagName === 'SPAN') insertAtCursor(e.target.textContent);
      });
      document.getElementById('dmcEmojiBtn')?.addEventListener('click', () => emojiPicker.classList.toggle('open'));
      document.addEventListener('click', (e) => {
        if (!e.target.closest('#dmcEmojiPicker') && !e.target.closest('#dmcEmojiBtn')) emojiPicker.classList.remove('open');
      });
    }

    document.querySelectorAll('.dmc-var-chip').forEach(chip => {
      chip.addEventListener('click', () => insertAtCursor(chip.dataset.var));
    });

    input()?.addEventListener('input', () => { updateCharCounter(); updatePreview(); scheduleAutosave(); });
    input()?.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) { e.preventDefault(); doRedo(); }
    });

    document.getElementById('dmcUndoBtn')?.addEventListener('click', doUndo);
    document.getElementById('dmcRedoBtn')?.addEventListener('click', doRedo);
    document.getElementById('dmcRestoreDraftBtn')?.addEventListener('click', restoreDraft);
    document.getElementById('dmcClearDraftBtn')?.addEventListener('click', clearDraft);

    document.querySelectorAll('.dmc-preview-toggle .dmc-mini-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.dmc-preview-toggle .dmc-mini-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('dmcDiscordPreview').dataset.mode = btn.dataset.preview;
      });
    });

    // Embed toggle
    document.getElementById('dmcEmbedEnabled')?.addEventListener('change', function () {
      const cfg = document.getElementById('dmcEmbedConfig');
      if (cfg) cfg.style.display = this.checked ? 'flex' : 'none';
      updatePreview();
      updateSummaryStrip();
    });
    ['dmcEmbedTitle', 'dmcEmbedColor', 'dmcEmbedFooter'].forEach(id => {
      document.getElementById(id)?.addEventListener('input', updatePreview);
    });
    ['dmcOptDelay', 'dmcOptBatch'].forEach(id => {
      document.getElementById(id)?.addEventListener('input', updateSummaryStrip);
    });
  });

  function doUndo() {
    if (state.undoStack.length === 0) return;
    state.redoStack.push(input().value);
    input().value = state.undoStack.pop();
    onMessageChanged();
  }
  function doRedo() {
    if (state.redoStack.length === 0) return;
    state.undoStack.push(input().value);
    input().value = state.redoStack.pop();
    onMessageChanged();
  }

  function replaceVariables(text, player) {
    const now = new Date();
    const map = {
      '{username}': player?.username || 'username',
      '{display_name}': player?.displayName || player?.username || 'Player',
      '{discord_id}': player?.discordId || '',
      '{mention}': player?.discordId ? `<@${player.discordId}>` : '@Player',
      '{building}': player?.building || 'Unassigned',
      '{might}': player?.might ? fmtMight(player.might) : 'N/A',
      '{rank}': player?.rank || player?.role || 'Member',
      '{officer}': window.currentUser?.username || 'Officer',
      '{server}': window.currentUser?.serverName || 'HyperCity',
      '{guild}': window.currentUser?.guildName || 'HyperCity',
      '{date}': now.toLocaleDateString(),
      '{time}': now.toLocaleTimeString(),
      '{language}': player?.language || 'en'
    };
    return String(text || '').replace(/\{[a-z_]+\}/gi, m => (m.toLowerCase() in map ? map[m.toLowerCase()] : m));
  }

  function updatePreview() {
    const sample = getSelectedPlayers()[0] || state.filtered[0] || null;
    const rawText = input()?.value || 'Your message preview will appear here…';
    const text = replaceVariables(rawText, sample);

    const previewTime = document.getElementById('dmcPreviewTime');
    if (previewTime) previewTime.textContent = 'Today at ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const embedOn = document.getElementById('dmcEmbedEnabled')?.checked;
    const plainEl = document.getElementById('dmcPreviewText');
    const embedEl = document.getElementById('dmcPreviewEmbed');
    if (embedOn && embedEl) {
      if (plainEl) plainEl.style.display = 'none';
      embedEl.style.display = 'block';
      embedEl.style.borderLeftColor = document.getElementById('dmcEmbedColor')?.value || '#5865f2';
      document.getElementById('dmcPreviewEmbedTitle').textContent = replaceVariables(document.getElementById('dmcEmbedTitle')?.value || 'Warboard Notice', sample);
      document.getElementById('dmcPreviewEmbedDesc').textContent = text;
      const footerVal = document.getElementById('dmcEmbedFooter')?.value || '';
      document.getElementById('dmcPreviewEmbedFooter').textContent = footerVal ? replaceVariables(footerVal, sample) : '';
    } else {
      if (plainEl) {
        plainEl.style.display = 'block';
        plainEl.textContent = text;
      }
      if (embedEl) embedEl.style.display = 'none';
    }

    const attWrap = document.getElementById('dmcPreviewAttachments');
    if (attWrap) {
      attWrap.innerHTML = state.attachments.map(a => {
        if (a.type.startsWith('image')) return `<img src="${a.url}">`;
        if (a.type.startsWith('video')) return `<video src="${a.url}" controls></video>`;
        return `<div class="dmc-row-sub">${escapeHtml(a.file.name)}</div>`;
      }).join('');
    }
  }

  function updateSummaryStrip() {
    const count = state.selected.size;
    const delayMs = parseInt(document.getElementById('dmcOptDelay')?.value, 10) || 1500;
    const estSec = Math.round((count * Math.min(delayMs, 600)) / 1000);
    const estStr = estSec >= 60 ? `${Math.floor(estSec / 60)}m ${estSec % 60}s` : `${estSec}s`;
    const rEl = document.getElementById('dmcSumRecipients');
    const eEl = document.getElementById('dmcSumEta');
    const fEl = document.getElementById('dmcSumFormat');
    if (rEl) rEl.textContent = count;
    if (eEl) eEl.textContent = count ? estStr : '0s';
    if (fEl) fEl.textContent = document.getElementById('dmcEmbedEnabled')?.checked ? 'Rich Embed' : 'Plain Text';
  }

  // ============================================================
  // ATTACHMENTS
  // ============================================================
  document.addEventListener('DOMContentLoaded', () => {
    const dropzone = document.getElementById('dmcDropzone');
    const fileInput = document.getElementById('dmcFileInput');
    if (!dropzone || !fileInput) return;
    dropzone.addEventListener('click', () => fileInput.click());
    ['dragenter', 'dragover'].forEach(evt => dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach(evt => dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove('dragover'); }));
    dropzone.addEventListener('drop', (e) => handleFiles(e.dataTransfer.files));
    fileInput.addEventListener('change', (e) => handleFiles(e.target.files));
  });

  function handleFiles(fileList) {
    const maxSize = window.__ENV__?.MAX_DM_ATTACHMENT_SIZE || 8 * 1024 * 1024;
    Array.from(fileList).forEach(file => {
      if (state.attachments.length >= 5) { toast('warning', 'Max 5 attachments allowed'); return; }
      if (file.size > maxSize) { toast('warning', `${file.name} exceeds max size`); return; }
      const id = 'att_' + Math.random().toString(36).slice(2);
      const url = URL.createObjectURL(file);
      state.attachments.push({ id, file, url, type: file.type });
    });
    renderAttachments();
    updatePreview();
  }

  function renderAttachments() {
    const list = document.getElementById('dmcAttachList');
    if (!list) return;
    list.innerHTML = state.attachments.map(a => {
      let inner;
      if (a.type.startsWith('image')) inner = `<img src="${a.url}">`;
      else if (a.type.startsWith('video')) inner = `<video src="${a.url}"></video>`;
      else inner = `<i class="bi bi-file-earmark-text" style="font-size:1.6rem;"></i>`;
      return `<div class="dmc-attach-item" data-id="${a.id}">${inner}<button class="dmc-attach-remove" data-remove="${a.id}">&times;</button></div>`;
    }).join('');
    document.getElementById('dmcAttachCounter').textContent =
      state.attachments.length ? `${state.attachments.length} attachment(s)` : '';
    list.querySelectorAll('[data-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.attachments = state.attachments.filter(a => a.id !== btn.dataset.remove);
        renderAttachments();
        updatePreview();
      });
    });
  }

  // ============================================================
  // SEND / TEST SEND / SCHEDULE
  // ============================================================
  function collectSendOptions() {
    return {
      delayMs: parseInt(document.getElementById('dmcOptDelay').value, 10) || 0,
      batchSize: parseInt(document.getElementById('dmcOptBatch').value, 10) || 5,
      retryCount: parseInt(document.getElementById('dmcOptRetry').value, 10) || 0,
      randomDelay: document.getElementById('dmcOptRandomDelay').checked,
      randomOrder: document.getElementById('dmcOptRandomOrder').checked,
      skipClosedDMs: document.getElementById('dmcOptSkipClosed').checked,
      skipInvalid: document.getElementById('dmcOptSkipInvalid').checked,
      typingIndicator: document.getElementById('dmcOptTyping').checked,
      dryRun: document.getElementById('dmcOptDryRun').checked,
      continueOnError: document.getElementById('dmcOptContinueOnError').checked
    };
  }

  function collectEmbedConfig() {
    const enabled = Boolean(document.getElementById('dmcEmbedEnabled')?.checked);
    return {
      enabled,
      title: document.getElementById('dmcEmbedTitle')?.value.trim() || 'Warboard Notice',
      color: document.getElementById('dmcEmbedColor')?.value || '#5865f2',
      footer: document.getElementById('dmcEmbedFooter')?.value.trim() || ''
    };
  }

  async function sendMessage({ test = false, scheduledAt = null } = {}) {
    const players = test ? [getSelectedPlayers()[0] || state.filtered[0]].filter(Boolean) : getSelectedPlayers();
    if (players.length === 0) { toast('warning', 'Select at least one recipient'); return; }
    if (!input().value.trim()) { toast('warning', 'Message content is empty'); return; }

    const payload = {
      recipients: players.map(p => ({
        type: p.type || 'discord',
        id: p.discordId || p.id,
        discordId: p.discordId || null,
        username: p.username,
        displayName: p.displayName || p.username,
        avatar: p.avatar,
        building: p.building || null,
        might: p.might || null,
        rank: p.role || null
      })),
      content: input().value,
      embed: collectEmbedConfig(),
      options: collectSendOptions(),
      test,
      scheduledAt
    };

    const btn = test ? document.getElementById('dmcTestSendBtn') : document.getElementById('dmcSendNowBtn');
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border-sm"></span> Sending...';

    try {
      let res;
      if (state.attachments.length > 0) {
        const form = new FormData();
        form.append('payload', JSON.stringify(payload));
        state.attachments.forEach(a => form.append('attachments', a.file));
        res = await fetch(`${API}/send`, { method: 'POST', headers, body: form });
      } else {
        res = await fetch(`${API}/send`, { method: 'POST', headers: headersJson, body: JSON.stringify(payload) });
      }
      const data = await res.json();
      if (res.ok) {
        if (data.scheduled) {
          toast('success', `Scheduled for ${new Date(data.scheduledAt).toLocaleString()}`);
          document.getElementById('dmcScheduleRow').style.display = 'none';
          loadScheduled();
        } else {
          toast('success', test ? 'Test message queued' : `Queued ${data.total || players.length} message(s)`);
          if (data.jobId) trackJob(data.jobId);
        }
      } else {
        toast('error', data.error || 'Send failed');
      }
    } catch (e) {
      toast('error', 'Network error while sending');
    } finally {
      btn.disabled = false;
      btn.innerHTML = original;
    }
  }

  function trackJob(jobId) {
    state.job = { id: jobId };
    resetDeliveryUI();
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('dmcSendNowBtn')?.addEventListener('click', () => sendMessage({ test: false }));
    document.getElementById('dmcTestSendBtn')?.addEventListener('click', () => sendMessage({ test: true }));
    document.getElementById('dmcScheduleBtn')?.addEventListener('click', () => {
      const row = document.getElementById('dmcScheduleRow');
      row.style.display = row.style.display === 'none' ? 'flex' : 'none';
    });
    document.getElementById('dmcConfirmScheduleBtn')?.addEventListener('click', () => {
      const at = document.getElementById('dmcScheduleAt').value;
      if (!at) { toast('warning', 'Pick a date/time'); return; }
      sendMessage({ scheduledAt: at });
    });

    document.getElementById('dmcPauseBtn')?.addEventListener('click', () => jobAction('pause'));
    document.getElementById('dmcResumeBtn')?.addEventListener('click', () => jobAction('resume'));
    document.getElementById('dmcCancelBtn')?.addEventListener('click', () => jobAction('cancel'));
  });

  async function jobAction(action) {
    if (!state.job) { toast('info', 'No active job'); return; }
    try {
      const res = await fetch(`${API}/status`, {
        method: 'POST', headers: headersJson,
        body: JSON.stringify({ jobId: state.job.id, action })
      });
      if (res.ok) toast('success', `Job ${action}d`);
      else toast('error', `Failed to ${action} job`);
    } catch (e) { toast('error', 'Network error'); }
  }

  function resetDeliveryUI() {
    document.getElementById('dmcProgressFill').style.width = '0%';
    document.getElementById('dmcProgressPct').textContent = '0%';
    document.getElementById('dmcProgressEta').textContent = 'ETA: —';
    ['dlvCurrent', 'dlvBuilding', 'dlvSpeed'].forEach(id => document.getElementById(id).textContent = '—');
    ['dlvRemaining', 'dlvSuccess', 'dlvFailed', 'dlvSkipped', 'dlvTotal'].forEach(id => document.getElementById(id).textContent = '0');
  }

  // ============================================================
  // SCHEDULED & SENT DMS (RECALL)
  // ============================================================
  async function loadScheduled() {
    try {
      const res = await fetch(`${API}/scheduled`, { headers });
      const data = await res.json();
      state.scheduled = data.items || [];
      document.getElementById('dmcScheduledCount').textContent = state.scheduled.length;
      const tbody = document.getElementById('dmcScheduledTbody');
      const empty = document.getElementById('dmcScheduledEmpty');
      if (!tbody || !empty) return;
      if (state.scheduled.length === 0) {
        tbody.innerHTML = '';
        empty.style.display = 'block';
        return;
      }
      empty.style.display = 'none';
      tbody.innerHTML = state.scheduled.map(s => `
        <tr>
          <td>${new Date(s.scheduledAt).toLocaleString()}</td>
          <td>${s.recipientCount}</td>
          <td class="dmc-row-sub">${escapeHtml(s.preview)}</td>
          <td><button class="dmc-mini-btn danger" data-cancel-sched="${escapeHtml(s.id)}">Cancel</button></td>
        </tr>`).join('');
      tbody.querySelectorAll('[data-cancel-sched]').forEach(btn => {
        btn.addEventListener('click', async () => {
          await fetch(`${API}/scheduled/${btn.dataset.cancelSched}`, { method: 'DELETE', headers });
          toast('info', 'Scheduled DM cancelled');
          loadScheduled();
        });
      });
    } catch (_) {}
  }

  async function loadSentMessages() {
    try {
      const res = await fetch(`${API}/sent-messages?limit=40`, { headers });
      const data = await res.json();
      const items = data.items || [];
      const tbody = document.getElementById('dmcSentTbody');
      const empty = document.getElementById('dmcSentEmpty');
      if (!tbody || !empty) return;
      if (items.length === 0) {
        tbody.innerHTML = '';
        empty.style.display = 'block';
        return;
      }
      empty.style.display = 'none';
      tbody.innerHTML = items.map(m => {
        const active = m.delete_status === 'active';
        return `
          <tr>
            <td>${new Date(m.sent_at).toLocaleString()}</td>
            <td>${escapeHtml(m.username || m.discord_user_id)}</td>
            <td class="dmc-row-sub">${escapeHtml((m.message_content || '').slice(0, 70))}</td>
            <td><span class="dmc-status-badge ${active ? 'ok' : 'warn'}">${escapeHtml(m.delete_status)}</span></td>
            <td>${active ? `<button class="dmc-mini-btn danger" data-recall-id="${m.id}"><i class="bi bi-trash3"></i> Recall</button>` : '—'}</td>
          </tr>`;
      }).join('');
      tbody.querySelectorAll('[data-recall-id]').forEach(btn => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          const r = await fetch(`/api/warboard/dm-delete`, {
            method: 'POST', headers: headersJson,
            body: JSON.stringify({ ids: [parseInt(btn.dataset.recallId, 10)] })
          });
          if (r.ok) { toast('success', 'Message recalled'); loadSentMessages(); }
          else { toast('error', 'Recall failed'); btn.disabled = false; }
        });
      });
    } catch (_) {}
  }

  // ============================================================
  // SOCKET.IO — live progress, queue, logs
  // ============================================================
  let socket = null;
  function initSocket() {
    if (typeof io === 'undefined') return;
    socket = io({ path: (window.__BASE_PATH__ || '') + '/socket.io/' });
    const dot = document.getElementById('dmcLiveDot');
    const status = document.getElementById('dmcLiveStatus');

    socket.on('connect', () => { if (dot) dot.className = 'dot'; if (status) status.textContent = 'Live'; setBadge('statSocket', 'Connected'); });
    socket.on('disconnect', () => { if (dot) dot.className = 'dot disconnected'; if (status) status.textContent = 'Reconnecting…'; setBadge('statSocket', 'Disconnected'); });

    socket.on('dm:progress', (data) => {
      const pct = data.total ? Math.round((data.processed / data.total) * 100) : 0;
      document.getElementById('dmcProgressFill').style.width = pct + '%';
      document.getElementById('dmcProgressPct').textContent = pct + '%';
      document.getElementById('dmcProgressEta').textContent = 'ETA: ' + (data.eta || '—');
      document.getElementById('dlvCurrent').textContent = data.currentUsername || '—';
      document.getElementById('dlvBuilding').textContent = data.currentBuilding || '—';
      document.getElementById('dlvSpeed').textContent = data.speed || '—';
      document.getElementById('dlvRemaining').textContent = Math.max((data.total || 0) - (data.processed || 0), 0);
      document.getElementById('dlvSuccess').textContent = data.success || 0;
      document.getElementById('dlvFailed').textContent = data.failed || 0;
      document.getElementById('dlvSkipped').textContent = data.skipped || 0;
      document.getElementById('dlvTotal').textContent = data.total || 0;
    });

    socket.on('dm:queue', (data) => renderQueue(data.items || []));
    socket.on('dm:logs', (data) => addLog(data));
    socket.on('dm:sent', (data) => addLog({ level: 'success', message: `${data.dryRun ? '[DRY] ' : ''}Sent to ${data.username || data.playerId}` }));
    socket.on('dm:failed', (data) => addLog({ level: 'error', message: data.error || 'Delivery failed', player_name: data.username }));
    socket.on('dm:completed', (data) => {
      toast('success', `Delivery complete: ${data.success || 0} sent, ${data.failed || 0} failed`);
      state.job = null;
      loadDashboard();
    });
    socket.on('dm:paused', () => toast('info', 'Delivery paused'));
    socket.on('dm:resumed', () => toast('info', 'Delivery resumed'));
    socket.on('dm:cancelled', () => { toast('warning', 'Delivery cancelled'); state.job = null; });
    socket.on('dm:statistics', (data) => renderStats(data));
  }

  function renderQueue(items) {
    const list = document.getElementById('dmcQueueList');
    document.getElementById('dmcQueueCount').textContent = items.length;
    if (items.length === 0) {
      list.innerHTML = '<div class="dmc-empty-state small"><i class="bi bi-inbox"></i><p>No queue yet</p></div>';
      return;
    }
    list.innerHTML = items.map(it => `
      <div class="dmc-queue-item">
        <img src="${escapeHtml(it.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png')}" onerror="this.src='https://cdn.discordapp.com/embed/avatars/0.png'">
        <span class="qname">${escapeHtml(it.displayName || it.playerId)}</span>
        <span class="qstatus">${escapeHtml(it.status || 'pending')}</span>
      </div>`).join('');
  }

  function addLog(entry) {
    state.logs.push({ ...entry, time: new Date().toLocaleTimeString() });
    if (state.logs.length > 500) state.logs.shift();
    renderLogs();
  }

  function renderLogs() {
    const console_ = document.getElementById('dmcLogConsole');
    if (!console_) return;
    const search = (document.getElementById('dmcLogSearch')?.value || '').toLowerCase();
    const filtered = search ? state.logs.filter(l => JSON.stringify(l).toLowerCase().includes(search)) : state.logs;
    if (filtered.length === 0) {
      console_.innerHTML = '<div class="dmc-empty-state small"><i class="bi bi-terminal"></i><p>No logs yet</p></div>';
      return;
    }
    console_.innerHTML = filtered.slice(-300).map(l => `
      <div class="dmc-log-line ${l.level || 'info'}">
        <span class="t">${l.time}</span>
        <span class="lvl">${(l.level || 'info').toUpperCase()}</span>
        <span class="m">${escapeHtml(l.message || l.action || '')}${l.player_name ? ' — ' + escapeHtml(l.player_name) : ''}</span>
      </div>`).join('');
    console_.scrollTop = console_.scrollHeight;
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('dmcLogSearch')?.addEventListener('input', renderLogs);
    document.getElementById('dmcClearLogsBtn')?.addEventListener('click', () => { state.logs = []; renderLogs(); });
    document.getElementById('dmcDownloadLogsBtn')?.addEventListener('click', () => {
      const text = state.logs.map(l => `[${l.time}] ${(l.level || 'info').toUpperCase()} ${l.message || ''} ${l.player_name || ''}`).join('\n');
      downloadFile('dm_logs.txt', text, 'text/plain');
    });
  });

  // ============================================================
  // HISTORY
  // ============================================================
  async function loadHistory(page = 1) {
    state.historyPage = page;
    const search = document.getElementById('dmcHistorySearch').value.trim();
    const date = document.getElementById('dmcHistoryDate').value;
    const status = document.getElementById('dmcHistoryStatus').value;
    const params = new URLSearchParams({ page, search, date, status });
    try {
      const res = await fetch(`${API}/history?${params}`, { headers });
      const data = await res.json();
      renderHistory(data.items || []);
      renderHistoryPagination(data.page || 1, data.pages || 1);
    } catch (e) {
      renderHistory([]);
    }
  }

  function renderHistory(items) {
    const tbody = document.getElementById('dmcHistoryTbody');
    const empty = document.getElementById('dmcHistoryEmpty');
    if (!tbody || !empty) return;
    if (items.length === 0) { tbody.innerHTML = ''; empty.style.display = 'block'; return; }
    empty.style.display = 'none';
    tbody.innerHTML = items.map(it => `
      <tr>
        <td>${new Date(it.created_at).toLocaleString()}</td>
        <td>${it.recipients || 0}</td>
        <td style="color:var(--accent-green)">${it.success || 0}</td>
        <td style="color:var(--danger)">${it.failed || 0}</td>
        <td>${escapeHtml(it.buildingName || it.mode || '—')}</td>
        <td class="dmc-row-sub">${escapeHtml(it.details || '—')}</td>
      </tr>`).join('');
  }

  function renderHistoryPagination(page, pages) {
    const el = document.getElementById('dmcHistoryPagination');
    if (!el) return;
    let html = '';
    for (let i = 1; i <= pages; i++) {
      html += `<button class="${i === page ? 'active' : ''}" data-page="${i}">${i}</button>`;
    }
    el.innerHTML = html || '';
    el.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => loadHistory(parseInt(btn.dataset.page, 10))));
  }

  document.addEventListener('DOMContentLoaded', () => {
    let t;
    ['dmcHistorySearch', 'dmcHistoryDate', 'dmcHistoryStatus'].forEach(id => {
      document.getElementById(id)?.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => loadHistory(1), 250); });
      document.getElementById(id)?.addEventListener('change', () => loadHistory(1));
    });
    document.getElementById('dmcHistoryExportCsv')?.addEventListener('click', async () => {
      const res = await fetch(`${API}/history?page=1&limit=10000`, { headers });
      const data = await res.json();
      const rows = (data.items || []).map(it => `"${it.created_at}","${it.recipients}","${it.success}","${it.failed}"`).join('\n');
      downloadFile('dm_history.csv', 'date,recipients,success,failed\n' + rows, 'text/csv');
    });
    document.getElementById('dmcHistoryExportJson')?.addEventListener('click', async () => {
      const res = await fetch(`${API}/history?page=1&limit=10000`, { headers });
      const data = await res.json();
      downloadFile('dm_history.json', JSON.stringify(data.items || [], null, 2), 'application/json');
    });

    document.getElementById('dmcRefreshScheduledBtn')?.addEventListener('click', loadScheduled);
    document.getElementById('dmcRefreshSentBtn')?.addEventListener('click', loadSentMessages);
    document.getElementById('dmcRecallAllBtn')?.addEventListener('click', () => {
      const runRecallAll = async () => {
        const res = await fetch('/api/warboard/dm-delete-all', { method: 'POST', headers: headersJson });
        const data = await res.json();
        if (res.ok) { toast('success', `Recalled ${data.succeeded || 0} messages`); loadSentMessages(); }
        else toast('error', data.error || 'Recall failed');
      };
      if (window.confirmModal) {
        window.confirmModal.open({
          title: 'Recall All Active DMs?',
          message: 'This will delete all active DMs sent by the bot from Discord.',
          confirmText: 'Recall All',
          requireConfirmText: 'CONFIRM',
          onConfirm: runRecallAll
        });
      } else if (confirm('Recall all active DMs sent by the bot?')) {
        runRecallAll();
      }
    });
  });

  // ============================================================
  // TABS & SETTINGS
  // ============================================================
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem('dmcSettings') || '{}');
      if (s.defaultBatch) document.getElementById('dmcOptBatch').value = s.defaultBatch;
      if (s.defaultDelay) document.getElementById('dmcOptDelay').value = s.defaultDelay;
      document.getElementById('dmcSettingSounds').checked = Boolean(s.sounds);
      document.getElementById('dmcSettingDesktopNotif').checked = Boolean(s.desktopNotif);
      document.getElementById('dmcSettingDefaultBatch').value = s.defaultBatch || 5;
      document.getElementById('dmcSettingDefaultDelay').value = s.defaultDelay || 1500;
    } catch (_) {}
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.dmc-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.dmc-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.dmc-panel').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(tab.dataset.panel)?.classList.add('active');
        if (tab.dataset.panel === 'historyPanel') loadHistory(1);
        if (tab.dataset.panel === 'scheduledPanel') loadScheduled();
        if (tab.dataset.panel === 'recallPanel') loadSentMessages();
      });
    });
    document.getElementById('dmcHistoryBtn')?.addEventListener('click', () => {
      document.querySelector('.dmc-tab[data-panel="historyPanel"]')?.click();
    });
    document.getElementById('dmcSettingsBtn')?.addEventListener('click', () => {
      document.querySelector('.dmc-tab[data-panel="settingsPanel"]')?.click();
    });
    document.getElementById('dmcRefreshBtn')?.addEventListener('click', async () => {
      toast('info', 'Refreshing…');
      await Promise.all([loadDashboard(), loadPlayers(), loadTemplates(), loadPresets(), loadScheduled()]);
      toast('success', 'Refreshed');
    });
    document.getElementById('dmcPreviewBtn')?.addEventListener('click', () => {
      document.getElementById('dmcDiscordPreview')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    document.getElementById('dmcExportBtn')?.addEventListener('click', () => exportSelected('csv'));
    document.getElementById('dmcSaveSettingsBtn')?.addEventListener('click', () => {
      const s = {
        sounds: document.getElementById('dmcSettingSounds').checked,
        desktopNotif: document.getElementById('dmcSettingDesktopNotif').checked,
        defaultBatch: parseInt(document.getElementById('dmcSettingDefaultBatch').value, 10) || 5,
        defaultDelay: parseInt(document.getElementById('dmcSettingDefaultDelay').value, 10) || 1500
      };
      localStorage.setItem('dmcSettings', JSON.stringify(s));
      document.getElementById('dmcOptBatch').value = s.defaultBatch;
      document.getElementById('dmcOptDelay').value = s.defaultDelay;
      updateSummaryStrip();
      toast('success', 'Settings saved');
    });
  });

  // ============================================================
  // KEYBOARD SHORTCUTS
  // ============================================================
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendMessage({ test: false }); }
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); scheduleAutosave(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'f' && tag !== 'input' && tag !== 'textarea') {
      e.preventDefault(); document.getElementById('dmcSearchInput')?.focus();
    }
    if (e.key === 'Escape') { state.selected.clear(); applyFiltersAndRender(); }
  });

  // ============================================================
  // INIT
  // ============================================================
  document.addEventListener('DOMContentLoaded', async () => {
    loadSettings();
    initSocket();
    await Promise.all([loadDashboard(), loadPlayers(), loadTemplates(), loadPresets(), loadScheduled()]);
    updatePreview();
    updateSummaryStrip();
    setInterval(() => {
      const el = document.getElementById('statServerTime');
      if (el) el.textContent = new Date().toLocaleTimeString();
    }, 1000);
  });

})();
