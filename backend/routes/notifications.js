const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { pool, withTransaction } = require('../database/db');
const { authenticateToken } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { createRateLimiter } = require('../middleware/rateLimiter');
const { getJwtSecret } = require('../utils/jwtConfig');
const { getLocalDateString, toSqlUtcDatetime } = require('../utils/dateTime');
const { parsePositiveIntId } = require('../utils/userValidation');
const notifier = require('../utils/notifier');

const router = express.Router();
const SSE_TICKET_TTL_MS = 30 * 1000;

const streamTicketLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 120,
  keyPrefix: 'sse-ticket',
  message: 'Too many stream ticket requests. Please try again shortly.'
});

function hashTicket(rawTicket) {
  return crypto.createHash('sha256').update(rawTicket).digest('hex');
}

function isValidTicketFormat(ticket) {
  return typeof ticket === 'string' && /^[a-f0-9]{64}$/i.test(ticket.trim());
}

// POST /api/notifications/stream-ticket
// Issues a short-lived (30s), single-use SSE connection ticket so long-lived JWTs
// never appear in EventSource URL query strings.
router.post('/stream-ticket', streamTicketLimiter, authenticateToken, asyncHandler(async (req, res) => {
  const rawTicket = crypto.randomBytes(32).toString('hex');
  const ticketHash = hashTicket(rawTicket);
  const nowUtc = toSqlUtcDatetime(new Date());
  const expiresAtUtc = toSqlUtcDatetime(new Date(Date.now() + SSE_TICKET_TTL_MS));
  const tokenVersion = Number(req.user.token_version ?? 0);

  // Clean up expired or already-used tickets for this user
  await pool.query(
    'DELETE FROM sse_tickets WHERE user_id = ? AND (used_at IS NOT NULL OR expires_at <= ?)',
    [req.user.user_id, nowUtc]
  );

  await pool.query(
    'INSERT INTO sse_tickets (user_id, ticket_hash, token_version, expires_at) VALUES (?, ?, ?, ?)',
    [req.user.user_id, ticketHash, tokenVersion, expiresAtUtc]
  );

  res.status(201).json({ ticket: rawTicket, expiresInSeconds: 30 });
}));

// SSE Stream endpoint: GET /api/notifications/stream
// Authenticates via single-use ?ticket=... (for EventSource) or Authorization: Bearer <JWT>.
// JWT query parameters (?token=...) are rejected to avoid exposing JWTs in URL logs.
router.get('/stream', asyncHandler(async (req, res) => {
  if (req.query.token !== undefined) {
    return res.status(401).json({
      error: 'JWT query tokens are disabled. Request a single-use stream ticket via POST /api/notifications/stream-ticket.'
    });
  }

  let authenticatedUser = null;
  const authHeader = req.headers['authorization'];
  const rawTicket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';

  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    let secret;
    try {
      secret = getJwtSecret();
    } catch (cfgErr) {
      console.error('JWT configuration error:', cfgErr.message);
      return res.status(500).json({ error: 'Authentication service is not configured.' });
    }

    let decodedUser;
    try {
      decodedUser = jwt.verify(token, secret);
    } catch (err) {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }
    if (!decodedUser || !decodedUser.user_id) {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }

    const [rows] = await pool.query(
      'SELECT user_id, role, status, token_version FROM users WHERE user_id = ? LIMIT 1',
      [decodedUser.user_id]
    );
    const userRow = rows && rows[0];
    if (
      !userRow ||
      userRow.status !== 'ACTIVE' ||
      Number(userRow.token_version ?? 0) !== Number(decodedUser.token_version ?? 0)
    ) {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }
    authenticatedUser = {
      user_id: userRow.user_id,
      role: userRow.role,
      token_version: Number(userRow.token_version ?? 0)
    };
  } else if (rawTicket) {
    if (!isValidTicketFormat(rawTicket)) {
      return res.status(401).json({ error: 'Invalid or expired stream ticket.' });
    }

    const ticketHash = hashTicket(rawTicket);
    const nowUtc = toSqlUtcDatetime(new Date());
    const [rows] = await pool.query(
      `SELECT t.ticket_id, t.user_id, t.token_version AS ticket_token_version,
              u.role, u.status, u.token_version AS user_token_version
       FROM sse_tickets t
       JOIN users u ON u.user_id = t.user_id
       WHERE t.ticket_hash = ? AND t.used_at IS NULL AND t.expires_at > ? AND u.status = 'ACTIVE'
       LIMIT 1`,
      [ticketHash, nowUtc]
    );

    const row = rows && rows[0];
    if (!row || Number(row.user_token_version ?? 0) !== Number(row.ticket_token_version ?? 0)) {
      return res.status(401).json({ error: 'Invalid or expired stream ticket.' });
    }

    const [consumeRes] = await pool.query(
      'UPDATE sse_tickets SET used_at = ? WHERE ticket_id = ? AND used_at IS NULL AND expires_at > ?',
      [nowUtc, row.ticket_id, nowUtc]
    );
    if (!consumeRes || consumeRes.affectedRows !== 1) {
      return res.status(401).json({ error: 'Stream ticket has already been used or expired.' });
    }

    authenticatedUser = {
      user_id: row.user_id,
      role: row.role,
      token_version: Number(row.user_token_version ?? 0)
    };
  } else {
    return res.status(401).json({ error: 'Authentication required for notification stream.' });
  }

  // Set SSE headers (CORS origin is handled by the global cors() middleware)
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive'
  });

  const client = {
    res,
    user_id: authenticatedUser.user_id,
    role: authenticatedUser.role,
    token_version: authenticatedUser.token_version,
    connected_at: new Date()
  };

  notifier.addClient(client);

  // If client is a caretaker, immediately check due medication reminders
  if (authenticatedUser.role === 'CARETAKER') {
    notifier.checkAndEmitMedicationReminders();
  }

  const cleanup = () => notifier.removeClient(client);
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
}));

// All other endpoints require standard authenticateToken middleware
router.use(authenticateToken);

function buildNotificationScope(role, userId, alias = '') {
  const prefix = alias ? `${alias}.` : '';
  if (role === 'CARETAKER') {
    return {
      clause: `(${prefix}target_role = 'CARETAKER' OR ${prefix}target_role LIKE '%CARETAKER%' OR ${prefix}target_user_id = ?)`,
      params: [userId]
    };
  }
  return {
    clause: `((${prefix}target_role IS NULL AND ${prefix}target_user_id IS NULL) OR ${prefix}target_role LIKE ? OR ${prefix}target_user_id = ?)`,
    params: [`%${role}%`, userId]
  };
}

// GET /api/notifications (optional ?unread=true)
router.get('/', asyncHandler(async (req, res) => {
  const { clause: roleFilter, params: filterParams } = buildNotificationScope(req.user.role, req.user.user_id, 'n');
  const unreadOnly = req.query.unread === 'true';
  const whereClause = unreadOnly
    ? `WHERE (n.is_read = 0 AND nr.user_id IS NULL) AND ${roleFilter}`
    : `WHERE ${roleFilter}`;

  const sql = `SELECT n.notification_id, n.resident_id, n.target_role, n.target_user_id,
                      n.type, n.severity, n.message, n.metadata, n.related_id,
                      CASE WHEN n.is_read = 1 OR nr.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_read,
                      n.created_at,
                      r.full_name AS resident_name, r.room_number
               FROM notifications n
               LEFT JOIN notification_reads nr
                 ON nr.notification_id = n.notification_id AND nr.user_id = ?
               LEFT JOIN residents r ON r.resident_id = n.resident_id
               ${whereClause}
               ORDER BY n.created_at DESC LIMIT 200`;

  const [rows] = await pool.query(sql, [req.user.user_id, ...filterParams]);
  res.json(rows);
}));

// GET /api/notifications/due-reminders (Caretakers only: triggers check and returns today's active unread reminders)
router.get('/due-reminders', asyncHandler(async (req, res) => {
  if (req.user.role !== 'CARETAKER') {
    return res.status(403).json({ error: 'Medication reminders are designated for Caretakers.' });
  }
  await notifier.checkAndEmitMedicationReminders();
  const now = new Date();
  const today = getLocalDateString(now);
  const startOfDayUtc = toSqlUtcDatetime(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0));
  const [rows] = await pool.query(
    `SELECT n.notification_id, n.resident_id, n.target_role, n.target_user_id,
            n.type, n.severity, n.message, n.metadata, n.related_id,
            0 AS is_read, n.created_at,
            r.full_name AS resident_name, r.room_number
     FROM notifications n
     LEFT JOIN notification_reads nr
       ON nr.notification_id = n.notification_id AND nr.user_id = ?
     LEFT JOIN residents r ON r.resident_id = n.resident_id
     WHERE n.type = 'MEDICINE_REMINDER'
       AND n.is_read = 0
       AND nr.user_id IS NULL
       AND n.created_at >= ?
       AND NOT EXISTS (
         SELECT 1 FROM medication_logs l
         WHERE l.medication_id = n.related_id AND l.actual_date = ?
       )
     ORDER BY n.created_at DESC`,
    [req.user.user_id, startOfDayUtc, today]
  );
  res.json(rows);
}));

// PUT /api/notifications/read-all
router.put('/read-all', asyncHandler(async (req, res) => {
  const { clause, params } = buildNotificationScope(req.user.role, req.user.user_id, 'n');
  await pool.query(
    `INSERT INTO notification_reads (notification_id, user_id)
     SELECT n.notification_id, ?
     FROM notifications n
     LEFT JOIN notification_reads nr
       ON nr.notification_id = n.notification_id AND nr.user_id = ?
     WHERE n.is_read = 0 AND nr.user_id IS NULL AND ${clause}`,
    [req.user.user_id, req.user.user_id, ...params]
  );
  res.json({ message: 'All notifications marked read.' });
}));

// PUT /api/notifications/:id/read
router.put('/:id/read', asyncHandler(async (req, res) => {
  const notificationId = parsePositiveIntId(req.params.id);
  if (!notificationId) {
    return res.status(400).json({ error: 'Invalid notification ID.' });
  }
  const { clause, params } = buildNotificationScope(req.user.role, req.user.user_id, 'n');
  const outcome = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT n.notification_id
       FROM notifications n
       WHERE n.notification_id = ? AND ${clause}
       LIMIT 1`,
      [notificationId, ...params]
    );
    if (!rows || !rows[0]) {
      return { found: false };
    }
    const [existingRead] = await conn.query(
      'SELECT 1 AS ok FROM notification_reads WHERE notification_id = ? AND user_id = ? LIMIT 1',
      [notificationId, req.user.user_id]
    );
    if (!existingRead || !existingRead[0]) {
      try {
        await conn.query(
          'INSERT INTO notification_reads (notification_id, user_id) VALUES (?, ?)',
          [notificationId, req.user.user_id]
        );
      } catch (insErr) {
        if (!/UNIQUE|PRIMARY|ER_DUP_ENTRY/i.test(insErr.message || '')) {
          throw insErr;
        }
      }
    }
    return { found: true };
  });
  if (!outcome.found) {
    return res.status(404).json({ error: 'Notification not found or inaccessible.' });
  }
  res.json({ message: 'Notification marked read.' });
}));

module.exports = router;
