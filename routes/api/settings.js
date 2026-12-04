const express = require('express');
const router = express.Router();
const { db, getGlobalSettings, updateGlobalSettings } = require('../../db');
const { requireAuth } = require('../../middleware/auth');
const { isValidTimezone } = require('../../utils/timezone');

const VALID_THEMES = new Set(['dark', 'light']);
const VALID_LANGUAGES = new Set(['en', 'hi', 'gu', 'ta', 'te', 'ru']);
const VALID_TIME_FORMATS = new Set(['12', '24']);
const VALID_DATE_STYLES = new Set(['full', 'long', 'medium', 'short']);
const VALID_TIME_STYLES = new Set(['full', 'long', 'medium', 'short']);

// Cache server settings statement
const getServerSettings = db.prepare(`
  SELECT maintenance_mode, maintenance_message
  FROM server_settings
  WHERE id = 1
`);

// GET /api/settings
router.get('/', requireAuth, (req, res) => {
  const userSettings = res.locals.userSettings || { theme: 'dark', language: 'en', time_format: '24' };
  const timezone = req.user?.timezone || 'UTC';

  const server = getServerSettings.get();
  const rawGlobal = getGlobalSettings();
  const global = {
    ...rawGlobal,
    maintenance_mode: !!server.maintenance_mode,
    maintenance_message: server.maintenance_message,
    dateStyle: rawGlobal.dateStyle || 'medium',
    timeStyle: rawGlobal.timeStyle || 'short',
  };

  res.json({
    theme: userSettings.theme,
    language: userSettings.language,
    timeFormat: userSettings.time_format,
    timezone,
    global,
  });
});

// PUT /api/settings
router.put('/', requireAuth, (req, res) => {
  // Validate request body
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  const { theme, language, timeFormat, timezone, global } = req.body;

  // Validate user-level settings
  if (theme && !VALID_THEMES.has(theme)) return res.status(400).json({ error: 'Invalid theme' });
  if (language && !VALID_LANGUAGES.has(language)) return res.status(400).json({ error: 'Invalid language' });
  if (timeFormat && !VALID_TIME_FORMATS.has(timeFormat)) return res.status(400).json({ error: 'Invalid time format' });
  if (timezone && !isValidTimezone(timezone)) return res.status(400).json({ error: 'Invalid timezone' });

  // Validate global settings object
  if (global !== undefined) {
    if (typeof global !== 'object' || global === null || Array.isArray(global)) {
      return res.status(400).json({ error: 'Invalid global settings' });
    }
    if (global.dateStyle && !VALID_DATE_STYLES.has(global.dateStyle)) {
      return res.status(400).json({ error: 'Invalid date style' });
    }
    if (global.timeStyle && !VALID_TIME_STYLES.has(global.timeStyle)) {
      return res.status(400).json({ error: 'Invalid time style' });
    }
  }

  // Check admin permissions for global updates
  const isAdmin = req.user.permissions?.includes('manage_bot') || req.user.permissions?.includes('owner_panel') || req.user.isOwner;
  if (global && !isAdmin) {
    return res.status(403).json({ error: 'Insufficient permissions to update global settings' });
  }

  // Use transaction for atomicity
  const tx = db.transaction(() => {
    // 1. User settings (theme, language, time_format)
    if (theme !== undefined || language !== undefined || timeFormat !== undefined) {
      const current = db.prepare('SELECT theme, language, time_format FROM settings WHERE user_id = ?').get(req.user.id) || {
        theme: 'dark',
        language: 'en',
        time_format: '24',
      };
      const mergedTheme = (theme !== undefined) ? theme : current.theme;
      const mergedLanguage = (language !== undefined) ? language : current.language;
      const mergedTimeFormat = (timeFormat !== undefined) ? timeFormat : current.time_format;

      db.prepare(`
        INSERT INTO settings (user_id, theme, language, time_format)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          theme = excluded.theme,
          language = excluded.language,
          time_format = excluded.time_format,
          updated_at = datetime('now')
      `).run(req.user.id, mergedTheme, mergedLanguage, mergedTimeFormat);
    }

    // 2. User timezone
    if (timezone) {
      db.prepare('UPDATE users SET timezone = ? WHERE id = ?').run(timezone, req.user.id);
    }

    // 3. Global settings (admin only)
    if (global && isAdmin) {
      updateGlobalSettings(global);
      if (global.maintenance_mode !== undefined) {
        db.prepare('UPDATE server_settings SET maintenance_mode = ? WHERE id = 1').run(global.maintenance_mode ? 1 : 0);
      }
      if (global.maintenance_message !== undefined) {
        db.prepare('UPDATE server_settings SET maintenance_message = ? WHERE id = 1').run(global.maintenance_message);
      }
    }
  });

  try {
    tx();
  } catch (err) {
    console.error('[Settings] Transaction failed:', err);
    return res.status(500).json({ error: 'Failed to update settings' });
  }

  // Fetch updated values
  const updatedUser = db.prepare('SELECT timezone FROM users WHERE id = ?').get(req.user.id);
  const updatedSettings = db.prepare('SELECT theme, language, time_format FROM settings WHERE user_id = ?').get(req.user.id) || {
    theme: 'dark',
    language: 'en',
    time_format: '24',
  };
  const server = getServerSettings.get();
  const rawGlobal = getGlobalSettings();
  const globalSettings = {
    ...rawGlobal,
    maintenance_mode: !!server.maintenance_mode,
    maintenance_message: server.maintenance_message,
    dateStyle: rawGlobal.dateStyle || 'medium',
    timeStyle: rawGlobal.timeStyle || 'short',
  };

  // Update in‑request copies
  req.user.timezone = updatedUser?.timezone || 'UTC';
  res.locals.userSettings = {
    theme: updatedSettings.theme,
    language: updatedSettings.language,
    time_format: updatedSettings.time_format,
  };

  res.json({
    theme: updatedSettings.theme,
    language: updatedSettings.language,
    timeFormat: updatedSettings.time_format,
    timezone: updatedUser?.timezone || 'UTC',
    global: globalSettings,
  });
});

module.exports = router;