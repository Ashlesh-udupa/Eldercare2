const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');

const { asyncHandler } = require('../middleware/asyncHandler');

const router = express.Router();
router.use(authenticateToken); // every role may read residents

// GET /api/residents  (optional ?search=)
router.get('/', asyncHandler(async (req, res) => {
  const search = req.query.search ? `%${req.query.search}%` : null;
  const sql = search
    ? 'SELECT * FROM residents WHERE full_name LIKE ? OR room_number LIKE ? ORDER BY full_name'
    : 'SELECT * FROM residents ORDER BY full_name';
  const [rows] = await pool.query(sql, search ? [search, search] : []);
  res.json(rows);
}));

// GET /api/residents/:id
router.get('/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM residents WHERE resident_id = ?', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Resident not found.' });
  res.json(rows[0]);
}));

// POST /api/residents  (Administrator only)
router.post('/', requireRole('ADMINISTRATOR'), asyncHandler(async (req, res) => {
  const { full_name, age, gender, blood_group, room_number, emergency_contact,
    medical_conditions, allergies, previous_medical_history, health_notes } = req.body;
  if (!full_name || !age || !gender || !room_number) {
    return res.status(400).json({ error: 'full_name, age, gender and room_number are required.' });
  }
  const [result] = await pool.query(
    `INSERT INTO residents (full_name, age, gender, blood_group, room_number, emergency_contact,
       medical_conditions, allergies, previous_medical_history, health_notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [full_name, age, gender, blood_group || null, room_number, emergency_contact || null,
     medical_conditions || null, allergies || null, previous_medical_history || null, health_notes || null]
  );
  res.status(201).json({ resident_id: result.insertId, ...req.body });
}));

// PUT /api/residents/:id  (Administrator only)
router.put('/:id', requireRole('ADMINISTRATOR'), asyncHandler(async (req, res) => {
  const allowed = ['full_name', 'age', 'gender', 'blood_group', 'room_number', 'emergency_contact',
    'medical_conditions', 'allergies', 'previous_medical_history', 'health_notes'];
  const fields = [], values = [];
  for (const key of allowed) {
    if (req.body[key] !== undefined) { fields.push(`${key} = ?`); values.push(req.body[key]); }
  }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });
  values.push(req.params.id);
  await pool.query(`UPDATE residents SET ${fields.join(', ')} WHERE resident_id = ?`, values);
  res.json({ message: 'Resident updated.' });
}));

// DELETE /api/residents/:id  (Administrator only)
router.delete('/:id', requireRole('ADMINISTRATOR'), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM residents WHERE resident_id = ?', [req.params.id]);
  res.json({ message: 'Resident removed.' });
}));

module.exports = router;
