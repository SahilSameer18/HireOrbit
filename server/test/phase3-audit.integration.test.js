import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';

import { createDb } from '../src/shared/db.js';
import { createTelegramService } from '../src/modules/integrations/telegram/telegram.service.js';
import {
  computeBotActionExpiry,
  createTelegramCallbackHandler,
  mintBotActionCapability,
} from '../src/modules/integrations/telegram/telegram.callbacks.js';
import { createTaskService } from '../src/modules/tasks/task-management.service.js';
import {
  summarizeOpenTasks,
  createTask,
  applyTaskChanges,
} from '../src/modules/tasks/task.service.js';
import { createNotificationDispatcher } from '../src/modules/notifications/notification.dispatcher.js';
import { enqueueTaskNotifications } from '../src/modules/notifications/notification.intents.js';
import { ConflictError } from '../src/utils/errors.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('REQUIRE_DB_TESTS=1 requires DATABASE_URL');
}

test(
  'Phase 3 audit regressions preserve callback atomicity, delivery generations and truthful summaries',
  {
    skip: !hasDb && 'DATABASE_URL not set',
  },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID();
    const user = await db.prisma.user.create({
      data: {
        email: `phase3-audit-${suffix}@example.test`,
        passwordHash: 'synthetic',
        timezone: 'UTC',
        settings: { quietHoursStart: '00:00', quietHoursEnd: '00:00' },
      },
    });
    t.after(async () => {
      await db.prisma.user.delete({ where: { id: user.id } });
      await db.close();
    });
    const connection = await db.prisma.integrationConnection.create({
      data: { userId: user.id, kind: 'TELEGRAM', externalAccountKey: suffix, status: 'CONNECTED' },
    });
    const binding = await db.prisma.telegramBinding.create({
      data: {
        userId: user.id,
        connectionId: connection.id,
        chatId: suffix,
        telegramUserId: suffix,
      },
      include: { connection: true },
    });
    const application = await db.prisma.application.create({
      data: {
        userId: user.id,
        company: 'Synthetic',
        companyKey: suffix,
        roleTitle: 'Engineer',
        roleKey: suffix,
      },
    });
    const task = await db.prisma.actionTask.create({
      data: {
        userId: user.id,
        applicationId: application.id,
        type: 'COLD_FOLLOWUP',
        logicalKey: suffix,
        title: 'Follow up',
        timezone: 'UTC',
        policyKey: 'TEST',
      },
    });
    const env = {
      TELEGRAM_ENABLED: true,
      TELEGRAM_BOT_TOKEN: '123:synthetic-audit',
      MAX_NOTIFICATIONS_PER_TICK: 10,
    };
    let captureFails = true;
    let captures = 0;
    const callbackHandler = createTelegramCallbackHandler({
      taskService: createTaskService({ db }),
      reviewService: {},
      captureService: {
        async ingestInternal() {
          if (captureFails) {
            throw new ConflictError('Synthetic failure after the task mutation');
          }
          captures += 1;
        },
      },
    });

    /** Execute one synthetic capability through the same caller-owned transaction as webhook actions. */
    async function invoke(data, id) {
      return db.prisma.$transaction((tx) =>
        callbackHandler(tx, {
          userId: user.id,
          binding,
          chatId: suffix,
          callback: { id, data, message: { message_id: 1 } },
        }),
      );
    }

    /** Mint a capability against the initial task generation. */
    async function mint(actionType, arg = '') {
      return db.prisma.$transaction((tx) =>
        mintBotActionCapability(tx, {
          userId: user.id,
          bindingId: binding.id,
          bindingGeneration: connection.generation,
          actionType,
          targetId: task.id,
          expectedVersion: 1,
          arg,
        }),
      );
    }

    await t.test(
      'failed multi-step action rolls back task/audit writes before saving its rejection',
      async () => {
        const result = await invoke(await mint('MARK_SENT'), 'failed-send');
        assert.equal(result.disposition, 'CALLBACK_STALE_TARGET');
        const current = await db.prisma.actionTask.findUnique({ where: { id: task.id } });
        assert.equal(current.state, 'OPEN');
        assert.equal(current.generation, 1);
        assert.equal(await db.prisma.auditLog.count({ where: { userId: user.id } }), 0);
      },
    );

    await t.test('snooze duration is bound to the stored capability', async () => {
      const data = await mint('SNOZE_TASK', '2h');
      const result = await invoke(data.replace(/:2h$/, ':1d'), 'tampered-snooze');
      assert.equal(result.disposition, 'CALLBACK_FORBIDDEN_OR_MISSING');
      assert.equal(
        (await db.prisma.actionTask.findUnique({ where: { id: task.id } })).generation,
        1,
      );
      const expired = new Date('2026-01-01T00:00:00Z');
      assert.equal(computeBotActionExpiry({ validUntil: expired }).getTime(), expired.getTime());
    });

    await t.test(
      'different Mark Sent capabilities for one generation log at most one send',
      async () => {
        captureFails = false;
        const first = await mint('MARK_SENT');
        const second = await mint('MARK_SENT');
        assert.equal((await invoke(first, 'first-send')).disposition, 'CALLBACK_MARK_SENT');
        assert.equal((await invoke(second, 'second-send')).disposition, 'CALLBACK_STALE_TARGET');
        assert.equal(captures, 1);
      },
    );

    await t.test(
      'failed post-commit reply retains a durable safe fallback and duplicate updates do not redo the command',
      async () => {
        let commands = 0;
        const service = createTelegramService({
          db,
          env,
          commandHandler: async () => {
            commands += 1;
            return { disposition: 'COMMAND_STATUS', replyText: 'Synthetic private summary' };
          },
          telegramClient: { sendMessage: async () => ({ status: 'TRANSIENT_ERROR' }) },
        });
        const update = {
          update_id: 1,
          message: {
            from: { id: suffix, is_bot: false },
            chat: { id: suffix, type: 'private' },
            text: '/status',
          },
        };
        const results = await Promise.all([
          service.processWebhookUpdate({ update }),
          service.processWebhookUpdate({ update }),
        ]);
        assert.equal(commands, 1);
        assert.equal(results.filter((result) => result.duplicate).length, 1);
        const fallback = await db.prisma.notificationOutbox.findFirst({
          where: { userId: user.id, type: 'TELEGRAM_WEBHOOK_RESULT' },
        });
        assert.equal(fallback.state, 'QUEUED');
        assert.deepEqual(fallback.payload, { disposition: 'COMMAND_STATUS' });
        await db.prisma.notificationOutbox.update({
          where: { id: fallback.id },
          data: { state: 'CANCELLED' },
        });
      },
    );

    await t.test(
      'summary totals include all tasks beyond preview limits and policy warnings are actually enqueued',
      async () => {
        await db.prisma.actionTask.createMany({
          data: Array.from({ length: 105 }, (_, index) => ({
            userId: user.id,
            type: 'REPLY_REQUIRED',
            logicalKey: `${suffix}:${index}`,
            title: 'Synthetic',
            timezone: 'UTC',
            remindAt: new Date(Date.now() - 86_400_000),
            policyKey: 'TEST',
          })),
        });
        const summary = await summarizeOpenTasks(db.prisma, { userId: user.id });
        assert.equal(summary.overdue, 105);
        const interview = await db.prisma.actionTask.create({
          data: {
            userId: user.id,
            type: 'INTERVIEW',
            logicalKey: `${suffix}:interview`,
            title: 'Interview',
            timezone: 'UTC',
            policyKey: 'TEST',
            dueAt: new Date(Date.now() + 48 * 3600_000),
            remindAt: new Date(Date.now() + 1000),
          },
        });
        await db.prisma.$transaction((tx) => enqueueTaskNotifications(tx, interview));
        const warnings = await db.prisma.notificationOutbox.findMany({
          where: { taskId: interview.id, type: { contains: '_WARNING_' } },
        });
        assert.equal(warnings.length, 4);
        await db.prisma.notificationOutbox.updateMany({
          where: { userId: user.id },
          data: { state: 'CANCELLED' },
        });
      },
    );

    await t.test(
      'routine reminders use preferences and stop after two confirmed sends',
      async () => {
        await db.prisma.user.update({
          where: { id: user.id },
          data: {
            settings: {
              quietHoursStart: '00:00',
              quietHoursEnd: '00:00',
              followUpInitialDays: 3,
              followUpRepeatDays: 4,
            },
          },
        });
        await db.prisma.application.update({
          where: { id: application.id },
          data: { stage: 'OUTREACH_SENT' },
        });
        const initial = await db.prisma.$transaction((tx) =>
          createTask(tx, {
            userId: user.id,
            applicationId: application.id,
            occurredAt: '2026-12-15T12:00:00Z',
            intent: {
              type: 'COLD_FOLLOWUP',
              title: 'Follow up',
              logicalKey: `${suffix}:default`,
              timezone: 'UTC',
            },
          }),
        );
        assert.equal(initial.remindAt.toISOString(), '2026-12-18T09:00:00.000Z');
        const changes = {
          create: [],
          cancelAll: false,
          cancelIds: [],
          cancelTypes: ['COLD_FOLLOWUP'],
        };
        await db.prisma.$transaction((tx) =>
          applyTaskChanges(tx, {
            userId: user.id,
            applicationId: application.id,
            changes,
            event: {
              id: `${suffix}:send1`,
              kind: 'FOLLOWUP_SENT',
              occurredAt: '2026-12-18T12:00:00Z',
              timezone: 'UTC',
            },
          }),
        );
        const repeat = await db.prisma.actionTask.findFirst({
          where: { applicationId: application.id, state: 'OPEN', type: 'COLD_FOLLOWUP' },
        });
        assert.equal(repeat.remindAt.toISOString(), '2026-12-22T09:00:00.000Z');
        await db.prisma.applicationEvent.create({
          data: {
            userId: user.id,
            applicationId: application.id,
            eventType: 'FOLLOWUP_SENT',
            occurredAt: new Date('2026-12-18T12:00:00Z'),
          },
        });
        await db.prisma.$transaction((tx) =>
          applyTaskChanges(tx, {
            userId: user.id,
            applicationId: application.id,
            changes,
            event: {
              id: `${suffix}:send2`,
              kind: 'FOLLOWUP_SENT',
              occurredAt: '2026-12-22T12:00:00Z',
              timezone: 'UTC',
            },
          }),
        );
        assert.equal(
          await db.prisma.actionTask.count({
            where: { applicationId: application.id, state: 'OPEN', type: 'COLD_FOLLOWUP' },
          }),
          0,
        );
      },
    );

    await t.test(
      'completing an already-notified task queues a deliverable versioned correction',
      async () => {
        await db.prisma.notificationOutbox.updateMany({
          where: { userId: user.id, state: 'QUEUED' },
          data: { state: 'CANCELLED' },
        });
        const notified = await db.prisma.actionTask.create({
          data: {
            userId: user.id,
            type: 'PORTAL_CHECKIN',
            logicalKey: `${suffix}:notified`,
            title: 'Inspect portal',
            policyKey: 'TEST',
            timezone: 'UTC',
          },
        });
        await db.prisma.notificationOutbox.create({
          data: {
            userId: user.id,
            taskId: notified.id,
            generation: 1,
            bindingId: binding.id,
            bindingGeneration: connection.generation,
            channel: 'TELEGRAM',
            type: 'TASK_REMINDER',
            dedupKey: `${suffix}:accepted`,
            scheduledAt: new Date(),
            state: 'ACCEPTED',
          },
        });
        await createTaskService({ db }).act({
          userId: user.id,
          id: notified.id,
          action: 'done',
          expectedGeneration: 1,
        });
        const correction = await db.prisma.notificationOutbox.findFirst({
          where: { userId: user.id, type: 'TASK_CORRECTION' },
        });
        assert.equal(correction.payload.generation, 2);
        const dispatcher = createNotificationDispatcher({
          db,
          env,
          telegramTransport: {
            sendNotification: async () => ({
              status: 'ACCEPTED',
              providerMessageId: 'synthetic-correction',
            }),
          },
        });
        await dispatcher.processDueNotifications({ userIds: [user.id] });
        assert.equal(
          (await db.prisma.notificationOutbox.findUnique({ where: { id: correction.id } })).state,
          'ACCEPTED',
        );
      },
    );

    await t.test(
      'a blocked response from an old generation cannot revoke a re-paired binding',
      async () => {
        const row = await db.prisma.notificationOutbox.create({
          data: {
            userId: user.id,
            bindingId: binding.id,
            bindingGeneration: connection.generation,
            channel: 'TELEGRAM',
            type: 'TASK_REMINDER',
            dedupKey: `${suffix}:race`,
            scheduledAt: new Date(),
          },
        });
        const dispatcher = createNotificationDispatcher({
          db,
          env,
          telegramTransport: {
            async sendNotification() {
              await db.prisma.integrationConnection.update({
                where: { id: connection.id },
                data: { generation: { increment: 1 } },
              });
              return { status: 'PERMANENT_BLOCKED', errorCode: 'TELEGRAM_BOT_BLOCKED' };
            },
          },
        });
        await dispatcher.processDueNotifications({ userIds: [user.id], limit: 1 });
        assert.equal(
          (await db.prisma.integrationConnection.findUnique({ where: { id: connection.id } }))
            .status,
          'CONNECTED',
        );
        assert.equal(
          (await db.prisma.telegramBinding.findUnique({ where: { id: binding.id } })).isActive,
          true,
        );
        assert.notEqual(
          (await db.prisma.notificationOutbox.findUnique({ where: { id: row.id } })).state,
          'DEAD_LETTER',
        );
        assert.equal(await db.prisma.coverageGap.count({ where: { userId: user.id } }), 0);
        assert.equal(await dispatcher.claimNextDueNotification({ userIds: [] }), null);
      },
    );
  },
);
