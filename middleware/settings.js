const { db } = require('../db');

function attachSettings(req, res, next) {
  if (!req.user) {
    res.locals.userSettings = {
      theme: 'dark',
      language: 'en',
      time_format: '24',
    };
    return next();
  }

  try {
    const row = db.prepare(`
      SELECT
        u.timezone,
        s.theme,
        s.language,
        s.time_format
      FROM users u
      LEFT JOIN settings s ON s.user_id = u.id
      WHERE u.id = ?
    `).get(req.user.id);

    if (row) {
      req.user.timezone = row.timezone || 'UTC';
      res.locals.user = req.user;
      res.locals.userSettings = {
        theme: row.theme || 'dark',
        language: row.language || 'en',
        time_format: row.time_format || '24',
      };
    } else {
      req.user.timezone = 'UTC';
      res.locals.user = req.user;
      res.locals.userSettings = {
        theme: 'dark',
        language: 'en',
        time_format: '24',
      };
    }
  } catch (err) {
    console.error('[Settings middleware] Error:', err);
    res.locals.userSettings = {
      theme: 'dark',
      language: 'en',
      time_format: '24',
    };
  }
  next();
}

module.exports = attachSettings;