/**
 * SQLite Database Adapter using sql.js
 * Provides a drop-in replacement for mysql2/promise pool.
 * Persists data to backend/database/eldercare.sqlite
 */

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');

const DB_FILE = path.join(__dirname, 'eldercare.sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  user_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  mobile_number TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS residents (
  resident_id               INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name                 TEXT NOT NULL,
  age                       INTEGER NOT NULL,
  gender                    TEXT NOT NULL,
  blood_group               TEXT,
  room_number               TEXT NOT NULL,
  emergency_contact         TEXT,
  medical_conditions        TEXT,
  allergies                 TEXT,
  previous_medical_history  TEXT,
  health_notes              TEXT,
  created_at                DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS medications (
  medication_id         INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id           INTEGER NOT NULL,
  medicine_name         TEXT NOT NULL,
  prescription_purpose  TEXT,
  dosage                TEXT NOT NULL,
  dose_quantity         TEXT,
  frequency             TEXT NOT NULL,
  scheduled_time        TEXT NOT NULL,
  before_after_food     TEXT DEFAULT 'Not Applicable',
  start_date            TEXT NOT NULL,
  end_date              TEXT NULL,
  special_instructions  TEXT,
  prescribed_by         INTEGER NULL,
  prescription_date     TEXT NOT NULL,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (prescribed_by) REFERENCES users(user_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS medication_logs (
  log_id           INTEGER PRIMARY KEY AUTOINCREMENT,
  medication_id    INTEGER NOT NULL,
  resident_id      INTEGER NOT NULL,
  scheduled_time   TEXT NOT NULL,
  status           TEXT NOT NULL,
  given_by         INTEGER NULL,
  actual_date      TEXT NOT NULL,
  actual_time      TEXT NOT NULL,
  skip_reason      TEXT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (medication_id) REFERENCES medications(medication_id) ON DELETE CASCADE,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (given_by) REFERENCES users(user_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS health_readings (
  reading_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id    INTEGER NOT NULL,
  blood_pressure TEXT,
  blood_sugar    REAL,
  heart_rate     INTEGER,
  temperature    REAL,
  weight         REAL,
  spo2           INTEGER,
  notes          TEXT,
  recorded_by    INTEGER NULL,
  recorded_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (recorded_by) REFERENCES users(user_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS medical_history (
  history_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id    INTEGER NOT NULL,
  date           TEXT NOT NULL,
  condition_name TEXT NOT NULL,
  description    TEXT,
  added_by       INTEGER NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (added_by) REFERENCES users(user_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS emergency_alerts (
  alert_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id    INTEGER NOT NULL,
  emergency_type TEXT NOT NULL,
  priority       TEXT NOT NULL DEFAULT 'HIGH',
  description    TEXT,
  created_by     INTEGER NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status         TEXT NOT NULL DEFAULT 'ACTIVE',
  resolved_by    INTEGER NULL,
  resolved_at    DATETIME NULL,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(user_id) ON DELETE SET NULL,
  FOREIGN KEY (resolved_by) REFERENCES users(user_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  notification_id INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id     INTEGER NULL,
  type            TEXT NOT NULL,
  severity        TEXT NOT NULL DEFAULT 'MEDIUM',
  message         TEXT NOT NULL,
  related_id      INTEGER NULL,
  is_read         INTEGER NOT NULL DEFAULT 0,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE
);
`;

let dbInstance = null;
let initPromise = null;

function saveDb(db) {
  try {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_FILE, buffer);
  } catch (err) {
    console.error('Error saving SQLite database to disk:', err);
  }
}

function registerSqlFunctions(db) {
  db.create_function('CURDATE', () => new Date().toISOString().slice(0, 10));
  db.create_function('NOW', () => new Date().toISOString().slice(0, 19).replace('T', ' '));
  db.create_function('UNIX_TIMESTAMP', () => Math.floor(Date.now() / 1000));
}

async function getDb() {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const SQL = await initSqlJs();
    let db;
    if (fs.existsSync(DB_FILE)) {
      try {
        const fileBuffer = fs.readFileSync(DB_FILE);
        db = new SQL.Database(fileBuffer);
      } catch (err) {
        console.warn('Could not read existing SQLite file, creating fresh database:', err.message);
        db = new SQL.Database();
      }
    } else {
      db = new SQL.Database();
    }

    // Register MySQL compatibility functions
    registerSqlFunctions(db);

    // Execute schema statements
    const stmts = SCHEMA.split(';').map(s => s.trim()).filter(Boolean);
    for (const s of stmts) {
      db.run(s);
    }

    // Auto-migrate users table if mobile_number column is missing in existing database
    try {
      const tableInfo = db.exec("PRAGMA table_info(users)");
      if (tableInfo.length && tableInfo[0].values) {
        const cols = tableInfo[0].values.map(c => c[1]);
        if (!cols.includes('mobile_number')) {
          db.run("ALTER TABLE users ADD COLUMN mobile_number TEXT;");
          db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_mobile ON users(mobile_number);");
        }
      }
    } catch (migErr) {
      console.warn('[Database] Users table migration check:', migErr.message);
    }

    // Note: No demo accounts, sample residents, or medications are pre-populated.
    // Fresh databases start with 0 residents, 0 medications, and 0 staff accounts.

    saveDb(db);
    dbInstance = db;
    return dbInstance;
  })();

  return initPromise;
}

function sanitizeParams(params) {
  if (!params || !Array.isArray(params)) return [];
  return params.map(p => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (p instanceof Date) return p.toISOString().slice(0, 19).replace('T', ' ');
    return p;
  });
}

async function query(sql, params = []) {
  const db = await getDb();
  const cleanSql = sql.trim()
    .replace(/\bCURDATE\(\)/gi, "DATE('now')")
    .replace(/\bNOW\(\)/gi, "DATETIME('now')");
  const upper = cleanSql.toUpperCase();
  const sanitized = sanitizeParams(params);

  // Check query type
  if (upper.startsWith('SELECT') || upper.startsWith('PRAGMA') || upper.startsWith('SHOW')) {
    const stmt = db.prepare(cleanSql);
    if (sanitized.length > 0) {
      stmt.bind(sanitized);
    }
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return [rows, []];
  }

  // INSERT query
  if (upper.startsWith('INSERT')) {
    db.run(cleanSql, sanitized);
    let insertId = 0;
    try {
      const idRes = db.exec('SELECT last_insert_rowid() AS id');
      if (idRes && idRes.length && idRes[0].values.length) {
        insertId = idRes[0].values[0][0];
      }
    } catch (_) {}
    const affectedRows = db.getRowsModified();
    saveDb(db);
    return [{ insertId, affectedRows }, []];
  }

  // UPDATE / DELETE / REPLACE
  if (upper.startsWith('UPDATE') || upper.startsWith('DELETE') || upper.startsWith('REPLACE')) {
    db.run(cleanSql, sanitized);
    const affectedRows = db.getRowsModified();
    saveDb(db);
    return [{ affectedRows }, []];
  }

  // Other queries (CREATE, DROP, etc.)
  db.run(cleanSql, sanitized);
  saveDb(db);
  return [{}, []];
}

const sqlitePool = {
  query,
  async getConnection() {
    return {
      ping: async () => true,
      release: () => {},
      query: (sql, params) => query(sql, params),
    };
  },
  async end() {
    if (dbInstance) {
      saveDb(dbInstance);
    }
  },
};

async function testConnection() {
  await getDb();
  return true;
}

module.exports = {
  pool: sqlitePool,
  testConnection,
  getDb,
};
