const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../database/db');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { toSqlUtcDatetime } = require('../utils/dateTime');
const { validatePasswordStrength } = require('../utils/passwordValidator');
const { validateUserFields, isE164Mobile, parsePositiveIntId } = require('../utils/userValidation');
const notifier = require('../utils/notifier');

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
    const { name, email, mobile_number, mobile, phone, password, role } = req.body || {};
    const rawMobile = mobile_number || mobile || phone;

    if (!name || !email || !rawMobile || !password || !role) {
      return res.status(400).json({ error: 'Full name, email, mobile number, role, and password are required.' });
    }

    const fieldCheck = validateUserFields({ name, email, mobile_number: String(rawMobile) });
    if (fieldCheck.error) {
      return res.status(400).json({ error: fieldCheck.error });
    }
    const { name: finalName, email: finalEmail, mobile_number: finalMobile } = fieldCheck.data;

    if (!['ADMINISTRATOR', 'CARETAKER', 'DOCTOR'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role. Allowed roles: Administrator, Caretaker, Doctor.' });
    }

    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      return res.status(400).json({ error: strength.error });
    }

    const [existing] = await pool.query(
      'SELECT user_id, email, mobile_number FROM users WHERE LOWER(email) = LOWER(?) OR mobile_number = ? LIMIT 1',
      [finalEmail, finalMobile]
    );

    if (existing.length) {
      if (existing[0].email.toLowerCase() === finalEmail.toLowerCase()) {
        return res.status(409).json({ error: 'A user with this email already exists.' });
      }
      return res.status(409).json({ error: 'A user with this mobile number already exists.' });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      'INSERT INTO users (name, email, mobile_number, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?)',
      [finalName, finalEmail, finalMobile, password_hash, role, 'ACTIVE']
    );

    const warning = (role === 'ADMINISTRATOR' || role === 'DOCTOR') && !isE164Mobile(finalMobile)
      ? 'Account created. Note: Twilio emergency SMS/calls require E.164 format (+countrycode).'
      : undefined;

    res.status(201).json({
      user_id: result.insertId,
      name: finalName,
      email: finalEmail,
      mobile_number: finalMobile,
      role,
      status: 'ACTIVE',
      ...(warning ? { warning } : {})
    });
  } catch (err) {
    console.error('Create user error:', err);
    res.status(500).json({ error: 'Could not create staff account.' });
  }
}));

// PUT /api/users/:id  (name / email / mobile_number / role / status / password)
router.put('/:id', asyncHandler(async (req, res) => {
  const targetUserId = parsePositiveIntId(req.params.id);
  if (!targetUserId) {
    return res.status(400).json({ error: 'Invalid staff user ID.' });
  }
  const [existingRows] = await pool.query(
    'SELECT user_id, email, mobile_number, role, status, token_version FROM users WHERE user_id = ? LIMIT 1',
    [targetUserId]
  );
  const targetUser = existingRows && existingRows[0];
  if (!targetUser) {
    return res.status(404).json({ error: 'Staff user not found.' });
  }

  const { name, email, mobile_number, mobile, phone, role, status, password } = req.body || {};
  const rawMobile = mobile_number !== undefined ? mobile_number : (mobile !== undefined ? mobile : phone);
  const isSelf = String(req.user.user_id) === String(targetUser.user_id);

  if (isSelf && status === 'INACTIVE') {
    return res.status(400).json({ error: 'You cannot deactivate your own Administrator account.' });
  }
  if (isSelf && role && role !== targetUser.role) {
    return res.status(400).json({ error: 'You cannot change the role of your own account.' });
  }

  const partialCheck = validateUserFields(
    {
      name: name !== undefined ? name : undefined,
      email: email !== undefined ? email : undefined,
      mobile_number: rawMobile !== undefined ? String(rawMobile) : undefined
    },
    { partial: true }
  );
  if (partialCheck.error) {
    return res.status(400).json({ error: partialCheck.error });
  }

  const fields = [];
  const values = [];
  const finalName = partialCheck.data.name || null;
  const finalEmail = partialCheck.data.email || null;
  const finalMobile = partialCheck.data.mobile_number || null;

  if (finalEmail || finalMobile) {
    const [dups] = await pool.query(
      'SELECT user_id, email, mobile_number FROM users WHERE user_id != ? AND (LOWER(email) = LOWER(?) OR mobile_number = ?) LIMIT 1',
      [targetUser.user_id, finalEmail || '', finalMobile || '']
    );
    if (dups.length) {
      if (finalEmail && dups[0].email.toLowerCase() === finalEmail.toLowerCase()) {
        return res.status(409).json({ error: 'A user with this email already exists.' });
      }
      return res.status(409).json({ error: 'A user with this mobile number already exists.' });
    }
  }

  if (finalName) { fields.push('name = ?'); values.push(finalName); }
  if (finalEmail) { fields.push('email = ?'); values.push(finalEmail); }
  if (finalMobile) { fields.push('mobile_number = ?'); values.push(finalMobile); }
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
    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      return res.status(400).json({ error: strength.error });
    }
    const password_hash = await bcrypt.hash(password, 10);
    fields.push('password_hash = ?'); values.push(password_hash);
  }

  if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });

  const mustRevokeSession = Boolean(
    status === 'INACTIVE' ||
    (role && role !== targetUser.role) ||
    password
  );
  let nextTokenVersion = Number(targetUser.token_version ?? 0);
  if (mustRevokeSession) {
    nextTokenVersion += 1;
    fields.push('token_version = COALESCE(token_version, 0) + 1');
  }
  fields.push('updated_at = ?');
  values.push(toSqlUtcDatetime(new Date()));

  values.push(targetUser.user_id);
  await pool.query(`UPDATE users SET ${fields.join(', ')} WHERE user_id = ?`, values);

  if (mustRevokeSession) {
    notifier.disconnectUserClients(targetUser.user_id, nextTokenVersion);
  }

  res.json({ message: 'User updated.' });
}));

// DELETE /api/users/:id
router.delete('/:id', asyncHandler(async (req, res) => {
  const targetUserId = parsePositiveIntId(req.params.id);
  if (!targetUserId) {
    return res.status(400).json({ error: 'Invalid staff user ID.' });
  }
  if (String(req.user.user_id) === String(targetUserId)) {
    return res.status(400).json({ error: 'You cannot delete your own account.' });
  }
  const [delRes] = await pool.query('DELETE FROM users WHERE user_id = ?', [targetUserId]);
  if (!delRes || delRes.affectedRows === 0) {
    return res.status(404).json({ error: 'Staff user not found.' });
  }
  notifier.disconnectUserClients(targetUserId);
  res.json({ message: 'User removed.' });
}));

module.exports = router;
