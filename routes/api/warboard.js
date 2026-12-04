// warboard.js – Complete routes with Ungarrisoned system (using Discord cache for display name and avatar)
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { parse } = require('csv-parse/sync'); // npm install csv-parse
const { db } = require('../../db');
const { requirePermission } = require('../../middleware/roles');

// ===== LOG: Database file location =====
console.log('[DB FILE]', db.prepare('PRAGMA database_list').all());

// ============================================================
// MULTER SETUP – Hero images (disk storage)
// ============================================================
const heroUploadDir = path.join(__dirname, '..', '..', 'public', 'uploads', 'warboard', 'heroes');
const thumbUploadDir = path.join(heroUploadDir, 'thumbs');
fs.mkdirSync(heroUploadDir, { recursive: true });
fs.mkdirSync(thumbUploadDir, { recursive: true });

const heroStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, heroUploadDir),
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const random = Math.round(Math.random() * 1E9).toString(36);
    const ext = path.extname(file.originalname);
    const cleanName = `hero_${timestamp}_${random}${ext}`;
    cb(null, cleanName);
  }
});
const heroUpload = multer({ storage: heroStorage, limits: { fileSize: 10 * 1024 * 1024 } });

// ============================================================
// MULTER SETUP – CSV import (memory storage)
// ============================================================
const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }
});

// ============================================================
// GUILD MEMBERS CACHE
// ============================================================
let guildMembersCache = null;
let cacheTime = 0;
const CACHE_TTL = 5 * 60 * 1000;

async function fetchGuildMembers() {
  const guildId = process.env.DISCORD_GUILD_ID;
  const botToken = process.env.DISCORD_BOT_TOKEN;
  if (!guildId || !botToken) {
    console.warn('[Warboard] Guild ID or Bot Token missing.');
    return null;
  }
  try {
    const url = `https://discord.com/api/v10/guilds/${guildId}/members?limit=1000`;
    const res = await fetch(url, { headers: { 'Authorization': `Bot ${botToken}` } });
    if (!res.ok) {
      console.error(`[Warboard] Discord API error: ${res.status} ${res.statusText}`);
      return null;
    }
    const members = await res.json();
    return members.map(m => {
      const user = m.user;
      const displayName = m.nick || user.global_name || user.username;
      let avatar;
      if (user.avatar) {
        avatar = `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.webp?size=128`;
      } else {
        const discrim = parseInt(user.discriminator || '0');
        let index;
        if (discrim === 0) {
          index = parseInt(user.id) % 6;
        } else {
          index = discrim % 5;
        }
        avatar = `https://cdn.discordapp.com/embed/avatars/${index}.png`;
      }
      return {
        discordId: user.id,
        displayName: displayName,
        username: user.username,
        avatar: avatar,
        inGuild: true
      };
    });
  } catch (err) {
    console.error('[Warboard] Failed to fetch guild members:', err.message);
    return null;
  }
}

async function getPlayers() {
  const now = Date.now();
  if (guildMembersCache && guildMembersCache.length > 0 && (now - cacheTime) < CACHE_TTL) {
    return guildMembersCache;
  }
  const members = await fetchGuildMembers();
  if (Array.isArray(members) && members.length > 0) {
    guildMembersCache = members;
    cacheTime = now;
    console.log(`[Warboard] Guild cache updated: ${members.length} members`);
    return members;
  }
  console.warn('[Warboard] Discord unavailable. Using cached/database users.');
  if (guildMembersCache && guildMembersCache.length > 0) {
    return guildMembersCache;
  }
  const dbUsers = db.prepare('SELECT discord_id, username, avatar FROM users ORDER BY username').all();
  return dbUsers.map(u => ({
    discordId: u.discord_id,
    displayName: u.username,
    username: u.username,
    avatar: u.avatar || `https://cdn.discordapp.com/embed/avatars/${Math.floor(Math.random() * 6)}.png`,
    inGuild: true
  }));
}

// ===== AVATAR HELPER: Always use cache, ignore database avatar =====
function getDiscordAvatar(discordId) {
  if (!guildMembersCache) {
    // Fallback: default avatar
    return 'https://cdn.discordapp.com/embed/avatars/0.png';
  }
  const member = guildMembersCache.find(m => m.discordId === discordId);
  return member ? member.avatar : 'https://cdn.discordapp.com/embed/avatars/0.png';
}

function getDisplayNameFromCache(discordId) {
  if (!guildMembersCache) return null;
  const member = guildMembersCache.find(m => m.discordId === discordId);
  return member ? member.displayName : null;
}

function getAvatarFromCache(discordId) {
  if (!guildMembersCache) return null;
  const member = guildMembersCache.find(m => m.discordId === discordId);
  return member ? member.avatar : null;
}

function upsertUser(discordId, username) {
  const existing = db.prepare('SELECT id FROM users WHERE discord_id = ?').get(discordId);
  // We no longer store avatar in database; we generate from cache.
  // But we keep the column for compatibility.
  const avatar = getAvatarFromCache(discordId); // might be null

  if (existing) {
    if (username) {
      db.prepare(`
        UPDATE users
        SET username = ?,
            avatar = COALESCE(?, avatar),
            updated_at = datetime('now')
        WHERE discord_id = ?
      `).run(username, avatar, discordId);
    }
    return existing.id;
  } else {
    const info = db.prepare(`
      INSERT INTO users (discord_id, username, avatar, created_at)
      VALUES (?, ?, ?, datetime('now'))
    `).run(discordId, username || 'Unknown', avatar);
    return info.lastInsertRowid;
  }
}

function getUserIdByDiscordId(discordId) {
  const row = db.prepare('SELECT id FROM users WHERE discord_id = ?').get(discordId);
  return row ? row.id : null;
}

async function syncGuildMembers() {
  await getPlayers();
  if (!guildMembersCache || guildMembersCache.length === 0) {
    console.log('[Warboard] Guild cache still empty after sync attempt. Skipping cleanup.');
    return 0;
  }
  const members = guildMembersCache;
  const discordIdsInGuild = new Set(members.map(m => m.discordId));
  const garrisoned = db.prepare(`
    SELECT g.id, g.building_id, g.position, u.discord_id, u.username
    FROM warboard_garrison g
    LEFT JOIN users u ON u.id = g.user_id
    WHERE g.user_id IS NOT NULL
  `).all();
  let removed = 0;
  for (const entry of garrisoned) {
    if (!discordIdsInGuild.has(entry.discord_id)) {
      const verify = members.find(m => m.discordId === entry.discord_id);
      if (!verify) {
        db.prepare('DELETE FROM warboard_garrison WHERE id = ?').run(entry.id);
        const details = `Player "${entry.username}" left the guild and was removed from building ${entry.building_id}`;
        db.prepare(`
          INSERT INTO warboard_audit (building_id, action, target_id, details, created_at)
          VALUES (?, ?, ?, ?, datetime('now'))
        `).run(entry.building_id, 'auto_removed', entry.discord_id, details);
        removed++;
        console.log(`[Warboard] Auto-removed ${entry.username} (${entry.discord_id}) from ${entry.building_id}`);
      }
    }
  }

  // ===== UPDATE USERS TABLE WITH LATEST NAMES AND AVATARS =====
  const updateUser = db.prepare(`
    UPDATE users
    SET username = ?,
        avatar = ?,
        updated_at = datetime('now')
    WHERE discord_id = ?
  `);
  for (const member of members) {
    updateUser.run(member.displayName, member.avatar, member.discordId);
  }
  console.log(`[Warboard] Synced ${members.length} users in database.`);

  return removed;
}

// ============================================================
// CREATE TABLES (if not exist)
// ============================================================
db.prepare(`
  CREATE TABLE IF NOT EXISTS warboard_ungarrisoned (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_type TEXT NOT NULL CHECK (player_type IN ('discord', 'external')),
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    external_player_id INTEGER REFERENCES warboard_external_players(id) ON DELETE CASCADE,
    added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    added_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    CHECK (
      (player_type = 'discord' AND user_id IS NOT NULL AND external_player_id IS NULL) OR
      (player_type = 'external' AND external_player_id IS NOT NULL AND user_id IS NULL)
    )
  )
`).run();
db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_ungarrisoned_user ON warboard_ungarrisoned(user_id) WHERE user_id IS NOT NULL`).run();
db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_ungarrisoned_external ON warboard_ungarrisoned(external_player_id) WHERE external_player_id IS NOT NULL`).run();

db.prepare(`
  CREATE TABLE IF NOT EXISTS warboard_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    building_id TEXT,
    action TEXT NOT NULL,
    actor_id TEXT,
    actor_name TEXT,
    actor_avatar TEXT,
    target_id TEXT,
    target_name TEXT,
    details TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    is_undo INTEGER DEFAULT 0,
    undoable INTEGER DEFAULT 1,
    undo_parent_id INTEGER,
    extra_data TEXT
  )
`).run();

db.prepare(`
  CREATE TABLE IF NOT EXISTS warboard_log_undo (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    log_id INTEGER NOT NULL,
    undo_log_id INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )
`).run();

db.prepare(`
  CREATE TABLE IF NOT EXISTS warboard_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    building_id TEXT,
    action TEXT,
    target_id TEXT,
    details TEXT,
    created_at TEXT
  )
`).run();

// ============================================================
// HELPER FUNCTIONS
// ============================================================

function getActorInfo(req) {
  if (!req.user) {
    return {
      id: null,
      name: 'System',
      avatar: null
    };
  }

  const user = db.prepare(`
    SELECT discord_id, username
    FROM users
    WHERE id = ?
  `).get(req.user.id);

  return {
    id: req.user.id,
    name: getDisplayNameFromCache(user?.discord_id) || user?.username || req.user.username || 'Unknown',
    avatar: user?.discord_id ? getDiscordAvatar(user.discord_id) : null
  };
}

function getBuildingName(buildingId) {
  const row = db.prepare('SELECT name FROM warboard_buildings WHERE id = ?').get(buildingId);
  return row ? row.name : buildingId;
}

function insertLog({ buildingId, action, actorId, actorName, actorAvatar, targetId, targetName, details, isUndo = 0, undoable = 1, undoParentId = null, extraData = null }) {
  const stmt = db.prepare(`
    INSERT INTO warboard_logs
      (building_id, action, actor_id, actor_name, actor_avatar, target_id, target_name, details, is_undo, undoable, undo_parent_id, extra_data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    buildingId || null,
    action,
    actorId || null,
    actorName || null,
    actorAvatar || null,
    targetId || null,
    targetName || null,
    details || null,
    isUndo ? 1 : 0,
    undoable ? 1 : 0,
    undoParentId || null,
    extraData ? JSON.stringify(extraData) : null
  );
  return { id: info.lastInsertRowid };
}

function emitLog(logEntry) {
  try {
    const io = require('../../server').io;
    if (io) {
      io.emit('warboard:log_new', { log: logEntry });
    }
  } catch (e) { /* ignore */ }
}

function emitBuildingUpdate(buildingId) {
  try {
    const io = require('../../server').io;
    if (io) {
      io.emit('warboard:building_updated', { buildingId });
    }
  } catch (e) { /* ignore */ }
}

function emitUngarrisonedUpdate() {
  try {
    const io = require('../../server').io;
    if (io) {
      io.emit('warboard:ungarrisonedUpdated', {});
    }
  } catch (e) { /* ignore */ }
}

function formatMight(value) {
  if (!value) return '';
  const num = parseFloat(value.replace(/,/g, ''));
  if (isNaN(num)) return value;
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
  if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
  return num.toString();
}

// ============================================================
// WARBOARD SERVICE
// ============================================================
class WarboardService {
  getUngarrisoned({ search, sort, order, limit, offset, type, countOnly = false }) {
    let params = [];
    let where = [];

    if (search) {
      where.push(`(du.username LIKE ? OR ep.player_name LIKE ?)`);
      params.push(`%${search}%`, `%${search}%`);
    }
    if (type) {
      where.push(`u.player_type = ?`);
      params.push(type);
    }

    const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';

    const countSql = `
      SELECT COUNT(*) as total
      FROM warboard_ungarrisoned u
      LEFT JOIN users du ON u.player_type = 'discord' AND u.user_id = du.id
      LEFT JOIN warboard_external_players ep ON u.player_type = 'external' AND u.external_player_id = ep.id
      LEFT JOIN player_stats ps ON ps.user_id = du.id
      ${whereClause}
    `;

    if (countOnly) {
      const stmt = db.prepare(countSql);
      const result = stmt.get(...params);
      return { total: result ? result.total : 0 };
    }

    let selectSql = `
      SELECT 
        u.id as ungarrisoned_id,
        u.player_type,
        u.user_id,
        u.external_player_id,
        u.added_at,
        u.updated_at,
        u.added_by,
        du.discord_id,
        du.username,
        du.avatar,
        ps.might as might,
        ep.player_name as ext_name,
        ep.discord_id as ext_discord_id,
        ep.might as ext_might,
        (SELECT COUNT(*) FROM player_hero_images WHERE 
          (player_type = 'discord' AND user_id = du.id) OR 
          (player_type = 'external' AND external_player_id = ep.id)
        ) as hero_count
      FROM warboard_ungarrisoned u
      LEFT JOIN users du ON u.player_type = 'discord' AND u.user_id = du.id
      LEFT JOIN warboard_external_players ep ON u.player_type = 'external' AND u.external_player_id = ep.id
      LEFT JOIN player_stats ps ON ps.user_id = du.id
      ${whereClause}
    `;

    let sortField = 'u.added_at';
    let sortOrder = 'DESC';
    switch (sort) {
      case 'added_at_desc': sortField = 'u.added_at'; sortOrder = 'DESC'; break;
      case 'added_at_asc': sortField = 'u.added_at'; sortOrder = 'ASC'; break;
      case 'might_desc': sortField = 'COALESCE(ps.might, ep.might)'; sortOrder = 'DESC'; break;
      case 'might_asc': sortField = 'COALESCE(ps.might, ep.might)'; sortOrder = 'ASC'; break;
      case 'name_asc': sortField = 'COALESCE(du.username, ep.player_name)'; sortOrder = 'ASC'; break;
      case 'name_desc': sortField = 'COALESCE(du.username, ep.player_name)'; sortOrder = 'DESC'; break;
      case 'type_discord': sortField = 'u.player_type'; sortOrder = 'ASC'; break;
      case 'type_external': sortField = 'u.player_type'; sortOrder = 'DESC'; break;
      default: sortField = 'u.added_at'; sortOrder = 'DESC';
    }
    selectSql += ` ORDER BY ${sortField} ${sortOrder}`;
    selectSql += ` LIMIT ? OFFSET ?`;
    const paginationParams = [...params, limit, offset];

    const countStmt = db.prepare(countSql);
    const totalResult = countStmt.get(...params);
    const total = totalResult ? totalResult.total : 0;

    const stmt = db.prepare(selectSql);
    const players = stmt.all(...paginationParams);
    const hasMore = offset + limit < total;

    // Enrich with display name and avatar from cache
    const enriched = players.map(p => {
      let displayName = p.username;
      let avatar = p.avatar;
      if (p.player_type === 'discord' && p.discord_id) {
        const fromCache = getDisplayNameFromCache(p.discord_id);
        if (fromCache) displayName = fromCache;
        // Always use cache for avatar, ignore DB
        avatar = getDiscordAvatar(p.discord_id);
      }
      return {
        ...p,
        display_name: displayName,
        username: displayName,
        avatar: avatar
      };
    });

    return { players: enriched, total, hasMore };
  }

  addToUngarrisoned(playerType, playerId, actorId) {
    const transaction = db.transaction(() => {
      const existing = db.prepare(`
        SELECT id FROM warboard_ungarrisoned
        WHERE (player_type = ? AND user_id = ?) OR (player_type = ? AND external_player_id = ?)
      `).get(playerType, playerId, playerType, playerId);
      if (existing) throw new Error('Player already in ungarrisoned');

      const garrison = db.prepare(`
        SELECT id FROM warboard_garrison
        WHERE (user_id = ? AND ? = 'discord') OR (external_player_id = ? AND ? = 'external')
      `).get(playerId, playerType, playerId, playerType);
      if (garrison) throw new Error('Player is currently assigned to a building');

      const stmt = db.prepare(`
        INSERT INTO warboard_ungarrisoned (player_type, user_id, external_player_id, added_by)
        VALUES (?, ?, ?, ?)
      `);
      let userId = null, extId = null;
      if (playerType === 'discord') userId = playerId;
      else extId = playerId;
      const info = stmt.run(playerType, userId, extId, actorId);
      return info.lastInsertRowid;
    });
    return transaction();
  }

  removeFromUngarrisoned(playerType, playerId) {
    const stmt = db.prepare(`
      DELETE FROM warboard_ungarrisoned
      WHERE player_type = ? AND 
      (user_id = ? OR external_player_id = ?)
    `);
    const result = stmt.run(playerType, playerId, playerId);
    return result.changes > 0;
  }

  assignToGarrison({ buildingId, slot, playerType, playerId, might, actorId }) {
    const transaction = db.transaction(() => {
      const existing = db.prepare('SELECT id FROM warboard_garrison WHERE building_id = ? AND position = ?')
        .get(buildingId, slot);
      if (existing) throw new Error('Slot already occupied');

      let internalUserId = null, externalId = null;
      if (playerType === 'discord') {
        internalUserId = playerId;
        if (might) {
          db.prepare(`
            INSERT INTO player_stats (user_id, might) VALUES (?, ?)
            ON CONFLICT(user_id) DO UPDATE SET might = excluded.might, updated_at = datetime('now')
          `).run(internalUserId, might);
        }
      } else {
        externalId = playerId;
        if (might) {
          db.prepare('UPDATE warboard_external_players SET might = ? WHERE id = ?').run(might, externalId);
        }
      }

      this.removeFromUngarrisoned(playerType, playerId);

      const insert = db.prepare('INSERT INTO warboard_garrison (building_id, user_id, external_player_id, position) VALUES (?, ?, ?, ?)');
      insert.run(buildingId, internalUserId, externalId, slot);

      return { success: true };
    });
    return transaction();
  }

  removeFromGarrison(buildingId, slot, actorId) {
    const transaction = db.transaction(() => {
      const garrison = db.prepare(`
        SELECT g.id, g.user_id, g.external_player_id,
               u.discord_id, u.username, e.player_name AS ext_name,
               e.id as ext_id
        FROM warboard_garrison g
        LEFT JOIN users u ON u.id = g.user_id
        LEFT JOIN warboard_external_players e ON e.id = g.external_player_id
        WHERE g.building_id = ? AND g.position = ?
      `).get(buildingId, slot);
      if (!garrison) throw new Error('No player at that slot');

      const playerType = garrison.user_id ? 'discord' : 'external';
      const playerId = garrison.user_id || garrison.ext_id;
      let playerName = garrison.username || garrison.ext_name || 'Unknown';
      if (playerType === 'discord' && garrison.discord_id) {
        const fromCache = getDisplayNameFromCache(garrison.discord_id);
        if (fromCache) playerName = fromCache;
      }

      db.prepare('DELETE FROM warboard_garrison WHERE id = ?').run(garrison.id);

      this.addToUngarrisoned(playerType, playerId, actorId);

      return { playerType, playerId, playerName };
    });
    return transaction();
  }

  updateMight(playerType, playerId, might) {
    if (playerType === 'discord') {
      const stmt = db.prepare(`
        INSERT INTO player_stats (user_id, might) VALUES (?, ?)
        ON CONFLICT(user_id) DO UPDATE SET might = excluded.might, updated_at = datetime('now')
      `);
      stmt.run(playerId, might);
    } else {
      const stmt = db.prepare('UPDATE warboard_external_players SET might = ? WHERE id = ?');
      stmt.run(might, playerId);
    }
  }

  deleteExternalPlayer(id) {
    const transaction = db.transaction(() => {
      const garrison = db.prepare('SELECT id FROM warboard_garrison WHERE external_player_id = ?').get(id);
      if (garrison) throw new Error('Player is currently assigned to a building');

      const ungarrisoned = db.prepare('SELECT id FROM warboard_ungarrisoned WHERE external_player_id = ?').get(id);
      if (ungarrisoned) throw new Error('Player is currently in ungarrisoned');

      const stmt = db.prepare('DELETE FROM warboard_external_players WHERE id = ?');
      const result = stmt.run(id);
      return result.changes > 0;
    });
    return transaction();
  }
}

// ============================================================
// MAIN WARBOARD ENDPOINT
// ============================================================
router.get('/', requirePermission('view_warboard'), async (req, res) => {
  try {
    const players = await getPlayers();
    await syncGuildMembers();

    const statsMap = {};
    const statsRows = db.prepare('SELECT user_id, might FROM player_stats').all();
    statsRows.forEach(row => {
      statsMap[row.user_id] = row.might;
    });

    const userMap = {};
    const users = db.prepare('SELECT id, discord_id, username FROM users').all();
    users.forEach(u => {
      userMap[u.discord_id] = { id: u.id, username: u.username };
    });

    const enrichedPlayers = players.map(p => {
      const userInfo = userMap[p.discordId];
      const userId = userInfo ? userInfo.id : null;
      const dbUsername = userInfo ? userInfo.username : null;
      const displayName = p.displayName || dbUsername || p.username;
      const might = userId ? (statsMap[userId] || null) : null;
      // Generate avatar from cache
      const avatar = getDiscordAvatar(p.discordId);
      return {
        ...p,
        username: displayName,
        display_name: displayName,
        avatar: avatar,
        might
      };
    });

    const buildings = db.prepare(`SELECT b.id, b.name, b.capacity, b.max_shields FROM warboard_buildings b`).all();

    const allGarrisons = db.prepare(`
      SELECT
        g.building_id,
        g.position,
        g.user_id,
        g.external_player_id,
        u.discord_id,
        u.username AS user_username,
        u.avatar AS user_avatar,
        e.player_name AS ext_name,
        e.discord_id AS ext_discord_id,
        e.might AS ext_might,
        ps.might AS user_might
      FROM warboard_garrison g
      LEFT JOIN users u ON u.id = g.user_id
      LEFT JOIN warboard_external_players e ON e.id = g.external_player_id
      LEFT JOIN player_stats ps ON ps.user_id = g.user_id
      ORDER BY g.building_id, g.position
    `).all();

    const garrisonMap = {};
    allGarrisons.forEach(row => {
      if (!garrisonMap[row.building_id]) garrisonMap[row.building_id] = {};
      const player = {};
      if (row.user_id) {
        player.type = 'discord';
        player.user_id = row.user_id;
        player.discordId = row.discord_id;
        let displayName = row.user_username || 'Unknown';
        if (row.discord_id) {
          const fromCache = getDisplayNameFromCache(row.discord_id);
          if (fromCache) displayName = fromCache;
        }
        player.username = displayName;
        player.display_name = displayName;
        // Avatar from cache
        player.avatar = getDiscordAvatar(row.discord_id);
        player.might = row.user_might || null;
      } else if (row.external_player_id) {
        player.type = 'external';
        player.external_player_id = row.external_player_id;
        player.username = row.ext_name || 'Unknown';
        player.display_name = row.ext_name || 'Unknown';
        player.discordId = row.ext_discord_id || null;
        player.avatar = null; // external players have no avatar
        player.might = row.ext_might || null;
      }
      garrisonMap[row.building_id][row.position] = player;
    });

    const response = {
      buildings: buildings.map(b => {
        const garrisons = garrisonMap[b.id] || {};
        const slots = [];
        for (let i = 0; i < b.capacity; i++) {
          const player = garrisons[i] || null;
          slots.push({
            slot: i,
            occupied: player !== null,
            player: player
          });
        }
        return {
          id: b.id,
          name: b.name,
          capacity: b.capacity,
          maxShields: b.max_shields || b.capacity,
          filledSlots: Object.keys(garrisons).length,
          garrisonSlots: slots
        };
      }),
      players: enrichedPlayers
    };

    res.json(response);
  } catch (err) {
    console.error('[Warboard] GET / error:', err);
    res.status(500).json({ error: 'Failed to fetch warboard data' });
  }
});

// ============================================================
// GARRISON ENDPOINTS
// ============================================================
router.get('/garrison/:buildingId', requirePermission('view_warboard'), (req, res) => {
  try {
    const { buildingId } = req.params;
    const building = db.prepare('SELECT capacity FROM warboard_buildings WHERE id = ?').get(buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found' });

    const rows = db.prepare(`
      SELECT
        g.position,
        g.user_id,
        g.external_player_id,
        u.discord_id,
        u.username AS user_username,
        u.avatar AS user_avatar,
        e.player_name AS ext_name,
        e.discord_id AS ext_discord_id,
        e.might AS ext_might,
        ps.might AS user_might
      FROM warboard_garrison g
      LEFT JOIN users u ON u.id = g.user_id
      LEFT JOIN warboard_external_players e ON e.id = g.external_player_id
      LEFT JOIN player_stats ps ON ps.user_id = g.user_id
      WHERE g.building_id = ?
      ORDER BY g.position ASC
    `).all(buildingId);

    const garrisons = {};
    rows.forEach(r => {
      const player = {};
      if (r.user_id) {
        player.type = 'discord';
        player.user_id = r.user_id;
        player.discordId = r.discord_id;
        let displayName = r.user_username || 'Unknown';
        if (r.discord_id) {
          const fromCache = getDisplayNameFromCache(r.discord_id);
          if (fromCache) displayName = fromCache;
        }
        player.username = displayName;
        player.display_name = displayName;
        // Avatar from cache
        player.avatar = getDiscordAvatar(r.discord_id);
        player.might = r.user_might || null;
      } else if (r.external_player_id) {
        player.type = 'external';
        player.external_player_id = r.external_player_id;
        player.username = r.ext_name || 'Unknown';
        player.display_name = r.ext_name || 'Unknown';
        player.discordId = r.ext_discord_id || null;
        player.avatar = null;
        player.might = r.ext_might || null;
      }
      garrisons[r.position] = player;
    });

    const slots = [];
    for (let i = 0; i < building.capacity; i++) {
      const player = garrisons[i] || null;
      slots.push({
        slot: i,
        occupied: player !== null,
        player: player
      });
    }
    res.json({ buildingId, capacity: building.capacity, garrisonSlots: slots });
  } catch (err) {
    console.error('[Warboard] GET /garrison/:buildingId error:', err);
    res.status(500).json({ error: 'Failed to fetch garrison' });
  }
});

router.post('/garrison', requirePermission('manage_warboard'), (req, res) => {
  console.log('[Warboard] POST /garrison - request body:', req.body);
  try {
    const { buildingId, slot, userId, username, might, playerType, externalPlayerId } = req.body;
    if (!buildingId || slot === undefined) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    let internalUserId = null;
    let externalId = null;

    if (playerType === 'discord' && userId) {
      internalUserId = upsertUser(userId, username || 'Unknown');
      console.log(`[Warboard] Discord user ${userId} (${username}) mapped to internal id ${internalUserId}`);
    } else if (playerType === 'external' && externalPlayerId) {
      externalId = externalPlayerId;
    } else {
      return res.status(400).json({ error: 'Invalid player type or missing ID' });
    }

    const existing = db.prepare('SELECT id FROM warboard_garrison WHERE building_id = ? AND position = ?')
      .get(buildingId, slot);
    if (existing) {
      return res.status(409).json({ error: 'Garrison slot already occupied' });
    }

    const building = db.prepare('SELECT capacity FROM warboard_buildings WHERE id = ?').get(buildingId);
    if (!building) return res.status(404).json({ error: 'Building not found' });
    if (slot >= building.capacity) return res.status(400).json({ error: 'Slot out of range' });

    if (playerType === 'discord' && internalUserId && might !== undefined && might !== null && might !== '') {
      db.prepare(`
        INSERT INTO player_stats (user_id, might)
        VALUES (?, ?)
        ON CONFLICT(user_id)
        DO UPDATE SET might = excluded.might, updated_at = datetime('now')
      `).run(internalUserId, might);
    }

    if (playerType === 'external' && externalId && might !== undefined && might !== null && might !== '') {
      db.prepare('UPDATE warboard_external_players SET might = ? WHERE id = ?').run(might, externalId);
    }

    // Remove from ungarrisoned if present
    const service = new WarboardService();
    if (playerType === 'discord' && internalUserId) {
      service.removeFromUngarrisoned('discord', internalUserId);
    } else if (playerType === 'external' && externalId) {
      service.removeFromUngarrisoned('external', externalId);
    }

    const stmt = db.prepare('INSERT INTO warboard_garrison (building_id, user_id, external_player_id, position) VALUES (?, ?, ?, ?)');
    stmt.run(buildingId, internalUserId, externalId, slot);

    let playerName = 'Unknown';
    if (playerType === 'discord') playerName = username;
    else if (playerType === 'external' && externalPlayerId) {
      const ext = db.prepare('SELECT player_name FROM warboard_external_players WHERE id = ?').get(externalPlayerId);
      if (ext) playerName = ext.player_name;
    }

    const buildingName = getBuildingName(buildingId);
    const actor = getActorInfo(req);
    const details = `Assigned ${playerName} to ${buildingName} slot ${slot+1}`;
    const extraData = { buildingId, slot, playerType, playerId: playerType === 'discord' ? userId : externalId, buildingName };
    const logEntry = insertLog({
      buildingId,
      action: 'assign',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: playerType === 'discord' ? userId : externalId,
      targetName: playerName,
      details,
      undoable: 1,
      extraData
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);
    emitBuildingUpdate(buildingId);
    emitUngarrisonedUpdate();

    db.prepare(`
      INSERT INTO warboard_audit (building_id, action, target_id, details, created_at)
      VALUES (?, ?, ?, ?, datetime('now'))
    `).run(buildingId, 'add', playerType === 'discord' ? userId : externalId, `Added ${playerName} to Garrison slot ${slot+1}`);

    res.json({ ok: true });
  } catch (err) {
    console.error('[Warboard] POST /garrison error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/garrison/:buildingId/:slot', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { buildingId, slot } = req.params;
    const actor = getActorInfo(req);
    const service = new WarboardService();
    const result = service.removeFromGarrison(buildingId, parseInt(slot), actor.id);

    const buildingName = getBuildingName(buildingId);
    const details = `Removed ${result.playerName} from ${buildingName} slot ${parseInt(slot)+1}`;
    const extraData = { buildingId, slot: parseInt(slot), playerType: result.playerType, playerId: result.playerId, buildingName };
    const logEntry = insertLog({
      buildingId,
      action: 'remove',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: result.playerId,
      targetName: result.playerName,
      details,
      undoable: 1,
      extraData
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);
    emitBuildingUpdate(buildingId);
    emitUngarrisonedUpdate();

    db.prepare(`
      INSERT INTO warboard_audit (building_id, action, target_id, details, created_at)
      VALUES (?, ?, ?, ?, datetime('now'))
    `).run(buildingId, 'remove', result.playerName, `Removed ${result.playerName} from Garrison slot ${parseInt(slot)+1}`);

    res.json({ ok: true });
  } catch (err) {
    console.error('[Warboard] DELETE /garrison/:buildingId/:slot error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

router.put('/garrison/swap', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { buildingId, slot1, slot2 } = req.body;
    const getEntry = db.prepare('SELECT user_id, external_player_id FROM warboard_garrison WHERE building_id = ? AND position = ?');
    const entry1 = getEntry.get(buildingId, slot1);
    const entry2 = getEntry.get(buildingId, slot2);
    if (!entry1 || !entry2) return res.status(404).json({ error: 'One of the garrison slots is empty' });

    const getPlayerName = (entry) => {
      if (entry.user_id) {
        const u = db.prepare('SELECT username FROM users WHERE id = ?').get(entry.user_id);
        return u ? u.username : 'Unknown';
      } else if (entry.external_player_id) {
        const e = db.prepare('SELECT player_name FROM warboard_external_players WHERE id = ?').get(entry.external_player_id);
        return e ? e.player_name : 'External';
      }
      return 'Unknown';
    };
    const player1 = getPlayerName(entry1);
    const player2 = getPlayerName(entry2);

    db.prepare('UPDATE warboard_garrison SET user_id = ?, external_player_id = ? WHERE building_id = ? AND position = ?')
      .run(entry2.user_id, entry2.external_player_id, buildingId, slot1);
    db.prepare('UPDATE warboard_garrison SET user_id = ?, external_player_id = ? WHERE building_id = ? AND position = ?')
      .run(entry1.user_id, entry1.external_player_id, buildingId, slot2);

    const buildingName = getBuildingName(buildingId);
    const actor = getActorInfo(req);
    const details = `Swapped ${player1} and ${player2} in ${buildingName}`;
    const extraData = { buildingId, fromSlot: slot1, toSlot: slot2, player1, player2 };
    const logEntry = insertLog({
      buildingId,
      action: 'move',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: null,
      targetName: `${player1} ↔ ${player2}`,
      details,
      undoable: 1,
      extraData
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);
    emitBuildingUpdate(buildingId);

    res.json({ ok: true });
  } catch (err) {
    console.error('[Warboard] PUT /garrison/swap error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// UNGARRISONED ENDPOINTS
// ============================================================

router.get('/ungarrisoned', requirePermission('view_warboard'), (req, res) => {
  try {
    const { search, sort = 'added_at_desc', order = 'DESC', limit = 20, offset = 0, type } = req.query;
    const countOnly = req.query.countOnly === 'true';
    const service = new WarboardService();
    const result = service.getUngarrisoned({
      search: search || '',
      sort,
      order,
      limit: parseInt(limit) || 20,
      offset: parseInt(offset) || 0,
      type: type || null,
      countOnly
    });
    res.json(result);
  } catch (err) {
    console.error('[Warboard] GET /ungarrisoned error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/ungarrisoned', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { playerType, playerId, playerName } = req.body;
    if (!playerType || !playerId) {
      return res.status(400).json({ error: 'Missing playerType or playerId' });
    }
    if (!['discord', 'external'].includes(playerType)) {
      return res.status(400).json({ error: 'Invalid playerType' });
    }

    let resolvedPlayerId = null;
    let resolvedPlayerName = playerName || 'Unknown';

    if (playerType === 'discord') {
      const internalId = getUserIdByDiscordId(playerId);
      if (internalId) {
        resolvedPlayerId = internalId;
        const user = db.prepare('SELECT username FROM users WHERE id = ?').get(internalId);
        if (user) {
          const fromCache = getDisplayNameFromCache(playerId);
          resolvedPlayerName = fromCache || user.username;
        }
      } else {
        resolvedPlayerId = upsertUser(playerId, resolvedPlayerName);
        const fromCache = getDisplayNameFromCache(playerId);
        if (fromCache) resolvedPlayerName = fromCache;
      }
    } else if (playerType === 'external') {
      const ext = db.prepare('SELECT id, player_name FROM warboard_external_players WHERE id = ?').get(playerId);
      if (!ext) {
        return res.status(400).json({ error: 'External player not found' });
      }
      resolvedPlayerId = ext.id;
      resolvedPlayerName = ext.player_name;
    }

    const actor = getActorInfo(req);
    const service = new WarboardService();
    const id = service.addToUngarrisoned(playerType, resolvedPlayerId, actor.id);

    const details = `Added ${resolvedPlayerName} to ungarrisoned`;
    const logEntry = insertLog({
      buildingId: null,
      action: 'ungarrisoned_add',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: resolvedPlayerId,
      targetName: resolvedPlayerName,
      details,
      undoable: 1,
      extraData: { playerType, playerId: resolvedPlayerId }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);
    emitUngarrisonedUpdate();

    res.status(201).json({ id });
  } catch (err) {
    console.error('[Warboard] POST /ungarrisoned error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

router.delete('/ungarrisoned/:playerType/:playerId', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { playerType, playerId } = req.params;
    if (!['discord', 'external'].includes(playerType)) {
      return res.status(400).json({ error: 'Invalid playerType' });
    }

    const service = new WarboardService();
    const removed = service.removeFromUngarrisoned(playerType, parseInt(playerId));

    if (!removed) {
      return res.status(404).json({ error: 'Player not found in ungarrisoned' });
    }

    const actor = getActorInfo(req);
    const details = `Removed player from ungarrisoned`;
    const logEntry = insertLog({
      buildingId: null,
      action: 'ungarrisoned_remove',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: playerId,
      targetName: 'Unknown',
      details,
      undoable: 1,
      extraData: { playerType, playerId }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);
    emitUngarrisonedUpdate();

    res.json({ ok: true });
  } catch (err) {
    console.error('[Warboard] DELETE /ungarrisoned/:playerType/:playerId error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/ungarrisoned/assign', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { buildingId, slot, playerType, playerId, might } = req.body;
    if (!buildingId || slot === undefined || !playerType || !playerId) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    if (!['discord', 'external'].includes(playerType)) {
      return res.status(400).json({ error: 'Invalid playerType' });
    }

    const actor = getActorInfo(req);
    const service = new WarboardService();
    const result = service.assignToGarrison({ buildingId, slot, playerType, playerId, might, actorId: actor.id });

    let playerName = 'Unknown';
    if (playerType === 'discord') {
      const user = db.prepare('SELECT username FROM users WHERE id = ?').get(playerId);
      if (user) {
        const fromCache = getDisplayNameFromCache(user.discord_id);
        playerName = fromCache || user.username;
      }
    } else {
      const ext = db.prepare('SELECT player_name FROM warboard_external_players WHERE id = ?').get(playerId);
      if (ext) playerName = ext.player_name;
    }
    const buildingName = getBuildingName(buildingId);
    const details = `Assigned ${playerName} from ungarrisoned to ${buildingName} slot ${slot+1}`;
    const logEntry = insertLog({
      buildingId,
      action: 'ungarrisoned_assign',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: playerId,
      targetName: playerName,
      details,
      undoable: 1,
      extraData: { buildingId, slot, playerType, playerId, buildingName }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);
    emitBuildingUpdate(buildingId);
    emitUngarrisonedUpdate();

    res.json({ ok: true });
  } catch (err) {
    console.error('[Warboard] POST /ungarrisoned/assign error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

router.put('/players/might', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { playerType, playerId, might } = req.body;
    if (!playerType || !playerId) {
      return res.status(400).json({ error: 'Missing playerType or playerId' });
    }
    if (!['discord', 'external'].includes(playerType)) {
      return res.status(400).json({ error: 'Invalid playerType' });
    }
    if (might === undefined || might === null) {
      return res.status(400).json({ error: 'Missing might value' });
    }

    const service = new WarboardService();
    service.updateMight(playerType, playerId, might);

    const actor = getActorInfo(req);
    let playerName = 'Unknown';
    if (playerType === 'discord') {
      const user = db.prepare('SELECT username, discord_id FROM users WHERE id = ?').get(playerId);
      if (user) {
        const fromCache = getDisplayNameFromCache(user.discord_id);
        playerName = fromCache || user.username;
      }
    } else {
      const ext = db.prepare('SELECT player_name FROM warboard_external_players WHERE id = ?').get(playerId);
      if (ext) playerName = ext.player_name;
    }
    const details = `Updated might for ${playerName} to ${might}`;
    const logEntry = insertLog({
      buildingId: null,
      action: 'might_update',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: playerId,
      targetName: playerName,
      details,
      undoable: 1,
      extraData: { playerType, playerId, might }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);

    let buildingId = null;
    if (playerType === 'discord') {
      const garrison = db.prepare('SELECT building_id FROM warboard_garrison WHERE user_id = ?').get(playerId);
      if (garrison) buildingId = garrison.building_id;
    } else {
      const garrison = db.prepare('SELECT building_id FROM warboard_garrison WHERE external_player_id = ?').get(playerId);
      if (garrison) buildingId = garrison.building_id;
    }
    if (buildingId) {
      emitBuildingUpdate(buildingId);
    }
    emitUngarrisonedUpdate();

    res.json({ ok: true });
  } catch (err) {
    console.error('[Warboard] PUT /players/might error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// EXTERNAL PLAYERS CRUD
// ============================================================
router.get('/external', requirePermission('manage_warboard'), (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT e.*,
        g.building_id,
        b.name AS building_name,
        g.position
      FROM warboard_external_players e
      LEFT JOIN warboard_garrison g ON g.external_player_id = e.id
      LEFT JOIN warboard_buildings b ON b.id = g.building_id
      ORDER BY e.player_name
    `).all();
    res.json(rows);
  } catch (err) {
    console.error('[Warboard] GET /external error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/external', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { player_name, discord_id, might } = req.body;
    if (!player_name) return res.status(400).json({ error: 'Player name is required' });
    const stmt = db.prepare('INSERT INTO warboard_external_players (player_name, discord_id, might) VALUES (?, ?, ?)');
    const info = stmt.run(player_name, discord_id || null, might || null);

    const actor = getActorInfo(req);
    const details = `Added external player ${player_name}`;
    const logEntry = insertLog({
      buildingId: null,
      action: 'external_add',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: info.lastInsertRowid,
      targetName: player_name,
      details,
      undoable: 1,
      extraData: { player_name, discord_id, might }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);

    res.status(201).json({ id: info.lastInsertRowid });
  } catch (err) {
    console.error('[Warboard] POST /external error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/external/:id', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { player_name, discord_id, might } = req.body;
    const stmt = db.prepare('UPDATE warboard_external_players SET player_name = COALESCE(?, player_name), discord_id = COALESCE(?, discord_id), might = COALESCE(?, might) WHERE id = ?');
    stmt.run(player_name || null, discord_id || null, might || null, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error('[Warboard] PUT /external/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/external/:id', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { id } = req.params;
    const player = db.prepare('SELECT * FROM warboard_external_players WHERE id = ?').get(id);
    if (!player) return res.status(404).json({ error: 'External player not found' });

    const assignment = db.prepare(`
      SELECT g.building_id, g.position, b.name AS building_name
      FROM warboard_garrison g
      JOIN warboard_buildings b ON b.id = g.building_id
      WHERE g.external_player_id = ?
    `).get(id);
    if (assignment) {
      return res.status(409).json({
        error: 'Player is currently assigned to the Warboard.',
        assigned: true,
        buildingName: assignment.building_name,
        slot: assignment.position
      });
    }

    const ungarrisoned = db.prepare('SELECT id FROM warboard_ungarrisoned WHERE external_player_id = ?').get(id);
    if (ungarrisoned) {
      return res.status(409).json({
        error: 'Player is currently in ungarrisoned.',
        ungarrisoned: true
      });
    }

    const service = new WarboardService();
    const deleted = service.deleteExternalPlayer(id);
    if (!deleted) {
      return res.status(404).json({ error: 'Player not found' });
    }

    const actor = getActorInfo(req);
    const details = `Deleted external player ${player.player_name}`;
    const logEntry = insertLog({
      buildingId: null,
      action: 'external_delete',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: id,
      targetName: player.player_name,
      details,
      undoable: 0,
      extraData: { player_name: player.player_name }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);

    res.json({ ok: true });
  } catch (err) {
    console.error('[Warboard] DELETE /external/:id error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// ============================================================
// HERO IMAGES
// ============================================================

function getHeroImages(playerType, playerId) {
  const column = playerType === 'discord' ? 'user_id' : 'external_player_id';
  return db.prepare(`
    SELECT id, image_path, display_order, created_at
    FROM player_hero_images
    WHERE player_type = ? AND ${column} = ?
    ORDER BY created_at DESC
  `).all(playerType, playerId);
}

router.get('/heroes', requirePermission('view_warboard'), (req, res) => {
  try {
    const { type, id } = req.query;
    if (!type || !id) {
      return res.status(400).json({ error: 'Missing type or id' });
    }
    if (!['discord', 'external'].includes(type)) {
      return res.status(400).json({ error: 'Invalid type' });
    }
    const images = getHeroImages(type, id);
    res.json(images);
  } catch (err) {
    console.error('[Warboard] GET /heroes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/heroes', requirePermission('manage_warboard'), heroUpload.array('images', 10), async (req, res) => {
  try {
    const { playerType, userId, externalPlayerId } = req.body;

    if (!playerType || !['discord', 'external'].includes(playerType)) {
      return res.status(400).json({ error: 'Invalid playerType' });
    }

    let resolvedUserId = null;
    let resolvedExternalId = null;
    let playerName = 'Unknown';

    if (playerType === 'discord') {
      if (!userId) return res.status(400).json({ error: 'userId required for discord' });
      const user = db.prepare('SELECT id, username, discord_id FROM users WHERE id = ?').get(userId);
      if (!user) {
        return res.status(400).json({ error: 'Discord user not found in database' });
      }
      resolvedUserId = userId;
      const fromCache = getDisplayNameFromCache(user.discord_id);
      playerName = fromCache || user.username;
    } else if (playerType === 'external') {
      if (!externalPlayerId) return res.status(400).json({ error: 'externalPlayerId required for external' });
      const ext = db.prepare('SELECT id, player_name FROM warboard_external_players WHERE id = ?').get(externalPlayerId);
      if (!ext) return res.status(400).json({ error: 'External player not found' });
      resolvedExternalId = externalPlayerId;
      playerName = ext.player_name;
    }

    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No images uploaded' });
    }

    const basePath = '/uploads/warboard/heroes/';
    const stmt = db.prepare(`
      INSERT INTO player_hero_images
        (player_type, user_id, external_player_id, image_path, display_order, uploaded_by, upload_source)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const inserted = [];
    for (let index = 0; index < req.files.length; index++) {
      const file = req.files[index];
      const imagePath = basePath + file.filename;
      const info = stmt.run(
        playerType,
        resolvedUserId || null,
        resolvedExternalId || null,
        imagePath,
        index,
        req.user.id,
        'admin'
      );
      inserted.push({ id: info.lastInsertRowid, image_path: imagePath });
    }

    const actor = getActorInfo(req);
    const details = `Uploaded ${inserted.length} hero image(s) for ${playerName}`;
    const logEntry = insertLog({
      buildingId: null,
      action: 'hero_upload_admin',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: playerType === 'discord' ? userId : externalPlayerId,
      targetName: playerName,
      details,
      undoable: 0,
      extraData: { count: inserted.length, playerType, playerId: playerType === 'discord' ? userId : externalPlayerId }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);

    const io = req.app.get('io');
    if (io) {
      if (playerType === 'discord' && resolvedUserId) {
        const garrison = db.prepare(`SELECT building_id FROM warboard_garrison WHERE user_id = ?`).get(resolvedUserId);
        if (garrison) {
          io.emit('warboard:building_updated', { buildingId: garrison.building_id });
        }
        io.emit('warboard:hero_uploaded', { userId: resolvedUserId });
      } else if (playerType === 'external' && resolvedExternalId) {
        const garrison = db.prepare(`SELECT building_id FROM warboard_garrison WHERE external_player_id = ?`).get(resolvedExternalId);
        if (garrison) {
          io.emit('warboard:building_updated', { buildingId: garrison.building_id });
        }
      }
      io.emit('warboard:ungarrisonedUpdated', {});
    }

    res.json({ ok: true, inserted });
  } catch (err) {
    console.error('[Warboard] POST /heroes error:', err);
    res.status(500).json({ error: 'Internal server error: ' + err.message });
  }
});

router.delete('/heroes/:id', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { id } = req.params;
    const row = db.prepare('SELECT image_path, player_type, user_id, external_player_id FROM player_hero_images WHERE id = ?').get(id);
    if (!row) {
      return res.status(404).json({ error: 'Image not found' });
    }

    const fullPath = path.join(__dirname, '..', '..', 'public', row.image_path);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    const thumbPath = fullPath.replace('/heroes/', '/heroes/thumbs/');
    if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);

    let playerName = 'Unknown';
    if (row.player_type === 'discord' && row.user_id) {
      const u = db.prepare('SELECT username, discord_id FROM users WHERE id = ?').get(row.user_id);
      if (u) {
        const fromCache = getDisplayNameFromCache(u.discord_id);
        playerName = fromCache || u.username;
      }
    } else if (row.player_type === 'external' && row.external_player_id) {
      const e = db.prepare('SELECT player_name FROM warboard_external_players WHERE id = ?').get(row.external_player_id);
      if (e) playerName = e.player_name;
    }

    db.prepare('DELETE FROM player_hero_images WHERE id = ?').run(id);

    const actor = getActorInfo(req);
    const details = `Deleted hero image for ${playerName}`;
    const logEntry = insertLog({
      buildingId: null,
      action: 'hero_delete',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: row.user_id || row.external_player_id || null,
      targetName: playerName,
      details,
      undoable: 0,
      extraData: { imageId: id }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);

    const io = req.app.get('io');
    if (io) {
      io.emit('warboard:ungarrisonedUpdated', {});
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[Warboard] DELETE /heroes/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// VIEW ALL – Player Heroes Page (legacy, kept for direct access)
// ============================================================
router.get('/player/:playerType/:playerId/heroes', requirePermission('view_warboard'), (req, res) => {
  try {
    const { playerType, playerId } = req.params;
    if (!['discord', 'external'].includes(playerType)) {
      return res.status(400).send('Invalid player type');
    }

    let player = null;
    if (playerType === 'discord') {
      const user = db.prepare('SELECT id, discord_id, username FROM users WHERE id = ?').get(playerId);
      if (user) {
        let displayName = user.username;
        const fromCache = getDisplayNameFromCache(user.discord_id);
        if (fromCache) displayName = fromCache;
        player = {
          id: user.id,
          discordId: user.discord_id,
          name: displayName,
          type: 'discord',
          avatar: getDiscordAvatar(user.discord_id)
        };
      }
    } else {
      const ext = db.prepare('SELECT id, player_name, discord_id FROM warboard_external_players WHERE id = ?').get(playerId);
      if (ext) {
        player = {
          id: ext.id,
          discordId: ext.discord_id,
          name: ext.player_name,
          type: 'external',
          avatar: null
        };
      }
    }

    if (!player) {
      return res.status(404).send('Player not found');
    }

    const images = getHeroImages(playerType, playerId);

    res.render('warboard/player_heroes', {
      player,
      images,
      csrfToken: req.csrfToken ? req.csrfToken() : ''
    });
  } catch (err) {
    console.error('[Warboard] GET /player/:playerType/:playerId/heroes error:', err);
    res.status(500).send('Internal server error');
  }
});

// ============================================================
// DISCORD USER ENDPOINT (optional, for profile sync)
// ============================================================
router.get('/discord/user/:discordId', requirePermission('view_warboard'), async (req, res) => {
  try {
    const { discordId } = req.params;
    const botToken = process.env.DISCORD_BOT_TOKEN;
    if (!botToken) {
      return res.status(500).json({ error: 'Bot token not configured' });
    }
    const response = await fetch(`https://discord.com/api/v10/users/${discordId}`, {
      headers: { Authorization: `Bot ${botToken}` }
    });
    if (!response.ok) {
      return res.status(response.status).json({ error: `Discord API error: ${response.status}` });
    }
    const data = await response.json();
    // Optionally update local cache
    if (data.id) {
      const existing = db.prepare('SELECT id FROM users WHERE discord_id = ?').get(data.id);
      const avatar = data.avatar ? `https://cdn.discordapp.com/avatars/${data.id}/${data.avatar}.webp?size=128` : null;
      if (existing) {
        db.prepare(`
          UPDATE users
          SET username = ?,
              avatar = COALESCE(?, avatar),
              updated_at = datetime('now')
          WHERE discord_id = ?
        `).run(data.username, avatar, data.id);
      } else {
        db.prepare(`
          INSERT INTO users (discord_id, username, avatar, created_at)
          VALUES (?, ?, ?, datetime('now'))
        `).run(data.id, data.username, avatar);
      }
    }
    res.json(data);
  } catch (err) {
    console.error('[Warboard] GET /discord/user error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// MY HERO IMAGES – User's own uploads
// ============================================================
router.get('/my-hero-images', requirePermission('view_my_hero_images'), (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const offset = Math.max(parseInt(req.query.offset) || 0, 0);
    const totalStmt = db.prepare('SELECT COUNT(*) AS total FROM player_hero_images WHERE uploaded_by = ?');
    const total = totalStmt.get(req.user.id).total;
    const stmt = db.prepare(`
      SELECT id, image_path, created_at, file_hash
      FROM player_hero_images
      WHERE uploaded_by = ?
      ORDER BY id DESC
      LIMIT ? OFFSET ?
    `);
    const images = stmt.all(req.user.id, limit, offset);
    res.json({ images, total, limit, offset });
  } catch (err) {
    console.error('[Warboard] GET /my-hero-images error:', err);
    res.status(500).json({ error: 'Failed to load images' });
  }
});

router.get('/my-hero-image-hashes', requirePermission('view_my_hero_images'), (req, res) => {
  try {
    const stmt = db.prepare(`
      SELECT file_hash FROM player_hero_images
      WHERE uploaded_by = ? AND file_hash IS NOT NULL
    `);
    const rows = stmt.all(req.user.id);
    const hashes = rows.map(row => row.file_hash);
    res.json({ hashes });
  } catch (err) {
    console.error('[Warboard] GET /my-hero-image-hashes error:', err);
    res.status(500).json({ error: 'Failed to load hashes' });
  }
});

const BASE_PATH = '/uploads/warboard/heroes/';

router.post('/my-hero-images/upload', requirePermission('view_my_hero_images'), heroUpload.array('images', 10), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No images uploaded' });
    }

    const fileInfos = [];

    for (const file of req.files) {
      const imagePath = BASE_PATH + file.filename;
      const fullPath = path.join(__dirname, '..', '..', 'public', imagePath);
      let fileHash = null;
      try {
        const buffer = await fsp.readFile(fullPath);
        const hashSum = crypto.createHash('sha256');
        hashSum.update(buffer);
        fileHash = hashSum.digest('hex');
      } catch (err) {
        console.error('[Warboard] Hash read error:', err);
        fileInfos.push({ fullPath, imagePath, hash: null, valid: false });
        continue;
      }
      fileInfos.push({ fullPath, imagePath, hash: fileHash, valid: true });
    }

    const transactionResult = db.transaction((items, userId) => {
      const maxOrderStmt = db.prepare('SELECT COALESCE(MAX(display_order), -1) + 1 AS next_order FROM player_hero_images WHERE uploaded_by = ?');
      let nextOrder = maxOrderStmt.get(userId).next_order;

      const insertStmt = db.prepare(`
        INSERT INTO player_hero_images
          (player_type, user_id, external_player_id, image_path, display_order, uploaded_by, upload_source, file_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const perFileResults = [];
      let uploadedCount = 0;
      let duplicateCount = 0;
      let failedCount = 0;

      for (const info of items) {
        if (!info.valid || !info.hash) {
          perFileResults.push({ status: 'failed', error: 'Hash computation failed' });
          failedCount++;
          continue;
        }
        try {
          insertStmt.run('discord', userId, null, info.imagePath, nextOrder, userId, 'web', info.hash);
          perFileResults.push({ status: 'uploaded' });
          uploadedCount++;
          nextOrder++;
        } catch (err) {
          const isDuplicate =
            err.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
            err.errno === 19 ||
            (err.message && err.message.includes('UNIQUE constraint failed'));

          if (isDuplicate) {
            perFileResults.push({ status: 'duplicate' });
            duplicateCount++;
          } else {
            throw err;
          }
        }
      }
      return { results: perFileResults, uploaded: uploadedCount, duplicates: duplicateCount, failed: failedCount };
    })(fileInfos, req.user.id);

    const { results, uploaded: uploadedCount, duplicates: duplicateCount, failed: failedCount } = transactionResult;

    for (let i = 0; i < fileInfos.length; i++) {
      const info = fileInfos[i];
      const result = results[i];
      if (!info.valid || result.status !== 'uploaded') {
        await fsp.unlink(info.fullPath).catch(() => {});
      }
    }

    if (uploadedCount > 0) {
      const io = req.app.get('io');
      if (io) {
        const garrison = db.prepare('SELECT building_id FROM warboard_garrison WHERE user_id = ?').get(req.user.id);
        if (garrison) {
          io.emit('warboard:building_updated', { buildingId: garrison.building_id });
          io.emit('warboard:hero_uploaded', { userId: req.user.id });
        }
        io.emit('warboard:ungarrisonedUpdated', {});
      }
    }

    if (uploadedCount > 0) {
      const actor = getActorInfo(req);
      insertLog({
        action: 'hero_upload_web_self',
        actorId: actor.id,
        actorName: actor.name,
        details: `Uploaded ${uploadedCount} hero image(s) from web (personal)`,
        extraData: { count: uploadedCount, source: 'web' }
      });
    }

    res.json({ results, uploaded: uploadedCount, duplicates: duplicateCount, failed: failedCount });
  } catch (err) {
    console.error('[Warboard] POST /my-hero-images/upload error:', err);
    if (req.files && req.files.length) {
      for (const file of req.files) {
        const fullPath = path.join(__dirname, '..', '..', 'public', BASE_PATH + file.filename);
        await fsp.unlink(fullPath).catch(() => {});
      }
    }
    res.status(500).json({ error: 'Upload failed' });
  }
});

// ============================================================
// EXPORT
// ============================================================
router.get('/export', requirePermission('view_warboard'), (req, res) => {
  try {
    const buildingOrder = [
      'boathouse', 'docks', 'eastern_bridge', 'central_bridge', 'western_bridge',
      'main_gate', 'scriptorium', 'laboratory', 'tower_of_elements', 'tower_of_foresight', 'citadel'
    ];

    const buildings = db.prepare('SELECT id, name, capacity, max_shields FROM warboard_buildings').all();
    const buildingMap = {};
    buildings.forEach(b => buildingMap[b.id] = b);

    const garrisons = db.prepare(`
      SELECT
        g.building_id,
        g.position,
        g.user_id,
        g.external_player_id,
        u.discord_id AS user_discord,
        u.username AS user_name,
        e.player_name AS ext_name,
        e.discord_id AS ext_discord,
        ps.might AS user_might,
        e.might AS ext_might
      FROM warboard_garrison g
      LEFT JOIN users u ON u.id = g.user_id
      LEFT JOIN warboard_external_players e ON e.id = g.external_player_id
      LEFT JOIN player_stats ps ON ps.user_id = g.user_id
      ORDER BY g.building_id, g.position
    `).all();

    const garrisonMap = {};
    garrisons.forEach(g => {
      if (!garrisonMap[g.building_id]) garrisonMap[g.building_id] = [];
      let player = {};
      if (g.user_id) {
        player.type = 'discord';
        let displayName = g.user_name || 'Unknown';
        if (g.user_discord) {
          const fromCache = getDisplayNameFromCache(g.user_discord);
          if (fromCache) displayName = fromCache;
        }
        player.displayName = displayName;
        player.mention = `<@${g.user_discord}>`;
        player.might = g.user_might || null;
        player.discordId = g.user_discord;
        player.avatar = getDiscordAvatar(g.user_discord);
      } else if (g.external_player_id) {
        player.type = 'external';
        player.displayName = g.ext_name || 'Unknown';
        player.mention = g.ext_discord ? `<@${g.ext_discord}>` : g.ext_name;
        player.might = g.ext_might || null;
        player.discordId = g.ext_discord || null;
        player.avatar = null;
      }
      garrisonMap[g.building_id].push(player);
    });

    const exportData = {
      buildings: [],
      totalFilled: 0,
      totalCapacity: 0
    };

    buildingOrder.forEach(id => {
      const building = buildingMap[id];
      if (!building) return;
      const players = garrisonMap[id] || [];
      const capacity = building.capacity || 0;
      const formattedPlayers = players.map(p => ({
        displayName: p.displayName,
        mention: p.mention,
        might: p.might ? formatMight(p.might) : null,
        type: p.type,
        avatar: p.avatar
      }));
      exportData.buildings.push({
        id: building.id,
        name: building.name,
        capacity: capacity,
        filled: players.length,
        players: formattedPlayers
      });
      exportData.totalFilled += players.length;
      exportData.totalCapacity += capacity;
    });

    res.json(exportData);
  } catch (err) {
    console.error('[Warboard Export] Error:', err);
    res.status(500).json({ error: 'Failed to fetch export data' });
  }
});

// ============================================================
// SYNC
// ============================================================
router.post('/sync', requirePermission('manage_warboard'), async (req, res) => {
  try {
    const members = await fetchGuildMembers();
    if (Array.isArray(members) && members.length > 0) {
      guildMembersCache = members;
      cacheTime = Date.now();
      const removed = await syncGuildMembers();
      res.json({ ok: true, count: members.length, removed });
    } else {
      res.status(500).json({ error: 'Failed to sync members' });
    }
  } catch (err) {
    console.error('[Warboard] POST /sync error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// LEGACY AUDIT
// ============================================================
router.get('/audit', requirePermission('manage_warboard'), (req, res) => {
  try {
    const logs = db.prepare('SELECT * FROM warboard_audit ORDER BY created_at DESC LIMIT 50').all();
    res.json(logs);
  } catch (err) {
    console.error('[Warboard] GET /audit error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// LOGS ENDPOINTS (enriched with current display name from cache)
// ============================================================
router.get('/logs', requirePermission('view_warboard'), (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const offset = (page - 1) * limit;
    const search = (req.query.search || '').trim();
    const officer = (req.query.officer || '').trim();
    const building = (req.query.building || '').trim();
    const action = (req.query.action || '').trim();
    const date = (req.query.date || '').trim();

    let whereClauses = [];
    let params = [];

    if (search) {
      whereClauses.push(`(actor_name LIKE ? OR target_name LIKE ? OR details LIKE ?)`);
      const p = `%${search}%`;
      params.push(p, p, p);
    }
    if (officer) {
      whereClauses.push(`actor_name = ?`);
      params.push(officer);
    }
    if (building) {
      whereClauses.push(`(building_id = ? OR details LIKE ?)`);
      params.push(building, `%${building}%`);
    }
    if (action) {
      whereClauses.push(`action = ?`);
      params.push(action);
    }
    if (date) {
      whereClauses.push(`date(created_at) = ?`);
      params.push(date);
    }

    const whereSql = whereClauses.length ? 'WHERE ' + whereClauses.join(' AND ') : '';

    const countStmt = db.prepare(`SELECT COUNT(*) as total FROM warboard_logs ${whereSql}`);
    const total = countStmt.get(...params).total;

    const logsStmt = db.prepare(`
      SELECT *
      FROM warboard_logs
      ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?
    `);
    const logs = logsStmt.all(...params, limit, offset);

    // Enrich logs with current display name from cache
    const enrichedLogs = logs.map(log => {
      let actorName = log.actor_name;

      if (log.actor_id) {
        const user = db.prepare(
          'SELECT discord_id, username FROM users WHERE id = ?'
        ).get(log.actor_id);

        if (user) {
          const displayName = getDisplayNameFromCache(user.discord_id) || user.username || actorName;
          if (displayName) actorName = displayName;
        }
      }

      return {
        ...log,
        actor_name: actorName
      };
    });

    const pages = Math.ceil(total / limit);
    const hasMore = page < pages;

    res.json({
      logs: enrichedLogs,
      total,
      page,
      pages,
      limit,
      hasMore
    });
  } catch (err) {
    console.error('[Warboard] GET /logs error:', err);
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

router.get('/logs/export', requirePermission('view_warboard'), (req, res) => {
  try {
    const format = (req.query.format || 'txt').toLowerCase();
    const search = (req.query.search || '').trim();
    const officer = (req.query.officer || '').trim();
    const building = (req.query.building || '').trim();
    const action = (req.query.action || '').trim();
    const date = (req.query.date || '').trim();

    let whereClauses = [];
    let params = [];

    if (search) {
      whereClauses.push(`(actor_name LIKE ? OR target_name LIKE ? OR details LIKE ?)`);
      const p = `%${search}%`;
      params.push(p, p, p);
    }
    if (officer) {
      whereClauses.push(`actor_name = ?`);
      params.push(officer);
    }
    if (building) {
      whereClauses.push(`(building_id = ? OR details LIKE ?)`);
      params.push(building, `%${building}%`);
    }
    if (action) {
      whereClauses.push(`action = ?`);
      params.push(action);
    }
    if (date) {
      whereClauses.push(`date(created_at) = ?`);
      params.push(date);
    }

    const whereSql = whereClauses.length ? 'WHERE ' + whereClauses.join(' AND ') : '';

    const logsStmt = db.prepare(`
      SELECT *
      FROM warboard_logs
      ${whereSql}
      ORDER BY created_at DESC, id DESC
    `);
    const logs = logsStmt.all(...params);

    // Enrich logs with current display name from cache
    const enrichedLogs = logs.map(log => {
      let actorName = log.actor_name;

      if (log.actor_id) {
        const user = db.prepare(
          'SELECT discord_id, username FROM users WHERE id = ?'
        ).get(log.actor_id);

        if (user) {
          const displayName = getDisplayNameFromCache(user.discord_id) || user.username || actorName;
          if (displayName) actorName = displayName;
        }
      }

      return {
        ...log,
        actor_name: actorName
      };
    });

    let output = '';
    let contentType = 'text/plain';
    let filename = `warboard_logs.${format}`;

    if (format === 'json') {
      contentType = 'application/json';
      output = JSON.stringify(enrichedLogs, null, 2);
    } else if (format === 'csv') {
      contentType = 'text/csv';
      const headers = ['id', 'building_id', 'action', 'actor_name', 'target_name', 'details', 'created_at', 'is_undo'];
      const rows = enrichedLogs.map(l => headers.map(h => (l[h] || '').replace(/,/g, ';')).join(','));
      output = headers.join(',') + '\n' + rows.join('\n');
    } else {
      const lines = enrichedLogs.map(l => {
        const date = new Date(l.created_at).toLocaleString();
        return `[${date}] ${l.actor_name || 'System'} — ${l.details || l.action}`;
      });
      output = lines.join('\n');
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(output);
  } catch (err) {
    console.error('[Warboard] GET /logs/export error:', err);
    res.status(500).json({ error: 'Export failed' });
  }
});

router.post('/logs/undo/:logId', requirePermission('manage_warboard'), (req, res) => {
  try {
    const logId = req.params.logId;
    const log = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logId);
    if (!log) return res.status(404).json({ error: 'Log entry not found' });
    if (log.is_undo) return res.status(400).json({ error: 'Cannot undo an undo action' });
    if (!log.undoable) return res.status(400).json({ error: 'This action is not undoable' });

    const existingUndo = db.prepare('SELECT * FROM warboard_log_undo WHERE log_id = ?').get(logId);
    if (existingUndo) return res.status(400).json({ error: 'This action has already been undone' });

    let extra = null;
    if (log.extra_data) {
      try { extra = JSON.parse(log.extra_data); } catch (e) {}
    }

    let revertMessage = '';
    let success = false;
    const buildingId = log.building_id;

    switch (log.action) {
      case 'assign': {
        if (extra && extra.buildingId !== undefined && extra.slot !== undefined) {
          const del = db.prepare('DELETE FROM warboard_garrison WHERE building_id = ? AND position = ?')
            .run(extra.buildingId, extra.slot);
          if (del.changes > 0) {
            success = true;
            revertMessage = `Removed ${log.target_name || 'player'} from ${extra.buildingName || 'building'} slot ${extra.slot+1}`;
          }
        }
        break;
      }
      case 'remove': {
        if (extra && extra.buildingId !== undefined && extra.slot !== undefined && extra.playerType && extra.playerId) {
          const insert = db.prepare('INSERT INTO warboard_garrison (building_id, user_id, external_player_id, position) VALUES (?, ?, ?, ?)');
          let userId = null, extId = null;
          if (extra.playerType === 'discord') userId = extra.playerId;
          else extId = extra.playerId;
          insert.run(extra.buildingId, userId, extId, extra.slot);
          success = true;
          revertMessage = `Re-added ${log.target_name || 'player'} to ${extra.buildingName || 'building'} slot ${extra.slot+1}`;
        }
        break;
      }
      case 'move': {
        if (extra && extra.fromBuilding && extra.fromSlot !== undefined && extra.toBuilding && extra.toSlot !== undefined) {
          const getEntry = db.prepare('SELECT user_id, external_player_id FROM warboard_garrison WHERE building_id = ? AND position = ?');
          const entry = getEntry.get(extra.toBuilding, extra.toSlot);
          if (entry) {
            db.prepare('DELETE FROM warboard_garrison WHERE building_id = ? AND position = ?')
              .run(extra.toBuilding, extra.toSlot);
            const insert = db.prepare('INSERT INTO warboard_garrison (building_id, user_id, external_player_id, position) VALUES (?, ?, ?, ?)');
            insert.run(extra.fromBuilding, entry.user_id, entry.external_player_id, extra.fromSlot);
            success = true;
            revertMessage = `Moved ${log.target_name || 'player'} back from ${extra.toBuildingName || 'to'} to ${extra.fromBuildingName || 'from'}`;
          }
        }
        break;
      }
      case 'might_update': {
        if (extra && extra.playerId && extra.oldMight !== undefined) {
          db.prepare('UPDATE player_stats SET might = ? WHERE user_id = ?').run(extra.oldMight, extra.playerId);
          success = true;
          revertMessage = `Reverted might for ${log.target_name || 'player'} to ${extra.oldMight}`;
        }
        break;
      }
      case 'building_clear': {
        if (extra && extra.clearedPlayers && Array.isArray(extra.clearedPlayers)) {
          const insert = db.prepare('INSERT INTO warboard_garrison (building_id, user_id, external_player_id, position) VALUES (?, ?, ?, ?)');
          for (const p of extra.clearedPlayers) {
            insert.run(extra.buildingId, p.user_id || null, p.external_player_id || null, p.position);
          }
          success = true;
          revertMessage = `Restored ${extra.clearedPlayers.length} players to ${extra.buildingName || 'building'}`;
        }
        break;
      }
      default:
        success = true;
        revertMessage = `Undid ${log.action}`;
    }

    if (!success) {
      revertMessage = `Undo attempted for ${log.action} but no reversal logic implemented. Marked as undone.`;
    }

    const actor = getActorInfo(req);
    const undoLog = insertLog({
      buildingId: log.building_id,
      action: 'undo',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: log.id,
      targetName: `Log #${log.id}`,
      details: revertMessage || `Undid ${log.action}`,
      isUndo: 1,
      undoable: 0,
      undoParentId: log.id,
      extraData: { originalAction: log.action }
    });

    db.prepare('INSERT INTO warboard_log_undo (log_id, undo_log_id) VALUES (?, ?)')
      .run(log.id, undoLog.id);

    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(undoLog.id);
    emitLog(newLog);
    if (log.building_id) emitBuildingUpdate(log.building_id);
    emitUngarrisonedUpdate();

    res.json({ ok: true, message: revertMessage || 'Undo successful', undoLog: newLog });
  } catch (err) {
    console.error('[Warboard] POST /logs/undo error:', err);
    res.status(500).json({ error: 'Undo failed: ' + err.message });
  }
});

// ============================================================
// BULK EDIT & CSV IMPORT
// ============================================================

/**
 * SHARED HELPER: getBulkPlayerData()
 * Returns array of all players with building info, status, etc.
 */
async function getBulkPlayerData() {
  await getPlayers(); // ensures cache is fresh

  const statsRows = db.prepare('SELECT user_id, might FROM player_stats').all();
  console.log('[GET BULK]', statsRows);

  const statsMap = {};
  statsRows.forEach(row => {
    statsMap[row.user_id] = row.might;
  });

  const externalMap = {};
  const extRows = db.prepare('SELECT id, player_name, might FROM warboard_external_players').all();
  extRows.forEach(row => {
    externalMap[row.id] = { name: row.player_name, might: row.might };
  });

  const garrisonMap = {};
  const garrisonRows = db.prepare(`
    SELECT g.building_id, g.position, g.user_id, g.external_player_id,
           u.discord_id, u.username,
           e.player_name AS ext_name, e.discord_id AS ext_discord
    FROM warboard_garrison g
    LEFT JOIN users u ON u.id = g.user_id
    LEFT JOIN warboard_external_players e ON e.id = g.external_player_id
  `).all();
  garrisonRows.forEach(row => {
    if (!garrisonMap[row.building_id]) garrisonMap[row.building_id] = {};
    let player = {};
    if (row.user_id) {
      player.type = 'discord';
      player.id = row.user_id;
      player.discordId = row.discord_id;
      player.name = row.username || 'Unknown';
      if (row.discord_id) {
        const fromCache = getDisplayNameFromCache(row.discord_id);
        if (fromCache) player.name = fromCache;
      }
      player.might = statsMap[row.user_id] || null;
      player.avatar = getDiscordAvatar(row.discord_id);
    } else if (row.external_player_id) {
      player.type = 'external';
      player.id = row.external_player_id;
      player.name = row.ext_name || 'External';
      player.might = externalMap[row.external_player_id]?.might || null;
      player.discordId = row.ext_discord || null;
      player.avatar = null;
    }
    garrisonMap[row.building_id][row.position] = player;
  });

  const ungarrisoned = db.prepare(`
    SELECT u.player_type, u.user_id, u.external_player_id,
           du.username, du.discord_id,
           ep.player_name AS ext_name, ep.discord_id AS ext_discord,
           ps.might AS user_might, ep.might AS ext_might
    FROM warboard_ungarrisoned u
    LEFT JOIN users du ON du.id = u.user_id
    LEFT JOIN warboard_external_players ep ON ep.id = u.external_player_id
    LEFT JOIN player_stats ps ON ps.user_id = u.user_id
  `).all();

  const buildingNames = {};
  const buildings = db.prepare('SELECT id, name FROM warboard_buildings').all();
  buildings.forEach(b => { buildingNames[b.id] = b.name; });

  const result = [];

  for (const [buildingId, slots] of Object.entries(garrisonMap)) {
    for (const [position, player] of Object.entries(slots)) {
      if (!player) continue;
      result.push({
        playerType: player.type,
        playerId: player.id,
        discordId: player.discordId || null,
        name: player.name,
        might: player.might,
        status: 'garrisoned',
        buildingId: buildingId,
        buildingName: buildingNames[buildingId] || buildingId,
        slot: parseInt(position),
        slotDisplay: parseInt(position) + 1,
        avatar: player.avatar
      });
    }
  }

  ungarrisoned.forEach(row => {
    let player = {};
    let avatar = null;
    if (row.player_type === 'discord') {
      player.type = 'discord';
      player.id = row.user_id;
      player.discordId = row.discord_id;
      player.name = row.username || 'Unknown';
      if (row.discord_id) {
        const fromCache = getDisplayNameFromCache(row.discord_id);
        if (fromCache) player.name = fromCache;
        avatar = getDiscordAvatar(row.discord_id);
      }
      player.might = row.user_might || null;
    } else {
      player.type = 'external';
      player.id = row.external_player_id;
      player.name = row.ext_name || 'External';
      player.might = row.ext_might || null;
      player.discordId = row.ext_discord || null;
      avatar = null;
    }
    result.push({
      playerType: player.type,
      playerId: player.id,
      discordId: player.discordId || null,
      name: player.name,
      might: player.might,
      status: 'ungarrisoned',
      buildingId: null,
      buildingName: null,
      slot: null,
      slotDisplay: null,
      avatar: avatar
    });
  });

  result.sort((a, b) => a.name.localeCompare(b.name));
  return result;
}

/**
 * GET /players/bulk
 * Returns all players (garrisoned + ungarrisoned) with current might,
 * building assignment, and status.
 */
router.get('/players/bulk', requirePermission('view_warboard'), async (req, res) => {
  try {
    const data = await getBulkPlayerData();
    res.json(data);
  } catch (err) {
    console.error('[Warboard] GET /players/bulk error:', err);
    res.status(500).json({ error: 'Failed to fetch player list' });
  }
});

/**
 * PUT /players/bulk-might
 * Accepts an array of updates: { playerType, playerId, might }
 * Returns summary of updated count and emits socket events.
 * Includes detailed logs to diagnose why updates might not persist.
 */
router.put('/players/bulk-might', requirePermission('manage_warboard'), (req, res) => {
  try {
    const { updates } = req.body; // array of { playerType, playerId, might }
    if (!Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ error: 'Missing updates array' });
    }

    let updated = 0;
    const errors = [];
    const affectedBuildings = new Set();

    const transaction = db.transaction(() => {
      for (const item of updates) {
        const { playerType, playerId, might } = item;
        if (!playerType || !playerId) {
          errors.push({ playerType, playerId, error: 'Missing playerType or playerId' });
          continue;
        }

        // Validate might
        const mightNum = Number(might);
        if (!Number.isFinite(mightNum) || mightNum < 0) {
          errors.push({ playerType, playerId, error: 'Invalid might value (must be numeric >= 0)' });
          continue;
        }

        try {
          if (playerType === 'discord') {
            // Verify the user exists
            const user = db.prepare('SELECT id FROM users WHERE id = ?').get(playerId);
            if (!user) {
              errors.push({ playerType, playerId, error: 'Discord user not found' });
              continue;
            }

            // Get the current might before update (for logging)
            const current = db.prepare('SELECT might FROM player_stats WHERE user_id = ?').get(playerId);
            const oldMight = current ? current.might : null;

            // Update or insert
            const stmt = db.prepare(`
              INSERT INTO player_stats (user_id, might)
              VALUES (?, ?)
              ON CONFLICT(user_id)
              DO UPDATE SET might = excluded.might, updated_at = datetime('now')
            `);
            const info = stmt.run(playerId, mightNum);

            // Log the result
            console.log('[Bulk Update] Discord:', {
              playerId,
              oldMight,
              newMight: mightNum,
              changes: info.changes,
              lastInsertRowid: info.lastInsertRowid
            });

            // Verify after update
            const after = db.prepare('SELECT user_id, might FROM player_stats WHERE user_id = ?').get(playerId);
            console.log('[Bulk Update] After update row:', after);

            // Count as updated only if the value actually changed
            if (oldMight !== mightNum) {
              updated++;
              // Find building for this user
              const garrison = db.prepare('SELECT building_id FROM warboard_garrison WHERE user_id = ?').get(playerId);
              if (garrison) affectedBuildings.add(garrison.building_id);
            } else {
              console.log('[Bulk Update] No change in might value (same as before)');
            }

          } else if (playerType === 'external') {
            const ext = db.prepare('SELECT id, might FROM warboard_external_players WHERE id = ?').get(playerId);
            if (!ext) {
              errors.push({ playerType, playerId, error: 'External player not found' });
              continue;
            }
            const oldMight = ext.might;

            const stmt = db.prepare('UPDATE warboard_external_players SET might = ? WHERE id = ?');
            const info = stmt.run(mightNum, playerId);

            console.log('[Bulk Update] External:', {
              playerId,
              oldMight,
              newMight: mightNum,
              changes: info.changes
            });

            const after = db.prepare('SELECT id, might FROM warboard_external_players WHERE id = ?').get(playerId);
            console.log('[Bulk Update] After update row:', after);

            if (oldMight !== mightNum) {
              updated++;
              const garrison = db.prepare('SELECT building_id FROM warboard_garrison WHERE external_player_id = ?').get(playerId);
              if (garrison) affectedBuildings.add(garrison.building_id);
            } else {
              console.log('[Bulk Update] No change in might value (same as before)');
            }
          }
        } catch (e) {
          console.error('[Bulk Update] Error:', e);
          errors.push({ playerType, playerId, error: e.message });
        }
      }
    });

    transaction();

    // Log final summary
    console.log('[Bulk Update] Summary:', { totalUpdates: updates.length, updated, errors: errors.length });

    const actor = getActorInfo(req);
    const details = `Bulk might update: ${updated} players updated, ${errors.length} errors.`;
    const logEntry = insertLog({
      buildingId: null,
      action: 'bulk_might_update',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: null,
      targetName: null,
      details,
      undoable: 0,
      extraData: { updated, errors, count: updates.length }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);

    // Emit socket updates for affected buildings and ungarrisoned
    for (const buildingId of affectedBuildings) {
      emitBuildingUpdate(buildingId);
    }
    emitUngarrisonedUpdate();

    res.json({ ok: true, updated, errors });
  } catch (err) {
    console.error('[Warboard] PUT /players/bulk-might error:', err);
    res.status(500).json({ error: 'Bulk update failed' });
  }
});

/**
 * POST /players/import-csv
 * Accepts a CSV file with columns: discord_id, player_name, might
 * Matches by discord_id (if present) else by player_name.
 * Returns summary.
 */
router.post('/players/import-csv', requirePermission('manage_warboard'), csvUpload.single('csv'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No CSV file uploaded' });
    }

    const csvContent = req.file.buffer.toString('utf-8');
    let records;
    try {
      records = parse(csvContent, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        quote: '"',
        escape: '"'
      });
    } catch (parseErr) {
      return res.status(400).json({ error: 'Invalid CSV format: ' + parseErr.message });
    }

    if (!records || records.length === 0) {
      return res.status(400).json({ error: 'Empty CSV file' });
    }

    // Validate columns
    const first = records[0];
    const hasDiscord = 'discord_id' in first;
    const hasName = 'player_name' in first;
    const hasMight = 'might' in first;
    if (!hasName || !hasMight) {
      return res.status(400).json({ error: 'CSV must contain columns: player_name and might (discord_id optional)' });
    }

    const updates = [];
    const notFound = [];
    const duplicates = [];
    const seen = new Set();

    // Pre-fetch all users and external players for matching
    const allUsers = db.prepare('SELECT id, discord_id, username FROM users').all();
    const allExternals = db.prepare('SELECT id, player_name, discord_id FROM warboard_external_players').all();

    // Build maps
    const userByDiscord = {};
    const userByName = {};
    allUsers.forEach(u => {
      if (u.discord_id) userByDiscord[u.discord_id] = u;
      userByName[u.username.toLowerCase()] = u;
    });
    const extByDiscord = {};
    const extByName = {};
    allExternals.forEach(e => {
      if (e.discord_id) extByDiscord[e.discord_id] = e;
      extByName[e.player_name.toLowerCase()] = e;
    });

    for (const row of records) {
      const discordId = (row.discord_id || '').trim();
      const playerName = (row.player_name || '').trim();
      let might = row.might?.trim() || '';

      if (!playerName && !discordId) continue;

      const key = discordId || playerName;
      if (seen.has(key)) {
        duplicates.push({ discordId, playerName });
        continue;
      }
      seen.add(key);

      // Validate might
      const mightNum = Number(might);
      if (!Number.isFinite(mightNum) || mightNum < 0) {
        notFound.push({ discordId, playerName, error: 'Invalid might value' });
        continue;
      }

      let playerType = null;
      let playerId = null;

      // Try match by Discord ID
      if (discordId) {
        let user = userByDiscord[discordId];
        if (user) {
          playerType = 'discord';
          playerId = user.id;
        } else {
          let ext = extByDiscord[discordId];
          if (ext) {
            playerType = 'external';
            playerId = ext.id;
          }
        }
      }

      // If not found by Discord ID, try by player name
      if (!playerType && playerName) {
        let user = userByName[playerName.toLowerCase()];
        if (user) {
          playerType = 'discord';
          playerId = user.id;
        } else {
          let ext = extByName[playerName.toLowerCase()];
          if (ext) {
            playerType = 'external';
            playerId = ext.id;
          }
        }
      }

      if (playerType && playerId) {
        updates.push({ playerType, playerId, might: mightNum });
      } else {
        notFound.push({ discordId, playerName });
      }
    }

    // Apply updates
    let updated = 0;
    const errors = [];
    const affectedBuildings = new Set();

    if (updates.length > 0) {
      const transaction = db.transaction(() => {
        for (const item of updates) {
          try {
            if (item.playerType === 'discord') {
              const current = db.prepare('SELECT might FROM player_stats WHERE user_id = ?').get(item.playerId);
              const oldMight = current ? current.might : null;
              db.prepare(`
                INSERT INTO player_stats (user_id, might) VALUES (?, ?)
                ON CONFLICT(user_id) DO UPDATE SET might = excluded.might, updated_at = datetime('now')
              `).run(item.playerId, item.might);
              if (oldMight !== item.might) {
                updated++;
                const garrison = db.prepare('SELECT building_id FROM warboard_garrison WHERE user_id = ?').get(item.playerId);
                if (garrison) affectedBuildings.add(garrison.building_id);
              }
            } else if (item.playerType === 'external') {
              const ext = db.prepare('SELECT might FROM warboard_external_players WHERE id = ?').get(item.playerId);
              const oldMight = ext ? ext.might : null;
              db.prepare('UPDATE warboard_external_players SET might = ? WHERE id = ?').run(item.might, item.playerId);
              if (oldMight !== item.might) {
                updated++;
                const garrison = db.prepare('SELECT building_id FROM warboard_garrison WHERE external_player_id = ?').get(item.playerId);
                if (garrison) affectedBuildings.add(garrison.building_id);
              }
            }
          } catch (e) {
            errors.push({ playerType: item.playerType, playerId: item.playerId, error: e.message });
          }
        }
      });
      transaction();
    }

    const actor = getActorInfo(req);
    const details = `CSV import: ${updated} updated, ${notFound.length} not found, ${duplicates.length} duplicates.`;
    const logEntry = insertLog({
      buildingId: null,
      action: 'csv_import',
      actorId: actor.id,
      actorName: actor.name,
      actorAvatar: actor.avatar,
      targetId: null,
      targetName: null,
      details,
      undoable: 0,
      extraData: { updated, notFound, duplicates, filename: req.file.originalname }
    });
    const newLog = db.prepare('SELECT * FROM warboard_logs WHERE id = ?').get(logEntry.id);
    emitLog(newLog);

    // Emit socket updates
    for (const buildingId of affectedBuildings) {
      emitBuildingUpdate(buildingId);
    }
    emitUngarrisonedUpdate();

    res.json({
      ok: true,
      updated,
      notFound,
      duplicates,
      totalRows: records.length
    });
  } catch (err) {
    console.error('[Warboard] POST /players/import-csv error:', err);
    res.status(500).json({ error: 'CSV import failed: ' + err.message });
  }
});

/**
 * GET /players/export-csv
 * Exports all players (garrisoned + ungarrisoned) with columns:
 * Discord ID, Player Name, Might, Status, Building, Slot
 */
router.get('/players/export-csv', requirePermission('view_warboard'), async (req, res) => {
  try {
    const bulkData = await getBulkPlayerData();

    // Helper to escape CSV fields
    const escape = (value) => {
      if (value === null || value === undefined) return '';
      const str = String(value);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return '"' + str.replace(/"/g, '""') + '"';
      }
      return str;
    };

    const csvRows = [];
    csvRows.push('Discord ID,Player Name,Might,Status,Building,Slot');

    bulkData.forEach(p => {
      const row = [
        p.discordId || '',
        p.name,
        p.might !== null ? p.might : '',
        p.status,
        p.buildingName || '',
        p.slotDisplay !== null ? p.slotDisplay : ''
      ].map(escape);
      csvRows.push(row.join(','));
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="warboard_export.csv"');
    res.send(csvRows.join('\n'));
  } catch (err) {
    console.error('[Warboard] GET /players/export-csv error:', err);
    res.status(500).json({ error: 'Export failed' });
  }
});

/**
 * GET /players/template
 * Returns an empty CSV template.
 */
router.get('/players/template', requirePermission('view_warboard'), (req, res) => {
  const template = 'discord_id,player_name,might\n123456789012345678,ExamplePlayer,1000000\n,ExternalPlayer,5000000';
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="warboard_template.csv"');
  res.send(template);
});

// ============================================================
// BULK EDIT PAGE RENDER
// ============================================================
router.get('/bulk', requirePermission('manage_warboard'), async (req, res) => {
  try {
    res.render('warboard/bulk-edit', {
      user: req.user,
      csrfToken: res.locals.csrfToken,
      t: req.t || {}
    });
  } catch (err) {
    console.error('[Warboard] GET /bulk error:', err);
    res.status(500).send('Failed to load bulk edit page');
  }
});

// ============================================================
// EXPORT
// ============================================================
module.exports = router;
module.exports.syncGuildMembers = syncGuildMembers;
module.exports.getPlayers = getPlayers;