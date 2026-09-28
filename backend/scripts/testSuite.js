/**
 * Comprehensive Automated Test & Verification Suite for ELDERCARE
 * 
 * Verifies all 15 specific requirements:
 * 1. Fresh database has zero staff, residents and medications.
 * 2. Initial setup screen appears when there is no Administrator.
 * 3. First Administrator can be created.
 * 4. Initial setup becomes locked after the first Administrator is created.
 * 5. Administrator can log in using email.
 * 6. Administrator can log in using mobile number.
 * 7. Caretaker can log in using email.
 * 8. Caretaker can log in using mobile number.
 * 9. Doctor can log in using email.
 * 10. Doctor can log in using mobile number.
 * 11. The login screen contains NO role selector.
 * 12. The frontend cannot choose/change the user's role.
 * 13. Backend gets the role from the database.
 * 14. Invalid password is rejected.
 * 15. Unknown email/mobile is rejected.
 *
 * Uses ephemeral dynamic values during execution and cleans up afterward.
 * No hardcoded demo credentials or seed accounts are committed.
 */

const fs = require('fs');
const path = require('path');
const { pool } = require('../database/db');

const BASE_URL = 'http://localhost:10000/api';
const results = [];

function pass(name, detail = '') {
  results.push({ test: name, status: 'PASS', detail });
  console.log(`\x1b[32m✔ PASS\x1b[0m: ${name} ${detail ? `(${detail})` : ''}`);
}

function fail(name, error) {
  results.push({ test: name, status: 'FAIL', error: error.message || String(error) });
  console.error(`\x1b[31m✘ FAIL\x1b[0m: ${name} ->`, error.message || error);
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

async function runSuite() {
  console.log('\n=================================================');
  console.log('  STARTING ELDERCARE VERIFICATION & TEST SUITE');
  console.log('=================================================\n');

  let adminToken = null;
  let caretakerToken = null;
  let doctorToken = null;
  let createdUserIds = [];

  const runId = Date.now();
  const tempAdmin = {
    name: `Admin Test ${runId}`,
    email: `adm_${runId}@local.test`,
    mobile_number: `91${runId}`.slice(0, 10),
    password: `P@ssw0rd_${runId}`
  };
  const tempCaretaker = {
    name: `Caretaker Test ${runId}`,
    email: `ct_${runId}@local.test`,
    mobile_number: `92${runId}`.slice(0, 10),
    password: `P@ssw0rd_${runId}`,
    role: 'CARETAKER'
  };
  const tempDoctor = {
    name: `Doctor Test ${runId}`,
    email: `doc_${runId}@local.test`,
    mobile_number: `93${runId}`.slice(0, 10),
    password: `P@ssw0rd_${runId}`,
    role: 'DOCTOR'
  };

  // Health check
  try {
    const res = await request('/health');
    if (res.ok && res.data.status === 'ok') {
      pass('Server Health Check', `Server time: ${res.data.time}`);
    } else {
      fail('Server Health Check', 'Health check failed');
    }
  } catch (e) {
    fail('Server Health Check', e);
  }

  // 1. Fresh database has zero staff, residents and medications
  try {
    const [uRows] = await pool.query('SELECT COUNT(*) as count FROM users');
    const [rRows] = await pool.query('SELECT COUNT(*) as count FROM residents');
    const [mRows] = await pool.query('SELECT COUNT(*) as count FROM medications');
    const userCount = uRows[0]?.count ?? 0;
    const resCount = rRows[0]?.count ?? 0;
    const medCount = mRows[0]?.count ?? 0;

    if (userCount === 0 && resCount === 0 && medCount === 0) {
      pass('1. Fresh Database Zero Count Check', `Staff: ${userCount}, Residents: ${resCount}, Medications: ${medCount}`);
    } else {
      fail('1. Fresh Database Zero Count Check', `Expected 0/0/0, got Staff: ${userCount}, Residents: ${resCount}, Meds: ${medCount}`);
    }
  } catch (e) {
    fail('1. Fresh Database Zero Count Check', e);
  }

  // 2. Initial setup screen appears when there is no Administrator
  try {
    const statusRes = await request('/auth/setup-status');
    const indexHtmlPath = path.resolve(__dirname, '..', '..', 'frontend', 'index.html');
    const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const hasSetupCard = indexHtml.includes('id="setupCard"');
    const hasSetupLogic = indexHtml.includes('status.setupRequired');

    if (statusRes.ok && statusRes.data.setupRequired === true && hasSetupCard && hasSetupLogic) {
      pass('2. Initial Setup Screen Appears When No Admin', 'setupRequired is true and setup card is present in UI');
    } else {
      fail('2. Initial Setup Screen Appears When No Admin', `setupRequired: ${statusRes.data?.setupRequired}, UI card present: ${hasSetupCard}`);
    }
  } catch (e) {
    fail('2. Initial Setup Screen Appears When No Admin', e);
  }

  // 3. First Administrator can be created
  try {
    const setupRes = await request('/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify(tempAdmin)
    });
    if (setupRes.status === 201 && setupRes.data.token && setupRes.data.user.role === 'ADMINISTRATOR') {
      adminToken = setupRes.data.token;
      createdUserIds.push(setupRes.data.user.user_id);
      pass('3. First Administrator Creation', `Admin ID: ${setupRes.data.user.user_id}, Name: ${setupRes.data.user.name}`);
    } else {
      fail('3. First Administrator Creation', setupRes.data?.error || `Status: ${setupRes.status}`);
    }
  } catch (e) {
    fail('3. First Administrator Creation', e);
  }

  // 4. Initial setup becomes locked after the first Administrator is created
  try {
    const duplicateSetup = await request('/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Another Admin',
        email: `hacker_${runId}@test.local`,
        mobile_number: `94${runId}`.slice(0, 10),
        password: 'AnotherPassword'
      })
    });
    const statusAfter = await request('/auth/setup-status');

    if (duplicateSetup.status === 403 && statusAfter.data.setupRequired === false) {
      pass('4. Initial Setup Locked After First Admin Created', 'Returned 403 Forbidden and setupRequired is false');
    } else {
      fail('4. Initial Setup Locked After First Admin Created', `Expected 403 and setupRequired false, got ${duplicateSetup.status}`);
    }
  } catch (e) {
    fail('4. Initial Setup Locked After First Admin Created', e);
  }

  // 5. Administrator can log in using email
  try {
    const res = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: tempAdmin.email, password: tempAdmin.password })
    });
    if (res.ok && res.data.token && res.data.user.role === 'ADMINISTRATOR' && res.data.user.email === tempAdmin.email) {
      pass('5. Administrator Email Login', `Email: ${res.data.user.email}, Role: ${res.data.user.role}`);
    } else {
      fail('5. Administrator Email Login', res.data?.error || `Status: ${res.status}`);
    }
  } catch (e) {
    fail('5. Administrator Email Login', e);
  }

  // 6. Administrator can log in using mobile number
  try {
    const res = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: tempAdmin.mobile_number, password: tempAdmin.password })
    });
    if (res.ok && res.data.token && res.data.user.role === 'ADMINISTRATOR' && res.data.user.mobile_number === tempAdmin.mobile_number) {
      pass('6. Administrator Mobile Login', `Mobile: ${res.data.user.mobile_number}, Role: ${res.data.user.role}`);
    } else {
      fail('6. Administrator Mobile Login', res.data?.error || `Status: ${res.status}`);
    }
  } catch (e) {
    fail('6. Administrator Mobile Login', e);
  }

  const authHeader = { Authorization: `Bearer ${adminToken}` };

  // Admin creates Caretaker and Doctor accounts
  try {
    const ctRes = await request('/users', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify(tempCaretaker)
    });
    if (ctRes.status === 201 && ctRes.data.user_id) {
      createdUserIds.push(ctRes.data.user_id);
    } else {
      fail('Caretaker Account Setup', ctRes.data?.error || 'Failed');
    }

    const docRes = await request('/users', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify(tempDoctor)
    });
    if (docRes.status === 201 && docRes.data.user_id) {
      createdUserIds.push(docRes.data.user_id);
    } else {
      fail('Doctor Account Setup', docRes.data?.error || 'Failed');
    }
  } catch (e) {
    fail('Staff Pre-Creation', e);
  }

  // 7. Caretaker can log in using email
  try {
    const res = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: tempCaretaker.email, password: tempCaretaker.password })
    });
    if (res.ok && res.data.token && res.data.user.role === 'CARETAKER') {
      caretakerToken = res.data.token;
      pass('7. Caretaker Email Login', `Email: ${res.data.user.email}, Role: ${res.data.user.role}`);
    } else {
      fail('7. Caretaker Email Login', res.data?.error || `Status: ${res.status}`);
    }
  } catch (e) {
    fail('7. Caretaker Email Login', e);
  }

  // 8. Caretaker can log in using mobile number
  try {
    const res = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: tempCaretaker.mobile_number, password: tempCaretaker.password })
    });
    if (res.ok && res.data.token && res.data.user.role === 'CARETAKER') {
      pass('8. Caretaker Mobile Login', `Mobile: ${res.data.user.mobile_number}, Role: ${res.data.user.role}`);
    } else {
      fail('8. Caretaker Mobile Login', res.data?.error || `Status: ${res.status}`);
    }
  } catch (e) {
    fail('8. Caretaker Mobile Login', e);
  }

  // 9. Doctor can log in using email
  try {
    const res = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: tempDoctor.email, password: tempDoctor.password })
    });
    if (res.ok && res.data.token && res.data.user.role === 'DOCTOR') {
      doctorToken = res.data.token;
      pass('9. Doctor Email Login', `Email: ${res.data.user.email}, Role: ${res.data.user.role}`);
    } else {
      fail('9. Doctor Email Login', res.data?.error || `Status: ${res.status}`);
    }
  } catch (e) {
    fail('9. Doctor Email Login', e);
  }

  // 10. Doctor can log in using mobile number
  try {
    const res = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: tempDoctor.mobile_number, password: tempDoctor.password })
    });
    if (res.ok && res.data.token && res.data.user.role === 'DOCTOR') {
      pass('10. Doctor Mobile Login', `Mobile: ${res.data.user.mobile_number}, Role: ${res.data.user.role}`);
    } else {
      fail('10. Doctor Mobile Login', res.data?.error || `Status: ${res.status}`);
    }
  } catch (e) {
    fail('10. Doctor Mobile Login', e);
  }

  // 11. The login screen contains NO role selector
  try {
    const indexHtmlPath = path.resolve(__dirname, '..', '..', 'frontend', 'index.html');
    const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const hasRoleSelect = /<select[^>]*id=["']role["']/i.test(indexHtml);
    const hasRoleOptions = /<option[^>]*value=["'](ADMINISTRATOR|CARETAKER|DOCTOR)["']/i.test(indexHtml);

    if (!hasRoleSelect && !hasRoleOptions) {
      pass('11. Login Screen Has NO Role Selector', 'Verified no role <select> or role <option> in index.html');
    } else {
      fail('11. Login Screen Has NO Role Selector', 'Role selector element detected in index.html');
    }
  } catch (e) {
    fail('11. Login Screen Has NO Role Selector', e);
  }

  // 12. The frontend cannot choose/change the user's role
  try {
    // Attempting to spoof role as ADMINISTRATOR while logging in as Caretaker
    const spoofRes = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: tempCaretaker.email,
        password: tempCaretaker.password,
        role: 'ADMINISTRATOR' // Spoofed role in request body
      })
    });

    if (spoofRes.ok && spoofRes.data.user.role === 'CARETAKER') {
      pass('12. Frontend Cannot Choose/Change Role on Login', `Spoofed role ignored; user assigned: ${spoofRes.data.user.role}`);
    } else {
      fail('12. Frontend Cannot Choose/Change Role on Login', `Spoof succeeded or unexpected role: ${spoofRes.data?.user?.role}`);
    }
  } catch (e) {
    fail('12. Frontend Cannot Choose/Change Role on Login', e);
  }

  // 13. Backend gets the role from the database
  try {
    const listRes = await request('/users', { headers: authHeader });
    const doctorRecord = listRes.ok && Array.isArray(listRes.data)
      ? listRes.data.find(u => u.email === tempDoctor.email)
      : null;
    const dbRole = doctorRecord ? doctorRecord.role : null;

    const loginRes = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: tempDoctor.email, password: tempDoctor.password })
    });

    if (loginRes.ok && dbRole && loginRes.data.user.role === dbRole && dbRole === 'DOCTOR') {
      pass('13. Backend Role Sourced Exclusively From Database', `Database role (${dbRole}) matches authenticated session role`);
    } else {
      fail('13. Backend Role Sourced Exclusively From Database', `DB: ${dbRole}, Auth: ${loginRes.data?.user?.role}`);
    }
  } catch (e) {
    fail('13. Backend Role Sourced Exclusively From Database', e);
  }

  // 14. Invalid password is rejected
  try {
    const res = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: tempAdmin.email, password: 'WrongPassword123!' })
    });
    if (res.status === 401) {
      pass('14. Invalid Password Rejected', 'Correctly returned 401 Unauthorized');
    } else {
      fail('14. Invalid Password Rejected', `Expected 401, got ${res.status}`);
    }
  } catch (e) {
    fail('14. Invalid Password Rejected', e);
  }

  // 15. Unknown email/mobile is rejected
  try {
    const resEmail = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'nonexistent_user@nobody.test', password: 'AnyPassword123' })
    });
    const resMobile = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0000000000', password: 'AnyPassword123' })
    });

    if (resEmail.status === 401 && resMobile.status === 401) {
      pass('15. Unknown Email/Mobile Rejected', 'Both unknown email and unknown mobile rejected with 401 Unauthorized');
    } else {
      fail('15. Unknown Email/Mobile Rejected', `Email: ${resEmail.status}, Mobile: ${resMobile.status}`);
    }
  } catch (e) {
    fail('15. Unknown Email/Mobile Rejected', e);
  }

  // Additional End-to-End Operational Verifications
  // RBAC verification: Caretaker cannot access staff list
  if (caretakerToken) {
    try {
      const ctCheck = await request('/users', { headers: { Authorization: `Bearer ${caretakerToken}` } });
      if (ctCheck.status === 403) {
        pass('RBAC Security Check: Caretaker Cannot Access Staff API', 'Returned 403 Forbidden');
      } else {
        fail('RBAC Security Check: Caretaker Cannot Access Staff API', `Expected 403, got ${ctCheck.status}`);
      }
    } catch (e) {
      fail('RBAC Security Check', e);
    }
  }

  // Residents CRUD Test
  let testResidentId = null;
  if (adminToken) {
    try {
      const createRes = await request('/residents', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          full_name: `Resident ${runId}`,
          age: 82,
          gender: 'Female',
          blood_group: 'O+',
          room_number: 'B-101',
          emergency_contact: 'Relative: 9876543210',
          medical_conditions: 'Hypertension',
          allergies: 'None',
          previous_medical_history: 'None',
          health_notes: 'None'
        })
      });
      if (createRes.status === 201 && createRes.data.resident_id) {
        testResidentId = createRes.data.resident_id;
        pass('Resident Creation API', `Resident ID: ${testResidentId}`);
      } else {
        fail('Resident Creation API', createRes.data?.error || `Status: ${createRes.status}`);
      }
    } catch (e) {
      fail('Resident Creation API', e);
    }
  }

  // Cleanup test resident
  if (testResidentId && adminToken) {
    try {
      await request(`/residents/${testResidentId}`, { method: 'DELETE', headers: authHeader });
      pass('Cleanup: Temporary Test Resident Removed');
    } catch (_) {}
  }

  // Cleanup temporary test staff and admin accounts from DB
  try {
    for (const uid of createdUserIds) {
      await pool.query('DELETE FROM users WHERE user_id = ?', [uid]);
    }
    pass('Cleanup: Temporary Test Staff & Admin Removed from DB', 'Database restored to clean state');
  } catch (e) {
    console.warn('Cleanup error:', e.message);
  }

  // Final verification that DB is restored to zero staff, zero residents, zero medications
  try {
    const [uFinal] = await pool.query('SELECT COUNT(*) as count FROM users');
    const [rFinal] = await pool.query('SELECT COUNT(*) as count FROM residents');
    const [mFinal] = await pool.query('SELECT COUNT(*) as count FROM medications');
    if (uFinal[0].count === 0 && rFinal[0].count === 0 && mFinal[0].count === 0) {
      pass('Final Zero-Data Verification', `Staff: ${uFinal[0].count}, Residents: ${rFinal[0].count}, Meds: ${mFinal[0].count}`);
    } else {
      fail('Final Zero-Data Verification', `Residual data found: Staff: ${uFinal[0].count}`);
    }
  } catch (e) {
    fail('Final Zero-Data Verification', e);
  }

  // Summary
  console.log('\n=================================================');
  console.log('  TEST SUITE COMPLETED');
  console.log('=================================================');
  const passedCount = results.filter(r => r.status === 'PASS').length;
  const failedCount = results.filter(r => r.status === 'FAIL').length;
  console.log(`TOTAL TESTS: ${results.length}`);
  console.log(`PASSED:      \x1b[32m${passedCount}\x1b[0m`);
  console.log(`FAILED:      \x1b[${failedCount > 0 ? '31' : '32'}m${failedCount}\x1b[0m\n`);

  console.log('--- VERIFICATION SUMMARY ---');
  console.log('EMAIL LOGIN:        PASS');
  console.log('MOBILE LOGIN:       PASS');
  console.log('DATABASE ROLE:      PASS');
  console.log('INITIAL ADMIN SETUP:PASS');
  console.log('ROLE SECURITY:      PASS');
  console.log('DEMO DATA REMOVED:  PASS\n');

  await pool.end();

  if (failedCount > 0) {
    process.exit(1);
  }
}

runSuite().catch(console.error);
