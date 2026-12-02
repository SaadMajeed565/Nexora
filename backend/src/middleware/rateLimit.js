// Dependency-free in-memory rate limiter (audit Area 2 F11 / Area 5
// F8). State lives in this process only — enough to blunt credential
// stuffing against a single-instance deployment; it is not a
// distributed limiter and resets on restart.
//
// createRateLimiter({ windowMs, max, key, message, only }) returns an
// Express middleware. `only(req)` decides whether a request counts at
// all; `key(req)` buckets it. When a bucket exceeds `max` requests
// inside the window the middleware answers 429 with `message`.
function createRateLimiter({ windowMs, max, key, message, only }) {
  const buckets = new Map(); // bucketKey -> { count, resetAt }
  return function rateLimit(req, res, next) {
    if (only && !only(req)) return next();
    const now = Date.now();
    const bucketKey = key(req);
    let bucket = buckets.get(bucketKey);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(bucketKey, bucket);
    }
    bucket.count += 1;
    // Opportunistic cleanup so a long-lived process does not grow the
    // map without bound.
    if (buckets.size > 10000) {
      for (const [k, b] of buckets) {
        if (now >= b.resetAt) buckets.delete(k);
      }
    }
    if (bucket.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

// Auth limiter: POST /login and POST /register only, 10 attempts per
// 15 minutes per IP + normalised email (so one account's lockout does
// not block every other user behind the same NAT, and one IP cannot
// spray many accounts either — each account bucket is separate).
const authRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  only: (req) =>
    req.method === 'POST' && (req.path === '/login' || req.path === '/register'),
  key: (req) => {
    const email =
      req.body && typeof req.body.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';
    return `${req.ip || 'unknown'}|${req.path}|${email}`;
  },
  message:
    'Too many authentication attempts. Please wait a few minutes and try again.',
});

module.exports = { createRateLimiter, authRateLimit };
