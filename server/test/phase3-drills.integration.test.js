import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { signSchedulerTick } from '../src/jobs/tick.auth.js';
import {
  claimNextDueNotification,
  createNotificationDispatcher,
} from '../src/modules/notifications/notification.dispatcher.js';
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

/** Seed an owner with session/CSRF cookies in PostgreSQL. */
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
  'Phase 3.6 failure drills: end-to-end history, post-interview completion, lease fencing, uncertain delivery, and privacy TOCTOU',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID().slice(0, 8);
    const schedulerSecret = crypto.randomBytes(32).toString('hex');
    const userIds = [];
    const noncesUsed = [];
    const heartbeatKey = `test-p36-${suffix}`;

    let sendBehavior = async () => ({
      status: 'ACCEPTED',
      providerMessageId: `msg-${crypto.randomUUID()}`,
    });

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
      MAX_NOTIFICATIONS_PER_TICK: '2',
    });

    const app = createApp({
      env,
      db,
      getSchedulerUserIds: () => userIds,
      schedulerHeartbeatKey: heartbeatKey,
      telegramTransport: {
        async sendNotification(ctx) {
          if (typeof ctx.beforeSend === 'function') {
            const ok = await ctx.beforeSend();
            if (!ok) {
              return { status: 'TRANSIENT_ERROR', errorCode: 'PRECHECK_FAILED' };
            }
          }
          return sendBehavior(ctx);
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

    const owner = await seedAuthedUser(db, userIds, {
      email: `p36-a-${suffix}@example.test`,
      timezone: 'UTC',
      settings: {
        quietHoursStart: '00:00',
        quietHoursEnd: '00:00',
        telegramPrivacyMode: 'MINIMAL_DETAILS',
      },
    });
    const stranger = await seedAuthedUser(db, userIds, {
      email: `p36-b-${suffix}@example.test`,
    });

    const conn = await db.prisma.integrationConnection.create({
      data: {
        userId: owner.user.id,
        kind: 'TELEGRAM',
        externalAccountKey: `chat-${suffix}`,
        status: 'CONNECTED',
      },
    });
    const binding = await db.prisma.telegramBinding.create({
      data: {
        connectionId: conn.id,
        userId: owner.user.id,
        telegramUserId: `tg-${suffix}`,
        chatId: `chat-${suffix}`,
        isActive: true,
      },
    });

    // 1. Capture -> Task -> Outbox -> Tick -> History -> Mark read (task stays OPEN) + cross-owner 404.
    const pastInterviewCapture = await request(app)
      .post('/api/v1/capture')
      .set('Cookie', owner.cookie)
      .set('X-CSRF-Token', owner.csrf)
      .send({
        schemaVersion: 1,
        captureId: crypto.randomUUID(),
        captureSource: 'MANUAL',
        channel: 'CAREERS_PAGE',
        kind: 'INTERVIEW_INVITED',
        occurredAt: new Date(Date.now() - 86_400_000).toISOString(),
        fields: { company: 'DrillCorp', roleTitle: 'Systems Engineer' },
        timing: {
          confirmed: true,
          timezone: 'UTC',
          dueAt: new Date(Date.now() - 3600_000).toISOString(),
          remindAt: new Date(Date.now() - 7200_000).toISOString(),
        },
        evidence: { type: 'USER_CONFIRMED' },
      })
      .expect(201);

    const interviewTask = await db.prisma.actionTask.findFirst({
      where: { applicationId: pastInterviewCapture.body.applicationId, userId: owner.user.id },
    });
    assert.equal(interviewTask.type, 'INTERVIEW');

    // Elapsed interview dueAt must NOT auto-create POST_INTERVIEW_FOLLOWUP.
    assert.equal(
      await db.prisma.actionTask.count({
        where: {
          applicationId: pastInterviewCapture.body.applicationId,
          type: 'POST_INTERVIEW_FOLLOWUP',
        },
      }),
      0,
    );

    const nonce1 = `p36-tick-one-${suffix}`;
    noncesUsed.push(nonce1);
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(signedTickHeaders(schedulerSecret, nonce1))
      .send({})
      .expect(200);

    const historyRes = await request(app)
      .get('/api/v1/notifications?limit=10')
      .set('Cookie', owner.cookie)
      .expect(200);
    assert.ok(historyRes.body.items.length >= 2);
    const firstAlert = historyRes.body.items[0];
    assert.equal(firstAlert.state, 'ACCEPTED');

    // Cross-owner mark-read rejected cleanly.
    await request(app)
      .post(`/api/v1/notifications/${firstAlert.id}/read`)
      .set('Cookie', stranger.cookie)
      .set('X-CSRF-Token', stranger.csrf)
      .send({})
      .expect(404);

    const readRes = await request(app)
      .post(`/api/v1/notifications/${firstAlert.id}/read`)
      .set('Cookie', owner.cookie)
      .set('X-CSRF-Token', owner.csrf)
      .send({})
      .expect(200);
    assert.ok(readRes.body.notification.readAt);

    // Task remains OPEN after notification mark-read.
    const taskAfterRead = await db.prisma.actionTask.findUnique({
      where: { id: interviewTask.id },
    });
    assert.equal(taskAfterRead.state, 'OPEN');

    // 2. Promised-date precedence + explicit interview completion schedules POST_INTERVIEW_FOLLOWUP.
    const convo = await db.prisma.conversation.create({
      data: {
        userId: owner.user.id,
        connectionId: conn.id,
        externalThreadId: `thread-${suffix}`,
        lastMessageAt: new Date(),
      },
    });
    const promisedDate = '2026-12-28';
    await db.prisma.conversationRequest.create({
      data: {
        userId: owner.user.id,
        conversationId: convo.id,
        applicationId: pastInterviewCapture.body.applicationId,
        requestKind: 'REPLY_REQUIRED',
        originEventId: interviewTask.originEventId,
        requestKey: `req-${suffix}`,
        promisedDate: new Date(`${promisedDate}T00:00:00Z`),
      },
    });

    // A farther promise from an older interview must never override this interview.
    await db.prisma.conversationRequest.create({
      data: {
        userId: owner.user.id,
        conversationId: convo.id,
        applicationId: pastInterviewCapture.body.applicationId,
        requestKind: 'REPLY_REQUIRED',
        originEventId: `older-round-${suffix}`,
        requestKey: `older-promise-${suffix}`,
        promisedDate: new Date('2027-12-31T00:00:00Z'),
        createdAt: new Date(interviewTask.createdAt.getTime() - 86400000),
      },
    });
    await request(app)
      .post(`/api/v1/tasks/${interviewTask.id}/done`)
      .set('Cookie', owner.cookie)
      .set('X-CSRF-Token', owner.csrf)
      .send({ expectedGeneration: interviewTask.generation })
      .expect(200);

    const postFollowup = await db.prisma.actionTask.findFirst({
      where: {
        userId: owner.user.id,
        applicationId: pastInterviewCapture.body.applicationId,
        type: 'POST_INTERVIEW_FOLLOWUP',
      },
    });
    assert.ok(postFollowup);
    assert.equal(postFollowup.remindAt.toISOString().slice(0, 10), '2026-12-29');

    // Clear pending rows before lease-fencing & uncertain drills.
    await db.prisma.notificationOutbox.updateMany({
      where: { userId: owner.user.id, state: { in: ['QUEUED', 'FAILED'] } },
      data: { state: 'CANCELLED' },
    });

    // 3. Expired lease recovery & stale worker fencing + uncertain delivery + DEAD_LETTER after retries.
    const fencedRow = await db.prisma.notificationOutbox.create({
      data: {
        userId: owner.user.id,
        bindingId: binding.id,
        bindingGeneration: conn.generation,
        priority: 'URGENT',
        type: 'TASK_REMINDER',
        channel: 'TELEGRAM',
        dedupKey: `fence-${suffix}`,
        scheduledAt: new Date(Date.now() - 1000),
      },
    });

    const staleClaim = await claimNextDueNotification(db, {
      userIds: [owner.user.id],
      leaseMs: 1,
      now: new Date(),
    });
    assert.equal(staleClaim.id, fencedRow.id);

    await new Promise((resolve) => setTimeout(resolve, 25));

    // Second worker reclaims expired lease with fenceToken = 2.
    const freshClaim = await claimNextDueNotification(db, {
      userIds: [owner.user.id],
      leaseMs: 30_000,
      now: new Date(),
    });
    assert.equal(freshClaim.id, fencedRow.id);
    assert.equal(freshClaim.fenceToken, staleClaim.fenceToken + 1);

    // Simulate Worker 1 trying an old fenced update directly -> 0 rows updated.
    const lateOldWrite = await db.prisma.notificationOutbox.updateMany({
      where: {
        id: fencedRow.id,
        state: 'SENDING',
        fenceToken: staleClaim.fenceToken,
        leaseUntil: { gt: new Date() },
      },
      data: { state: 'ACCEPTED', leaseUntil: null },
    });
    assert.equal(lateOldWrite.count, 0);

    // Release lease and test UNCERTAIN -> DEAD_LETTER exhaustion (5 attempts).
    await db.prisma.notificationOutbox.update({
      where: { id: fencedRow.id },
      data: { state: 'QUEUED', leaseUntil: null, nextAttemptAt: null },
    });

    const throwingDispatcher = createNotificationDispatcher({
      db,
      env,
      telegramTransport: {
        async sendNotification() {
          throw new Error('Socket closed after remote accept');
        },
      },
    });

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await db.prisma.notificationOutbox.update({
        where: { id: fencedRow.id },
        data: { nextAttemptAt: new Date(Date.now() - 1000) },
      });
      await throwingDispatcher.processDueNotifications({ userIds: [owner.user.id], limit: 1 });
    }

    const deadRow = await db.prisma.notificationOutbox.findUnique({ where: { id: fencedRow.id } });
    assert.equal(deadRow.state, 'DEAD_LETTER');
    assert.equal(deadRow.attempts, 5);
    assert.equal(deadRow.lastErrorCode, 'DELIVERY_UNCERTAIN');

    // 4. Privacy change mid-dispatch via beforeSend prevents leaking minimal text after switch to GENERIC.
    const toctouRow = await db.prisma.notificationOutbox.create({
      data: {
        userId: owner.user.id,
        bindingId: binding.id,
        bindingGeneration: conn.generation,
        priority: 'URGENT',
        type: 'TASK_REMINDER',
        channel: 'TELEGRAM',
        dedupKey: `toctou-${suffix}`,
        scheduledAt: new Date(Date.now() - 1000),
      },
    });

    let deliveredAfterFlip = false;
    const toctouDispatcher = createNotificationDispatcher({
      db,
      env,
      telegramTransport: {
        async sendNotification(ctx) {
          await db.prisma.user.update({
            where: { id: owner.user.id },
            data: {
              settings: {
                telegramPrivacyMode: 'GENERIC',
                quietHoursStart: '00:00',
                quietHoursEnd: '00:00',
              },
            },
          });
          const stillValid = await ctx.beforeSend();
          if (!stillValid) {
            return { status: 'TRANSIENT_ERROR', errorCode: 'PREFERENCE_CHANGED' };
          }
          deliveredAfterFlip = true;
          return { status: 'ACCEPTED', providerMessageId: 'should-not-happen' };
        },
      },
    });
    await toctouDispatcher.processDueNotifications({ userIds: [owner.user.id], limit: 1 });
    assert.equal(deliveredAfterFlip, false);
    const afterToctou = await db.prisma.notificationOutbox.findUnique({
      where: { id: toctouRow.id },
    });
    assert.equal(afterToctou.lastErrorCode, 'PREFERENCE_CHANGED');

    // 5. Yesterday's missed DAILY_BRIEFING is cancelled instead of replayed on outage recovery; URGENT priority wins limited batch.
    await db.prisma.notificationOutbox.updateMany({
      where: { userId: owner.user.id, state: { in: ['QUEUED', 'FAILED'] } },
      data: { state: 'CANCELLED' },
    });
    const staleBriefing = await db.prisma.notificationOutbox.create({
      data: {
        userId: owner.user.id,
        priority: 'LOW',
        type: 'DAILY_BRIEFING',
        channel: 'IN_APP',
        dedupKey: `stale-briefing-${suffix}`,
        payload: { briefingDate: '2020-01-01' },
        scheduledAt: new Date(Date.now() - 86_400_000),
      },
    });
    const routineLow = await db.prisma.notificationOutbox.create({
      data: {
        userId: owner.user.id,
        priority: 'LOW',
        type: 'TASK_REMINDER',
        channel: 'IN_APP',
        dedupKey: `low-${suffix}`,
        scheduledAt: new Date(Date.now() - 1000),
      },
    });
    const urgentHigh = await db.prisma.notificationOutbox.create({
      data: {
        userId: owner.user.id,
        priority: 'URGENT',
        type: 'TASK_REMINDER',
        channel: 'IN_APP',
        dedupKey: `urgent-${suffix}`,
        scheduledAt: new Date(Date.now() - 500),
      },
    });

    const priorityDispatcher = createNotificationDispatcher({ db, env });
    // Batch of 1 drains URGENT first; remaining tick clears stale briefing (CANCELLED) + routine LOW.
    await priorityDispatcher.processDueNotifications({ userIds: [owner.user.id], limit: 1 });
    assert.equal(
      (await db.prisma.notificationOutbox.findUnique({ where: { id: urgentHigh.id } })).state,
      'ACCEPTED',
    );
    assert.equal(
      (await db.prisma.notificationOutbox.findUnique({ where: { id: routineLow.id } })).state,
      'QUEUED',
    );

    await priorityDispatcher.processDueNotifications({ userIds: [owner.user.id], limit: 5 });
    assert.equal(
      (await db.prisma.notificationOutbox.findUnique({ where: { id: staleBriefing.id } })).state,
      'CANCELLED',
    );
    assert.equal(
      (await db.prisma.notificationOutbox.findUnique({ where: { id: routineLow.id } })).state,
      'ACCEPTED',
    );
    // Sustained urgent backlog still yields a routine claim within five attempts.
    const routine = await db.prisma.notificationOutbox.create({
      data: {
        userId: owner.user.id,
        channel: 'IN_APP',
        type: 'TASK_REMINDER',
        priority: 'LOW',
        dedupKey: `fair-routine-${suffix}`,
        scheduledAt: new Date(Date.now() - 1000),
      },
    });
    await db.prisma.notificationOutbox.createMany({
      data: Array.from({ length: 8 }, (_, i) => ({
        userId: owner.user.id,
        channel: 'IN_APP',
        type: 'TASK_REMINDER',
        priority: 'URGENT',
        dedupKey: `fair-urgent-${suffix}-${i}`,
        scheduledAt: new Date(Date.now() - 1000),
      })),
    });
    await priorityDispatcher.processDueNotifications({ userIds: [owner.user.id], limit: 5 });
    assert.equal(
      (await db.prisma.notificationOutbox.findUnique({ where: { id: routine.id } })).state,
      'ACCEPTED',
    );
  },
);
