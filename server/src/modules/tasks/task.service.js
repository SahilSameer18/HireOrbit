import { ConflictError, NotFoundError } from '../../utils/errors.js';

/** Expose a calendar deadline as a date string, never as an invented midnight UTC instant. */
export function publicTask(task) {
  return { ...task, dueDate: task.dueDate?.toISOString().slice(0, 10) || null };
}

/** Queue one explicit reminder generation; delivery channels and dispatch remain Phase 3. */
export async function queueTaskReminder(tx, task) {
  if (!task.remindAt) {
    return;
  }

  await tx.notificationOutbox.create({
    data: {
      userId: task.userId,
      taskId: task.id,
      generation: task.generation,
      type: 'TASK_REMINDER',
      channel: 'IN_APP',
      dedupKey: `task:${task.id}:${task.generation}`,
      payload: { applicationId: task.applicationId, taskId: task.id },
      scheduledAt: task.remindAt,
    },
  });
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

/** Prevent cancellation/undo from racing a notification already being dispatched. */
export async function assertNotSending(tx, userId, taskIds) {
  const sending = await tx.notificationOutbox.findFirst({
    where: { userId, taskId: { in: taskIds }, state: 'SENDING' },
    select: { id: true },
  });

  if (sending) {
    throw new ConflictError('A notification is being dispatched; retry after delivery settles');
  }
}

/** Invalidate an open task and cancel only notifications which have not been sent. */
export async function cancelTask(tx, userId, task) {
  await assertNotSending(tx, userId, [task.id]);

  const updated = await tx.actionTask.update({
    where: { id_userId: { id: task.id, userId } },
    data: { state: 'CANCELLED', generation: { increment: 1 } },
  });

  await tx.notificationOutbox.updateMany({
    where: { userId, taskId: task.id, state: { in: ['QUEUED', 'FAILED'] } },
    data: { state: 'CANCELLED' },
  });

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
  { userId, applicationId, originEventId, intent, generation = 1 },
) {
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
      remindAt: intent.remindAt ? new Date(intent.remindAt) : null,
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

  for (const intent of changes.create) {
    // A second confirmation is evidence, not a new ordinary follow-up cycle.
    if (['COLD_FOLLOWUP', 'PORTAL_CHECKIN'].includes(intent.type)) {
      const previous = await tx.actionTask.findFirst({
        where: { userId, applicationId, type: intent.type },
        select: { id: true },
      });

      if (previous) {
        continue;
      }
    }

    const replacement = target && changes.cancelIds.includes(target.id);
    const task = await createTask(tx, {
      userId,
      applicationId,
      originEventId: event.id,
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
