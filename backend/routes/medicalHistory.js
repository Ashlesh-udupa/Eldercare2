const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');

const router = express.Router();
router.use(authenticateToken);

// GET /api/medical-history  (optional ?resident_id=)
router.get('/', asyncHandler(async (req, res) => {
  const sql = req.query.resident_id
    ? `SELECT h.*, u.name AS added_by_name FROM medical_history h
       LEFT JOIN users u ON u.user_id = h.added_by
       WHERE h.resident_id = ? ORDER BY h.date DESC, h.created_at DESC`
    : `SELECT h.*, u.name AS added_by_name FROM medical_history h
       LEFT JOIN users u ON u.user_id = h.added_by ORDER BY h.date DESC, h.created_at DESC`;
  const [rows] = await pool.query(sql, req.query.resident_id ? [req.query.resident_id] : []);
  res.json(rows);
}));

// POST /api/medical-history  (Doctor or Administrator — never overwrites prior entries)
router.post('/', requireRole('DOCTOR', 'ADMINISTRATOR'), asyncHandler(async (req, res) => {
  const { resident_id, date, condition_name, description } = req.body;
  if (!resident_id || !date || !condition_name) {
    return res.status(400).json({ error: 'resident_id, date and condition_name are required.' });
  }
  const [result] = await pool.query(
    `INSERT INTO medical_history (resident_id, date, condition_name, description, added_by)
     VALUES (?, ?, ?, ?, ?)`,
    [resident_id, date, condition_name, description || null, req.user.user_id]
  );
  res.status(201).json({ history_id: result.insertId, resident_id, date, condition_name, description });
}));

module.exports = router;
