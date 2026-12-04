// routes/api/commands.js
const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { db } = require('../../db');
const { requirePermission } = require('../../middleware/roles');

// ── Helper: Get all command definitions from the commands folder ──
function getCommandDefinitions() {
    const commandsPath = path.join(__dirname, '..', '..', 'commands');
    if (!fs.existsSync(commandsPath)) return [];
    const files = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));
    const commands = [];
    for (const file of files) {
        try {
            const cmd = require(path.join(commandsPath, file));
            if (cmd.data && cmd.data.name) {
                commands.push({
                    name: cmd.data.name,
                    description: cmd.data.description || 'No description',
                });
            }
        } catch (err) {
            console.warn(`[Commands] Failed to load ${file}:`, err.message);
        }
    }
    return commands;
}

// ── Seed the database with commands (run on startup) ──
function seedCommands() {
    const definitions = getCommandDefinitions();
    const stmt = db.prepare(`
        INSERT OR IGNORE INTO bot_commands (command_name, enabled)
        VALUES (?, 1)
    `);
    const updateStmt = db.prepare(`
        UPDATE bot_commands SET enabled = 1 WHERE command_name = ? AND enabled IS NULL
    `);
    for (const cmd of definitions) {
        stmt.run(cmd.name);
        updateStmt.run(cmd.name);
    }
    console.log(`[Commands] Seeded ${definitions.length} command(s)`);
}

// ── GET /api/commands ──
router.get('/', requirePermission('manage_bot'), (req, res) => {
    try {
        const definitions = getCommandDefinitions();
        const statuses = db.prepare('SELECT command_name, enabled FROM bot_commands').all();
        const statusMap = {};
        statuses.forEach(s => statusMap[s.command_name] = s.enabled === 1);

        const result = definitions.map(cmd => ({
            name: cmd.name,
            description: cmd.description,
            enabled: statusMap[cmd.name] !== undefined ? statusMap[cmd.name] : true,
        }));
        res.json(result);
    } catch (err) {
        console.error('[Commands] GET error:', err);
        res.status(500).json({ error: 'Failed to fetch commands' });
    }
});

// ── POST /api/commands/toggle ──
router.post('/toggle', requirePermission('manage_bot'), (req, res) => {
    try {
        const { command, enabled } = req.body;
        if (!command) return res.status(400).json({ error: 'Command name required' });
        const stmt = db.prepare(`
            INSERT INTO bot_commands (command_name, enabled)
            VALUES (?, ?)
            ON CONFLICT(command_name) DO UPDATE SET enabled = excluded.enabled, updated_at = datetime('now')
        `);
        stmt.run(command, enabled ? 1 : 0);
        res.json({ ok: true, command, enabled });
    } catch (err) {
        console.error('[Commands] Toggle error:', err);
        res.status(500).json({ error: 'Failed to toggle command' });
    }
});

module.exports = { router, seedCommands };