const express = require('express');
const router = express.Router();
const { db } = require('../../db');
const { requireAuth } = require('../../middleware/auth');
const { requirePermission } = require('../../middleware/roles');
const { getRoutes } = require('../../utils/routeScanner');
const relayClient = require('../../services/relayClient');
const { getSyncManifest } = require('./sync');
const pkg = require('../../package.json');

// ── PUBLIC: GET /api/system/branding ──
router.get('/branding', (req, res) => {
  res.json({
    serverName: process.env.SERVER_NAME || 'Castle Hunt',
    serverTagline: process.env.SERVER_TAGLINE || 'Tactical Command Center',
    primaryColor: process.env.APP_PRIMARY_COLOR || '#6366f1',
    githubOwner: process.env.GITHUB_OWNER || 'meetvora1883',
    githubRepo: process.env.GITHUB_REPO || 'atl',
    serverVersion: pkg.version || '1.0.0',
    dbSchemaVersion: '1.0.0',
    serverTime: new Date().toISOString(),
  });
});

// ── PUBLIC (safe status only): GET /api/system/relay-status ──
router.get('/relay-status', (req, res) => {
  res.json(relayClient.getStatus());
});

// ── AUTHENTICATED: GET /api/system/sync-manifest ──
router.get('/sync-manifest', requireAuth, (req, res) => {
  try {
    res.json(getSyncManifest(req.user.id));
  } catch (err) {
    console.error('[System] Sync manifest error:', err);
    res.status(500).json({ error: 'Failed to generate sync manifest' });
  }
});

// ── GET /api/system ──
router.get('/', requireAuth, requirePermission('manage_bot'), (req, res) => {
  try {
    const dbSize = db.prepare('PRAGMA page_count').get()?.page_count * 4096 || 0;
    const dbSizeMB = (dbSize / 1024 / 1024).toFixed(2);
    const uptimeSeconds = process.uptime();
    const uptimeStr = `${Math.floor(uptimeSeconds / 86400)}d ${Math.floor((uptimeSeconds % 86400) / 3600)}h ${Math.floor((uptimeSeconds % 3600) / 60)}m`;
    const mem = process.memoryUsage();
    const memUsageMB = (mem.rss / 1024 / 1024).toFixed(2);

    res.json({
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      uptime: uptimeStr,
      uptimeSeconds,
      memoryUsage: memUsageMB + ' MB',
      dbSize: dbSizeMB + ' MB',
      env: process.env.NODE_ENV || 'development',
      pid: process.pid,
      serverName: process.env.SERVER_NAME || 'Castle Hunt',
      relay: relayClient.getStatus(),
    });
  } catch (err) {
    console.error('System info error:', err);
    res.status(500).json({ error: 'Failed to get system info' });
  }
});

// ── GET /api/system/routes ──
router.get('/routes', requireAuth, requirePermission('console_access'), (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const data = getRoutes(forceRefresh);
    const { routes, errors } = data;

    const summary = {
      total: routes.length,
      GET: routes.filter(r => r.method === 'GET').length,
      POST: routes.filter(r => r.method === 'POST').length,
      PUT: routes.filter(r => r.method === 'PUT').length,
      PATCH: routes.filter(r => r.method === 'PATCH').length,
      DELETE: routes.filter(r => r.method === 'DELETE').length,
      OPTIONS: routes.filter(r => r.method === 'OPTIONS').length,
      protected: routes.filter(r => r.authRequired).length,
      public: routes.filter(r => !r.authRequired).length,
      files: [...new Set(routes.map(r => r.file))].length,
      folders: [...new Set(routes.map(r => r.folder))].length,
      errors: errors.length,
    };

    res.json({ total: routes.length, routes, summary, errors });
  } catch (err) {
    console.error('[System] Failed to scan routes:', err);
    res.status(500).json({ error: 'Failed to scan routes' });
  }
});

module.exports = router;
