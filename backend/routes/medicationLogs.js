const express = require('express');
const { pool, withTransaction } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { getLocalDateString, getLocalTimeString, formatDateOnly, isMedicationDueOnDate } = require('../utils/dateTime');
const { parsePositiveIntId } = require('../utils/userValidation');
const notifier = require('../utils/notifier');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const router = express.Router();
router.use(authenticateToken);

// GET /api/medication-logs  (optional ?resident_id=)
// Full, never-overwritten history of every administration event.
router.get('/', asyncHandler(async (req, res) => {
  const residentFilterId = req.query.resident_id ? parsePositiveIntId(req.query.resident_id) : null;
  if (req.query.resident_id && !residentFilterId) {
    return res.status(400).json({ error: 'Invalid resident_id query parameter.' });
  }
  const sql = residentFilterId
    ? `SELECT l.*, m.medicine_name, r.full_name AS resident_name, u.name AS given_by_name
       FROM medication_logs l
       JOIN medications m ON m.medication_id = l.medication_id
       JOIN residents r ON r.resident_id = l.resident_id
       LEFT JOIN users u ON u.user_id = l.given_by
       WHERE l.resident_id = ? ORDER BY l.actual_date DESC, l.actual_time DESC`
    : `SELECT l.*, m.medicine_name, r.full_name AS resident_name, u.name AS given_by_name
       FROM medication_logs l
       JOIN medications m ON m.medication_id = l.medication_id
       JOIN residents r ON r.resident_id = l.resident_id
       LEFT JOIN users u ON u.user_id = l.given_by
       ORDER BY l.actual_date DESC, l.actual_time DESC`;
  const [rows] = await pool.query(sql, residentFilterId ? [residentFilterId] : []);
  res.json(rows);
}));

// GET /api/medication-logs/today/schedule
// Computes PENDING vs already-logged doses for today (PENDING is never
// stored — it's the absence of a log row for today's scheduled dose).
router.get('/today/schedule', asyncHandler(async (req, res) => {
  const today = getLocalDateString(new Date());
  const [meds] = await pool.query(
    `SELECT m.*, r.full_name AS resident_name, r.room_number
     FROM medications m JOIN residents r ON r.resident_id = m.resident_id
     WHERE m.start_date <= ? AND (m.end_date IS NULL OR m.end_date >= ?)
     ORDER BY m.scheduled_time`,
    [today, today]
  );
  const [logsToday] = await pool.query(
    `SELECT l.*, u.name AS given_by_name FROM medication_logs l
     LEFT JOIN users u ON u.user_id = l.given_by WHERE l.actual_date = ?`,
    [today]
  );
  const dueMeds = meds.filter(m => isMedicationDueOnDate(m, today, { includeAsNeeded: true }));
  const schedule = dueMeds.map(m => {
    const mTimeShort = String(m.scheduled_time || '').slice(0, 5);
    const log = logsToday.find(l =>
      Number(l.medication_id) === Number(m.medication_id) &&
      String(l.scheduled_time || '').slice(0, 5) === mTimeShort
    );
    return {
      ...m,
      status: log ? log.status : 'PENDING',
      given_by_name: log ? log.given_by_name : null,
      actual_time: log ? log.actual_time : null,
      log_id: log ? log.log_id : null,
    };
  });
  res.json(schedule);
}));

// POST /api/medication-logs  (Caretaker only — records an administration event)
router.post('/', requireRole('CARETAKER'), asyncHandler(async (req, res) => {
  const { medication_id, resident_id, scheduled_time, status, skip_reason } = req.body || {};
  if (!medication_id || !resident_id || !scheduled_time || !status) {
    return res.status(400).json({ error: 'medication_id, resident_id, scheduled_time and status are required.' });
  }
  const parsedMedicationId = parsePositiveIntId(medication_id);
  if (!parsedMedicationId) {
    return res.status(400).json({ error: 'Valid medication_id is required.' });
  }
  const parsedResidentId = parsePositiveIntId(resident_id);
  if (!parsedResidentId) {
    return res.status(400).json({ error: 'Valid resident_id is required.' });
  }
  const cleanScheduledTime = String(scheduled_time).trim();
  if (!TIME_RE.test(cleanScheduledTime)) {
    return res.status(400).json({ error: 'scheduled_time must be in HH:MM or HH:MM:SS format.' });
  }
  if (!['TAKEN', 'MISSED', 'SKIPPED'].includes(status)) {
    return res.status(400).json({ error: 'status must be TAKEN, MISSED or SKIPPED.' });
  }
  if (status === 'SKIPPED' && (!skip_reason || !String(skip_reason).trim())) {
    return res.status(400).json({ error: 'skip_reason is required when status is SKIPPED.' });
  }
  const cleanSkipReason = skip_reason ? String(skip_reason).trim() : null;
  if (cleanSkipReason && cleanSkipReason.length > 255) {
    return res.status(400).json({ error: 'skip_reason must not exceed 255 characters.' });
  }

  const now = new Date();
  const actual_date = getLocalDateString(now);
  const actual_time = getLocalTimeString(now);
  const scheduledTimeShort = cleanScheduledTime.slice(0, 5);

  const txResult = await withTransaction(async (conn) => {
    const [medRows] = await conn.query(
      'SELECT medication_id, resident_id, medicine_name, dosage, scheduled_time, start_date, end_date FROM medications WHERE medication_id = ? LIMIT 1',
      [parsedMedicationId]
    );
    const med = medRows && medRows[0];
    if (!med) {
      return { statusCode: 404, body: { error: 'Prescription not found.' } };
    }
    if (Number(med.resident_id) !== parsedResidentId) {
      return { statusCode: 400, body: { error: 'Medication does not belong to the specified resident.' } };
    }
    const startDateStr = formatDateOnly(med.start_date);
    const endDateStr = med.end_date ? formatDateOnly(med.end_date) : '';
    if (!startDateStr || startDateStr > actual_date || (endDateStr && endDateStr < actual_date)) {
      return { statusCode: 400, body: { error: 'Cannot record administration for an inactive or expired prescription.' } };
    }

    const [residentRows] = await conn.query('SELECT full_name, room_number FROM residents WHERE resident_id = ? LIMIT 1', [parsedResidentId]);
    const resident = residentRows && residentRows[0];
    if (!resident) {
      return { statusCode: 404, body: { error: 'Resident not found.' } };
    }

    // Concurrency & Duplicate Check:
    // Prevent duplicate dose logging for the same prescription today even if a different time is submitted.
    const [existing] = await conn.query(
      `SELECT * FROM medication_logs
       WHERE medication_id = ? AND actual_date = ?
       LIMIT 1`,
      [parsedMedicationId, actual_date]
    );
    if (existing.length > 0) {
      return {
        statusCode: 409,
        body: {
          error: `This medication dose was already recorded as ${existing[0].status}.`,
          log_id: existing[0].log_id,
          status: existing[0].status
        }
      };
    }

    const expectedTimeShort = String(med.scheduled_time || '').slice(0, 5);
    if (scheduledTimeShort !== expectedTimeShort) {
      return {
        statusCode: 400,
        body: { error: `Submitted scheduled_time (${scheduledTimeShort}) does not match the prescription schedule (${expectedTimeShort}).` }
      };
    }

    const [result] = await conn.query(
      `INSERT INTO medication_logs (medication_id, resident_id, scheduled_time, status, given_by,
         actual_date, actual_time, skip_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [parsedMedicationId, parsedResidentId, cleanScheduledTime, status, req.user.user_id, actual_date, actual_time, cleanSkipReason]
    );

    if (status !== 'TAKEN') {
      await conn.query(
        `INSERT INTO notifications (resident_id, target_role, type, severity, message, related_id)
         VALUES (?, 'ADMINISTRATOR,DOCTOR', ?, 'MEDIUM', ?, ?)`,
        [parsedResidentId, status === 'MISSED' ? 'MEDICINE_MISSED' : 'MEDICINE_SKIPPED',
         `${med.medicine_name} was ${status.toLowerCase()} for ${resident.full_name}`.slice(0, 500), result.insertId]
      );
    }

    // Mark pending reminders for this medication today as read once the dose is logged (TAKEN, MISSED, or SKIPPED)
    await conn.query(
      `UPDATE notifications SET is_read = 1
       WHERE type = 'MEDICINE_REMINDER' AND related_id = ? AND is_read = 0`,
      [parsedMedicationId]
    );

    return {
      statusCode: 201,
      body: {
        log_id: result.insertId,
        medication_id: parsedMedicationId,
        resident_id: parsedResidentId,
        resident_name: resident.full_name,
        room_number: resident.room_number,
        medicine_name: med.medicine_name,
        dosage: med.dosage,
        scheduled_time: cleanScheduledTime,
        status,
        given_by: req.user.user_id,
        given_by_name: req.user.name,
        actual_date,
        actual_time
      }
    };
  });

  if (txResult.statusCode !== 201) {
    return res.status(txResult.statusCode).json(txResult.body);
  }

  // Broadcast real-time medication administered event
  notifier.broadcastMedicationAdministered(txResult.body);

  res.status(201).json(txResult.body);
}));

module.exports = router;
