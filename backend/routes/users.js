const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');

const router = express.Router();
router.use(authenticateToken, requireRole('ADMINISTRATOR'));

// GET /api/users
router.get('/', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    'SELECT user_id, name, email, mobile_number, role, status, created_at FROM users ORDER BY created_at DESC'
  );
  res.json(rows);
}));

// POST /api/users
// Administrator creates staff accounts (Full name, Email, Mobile number, Role, Password)
router.post('/', asyncHandler(async (req, res) => {
  try {
    const { name, email, mobile_number, mobile, phone, password, role } = req.body;
    const finalName = (name || '').trim();
    const finalEmail = (email || '').trim();
    const finalMobile = (mobile_number || mobile || phone || '').trim();

    if (!finalName || !finalEmail || !finalMobile || !password || !role) {
      return res.status(400).json({ error: 'Full name, email, mobile number, role, and password are required.' });
    }

    if (!['ADMINISTRATOR', 'CARETAKER', 'DOCTOR'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role. Allowed roles: Administrator, Caretaker, Doctor.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const [existing] = await pool.query(
      'SELECT user_id, email, mobile_number FROM users WHERE email = ? OR mobile_number = ? LIMIT 1',
      [finalEmail, finalMobile]
    );

    if (existing.length) {
      if (existing[0].email === finalEmail) {
        return res.status(409).json({ error: 'A user with this email already exists.' });
      }
      return res.status(409).json({ error: 'A user with this mobile number already exists.' });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      'INSERT INTO users (name, email, mobile_number, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?)',
      [finalName, finalEmail, finalMobile, password_hash, role, 'ACTIVE']
    );

    res.status(201).json({
      user_id: result.insertId,
      name: finalName,
      email: finalEmail,
      mobile_number: finalMobile,
      role,
      status: 'ACTIVE'
    });
  } catch (err) {
    console.error('Create user error:', err);
    res.status(500).json({ error: 'Could not create staff account.' });
  }
}));

// PUT /api/users/:id  (name / email / mobile_number / role / status / password)
router.put('/:id', asyncHandler(async (req, res) => {
  const { name, email, mobile_number, role, status, password } = req.body;
  const fields = [], values = [];

  if (name) { fields.push('name = ?'); values.push(name.trim()); }
  if (email) { fields.push('email = ?'); values.push(email.trim()); }
  if (mobile_number) { fields.push('mobile_number = ?'); values.push(mobile_number.trim()); }
  if (role) {
    if (!['ADMINISTRATOR', 'CARETAKER', 'DOCTOR'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role.' });
    }
    fields.push('role = ?'); values.push(role);
  }
  if (status) {
    if (!['ACTIVE', 'INACTIVE'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }
    fields.push('status = ?'); values.push(status);
  }
  if (password) {
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    const password_hash = await bcrypt.hash(password, 10);
    fields.push('password_hash = ?'); values.push(password_hash);
  }

  if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });

  values.push(req.params.id);
  await pool.query(`UPDATE users SET ${fields.join(', ')} WHERE user_id = ?`, values);
  res.json({ message: 'User updated.' });
}));

// DELETE /api/users/:id
router.delete('/:id', asyncHandler(async (req, res) => {
  if (String(req.user.user_id) === String(req.params.id)) {
    return res.status(400).json({ error: 'You cannot delete your own account.' });
  }
  await pool.query('DELETE FROM users WHERE user_id = ?', [req.params.id]);
  res.json({ message: 'User removed.' });
}));

module.exports = router;
