const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { toSqlUtcDatetime } = require('../utils/dateTime');
const { parsePositiveIntId } = require('../utils/userValidation');

const router = express.Router();
router.use(authenticateToken); // every role may read residents
const VALID_GENDERS = ['Male', 'Female', 'Other'];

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
  const residentId = parsePositiveIntId(req.params.id);
  if (!residentId) return res.status(400).json({ error: 'Invalid resident ID.' });
  const [rows] = await pool.query('SELECT * FROM residents WHERE resident_id = ?', [residentId]);
  if (!rows[0]) return res.status(404).json({ error: 'Resident not found.' });
  res.json(rows[0]);
}));

// POST /api/residents  (Administrator only)
router.post('/', requireRole('ADMINISTRATOR'), asyncHandler(async (req, res) => {
  const { full_name, age, gender, blood_group, room_number, emergency_contact,
    medical_conditions, allergies, previous_medical_history, health_notes } = req.body || {};
  const cleanName = typeof full_name === 'string' ? full_name.trim() : '';
  const cleanRoom = typeof room_number === 'string' ? room_number.trim() : String(room_number || '').trim();
  const numAge = Number(age);

  if (!cleanName || age === undefined || age === null || age === '' || !gender || !cleanRoom) {
    return res.status(400).json({ error: 'full_name, age, gender and room_number are required.' });
  }
  if (cleanName.length > 150) return res.status(400).json({ error: 'full_name must not exceed 150 characters.' });
  if (cleanRoom.length > 20) return res.status(400).json({ error: 'room_number must not exceed 20 characters.' });
  const cleanBlood = blood_group ? String(blood_group).trim() : null;
  if (cleanBlood && cleanBlood.length > 6) return res.status(400).json({ error: 'blood_group must not exceed 6 characters.' });
  const cleanContact = emergency_contact ? String(emergency_contact).trim() : null;
  if (cleanContact && cleanContact.length > 120) return res.status(400).json({ error: 'emergency_contact must not exceed 120 characters.' });
  if (!Number.isInteger(numAge) || numAge < 1 || numAge > 130) {
    return res.status(400).json({ error: 'age must be a whole number between 1 and 130.' });
  }
  if (!VALID_GENDERS.includes(gender)) {
    return res.status(400).json({ error: 'gender must be Male, Female, or Other.' });
  }

  const [result] = await pool.query(
    `INSERT INTO residents (full_name, age, gender, blood_group, room_number, emergency_contact,
       medical_conditions, allergies, previous_medical_history, health_notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [cleanName, numAge, gender, cleanBlood, cleanRoom,
     cleanContact,
     medical_conditions ? String(medical_conditions).trim() : null,
     allergies ? String(allergies).trim() : null,
     previous_medical_history ? String(previous_medical_history).trim() : null,
     health_notes ? String(health_notes).trim() : null]
  );
  res.status(201).json({ resident_id: result.insertId, full_name: cleanName, age: numAge, gender, room_number: cleanRoom });
}));

// PUT /api/residents/:id  (Administrator only)
router.put('/:id', requireRole('ADMINISTRATOR'), asyncHandler(async (req, res) => {
  const residentId = parsePositiveIntId(req.params.id);
  if (!residentId) return res.status(400).json({ error: 'Invalid resident ID.' });
  const allowed = ['full_name', 'age', 'gender', 'blood_group', 'room_number', 'emergency_contact',
    'medical_conditions', 'allergies', 'previous_medical_history', 'health_notes'];
  const fields = [], values = [];
  for (const key of allowed) {
    if (req.body[key] !== undefined) {
      if (key === 'age') {
        const numAge = Number(req.body.age);
        if (!Number.isInteger(numAge) || numAge < 1 || numAge > 130) {
          return res.status(400).json({ error: 'age must be a whole number between 1 and 130.' });
        }
        fields.push('age = ?');
        values.push(numAge);
      } else if (key === 'gender') {
        if (!VALID_GENDERS.includes(req.body.gender)) {
          return res.status(400).json({ error: 'gender must be Male, Female, or Other.' });
        }
        fields.push('gender = ?');
        values.push(req.body.gender);
      } else if (key === 'full_name' || key === 'room_number') {
        const trimmed = String(req.body[key] || '').trim();
        if (!trimmed) return res.status(400).json({ error: `${key} cannot be empty.` });
        const maxLen = key === 'full_name' ? 150 : 20;
        if (trimmed.length > maxLen) return res.status(400).json({ error: `${key} must not exceed ${maxLen} characters.` });
        fields.push(`${key} = ?`);
        values.push(trimmed);
      } else if (key === 'blood_group' || key === 'emergency_contact') {
        const trimmed = req.body[key] === '' || req.body[key] === null ? null : String(req.body[key]).trim();
        const maxLen = key === 'blood_group' ? 6 : 120;
        if (trimmed && trimmed.length > maxLen) return res.status(400).json({ error: `${key} must not exceed ${maxLen} characters.` });
        fields.push(`${key} = ?`);
        values.push(trimmed);
      } else {
        fields.push(`${key} = ?`);
        values.push(req.body[key] === '' ? null : req.body[key]);
      }
    }
  }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });
  fields.push('updated_at = ?');
  values.push(toSqlUtcDatetime(new Date()));
  values.push(residentId);
  const [updRes] = await pool.query(`UPDATE residents SET ${fields.join(', ')} WHERE resident_id = ?`, values);
  if (!updRes || updRes.affectedRows === 0) {
    return res.status(404).json({ error: 'Resident not found.' });
  }
  res.json({ message: 'Resident updated.' });
}));

// DELETE /api/residents/:id  (Administrator only)
router.delete('/:id', requireRole('ADMINISTRATOR'), asyncHandler(async (req, res) => {
  const residentId = parsePositiveIntId(req.params.id);
  if (!residentId) return res.status(400).json({ error: 'Invalid resident ID.' });
  const [delRes] = await pool.query('DELETE FROM residents WHERE resident_id = ?', [residentId]);
  if (!delRes || delRes.affectedRows === 0) {
    return res.status(404).json({ error: 'Resident not found.' });
  }
  res.json({ message: 'Resident removed.' });
}));

module.exports = router;
