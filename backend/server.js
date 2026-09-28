require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { testConnection } = require('./database/db');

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

// ---- CORS: only the configured production frontend may call this API ----
const allowedOrigins = (process.env.FRONTEND_URL || '')
  .split(',').map(s => s.trim()).filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    // allow tools with no origin (curl, health checks, file://), all origins if none configured, or explicitly listed
    if (!origin || origin === 'null' || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    // Allow any localhost / 127.0.0.1 or private LAN IP origins for local development & testing
    if (/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(origin)) {
      return callback(null, true);
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));

app.use(express.json());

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

// ---- 404 for API + error handling ----
app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
app.use((err, req, res, next) => {
  console.error(err);
  if (err.message === 'Not allowed by CORS') return res.status(403).json({ error: 'Origin not allowed.' });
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

