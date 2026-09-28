const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');

const router = express.Router();
router.use(authenticateToken);

const TYPES = ['Medical Emergency', 'Fall / Injury', 'Breathing Difficulty', 'Chest Pain', 'Unconsciousness', 'Other'];

// GET /api/emergency-alerts  (optional ?status=ACTIVE|RESOLVED, ?resident_id=)
router.get('/', asyncHandler(async (req, res) => {
  const clauses = [];
  const values = [];
  if (req.query.status) { clauses.push('e.status = ?'); values.push(req.query.status); }
  if (req.query.resident_id) { clauses.push('e.resident_id = ?'); values.push(req.query.resident_id); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT e.*, r.full_name AS resident_name, r.room_number,
            cu.name AS created_by_name, ru.name AS resolved_by_name
     FROM emergency_alerts e
     JOIN residents r ON r.resident_id = e.resident_id
     LEFT JOIN users cu ON cu.user_id = e.created_by
     LEFT JOIN users ru ON ru.user_id = e.resolved_by
     ${where}
     ORDER BY e.status = 'ACTIVE' DESC, e.created_at DESC`,
    values
  );
  res.json(rows);
}));

// POST /api/emergency-alerts  (Caretaker only — the person physically with the resident)
router.post('/', requireRole('CARETAKER'), asyncHandler(async (req, res) => {
  const { resident_id, emergency_type, priority, description } = req.body;
  if (!resident_id || !emergency_type) {
    return res.status(400).json({ error: 'resident_id and emergency_type are required.' });
  }
  if (!TYPES.includes(emergency_type)) {
    return res.status(400).json({ error: `emergency_type must be one of: ${TYPES.join(', ')}` });
  }
  const [result] = await pool.query(
    `INSERT INTO emergency_alerts (resident_id, emergency_type, priority, description, created_by)
     VALUES (?, ?, ?, ?, ?)`,
    [resident_id, emergency_type, priority || 'HIGH', description || null, req.user.user_id]
  );

  const [residentRows1] = await pool.query('SELECT full_name FROM residents WHERE resident_id = ?', [resident_id]);
  const residentForAlert = residentRows1[0];
  if (residentForAlert) {
    await pool.query(
      `INSERT INTO notifications (resident_id, type, severity, message, related_id)
       VALUES (?, 'EMERGENCY_NEW', 'HIGH', ?, ?)`,
      [resident_id, `EMERGENCY — ${emergency_type} reported for ${residentForAlert.full_name}`, result.insertId]
    );
  }

  res.status(201).json({ alert_id: result.insertId, resident_id, emergency_type, priority: priority || 'HIGH', status: 'ACTIVE' });
}));

// PUT /api/emergency-alerts/:id/resolve  (Administrator or Doctor)
router.put('/:id/resolve', requireRole('ADMINISTRATOR', 'DOCTOR'), asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM emergency_alerts WHERE alert_id = ?', [req.params.id]);
  const alert = rows[0];
  if (!alert) return res.status(404).json({ error: 'Alert not found.' });
  if (alert.status === 'RESOLVED') return res.status(400).json({ error: 'Alert is already resolved.' });

  await pool.query(
    `UPDATE emergency_alerts SET status = 'RESOLVED', resolved_by = ?, resolved_at = NOW() WHERE alert_id = ?`,
    [req.user.user_id, req.params.id]
  );

  const [residentRows2] = await pool.query('SELECT full_name FROM residents WHERE resident_id = ?', [alert.resident_id]);
  const residentForResolve = residentRows2[0];
  if (residentForResolve) {
    await pool.query(
      `INSERT INTO notifications (resident_id, type, severity, message, related_id)
       VALUES (?, 'EMERGENCY_RESOLVED', 'LOW', ?, ?)`,
      [alert.resident_id, `Emergency alert for ${residentForResolve.full_name} was resolved by ${req.user.name}`, alert.alert_id]
    );
  }

  res.json({ message: 'Alert resolved.' });
}));

module.exports = router;
