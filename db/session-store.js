// db/session-store.js
// Zero-C++ express-session SQLite store using node:sqlite
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

module.exports = function createSQLiteStore(session) {
  const Store = session.Store;

  class NodeSQLiteStore extends Store {
    constructor(options = {}) {
      super(options);
      const dir = options.dir || __dirname;
      const dbName = options.db || 'sessions.sqlite';
      fs.mkdirSync(dir, { recursive: true });
      const dbPath = path.join(dir, dbName);

      this.db = new DatabaseSync(dbPath);
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS sessions (
          sid TEXT PRIMARY KEY,
          expired INTEGER NOT NULL,
          sess TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions(expired);
      `);
      this.ttlMs = (options.ttl || 30 * 24 * 60 * 60) * 1000;

      this._cleanupTimer = setInterval(() => {
        try {
          this.db.prepare('DELETE FROM sessions WHERE expired <= ?').run(Date.now());
        } catch (_) {}
      }, 15 * 60 * 1000);
      if (this._cleanupTimer.unref) this._cleanupTimer.unref();
    }

    _getExpires(sess) {
      if (sess && sess.cookie && sess.cookie.expires) {
        return new Date(sess.cookie.expires).getTime();
      }
      if (sess && sess.cookie && typeof sess.cookie.maxAge === 'number') {
        return Date.now() + sess.cookie.maxAge;
      }
      return Date.now() + this.ttlMs;
    }

    get(sid, cb) {
      try {
        const row = this.db.prepare('SELECT sess, expired FROM sessions WHERE sid = ?').get(sid);
        if (!row) return cb(null, null);
        if (Number(row.expired) <= Date.now()) {
          this.destroy(sid, () => cb(null, null));
          return;
        }
        return cb(null, JSON.parse(row.sess));
      } catch (err) {
        return cb(err);
      }
    }

    set(sid, sess, cb) {
      try {
        const expired = this._getExpires(sess);
        const json = JSON.stringify(sess);
        this.db.prepare(`
          INSERT INTO sessions (sid, expired, sess) VALUES (?, ?, ?)
          ON CONFLICT(sid) DO UPDATE SET expired = excluded.expired, sess = excluded.sess
        `).run(sid, expired, json);
        if (cb) cb(null);
      } catch (err) {
        if (cb) cb(err);
      }
    }

    destroy(sid, cb) {
      try {
        this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
        if (cb) cb(null);
      } catch (err) {
        if (cb) cb(err);
      }
    }

    touch(sid, sess, cb) {
      try {
        const expired = this._getExpires(sess);
        this.db.prepare('UPDATE sessions SET expired = ? WHERE sid = ?').run(expired, sid);
        if (cb) cb(null);
      } catch (err) {
        if (cb) cb(err);
      }
    }
  }

  return NodeSQLiteStore;
};
