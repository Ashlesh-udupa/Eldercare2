const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const { testConnection } = require('./database/db');
const { getJwtSecret } = require('./utils/jwtConfig');
const { isRedisConfigured, shutdownRateLimiters } = require('./middleware/rateLimiter');
const { stopScheduler } = require('./utils/notifier');

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const residentRoutes = require('./routes/residents');
const medicationRoutes = require('./routes/medications');
const medicationLogRoutes = require('./routes/medicationLogs');
const healthReadingRoutes = require('./routes/healthReadings');
const medicalHistoryRoutes = require('./routes/medicalHistory');
const emergencyAlertRoutes = require('./routes/emergencyAlerts');
const notificationRoutes = require('./routes/notifications');

const app = express();
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// ---- CORS: only allow trusted origins (or same-host) in production; allow localhost/LAN in development ----
const allowedOrigins = (process.env.FRONTEND_URL || '')
  .split(',').map(s => s.trim()).filter(Boolean);
const isProductionEnv = process.env.NODE_ENV === 'production';

app.use(cors((req, callback) => {
  const origin = req.headers.origin;
  // Allow non-browser tools / health checks without an Origin header
  if (!origin) {
    return callback(null, { origin: true, credentials: true });
  }
  if (allowedOrigins.includes(origin)) {
    return callback(null, { origin: true, credentials: true });
  }
  // Allow strict same-host origin for unified single-server deployments
  try {
    const reqHost = (req.headers.host || '').trim().toLowerCase();
    const originHost = new URL(origin).host.toLowerCase();
    if (reqHost && originHost === reqHost) {
      return callback(null, { origin: true, credentials: true });
    }
  } catch (_) {}

  if (!isProductionEnv) {
    if (origin === 'null' && allowedOrigins.length === 0) {
      return callback(null, { origin: true, credentials: true });
    }
    if (/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.\d+\.\d+\.\d+)(:\d+)?$/.test(origin)) {
      return callback(null, { origin: true, credentials: true });
    }
  }
  return callback(new Error('Not allowed by CORS'));
}));

app.use(express.json({ limit: '1mb' }));

// Global HTTP security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// ---- Health check (used by the hosting platform, and for a quick manual check) ----
app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// ---- Routes ----
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/residents', residentRoutes);
app.use('/api/medications', medicationRoutes);
app.use('/api/medication-logs', medicationLogRoutes);
app.use('/api/health-readings', healthReadingRoutes);
app.use('/api/medical-history', medicalHistoryRoutes);
app.use('/api/emergency-alerts', emergencyAlertRoutes);
app.use('/api/notifications', notificationRoutes);

// ---- Static Frontend ----
const fs = require('fs');
const candidateFrontendDirs = [
  path.resolve(__dirname, '..', 'frontend'),
  path.resolve(__dirname, '..', '..', '..'),
  path.resolve(__dirname, 'frontend')
];
const frontendDir = candidateFrontendDirs.find(d => fs.existsSync(path.join(d, 'index.html'))) || candidateFrontendDirs[0];

app.get('/reset-password.html', (req, res) => {
  res.set('Referrer-Policy', 'no-referrer');
  res.set('Cache-Control', 'no-store');
  res.set(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' http://localhost:* http://127.0.0.1:* https:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
  res.sendFile(path.join(frontendDir, 'reset-password.html'));
});

app.use(express.static(frontendDir, { index: 'index.html' }));

// Explicit route handlers to guarantee root URL and dashboard URL always work
app.get('/', (req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});
app.get('/index.html', (req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});
app.get('/dashboard.html', (req, res) => {
  res.sendFile(path.join(frontendDir, 'dashboard.html'));
});
app.get('/forgot-password.html', (req, res) => {
  res.sendFile(path.join(frontendDir, 'forgot-password.html'));
});

// ---- 404 for API + error handling ----
app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  if (err && err.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'Origin not allowed.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Unexpected server error.' });
});

// Non-API fallback to index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

const os = require('os');
const PORT = process.env.PORT || 10000;

function getLocalIpAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }
  return addresses;
}

if (require.main === module) {
  try {
    getJwtSecret();
  } catch (cfgErr) {
    console.error('====================================================');
    console.error('[FATAL] SERVER CONFIGURATION ERROR:');
    console.error(cfgErr.message);
    console.error('====================================================');
    process.exit(1);
  }

  if (process.env.NODE_ENV === 'production' && !isRedisConfigured()) {
    console.warn('[RateLimiter] WARNING: REDIS_URL is not configured in production; rate limiting is process-local only.');
  }

  testConnection()
    .then(() => {
      // Explicitly bind to 0.0.0.0 so all network interfaces (localhost, LAN Wi-Fi, cloud routers) can connect
      app.listen(PORT, '0.0.0.0', () => {
        const ips = getLocalIpAddresses();
        console.log('====================================================');
        console.log('       ELDERCARE HEALTH MANAGEMENT SERVER');
        console.log('====================================================');
        console.log(`[*] Status: Running on 0.0.0.0:${PORT}`);
        console.log(`[*] Local URL:    http://localhost:${PORT}/`);
        if (ips.length > 0) {
          ips.forEach(ip => {
            console.log(`[*] LAN / Wi-Fi:  http://${ip}:${PORT}/  (open this on phone / other devices on same Wi-Fi)`);
          });
        }
        const hasCloudDb = Boolean(process.env.DATABASE_URL || process.env.DB_URL || (process.env.DB_HOST && process.env.DB_USER && process.env.DB_NAME));
        console.log(`[*] Environment:  ${process.env.NODE_ENV || 'development'}`);
        console.log(`[*] Database:     ${hasCloudDb ? 'Cloud MySQL' : 'Embedded SQLite (local dev mode)'}`);
        console.log('====================================================');
      });
    })
    .catch(err => {
      console.error('====================================================');
      console.error('[FATAL] DATABASE INITIALIZATION FAILED AT STARTUP:');
      console.error(err.message);
      console.error('====================================================');
      process.exit(1);
    });
}

module.exports = { app };
