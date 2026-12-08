const express = require('express');
const { pool, withTransaction } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { toSqlUtcDatetime } = require('../utils/dateTime');
const { parsePositiveIntId } = require('../utils/userValidation');

const router = express.Router();
router.use(authenticateToken);

const notifier = require('../utils/notifier');

const TYPES = ['Medical Emergency', 'Fall / Injury', 'Breathing Difficulty', 'Chest Pain', 'Unconsciousness', 'Other'];

// GET /api/emergency-alerts  (optional ?status=ACTIVE|RESOLVED, ?resident_id=)
router.get('/', asyncHandler(async (req, res) => {
  const clauses = [];
  const values = [];
  if (req.query.status) {
    const st = String(req.query.status).trim().toUpperCase();
    if (!['ACTIVE', 'RESOLVED'].includes(st)) {
      return res.status(400).json({ error: 'status filter must be ACTIVE or RESOLVED.' });
    }
    clauses.push('e.status = ?');
    values.push(st);
  }
  if (req.query.resident_id) {
    const rId = parsePositiveIntId(req.query.resident_id);
    if (!rId) return res.status(400).json({ error: 'Invalid resident_id query parameter.' });
    clauses.push('e.resident_id = ?');
    values.push(rId);
  }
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
  const { resident_id, emergency_type, priority, description } = req.body || {};
  if (!resident_id || !emergency_type) {
    return res.status(400).json({ error: 'resident_id and emergency_type are required.' });
  }
  const parsedResidentId = parsePositiveIntId(resident_id);
  if (!parsedResidentId) {
    return res.status(400).json({ error: 'Valid resident_id is required.' });
  }
  if (!TYPES.includes(emergency_type)) {
    return res.status(400).json({ error: `emergency_type must be one of: ${TYPES.join(', ')}` });
  }
  const finalPriority = priority || 'HIGH';
  if (!['HIGH', 'MEDIUM', 'LOW'].includes(finalPriority)) {
    return res.status(400).json({ error: 'priority must be HIGH, MEDIUM, or LOW.' });
  }
  const cleanDescription = description ? String(description).trim() : null;
  if (cleanDescription && cleanDescription.length > 5000) {
    return res.status(400).json({ error: 'description must not exceed 5000 characters.' });
  }

  const createdAtIso = new Date().toISOString();
  const txOut = await withTransaction(async (conn) => {
    const [residentRows1] = await conn.query('SELECT full_name, room_number FROM residents WHERE resident_id = ? LIMIT 1', [parsedResidentId]);
    const residentForAlert = residentRows1 && residentRows1[0];
    if (!residentForAlert) {
      return { notFound: true };
    }

    const [result] = await conn.query(
      `INSERT INTO emergency_alerts (resident_id, emergency_type, priority, description, created_by)
       VALUES (?, ?, ?, ?, ?)`,
      [parsedResidentId, emergency_type, finalPriority, cleanDescription, req.user.user_id]
    );

    const meta = {
      alert_id: result.insertId,
      resident_id: parsedResidentId,
      resident_name: residentForAlert.full_name,
      room_number: residentForAlert.room_number || 'N/A',
      emergency_type,
      priority: finalPriority,
      description: cleanDescription || '',
      created_by_name: req.user.name,
      created_at: createdAtIso
    };

    await conn.query(
      `INSERT INTO notifications (resident_id, target_role, type, severity, message, metadata, related_id)
       VALUES (?, 'ADMINISTRATOR,DOCTOR', 'EMERGENCY_NEW', 'HIGH', ?, ?, ?)`,
      [parsedResidentId, `EMERGENCY — ${emergency_type} reported for ${residentForAlert.full_name}`.slice(0, 500), JSON.stringify(meta), result.insertId]
    );

    return {
      notFound: false,
      residentForAlert,
      alertRecord: {
        alert_id: result.insertId,
        resident_id: parsedResidentId,
        emergency_type,
        priority: finalPriority,
        description: cleanDescription,
        created_by: req.user.user_id,
        status: 'ACTIVE',
        created_at: createdAtIso
      }
    };
  });

  if (txOut.notFound) {
    return res.status(404).json({ error: 'Resident not found.' });
  }

  // Broadcast in real-time to active Administrators and Doctors
  const delivery = await notifier.sendEmergencyNotification(txOut.alertRecord, txOut.residentForAlert, req.user);

  res.status(201).json({
    alert_id: txOut.alertRecord.alert_id,
    resident_id: parsedResidentId,
    resident_name: txOut.residentForAlert.full_name,
    room_number: txOut.residentForAlert.room_number,
    emergency_type,
    priority: finalPriority,
    description: cleanDescription,
    created_by_name: req.user.name,
    created_at: createdAtIso,
    status: 'ACTIVE',
    delivery: delivery || null
  });
}));

// PUT /api/emergency-alerts/:id/resolve  (Administrator or Doctor)
router.put('/:id/resolve', requireRole('ADMINISTRATOR', 'DOCTOR'), asyncHandler(async (req, res) => {
  const alertId = parsePositiveIntId(req.params.id);
  if (!alertId) {
    return res.status(400).json({ error: 'Invalid alert ID.' });
  }
  const txOut = await withTransaction(async (conn) => {
    const [rows] = await conn.query('SELECT * FROM emergency_alerts WHERE alert_id = ? LIMIT 1', [alertId]);
    const alert = rows && rows[0];
    if (!alert) return { status: 404, error: 'Alert not found.' };
    if (alert.status === 'RESOLVED') return { status: 400, error: 'Alert is already resolved.' };

    await conn.query(
      `UPDATE emergency_alerts SET status = 'RESOLVED', resolved_by = ?, resolved_at = ? WHERE alert_id = ?`,
      [req.user.user_id, toSqlUtcDatetime(new Date()), alertId]
    );

    const [residentRows2] = await conn.query('SELECT full_name FROM residents WHERE resident_id = ? LIMIT 1', [alert.resident_id]);
    const residentForResolve = residentRows2 && residentRows2[0];
    if (residentForResolve) {
      await conn.query(
        `INSERT INTO notifications (resident_id, target_role, type, severity, message, related_id)
         VALUES (?, 'ADMINISTRATOR,DOCTOR', 'EMERGENCY_RESOLVED', 'LOW', ?, ?)`,
        [alert.resident_id, `Emergency alert for ${residentForResolve.full_name} was resolved by ${req.user.name}`, alert.alert_id]
      );
    }

    // Dismiss / mark related EMERGENCY_NEW notifications as read
    await conn.query(
      `UPDATE notifications SET is_read = 1 WHERE type = 'EMERGENCY_NEW' AND related_id = ?`,
      [alert.alert_id]
    );

    return { status: 200, alert };
  });

  if (txOut.status !== 200) {
    return res.status(txOut.status).json({ error: txOut.error });
  }

  // Broadcast resolution to all active clients to clear active popups immediately
  notifier.broadcastEmergencyResolved(txOut.alert.alert_id, req.user.name);

  res.json({ message: 'Alert resolved.', alert_id: txOut.alert.alert_id, status: 'RESOLVED', resolved_by: req.user.name });
}));

module.exports = router;
