const express = require('express');
const passport = require('passport');
const { UAParser } = require('ua-parser-js');
const router = express.Router();

const {
  signAccessToken,
  generateRefreshToken,
  hashToken,
  verifyAccessToken,
  ACCESS_TOKEN_MAX_AGE_MS,
  REFRESH_TOKEN_TTL_DAYS,
  REMEMBER_TOKEN_TTL_DAYS,
} = require('../utils/tokens');
const {
  createSession,
  getSessionByRawToken,
  rotateSession,
  revokeSession,
  getUserById,
  recordFailedLogin,
  auditLog,
  consoleLog,
  db,
} = require('../db');

// NEW: IP location utilities
const { updateUserLocation, normalizeIP } = require('../utils/ip-lookup');

const COOKIE_BASE = {
  httpOnly: true,
  secure: process.env.USE_SSL === 'true',
  sameSite: 'lax',
  path: '/',
};

function parseUtcDate(str) {
  if (!str) return new Date(0);
  const s = String(str).trim();
  if (s.includes('T') && s.endsWith('Z')) return new Date(s);
  return new Date(s.replace(' ', 'T') + 'Z');
}

function deviceInfoFrom(req) {
  const parser = new UAParser(req.headers['user-agent'] || '');
  const result = parser.getResult();
  return {
    device_type: result.device.type || 'desktop',
    browser: [result.browser.name, result.browser.version].filter(Boolean).join(' ') || 'Unknown browser',
    os: [result.os.name, result.os.version].filter(Boolean).join(' ') || 'Unknown OS',
    user_agent: req.headers['user-agent'] || null,
    ip_address: req.ip, // raw IP (may include ::ffff:)
  };
}

/**
 * Set authentication cookies and create the session.
 * Also updates user location in the background.
 */
function setAuthCookies(res, user, req, remember) {
  // --- Revoke previous sessions ---
  const existingSessions = db.prepare(`
    SELECT id FROM sessions
    WHERE user_id = ? AND revoked_at IS NULL
  `).all(user.id);
  if (existingSessions.length > 0) {
    const ids = existingSessions.map(s => s.id);
    db.prepare(`
      UPDATE sessions SET revoked_at = datetime('now')
      WHERE id IN (${ids.map(() => '?').join(',')})
    `).run(...ids);
    console.log(`[Auth] Revoked ${ids.length} previous session(s) for user ${user.id}`);
  }

  // Determine refresh token lifetime
  const refreshDays = remember ? REMEMBER_TOKEN_TTL_DAYS : REFRESH_TOKEN_TTL_DAYS;
  const refreshMaxAge = refreshDays * 24 * 60 * 60 * 1000;

  // Create new session
  const accessToken = signAccessToken(user);
  const { raw, hash, expiresAt } = generateRefreshToken(refreshDays);
  const info = createSession.run({
    user_id: user.id,
    refresh_token_hash: hash,
    ...deviceInfoFrom(req),
    country: null,
    remember: remember ? 1 : 0,
    expires_at: expiresAt,
  });

  // Set cookies
  res.cookie('access_token', accessToken, { ...COOKIE_BASE, maxAge: ACCESS_TOKEN_MAX_AGE_MS });
  res.cookie('refresh_token', raw, { ...COOKIE_BASE, maxAge: refreshMaxAge });
  res.cookie('session_id', String(info.lastInsertRowid), { ...COOKIE_BASE, maxAge: refreshMaxAge });

  // ---- NEW: Update IP location asynchronously ----
  const rawIp = req.ip || req.socket.remoteAddress || req.connection.remoteAddress || '';
  const normalizedIp = normalizeIP(rawIp);
  if (normalizedIp) {
    // Fire-and-forget; errors are caught and logged inside updateUserLocation
    updateUserLocation(user.id, normalizedIp).catch(err =>
      console.error('[Auth] IP location update failed for user', user.id, err)
    );
  }

  return { accessToken, refreshToken: raw, sessionId: String(info.lastInsertRowid) };
}

// ── GET /auth/discord ──
router.get('/discord', (req, res, next) => {
  res.cookie('remember_pref', req.query.remember === '1' ? '1' : '0', { ...COOKIE_BASE, maxAge: 10 * 60 * 1000 });
  if (req.query.client === 'apk') {
    res.cookie('apk_client', '1', { ...COOKIE_BASE, maxAge: 10 * 60 * 1000 });
  } else if (req.query.prompt !== 'consent') {
    res.clearCookie('apk_client', COOKIE_BASE);
  }
  const promptMode = req.query.prompt === 'consent' ? 'consent' : 'none';
  passport.authenticate('discord', { session: false, prompt: promptMode })(req, res, next);
});

// ── GET /auth/discord/callback ──
router.get('/discord/callback', (req, res, next) => {
  console.log('[Discord callback] Query:', req.query);
  if (!req.query.code) {
    const error = req.query.error || 'missing_code';
    const base = res.locals.basePath || '';
    // If user hasn't authorized yet under prompt=none, fall back to consent screen once
    if (error === 'consent_required' || error === 'interaction_required') {
      const apkParam = req.cookies.apk_client === '1' ? '&client=apk' : '';
      return res.redirect(`${base}/auth/discord?prompt=consent${apkParam}`);
    }
    console.error('[Discord OAuth] Missing code. Query:', req.query);
    recordFailedLogin.run(null, `oauth_${error}`, req.ip);
    return res.redirect(`${base}/?login=failed&reason=` + encodeURIComponent(error));
  }

  passport.authenticate('discord', { session: false }, (err, user) => {
    if (err || !user) {
      const reason = err ? (err.message || String(err)) : 'oauth_denied';
      console.error('[Discord OAuth failure]', reason);
      if (err) console.error(err);
      recordFailedLogin.run(null, reason, req.ip);
      consoleLog('auth', 'Discord OAuth login failed', { ip: req.ip, reason });
      const base = res.locals.basePath || '';
      return res.redirect(`${base}/?login=failed`);
    }
    req.user = user;
    next();
  })(req, res, next);
}, (req, res) => {
  const remember = req.cookies.remember_pref === '1';
  const isApk = req.cookies.apk_client === '1';
  const issued = setAuthCookies(res, req.user, req, remember);
  res.clearCookie('remember_pref', COOKIE_BASE);
  res.clearCookie('apk_client', COOKIE_BASE);
  auditLog(req.user.id, 'login', 'user', req.user.id, { via: isApk ? 'discord-apk' : 'discord' }, req.ip);
  consoleLog('auth', `${req.user.username} logged in`, { userId: req.user.id, ip: req.ip });
  if (isApk) {
    const deepLink = `castlehunt://auth?access_token=${encodeURIComponent(issued.accessToken)}&refresh_token=${encodeURIComponent(issued.refreshToken)}&session_id=${encodeURIComponent(issued.sessionId)}&username=${encodeURIComponent(req.user.username || '')}`;
    return res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Returning to App</title><style>body{background:#050508;color:#f2efff;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px}.card{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:28px;max-width:360px}a{display:inline-block;margin-top:16px;padding:12px 22px;border-radius:12px;background:#6366f1;color:#fff;text-decoration:none;font-weight:700}</style></head><body><div class="card"><h2>Login Successful</h2><p>Returning to ${process.env.SERVER_NAME || 'Castle Hunt'}...</p><a href="${deepLink}">Open App</a></div><script>window.location.href=${JSON.stringify(deepLink)};</script></body></html>`);
  }
  const base = res.locals.basePath || '';
  res.redirect(`${base}/dashboard`);
});

// ── POST /auth/refresh ──
router.post('/refresh', (req, res) => {
  const rawToken = req.cookies.refresh_token || req.headers['x-refresh-token'] || (req.body && req.body.refreshToken);
  const sessionId = req.cookies.session_id || req.headers['x-session-id'] || (req.body && req.body.sessionId);
  if (!rawToken || !sessionId) {
    return res.status(401).json({ error: 'Missing refresh token', code: 'NO_TOKEN' });
  }

  const hash = hashToken(rawToken);
  const { session } = getSessionByRawToken(hash);

  if (!session || String(session.id) !== String(sessionId)) {
    return res.status(401).json({ error: 'Invalid or expired refresh token', code: 'INVALID_TOKEN' });
  }
  if (session.revoked_at) {
    return res.status(401).json({ error: 'Session revoked', code: 'REVOKED' });
  }
  if (parseUtcDate(session.expires_at) < new Date()) {
    return res.status(401).json({ error: 'Refresh token expired', code: 'EXPIRED' });
  }

  const user = getUserById(session.user_id);
  if (!user) {
    return res.status(401).json({ error: 'User not found', code: 'NO_USER' });
  }

  const refreshDays = session.remember ? REMEMBER_TOKEN_TTL_DAYS : REFRESH_TOKEN_TTL_DAYS;
  const refreshMaxAge = refreshDays * 24 * 60 * 60 * 1000;

  // Rotate refresh token
  const { raw, hash: newHash, expiresAt } = generateRefreshToken(refreshDays);
  rotateSession.run(newHash, expiresAt, session.id);

  // Issue new tokens
  const accessToken = signAccessToken(user);
  res.cookie('access_token', accessToken, { ...COOKIE_BASE, maxAge: ACCESS_TOKEN_MAX_AGE_MS });
  res.cookie('refresh_token', raw, { ...COOKIE_BASE, maxAge: refreshMaxAge });
  res.cookie('session_id', String(session.id), { ...COOKIE_BASE, maxAge: refreshMaxAge });

  const payload = verifyAccessToken(accessToken).payload;
  const expiresIn = payload ? Math.max(0, payload.exp - Math.floor(Date.now() / 1000)) : null;
  res.json({
    ok: true,
    expiresIn,
    accessToken,
    refreshToken: raw,
    sessionId: String(session.id),
  });
});

// ── GET /auth/status ──
router.get('/status', (req, res) => {
  try {
    const authHdr = req.headers && req.headers.authorization;
    const bearer = (typeof authHdr === 'string' && authHdr.startsWith('Bearer ')) ? authHdr.slice(7).trim() : null;
    const token = bearer || req.cookies.access_token;
    let payload = null;
    let expired = false;

    if (token) {
      const verified = verifyAccessToken(token);
      payload = verified.payload;
      expired = verified.expired;
    }

    if (!payload || expired) {
      const rawToken = req.cookies.refresh_token;
      const sessionId = req.cookies.session_id;
      if (rawToken && sessionId) {
        const hash = hashToken(rawToken);
        const { session } = getSessionByRawToken(hash);
        if (session && String(session.id) === String(sessionId) && !session.revoked_at && parseUtcDate(session.expires_at) >= new Date()) {
          const user = getUserById(session.user_id);
          if (user && !user.banned) {
            const newAccessToken = signAccessToken(user);
            res.cookie('access_token', newAccessToken, { ...COOKIE_BASE, maxAge: ACCESS_TOKEN_MAX_AGE_MS });
            const newPayload = verifyAccessToken(newAccessToken).payload;
            const now = Math.floor(Date.now() / 1000);
            const expiresInSeconds = Math.max(0, (newPayload?.exp || now) - now);
            return res.json({
              authenticated: true,
              refreshed: true,
              expiresIn: expiresInSeconds,
              expiresAt: newPayload?.exp ? new Date(newPayload.exp * 1000).toISOString() : null,
              userId: user.id,
              username: user.username || null,
            });
          }
        }
      }
      return res.json({ authenticated: false, expired: Boolean(expired) });
    }

    const now = Math.floor(Date.now() / 1000);
    const expiresInSeconds = Math.max(0, (payload.exp || now) - now);

    return res.json({
      authenticated: true,
      expiresIn: expiresInSeconds,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
      userId: payload.sub,
      username: payload.username || null,
    });
  } catch (err) {
    console.error('[Auth] Status error:', err);
    return res.json({ authenticated: false });
  }
});

// ── POST /auth/logout ──
router.post('/logout', (req, res) => {
  const sessionId = req.cookies.session_id;
  const token = req.cookies.access_token;
  const { payload } = token ? verifyAccessToken(token) : { payload: null };

  if (sessionId && payload) {
    revokeSession.run(sessionId, payload.sub);
    auditLog(payload.sub, 'logout', 'session', sessionId, null, req.ip);
  }

  res.clearCookie('access_token', COOKIE_BASE);
  res.clearCookie('refresh_token', COOKIE_BASE);
  res.clearCookie('session_id', COOKIE_BASE);
  const base = res.locals.basePath || '';
  res.redirect(`${base}/`);
});

module.exports = router;