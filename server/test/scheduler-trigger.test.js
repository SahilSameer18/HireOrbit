import assert from 'node:assert/strict';
import test from 'node:test';
import { triggerTick } from '../../scheduler/trigger.mjs';
import { signSchedulerTick } from '../src/jobs/tick.auth.js';

const secret = 'synthetic-scheduler-test-secret-32-characters';

test('remote trigger signs each retry with a fresh nonce and never follows redirects', async () => {
  const nonces = new Set();
  let calls = 0;
  const result = await triggerTick({
    apiOrigin: 'https://hireorbit.example',
    secret,
    sleep: async () => {},
    fetchImpl: async (url, options) => {
      calls += 1;
      assert.equal(url, 'https://hireorbit.example/api/v1/internal/jobs/tick');
      assert.equal(options.redirect, 'error');
      const headers = options.headers;
      const nonce = headers['x-scheduler-nonce'];
      assert.equal(nonces.has(nonce), false);
      nonces.add(nonce);
      assert.equal(
        headers['x-scheduler-signature'],
        signSchedulerTick({ secret, timestamp: headers['x-scheduler-timestamp'], nonce }),
      );
      assert.equal(JSON.stringify(options).includes(secret), false);
      return calls === 1
        ? { ok: false, status: 503 }
        : { ok: true, json: async () => ({ claimed: 1, succeeded: 1, failed: 0 }) };
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(result, { claimed: 1, succeeded: 1, failed: 0 });
});

test('trigger rejects unsafe origins, missing secrets, authentication failures and failed jobs', async () => {
  for (const apiOrigin of [
    'http://hireorbit.example',
    'https://hireorbit.example/other',
    'https://user:pass@hireorbit.example',
  ]) {
    await assert.rejects(triggerTick({ apiOrigin, secret }));
  }
  await assert.rejects(triggerTick({ apiOrigin: 'https://hireorbit.example', secret: '' }));
  await assert.rejects(
    triggerTick({
      apiOrigin: 'https://hireorbit.example',
      secret,
      fetchImpl: async () => ({ ok: false, status: 401 }),
    }),
    /HTTP 401/,
  );
  await assert.rejects(
    triggerTick({
      apiOrigin: 'https://hireorbit.example',
      secret,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ claimed: 1, succeeded: 0, failed: 1 }),
      }),
    }),
    /failed jobs/,
  );
});
