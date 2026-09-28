/**
 * asyncHandler — wraps an async Express route so that any thrown error
 * is forwarded to next() → the global error handler in server.js,
 * which returns a clean JSON 500 instead of crashing/hanging the request.
 *
 * Usage:
 *   router.get('/', asyncHandler(async (req, res) => { ... }));
 */
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

module.exports = { asyncHandler };
