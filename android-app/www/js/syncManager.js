// android-app/www/js/syncManager.js
// Stale-While-Revalidate + Delta Sync Engine + Image Cache + Auth Token Refresh
(function (window) {
  'use strict';

  const MEDIA_CACHE = 'ch-media-cache-v1';

  function getPreferencesPlugin() {
    return window.Capacitor?.Plugins?.Preferences || null;
  }

  async function prefGet(key, fallback = '') {
    const P = getPreferencesPlugin();
    if (P) {
      try {
        const res = await P.get({ key });
        if (res && res.value !== null && res.value !== undefined) return res.value;
      } catch (_) {}
    }
    const ls = localStorage.getItem(`ch_${key}`);
    return ls !== null ? ls : fallback;
  }

  async function prefSet(key, value) {
    const str = value === null || value === undefined ? '' : String(value);
    localStorage.setItem(`ch_${key}`, str);
    const P = getPreferencesPlugin();
    if (P) {
      try {
        await P.set({ key, value: str });
      } catch (_) {}
    }
  }

  async function prefRemove(key) {
    localStorage.removeItem(`ch_${key}`);
    const P = getPreferencesPlugin();
    if (P) {
      try {
        await P.remove({ key });
      } catch (_) {}
    }
  }

  function normalizeBaseUrl(raw) {
    return String(raw || '').trim().replace(/\/+$/, '');
  }

  let _refreshInFlight = null;

  async function tryRefreshToken(baseUrl) {
    if (_refreshInFlight) return _refreshInFlight;
    _refreshInFlight = (async () => {
      const refreshToken = await prefGet('refresh_token', '');
      const sessionId = await prefGet('session_id', '');
      if (!refreshToken || !sessionId) return false;
      try {
        const r = await fetch(`${baseUrl}/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Platform': 'apk',
            'x-refresh-token': refreshToken,
            'x-session-id': sessionId,
          },
          body: JSON.stringify({ refreshToken, sessionId }),
          credentials: 'include',
        });
        if (!r.ok) return false;
        const d = await r.json();
        if (d.accessToken) await prefSet('access_token', d.accessToken);
        if (d.refreshToken) await prefSet('refresh_token', d.refreshToken);
        if (d.sessionId) await prefSet('session_id', d.sessionId);
        return Boolean(d.accessToken);
      } catch (_) {
        return false;
      }
    })().finally(() => {
      setTimeout(() => { _refreshInFlight = null; }, 0);
    });
    return _refreshInFlight;
  }

  async function apiFetch(path, options = {}) {
    const baseUrl = normalizeBaseUrl(await prefGet('server_url', ''));
    if (!baseUrl) throw new Error('No server URL configured');

    const token = await prefGet('access_token', '');
    const headers = {
      'X-Client-Platform': 'apk',
      ...(options.headers || {}),
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const url = path.startsWith('http') ? path : `${baseUrl}${path}`;
    let res = await fetch(url, { ...options, headers, credentials: 'include' });

    if (res.status === 401) {
      const refreshed = await tryRefreshToken(baseUrl);
      if (refreshed) {
        const newTok = await prefGet('access_token', '');
        if (newTok) headers['Authorization'] = `Bearer ${newTok}`;
        res = await fetch(url, { ...options, headers, credentials: 'include' });
      }
    }
    return res;
  }

  async function cacheMediaUrl(fullUrl) {
    if (!('caches' in window) || !fullUrl) return;
    try {
      const cache = await caches.open(MEDIA_CACHE);
      const hit = await cache.match(fullUrl);
      if (hit) return;
      const resp = await fetch(fullUrl, { mode: 'cors' });
      if (resp.ok) await cache.put(fullUrl, resp.clone());
    } catch (_) {}
  }

  async function resolveCachedImageSrc(url) {
    if (!url) return 'assets/images/avatars/default.png';
    const baseUrl = normalizeBaseUrl(await prefGet('server_url', ''));
    const fullUrl = url.startsWith('http') ? url : (baseUrl ? `${baseUrl}${url}` : url);
    if ('caches' in window) {
      try {
        const cache = await caches.open(MEDIA_CACHE);
        const hit = await cache.match(fullUrl);
        if (hit) {
          const blob = await hit.blob();
          return URL.createObjectURL(blob);
        }
      } catch (_) {}
    }
    return fullUrl;
  }

  async function refreshBranding() {
    const baseUrl = normalizeBaseUrl(await prefGet('server_url', ''));
    if (!baseUrl) return null;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      const r = await fetch(`${baseUrl}/api/system/branding`, { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (!r.ok) return null;
      const b = await r.json();
      if (b.serverName) await prefSet('cached_server_name', b.serverName);
      if (b.serverTagline) await prefSet('cached_tagline', b.serverTagline);
      if (b.primaryColor) await prefSet('cached_primary_color', b.primaryColor);
      if (b.githubOwner) await prefSet('github_owner', b.githubOwner);
      if (b.githubRepo) await prefSet('github_repo', b.githubRepo);
      await prefSet('last_branding_check', new Date().toISOString());
      window.dispatchEvent(new CustomEvent('ch:branding-updated', { detail: b }));
      return b;
    } catch (_) {
      return null;
    }
  }

  async function upsertTablePayload(table, payload, mode) {
    const db = window.CastleDB.db;
    const baseUrl = normalizeBaseUrl(await prefGet('server_url', ''));

    if (table === 'warboard' && payload.data) {
      await db.warboard.put({ key: 'snapshot', ...payload.data, updatedAt: payload.serverTime });
      return;
    }
    if (table === 'flag_calls' && payload.data) {
      await db.flag_calls.put({ key: 'snapshot', ...payload.data, updatedAt: payload.serverTime });
      return;
    }
    if (table === 'attack_plans' && payload.data) {
      await db.attack_plans.put({ key: 'snapshot', ...payload.data, updatedAt: payload.serverTime });
      return;
    }
    if (table === 'settings' && payload.data) {
      await db.settings.put({ key: 'snapshot', ...payload.data, updatedAt: payload.serverTime });
      return;
    }
    if (table === 'heroes' && Array.isArray(payload.rows)) {
      if (mode === 'full') await db.heroes.clear();
      if (payload.rows.length) {
        await db.heroes.bulkPut(payload.rows);
        // Pre-cache up to 24 hero images in background
        payload.rows.slice(0, 24).forEach((h) => {
          if (h.image_path && baseUrl) cacheMediaUrl(`${baseUrl}${h.image_path}`);
        });
      }
      return;
    }
    if (table === 'members' && Array.isArray(payload.rows)) {
      if (mode === 'full') await db.members.clear();
      if (payload.rows.length) await db.members.bulkPut(payload.rows);
      return;
    }
    if (table === 'notifications' && Array.isArray(payload.rows)) {
      if (mode === 'full') await db.notifications.clear();
      if (payload.rows.length) await db.notifications.bulkPut(payload.rows);
    }
  }

  let _syncRunning = false;

  async function syncNow({ forceFull = false } = {}) {
    if (_syncRunning) return { ok: false, skipped: true };
    _syncRunning = true;
    window.dispatchEvent(new CustomEvent('ch:sync-state', { detail: { syncing: true } }));

    try {
      const baseUrl = normalizeBaseUrl(await prefGet('server_url', ''));
      if (!baseUrl) return { ok: false, reason: 'no_server' };

      await refreshBranding();

      const manifestRes = await apiFetch('/api/system/sync-manifest', { cache: 'no-store' });
      if (manifestRes.status === 401) {
        window.dispatchEvent(new CustomEvent('ch:auth-required'));
        return { ok: false, reason: 'unauthorized' };
      }
      if (!manifestRes.ok) {
        throw new Error(`Manifest HTTP ${manifestRes.status}`);
      }

      const manifest = await manifestRes.json();
      const serverTables = manifest.tables || {};
      const localMeta = forceFull ? {} : await window.CastleDB.getSyncMetaMap();
      const changedTables = [];

      for (const table of window.CastleDB.SYNC_TABLES) {
        const remote = serverTables[table];
        if (!remote) continue;
        const local = localMeta[table];

        const unchanged = local && local.hash === remote.hash && !forceFull;
        if (unchanged) continue;

        const sinceParam = !forceFull && local && local.lastUpdated ? `&since=${encodeURIComponent(local.lastUpdated)}` : '';
        const deltaRes = await apiFetch(`/api/sync/delta?table=${encodeURIComponent(table)}${sinceParam}`, { cache: 'no-store' });
        if (!deltaRes.ok) continue;

        const payload = await deltaRes.json();
        await upsertTablePayload(table, payload, forceFull ? 'full' : payload.mode);
        await window.CastleDB.setTableMeta(table, remote);
        changedTables.push(table);
      }

      await prefSet('last_sync_at', new Date().toISOString());
      window.dispatchEvent(new CustomEvent('ch:data-updated', { detail: { changedTables, serverTime: manifest.serverTime } }));
      return { ok: true, changedTables };
    } catch (err) {
      return { ok: false, reason: err.message };
    } finally {
      _syncRunning = false;
      window.dispatchEvent(new CustomEvent('ch:sync-state', { detail: { syncing: false } }));
    }
  }

  async function forceFullRebuild() {
    await window.CastleDB.clearAllData();
    return syncNow({ forceFull: true });
  }

  window.CastleSync = {
    prefGet,
    prefSet,
    prefRemove,
    normalizeBaseUrl,
    apiFetch,
    refreshBranding,
    syncNow,
    forceFullRebuild,
    resolveCachedImageSrc,
  };
})(window);
