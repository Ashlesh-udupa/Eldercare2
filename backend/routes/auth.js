const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../database/db');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

// GET /api/auth/setup-status
// Checks if the system requires first-time Administrator setup
router.get('/setup-status', async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT COUNT(*) as count FROM users WHERE role = 'ADMINISTRATOR'");
    const adminCount = rows && rows[0] ? rows[0].count : 0;
    res.json({ setupRequired: adminCount === 0 });
  } catch (err) {
    console.error('Setup status check error:', err);
    res.status(500).json({ error: 'Could not determine system setup status.' });
  }
});

// POST /api/auth/setup-admin
// Secure initialization of the first Administrator account
router.post('/setup-admin', async (req, res) => {
  try {
    const [adminCheck] = await pool.query("SELECT COUNT(*) as count FROM users WHERE role = 'ADMINISTRATOR'");
    const adminCount = adminCheck && adminCheck[0] ? adminCheck[0].count : 0;
    if (adminCount > 0) {
      return res.status(403).json({ error: 'Initial administrator setup has already been completed.' });
    }

    const { name, email, mobile_number, mobile, phone, password } = req.body;
    const finalMobile = (mobile_number || mobile || phone || '').trim();
    const finalEmail = (email || '').trim();
    const finalName = (name || '').trim();

    if (!finalName || !finalEmail || !finalMobile || !password) {
      return res.status(400).json({ error: 'Full name, email, mobile number, and password are required.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const [existing] = await pool.query(
      'SELECT user_id FROM users WHERE email = ? OR mobile_number = ? LIMIT 1',
      [finalEmail, finalMobile]
    );
    if (existing.length) {
      return res.status(409).json({ error: 'A user with this email or mobile number already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      'INSERT INTO users (name, email, mobile_number, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?)',
      [finalName, finalEmail, finalMobile, passwordHash, 'ADMINISTRATOR', 'ACTIVE']
    );

    const payload = {
      user_id: result.insertId,
      name: finalName,
      email: finalEmail,
      mobile_number: finalMobile,
      role: 'ADMINISTRATOR'
    };
    const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '12h' });

    res.status(201).json({ token, user: payload });
  } catch (err) {
    console.error('Initial admin setup error:', err);
    res.status(500).json({ error: 'Administrator initialization failed.' });
  }
});

// POST /api/auth/login
// Supports login with either registered Email OR registered Mobile Number.
// Role is NEVER sent or selected by client; role comes strictly from the database.
router.post('/login', async (req, res) => {
  try {
    const { identifier, email, mobile_number, mobile, phone, password } = req.body;
    const id = (identifier || email || mobile_number || mobile || phone || '').trim();

    if (!id || !password) {
      return res.status(400).json({ error: 'Email or mobile number and password are required.' });
    }

    const [rows] = await pool.query(
      'SELECT user_id, name, email, mobile_number, password_hash, role, status FROM users WHERE email = ? OR mobile_number = ? LIMIT 1',
      [id, id]
    );
    const user = rows[0];

    if (!user || user.status !== 'ACTIVE') {
      return res.status(401).json({ error: 'Invalid email/mobile number or password.' });
    }

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid email/mobile number or password.' });
    }

    // Authenticated role comes strictly from the database
    const payload = {
      user_id: user.user_id,
      name: user.name,
      email: user.email,
      mobile_number: user.mobile_number,
      role: user.role
    };
    const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '12h' });

    res.json({ token, user: payload });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed due to a server error.' });
  }
});

// POST /api/auth/logout
router.post('/logout', authenticateToken, (req, res) => {
  res.json({ message: 'Logged out.' });
});

// GET /api/auth/me
router.get('/me', authenticateToken, (req, res) => {
  res.json({ user: req.user });
});

module.exports = router;
