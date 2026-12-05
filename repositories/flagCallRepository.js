const { db } = require('../db');  // Correct: one level up to root

class FlagCallRepository {
  // ---- Messages ----
  getMessages(includeDeleted = false) {
    const sql = includeDeleted
      ? 'SELECT * FROM warboard_flag_messages ORDER BY display_order ASC, created_at ASC'
      : 'SELECT * FROM warboard_flag_messages WHERE deleted = 0 ORDER BY display_order ASC, created_at ASC';
    return db.prepare(sql).all();
  }

  getMessage(id, includeDeleted = false) {
    const sql = includeDeleted
      ? 'SELECT * FROM warboard_flag_messages WHERE id = ?'
      : 'SELECT * FROM warboard_flag_messages WHERE id = ? AND deleted = 0';
    return db.prepare(sql).get(id);
  }

  createMessage(data) {
    const stmt = db.prepare(`
      INSERT INTO warboard_flag_messages
        (id, title, description, footer, embed_color, channel_id, guild_id, locked, display_order, created_by, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    stmt.run(
      data.id,
      data.title,
      data.description,
      data.footer,
      data.embed_color,
      data.channel_id,
      data.guild_id,
      data.locked,
      data.display_order,
      data.created_by
    );
    db.prepare(`INSERT INTO warboard_flag_runtime (message_id, sync_status) VALUES (?, 'ok')`).run(data.id);
    return this.getMessage(data.id);
  }

  updateMessage(id, data) {
    const fields = [];
    const values = [];
    for (const [key, val] of Object.entries(data)) {
      if (key === 'id' || key === 'deleted') continue;
      fields.push(`${key} = ?`);
      values.push(val);
    }
    if (fields.length === 0) return null;
    fields.push('version = version + 1');
    const currentVersion = this.getMessage(id, true)?.version || 0;
    const sqlValues = [...values, id, currentVersion];
    const result = db.prepare(`
      UPDATE warboard_flag_messages
      SET ${fields.join(', ')}, updated_at = datetime('now')
      WHERE id = ? AND version = ?
    `).run(...sqlValues);
    if (result.changes === 0) throw new Error('Optimistic lock failed');
    return this.getMessage(id, true);
  }

  deleteMessage(id, hard = false) {
    if (hard) {
      db.prepare('DELETE FROM warboard_flag_votes WHERE message_id = ?').run(id);
      db.prepare('DELETE FROM warboard_flag_buttons WHERE message_id = ?').run(id);
      db.prepare('DELETE FROM warboard_flag_runtime WHERE message_id = ?').run(id);
      db.prepare('DELETE FROM warboard_flag_messages WHERE id = ?').run(id);
    } else {
      db.prepare('UPDATE warboard_flag_messages SET deleted = 1, updated_at = datetime(\'now\') WHERE id = ?').run(id);
      db.prepare('UPDATE warboard_flag_votes SET deleted = 1 WHERE message_id = ?').run(id);
      db.prepare('UPDATE warboard_flag_buttons SET archived = 1, archived_by_deletion = 1 WHERE message_id = ?').run(id);
    }
  }

  restoreMessage(id) {
    db.prepare('UPDATE warboard_flag_messages SET deleted = 0, updated_at = datetime(\'now\') WHERE id = ?').run(id);
    db.prepare(`
      UPDATE warboard_flag_votes SET deleted = 0
      WHERE message_id = ?
        AND button_id IN (SELECT id FROM warboard_flag_buttons WHERE message_id = ? AND deleted = 0)
    `).run(id, id);
    db.prepare('UPDATE warboard_flag_buttons SET archived = 0, archived_by_deletion = 0 WHERE message_id = ? AND archived_by_deletion = 1').run(id);
    return this.getMessage(id);
  }

  reorderMessages(messageIds) {
    const stmt = db.prepare(`UPDATE warboard_flag_messages SET display_order = ? WHERE id = ? AND deleted = 0`);
    const tx = db.transaction((ids) => {
      for (let i = 0; i < ids.length; i++) {
        stmt.run(i, ids[i]);
      }
    });
    tx(messageIds);
  }

  // ---- Runtime ----
  getRuntime(messageId) {
    return db.prepare('SELECT * FROM warboard_flag_runtime WHERE message_id = ?').get(messageId);
  }

  setRuntimeDiscordMessageId(messageId, discordMessageId) {
    db.prepare(`
      UPDATE warboard_flag_runtime
      SET discord_message_id = ?,
          last_sync = datetime('now'),
          sync_status = 'ok',
          last_error = NULL
      WHERE message_id = ?
    `).run(discordMessageId, messageId);
  }

  setRuntimeError(messageId, error) {
    db.prepare(`
      UPDATE warboard_flag_runtime
      SET sync_status = 'error',
          last_error = ?,
          last_sync = datetime('now')
      WHERE message_id = ?
    `).run(error, messageId);
  }

  // ---- Buttons ----
  getButtons(messageId, includeArchived = false, includeDeleted = false) {
    let sql = 'SELECT * FROM warboard_flag_buttons WHERE message_id = ?';
    if (!includeArchived) sql += ' AND archived = 0';
    if (!includeDeleted) sql += ' AND deleted = 0';
    sql += ' ORDER BY display_order ASC, created_at ASC';
    return db.prepare(sql).all(messageId);
  }

  getButton(id, includeArchived = false, includeDeleted = false) {
    let sql = 'SELECT * FROM warboard_flag_buttons WHERE id = ?';
    if (!includeArchived) sql += ' AND archived = 0';
    if (!includeDeleted) sql += ' AND deleted = 0';
    return db.prepare(sql).get(id);
  }

  createButton(data) {
    const stmt = db.prepare(`
      INSERT INTO warboard_flag_buttons
        (id, message_id, label, emoji, style, value, custom_id, display_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(data.id, data.message_id, data.label, data.emoji, data.style, data.value, data.custom_id, data.display_order);
    return this.getButton(data.id);
  }

  updateButton(id, data) {
    const fields = [];
    const values = [];
    for (const [key, val] of Object.entries(data)) {
      if (key === 'id' || key === 'message_id' || key === 'archived' || key === 'deleted') continue;
      fields.push(`${key} = ?`);
      values.push(val);
    }
    if (fields.length === 0) return this.getButton(id, true, true);
    values.push(id);
    db.prepare(`UPDATE warboard_flag_buttons SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.getButton(id, true, true);
  }

  archiveButton(id) {
    db.prepare('UPDATE warboard_flag_buttons SET archived = 1 WHERE id = ?').run(id);
  }

  deleteButton(id) {
    db.prepare('UPDATE warboard_flag_buttons SET deleted = 1 WHERE id = ?').run(id);
    db.prepare('UPDATE warboard_flag_votes SET deleted = 1 WHERE button_id = ?').run(id);
  }

  reorderButtons(messageId, buttonIds) {
    for (let i = 0; i < buttonIds.length; i++) {
      db.prepare(`UPDATE warboard_flag_buttons SET display_order = ? WHERE id = ? AND message_id = ? AND deleted = 0`).run(i, buttonIds[i], messageId);
    }
  }

  // ---- Votes ----
  getVotes(messageId, includeDeleted = false) {
    const sql = includeDeleted
      ? 'SELECT * FROM warboard_flag_votes WHERE message_id = ? ORDER BY submitted_at DESC'
      : 'SELECT * FROM warboard_flag_votes WHERE message_id = ? AND deleted = 0 ORDER BY submitted_at DESC';
    return db.prepare(sql).all(messageId);
  }

  getVoteCounts(messageId) {
    const votes = db.prepare(`
      SELECT button_id, COUNT(*) as cnt
      FROM warboard_flag_votes
      WHERE message_id = ? AND deleted = 0
      GROUP BY button_id
    `).all(messageId);
    const counts = {};
    for (const v of votes) counts[v.button_id] = v.cnt;
    const total = votes.reduce((sum, v) => sum + v.cnt, 0);
    return { counts, total };
  }

  getVoteForUser(messageId, discordId) {
    return db.prepare(`
      SELECT * FROM warboard_flag_votes
      WHERE message_id = ? AND discord_id = ? AND deleted = 0
    `).get(messageId, discordId);
  }

  upsertVote(messageId, buttonId, discordId, username, avatar) {
    try {
      db.prepare(`
        INSERT INTO warboard_flag_votes (message_id, button_id, discord_id, username, avatar)
        VALUES (?, ?, ?, ?, ?)
      `).run(messageId, buttonId, discordId, username, avatar);
    } catch (err) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        db.prepare(`
          UPDATE warboard_flag_votes
          SET button_id = ?, edited_by = ?, edited_at = datetime('now')
          WHERE message_id = ? AND discord_id = ?
        `).run(buttonId, username, messageId, discordId);
      } else {
        throw err;
      }
    }
    return this.getVoteForUser(messageId, discordId);
  }

  deleteVote(voteId) {
    db.prepare('UPDATE warboard_flag_votes SET deleted = 1 WHERE id = ?').run(voteId);
  }

  clearVotes(messageId, hard = false) {
    if (hard) {
      db.prepare('DELETE FROM warboard_flag_votes WHERE message_id = ?').run(messageId);
    } else {
      db.prepare('UPDATE warboard_flag_votes SET deleted = 1 WHERE message_id = ?').run(messageId);
    }
  }

  // ---- Settings ----
  getSettings() {
    let s = db.prepare('SELECT * FROM warboard_flag_settings WHERE id = 1').get();
    if (!s) {
      db.prepare('INSERT INTO warboard_flag_settings (id, default_channel_id) VALUES (1, NULL)').run();
      s = db.prepare('SELECT * FROM warboard_flag_settings WHERE id = 1').get();
    }
    return s;
  }

  updateSettings(data) {
    const fields = [];
    const values = [];
    for (const [key, val] of Object.entries(data)) {
      if (key === 'id') continue;
      fields.push(`${key} = ?`);
      values.push(val);
    }
    if (fields.length === 0) return;
    values.push(1);
    db.prepare(`UPDATE warboard_flag_settings SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...values);
  }
}

module.exports = new FlagCallRepository();