import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/shared/logger.js';

async function startApp(t, config = {}) {
  const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent', ...config });
  const app = createApp({ env });
  app.get('/test-client-ip', (req, res) => res.json({ ip: req.ip }));
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  });
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('logger redacts sensitive root fields, nested fields and request headers', () => {
  let output = '';
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      output += chunk.toString();
      callback();
    },
  });
  const sensitive = Object.fromEntries([
    'password', 'passwordHash', 'token', 'refreshToken', 'accessToken',
    'encryptedRefreshToken', 'emailBody', 'rawBody', 'snippet', 'subject',
  ].map((field) => [field, `private-${field}`]));
  const headers = Object.fromEntries([
    'authorization', 'cookie', 'x-scheduler-secret',
    'x-telegram-bot-api-secret-token', 'x-watchdog-secret',
  ].map((field) => [field, `private-${field}`]));

  createLogger('info', destination).info({
    ...sensitive, nested: { ...sensitive }, req: { headers }, requestId: 'safe-id',
  }, 'Safe message');

  const entry = JSON.parse(output);
  for (const field of Object.keys(sensitive)) {
    assert.equal(entry[field], '[REDACTED]');
    assert.equal(entry.nested[field], '[REDACTED]');
  }
  for (const field of Object.keys(headers)) {
    assert.equal(entry.req.headers[field], '[REDACTED]');
  }
  assert.equal(entry.requestId, 'safe-id');
  assert.equal(entry.msg, 'Safe message');
  assert.ok(!output.includes('private-'));
});

test('proxy configuration defaults to disabled and validates IP/CIDR lists', () => {
  assert.deepEqual(loadEnv({}).TRUST_PROXY, []);
  assert.deepEqual(loadEnv({ TRUST_PROXY: ' 127.0.0.1, ::1/128, 10.0.0.0/8 ' }).TRUST_PROXY,
    ['127.0.0.1', '::1/128', '10.0.0.0/8']);
  for (const value of ['true', '1', 'loopback', '127.0.0.1/33', '::1/129', '127.0.0.1/-1', '127.0.0.1/', '127.0.0.1,', '127.0.0.1/8/9']) {
    assert.throws(() => loadEnv({ TRUST_PROXY: value }), /TRUST_PROXY/);
  }
});

test('changing forwarded IP cannot bypass the default rate limit', async (t) => {
  const base = await startApp(t);
  for (let i = 0; i < 120; i++) {
    const res = await fetch(`${base}/api/v1/missing`, {
      headers: { 'x-forwarded-for': `198.51.100.${i + 1}` },
    });
    assert.equal(res.status, 404);
    await res.arrayBuffer();
  }
  const limited = await fetch(`${base}/api/v1/missing`, {
    headers: { 'x-forwarded-for': '203.0.113.1' },
  });
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error.code, 'RATE_LIMITED');

  const health = await fetch(`${base}/api/v1/health`);
  assert.equal(health.status, 200);
  await health.arrayBuffer();
});

test('configured proxy forwards client IP but stops at the first untrusted hop', async (t) => {
  const base = await startApp(t, { TRUST_PROXY: '127.0.0.1/32' });
  const forwarded = await fetch(`${base}/test-client-ip`, {
    headers: { 'x-forwarded-for': '198.51.100.1' },
  });
  assert.equal((await forwarded.json()).ip, '198.51.100.1');
  const chain = await fetch(`${base}/test-client-ip`, {
    headers: { 'x-forwarded-for': '203.0.113.99, 198.51.100.2' },
  });
  assert.equal((await chain.json()).ip, '198.51.100.2');
});

test('untrusted peer cannot supply client IP even when other proxies are configured', async (t) => {
  const base = await startApp(t, { TRUST_PROXY: '192.0.2.1/32' });
  const res = await fetch(`${base}/test-client-ip`, {
    headers: { 'x-forwarded-for': '198.51.100.1' },
  });
  assert.equal((await res.json()).ip, '127.0.0.1');
});
