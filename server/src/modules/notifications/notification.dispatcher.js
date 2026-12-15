import { Prisma } from '../../generated/prisma/client.ts';
import { taskBucket } from '../tasks/task.policy.js';
import {
  evaluateOutboxBeforeDispatch,
  resolveGuardianPreferences,
} from './guardian.policy.js';
import { normalizeTelegramTransportResult } from './transport.contract.js';

const DEFAULT_LEASE_MS = 45_000;
const MAX_ATTEMPTS = 5;

/** Format bounded retry delay using exponential backoff capped at one hour. */
function computeBackoffMs(attempts) {
  return Math.min(3600_000, 30_000 * 2 ** Math.max(0, attempts));
}

/**
 * Claim the highest-priority due NotificationOutbox row atomically with lease fencing.
 */
export async function claimNextDueNotification(
  db,
  { userIds = null, excludeIds = [], leaseMs = DEFAULT_LEASE_MS, now = new Date() } = {},
) {
  const current = new Date(now);
  const leaseUntil = new Date(current.getTime() + leaseMs);
  const scopeUsers = Array.isArray(userIds) && userIds.length > 0;
  const hasExcludes = excludeIds.length > 0;

  return db.prisma.$transaction(async (tx) => {
    const userFilter = scopeUsers
      ? Prisma.sql`AND "userId" IN (${Prisma.join(userIds)})`
      : Prisma.empty;
    const excludeFilter = hasExcludes
      ? Prisma.sql`AND "id" NOT IN (${Prisma.join(excludeIds)})`
      : Prisma.empty;

    const candidates = await tx.$queryRaw`
      SELECT "id"
      FROM "NotificationOutbox"
      WHERE (
        ("state" = 'QUEUED' AND "scheduledAt" <= ${current} AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${current}))
        OR ("state" = 'FAILED' AND "nextAttemptAt" IS NOT NULL AND "nextAttemptAt" <= ${current})
        OR ("state" = 'SENDING' AND "leaseUntil" IS NOT NULL AND "leaseUntil" <= ${current})
      )
      ${userFilter}
      ${excludeFilter}
      ORDER BY
        CASE "priority"
          WHEN 'URGENT' THEN 0
          WHEN 'NORMAL' THEN 1
          ELSE 2
        END ASC,
        "scheduledAt" ASC,
        "createdAt" ASC,
        "id" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `;

    if (!candidates.length) {
      return null;
    }

    const row = await tx.notificationOutbox.update({
      where: { id: candidates[0].id },
      data: {
        state: 'SENDING',
        leaseUntil,
        fenceToken: { increment: 1 },
      },
    });

    return row;
  });
}

/**
 * Query aggregate outbox backlog counts and oldest due notification age for coverage/heartbeat telemetry.
 */
export async function getNotificationBacklogStats(db, { userIds = null, now = new Date() } = {}) {
  const scopeFilter = Array.isArray(userIds) && userIds.length > 0 ? { userId: { in: userIds } } : {};

  const [queuedCount, failedCount, deadLetterCount, oldestDue] = await Promise.all([
    db.prisma.notificationOutbox.count({ where: { ...scopeFilter, state: 'QUEUED' } }),
    db.prisma.notificationOutbox.count({ where: { ...scopeFilter, state: 'FAILED' } }),
    db.prisma.notificationOutbox.count({ where: { ...scopeFilter, state: 'DEAD_LETTER' } }),
    db.prisma.notificationOutbox.findFirst({
      where: {
        ...scopeFilter,
        OR: [
          { state: 'QUEUED', scheduledAt: { lte: now } },
          { state: 'FAILED', nextAttemptAt: { lte: now } },
        ],
      },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      select: { scheduledAt: true },
    }),
  ]);

  const oldestPendingAgeSec = oldestDue
    ? Math.max(0, Math.floor((new Date(now).getTime() - oldestDue.scheduledAt.getTime()) / 1000))
    : null;

  return {
    queuedCount,
    failedCount,
    deadLetterCount,
    oldestPendingAgeSec,
  };
}

/**
 * Create the fenced outbox dispatcher for due IN_APP and injectable Telegram deliveries.
 */
export function createNotificationDispatcher({ db, env, telegramTransport = null, logger = null }) {
  /** Load fresh owner, task/review, and Telegram binding context inside a short transaction. */
  async function loadPreDispatchContext(outbox) {
    return db.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: outbox.userId },
        select: { id: true, timezone: true, settings: true },
      });
      const task = outbox.taskId
        ? await tx.actionTask.findFirst({
            where: { id: outbox.taskId, userId: outbox.userId },
            include: {
              application: { select: { id: true, company: true, roleTitle: true, stage: true, archivedAt: true } },
              contact: { select: { id: true, noFollowUp: true } },
            },
          })
        : null;
      const reviewItem = outbox.reviewItemId
        ? await tx.reviewItem.findFirst({
            where: { id: outbox.reviewItemId, userId: outbox.userId },
          })
        : null;
      const binding = outbox.bindingId
        ? await tx.telegramBinding.findFirst({
            where: { id: outbox.bindingId, userId: outbox.userId },
            include: { connection: { select: { id: true, status: true, generation: true } } },
          })
        : null;
      const openGmailGap = await tx.coverageGap.findFirst({
        where: { userId: outbox.userId, sourceKey: 'GMAIL', state: 'OPEN' },
        select: { id: true },
      });

      const extraPayload = {};

      if (openGmailGap) {
        extraPayload.coverageWarning = true;
      }

      if (outbox.type === 'DAILY_BRIEFING') {
        const now = new Date();
        const openTasks = await tx.actionTask.findMany({
          where: { userId: outbox.userId, state: 'OPEN' },
          take: 100,
        });
        let overdueCount = 0;
        let dueTodayCount = 0;
        let confirmDetailsCount = 0;

        for (const row of openTasks) {
          if (row.type === 'CONFIRM_DETAILS') {
            confirmDetailsCount += 1;
          } else {
            const bucket = taskBucket(row, now);
            if (bucket === 'overdue') {
              overdueCount += 1;
            } else if (bucket === 'due') {
              dueTodayCount += 1;
            }
          }
        }

        const pendingReviewCount = await tx.reviewItem.count({
          where: { userId: outbox.userId, state: 'PENDING' },
        });

        extraPayload.summaryText = `Overdue: ${overdueCount}, Due today: ${dueTodayCount}, Confirm details: ${confirmDetailsCount}, Pending review: ${pendingReviewCount}.`;
      }

      return { user, task, reviewItem, binding, extraPayload };
    });
  }

  /** Persist a conditional fenced outcome only if this worker still holds the active fence & lease. */
  async function commitFencedUpdate(outbox, data, { currentNow = new Date() } = {}) {
    const result = await db.prisma.notificationOutbox.updateMany({
      where: {
        id: outbox.id,
        state: 'SENDING',
        fenceToken: outbox.fenceToken,
        leaseUntil: { gt: currentNow },
      },
      data,
    });

    return result.count === 1;
  }

  /** Drain up to `limit` due notifications cleanly within the reserved urgent tick budget. */
  async function processDueNotifications({
    userIds = null,
    limit = env?.MAX_NOTIFICATIONS_PER_TICK || 25,
    deadlineAt = Date.now() + 20_000,
    now = new Date(),
  } = {}) {
    const backlogBefore = await getNotificationBacklogStats(db, { userIds, now });
    const attemptedIds = [];
    let claimed = 0;
    let sent = 0;
    let failed = 0;
    let cancelled = 0;
    let deferred = 0;
    let deadLettered = 0;

    while (claimed < limit && Date.now() < deadlineAt) {
      const claimTime = new Date();
      const outbox = await claimNextDueNotification(db, {
        userIds,
        excludeIds: attemptedIds,
        now: claimTime,
      });

      if (!outbox) {
        break;
      }

      claimed += 1;
      attemptedIds.push(outbox.id);

      const { user, task, reviewItem, binding, extraPayload } = await loadPreDispatchContext(outbox);
      const enrichedOutbox =
        extraPayload && Object.keys(extraPayload).length > 0
          ? { ...outbox, payload: { ...(outbox.payload || {}), ...extraPayload } }
          : outbox;

      if (!user) {
        await commitFencedUpdate(
          outbox,
          { state: 'CANCELLED', leaseUntil: null, lastErrorCode: 'OWNER_NOT_FOUND' },
          { currentNow: new Date() },
        );
        cancelled += 1;
        continue;
      }

      const prefs = resolveGuardianPreferences(user.settings);
      const bindingActive = Boolean(
        binding &&
          binding.isActive &&
          !binding.blockedAt &&
          binding.connection?.status === 'CONNECTED' &&
          binding.connection.generation === outbox.bindingGeneration,
      );

      const decision = evaluateOutboxBeforeDispatch({
        outbox,
        task,
        reviewItem,
        application: task?.application || null,
        contact: task?.contact || null,
        userTimezone: user.timezone,
        prefs,
        bindingActive: outbox.channel === 'TELEGRAM' ? bindingActive : true,
        now: new Date(),
      });

      if (decision.action === 'CANCEL') {
        const committed = await commitFencedUpdate(
          outbox,
          { state: 'CANCELLED', leaseUntil: null, lastErrorCode: decision.reason },
          { currentNow: new Date() },
        );

        if (committed) {
          cancelled += 1;
        }
        continue;
      }

      if (decision.action === 'DEFER') {
        const committed = await commitFencedUpdate(
          outbox,
          {
            state: 'QUEUED',
            nextAttemptAt: decision.deferUntil,
            leaseUntil: null,
            lastErrorCode: decision.reason,
          },
          { currentNow: new Date() },
        );

        if (committed) {
          deferred += 1;
        }
        continue;
      }

      if (decision.action === 'CONVERT_OVERDUE') {
        await db.prisma.$transaction(async (tx) => {
          const canceled = await tx.notificationOutbox.updateMany({
            where: {
              id: outbox.id,
              state: 'SENDING',
              fenceToken: outbox.fenceToken,
              leaseUntil: { gt: new Date() },
            },
            data: { state: 'CANCELLED', leaseUntil: null, lastErrorCode: 'DEADLINE_PASSED' },
          });

          if (canceled.count !== 1) {
            return;
          }

          cancelled += 1;
          const overdueKey = `overdue:${task.id}:${task.generation}:${outbox.channel}`;
          const existingOverdue = await tx.notificationOutbox.findUnique({
            where: { userId_dedupKey: { userId: outbox.userId, dedupKey: overdueKey } },
            select: { id: true },
          });

          if (!existingOverdue) {
            await tx.notificationOutbox.create({
              data: {
                userId: outbox.userId,
                taskId: task.id,
                generation: task.generation,
                ...(outbox.bindingId
                  ? { bindingId: outbox.bindingId, bindingGeneration: outbox.bindingGeneration }
                  : {}),
                priority: 'URGENT',
                type: 'TASK_OVERDUE_SUMMARY',
                channel: outbox.channel,
                dedupKey: overdueKey,
                payload: { ...outbox.payload, overdue: true },
                scheduledAt: new Date(),
              },
            });
          }
        });
        continue;
      }

      if (outbox.channel === 'IN_APP') {
        const committed = await commitFencedUpdate(
          outbox,
          { state: 'ACCEPTED', leaseUntil: null, lastErrorCode: null },
          { currentNow: new Date() },
        );

        if (committed) {
          sent += 1;
        }
        continue;
      }

      if (outbox.channel !== 'TELEGRAM') {
        await commitFencedUpdate(
          outbox,
          { state: 'DEAD_LETTER', leaseUntil: null, lastErrorCode: 'UNSUPPORTED_CHANNEL' },
          { currentNow: new Date() },
        );
        deadLettered += 1;
        continue;
      }

      // Network transport runs strictly outside any open PostgreSQL transaction.
      let rawOutcome;

      try {
        if (!env?.TELEGRAM_ENABLED || typeof telegramTransport?.sendNotification !== 'function') {
          rawOutcome = { status: 'TRANSIENT_ERROR', errorCode: 'TELEGRAM_TRANSPORT_UNCONFIGURED' };
        } else {
          rawOutcome = await telegramTransport.sendNotification({
            outbox: enrichedOutbox,
            binding,
            user,
            task,
            reviewItem,
            application: task?.application || null,
            prefs,
          });
        }
      } catch (err) {
        logger?.warn(
          { outboxId: outbox.id, errorCode: err?.code || 'TELEGRAM_SEND_ERROR' },
          'Telegram delivery transport threw',
        );
        rawOutcome = {
          status: 'UNCERTAIN',
          errorCode: err?.code || 'DELIVERY_UNCERTAIN',
        };
      }

      const normalized = normalizeTelegramTransportResult(rawOutcome);
      const settleTime = new Date();
      const nextAttempts = outbox.attempts + 1;

      if (normalized.status === 'ACCEPTED') {
        const committed = await commitFencedUpdate(
          outbox,
          {
            state: 'ACCEPTED',
            providerMessageId: normalized.providerMessageId,
            lastErrorCode: null,
            leaseUntil: null,
          },
          { currentNow: settleTime },
        );

        if (committed) {
          sent += 1;
        }
        continue;
      }

      if (normalized.status === 'PERMANENT_BLOCKED') {
        await db.prisma.$transaction(async (tx) => {
          const updated = await tx.notificationOutbox.updateMany({
            where: {
              id: outbox.id,
              state: 'SENDING',
              fenceToken: outbox.fenceToken,
              leaseUntil: { gt: settleTime },
            },
            data: {
              state: 'DEAD_LETTER',
              attempts: nextAttempts,
              leaseUntil: null,
              lastErrorCode: normalized.errorCode,
            },
          });

          if (updated.count !== 1) {
            return;
          }

          deadLettered += 1;
          failed += 1;

          await tx.telegramBinding.updateMany({
            where: { id: binding.id, userId: outbox.userId, isActive: true },
            data: { isActive: false, blockedAt: settleTime },
          });
          await tx.integrationConnection.updateMany({
            where: {
              id: binding.connectionId,
              userId: outbox.userId,
              generation: binding.connection.generation,
            },
            data: {
              status: 'REVOKED',
              lastErrorCode: normalized.errorCode,
              generation: { increment: 1 },
            },
          });
          await tx.notificationOutbox.updateMany({
            where: {
              userId: outbox.userId,
              bindingId: binding.id,
              channel: 'TELEGRAM',
              state: { in: ['QUEUED', 'FAILED'] },
            },
            data: { state: 'CANCELLED', lastErrorCode: normalized.errorCode },
          });

          const existingGap = await tx.coverageGap.findFirst({
            where: {
              userId: outbox.userId,
              sourceKey: 'TELEGRAM',
              connectionId: binding.connectionId,
              state: 'OPEN',
            },
            select: { id: true },
          });

          if (!existingGap) {
            await tx.coverageGap.create({
              data: {
                userId: outbox.userId,
                sourceKey: 'TELEGRAM',
                connectionId: binding.connectionId,
                capability: 'DISABLED',
                observedFrom: settleTime,
                reason: normalized.errorCode,
                state: 'OPEN',
              },
            });
          }
        });
        continue;
      }

      const exhausted = nextAttempts >= MAX_ATTEMPTS;
      const delayMs =
        normalized.status === 'RATE_LIMITED'
          ? normalized.retryAfterSec * 1000
          : computeBackoffMs(outbox.attempts);

      const committed = await commitFencedUpdate(
        outbox,
        {
          state: exhausted ? 'DEAD_LETTER' : 'FAILED',
          attempts: nextAttempts,
          nextAttemptAt: exhausted ? null : new Date(settleTime.getTime() + delayMs),
          leaseUntil: null,
          lastErrorCode: normalized.errorCode,
        },
        { currentNow: settleTime },
      );

      if (committed) {
        failed += 1;
        if (exhausted) {
          deadLettered += 1;
        }
      }
    }

    return {
      claimed,
      sent,
      failed,
      cancelled,
      deferred,
      deadLettered,
      oldestNotificationDueSec: backlogBefore.oldestPendingAgeSec,
    };
  }

  return {
    processDueNotifications,
    claimNextDueNotification: (opts) => claimNextDueNotification(db, opts),
    getBacklogStats: (opts) => getNotificationBacklogStats(db, opts),
  };
}
