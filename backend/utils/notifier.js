const { pool } = require('../database/db');
const { getLocalDateString, getLocalTimeString, toSqlUtcDatetime, isMedicationDueOnDate } = require('./dateTime');

// In-memory set of connected SSE clients: { res, user_id, role, connected_at }
const clients = new Set();
const E164_PHONE_NUMBER = /^\+[1-9]\d{7,14}$/;

function getTwilioConfig() {
  const accountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const fromNumber = (process.env.TWILIO_PHONE_NUMBER || '').trim();
  if (!accountSid || !authToken || !fromNumber) {
    return null;
  }
  return { accountSid, authToken, fromNumber };
}

function escapeXml(value) {
  return String(value).replace(/[<>&"']/g, character => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    '"': '&quot;',
    "'": '&apos;'
  })[character]);
}

async function submitTwilioRequest(config, userId, channel, resource, fields) {
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/${resource}.json`;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      console.error(`[Notifier] Twilio ${channel} request failed for staff user ${userId} (HTTP ${response.status}).`);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[Notifier] Twilio ${channel} request failed for staff user ${userId}: ${err.message}`);
    return false;
  }
}

async function sendTwilioEmergencyAlert(alert, resident) {
  const emptyReport = {
    status: 'not_configured',
    staff_count: 0,
    recipient_count: 0,
    invalid_number_count: 0,
    sms: { submitted: 0, failed: 0 },
    voice: { submitted: 0, failed: 0 }
  };
  const config = getTwilioConfig();
  if (!config) return emptyReport;

  if (!E164_PHONE_NUMBER.test(config.fromNumber)) {
    console.error('[Notifier] TWILIO_PHONE_NUMBER must be in E.164 format.');
    return { ...emptyReport, status: 'failed' };
  }

  let staff;
  try {
    [staff] = await pool.query(
      `SELECT user_id, mobile_number FROM users
       WHERE status = 'ACTIVE' AND role IN ('ADMINISTRATOR', 'DOCTOR')`
    );
  } catch (err) {
    console.error('[Notifier] Could not load emergency alert recipients for Twilio:', err.message);
    return { ...emptyReport, status: 'failed' };
  }

  const recipients = staff.filter(user => E164_PHONE_NUMBER.test((user.mobile_number || '').trim()));
  const report = {
    ...emptyReport,
    status: 'no_recipients',
    staff_count: staff.length,
    recipient_count: recipients.length,
    invalid_number_count: staff.length - recipients.length
  };
  if (!recipients.length) return report;

  const room = resident.room_number ? `Room ${resident.room_number}` : 'Room not listed';
  const message = `ELDERCARE EMERGENCY: ${alert.emergency_type} for ${resident.full_name}, ${room}. Priority ${alert.priority || 'HIGH'}. Alert #${alert.alert_id}. Please check the dashboard.`;
  const voiceXml = `<Response><Say>${escapeXml(message)}</Say></Response>`;
  const tasks = recipients.flatMap(user => [
    submitTwilioRequest(config, user.user_id, 'SMS', `Messages`, {
      To: user.mobile_number.trim(),
      From: config.fromNumber,
      Body: message
    }).then(submitted => {
      report.sms[submitted ? 'submitted' : 'failed'] += 1;
    }),
    submitTwilioRequest(config, user.user_id, 'voice call', `Calls`, {
      To: user.mobile_number.trim(),
      From: config.fromNumber,
      Twiml: voiceXml
    }).then(submitted => {
      report.voice[submitted ? 'submitted' : 'failed'] += 1;
    })
  ]);
  await Promise.all(tasks);

  const submittedCount = report.sms.submitted + report.voice.submitted;
  const failedCount = report.sms.failed + report.voice.failed;
  report.status = failedCount === 0 ? 'submitted' : submittedCount > 0 ? 'partial_failure' : 'failed';
  return report;
}

const MAX_CLIENTS_PER_USER = 5;

/**
 * Register an SSE client connection (prune stale sockets and enforce per-user cap)
 */
function addClient(client) {
  const sameUser = [];
  for (const existing of clients) {
    if (existing.res.writableEnded || existing.res.destroyed) {
      clients.delete(existing);
      continue;
    }
    if (String(existing.user_id) === String(client.user_id)) {
      sameUser.push(existing);
    }
  }
  while (sameUser.length >= MAX_CLIENTS_PER_USER) {
    const oldest = sameUser.shift();
    try { oldest.res.end(); } catch (_) {}
    clients.delete(oldest);
  }

  clients.add(client);
  // Send initial ping
  try {
    client.res.write(': connected\n\n');
  } catch (err) {
    clients.delete(client);
  }
}

/**
 * Remove an SSE client connection
 */
function removeClient(client) {
  clients.delete(client);
}

/**
 * Disconnect any open SSE connections belonging to a user whose session was revoked.
 */
function disconnectUserClients(userId, minValidVersion = null) {
  for (const client of clients) {
    if (String(client.user_id) !== String(userId)) continue;
    if (minValidVersion !== null && Number(client.token_version ?? 0) >= Number(minValidVersion)) {
      continue;
    }
    try {
      client.res.write(`event: session_revoked\ndata: ${JSON.stringify({ reason: 'password_reset' })}\n\n`);
      client.res.end();
    } catch (err) {}
    clients.delete(client);
  }
}

/**
 * Broadcast an event payload to matching clients
 * @param {string} eventName 
 * @param {object} data 
 * @param {object} filter { target_role, target_user_id }
 */
function broadcast(eventName, data, filter = {}) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of clients) {
    if (filter.target_user_id && client.user_id !== filter.target_user_id) {
      continue;
    }
    if (filter.target_role) {
      // support comma-separated or array of roles
      const allowedRoles = Array.isArray(filter.target_role)
        ? filter.target_role
        : filter.target_role.split(',').map(r => r.trim());
      if (!allowedRoles.includes(client.role)) {
        continue;
      }
    }
    try {
      client.res.write(payload);
    } catch (err) {
      clients.delete(client);
    }
  }
}

/**
 * Send an emergency alert notification to all Admins and Doctors
 */
async function sendEmergencyNotification(alert, resident, creatorUser) {
  try {
    const meta = {
      alert_id: alert.alert_id,
      resident_id: alert.resident_id,
      resident_name: resident ? resident.full_name : 'Unknown Resident',
      room_number: resident ? resident.room_number : 'N/A',
      emergency_type: alert.emergency_type,
      priority: alert.priority || 'HIGH',
      description: alert.description || '',
      created_by_name: creatorUser ? creatorUser.name : 'Caretaker',
      created_at: alert.created_at || new Date().toISOString()
    };

    // Broadcast in real-time to ADMINISTRATOR and DOCTOR connected clients
    broadcast('emergency_alert', meta, { target_role: ['ADMINISTRATOR', 'DOCTOR'] });
  } catch (err) {
    console.error('[Notifier] Failed to broadcast emergency notification:', err.message);
  }

  return sendTwilioEmergencyAlert(alert, resident);
}

/**
 * Broadcast emergency resolution event to clear the active notification/modal
 */
function broadcastEmergencyResolved(alertId, resolvedByUserName) {
  try {
    broadcast('emergency_resolved', {
      alert_id: alertId,
      resolved_by: resolvedByUserName,
      resolved_at: new Date().toISOString()
    }, { target_role: ['ADMINISTRATOR', 'DOCTOR', 'CARETAKER'] });
  } catch (err) {
    console.error('[Notifier] Failed to broadcast emergency resolved:', err.message);
  }
}

/**
 * Check for due medications today and dispatch reminders to Caretakers.
 * Rules:
 * - Active prescription: start_date <= today and (end_date IS NULL or end_date >= today)
 * - Scheduled time <= current local time (HH:MM:SS)
 * - Not already logged today (TAKEN, MISSED, or SKIPPED)
 * - Has not already generated a MEDICINE_REMINDER notification for today's scheduled dose
 */
let reminderCheckPromise = null;

async function checkAndEmitMedicationReminders() {
  if (reminderCheckPromise) {
    return reminderCheckPromise;
  }
  reminderCheckPromise = runMedicationReminderCheck().finally(() => {
    reminderCheckPromise = null;
  });
  return reminderCheckPromise;
}

async function runMedicationReminderCheck() {
  try {
    const now = new Date();
    const currentTime = getLocalTimeString(now);
    const today = getLocalDateString(now);

    // Fetch active prescriptions with scheduled_time <= currentTime
    const [prescriptions] = await pool.query(
      `SELECT m.*, r.full_name AS resident_name, r.room_number
       FROM medications m
       JOIN residents r ON r.resident_id = m.resident_id
       WHERE m.start_date <= ? AND (m.end_date IS NULL OR m.end_date >= ?)
       ORDER BY m.scheduled_time ASC`,
      [today, today]
    );

    if (!prescriptions || prescriptions.length === 0) {
      return [];
    }

    // Fetch today's administration logs
    const [todayLogs] = await pool.query(
      `SELECT medication_id, scheduled_time, status FROM medication_logs WHERE actual_date = ?`,
      [today]
    );

    // Map existing logs: key = `${medication_id}_${scheduled_time}`
    const loggedKeys = new Set(
      todayLogs.map(l => `${l.medication_id}_${l.scheduled_time.slice(0, 5)}`)
    );

    // Fetch notifications generated today for MEDICINE_REMINDER
    const [existingReminders] = await pool.query(
      `SELECT related_id, metadata, created_at FROM notifications 
       WHERE type = 'MEDICINE_REMINDER' AND created_at >= ?`,
      [toSqlUtcDatetime(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0))]
    );

    const remindedKeys = new Set();
    for (const rem of existingReminders) {
      if (rem.metadata) {
        try {
          const parsed = JSON.parse(rem.metadata);
          if (parsed.scheduled_time && rem.related_id) {
            remindedKeys.add(`${rem.related_id}_${parsed.scheduled_time.slice(0, 5)}`);
          }
        } catch (e) {}
      }
    }

    const newlyDispatched = [];

    for (const med of prescriptions) {
      if (!isMedicationDueOnDate(med, today, { includeAsNeeded: false })) {
        continue;
      }
      const medTime = (med.scheduled_time || '').slice(0, 5); // "HH:MM"
      const curTimeShort = currentTime.slice(0, 5);

      // Check if scheduled time has arrived or passed for today
      if (medTime > curTimeShort) {
        // Scheduled in the future for today
        continue;
      }

      const key = `${med.medication_id}_${medTime}`;

      // If already logged as TAKEN, MISSED, or SKIPPED, do not remind!
      if (loggedKeys.has(key)) {
        continue;
      }

      // If already reminded today, do not spam repeatedly
      if (remindedKeys.has(key)) {
        continue;
      }

      // Create a reminder notification in the database for Caretakers
      const meta = {
        medication_id: med.medication_id,
        resident_id: med.resident_id,
        resident_name: med.resident_name,
        room_number: med.room_number || 'N/A',
        medicine_name: med.medicine_name,
        dosage: med.dosage,
        dose_quantity: med.dose_quantity,
        frequency: med.frequency,
        scheduled_time: med.scheduled_time,
        before_after_food: med.before_after_food,
        instructions: med.special_instructions || '',
        prescription_purpose: med.prescription_purpose || '',
        date: today
      };

      const message = `Medication Reminder: ${med.medicine_name} (${med.dosage}) due for ${med.resident_name} (${med.room_number ? 'Room ' + med.room_number : 'Room N/A'})`.slice(0, 500);

      const [res] = await pool.query(
        `INSERT INTO notifications (resident_id, target_role, type, severity, message, metadata, related_id, is_read)
         VALUES (?, 'CARETAKER', 'MEDICINE_REMINDER', 'HIGH', ?, ?, ?, 0)`,
        [med.resident_id, message, JSON.stringify(meta), med.medication_id]
      );

      const reminderPayload = {
        notification_id: res.insertId,
        type: 'MEDICINE_REMINDER',
        severity: 'HIGH',
        message,
        metadata: meta,
        related_id: med.medication_id,
        created_at: new Date().toISOString()
      };

      // Broadcast to all active CARETAKER clients
      broadcast('medication_reminder', reminderPayload, { target_role: 'CARETAKER' });

      remindedKeys.add(key);
      newlyDispatched.push(reminderPayload);
    }

    return newlyDispatched;
  } catch (err) {
    console.error('[Notifier] Error checking medication reminders:', err.message);
    return [];
  }
}

/**
 * Broadcast event when a medication is marked as taken
 */
function broadcastMedicationAdministered(logData) {
  try {
    broadcast('medication_administered', logData, { target_role: ['CARETAKER', 'ADMINISTRATOR', 'DOCTOR'] });
  } catch (err) {
    console.error('[Notifier] Error broadcasting medication administration:', err.message);
  }
}

function broadcastAbnormalReading(readingAlert) {
  try {
    broadcast('abnormal_reading', readingAlert, { target_role: ['ADMINISTRATOR', 'DOCTOR'] });
  } catch (err) {
    console.error('[Notifier] Error broadcasting abnormal reading:', err.message);
  }
}

// Background scheduler tick every 30 seconds
let schedulerInterval = null;

async function pruneRevokedSseClients() {
  if (clients.size === 0) return;
  const uniqueIds = [...new Set([...clients].map(c => c.user_id).filter(Boolean))];
  if (uniqueIds.length === 0) return;

  try {
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const [rows] = await pool.query(
      `SELECT user_id, status, token_version FROM users WHERE user_id IN (${placeholders})`,
      uniqueIds
    );
    const byId = new Map(rows.map(r => [String(r.user_id), r]));

    for (const client of clients) {
      const userRow = byId.get(String(client.user_id));
      if (
        !userRow ||
        userRow.status !== 'ACTIVE' ||
        Number(userRow.token_version ?? 0) !== Number(client.token_version ?? 0)
      ) {
        try {
          client.res.write(`event: session_revoked\ndata: ${JSON.stringify({ reason: 'session_invalidated' })}\n\n`);
          client.res.end();
        } catch (err) {}
        clients.delete(client);
      }
    }
  } catch (err) {
    console.error('[Notifier] Error pruning revoked SSE clients:', err.code || 'PRUNE_ERROR');
  }
}

function startScheduler() {
  if (schedulerInterval) return;
  schedulerInterval = setInterval(() => {
    // Keepalive ping for SSE connections every 30 seconds
    for (const client of clients) {
      if (client.res.writableEnded || client.res.destroyed) {
        clients.delete(client);
        continue;
      }
      try {
        client.res.write(': keepalive\n\n');
      } catch (err) {
        clients.delete(client);
      }
    }
    // Check revoked/inactive SSE clients (supports multi-instance revocation)
    pruneRevokedSseClients();
    // Check due medications
    checkAndEmitMedicationReminders();
  }, 30000);
  schedulerInterval.unref();
}

function stopScheduler() {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}

startScheduler();

module.exports = {
  addClient,
  removeClient,
  disconnectUserClients,
  pruneRevokedSseClients,
  broadcast,
  sendEmergencyNotification,
  broadcastEmergencyResolved,
  checkAndEmitMedicationReminders,
  broadcastMedicationAdministered,
  broadcastAbnormalReading,
  stopScheduler,
  clients
};
