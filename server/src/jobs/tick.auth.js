import crypto from 'node:crypto';

import { timingSafeEqualText } from '../shared/crypto.js';
import { UnauthorizedError } from '../utils/errors.js';

export const SCHEDULER_MAX_SKEW_SECONDS = 300;
export const SCHEDULER_NONCE_TTL_MS = 10 * 60 * 1000;

const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * Compute HMAC-SHA256 signature for internal scheduler tick requests.
 */
export function signSchedulerTick({ secret, timestamp, nonce, method = 'POST', path = '/api/v1/internal/jobs/tick' }) {
  const payload = `${timestamp}.${nonce}.${method.toUpperCase()}.${path}`;

  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

/**
 * Authenticate dedicated scheduler tick callers using signed timestamp/nonce and DB-backed replay rejection.
 */
export function requireSchedulerSignature({ db, env, nowFn = () => new Date() }) {
  return async (req, res, next) => {
    try {
      const timestampRaw = req.get('x-scheduler-timestamp');
      const nonce = req.get('x-scheduler-nonce');
      const signature = req.get('x-scheduler-signature');

      if (!timestampRaw || !nonce || !signature || !/^\d+$/.test(timestampRaw) || !NONCE_PATTERN.test(nonce)) {
        throw new UnauthorizedError('Missing or malformed scheduler authentication headers', 'SCHEDULER_AUTH_INVALID');
      }

      const now = nowFn();
      const timestampSec = Number(timestampRaw);
      const nowSec = Math.floor(now.getTime() / 1000);

      if (Math.abs(nowSec - timestampSec) > SCHEDULER_MAX_SKEW_SECONDS) {
        throw new UnauthorizedError('Scheduler timestamp outside allowed window', 'SCHEDULER_TIMESTAMP_EXPIRED');
      }

      const expected = signSchedulerTick({
        secret: env.SCHEDULER_SECRET,
        timestamp: timestampRaw,
        nonce,
        method: req.method,
        path: req.originalUrl.split('?')[0],
      });

      if (!timingSafeEqualText(signature, expected)) {
        throw new UnauthorizedError('Invalid scheduler signature', 'SCHEDULER_SIGNATURE_INVALID');
      }

      // Persist unique nonce atomically so replayed signed requests fail even across restarts.
      await db.prisma.schedulerNonce.deleteMany({
        where: { expiresAt: { lte: now } },
      });

      try {
        await db.prisma.schedulerNonce.create({
          data: {
            nonce,
            expiresAt: new Date(now.getTime() + SCHEDULER_NONCE_TTL_MS),
          },
        });
      } catch (err) {
        if (err?.code === 'P2002') {
          throw new UnauthorizedError('Scheduler request nonce already used', 'SCHEDULER_NONCE_REPLAYED');
        }

        throw err;
      }

      res.set('Cache-Control', 'no-store');
      next();
    } catch (err) {
      next(err);
    }
  };
}
