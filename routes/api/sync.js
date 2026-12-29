// routes/api/sync.js
// Lightweight sync manifest & delta endpoints for the offline-first APK Client DB
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { db, getGlobalSettings, getServerSettings } = require('../../db');

function sha256(data) {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16);
}

function getLatestTs(candidates) {
  const valid = candidates.filter(Boolean).map(String).sort();
  return valid.length ? valid[valid.length - 1] : null;
}

function buildWarboardSnapshot() {
  const buildings = db.prepare('SELECT id, name, capacity, max_shields, created_at FROM warboard_buildings ORDER BY name').all();
  const garrison = db.prepare(`
    SELECT g.id, g.building_id, g.position, g.user_id, g.external_player_id, g.created_at,
           u.discord_id, u.username AS user_username, u.avatar AS user_avatar,
           e.player_name AS ext_name, e.discord_id AS ext_discord_id, e.might AS ext_might,
           ps.might AS user_might
    FROM warboard_garrison g
    LEFT JOIN users u ON u.id = g.user_id
    LEFT JOIN warboard_external_players e ON e.id = g.external_player_id
    LEFT JOIN player_stats ps ON ps.user_id = g.user_id
    ORDER BY g.building_id, g.position
  `).all();
  const ungarrisoned = db.prepare(`
    SELECT ug.id, ug.player_type, ug.user_id, ug.external_player_id, ug.added_at, ug.updated_at,
           u.discord_id, u.username AS user_username, u.avatar AS user_avatar,
           e.player_name AS ext_name, e.discord_id AS ext_discord_id, e.might AS ext_might,
           ps.might AS user_might
    FROM warboard_ungarrisoned ug
    LEFT JOIN users u ON u.id = ug.user_id
    LEFT JOIN warboard_external_players e ON e.id = ug.external_player_id
    LEFT JOIN player_stats ps ON ps.user_id = ug.user_id
    ORDER BY ug.added_at DESC
  `).all();
  const externalPlayers = db.prepare('SELECT id, player_name, discord_id, might, created_at FROM warboard_external_players ORDER BY player_name').all();
  return { buildings, garrison, ungarrisoned, externalPlayers };
}

function buildHeroesSnapshot(since = null) {
  const where = since ? 'WHERE COALESCE(phi.updated_at, phi.created_at) > ?' : '';
  const params = since ? [since] : [];
  return db.prepare(`
    SELECT phi.id, phi.player_type, phi.user_id, phi.external_player_id,
           phi.image_path, phi.display_order, phi.created_at, phi.updated_at,
           u.username AS user_username, u.discord_id AS user_discord_id,
           e.player_name AS ext_name
    FROM player_hero_images phi
    LEFT JOIN users u ON u.id = phi.user_id
    LEFT JOIN warboard_external_players e ON e.id = phi.external_player_id
    ${where}
    ORDER BY phi.display_order ASC, phi.id DESC
  `).all(...params);
}

function buildFlagCallsSnapshot(since = null) {
  const whereMsg = since ? 'WHERE deleted = 0 AND updated_at > ?' : 'WHERE deleted = 0';
  const messages = db.prepare(`
    SELECT * FROM warboard_flag_messages
    ${whereMsg}
    ORDER BY display_order ASC
  `).all(...(since ? [since] : []));

  const buttons = db.prepare('SELECT * FROM warboard_flag_buttons WHERE deleted = 0 ORDER BY display_order ASC').all();
  const votes = db.prepare('SELECT message_id, button_id, COUNT(*) AS count FROM warboard_flag_votes WHERE deleted = 0 GROUP BY message_id, button_id').all();
  return { messages, buttons, votes };
}

function buildAttackPlansSnapshot() {
  const plans = db.prepare(`
    SELECT ap.*, wb.name AS building_name, u.username, u.discord_id, u.avatar, ps.might AS stored_might
    FROM attack_plans ap
    JOIN warboard_buildings wb ON wb.id = ap.building_id
    JOIN users u ON u.id = ap.user_id
    LEFT JOIN player_stats ps ON ps.user_id = u.id
    ORDER BY ap.building_id, ap.position ASC
  `).all();
  const backups = db.prepare(`
    SELECT apb.*, wb.name AS building_name, u.username, u.discord_id, u.avatar, ps.might AS stored_might
    FROM attack_plan_backups apb
    JOIN warboard_buildings wb ON wb.id = apb.building_id
    JOIN users u ON u.id = apb.user_id
    LEFT JOIN player_stats ps ON ps.user_id = u.id
    ORDER BY apb.building_id, apb.display_order ASC
  `).all();
  return { plans, backups };
}

function buildMembersSnapshot(since = null) {
  if (since) {
    return db.prepare(`
      SELECT u.id, u.discord_id, u.username, u.avatar, u.last_login_at, u.created_at, u.updated_at,
             ps.might
      FROM users u
      LEFT JOIN player_stats ps ON ps.user_id = u.id
      WHERE COALESCE(u.updated_at, u.created_at) > ?
      ORDER BY u.username ASC
    `).all(since);
  }
  return db.prepare(`
    SELECT u.id, u.discord_id, u.username, u.avatar, u.last_login_at, u.created_at, u.updated_at,
           ps.might
    FROM users u
    LEFT JOIN player_stats ps ON ps.user_id = u.id
    ORDER BY u.username ASC
  `).all();
}

function buildNotificationsSnapshot(userId, since = null) {
  if (since) {
    return db.prepare('SELECT * FROM notifications WHERE user_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT 50').all(userId, since);
  }
  return db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(userId);
}

function buildSettingsSnapshot(userId) {
  const userSettings = db.prepare('SELECT * FROM settings WHERE user_id = ?').get(userId) || {};
  const server = getServerSettings() || {};
  const global = getGlobalSettings() || {};
  return {
    userSettings,
    server: {
      maintenance_mode: !!server.maintenance_mode,
      maintenance_message: server.maintenance_message || '',
      updated_at: server.updated_at || null,
    },
    global,
    branding: {
      serverName: process.env.SERVER_NAME || 'Castle Hunt',
      serverTagline: process.env.SERVER_TAGLINE || 'Tactical Command Center',
      primaryColor: process.env.APP_PRIMARY_COLOR || '#6366f1',
    },
  };
}

function getSyncManifest(userId) {
  const warboard = buildWarboardSnapshot();
  const heroes = buildHeroesSnapshot();
  const flagCalls = buildFlagCallsSnapshot();
  const attackPlans = buildAttackPlansSnapshot();
  const members = buildMembersSnapshot();
  const notifications = buildNotificationsSnapshot(userId);
  const settings = buildSettingsSnapshot(userId);

  const warboardRows = [
    ...warboard.buildings.map((r) => r.created_at),
    ...warboard.garrison.map((r) => r.created_at),
    ...warboard.ungarrisoned.map((r) => r.updated_at || r.added_at),
    ...warboard.externalPlayers.map((r) => r.created_at),
  ];

  return {
    serverTime: new Date().toISOString(),
    tables: {
      warboard: {
        hash: sha256(warboard),
        lastUpdated: getLatestTs(warboardRows),
        count: warboard.buildings.length + warboard.garrison.length + warboard.ungarrisoned.length,
      },
      heroes: {
        hash: sha256(heroes),
        lastUpdated: getLatestTs(heroes.map((h) => h.updated_at || h.created_at)),
        count: heroes.length,
      },
      flag_calls: {
        hash: sha256(flagCalls),
        lastUpdated: getLatestTs(flagCalls.messages.map((m) => m.updated_at || m.created_at)),
        count: flagCalls.messages.length,
      },
      attack_plans: {
        hash: sha256(attackPlans),
        lastUpdated: getLatestTs([
          ...attackPlans.plans.map((p) => p.updated_at),
          ...attackPlans.backups.map((b) => b.updated_at),
        ]),
        count: attackPlans.plans.length + attackPlans.backups.length,
      },
      members: {
        hash: sha256(members),
        lastUpdated: getLatestTs(members.map((m) => m.updated_at || m.created_at)),
        count: members.length,
      },
      notifications: {
        hash: sha256(notifications),
        lastUpdated: getLatestTs(notifications.map((n) => n.created_at)),
        count: notifications.length,
      },
      settings: {
        hash: sha256(settings),
        lastUpdated: getLatestTs([settings.userSettings?.updated_at, settings.server?.updated_at]),
        count: 1,
      },
    },
  };
}

// GET /api/sync/delta?table=X&since=TIMESTAMP
router.get('/delta', (req, res) => {
  try {
    const table = String(req.query.table || '').trim();
    const since = req.query.since ? String(req.query.since).trim() : null;
    const userId = req.user.id;
    const serverTime = new Date().toISOString();

    switch (table) {
      case 'warboard': {
        const snap = buildWarboardSnapshot();
        return res.json({ table, serverTime, mode: 'full', data: snap });
      }
      case 'heroes': {
        const rows = buildHeroesSnapshot(since);
        return res.json({ table, serverTime, mode: since ? 'delta' : 'full', rows });
      }
      case 'flag_calls': {
        // Return full active flag calls snapshot so deleted/vote counts stay exact
        const snap = buildFlagCallsSnapshot(null);
        return res.json({ table, serverTime, mode: 'full', data: snap });
      }
      case 'attack_plans': {
        const snap = buildAttackPlansSnapshot();
        return res.json({ table, serverTime, mode: 'full', data: snap });
      }
      case 'members': {
        const rows = buildMembersSnapshot(since);
        return res.json({ table, serverTime, mode: since ? 'delta' : 'full', rows });
      }
      case 'notifications': {
        const rows = buildNotificationsSnapshot(userId, since);
        return res.json({ table, serverTime, mode: since ? 'delta' : 'full', rows });
      }
      case 'settings': {
        const data = buildSettingsSnapshot(userId);
        return res.json({ table, serverTime, mode: 'full', data });
      }
      default:
        return res.status(400).json({ error: `Unsupported sync table: ${table}` });
    }
  } catch (err) {
    console.error('[Sync] Delta error:', err);
    return res.status(500).json({ error: 'Failed to compute delta sync' });
  }
});

module.exports = router;
module.exports.getSyncManifest = getSyncManifest;
