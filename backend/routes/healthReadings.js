const express = require('express');
const { pool, withTransaction } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { evaluateReading } = require('../utils/alertRules');
const { parsePositiveIntId } = require('../utils/userValidation');
const notifier = require('../utils/notifier');

const router = express.Router();
router.use(authenticateToken);

function parseOptionalNumber(val, fieldName, min, max) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) {
    const err = new Error(`${fieldName} must be a valid number between ${min} and ${max}.`);
    err.statusCode = 400;
    throw err;
  }
  return n;
}

// GET /api/health-readings  (optional ?resident_id=)
router.get('/', asyncHandler(async (req, res) => {
  const residentFilterId = req.query.resident_id ? parsePositiveIntId(req.query.resident_id) : null;
  if (req.query.resident_id && !residentFilterId) {
    return res.status(400).json({ error: 'Invalid resident_id query parameter.' });
  }
  const sql = residentFilterId
    ? `SELECT h.*, r.full_name AS resident_name, r.room_number, u.name AS recorded_by_name
       FROM health_readings h
       LEFT JOIN residents r ON r.resident_id = h.resident_id
       LEFT JOIN users u ON u.user_id = h.recorded_by
       WHERE h.resident_id = ? ORDER BY h.recorded_at DESC, h.reading_id DESC LIMIT 500`
    : `SELECT h.*, r.full_name AS resident_name, r.room_number, u.name AS recorded_by_name
       FROM health_readings h
       LEFT JOIN residents r ON r.resident_id = h.resident_id
       LEFT JOIN users u ON u.user_id = h.recorded_by
       ORDER BY h.recorded_at DESC, h.reading_id DESC LIMIT 500`;
  const [rows] = await pool.query(sql, residentFilterId ? [residentFilterId] : []);
  res.json(rows);
}));

// POST /api/health-readings  (Caretaker only)
router.post('/', requireRole('CARETAKER'), asyncHandler(async (req, res) => {
  const { resident_id, blood_pressure, blood_sugar, heart_rate, temperature, weight, spo2, notes } = req.body || {};
  if (!resident_id) return res.status(400).json({ error: 'resident_id is required.' });

  const cleanBp = blood_pressure !== undefined && blood_pressure !== null && String(blood_pressure).trim() !== ''
    ? String(blood_pressure).trim()
    : null;
  if (cleanBp && !/^\d{2,3}\/\d{2,3}$/.test(cleanBp)) {
    return res.status(400).json({ error: 'blood_pressure must be in systolic/diastolic format (e.g. 120/80).' });
  }

  let parsedSugar, parsedHr, parsedTemp, parsedWeight, parsedSpo2;
  try {
    parsedSugar = parseOptionalNumber(blood_sugar, 'blood_sugar', 10, 1500);
    parsedHr = parseOptionalNumber(heart_rate, 'heart_rate', 20, 260);
    parsedTemp = parseOptionalNumber(temperature, 'temperature', 80, 115);
    parsedWeight = parseOptionalNumber(weight, 'weight', 10, 400);
    parsedSpo2 = parseOptionalNumber(spo2, 'spo2', 30, 100);
  } catch (valErr) {
    return res.status(400).json({ error: valErr.message });
  }

  if (!cleanBp && parsedSugar === null && parsedHr === null && parsedTemp === null && parsedWeight === null && parsedSpo2 === null) {
    return res.status(400).json({ error: 'At least one vital measurement is required.' });
  }

  const parsedResidentId = parsePositiveIntId(resident_id);
  if (!parsedResidentId) {
    return res.status(400).json({ error: 'Valid resident_id is required.' });
  }

  const flags = evaluateReading({
    blood_pressure: cleanBp,
    blood_sugar: parsedSugar,
    heart_rate: parsedHr,
    temperature: parsedTemp,
    spo2: parsedSpo2
  });

  const txOut = await withTransaction(async (conn) => {
    const [residentRows] = await conn.query('SELECT full_name FROM residents WHERE resident_id = ? LIMIT 1', [parsedResidentId]);
    const resident = residentRows && residentRows[0];
    if (!resident) {
      return { notFound: true };
    }

    const [result] = await conn.query(
      `INSERT INTO health_readings (resident_id, blood_pressure, blood_sugar, heart_rate, temperature,
         weight, spo2, notes, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [parsedResidentId, cleanBp, parsedSugar, parsedHr, parsedTemp,
       parsedWeight, parsedSpo2, notes ? String(notes).trim() : null, req.user.user_id]
    );

    for (const flag of flags) {
      await conn.query(
        `INSERT INTO notifications (resident_id, target_role, type, severity, message, related_id)
         VALUES (?, 'ADMINISTRATOR,DOCTOR', 'ABNORMAL_READING', ?, ?, ?)`,
        [parsedResidentId, flag.severity,
         `ATTENTION — abnormal ${flag.field} (${flag.value}) for ${resident.full_name}. Requires review.`.slice(0, 500),
         result.insertId]
      );
    }

    return { notFound: false, readingId: result.insertId, residentName: resident.full_name };
  });

  if (txOut.notFound) {
    return res.status(404).json({ error: 'Resident not found.' });
  }

  if (flags.length > 0) {
    notifier.broadcastAbnormalReading({
      reading_id: txOut.readingId,
      resident_id: parsedResidentId,
      resident_name: txOut.residentName,
      flags
    });
  }

  res.status(201).json({ reading_id: txOut.readingId, flags, message: flags.length ? 'Reading saved — abnormal value flagged for review.' : 'Reading saved.' });
}));

module.exports = router;
