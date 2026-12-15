import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { signSchedulerTick } from '../src/jobs/tick.auth.js';
import { createTelegramClient } from '../src/modules/integrations/telegram/telegram.client.js';
import { generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';
import { purgeExpiredOperationalState } from '../src/shared/retention.js';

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
  'Phase 3.4 bot commands, replay-safe inline callbacks, /sync cooldown, and daily briefings pass on Neon',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID().slice(0, 8);
    const schedulerSecret = crypto.randomBytes(32).toString('hex');
    const webhookSecret = `tg_secret_${crypto.randomBytes(20).toString('hex')}`;
    const userIds = [];
    const noncesUsed = [];
    const heartbeatKey = `test-p34-${suffix}`;
    const sentMessages = [];
    const callbackAnswers = [];
    const markupEdits = [];
    let msgSeq = 500;

    const fakeFetch = async (url, init) => {
      const parsedUrl = new URL(url);
      const method = parsedUrl.pathname.split('/').pop();
      const body = init?.body ? JSON.parse(init.body) : {};

      if (method === 'sendMessage') {
        msgSeq += 1;
        sentMessages.push({
          messageId: msgSeq,
          chatId: String(body.chat_id),
          text: body.text,
          replyMarkup: body.reply_markup || null,
        });
        return new Response(JSON.stringify({ ok: true, result: { message_id: msgSeq } }), { status: 200 });
      }

      if (method === 'answerCallbackQuery') {
        callbackAnswers.push({ callbackQueryId: body.callback_query_id, text: body.text, showAlert: body.show_alert });
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }

      if (method === 'editMessageReplyMarkup') {
        markupEdits.push({ chatId: String(body.chat_id), messageId: body.message_id });
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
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
      GMAIL_ENABLED: 'true',
      GOOGLE_CLIENT_ID: 'fake-client-id',
      GOOGLE_CLIENT_SECRET: 'fake-client-secret',
      GOOGLE_REDIRECT_URI: 'https://hireorbit.example.test/api/v1/integrations/gmail/callback',
      TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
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

    const owner = await seedAuthedUser(db, userIds, {
      email: `p34-owner-${suffix}@example.test`,
      timezone: 'UTC',
      settings: {
        quietHoursStart: '00:00',
        quietHoursEnd: '00:00',
        dailyBriefingEnabled: true,
        dailyBriefingTime: '00:01',
        telegramPrivacyMode: 'MINIMAL_DETAILS',
      },
    });
    const otherOwner = await seedAuthedUser(db, userIds, {
      email: `p34-other-${suffix}@example.test`,
      timezone: 'UTC',
      settings: {
        dailyBriefingEnabled: false,
      },
    });

    // Pair Owner via /pair + /start webhook.
    const pairRes = await request(app)
      .post('/api/v1/integrations/telegram/pair')
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrf)
      .send({})
      .expect(201);

    let updateSeq = 7000;
    const sendWebhook = (payload) => {
      updateSeq += 1;
      return request(app)
        .post('/api/v1/webhooks/telegram')
        .set('x-telegram-bot-api-secret-token', webhookSecret)
        .send({ update_id: updateSeq, ...payload });
    };

    await sendWebhook({
      message: {
        message_id: 1,
        from: { id: 8100, is_bot: false },
        chat: { id: 8100, type: 'private' },
        text: pairRes.body.startCommand,
      },
    }).expect(200);

    // Seed an application with an urgent upcoming interview, a follow-up task, a non-terminal review, and a terminal OFFER review.
    const dueInterview = new Date(Date.now() + 90 * 60 * 1000).toISOString();
    const interviewCapture = await request(app)
      .post('/api/v1/capture')
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrf)
      .send({
        schemaVersion: 1,
        captureId: crypto.randomUUID(),
        captureSource: 'MANUAL',
        channel: 'CAREERS_PAGE',
        kind: 'INTERVIEW_INVITED',
        occurredAt: new Date().toISOString(),
        fields: { company: 'Apex Labs', roleTitle: 'Backend Engineer' },
        timing: {
          confirmed: true,
          timezone: 'UTC',
          dueAt: dueInterview,
          remindAt: new Date(Date.now() - 2000).toISOString(),
        },
        evidence: { type: 'USER_CONFIRMED' },
      })
      .expect(201);

    const followupCapture = await request(app)
      .post('/api/v1/capture')
      .set('Cookie', owner.cookie)
      .set('x-csrf-token', owner.csrf)
      .send({
        schemaVersion: 1,
        captureId: crypto.randomUUID(),
        captureSource: 'MANUAL',
        channel: 'COLD_EMAIL',
        kind: 'OUTREACH_SENT',
        occurredAt: new Date().toISOString(),
        fields: { company: 'Orbit Cloud', roleTitle: 'SRE' },
        timing: {
          confirmed: true,
          timezone: 'UTC',
          remindAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        },
        evidence: { type: 'USER_CONFIRMED' },
      })
      .expect(201);

    // Non-terminal review (from shadow rule) + terminal OFFER review (must stay web-only).
    const simpleCaptureUuid = crypto.randomUUID();
    const simpleCap = await db.prisma.captureEvent.create({
      data: {
        userId: owner.user.id,
        captureId: simpleCaptureUuid,
        captureSource: 'EXTENSION',
        channel: 'CAREERS_PAGE',
        kind: 'APPLICATION_CONFIRMED',
        occurredAt: new Date(),
        normalizedFields: {
          envelope: {
            schemaVersion: 1,
            captureId: simpleCaptureUuid,
            captureSource: 'EXTENSION',
            channel: 'CAREERS_PAGE',
            kind: 'APPLICATION_CONFIRMED',
            occurredAt: new Date().toISOString(),
            fields: { company: 'Linearity', roleTitle: 'Platform Dev' },
            evidence: { type: 'RULE_EXTRACTED', ruleKey: 'test', ruleVersion: 1, ruleState: 'SHADOW' },
          },
        },
        evidenceClass: 'RULE_EXTRACTED',
        state: 'NEEDS_REVIEW',
      },
    });
    await db.prisma.sourceReceipt.create({
      data: {
        userId: owner.user.id,
        sourceKey: 'EXTENSION:manual',
        externalEventKey: simpleCaptureUuid,
        disposition: 'NEEDS_REVIEW',
        expiryAt: new Date(Date.now() + 86_400_000),
      },
    });
    const simpleReview = await db.prisma.reviewItem.create({
      data: {
        userId: owner.user.id,
        captureEventId: simpleCap.id,
        candidates: [],
        proposedChanges: {
          kind: 'APPLICATION_CONFIRMED',
          fields: { company: 'Linearity', roleTitle: 'Platform Dev' },
        },
        reason: 'RULE_IN_SHADOW_OR_DISABLED',
        priority: 'NORMAL',
      },
    });

    const offerCap = await db.prisma.captureEvent.create({
      data: {
        userId: owner.user.id,
        captureId: crypto.randomUUID(),
        captureSource: 'MANUAL',
        channel: 'COLD_EMAIL',
        kind: 'OFFER_RECEIVED',
        occurredAt: new Date(),
        normalizedFields: {
          envelope: {
            schemaVersion: 1,
            captureId: crypto.randomUUID(),
            captureSource: 'MANUAL',
            channel: 'COLD_EMAIL',
            kind: 'OFFER_RECEIVED',
            occurredAt: new Date().toISOString(),
            fields: { company: 'GoldmanCo', roleTitle: 'Staff Dev' },
            evidence: { type: 'USER_CONFIRMED' },
          },
        },
        evidenceClass: 'USER_CONFIRMED',
        state: 'NEEDS_REVIEW',
      },
    });
    await db.prisma.reviewItem.create({
      data: {
        userId: owner.user.id,
        captureEventId: offerCap.id,
        candidates: [],
        proposedChanges: {
          kind: 'OFFER_RECEIVED',
          fields: { company: 'GoldmanCo', roleTitle: 'Staff Dev' },
        },
        reason: 'USER_CONFIRMATION_REQUIRED',
        priority: 'URGENT',
      },
    });

    // Run scheduler tick -> queues opt-in daily briefing for owner (not otherOwner) and dispatches urgent alert + briefing with BotAction buttons.
    const nonce1 = `p34-tick-one-${suffix}`;
    const nonce2 = `p34-tick-two-${suffix}`;
    noncesUsed.push(nonce1, nonce2);

    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(signedTickHeaders(schedulerSecret, nonce1))
      .send({})
      .expect(200);

    // Re-run tick -> daily briefing must not duplicate for same local calendar date.
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(signedTickHeaders(schedulerSecret, nonce2))
      .send({})
      .expect(200);

    const ownerBriefings = await db.prisma.notificationOutbox.findMany({
      where: { userId: owner.user.id, type: 'DAILY_BRIEFING' },
    });
    const otherBriefings = await db.prisma.notificationOutbox.findMany({
      where: { userId: otherOwner.user.id, type: 'DAILY_BRIEFING' },
    });
    assert.equal(ownerBriefings.length, 2); // 1 IN_APP + 1 TELEGRAM
    assert.equal(otherBriefings.length, 0);
    assert.ok(sentMessages.some((m) => /Daily Briefing/i.test(m.text) && /Due today/i.test(m.text)));

    // Exercise /help, /status, /followups, /interviews, /today, /review commands.
    for (const cmd of ['/help', '/status', '/followups', '/interviews', '/today']) {
      await sendWebhook({
        message: {
          message_id: updateSeq,
          from: { id: 8100, is_bot: false },
          chat: { id: 8100, type: 'private' },
          text: cmd,
        },
      }).expect((res) => assert.equal(res.status, 200, `Command ${cmd}: ${JSON.stringify(res.body)}`));
    }

    const followupsMsg = sentMessages.find((m) => /Follow-ups & Replies/i.test(m.text));
    assert.match(followupsMsg.text, /Gmail is disconnected/i);
    assert.match(sentMessages.find((m) => /Upcoming Interviews/i.test(m.text)).text, /Apex Labs/);

    // Tap Snooze +2h on the interview alert; ensure dueAt stays intact & generation increments cleanly.
    const interviewAlertMsg = sentMessages.find((m) => /Apex Labs/.test(m.text) && m.replyMarkup?.inline_keyboard);
    assert.ok(interviewAlertMsg);
    const snoozeBtn = interviewAlertMsg.replyMarkup.inline_keyboard[0].find((b) =>
      b.text.includes('Snooze'),
    );
    assert.ok(snoozeBtn?.callback_data);

    await sendWebhook({
      callback_query: {
        id: 'cb-snooze-1',
        from: { id: 8100, is_bot: false },
        data: snoozeBtn.callback_data,
        message: { message_id: interviewAlertMsg.messageId, chat: { id: 8100, type: 'private' } },
      },
    }).expect(200);

    const updatedInterviewTask = await db.prisma.actionTask.findFirst({
      where: { applicationId: interviewCapture.body.applicationId, userId: owner.user.id },
    });
    assert.equal(updatedInterviewTask.generation, 2);
    assert.equal(updatedInterviewTask.dueAt.toISOString(), dueInterview);
    assert.match(callbackAnswers[callbackAnswers.length - 1].text, /Snoozed/i);
    assert.equal(markupEdits.length, 1);

    // Replay same callback button -> idempotent reply without incrementing generation again.
    await sendWebhook({
      callback_query: {
        id: 'cb-snooze-replay',
        from: { id: 8100, is_bot: false },
        data: snoozeBtn.callback_data,
        message: { message_id: interviewAlertMsg.messageId, chat: { id: 8100, type: 'private' } },
      },
    }).expect(200);
    const afterReplayTask = await db.prisma.actionTask.findUnique({
      where: { id: updatedInterviewTask.id },
    });
    assert.equal(afterReplayTask.generation, 2);

    // Trigger /review with terminal OFFER item vs simple item: OFFER must NOT produce Confirm/Ignore callback buttons.
    await db.prisma.reviewItem.update({
      where: { id: simpleReview.id },
      data: { priority: 'URGENT', createdAt: new Date(Date.now() - 600_000) },
    });
    const reviewCmdCountBefore = sentMessages.length;
    await sendWebhook({
      message: {
        message_id: updateSeq,
        from: { id: 8100, is_bot: false },
        chat: { id: 8100, type: 'private' },
        text: '/review',
      },
    }).expect(200);

    const reviewMsg = sentMessages[reviewCmdCountBefore];
    assert.match(reviewMsg.text, /GoldmanCo.*\[Web review required\]/);
    const confirmBtn = reviewMsg.replyMarkup.inline_keyboard[0].find((b) => b.text === 'Confirm');
    assert.ok(confirmBtn);

    await sendWebhook({
      callback_query: {
        id: 'cb-confirm-review',
        from: { id: 8100, is_bot: false },
        data: confirmBtn.callback_data,
        message: { message_id: reviewMsg.messageId, chat: { id: 8100, type: 'private' } },
      },
    }).expect(200);

    const resolvedReview = await db.prisma.reviewItem.findUnique({ where: { id: simpleReview.id } });
    assert.equal(resolvedReview.state, 'APPROVED');

    // Now /review only has OFFER_RECEIVED left -> zero Confirm/Ignore callback buttons emitted.
    const offerReviewStart = sentMessages.length;
    await sendWebhook({
      message: {
        message_id: updateSeq,
        from: { id: 8100, is_bot: false },
        chat: { id: 8100, type: 'private' },
        text: '/review',
      },
    }).expect(200);
    const offerReviewMsg = sentMessages[offerReviewStart];
    const hasCallbackButtons = (offerReviewMsg.replyMarkup?.inline_keyboard || [])
      .flat()
      .some((btn) => Boolean(btn.callback_data));
    assert.equal(hasCallbackButtons, false);

    // Mint direct MARK_SENT capability on the follow-up task and confirm MARK_SENT logs FOLLOWUP_SENT causally.
    const followupTask = await db.prisma.actionTask.findFirst({
      where: { applicationId: followupCapture.body.applicationId, userId: owner.user.id },
    });
    const binding = await db.prisma.telegramBinding.findFirst({
      where: { userId: owner.user.id, isActive: true },
      include: { connection: true },
    });
    const markSentRawToken = generateOpaqueToken(18);
    await db.prisma.botAction.create({
      data: {
        userId: owner.user.id,
        bindingId: binding.id,
        bindingGeneration: binding.connection.generation,
        tokenHash: hashToken(markSentRawToken),
        actionType: 'MARK_SENT',
        targetId: followupTask.id,
        expectedVersion: followupTask.generation,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await sendWebhook({
      callback_query: {
        id: 'cb-mark-sent',
        from: { id: 8100, is_bot: false },
        data: `hb1:${markSentRawToken}`,
        message: { message_id: 999, chat: { id: 8100, type: 'private' } },
      },
    }).expect(200);

    const followupEvents = await db.prisma.applicationEvent.findMany({
      where: { applicationId: followupCapture.body.applicationId, eventType: 'FOLLOWUP_SENT' },
    });
    assert.equal(followupEvents.length, 1);

    // Snoozing a task near its deadline past dueAt warns SNOZE_PAST_DUE while preserving dueAt untouched.
    const nearDeadlineDue = new Date(Date.now() + 30 * 60 * 1000);
    await db.prisma.actionTask.update({
      where: { id: updatedInterviewTask.id },
      data: { dueAt: nearDeadlineDue },
    });
    const pastDueToken = generateOpaqueToken(18);
    await db.prisma.botAction.create({
      data: {
        userId: owner.user.id,
        bindingId: binding.id,
        bindingGeneration: binding.connection.generation,
        tokenHash: hashToken(`${pastDueToken}:2h`),
        actionType: 'SNOZE_TASK',
        targetId: updatedInterviewTask.id,
        expectedVersion: updatedInterviewTask.generation,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await sendWebhook({
      callback_query: {
        id: 'cb-snooze-past-due',
        from: { id: 8100, is_bot: false },
        data: `hb1:${pastDueToken}:2h`,
        message: { message_id: 998, chat: { id: 8100, type: 'private' } },
      },
    }).expect(200);
    assert.match(callbackAnswers[callbackAnswers.length - 1].text, /past the deadline/i);
    const preservedDueTask = await db.prisma.actionTask.findUnique({
      where: { id: updatedInterviewTask.id },
    });
    assert.equal(preservedDueTask.dueAt.toISOString(), nearDeadlineDue.toISOString());

    // MARK_SENT blocked cleanly if linked contact opted out.
    const optOutContact = await db.prisma.contact.create({
      data: { userId: owner.user.id, name: 'Opt Out', noFollowUp: true },
    });
    const optOutTask = await db.prisma.actionTask.create({
      data: {
        userId: owner.user.id,
        applicationId: interviewCapture.body.applicationId,
        contactId: optOutContact.id,
        type: 'COLD_FOLLOWUP',
        logicalKey: `optout-${suffix}`,
        title: 'Cold follow-up',
        policyKey: 'MANUAL_V1',
        timezone: 'UTC',
      },
    });
    const optOutToken = generateOpaqueToken(18);
    await db.prisma.botAction.create({
      data: {
        userId: owner.user.id,
        bindingId: binding.id,
        bindingGeneration: binding.connection.generation,
        tokenHash: hashToken(optOutToken),
        actionType: 'MARK_SENT',
        targetId: optOutTask.id,
        expectedVersion: optOutTask.generation,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await sendWebhook({
      callback_query: {
        id: 'cb-mark-sent-optout',
        from: { id: 8100, is_bot: false },
        data: `hb1:${optOutToken}`,
        message: { message_id: 997, chat: { id: 8100, type: 'private' } },
      },
    }).expect(200);
    const optOutBotAction = await db.prisma.botAction.findUnique({
      where: { tokenHash: hashToken(optOutToken) },
    });
    assert.equal(optOutBotAction.outcomeCode, 'TERMINAL_BLOCKED');

    // Connect Gmail and verify /sync enqueues once then enforces 5m cooldown.
    const gmailConn = await db.prisma.integrationConnection.create({
      data: {
        userId: owner.user.id,
        kind: 'GMAIL',
        externalAccountKey: `gmail-${suffix}@example.test`,
        status: 'CONNECTED',
        lastSuccessAt: new Date(),
      },
    });
    await db.prisma.gmailConnection.create({
      data: { connectionId: gmailConn.id, userId: owner.user.id },
    });

    const syncBefore = sentMessages.length;
    await sendWebhook({
      message: {
        message_id: updateSeq,
        from: { id: 8100, is_bot: false },
        chat: { id: 8100, type: 'private' },
        text: '/sync',
      },
    }).expect(200);
    await sendWebhook({
      message: {
        message_id: updateSeq,
        from: { id: 8100, is_bot: false },
        chat: { id: 8100, type: 'private' },
        text: '/sync',
      },
    }).expect(200);
    assert.match(sentMessages[syncBefore].text, /Gmail sync queued/i);
    assert.match(sentMessages[syncBefore + 1].text, /Wait a few minutes/i);

    // Verify expired BotAction retention cleanup without touching fresh capabilities.
    const expiredAction = await db.prisma.botAction.create({
      data: {
        userId: owner.user.id,
        bindingId: binding.id,
        bindingGeneration: binding.connection.generation,
        tokenHash: hashToken(generateOpaqueToken(18)),
        actionType: 'SKIP_TASK',
        targetId: updatedInterviewTask.id,
        expectedVersion: updatedInterviewTask.generation,
        expiresAt: new Date(Date.now() - 8 * 86_400_000),
      },
    });
    const purged = await purgeExpiredOperationalState(db, { userId: owner.user.id });
    assert.ok(purged.botActionsDeleted >= 1);
    const remainingExpired = await db.prisma.botAction.findUnique({ where: { id: expiredAction.id } });
    assert.equal(remainingExpired, null);
  },
);
