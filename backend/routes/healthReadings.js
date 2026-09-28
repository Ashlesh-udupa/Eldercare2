const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { evaluateReading } = require('../utils/alertRules');

const router = express.Router();
router.use(authenticateToken);

// GET /api/health-readings  (optional ?resident_id=)
router.get('/', asyncHandler(async (req, res) => {
  const sql = req.query.resident_id
    ? `SELECT h.*, u.name AS recorded_by_name FROM health_readings h
       LEFT JOIN users u ON u.user_id = h.recorded_by
       WHERE h.resident_id = ? ORDER BY h.recorded_at DESC`
    : `SELECT h.*, u.name AS recorded_by_name FROM health_readings h
       LEFT JOIN users u ON u.user_id = h.recorded_by ORDER BY h.recorded_at DESC`;
  const [rows] = await pool.query(sql, req.query.resident_id ? [req.query.resident_id] : []);
  res.json(rows);
}));

// POST /api/health-readings  (Caretaker only)
router.post('/', requireRole('CARETAKER'), asyncHandler(async (req, res) => {
  const { resident_id, blood_pressure, blood_sugar, heart_rate, temperature, weight, spo2, notes } = req.body;
  if (!resident_id) return res.status(400).json({ error: 'resident_id is required.' });

  const [result] = await pool.query(
    `INSERT INTO health_readings (resident_id, blood_pressure, blood_sugar, heart_rate, temperature,
       weight, spo2, notes, recorded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [resident_id, blood_pressure || null, blood_sugar || null, heart_rate || null, temperature || null,
     weight || null, spo2 || null, notes || null, req.user.user_id]
  );

  const flags = evaluateReading({ blood_pressure, blood_sugar, heart_rate, temperature, spo2 });
  const [residentRows] = await pool.query('SELECT full_name FROM residents WHERE resident_id = ?', [resident_id]);
  const resident = residentRows[0];
  if (resident) {
    for (const flag of flags) {
      await pool.query(
        `INSERT INTO notifications (resident_id, type, severity, message, related_id)
         VALUES (?, 'ABNORMAL_READING', ?, ?, ?)`,
        [resident_id, flag.severity,
         `ATTENTION — abnormal ${flag.field} (${flag.value}) for ${resident.full_name}. Requires review.`,
         result.insertId]
      );
    }
  }

  res.status(201).json({ reading_id: result.insertId, flags, message: flags.length ? 'Reading saved — abnormal value flagged for review.' : 'Reading saved.' });
}));

module.exports = router;
