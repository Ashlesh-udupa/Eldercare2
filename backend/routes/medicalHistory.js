const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { isValidCalendarDate } = require('../utils/dateTime');
const { parsePositiveIntId } = require('../utils/userValidation');

const router = express.Router();
router.use(authenticateToken);

// GET /api/medical-history  (optional ?resident_id=)
router.get('/', asyncHandler(async (req, res) => {
  const residentFilterId = req.query.resident_id ? parsePositiveIntId(req.query.resident_id) : null;
  if (req.query.resident_id && !residentFilterId) {
    return res.status(400).json({ error: 'Invalid resident_id query parameter.' });
  }
  const sql = residentFilterId
    ? `SELECT h.*, u.name AS added_by_name FROM medical_history h
       LEFT JOIN users u ON u.user_id = h.added_by
       WHERE h.resident_id = ? ORDER BY h.date DESC, h.created_at DESC`
    : `SELECT h.*, u.name AS added_by_name FROM medical_history h
       LEFT JOIN users u ON u.user_id = h.added_by ORDER BY h.date DESC, h.created_at DESC`;
  const [rows] = await pool.query(sql, residentFilterId ? [residentFilterId] : []);
  res.json(rows);
}));

// POST /api/medical-history  (Doctor or Administrator — never overwrites prior entries)
router.post('/', requireRole('DOCTOR', 'ADMINISTRATOR'), asyncHandler(async (req, res) => {
  const { resident_id, date, condition_name, description } = req.body || {};
  if (!resident_id || !date || !condition_name || !String(condition_name).trim()) {
    return res.status(400).json({ error: 'resident_id, date and condition_name are required.' });
  }
  if (String(condition_name).trim().length > 150) {
    return res.status(400).json({ error: 'condition_name must not exceed 150 characters.' });
  }
  if (!isValidCalendarDate(String(date).trim())) {
    return res.status(400).json({ error: 'date must be a valid calendar date in YYYY-MM-DD format.' });
  }
  const parsedResidentId = parsePositiveIntId(resident_id);
  if (!parsedResidentId) {
    return res.status(400).json({ error: 'Valid resident_id is required.' });
  }
  const [resRows] = await pool.query('SELECT resident_id FROM residents WHERE resident_id = ? LIMIT 1', [parsedResidentId]);
  if (!resRows.length) {
    return res.status(404).json({ error: 'Resident not found.' });
  }
  const cleanCondition = String(condition_name).trim();
  const cleanDescription = description ? String(description).trim() : null;
  const cleanDate = String(date).trim();
  const [result] = await pool.query(
    `INSERT INTO medical_history (resident_id, date, condition_name, description, added_by)
     VALUES (?, ?, ?, ?, ?)`,
    [parsedResidentId, cleanDate, cleanCondition, cleanDescription, req.user.user_id]
  );
  res.status(201).json({
    history_id: result.insertId,
    resident_id: parsedResidentId,
    date: cleanDate,
    condition_name: cleanCondition,
    description: cleanDescription
  });
}));

module.exports = router;
