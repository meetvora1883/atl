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
    const el = document.createElement('div');
    el.className = `ch-toast ${type === 'ok' ? 'ok' : type === 'err' ? 'err' : ''}`;
    el.innerHTML = `<strong>${esc(title)}</strong>${msg ? `<div class="ch-muted" style="margin-top:2px;">${esc(msg)}</div>` : ''}`;
    root.appendChild(el);
    setTimeout(() => el.remove(), 3800);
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

  function navigate(route, push = true) {
    currentRoute = route || 'dashboard';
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

  async function renderWarboard() {
    const el = document.getElementById('view-warboard');
    if (!el) return;
    const wb = await window.CastleDB.db.warboard.get('snapshot');
    const buildings = wb?.buildings || [];
    const garrison = wb?.garrison || [];
    const ungarrisoned = wb?.ungarrisoned || [];

    const byBuilding = {};
    for (const g of garrison) {
      if (!byBuilding[g.building_id]) byBuilding[g.building_id] = [];
      byBuilding[g.building_id].push(g);
    }

    el.innerHTML = `
      <div class="ch-card">
        <div class="ch-card-head">
          <h3 class="ch-card-title"><i class="bi bi-map"></i> Warboard Buildings (${buildings.length})</h3>
          <span class="ch-muted">Ungarrisoned: ${ungarrisoned.length}</span>
        </div>
        ${buildings.length ? buildings.map((b) => {
          const slots = byBuilding[b.id] || [];
          return `
            <div class="ch-building-card">
              <img class="ch-building-img" src="assets/images/clan/${esc(b.id)}.png" onerror="this.src='assets/images/clan/citadel.png'" alt="" />
              <div style="flex:1;min-width:0;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <strong>${esc(b.name)}</strong>
                  <span class="ch-muted">${slots.length}/${b.capacity}</span>
                </div>
                <div class="ch-slot-list">
                  ${slots.length ? slots.map((s) => `
                    <span class="ch-slot-pill">${esc(s.user_username || s.ext_name || 'Player')} ${s.user_might || s.ext_might ? `(${esc(s.user_might || s.ext_might)})` : ''}</span>
                  `).join('') : '<span class="ch-slot-pill empty">No garrison assigned</span>'}
                </div>
              </div>
            </div>`;
        }).join('') : '<div class="ch-muted">No warboard data cached yet. Sync when online.</div>'}
      </div>
    `;
  }

  async function renderFlagCalls() {
    const el = document.getElementById('view-flag_calls');
    if (!el) return;
    const fc = await window.CastleDB.db.flag_calls.get('snapshot');
    const msgs = fc?.messages || [];
    const buttons = fc?.buttons || [];
    const votes = fc?.votes || [];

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
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>${esc(m.title)}</strong>
                <span class="ch-muted">${m.locked ? 'Locked' : 'Open'}</span>
              </div>
              ${m.description ? `<div class="ch-muted" style="margin-top:4px;">${esc(m.description)}</div>` : ''}
              <div class="ch-slot-list" style="margin-top:10px;">
                ${btns.map((b) => `<span class="ch-slot-pill">${esc(b.emoji || '')} ${esc(b.label)} · <strong>${voteMap[`${m.id}:${b.id}`] || 0}</strong></span>`).join('')}
              </div>
            </div>`;
        }).join('') : '<div class="ch-muted">No flag calls cached yet.</div>'}
      </div>
    `;
  }

  async function renderAttackPlans() {
    const el = document.getElementById('view-attack_plans');
    if (!el) return;
    const ap = await window.CastleDB.db.attack_plans.get('snapshot');
    const plans = ap?.plans || [];
    const backups = ap?.backups || [];

    el.innerHTML = `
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
          </div>
        `).join('') : '<div class="ch-muted">No attack plans cached yet.</div>'}
      </div>
    `;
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
    `;

    document.getElementById('ch-switch-srv-btn')?.addEventListener('click', async () => {
      window.CastleSetup.show({ allowCancel: true, currentUrl: serverUrl === 'Not set' ? '' : serverUrl });
    });
    document.getElementById('ch-settings-login-btn')?.addEventListener('click', () => startDiscordLogin());
    document.getElementById('ch-settings-logout-btn')?.addEventListener('click', async () => {
      await window.CastleSync.prefRemove('access_token');
      await window.CastleSync.prefRemove('refresh_token');
      await window.CastleSync.prefRemove('session_id');
      await window.CastleSync.prefRemove('auth_username');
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

  async function triggerSyncWithToast() {
    const res = await window.CastleSync.syncNow();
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

    window.addEventListener('ch:branding-updated', (e) => applyBrandingToUI(e.detail));
    window.addEventListener('ch:data-updated', () => renderRoute(currentRoute));
    window.addEventListener('ch:sync-state', (e) => {
      const icon = document.querySelector('#ch-sync-pill i');
      if (icon) icon.classList.toggle('ch-spin', Boolean(e.detail?.syncing));
    });
  }

  window.CastleApp = { toast, navigate, startDiscordLogin };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
