import { ConflictError, NotFoundError } from '../../utils/errors.js';
import {
  addCalendarDaysInTimeZone,
  resolveGuardianPreferences,
} from '../notifications/guardian.policy.js';
import {
  cancelPendingTaskNotifications,
  enqueueTaskNotifications,
  enqueueTaskCorrection,
} from '../notifications/notification.intents.js';

/** Count the complete open-task set in PostgreSQL without mistaking a preview limit for a total. */
export async function summarizeOpenTasks(tx, { userId, now = new Date() }) {
  const [row] = await tx.$queryRaw`
    WITH buckets AS (
      SELECT CASE
        WHEN "type" = 'CONFIRM_DETAILS' THEN 'confirm'
        WHEN "dueDate" IS NOT NULL THEN CASE
          WHEN "dueDate"::date < (${now}::timestamp AT TIME ZONE 'UTC' AT TIME ZONE "timezone")::date THEN 'overdue'
          WHEN "dueDate"::date = (${now}::timestamp AT TIME ZONE 'UTC' AT TIME ZONE "timezone")::date THEN 'due'
          ELSE 'upcoming' END
        WHEN COALESCE("dueAt", "remindAt") < ${now} THEN 'overdue'
        WHEN (COALESCE("dueAt", "remindAt") AT TIME ZONE 'UTC' AT TIME ZONE "timezone")::date =
          (${now}::timestamp AT TIME ZONE 'UTC' AT TIME ZONE "timezone")::date THEN 'due'
        ELSE 'other' END AS bucket
      FROM "ActionTask" WHERE "userId" = ${userId} AND "state" = 'OPEN'
    )
    SELECT COUNT(*) FILTER (WHERE bucket = 'overdue') AS overdue,
      COUNT(*) FILTER (WHERE bucket = 'due') AS due,
      COUNT(*) FILTER (WHERE bucket = 'confirm') AS confirm
    FROM buckets
  `;

  return {
    overdue: Number(row.overdue),
    due: Number(row.due),
    confirmDetails: Number(row.confirm),
  };
}

/** Expose a calendar deadline as a date string, never as an invented midnight UTC instant. */
export function publicTask(task) {
  return { ...task, dueDate: task.dueDate?.toISOString().slice(0, 10) || null };
}

/** Queue one explicit reminder generation across IN_APP and active paired Telegram channels. */
export async function queueTaskReminder(tx, task) {
  await enqueueTaskNotifications(tx, task);
  await enqueueTaskCorrection(tx, task);
}

/** Keep an undo-safe task snapshot without copying notification payloads or private source content. */
export function snapshotTask(task) {
  return {
    id: task.id,
    userId: task.userId,
    applicationId: task.applicationId,
    ...(task.conversationRequestId ? { conversationRequestId: task.conversationRequestId } : {}),
    contactId: task.contactId,
    type: task.type,
    logicalKey: task.logicalKey,
    title: task.title,
    dueAt: task.dueAt?.toISOString() || null,
    dueDate: task.dueDate?.toISOString().slice(0, 10) || null,
    remindAt: task.remindAt?.toISOString() || null,
    timezone: task.timezone,
    state: task.state,
    generation: task.generation,
    originEventId: task.originEventId,
    policyKey: task.policyKey,
    completedAt: task.completedAt?.toISOString() || null,
  };
}

/** Prevent cancellation/undo from racing an active unexpired notification dispatch. */
export async function assertNotSending(tx, userId, taskIds, { now = new Date() } = {}) {
  const sending = await tx.notificationOutbox.findFirst({
    where: {
      userId,
      taskId: { in: taskIds },
      state: 'SENDING',
      OR: [{ leaseUntil: null }, { leaseUntil: { gt: now } }],
    },
    select: { id: true },
  });

  if (sending) {
    throw new ConflictError('A notification is being dispatched; retry after delivery settles');
  }
}

/** Invalidate an open task and cancel pending or expired-lease notifications. */
export async function cancelTask(tx, userId, task) {
  await assertNotSending(tx, userId, [task.id]);

  const updated = await tx.actionTask.update({
    where: { id_userId: { id: task.id, userId } },
    data: { state: 'CANCELLED', generation: { increment: 1 } },
  });

  await cancelPendingTaskNotifications(tx, userId, [task.id]);
  await enqueueTaskCorrection(tx, updated);

  if (task.conversationRequestId) {
    await tx.conversationRequest.updateMany({
      where: { id: task.conversationRequestId, userId, state: 'OPEN' },
      data: { state: 'CANCELLED', version: { increment: 1 } },
    });
  }

  return updated;
}

/** Persist a task generation and queue an in-app reminder only when timing was explicitly supplied. */
export async function createTask(
  tx,
  { userId, applicationId, originEventId, intent, generation = 1, occurredAt = new Date() },
) {
  let remindAt = intent.remindAt;

  if (!remindAt && ['COLD_FOLLOWUP', 'PORTAL_CHECKIN'].includes(intent.type)) {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { settings: true } });
    const prefs = resolveGuardianPreferences(user?.settings);
    const days =
      intent.type === 'PORTAL_CHECKIN'
        ? prefs.portalCheckinDays
        : intent.policyKey === 'GUARDIAN_REPEAT_V1'
          ? prefs.followUpRepeatDays
          : prefs.followUpInitialDays;
    remindAt = addCalendarDaysInTimeZone(
      new Date(occurredAt),
      days,
      intent.timezone || 'Asia/Kolkata',
      9,
    );
  }

  const task = await tx.actionTask.create({
    data: {
      userId,
      applicationId,
      conversationRequestId: intent.conversationRequestId || null,
      contactId: intent.contactId || null,
      originEventId,
      type: intent.type,
      logicalKey: intent.logicalKey,
      title: intent.title,
      dueAt: intent.dueAt ? new Date(intent.dueAt) : null,
      dueDate: intent.dueDate ? new Date(`${intent.dueDate}T00:00:00Z`) : null,
      remindAt: remindAt ? new Date(remindAt) : null,
      timezone: intent.timezone,
      policyKey: intent.policyKey || 'MANUAL_V1',
      generation,
    },
  });

  await queueTaskReminder(tx, task);

  return task;
}

/** Reconcile task intents inside the same transaction as their application event and audit entry. */
export async function applyTaskChanges(tx, { userId, applicationId, event, changes }) {
  const before = [];
  const after = [];
  const openTasks = await tx.actionTask.findMany({
    where: { userId, applicationId, state: 'OPEN' },
  });
  let target = null;

  if (event.targetTaskId) {
    target = await tx.actionTask.findFirst({
      where: { id: event.targetTaskId, userId, applicationId },
    });

    if (!target) {
      throw new NotFoundError('Open target task not found');
    }

    if (target.state !== 'OPEN' || target.generation !== event.expectedTaskGeneration) {
      throw new ConflictError('Target task has changed');
    }

    const interviewConfirmation =
      target.type === 'CONFIRM_DETAILS' && target.logicalKey.includes(':INTERVIEW:');

    if (target.type !== 'INTERVIEW' && !interviewConfirmation) {
      throw new ConflictError('Target task is not an interview action');
    }
  }

  for (const task of openTasks) {
    if (
      changes.cancelAll ||
      changes.cancelIds.includes(task.id) ||
      changes.cancelTypes.includes(task.type)
    ) {
      before.push(snapshotTask(task));
      after.push(snapshotTask(await cancelTask(tx, userId, task)));
    }
  }

  const intents = [...changes.create];

  if (event.kind === 'FOLLOWUP_SENT') {
    const [application, user, previousSends] = await Promise.all([
      tx.application.findFirst({
        where: { id: applicationId, userId },
        select: { stage: true, archivedAt: true },
      }),
      tx.user.findUnique({ where: { id: userId }, select: { settings: true } }),
      tx.applicationEvent.count({ where: { applicationId, userId, eventType: 'FOLLOWUP_SENT' } }),
    ]);
    const prefs = resolveGuardianPreferences(user?.settings);

    // The incoming event is persisted after task reconciliation; include this confirmed send.
    if (
      application?.stage === 'OUTREACH_SENT' &&
      !application.archivedAt &&
      previousSends + 1 < prefs.maxUnansweredFollowUps
    ) {
      intents.push({
        type: 'COLD_FOLLOWUP',
        title: 'Follow up',
        logicalKey: `COLD_FOLLOWUP:${event.id}`,
        timezone: event.timezone,
        policyKey: 'GUARDIAN_REPEAT_V1',
      });
    }
  }

  for (const intent of intents) {
    // A second confirmation is evidence, not a new ordinary follow-up cycle.
    if (['COLD_FOLLOWUP', 'PORTAL_CHECKIN'].includes(intent.type)) {
      const previous = await tx.actionTask.findFirst({
        where: { userId, applicationId, type: intent.type },
        select: { id: true },
      });

      if (previous && event.kind !== 'FOLLOWUP_SENT') {
        continue;
      }
    }

    const replacement = target && changes.cancelIds.includes(target.id);
    const task = await createTask(tx, {
      userId,
      applicationId,
      originEventId: event.id,
      occurredAt: event.occurredAt,
      intent: {
        ...intent,
        logicalKey: replacement ? target.logicalKey : `${applicationId}:${intent.logicalKey}`,
      },
      generation: replacement ? target.generation + 2 : 1,
    });

    after.push(snapshotTask(task));
  }

  return { before, after };
}
