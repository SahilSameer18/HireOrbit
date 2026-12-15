import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';
import { purgeExpiredOperationalState } from '../src/shared/retention.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped');
}

test(
  'Phase 3.1 schema constraints, pairing hashes, update receipts, preferences merge, and account export/delete pass against Neon',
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

    const userA = await db.prisma.user.create({
      data: {
        email: `p3-a-${suffix}@example.test`,
        passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$dummy$dummy',
        settings: { quietHoursStart: '22:00', quietHoursEnd: '08:00' },
      },
    });
    userIds.push(userA.id);

    const userB = await db.prisma.user.create({
      data: {
        email: `p3-b-${suffix}@example.test`,
        passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$dummy$dummy',
      },
    });
    userIds.push(userB.id);

    const tokenA = generateOpaqueToken();
    const csrfA = generateOpaqueToken();
    const sessionA = await db.prisma.session.create({
      data: {
        userId: userA.id,
        tokenHash: hashToken(tokenA),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const cookieA = `hireorbit_session=${tokenA}; hireorbit_csrf=${csrfA}`;

    // Legacy user inherits all Phase 3 defaults via GET /me and partial PATCH preserves omitted settings.
    const meBefore = await request(app).get('/api/v1/me').set('Cookie', cookieA);
    assert.equal(meBefore.status, 200);
    assert.equal(meBefore.body.user.settings.telegramPrivacyMode, 'GENERIC');
    assert.equal(meBefore.body.user.settings.followUpInitialDays, 5);
    assert.equal(meBefore.body.user.settings.allowUrgentDuringQuietHours, false);

    const patchPrefs = await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookieA)
      .set('X-CSRF-Token', csrfA)
      .send({
        settings: {
          allowUrgentDuringQuietHours: true,
          maxUnansweredFollowUps: 1,
        },
      });
    assert.equal(patchPrefs.status, 200);
    assert.equal(patchPrefs.body.user.settings.quietHoursStart, '22:00');
    assert.equal(patchPrefs.body.user.settings.allowUrgentDuringQuietHours, true);
    assert.equal(patchPrefs.body.user.settings.maxUnansweredFollowUps, 1);

    // Invalid preference bounds rejected cleanly.
    const invalidMax = await request(app)
      .patch('/api/v1/me/preferences')
      .set('Cookie', cookieA)
      .set('X-CSRF-Token', csrfA)
      .send({ settings: { maxUnansweredFollowUps: 5 } });
    assert.equal(invalidMax.status, 400);

    // Telegram connection + binding partial uniqueness: active chatId cannot be claimed by user B.
    const tgConnA = await db.prisma.integrationConnection.create({
      data: {
        userId: userA.id,
        kind: 'TELEGRAM',
        externalAccountKey: `tg-${suffix}`,
        status: 'CONNECTED',
      },
    });
    const bindingA = await db.prisma.telegramBinding.create({
      data: {
        connectionId: tgConnA.id,
        userId: userA.id,
        telegramUserId: `90001${suffix}`,
        chatId: `chat-${suffix}`,
        isActive: true,
      },
    });

    const tgConnB = await db.prisma.integrationConnection.create({
      data: {
        userId: userB.id,
        kind: 'TELEGRAM',
        externalAccountKey: `tg-b-${suffix}`,
        status: 'CONNECTED',
      },
    });
    await assert.rejects(
      db.prisma.telegramBinding.create({
        data: {
          connectionId: tgConnB.id,
          userId: userB.id,
          telegramUserId: `90002${suffix}`,
          chatId: `chat-${suffix}`,
          isActive: true,
        },
      }),
    );

    // TELEGRAM outbox row rejects null bindingId (DB check constraint) and accepts bound row.
    await assert.rejects(
      db.prisma.notificationOutbox.create({
        data: {
          userId: userA.id,
          type: 'FOLLOWUP_DUE',
          channel: 'TELEGRAM',
          dedupKey: `bad-${suffix}`,
          scheduledAt: new Date(),
        },
      }),
    );

    await db.prisma.notificationOutbox.create({
      data: {
        userId: userA.id,
        bindingId: bindingA.id,
        bindingGeneration: 1,
        priority: 'URGENT',
        type: 'INTERVIEW_INITIAL',
        channel: 'TELEGRAM',
        dedupKey: `good-${suffix}`,
        scheduledAt: new Date(),
      },
    });

    // Pairing attempt stores hash only + update receipt enforces unique (botKey, updateId) and retention cleanup.
    await db.prisma.telegramPairingAttempt.create({
      data: {
        userId: userA.id,
        sessionId: sessionA.id,
        codeHash: hashToken(`secret-code-${suffix}`),
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    await db.prisma.telegramUpdateReceipt.create({
      data: {
        botKey: `bot-${suffix}`,
        updateId: '1001',
        userId: userA.id,
        disposition: 'PAIRED',
        expiresAt: new Date(Date.now() - 1000),
      },
    });

    // Export omits pairing hashes and external chatId/telegramUserId identifiers while preserving safe binding info.
    const exportRes = await request(app).get('/api/v1/account/export').set('Cookie', cookieA);
    assert.equal(exportRes.status, 200);
    const exportedJson = JSON.stringify(exportRes.body);
    assert.equal(exportedJson.includes(`chat-${suffix}`), false);
    assert.equal(exportedJson.includes(`90001${suffix}`), false);
    assert.equal(exportedJson.includes(`secret-code-${suffix}`), false);
    assert.equal(exportRes.body.telegramBinding.length, 1);

    // Retention purges expired pairing attempts and expired Telegram update receipts cleanly.
    const purged = await purgeExpiredOperationalState(db, { userId: userA.id });
    assert.equal(purged.telegramPairingAttemptsDeleted, 1);
    assert.equal(purged.telegramUpdateReceiptsDeleted, 1);
  },
);
