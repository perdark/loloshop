const crypto = require('crypto');
const { rateLimit } = require('express-rate-limit');

// Complement the IP limiter with an account-identifier limiter so rotating proxies cannot
// brute-force one password. Successful logins are removed from this counter, avoiding a
// lockout during normal use. Keys are hashed so phone/user identifiers are not retained in
// the in-process limiter store.
//
// ⚠️ `field` IS THE ONE BODY FIELD THE ROUTE'S HANDLER LOOKS THE ACCOUNT UP BY, and nothing
// else may reach the key. Until 2026-12-27 one shared limiter took the first of phone /
// staff_id / worker_id / user_id it found, so a portal attacker who added a random `phone` to
// each request got a fresh counter every time while the handler kept checking the same
// staff_id. The URL is out of the key for the same reason: Express matches `/Login` and
// `/login/` to the same route, and each spelling used to be its own counter.
function accountLoginLimit(field) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => {
      const identifier = (req.body || {})[field] || 'missing';
      return crypto
        .createHash('sha256')
        .update(`${field}:${String(identifier).trim().toLowerCase()}`)
        .digest('hex');
    },
  });
}

module.exports = { accountLoginLimit };
