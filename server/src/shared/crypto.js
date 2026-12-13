import crypto from 'node:crypto';

/**
 * Generate a URL-safe opaque random token (32 bytes = 256 bits by default).
 */
export function generateOpaqueToken(byteLength = 32) {
  return crypto.randomBytes(byteLength).toString('base64url');
}

/**
 * Hash an opaque session/invite/extension token with SHA-256 hex digest.
 */
export function hashToken(token) {
  if (!token || typeof token !== 'string') {
    throw new Error('hashToken requires a non-empty string');
  }
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Constant-time comparison of two hex digests or fixed-format strings.
 */
export function timingSafeEqualText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
