import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { signSchedulerTick } from '../src/jobs/tick.auth.js';
import { createTelegramClient } from '../src/modules/integrations/telegram/telegram.client.js';
import { formatOutboxNotification } from '../src/modules/integrations/telegram/telegram.formatter.js';
import { generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped');
}

/** Generate signed HMAC scheduler headers matching the Cloudflare Cron worker. */
function signedTickHeaders(secret, nonce) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signSchedulerTick({
    secret,
    timestamp,
    nonce,
    method: 'POST',
    path: '/api/v1/internal/jobs/tick',
  });

  return {
    'x-scheduler-timestamp': timestamp,
    'x-scheduler-nonce': nonce,
    'x-scheduler-signature': signature,
  };
}

/** Seed an owner with active session and CSRF cookies in PostgreSQL. */
async function seedAuthedUser(db, userIds, { email, timezone = 'Asia/Kolkata', settings = undefined }) {
  const user = await db.prisma.user.create({
    data: {
      email,
      passwordHash: 'hash',
      timezone,
      ...(settings ? { settings } : {}),
    },
  });
  userIds.push(user.id);

  const token = generateOpaqueToken();
  const csrf = generateOpaqueToken();
  const session = await db.prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });

  return { user, session, csrf, cookie: `hireorbit_session=${token}; hireorbit_csrf=${csrf}` };
}

test('Phase 3.3 Telegram client classifies responses safely and never logs bot tokens', async () => {
  const token = '999999:secret-token-should-never-appear-in-logs';
  const logged = [];
  const fakeLogger = {
    warn(meta, msg) {
      logged.push(JSON.stringify({ meta, msg }));
    },
  };

  let nextMockResponse = async () =>
    new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 });

  const client = createTelegramClient({
    botToken: token,
    logger: fakeLogger,
    fetchImpl: async (url, init) => nextMockResponse(url, init),
  });

  const accepted = await client.sendMessage({ chatId: '1001', text: 'Hello' });
  assert.deepEqual(accepted, { status: 'ACCEPTED', providerMessageId: '42' });

  nextMockResponse = async () =>
    new Response(JSON.stringify({ ok: false, parameters: { retry_after: 19 } }), { status: 429 });
  const rateLimited = await client.sendMessage({ chatId: '1001', text: 'Hello' });
  assert.equal(rateLimited.status, 'RATE_LIMITED');
  assert.equal(rateLimited.retryAfterSec, 19);

  nextMockResponse = async () =>
    new Response(JSON.stringify({ ok: false, description: 'Forbidden: bot was blocked by the user' }), {
      status: 403,
    });
  const blocked = await client.sendMessage({ chatId: '1001', text: 'Hello' });
  assert.equal(blocked.status, 'PERMANENT_BLOCKED');
  assert.equal(blocked.errorCode, 'TELEGRAM_BOT_BLOCKED');

  nextMockResponse = async () => new Response('upstream error', { status: 502 });
  const badJson = await client.sendMessage({ chatId: '1001', text: 'Hello' });
  assert.equal(badJson.status, 'TRANSIENT_ERROR');

  nextMockResponse = async () => {
    throw new Error(`network failure at https://api.telegram.org/bot${token}/sendMessage`);
  };
  const uncertain = await client.sendMessage({ chatId: '1001', text: 'Hello' });
  assert.equal(uncertain.status, 'UNCERTAIN');

  for (const entry of logged) {
    assert.equal(entry.includes(token), false);
    assert.equal(entry.includes('1001'), false);
  }
});

test('Phase 3.3 formatter enforces GENERIC privacy default and strips banned links/emails/phones', () => {
  const generic = formatOutboxNotification({
    outbox: { id: 'o1', type: 'TASK_REMINDER', priority: 'URGENT', payload: {} },
    task: {
      id: 't1',
      type: 'INTERVIEW',
      dueAt: new Date('2026-12-20T10:00:00Z'),
      timezone: 'Asia/Kolkata',
      applicationId: 'app-1',
    },
    application: { company: 'SecretCorp', roleTitle: 'Principal Engineer' },
    user: { timezone: 'Asia/Kolkata' },
    prefs: { telegramPrivacyMode: 'GENERIC' },
    appOrigin: 'https://hireorbit.example.com',
  });

  assert.equal(generic.text.includes('SecretCorp'), false);
  assert.equal(generic.text.includes('Principal Engineer'), false);
  assert.equal(generic.text.includes('2026'), false);
  assert.match(generic.text, /Urgent action needed/i);
  assert.equal(generic.replyMarkup.inline_keyboard[0][0].url, 'https://hireorbit.example.com/applications/app-1');

  const minimal = formatOutboxNotification({
    outbox: { id: 'o2', type: 'TASK_REMINDER', priority: 'URGENT', payload: { coverageWarning: true } },
    task: {
      id: 't2',
      type: 'INTERVIEW',
      dueAt: new Date('2026-12-20T10:00:00Z'),
      timezone: 'Asia/Kolkata',
      applicationId: 'app-2',
    },
    application: {
      company: 'Acme https://zoom.us/j/12345 hr@acme.test',
      roleTitle: 'Staff Engineer +91 9876543210',
    },
    user: { timezone: 'Asia/Kolkata' },
    prefs: { telegramPrivacyMode: 'MINIMAL_DETAILS' },
    appOrigin: 'https://hireorbit.example.com',
  });

  assert.equal(minimal.text.includes('zoom.us'), false);
  assert.equal(minimal.text.includes('hr@acme.test'), false);
  assert.equal(minimal.text.includes('9876543210'), false);
  assert.match(minimal.text, /Acme/);
  assert.match(minimal.text, /Coverage notice/);
});

test(
  'Phase 3.3 pairing, webhook security, replay/cross-owner guards, disconnect, and live-client dispatch pass on Neon',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID().slice(0, 8);
    const schedulerSecret = crypto.randomBytes(32).toString('hex');
    const webhookSecret = `tg_secret_${crypto.randomBytes(20).toString('hex')}`;
    const userIds = [];
    const noncesUsed = [];
    const heartbeatKey = `test-p33-${suffix}`;
    const sentMessages = [];
    let msgSeq = 100;

    const fakeFetch = async (url, init) => {
      const parsedUrl = new URL(url);
      const method = parsedUrl.pathname.split('/').pop();
      const body = init?.body ? JSON.parse(init.body) : {};

      if (method === 'getMe') {
        return new Response(
          JSON.stringify({ ok: true, result: { id: 888, is_bot: true, username: 'HireOrbitTestBot' } }),
          { status: 200 },
        );
      }

      if (method === 'sendMessage') {
        msgSeq += 1;
        sentMessages.push({ chatId: String(body.chat_id), text: body.text });
        return new Response(JSON.stringify({ ok: true, result: { message_id: msgSeq } }), { status: 200 });
      }

      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    };

    const telegramClient = createTelegramClient({
      botToken: '123456:fake-test-bot-token',
      fetchImpl: fakeFetch,
    });

    const env = loadEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      APP_ORIGIN: 'https://hireorbit.example.test',
      GMAIL_ENABLED: 'false',
      TELEGRAM_ENABLED: 'true',
      TELEGRAM_BOT_TOKEN: '123456:fake-test-bot-token',
      TELEGRAM_WEBHOOK_SECRET: webhookSecret,
      SCHEDULER_ENABLED: 'true',
      SCHEDULER_SECRET: schedulerSecret,
      MAX_NOTIFICATIONS_PER_TICK: '10',
    });

    const app = createApp({
      env,
      db,
      telegramClient,
      getSchedulerUserIds: () => userIds,
      schedulerHeartbeatKey: heartbeatKey,
    });

    t.after(async () => {
      await db.prisma.schedulerHeartbeat.deleteMany({ where: { key: heartbeatKey } });
      if (noncesUsed.length) {
        await db.prisma.schedulerNonce.deleteMany({ where: { nonce: { in: noncesUsed } } });
      }
      if (userIds.length) {
        await db.prisma.job.deleteMany({ where: { userId: { in: userIds } } });
        await db.prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
      await db.close();
    });

    const ownerA = await seedAuthedUser(db, userIds, {
      email: `p33-a-${suffix}@example.test`,
      settings: {
        quietHoursStart: '00:00',
        quietHoursEnd: '00:00',
        telegramPrivacyMode: 'GENERIC',
      },
    });
    const ownerB = await seedAuthedUser(db, userIds, {
      email: `p33-b-${suffix}@example.test`,
    });

    // Disabled flag returns 404 on Telegram endpoints without breaking health.
    const disabledApp = createApp({
      env: loadEnv({
        ...process.env,
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        TELEGRAM_ENABLED: 'false',
      }),
      db,
    });
    await request(disabledApp)
      .get('/api/v1/integrations/telegram/status')
      .set('Cookie', ownerA.cookie)
      .expect(404);
    await request(disabledApp).post('/api/v1/webhooks/telegram').send({ update_id: 1 }).expect(404);

    // Webhook secret checks run before update parsing.
    await request(app).post('/api/v1/webhooks/telegram').send({ update_id: 1 }).expect(401);
    await request(app)
      .post('/api/v1/webhooks/telegram')
      .set('x-telegram-bot-api-secret-token', 'wrong-secret')
      .send({ update_id: 1 })
      .expect(403);

    // Pair endpoint requires CSRF and hashes code (never stores plaintext).
    await request(app)
      .post('/api/v1/integrations/telegram/pair')
      .set('Cookie', ownerA.cookie)
      .send({})
      .expect(403);

    const firstPair = await request(app)
      .post('/api/v1/integrations/telegram/pair')
      .set('Cookie', ownerA.cookie)
      .set('x-csrf-token', ownerA.csrf)
      .send({})
      .expect(201);
    const secondPair = await request(app)
      .post('/api/v1/integrations/telegram/pair')
      .set('Cookie', ownerA.cookie)
      .set('x-csrf-token', ownerA.csrf)
      .send({})
      .expect(201);

    assert.match(secondPair.body.startCommand, /^\/start /);
    const storedAttempts = await db.prisma.telegramPairingAttempt.findMany({
      where: { userId: ownerA.user.id },
      orderBy: { createdAt: 'asc' },
    });
    assert.equal(storedAttempts.length, 2);
    assert.ok(storedAttempts[0].supersededAt);
    assert.equal(storedAttempts[1].codeHash, hashToken(secondPair.body.code));

    // Superseded first code fails cleanly via webhook.
    const supersededWebhook = await request(app)
      .post('/api/v1/webhooks/telegram')
      .set('x-telegram-bot-api-secret-token', webhookSecret)
      .send({
        update_id: 5001,
        message: {
          message_id: 1,
          from: { id: 9001, is_bot: false },
          chat: { id: 9001, type: 'private' },
          text: firstPair.body.startCommand,
        },
      })
      .expect(200);
    assert.equal(supersededWebhook.body.disposition, 'PAIR_REJECTED');

    // Non-private group update is ignored cleanly without creating a binding.
    const groupRes = await request(app)
      .post('/api/v1/webhooks/telegram')
      .set('x-telegram-bot-api-secret-token', webhookSecret)
      .send({
        update_id: 5002,
        message: {
          message_id: 2,
          from: { id: 9001, is_bot: false },
          chat: { id: -100777, type: 'group' },
          text: secondPair.body.startCommand,
        },
      })
      .expect(200);
    assert.equal(groupRes.body.disposition, 'IGNORED_NON_PRIVATE');

    // Valid private /start consumes the code atomically; duplicate update_id is idempotent.
    const validPairRes = await request(app)
      .post('/api/v1/webhooks/telegram')
      .set('x-telegram-bot-api-secret-token', webhookSecret)
      .send({
        update_id: 5003,
        message: {
          message_id: 3,
          from: { id: 9001, is_bot: false },
          chat: { id: 9001, type: 'private' },
          text: secondPair.body.startCommand,
        },
      })
      .expect(200);
    assert.equal(validPairRes.body.disposition, 'PAIRED');

    const dupRes = await request(app)
      .post('/api/v1/webhooks/telegram')
      .set('x-telegram-bot-api-secret-token', webhookSecret)
      .send({
        update_id: 5003,
        message: {
          message_id: 3,
          from: { id: 9001, is_bot: false },
          chat: { id: 9001, type: 'private' },
          text: secondPair.body.startCommand,
        },
      })
      .expect(200);
    assert.equal(dupRes.body.duplicate, true);

    // Status exposes safe state and omits chatId/telegramUserId/codeHash.
    const statusRes = await request(app)
      .get('/api/v1/integrations/telegram/status')
      .set('Cookie', ownerA.cookie)
      .expect(200);
    assert.equal(statusRes.body.status, 'CONNECTED');
    assert.equal(statusRes.body.isPaired, true);
    assert.equal(statusRes.body.detailMode, 'GENERIC');
    assert.equal(JSON.stringify(statusRes.body).includes('9001'), false);

    // Cross-owner pairing attempt with the same chatId is blocked safely.
    const ownerBPair = await request(app)
      .post('/api/v1/integrations/telegram/pair')
      .set('Cookie', ownerB.cookie)
      .set('x-csrf-token', ownerB.csrf)
      .send({})
      .expect(201);
    const conflictRes = await request(app)
      .post('/api/v1/webhooks/telegram')
      .set('x-telegram-bot-api-secret-token', webhookSecret)
      .send({
        update_id: 5004,
        message: {
          message_id: 4,
          from: { id: 9001, is_bot: false },
          chat: { id: 9001, type: 'private' },
          text: ownerBPair.body.startCommand,
        },
      })
      .expect(200);
    assert.equal(conflictRes.body.disposition, 'PAIR_CONFLICT');

    // Create an urgent task after pairing and dispatch it through real createTelegramTransport.
    const captured = await request(app)
      .post('/api/v1/capture')
      .set('Cookie', ownerA.cookie)
      .set('x-csrf-token', ownerA.csrf)
      .send({
        schemaVersion: 1,
        captureId: crypto.randomUUID(),
        captureSource: 'MANUAL',
        channel: 'CAREERS_PAGE',
        kind: 'INTERVIEW_INVITED',
        occurredAt: new Date().toISOString(),
        fields: { company: 'HiddenCorp', roleTitle: 'Secret Role' },
        timing: {
          confirmed: true,
          timezone: 'Asia/Kolkata',
          dueAt: new Date(Date.now() + 86_400_000).toISOString(),
          remindAt: new Date(Date.now() - 1000).toISOString(),
        },
        evidence: { type: 'USER_CONFIRMED' },
      })
      .expect(201);

    const createdTask = await db.prisma.actionTask.findFirst({
      where: { applicationId: captured.body.applicationId, userId: ownerA.user.id },
    });
    assert.ok(createdTask);

    const pendingOutbox = await db.prisma.notificationOutbox.findMany({
      where: { userId: ownerA.user.id, taskId: createdTask.id, channel: 'TELEGRAM' },
    });
    assert.equal(pendingOutbox.length, 2);
    assert.equal(pendingOutbox.filter((row) => row.type.includes('_WARNING_')).length, 1);

    const tickNonce = `nonce-p33-${suffix}`;
    noncesUsed.push(tickNonce);
    const beforeCount = sentMessages.length;
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(signedTickHeaders(schedulerSecret, tickNonce))
      .send({})
      .expect(200);

    assert.equal(sentMessages.length, beforeCount + 1);
    const sentAlert = sentMessages[sentMessages.length - 1];
    assert.equal(sentAlert.chatId, '9001');
    assert.equal(sentAlert.text.includes('HiddenCorp'), false);

    // Queue one more future Telegram alert, then disconnect -> connection generation bumps & alert is cancelled.
    await db.prisma.notificationOutbox.create({
      data: {
        userId: ownerA.user.id,
        bindingId: pendingOutbox[0].bindingId,
        bindingGeneration: pendingOutbox[0].bindingGeneration,
        priority: 'NORMAL',
        type: 'TASK_REMINDER',
        channel: 'TELEGRAM',
        dedupKey: `future-tg-${suffix}`,
        payload: {},
        scheduledAt: new Date(Date.now() + 3600_000),
      },
    });

    const disconnectRes = await request(app)
      .post('/api/v1/integrations/telegram/disconnect')
      .set('Cookie', ownerA.cookie)
      .set('x-csrf-token', ownerA.csrf)
      .send({})
      .expect(200);
    assert.equal(disconnectRes.body.disconnected, true);

    const statusAfter = await request(app)
      .get('/api/v1/integrations/telegram/status')
      .set('Cookie', ownerA.cookie)
      .expect(200);
    assert.equal(statusAfter.body.status, 'DISCONNECTED');
    assert.equal(statusAfter.body.isPaired, false);

    const cancelledFuture = await db.prisma.notificationOutbox.findUnique({
      where: { userId_dedupKey: { userId: ownerA.user.id, dedupKey: `future-tg-${suffix}` } },
    });
    assert.equal(cancelledFuture.state, 'CANCELLED');
    assert.equal(cancelledFuture.lastErrorCode, 'TELEGRAM_DISCONNECTED');

    // Revoking session prevents unused pairing code redemption.
    const thirdPair = await request(app)
      .post('/api/v1/integrations/telegram/pair')
      .set('Cookie', ownerA.cookie)
      .set('x-csrf-token', ownerA.csrf)
      .send({})
      .expect(201);
    await db.prisma.session.update({
      where: { id: ownerA.session.id },
      data: { revokedAt: new Date() },
    });
    const revokedRes = await request(app)
      .post('/api/v1/webhooks/telegram')
      .set('x-telegram-bot-api-secret-token', webhookSecret)
      .send({
        update_id: 5005,
        message: {
          message_id: 5,
          from: { id: 9001, is_bot: false },
          chat: { id: 9001, type: 'private' },
          text: thirdPair.body.startCommand,
        },
      })
      .expect(200);
    assert.equal(revokedRes.body.disposition, 'PAIR_SESSION_INVALID');
  },
);
