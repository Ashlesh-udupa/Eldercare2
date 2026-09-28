const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');

const router = express.Router();
router.use(authenticateToken);

// GET /api/medication-logs  (optional ?resident_id=)
// Full, never-overwritten history of every administration event.
router.get('/', asyncHandler(async (req, res) => {
  const sql = req.query.resident_id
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
  const [rows] = await pool.query(sql, req.query.resident_id ? [req.query.resident_id] : []);
  res.json(rows);
}));

// GET /api/medication-logs/today/schedule
// Computes PENDING vs already-logged doses for today (PENDING is never
// stored — it's the absence of a log row for today's scheduled dose).
router.get('/today/schedule', asyncHandler(async (req, res) => {
  const [meds] = await pool.query(
    `SELECT m.*, r.full_name AS resident_name, r.room_number
     FROM medications m JOIN residents r ON r.resident_id = m.resident_id
     WHERE m.start_date <= CURDATE() AND (m.end_date IS NULL OR m.end_date >= CURDATE())
     ORDER BY m.scheduled_time`
  );
  const [logsToday] = await pool.query(
    `SELECT l.*, u.name AS given_by_name FROM medication_logs l
     LEFT JOIN users u ON u.user_id = l.given_by WHERE l.actual_date = CURDATE()`
  );
  const schedule = meds.map(m => {
    const log = logsToday.find(l => l.medication_id === m.medication_id);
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
  const { medication_id, resident_id, scheduled_time, status, skip_reason } = req.body;
  if (!medication_id || !resident_id || !scheduled_time || !status) {
    return res.status(400).json({ error: 'medication_id, resident_id, scheduled_time and status are required.' });
  }
  if (!['TAKEN', 'MISSED', 'SKIPPED'].includes(status)) {
    return res.status(400).json({ error: 'status must be TAKEN, MISSED or SKIPPED.' });
  }
  if (status === 'SKIPPED' && !skip_reason) {
    return res.status(400).json({ error: 'skip_reason is required when status is SKIPPED.' });
  }

  const now = new Date();
  const actual_date = now.toISOString().slice(0, 10);
  const actual_time = now.toTimeString().slice(0, 8);

  const [result] = await pool.query(
    `INSERT INTO medication_logs (medication_id, resident_id, scheduled_time, status, given_by,
       actual_date, actual_time, skip_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [medication_id, resident_id, scheduled_time, status, req.user.user_id, actual_date, actual_time, skip_reason || null]
  );

  if (status !== 'TAKEN') {
    const [medRows] = await pool.query('SELECT medicine_name FROM medications WHERE medication_id = ?', [medication_id]);
    const [residentRows] = await pool.query('SELECT full_name FROM residents WHERE resident_id = ?', [resident_id]);
    const med = medRows[0];
    const resident = residentRows[0];
    if (med && resident) {
      await pool.query(
        `INSERT INTO notifications (resident_id, type, severity, message, related_id)
         VALUES (?, ?, 'MEDIUM', ?, ?)`,
        [resident_id, status === 'MISSED' ? 'MEDICINE_MISSED' : 'MEDICINE_SKIPPED',
         `${med.medicine_name} was ${status.toLowerCase()} for ${resident.full_name}`, result.insertId]
      );
    }
  }

  res.status(201).json({ log_id: result.insertId, medication_id, resident_id, status, actual_date, actual_time });
}));

module.exports = router;
