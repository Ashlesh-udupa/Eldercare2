// Central database connection manager.
// ONLY this module (and things it exports to) ever sees DB credentials.
// Nothing here is ever sent to the frontend.
//
// Dual-mode database support:
// 1. Production Mode (NODE_ENV=production):
//    - STRICTLY requires Cloud MySQL via DATABASE_URL or DB_URL (or DB_HOST/USER/NAME).
//    - Fails fast and terminates startup if connection or migration fails.
//    - NEVER falls back to SQLite in production.
// 2. Development Mode:
//    - If DATABASE_URL / DB_URL is set, connects to MySQL and runs auto-migration.
//    - If unavailable or fails, falls back to embedded SQLite for local/offline work.

const mysql = require('mysql2/promise');
const sqliteDb = require('./sqliteDb');
const { migrateMysql } = require('./mysqlMigration');

const isProduction = process.env.NODE_ENV === 'production';
const isIsolatedTest = process.env.ELDERCARE_TEST_MODE === 'true';
const ssl = process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : undefined;

function getMysqlUrl() {
  return process.env.DATABASE_URL || process.env.DB_URL || null;
}

function hasValidMysqlConfig() {
  const url = getMysqlUrl();
  if (url && (url.startsWith('mysql://') || url.startsWith('mysql2://'))) {
    return true;
  }
  if (process.env.DB_HOST && process.env.DB_USER && process.env.DB_NAME) {
    return true;
  }
  return false;
}

function getMysqlConnectionOptions() {
  const urlStr = getMysqlUrl();
  if (urlStr) {
    const url = new URL(urlStr);
    return {
      host: url.hostname,
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
      ssl,
    };
  }

  return {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl,
  };
}

let activePool = null;
let initPromise = null;

async function initDb() {
  if (activePool) return activePool;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      if (hasValidMysqlConfig() && !isIsolatedTest) {
        try {
          const options = getMysqlConnectionOptions();
          const mysqlPool = mysql.createPool({
            ...options,
            dateStrings: ['DATE'],
            waitForConnections: true,
            connectionLimit: 10,
            queueLimit: 0,
            enableKeepAlive: true,
            keepAliveInitialDelay: 10000,
          });

          mysqlPool.on('error', (poolErr) => {
            console.error('[Database] MySQL pool error:', poolErr.code || poolErr.message);
            if (activePool === mysqlPool) {
              activePool = null;
              initPromise = null;
            }
          });

          // Test connection
          const conn = await mysqlPool.getConnection();
          await conn.ping();
          conn.release();

          console.log('[Database] Connected to MySQL database successfully.');

          // Run auto-migration (CREATE TABLE IF NOT EXISTS)
          await migrateMysql(mysqlPool);
          console.log('[Database] MySQL tables verified and migrated successfully.');

          activePool = mysqlPool;
          return activePool;
        } catch (err) {
          const errMsg = `MySQL connection or migration failed: ${err.message}`;
          if (isProduction) {
            console.error(`[FATAL] Production database failure: ${errMsg}`);
            throw new Error(errMsg);
          }
          console.warn(`[Database] ${errMsg}. Falling back to embedded SQLite database (development mode).`);
        }
      } else {
        if (isProduction && !isIsolatedTest) {
          const errMsg = 'NODE_ENV=production but no DATABASE_URL or DB_URL provided. Refusing to run on ephemeral SQLite.';
          console.error(`[FATAL] Production configuration error: ${errMsg}`);
          throw new Error(errMsg);
        }
        if (isIsolatedTest) {
          console.log('[Database] Using isolated SQLite database for test run.');
        } else {
          console.log('[Database] No remote DATABASE_URL / DB_URL configured. Using embedded SQLite database (persisted to backend/database/eldercare.sqlite).');
        }
      }

      // SQLite fallback is strictly restricted to development mode
      await sqliteDb.testConnection();
      activePool = sqliteDb.pool;
      return activePool;
    } catch (initErr) {
      initPromise = null;
      throw initErr;
    }
  })();

  return initPromise;
}

const pool = {
  async query(sql, params) {
    if (!activePool) await initDb();
    return activePool.query(sql, params);
  },
  async getConnection() {
    if (!activePool) await initDb();
    return activePool.getConnection();
  },
  async end() {
    if (activePool) return activePool.end();
  },
};

async function testConnection() {
  const p = await initDb();
  const conn = await p.getConnection();
  if (conn.ping) await conn.ping();
  if (conn.release) conn.release();
}

/**
 * Executes an async callback inside a database transaction (MySQL or SQLite).
 * Rolls back automatically if the callback throws.
 */
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    if (typeof conn.beginTransaction === 'function') {
      await conn.beginTransaction();
    }
    const result = await fn(conn);
    if (typeof conn.commit === 'function') {
      await conn.commit();
    }
    return result;
  } catch (err) {
    if (typeof conn.rollback === 'function') {
      try { await conn.rollback(); } catch (_) {}
    }
    throw err;
  } finally {
    if (typeof conn.release === 'function') {
      conn.release();
    }
  }
}

module.exports = { pool, testConnection, hasValidMysqlConfig, withTransaction };
