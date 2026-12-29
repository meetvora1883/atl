// db/sqlite-compat.js
// Zero-C++ drop-in wrapper over Node's built-in node:sqlite (DatabaseSync)
// matching the better-sqlite3 API used across the codebase.
const { DatabaseSync } = require('node:sqlite');

function toPlain(row) {
  if (row === undefined || row === null) return undefined;
  return Object.assign({}, row);
}

function normalizeArg(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v && typeof v === 'object' && !Buffer.isBuffer(v) && !(v instanceof Uint8Array)) {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (val === undefined) out[k] = null;
      else if (typeof val === 'boolean') out[k] = val ? 1 : 0;
      else out[k] = val;
    }
    return out;
  }
  return v;
}

class CompatStatement {
  constructor(stmt, sql) {
    this._stmt = stmt;
    this.source = sql;
    if (typeof this._stmt.setAllowUnknownNamedParameters === 'function') {
      this._stmt.setAllowUnknownNamedParameters(true);
    }
  }

  _bindArgs(args) {
    if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Buffer.isBuffer(args[0]) && !(args[0] instanceof Uint8Array) && !Array.isArray(args[0])) {
      return [normalizeArg(args[0])];
    }
    const flat = [];
    for (const a of args) {
      if (Array.isArray(a)) {
        for (const item of a) flat.push(normalizeArg(item));
      } else {
        flat.push(normalizeArg(a));
      }
    }
    return flat;
  }

  run(...args) {
    const res = this._stmt.run(...this._bindArgs(args));
    return {
      changes: Number(res.changes || 0),
      lastInsertRowid: typeof res.lastInsertRowid === 'bigint' ? Number(res.lastInsertRowid) : res.lastInsertRowid,
    };
  }

  get(...args) {
    return toPlain(this._stmt.get(...this._bindArgs(args)));
  }

  all(...args) {
    const rows = this._stmt.all(...this._bindArgs(args));
    return rows.map((r) => Object.assign({}, r));
  }
}

class CompatDatabase {
  constructor(filename, options = {}) {
    this._db = new DatabaseSync(filename, options);
  }

  pragma(str, opts = {}) {
    const stmt = this._db.prepare(`PRAGMA ${str}`);
    const rows = stmt.all().map((r) => Object.assign({}, r));
    if (opts && opts.simple) {
      if (!rows.length) return undefined;
      const vals = Object.values(rows[0]);
      return vals[0];
    }
    return rows;
  }

  exec(sql) {
    this._db.exec(sql);
    return this;
  }

  prepare(sql) {
    return new CompatStatement(this._db.prepare(sql), sql);
  }

  transaction(fn) {
    const self = this;
    return function (...args) {
      self._db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn(...args);
        self._db.exec('COMMIT');
        return result;
      } catch (err) {
        try { self._db.exec('ROLLBACK'); } catch (_) {}
        throw err;
      }
    };
  }

  close() {
    this._db.close();
  }
}

module.exports = CompatDatabase;
