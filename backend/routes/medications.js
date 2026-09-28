const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');

const router = express.Router();
router.use(authenticateToken);

// GET /api/medications  (optional ?resident_id=)
router.get('/', asyncHandler(async (req, res) => {
  const sql = req.query.resident_id
    ? 'SELECT * FROM medications WHERE resident_id = ? ORDER BY scheduled_time'
    : 'SELECT * FROM medications ORDER BY resident_id, scheduled_time';
  const [rows] = await pool.query(sql, req.query.resident_id ? [req.query.resident_id] : []);
  res.json(rows);
}));

// GET /api/medications/:id
router.get('/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM medications WHERE medication_id = ?', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Medication not found.' });
  res.json(rows[0]);
}));

// POST /api/medications  (Doctor only — prescriptions are clinical decisions)
router.post('/', requireRole('DOCTOR'), asyncHandler(async (req, res) => {
  const { resident_id, medicine_name, prescription_purpose, dosage, dose_quantity, frequency,
    scheduled_time, before_after_food, start_date, end_date, special_instructions } = req.body;
  if (!resident_id || !medicine_name || !dosage || !frequency || !scheduled_time || !start_date) {
    return res.status(400).json({ error: 'resident_id, medicine_name, dosage, frequency, scheduled_time and start_date are required.' });
  }
  const prescription_date = req.body.prescription_date || new Date().toISOString().slice(0, 10);
  const [result] = await pool.query(
    `INSERT INTO medications (resident_id, medicine_name, prescription_purpose, dosage, dose_quantity,
       frequency, scheduled_time, before_after_food, start_date, end_date, special_instructions,
       prescribed_by, prescription_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [resident_id, medicine_name, prescription_purpose || null, dosage, dose_quantity || null,
     frequency, scheduled_time, before_after_food || 'Not Applicable', start_date, end_date || null,
     special_instructions || null, req.user.user_id, prescription_date]
  );
  res.status(201).json({ medication_id: result.insertId, prescription_date, ...req.body });
}));

// PUT /api/medications/:id  (Doctor only)
router.put('/:id', requireRole('DOCTOR'), asyncHandler(async (req, res) => {
  const allowed = ['medicine_name', 'prescription_purpose', 'dosage', 'dose_quantity', 'frequency',
    'scheduled_time', 'before_after_food', 'start_date', 'end_date', 'special_instructions'];
  const fields = [], values = [];
  for (const key of allowed) {
    if (req.body[key] !== undefined) { fields.push(`${key} = ?`); values.push(req.body[key]); }
  }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });
  values.push(req.params.id);
  await pool.query(`UPDATE medications SET ${fields.join(', ')} WHERE medication_id = ?`, values);
  res.json({ message: 'Prescription updated.' });
}));

// DELETE /api/medications/:id  (Doctor or Administrator)
router.delete('/:id', requireRole('DOCTOR', 'ADMINISTRATOR'), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM medications WHERE medication_id = ?', [req.params.id]);
  res.json({ message: 'Prescription removed.' });
}));

module.exports = router;
