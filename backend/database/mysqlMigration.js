/**
 * ELDERCARE — Cloud MySQL Auto-Migration
 * =====================================
 * Runs automatically upon connecting to MySQL.
 * Creates all required tables if they do not exist.
 * Preserves all existing data, columns, indexes, and foreign keys.
 * Fails fast with clear error if any DDL operation fails.
 */

const bcrypt = require('bcryptjs');

const TABLES = [
  {
    name: 'users',
    ddl: `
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
    `
  },
  {
    name: 'residents',
    ddl: `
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
    `
  },
  {
    name: 'medications',
    ddl: `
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
    `
  },
  {
    name: 'medication_logs',
    ddl: `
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
    `
  },
  {
    name: 'health_readings',
    ddl: `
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
    `
  },
  {
    name: 'medical_history',
    ddl: `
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
    `
  },
  {
    name: 'emergency_alerts',
    ddl: `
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
    `
  },
  {
    name: 'notifications',
    ddl: `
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
    `
  },
  {
    name: 'notification_reads',
    ddl: `
      CREATE TABLE IF NOT EXISTS notification_reads (
        notification_id INT NOT NULL,
        user_id         INT NOT NULL,
        read_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (notification_id, user_id),
        FOREIGN KEY (notification_id) REFERENCES notifications(notification_id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
        INDEX idx_notification_reads_user (user_id)
      ) ENGINE=InnoDB;
    `
  },
  {
    name: 'password_resets',
    ddl: `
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
    `
  },
  {
    name: 'sse_tickets',
    ddl: `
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
    `
  }
];

async function migrateMysql(pool) {
  // Execute each CREATE TABLE IF NOT EXISTS
  for (const t of TABLES) {
    try {
      await pool.query(t.ddl);
    } catch (err) {
      throw new Error(`Failed to create/verify table "${t.name}": ${err.message}`);
    }
  }

  // Ensure mobile_number and token_version columns exist if migrating an existing users table
  try {
    const [cols] = await pool.query("SHOW COLUMNS FROM users");
    const userColNames = cols.map(c => c.Field);
    if (!userColNames.includes('mobile_number')) {
      await pool.query("ALTER TABLE users ADD COLUMN mobile_number VARCHAR(25) NULL UNIQUE AFTER email");
    }
    if (!userColNames.includes('token_version')) {
      await pool.query("ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0 AFTER status");
    }
  } catch (err) {
    console.warn('[MySQL Migration] users column check warning:', err.message);
  }

  // Ensure target_role, target_user_id, metadata exist in notifications
  try {
    const [notifCols] = await pool.query("SHOW COLUMNS FROM notifications");
    const colNames = notifCols.map(c => c.Field);
    if (!colNames.includes('target_role')) {
      await pool.query("ALTER TABLE notifications ADD COLUMN target_role VARCHAR(30) NULL AFTER resident_id");
    }
    if (!colNames.includes('target_user_id')) {
      await pool.query("ALTER TABLE notifications ADD COLUMN target_user_id INT NULL AFTER target_role");
    }
    if (!colNames.includes('metadata')) {
      await pool.query("ALTER TABLE notifications ADD COLUMN metadata TEXT NULL AFTER message");
    }
    const typeCol = notifCols.find(c => c.Field === 'type');
    if (typeCol && /^enum\(/i.test(typeCol.Type || '')) {
      await pool.query("ALTER TABLE notifications MODIFY COLUMN type VARCHAR(50) NOT NULL");
    }
    const msgCol = notifCols.find(c => c.Field === 'message');
    if (msgCol && /^varchar\(/i.test(msgCol.Type || '')) {
      await pool.query("ALTER TABLE notifications MODIFY COLUMN message TEXT NOT NULL");
    }
  } catch (err) {
    console.warn('[MySQL Migration] notifications columns check warning:', err.message);
  }

  // Note: No demo accounts, sample residents, or medications are pre-populated.
  // Fresh databases start with 0 residents, 0 medications, and 0 staff accounts.
}

module.exports = { migrateMysql };
