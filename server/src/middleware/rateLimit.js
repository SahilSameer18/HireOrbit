import { rateLimit } from 'express-rate-limit';

export function createApiLimiter() {
  return rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // Forwarded headers are deliberately ignored unless the peer is trusted.
    validate: { xForwardedForHeader: false },
    skip: (req) => req.path === '/health' || req.path === '/ready',
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests; please retry shortly.',
          requestId: req.requestId,
        },
      });
    },
  });
}

export function createAuthLimiter(limit = 20) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: 'AUTH_RATE_LIMITED',
          message: 'Too many authentication attempts; please try again later.',
          requestId: req.requestId,
        },
      });
    },
  });
}
