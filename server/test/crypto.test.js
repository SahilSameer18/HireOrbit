import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { loadEnv } from '../src/config/env.js';
import {
  createSecretBox,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  hashToken,
  parseEncryptionKey,
  timingSafeEqualText,
} from '../src/shared/crypto.js';

test('generateOpaqueToken returns high-entropy URL-safe unique tokens', () => {
  const a = generateOpaqueToken();
  const b = generateOpaqueToken();
  assert.notEqual(a, b);
  assert.ok(a.length >= 40);
  assert.match(a, /^[A-Za-z0-9_-]+$/);
});

test('hashToken produces deterministic SHA-256 hex digest and rejects empty input', () => {
  assert.throws(() => hashToken(''), /non-empty string/);
  const h1 = hashToken('sample-token');
  const h2 = hashToken('sample-token');
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
  assert.notEqual(h1, hashToken('other-token'));
});

test('timingSafeEqualText compares strings securely', () => {
  assert.equal(timingSafeEqualText('abc123', 'abc123'), true);
  assert.equal(timingSafeEqualText('abc123', 'abc124'), false);
  assert.equal(timingSafeEqualText('abc', 'abcd'), false);
});

test('parseEncryptionKey accepts 32-byte hex or base64url keys and rejects malformed keys', () => {
  const hexKey = crypto.randomBytes(32).toString('hex');
  const b64Key = crypto.randomBytes(32).toString('base64url');

  assert.equal(parseEncryptionKey(hexKey).length, 32);
  assert.equal(parseEncryptionKey(b64Key).length, 32);
  assert.throws(() => parseEncryptionKey('too-short'), /32 bytes/);
  assert.throws(() => parseEncryptionKey('0'.repeat(62)), /32 bytes/);
});

test('encryptSecret and decryptSecret enforce random nonces, key versions, and contextual AAD', () => {
  const keyV1 = crypto.randomBytes(32).toString('hex');
  const keyV2 = crypto.randomBytes(32).toString('base64url');
  const refreshCtx = { userId: 'user-1', connectionId: 'conn-1' };
  const pkceCtx = { userId: 'user-1', attemptId: 'att-1' };

  const c1 = encryptSecret({
    plaintext: '1//0g-refresh-token-value',
    purpose: 'gmail_refresh_token',
    context: refreshCtx,
    key: keyV1,
    keyVersion: 1,
  });
  const c2 = encryptSecret({
    plaintext: '1//0g-refresh-token-value',
    purpose: 'gmail_refresh_token',
    context: refreshCtx,
    key: keyV1,
    keyVersion: 1,
  });

  // Random 12-byte nonces ensure identical inputs produce distinct ciphertexts.
  assert.notEqual(c1, c2);
  assert.match(c1, /^v1:/);

  assert.equal(
    decryptSecret({
      ciphertext: c1,
      purpose: 'gmail_refresh_token',
      context: refreshCtx,
      key: keyV1,
      keyVersion: 1,
    }),
    '1//0g-refresh-token-value',
  );

  // Tampering fails without leaking secrets.
  const parts = c1.split(':');
  const tamperedTag = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3].slice(0, -2)}AA`;
  assert.throws(
    () => decryptSecret({ ciphertext: tamperedTag, purpose: 'gmail_refresh_token', context: refreshCtx, key: keyV1, keyVersion: 1 }),
    (err) => err.message === 'Secret decryption failed' && !err.message.includes('refresh-token'),
  );

  // Ciphertexts cannot be replayed across purpose, owner, connection, or key versions.
  assert.throws(() =>
    decryptSecret({
      ciphertext: c1,
      purpose: 'oauth_pkce_verifier',
      context: pkceCtx,
      key: keyV1,
      keyVersion: 1,
    }),
  );
  assert.throws(() =>
    decryptSecret({
      ciphertext: c1,
      purpose: 'gmail_refresh_token',
      context: { userId: 'user-2', connectionId: 'conn-1' },
      key: keyV1,
      keyVersion: 1,
    }),
  );
  assert.throws(() =>
    decryptSecret({
      ciphertext: c1,
      purpose: 'gmail_refresh_token',
      context: { userId: 'user-1', connectionId: 'conn-2' },
      key: keyV1,
      keyVersion: 1,
    }),
  );
  assert.throws(
    () =>
      decryptSecret({
        ciphertext: c1,
        purpose: 'gmail_refresh_token',
        context: refreshCtx,
        key: keyV2,
        keyVersion: 2,
      }),
    /Unsupported encryption key version v1/,
  );

  const box = createSecretBox({ key: keyV2, keyVersion: 2, keysByVersion: { 1: keyV1 } });
  assert.equal(
    box.decrypt({ ciphertext: c1, purpose: 'gmail_refresh_token', context: refreshCtx }),
    '1//0g-refresh-token-value',
  );
  const pkceCipher = box.encrypt({
    plaintext: 'pkce-verifier-secret',
    purpose: 'oauth_pkce_verifier',
    context: pkceCtx,
  });
  assert.equal(
    box.decrypt({ ciphertext: pkceCipher, purpose: 'oauth_pkce_verifier', context: pkceCtx }),
    'pkce-verifier-secret',
  );
});

test('loadEnv validates TOKEN_ENCRYPTION_KEY length and GOOGLE_REDIRECT_URI format', () => {
  assert.throws(
    () => loadEnv({ NODE_ENV: 'test', TOKEN_ENCRYPTION_KEY: 'not-32-bytes' }),
    /TOKEN_ENCRYPTION_KEY/,
  );
  assert.throws(
    () => loadEnv({ NODE_ENV: 'test', GOOGLE_REDIRECT_URI: 'ftp://bad.example/cb#frag' }),
    /GOOGLE_REDIRECT_URI/,
  );

  const valid = loadEnv({
    NODE_ENV: 'test',
    GMAIL_ENABLED: 'true',
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
    GOOGLE_REDIRECT_URI: 'http://localhost:3000/api/v1/integrations/gmail/callback',
    TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
  });
  assert.equal(valid.GMAIL_ENABLED, true);
});
