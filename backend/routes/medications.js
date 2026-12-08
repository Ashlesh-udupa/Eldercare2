const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { getLocalDateString, toSqlUtcDatetime, formatDateOnly, isValidCalendarDate } = require('../utils/dateTime');
const { parsePositiveIntId } = require('../utils/userValidation');

const router = express.Router();
router.use(authenticateToken);

const FOOD_OPTIONS = ['Before Food', 'After Food', 'With Food', 'Not Applicable'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/medications  (optional ?resident_id=)
router.get('/', asyncHandler(async (req, res) => {
  const residentFilterId = req.query.resident_id ? parsePositiveIntId(req.query.resident_id) : null;
  if (req.query.resident_id && !residentFilterId) {
    return res.status(400).json({ error: 'Invalid resident_id query parameter.' });
  }
  const sql = residentFilterId
    ? 'SELECT * FROM medications WHERE resident_id = ? ORDER BY scheduled_time'
    : 'SELECT * FROM medications ORDER BY resident_id, scheduled_time';
  const [rows] = await pool.query(sql, residentFilterId ? [residentFilterId] : []);
  res.json(rows);
}));

// GET /api/medications/:id
router.get('/:id', asyncHandler(async (req, res) => {
  const medId = parsePositiveIntId(req.params.id);
  if (!medId) return res.status(400).json({ error: 'Invalid medication ID.' });
  const [rows] = await pool.query('SELECT * FROM medications WHERE medication_id = ?', [medId]);
  if (!rows[0]) return res.status(404).json({ error: 'Medication not found.' });
  res.json(rows[0]);
}));

// POST /api/medications  (Doctor only — prescriptions are clinical decisions)
router.post('/', requireRole('DOCTOR'), asyncHandler(async (req, res) => {
  const { resident_id, medicine_name, prescription_purpose, dosage, dose_quantity, frequency,
    scheduled_time, before_after_food, start_date, end_date, special_instructions } = req.body || {};
  if (!resident_id || !medicine_name || !dosage || !frequency || !scheduled_time || !start_date) {
    return res.status(400).json({ error: 'resident_id, medicine_name, dosage, frequency, scheduled_time and start_date are required.' });
  }
  const parsedResidentId = parsePositiveIntId(resident_id);
  if (!parsedResidentId) {
    return res.status(400).json({ error: 'Valid resident_id is required.' });
  }
  const cleanMedicine = String(medicine_name).trim();
  const cleanPurpose = prescription_purpose ? String(prescription_purpose).trim() : null;
  const cleanDosage = String(dosage).trim();
  const cleanDoseQty = dose_quantity ? String(dose_quantity).trim() : null;
  const cleanFreq = String(frequency).trim();
  const cleanSched = String(scheduled_time).trim();
  const cleanInstr = special_instructions ? String(special_instructions).trim() : null;

  if (!cleanMedicine || !cleanDosage || !cleanFreq) {
    return res.status(400).json({ error: 'medicine_name, dosage, and frequency cannot be empty.' });
  }

  if (cleanMedicine.length > 150) return res.status(400).json({ error: 'medicine_name must not exceed 150 characters.' });
  if (cleanPurpose && cleanPurpose.length > 255) return res.status(400).json({ error: 'prescription_purpose must not exceed 255 characters.' });
  if (cleanDosage.length > 60) return res.status(400).json({ error: 'dosage must not exceed 60 characters.' });
  if (cleanDoseQty && cleanDoseQty.length > 40) return res.status(400).json({ error: 'dose_quantity must not exceed 40 characters.' });
  if (cleanFreq.length > 60) return res.status(400).json({ error: 'frequency must not exceed 60 characters.' });

  if (!TIME_RE.test(cleanSched)) {
    return res.status(400).json({ error: 'scheduled_time must be in HH:MM or HH:MM:SS format.' });
  }
  const cleanStartDate = String(start_date).trim();
  const cleanEndDate = end_date !== undefined && end_date !== null && String(end_date) !== ''
    ? String(end_date).trim()
    : null;
  if (end_date !== undefined && end_date !== null && end_date !== '' && !cleanEndDate) {
    return res.status(400).json({ error: 'end_date must be a valid calendar date in YYYY-MM-DD format.' });
  }
  if (!isValidCalendarDate(cleanStartDate) || (cleanEndDate && !isValidCalendarDate(cleanEndDate))) {
    return res.status(400).json({ error: 'Dates must be valid calendar dates in YYYY-MM-DD format.' });
  }
  if (cleanEndDate && cleanEndDate < cleanStartDate) {
    return res.status(400).json({ error: 'end_date cannot be earlier than start_date.' });
  }
  const foodTiming = before_after_food || 'Not Applicable';
  if (!FOOD_OPTIONS.includes(foodTiming)) {
    return res.status(400).json({ error: `before_after_food must be one of: ${FOOD_OPTIONS.join(', ')}` });
  }

  const [resCheck] = await pool.query('SELECT resident_id FROM residents WHERE resident_id = ? LIMIT 1', [parsedResidentId]);
  if (!resCheck.length) {
    return res.status(404).json({ error: 'Resident not found.' });
  }

  const rawPrescriptionDate = req.body.prescription_date;
  const cleanPrescriptionDate = rawPrescriptionDate !== undefined && rawPrescriptionDate !== null && rawPrescriptionDate !== ''
    ? String(rawPrescriptionDate).trim()
    : getLocalDateString(new Date());
  if (!isValidCalendarDate(cleanPrescriptionDate)) {
    return res.status(400).json({ error: 'prescription_date must be a valid calendar date in YYYY-MM-DD format.' });
  }

  const [result] = await pool.query(
    `INSERT INTO medications (resident_id, medicine_name, prescription_purpose, dosage, dose_quantity,
       frequency, scheduled_time, before_after_food, start_date, end_date, special_instructions,
       prescribed_by, prescription_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [parsedResidentId, cleanMedicine, cleanPurpose, cleanDosage, cleanDoseQty,
     cleanFreq, cleanSched, foodTiming, cleanStartDate, cleanEndDate,
     cleanInstr, req.user.user_id, cleanPrescriptionDate]
  );
  res.status(201).json({
    medication_id: result.insertId,
    resident_id: parsedResidentId,
    medicine_name: cleanMedicine,
    prescription_purpose: cleanPurpose,
    dosage: cleanDosage,
    dose_quantity: cleanDoseQty,
    frequency: cleanFreq,
    scheduled_time: cleanSched,
    before_after_food: foodTiming,
    start_date: cleanStartDate,
    end_date: cleanEndDate,
    special_instructions: cleanInstr,
    prescribed_by: req.user.user_id,
    prescription_date: cleanPrescriptionDate
  });
}));

// PUT /api/medications/:id  (Doctor only)
router.put('/:id', requireRole('DOCTOR'), asyncHandler(async (req, res) => {
  const medId = parsePositiveIntId(req.params.id);
  if (!medId) return res.status(400).json({ error: 'Invalid prescription ID.' });
  const [existingRows] = await pool.query('SELECT * FROM medications WHERE medication_id = ? LIMIT 1', [medId]);
  const currentMed = existingRows && existingRows[0];
  if (!currentMed) return res.status(404).json({ error: 'Prescription not found.' });

  const allowed = ['medicine_name', 'prescription_purpose', 'dosage', 'dose_quantity', 'frequency',
    'scheduled_time', 'before_after_food', 'start_date', 'end_date', 'special_instructions'];
  const requiredNonEmpty = new Set(['medicine_name', 'dosage', 'frequency', 'scheduled_time', 'start_date']);
  const fields = [], values = [];
  const maxLengths = {
    medicine_name: 150,
    prescription_purpose: 255,
    dosage: 60,
    dose_quantity: 40,
    frequency: 60
  };
  let nextStart = currentMed.start_date;
  let nextEnd = currentMed.end_date;

  for (const key of allowed) {
    if (req.body[key] !== undefined) {
      const rawVal = req.body[key];
      const trimmed = rawVal === null ? '' : String(rawVal).trim();

      if (requiredNonEmpty.has(key) && !trimmed) {
        return res.status(400).json({ error: `${key} cannot be empty.` });
      }
      if (key === 'scheduled_time' && !TIME_RE.test(trimmed)) {
        return res.status(400).json({ error: 'scheduled_time must be in HH:MM or HH:MM:SS format.' });
      }
      if (key === 'start_date') {
        if (!isValidCalendarDate(trimmed)) {
          return res.status(400).json({ error: 'start_date must be a valid calendar date in YYYY-MM-DD format.' });
        }
        nextStart = trimmed;
      }
      if (key === 'end_date') {
        if (trimmed && !isValidCalendarDate(trimmed)) {
          return res.status(400).json({ error: 'end_date must be a valid calendar date in YYYY-MM-DD format.' });
        }
        nextEnd = trimmed || null;
      }
      if (key === 'before_after_food' && !FOOD_OPTIONS.includes(trimmed)) {
        return res.status(400).json({ error: `before_after_food must be one of: ${FOOD_OPTIONS.join(', ')}` });
      }
      if (maxLengths[key] && trimmed.length > maxLengths[key]) {
        return res.status(400).json({ error: `${key} must not exceed ${maxLengths[key]} characters.` });
      }
      fields.push(`${key} = ?`);
      values.push(trimmed === '' ? null : trimmed);
    }
  }
  const nextStartStr = formatDateOnly(nextStart);
  const nextEndStr = nextEnd ? formatDateOnly(nextEnd) : '';
  if (nextEndStr && nextStartStr && nextEndStr < nextStartStr) {
    return res.status(400).json({ error: 'end_date cannot be earlier than start_date.' });
  }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });
  fields.push('updated_at = ?');
  values.push(toSqlUtcDatetime(new Date()));
  values.push(medId);
  await pool.query(`UPDATE medications SET ${fields.join(', ')} WHERE medication_id = ?`, values);
  res.json({ message: 'Prescription updated.' });
}));

// DELETE /api/medications/:id  (Doctor or Administrator)
router.delete('/:id', requireRole('DOCTOR', 'ADMINISTRATOR'), asyncHandler(async (req, res) => {
  const medId = parsePositiveIntId(req.params.id);
  if (!medId) return res.status(400).json({ error: 'Invalid prescription ID.' });
  const [delRes] = await pool.query('DELETE FROM medications WHERE medication_id = ?', [medId]);
  if (!delRes || delRes.affectedRows === 0) {
    return res.status(404).json({ error: 'Prescription not found.' });
  }
  res.json({ message: 'Prescription removed.' });
}));

module.exports = router;
