const express = require('express');
const router = express.Router();
const { requirePermission } = require('../../middleware/roles');
const { db } = require('../../db');

// ------------------------------------------------------------------
// Helper: build WHERE clause for search across multiple columns
// ------------------------------------------------------------------
function buildSearchClause(columns, searchTerm) {
  if (!searchTerm) return { sql: '', params: [] };
  const terms = searchTerm.trim().split(/\s+/).filter(Boolean);
  const clauses = terms.map(() =>
    columns.map(col => `${col} LIKE ?`).join(' OR ')
  );
  const sql = 'WHERE (' + clauses.map(c => `(${c})`).join(' AND ') + ')';
  const params = terms.flatMap(term =>
    columns.map(() => `%${term}%`)
  );
  return { sql, params };
}

// ------------------------------------------------------------------
// Normalize a row into the unified log format
// ------------------------------------------------------------------
function normalizeLog(row, sourceType, levelOverride = null) {
  const base = {
    id: row.id,
    type: sourceType,
    level: levelOverride || 'info',
    action: null,
    title: null,
    description: null,
    username: row.username || null,
    created_at: row.created_at,
    metadata: null,
  };

  switch (sourceType) {
    case 'console':
      base.action = row.message;
      base.description = row.meta;
      base.level = row.level || 'info';
      break;
    case 'api':
      base.action = `${row.method} ${row.path}`;
      base.description = `Status ${row.status_code} · ${row.duration_ms}ms`;
      base.metadata = { user_id: row.user_id, ip: row.ip_address };
      // level assigned based on status code
      if (row.status_code >= 500) base.level = 'error';
      else if (row.status_code >= 400) base.level = 'warning';
      else base.level = 'info';
      break;
    case 'api-error': // same as api but only errors
      base.action = `${row.method} ${row.path}`;
      base.description = `Status ${row.status_code} · ${row.duration_ms}ms`;
      base.metadata = { user_id: row.user_id, ip: row.ip_address };
      base.level = (row.status_code >= 500) ? 'error' : 'warning';
      break;
    case 'audit':
      base.action = row.action;
      base.title = row.target_type || 'audit';
      base.description = row.details;
      base.metadata = { target_id: row.target_id, ip: row.ip_address };
      break;
    case 'guild':
      base.action = row.action;
      base.title = `Guild ${row.guild_id || ''}`;
      base.description = row.details;
      break;
    case 'roles':
      base.action = row.action;
      base.title = `Role ${row.target_id || ''}`;
      base.description = row.metadata;
      break;
    case 'owner':
      base.action = row.action;
      base.description = row.details;
      base.metadata = { target_id: row.target_id };
      base.level = 'warning';
      break;
    case 'failed-login':
      base.action = 'Failed login attempt';
      base.description = row.reason || 'No reason';
      base.username = row.discord_id || 'unknown';
      base.metadata = { ip: row.ip_address };
      base.level = 'warning';
      break;
    case 'system':
      base.action = row.category;
      base.description = row.payload;
      break;
    case 'warboard':
      base.action = row.action;
      base.title = `Building ${row.building_id || ''}`;
      base.description = row.details;
      base.username = row.actor_name || row.username || `User ${row.actor_id || ''}`;
      base.metadata = { target: row.target_name, undo: row.is_undo };
      break;
    case 'dm':
      base.action = row.deleted_at ? 'DM deleted' : 'DM sent';
      base.description = row.message_content ? row.message_content.substring(0, 200) : '(empty)';
      base.username = row.discord_user_id;
      base.metadata = { channel: row.dm_channel_id, status: row.delete_status };
      break;
    case 'flags':
      base.action = row.action;
      base.title = 'Flag Call';
      base.description = row.details;
      base.metadata = { target_type: row.target_type };
      break;
    default:
      break;
  }
  return base;
}

// ------------------------------------------------------------------
// Query builders – each returns { rows, total } with pagination & search
// ------------------------------------------------------------------

function getConsoleLogs({ limit, offset, search }) {
  const searchCols = ['message', 'meta'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  const where = searchSql ? `WHERE ${searchSql}` : '';
  const sql = `
    SELECT id, level, message, meta, created_at
    FROM console_logs
    ${where}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM console_logs ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  return { rows, total };
}

function getApiLogs({ limit, offset, search, errorsOnly = false }) {
  const searchCols = ['method', 'path'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  let where = searchSql ? `WHERE ${searchSql}` : '';
  if (errorsOnly) {
    where += (where ? ' AND' : 'WHERE') + ' status_code >= 400';
  }
  const sql = `
    SELECT id, method, path, status_code, duration_ms, user_id, ip_address, created_at
    FROM api_logs
    ${where}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM api_logs ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  // join username if user_id exists
  const userIds = rows.map(r => r.user_id).filter(id => id !== null);
  let userMap = {};
  if (userIds.length) {
    const placeholders = userIds.map(() => '?').join(',');
    const userRows = db.prepare(`SELECT id, username FROM users WHERE id IN (${placeholders})`).all(...userIds);
    userMap = Object.fromEntries(userRows.map(u => [u.id, u.username]));
  }
  rows.forEach(r => { r.username = userMap[r.user_id] || null; });
  return { rows, total };
}

function getAuditLogs({ limit, offset, search }) {
  const searchCols = ['a.action', 'a.details', 'a.target_type'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  const where = searchSql ? `WHERE ${searchSql}` : '';
  const sql = `
    SELECT a.*, u.username
    FROM audit_logs a
    LEFT JOIN users u ON a.actor_id = u.id
    ${where}
    ORDER BY a.created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM audit_logs a ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  return { rows, total };
}

function getGuildLogs({ limit, offset, search }) {
  const searchCols = ['guild_id', 'action', 'details'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  const where = searchSql ? `WHERE ${searchSql}` : '';
  const sql = `
    SELECT g.*, u.username
    FROM guild_logs g
    LEFT JOIN users u ON g.actor_id = u.id
    ${where}
    ORDER BY g.created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM guild_logs g ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  return { rows, total };
}

function getRoleLogs({ limit, offset, search }) {
  const searchCols = ['action', 'metadata'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  const where = searchSql ? `WHERE ${searchSql}` : '';
  const sql = `
    SELECT rl.*, u.username
    FROM role_logs rl
    LEFT JOIN users u ON rl.user_id = u.id
    ${where}
    ORDER BY rl.created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM role_logs rl ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  return { rows, total };
}

function getOwnerLogs({ limit, offset, search }) {
  const searchCols = ['action', 'details'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  const where = searchSql ? `WHERE ${searchSql}` : '';
  const sql = `
    SELECT ol.*, u.username
    FROM owner_logs ol
    LEFT JOIN users u ON ol.actor_id = u.id
    ${where}
    ORDER BY ol.created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM owner_logs ol ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  return { rows, total };
}

function getFailedLogins({ limit, offset, search }) {
  const searchCols = ['discord_id', 'reason', 'ip_address'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  const where = searchSql ? `WHERE ${searchSql}` : '';
  const sql = `
    SELECT id, discord_id, reason, ip_address, created_at
    FROM failed_logins
    ${where}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM failed_logins ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  // we keep discord_id as username in normalization
  return { rows, total };
}

function getSystemLogs({ limit, offset, search }) {
  const searchCols = ['category', 'payload'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  const where = searchSql ? `WHERE ${searchSql}` : '';
  const sql = `
    SELECT id, category, payload, created_at
    FROM system_logs
    ${where}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM system_logs ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  return { rows, total };
}

function getWarboardLogs({ limit, offset, search }) {
  const searchCols = ['action', 'details', 'actor_name', 'target_name'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  const where = searchSql ? `WHERE ${searchSql}` : '';
  const sql = `
    SELECT id, building_id, action, actor_id, actor_name, actor_avatar,
           target_id, target_name, details, created_at, is_undo
    FROM warboard_logs
    ${where}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM warboard_logs ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  return { rows, total };
}

function getDmHistory({ limit, offset, search }) {
  const searchCols = ['discord_user_id', 'message_content'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  const where = searchSql ? `WHERE ${searchSql}` : '';
  const sql = `
    SELECT id, discord_user_id, dm_channel_id, discord_message_id,
           template_id, message_content, sent_by, sent_at, deleted_at, delete_status
    FROM warboard_dm_history
    ${where}
    ORDER BY sent_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM warboard_dm_history ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  return { rows, total };
}

function getFlagCalls({ limit, offset, search }) {
  const searchCols = ['a.action', 'a.details'];
  const { sql: searchSql, params: searchParams } = buildSearchClause(searchCols, search);
  let where = `a.target_type = 'flag_call'`;
  if (searchSql) where += ` AND ${searchSql}`;
  const sql = `
    SELECT a.*, u.username
    FROM audit_logs a
    LEFT JOIN users u ON a.actor_id = u.id
    WHERE ${where}
    ORDER BY a.created_at DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) as total FROM audit_logs a WHERE ${where}`;
  const rows = db.prepare(sql).all(...searchParams, limit, offset);
  const total = db.prepare(countSql).get(...searchParams)?.total || 0;
  return { rows, total };
}

// ------------------------------------------------------------------
// Main route handler
// ------------------------------------------------------------------
router.get('/', requirePermission('console_access'), (req, res) => {
  try {
    const {
      type,
      page = 1,
      limit = 100,
      q: search
    } = req.query;

    const parsedPage = parseInt(page, 10) || 1;
    const parsedLimit = Math.min(parseInt(limit, 10) || 100, 200); // cap at 200 to avoid overload
    const offset = (parsedPage - 1) * parsedLimit;

    // Default: console + API errors (for backward compatibility)
    if (!type) {
      const consoleRes = getConsoleLogs({ limit: parsedLimit, offset, search });
      const apiRes = getApiLogs({ limit: parsedLimit, offset, search, errorsOnly: true });
      const combined = [
        ...consoleRes.rows.map(r => normalizeLog(r, 'console')),
        ...apiRes.rows.map(r => normalizeLog(r, 'api-error'))
      ];
      combined.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const total = consoleRes.total + apiRes.total;
      return res.json({ logs: combined.slice(0, parsedLimit), total, page: parsedPage, limit: parsedLimit });
    }

    // Map type to query function and source name
    const sourceMap = {
      all: null, // special
      console: [getConsoleLogs, 'console'],
      api: [getApiLogs, 'api'],           // all API logs
      'api-errors': [getApiLogs, 'api-error'], // only errors (>=400)
      audit: [getAuditLogs, 'audit'],
      guild: [getGuildLogs, 'guild'],
      roles: [getRoleLogs, 'roles'],
      owner: [getOwnerLogs, 'owner'],
      'failed-login': [getFailedLogins, 'failed-login'],
      system: [getSystemLogs, 'system'],
      warboard: [getWarboardLogs, 'warboard'],
      dm: [getDmHistory, 'dm'],
      flags: [getFlagCalls, 'flags'],
    };

    if (type === 'all') {
      // Fetch from all sources (except 'all' itself)
      const allSources = Object.keys(sourceMap).filter(k => k !== 'all');
      const allLogs = [];
      let totalCount = 0;
      for (const src of allSources) {
        const [fn, name] = sourceMap[src];
        // For 'all', we ignore pagination on each and just fetch up to limit+offset from each
        // Actually, to keep performance, we fetch the same limit+offset from each and then merge.
        // But requirement: return up to 100 newest overall.
        // We'll fetch only the needed amount: we need total at most limit (default 100).
        // So we can fetch (limit) from each and then combine, sort, take limit.
        // But we also need total count? We'll return total as sum of each total.
        const res = fn({ limit: parsedLimit, offset: 0, search }); // offset 0 to get latest
        totalCount += res.total;
        allLogs.push(...res.rows.map(r => normalizeLog(r, name)));
      }
      allLogs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const sliced = allLogs.slice(0, parsedLimit);
      return res.json({ logs: sliced, total: totalCount, page: parsedPage, limit: parsedLimit });
    }

    // Single source
    if (!sourceMap[type]) {
      return res.status(400).json({ error: 'Unknown console filter.' });
    }

    const [fn, sourceName] = sourceMap[type];
    let queryOptions = { limit: parsedLimit, offset, search };
    // Special handling for api-errors: errorsOnly flag
    if (type === 'api-errors') {
      queryOptions.errorsOnly = true;
    }
    const result = fn(queryOptions);
    const normalized = result.rows.map(r => normalizeLog(r, sourceName));
    return res.json({
      logs: normalized,
      total: result.total,
      page: parsedPage,
      limit: parsedLimit
    });

  } catch (err) {
    console.error('[API /console] Error:', err);
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

module.exports = router;