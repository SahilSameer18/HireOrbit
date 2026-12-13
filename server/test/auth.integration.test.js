import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { assertOwned, NotFoundError } from '../src/utils/errors.js';
import { generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped');
}

function extractCookies(setCookieHeaders = []) {
  const map = new Map();
  for (const raw of setCookieHeaders) {
    const [pair] = raw.split(';');
    const eqIdx = pair.indexOf('=');
    if (eqIdx > 0) {
      map.set(pair.slice(0, eqIdx), pair.slice(eqIdx + 1));
    }
  }
  return map;
}

test('invite-only auth, CSRF/Origin guards, session revocation, and two-user isolation against Neon', { skip: !hasDb && 'DATABASE_URL not set' }, async (t) => {
  const db = createDb({ connectionString: process.env.DATABASE_URL });
  const env = loadEnv({ ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  const app = createApp({ env, db });

  const suffix = crypto.randomUUID().slice(0, 8);
  const emailA = `test-1.2-a-${suffix}@example.test`;
  const emailB = `test-1.2-b-${suffix}@example.test`;
  const password = 'StrongTestPassword!123';

  const inviteTokenA = generateOpaqueToken(24);
  const inviteTokenB = generateOpaqueToken(24);

  t.after(async () => {
    await db.prisma.application.deleteMany({
      where: { user: { email: { in: [emailA, emailB] } } },
    });
    await db.prisma.contact.deleteMany({
      where: { user: { email: { in: [emailA, emailB] } } },
    });
    await db.prisma.user.deleteMany({
      where: { email: { in: [emailA, emailB] } },
    });
    await db.prisma.invite.deleteMany({
      where: { allowedEmail: { in: [emailA, emailB] } },
    });
    await db.close();
  });

  await db.prisma.invite.createMany({
    data: [
      {
        tokenHash: hashToken(inviteTokenA),
        allowedEmail: emailA,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
      {
        tokenHash: hashToken(inviteTokenB),
        allowedEmail: emailB,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    ],
  });

  // 1. Mismatched invite email fails cleanly without consuming invite.
  const wrongEmailRes = await request(app)
    .post('/api/v1/auth/invite/accept')
    .send({ token: inviteTokenA, email: `wrong-${emailA}`, password });
  assert.equal(wrongEmailRes.status, 422);
  assert.equal(wrongEmailRes.body.error.code, 'INVALID_INVITE');

  // 2. Accept invite for User A creates user + session + CSRF cookies.
  const acceptA = await request(app)
    .post('/api/v1/auth/invite/accept')
    .send({ token: inviteTokenA, email: `  ${emailA.toUpperCase()}  `, password });
  assert.equal(acceptA.status, 201);
  assert.equal(acceptA.body.user.email, emailA);
  assert.equal(acceptA.body.user.passwordHash, undefined);
  assert.ok(acceptA.body.csrfToken);

  const cookiesA = extractCookies(acceptA.headers['set-cookie']);
  assert.ok(cookiesA.get('hireorbit_session'));
  assert.equal(cookiesA.get('hireorbit_csrf'), acceptA.body.csrfToken);

  // 3. Reusing the same invite fails.
  const replayInvite = await request(app)
    .post('/api/v1/auth/invite/accept')
    .send({ token: inviteTokenA, email: emailA, password });
  assert.equal(replayInvite.status, 422);

  // 4. Authenticated /me works; /me without cookie fails 401.
  const unauthMe = await request(app).get('/api/v1/me');
  assert.equal(unauthMe.status, 401);

  const cookieHeaderA = `hireorbit_session=${cookiesA.get('hireorbit_session')}; hireorbit_csrf=${cookiesA.get('hireorbit_csrf')}`;
  const meA = await request(app).get('/api/v1/me').set('Cookie', cookieHeaderA);
  assert.equal(meA.status, 200);
  assert.equal(meA.body.user.email, emailA);

  // 5. State change without CSRF header or with bad Origin fails 403.
  const noCsrfPatch = await request(app)
    .patch('/api/v1/me/preferences')
    .set('Cookie', cookieHeaderA)
    .send({ timezone: 'Asia/Kolkata' });
  assert.equal(noCsrfPatch.status, 403);
  assert.equal(noCsrfPatch.body.error.code, 'CSRF_TOKEN_INVALID');

  const badOriginPatch = await request(app)
    .patch('/api/v1/me/preferences')
    .set('Cookie', cookieHeaderA)
    .set('Origin', 'https://evil.example')
    .set('X-CSRF-Token', acceptA.body.csrfToken)
    .send({ timezone: 'Asia/Kolkata' });
  assert.equal(badOriginPatch.status, 403);
  assert.equal(badOriginPatch.body.error.code, 'CSRF_ORIGIN_MISMATCH');

  // 6. Valid CSRF + valid IANA timezone succeeds; invalid timezone returns 400.
  const okPatch = await request(app)
    .patch('/api/v1/me/preferences')
    .set('Cookie', cookieHeaderA)
    .set('X-CSRF-Token', acceptA.body.csrfToken)
    .send({ timezone: 'UTC', settings: { dailyBriefingEnabled: true } });
  assert.equal(okPatch.status, 200);
  assert.equal(okPatch.body.user.timezone, 'UTC');
  assert.equal(okPatch.body.user.settings.dailyBriefingEnabled, true);

  // Independent simultaneous edits must preserve both settings.
  const preferenceUpdates = await Promise.all([
    request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookieHeaderA)
      .set('X-CSRF-Token', acceptA.body.csrfToken)
      .send({ settings: { quietHoursStart: '21:00' } }),
    request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookieHeaderA)
      .set('X-CSRF-Token', acceptA.body.csrfToken)
      .send({ settings: { quietHoursEnd: '07:00' } }),
  ]);

  for (const response of preferenceUpdates) {
    assert.equal(response.status, 200);
  }

  const preferences = await db.prisma.user.findUnique({
    where: { id: acceptA.body.user.id },
  });

  assert.equal(preferences.settings.quietHoursStart, '21:00');
  assert.equal(preferences.settings.quietHoursEnd, '07:00');
  assert.equal(preferences.settings.dailyBriefingEnabled, true);

  const badTzPatch = await request(app)
    .patch('/api/v1/me/preferences')
    .set('Cookie', cookieHeaderA)
    .set('X-CSRF-Token', acceptA.body.csrfToken)
    .send({ timezone: 'Mars/Olympus' });
  assert.equal(badTzPatch.status, 400);

  // 7. Logout revokes session immediately.
  const logoutRes = await request(app)
    .post('/api/v1/auth/logout')
    .set('Cookie', cookieHeaderA)
    .set('X-CSRF-Token', acceptA.body.csrfToken);
  assert.equal(logoutRes.status, 200);

  const afterLogoutMe = await request(app).get('/api/v1/me').set('Cookie', cookieHeaderA);
  assert.equal(afterLogoutMe.status, 401);

  // 8. Re-login issues a fresh session; wrong password fails generically.
  const badLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: emailA, password: 'WrongPassword!123' });
  assert.equal(badLogin.status, 401);
  assert.equal(badLogin.body.error.code, 'INVALID_CREDENTIALS');

  const loginA = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: emailA, password });
  assert.equal(loginA.status, 200);
  const cookiesA2 = extractCookies(loginA.headers['set-cookie']);
  assert.notEqual(cookiesA2.get('hireorbit_session'), cookiesA.get('hireorbit_session'));

  // 9. Two-user isolation: User B cannot view User A's records and composite FK blocks cross-owner links.
  // An expired invite cannot be accepted or consumed.
  await db.prisma.invite.update({
    where: { tokenHash: hashToken(inviteTokenB) },
    data: { expiresAt: new Date(0) },
  });

  const expiredInvite = await request(app)
    .post('/api/v1/auth/invite/accept')
    .send({ token: inviteTokenB, email: emailB, password });
  assert.equal(expiredInvite.status, 422);

  await db.prisma.invite.update({
    where: { tokenHash: hashToken(inviteTokenB) },
    data: { expiresAt: new Date(Date.now() + 60_000) },
  });

  // Both requests race for one invite; exactly one may commit user creation.
  const simultaneousAccepts = await Promise.all(
    [0, 1].map(() => request(app)
      .post('/api/v1/auth/invite/accept')
      .send({ token: inviteTokenB, email: emailB, password })),
  );

  const acceptB = simultaneousAccepts.find((response) => response.status === 201);
  assert.ok(acceptB);
  assert.equal(simultaneousAccepts.filter((response) => response.status === 201).length, 1);
  const rejectedAccept = simultaneousAccepts.find((response) => response !== acceptB);

  assert.ok([409, 422].includes(rejectedAccept.status));
  assert.equal(acceptB.status, 201);

  const appA = await db.prisma.application.create({
    data: {
      userId: acceptA.body.user.id,
      company: 'Acme Corp',
      companyKey: 'acme',
      roleTitle: 'Backend Engineer',
      roleKey: 'backend engineer',
    },
  });

  const contactB = await db.prisma.contact.create({
    data: {
      userId: acceptB.body.user.id,
      name: 'Recruiter B',
    },
  });

  const userBFetchingAppA = await db.prisma.application.findFirst({
    where: { id: appA.id, userId: acceptB.body.user.id },
  });
  assert.equal(userBFetchingAppA, null);
  assert.throws(() => assertOwned(userBFetchingAppA), NotFoundError);

  // Postgres composite FK prevents linking User B's contact to User A's application.
  await assert.rejects(
    () =>
      db.prisma.applicationContact.create({
        data: {
          userId: acceptB.body.user.id,
          applicationId: appA.id,
          contactId: contactB.id,
        },
      }),
  );
});
