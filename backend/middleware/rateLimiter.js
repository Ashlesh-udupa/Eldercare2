const Redis = require('ioredis');

/**
 * Distributed (Redis) + local in-memory rate limiter middleware.
 * Uses Redis atomic Lua script when REDIS_URL is configured so limits are
 * shared across multiple backend instances; falls back to isolated in-memory
 * tracking in local development or if Redis is temporarily unavailable.
 */

const REDIS_LUA_FIXED_WINDOW = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

const redisClients = new Map();

function isRedisConfigured() {
  const url = (process.env.REDIS_URL || '').trim();
  return Boolean(url && /^rediss?:\/\//i.test(url));
}

function getRedisClient() {
  const url = (process.env.REDIS_URL || '').trim();
  if (!url || !/^rediss?:\/\//i.test(url)) return null;

  if (redisClients.has(url)) {
    return redisClients.get(url);
  }

  const client = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 3000,
    lazyConnect: true
  });

  client.on('error', (err) => {
    const code = (err && err.code) ? String(err.code) : 'REDIS_ERROR';
    console.error('[RateLimiter] Redis connection error:', code);
  });

  redisClients.set(url, client);
  return client;
}

async function shutdownRateLimiters() {
  for (const [url, client] of redisClients.entries()) {
    redisClients.delete(url);
    try {
      await client.quit();
    } catch (_) {
      try { client.disconnect(); } catch (__) {}
    }
  }
}

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 5,
  message = 'Too many requests. Please try again later.',
  keyPrefix = 'rl'
} = {}) {
  const memoryHits = new Map();

  const cleanup = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of memoryHits.entries()) {
      const recent = timestamps.filter(ts => ts > cutoff);
      if (recent.length === 0) {
        memoryHits.delete(key);
      } else {
        memoryHits.set(key, recent);
      }
    }
  }, Math.min(windowMs, 5 * 60 * 1000));
  if (cleanup.unref) cleanup.unref();

  function checkInMemory(key) {
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (memoryHits.get(key) || []).filter(ts => ts > cutoff);
    if (recent.length >= max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    recent.push(now);
    memoryHits.set(key, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  async function checkRedis(redis, key) {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const redisKey = `eldercare:${key}`;
    const res = await redis.eval(REDIS_LUA_FIXED_WINDOW, 1, redisKey, String(windowMs));
    const count = Number(Array.isArray(res) ? res[0] : res);
    const pttl = Number(Array.isArray(res) && res[1] > 0 ? res[1] : windowMs);
    if (count > max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(pttl / 1000))
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  return async function rateLimitMiddleware(req, res, next) {
    const key = `${keyPrefix}:${getClientIp(req)}`;
    const redis = getRedisClient();

    if (redis) {
      try {
        const result = await checkRedis(redis, key);
        if (!result.allowed) {
          res.set('Retry-After', String(result.retryAfterSeconds));
          return res.status(429).json({ error: message });
        }
        return next();
      } catch (err) {
        const code = (err && err.code) ? String(err.code) : 'REDIS_EVAL_ERROR';
        console.warn('[RateLimiter] Falling back to memory limiter:', code);
      }
    }

    const localResult = checkInMemory(key);
    if (!localResult.allowed) {
      res.set('Retry-After', String(localResult.retryAfterSeconds));
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

module.exports = {
  createRateLimiter,
  isRedisConfigured,
  shutdownRateLimiters
};
