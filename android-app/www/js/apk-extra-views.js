// android-app/www/js/apk-extra-views.js
// Full Web-Parity Tabs for Offline-First Castle Hunt APK
(function (window) {
  'use strict';

  let currentProfile = null;
  function hasPerm(perm) {
    if (!currentProfile) return false;
    const roles = Array.isArray(currentProfile.roles) ? currentProfile.roles : [];
    const perms = Array.isArray(currentProfile.permissions) ? currentProfile.permissions : [];
    if (currentProfile.isOwner || roles.includes('owner')) return true;
    return perms.includes(perm);
  }
  function isOwnerUser() {
    if (!currentProfile) return false;
    const roles = Array.isArray(currentProfile.roles) ? currentProfile.roles : [];
    return Boolean(currentProfile.isOwner || roles.includes('owner'));
  }

  function app() { return window.CastleApp || {}; }
  function esc(v) { return app().esc ? app().esc(v) : String(v ?? ''); }
  function toast(t, title, msg) { return app().toast?.(t, title, msg); }
  function fmtIst(iso) { return app().formatIst ? app().formatIst(iso) : String(iso || ''); }

  async function apiJson(path, options = {}) {
    const res = await window.CastleSync.apiFetch(path, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function renderNeedsAuth(el, title, icon) {
    el.innerHTML = `
      <div class="ch-card">
        <div class="ch-card-head">
          <h3 class="ch-card-title"><i class="bi ${icon}"></i> ${esc(title)}</h3>
        </div>
        <div class="ch-muted" style="margin-bottom:12px;">Sign in with Discord and connect to the server to view and manage ${esc(title)}.</div>
        <button class="btn btn-primary btn-sm" data-extra-login><i class="bi bi-discord"></i> Sign In / Sync</button>
      </div>
    `;
    el.querySelector('[data-extra-login]')?.addEventListener('click', () => app().startDiscordLogin?.());
  }

  async function safeRender(viewId, title, icon, loader) {
    const el = document.getElementById(viewId);
    if (!el) return;
    const tok = await window.CastleSync.prefGet('access_token', '');
    if (!tok) return renderNeedsAuth(el, title, icon);
    el.innerHTML = `<div class="ch-card"><div class="ch-card-head"><h3 class="ch-card-title"><i class="bi ${icon}"></i> ${esc(title)}</h3></div><div class="ch-muted">Loading ${esc(title)}...</div></div>`;
    try {
      await loader(el);
    } catch (err) {
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head">
            <h3 class="ch-card-title"><i class="bi ${icon}"></i> ${esc(title)}</h3>
            <button class="btn btn-ghost btn-sm" data-extra-retry><i class="bi bi-arrow-clockwise"></i> Retry</button>
          </div>
          <div class="ch-muted">${esc(err.message || 'Unable to load from server')}</div>
        </div>
      `;
      el.querySelector('[data-extra-retry]')?.addEventListener('click', () => safeRender(viewId, title, icon, loader));
    }
  }

  // ── 1. ANALYTICS ──
  function renderAnalytics() {
    return safeRender('view-analytics', 'Analytics', 'bi-bar-chart-line', async (el) => {
      const [overview, devices, browsers] = await Promise.all([
        apiJson('/api/analytics/overview'),
        apiJson('/api/analytics/devices').catch(() => []),
        apiJson('/api/analytics/browsers').catch(() => []),
      ]);
      el.innerHTML = `
        <div class="ch-stat-grid">
          <div class="ch-stat-box"><div class="ch-stat-lbl">Total Users</div><div class="ch-stat-val">${esc(overview.totalUsers)}</div></div>
          <div class="ch-stat-box"><div class="ch-stat-lbl">Active Sessions</div><div class="ch-stat-val">${esc(overview.activeSessions)}</div></div>
          <div class="ch-stat-box"><div class="ch-stat-lbl">7d Signups</div><div class="ch-stat-val">${esc(overview.signupsLast7Days)}</div></div>
          <div class="ch-stat-box"><div class="ch-stat-lbl">Notifications</div><div class="ch-stat-val">${esc(overview.totalNotifications)}</div></div>
        </div>
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-phone"></i> Active Devices</h3></div>
          ${devices.length ? devices.map((d) => `<div class="ch-table-row"><strong>${esc(d.device_type || 'Unknown')}</strong><span class="ch-badge-pill">${esc(d.count)}</span></div>`).join('') : '<div class="ch-muted">No device stats.</div>'}
        </div>
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-globe"></i> Browsers</h3></div>
          ${browsers.length ? browsers.map((b) => `<div class="ch-table-row"><strong>${esc(b.name || 'App / Other')}</strong><span class="ch-badge-pill">${esc(b.count)}</span></div>`).join('') : '<div class="ch-muted">No browser stats.</div>'}
        </div>
      `;
    });
  }

  // ── 2. BOT MANAGER ──
  function renderBot() {
    return safeRender('view-bot', 'Bot Manager', 'bi-robot', async (el) => {
      const cmds = await apiJson('/api/commands');
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head">
            <h3 class="ch-card-title"><i class="bi bi-robot"></i> Discord Commands (${cmds.length})</h3>
            <button id="ch-db-opt-btn" class="btn btn-ghost btn-sm"><i class="bi bi-speedometer2"></i> Optimize DB</button>
          </div>
          <input id="ch-cmd-search" class="ch-input" placeholder="Filter slash commands..." style="margin-bottom:10px;" />
          <div id="ch-cmd-list"></div>
        </div>
      `;
      const draw = (q = '') => {
        const needle = q.trim().toLowerCase();
        const filtered = needle ? cmds.filter((c) => c.name.toLowerCase().includes(needle) || (c.description || '').toLowerCase().includes(needle)) : cmds;
        document.getElementById('ch-cmd-list').innerHTML = filtered.length ? filtered.map((c) => `
          <div class="ch-switch-row">
            <div style="min-width:0;">
              <strong>/${esc(c.name)}</strong>
              <div class="ch-muted">${esc(c.description)}</div>
            </div>
            <button class="ch-toggle ${c.enabled ? 'on' : ''}" data-cmd="${esc(c.name)}" aria-label="Toggle /${esc(c.name)}"></button>
          </div>
        `).join('') : '<div class="ch-muted">No matching commands.</div>';

        document.querySelectorAll('[data-cmd]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const name = btn.dataset.cmd;
            const next = !btn.classList.contains('on');
            btn.disabled = true;
            try {
              await apiJson('/api/commands/toggle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ command: name, enabled: next }),
              });
              const item = cmds.find((x) => x.name === name);
              if (item) item.enabled = next;
              btn.classList.toggle('on', next);
              toast('ok', 'Command Updated', `/${name} ${next ? 'enabled' : 'disabled'}`);
            } catch (e) { toast('err', 'Failed', e.message); }
            finally { btn.disabled = false; }
          });
        });
      };
      draw();
      document.getElementById('ch-cmd-search')?.addEventListener('input', (e) => draw(e.target.value));
      document.getElementById('ch-db-opt-btn')?.addEventListener('click', async () => {
        try {
          await apiJson('/api/db/optimize', { method: 'POST' });
          toast('ok', 'DB Optimized', 'SQLite VACUUM/ANALYZE completed.');
        } catch (e) { toast('err', 'Optimize Failed', e.message); }
      });
    });
  }

  // ── 3. MODERATION ──
  function renderModeration() {
    return safeRender('view-moderation', 'Moderation', 'bi-shield-exclamation', async (el) => {
      const data = await apiJson('/api/members?page=1');
      const items = data.items || [];
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-shield-exclamation"></i> Member Moderation</h3></div>
          <div style="display:flex;gap:8px;margin-bottom:10px;">
            <input id="ch-mod-q" class="ch-input" placeholder="Search member username..." />
            <button id="ch-mod-search-btn" class="btn btn-primary btn-sm">Search</button>
          </div>
          <div id="ch-mod-list"></div>
        </div>
      `;
      const drawList = (rows) => {
        document.getElementById('ch-mod-list').innerHTML = rows.length ? rows.map((m) => `
          <div class="ch-table-row">
            <div><strong>${esc(m.username)}</strong><div class="ch-muted">Notes: ${esc(m.notes_count || 0)} · ID: ${esc(m.id)}</div></div>
            <button class="btn btn-ghost btn-sm" data-mod-id="${esc(m.id)}">Moderate</button>
          </div>
        `).join('') : '<div class="ch-muted">No members found.</div>';

        document.querySelectorAll('[data-mod-id]').forEach((b) => {
          b.addEventListener('click', () => openMemberModModal(b.dataset.modId));
        });
      };
      drawList(items);
      document.getElementById('ch-mod-search-btn')?.addEventListener('click', async () => {
        const q = document.getElementById('ch-mod-q').value || '';
        const res = await apiJson(`/api/members/search?q=${encodeURIComponent(q)}`);
        drawList(res.items || []);
      });
    });
  }

  async function openMemberModModal(memberId) {
    try {
      const d = await apiJson(`/api/members/${encodeURIComponent(memberId)}`);
      const m = d.member;
      const body = `
        <div class="ch-form-grid" style="margin-bottom:12px;">
          <input id="ch-mod-reason" class="ch-input" placeholder="Reason or note text..." />
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-ghost btn-sm" data-mact="notes"><i class="bi bi-sticky"></i> Add Note</button>
            <button class="btn btn-primary btn-sm" data-mact="warn"><i class="bi bi-exclamation-triangle"></i> Warn</button>
            <button class="btn btn-ghost btn-sm" data-mact="timeout"><i class="bi bi-clock"></i> Timeout 10m</button>
            <button class="btn btn-ghost btn-sm" data-mact="ban" style="color:#fca5a5;"><i class="bi bi-slash-circle"></i> Ban</button>
          </div>
        </div>
        <div><strong>Warnings (${d.warnings.length}) · Notes (${d.notes.length}) · Active Bans (${d.bans.length})</strong></div>
        <div style="margin-top:8px;">
          ${d.warnings.map((w) => `<div class="ch-table-row"><span>[WARN] ${esc(w.reason)}</span><span class="ch-muted">${esc((w.created_at || '').slice(0, 10))}</span></div>`).join('')}
          ${d.notes.map((n) => `<div class="ch-table-row"><span>[NOTE] ${esc(n.note)}</span><span class="ch-muted">${esc((n.created_at || '').slice(0, 10))}</span></div>`).join('')}
        </div>
      `;
      app().openModal(m.username, `Member #${m.id}`, 'assets/icons/icon-192x192.png', body);
      document.querySelectorAll('[data-mact]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const text = (document.getElementById('ch-mod-reason')?.value || '').trim();
          if (!text) return toast('err', 'Required', 'Enter a reason or note.');
          const act = btn.dataset.mact;
          const payload = act === 'notes' ? { note: text } : (act === 'timeout' ? { reason: text, minutes: 10 } : { reason: text });
          try {
            await apiJson(`/api/members/${encodeURIComponent(memberId)}/${act}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            });
            toast('ok', 'Action Applied', `${act} recorded for ${m.username}`);
            openMemberModModal(memberId);
          } catch (e) { toast('err', 'Failed', e.message); }
        });
      });
    } catch (e) { toast('err', 'Failed', e.message); }
  }

  // ── 4. EVENTS ──
  function renderEvents() {
    return safeRender('view-events', 'Events', 'bi-calendar-event', async (el) => {
      const events = await apiJson('/api/events');
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-plus-circle"></i> Create Event</h3></div>
          <div class="ch-form-grid">
            <input id="ch-ev-name" class="ch-input" placeholder="Event Name" />
            <input id="ch-ev-date" type="datetime-local" class="ch-input" />
            <input id="ch-ev-desc" class="ch-input" placeholder="Description (optional)" />
            <button id="ch-ev-create" class="btn btn-primary btn-sm">Add Event</button>
          </div>
        </div>
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-calendar-event"></i> Events (${events.length})</h3></div>
          ${events.length ? events.map((ev) => `
            <div class="ch-table-row">
              <div>
                <strong>${esc(ev.name)}</strong>
                <div class="ch-muted">${esc(ev.event_date || 'No date')} ${ev.description ? '· ' + esc(ev.description) : ''}</div>
              </div>
              <button class="btn btn-ghost btn-sm" data-del-ev="${esc(ev.id)}"><i class="bi bi-trash3"></i></button>
            </div>
          `).join('') : '<div class="ch-muted">No events scheduled.</div>'}
        </div>
      `;
      document.getElementById('ch-ev-create')?.addEventListener('click', async () => {
        const name = (document.getElementById('ch-ev-name').value || '').trim();
        if (!name) return toast('err', 'Required', 'Event name is required.');
        try {
          await apiJson('/api/events', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name,
              event_date: document.getElementById('ch-ev-date').value || null,
              description: document.getElementById('ch-ev-desc').value || null,
            }),
          });
          toast('ok', 'Event Created', name);
          renderEvents();
        } catch (e) { toast('err', 'Failed', e.message); }
      });
      el.querySelectorAll('[data-del-ev]').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await apiJson(`/api/events/${encodeURIComponent(b.dataset.delEv)}`, { method: 'DELETE' });
            toast('ok', 'Deleted', 'Event removed.');
            renderEvents();
          } catch (e) { toast('err', 'Failed', e.message); }
        });
      });
    });
  }

  // ── 5. MY HERO IMAGES ──
  function renderMyHeroImages() {
    return safeRender('view-my_hero_images', 'My Hero Images', 'bi-images', async (el) => {
      const baseUrl = await window.CastleSync.prefGet('server_url', '');
      const data = await apiJson('/api/warboard/my-hero-images?limit=50');
      const imgs = data.images || [];
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-cloud-upload"></i> Upload Hero Screenshots</h3></div>
          <input id="ch-hero-files" type="file" accept="image/*" multiple class="ch-input" style="margin-bottom:10px;" />
          <button id="ch-hero-upload-btn" class="btn btn-primary btn-sm" style="width:100%;"><i class="bi bi-upload"></i> Upload Selected</button>
        </div>
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-images"></i> My Gallery (${data.total || imgs.length})</h3></div>
          ${imgs.length ? `<div class="ch-gallery-grid">${imgs.map((im) => `
            <div class="ch-gallery-card">
              <img src="${esc(baseUrl + im.image_path)}" alt="Hero" />
              <div style="padding:6px 8px;display:flex;justify-content:space-between;align-items:center;">
                <span class="ch-muted">${esc((im.created_at || '').slice(0, 10))}</span>
                ${hasPerm('manage_warboard') ? `<button class="btn btn-ghost btn-sm" data-del-hero="${esc(im.id)}"><i class="bi bi-trash3"></i></button>` : ''}
              </div>
            </div>
          `).join('')}</div>` : '<div class="ch-muted">No hero images uploaded yet.</div>'}
        </div>
      `;
      document.getElementById('ch-hero-upload-btn')?.addEventListener('click', async () => {
        const input = document.getElementById('ch-hero-files');
        if (!input?.files?.length) return toast('err', 'No Files', 'Choose 1-10 images first.');
        const fd = new FormData();
        Array.from(input.files).slice(0, 10).forEach((f) => fd.append('images', f));
        try {
          const res = await window.CastleSync.apiFetch('/api/warboard/my-hero-images/upload', { method: 'POST', body: fd });
          const out = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
          toast('ok', 'Upload Complete', `Uploaded: ${out.uploaded || 0}, Duplicates skipped: ${out.duplicates || 0}`);
          renderMyHeroImages();
        } catch (e) { toast('err', 'Upload Failed', e.message); }
      });
      el.querySelectorAll('[data-del-hero]').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await apiJson(`/api/warboard/heroes/${encodeURIComponent(b.dataset.delHero)}`, { method: 'DELETE' });
            toast('ok', 'Deleted', 'Hero image removed.');
            renderMyHeroImages();
          } catch (e) { toast('err', 'Delete Failed', e.message); }
        });
      });
    });
  }

  // ── 6. CUSTOMIZE / WIDGETS ──
  function renderWidgets() {
    return safeRender('view-widgets', 'Customize', 'bi-layout-sidebar', async (el) => {
      const prefs = await apiJson('/api/widgets');
      const allWidgets = ['stats', 'charts', 'events', 'notifications', 'warboard'];
      let activeWidgets = [];
      try { activeWidgets = Array.isArray(prefs.widgets) ? prefs.widgets : JSON.parse(prefs.widgets || '["stats","charts","events"]'); } catch (_) { activeWidgets = ['stats', 'charts', 'events']; }
      let themeObj = {};
      try { themeObj = typeof prefs.theme === 'string' ? JSON.parse(prefs.theme) : (prefs.theme || {}); } catch (_) {}

      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-layout-sidebar"></i> Dashboard Widgets</h3></div>
          ${allWidgets.map((w) => `
            <div class="ch-switch-row">
              <strong style="text-transform:capitalize;">${esc(w)}</strong>
              <button class="ch-toggle ${activeWidgets.includes(w) ? 'on' : ''}" data-widget="${esc(w)}"></button>
            </div>
          `).join('')}
          <button id="ch-save-widgets" class="btn btn-primary btn-sm" style="margin-top:10px;width:100%;">Save Widget Layout</button>
        </div>
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-palette"></i> Appearance Theme</h3></div>
          <div class="ch-form-grid">
            <label class="ch-muted">Accent Color</label>
            <input id="ch-th-accent" class="ch-input" value="${esc(themeObj.accent || '#6366f1')}" />
            <label class="ch-muted">Card Style</label>
            <select id="ch-th-card" class="ch-input">
              <option value="glass" ${themeObj.cardStyle === 'glass' ? 'selected' : ''}>Glass</option>
              <option value="solid" ${themeObj.cardStyle === 'solid' ? 'selected' : ''}>Solid</option>
            </select>
            <button id="ch-save-theme" class="btn btn-primary btn-sm">Save Theme</button>
          </div>
        </div>
      `;
      el.querySelectorAll('[data-widget]').forEach((b) => b.addEventListener('click', () => b.classList.toggle('on')));
      document.getElementById('ch-save-widgets')?.addEventListener('click', async () => {
        const chosen = Array.from(el.querySelectorAll('[data-widget].on')).map((x) => x.dataset.widget);
        try {
          await apiJson('/api/widgets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ widgets: chosen }) });
          toast('ok', 'Saved', 'Dashboard widgets updated.');
        } catch (e) { toast('err', 'Failed', e.message); }
      });
      document.getElementById('ch-save-theme')?.addEventListener('click', async () => {
        try {
          await apiJson('/api/widgets/theme', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accent: document.getElementById('ch-th-accent').value, cardStyle: document.getElementById('ch-th-card').value }),
          });
          toast('ok', 'Saved', 'Theme preferences updated.');
        } catch (e) { toast('err', 'Failed', e.message); }
      });
    });
  }

  // ── 7. ROLES ──
  function renderRoles() {
    return safeRender('view-roles', 'Roles', 'bi-shield-lock', async (el) => {
      const data = await apiJson('/api/roles');
      const roles = data.roles || [];
      const permissions = data.permissions || [];
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-plus-circle"></i> Create Role</h3></div>
          <div class="ch-form-grid">
            <input id="ch-role-name" class="ch-input" placeholder="Role name (e.g. war_officer)" />
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <input id="ch-role-prio" type="number" class="ch-input" placeholder="Priority (e.g. 50)" value="10" />
              <input id="ch-role-color" class="ch-input" placeholder="#6366f1" value="#6366f1" />
            </div>
            <button id="ch-role-create" class="btn btn-primary btn-sm">Create Role</button>
          </div>
        </div>
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-shield-lock"></i> Roles (${roles.length})</h3></div>
          ${roles.map((r) => `
            <div class="ch-table-row">
              <div>
                <strong style="color:${esc(r.color || '#fff')};">${esc(r.name)}</strong>
                <div class="ch-muted">Priority: ${esc(r.priority)} · Perms: ${(r.permissions || []).length}</div>
              </div>
              <button class="btn btn-ghost btn-sm" data-edit-role="${esc(r.id)}">Edit</button>
            </div>
          `).join('')}
        </div>
      `;
      document.getElementById('ch-role-create')?.addEventListener('click', async () => {
        const name = (document.getElementById('ch-role-name').value || '').trim();
        if (!name) return toast('err', 'Required', 'Role name is required.');
        try {
          await apiJson('/api/roles', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name,
              priority: Number(document.getElementById('ch-role-prio').value || 0),
              color: document.getElementById('ch-role-color').value || '#6366f1',
            }),
          });
          toast('ok', 'Role Created', name);
          renderRoles();
        } catch (e) { toast('err', 'Failed', e.message); }
      });
      el.querySelectorAll('[data-edit-role]').forEach((b) => {
        b.addEventListener('click', () => openRoleEditorModal(b.dataset.editRole, permissions));
      });
    });
  }

  async function openRoleEditorModal(roleId, permissions) {
    try {
      const role = await apiJson(`/api/roles/${encodeURIComponent(roleId)}`);
      const assigned = new Set(role.permissions || []);
      const body = `
        <div class="ch-form-grid" style="margin-bottom:12px;">
          <input id="ch-re-name" class="ch-input" value="${esc(role.name)}" />
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <input id="ch-re-prio" type="number" class="ch-input" value="${esc(role.priority)}" />
            <input id="ch-re-color" class="ch-input" value="${esc(role.color || '#6366f1')}" />
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-size:0.84rem;">
            <input id="ch-re-enabled" type="checkbox" ${role.enabled ? 'checked' : ''} /> Enabled
          </label>
        </div>
        <strong>Permissions</strong>
        <div class="ch-perm-grid">
          ${permissions.map((p) => `
            <label class="ch-perm-item">
              <input type="checkbox" class="ch-re-perm" value="${esc(p.id)}" ${assigned.has(p.id) ? 'checked' : ''} />
              <span>${esc(p.name)}</span>
            </label>
          `).join('')}
        </div>
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
          ${(!role.is_protected || isOwnerUser()) ? '<button id="ch-re-save" class="btn btn-primary btn-sm">Save Role &amp; Permissions</button>' : '<span class="ch-muted">Protected role: owner only</span>'}
          ${(!role.is_protected && !['owner', 'member'].includes(role.name)) ? '<button id="ch-re-del" class="btn btn-ghost btn-sm" style="color:#fca5a5;">Delete Role</button>' : ''}
        </div>
      `;
      app().openModal(`Role: ${role.name}`, `ID #${role.id}`, 'assets/icons/icon-192x192.png', body);
      document.getElementById('ch-re-save')?.addEventListener('click', async () => {
        const permIds = Array.from(document.querySelectorAll('.ch-re-perm:checked')).map((c) => Number(c.value));
        try {
          await apiJson(`/api/roles/${encodeURIComponent(role.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: document.getElementById('ch-re-name').value.trim(),
              priority: Number(document.getElementById('ch-re-prio').value || 0),
              color: document.getElementById('ch-re-color').value.trim(),
              enabled: document.getElementById('ch-re-enabled').checked,
            }),
          });
          await apiJson(`/api/roles/${encodeURIComponent(role.id)}/permissions`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ permissionIds: permIds }),
          });
          toast('ok', 'Role Saved', `${role.name} updated.`);
          document.getElementById('ch-wb-modal')?.classList.add('hidden');
          renderRoles();
        } catch (e) { toast('err', 'Save Failed', e.message); }
      });
      document.getElementById('ch-re-del')?.addEventListener('click', async () => {
        try {
          await apiJson(`/api/roles/${encodeURIComponent(role.id)}`, { method: 'DELETE' });
          toast('ok', 'Role Deleted', role.name);
          document.getElementById('ch-wb-modal')?.classList.add('hidden');
          renderRoles();
        } catch (e) { toast('err', 'Delete Failed', e.message); }
      });
    } catch (e) { toast('err', 'Failed', e.message); }
  }

  // ── 8. USERS ──
  function renderUsers() {
    return safeRender('view-users', 'Users', 'bi-person-check', async (el) => {
      const users = await apiJson('/api/users');
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-person-check"></i> Registered Users (${users.length})</h3></div>
          <input id="ch-user-search" class="ch-input" placeholder="Filter by username..." style="margin-bottom:10px;" />
          <div id="ch-users-list"></div>
        </div>
      `;
      const draw = (q = '') => {
        const needle = q.trim().toLowerCase();
        const filtered = needle ? users.filter((u) => (u.username || '').toLowerCase().includes(needle)) : users;
        document.getElementById('ch-users-list').innerHTML = filtered.slice(0, 80).map((u) => `
          <div class="ch-table-row">
            <div>
              <strong>${esc(u.username)} ${u.banned ? '<span style="color:#fca5a5;">(BANNED)</span>' : ''}</strong>
              <div class="ch-muted">Discord: ${esc(u.discord_id)}</div>
            </div>
            <button class="btn btn-ghost btn-sm" data-open-user="${esc(u.id)}">Manage</button>
          </div>
        `).join('') || '<div class="ch-muted">No users found.</div>';
        document.querySelectorAll('[data-open-user]').forEach((b) => {
          b.addEventListener('click', () => openUserDetailModal(b.dataset.openUser));
        });
      };
      draw();
      document.getElementById('ch-user-search')?.addEventListener('input', (e) => draw(e.target.value));
    });
  }

  async function openUserDetailModal(userId) {
    try {
      const [u, rolesData] = await Promise.all([
        apiJson(`/api/users/${encodeURIComponent(userId)}`),
        apiJson('/api/roles').catch(() => ({ roles: [] })),
      ]);
      const allRoles = rolesData.roles || [];
      const body = `
        <div class="ch-muted" style="margin-bottom:10px;">
          Discord ID: <code>${esc(u.discord_id)}</code> · Platform: ${esc(u.last_login_platform)}
        </div>
        <strong>Assigned Roles</strong>
        <div class="ch-slot-list" style="margin:8px 0 12px;">
          ${(u.roles || []).map((rn) => `
            <span class="ch-badge-pill">${esc(rn)} ${rn !== 'owner' && (hasPerm('manage_user_roles') || hasPerm('manage_users')) ? `<button class="btn btn-ghost btn-sm" style="padding:0 4px;" data-rm-urole="${esc(rn)}">&times;</button>` : ''}</span>
          `).join('')}
        </div>
        ${(hasPerm('manage_user_roles') || hasPerm('manage_users')) ? `
          <div style="display:flex;gap:8px;margin-bottom:12px;">
            <select id="ch-add-urole-sel" class="ch-input">
              ${allRoles.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}
            </select>
            <button id="ch-add-urole-btn" class="btn btn-primary btn-sm">Add Role</button>
          </div>
        ` : ''}
        ${hasPerm('ban_users') ? `
          <div style="display:flex;gap:8px;margin-bottom:12px;">
            <button id="ch-u-ban-btn" class="btn btn-ghost btn-sm" style="color:${u.banned ? '#86efac' : '#fca5a5'};">${u.banned ? 'Unban User' : 'Ban User'}</button>
          </div>
        ` : ''}
        <strong>Active Sessions (${(u.sessions || []).length})</strong>
        <div style="margin-top:6px;">
          ${(u.sessions || []).map((s) => `
            <div class="ch-table-row">
              <span>${esc(s.os || 'Unknown')} · ${esc(s.browser || 'Client')}</span>
              ${hasPerm('manage_sessions') ? `<button class="btn btn-ghost btn-sm" data-rev-sess="${esc(s.id)}">Revoke</button>` : ''}
            </div>
          `).join('') || '<div class="ch-muted">No active sessions.</div>'}
        </div>
      `;
      app().openModal(u.username, `User #${u.id}`, 'assets/icons/icon-192x192.png', body);

      document.getElementById('ch-add-urole-btn')?.addEventListener('click', async () => {
        const roleId = document.getElementById('ch-add-urole-sel')?.value;
        try {
          await apiJson(`/api/user-roles/${encodeURIComponent(u.id)}/roles`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roleId }),
          });
          toast('ok', 'Role Assigned', 'Updated user roles.');
          openUserDetailModal(userId);
        } catch (e) { toast('err', 'Failed', e.message); }
      });
      document.querySelectorAll('[data-rm-urole]').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await apiJson(`/api/user-roles/${encodeURIComponent(u.id)}/roles/${encodeURIComponent(b.dataset.rmUrole)}`, { method: 'DELETE' });
            toast('ok', 'Role Removed', b.dataset.rmUrole);
            openUserDetailModal(userId);
          } catch (e) { toast('err', 'Failed', e.message); }
        });
      });
      document.getElementById('ch-u-ban-btn')?.addEventListener('click', async () => {
        try {
          await apiJson(`/api/users/${encodeURIComponent(u.id)}/${u.banned ? 'unban' : 'ban'}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'Moderation via APK' }),
          });
          toast('ok', u.banned ? 'Unbanned' : 'Banned', u.username);
          openUserDetailModal(userId);
        } catch (e) { toast('err', 'Failed', e.message); }
      });
      document.querySelectorAll('[data-rev-sess]').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await apiJson(`/api/users/${encodeURIComponent(u.id)}/sessions/${encodeURIComponent(b.dataset.revSess)}`, { method: 'DELETE' });
            toast('ok', 'Revoked', 'Session terminated.');
            openUserDetailModal(userId);
          } catch (e) { toast('err', 'Failed', e.message); }
        });
      });
    } catch (e) { toast('err', 'Failed', e.message); }
  }

  // ── 9. LANGUAGE MANAGER ──
  function renderLanguages() {
    return safeRender('view-languages', 'Language Manager', 'bi-translate', async (el) => {
      const langs = await apiJson('/api/translations/languages');
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-translate"></i> Languages (${langs.length})</h3></div>
          ${langs.map((l) => `
            <div class="ch-switch-row">
              <div><strong>${esc(l.flag || '')} ${esc(l.name)}</strong> <span class="ch-muted">(${esc(l.code)})</span></div>
              <button class="ch-toggle ${l.enabled ? 'on' : ''}" data-lang-toggle="${esc(l.code)}"></button>
            </div>
          `).join('')}
        </div>
        <div class="ch-card">
          <div class="ch-card-head">
            <h3 class="ch-card-title"><i class="bi bi-search"></i> Missing Keys Scan</h3>
            <button id="ch-scan-lang-btn" class="btn btn-primary btn-sm">Scan Hindi (hi)</button>
          </div>
          <div id="ch-lang-scan-out" class="ch-muted">Tap scan to check missing translation keys.</div>
        </div>
      `;
      el.querySelectorAll('[data-lang-toggle]').forEach((b) => {
        b.addEventListener('click', async () => {
          const next = !b.classList.contains('on');
          try {
            await apiJson(`/api/translations/languages/${encodeURIComponent(b.dataset.langToggle)}`, {
              method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: next }),
            });
            b.classList.toggle('on', next);
            toast('ok', 'Language Updated', `${b.dataset.langToggle} ${next ? 'enabled' : 'disabled'}`);
          } catch (e) { toast('err', 'Failed', e.message); }
        });
      });
      document.getElementById('ch-scan-lang-btn')?.addEventListener('click', async () => {
        try {
          const s = await apiJson('/api/translations/scan-missing?lang=hi');
          document.getElementById('ch-lang-scan-out').textContent = `Total keys: ${s.totalKeys}, Missing: ${s.missingCount ?? (s.missing?.length || 0)}`;
        } catch (e) { toast('err', 'Scan Failed', e.message); }
      });
    });
  }

  // ── 10. WARBOARD BULK MIGHT ──
  function renderWarboardBulk() {
    return safeRender('view-warboard_bulk', 'Bulk Might', 'bi-lightning-charge', async (el) => {
      const data = await apiJson('/api/warboard/players/bulk');
      const players = data.players || data || [];
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head">
            <h3 class="ch-card-title"><i class="bi bi-lightning-charge"></i> Bulk Might Editor (${players.length})</h3>
            <button id="ch-bulk-save" class="btn btn-primary btn-sm">Save All</button>
          </div>
          ${players.slice(0, 120).map((p, idx) => `
            <div class="ch-table-row">
              <strong>${esc(p.username || p.player_name)}</strong>
              <input class="ch-input ch-bulk-might-in" style="width:120px;padding:6px 8px;" data-ptype="${esc(p.player_type)}" data-pid="${esc(p.user_id || p.external_player_id || p.id)}" value="${esc(p.might || '')}" placeholder="Might" data-idx="${idx}" />
            </div>
          `).join('')}
        </div>
      `;
      document.getElementById('ch-bulk-save')?.addEventListener('click', async () => {
        const updates = Array.from(el.querySelectorAll('.ch-bulk-might-in')).map((inp) => ({
          playerType: inp.dataset.ptype,
          id: inp.dataset.pid,
          might: inp.value.trim(),
        })).filter((u) => u.might !== '');
        try {
          await apiJson('/api/warboard/players/bulk-might', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates }),
          });
          toast('ok', 'Saved', 'Bulk might values updated.');
          window.CastleSync.syncNow();
        } catch (e) { toast('err', 'Save Failed', e.message); }
      });
    });
  }

  // ── 11. WARBOARD DM MANAGER ──
  function renderWarboardDm() {
    return safeRender('view-warboard_dm', 'DM Manager', 'bi-send', async (el) => {
      const stats = await apiJson('/api/dm/dm-stats');
      el.innerHTML = `
        <div class="ch-stat-grid">
          <div class="ch-stat-box"><div class="ch-stat-lbl">Garrison Members</div><div class="ch-stat-val">${esc(stats.totalMembers)}</div></div>
          <div class="ch-stat-box"><div class="ch-stat-lbl">Sent Today</div><div class="ch-stat-val">${esc(stats.sentToday)}</div></div>
          <div class="ch-stat-box"><div class="ch-stat-lbl">Queued</div><div class="ch-stat-val">${esc(stats.queued)}</div></div>
          <div class="ch-stat-box"><div class="ch-stat-lbl">Closed DMs</div><div class="ch-stat-val">${esc(stats.closed)}</div></div>
        </div>
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-send"></i> DM Delivery Status</h3></div>
          <div class="ch-muted">Active Campaigns: <strong>${esc(stats.runningCampaigns)}</strong> · Success Rate: <strong>${esc(stats.successRate)}</strong> · Avg Time: <strong>${esc(stats.avgTime)}</strong></div>
        </div>
      `;
    });
  }

  // ── 12. CONSOLE ──
  function renderConsole() {
    return safeRender('view-console', 'Console', 'bi-terminal', async (el) => {
      const data = await apiJson('/api/console?limit=80');
      const logs = data.logs || [];
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head">
            <h3 class="ch-card-title"><i class="bi bi-terminal"></i> Live Server &amp; Audit Console</h3>
            <button id="ch-console-refresh" class="btn btn-ghost btn-sm"><i class="bi bi-arrow-clockwise"></i> Refresh</button>
          </div>
          <div class="ch-export-pre" style="max-height:440px;">${logs.map((l) => `[${esc(l.source || l.level || 'LOG')}] ${esc((l.created_at || '').slice(11, 19))} ${esc(l.message || l.action || '')}`).join('\n') || 'No logs available.'}</div>
        </div>
      `;
      document.getElementById('ch-console-refresh')?.addEventListener('click', () => renderConsole());
    });
  }

  // ── 13. OWNER PANEL ──
  function renderOwner() {
    return safeRender('view-owner', 'Owner Panel', 'bi-award', async (el) => {
      const [anns, backups, settings] = await Promise.all([
        apiJson('/api/owner/announcements').catch(() => []),
        apiJson('/api/backups').catch(() => []),
        apiJson('/api/settings').catch(() => ({ global: {} })),
      ]);
      const maint = Boolean(settings?.global?.maintenance_mode);
      el.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-cone-striped"></i> Maintenance Mode</h3></div>
          <div class="ch-switch-row">
            <div><strong>Enable Maintenance Lock</strong><div class="ch-muted">Blocks non-owners from accessing dashboard</div></div>
            <button id="ch-maint-toggle" class="ch-toggle ${maint ? 'on' : ''}"></button>
          </div>
        </div>
        <div class="ch-card">
          <div class="ch-card-head">
            <h3 class="ch-card-title"><i class="bi bi-hdd"></i> SQLite Backups (${backups.length})</h3>
            <button id="ch-create-bak-btn" class="btn btn-primary btn-sm">Backup Now</button>
          </div>
          ${backups.slice(0, 10).map((b) => `
            <div class="ch-table-row">
              <div><strong>${esc(b.filename)}</strong><div class="ch-muted">${esc(fmtIst(b.created_at))}</div></div>
              <button class="btn btn-ghost btn-sm" data-del-bak="${esc(b.id)}"><i class="bi bi-trash3"></i></button>
            </div>
          `).join('') || '<div class="ch-muted">No backups yet.</div>'}
        </div>
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-megaphone"></i> Announcements (${anns.length})</h3></div>
          <div class="ch-form-grid" style="margin-bottom:10px;">
            <input id="ch-ann-title" class="ch-input" placeholder="Announcement Title" />
            <input id="ch-ann-body" class="ch-input" placeholder="Message body..." />
            <button id="ch-ann-post" class="btn btn-primary btn-sm">Post Announcement</button>
          </div>
          ${anns.map((a) => `
            <div class="ch-table-row">
              <div><strong>${esc(a.title)}</strong><div class="ch-muted">${esc(a.body)}</div></div>
              <button class="btn btn-ghost btn-sm" data-del-ann="${esc(a.id)}"><i class="bi bi-trash3"></i></button>
            </div>
          `).join('')}
        </div>
      `;
      document.getElementById('ch-maint-toggle')?.addEventListener('click', async (e) => {
        const next = !e.currentTarget.classList.contains('on');
        try {
          await apiJson('/api/settings', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ global: { maintenance_mode: next } }),
          });
          e.currentTarget.classList.toggle('on', next);
          toast('ok', 'Maintenance', next ? 'Enabled' : 'Disabled');
        } catch (err) { toast('err', 'Failed', err.message); }
      });
      document.getElementById('ch-create-bak-btn')?.addEventListener('click', async () => {
        try { await apiJson('/api/backups', { method: 'POST' }); toast('ok', 'Backup Created', 'Snapshot saved.'); renderOwner(); }
        catch (err) { toast('err', 'Backup Failed', err.message); }
      });
      el.querySelectorAll('[data-del-bak]').forEach((b) => b.addEventListener('click', async () => {
        try { await apiJson(`/api/backups/${encodeURIComponent(b.dataset.delBak)}`, { method: 'DELETE' }); renderOwner(); }
        catch (err) { toast('err', 'Failed', err.message); }
      }));
      document.getElementById('ch-ann-post')?.addEventListener('click', async () => {
        const title = document.getElementById('ch-ann-title').value.trim();
        const body = document.getElementById('ch-ann-body').value.trim();
        if (!title || !body) return toast('err', 'Required', 'Title and body required.');
        try {
          await apiJson('/api/owner/announcements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, body }) });
          toast('ok', 'Posted', title);
          renderOwner();
        } catch (err) { toast('err', 'Failed', err.message); }
      });
      el.querySelectorAll('[data-del-ann]').forEach((b) => b.addEventListener('click', async () => {
        try { await apiJson(`/api/owner/announcements/${encodeURIComponent(b.dataset.delAnn)}`, { method: 'DELETE' }); renderOwner(); }
        catch (err) { toast('err', 'Failed', err.message); }
      }));
    });
  }

  // ── Drawer & Bottom Nav permission filtering ──
  function applyDrawerPermissions(profile) {
    currentProfile = profile || null;
    const perms = Array.isArray(profile?.permissions) ? profile.permissions : null;
    const roles = Array.isArray(profile?.roles) ? profile.roles : [];
    const isOwner = Boolean(profile?.isOwner || roles.includes('owner'));

    document.querySelectorAll('[data-perm]').forEach((btn) => {
      const req = btn.dataset.perm;
      if (!profile || !perms) {
        btn.style.display = 'none';
        return;
      }
      if (req === 'owner_panel') {
        btn.style.display = (isOwner || perms.includes('owner_panel')) ? '' : 'none';
      } else {
        btn.style.display = (isOwner || perms.includes(req)) ? '' : 'none';
      }
    });
  }

  function render(route) {
    switch (route) {
      case 'analytics': return renderAnalytics();
      case 'bot': return renderBot();
      case 'moderation': return renderModeration();
      case 'events': return renderEvents();
      case 'my_hero_images': return renderMyHeroImages();
      case 'widgets': return renderWidgets();
      case 'roles': return renderRoles();
      case 'users': return renderUsers();
      case 'languages': return renderLanguages();
      case 'warboard_bulk': return renderWarboardBulk();
      case 'warboard_dm': return renderWarboardDm();
      case 'console': return renderConsole();
      case 'owner': return renderOwner();
      default: return null;
    }
  }

  window.CastleExtraViews = { render, applyDrawerPermissions, hasPerm, isOwnerUser };
})(window);
