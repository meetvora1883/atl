// android-app/www/js/db-client.js
// IndexedDB (Dexie.js) local database for offline-first <100ms rendering
(function (window) {
  'use strict';

  const db = new Dexie('CastleHuntClientDB');
  db.version(1).stores({
    warboard: 'key',
    heroes: 'id, player_type, user_id, external_player_id, updated_at',
    flag_calls: 'key',
    attack_plans: 'key',
    members: 'id, discord_id, username, updated_at',
    notifications: 'id, read, created_at',
    settings: 'key',
    sync_meta: 'table',
    kv: 'key',
  });

  const SYNC_TABLES = [
    'warboard',
    'heroes',
    'flag_calls',
    'attack_plans',
    'members',
    'notifications',
    'settings',
  ];

  async function getKV(key, fallback = null) {
    const row = await db.kv.get(key);
    return row ? row.value : fallback;
  }

  async function setKV(key, value) {
    await db.kv.put({ key, value, updatedAt: new Date().toISOString() });
  }

  async function getSyncMetaMap() {
    const rows = await db.sync_meta.toArray();
    const map = {};
    for (const r of rows) map[r.table] = r;
    return map;
  }

  async function setTableMeta(table, meta) {
    await db.sync_meta.put({
      table,
      hash: meta.hash || '',
      lastUpdated: meta.lastUpdated || null,
      count: Number(meta.count || 0),
      syncedAt: new Date().toISOString(),
    });
  }

  async function getTableRowsCount() {
    const counts = {};
    for (const t of SYNC_TABLES) {
      counts[t] = await db[t].count();
    }
    return counts;
  }

  async function getStorageUsage() {
    let usageBytes = 0;
    let quotaBytes = 0;
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      try {
        const est = await navigator.storage.estimate();
        usageBytes = est.usage || 0;
        quotaBytes = est.quota || 0;
      } catch (_) {}
    }
    return {
      usageBytes,
      quotaBytes,
      usageMB: (usageBytes / (1024 * 1024)).toFixed(2),
      counts: await getTableRowsCount(),
    };
  }

  async function clearAllData() {
    await db.transaction('rw', db.tables, async () => {
      for (const tbl of SYNC_TABLES) {
        await db[tbl].clear();
      }
      await db.sync_meta.clear();
    });
  }

  window.CastleDB = {
    db,
    SYNC_TABLES,
    getKV,
    setKV,
    getSyncMetaMap,
    setTableMeta,
    getStorageUsage,
    clearAllData,
  };
})(window);
