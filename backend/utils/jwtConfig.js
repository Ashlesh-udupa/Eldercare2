/**
 * Central JWT secret loader.
 * Never falls back to a hardcoded default secret.
 */
function getJwtSecret() {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is required and must not be empty.');
  }
  return secret;
}

module.exports = { getJwtSecret };

