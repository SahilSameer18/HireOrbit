import assert from 'node:assert/strict';
import test from 'node:test';
import { requestApi } from '../background/transport.js';

test('transport classifies safe retry boundaries and honors bounded Retry-After', async () => {
  const original = globalThis.fetch;
  try {
    for (const [status, code, retryable] of [
      [401, 'RECONNECT', false],
      [403, 'RECONNECT', false],
      [400, 'INVALID_INPUT', false],
      [409, 'CONFLICT', false],
      [429, 'RATE_LIMITED', true],
      [503, 'SERVER', true],
    ]) {
      globalThis.fetch = async () =>
        Response.json(
          { secret: 'never surface this body' },
          { status, headers: { 'Retry-After': '300' } },
        );
      await assert.rejects(requestApi('/extension/capture', {}, 'token'), (error) => {
        assert.equal(error.code, code);
        assert.equal(error.retryable, retryable);
        assert.equal(error.message.includes('secret'), false);
        if (status === 429) {
          assert.equal(error.retryAfterMs, 300000);
        }
        return true;
      });
    }
    globalThis.fetch = async () => {
      throw new TypeError('a secret provider failure');
    };
    await assert.rejects(
      requestApi('/extension/capture', {}),
      (error) => error.code === 'NETWORK' && error.retryable,
    );
    globalThis.fetch = async () => new Response('not JSON');
    await assert.rejects(
      requestApi('/extension/capture', {}),
      (error) => error.code === 'RECEIPT_UNKNOWN' && error.retryable,
    );
  } finally {
    globalThis.fetch = original;
  }
});
