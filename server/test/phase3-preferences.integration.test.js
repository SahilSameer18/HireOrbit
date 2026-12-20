import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';
import { localDateAt } from '../src/utils/timezone.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error(
    'REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped',
  );
}

test(
  'Phase 3.5 preference updates reconcile quiet hours, briefings, cadences, and concurrent partial saves on Neon',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID().slice(0, 8);
    const userIds = [];

    const env = loadEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
    });
    const app = createApp({ env, db });

    t.after(async () => {
      if (userIds.length > 0) {
        await db.prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
      await db.close();
    });

    const user = await db.prisma.user.create({
      data: {
        email: `p35-prefs-${suffix}@example.test`,
        passwordHash: 'hash',
        timezone: 'UTC',
        settings: {
          quietHoursStart: '00:00',
          quietHoursEnd: '23:59',
          allowUrgentDuringQuietHours: false,
          dailyBriefingEnabled: true,
          dailyBriefingTime: '08:00',
        },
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
    const cookie = `hireorbit_session=${token}; hireorbit_csrf=${csrf}`;

    // 1. Seed a quiet-hours-deferred task alert + an explicit manual/snoozed task.
    const manualTask = await db.prisma.actionTask.create({
      data: {
        userId: user.id,
        type: 'COLD_FOLLOWUP',
        logicalKey: `manual-${suffix}`,
        title: 'Manual follow-up',
        timezone: 'UTC',
        remindAt: new Date('2026-12-20T12:00:00.000Z'),
        policyKey: 'MANUAL_V1',
      },
    });
    const deferredAlert = await db.prisma.notificationOutbox.create({
      data: {
        userId: user.id,
        taskId: manualTask.id,
        generation: 1,
        priority: 'URGENT',
        type: 'TASK_REMINDER',
        channel: 'IN_APP',
        dedupKey: `deferred-${suffix}`,
        scheduledAt: new Date(Date.now() - 60_000),
        nextAttemptAt: new Date(Date.now() + 6 * 3600_000),
        lastErrorCode: 'QUIET_HOURS',
      },
    });

    // Disabling quiet hours (00:00 - 00:00) releases previously QUIET_HOURS-deferred work.
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({
        settings: {
          quietHoursStart: '00:00',
          quietHoursEnd: '00:00',
        },
      })
      .expect(200);

    const released = await db.prisma.notificationOutbox.findUnique({
      where: { id: deferredAlert.id },
    });
    assert.equal(released.nextAttemptAt, null);
    assert.equal(released.lastErrorCode, null);

    // Enabling 24h quiet hours (00:00 - 23:59) defers eligible pending work cleanly.
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({
        settings: {
          quietHoursStart: '00:00',
          quietHoursEnd: '23:59',
        },
      })
      .expect(200);

    const reDeferred = await db.prisma.notificationOutbox.findUnique({
      where: { id: deferredAlert.id },
    });
    assert.equal(reDeferred.lastErrorCode, 'QUIET_HOURS');
    assert.ok(reDeferred.nextAttemptAt > new Date());

    // 2. Reconcile briefing schedule on time/timezone change, cancel on disable, and do not replay ACCEPTED on re-enable.
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({
        timezone: 'UTC',
        settings: {
          quietHoursStart: '00:00',
          quietHoursEnd: '00:00',
          dailyBriefingEnabled: true,
          dailyBriefingTime: '14:00',
        },
      })
      .expect(200);

    const todayKey = localDateAt(new Date(), 'UTC');
    const briefingRow1 = await db.prisma.notificationOutbox.findUnique({
      where: { userId_dedupKey: { userId: user.id, dedupKey: `briefing:${user.id}:${todayKey}` } },
    });
    assert.ok(briefingRow1);
    assert.equal(briefingRow1.scheduledAt.toISOString().slice(11, 16), '14:00');

    // Update briefing time -> existing queued briefing updates cleanly.
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({ settings: { dailyBriefingTime: '15:30' } })
      .expect(200);

    const briefingRow2 = await db.prisma.notificationOutbox.findUnique({
      where: { id: briefingRow1.id },
    });
    assert.equal(briefingRow2.scheduledAt.toISOString().slice(11, 16), '15:30');

    // Disable briefing -> queued briefing is cancelled.
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({ settings: { dailyBriefingEnabled: false } })
      .expect(200);

    const cancelledBriefing = await db.prisma.notificationOutbox.findUnique({
      where: { id: briefingRow1.id },
    });
    assert.equal(cancelledBriefing.state, 'CANCELLED');

    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({ settings: { dailyBriefingEnabled: true } })
      .expect(200);
    assert.equal(
      (await db.prisma.notificationOutbox.findUnique({ where: { id: briefingRow1.id } })).state,
      'QUEUED',
    );

    // Simulate an already-ACCEPTED briefing for today, disable, and re-enable -> must NOT replay or overwrite ACCEPTED.
    await db.prisma.notificationOutbox.update({
      where: { id: briefingRow1.id },
      data: { state: 'ACCEPTED', lastErrorCode: null },
    });
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({ settings: { dailyBriefingEnabled: false } })
      .expect(200);
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({ settings: { dailyBriefingEnabled: true, dailyBriefingTime: '16:00' } })
      .expect(200);

    const acceptedAfterReenable = await db.prisma.notificationOutbox.findMany({
      where: { userId: user.id, type: 'DAILY_BRIEFING' },
    });
    assert.equal(acceptedAfterReenable.length, 1);
    assert.equal(acceptedAfterReenable[0].state, 'ACCEPTED');

    // 3. Concurrent partial preference saves preserve unrelated settings & leave manual remindAt untouched.
    await Promise.all([
      request(app)
        .patch('/api/v1/me/preferences')
        .set('Cookie', cookie)
        .set('X-CSRF-Token', csrf)
        .send({ settings: { followUpInitialDays: 7 } })
        .expect(200),
      request(app)
        .patch('/api/v1/me/preferences')
        .set('Cookie', cookie)
        .set('X-CSRF-Token', csrf)
        .send({ settings: { postInterviewBusinessDays: 4 } })
        .expect(200),
    ]);

    const finalMe = await request(app).get('/api/v1/me').set('Cookie', cookie).expect(200);
    assert.equal(finalMe.body.user.settings.followUpInitialDays, 7);
    assert.equal(finalMe.body.user.settings.postInterviewBusinessDays, 4);

    const preservedManualTask = await db.prisma.actionTask.findUnique({
      where: { id: manualTask.id },
    });
    assert.equal(preservedManualTask.remindAt.toISOString(), '2026-12-20T12:00:00.000Z');
  },
);
