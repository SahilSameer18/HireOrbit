import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';

import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { isAllowedOrigin } from '../src/middleware/csrf.js';
import { createAuthLimiter } from '../src/middleware/rateLimit.js';
import { createAuthService } from '../src/modules/auth/auth.service.js';
import { setSessionCookies } from '../src/modules/auth/auth.cookies.js';
import { preferencesSchema } from '../src/modules/auth/auth.validation.js';
import { hashToken } from '../src/shared/crypto.js';

test('malformed JSON never exposes submitted content in logs or responses', async () => {
  const logs = [];
  const app = createApp({
    env: loadEnv({ NODE_ENV: 'test' }),
    logger: { error: (fields) => logs.push(fields) },
  });

  // A parser error can include the rejected text, so check both output channels.
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('Content-Type', 'application/json')
    .send('{"password":SYNTHETIC_SECRET}');

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'INVALID_JSON');
  assert.equal(res.body.error.message, 'Invalid JSON payload');
  assert.ok(res.body.error.requestId);
  assert.ok(logs.length > 0);
  assert.ok(!JSON.stringify([logs, res.body]).includes('SYNTHETIC_SECRET'));
});

test('quiet hours accept clock boundaries and reject invalid hours/minutes', () => {
  for (const field of ['quietHoursStart', 'quietHoursEnd']) {
    for (const value of ['00:00', '23:59', '09:30']) {
      assert.equal(preferencesSchema.safeParse({ settings: { [field]: value } }).success, true);
    }

    for (const value of ['24:00', '99:99', '12:60', '9:00', '-1:00']) {
      assert.equal(preferencesSchema.safeParse({ settings: { [field]: value } }).success, false);
    }
  }
});

test('origin checks trust configuration, reject malformed/null origins and ignore Host', () => {
  const env = { APP_ORIGIN: 'https://hireorbit.example' };
  const allowed = (headers) => isAllowedOrigin(
    { get: (name) => headers[name], protocol: 'https' },
    env,
  );

  assert.equal(allowed({ origin: env.APP_ORIGIN }), true);
  assert.equal(allowed({ referer: `${env.APP_ORIGIN}/settings` }), true);
  assert.equal(allowed({}), true); // Non-browser clients still need CSRF tokens on protected mutations.
  assert.equal(allowed({ origin: 'https://evil.example', host: 'evil.example' }), false);
  assert.equal(allowed({ origin: 'null' }), false);
  assert.equal(allowed({ origin: 'invalid', referer: env.APP_ORIGIN }), false);
  assert.equal(allowed({ origin: `${env.APP_ORIGIN}/path` }), false);
  assert.equal(allowed({ referer: 'invalid' }), false);
});

for (const [name, session] of [
  ['missing', null],
  ['expired', { revokedAt: null, expiresAt: new Date(0) }],
  ['revoked', { revokedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) }],
]) {
  test(`session service rejects ${name} sessions`, async () => {
    const db = {
      prisma: {
        session: {
          findUnique: async () => session,
        },
      },
    };
    const authService = createAuthService({ db });

    await assert.rejects(() => authService.authenticateSession('test-token'), { code: 'UNAUTHORIZED' });
  });
}

test('protected routes resolve session ownership and reject incorrect CSRF tokens', async () => {
  const owner = {
    id: 'owner-a',
    email: 'owner@example.test',
    timezone: 'UTC',
    settings: {},
  };

  let queriedHash;

  // Keep the test offline while checking the owner/hash passed to persistence.
  const db = {
    prisma: {
      session: {
        findUnique: async ({ where }) => {
          queriedHash = where.tokenHash;

          return {
            id: 'session-a',
            user: owner,
            revokedAt: null,
            expiresAt: new Date(Date.now() + 60_000),
          };
        },
      },
      user: {
        findUnique: async ({ where }) => {
          assert.equal(where.id, owner.id);

          return owner;
        },
      },
    },
  };

  const app = createApp({
    env: loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }),
    db,
  });

  const me = await request(app)
    .get('/api/v1/me')
    .set('Cookie', 'hireorbit_session=test-token');

  assert.equal(me.status, 200);
  assert.equal(me.body.user.id, owner.id);
  assert.equal(queriedHash, hashToken('test-token'));

  const patch = await request(app)
    .patch('/api/v1/me/preferences')
    .set('Cookie', 'hireorbit_session=test-token; hireorbit_csrf=correct')
    .set('X-CSRF-Token', 'incorrect')
    .send({ timezone: 'UTC' });

  assert.equal(patch.status, 403);
  assert.equal(patch.body.error.code, 'CSRF_TOKEN_INVALID');
});

test('production cookies restrict session access and both cookies require HTTPS', () => {
  const cookies = [];
  const res = {
    cookie: (name, value, options) => cookies.push({ name, value, options }),
  };

  setSessionCookies(res, {
    rawSessionToken: 'test-token',
    expiresAt: new Date(Date.now() + 60_000),
    isProduction: true,
  });

  assert.equal(cookies.length, 2);

  for (const cookie of cookies) {
    assert.equal(cookie.options.secure, true);
    assert.equal(cookie.options.sameSite, 'lax');
    assert.equal(cookie.options.path, '/');
  }

  assert.equal(cookies[0].options.httpOnly, true);
  assert.equal(cookies[1].options.httpOnly, false);
});

test('authentication limiter blocks attempts above its configured limit', async () => {
  const app = createApp({
    env: loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }),
  });

  app.post('/test-auth-limit', createAuthLimiter(2), (_req, res) => {
    res.sendStatus(204);
  });

  assert.equal((await request(app).post('/test-auth-limit')).status, 204);
  assert.equal((await request(app).post('/test-auth-limit')).status, 204);

  const limited = await request(app).post('/test-auth-limit');

  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'AUTH_RATE_LIMITED');
});

test('createApp reports missing environment configuration clearly', () => {
  assert.throws(() => createApp(), /requires an env configuration object/);
});

test('unknown accounts perform verification and return generic invalid credentials', async () => {
  const authService = createAuthService({
    db: { prisma: { user: { findUnique: async () => null } } },
  });

  await assert.rejects(
    () => authService.login({ email: 'absent@example.test', password: 'synthetic-test-input' }),
    { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
  );
});
