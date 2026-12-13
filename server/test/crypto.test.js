import assert from 'node:assert/strict';
import test from 'node:test';
import { generateOpaqueToken, hashToken, timingSafeEqualText } from '../src/shared/crypto.js';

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
