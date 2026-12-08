const jwt = require('jsonwebtoken');
const { pool } = require('../database/db');
const { getJwtSecret } = require('../utils/jwtConfig');

// Verifies the Bearer token and active session token_version on every protected request.
function authenticateToken(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication token missing.' });

  let secret;
  try {
    secret = getJwtSecret();
  } catch (cfgErr) {
    console.error('JWT configuration error:', cfgErr.message);
    return res.status(500).json({ error: 'Authentication service is not configured.' });
  }

  jwt.verify(token, secret, async (err, payload) => {
    if (err || !payload || !payload.user_id) {
      return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
    }
    try {
      const [rows] = await pool.query(
        'SELECT user_id, name, email, mobile_number, role, status, token_version FROM users WHERE user_id = ? LIMIT 1',
        [payload.user_id]
      );
      const userRow = rows && rows[0];
      if (
        !userRow ||
        userRow.status !== 'ACTIVE' ||
        Number(userRow.token_version ?? 0) !== Number(payload.token_version ?? 0)
      ) {
        return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
      }
      // Always source role and profile attributes from the live database record
      req.user = {
        user_id: userRow.user_id,
        name: userRow.name,
        email: userRow.email,
        mobile_number: userRow.mobile_number,
        role: userRow.role,
        token_version: Number(userRow.token_version ?? 0)
      };
      next();
    } catch (dbErr) {
      console.error('Session verification error:', dbErr.message);
      return res.status(500).json({ error: 'Could not verify session.' });
    }
  });
}

// Restricts a route to one or more roles, e.g. requireRole('ADMINISTRATOR','DOCTOR')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to perform this action.' });
    }
    next();
  };
}

module.exports = { authenticateToken, requireRole };
