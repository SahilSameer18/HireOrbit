import {
  computeDailyBriefingSchedule,
  computeTaskNotificationPlan,
  isInQuietHours,
  nextQuietHoursExit,
  resolveGuardianPreferences,
} from './guardian.policy.js';
import { withOwnerTransaction } from '../../shared/transaction.js';

const URGENT_TASK_TYPES = new Set([
  'INTERVIEW',
  'ASSESSMENT_DEADLINE',
  'OFFER_DECISION',
  'OFFER_DEADLINE',
  'CONFIRM_DETAILS',
  'REPLY_REQUIRED',
]);

/**
 * Determine notification dispatch priority from task semantics.
 */
export function deriveTaskNotificationPriority(taskType) {
  return URGENT_TASK_TYPES.has(taskType) ? 'URGENT' : 'NORMAL';
}

/**
 * Lookup the owner's active Telegram binding inside the current transaction if paired.
 */
async function findActiveTelegramBinding(tx, userId) {
  return tx.telegramBinding.findFirst({
    where: {
      userId,
      isActive: true,
      blockedAt: null,
      connection: { status: 'CONNECTED' },
    },
    select: {
      id: true,
      connection: { select: { generation: true } },
    },
  });
}

/**
 * Create a single outbox row idempotently when the owner's (userId, dedupKey) pair does not exist yet.
 */
async function createOutboxIfAbsent(tx, data) {
  const existing = await tx.notificationOutbox.findUnique({
    where: {
      userId_dedupKey: {
        userId: data.userId,
        dedupKey: data.dedupKey,
      },
    },
    select: { id: true },
  });

  if (existing) {
    return existing;
  }

  return tx.notificationOutbox.create({ data });
}

/**
 * Queue IN_APP and (when actively paired) TELEGRAM intents atomically with a task generation.
 */
export async function enqueueTaskNotifications(tx, task) {
  if (!task || task.state !== 'OPEN') {
    return;
  }

  const user = await tx.user.findUnique({
    where: { id: task.userId },
    select: { settings: true, timezone: true },
  });
  const prefs = resolveGuardianPreferences(user?.settings);
  const priority = deriveTaskNotificationPriority(task.type);
  const type = 'TASK_REMINDER';
  const payload = {
    applicationId: task.applicationId,
    taskId: task.id,
    taskType: task.type,
    privacyMode: prefs.telegramPrivacyMode,
  };

  if (task.remindAt) {
    await createOutboxIfAbsent(tx, {
      userId: task.userId,
      taskId: task.id,
      generation: task.generation,
      priority,
      type,
      channel: 'IN_APP',
      dedupKey: `task:${task.id}:${task.generation}`,
      payload,
      scheduledAt: task.remindAt,
    });
  }

  const binding = await findActiveTelegramBinding(tx, task.userId);

  if (binding && task.remindAt) {
    await createOutboxIfAbsent(tx, {
      userId: task.userId,
      taskId: task.id,
      generation: task.generation,
      bindingId: binding.id,
      bindingGeneration: binding.connection.generation,
      priority,
      type,
      channel: 'TELEGRAM',
      dedupKey: `task:${task.id}:${task.generation}:tg`,
      payload,
      scheduledAt: task.remindAt,
    });
  }

  // Wire the policy's deadline warnings/nudges into durable intents; a primary explicit
  // reminder replaces the initial alert, while snooze suppresses warnings before its chosen time.
  if (
    [
      'INTERVIEW',
      'ASSESSMENT_DEADLINE',
      'OFFER_DEADLINE',
      'OFFER_DECISION',
      'REPLY_REQUIRED',
      'CONFIRM_DETAILS',
    ].includes(task.type)
  ) {
    const plan = computeTaskNotificationPlan({ task, prefs, timezone: user?.timezone });
    for (const alert of plan.alerts) {
      const secondary = alert.kind.includes('_WARNING_') || alert.kind.endsWith('_NUDGE');
      if (task.remindAt && (!secondary || alert.scheduledAt <= task.remindAt)) {
        continue;
      }

      for (const channel of ['IN_APP', ...(binding ? ['TELEGRAM'] : [])]) {
        await createOutboxIfAbsent(tx, {
          userId: task.userId,
          taskId: task.id,
          generation: task.generation,
          ...(channel === 'TELEGRAM'
            ? { bindingId: binding.id, bindingGeneration: binding.connection.generation }
            : {}),
          priority: alert.priority,
          type: alert.kind,
          channel,
          payload,
          dedupKey: `guardian:${task.id}:${task.generation}:${alert.kind}:${channel}`,
          scheduledAt: alert.scheduledAt,
        });
      }
    }
  }
}

/**
 * Queue IN_APP and (when actively paired) TELEGRAM urgent review notifications inside the capture/undo tx.
 */
export async function enqueueReviewNotifications(
  tx,
  review,
  { dedupSuffix = '', now = new Date() } = {},
) {
  const baseKey = `review:${review.id}${dedupSuffix}`;
  const payload = { reviewId: review.id };

  await createOutboxIfAbsent(tx, {
    userId: review.userId,
    reviewItemId: review.id,
    reviewVersion: review.version,
    priority: 'URGENT',
    type: 'REVIEW_REQUIRED',
    channel: 'IN_APP',
    dedupKey: baseKey,
    payload,
    scheduledAt: now,
  });

  const binding = await findActiveTelegramBinding(tx, review.userId);

  if (binding) {
    await createOutboxIfAbsent(tx, {
      userId: review.userId,
      reviewItemId: review.id,
      reviewVersion: review.version,
      bindingId: binding.id,
      bindingGeneration: binding.connection.generation,
      priority: 'URGENT',
      type: 'REVIEW_REQUIRED',
      channel: 'TELEGRAM',
      dedupKey: `${baseKey}:tg`,
      payload,
      scheduledAt: now,
    });
  }
}

/** Queue one correction per recipient when a previously accepted task generation changes. */
export async function enqueueTaskCorrection(tx, task) {
  const accepted = await tx.notificationOutbox.findMany({
    where: {
      userId: task.userId,
      taskId: task.id,
      generation: task.generation - 1,
      state: 'ACCEPTED',
    },
    distinct: ['channel', 'bindingId', 'bindingGeneration'],
    select: { channel: true, bindingId: true, bindingGeneration: true },
  });

  for (const destination of accepted) {
    await createOutboxIfAbsent(tx, {
      userId: task.userId,
      ...destination,
      type: 'TASK_CORRECTION',
      priority: deriveTaskNotificationPriority(task.type),
      dedupKey: `correction:${task.id}:${task.generation}:${destination.channel}:${destination.bindingId || 'local'}:${destination.bindingGeneration || 0}`,
      payload: { taskId: task.id, generation: task.generation, state: task.state },
      scheduledAt: new Date(),
    });
  }
}

/** Cancel pending task intents without racing a live, unexpired sender. */
export async function cancelPendingTaskNotifications(
  tx,
  userId,
  taskIds,
  { now = new Date() } = {},
) {
  if (!taskIds?.length) {
    return;
  }

  await tx.notificationOutbox.updateMany({
    where: {
      userId,
      taskId: { in: taskIds },
      OR: [{ state: { in: ['QUEUED', 'FAILED'] } }, { state: 'SENDING', leaseUntil: { lte: now } }],
    },
    data: { state: 'CANCELLED', leaseUntil: null },
  });
}

/**
 * Queue at most one IN_APP and (when actively paired) TELEGRAM daily briefing per owner and local calendar date.
 */
export async function enqueueDailyBriefingNotifications(tx, { user, now = new Date() }) {
  if (!user) {
    return { enqueued: 0 };
  }

  const prefs = resolveGuardianPreferences(user.settings);
  const schedule = computeDailyBriefingSchedule({
    userTimezone: user.timezone,
    prefs,
    now,
  });

  if (!schedule.eligible) {
    return { enqueued: 0 };
  }

  const payload = {
    briefingDate: schedule.dateKey,
    privacyMode: prefs.telegramPrivacyMode,
  };
  let enqueued = 0;

  const existingInApp = await tx.notificationOutbox.findUnique({
    where: {
      userId_dedupKey: {
        userId: user.id,
        dedupKey: `briefing:${user.id}:${schedule.dateKey}`,
      },
    },
    select: { id: true, state: true, lastErrorCode: true },
  });

  if (
    existingInApp?.state === 'CANCELLED' &&
    existingInApp.lastErrorCode === 'DAILY_BRIEFING_DISABLED'
  ) {
    await tx.notificationOutbox.update({
      where: { id: existingInApp.id },
      data: {
        state: 'QUEUED',
        scheduledAt: schedule.scheduledAt,
        nextAttemptAt: null,
        lastErrorCode: null,
      },
    });
    enqueued += 1;
  }

  if (!existingInApp) {
    await tx.notificationOutbox.create({
      data: {
        userId: user.id,
        priority: 'LOW',
        type: 'DAILY_BRIEFING',
        channel: 'IN_APP',
        dedupKey: `briefing:${user.id}:${schedule.dateKey}`,
        payload,
        scheduledAt: schedule.scheduledAt,
      },
    });
    enqueued += 1;
  }

  const binding = await findActiveTelegramBinding(tx, user.id);

  if (binding) {
    const existingTg = await tx.notificationOutbox.findUnique({
      where: {
        userId_dedupKey: {
          userId: user.id,
          dedupKey: `briefing:${user.id}:${schedule.dateKey}:tg`,
        },
      },
      select: { id: true, state: true, lastErrorCode: true },
    });

    if (
      existingTg?.state === 'CANCELLED' &&
      existingTg.lastErrorCode === 'DAILY_BRIEFING_DISABLED'
    ) {
      await tx.notificationOutbox.update({
        where: { id: existingTg.id },
        data: {
          state: 'QUEUED',
          bindingId: binding.id,
          bindingGeneration: binding.connection.generation,
          scheduledAt: schedule.scheduledAt,
          nextAttemptAt: null,
          lastErrorCode: null,
        },
      });
      enqueued += 1;
    }

    if (!existingTg) {
      await tx.notificationOutbox.create({
        data: {
          userId: user.id,
          bindingId: binding.id,
          bindingGeneration: binding.connection.generation,
          priority: 'LOW',
          type: 'DAILY_BRIEFING',
          channel: 'TELEGRAM',
          dedupKey: `briefing:${user.id}:${schedule.dateKey}:tg`,
          payload,
          scheduledAt: schedule.scheduledAt,
        },
      });
      enqueued += 1;
    }
  }

  return { enqueued };
}

/**
 * Reconcile today's opt-in daily briefings for scoped or opted-in owners during scheduler ticks.
 */
export async function scheduleDailyBriefings(
  db,
  { userIds = null, now = new Date(), deadlineAt = Date.now() + 5000 } = {},
) {
  const scopeFilter = Array.isArray(userIds) ? { id: { in: userIds } } : {};
  const users = await db.prisma.user.findMany({
    where: scopeFilter,
    select: { id: true, timezone: true, settings: true },
    take: 250,
  });

  let dailyBriefingsQueued = 0;

  for (const user of users) {
    if (Date.now() >= deadlineAt) {
      break;
    }
    const prefs = resolveGuardianPreferences(user.settings);

    if (!prefs.dailyBriefingEnabled) {
      continue;
    }

    const res = await withOwnerTransaction(db, user.id, (tx) =>
      enqueueDailyBriefingNotifications(tx, { user, now }),
    );
    dailyBriefingsQueued += res.enqueued;
  }

  return { dailyBriefingsQueued };
}

/**
 * Reconcile pending outbox work when owner preferences (quiet hours, timezone, briefing time/opt-in) change.
 * Preserves accepted briefings, manual reminders, and existing task snoozes.
 */
export async function reconcilePreferencesOutbox(tx, { user, now = new Date() }) {
  const nextPrefs = resolveGuardianPreferences(user.settings);

  if (!nextPrefs.dailyBriefingEnabled) {
    await tx.notificationOutbox.updateMany({
      where: {
        userId: user.id,
        type: 'DAILY_BRIEFING',
        OR: [
          { state: { in: ['QUEUED', 'FAILED'] } },
          { state: 'SENDING', leaseUntil: { lte: now } },
        ],
      },
      data: {
        state: 'CANCELLED',
        leaseUntil: null,
        lastErrorCode: 'DAILY_BRIEFING_DISABLED',
      },
    });
  } else {
    const schedule = computeDailyBriefingSchedule({
      userTimezone: user.timezone,
      prefs: nextPrefs,
      now,
    });

    const pendingBriefings = await tx.notificationOutbox.findMany({
      where: {
        userId: user.id,
        type: 'DAILY_BRIEFING',
        state: { in: ['QUEUED', 'FAILED'] },
      },
      select: { id: true, payload: true },
    });

    if (!schedule.eligible) {
      if (pendingBriefings.length > 0) {
        await tx.notificationOutbox.updateMany({
          where: { id: { in: pendingBriefings.map((row) => row.id) } },
          data: {
            state: 'CANCELLED',
            leaseUntil: null,
            lastErrorCode: 'DAILY_BRIEFING_DAY_ELAPSED',
          },
        });
      }
    } else {
      for (const row of pendingBriefings) {
        const briefingDate = row.payload?.briefingDate;

        if (briefingDate && briefingDate !== schedule.dateKey) {
          await tx.notificationOutbox.update({
            where: { id: row.id },
            data: {
              state: 'CANCELLED',
              leaseUntil: null,
              lastErrorCode: 'DAILY_BRIEFING_STALE_DATE',
            },
          });
        } else {
          await tx.notificationOutbox.update({
            where: { id: row.id },
            data: {
              state: 'QUEUED',
              scheduledAt: schedule.scheduledAt,
              nextAttemptAt: null,
              lastErrorCode: null,
              payload: {
                ...(row.payload && typeof row.payload === 'object' ? row.payload : {}),
                briefingDate: schedule.dateKey,
                privacyMode: nextPrefs.telegramPrivacyMode,
              },
            },
          });
        }
      }

      // Enqueue today's briefing if absent; existing ACCEPTED rows keep their dedupKey and will not replay.
      await enqueueDailyBriefingNotifications(tx, { user, now });
    }
  }

  // Re-evaluate queued non-briefing rows against updated quiet hours / timezone / urgent overrides.
  const queuedAlerts = await tx.notificationOutbox.findMany({
    where: {
      userId: user.id,
      state: 'QUEUED',
      type: { not: 'DAILY_BRIEFING' },
    },
    include: {
      task: { select: { timezone: true, dueAt: true } },
    },
    take: 250,
  });

  for (const row of queuedAlerts) {
    const tz = row.task?.timezone || user.timezone || 'Asia/Kolkata';
    const isUrgent = row.priority === 'URGENT';
    const baseAt = row.scheduledAt > now ? row.scheduledAt : now;
    const blockedByQuietHours =
      (!isUrgent || !nextPrefs.allowUrgentDuringQuietHours) &&
      isInQuietHours(baseAt, tz, nextPrefs);

    if (row.lastErrorCode === 'QUIET_HOURS' && !blockedByQuietHours) {
      await tx.notificationOutbox.update({
        where: { id: row.id },
        data: { nextAttemptAt: null, lastErrorCode: null },
      });
    } else if (blockedByQuietHours) {
      const deferUntil = nextQuietHoursExit(baseAt, tz, nextPrefs);
      const crossesDeadline =
        row.task?.dueAt &&
        deferUntil.getTime() >= new Date(row.task.dueAt).getTime() &&
        (row.type.includes('_WARNING_') || row.type.endsWith('_INITIAL'));

      if (!crossesDeadline) {
        await tx.notificationOutbox.update({
          where: { id: row.id },
          data: { nextAttemptAt: deferUntil, lastErrorCode: 'QUIET_HOURS' },
        });
      }
    }
  }
}
