const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool, withTransaction } = require('../database/db');
const { authenticateToken } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimiter');
const { getJwtSecret } = require('../utils/jwtConfig');
const { isSmtpConfigured, sendPasswordResetEmail } = require('../utils/mailer');
const { validatePasswordStrength } = require('../utils/passwordValidator');
const { validateUserFields, normalizeMobileNumber } = require('../utils/userValidation');
const { toSqlUtcDatetime } = require('../utils/dateTime');
const notifier = require('../utils/notifier');

const router = express.Router();
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyPrefix: 'login',
  message: 'Too many login attempts from this IP. Please try again in 15 minutes.'
});

const forgotPasswordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyPrefix: 'forgot-pw',
  message: 'Too many password reset requests. Please try again in 15 minutes.'
});

const validateResetLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyPrefix: 'validate-reset',
  message: 'Too many reset verification attempts. Please try again later.'
});

const resetPasswordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyPrefix: 'reset-pw',
  message: 'Too many password reset attempts. Please try again later.'
});

const setupAdminLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyPrefix: 'setup-admin',
  message: 'Too many administrator setup attempts. Please try again later.'
});

function hashResetToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function isValidResetTokenFormat(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/i.test(token.trim());
}

function parseSafeHttpUrl(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    const urlErr = new Error('Configured reset base URL is malformed.');
    urlErr.code = 'APP_BASE_URL_INVALID';
    throw urlErr;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const protoErr = new Error('Configured reset base URL must use HTTP or HTTPS.');
    protoErr.code = 'APP_BASE_URL_INVALID';
    throw protoErr;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    const unsafeErr = new Error('Configured reset base URL contains unsafe components.');
    unsafeErr.code = 'APP_BASE_URL_INVALID';
    throw unsafeErr;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

function resolveAppBaseUrl(req) {
  const explicitRaw = (process.env.APP_BASE_URL || '').trim();
  if (explicitRaw) {
    return parseSafeHttpUrl(explicitRaw);
  }

  const frontendListRaw = (process.env.FRONTEND_URL || '').trim();
  if (frontendListRaw) {
    const entries = frontendListRaw.split(',').map(s => s.trim()).filter(Boolean);
    if (entries.length > 0) {
      const validated = entries.map(parseSafeHttpUrl);
      const reqOrigin = (req.headers.origin || '').trim().replace(/\/+$/, '');
      if (reqOrigin && validated.includes(reqOrigin)) {
        return reqOrigin;
      }
      return validated[0];
    }
  }

  if (process.env.NODE_ENV === 'production') {
    const err = new Error('Password reset base URL is not configured for production.');
    err.code = 'APP_BASE_URL_MISSING';
    throw err;
  }

  const port = Number(process.env.PORT || 10000);
  const safePort = Number.isInteger(port) && port > 0 && port <= 65535 ? port : 10000;
  return `http://localhost:${safePort}`;
}

async function padResponseTiming(startedAt, minDurationMs = 30) {
  const elapsed = Date.now() - startedAt;
  if (elapsed < minDurationMs) {
    await new Promise(resolve => setTimeout(resolve, minDurationMs - elapsed));
  }
}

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
router.post('/setup-admin', setupAdminLimiter, async (req, res) => {
  try {
    const [preCheck] = await pool.query("SELECT COUNT(*) as count FROM users WHERE role = 'ADMINISTRATOR'");
    if (preCheck && preCheck[0] && preCheck[0].count > 0) {
      return res.status(403).json({ error: 'Initial administrator setup has already been completed.' });
    }

    const { name, email, mobile_number, mobile, phone, password } = req.body || {};
    const rawMobile = mobile_number || mobile || phone;

    if (!name || !email || !rawMobile || !password) {
      return res.status(400).json({ error: 'Full name, email, mobile number, and password are required.' });
    }

    const fieldCheck = validateUserFields({ name, email, mobile_number: String(rawMobile) });
    if (fieldCheck.error) {
      return res.status(400).json({ error: fieldCheck.error });
    }
    const { name: finalName, email: finalEmail, mobile_number: finalMobile } = fieldCheck.data;

    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      return res.status(400).json({ error: strength.error });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const txResult = await withTransaction(async (conn) => {
      const [adminCheck] = await conn.query("SELECT COUNT(*) as count FROM users WHERE role = 'ADMINISTRATOR'");
      const adminCount = adminCheck && adminCheck[0] ? adminCheck[0].count : 0;
      if (adminCount > 0) {
        return { statusCode: 403, body: { error: 'Initial administrator setup has already been completed.' } };
      }

      const [existing] = await conn.query(
        'SELECT user_id FROM users WHERE LOWER(email) = LOWER(?) OR mobile_number = ? LIMIT 1',
        [finalEmail, finalMobile]
      );
      if (existing.length) {
        return { statusCode: 409, body: { error: 'A user with this email or mobile number already exists.' } };
      }

      const [result] = await conn.query(
        'INSERT INTO users (name, email, mobile_number, password_hash, role, status, token_version) VALUES (?, ?, ?, ?, ?, ?, 0)',
        [finalName, finalEmail, finalMobile, passwordHash, 'ADMINISTRATOR', 'ACTIVE']
      );

      return { statusCode: 201, insertId: result.insertId };
    });

    if (txResult.statusCode !== 201) {
      return res.status(txResult.statusCode).json(txResult.body);
    }

    const payload = {
      user_id: txResult.insertId,
      name: finalName,
      email: finalEmail,
      mobile_number: finalMobile,
      role: 'ADMINISTRATOR'
    };
    const token = jwt.sign(
      { ...payload, token_version: 0 },
      getJwtSecret(),
      { expiresIn: process.env.JWT_EXPIRES_IN || '12h' }
    );

    res.status(201).json({ token, user: payload });
  } catch (err) {
    console.error('Initial admin setup error:', err);
    res.status(500).json({ error: 'Administrator initialization failed.' });
  }
});

// POST /api/auth/login
// Supports registered Email or Mobile Number. Role is sourced from the database.
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { identifier, email, mobile_number, mobile, phone, password } = req.body || {};
    const id = (identifier || email || mobile_number || mobile || phone || '').trim();

    if (!id || !password) {
      return res.status(400).json({ error: 'Email or mobile number and password are required.' });
    }

    const isEmailInput = id.includes('@');
    let querySql;
    let queryParams;

    if (isEmailInput) {
      querySql = 'SELECT user_id, name, email, mobile_number, password_hash, role, status, token_version FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1';
      queryParams = [id];
    } else {
      const normalizedMobile = normalizeMobileNumber(id);
      const digitsOnly = normalizedMobile.replace(/[^0-9]/g, '');
      const last10 = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : '';

      querySql = 'SELECT user_id, name, email, mobile_number, password_hash, role, status, token_version FROM users WHERE mobile_number = ? OR mobile_number = ?';
      queryParams = [id, normalizedMobile || id];

      if (last10.length === 10 && !normalizedMobile.startsWith('+')) {
        querySql += ' OR mobile_number = ? OR (LENGTH(mobile_number) >= 10 AND SUBSTR(mobile_number, -10) = ?)';
        queryParams.push(last10, last10);
      }
      querySql += ' LIMIT 1';
    }

    const [rows] = await pool.query(querySql, queryParams);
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
    const token = jwt.sign(
      { ...payload, token_version: Number(user.token_version ?? 0) },
      getJwtSecret(),
      { expiresIn: process.env.JWT_EXPIRES_IN || '12h' }
    );

    res.json({ token, user: payload });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed due to a server error.' });
  }
});

// POST /api/auth/logout
router.post('/logout', authenticateToken, async (req, res) => {
  try {
    const nowUtc = toSqlUtcDatetime(new Date());
    const nextTokenVersion = Number(req.user.token_version ?? 0) + 1;
    await pool.query(
      'UPDATE users SET token_version = COALESCE(token_version, 0) + 1, updated_at = ? WHERE user_id = ?',
      [nowUtc, req.user.user_id]
    );
    notifier.disconnectUserClients(req.user.user_id, nextTokenVersion);
    res.json({ message: 'Logged out.' });
  } catch (err) {
    console.error('Logout error:', err);
    res.status(500).json({ error: 'Logout failed.' });
  }
});

// GET /api/auth/me
router.get('/me', authenticateToken, (req, res) => {
  res.json({ user: req.user });
});

// POST /api/auth/forgot-password
router.post('/forgot-password', forgotPasswordLimiter, async (req, res) => {
  const startedAt = Date.now();
  try {
    const email = (req.body && typeof req.body.email === 'string' ? req.body.email : '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    if (!isSmtpConfigured()) {
      return res.status(503).json({
        error: 'Password reset email delivery is not configured on the server. Please contact your administrator.'
      });
    }

    let appBaseUrl;
    try {
      appBaseUrl = resolveAppBaseUrl(req);
    } catch (urlErr) {
      console.error('Reset link base URL configuration error:', urlErr.code || 'APP_BASE_URL_INVALID');
      return res.status(503).json({
        error: 'Password reset link configuration is invalid or incomplete. Please contact your administrator.'
      });
    }

    const genericMessage = 'If an active account is registered with that email address, a password reset link has been sent.';
    const [rows] = await pool.query(
      'SELECT user_id, name, email, status FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1',
      [email]
    );
    const user = rows[0];

    if (!user || user.status !== 'ACTIVE') {
      // Perform equivalent work and timing padding to prevent email enumeration
      hashResetToken(crypto.randomBytes(32).toString('hex'));
      await padResponseTiming(startedAt);
      return res.json({ message: genericMessage });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashResetToken(rawToken);
    const nowUtc = toSqlUtcDatetime(new Date());
    const expiresAtUtc = toSqlUtcDatetime(new Date(Date.now() + RESET_TOKEN_TTL_MS));

    await pool.query(
      'UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
      [nowUtc, user.user_id]
    );

    const [insertRes] = await pool.query(
      'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
      [user.user_id, tokenHash, expiresAtUtc]
    );

    const resetUrl = `${appBaseUrl}/reset-password.html?token=${encodeURIComponent(rawToken)}`;

    // Dispatch SMTP delivery asynchronously so response timing and status do not leak account existence
    setImmediate(() => {
      sendPasswordResetEmail({
        toEmail: user.email,
        recipientName: user.name,
        resetUrl,
        expiresMinutes: 15
      }).catch(async (mailErr) => {
        await pool.query('DELETE FROM password_resets WHERE reset_id = ?', [insertRes.insertId]).catch(() => {});
        const safeCode = (mailErr && mailErr.code) ? String(mailErr.code) : 'MAIL_ERROR';
        console.error('[Auth] Password reset email delivery failed:', safeCode);
      });
    });

    await padResponseTiming(startedAt);
    res.json({ message: genericMessage });
  } catch (err) {
    console.error('[Auth] Forgot password error:', err.code || 'INTERNAL_ERROR');
    res.status(500).json({ error: 'Could not process password reset request.' });
  }
});

// POST /api/auth/reset-password/validate
router.post('/reset-password/validate', validateResetLimiter, async (req, res) => {
  try {
    const rawToken = (req.body && typeof req.body.token === 'string' ? req.body.token : '').trim();
    if (!isValidResetTokenFormat(rawToken)) {
      return res.status(400).json({ valid: false, error: 'This password reset link is invalid or has expired.' });
    }

    const tokenHash = hashResetToken(rawToken);
    const nowUtc = toSqlUtcDatetime(new Date());
    const [rows] = await pool.query(
      `SELECT r.reset_id
       FROM password_resets r
       JOIN users u ON u.user_id = r.user_id
       WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > ? AND u.status = 'ACTIVE'
       LIMIT 1`,
      [tokenHash, nowUtc]
    );

    if (!rows || !rows[0]) {
      return res.status(400).json({ valid: false, error: 'This password reset link is invalid, expired, or has already been used.' });
    }

    res.json({ valid: true });
  } catch (err) {
    console.error('[Auth] Validate reset token error:', err.code || 'INTERNAL_ERROR');
    res.status(500).json({ valid: false, error: 'Could not verify password reset link.' });
  }
});

// POST /api/auth/reset-password
router.post('/reset-password', resetPasswordLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const rawToken = (typeof body.token === 'string' ? body.token : '').trim();
    const newPassword = body.newPassword !== undefined ? body.newPassword : body.password;
    const confirmPassword = body.confirmPassword;

    if (!isValidResetTokenFormat(rawToken)) {
      return res.status(400).json({ error: 'This password reset link is invalid or has expired.' });
    }

    if (typeof newPassword !== 'string' || typeof confirmPassword !== 'string' || newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'New Password and Confirm Password do not match.' });
    }

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return res.status(400).json({ error: strength.error });
    }

    const tokenHash = hashResetToken(rawToken);
    const nowUtc = toSqlUtcDatetime(new Date());
    const passwordHash = await bcrypt.hash(newPassword, 10);

    const txResult = await withTransaction(async (conn) => {
      const [rows] = await conn.query(
        `SELECT r.reset_id, r.user_id, u.token_version
         FROM password_resets r
         JOIN users u ON u.user_id = r.user_id
         WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > ? AND u.status = 'ACTIVE'
         LIMIT 1`,
        [tokenHash, nowUtc]
      );

      if (!rows || !rows[0]) {
        return { invalid: true };
      }

      const [consumeRes] = await conn.query(
        'UPDATE password_resets SET used_at = ? WHERE reset_id = ? AND used_at IS NULL AND expires_at > ?',
        [nowUtc, rows[0].reset_id, nowUtc]
      );
      if (!consumeRes || consumeRes.affectedRows !== 1) {
        return { invalid: true };
      }

      const nextTokenVersion = Number(rows[0].token_version ?? 0) + 1;
      await conn.query(
        'UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 0) + 1, updated_at = ? WHERE user_id = ?',
        [passwordHash, nowUtc, rows[0].user_id]
      );

      await conn.query(
        'UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
        [nowUtc, rows[0].user_id]
      );

      return { invalid: false, userId: rows[0].user_id, nextTokenVersion };
    });

    if (txResult.invalid) {
      return res.status(400).json({ error: 'This password reset link is invalid, expired, or has already been used.' });
    }

    // Revoke any already-open SSE streams for this user
    notifier.disconnectUserClients(txResult.userId, txResult.nextTokenVersion);

    res.json({ message: 'Your password has been reset successfully. You can now sign in with your new password.' });
  } catch (err) {
    console.error('[Auth] Reset password error:', err.code || 'INTERNAL_ERROR');
    res.status(500).json({ error: 'Could not reset password.' });
  }
});

module.exports = router;
