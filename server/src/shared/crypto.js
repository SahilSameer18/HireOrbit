import crypto from 'node:crypto';

const AES_ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const ENCRYPTION_KEY_BYTES = 32;
const CIPHERTEXT_PATTERN = /^v([1-9]\d*):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/;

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

/**
 * Parse a 32-byte symmetric encryption key from Buffer, 64-char hex, or base64/base64url.
 */
export function parseEncryptionKey(rawKey) {
  if (Buffer.isBuffer(rawKey)) {
    if (rawKey.length !== ENCRYPTION_KEY_BYTES) {
      throw new Error('Encryption key must decode to 32 bytes');
    }

    return Buffer.from(rawKey);
  }

  if (typeof rawKey !== 'string' || rawKey.trim() === '') {
    throw new Error('Encryption key must be a non-empty 32-byte value');
  }

  const trimmed = rawKey.trim();

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  if (/^[A-Za-z0-9+/_-]+=*$/.test(trimmed)) {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(normalized, 'base64');

    if (decoded.length === ENCRYPTION_KEY_BYTES) {
      return decoded;
    }
  }

  throw new Error('Encryption key must be 32 bytes encoded as 64-char hex or base64/base64url');
}

/**
 * Require a non-empty string value when constructing authenticated associated data.
 */
function requireContextValue(value, fieldName) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Encryption context requires non-empty ${fieldName}`);
  }

  return value.trim();
}

/**
 * Serialize deterministic AAD binding purpose, owner, and target entity so ciphertexts cannot cross contexts.
 */
function buildSecretAad({ purpose, context }) {
  const normalizedPurpose = requireContextValue(purpose, 'purpose');

  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    throw new Error('Encryption context must be an object');
  }

  const userId = requireContextValue(context.userId, 'context.userId');
  const pairs = [['userId', userId]];

  if (normalizedPurpose === 'gmail_refresh_token') {
    pairs.push(['connectionId', requireContextValue(context.connectionId, 'context.connectionId')]);
  } else if (normalizedPurpose === 'oauth_pkce_verifier') {
    pairs.push(['attemptId', requireContextValue(context.attemptId, 'context.attemptId')]);
  } else {
    for (const key of Object.keys(context).sort()) {
      if (key === 'userId') {
        continue;
      }

      pairs.push([key, requireContextValue(context[key], `context.${key}`)]);
    }
  }

  return Buffer.from(JSON.stringify({ purpose: normalizedPurpose, pairs }), 'utf8');
}

/**
 * Encrypt a sensitive secret with AES-256-GCM, a unique random nonce, key version, and purpose/context AAD.
 */
export function encryptSecret({ plaintext, purpose, context, key, keyVersion = 1 }) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new Error('encryptSecret requires a non-empty string plaintext');
  }

  if (!Number.isInteger(keyVersion) || keyVersion < 1) {
    throw new Error('encryptSecret requires a positive integer keyVersion');
  }

  const keyBuf = parseEncryptionKey(key);
  const iv = crypto.randomBytes(NONCE_BYTES);
  const aad = buildSecretAad({ purpose, context });
  const cipher = crypto.createCipheriv(AES_ALGORITHM, keyBuf, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });

  cipher.setAAD(aad);

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    `v${keyVersion}`,
    iv.toString('base64url'),
    encrypted.toString('base64url'),
    authTag.toString('base64url'),
  ].join(':');
}

/**
 * Resolve the key matching the stored version from either a single active key/version pair or a keyring map.
 */
function resolveVersionedKey(version, { key, keyVersion, keysByVersion }) {
  if (keysByVersion && typeof keysByVersion === 'object') {
    const entry = keysByVersion instanceof Map ? keysByVersion.get(version) : keysByVersion[version];

    if (entry !== undefined) {
      return parseEncryptionKey(entry);
    }

    throw new Error(`Unsupported encryption key version v${version}`);
  }

  if (keyVersion !== undefined && version !== keyVersion) {
    throw new Error(`Unsupported encryption key version v${version}`);
  }

  return parseEncryptionKey(key);
}

/**
 * Decrypt and authenticate a versioned AES-256-GCM ciphertext; rejects tampering or mismatched AAD cleanly.
 */
export function decryptSecret({ ciphertext, purpose, context, key, keyVersion, keysByVersion }) {
  if (typeof ciphertext !== 'string') {
    throw new Error('Secret decryption failed');
  }

  const match = CIPHERTEXT_PATTERN.exec(ciphertext);

  if (!match) {
    throw new Error('Secret decryption failed');
  }

  const version = Number(match[1]);
  const iv = Buffer.from(match[2], 'base64url');
  const encrypted = Buffer.from(match[3], 'base64url');
  const authTag = Buffer.from(match[4], 'base64url');

  if (iv.length !== NONCE_BYTES || encrypted.length === 0 || authTag.length !== AUTH_TAG_BYTES) {
    throw new Error('Secret decryption failed');
  }

  const keyBuf = resolveVersionedKey(version, { key, keyVersion, keysByVersion });
  const aad = buildSecretAad({ purpose, context });

  try {
    const decipher = crypto.createDecipheriv(AES_ALGORITHM, keyBuf, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });

    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);

    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Secret decryption failed');
  }
}

/**
 * Build a pure secret-box wrapper bound to configured encryption key material and key version.
 */
export function createSecretBox({ key, keyVersion = 1, keysByVersion = null }) {
  const activeKey = parseEncryptionKey(key);
  const ring = keysByVersion ? { ...keysByVersion, [keyVersion]: activeKey } : { [keyVersion]: activeKey };

  return {
    keyVersion,
    /** Encrypt plaintext under the configured active key version with contextual AAD. */
    encrypt({ plaintext, purpose, context }) {
      return encryptSecret({
        plaintext,
        purpose,
        context,
        key: activeKey,
        keyVersion,
      });
    },
    /** Decrypt ciphertext using the configured keyring and required contextual AAD. */
    decrypt({ ciphertext, purpose, context }) {
      return decryptSecret({
        ciphertext,
        purpose,
        context,
        keysByVersion: ring,
      });
    },
  };
}
