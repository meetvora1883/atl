const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const ACCESS_TOKEN_TTL = process.env.ACCESS_TOKEN_TTL || '1d';
// Default refresh token lifetime (days) – used when no specific value is passed.
const REFRESH_TOKEN_TTL_DAYS = parseInt(process.env.SESSION_DAYS, 10) || 30;
const REMEMBER_TOKEN_TTL_DAYS = parseInt(process.env.SESSION_REMEMBER_DAYS, 10) || 90;

function parseTtlMs(ttl) {
  if (typeof ttl === 'number') return ttl * 1000;
  const m = String(ttl || '').trim().match(/^(\d+)\s*([smhd])$/i);
  if (!m) return 24 * 60 * 60 * 1000;
  const n = parseInt(m[1], 10);
  const unit = m[2].toLowerCase();
  const mult = unit === 's' ? 1000 : unit === 'm' ? 60000 : unit === 'h' ? 3600000 : 86400000;
  return n * mult;
}
const ACCESS_TOKEN_MAX_AGE_MS = parseTtlMs(ACCESS_TOKEN_TTL);

/**
 * Sign a new JWT access token.
 */
function signAccessToken(user) {
  console.log('Signing access token. TTL =', ACCESS_TOKEN_TTL);
  return jwt.sign(
    { sub: user.id, discord_id: user.discord_id, username: user.username },
    process.env.JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_TTL }
  );
}

/**
 * Verify and decode an access token.
 * If the token has expired, we still decode it to read its claims (exp, sub, etc.).
 * Returns { payload, expired }.
 * If the token is malformed, payload will be null.
 */
function verifyAccessToken(token) {
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    return { payload, expired: false };
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      // Token expired – decode it without verifying the signature
      const decoded = jwt.decode(token);
      if (!decoded) {
        // Malformed token – cannot decode
        return { payload: null, expired: true };
      }
      return { payload: decoded, expired: true };
    }
    // Other errors (malformed, invalid signature, etc.)
    return { payload: null, expired: false };
  }
}

/**
 * Generate a new refresh token (raw + SHA-256 hash + expiry date).
 * @param {number} days – number of days until expiry (default: 30)
 */
function generateRefreshToken(days = REFRESH_TOKEN_TTL_DAYS) {
  const raw = crypto.randomBytes(64).toString('hex');
  const hash = hashToken(raw);
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
  return { raw, hash, expiresAt };
}

function hashToken(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

module.exports = {
  signAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  hashToken,
  ACCESS_TOKEN_TTL,
  ACCESS_TOKEN_MAX_AGE_MS,
  REFRESH_TOKEN_TTL_DAYS,
  REMEMBER_TOKEN_TTL_DAYS,
};