/**
 * Isolated Automated Test & Security Verification Suite for:
 * - Forgot Password & Reset Password
 * - JWT Session Revocation (REST + SSE)
 * - Short-lived Single-Use SSE Stream Tickets
 * - Distributed Redis Rate Limiting across multiple backend instances
 * - Reset Page Browser Protection (history.replaceState, no-referrer, CSP, zero 3rd-party assets)
 * - SQLite PRAGMA foreign_keys = ON & ON DELETE CASCADE
 *
 * Uses isolated ephemeral SQLite databases (ELDERCARE_TEST_MODE=true) and local
 * loopback SMTP / RESP2 sinks so real DB records and credentials are never touched.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const http = require('http');
const vm = require('vm');
const crypto = require('crypto');
const { spawnSync, spawn } = require('child_process');

if (process.argv[2] === '--subtest') {
  runSubtest(process.argv[3]).catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  runMain().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

function startLoopbackSmtpServer(capturedEmails) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.on('error', () => {});
      let buffer = '';
      let inData = false;
      let inAuthPlain = false;
      let authUserStep = 0;
      let dataLines = [];
      let envelope = { from: '', to: [] };

      socket.write('220 localhost ESMTP MockSink\r\n');

      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let idx;
        while ((idx = buffer.indexOf('\r\n')) !== -1) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);

          if (inData) {
            if (line === '.') {
              inData = false;
              capturedEmails.push({
                from: envelope.from,
                to: [...envelope.to],
                raw: dataLines.join('\n')
              });
              dataLines = [];
              socket.write('250 2.0.0 OK queued\r\n');
            } else {
              dataLines.push(line.startsWith('..') ? line.slice(1) : line);
            }
            continue;
          }

          if (inAuthPlain) {
            inAuthPlain = false;
            socket.write('235 2.7.0 Authentication successful\r\n');
            continue;
          }

          if (authUserStep === 1) {
            authUserStep = 2;
            socket.write('334 UGFzc3dvcmQ6\r\n');
            continue;
          }
          if (authUserStep === 2) {
            authUserStep = 0;
            socket.write('235 2.7.0 Authentication successful\r\n');
            continue;
          }

          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO ') || upper.startsWith('HELO ')) {
            socket.write('250-localhost Hello\r\n250 AUTH PLAIN LOGIN\r\n');
          } else if (upper.startsWith('AUTH PLAIN')) {
            if (line.trim().length > 'AUTH PLAIN'.length) {
              socket.write('235 2.7.0 Authentication successful\r\n');
            } else {
              inAuthPlain = true;
              socket.write('334 \r\n');
            }
          } else if (upper.startsWith('AUTH LOGIN')) {
            authUserStep = 1;
            socket.write('334 VXNlcm5hbWU6\r\n');
          } else if (upper.startsWith('MAIL FROM:')) {
            envelope.from = line.slice(10).trim();
            socket.write('250 2.1.0 Ok\r\n');
          } else if (upper.startsWith('RCPT TO:')) {
            envelope.to.push(line.slice(8).trim());
            socket.write('250 2.1.5 Ok\r\n');
          } else if (upper === 'DATA') {
            inData = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 Ok\r\n');
          }
        }
      });
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function parseRespCommands(state) {
  const cmds = [];
  while (state.buf.length > 0) {
    if (state.buf[0] !== '*') {
      const nl = state.buf.indexOf('\r\n');
      if (nl === -1) break;
      const line = state.buf.slice(0, nl).trim();
      state.buf = state.buf.slice(nl + 2);
      if (line) cmds.push(line.split(/\s+/));
      continue;
    }
    const nl = state.buf.indexOf('\r\n');
    if (nl === -1) break;
    const count = parseInt(state.buf.slice(1, nl), 10);
    let pos = nl + 2;
    const parts = [];
    let incomplete = false;
    for (let i = 0; i < count; i++) {
      if (pos >= state.buf.length || state.buf[pos] !== '$') {
        incomplete = true;
        break;
      }
      const lenEnd = state.buf.indexOf('\r\n', pos);
      if (lenEnd === -1) {
        incomplete = true;
        break;
      }
      const len = parseInt(state.buf.slice(pos + 1, lenEnd), 10);
      const dataStart = lenEnd + 2;
      if (state.buf.length < dataStart + len + 2) {
        incomplete = true;
        break;
      }
      parts.push(state.buf.slice(dataStart, dataStart + len));
      pos = dataStart + len + 2;
    }
    if (incomplete) break;
    state.buf = state.buf.slice(pos);
    cmds.push(parts);
  }
  return cmds;
}

function startLoopbackRedisServer() {
  const store = new Map();
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.on('error', () => {});
      const state = { buf: '' };
      socket.on('data', (chunk) => {
        state.buf += chunk.toString('utf8');
        const cmds = parseRespCommands(state);
        for (const parts of cmds) {
          const cmd = (parts[0] || '').toUpperCase();
          if (cmd === 'PING') {
            socket.write('+PONG\r\n');
          } else if (cmd === 'INFO') {
            const info = 'redis_version:7.0.0\r\n';
            socket.write(`$${info.length}\r\n${info}\r\n`);
          } else if (cmd === 'CLIENT' || cmd === 'AUTH' || cmd === 'SELECT') {
            socket.write('+OK\r\n');
          } else if (cmd === 'QUIT') {
            socket.write('+OK\r\n');
            socket.end();
          } else if (cmd === 'EVAL') {
            // EVAL script numkeys key ttlMs
            const key = parts[3];
            const ttlMs = parseInt(parts[4] || '900000', 10);
            const now = Date.now();
            let entry = store.get(key);
            if (!entry || entry.expiresAt <= now) {
              entry = { count: 0, expiresAt: now + ttlMs };
            }
            entry.count += 1;
            store.set(key, entry);
            const remTtl = Math.max(1, entry.expiresAt - now);
            socket.write(`*2\r\n:${entry.count}\r\n:${remTtl}\r\n`);
          } else {
            socket.write('+OK\r\n');
          }
        }
      });
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, store }));
  });
}

function decodeQuotedPrintable(raw) {
  return raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractResetUrlFromEmail(rawEmail) {
  const decoded = decodeQuotedPrintable(rawEmail);
  const match = decoded.match(/(https?:\/\/[^\s"'<>]+\/reset-password\.html\?token=[a-f0-9]{64})/i);
  return match ? match[1] : null;
}

function extractResetTokenFromEmail(rawEmail) {
  const url = extractResetUrlFromEmail(rawEmail);
  if (!url) return null;
  const m = url.match(/token=([a-f0-9]{64})/i);
  return m ? m[1] : null;
}

async function waitForEmailCount(capturedEmails, targetCount, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (capturedEmails.length >= targetCount) return true;
    await new Promise(r => setTimeout(r, 25));
  }
  return capturedEmails.length >= targetCount;
}

function openSseWithTicket(port, ticket) {
  return new Promise((resolve, reject) => {
    const state = {
      statusCode: null,
      chunks: [],
      closed: false,
      req: null,
      res: null
    };
    const req = http.get(
      `http://127.0.0.1:${port}/api/notifications/stream?ticket=${encodeURIComponent(ticket)}`,
      (res) => {
        state.statusCode = res.statusCode;
        state.res = res;
        if (res.statusCode !== 200) {
          res.resume();
          resolve(state);
          return;
        }
        res.on('data', (d) => {
          state.chunks.push(d.toString('utf8'));
          if (state.chunks.join('').includes(': connected')) {
            resolve(state);
          }
        });
        res.on('end', () => {
          state.closed = true;
          resolve(state);
        });
      }
    );
    state.req = req;
    req.on('error', reject);
  });
}

function runSubprocessCheck(name) {
  const res = spawnSync(process.execPath, [__filename, '--subtest', name], {
    cwd: path.resolve(__dirname, '..'),
    encoding: 'utf8'
  });
  if (res.status !== 0) {
    throw new Error(`Subtest ${name} failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`);
  }
  return res.stdout.trim();
}

function startHttpWorker(envVars) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, '--subtest', 'redis-worker'], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, ...envVars },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`Worker timed out.\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 8000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const m = stdout.match(/WORKER_PORT=(\d+)/);
      if (m) {
        clearTimeout(timeout);
        resolve({ child, port: Number(m[1]) });
      }
    });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('exit', (code) => {
      clearTimeout(timeout);
      if (!stdout.includes('WORKER_PORT=')) {
        reject(new Error(`Worker exited (${code}) before ready.\nstdout: ${stdout}\nstderr: ${stderr}`));
      }
    });
  });
}

async function runSubtest(mode) {
  const tmpDb = path.join(os.tmpdir(), `eldercare-pwsub-${mode}-${process.pid}.sqlite`);
  process.env.ELDERCARE_TEST_MODE = 'true';
  process.env.SQLITE_DB_FILE = tmpDb;

  if (mode === 'missing-jwt-secret') {
    const child = spawnSync(process.execPath, [path.resolve(__dirname, '..', 'server.js')], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, JWT_SECRET: '', ELDERCARE_TEST_MODE: 'true', SQLITE_DB_FILE: tmpDb },
      encoding: 'utf8',
      timeout: 5000
    });
    fs.rmSync(tmpDb, { force: true });
    if (child.status === 0) {
      throw new Error('Server unexpectedly started with empty JWT_SECRET');
    }
    if (!child.stderr.includes('JWT_SECRET')) {
      throw new Error('Expected JWT_SECRET error message on stderr, got: ' + child.stderr);
    }
    console.log('missing-jwt-secret OK');
    return;
  }

  if (mode === 'redis-worker') {
    process.env.NODE_ENV = 'test';
    const { app } = require('../server');
    const { pool, testConnection } = require('../database/db');
    const { shutdownRateLimiters } = require('../middleware/rateLimiter');
    await testConnection();
    const srv = await new Promise((resolve, reject) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
      s.once('error', reject);
    });
    console.log(`WORKER_PORT=${srv.address().port}`);
    process.on('SIGTERM', async () => {
      await shutdownRateLimiters();
      srv.close(() => {});
      await pool.end().catch(() => {});
      fs.rmSync(tmpDb, { force: true });
      process.exit(0);
    });
    return;
  }

  process.env.NODE_ENV = 'test';
  const { app } = require('../server');
  const { pool, testConnection } = require('../database/db');
  const { shutdownRateLimiters } = require('../middleware/rateLimiter');
  await testConnection();

  const srv = await new Promise((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.once('error', reject);
  });
  const baseUrl = `http://127.0.0.1:${srv.address().port}/api`;
  const req = async (routePath, options = {}) => {
    const r = await fetch(`${baseUrl}${routePath}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    return { status: r.status, headers: r.headers, data: await r.json().catch(() => null) };
  };

  try {
    if (mode === 'invalid-url-guards') {
      process.env.SMTP_HOST = '127.0.0.1';
      process.env.SMTP_PORT = '587';
      process.env.SMTP_USER = 'test-user';
      process.env.SMTP_PASS = 'test-pass';
      process.env.SMTP_FROM = 'ELDERCARE Test <no-reply@eldercare.test>';

      for (const badUrl of ['javascript:alert(1)', 'ftp://evil.com', 'not-a-url', 'https://user:pass@evil.com']) {
        process.env.APP_BASE_URL = badUrl;
        const badRes = await req('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: 'anyone@example.com' })
        });
        if (badRes.status !== 503) {
          throw new Error(`Expected 503 for invalid APP_BASE_URL (${badUrl}), got ${badRes.status}`);
        }
      }

      delete process.env.APP_BASE_URL;
      const prevFrontend = process.env.FRONTEND_URL;
      delete process.env.FRONTEND_URL;
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      const prodMissingRes = await req('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'anyone@example.com' })
      });
      process.env.NODE_ENV = prevEnv;
      if (prevFrontend !== undefined) process.env.FRONTEND_URL = prevFrontend;
      if (prodMissingRes.status !== 503) {
        throw new Error(`Expected 503 in production with missing APP_BASE_URL/FRONTEND_URL, got ${prodMissingRes.status}`);
      }
      console.log('invalid-url-guards OK');
    } else if (mode === 'smtp-failure-parity') {
      delete process.env.SMTP_HOST;
      delete process.env.SMTP_PORT;
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
      delete process.env.SMTP_FROM;

      const noSmtp = await req('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'anyone@example.com' })
      });
      if (noSmtp.status !== 503) throw new Error(`Expected 503 for unconfigured SMTP, got ${noSmtp.status}`);

      // Invalid SMTP port / malformed from rejected cleanly
      process.env.SMTP_HOST = 'smtp.example.com';
      process.env.SMTP_PORT = '99999';
      process.env.SMTP_USER = 'u';
      process.env.SMTP_PASS = 'p';
      process.env.SMTP_FROM = 'bad-from';
      const badSmtpCfg = await req('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'anyone@example.com' })
      });
      if (badSmtpCfg.status !== 503) throw new Error(`Expected 503 for invalid SMTP config, got ${badSmtpCfg.status}`);

      const closedPort = await new Promise((resolve) => {
        const s = net.createServer();
        s.listen(0, '127.0.0.1', () => {
          const p = s.address().port;
          s.close(() => resolve(p));
        });
      });
      process.env.SMTP_HOST = '127.0.0.1';
      process.env.SMTP_PORT = String(closedPort);
      process.env.SMTP_SECURE = 'false';
      process.env.SMTP_USER = 'test-user';
      process.env.SMTP_PASS = 'test-pass';
      process.env.SMTP_FROM = 'ELDERCARE Test <no-reply@eldercare.test>';

      const su = await req('/auth/setup-admin', {
        method: 'POST',
        body: JSON.stringify({
          name: 'SMTP Fail Admin',
          email: 'known_smtp_fail@eldercare.test',
          mobile_number: '9911223344',
          password: 'ValidPassword!1'
        })
      });
      if (su.status !== 201) throw new Error('Setup admin failed in subtest');

      const knownFail = await req('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'known_smtp_fail@eldercare.test' })
      });
      const unknownFail = await req('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'unknown_smtp_fail@eldercare.test' })
      });

      if (
        knownFail.status !== 200 ||
        unknownFail.status !== 200 ||
        JSON.stringify(knownFail.data) !== JSON.stringify(unknownFail.data)
      ) {
        throw new Error(`Parity failed on SMTP error: known=${JSON.stringify(knownFail)}, unknown=${JSON.stringify(unknownFail)}`);
      }

      await new Promise(r => setTimeout(r, 400));
      const [resetRows] = await pool.query('SELECT * FROM password_resets');
      if (resetRows.length !== 0) {
        throw new Error(`Expected undelivered token row to be deleted on SMTP error, found ${resetRows.length}`);
      }
      console.log('smtp-failure-parity OK');
    } else if (mode === 'rate-limit') {
      process.env.SMTP_HOST = '127.0.0.1';
      process.env.SMTP_PORT = '587';
      process.env.SMTP_USER = 'test-user';
      process.env.SMTP_PASS = 'test-pass';
      process.env.SMTP_FROM = 'no-reply@eldercare.test';

      const statuses = [];
      for (let i = 0; i < 6; i++) {
        const r = await req('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: 'nonexistent@eldercare.test' })
        });
        statuses.push(r.status);
      }
      if (!statuses.slice(0, 5).every(s => s === 200) || statuses[5] !== 429) {
        throw new Error(`Expected [200,200,200,200,200,429], got ${JSON.stringify(statuses)}`);
      }
      console.log('rate-limit OK');
    } else if (mode === 'legacy-migration') {
      await pool.end();
      fs.rmSync(tmpDb, { force: true });

      const initSqlJs = require('sql.js');
      const SQL = await initSqlJs();
      const legacyDb = new SQL.Database();
      legacyDb.run(`
        CREATE TABLE users (
          user_id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          mobile_number TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE residents (
          resident_id INTEGER PRIMARY KEY AUTOINCREMENT,
          full_name TEXT NOT NULL,
          age INTEGER NOT NULL,
          gender TEXT NOT NULL,
          room_number TEXT NOT NULL
        );
      `);
      const bcrypt = require('bcryptjs');
      const hash = await bcrypt.hash('LegacyPass123', 10);
      legacyDb.run(
        "INSERT INTO users (name, email, mobile_number, password_hash, role, status) VALUES ('Legacy Admin', 'legacy@eldercare.test', '9000011111', ?, 'ADMINISTRATOR', 'ACTIVE')",
        [hash]
      );
      legacyDb.run("INSERT INTO residents (full_name, age, gender, room_number) VALUES ('Preserved Resident', 79, 'Female', 'A-201')");
      fs.writeFileSync(tmpDb, Buffer.from(legacyDb.export()));
      legacyDb.close();

      const verifyRes = spawnSync(
        process.execPath,
        ['-e', `
          process.env.ELDERCARE_TEST_MODE = 'true';
          process.env.NODE_ENV = 'test';
          process.env.SQLITE_DB_FILE = ${JSON.stringify(tmpDb)};
          const { pool } = require('./database/db');
          (async () => {
            const [fk] = await pool.query('PRAGMA foreign_keys');
            const [u] = await pool.query('SELECT user_id, email, role, status, token_version FROM users');
            const [r] = await pool.query('SELECT full_name FROM residents');
            const [p] = await pool.query('PRAGMA table_info(password_resets)');
            const [t] = await pool.query('PRAGMA table_info(sse_tickets)');
            if (fk[0].foreign_keys !== 1) throw new Error('PRAGMA foreign_keys not enabled: ' + JSON.stringify(fk));
            if (u.length !== 1 || u[0].token_version !== 0 || u[0].email !== 'legacy@eldercare.test') {
              throw new Error('Legacy user not preserved: ' + JSON.stringify(u));
            }
            if (r.length !== 1 || r[0].full_name !== 'Preserved Resident') {
              throw new Error('Legacy resident not preserved: ' + JSON.stringify(r));
            }
            if (!p.some(c => c.name === 'token_hash') || !t.some(c => c.name === 'ticket_hash')) {
              throw new Error('password_resets or sse_tickets missing after migration');
            }
            await pool.end();
          })().catch(e => { console.error(e); process.exit(1); });
        `],
        { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }
      );
      if (verifyRes.status !== 0) {
        throw new Error(`Legacy migration verification failed:\n${verifyRes.stdout}\n${verifyRes.stderr}`);
      }
      console.log('legacy-migration OK');
    }
  } finally {
    await shutdownRateLimiters();
    await new Promise(resolve => {
      srv.close(resolve);
      srv.closeAllConnections();
    });
    await pool.end().catch(() => {});
    fs.rmSync(tmpDb, { force: true });
  }
}

async function runMain() {
  const testDatabasePath = path.join(os.tmpdir(), `eldercare-pwreset-${process.pid}.sqlite`);
  process.env.ELDERCARE_TEST_MODE = 'true';
  process.env.NODE_ENV = 'test';
  process.env.SQLITE_DB_FILE = testDatabasePath;

  const { app } = require('../server');
  const { pool, testConnection } = require('../database/db');
  const notifier = require('../utils/notifier');
  const { shutdownRateLimiters } = require('../middleware/rateLimiter');

  let testServer = null;
  let smtpServer = null;
  const capturedEmails = [];
  const results = [];

  function pass(name, detail = '') {
    results.push({ name, status: 'PASS', detail });
    console.log(`\x1b[32m✔ PASS\x1b[0m: ${name}${detail ? ` (${detail})` : ''}`);
  }

  function fail(name, err) {
    const msg = err && err.message ? err.message : String(err);
    results.push({ name, status: 'FAIL', error: msg });
    console.error(`\x1b[31m✘ FAIL\x1b[0m: ${name} -> ${msg}`);
  }

  console.log('\n=============================================================');
  console.log('  STARTING FINAL SECURITY & PASSWORD RECOVERY TEST SUITE');
  console.log('=============================================================\n');

  try {
    await testConnection();
    testServer = await new Promise((resolve, reject) => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
      server.once('error', reject);
    });
    const serverPort = testServer.address().port;
    const baseUrl = `http://127.0.0.1:${serverPort}/api`;

    const request = async (routePath, options = {}) => {
      const res = await fetch(`${baseUrl}${routePath}`, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers || {})
        }
      });
      const data = await res.json().catch(() => null);
      return { status: res.status, ok: res.ok, headers: res.headers, data };
    };

    // 1. Complete frontend mirror parity + reset-page zero 3rd-party resources + history.replaceState + POST validate
    try {
      const feDir = path.resolve(__dirname, '..', '..', 'frontend');
      const beFeDir = path.resolve(__dirname, '..', 'frontend');
      const feFiles = fs.readdirSync(feDir).sort();
      const beFiles = fs.readdirSync(beFeDir).sort();
      if (JSON.stringify(feFiles) !== JSON.stringify(beFiles)) {
        throw new Error(`Directory file mismatch: [${feFiles}] vs [${beFiles}]`);
      }
      for (const file of feFiles) {
        const feBuf = fs.readFileSync(path.join(feDir, file));
        const beBuf = fs.readFileSync(path.join(beFeDir, file));
        if (Buffer.compare(feBuf, beBuf) !== 0) {
          throw new Error(`Byte-for-byte mirror mismatch for ${file}`);
        }
        if (file.endsWith('.html')) {
          const text = feBuf.toString('utf8');
          const inlineScripts = [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
            .filter(([, attrs]) => !/\bsrc\s*=/.test(attrs));
          inlineScripts.forEach(([, , script]) => new vm.Script(script));
        }
      }
      const loginHtml = fs.readFileSync(path.join(feDir, 'index.html'), 'utf8');
      const resetHtml = fs.readFileSync(path.join(feDir, 'reset-password.html'), 'utf8');
      const apiJs = fs.readFileSync(path.join(feDir, 'api.js'), 'utf8');
      const dashboardJs = fs.readFileSync(path.join(feDir, 'dashboard.js'), 'utf8');

      if (!loginHtml.includes('href="forgot-password.html"') || !loginHtml.includes('Forgot Password?')) {
        throw new Error('Forgot Password link missing on login page');
      }
      if (!resetHtml.includes('<meta name="referrer" content="no-referrer">')) {
        throw new Error('no-referrer meta tag missing on reset-password.html');
      }
      if (/https?:\/\//i.test(resetHtml) || resetHtml.includes('style.css')) {
        throw new Error('reset-password.html loads external/third-party resources');
      }
      const replacePos = resetHtml.indexOf('window.history.replaceState');
      const validatePos = resetHtml.indexOf('Auth.validateResetToken');
      if (replacePos === -1 || validatePos === -1 || replacePos > validatePos) {
        throw new Error('reset-password.html must strip token via history.replaceState before validateResetToken');
      }
      if (!apiJs.includes('/auth/reset-password/validate') || apiJs.includes('/auth/reset-password/validate?token=')) {
        throw new Error('api.js still sends validate token via query string');
      }
      if (dashboardJs.includes('/notifications/stream?token=')) {
        throw new Error('dashboard.js still sends JWT in SSE query string');
      }
      if (!dashboardJs.includes('createStreamTicket') || !dashboardJs.includes('notifications/stream?ticket=')) {
        throw new Error('dashboard.js is not using SSE stream tickets');
      }

      pass('1. Frontend Parity, Zero 3rd-Party Reset Assets, replaceState & SSE Ticket Client', `${feFiles.length} files verified`);
    } catch (err) {
      fail('1. Frontend Parity, Zero 3rd-Party Reset Assets, replaceState & SSE Ticket Client', err);
    }

    // 2. Non-destructive schema migration + PRAGMA foreign_keys = ON + ON DELETE CASCADE
    try {
      runSubprocessCheck('legacy-migration');
      const [fkState] = await pool.query('PRAGMA foreign_keys');
      if (!fkState[0] || fkState[0].foreign_keys !== 1) {
        throw new Error('PRAGMA foreign_keys is not ON');
      }
      pass('2. Non-Destructive Schema Migration & PRAGMA foreign_keys = ON', 'Legacy data preserved; FK enforcement active');
    } catch (err) {
      fail('2. Non-Destructive Schema Migration & PRAGMA foreign_keys = ON', err);
    }

    // 3. Missing JWT_SECRET causes safe startup failure
    try {
      runSubprocessCheck('missing-jwt-secret');
      pass('3. Missing JWT_SECRET Causes Safe Startup Failure', 'Process exited non-zero cleanly');
    } catch (err) {
      fail('3. Missing JWT_SECRET Causes Safe Startup Failure', err);
    }

    // 4. Invalid APP_BASE_URL, production missing base URL, SMTP validation & SMTP failure parity
    try {
      runSubprocessCheck('invalid-url-guards');
      runSubprocessCheck('smtp-failure-parity');
      pass('4. SMTP Validation, Invalid APP_BASE_URL & SMTP Failure Parity', '503 on bad config; identical 200 on SMTP failure');
    } catch (err) {
      fail('4. SMTP Validation, Invalid APP_BASE_URL & SMTP Failure Parity', err);
    }

    // Start local loopback SMTP sink for live end-to-end tests
    smtpServer = await startLoopbackSmtpServer(capturedEmails);
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = String(smtpServer.address().port);
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'test-smtp-user';
    process.env.SMTP_PASS = 'test-smtp-pass';
    process.env.SMTP_FROM = 'ELDERCARE Test <no-reply@eldercare.test>';
    delete process.env.APP_BASE_URL;

    // Seed Admin, Doctor, Caretaker
    const runId = Date.now();
    const adminEmail = `admin_${runId}@eldercare.test`;
    const docEmail = `doctor_${runId}@eldercare.test`;
    const ctEmail = `caretaker_${runId}@eldercare.test`;
    const oldAdminPw = 'OldAdmin@123';
    const oldDocPw = 'OldDoctor@123';
    const ctPw = 'Caretaker@123';
    const newAdminPw = 'NewStrong!2026';

    const setupRes = await request('/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Test Admin',
        email: adminEmail,
        mobile_number: `91${runId}`.slice(0, 10),
        password: oldAdminPw
      })
    });
    const adminId = setupRes.data.user.user_id;
    const preResetAdminToken = setupRes.data.token;

    const docCreate = await request('/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preResetAdminToken}` },
      body: JSON.stringify({
        name: 'Test Doctor',
        email: docEmail,
        mobile_number: `92${runId}`.slice(0, 10),
        password: oldDocPw,
        role: 'DOCTOR'
      })
    });
    const docId = docCreate.data.user_id;

    await request('/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preResetAdminToken}` },
      body: JSON.stringify({
        name: 'Test Caretaker',
        email: ctEmail,
        mobile_number: `93${runId}`.slice(0, 10),
        password: ctPw,
        role: 'CARETAKER'
      })
    });

    const ctLoginBefore = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: ctEmail, password: ctPw })
    });
    const ctToken = ctLoginBefore.data.token;

    // 5. SSE Single-Use Stream Ticket Auth (rejects ?token=, rejects replayed/expired tickets, reconnect works)
    let adminSse = null;
    let ctSse = null;
    try {
      // JWT in query string MUST be rejected
      const legacyQueryAttempt = await fetch(`${baseUrl}/notifications/stream?token=${encodeURIComponent(preResetAdminToken)}`);
      if (legacyQueryAttempt.status !== 401) {
        throw new Error(`Expected 401 for ?token= query param, got ${legacyQueryAttempt.status}`);
      }

      // Issue ticket for Admin & connect
      const tAdminRes = await request('/notifications/stream-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${preResetAdminToken}` }
      });
      if (tAdminRes.status !== 201 || !tAdminRes.data.ticket) {
        throw new Error(`Failed to obtain admin stream ticket: ${tAdminRes.status}`);
      }
      adminSse = await openSseWithTicket(serverPort, tAdminRes.data.ticket);
      if (adminSse.statusCode !== 200) throw new Error(`Admin SSE failed: ${adminSse.statusCode}`);

      // Replaying the same ticket MUST fail with 401
      const replayRes = await openSseWithTicket(serverPort, tAdminRes.data.ticket);
      if (replayRes.statusCode !== 401) {
        throw new Error(`Expected 401 on single-use ticket replay, got ${replayRes.statusCode}`);
      }

      // Expired ticket MUST fail with 401
      const tExpRes = await request('/notifications/stream-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${preResetAdminToken}` }
      });
      const expHash = crypto.createHash('sha256').update(tExpRes.data.ticket).digest('hex');
      await pool.query("UPDATE sse_tickets SET expires_at = '2020-01-01 00:00:00' WHERE ticket_hash = ?", [expHash]);
      const expiredAttempt = await openSseWithTicket(serverPort, tExpRes.data.ticket);
      if (expiredAttempt.statusCode !== 401) {
        throw new Error(`Expected 401 on expired stream ticket, got ${expiredAttempt.statusCode}`);
      }

      // Issue ticket for Caretaker & connect (simulating reconnect / active session)
      const tCtRes = await request('/notifications/stream-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctToken}` }
      });
      ctSse = await openSseWithTicket(serverPort, tCtRes.data.ticket);
      if (ctSse.statusCode !== 200) throw new Error(`Caretaker SSE failed: ${ctSse.statusCode}`);

      // Reconnect test: Caretaker closes and requests a fresh ticket
      ctSse.req.destroy();
      const tCtReconnect = await request('/notifications/stream-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctToken}` }
      });
      ctSse = await openSseWithTicket(serverPort, tCtReconnect.data.ticket);
      if (ctSse.statusCode !== 200) throw new Error(`Caretaker SSE reconnect failed: ${ctSse.statusCode}`);

      pass('5. SSE Single-Use Ticket Auth, Replay/Expiry Rejection & Reconnect', 'Query JWT->401, replay->401, reconnect->200');
    } catch (err) {
      fail('5. SSE Single-Use Ticket Auth, Replay/Expiry Rejection & Reconnect', err);
    }

    // 6. Email enumeration parity, Host-header injection blocked, SHA-256 token storage
    let adminResetToken = null;
    try {
      const unknownRes = await request('/auth/forgot-password', {
        method: 'POST',
        headers: { Host: 'evil.attacker.example', 'X-Forwarded-Host': 'evil.attacker.example' },
        body: JSON.stringify({ email: 'missing@eldercare.test' })
      });
      const knownRes = await request('/auth/forgot-password', {
        method: 'POST',
        headers: { Host: 'evil.attacker.example', 'X-Forwarded-Host': 'evil.attacker.example' },
        body: JSON.stringify({ email: adminEmail.toUpperCase() })
      });
      await waitForEmailCount(capturedEmails, 1);

      if (
        unknownRes.status !== 200 ||
        knownRes.status !== 200 ||
        JSON.stringify(unknownRes.data) !== JSON.stringify(knownRes.data)
      ) {
        throw new Error('Known vs unknown public response differed');
      }
      const linkUrl = extractResetUrlFromEmail(capturedEmails[0].raw);
      if (!linkUrl || !linkUrl.startsWith('http://localhost:') || linkUrl.includes('evil.attacker.example')) {
        throw new Error(`Unsafe reset URL generated: ${linkUrl}`);
      }
      adminResetToken = extractResetTokenFromEmail(capturedEmails[0].raw);
      const expectedHash = crypto.createHash('sha256').update(adminResetToken).digest('hex');
      const [dbRows] = await pool.query('SELECT * FROM password_resets WHERE user_id = ? ORDER BY reset_id DESC LIMIT 1', [adminId]);
      if (!dbRows[0] || dbRows[0].token_hash !== expectedHash || dbRows[0].token_hash === adminResetToken) {
        throw new Error('Stored token hash verification failed');
      }
      pass('6. Email Enumeration Parity, Host-Header Rejection & SHA-256 Storage', `Link origin ${new URL(linkUrl).origin}`);
    } catch (err) {
      fail('6. Email Enumeration Parity, Host-Header Rejection & SHA-256 Storage', err);
    }

    // 7. Configured APP_BASE_URL overrides link domain cleanly
    try {
      process.env.APP_BASE_URL = 'https://portal.eldercare.test/';
      const docReq = await request('/auth/forgot-password', {
        method: 'POST',
        headers: { Host: 'evil.attacker.example' },
        body: JSON.stringify({ email: docEmail })
      });
      await waitForEmailCount(capturedEmails, 2);
      delete process.env.APP_BASE_URL;

      const docLink = extractResetUrlFromEmail(capturedEmails[1].raw);
      if (docReq.status !== 200 || !docLink || !docLink.startsWith('https://portal.eldercare.test/reset-password.html?token=')) {
        throw new Error(`Expected https://portal.eldercare.test link, got: ${docLink}`);
      }
      pass('7. Configured APP_BASE_URL Used in Reset Link', 'https://portal.eldercare.test/reset-password.html?token=...');
    } catch (err) {
      delete process.env.APP_BASE_URL;
      fail('7. Configured APP_BASE_URL Used in Reset Link', err);
    }

    // 8. POST-only token validation + mismatch & strength checks
    try {
      const getVal = await fetch(`${baseUrl}/auth/reset-password/validate?token=${adminResetToken}`);
      const postValid = await request('/auth/reset-password/validate', {
        method: 'POST',
        body: JSON.stringify({ token: adminResetToken })
      });
      const mismatchRes = await request('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: adminResetToken,
          newPassword: newAdminPw,
          confirmPassword: 'Different@Password1'
        })
      });
      const weakRes = await request('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: adminResetToken,
          newPassword: 'weak',
          confirmPassword: 'weak'
        })
      });
      if (getVal.status === 404 && postValid.status === 200 && mismatchRes.status === 400 && weakRes.status === 400) {
        pass('8. POST Validation, Mismatch & Strength Enforcement', 'GET->404, valid POST->200, mismatch/weak->400');
      } else {
        throw new Error(`get=${getVal.status}, post=${postValid.status}, mismatch=${mismatchRes.status}, weak=${weakRes.status}`);
      }
    } catch (err) {
      fail('8. POST Validation, Mismatch & Strength Enforcement', err);
    }

    // 9. Successful reset, old password 401, new password 200, single-use, REST & open/new SSE revocation,
    //    AND Caretaker session preserved + cross-instance pruneRevokedSseClients() verified
    try {
      const resetRes = await request('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: adminResetToken,
          newPassword: newAdminPw,
          confirmPassword: newAdminPw
        })
      });
      if (resetRes.status !== 200) throw new Error(`Reset failed: ${resetRes.status}`);

      await new Promise(r => setTimeout(r, 150));

      const oldLogin = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: adminEmail, password: oldAdminPw })
      });
      const newLogin = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: adminEmail, password: newAdminPw })
      });
      if (oldLogin.status !== 401 || newLogin.status !== 200) {
        throw new Error(`oldLogin=${oldLogin.status}, newLogin=${newLogin.status}`);
      }

      const revokedRestMe = await request('/auth/me', {
        headers: { Authorization: `Bearer ${preResetAdminToken}` }
      });
      const revokedTicketReq = await request('/notifications/stream-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${preResetAdminToken}` }
      });
      if (!adminSse.closed || !adminSse.chunks.join('').includes('event: session_revoked')) {
        throw new Error(`Open Admin SSE was not revoked on reset: closed=${adminSse.closed}`);
      }
      if (revokedRestMe.status !== 401 || revokedTicketReq.status !== 401) {
        throw new Error(`Revoked token accepted: me=${revokedRestMe.status}, ticket=${revokedTicketReq.status}`);
      }
      if (ctSse.closed) {
        throw new Error('Caretaker open SSE was erroneously closed');
      }

      // Simulate out-of-band / another-instance password reset for Doctor by bumping token_version directly in DB,
      // then verify pruneRevokedSseClients() disconnects Doctor's open SSE stream!
      const docLogin = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: docEmail, password: oldDocPw })
      });
      const docTicketRes = await request('/notifications/stream-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${docLogin.data.token}` }
      });
      const docSse = await openSseWithTicket(serverPort, docTicketRes.data.ticket);
      await pool.query('UPDATE users SET token_version = token_version + 1 WHERE user_id = ?', [docId]);
      await notifier.pruneRevokedSseClients();
      await new Promise(r => setTimeout(r, 100));
      if (!docSse.closed || !docSse.chunks.join('').includes('event: session_revoked')) {
        throw new Error('Cross-instance pruneRevokedSseClients() did not close Doctor SSE');
      }
      try { docSse.req.destroy(); } catch (_) {}

      // Single-use check
      const reuseRes = await request('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: adminResetToken,
          newPassword: 'AnotherStrong!2026',
          confirmPassword: 'AnotherStrong!2026'
        })
      });
      if (reuseRes.status !== 400) throw new Error(`Expected 400 on token reuse, got ${reuseRes.status}`);

      pass(
        '9. Reset, REST & Open/New SSE Revocation, Cross-Instance Prune & Single-Use',
        'Admin revoked across REST+SSE, Caretaker preserved, Doc SSE pruned on DB version bump'
      );
    } catch (err) {
      fail('9. Reset, REST & Open/New SSE Revocation, Cross-Instance Prune & Single-Use', err);
    } finally {
      try { if (adminSse) adminSse.req.destroy(); } catch (_) {}
      try { if (ctSse) ctSse.req.destroy(); } catch (_) {}
    }

    // 10. Expired reset link rejected via server-side UTC comparison
    try {
      const docResetToken = extractResetTokenFromEmail(capturedEmails[1].raw);
      const docHash = crypto.createHash('sha256').update(docResetToken).digest('hex');
      await pool.query("UPDATE password_resets SET expires_at = '2020-01-01 00:00:00' WHERE token_hash = ?", [docHash]);

      const expVal = await request('/auth/reset-password/validate', {
        method: 'POST',
        body: JSON.stringify({ token: docResetToken })
      });
      const expPost = await request('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: docResetToken,
          newPassword: 'NewDoctor!2026',
          confirmPassword: 'NewDoctor!2026'
        })
      });
      if (expVal.status === 400 && expPost.status === 400) {
        pass('10. Expired Reset Token Rejected via UTC Comparison', 'Both validate and reset rejected with 400');
      } else {
        throw new Error(`expVal=${expVal.status}, expPost=${expPost.status}`);
      }
    } catch (err) {
      fail('10. Expired Reset Token Rejected via UTC Comparison', err);
    }

    // 11. Local in-memory rate limit blocks 6th request with 429
    try {
      runSubprocessCheck('rate-limit');
      pass('11. In-Memory Fallback Rate Limiting Enforced (429)', 'First 5 returned 200, 6th returned 429');
    } catch (err) {
      fail('11. In-Memory Fallback Rate Limiting Enforced (429)', err);
    }

    // 12. Distributed Redis-backed rate limiting shared across TWO separate backend instances
    let redisObj = null;
    let workerA = null;
    let workerB = null;
    try {
      redisObj = await startLoopbackRedisServer();
      const redisPort = redisObj.server.address().port;
      const sharedEnv = {
        REDIS_URL: `redis://127.0.0.1:${redisPort}`,
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(smtpServer.address().port),
        SMTP_SECURE: 'false',
        SMTP_USER: 'test-smtp-user',
        SMTP_PASS: 'test-smtp-pass',
        SMTP_FROM: 'ELDERCARE Test <no-reply@eldercare.test>'
      };
      workerA = await startHttpWorker(sharedEnv);
      workerB = await startHttpWorker(sharedEnv);

      const postTo = async (port) => {
        const r = await fetch(`http://127.0.0.1:${port}/api/auth/forgot-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'nonexistent@eldercare.test' })
        });
        return r.status;
      };

      // 3 hits to Instance A + 2 hits to Instance B = 5 allowed; 6th hit to Instance B & 7th to Instance A -> 429
      const resultsDist = [
        await postTo(workerA.port),
        await postTo(workerA.port),
        await postTo(workerA.port),
        await postTo(workerB.port),
        await postTo(workerB.port),
        await postTo(workerB.port),
        await postTo(workerA.port)
      ];

      if (
        resultsDist.slice(0, 5).every(s => s === 200) &&
        resultsDist[5] === 429 &&
        resultsDist[6] === 429
      ) {
        pass('12. Distributed Redis Rate Limit Across Multiple Backend Instances', `A(3)+B(2) allowed, B/A 6th+ -> 429 (${resultsDist.join(',')})`);
      } else {
        throw new Error(`Distributed rate limit mismatch: ${JSON.stringify(resultsDist)}`);
      }
    } catch (err) {
      fail('12. Distributed Redis Rate Limit Across Multiple Backend Instances', err);
    } finally {
      if (workerA) workerA.child.kill('SIGTERM');
      if (workerB) workerB.child.kill('SIGTERM');
      if (redisObj) await new Promise(resolve => redisObj.server.close(resolve));
    }

    // 13. Reset page security headers (Referrer-Policy, Cache-Control, CSP)
    try {
      const pageRes = await fetch(`http://127.0.0.1:${serverPort}/reset-password.html`);
      const refPolicy = pageRes.headers.get('referrer-policy');
      const cacheControl = pageRes.headers.get('cache-control');
      const csp = pageRes.headers.get('content-security-policy');
      if (
        pageRes.status === 200 &&
        refPolicy === 'no-referrer' &&
        cacheControl === 'no-store' &&
        csp &&
        csp.includes("default-src 'self'")
      ) {
        pass('13. Reset Page Referrer-Policy, Cache-Control & CSP Headers', 'Verified no-referrer, no-store, strict CSP');
      } else {
        throw new Error(`status=${pageRes.status}, ref=${refPolicy}, cache=${cacheControl}, csp=${csp}`);
      }
    } catch (err) {
      fail('13. Reset Page Referrer-Policy, Cache-Control & CSP Headers', err);
    }

    // 14. SQLite ON DELETE CASCADE behavior verified end-to-end
    try {
      const [resIns] = await pool.query(
        "INSERT INTO residents (full_name, age, gender, room_number) VALUES ('Cascade Resident', 84, 'Male', 'C-1')"
      );
      const rid = resIns.insertId;
      await pool.query(
        "INSERT INTO medications (resident_id, medicine_name, dosage, frequency, scheduled_time, start_date, prescription_date) VALUES (?, 'MedC', '5mg', 'Daily', '08:00', '2026-01-01', '2026-01-01')",
        [rid]
      );
      await pool.query(
        "INSERT INTO emergency_alerts (resident_id, emergency_type, priority, created_by) VALUES (?, 'Other', 'LOW', ?)",
        [rid, docId]
      );
      await pool.query('DELETE FROM residents WHERE resident_id = ?', [rid]);
      const [leftMeds] = await pool.query('SELECT COUNT(*) AS cnt FROM medications WHERE resident_id = ?', [rid]);
      const [leftAlerts] = await pool.query('SELECT COUNT(*) AS cnt FROM emergency_alerts WHERE resident_id = ?', [rid]);

      await pool.query('DELETE FROM users WHERE user_id = ?', [docId]);
      const [leftResets] = await pool.query('SELECT COUNT(*) AS cnt FROM password_resets WHERE user_id = ?', [docId]);
      const [leftTickets] = await pool.query('SELECT COUNT(*) AS cnt FROM sse_tickets WHERE user_id = ?', [docId]);

      if (leftMeds[0].cnt !== 0 || leftAlerts[0].cnt !== 0 || leftResets[0].cnt !== 0 || leftTickets[0].cnt !== 0) {
        throw new Error('ON DELETE CASCADE left orphaned rows');
      }
      pass('14. SQLite ON DELETE CASCADE Verified Across Resident & User Tables', 'Zero orphaned child rows');
    } catch (err) {
      fail('14. SQLite ON DELETE CASCADE Verified Across Resident & User Tables', err);
    }
  } finally {
    await shutdownRateLimiters();
    if (smtpServer) {
      await new Promise(resolve => smtpServer.close(resolve));
    }
    if (testServer) {
      await new Promise(resolve => {
        testServer.close(resolve);
        testServer.closeAllConnections();
      });
    }
    await pool.end().catch(() => {});
    fs.rmSync(testDatabasePath, { force: true });
  }

  const passedCount = results.filter(r => r.status === 'PASS').length;
  const failedCount = results.filter(r => r.status === 'FAIL').length;
  console.log('\n=============================================================');
  console.log('  FINAL SECURITY & PASSWORD RECOVERY SUITE SUMMARY');
  console.log('=============================================================');
  console.log(`TOTAL:  ${results.length}`);
  console.log(`PASSED: \x1b[32m${passedCount}\x1b[0m`);
  console.log(`FAILED: \x1b[${failedCount > 0 ? '31' : '32'}m${failedCount}\x1b[0m\n`);

  if (failedCount > 0) {
    throw new Error(`${failedCount} security/reset test(s) failed.`);
  }
}
