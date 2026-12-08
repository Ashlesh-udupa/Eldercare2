/**
 * SQLite Database Adapter using sql.js
 * Provides a drop-in replacement for mysql2/promise pool.
 * Persists data to backend/database/eldercare.sqlite
 */

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');

const DB_FILE = process.env.SQLITE_DB_FILE || path.join(__dirname, 'eldercare.sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  user_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  mobile_number TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'ACTIVE',
  token_version INTEGER NOT NULL DEFAULT 0,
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
  target_role     TEXT NULL,
  target_user_id  INTEGER NULL,
  type            TEXT NOT NULL,
  severity        TEXT NOT NULL DEFAULT 'MEDIUM',
  message         TEXT NOT NULL,
  metadata        TEXT NULL,
  related_id      INTEGER NULL,
  is_read         INTEGER NOT NULL DEFAULT 0,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (target_user_id) REFERENCES users(user_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id INTEGER NOT NULL,
  user_id         INTEGER NOT NULL,
  read_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notification_id, user_id),
  FOREIGN KEY (notification_id) REFERENCES notifications(notification_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification_reads(user_id);

CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status);
CREATE INDEX IF NOT EXISTS idx_residents_room ON residents(room_number);
CREATE INDEX IF NOT EXISTS idx_medications_resident ON medications(resident_id);
CREATE INDEX IF NOT EXISTS idx_medications_dates ON medications(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_medlogs_resident ON medication_logs(resident_id);
CREATE INDEX IF NOT EXISTS idx_medlogs_medication ON medication_logs(medication_id);
CREATE INDEX IF NOT EXISTS idx_medlogs_date ON medication_logs(actual_date);
CREATE INDEX IF NOT EXISTS idx_readings_resident ON health_readings(resident_id);
CREATE INDEX IF NOT EXISTS idx_history_resident ON medical_history(resident_id);
CREATE INDEX IF NOT EXISTS idx_emergency_resident ON emergency_alerts(resident_id);
CREATE INDEX IF NOT EXISTS idx_emergency_status ON emergency_alerts(status);
CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_type_related ON notifications(type, related_id);

CREATE TABLE IF NOT EXISTS password_resets (
  reset_id    INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  DATETIME NOT NULL,
  used_at     DATETIME NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
CREATE INDEX IF NOT EXISTS idx_password_resets_expires ON password_resets(expires_at);

CREATE TABLE IF NOT EXISTS sse_tickets (
  ticket_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL,
  ticket_hash   TEXT NOT NULL UNIQUE,
  token_version INTEGER NOT NULL DEFAULT 0,
  expires_at    DATETIME NOT NULL,
  used_at       DATETIME NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sse_tickets_user ON sse_tickets(user_id);
CREATE INDEX IF NOT EXISTS idx_sse_tickets_expires ON sse_tickets(expires_at);
`;

let dbInstance = null;
let initPromise = null;
let inTransactionDepth = 0;

function saveDb(db) {
  if (inTransactionDepth > 0) return;
  try {
    const data = db.export();
    // sql.js db.export() re-initializes the underlying WASM sqlite3 handle and resets PRAGMA foreign_keys to 0.
    db.run("PRAGMA foreign_keys = ON;");
    const buffer = Buffer.from(data);
    const tmpFile = `${DB_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmpFile, buffer);
    try {
      fs.renameSync(tmpFile, DB_FILE);
    } catch (renameErr) {
      fs.writeFileSync(DB_FILE, buffer);
      try { fs.rmSync(tmpFile, { force: true }); } catch (_) {}
    }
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
      const stat = fs.statSync(DB_FILE);
      if (stat.size > 0) {
        try {
          const fileBuffer = fs.readFileSync(DB_FILE);
          db = new SQL.Database(fileBuffer);
        } catch (err) {
          throw new Error(`Failed to open existing SQLite database (${DB_FILE}): ${err.message}`);
        }
      } else {
        db = new SQL.Database();
      }
    } else {
      db = new SQL.Database();
    }

    // Enforce foreign key constraints and ON DELETE CASCADE / SET NULL
    db.run("PRAGMA foreign_keys = ON;");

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
        if (!cols.includes('token_version')) {
          db.run("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;");
        }
      }
    } catch (migErr) {
      console.warn('[Database] Users table migration check:', migErr.message);
    }

    // Auto-migrate notifications table for target_role, target_user_id, metadata
    try {
      const notifInfo = db.exec("PRAGMA table_info(notifications)");
      if (notifInfo.length && notifInfo[0].values) {
        const cols = notifInfo[0].values.map(c => c[1]);
        if (!cols.includes('target_role')) {
          db.run("ALTER TABLE notifications ADD COLUMN target_role TEXT;");
        }
        if (!cols.includes('target_user_id')) {
          db.run("ALTER TABLE notifications ADD COLUMN target_user_id INTEGER;");
        }
        if (!cols.includes('metadata')) {
          db.run("ALTER TABLE notifications ADD COLUMN metadata TEXT;");
        }
        db.run("CREATE INDEX IF NOT EXISTS idx_notifications_role ON notifications(target_role);");
      }
    } catch (migErr) {
      console.warn('[Database] Notifications table migration check:', migErr.message);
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
  db.run("PRAGMA foreign_keys = ON;");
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
    } catch (_) { }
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

  // Other queries (CREATE, DROP, BEGIN, COMMIT, ROLLBACK, etc.)
  db.run(cleanSql, sanitized);
  saveDb(db);
  return [{}, []];
}

const sqlitePool = {
  query,
  async getConnection() {
    const db = await getDb();
    db.run("PRAGMA foreign_keys = ON;");
    let txActive = false;
    return {
      ping: async () => true,
      release: () => {
        if (txActive) {
          try { db.run('ROLLBACK'); } catch (_) {}
          inTransactionDepth = Math.max(0, inTransactionDepth - 1);
          txActive = false;
        }
      },
      beginTransaction: async () => {
        db.run('PRAGMA foreign_keys = ON;');
        if (inTransactionDepth === 0) {
          db.run('BEGIN IMMEDIATE');
        } else {
          db.run(`SAVEPOINT sp_${inTransactionDepth}`);
        }
        inTransactionDepth += 1;
        txActive = true;
      },
      commit: async () => {
        if (!txActive) return;
        inTransactionDepth = Math.max(0, inTransactionDepth - 1);
        txActive = false;
        if (inTransactionDepth === 0) {
          db.run('COMMIT');
          saveDb(db);
        } else {
          db.run(`RELEASE SAVEPOINT sp_${inTransactionDepth}`);
        }
      },
      rollback: async () => {
        if (!txActive) return;
        inTransactionDepth = Math.max(0, inTransactionDepth - 1);
        txActive = false;
        if (inTransactionDepth === 0) {
          try { db.run('ROLLBACK'); } catch (_) {}
        } else {
          try { db.run(`ROLLBACK TO SAVEPOINT sp_${inTransactionDepth}`); } catch (_) {}
        }
      },
      query: (sql, params) => query(sql, params),
    };
  },
  async end() {
    if (dbInstance) {
      inTransactionDepth = 0;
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
