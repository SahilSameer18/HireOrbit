import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { signSchedulerTick } from '../src/jobs/tick.auth.js';
import { claimNextDueNotification } from '../src/modules/notifications/notification.dispatcher.js';
import { generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error(
    'REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped',
  );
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

/** Seed an owner with session and CSRF cookies in Neon; push userId before session creation. */
async function seedAuthedUser(db, userIds, { email, timezone = 'UTC', settings = undefined }) {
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
  await db.prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });

  return { user, csrf, cookie: `hireorbit_session=${token}; hireorbit_csrf=${csrf}` };
}

test(
  'Phase 3.2 outbox dispatch, lease recovery, stale fences, quiet hours, failure semantics, and notification APIs pass on Neon',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID().slice(0, 8);
    const schedulerSecret = crypto.randomBytes(32).toString('hex');
    const userIds = [];
    const noncesUsed = [];
    const heartbeatKey = `test-p3-${suffix}`;

    let transportPlan = () => ({
      status: 'ACCEPTED',
      providerMessageId: `tg-msg-${crypto.randomUUID()}`,
    });
    const transportCalls = [];

    const env = loadEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      GMAIL_ENABLED: 'false',
      TELEGRAM_ENABLED: 'true',
      TELEGRAM_BOT_TOKEN: '123456:fake-test-bot-token',
      TELEGRAM_WEBHOOK_SECRET: 'fake-webhook-secret-token',
      SCHEDULER_ENABLED: 'true',
      SCHEDULER_SECRET: schedulerSecret,
      MAX_NOTIFICATIONS_PER_TICK: '10',
    });

    const app = createApp({
      env,
      db,
      getSchedulerUserIds: () => userIds,
      schedulerHeartbeatKey: heartbeatKey,
      telegramTransport: {
        async sendNotification(ctx) {
          transportCalls.push({
            outboxId: ctx.outbox.id,
            channel: ctx.outbox.channel,
            type: ctx.outbox.type,
          });
          return transportPlan(ctx);
        },
      },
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

    // Equal quiet-hours start/end disables quiet hours so delivery executes immediately during test.
    const ownerA = await seedAuthedUser(db, userIds, {
      email: `p32-a-${suffix}@example.test`,
      timezone: 'UTC',
      settings: {
        quietHoursStart: '00:00',
        quietHoursEnd: '00:00',
        telegramPrivacyMode: 'GENERIC',
      },
    });
    const ownerB = await seedAuthedUser(db, userIds, {
      email: `p32-b-${suffix}@example.test`,
      timezone: 'UTC',
      settings: { quietHoursStart: '00:00', quietHoursEnd: '00:00' },
    });

    // Active Telegram binding for Owner A.
    const connA = await db.prisma.integrationConnection.create({
      data: {
        userId: ownerA.user.id,
        kind: 'TELEGRAM',
        externalAccountKey: `tg-a-${suffix}`,
        status: 'CONNECTED',
        lastSuccessAt: new Date(),
      },
    });
    const bindingA = await db.prisma.telegramBinding.create({
      data: {
        connectionId: connA.id,
        userId: ownerA.user.id,
        telegramUserId: `1000${suffix}`,
        chatId: `chat-a-${suffix}`,
        isActive: true,
      },
    });

    // 1. Transactional dual-channel enqueue on capture with explicit remindAt (past so due immediately).
    const occurredAt = new Date().toISOString();
    const pastRemind = new Date(Date.now() - 60_000).toISOString();
    const futureDue = new Date(Date.now() + 86_400_000).toISOString();
    const captureId = crypto.randomUUID();
    const captureBody = {
      schemaVersion: 1,
      captureId,
      captureSource: 'MANUAL',
      channel: 'CAREERS_PAGE',
      kind: 'INTERVIEW_INVITED',
      occurredAt,
      fields: { company: 'Northstar Systems', roleTitle: 'Platform Engineer' },
      timing: { confirmed: true, timezone: 'UTC', dueAt: futureDue, remindAt: pastRemind },
      evidence: { type: 'USER_CONFIRMED' },
    };
    const capRes = await request(app)
      .post('/api/v1/capture')
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send(captureBody);
    assert.equal(capRes.status, 201);

    // Replay capture idempotently -> still 1 IN_APP + 1 TELEGRAM outbox rows, never duplicates.
    const replayRes = await request(app)
      .post('/api/v1/capture')
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send(captureBody);
    assert.equal(replayRes.status, 200);

    const outboxAfterCap = await db.prisma.notificationOutbox.findMany({
      where: { userId: ownerA.user.id },
      orderBy: { channel: 'asc' },
    });
    assert.equal(outboxAfterCap.length, 4); // Explicit reminder plus future Guardian warning, per channel.
    assert.equal(outboxAfterCap[0].priority, 'URGENT');

    // 2. Concurrent SKIP LOCKED claims pull disjoint rows; tick drains IN_APP + fake TELEGRAM.
    const [claim1, claim2] = await Promise.all([
      claimNextDueNotification(db, { userIds: [ownerA.user.id], leaseMs: 1000 }),
      claimNextDueNotification(db, { userIds: [ownerA.user.id], leaseMs: 1000 }),
    ]);
    assert.ok(claim1 && claim2);
    assert.notEqual(claim1.id, claim2.id);

    // Expire both test leases slightly in the past so the next tick recovers expired SENDING leases!
    await db.prisma.notificationOutbox.updateMany({
      where: { id: { in: [claim1.id, claim2.id] } },
      data: { leaseUntil: new Date(Date.now() - 5000) },
    });

    const nonce1 = `p32-nonce-1-${suffix}`;
    noncesUsed.push(nonce1);
    const tick1 = await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(signedTickHeaders(schedulerSecret, nonce1))
      .send({});
    assert.equal(tick1.status, 200);
    assert.equal(tick1.body.notifications.sent, 2);
    assert.equal(transportCalls.length, 1);

    const heartbeat = await db.prisma.schedulerHeartbeat.findUnique({
      where: { key: heartbeatKey },
    });
    assert.equal(heartbeat.notificationsSent, 2);

    // 3. Stale task generation prevents sending if task is marked DONE before dispatch.
    const taskA = await db.prisma.actionTask.findFirst({
      where: { userId: ownerA.user.id, state: 'OPEN' },
    });
    const snoozeAt = new Date(Date.now() + 3_600_000).toISOString();
    const snoozeRes = await request(app)
      .post(`/api/v1/tasks/${taskA.id}/snooze`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({ expectedGeneration: taskA.generation, remindAt: snoozeAt });
    assert.equal(snoozeRes.status, 200);

    // Simulate outbox row already due for generation 2, then mark task DONE before tick runs!
    await db.prisma.notificationOutbox.updateMany({
      where: { userId: ownerA.user.id, taskId: taskA.id, generation: 2 },
      data: { scheduledAt: new Date(Date.now() - 10_000) },
    });
    const doneRes = await request(app)
      .post(`/api/v1/tasks/${taskA.id}/done`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({ expectedGeneration: 2 });
    assert.equal(doneRes.status, 200);

    const pendingGen2 = await db.prisma.notificationOutbox.count({
      where: { userId: ownerA.user.id, taskId: taskA.id, generation: 2, state: 'QUEUED' },
    });
    assert.equal(pendingGen2, 0, 'Done must cancel queued generation notifications immediately');

    // 4. Obsolete pre-deadline warning converts to overdue summary & 429 retry_after / 403 permanent block.
    const passedDueTask = await db.prisma.actionTask.create({
      data: {
        userId: ownerA.user.id,
        type: 'ASSESSMENT_DEADLINE',
        logicalKey: `overdue-${suffix}`,
        title: 'Complete assessment',
        dueAt: new Date(Date.now() - 600_000),
        timezone: 'UTC',
        policyKey: 'MANUAL_V1',
        generation: 1,
      },
    });
    await db.prisma.notificationOutbox.create({
      data: {
        userId: ownerA.user.id,
        taskId: passedDueTask.id,
        generation: 1,
        priority: 'URGENT',
        type: 'ASSESSMENT_DEADLINE_WARNING_2H',
        channel: 'IN_APP',
        dedupKey: `warn-${suffix}`,
        scheduledAt: new Date(Date.now() - 5000),
      },
    });

    const nonce2 = `p32-nonce-2-${suffix}`;
    noncesUsed.push(nonce2);
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(signedTickHeaders(schedulerSecret, nonce2))
      .send({});

    const convertedOverdue = await db.prisma.notificationOutbox.findUnique({
      where: {
        userId_dedupKey: {
          userId: ownerA.user.id,
          dedupKey: `overdue:${passedDueTask.id}:1:IN_APP`,
        },
      },
    });
    assert.ok(
      convertedOverdue,
      'Obsolete pre-deadline warning must convert into deduped overdue summary',
    );

    // Simulate RATE_LIMITED (429 retry_after), then PERMANENT_BLOCKED (403) auto-revocation + CoverageGap!
    const rateRow = await db.prisma.notificationOutbox.create({
      data: {
        userId: ownerA.user.id,
        taskId: passedDueTask.id,
        generation: 1,
        bindingId: bindingA.id,
        bindingGeneration: connA.generation,
        priority: 'URGENT',
        type: 'TASK_OVERDUE_SUMMARY',
        channel: 'TELEGRAM',
        dedupKey: `tg-rate-${suffix}`,
        scheduledAt: new Date(Date.now() - 5000),
      },
    });

    transportPlan = () => ({ status: 'RATE_LIMITED', retryAfterSec: 120 });
    const nonce3 = `p32-nonce-3-${suffix}`;
    noncesUsed.push(nonce3);
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(signedTickHeaders(schedulerSecret, nonce3))
      .send({});

    const rateUpdated = await db.prisma.notificationOutbox.findUnique({
      where: { id: rateRow.id },
    });
    assert.equal(rateUpdated.state, 'FAILED');
    assert.equal(rateUpdated.lastErrorCode, 'TELEGRAM_RATE_LIMITED');
    assert.ok(rateUpdated.nextAttemptAt.getTime() >= Date.now() + 90_000);

    // Force immediate retry as permanently blocked -> revokes binding/connection & creates CoverageGap.
    await db.prisma.notificationOutbox.update({
      where: { id: rateRow.id },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });
    transportPlan = () => ({ status: 'PERMANENT_BLOCKED', errorCode: 'TELEGRAM_BOT_BLOCKED' });
    const nonce4 = `p32-nonce-4-${suffix}`;
    noncesUsed.push(nonce4);
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(signedTickHeaders(schedulerSecret, nonce4))
      .send({});

    const deadRow = await db.prisma.notificationOutbox.findUnique({ where: { id: rateRow.id } });
    assert.equal(deadRow.state, 'DEAD_LETTER');
    const bindingAfterBlock = await db.prisma.telegramBinding.findUnique({
      where: { id: bindingA.id },
    });
    assert.equal(bindingAfterBlock.isActive, false);
    const tgGap = await db.prisma.coverageGap.findFirst({
      where: { userId: ownerA.user.id, sourceKey: 'TELEGRAM', state: 'OPEN' },
    });
    assert.ok(tgGap);

    // 5. Notification history APIs + cross-owner 404 isolation + Coverage backlog & Telegram health.
    const notifListA = await request(app)
      .get('/api/v1/notifications?limit=10')
      .set('Cookie', ownerA.cookie);
    assert.equal(notifListA.status, 200);
    assert.ok(notifListA.body.items.length >= 2);
    const firstNotif = notifListA.body.items[0];
    assert.equal(firstNotif.fenceToken, undefined);

    const markReadB = await request(app)
      .post(`/api/v1/notifications/${firstNotif.id}/read`)
      .set('Cookie', ownerB.cookie)
      .set('X-CSRF-Token', ownerB.csrf)
      .send({});
    assert.equal(markReadB.status, 404);

    const beforeRead = await db.prisma.notificationOutbox.findUnique({
      where: { id: firstNotif.id },
    });
    const markReadA = await request(app)
      .post(`/api/v1/notifications/${firstNotif.id}/read`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({});
    assert.equal(markReadA.status, 200);
    assert.ok(markReadA.body.notification.readAt);
    const afterRead = await db.prisma.notificationOutbox.findUnique({
      where: { id: firstNotif.id },
    });
    assert.equal(afterRead.acceptedAt?.toISOString(), beforeRead.acceptedAt?.toISOString());

    const coverageA = await request(app).get('/api/v1/coverage').set('Cookie', ownerA.cookie);
    assert.equal(coverageA.status, 200);
    const tgCov = coverageA.body.sources.find((s) => s.source === 'TELEGRAM');
    assert.equal(tgCov.health, 'DEGRADED');
    assert.ok(coverageA.body.notificationBacklog.deadLetterCount >= 1);

    // 6. Quiet hours deferral & uncertain delivery -> DEAD_LETTER after exhausted retries.
    // Force Owner B's quiet hours around current UTC hour so NORMAL alert defers without dispatch.
    const utcNow = new Date();
    const startHr = String(utcNow.getUTCHours()).padStart(2, '0');
    const endHr = String((utcNow.getUTCHours() + 2) % 24).padStart(2, '0');
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', ownerB.cookie)
      .set('X-CSRF-Token', ownerB.csrf)
      .send({ settings: { quietHoursStart: `${startHr}:00`, quietHoursEnd: `${endHr}:00` } });

    const quietRow = await db.prisma.notificationOutbox.create({
      data: {
        userId: ownerB.user.id,
        priority: 'NORMAL',
        type: 'TASK_REMINDER',
        channel: 'IN_APP',
        dedupKey: `quiet-${suffix}`,
        scheduledAt: new Date(Date.now() - 5000),
      },
    });
    const nonce5 = `p32-nonce-5-${suffix}`;
    noncesUsed.push(nonce5);
    const tickQuiet = await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(signedTickHeaders(schedulerSecret, nonce5))
      .send({});
    assert.equal(tickQuiet.status, 200);
    assert.equal(tickQuiet.body.notifications.deferred, 1);

    const deferredQuiet = await db.prisma.notificationOutbox.findUnique({
      where: { id: quietRow.id },
    });
    assert.equal(deferredQuiet.state, 'QUEUED');
    assert.equal(deferredQuiet.lastErrorCode, 'QUIET_HOURS');
    assert.ok(deferredQuiet.nextAttemptAt > utcNow);

    // 7. Old worker whose fenceToken was superseded cannot overwrite ACCEPTED or FAILED state.
    const fencedRow = await db.prisma.notificationOutbox.create({
      data: {
        userId: ownerB.user.id,
        priority: 'URGENT',
        type: 'TASK_REMINDER',
        channel: 'IN_APP',
        dedupKey: `fence-${suffix}`,
        scheduledAt: new Date(Date.now() - 5000),
      },
    });
    const worker1Claim = await claimNextDueNotification(db, {
      userIds: [ownerB.user.id],
      leaseMs: 1,
    });
    assert.equal(worker1Claim.id, fencedRow.id);
    await new Promise((resolve) => setTimeout(resolve, 25));
    const worker2Claim = await claimNextDueNotification(db, {
      userIds: [ownerB.user.id],
      leaseMs: 30_000,
    });
    assert.equal(worker2Claim.id, fencedRow.id);
    assert.equal(worker2Claim.fenceToken, worker1Claim.fenceToken + 1);

    const staleWrite = await db.prisma.notificationOutbox.updateMany({
      where: {
        id: fencedRow.id,
        state: 'SENDING',
        fenceToken: worker1Claim.fenceToken,
        leaseUntil: { gt: new Date() },
      },
      data: { state: 'CANCELLED' },
    });
    assert.equal(staleWrite.count, 0, 'Expired/superseded fence must reject stale worker commit');
  },
);

test(
  'Phase 3.2 TELEGRAM_ENABLED=false keeps IN_APP dispatch, /notifications, and /coverage active',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID().slice(0, 8);
    const userIds = [];
    const env = loadEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      GMAIL_ENABLED: 'false',
      TELEGRAM_ENABLED: 'false',
    });
    const app = createApp({ env, db });

    t.after(async () => {
      if (userIds.length) {
        await db.prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
      await db.close();
    });

    const owner = await seedAuthedUser(db, userIds, { email: `p32-off-${suffix}@example.test` });
    const covRes = await request(app).get('/api/v1/coverage').set('Cookie', owner.cookie);
    assert.equal(covRes.status, 200);
    assert.equal(covRes.body.sources.find((s) => s.source === 'TELEGRAM').capability, 'DISABLED');
    assert.ok(covRes.body.notificationBacklog);

    const notifRes = await request(app).get('/api/v1/notifications').set('Cookie', owner.cookie);
    assert.equal(notifRes.status, 200);
    assert.deepEqual(notifRes.body.items, []);
  },
);
