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
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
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
  INDEX idx_medications_resident (resident_id)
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
  type            ENUM('MEDICINE_PENDING','MEDICINE_MISSED','MEDICINE_SKIPPED','ABNORMAL_READING','EMERGENCY_NEW','EMERGENCY_RESOLVED') NOT NULL,
  severity        ENUM('HIGH','MEDIUM','LOW') NOT NULL DEFAULT 'MEDIUM',
  message         VARCHAR(255) NOT NULL,
  related_id      INT NULL,
  is_read         TINYINT(1) NOT NULL DEFAULT 0,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resident_id) REFERENCES residents(resident_id) ON DELETE CASCADE,
  INDEX idx_notifications_read (is_read)
) ENGINE=InnoDB;
`;

  // Ensure mobile_number column exists if migrating existing users table
  try {
    const [cols] = await conn.query("SHOW COLUMNS FROM users LIKE 'mobile_number'");
    if (!cols || cols.length === 0) {
      await conn.query("ALTER TABLE users ADD COLUMN mobile_number VARCHAR(25) NULL UNIQUE AFTER email");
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
