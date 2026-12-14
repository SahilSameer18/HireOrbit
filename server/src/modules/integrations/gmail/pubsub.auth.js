import crypto from 'node:crypto';

import { UnauthorizedError } from '../../../utils/errors.js';

const GOOGLE_JWKS_URI = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000;

/**
 * Decode a base64url JSON JWT segment safely without throwing raw parse internals.
 */
function decodeJwtJson(segment) {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Verify a Google-signed Cloud Pub/Sub OIDC bearer JWT using cached Google JWKS keys.
 */
export function createPubsubTokenVerifier({ fetchImpl = fetch, nowFn = () => new Date() } = {}) {
  let cachedKeys = new Map();
  let cacheExpiresAt = 0;

  /** Refresh Google's RSA public keys by key ID with bounded cache TTL. */
  async function getKeyById(kid, forceRefresh = false) {
    const nowMs = nowFn().getTime();

    if (!forceRefresh && cachedKeys.has(kid) && nowMs < cacheExpiresAt) {
      return cachedKeys.get(kid);
    }

    const response = await fetchImpl(GOOGLE_JWKS_URI, {
      method: 'GET',
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new UnauthorizedError('Unable to verify Pub/Sub signing keys', 'PUBSUB_KEYS_UNAVAILABLE');
    }

    const payload = await response.json().catch(() => ({}));
    const nextKeys = new Map();

    for (const jwk of payload.keys || []) {
      if (jwk?.kid && jwk.kty === 'RSA') {
        nextKeys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
      }
    }

    cachedKeys = nextKeys;
    cacheExpiresAt = nowMs + JWKS_CACHE_TTL_MS;

    return cachedKeys.get(kid) || null;
  }

  /** Verify RS256 signature, issuer, audience, service account identity, and token window. */
  return async function verifyPubsubBearer({ token, expectedAudience, expectedServiceAccount }) {
    const parts = typeof token === 'string' ? token.split('.') : [];

    if (parts.length !== 3) {
      throw new UnauthorizedError('Malformed Pub/Sub bearer token', 'PUBSUB_TOKEN_INVALID');
    }

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const header = decodeJwtJson(encodedHeader);
    const claims = decodeJwtJson(encodedPayload);

    if (!header || !claims || header.alg !== 'RS256' || !header.kid) {
      throw new UnauthorizedError('Unsupported Pub/Sub token format', 'PUBSUB_TOKEN_INVALID');
    }

    let publicKey = await getKeyById(header.kid, false);

    if (!publicKey) {
      publicKey = await getKeyById(header.kid, true);
    }

    if (!publicKey) {
      throw new UnauthorizedError('Unknown Pub/Sub signing key', 'PUBSUB_KEY_UNKNOWN');
    }

    const verified = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${encodedHeader}.${encodedPayload}`, 'utf8'),
      publicKey,
      Buffer.from(encodedSignature, 'base64url'),
    );

    if (!verified) {
      throw new UnauthorizedError('Invalid Pub/Sub JWT signature', 'PUBSUB_SIGNATURE_INVALID');
    }

    const nowSec = Math.floor(nowFn().getTime() / 1000);

    if (!GOOGLE_ISSUERS.has(claims.iss)) {
      throw new UnauthorizedError('Invalid Pub/Sub token issuer', 'PUBSUB_ISSUER_INVALID');
    }

    if (!expectedAudience || claims.aud !== expectedAudience) {
      throw new UnauthorizedError('Invalid Pub/Sub token audience', 'PUBSUB_AUDIENCE_INVALID');
    }

    if (
      !expectedServiceAccount ||
      claims.email !== expectedServiceAccount ||
      claims.email_verified !== true
    ) {
      throw new UnauthorizedError('Unauthorized Pub/Sub service account', 'PUBSUB_SERVICE_ACCOUNT_INVALID');
    }

    if (!Number.isFinite(claims.exp) || claims.exp <= nowSec - 60) {
      throw new UnauthorizedError('Expired Pub/Sub token', 'PUBSUB_TOKEN_EXPIRED');
    }

    if (claims.nbf !== undefined && claims.nbf > nowSec + 60) {
      throw new UnauthorizedError('Pub/Sub token not yet active', 'PUBSUB_TOKEN_NOT_YET_VALID');
    }

    return claims;
  };
}

/**
 * Express middleware enforcing authenticated Google OIDC bearer verification for Pub/Sub pushes only.
 */
export function requirePubsubAuth({ env, verifyPubsubToken }) {
  return async (req, res, next) => {
    try {
      const authHeader = req.get('authorization') || '';
      const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader);

      if (!match) {
        throw new UnauthorizedError('Missing Pub/Sub bearer token', 'PUBSUB_AUTH_REQUIRED');
      }

      req.pubsubClaims = await verifyPubsubToken({
        token: match[1],
        expectedAudience: env.PUBSUB_EXPECTED_AUDIENCE,
        expectedServiceAccount: env.PUBSUB_EXPECTED_SERVICE_ACCOUNT,
      });

      res.set('Cache-Control', 'no-store');
      next();
    } catch (err) {
      next(err);
    }
  };
}
