// android-app/www/js/app.js — Offline-First Mobile App Controller
(function (window) {
  'use strict';

  const DEFAULT_GITHUB_OWNER = 'meetvora1883';
  const DEFAULT_GITHUB_REPO = 'atl';

  let currentRoute = 'dashboard';
  const navHistory = ['dashboard'];
  let latestRelease = null;
  let bootDone = false;

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function toast(type, title, msg) {
    const root = document.getElementById('ch-toast-root');
    if (!root) return;
    while (root.children.length >= 2) root.firstChild.remove();
    const el = document.createElement('div');
    el.className = `ch-toast ${type === 'ok' ? 'ok' : type === 'err' ? 'err' : ''}`;
    el.innerHTML = `<strong>${esc(title)}</strong>${msg ? `<div class="ch-muted" style="margin-top:2px;">${esc(msg)}</div>` : ''}`;
    el.addEventListener('click', () => el.remove());
    root.appendChild(el);
    setTimeout(() => el.remove(), 2500);
  }

  function formatIst(iso) {
    if (!iso) return 'Never';
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(iso)) + ' IST';
    } catch (_) {
      return iso;
    }
  }

  function compareSemver(a, b) {
    const pa = String(a || '0').replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '0').replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const da = pa[i] || 0;
      const db = pb[i] || 0;
      if (da > db) return 1;
      if (da < db) return -1;
    }
    return 0;
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1048576).toFixed(2)} MB`;
  }

  async function applyBrandingToUI(b = null) {
    const name = (b && b.serverName) || (await window.CastleSync.prefGet('cached_server_name', 'Castle Hunt')) || 'Castle Hunt';
    const tagline = (b && b.serverTagline) || (await window.CastleSync.prefGet('cached_tagline', 'Tactical Command Center')) || 'Tactical Command Center';
    const color = (b && b.primaryColor) || (await window.CastleSync.prefGet('cached_primary_color', '#6366f1')) || '#6366f1';

    document.title = name;
    document.documentElement.style.setProperty('--ch-primary', color);
    const hBrand = document.getElementById('ch-header-brand');
    const dBrand = document.getElementById('ch-drawer-brand');
    const dTag = document.getElementById('ch-drawer-tagline');
    if (hBrand) hBrand.textContent = name;
    if (dBrand) dBrand.textContent = name;
    if (dTag) dTag.textContent = tagline;
    window.CastleIntro?.setBranding(name, tagline, color);
  }

  function updateNetworkIndicator(online, metaText) {
    const dot = document.getElementById('ch-net-dot');
    const meta = document.getElementById('ch-header-meta');
    if (dot) dot.classList.toggle('online', Boolean(online));
    if (meta && metaText) meta.textContent = metaText;
  }

  async function updateAuthHeader() {
    const tok = await window.CastleSync.prefGet('access_token', '');
    const uname = await window.CastleSync.prefGet('auth_username', '');
    const lbl = document.getElementById('ch-auth-label');
    const banner = document.getElementById('ch-auth-banner');
    if (tok) {
      if (lbl) lbl.textContent = uname || 'Signed In';
      if (banner) banner.classList.add('hidden');
    } else {
      if (lbl) lbl.textContent = 'Login';
      if (banner) banner.classList.remove('hidden');
    }
  }

  function openDrawer() {
    document.getElementById('ch-drawer')?.classList.add('open');
    document.getElementById('ch-drawer-backdrop')?.classList.add('open');
  }
  function closeDrawer() {
    document.getElementById('ch-drawer')?.classList.remove('open');
    document.getElementById('ch-drawer-backdrop')?.classList.remove('open');
  }

  function hasPerm(perm) {
    return Boolean(window.CastleExtraViews?.hasPerm?.(perm));
  }

  function navigate(route, push = true) {
    const requested = route || 'dashboard';
    const triggerBtn = document.querySelector(`[data-route="${requested}"]`);
    const reqPerm = triggerBtn?.dataset?.perm;
    if (reqPerm && !hasPerm(reqPerm)) {
      toast('err', 'Access Denied', `Missing permission: ${reqPerm}`);
      return;
    }
    currentRoute = requested;
    if (push && navHistory[navHistory.length - 1] !== currentRoute) {
      navHistory.push(currentRoute);
      if (navHistory.length > 20) navHistory.shift();
    }
    document.querySelectorAll('.ch-view').forEach((v) => v.classList.toggle('active', v.id === `view-${currentRoute}`));
    document.querySelectorAll('.ch-tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.route === currentRoute));
    document.querySelectorAll('.ch-nav-link').forEach((b) => b.classList.toggle('active', b.dataset.route === currentRoute));
    closeDrawer();
    renderRoute(currentRoute);
  }

  window.handleAndroidBackButton = function () {
    const wbModal = document.getElementById('ch-wb-modal');
    if (wbModal && !wbModal.classList.contains('hidden')) {
      wbModal.classList.add('hidden');
      return 'handled';
    }
    if (document.getElementById('ch-drawer')?.classList.contains('open')) {
      closeDrawer();
      return 'handled';
    }
    if (navHistory.length > 1) {
      navHistory.pop();
      navigate(navHistory[navHistory.length - 1], false);
      return 'handled';
    }
    return 'exit';
  };

  async function renderRoute(route) {
    switch (route) {
      case 'dashboard': return renderDashboard();
      case 'warboard': return renderWarboard();
      case 'flag_calls': return renderFlagCalls();
      case 'attack_plans': return renderAttackPlans();
      case 'members': return renderMembers();
      case 'updates': return renderUpdates();
      case 'settings': return renderSettings();
      default: return window.CastleExtraViews?.render?.(route);
    }
  }

  async function renderDashboard() {
    const el = document.getElementById('view-dashboard');
    if (!el) return;
    const db = window.CastleDB.db;
    const wb = await db.warboard.get('snapshot');
    const fc = await db.flag_calls.get('snapshot');
    const ap = await db.attack_plans.get('snapshot');
    const membersCount = await db.members.count();
    const notifs = await db.notifications.orderBy('created_at').reverse().limit(5).toArray();
    const lastSync = await window.CastleSync.prefGet('last_sync_at', '');
    const serverName = await window.CastleSync.prefGet('cached_server_name', 'Castle Hunt');
    const serverUrl = await window.CastleSync.prefGet('server_url', 'Not connected');

    const buildings = wb?.buildings || [];
    const garrisonCount = wb?.garrison?.length || 0;
    const flagsCount = fc?.messages?.length || 0;
    const plansCount = ap?.plans?.length || 0;

    el.innerHTML = `
      <div class="ch-card">
        <div class="ch-card-head">
          <div>
            <h2 class="ch-card-title"><i class="bi bi-shield-shaded"></i> ${esc(serverName)}</h2>
            <div class="ch-muted">Last Sync: ${esc(formatIst(lastSync))}</div>
          </div>
          <button class="btn btn-primary btn-sm" id="dashSyncBtn"><i class="bi bi-arrow-repeat"></i> Sync</button>
        </div>
        <div class="ch-muted">Server: <code>${esc(serverUrl)}</code></div>
      </div>

      <div class="ch-stat-grid">
        <div class="ch-stat-box"><div class="ch-stat-lbl">Buildings</div><div class="ch-stat-val">${buildings.length}</div></div>
        <div class="ch-stat-box"><div class="ch-stat-lbl">Garrisoned</div><div class="ch-stat-val">${garrisonCount}</div></div>
        <div class="ch-stat-box"><div class="ch-stat-lbl">Flag Calls</div><div class="ch-stat-val">${flagsCount}</div></div>
        <div class="ch-stat-box"><div class="ch-stat-lbl">Members / Plans</div><div class="ch-stat-val">${membersCount} / ${plansCount}</div></div>
      </div>

      <div class="ch-card">
        <div class="ch-card-head">
          <h3 class="ch-card-title"><i class="bi bi-bell"></i> Recent Notifications</h3>
        </div>
        ${notifs.length ? notifs.map((n) => `
          <div class="ch-table-row">
            <div>
              <strong>${esc(n.title)}</strong>
              <div class="ch-muted">${esc(n.message)}</div>
            </div>
            <span class="ch-muted">${esc((n.created_at || '').slice(0, 10))}</span>
          </div>
        `).join('') : '<div class="ch-muted">No cached notifications yet.</div>'}
      </div>
    `;

    document.getElementById('dashSyncBtn')?.addEventListener('click', () => triggerSyncWithToast());
  }

  let warboardTab = 'map';
  const WARBOARD_MAP_BUILDINGS = [
    { id: 'citadel', label: 'Citadel', x: 23.0, y: 18.0, width: 60.0, height: 22 },
    { id: 'tower_of_foresight', label: 'Tower of Foresight', x: 0, y: 27.0, width: 40.0, height: 18.0 },
    { id: 'tower_of_elements', label: 'Tower of Elements', x: 63.0, y: 27.0, width: 40.0, height: 18.0 },
    { id: 'main_gate', label: 'Main Gate', x: 26.7, y: 42.0, width: 50.0, height: 16.0 },
    { id: 'scriptorium', label: 'Scriptorium', x: 1.0, y: 55.6, width: 41.4, height: 11.0 },
    { id: 'laboratory', label: 'Laboratory', x: 63.0, y: 55.6, width: 41.4, height: 11.0 },
    { id: 'western_bridge', label: 'Western Bridge', x: 15.7, y: 68.5, width: 25.0, height: 7.6 },
    { id: 'central_bridge', label: 'Central Bridge', x: 31.5, y: 61.5, width: 37.0, height: 14.6 },
    { id: 'eastern_bridge', label: 'Eastern Bridge', x: 60.4, y: 68.5, width: 25.0, height: 7.6 },
    { id: 'docks', label: 'Docks', x: 25.9, y: 82.0, width: 25.3, height: 7.0 },
    { id: 'boathouse', label: 'Boathouse', x: 52.8, y: 82.0, width: 25.3, height: 7.0 },
  ];

  async function renderWarboard() {
    const el = document.getElementById('view-warboard');
    if (!el) return;
    const wb = await window.CastleDB.db.warboard.get('snapshot');
    const members = await window.CastleDB.db.members.toArray();
    const buildings = wb?.buildings || [];
    const garrison = wb?.garrison || [];
    const ungarrisoned = wb?.ungarrisoned || [];
    const externalPlayers = wb?.externalPlayers || [];

    const byBuilding = {};
    for (const g of garrison) {
      if (!byBuilding[g.building_id]) byBuilding[g.building_id] = [];
      byBuilding[g.building_id].push(g);
    }

    el.innerHTML = `
      <div class="ch-wb-tabs">
        <button class="ch-wb-tab ${warboardTab === 'map' ? 'active' : ''}" data-wbtab="map"><i class="bi bi-map"></i> Map</button>
        <button class="ch-wb-tab ${warboardTab === 'list' ? 'active' : ''}" data-wbtab="list"><i class="bi bi-buildings"></i> Buildings (${buildings.length})</button>
        <button class="ch-wb-tab ${warboardTab === 'ungarrisoned' ? 'active' : ''}" data-wbtab="ungarrisoned"><i class="bi bi-person-dash"></i> Ungarrisoned (${ungarrisoned.length})</button>
        <button class="ch-wb-tab ${warboardTab === 'export' ? 'active' : ''}" data-wbtab="export"><i class="bi bi-discord"></i> Export</button>
        <button class="ch-wb-tab ${warboardTab === 'logs' ? 'active' : ''}" data-wbtab="logs"><i class="bi bi-clock-history"></i> Logs</button>
      </div>
      <div id="ch-wb-content"></div>
    `;

    el.querySelectorAll('[data-wbtab]').forEach((b) => {
      b.addEventListener('click', () => {
        warboardTab = b.dataset.wbtab;
        renderWarboard();
      });
    });

    const body = document.getElementById('ch-wb-content');

    if (warboardTab === 'map') {
      body.innerHTML = `
        <div class="ch-card" style="padding:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <span class="ch-muted">Tap any building to view or edit garrison</span>
            <span class="ch-muted"><strong>${garrison.length}</strong> assigned</span>
          </div>
          <div class="ch-map-shell">
            <div class="ch-clan-map" id="ch-clan-map">
              ${WARBOARD_MAP_BUILDINGS.map((mb) => {
                const dbB = buildings.find((x) => x.id === mb.id) || { id: mb.id, name: mb.label, capacity: 3, max_shields: 3 };
                const slots = byBuilding[mb.id] || [];
                const filled = slots.length;
                const cap = dbB.capacity || 3;
                const shieldTotal = Math.min(dbB.max_shields || cap, 9);
                const shieldsHtml = Array.from({ length: shieldTotal }, (_, idx) =>
                  `<img src="assets/images/clan/${idx < filled ? 'shield_gold.png' : 'shield_blank.png'}" alt="" />`
                ).join('');
                return `
                  <div class="ch-map-bldg" data-bldg="${esc(mb.id)}" style="left:${mb.x}%;top:${mb.y}%;width:${mb.width}%;height:${mb.height}%;">
                    <img class="ch-bldg-sprite" src="assets/images/clan/${esc(mb.id)}.png" alt="${esc(dbB.name)}" />
                    <div class="ch-map-bldg-label"><span>${esc(dbB.name)} (${filled}/${cap})</span></div>
                    <div class="ch-map-shields">${shieldsHtml}</div>
                  </div>`;
              }).join('')}
            </div>
          </div>
        </div>
      `;
      body.querySelectorAll('[data-bldg]').forEach((node) => {
        node.addEventListener('click', () => openWarboardBuildingModal(node.dataset.bldg, wb, members));
      });
    } else if (warboardTab === 'list') {
      body.innerHTML = `
        <div class="ch-card">
          ${buildings.length ? buildings.map((b) => {
            const slots = byBuilding[b.id] || [];
            return `
              <div class="ch-building-card" data-bldg="${esc(b.id)}" style="cursor:pointer;">
                <img class="ch-building-img" src="assets/images/clan/${esc(b.id)}.png" onerror="this.src='assets/images/clan/citadel.png'" alt="" />
                <div style="flex:1;min-width:0;">
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <strong>${esc(b.name)}</strong>
                    <span class="ch-muted">${slots.length}/${b.capacity}</span>
                  </div>
                  <div class="ch-slot-list">
                    ${slots.length ? slots.map((s) => `
                      <span class="ch-slot-pill">${esc(s.user_username || s.ext_name || 'Player')} ${s.user_might || s.ext_might ? `(${esc(s.user_might || s.ext_might)})` : ''}</span>
                    `).join('') : '<span class="ch-slot-pill empty">Tap to assign garrison</span>'}
                  </div>
                </div>
              </div>`;
          }).join('') : '<div class="ch-muted">No warboard data cached yet. Sync when online.</div>'}
        </div>
      `;
      body.querySelectorAll('[data-bldg]').forEach((node) => {
        node.addEventListener('click', () => openWarboardBuildingModal(node.dataset.bldg, wb, members));
      });
    } else if (warboardTab === 'ungarrisoned') {
      body.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head">
            <h3 class="ch-card-title"><i class="bi bi-person-dash"></i> Ungarrisoned (${ungarrisoned.length})</h3>
          </div>
          ${ungarrisoned.length ? ungarrisoned.map((u) => `
            <div class="ch-table-row">
              <div>
                <strong>${esc(u.user_username || u.ext_name || 'Player')}</strong>
                <div class="ch-muted">${esc(u.player_type)}${u.user_might || u.ext_might ? ` · Might: ${esc(u.user_might || u.ext_might)}` : ''}</div>
              </div>
              <span class="ch-muted">${esc((u.added_at || '').slice(0, 10))}</span>
            </div>
          `).join('') : '<div class="ch-muted">All active players are garrisoned or list is empty.</div>'}
        </div>
      `;
    } else if (warboardTab === 'export') {
      const todayIso = new Date().toISOString().slice(0, 10);
      body.innerHTML = `
        <div class="ch-card">
          <div class="ch-card-head">
            <h3 class="ch-card-title"><i class="bi bi-discord"></i> Discord Warboard Export</h3>
            <button id="ch-wb-copy-btn" class="btn btn-primary btn-sm"><i class="bi bi-clipboard"></i> Copy</button>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
            <input id="ch-wb-date" type="date" class="ch-input" style="max-width:170px;" value="${todayIso}" />
            <label style="display:flex;align-items:center;gap:6px;font-size:0.84rem;">
              <input id="ch-wb-everyone" type="checkbox" checked /> @everyone
            </label>
          </div>
          <pre id="ch-wb-export-pre" class="ch-export-pre"></pre>
        </div>
      `;
      const buildExportTxt = () => {
        const order = ['boathouse', 'docks', 'eastern_bridge', 'central_bridge', 'western_bridge', 'main_gate', 'scriptorium', 'laboratory', 'tower_of_elements', 'tower_of_foresight', 'citadel'];
        const dVal = document.getElementById('ch-wb-date')?.value;
        const dFmt = dVal ? new Date(dVal).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : 'TBD';
        const lines = [];
        if (document.getElementById('ch-wb-everyone')?.checked) lines.push('@everyone', '');
        lines.push('⚔️ WARBOARD - New Setup', `📅 Clan War: ${dFmt}`, '');
        for (const id of order) {
          const b = buildings.find((x) => x.id === id);
          if (!b) continue;
          const slots = byBuilding[id] || [];
          lines.push(`**${b.name}** (${slots.length}/${b.capacity})`);
          if (!slots.length) lines.push('_empty_');
          else {
            slots.forEach((s, idx) => {
              const nm = s.user_username || s.ext_name || 'Player';
              const mg = s.user_might || s.ext_might;
              lines.push(`${idx + 1}. ${nm}${mg ? ` [${mg}]` : ''}`);
            });
          }
          lines.push('');
        }
        return lines.join('\n');
      };
      const updateExp = () => { document.getElementById('ch-wb-export-pre').textContent = buildExportTxt(); };
      updateExp();
      document.getElementById('ch-wb-date')?.addEventListener('change', updateExp);
      document.getElementById('ch-wb-everyone')?.addEventListener('change', updateExp);
      document.getElementById('ch-wb-copy-btn')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(buildExportTxt());
          toast('ok', 'Copied', 'Discord warboard text copied!');
        } catch (_) {
          toast('err', 'Copy Failed', 'Select text manually.');
        }
      });
    } else if (warboardTab === 'logs') {
      body.innerHTML = `<div class="ch-card"><div class="ch-muted">Loading Warboard logs...</div></div>`;
      try {
        const res = await window.CastleSync.apiFetch('/api/warboard/logs?limit=25', { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();
        const logs = d.logs || d.items || [];
        body.innerHTML = `
          <div class="ch-card">
            <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-clock-history"></i> Recent Activity</h3></div>
            ${logs.length ? logs.map((l) => `
              <div class="ch-table-row">
                <div><strong>${esc(l.action || 'update')}</strong> · ${esc(l.details || '')}<div class="ch-muted">${esc(l.actor_name || '')}</div></div>
                <span class="ch-muted">${esc((l.created_at || '').slice(5, 16))}</span>
              </div>
            `).join('') : '<div class="ch-muted">No warboard logs yet.</div>'}
          </div>
        `;
      } catch (err) {
        body.innerHTML = `<div class="ch-card"><div class="ch-muted">Logs require online connection (${esc(err.message)}).</div></div>`;
      }
    }
  }

  async function openWarboardBuildingModal(buildingId, wb, members) {
    const modal = document.getElementById('ch-wb-modal');
    const titleEl = document.getElementById('ch-wb-modal-title');
    const subEl = document.getElementById('ch-wb-modal-sub');
    const imgEl = document.getElementById('ch-wb-modal-img');
    const bodyEl = document.getElementById('ch-wb-modal-body');
    if (!modal || !bodyEl) return;

    const building = (wb?.buildings || []).find((b) => b.id === buildingId) || { id: buildingId, name: buildingId, capacity: 3 };
    const slots = (wb?.garrison || []).filter((g) => g.building_id === buildingId);
    const byPos = {};
    for (const s of slots) byPos[s.position] = s;

    imgEl.src = `assets/images/clan/${buildingId}.png`;
    titleEl.textContent = building.name;
    subEl.textContent = `${slots.length} / ${building.capacity} garrisoned`;

    const allCandidates = [
      ...(members || []).map((m) => ({ type: 'discord', id: m.discord_id, name: m.username, might: m.might || '' })),
      ...(wb?.externalPlayers || []).map((e) => ({ type: 'external', id: String(e.id), name: `${e.player_name} (Ext)`, might: e.might || '' })),
    ];

    const canManage = hasPerm('manage_warboard');
    let html = '';
    for (let i = 0; i < building.capacity; i++) {
      const occ = byPos[i];
      if (occ) {
        const pname = occ.user_username || occ.ext_name || 'Player';
        const pmight = occ.user_might || occ.ext_might || '';
        const ptype = occ.external_player_id ? 'external' : 'discord';
        const pid = occ.external_player_id ? occ.external_player_id : occ.discord_id;
        html += `
          <div class="ch-slot-card">
            <div>
              <strong>Slot ${i + 1}: ${esc(pname)}</strong>
              <div class="ch-muted">${ptype === 'external' ? 'External' : 'Discord'}${pmight ? ` · Might: ${esc(pmight)}` : ''}</div>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-ghost btn-sm" data-view-heroes="${esc(ptype)}:${esc(pid)}:${esc(pname)}"><i class="bi bi-images"></i></button>
              ${canManage ? `<button class="btn btn-ghost btn-sm" data-remove-slot="${i}" style="color:#fca5a5;"><i class="bi bi-trash3"></i></button>` : ''}
            </div>
          </div>`;
      } else {
        html += `
          <div class="ch-slot-card" style="flex-direction:column;align-items:stretch;">
            <div class="ch-muted">Slot ${i + 1}: Empty</div>
            ${canManage ? `
              <div style="display:flex;gap:6px;">
                <select class="ch-input" data-slot-select="${i}" style="padding:7px 9px;font-size:0.8rem;">
                  <option value="">Select player...</option>
                  ${allCandidates.map((c) => `<option value="${esc(c.type)}|${esc(c.id)}|${esc(c.name)}">${esc(c.name)}${c.might ? ` (${esc(c.might)})` : ''}</option>`).join('')}
                </select>
                <button class="btn btn-primary btn-sm" data-assign-slot="${i}">Assign</button>
              </div>
            ` : '<div class="ch-muted" style="font-size:0.75rem;">View-only access</div>'}
          </div>`;
      }
    }
    html += `<div id="ch-wb-hero-preview" style="margin-top:10px;"></div>`;
    bodyEl.innerHTML = html;
    modal.classList.remove('hidden');

    bodyEl.querySelectorAll('[data-assign-slot]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slotIdx = Number(btn.dataset.assignSlot);
        const sel = bodyEl.querySelector(`[data-slot-select="${slotIdx}"]`);
        if (!sel || !sel.value) return toast('err', 'Select Player', 'Choose a player first.');
        const [playerType, rawId, rawName] = sel.value.split('|');
        btn.disabled = true;
        try {
          const payload = playerType === 'external'
            ? { buildingId, slot: slotIdx, playerType: 'external', externalPlayerId: Number(rawId) }
            : { buildingId, slot: slotIdx, playerType: 'discord', userId: rawId, username: rawName };
          const res = await window.CastleSync.apiFetch('/api/warboard/garrison', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
          toast('ok', 'Assigned', `${rawName} assigned to slot ${slotIdx + 1}`);
          await window.CastleSync.syncNow();
          const freshWb = await window.CastleDB.db.warboard.get('snapshot');
          openWarboardBuildingModal(buildingId, freshWb, members);
        } catch (err) {
          toast('err', 'Assign Failed', err.message);
          btn.disabled = false;
        }
      });
    });

    bodyEl.querySelectorAll('[data-remove-slot]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slotIdx = Number(btn.dataset.removeSlot);
        btn.disabled = true;
        try {
          const res = await window.CastleSync.apiFetch(`/api/warboard/garrison/${encodeURIComponent(buildingId)}/${slotIdx}`, { method: 'DELETE' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          toast('ok', 'Removed', `Slot ${slotIdx + 1} cleared`);
          await window.CastleSync.syncNow();
          const freshWb = await window.CastleDB.db.warboard.get('snapshot');
          openWarboardBuildingModal(buildingId, freshWb, members);
        } catch (err) {
          toast('err', 'Remove Failed', err.message);
          btn.disabled = false;
        }
      });
    });

    bodyEl.querySelectorAll('[data-view-heroes]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [ptype, pid, pname] = btn.dataset.viewHeroes.split(':');
        const box = document.getElementById('ch-wb-hero-preview');
        box.innerHTML = `<div class="ch-muted">Loading heroes for ${esc(pname)}...</div>`;
        const baseUrl = await window.CastleSync.prefGet('server_url', '');
        let imgs = [];
        try {
          const res = await window.CastleSync.apiFetch(`/api/warboard/player/${encodeURIComponent(ptype)}/${encodeURIComponent(pid)}/heroes`);
          if (res.ok) {
            const d = await res.json();
            imgs = d.images || d.heroes || [];
          }
        } catch (_) {}
        if (!imgs.length) {
          imgs = await window.CastleDB.db.heroes.filter((h) => h.player_type === ptype && (String(h.external_player_id) === pid || h.user_username === pname)).toArray();
        }
        box.innerHTML = imgs.length
          ? `<strong>${esc(pname)} Heroes (${imgs.length})</strong><div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-top:8px;">${imgs.map((im) => `<img src="${esc(baseUrl + im.image_path)}" style="width:100%;border-radius:10px;border:1px solid var(--ch-border);" />`).join('')}</div>`
          : `<div class="ch-muted">No hero images uploaded for ${esc(pname)}.</div>`;
      });
    });
  }

  async function renderFlagCalls() {
    const el = document.getElementById('view-flag_calls');
    if (!el) return;
    const fc = await window.CastleDB.db.flag_calls.get('snapshot');
    const msgs = fc?.messages || [];
    const buttons = fc?.buttons || [];
    const votes = fc?.votes || [];
    const canManage = hasPerm('manage_flag_calls');

    const voteMap = {};
    for (const v of votes) voteMap[`${v.message_id}:${v.button_id}`] = v.count;

    el.innerHTML = `
      <div class="ch-card">
        <div class="ch-card-head">
          <h3 class="ch-card-title"><i class="bi bi-flag"></i> Flag Calls (${msgs.length})</h3>
        </div>
        ${msgs.length ? msgs.map((m) => {
          const btns = buttons.filter((b) => b.message_id === m.id);
          return `
            <div class="ch-card" style="margin-bottom:10px;border-left:3px solid ${esc(m.embed_color || '#6366f1')};">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong>${esc(m.title)}</strong>
                <span class="ch-muted">${m.locked ? 'Locked' : 'Open'}</span>
              </div>
              ${m.description ? `<div class="ch-muted" style="margin-top:4px;">${esc(m.description)}</div>` : ''}
              <div class="ch-slot-list" style="margin-top:10px;">
                ${btns.map((b) => `<span class="ch-slot-pill">${esc(b.emoji || '')} ${esc(b.label)} · <strong>${voteMap[`${m.id}:${b.id}`] || 0}</strong></span>`).join('')}
              </div>
              ${canManage ? `
                <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
                  <button class="btn btn-ghost btn-sm" data-fc-lock="${esc(m.id)}" data-locked="${m.locked ? '1' : '0'}">${m.locked ? 'Unlock' : 'Lock'}</button>
                  <button class="btn btn-primary btn-sm" data-fc-send="${esc(m.id)}"><i class="bi bi-send"></i> Send / Refresh</button>
                </div>
              ` : ''}
            </div>`;
        }).join('') : '<div class="ch-muted">No flag calls cached yet.</div>'}
      </div>
    `;
    if (canManage) {
      el.querySelectorAll('[data-fc-lock]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const locked = btn.dataset.locked === '1';
          try {
            const res = await window.CastleSync.apiFetch(`/api/flag-calls/messages/${encodeURIComponent(btn.dataset.fcLock)}/${locked ? 'unlock' : 'lock'}`, { method: 'POST' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            toast('ok', 'Updated', locked ? 'Flag call unlocked.' : 'Flag call locked.');
            await window.CastleSync.syncNow();
            renderFlagCalls();
          } catch (e) { toast('err', 'Failed', e.message); }
        });
      });
      el.querySelectorAll('[data-fc-send]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const res = await window.CastleSync.apiFetch(`/api/flag-calls/messages/${encodeURIComponent(btn.dataset.fcSend)}/send`, { method: 'POST' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            toast('ok', 'Sent', 'Flag call posted to Discord.');
          } catch (e) { toast('err', 'Failed', e.message); }
        });
      });
    }
  }

  async function renderAttackPlans() {
    const el = document.getElementById('view-attack_plans');
    if (!el) return;
    const ap = await window.CastleDB.db.attack_plans.get('snapshot');
    const wb = await window.CastleDB.db.warboard.get('snapshot');
    const members = await window.CastleDB.db.members.toArray();
    const plans = ap?.plans || [];
    const backups = ap?.backups || [];
    const buildings = wb?.buildings || [];
    const canManage = hasPerm('manage_attack_plans');

    el.innerHTML = `
      ${canManage ? `
        <div class="ch-card">
          <div class="ch-card-head"><h3 class="ch-card-title"><i class="bi bi-plus-circle"></i> Assign Attack Slot</h3></div>
          <div class="ch-form-grid">
            <select id="ch-ap-bldg" class="ch-input">
              ${buildings.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}
            </select>
            <div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;">
              <input id="ch-ap-pos" type="number" min="1" class="ch-input" value="1" placeholder="Slot #" />
              <select id="ch-ap-user" class="ch-input">
                <option value="">Select attacker...</option>
                ${members.map((m) => `<option value="${esc(m.discord_id)}">${esc(m.username)}</option>`).join('')}
              </select>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <input id="ch-ap-our" class="ch-input" placeholder="Our Might (opt)" />
              <input id="ch-ap-opp" class="ch-input" placeholder="Opponent Might (opt)" />
            </div>
            <button id="ch-ap-add" class="btn btn-primary btn-sm">Add Assignment</button>
          </div>
        </div>
      ` : ''}
      <div class="ch-card">
        <div class="ch-card-head">
          <h3 class="ch-card-title"><i class="bi bi-crosshair"></i> Attack Plans (${plans.length})</h3>
          <span class="ch-muted">Backups: ${backups.length}</span>
        </div>
        ${plans.length ? plans.map((p) => `
          <div class="ch-table-row">
            <div>
              <strong>${esc(p.building_name)} · Slot ${Number(p.position) + 1}</strong>
              <div class="ch-muted">${esc(p.username)} · Might: ${esc(p.our_might || p.stored_might || '—')} vs ${esc(p.opponent_might || '—')}</div>
            </div>
            ${canManage ? `<button class="btn btn-ghost btn-sm" style="color:#fca5a5;" data-ap-del="${esc(p.building_id)}:${esc(p.position)}"><i class="bi bi-trash3"></i></button>` : ''}
          </div>
        `).join('') : '<div class="ch-muted">No attack plans cached yet.</div>'}
      </div>
    `;
    if (canManage) {
      document.getElementById('ch-ap-add')?.addEventListener('click', async () => {
        const buildingId = document.getElementById('ch-ap-bldg')?.value;
        const pos = Math.max(0, (Number(document.getElementById('ch-ap-pos')?.value) || 1) - 1);
        const userId = document.getElementById('ch-ap-user')?.value;
        if (!buildingId || !userId) return toast('err', 'Required', 'Choose building and player.');
        try {
          const res = await window.CastleSync.apiFetch('/api/attack-plans', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              buildingId,
              position: pos,
              userId,
              ourMight: document.getElementById('ch-ap-our')?.value.trim() || null,
              opponentMight: document.getElementById('ch-ap-opp')?.value.trim() || null,
            }),
          });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
          toast('ok', 'Assigned', 'Attack plan updated.');
          await window.CastleSync.syncNow();
          renderAttackPlans();
        } catch (e) { toast('err', 'Failed', e.message); }
      });
      el.querySelectorAll('[data-ap-del]').forEach((b) => {
        b.addEventListener('click', async () => {
          const [bid, pos] = b.dataset.apDel.split(':');
          try {
            const res = await window.CastleSync.apiFetch(`/api/attack-plans/${encodeURIComponent(bid)}/${encodeURIComponent(pos)}`, { method: 'DELETE' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            toast('ok', 'Removed', 'Attack slot cleared.');
            await window.CastleSync.syncNow();
            renderAttackPlans();
          } catch (e) { toast('err', 'Failed', e.message); }
        });
      });
    }
  }

  async function renderMembers() {
    const el = document.getElementById('view-members');
    if (!el) return;
    const members = await window.CastleDB.db.members.toArray();
    el.innerHTML = `
      <div class="ch-card">
        <div class="ch-card-head">
          <h3 class="ch-card-title"><i class="bi bi-people"></i> Members (${members.length})</h3>
        </div>
        <input id="ch-member-search" class="ch-input" placeholder="Search member..." style="margin-bottom:12px;" />
        <div id="ch-members-list"></div>
      </div>
    `;
    const draw = (q = '') => {
      const needle = q.trim().toLowerCase();
      const filtered = needle ? members.filter((m) => (m.username || '').toLowerCase().includes(needle)) : members;
      document.getElementById('ch-members-list').innerHTML = filtered.length
        ? filtered.slice(0, 80).map((m) => `
            <div class="ch-table-row">
              <strong>${esc(m.username)}</strong>
              <span class="ch-muted">${m.might ? `Might: ${esc(m.might)}` : esc(m.discord_id)}</span>
            </div>`).join('')
        : '<div class="ch-muted">No matching members in local DB.</div>';
    };
    draw();
    document.getElementById('ch-member-search')?.addEventListener('input', (e) => draw(e.target.value));
  }

  async function renderUpdates() {
    const el = document.getElementById('view-updates');
    if (!el) return;

    const updater = window.Capacitor?.Plugins?.AppUpdater;
    let devInfo = { versionName: '1.0.0', versionCode: 1, packageName: 'com.castlehunt.app' };
    let canInstall = true;

    if (updater) {
      try { devInfo = await updater.getDeviceInfo(); } catch (_) {}
      try {
        const perm = await updater.canInstallPackages();
        canInstall = Boolean(perm?.allowed);
      } catch (_) {}
    }

    const storage = await window.CastleDB.getStorageUsage();
    const metaMap = await window.CastleDB.getSyncMetaMap();
    const lastSync = await window.CastleSync.prefGet('last_sync_at', '');

    el.innerHTML = `
      <div class="ch-card">
        <div class="ch-card-head">
          <div>
            <h3 class="ch-card-title"><i class="bi bi-android2"></i> App Update (GitHub Releases)</h3>
            <div class="ch-muted">Installed: v${esc(devInfo.versionName)} (Build ${esc(devInfo.versionCode)})</div>
          </div>
          <button id="ch-check-upd-btn" class="btn btn-ghost btn-sm"><i class="bi bi-arrow-clockwise"></i> Check</button>
        </div>

        <div id="ch-perm-box" class="${canInstall ? 'hidden' : ''}" style="padding:12px;border-radius:12px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.35);margin-bottom:12px;">
          <strong>Install Unknown Apps Permission Required</strong>
          <p class="ch-muted" style="margin:6px 0 10px;">Android requires permission for ${esc(devInfo.packageName)} to install APK updates downloaded from GitHub Releases.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="ch-grant-perm-btn" class="btn btn-primary btn-sm">Open Android Settings</button>
            <button id="ch-recheck-perm-btn" class="btn btn-ghost btn-sm">I Allowed It</button>
          </div>
        </div>

        <div id="ch-upd-status" class="ch-muted">Tap Check to query GitHub Releases...</div>

        <div id="ch-upd-progress" class="ch-progress-box hidden">
          <div style="display:flex;justify-content:space-between;font-size:0.8rem;">
            <span id="ch-upd-pct-lbl">Downloading... 0%</span>
            <span id="ch-upd-speed-lbl">0 KB/s</span>
          </div>
          <div class="ch-progress-bar-wrap"><div id="ch-upd-bar" class="ch-progress-bar-fill"></div></div>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span id="ch-upd-bytes-lbl" class="ch-muted">0 MB / 0 MB</span>
            <button id="ch-upd-cancel-btn" class="btn btn-ghost btn-sm">Cancel</button>
          </div>
        </div>

        <button id="ch-install-upd-btn" class="btn btn-primary hidden" style="width:100%;margin-top:12px;">
          <i class="bi bi-cloud-arrow-down"></i> Download &amp; Install Update
        </button>
      </div>

      <div class="ch-card">
        <div class="ch-card-head">
          <div>
            <h3 class="ch-card-title"><i class="bi bi-database"></i> Client Database Sync</h3>
            <div class="ch-muted">Storage Used: ${esc(storage.usageMB)} MB · Last Sync: ${esc(formatIst(lastSync))}</div>
          </div>
        </div>
        <div style="margin-bottom:12px;">
          ${window.CastleDB.SYNC_TABLES.map((t) => {
            const m = metaMap[t];
            return `
              <div class="ch-table-row">
                <span><strong>${esc(t)}</strong> <span class="ch-muted">(${storage.counts[t] || 0} rows)</span></span>
                <span class="ch-muted">${m ? `${esc(m.hash)} · ${esc(formatIst(m.syncedAt))}` : 'Not synced'}</span>
              </div>`;
          }).join('')}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button id="ch-sync-now-btn" class="btn btn-primary btn-sm"><i class="bi bi-arrow-repeat"></i> Check &amp; Sync Now</button>
          <button id="ch-rebuild-db-btn" class="btn btn-ghost btn-sm"><i class="bi bi-trash3"></i> Force Full Rebuild</button>
        </div>
      </div>
    `;

    document.getElementById('ch-grant-perm-btn')?.addEventListener('click', async () => {
      if (updater) await updater.openInstallPermissionSettings();
    });
    document.getElementById('ch-recheck-perm-btn')?.addEventListener('click', () => renderUpdates());
    document.getElementById('ch-check-upd-btn')?.addEventListener('click', () => checkGithubRelease(devInfo.versionName, canInstall));
    document.getElementById('ch-install-upd-btn')?.addEventListener('click', () => startApkDownload(updater));
    document.getElementById('ch-upd-cancel-btn')?.addEventListener('click', async () => {
      if (updater) await updater.cancelDownload();
      document.getElementById('ch-upd-progress')?.classList.add('hidden');
      toast('info', 'Cancelled', 'Update download cancelled.');
    });
    document.getElementById('ch-sync-now-btn')?.addEventListener('click', async () => {
      await triggerSyncWithToast();
      renderUpdates();
    });
    document.getElementById('ch-rebuild-db-btn')?.addEventListener('click', async () => {
      toast('info', 'Rebuilding Local DB', 'Clearing cache and fetching full snapshot...');
      const res = await window.CastleSync.forceFullRebuild();
      if (res.ok) toast('ok', 'Rebuild Complete', `Synced ${res.changedTables.length} tables.`);
      else toast('err', 'Rebuild Failed', res.reason || 'Check connection or sign in.');
      renderUpdates();
    });

    checkGithubRelease(devInfo.versionName, canInstall);
  }

  async function checkGithubRelease(installedVer, canInstall) {
    const statusEl = document.getElementById('ch-upd-status');
    const installBtn = document.getElementById('ch-install-upd-btn');
    if (!statusEl) return;

    const owner = (await window.CastleSync.prefGet('github_owner', DEFAULT_GITHUB_OWNER)) || DEFAULT_GITHUB_OWNER;
    const repo = (await window.CastleSync.prefGet('github_repo', DEFAULT_GITHUB_REPO)) || DEFAULT_GITHUB_REPO;

    statusEl.textContent = `Checking github.com/${owner}/${repo}/releases/latest...`;
    try {
      const r = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`, {
        cache: 'no-store',
      });
      if (r.status === 404) {
        statusEl.textContent = `No published GitHub Releases yet (current v${installedVer}).`;
        installBtn?.classList.add('hidden');
        return;
      }
      if (!r.ok) throw new Error(`GitHub HTTP ${r.status}`);
      const rel = await r.json();
      const latestVer = String(rel.tag_name || '').replace(/^v/i, '');
      const apkAsset = (rel.assets || []).find((a) => a.name && a.name.toLowerCase().endsWith('.apk'));

      if (apkAsset && compareSemver(latestVer, installedVer) > 0) {
        let sha256 = '';
        if (apkAsset.digest && apkAsset.digest.startsWith('sha256:')) {
          sha256 = apkAsset.digest.slice(7);
        } else if (rel.body) {
          const m = rel.body.match(/SHA256:\s*([a-f0-9]{64})/i);
          if (m) sha256 = m[1];
        }
        latestRelease = {
          versionName: latestVer,
          name: apkAsset.name,
          url: apkAsset.browser_download_url,
          size: apkAsset.size,
          sha256,
        };
        statusEl.innerHTML = `
          <div style="margin-bottom:8px;">
            <span class="ch-pill-ok">Update Available: v${esc(latestVer)}</span>
            <span class="ch-muted" style="margin-left:8px;">${esc(apkAsset.name)} (${esc(formatBytes(apkAsset.size))})</span>
          </div>
          <pre style="white-space:pre-wrap;font-size:0.78rem;background:rgba(255,255,255,0.03);padding:10px;border-radius:10px;border:1px solid rgba(255,255,255,0.08);margin:0;">${esc(rel.body || 'Bug fixes and performance improvements.')}</pre>
        `;
        if (canInstall) {
          installBtn?.classList.remove('hidden');
        } else {
          installBtn?.classList.add('hidden');
        }
      } else {
        latestRelease = null;
        statusEl.textContent = `You are on the latest version (v${installedVer}).`;
        installBtn?.classList.add('hidden');
      }
    } catch (err) {
      statusEl.textContent = `Update check failed: ${err.message}`;
    }
  }

  async function startApkDownload(updater) {
    if (!latestRelease?.url) return;
    if (!updater) {
      window.open(latestRelease.url, '_blank');
      return;
    }
    const perm = await updater.canInstallPackages();
    if (!perm?.allowed) {
      toast('err', 'Permission Required', 'Allow "Install unknown apps" first.');
      await updater.openInstallPermissionSettings();
      return;
    }

    const pBox = document.getElementById('ch-upd-progress');
    const bar = document.getElementById('ch-upd-bar');
    const pctLbl = document.getElementById('ch-upd-pct-lbl');
    const speedLbl = document.getElementById('ch-upd-speed-lbl');
    const bytesLbl = document.getElementById('ch-upd-bytes-lbl');
    const installBtn = document.getElementById('ch-install-upd-btn');

    pBox?.classList.remove('hidden');
    if (installBtn) installBtn.disabled = true;

    const listener = await updater.addListener('updateProgress', (ev) => {
      const pct = Math.max(0, Math.min(100, Number(ev.percent || 0)));
      if (bar) bar.style.width = `${pct}%`;
      if (pctLbl) pctLbl.textContent = `Downloading... ${pct}%`;
      if (speedLbl) speedLbl.textContent = ev.speedText || `${ev.kbps || 0} KB/s`;
      if (bytesLbl) bytesLbl.textContent = `${formatBytes(ev.downloadedBytes)} / ${formatBytes(ev.totalBytes)}`;
    });

    try {
      await updater.downloadAndInstall({
        url: latestRelease.url,
        versionName: latestRelease.versionName,
        sha256: latestRelease.sha256 || '',
      });
      toast('ok', 'Installer Launched', 'Confirm the Android update prompt to complete installation.');
    } catch (err) {
      toast('err', 'Update Failed', err.message || 'Download error');
    } finally {
      listener?.remove?.();
      if (installBtn) installBtn.disabled = false;
    }
  }

  async function renderSettings() {
    const el = document.getElementById('view-settings');
    if (!el) return;
    const serverUrl = await window.CastleSync.prefGet('server_url', 'Not set');
    const serverName = await window.CastleSync.prefGet('cached_server_name', 'Castle Hunt');
    const token = await window.CastleSync.prefGet('access_token', '');
    const uname = await window.CastleSync.prefGet('auth_username', '');

    let relayHtml = '<span class="ch-muted">Checking relay...</span>';
    if (serverUrl && serverUrl !== 'Not set') {
      try {
        const r = await fetch(`${serverUrl}/api/system/relay-status`, { cache: 'no-store' });
        if (r.ok) {
          const rs = await r.json();
          relayHtml = `Status: <strong>${esc(rs.status)}</strong> · Mount: <code>${esc(rs.mount)}</code> · Forwarded: ${rs.requestsForwarded || 0}`;
        }
      } catch (_) {
        relayHtml = '<span class="ch-muted">Server unreachable (offline mode)</span>';
      }
    }

    el.innerHTML = `
      <div class="ch-card">
        <div class="ch-card-head">
          <h3 class="ch-card-title"><i class="bi bi-hdd-network"></i> Connected Server</h3>
          <button id="ch-switch-srv-btn" class="btn btn-primary btn-sm"><i class="bi bi-pencil-square"></i> Switch / Edit Server</button>
        </div>
        <div style="display:grid;gap:6px;font-size:0.86rem;">
          <div><strong>Server Name:</strong> ${esc(serverName)}</div>
          <div><strong>URL:</strong> <code>${esc(serverUrl)}</code></div>
          <div><strong>Relay:</strong> ${relayHtml}</div>
        </div>
      </div>

      <div class="ch-card">
        <div class="ch-card-head">
          <h3 class="ch-card-title"><i class="bi bi-discord"></i> Account &amp; Session</h3>
        </div>
        <div style="margin-bottom:12px;" class="ch-muted">
          ${token ? `Signed in as <strong>${esc(uname || 'Member')}</strong>` : 'Not signed in. Sign in with Discord to sync live changes.'}
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button id="ch-settings-login-btn" class="btn btn-primary btn-sm"><i class="bi bi-discord"></i> ${token ? 'Re-authenticate' : 'Login with Discord'}</button>
          ${token ? '<button id="ch-settings-logout-btn" class="btn btn-ghost btn-sm">Sign Out</button>' : ''}
        </div>
      </div>

      <div class="ch-card">
        <div class="ch-card-head">
          <h3 class="ch-card-title"><i class="bi bi-sliders"></i> App &amp; Display Preferences</h3>
        </div>
        <div style="display:grid;gap:8px;">
          <select id="ch-pref-lang" class="ch-input">
            <option value="en">Language: English</option>
            <option value="hi">Language: Hindi</option>
            <option value="gu">Language: Gujarati</option>
            <option value="ta">Language: Tamil</option>
            <option value="te">Language: Telugu</option>
            <option value="ru">Language: Russian</option>
          </select>
          <select id="ch-pref-tf" class="ch-input">
            <option value="24">Time Format: 24-Hour</option>
            <option value="12">Time Format: 12-Hour</option>
          </select>
          <button id="ch-pref-save-btn" class="btn btn-primary btn-sm">Save Preferences</button>
        </div>
      </div>
    `;

    if (token) {
      window.CastleSync.apiFetch('/api/settings').then((r) => r.ok ? r.json() : null).then((s) => {
        if (!s) return;
        const l = document.getElementById('ch-pref-lang');
        const tf = document.getElementById('ch-pref-tf');
        if (l && s.language) l.value = s.language;
        if (tf && s.timeFormat) tf.value = s.timeFormat;
      }).catch(() => {});
    }
    document.getElementById('ch-pref-save-btn')?.addEventListener('click', async () => {
      if (!token) return toast('err', 'Sign In Required', 'Login first to save server preferences.');
      try {
        const res = await window.CastleSync.apiFetch('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            language: document.getElementById('ch-pref-lang')?.value || 'en',
            timeFormat: document.getElementById('ch-pref-tf')?.value || '24',
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        toast('ok', 'Saved', 'Personal preferences updated.');
      } catch (e) { toast('err', 'Save Failed', e.message); }
    });

    document.getElementById('ch-switch-srv-btn')?.addEventListener('click', async () => {
      window.CastleSetup.show({ allowCancel: true, currentUrl: serverUrl === 'Not set' ? '' : serverUrl });
    });
    document.getElementById('ch-settings-login-btn')?.addEventListener('click', () => startDiscordLogin());
    document.getElementById('ch-settings-logout-btn')?.addEventListener('click', async () => {
      await window.CastleSync.prefRemove('access_token');
      await window.CastleSync.prefRemove('refresh_token');
      await window.CastleSync.prefRemove('session_id');
      await window.CastleSync.prefRemove('auth_username');
      await window.CastleSync.prefRemove('user_profile');
      window.CastleExtraViews?.applyDrawerPermissions?.(null);
      await updateAuthHeader();
      toast('info', 'Signed Out', 'Local cache kept intact.');
      renderSettings();
    });
  }

  async function startDiscordLogin() {
    const baseUrl = await window.CastleSync.prefGet('server_url', '');
    if (!baseUrl) {
      toast('err', 'No Server', 'Connect to a server first.');
      return;
    }
    const authUrl = `${baseUrl}/auth/discord?client=apk&remember=1`;
    const Browser = window.Capacitor?.Plugins?.Browser;
    if (Browser) {
      await Browser.open({ url: authUrl });
    } else {
      window.open(authUrl, '_blank');
    }
  }

  async function refreshUserProfile() {
    const tok = await window.CastleSync.prefGet('access_token', '');
    if (!tok) {
      window.CastleExtraViews?.applyDrawerPermissions?.(null);
      return null;
    }
    try {
      const r = await window.CastleSync.apiFetch('/api/user/me');
      if (r.ok) {
        const me = await r.json();
        await window.CastleSync.prefSet('user_profile', JSON.stringify(me));
        if (me.username) await window.CastleSync.prefSet('auth_username', me.username);
        window.CastleExtraViews?.applyDrawerPermissions?.(me);
        return me;
      }
    } catch (_) {}
    try {
      const cached = JSON.parse(await window.CastleSync.prefGet('user_profile', 'null'));
      window.CastleExtraViews?.applyDrawerPermissions?.(cached);
    } catch (_) {}
    return null;
  }

  async function triggerSyncWithToast() {
    const res = await window.CastleSync.syncNow();
    await refreshUserProfile();
    if (res.ok) {
      updateNetworkIndicator(true, res.changedTables.length ? `Synced (${res.changedTables.length})` : 'Up to date');
      toast('ok', 'Sync Complete', res.changedTables.length ? `Updated: ${res.changedTables.join(', ')}` : 'Everything is up to date.');
    } else if (res.reason === 'unauthorized') {
      updateNetworkIndicator(true, 'Login needed');
      toast('info', 'Sign In Required', 'Tap Login to sync live data.');
    } else {
      updateNetworkIndicator(false, 'Offline Cache');
      toast('err', 'Offline Mode', res.reason || 'Using local DB cache.');
    }
  }

  async function handleDeepLinkUrl(rawUrl) {
    if (!rawUrl || !rawUrl.startsWith('castlehunt://auth')) return;
    try {
      const parsed = new URL(rawUrl);
      const accessToken = parsed.searchParams.get('access_token') || '';
      const refreshToken = parsed.searchParams.get('refresh_token') || '';
      const sessionId = parsed.searchParams.get('session_id') || '';
      const username = parsed.searchParams.get('username') || '';
      if (accessToken) await window.CastleSync.prefSet('access_token', accessToken);
      if (refreshToken) await window.CastleSync.prefSet('refresh_token', refreshToken);
      if (sessionId) await window.CastleSync.prefSet('session_id', sessionId);
      if (username) await window.CastleSync.prefSet('auth_username', username);

      const Browser = window.Capacitor?.Plugins?.Browser;
      if (Browser) { try { await Browser.close(); } catch (_) {} }

      await updateAuthHeader();
      toast('ok', 'Signed In', username ? `Welcome, ${username}!` : 'Session connected.');
      await triggerSyncWithToast();
      renderRoute(currentRoute);
    } catch (_) {}
  }

  async function boot() {
    window.CastleSetup.init();
    window.CastleSetup.onSaved = async (b) => {
      await applyBrandingToUI(b);
      document.getElementById('ch-app')?.classList.remove('hidden');
      await updateAuthHeader();
      navigate('dashboard', false);
      triggerSyncWithToast();
    };

    const cachedName = await window.CastleSync.prefGet('cached_server_name', 'Castle Hunt');
    const cachedColor = await window.CastleSync.prefGet('cached_primary_color', '#6366f1');
    window.CastleIntro.init(cachedName, cachedColor);
    window.CastleIntro.setProgress(15, 'Loading Local DB...');

    // Hide native splash so cinematic intro plays
    const Splash = window.Capacitor?.Plugins?.SplashScreen;
    if (Splash) { setTimeout(() => Splash.hide().catch(() => {}), 80); }

    // Auto-cleanup leftover downloaded APKs on startup
    const updater = window.Capacitor?.Plugins?.AppUpdater;
    if (updater) {
      updater.cleanupOldUpdates().catch(() => {});
      updater.getDeviceInfo().then((info) => {
        const verEl = document.getElementById('ch-drawer-ver');
        if (verEl && info?.versionName) verEl.textContent = `v${info.versionName} (Build ${info.versionCode})`;
      }).catch(() => {});
    }

    // Listen for deep links (Discord OAuth callback)
    const CapApp = window.Capacitor?.Plugins?.App;
    if (CapApp) {
      CapApp.addListener('appUrlOpen', (ev) => handleDeepLinkUrl(ev?.url));
    }

    // Hydrate DB & handshake in parallel with intro animation
    await window.CastleDB.getStorageUsage();
    window.CastleIntro.setProgress(55, 'Connecting Relay...');

    const savedUrl = await window.CastleSync.prefGet('server_url', '');
    let liveBranding = null;
    if (savedUrl) {
      liveBranding = await window.CastleSync.refreshBranding();
    }
    await applyBrandingToUI(liveBranding);
    window.CastleIntro.setProgress(100, 'Ready');

    const enterMain = async () => {
      if (bootDone) return;
      bootDone = true;
      if (!savedUrl) {
        window.CastleSetup.show({ allowCancel: false });
      } else {
        document.getElementById('ch-app')?.classList.remove('hidden');
        await updateAuthHeader();
        try {
          const cached = JSON.parse(await window.CastleSync.prefGet('user_profile', 'null'));
          window.CastleExtraViews?.applyDrawerPermissions?.(cached);
        } catch (_) {
          window.CastleExtraViews?.applyDrawerPermissions?.(null);
        }
        navigate('dashboard', false);
        triggerSyncWithToast();
      }
    };

    window.CastleIntro.onDone = enterMain;
    setTimeout(() => window.CastleIntro.finish(), 2300);

    // UI Listeners
    document.getElementById('ch-menu-btn')?.addEventListener('click', openDrawer);
    document.getElementById('ch-drawer-backdrop')?.addEventListener('click', closeDrawer);
    document.querySelectorAll('[data-route]').forEach((btn) => {
      btn.addEventListener('click', () => navigate(btn.dataset.route));
    });
    document.getElementById('ch-sync-pill')?.addEventListener('click', () => triggerSyncWithToast());
    document.getElementById('ch-auth-btn')?.addEventListener('click', () => startDiscordLogin());
    document.getElementById('ch-banner-login-btn')?.addEventListener('click', () => startDiscordLogin());

    document.getElementById('ch-wb-modal-close')?.addEventListener('click', () => {
      document.getElementById('ch-wb-modal')?.classList.add('hidden');
    });
    document.getElementById('ch-wb-modal')?.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'ch-wb-modal') e.target.classList.add('hidden');
    });

    window.addEventListener('ch:branding-updated', (e) => applyBrandingToUI(e.detail));
    window.addEventListener('ch:data-updated', () => renderRoute(currentRoute));
    window.addEventListener('ch:sync-state', (e) => {
      const icon = document.querySelector('#ch-sync-pill i');
      if (icon) icon.classList.toggle('ch-spin', Boolean(e.detail?.syncing));
    });
  }

  window.CastleApp = {
    toast,
    navigate,
    startDiscordLogin,
    esc,
    formatIst,
    openModal: function (title, sub, imgSrc, bodyHtml) {
      const modal = document.getElementById('ch-wb-modal');
      const titleEl = document.getElementById('ch-wb-modal-title');
      const subEl = document.getElementById('ch-wb-modal-sub');
      const imgEl = document.getElementById('ch-wb-modal-img');
      const bodyEl = document.getElementById('ch-wb-modal-body');
      if (titleEl) titleEl.textContent = title || '';
      if (subEl) subEl.textContent = sub || '';
      if (imgEl && imgSrc) imgEl.src = imgSrc;
      if (bodyEl) bodyEl.innerHTML = bodyHtml || '';
      modal?.classList.remove('hidden');
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
