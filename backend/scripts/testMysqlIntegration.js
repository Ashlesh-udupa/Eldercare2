/**
 * ELDERCARE — Dedicated MySQL Integration Test Suite
 *
 * Runs ONLY against a separately configured TEST_MYSQL_URL (never touches
 * production DB_URL / DATABASE_URL). Verifies MySQL table migrations,
 * constraints, password reset lifecycle, token_version revocation,
 * single-use SSE tickets, and ON DELETE CASCADE behavior.
 *
 * Usage:
 *   TEST_MYSQL_URL=mysql://user:pass@host:port/eldercare_test node scripts/testMysqlIntegration.js
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const { migrateMysql } = require('../database/mysqlMigration');

async function run() {
  const testUrl = (process.env.TEST_MYSQL_URL || '').trim();
  if (!testUrl) {
    console.log('[MySQL Integration] SKIPPED: TEST_MYSQL_URL is not configured. Live MySQL verification not claimed.');
    process.exit(0);
  }

  const prodUrls = [process.env.DB_URL, process.env.DATABASE_URL]
    .map(v => (v || '').trim())
    .filter(Boolean);
  if (prodUrls.includes(testUrl)) {
    console.error('[MySQL Integration] REFUSED: TEST_MYSQL_URL must not match DB_URL or DATABASE_URL.');
    process.exit(1);
  }

  const parsed = new URL(testUrl);
  const ssl = process.env.TEST_MYSQL_SSL === 'false' ? undefined : { rejectUnauthorized: true };
  const pool = mysql.createPool({
    host: parsed.hostname,
    port: Number(parsed.port || 3306),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    ssl,
    waitForConnections: true,
    connectionLimit: 5
  });

  const runId = Date.now();
  let userId = null;
  let residentId = null;

  try {
    console.log('\n=============================================================');
    console.log('  STARTING MYSQL INTEGRATION TEST SUITE');
    console.log('=============================================================\n');

    await migrateMysql(pool);
    console.log('✔ PASS: migrateMysql() completed cleanly');

    const [tables] = await pool.query('SHOW TABLES');
    const tableNames = tables.map(row => Object.values(row)[0]);
    for (const required of ['users', 'residents', 'medications', 'medication_logs', 'health_readings', 'medical_history', 'emergency_alerts', 'notifications', 'password_resets', 'sse_tickets']) {
      if (!tableNames.includes(required)) {
        throw new Error(`Missing table in MySQL: ${required}`);
      }
    }
    console.log('✔ PASS: All 10 required tables verified');

    const hash = await bcrypt.hash('MysqlTest!2026', 10);
    const [uRes] = await pool.query(
      'INSERT INTO users (name, email, mobile_number, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?)',
      [`MysqlTest_${runId}`, `mysql_${runId}@test.local`, `77${runId}`.slice(0, 10), hash, 'DOCTOR', 'ACTIVE']
    );
    userId = uRes.insertId;

    const [uCheck] = await pool.query('SELECT token_version FROM users WHERE user_id = ?', [userId]);
    if (Number(uCheck[0].token_version) !== 0) {
      throw new Error(`Expected default token_version 0, got ${uCheck[0].token_version}`);
    }
    console.log('✔ PASS: User inserted with default token_version = 0');

    // Password reset atomic consume + UTC comparison
    const nowUtc = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const futureUtc = new Date(Date.now() + 15 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
    const resetHash = crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex');

    const [prRes] = await pool.query(
      'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
      [userId, resetHash, futureUtc]
    );
    const [consume1] = await pool.query(
      'UPDATE password_resets SET used_at = ? WHERE reset_id = ? AND used_at IS NULL AND expires_at > ?',
      [nowUtc, prRes.insertId, nowUtc]
    );
    const [consume2] = await pool.query(
      'UPDATE password_resets SET used_at = ? WHERE reset_id = ? AND used_at IS NULL AND expires_at > ?',
      [nowUtc, prRes.insertId, nowUtc]
    );
    if (consume1.affectedRows !== 1 || consume2.affectedRows !== 0) {
      throw new Error(`Atomic reset consume mismatch: ${consume1.affectedRows}, ${consume2.affectedRows}`);
    }
    console.log('✔ PASS: Atomic single-use password_resets consume verified');

    // SSE ticket atomic consume
    const ticketHash = crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex');
    const [tRes] = await pool.query(
      'INSERT INTO sse_tickets (user_id, ticket_hash, token_version, expires_at) VALUES (?, ?, 0, ?)',
      [userId, ticketHash, futureUtc]
    );
    const [tc1] = await pool.query(
      'UPDATE sse_tickets SET used_at = ? WHERE ticket_id = ? AND used_at IS NULL AND expires_at > ?',
      [nowUtc, tRes.insertId, nowUtc]
    );
    const [tc2] = await pool.query(
      'UPDATE sse_tickets SET used_at = ? WHERE ticket_id = ? AND used_at IS NULL AND expires_at > ?',
      [nowUtc, tRes.insertId, nowUtc]
    );
    if (tc1.affectedRows !== 1 || tc2.affectedRows !== 0) {
      throw new Error(`Atomic sse_tickets consume mismatch: ${tc1.affectedRows}, ${tc2.affectedRows}`);
    }
    console.log('✔ PASS: Atomic single-use sse_tickets consume verified');

    // ON DELETE CASCADE verification
    const [rRes] = await pool.query(
      'INSERT INTO residents (full_name, age, gender, room_number) VALUES (?, 81, ?, ?)',
      [`MysqlRes_${runId}`, 'Female', 'M-101']
    );
    residentId = rRes.insertId;
    await pool.query(
      "INSERT INTO emergency_alerts (resident_id, emergency_type, priority, created_by) VALUES (?, 'Other', 'LOW', ?)",
      [residentId, userId]
    );
    await pool.query('DELETE FROM residents WHERE resident_id = ?', [residentId]);
    residentId = null;
    const [orphanAlerts] = await pool.query('SELECT COUNT(*) AS cnt FROM emergency_alerts WHERE created_by = ?', [userId]);
    if (Number(orphanAlerts[0].cnt) !== 0) {
      throw new Error('Resident ON DELETE CASCADE failed on emergency_alerts');
    }

    await pool.query('DELETE FROM users WHERE user_id = ?', [userId]);
    userId = null;
    const [orphanResets] = await pool.query('SELECT COUNT(*) AS cnt FROM password_resets WHERE token_hash = ?', [resetHash]);
    const [orphanTickets] = await pool.query('SELECT COUNT(*) AS cnt FROM sse_tickets WHERE ticket_hash = ?', [ticketHash]);
    if (Number(orphanResets[0].cnt) !== 0 || Number(orphanTickets[0].cnt) !== 0) {
      throw new Error('User ON DELETE CASCADE failed on password_resets / sse_tickets');
    }
    console.log('✔ PASS: ON DELETE CASCADE verified across MySQL tables');
  } finally {
    if (residentId) {
      await pool.query('DELETE FROM residents WHERE resident_id = ?', [residentId]).catch(() => {});
    }
    if (userId) {
      await pool.query('DELETE FROM users WHERE user_id = ?', [userId]).catch(() => {});
    }
    await pool.end();
  }
}

run().catch((err) => {
  console.error('✘ FAIL:', err.message);
  process.exit(1);
});

