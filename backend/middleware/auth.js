const jwt = require('jsonwebtoken');

// Verifies the Bearer token on every protected request.
function authenticateToken(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication token missing.' });

  jwt.verify(token, process.env.JWT_SECRET, (err, payload) => {
    if (err) return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
    req.user = payload; // { user_id, name, email, role }
    next();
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
