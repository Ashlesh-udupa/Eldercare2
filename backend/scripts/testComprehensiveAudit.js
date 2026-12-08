/**
 * Comprehensive Audit Test Suite (Phases 2, 3, 4, 5, 7, 8)
 * Tests DB indexes, transactions, RBAC isolation matrix, notification IDOR,
 * live session revocation on staff edit/deactivation, login brute-force protection,
 * medication log integrity, full CRUD + validation + 404 handling, and security headers.
 *
 * Uses an isolated temporary SQLite database (ELDERCARE_TEST_MODE=true).
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawnSync } = require('child_process');

if (process.argv[2] === '--subtest') {
  runSubtest(process.argv[3]).catch(err => {
    console.error(err);
    process.exit(1);
  });
} else {
  runAuditSuite().catch(err => {
    console.error(err);
    process.exitCode = 1;
  });
}

async function runSubtest(mode) {
  const tmpDb = path.join(os.tmpdir(), `eldercare-audit-sub-${mode}-${process.pid}.sqlite`);
  process.env.ELDERCARE_TEST_MODE = 'true';
  process.env.NODE_ENV = 'test';
  process.env.SQLITE_DB_FILE = tmpDb;

  const { app } = require('../server');
  const { pool, testConnection } = require('../database/db');
  const { shutdownRateLimiters } = require('../middleware/rateLimiter');
  await testConnection();

  const srv = await new Promise((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.once('error', reject);
  });
  const baseUrl = `http://127.0.0.1:${srv.address().port}/api`;

  try {
    if (mode === 'login-ratelimit') {
      let hit429 = false;
      for (let i = 0; i < 32; i++) {
        const res = await fetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: 'nobody@test.local', password: 'wrong' })
        });
        if (i < 30 && res.status !== 401) {
          throw new Error(`Expected 401 on attempt ${i + 1}, got ${res.status}`);
        }
        if (res.status === 429) {
          hit429 = true;
          break;
        }
      }
      if (!hit429) throw new Error('Expected 429 rate limit after 30 login attempts');
      console.log('login-ratelimit OK');
    }
  } finally {
    await shutdownRateLimiters();
    await new Promise(resolve => {
      srv.close(resolve);
      srv.closeAllConnections();
    });
    await pool.end().catch(() => {});
    fs.rmSync(tmpDb, { force: true });
  }
}

async function runAuditSuite() {
  const testDbPath = path.join(os.tmpdir(), `eldercare-audit-${process.pid}.sqlite`);
  process.env.ELDERCARE_TEST_MODE = 'true';
  process.env.NODE_ENV = 'test';
  process.env.SQLITE_DB_FILE = testDbPath;

  const { app } = require('../server');
  const { pool, testConnection, withTransaction } = require('../database/db');
  const { shutdownRateLimiters } = require('../middleware/rateLimiter');
  const { stopScheduler } = require('../utils/notifier');

  let testServer = null;
  const results = [];

  function pass(name, detail = '') {
    results.push({ name, status: 'PASS', detail });
    console.log(`\x1b[32m✔ PASS\x1b[0m: ${name}${detail ? ` (${detail})` : ''}`);
  }
  function fail(name, err) {
    const msg = err && err.message ? err.message : String(err);
    results.push({ name, status: 'FAIL', error: msg });
    console.error(`\x1b[31m✘ FAIL\x1b[0m: ${name} -> ${msg}`);
  }

  console.log('\n=============================================================');
  console.log('  STARTING ELDERCARE COMPREHENSIVE AUDIT SUITE');
  console.log('=============================================================\n');

  try {
    await testConnection();
    testServer = await new Promise((resolve, reject) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
      s.once('error', reject);
    });
    const port = testServer.address().port;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const request = async (routePath, options = {}) => {
      const res = await fetch(`${baseUrl}${routePath}`, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
      });
      const data = await res.json().catch(() => null);
      return { status: res.status, ok: res.ok, headers: res.headers, data };
    };

    // 1. SQLite Indexes & Transaction Atomicity
    try {
      const [idxRows] = await pool.query("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'");
      const idxNames = idxRows.map(r => r.name);
      for (const reqIdx of ['idx_users_role_status', 'idx_residents_room', 'idx_medications_resident', 'idx_medlogs_date', 'idx_readings_resident', 'idx_history_resident', 'idx_emergency_status', 'idx_notifications_type_related']) {
        if (!idxNames.includes(reqIdx)) throw new Error(`Missing index: ${reqIdx}`);
      }

      // Transaction rollback test
      let rolledBack = false;
      try {
        await withTransaction(async (conn) => {
          await conn.query("INSERT INTO residents (full_name, age, gender, room_number) VALUES ('TxRollbackTest', 80, 'Male', 'T-1')");
          throw new Error('Force rollback');
        });
      } catch (e) {
        rolledBack = true;
      }
      const [afterRollback] = await pool.query("SELECT * FROM residents WHERE full_name = 'TxRollbackTest'");
      if (!rolledBack || afterRollback.length !== 0) {
        throw new Error('Transaction rollback failed to revert insert');
      }

      // Transaction commit test
      await withTransaction(async (conn) => {
        await conn.query("INSERT INTO residents (full_name, age, gender, room_number) VALUES ('TxCommitTest', 80, 'Male', 'T-2')");
      });
      const [afterCommit] = await pool.query("SELECT resident_id FROM residents WHERE full_name = 'TxCommitTest'");
      if (afterCommit.length !== 1) throw new Error('Transaction commit failed');
      await pool.query("DELETE FROM residents WHERE resident_id = ?", [afterCommit[0].resident_id]);

      pass('1. SQLite Performance Indexes & ACID Transaction Commit/Rollback', `${idxNames.length} explicit indexes verified`);
    } catch (err) {
      fail('1. SQLite Performance Indexes & ACID Transaction Commit/Rollback', err);
    }

    // 2. HTTP Security Headers
    try {
      const rootRes = await fetch(`http://127.0.0.1:${port}/`);
      const apiRes = await fetch(`${baseUrl}/health`);
      for (const res of [rootRes, apiRes]) {
        if (res.headers.get('x-content-type-options') !== 'nosniff') throw new Error('Missing nosniff header');
        if (res.headers.get('x-frame-options') !== 'DENY') throw new Error('Missing X-Frame-Options DENY');
        if (!res.headers.get('referrer-policy')) throw new Error('Missing Referrer-Policy');
        if (!res.headers.get('permissions-policy')) throw new Error('Missing Permissions-Policy');
      }
      pass('2. Global HTTP Security Headers Enforced', 'nosniff, X-Frame-Options: DENY, Referrer-Policy, Permissions-Policy');
    } catch (err) {
      fail('2. Global HTTP Security Headers Enforced', err);
    }

    // 3. Login Brute-Force Protection (429)
    try {
      const sub = spawnSync(process.execPath, [__filename, '--subtest', 'login-ratelimit'], {
        cwd: path.resolve(__dirname, '..'),
        encoding: 'utf8'
      });
      if (sub.status !== 0) throw new Error(sub.stderr || sub.stdout);
      pass('3. Login Brute-Force Rate Limiting Enforced (429)', 'Blocked after 30 failed attempts');
    } catch (err) {
      fail('3. Login Brute-Force Rate Limiting Enforced (429)', err);
    }

    // Setup Admin, Doctor, Caretaker
    const runId = Date.now();
    const adminSetup = await request('/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Audit Admin',
        email: `audit_admin_${runId}@test.local`,
        mobile_number: `95${runId}`.slice(0, 10),
        password: 'AdminPass!2026'
      })
    });
    const adminId = adminSetup.data.user.user_id;
    const adminToken = adminSetup.data.token;
    const adminAuth = { Authorization: `Bearer ${adminToken}` };

    const docCreate = await request('/users', {
      method: 'POST',
      headers: adminAuth,
      body: JSON.stringify({
        name: 'Audit Doctor',
        email: `audit_doc_${runId}@test.local`,
        mobile_number: `96${runId}`.slice(0, 10),
        password: 'DocPass!2026',
        role: 'DOCTOR'
      })
    });
    const docId = docCreate.data.user_id;

    const ctCreate = await request('/users', {
      method: 'POST',
      headers: adminAuth,
      body: JSON.stringify({
        name: 'Audit Caretaker',
        email: `audit_ct_${runId}@test.local`,
        mobile_number: `97${runId}`.slice(0, 10),
        password: 'CtPass!2026',
        role: 'CARETAKER'
      })
    });
    const ctId = ctCreate.data.user_id;

    const docLogin = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: `audit_doc_${runId}@test.local`, password: 'DocPass!2026' })
    });
    const docAuth = { Authorization: `Bearer ${docLogin.data.token}` };

    const ctLogin = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: `audit_ct_${runId}@test.local`, password: 'CtPass!2026' })
    });
    const ctAuth = { Authorization: `Bearer ${ctLogin.data.token}` };

    // 4. Residents Validation, Edit, 404 Handling & RBAC
    let residentId = null;
    try {
      const badAge = await request('/residents', {
        method: 'POST',
        headers: adminAuth,
        body: JSON.stringify({ full_name: 'Bad', age: -5, gender: 'Female', room_number: 'A1' })
      });
      const badGender = await request('/residents', {
        method: 'POST',
        headers: adminAuth,
        body: JSON.stringify({ full_name: 'Bad', age: 75, gender: 'Unknown', room_number: 'A1' })
      });
      const missingPut = await request('/residents/999999', {
        method: 'PUT',
        headers: adminAuth,
        body: JSON.stringify({ room_number: 'B2' })
      });
      const missingDel = await request('/residents/999999', {
        method: 'DELETE',
        headers: adminAuth
      });
      const docCreateRes = await request('/residents', {
        method: 'POST',
        headers: docAuth,
        body: JSON.stringify({ full_name: 'DocTry', age: 70, gender: 'Male', room_number: 'C1' })
      });
      const ctCreateRes = await request('/residents', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ full_name: 'CtTry', age: 70, gender: 'Male', room_number: 'C1' })
      });
      const goodRes = await request('/residents', {
        method: 'POST',
        headers: adminAuth,
        body: JSON.stringify({ full_name: 'Eleanor Vance', age: 84, gender: 'Female', blood_group: 'A+', room_number: 'A-101' })
      });
      residentId = goodRes.data.resident_id;
      const updRes = await request(`/residents/${residentId}`, {
        method: 'PUT',
        headers: adminAuth,
        body: JSON.stringify({ room_number: 'A-102', allergies: 'Penicillin' })
      });

      if (badAge.status !== 400 || badGender.status !== 400 || missingPut.status !== 404 || missingDel.status !== 404 ||
          docCreateRes.status !== 403 || ctCreateRes.status !== 403 || goodRes.status !== 201 || updRes.status !== 200) {
        throw new Error(`Unexpected statuses: ${JSON.stringify([badAge.status, badGender.status, missingPut.status, missingDel.status, docCreateRes.status, ctCreateRes.status, goodRes.status, updRes.status])}`);
      }
      pass('4. Residents Validation, 404 Checks, Edit & RBAC', '400/403/404/201/200 verified');
    } catch (err) {
      fail('4. Residents Validation, 404 Checks, Edit & RBAC', err);
    }

    // 5. Prescriptions Create, Edit (PUT), Delete, Validation & RBAC
    let medId = null;
    try {
      const todayLocal = (() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      })();

      const badResMed = await request('/medications', {
        method: 'POST',
        headers: docAuth,
        body: JSON.stringify({ resident_id: 999999, medicine_name: 'Test', dosage: '10mg', frequency: 'Once daily', scheduled_time: '00:00', start_date: todayLocal })
      });
      const badDatesMed = await request('/medications', {
        method: 'POST',
        headers: docAuth,
        body: JSON.stringify({ resident_id: residentId, medicine_name: 'Test', dosage: '10mg', frequency: 'Once daily', scheduled_time: '00:00', start_date: '2026-12-10', end_date: '2026-12-01' })
      });
      const adminPrescribe = await request('/medications', {
        method: 'POST',
        headers: adminAuth,
        body: JSON.stringify({ resident_id: residentId, medicine_name: 'Test', dosage: '10mg', frequency: 'Once daily', scheduled_time: '00:00', start_date: todayLocal })
      });
      const ctPrescribe = await request('/medications', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ resident_id: residentId, medicine_name: 'Test', dosage: '10mg', frequency: 'Once daily', scheduled_time: '00:00', start_date: todayLocal })
      });

      const goodMed = await request('/medications', {
        method: 'POST',
        headers: docAuth,
        body: JSON.stringify({
          resident_id: residentId,
          medicine_name: 'Amlodipine',
          prescription_purpose: 'Blood Pressure',
          dosage: '5mg',
          dose_quantity: '1 Tablet',
          frequency: 'Once daily',
          scheduled_time: '00:00',
          before_after_food: 'After Food',
          start_date: todayLocal,
          special_instructions: 'Monitor BP before dose'
        })
      });
      medId = goodMed.data.medication_id;

      const editMed = await request(`/medications/${medId}`, {
        method: 'PUT',
        headers: docAuth,
        body: JSON.stringify({ dosage: '10mg', special_instructions: 'Updated dosage instruction' })
      });
      const missingMedPut = await request('/medications/999999', {
        method: 'PUT',
        headers: docAuth,
        body: JSON.stringify({ dosage: '10mg' })
      });

      if (badResMed.status !== 404 || badDatesMed.status !== 400 || adminPrescribe.status !== 403 ||
          ctPrescribe.status !== 403 || goodMed.status !== 201 || editMed.status !== 200 || missingMedPut.status !== 404) {
        throw new Error(`Unexpected statuses: ${JSON.stringify([badResMed.status, badDatesMed.status, adminPrescribe.status, ctPrescribe.status, goodMed.status, editMed.status, missingMedPut.status])}`);
      }
      pass('5. Prescriptions Create, Edit, Validation & RBAC', 'Doctor-only create/edit, 404/400/403 enforced');
    } catch (err) {
      fail('5. Prescriptions Create, Edit, Validation & RBAC', err);
    }

    // 6. Medication Logs Integrity (Resident mismatch, non-existent, inactive prescription)
    try {
      const otherRes = await request('/residents', {
        method: 'POST',
        headers: adminAuth,
        body: JSON.stringify({ full_name: 'Arthur Pendelton', age: 82, gender: 'Male', room_number: 'B-202' })
      });
      const otherResidentId = otherRes.data.resident_id;

      const futureMed = await request('/medications', {
        method: 'POST',
        headers: docAuth,
        body: JSON.stringify({
          resident_id: residentId,
          medicine_name: 'FuturePill',
          dosage: '5mg',
          frequency: 'Once daily',
          scheduled_time: '08:00',
          start_date: '2099-01-01'
        })
      });

      const mismatchLog = await request('/medication-logs', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ medication_id: medId, resident_id: otherResidentId, scheduled_time: '00:00', status: 'TAKEN' })
      });
      const missingMedLog = await request('/medication-logs', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ medication_id: 999999, resident_id: residentId, scheduled_time: '00:00', status: 'TAKEN' })
      });
      const inactiveMedLog = await request('/medication-logs', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ medication_id: futureMed.data.medication_id, resident_id: residentId, scheduled_time: '08:00', status: 'TAKEN' })
      });
      const validLog = await request('/medication-logs', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ medication_id: medId, resident_id: residentId, scheduled_time: '00:00', status: 'TAKEN' })
      });

      if (mismatchLog.status !== 400 || missingMedLog.status !== 404 || inactiveMedLog.status !== 400 || validLog.status !== 201) {
        throw new Error(`Unexpected log statuses: ${JSON.stringify([mismatchLog.status, missingMedLog.status, inactiveMedLog.status, validLog.status])}`);
      }
      pass('6. Medication Log Integrity Checks', 'Resident mismatch 400, missing med 404, future med 400, valid 201');
    } catch (err) {
      fail('6. Medication Log Integrity Checks', err);
    }

    // 7. Health Readings Validation, Abnormal Flagging & Notification IDOR Protection
    try {
      const badBp = await request('/health-readings', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ resident_id: residentId, blood_pressure: 'invalid-bp' })
      });
      const emptyVitals = await request('/health-readings', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ resident_id: residentId })
      });
      const badNumeric = await request('/health-readings', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ resident_id: residentId, spo2: 'abc' })
      });
      const docVitalAttempt = await request('/health-readings', {
        method: 'POST',
        headers: docAuth,
        body: JSON.stringify({ resident_id: residentId, heart_rate: 72 })
      });
      const abnormalVital = await request('/health-readings', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ resident_id: residentId, blood_pressure: '190/115', spo2: 85, heart_rate: 135 })
      });

      const docNotifs = await request('/notifications?unread=true', { headers: docAuth });
      const abnormalNotif = docNotifs.data.find(n => n.type === 'ABNORMAL_READING');
      if (!abnormalNotif) throw new Error('Expected ABNORMAL_READING notification for Doctor');

      // IDOR check: Caretaker MUST NOT be able to mark Doctor/Admin's abnormal notification as read!
      const idorAttempt = await request(`/notifications/${abnormalNotif.notification_id}/read`, {
        method: 'PUT',
        headers: ctAuth
      });
      const docMarkRead = await request(`/notifications/${abnormalNotif.notification_id}/read`, {
        method: 'PUT',
        headers: docAuth
      });

      if (badBp.status !== 400 || emptyVitals.status !== 400 || badNumeric.status !== 400 ||
          docVitalAttempt.status !== 403 || abnormalVital.status !== 201 || abnormalVital.data.flags.length !== 3 ||
          idorAttempt.status !== 404 || docMarkRead.status !== 200) {
        throw new Error(`Unexpected vitals/IDOR result: ${JSON.stringify([badBp.status, emptyVitals.status, badNumeric.status, docVitalAttempt.status, abnormalVital.status, idorAttempt.status, docMarkRead.status])}`);
      }
      pass('7. Health Readings Validation, Abnormal Alerts & Notification IDOR Block', 'Caretaker blocked from marking Doctor alert read (404)');
    } catch (err) {
      fail('7. Health Readings Validation, Abnormal Alerts & Notification IDOR Block', err);
    }

    // 8. Medical History RBAC & Validation
    try {
      const ctHistAttempt = await request('/medical-history', {
        method: 'POST',
        headers: ctAuth,
        body: JSON.stringify({ resident_id: residentId, date: '2026-12-08', condition_name: 'Flu' })
      });
      const badDateHist = await request('/medical-history', {
        method: 'POST',
        headers: docAuth,
        body: JSON.stringify({ resident_id: residentId, date: 'not-a-date', condition_name: 'Flu' })
      });
      const validHist = await request('/medical-history', {
        method: 'POST',
        headers: docAuth,
        body: JSON.stringify({ resident_id: residentId, date: '2026-12-08', condition_name: 'Hypertension follow-up', description: 'Adjusted dosage' })
      });

      if (ctHistAttempt.status !== 403 || badDateHist.status !== 400 || validHist.status !== 201) {
        throw new Error(`Unexpected history statuses: ${JSON.stringify([ctHistAttempt.status, badDateHist.status, validHist.status])}`);
      }
      pass('8. Medical History Validation & RBAC', 'Caretaker denied 403, invalid date 400, Doctor 201');
    } catch (err) {
      fail('8. Medical History Validation & RBAC', err);
    }

    // 9. Live Session Revocation & DB-Backed Role Enforcement on Staff Edit/Deactivation
    try {
      // Self-deactivation blocked
      const selfDeactivate = await request(`/users/${adminId}`, {
        method: 'PUT',
        headers: adminAuth,
        body: JSON.stringify({ status: 'INACTIVE' })
      });
      if (selfDeactivate.status !== 400) throw new Error(`Expected 400 on self-deactivation, got ${selfDeactivate.status}`);

      // Change Doctor's role to CARETAKER -> old docAuth token MUST immediately be revoked (401)!
      const roleChange = await request(`/users/${docId}`, {
        method: 'PUT',
        headers: adminAuth,
        body: JSON.stringify({ role: 'CARETAKER' })
      });
      if (roleChange.status !== 200) throw new Error(`Expected 200 on role change, got ${roleChange.status}`);

      const staleDocAttempt = await request('/auth/me', { headers: docAuth });
      if (staleDocAttempt.status !== 401) {
        throw new Error(`Expected stale Doctor JWT to be rejected with 401 after role change, got ${staleDocAttempt.status}`);
      }

      // Re-login as that user -> now has CARETAKER role and cannot access Doctor prescribe endpoint
      const newRoleLogin = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: `audit_doc_${runId}@test.local`, password: 'DocPass!2026' })
      });
      if (newRoleLogin.data.user.role !== 'CARETAKER') {
        throw new Error(`Expected updated role CARETAKER, got ${newRoleLogin.data.user.role}`);
      }
      const demotedPrescribe = await request('/medications', {
        method: 'POST',
        headers: { Authorization: `Bearer ${newRoleLogin.data.token}` },
        body: JSON.stringify({ resident_id: residentId, medicine_name: 'X', dosage: '1mg', frequency: 'Once daily', scheduled_time: '09:00', start_date: '2026-12-08' })
      });
      if (demotedPrescribe.status !== 403) {
        throw new Error(`Expected 403 after demotion to Caretaker, got ${demotedPrescribe.status}`);
      }

      // Deactivate Caretaker -> existing Caretaker session revoked immediately
      const deactivateCt = await request(`/users/${ctId}`, {
        method: 'PUT',
        headers: adminAuth,
        body: JSON.stringify({ status: 'INACTIVE' })
      });
      const staleCtAttempt = await request('/residents', { headers: ctAuth });
      if (deactivateCt.status !== 200 || staleCtAttempt.status !== 401) {
        throw new Error(`Expected Caretaker deactivation 200 + session revoked 401, got ${deactivateCt.status}/${staleCtAttempt.status}`);
      }

      pass('9. Live DB-Backed RBAC, Self-Lockout Guard & Immediate Revocation', 'Role change & deactivation immediately revoke existing JWTs');
    } catch (err) {
      fail('9. Live DB-Backed RBAC, Self-Lockout Guard & Immediate Revocation', err);
    }

  } finally {
    stopScheduler();
    await shutdownRateLimiters();
    if (testServer) {
      await new Promise(resolve => {
        testServer.close(resolve);
        testServer.closeAllConnections();
      });
    }
    await pool.end().catch(() => {});
    fs.rmSync(testDbPath, { force: true });
  }

  console.log('\n=============================================================');
  console.log('  COMPREHENSIVE AUDIT TEST SUITE SUMMARY');
  console.log('=============================================================');
  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  console.log(`TOTAL:  ${results.length}`);
  console.log(`PASSED: \x1b[32m${passed}\x1b[0m`);
  console.log(`FAILED: \x1b[${failed > 0 ? '31' : '32'}m${failed}\x1b[0m\n`);
  if (failed > 0) process.exit(1);
}
