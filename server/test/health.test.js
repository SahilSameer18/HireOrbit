import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/shared/db.js';

async function startApp(t, { db = null } = {}) {
  const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  const app = createApp({ env, db });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('createDb rejects missing connectionString and instantiates Prisma client with adapter', async () => {
  assert.throws(() => createDb({}), /connectionString/);
  const db = createDb({ connectionString: 'postgresql://user:pass@localhost:5432/hireorbit' });
  assert.equal(typeof db.prisma.$queryRaw, 'function');
  assert.equal(typeof db.checkHealth, 'function');
  assert.equal(typeof db.close, 'function');
  await db.close();
});

test('GET /api/v1/ready reports not_configured when db is absent', async (t) => {
  const base = await startApp(t);
  const res = await fetch(`${base}/api/v1/ready`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.status, 'ready');
  assert.equal(body.database, 'not_configured');
});

test('GET /api/v1/ready reports connected or 503 degraded based on db health', async (t) => {
  const healthyBase = await startApp(t, {
    db: { checkHealth: async () => ({ ok: true }) },
  });
  const okRes = await fetch(`${healthyBase}/api/v1/ready`);
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
  assert.equal(okBody.database, 'connected');

  const degradedBase = await startApp(t, {
    db: { checkHealth: async () => ({ ok: false }) },
  });
  const errRes = await fetch(`${degradedBase}/api/v1/ready`);
  assert.equal(errRes.status, 503);
  const errBody = await errRes.json();
  assert.equal(errBody.ok, false);
  assert.equal(errBody.status, 'degraded');
  assert.equal(errBody.database, 'unavailable');
});
