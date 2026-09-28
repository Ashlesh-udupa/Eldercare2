const express = require('express');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');

const router = express.Router();
router.use(authenticateToken, requireRole('ADMINISTRATOR', 'DOCTOR'));

// GET /api/notifications  (optional ?unread=true)
router.get('/', asyncHandler(async (req, res) => {
  const sql = req.query.unread === 'true'
    ? `SELECT n.*, r.full_name AS resident_name FROM notifications n
       LEFT JOIN residents r ON r.resident_id = n.resident_id
       WHERE n.is_read = 0 ORDER BY n.created_at DESC`
    : `SELECT n.*, r.full_name AS resident_name FROM notifications n
       LEFT JOIN residents r ON r.resident_id = n.resident_id
       ORDER BY n.created_at DESC LIMIT 200`;
  const [rows] = await pool.query(sql);
  res.json(rows);
}));

// PUT /api/notifications/:id/read
router.put('/:id/read', asyncHandler(async (req, res) => {
  await pool.query('UPDATE notifications SET is_read = 1 WHERE notification_id = ?', [req.params.id]);
  res.json({ message: 'Notification marked read.' });
}));

module.exports = router;
