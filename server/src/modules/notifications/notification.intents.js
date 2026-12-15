import { resolveGuardianPreferences } from './guardian.policy.js';

const URGENT_TASK_TYPES = new Set([
  'INTERVIEW',
  'ASSESSMENT_DEADLINE',
  'OFFER_DECISION',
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
      connection: { status: { not: 'DISCONNECTED' } },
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
  if (!task?.remindAt) {
    return;
  }

  const user = await tx.user.findUnique({
    where: { id: task.userId },
    select: { settings: true },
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

  const binding = await findActiveTelegramBinding(tx, task.userId);

  if (binding) {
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

/**
 * Cancel queued, failed, or expired-lease SENDING task outbox items without racing live senders.
 */
export async function cancelPendingTaskNotifications(tx, userId, taskIds, { now = new Date() } = {}) {
  if (!taskIds?.length) {
    return;
  }

  await tx.notificationOutbox.updateMany({
    where: {
      userId,
      taskId: { in: taskIds },
      OR: [
        { state: { in: ['QUEUED', 'FAILED'] } },
        { state: 'SENDING', leaseUntil: { lte: now } },
      ],
    },
    data: { state: 'CANCELLED', leaseUntil: null },
  });
}
