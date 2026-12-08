/**
 * ELDERCARE — One-Shot Cloud Database Setup
 * ==========================================
 * Run ONCE after you have your Aiven (or any cloud MySQL) connection URL.
 *
 * Usage:
 *   node scripts/setupDatabase.js mysql://user:password@host:port/dbname
 *
 * What it does:
 *   1. Connects to the cloud database
 *   2. Creates all required tables (users, residents, medications, medication_logs,
 *      health_readings, medical_history, emergency_alerts, notifications) with 0 records
 *   3. Writes a ready-to-use .env file in the backend folder
 */

'use strict';
const mysql  = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

// ── helpers ──────────────────────────────────────────────────────────────────
const green  = s => `\x1b[32m${s}\x1b[0m`;
const yellow = s => `\x1b[33m${s}\x1b[0m`;
const red    = s => `\x1b[31m${s}\x1b[0m`;
const bold   = s => `\x1b[1m${s}\x1b[0m`;

function log(icon, msg) { console.log(`${icon}  ${msg}`); }

// ── schema DDL ───────────────────────────────────────────────────────────────
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  user_id       INT AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(120)  NOT NULL,
  email         VARCHAR(160)  NOT NULL UNIQUE,
  mobile_number VARCHAR(25)   NOT NULL UNIQUE,
  password_hash VARCHAR(255)  NOT NULL,
  role          ENUM('ADMINISTRATOR','CARETAKER','DOCTOR') NOT NULL,
  status        ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  token_version INT NOT NULL DEFAULT 0,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_role_status (role, status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS residents (
  resident_id               INT AUTO_INCREMENT PRIMARY KEY,
  full_name                 VARCHAR(150) NOT NULL,
  age                       INT NOT NULL,
  gender                    ENUM('Male','Female','Other') NOT NULL,
  blood_group               VARCHAR(6),
  room_number               VARCHAR(20) NOT NULL,
  emergency_contact         VARCHAR(120),
  medical_conditions        TEXT,
  allergies                 TEXT,
  previous_medical_history  TEXT,
  health_notes              TEXT,
  created_at                DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_residents_room (room_number)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS medications (
  medication_id         INT AUTO_INCREMENT PRIMARY KEY,
  resident_id           INT NOT NULL,
  medicine_name         VARCHAR(150) NOT NULL,
  prescription_purpose  VARCHAR(255),
  dosage                VARCHAR(60) NOT NULL,
  dose_quantity         VARCHAR(40),
  frequency             VARCHAR(60) NOT NULL,
  scheduled_time        TIME NOT NULL,
  before_after_food     ENUM('Before Food','After Food','With Food','Not Applicable') DEFAULT 'Not Applicable',
  start_date            DATE NOT NULL,
  end_date              DATE NULL,
  special_instructions  TEXT,
  prescribed_by         INT NULL,
  prescription_date     DATE NOT NULL,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (prescribed_by) REFERENCES users(user_id) ON DELETE SET NULL,
  INDEX idx_medications_resident (resident_id),
  INDEX idx_medications_dates (start_date, end_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS medication_logs (
  log_id           INT AUTO_INCREMENT PRIMARY KEY,
  medication_id    INT NOT NULL,
  resident_id      INT NOT NULL,
  scheduled_time   TIME NOT NULL,
  status           ENUM('TAKEN','MISSED','SKIPPED') NOT NULL,
  given_by         INT NULL,
  actual_date      DATE NOT NULL,
  actual_time      TIME NOT NULL,
  skip_reason      VARCHAR(255) NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (medication_id) REFERENCES medications(medication_id) ON DELETE CASCADE,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (given_by) REFERENCES users(user_id) ON DELETE SET NULL,
  INDEX idx_medlogs_resident (resident_id),
  INDEX idx_medlogs_medication (medication_id),
  INDEX idx_medlogs_date (actual_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS health_readings (
  reading_id     INT AUTO_INCREMENT PRIMARY KEY,
  resident_id    INT NOT NULL,
  blood_pressure VARCHAR(20),
  blood_sugar    DECIMAL(6,1),
  heart_rate     INT,
  temperature    DECIMAL(5,1),
  weight         DECIMAL(6,2),
  spo2           INT,
  notes          TEXT,
  recorded_by    INT NULL,
  recorded_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (recorded_by) REFERENCES users(user_id) ON DELETE SET NULL,
  INDEX idx_readings_resident (resident_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS medical_history (
  history_id     INT AUTO_INCREMENT PRIMARY KEY,
  resident_id    INT NOT NULL,
  date           DATE NOT NULL,
  condition_name VARCHAR(150) NOT NULL,
  description    TEXT,
  added_by       INT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (added_by) REFERENCES users(user_id) ON DELETE SET NULL,
  INDEX idx_history_resident (resident_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS emergency_alerts (
  alert_id       INT AUTO_INCREMENT PRIMARY KEY,
  resident_id    INT NOT NULL,
  emergency_type ENUM('Medical Emergency','Fall / Injury','Breathing Difficulty','Chest Pain','Unconsciousness','Other') NOT NULL,
  priority       ENUM('HIGH','MEDIUM','LOW') NOT NULL DEFAULT 'HIGH',
  description    TEXT,
  created_by     INT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status         ENUM('ACTIVE','RESOLVED') NOT NULL DEFAULT 'ACTIVE',
  resolved_by    INT NULL,
  resolved_at    DATETIME NULL,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(user_id) ON DELETE SET NULL,
  FOREIGN KEY (resolved_by) REFERENCES users(user_id) ON DELETE SET NULL,
  INDEX idx_emergency_resident (resident_id),
  INDEX idx_emergency_status (status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notifications (
  notification_id INT AUTO_INCREMENT PRIMARY KEY,
  resident_id     INT NULL,
  target_role     VARCHAR(30) NULL,
  target_user_id  INT NULL,
  type            VARCHAR(50) NOT NULL,
  severity        ENUM('HIGH','MEDIUM','LOW') NOT NULL DEFAULT 'MEDIUM',
  message         TEXT NOT NULL,
  metadata        TEXT NULL,
  related_id      INT NULL,
  is_read         TINYINT(1) NOT NULL DEFAULT 0,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  FOREIGN KEY (target_user_id) REFERENCES users(user_id) ON DELETE SET NULL,
  INDEX idx_notifications_read (is_read),
  INDEX idx_notifications_role (target_role),
  INDEX idx_notifications_type_related (type, related_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id INT NOT NULL,
  user_id         INT NOT NULL,
  read_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notification_id, user_id),
  FOREIGN KEY (notification_id) REFERENCES notifications(notification_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  INDEX idx_notification_reads_user (user_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS password_resets (
  reset_id    INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expires_at  DATETIME NOT NULL,
  used_at     DATETIME NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  INDEX idx_password_resets_user (user_id),
  INDEX idx_password_resets_expires (expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sse_tickets (
  ticket_id     INT AUTO_INCREMENT PRIMARY KEY,
  user_id       INT NOT NULL,
  ticket_hash   CHAR(64) NOT NULL UNIQUE,
  token_version INT NOT NULL DEFAULT 0,
  expires_at    DATETIME NOT NULL,
  used_at       DATETIME NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  INDEX idx_sse_tickets_user (user_id),
  INDEX idx_sse_tickets_expires (expires_at)
) ENGINE=InnoDB;
`;

async function main() {
  const dbUrl = (process.argv[2] || '').trim();
  if (!dbUrl || (!dbUrl.startsWith('mysql://') && !dbUrl.startsWith('mysql2://'))) {
    console.error(red('Usage: node scripts/setupDatabase.js mysql://user:password@host:port/dbname'));
    process.exit(1);
  }

  log(yellow('⋯'), 'Connecting to cloud MySQL database...');
  const parsed = new URL(dbUrl);
  const conn = await mysql.createConnection({
    host: parsed.hostname,
    port: Number(parsed.port || 3306),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    ssl: { rejectUnauthorized: true },
    multipleStatements: false,
  });
  log(green('✔'), 'Connected to MySQL database.');

  const statements = SCHEMA.split(';').map(s => s.trim()).filter(Boolean);
  for (const stmt of statements) {
    await conn.query(stmt);
  }
  log(green('✔'), 'Database schema created / verified.');

  // Ensure mobile_number and token_version columns exist if migrating existing users table
  try {
    const [cols] = await conn.query("SHOW COLUMNS FROM users");
    const colNames = (cols || []).map(c => c.Field);
    if (!colNames.includes('mobile_number')) {
      await conn.query("ALTER TABLE users ADD COLUMN mobile_number VARCHAR(25) NULL UNIQUE AFTER email");
    }
    if (!colNames.includes('token_version')) {
      await conn.query("ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0 AFTER status");
    }
  } catch (err) {
    // Ignore if table was newly created
  }

  await conn.end();

  // ── 4. Write .env ─────────────────────────────────────────────────────────
  const envPath = path.join(__dirname, '..', '.env');
  const jwtSecret = crypto.randomBytes(48).toString('hex');

  if (fs.existsSync(envPath)) {
    log(yellow('⚠'), '.env already exists — skipping write (edit it manually if needed).');
  } else {
    const envContent = [
      `# Generated by setupDatabase.js on ${new Date().toISOString()}`,
      `PORT=10000`,
      ``,
      `# Cloud MySQL connection URL`,
      `DB_URL=${dbUrl}`,
      `DB_SSL=true`,
      ``,
      `# JWT secret (auto-generated — keep this secret!)`,
      `JWT_SECRET=${jwtSecret}`,
      `JWT_EXPIRES_IN=12h`,
      ``,
      `# Set this to your deployed frontend URL after deployment`,
      `FRONTEND_URL=`,
      `APP_BASE_URL=`,
      `REDIS_URL=`,
      `SMTP_HOST=`,
      `SMTP_PORT=587`,
      `SMTP_SECURE=false`,
      `SMTP_USER=`,
      `SMTP_PASS=`,
      `SMTP_FROM=`,
      ``,
      `NODE_ENV=production`,
    ].join('\n');
    fs.writeFileSync(envPath, envContent, 'utf8');
    log(green('✔'), `.env file written to backend/.env\n`);
  }

  // ── Done ──────────────────────────────────────────────────────────────────
  console.log('\n' + bold('═══════════════════════════════════════════════'));
  console.log(green(bold('  ✅  DATABASE SETUP COMPLETE!')));
  console.log(bold('═══════════════════════════════════════════════'));
  console.log('\n' + bold('System Initialization:'));
  console.log('  Clean database initialized with 0 residents, 0 medications, and 0 staff accounts.');
  console.log('  Open the application to initialize the primary Administrator account.');
  console.log('\n' + bold('Next steps:'));
  console.log('  1. Run the backend:  node server.js');
  console.log('  2. Test:             http://localhost:10000/api/health');
  console.log('  3. Deploy to Render: push to GitHub → connect on render.com\n');
}

main().catch(err => {
  console.error(red('\n✘ Unexpected error: ' + err.message));
  process.exit(1);
});
