import { isDeepStrictEqual } from 'node:util';

import { ConflictError } from '../../utils/errors.js';
import { assertNotSending, queueTaskReminder, snapshotTask } from '../tasks/task.service.js';

/** Snapshot only mutable request fields so undo can detect subsequent user decisions. */
function snapshotRequest(row) {
  return {
    id: row.id,
    applicationId: row.applicationId,
    originEventId: row.originEventId,
    state: row.state,
    actualDueAt: row.actualDueAt?.toISOString() || null,
    dueDate: row.dueDate?.toISOString() || null,
    promisedDate: row.promisedDate?.toISOString() || null,
    timezone: row.timezone,
    resolutionEventId: row.resolutionEventId,
    version: row.version,
  };
}

/** Read the bounded causal request/task set before or after one Gmail capture decision. */
export async function snapshotConversationState(
  tx,
  {
    userId,
    captureId = null,
    applicationId = null,
    effects = null,
    targetTaskId = null,
    previous = null,
  },
) {
  const scope = [];

  if (captureId) {
    scope.push({ originEventId: captureId });
  }

  if (previous?.requests.length) {
    scope.push({ id: { in: previous.requests.map((item) => item.id) } });
  } else if (effects?.conversationId && applicationId && effects.resolvedKeys?.length) {
    scope.push({
      conversationId: effects.conversationId,
      applicationId,
      state: 'OPEN',
      requestKey: { in: effects.resolvedKeys },
    });
  }

  if (targetTaskId) {
    scope.push({ tasks: { some: { id: targetTaskId, userId } } });
  }

  const rows = scope.length
    ? await tx.conversationRequest.findMany({
        where: { userId, OR: scope },
        take: 101,
        orderBy: { id: 'asc' },
      })
    : [];
  const taskScope = [];

  if (rows.length) {
    taskScope.push({ conversationRequestId: { in: rows.map((item) => item.id) } });
  }

  if (previous?.tasks.length) {
    taskScope.push({ id: { in: previous.tasks.map((item) => item.id) } });
  } else if (applicationId) {
    taskScope.push({
      applicationId,
      state: 'OPEN',
      type: { in: ['COLD_FOLLOWUP', 'PORTAL_CHECKIN', 'POST_INTERVIEW_FOLLOWUP'] },
    });
  }

  const tasks = taskScope.length
    ? await tx.actionTask.findMany({
        where: { userId, OR: taskScope },
        take: 201,
        orderBy: { id: 'asc' },
      })
    : [];

  return { requests: rows.map(snapshotRequest), tasks: tasks.map(snapshotTask) };
}

/** Append changed request effects to the existing capture/ignore audit without duplicating lifecycle tasks. */
export async function recordConversationChanges(tx, { userId, auditId, before, ...context }) {
  if (!auditId || !before) {
    return;
  }

  const audit = await tx.auditLog.findFirst({ where: { id: auditId, userId } });
  const after = await snapshotConversationState(tx, { userId, ...context, previous: before });
  const coreTaskIds = new Set((audit.afterDiff.tasks || []).map((item) => item.id));
  const changed = { before: {}, after: {} };

  for (const key of ['requests', 'tasks']) {
    const previous = new Map(before[key].map((item) => [item.id, item]));
    const updates = after[key].filter(
      (item) =>
        !(key === 'tasks' && coreTaskIds.has(item.id)) &&
        !isDeepStrictEqual(previous.get(item.id), item),
    );
    const ids = new Set(updates.map((item) => item.id));
    changed.before[key] = before[key].filter((item) => ids.has(item.id));
    changed.after[key] = updates;
  }

  await tx.auditLog.update({
    where: { id: auditId },
    data: {
      beforeDiff: { ...audit.beforeDiff, conversation: changed.before },
      afterDiff: { ...audit.afterDiff, conversation: changed.after },
    },
  });
}

/** Restore version-checked Gmail request effects; contact opt-outs remain respected after undo. */
export async function restoreConversationChanges(
  tx,
  { userId, audit, capture, ignoreCapture, now },
) {
  const before = audit.beforeDiff.conversation;
  const after = audit.afterDiff.conversation;

  if (!before || !after) {
    return;
  }

  for (const expected of after.requests) {
    const current = await tx.conversationRequest.findFirst({ where: { id: expected.id, userId } });

    if (!current || !isDeepStrictEqual(snapshotRequest(current), expected)) {
      throw new ConflictError('An email request changed after this decision');
    }
  }

  for (const expected of after.tasks) {
    const current = await tx.actionTask.findFirst({ where: { id: expected.id, userId } });

    if (!current || !isDeepStrictEqual(snapshotTask(current), expected)) {
      throw new ConflictError('An email task changed after this decision');
    }
  }

  for (const expected of after.requests) {
    const previous = before.requests.find((item) => item.id === expected.id);
    const cancel = !previous || (ignoreCapture && expected.originEventId === capture.id);
    const data = { state: 'CANCELLED', version: { increment: 1 } };

    if (!cancel) {
      Object.assign(data, {
        state: previous.state,
        applicationId: previous.applicationId,
        actualDueAt: previous.actualDueAt ? new Date(previous.actualDueAt) : null,
        dueDate: previous.dueDate ? new Date(previous.dueDate) : null,
        promisedDate: previous.promisedDate ? new Date(previous.promisedDate) : null,
        timezone: previous.timezone,
        resolutionEventId: previous.resolutionEventId,
      });
    }

    await tx.conversationRequest.update({ where: { id: expected.id }, data });
  }

  for (const expected of after.tasks) {
    const previous = before.tasks.find((item) => item.id === expected.id);
    const cancel = !previous || (ignoreCapture && expected.originEventId === capture.id);
    await assertNotSending(tx, userId, [expected.id]);
    await tx.notificationOutbox.updateMany({
      where: { userId, taskId: expected.id, state: { in: ['QUEUED', 'FAILED'] } },
      data: { state: 'CANCELLED' },
    });
    const data = { state: 'CANCELLED', completedAt: null, generation: { increment: 1 } };

    if (!cancel) {
      Object.assign(data, {
        applicationId: previous.applicationId,
        type: previous.type,
        title: previous.title,
        state: previous.state,
        dueAt: previous.dueAt ? new Date(previous.dueAt) : null,
        dueDate: previous.dueDate ? new Date(`${previous.dueDate}T00:00:00Z`) : null,
        remindAt: previous.remindAt ? new Date(previous.remindAt) : null,
        completedAt: previous.completedAt ? new Date(previous.completedAt) : null,
        timezone: previous.timezone,
      });
    }

    const task = await tx.actionTask.update({ where: { id: expected.id }, data });

    if (task.state === 'OPEN') {
      await queueTaskReminder(tx, task);
    }
  }
}
