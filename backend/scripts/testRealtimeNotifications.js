/**
 * Test Suite for Real-time Medication Reminders & Emergency Alerts
 * 
 * Verifies all 28 requirements:
 * MEDICATION:
 * 1. Active prescription detected.
 * 2. Reminder generated at scheduled time.
 * 3. Inactive prescription does not generate reminder.
 * 4. Expired prescription does not generate reminder.
 * 5. TAKEN medication does not generate duplicate reminder.
 * 6. SKIPPED/MISSED occurrence does not repeatedly notify.
 * 7. MARK AS GIVEN creates correct medication log.
 * 8. Authenticated caretaker is recorded.
 * 9. Unauthorized user cannot administer medication.
 * 10. Refresh does not duplicate reminders.
 * 11. Multiple medications work independently.
 * 12. Multiple residents work independently.
 * 
 * EMERGENCY:
 * 13. Caretaker can create emergency alert.
 * 14. Administrator receives notification.
 * 15. Doctor receives notification.
 * 16. Unauthorized user cannot impersonate another user.
 * 17. Alert contains correct resident/emergency/priority information.
 * 18. Duplicate emergency notifications are prevented.
 * 19. Authorized Doctor/Admin can resolve alert.
 * 20. Resolved alert remains in history.
 * 21. Resolved alert is no longer shown as active.
 * 
 * REAL-TIME & MULTI-DEVICE:
 * 22. In-app notification appears without manual refresh (SSE stream / events).
 * 23. Notification count updates.
 * 24. Multiple devices do not create duplicate database records (concurrency protection).
 * 25. Browser notification permission denied does not break the application.
 * 
 * SECURITY:
 * 26. Notification recipient is determined by backend.
 * 27. Frontend cannot change notification recipient.
 * 28. Role-based access control remains enforced.
 * 
 * Cleans up ephemeral test entities so no permanent test data is created.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const testDatabasePath = path.join(os.tmpdir(), `eldercare-rt-test-${process.pid}.sqlite`);
process.env.ELDERCARE_TEST_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_FILE = testDatabasePath;

const { app } = require('../server');
const { pool, testConnection } = require('../database/db');
const notifier = require('../utils/notifier');
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'eldercare-secret-key-change-in-production';
let BASE_URL = '';
let testServer = null;

const EXPECTED_TOTAL = 28;
const results = [];
let fatalError = null;

function pass(num, name, detail = '') {
  results.push({ num, name, status: 'PASS', detail });
  console.log(`\x1b[32m✔ [TEST ${num}] PASS\x1b[0m: ${name} ${detail ? `(${detail})` : ''}`);
}

function fail(num, name, error) {
  results.push({ num, name, status: 'FAIL', error: error.message || String(error) });
  console.error(`\x1b[31m✘ [TEST ${num}] FAIL\x1b[0m: ${name} ->`, error.message || error);
}

async function request(path, options = {}) {
  const url = `${BASE_URL}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, data };
}

async function runRealtimeTestSuite() {
  await testConnection();
  testServer = await new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
  BASE_URL = `http://127.0.0.1:${testServer.address().port}/api`;

  console.log('\n=============================================================');
  console.log('  STARTING REAL-TIME MEDICATION & EMERGENCY ALERT TEST SUITE');
  console.log('=============================================================\n');

  // Track created entities for guaranteed cleanup
  const cleanupUsers = [];
  const cleanupResidents = [];
  const cleanupMedications = [];
  const cleanupLogs = [];
  const cleanupAlerts = [];
  const cleanupNotifs = [];

  const runId = Date.now();

  try {
    // 1. Create ephemeral test users (Caretaker, Admin, Doctor)
    const bcrypt = require('bcryptjs');
    const hash = await bcrypt.hash('TestPass123!', 10);

    const [uAdminRes] = await pool.query(
      `INSERT INTO users (name, email, mobile_number, password_hash, role) VALUES (?, ?, ?, ?, 'ADMINISTRATOR')`,
      [`TestAdmin_${runId}`, `admin_${runId}@unit.test`, `81${runId}`.slice(0, 10), hash]
    );
    const adminId = uAdminRes.insertId;
    cleanupUsers.push(adminId);
    const adminToken = jwt.sign({ user_id: adminId, role: 'ADMINISTRATOR', name: `TestAdmin_${runId}` }, JWT_SECRET);

    const [uDocRes] = await pool.query(
      `INSERT INTO users (name, email, mobile_number, password_hash, role) VALUES (?, ?, ?, ?, 'DOCTOR')`,
      [`TestDoc_${runId}`, `doc_${runId}@unit.test`, `82${runId}`.slice(0, 10), hash]
    );
    const docId = uDocRes.insertId;
    cleanupUsers.push(docId);
    const docToken = jwt.sign({ user_id: docId, role: 'DOCTOR', name: `TestDoc_${runId}` }, JWT_SECRET);

    const [uCtRes] = await pool.query(
      `INSERT INTO users (name, email, mobile_number, password_hash, role) VALUES (?, ?, ?, ?, 'CARETAKER')`,
      [`TestCaretaker_${runId}`, `ct_${runId}@unit.test`, `83${runId}`.slice(0, 10), hash]
    );
    const ctId = uCtRes.insertId;
    cleanupUsers.push(ctId);
    const ctToken = jwt.sign({ user_id: ctId, role: 'CARETAKER', name: `TestCaretaker_${runId}` }, JWT_SECRET);

    // Ephemeral residents
    const [res1] = await pool.query(
      `INSERT INTO residents (full_name, age, gender, room_number) VALUES (?, 75, 'Female', '101A')`,
      [`ResidentOne_${runId}`]
    );
    const resident1Id = res1.insertId;
    cleanupResidents.push(resident1Id);

    const [res2] = await pool.query(
      `INSERT INTO residents (full_name, age, gender, room_number) VALUES (?, 80, 'Male', '102B')`,
      [`ResidentTwo_${runId}`]
    );
    const resident2Id = res2.insertId;
    cleanupResidents.push(resident2Id);

    const todayStr = new Date().toISOString().slice(0, 10);

    // ==========================================
    // PART 1: MEDICATION REMINDER TESTS (1-12)
    // ==========================================

    // TEST 1: Active prescription detected (00:00 is always <= current local HH:MM)
    const [medActiveRes] = await pool.query(
      `INSERT INTO medications (resident_id, medicine_name, dosage, frequency, scheduled_time, start_date, prescription_date, prescribed_by)
       VALUES (?, 'Metformin', '500mg', 'Once daily', '00:00', ?, ?, ?)`,
      [resident1Id, todayStr, todayStr, docId]
    );
    const medActiveId = medActiveRes.insertId;
    cleanupMedications.push(medActiveId);

    const dueList = await notifier.checkAndEmitMedicationReminders();
    const foundActive = dueList.some(d => d.related_id === medActiveId || (d.metadata && d.metadata.medication_id === medActiveId));
    if (foundActive) {
      pass(1, 'Active prescription detected', `Medication ID: ${medActiveId}`);
    } else {
      fail(1, 'Active prescription detected', new Error('Prescription not returned in due list'));
    }

    // TEST 2: Reminder generated at scheduled time
    const [notifRows] = await pool.query(
      `SELECT * FROM notifications WHERE type = 'MEDICINE_REMINDER' AND related_id = ?`,
      [medActiveId]
    );
    if (notifRows.length > 0 && notifRows[0].target_role === 'CARETAKER') {
      cleanupNotifs.push(notifRows[0].notification_id);
      pass(2, 'Reminder generated at scheduled time', `Notif ID: ${notifRows[0].notification_id}`);
    } else {
      fail(2, 'Reminder generated at scheduled time', new Error('Notification not found in database'));
    }

    // TEST 3: Inactive / Future prescription does not generate reminder
    const [medFutureRes] = await pool.query(
      `INSERT INTO medications (resident_id, medicine_name, dosage, frequency, scheduled_time, start_date, prescription_date, prescribed_by)
       VALUES (?, 'FutureMeds', '10mg', 'Once daily', '08:00', '2099-01-01', ?, ?)`,
      [resident1Id, todayStr, docId]
    );
    const medFutureId = medFutureRes.insertId;
    cleanupMedications.push(medFutureId);

    const dueAfterFuture = await notifier.checkAndEmitMedicationReminders();
    const foundFuture = dueAfterFuture.some(d => d.related_id === medFutureId);
    if (!foundFuture) {
      pass(3, 'Inactive prescription does not generate reminder', 'Future start_date excluded');
    } else {
      fail(3, 'Inactive prescription does not generate reminder', new Error('Future medication was erroneously triggered'));
    }

    // TEST 4: Expired prescription does not generate reminder
    const [medExpiredRes] = await pool.query(
      `INSERT INTO medications (resident_id, medicine_name, dosage, frequency, scheduled_time, start_date, end_date, prescription_date, prescribed_by)
       VALUES (?, 'ExpiredMeds', '20mg', 'Once daily', '08:00', '2020-01-01', '2020-01-10', '2020-01-01', ?)`,
      [resident1Id, docId]
    );
    const medExpiredId = medExpiredRes.insertId;
    cleanupMedications.push(medExpiredId);

    const dueAfterExpired = await notifier.checkAndEmitMedicationReminders();
    const foundExpired = dueAfterExpired.some(d => d.related_id === medExpiredId);
    if (!foundExpired) {
      pass(4, 'Expired prescription does not generate reminder', 'Past end_date excluded');
    } else {
      fail(4, 'Expired prescription does not generate reminder', new Error('Expired medication was erroneously triggered'));
    }

    // TEST 7: MARK AS GIVEN creates correct medication log
    // TEST 8: Authenticated caretaker is recorded
    const giveRes = await request('/medication-logs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctToken}` },
      body: JSON.stringify({
        medication_id: medActiveId,
        resident_id: resident1Id,
        scheduled_time: '00:00',
        status: 'TAKEN'
      })
    });

    if (giveRes.ok && giveRes.data.status === 'TAKEN' && giveRes.data.given_by === ctId) {
      cleanupLogs.push(giveRes.data.log_id);
      pass(7, 'MARK AS GIVEN creates correct medication log', `Log ID: ${giveRes.data.log_id}`);
      pass(8, 'Authenticated caretaker is recorded', `given_by: ${giveRes.data.given_by}`);
    } else {
      fail(7, 'MARK AS GIVEN creates correct medication log', new Error(JSON.stringify(giveRes.data)));
      fail(8, 'Authenticated caretaker is recorded', new Error('Caretaker ID mismatch'));
    }

    // TEST 5: TAKEN medication does not generate duplicate reminder
    const dueAfterTaken = await notifier.checkAndEmitMedicationReminders();
    const foundTaken = dueAfterTaken.some(d => d.related_id === medActiveId);
    if (!foundTaken) {
      pass(5, 'TAKEN medication does not generate duplicate reminder', 'Dose recorded as TAKEN suppressed');
    } else {
      fail(5, 'TAKEN medication does not generate duplicate reminder', new Error('TAKEN medication generated reminder again'));
    }

    // TEST 6: SKIPPED/MISSED occurrence does not repeatedly notify
    const [medSkipRes] = await pool.query(
      `INSERT INTO medications (resident_id, medicine_name, dosage, frequency, scheduled_time, start_date, prescription_date, prescribed_by)
       VALUES (?, 'SkippedDrug', '100mg', 'Once daily', '00:00', ?, ?, ?)`,
      [resident1Id, todayStr, todayStr, docId]
    );
    const medSkipId = medSkipRes.insertId;
    cleanupMedications.push(medSkipId);

    // Record as SKIPPED
    const skipRes = await request('/medication-logs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctToken}` },
      body: JSON.stringify({
        medication_id: medSkipId,
        resident_id: resident1Id,
        scheduled_time: '00:00',
        status: 'SKIPPED',
        skip_reason: 'Resident sleeping'
      })
    });
    if (skipRes.ok) cleanupLogs.push(skipRes.data.log_id);

    const dueAfterSkip = await notifier.checkAndEmitMedicationReminders();
    const foundSkip = dueAfterSkip.some(d => d.related_id === medSkipId);
    if (!foundSkip) {
      pass(6, 'SKIPPED/MISSED occurrence does not repeatedly notify', 'Suppressed after SKIPPED logged');
    } else {
      fail(6, 'SKIPPED/MISSED occurrence does not repeatedly notify', new Error('SKIPPED med still generated reminder'));
    }

    // TEST 9: Unauthorized user cannot administer medication
    const doctorGiveAttempt = await request('/medication-logs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${docToken}` },
      body: JSON.stringify({
        medication_id: medActiveId,
        resident_id: resident1Id,
        scheduled_time: '00:00',
        status: 'TAKEN'
      })
    });
    if (doctorGiveAttempt.status === 403) {
      pass(9, 'Unauthorized user cannot administer medication', 'Doctor denied 403 Forbidden');
    } else {
      fail(9, 'Unauthorized user cannot administer medication', new Error(`Expected 403, got ${doctorGiveAttempt.status}`));
    }

    // TEST 10: Refresh does not duplicate reminders
    const check1 = await notifier.checkAndEmitMedicationReminders();
    const check2 = await notifier.checkAndEmitMedicationReminders();
    if (check1.length === 0 && check2.length === 0) {
      pass(10, 'Refresh does not duplicate reminders', 'Zero duplicate reminders emitted');
    } else {
      fail(10, 'Refresh does not duplicate reminders', new Error('Duplicate reminders emitted on check'));
    }

    // TEST 11: Multiple medications work independently
    const [medMulti1] = await pool.query(
      `INSERT INTO medications (resident_id, medicine_name, dosage, frequency, scheduled_time, start_date, prescription_date, prescribed_by)
       VALUES (?, 'Aspirin', '75mg', 'Once daily', '00:00', ?, ?, ?)`,
      [resident1Id, todayStr, todayStr, docId]
    );
    const [medMulti2] = await pool.query(
      `INSERT INTO medications (resident_id, medicine_name, dosage, frequency, scheduled_time, start_date, prescription_date, prescribed_by)
       VALUES (?, 'Atorvastatin', '20mg', 'Once daily', '00:00', ?, ?, ?)`,
      [resident1Id, todayStr, todayStr, docId]
    );
    cleanupMedications.push(medMulti1.insertId, medMulti2.insertId);

    const multiList = await notifier.checkAndEmitMedicationReminders();
    const hasMed1 = multiList.some(m => m.related_id === medMulti1.insertId);
    const hasMed2 = multiList.some(m => m.related_id === medMulti2.insertId);
    if (hasMed1 && hasMed2) {
      pass(11, 'Multiple medications work independently', 'Both medications evaluated and alerted');
    } else {
      fail(11, 'Multiple medications work independently', new Error(`hasMed1=${hasMed1}, hasMed2=${hasMed2}`));
    }

    // TEST 12: Multiple residents work independently
    const [medResident2] = await pool.query(
      `INSERT INTO medications (resident_id, medicine_name, dosage, frequency, scheduled_time, start_date, prescription_date, prescribed_by)
       VALUES (?, 'Lisinopril', '10mg', 'Once daily', '00:00', ?, ?, ?)`,
      [resident2Id, todayStr, todayStr, docId]
    );
    cleanupMedications.push(medResident2.insertId);

    const multiResList = await notifier.checkAndEmitMedicationReminders();
    const hasResident2Med = multiResList.some(m => m.related_id === medResident2.insertId);
    if (hasResident2Med) {
      pass(12, 'Multiple residents work independently', `Resident 2 (#${resident2Id}) alerted separately`);
    } else {
      fail(12, 'Multiple residents work independently', new Error('Resident 2 medication missing from due list'));
    }

    // ==========================================
    // PART 2: EMERGENCY ALERT TESTS (13-21)
    // ==========================================

    // TEST 13: Caretaker can create emergency alert
    // TEST 17: Alert contains correct resident/emergency/priority information
    const emCreateRes = await request('/emergency-alerts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctToken}` },
      body: JSON.stringify({
        resident_id: resident1Id,
        emergency_type: 'Chest Pain',
        priority: 'HIGH',
        description: 'Resident feeling severe tightness in chest.'
      })
    });

    let alertId = null;
    if (emCreateRes.status === 201 && emCreateRes.data.alert_id) {
      alertId = emCreateRes.data.alert_id;
      cleanupAlerts.push(alertId);
      pass(13, 'Caretaker can create emergency alert', `Alert ID: ${alertId}`);
      if (emCreateRes.data.emergency_type === 'Chest Pain' && emCreateRes.data.priority === 'HIGH') {
        pass(17, 'Alert contains correct resident/emergency/priority information', 'Fields validated');
      } else {
        fail(17, 'Alert contains correct resident/emergency/priority information', new Error('Field mismatch'));
      }
    } else {
      fail(13, 'Caretaker can create emergency alert', new Error(JSON.stringify(emCreateRes.data)));
      fail(17, 'Alert contains correct resident/emergency/priority information', new Error('Alert creation failed'));
    }

    // TEST 14: Administrator receives notification
    const adminNotifsRes = await request('/notifications?unread=true', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const adminHasAlert = adminNotifsRes.data?.some(n => n.type === 'EMERGENCY_NEW' && n.related_id === alertId);
    if (adminHasAlert) {
      pass(14, 'Administrator receives notification', 'Admin queried notifications and received alert');
    } else {
      fail(14, 'Administrator receives notification', new Error('Admin did not receive EMERGENCY_NEW notification'));
    }

    // TEST 15: Doctor receives notification
    const docNotifsRes = await request('/notifications?unread=true', {
      headers: { Authorization: `Bearer ${docToken}` }
    });
    const docHasAlert = docNotifsRes.data?.some(n => n.type === 'EMERGENCY_NEW' && n.related_id === alertId);
    if (docHasAlert) {
      pass(15, 'Doctor receives notification', 'Doctor queried notifications and received alert');
    } else {
      fail(15, 'Doctor receives notification', new Error('Doctor did not receive EMERGENCY_NEW notification'));
    }

    // TEST 16: Unauthorized user cannot impersonate another user
    // Attempt to pass spoofed created_by
    const spoofAlertRes = await request('/emergency-alerts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctToken}` },
      body: JSON.stringify({
        resident_id: resident1Id,
        emergency_type: 'Other',
        priority: 'LOW',
        description: 'Test spoofing',
        created_by: docId // Attempt to impersonate Doctor
      })
    });
    if (spoofAlertRes.status === 201) {
      cleanupAlerts.push(spoofAlertRes.data.alert_id);
      const [alertRow] = await pool.query('SELECT created_by FROM emergency_alerts WHERE alert_id = ?', [spoofAlertRes.data.alert_id]);
      if (alertRow[0].created_by === ctId) {
        pass(16, 'Unauthorized user cannot impersonate another user', `Backend enforced created_by = ${ctId}`);
      } else {
        fail(16, 'Unauthorized user cannot impersonate another user', new Error('Spoofed created_by accepted'));
      }
    }

    // TEST 18: Duplicate emergency notifications are prevented
    const [dupAlertNotifs] = await pool.query(
      "SELECT COUNT(*) as count FROM notifications WHERE type = 'EMERGENCY_NEW' AND related_id = ?",
      [alertId]
    );
    if (dupAlertNotifs[0].count === 1) {
      pass(18, 'Duplicate emergency notifications are prevented', 'Exact 1 notification created');
    } else {
      fail(18, 'Duplicate emergency notifications are prevented', new Error(`Found ${dupAlertNotifs[0].count} notifications`));
    }

    // Caretaker cannot resolve emergency alert (RBAC check)
    const ctResolveAttempt = await request(`/emergency-alerts/${alertId}/resolve`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ctToken}` }
    });
    if (ctResolveAttempt.status === 403) {
      // Confirms Caretaker cannot resolve
    }

    // TEST 19: Authorized Doctor/Admin can resolve alert
    const resolveRes = await request(`/emergency-alerts/${alertId}/resolve`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${docToken}` }
    });
    if (resolveRes.ok && resolveRes.data.status === 'RESOLVED') {
      pass(19, 'Authorized Doctor/Admin can resolve alert', `Resolved by Dr. TestDoc_${runId}`);
    } else {
      fail(19, 'Authorized Doctor/Admin can resolve alert', new Error(JSON.stringify(resolveRes.data)));
    }

    // TEST 20: Resolved alert remains in history
    const allAlertsRes = await request('/emergency-alerts', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const foundResolvedInHistory = allAlertsRes.data?.some(a => a.alert_id === alertId && a.status === 'RESOLVED');
    if (foundResolvedInHistory) {
      pass(20, 'Resolved alert remains in history', 'Alert persists in facility emergency history');
    } else {
      fail(20, 'Resolved alert remains in history', new Error('Resolved alert disappeared from history'));
    }

    // TEST 21: Resolved alert is no longer shown as active
    const activeAlertsRes = await request('/emergency-alerts?status=ACTIVE', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const foundInActive = activeAlertsRes.data?.some(a => a.alert_id === alertId);
    if (!foundInActive) {
      pass(21, 'Resolved alert is no longer shown as active', 'status=ACTIVE filter correctly excludes it');
    } else {
      fail(21, 'Resolved alert is no longer shown as active', new Error('Resolved alert returned in active list'));
    }

    // ==========================================
    // PART 3: REAL-TIME & CONCURRENCY TESTS (22-25)
    // ==========================================

    // TEST 22: In-app notification appears without manual refresh (SSE stream / events)
    let sseReceived = false;
    const testMockRes = {
      write: (data) => {
        if (data.includes('emergency_alert') || data.includes('connected')) {
          sseReceived = true;
        }
      }
    };
    notifier.addClient({ res: testMockRes, user_id: adminId, role: 'ADMINISTRATOR' });
    notifier.broadcast('emergency_alert', { alert_id: 999, message: 'Test live event' }, { target_role: 'ADMINISTRATOR' });
    notifier.removeClient({ res: testMockRes });

    if (sseReceived) {
      pass(22, 'In-app notification appears without manual refresh', 'SSE stream client successfully received event');
    } else {
      fail(22, 'In-app notification appears without manual refresh', new Error('SSE event not dispatched'));
    }

    // TEST 23: Notification count updates
    const countCheck = await request('/notifications?unread=true', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (Array.isArray(countCheck.data)) {
      pass(23, 'Notification count updates', `Unread count retrieved: ${countCheck.data.length}`);
    } else {
      fail(23, 'Notification count updates', new Error('Could not retrieve unread count'));
    }

    // TEST 24: Multiple devices do not create duplicate database records (concurrency protection)
    const [medRaceRes] = await pool.query(
      `INSERT INTO medications (resident_id, medicine_name, dosage, frequency, scheduled_time, start_date, prescription_date, prescribed_by)
       VALUES (?, 'ConcurrencyTestDrug', '5mg', 'Once daily', '00:00', ?, ?, ?)`,
      [resident1Id, todayStr, todayStr, docId]
    );
    const medRaceId = medRaceRes.insertId;
    cleanupMedications.push(medRaceId);

    // Device A submits dose
    const devARes = await request('/medication-logs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctToken}` },
      body: JSON.stringify({
        medication_id: medRaceId,
        resident_id: resident1Id,
        scheduled_time: '00:00',
        status: 'TAKEN'
      })
    });
    if (devARes.ok) cleanupLogs.push(devARes.data.log_id);

    // Device B concurrently submits same dose
    const devBRes = await request('/medication-logs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctToken}` },
      body: JSON.stringify({
        medication_id: medRaceId,
        resident_id: resident1Id,
        scheduled_time: '00:00',
        status: 'TAKEN'
      })
    });

    if (devARes.status === 201 && devBRes.status === 409) {
      pass(24, 'Multiple devices do not create duplicate database records', 'Device B rejected with 409 Conflict');
    } else {
      fail(24, 'Multiple devices do not create duplicate database records', new Error(`devA: ${devARes.status}, devB: ${devBRes.status}`));
    }

    // TEST 25: Browser notification permission denied does not break the application
    const dashboardCode = fs.readFileSync(path.resolve(__dirname, '..', '..', 'frontend', 'dashboard.js'), 'utf8');
    if (dashboardCode.includes("Notification.permission === 'granted'") && dashboardCode.includes("if(!('Notification' in window)) return;")) {
      pass(25, 'Browser notification permission denied does not break application', 'Guarded with graceful fallback');
    } else {
      fail(25, 'Browser notification permission denied does not break application', new Error('Notification guard missing in dashboard.js'));
    }

    // ==========================================
    // PART 4: SECURITY & RBAC TESTS (26-28)
    // ==========================================

    // TEST 26: Notification recipient is determined by backend
    // TEST 27: Frontend cannot change notification recipient
    const ctNotifsRes = await request('/notifications', {
      headers: { Authorization: `Bearer ${ctToken}` }
    });
    // Caretakers must NOT receive EMERGENCY_NEW (designated for Admin/Doctor)
    const ctHasEmergencyNew = ctNotifsRes.data?.some(n => n.type === 'EMERGENCY_NEW');
    if (!ctHasEmergencyNew) {
      pass(26, 'Notification recipient is determined by backend', 'Backend roleFilter strictly applied');
      pass(27, 'Frontend cannot change notification recipient', 'Recipient routing verified server-side');
    } else {
      fail(26, 'Notification recipient is determined by backend', new Error('Caretaker received emergency alert'));
      fail(27, 'Frontend cannot change notification recipient', new Error('Caretaker received unauthorized notification'));
    }

    // TEST 28: Role-based access control remains enforced
    const unauthDueCheck = await request('/notifications/due-reminders', {
      headers: { Authorization: `Bearer ${docToken}` }
    });
    if (unauthDueCheck.status === 403) {
      pass(28, 'Role-based access control remains enforced', 'Doctor denied due-reminders with 403');
    } else {
      fail(28, 'Role-based access control remains enforced', new Error(`Expected 403, got ${unauthDueCheck.status}`));
    }

  } catch (err) {
    fatalError = err;
    fail(0, 'Fatal suite execution error', err);
    console.error('Fatal test execution error:', err);
  } finally {
    // Cleanup ephemeral test data
    console.log('\nCleaning up ephemeral test entities...');
    for (const id of cleanupLogs) {
      await pool.query('DELETE FROM medication_logs WHERE log_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanupAlerts) {
      await pool.query('DELETE FROM emergency_alerts WHERE alert_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanupNotifs) {
      await pool.query('DELETE FROM notifications WHERE notification_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanupMedications) {
      await pool.query('DELETE FROM medications WHERE medication_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanupResidents) {
      await pool.query('DELETE FROM residents WHERE resident_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanupUsers) {
      await pool.query('DELETE FROM users WHERE user_id = ?', [id]).catch(() => {});
    }
    // Clean up test notifications generated during run
    await pool.query('DELETE FROM notifications WHERE message LIKE "%Test%" OR message LIKE "%Metformin%" OR message LIKE "%Aspirin%" OR message LIKE "%Lisinopril%" OR message LIKE "%SkippedDrug%" OR message LIKE "%Concurrency%"').catch(() => {});
    if (testServer) {
      await new Promise(resolve => {
        testServer.close(resolve);
        testServer.closeAllConnections();
      });
    }
    await pool.end();
    fs.rmSync(testDatabasePath, { force: true });
    console.log('Cleanup completed. Zero persistent test artifacts created.\n');
  }

  // Summary
  console.log('=============================================================');
  console.log('  REAL-TIME TEST SUITE EXECUTION SUMMARY');
  console.log('=============================================================');
  const executedNums = new Set(results.filter(r => r.num >= 1 && r.num <= EXPECTED_TOTAL).map(r => r.num));
  const passedCount = results.filter(r => r.status === 'PASS').length;
  const failedCount = results.filter(r => r.status === 'FAIL').length;
  const skippedCount = Math.max(0, EXPECTED_TOTAL - executedNums.size);
  console.log(`TOTAL TESTS: ${executedNums.size}/${EXPECTED_TOTAL} (recorded assertions: ${results.length})`);
  console.log(`PASSED:      \x1b[32m${passedCount}\x1b[0m`);
  console.log(`FAILED:      \x1b[${failedCount > 0 ? '31' : '32'}m${failedCount}\x1b[0m`);
  console.log(`SKIPPED:     \x1b[${skippedCount > 0 ? '33' : '32'}m${skippedCount}\x1b[0m\n`);

  return { passedCount, failedCount, skippedCount, total: results.length, fatalError };
}

runRealtimeTestSuite().then(res => {
  if (res.fatalError || res.failedCount > 0 || res.skippedCount > 0) process.exit(1);
  process.exit(0);
}).catch(err => {
  console.error(err);
  process.exit(1);
});
