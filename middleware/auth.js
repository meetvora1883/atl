const { verifyAccessToken, signAccessToken, hashToken, ACCESS_TOKEN_MAX_AGE_MS } = require('../utils/tokens');
const { getUserById, getUserRoles, getUserPermissions, isOwner, getHighestRolePosition, getGlobalSettings, getSessionByRawToken } = require('../db');

function parseUtcDate(str) {
  if (!str) return new Date(0);
  const s = String(str).trim();
  if (s.includes('T') && s.endsWith('Z')) return new Date(s);
  return new Date(s.replace(' ', 'T') + 'Z');
}

function hydrateUser(user) {
  const roleData = getUserRoles.all(user.id);
  user.roles = roleData.map((r) => r.name);
  user.rolesFull = roleData;
  user.permissions = getUserPermissions.all(user.id).map((p) => p.name);
  user.isOwner = isOwner(user.id) || user.roles.includes('owner');
  user.highestRolePosition = getHighestRolePosition(user.id);
  return user;
}

function extractBearerToken(req) {
  const auth = req.headers && req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return null;
}

function loadUserFromToken(req, res) {
  const token = extractBearerToken(req) || (req.cookies && req.cookies.access_token);
  if (token) {
    const { payload, expired } = verifyAccessToken(token);
    if (payload && !expired) {
      const user = getUserById(payload.sub);
      if (!user) return { user: null, code: 'NO_USER' };
      if (user.banned) return { user: null, code: 'BANNED' };
      return { user: hydrateUser(user), code: null };
    }
  }

  // Fallback: seamlessly refresh access_token from valid refresh_token + session_id (cookies or headers)
  const rawRefresh = (req.cookies && req.cookies.refresh_token) || req.headers['x-refresh-token'];
  const sessionId = (req.cookies && req.cookies.session_id) || req.headers['x-session-id'];
  if (rawRefresh && sessionId) {
    const { session } = getSessionByRawToken(hashToken(rawRefresh));
    if (session && String(session.id) === String(sessionId) && !session.revoked_at && parseUtcDate(session.expires_at) >= new Date()) {
      const user = getUserById(session.user_id);
      if (!user) return { user: null, code: 'NO_USER' };
      if (user.banned) return { user: null, code: 'BANNED' };
      if (res && typeof res.cookie === 'function') {
        const newAccessToken = signAccessToken(user);
        res.cookie('access_token', newAccessToken, {
          httpOnly: true,
          secure: process.env.USE_SSL === 'true',
          sameSite: 'lax',
          path: '/',
          maxAge: ACCESS_TOKEN_MAX_AGE_MS,
        });
      }
      return { user: hydrateUser(user), code: null };
    }
  }

  return { user: null, code: token ? 'TOKEN_EXPIRED' : 'NO_TOKEN' };
}

function attachUser(req, res, next) {
  const { user } = loadUserFromToken(req, res);
  req.user = user;
  res.locals.user = user || null;
  
  // Attach global settings (for meta tags & templates)
  const global = getGlobalSettings();
  res.locals.globalSettings = global;
  
  // Also attach user language (from settings table)
  if (user) {
    const settings = req.db ? req.db.prepare('SELECT language FROM settings WHERE user_id = ?').get(user.id) : null;
    res.locals.userLanguage = settings?.language || 'en';
  } else {
    res.locals.userLanguage = 'en';
  }

  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    const { user, code } = loadUserFromToken(req, res);
    req.user = user;
    res.locals.user = user || null;

    if (!user) {
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(401).json({ error: 'Not authenticated', code });
      }
      const base = res.locals.basePath || '';
      return res.redirect(code === 'BANNED' ? `${base}/?banned=1` : `${base}/?authRequired=1`);
    }
  }
  next();
}

module.exports = { attachUser, requireAuth, loadUserFromToken };