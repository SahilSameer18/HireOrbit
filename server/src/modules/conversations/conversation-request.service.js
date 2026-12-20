import { afterPromisedDate } from '../notifications/guardian.policy.js';
import { assertNotSending, cancelTask, queueTaskReminder } from '../tasks/task.service.js';

/** Build the deterministic TaskType matching a typed ConversationRequest and parsed date precision. */
function resolveTaskTypeForRequest(requestKind, dateCandidate) {
  if (requestKind === 'ASSESSMENT_REQUIRED') {
    if (
      !dateCandidate ||
      dateCandidate.ambiguous ||
      (!dateCandidate.resolvedInstant && !dateCandidate.resolvedDate)
    ) {
      return 'CONFIRM_DETAILS';
    }

    return 'ASSESSMENT_DEADLINE';
  }

  if (requestKind === 'INTERVIEW_CONFIRMATION') {
    if (
      !dateCandidate ||
      dateCandidate.ambiguous ||
      (!dateCandidate.resolvedInstant && !dateCandidate.resolvedDate)
    ) {
      return 'CONFIRM_DETAILS';
    }

    return 'INTERVIEW';
  }

  return 'REPLY_REQUIRED';
}

/** Create causal open ConversationRequest entries and linked owner-scoped ActionTasks safely. */
export async function persistParsedRequests(
  tx,
  {
    userId,
    conversationId,
    applicationId,
    originEventId,
    parsed,
    ownerTimezone,
    now,
    confirmed = false,
  },
) {
  const requests = parsed.requestHints?.requests || [];

  if (!requests.length) {
    return [];
  }

  const created = [];
  const dateCand = parsed.dateCandidate;
  const promisedDate = parsed.requestHints?.promisedDate
    ? new Date(`${parsed.requestHints.promisedDate}T00:00:00Z`)
    : null;

  for (const item of requests) {
    const existing = await tx.conversationRequest.findUnique({
      where: {
        userId_conversationId_originEventId_requestKey: {
          userId,
          conversationId,
          originEventId,
          requestKey: item.requestKey,
        },
      },
    });

    if (existing) {
      created.push(existing);
      continue;
    }

    const actualDueAt =
      !dateCand?.ambiguous && dateCand?.resolvedInstant ? new Date(dateCand.resolvedInstant) : null;
    const dueDate =
      !actualDueAt && !dateCand?.ambiguous && dateCand?.resolvedDate
        ? new Date(`${dateCand.resolvedDate}T00:00:00Z`)
        : null;
    const timezone = dateCand?.timezone || ownerTimezone || 'Asia/Kolkata';

    const reqRow = await tx.conversationRequest.create({
      data: {
        userId,
        conversationId,
        applicationId: applicationId || null,
        requestKind: item.requestKind,
        originEventId,
        requestKey: item.requestKey,
        state: 'OPEN',
        actualDueAt,
        dueDate,
        promisedDate,
        timezone,
      },
    });

    let taskType = resolveTaskTypeForRequest(item.requestKind, dateCand);

    if (
      !confirmed &&
      ['ASSESSMENT_REQUIRED', 'INTERVIEW_CONFIRMATION'].includes(item.requestKind)
    ) {
      taskType = 'CONFIRM_DETAILS';
    }

    await tx.actionTask.create({
      data: {
        userId,
        applicationId: applicationId || null,
        conversationRequestId: reqRow.id,
        type: taskType,
        logicalKey: `request:${reqRow.id}`,
        title: item.title || item.requestKind.replaceAll('_', ' ').toLowerCase(),
        dueAt: taskType === 'CONFIRM_DETAILS' ? null : actualDueAt,
        dueDate: taskType === 'CONFIRM_DETAILS' ? null : dueDate,
        timezone,
        state: 'OPEN',
        generation: 1,
        originEventId,
        policyKey: 'CONVERSATION_REQUEST_V1',
      },
    });

    created.push(reqRow);
  }

  return created;
}

/** Resolve only open ConversationRequests supported by outbound reply topics without closing sibling requests. */
export async function resolveRequestsFromOutbound(
  tx,
  { userId, conversationId, applicationId, resolvedKeys = [], resolutionEventId, now, occurredAt },
) {
  if (!resolvedKeys.length || !applicationId) {
    return 0;
  }

  const openRequests = await tx.conversationRequest.findMany({
    where: {
      userId,
      conversationId,
      applicationId,
      state: 'OPEN',
      requestKey: { in: resolvedKeys },
    },
    select: { id: true, originEventId: true, requestKey: true },
    take: 101,
  });

  if (!openRequests.length || openRequests.length > 100) {
    return 0;
  }

  const origins = await tx.captureEvent.findMany({
    where: {
      userId,
      id: { in: openRequests.map((item) => item.originEventId) },
      state: 'COMMITTED',
      occurredAt: { lt: occurredAt },
    },
    select: { id: true },
  });
  const eligibleOrigins = new Set(origins.map((origin) => origin.id));
  const eligible = openRequests.filter((item) => eligibleOrigins.has(item.originEventId));
  // A topic alone cannot identify which of two same-topic requests was answered.
  const reqIds = eligible
    .filter((item) => eligible.filter((other) => other.requestKey === item.requestKey).length === 1)
    .map((item) => item.id);

  if (!reqIds.length) {
    return 0;
  }

  await tx.conversationRequest.updateMany({
    where: { id: { in: reqIds }, userId, state: 'OPEN' },
    data: {
      state: 'RESOLVED',
      resolutionEventId,
      version: { increment: 1 },
      updatedAt: now,
    },
  });

  const linkedTasks = await tx.actionTask.findMany({
    where: { userId, conversationRequestId: { in: reqIds }, state: 'OPEN' },
    select: { id: true },
  });

  if (linkedTasks.length) {
    const taskIds = linkedTasks.map((t) => t.id);

    await assertNotSending(tx, userId, taskIds);
    await tx.actionTask.updateMany({
      where: { id: { in: taskIds }, userId, state: 'OPEN' },
      data: {
        state: 'DONE',
        completedAt: now,
        generation: { increment: 1 },
        updatedAt: now,
      },
    });
    await tx.notificationOutbox.updateMany({
      where: { userId, taskId: { in: taskIds }, state: { in: ['QUEUED', 'FAILED'] } },
      data: { state: 'CANCELLED' },
    });
  }

  return reqIds.length;
}

/** Enforce contact opt-out and cancel superseded ordinary follow-up tasks when requested. */
export async function applyNoFollowUpPolicy(tx, { userId, senderEmail, applicationId, now }) {
  if (senderEmail) {
    await tx.contact.updateMany({
      where: { userId, email: senderEmail.toLowerCase() },
      data: { noFollowUp: true, updatedAt: now },
    });
  }

  if (applicationId) {
    const tasks = await tx.actionTask.findMany({
      where: {
        userId,
        applicationId,
        state: 'OPEN',
        type: { in: ['COLD_FOLLOWUP', 'PORTAL_CHECKIN', 'POST_INTERVIEW_FOLLOWUP'] },
      },
      select: { id: true },
    });

    if (tasks.length) {
      const taskIds = tasks.map((t) => t.id);

      await assertNotSending(tx, userId, taskIds);
      await tx.actionTask.updateMany({
        where: { id: { in: taskIds }, userId, state: 'OPEN' },
        data: { state: 'CANCELLED', generation: { increment: 1 }, updatedAt: now },
      });
      await tx.notificationOutbox.updateMany({
        where: { userId, taskId: { in: taskIds }, state: { in: ['QUEUED', 'FAILED'] } },
        data: { state: 'CANCELLED' },
      });
    }
  }
}

/** Reconcile the request and its existing task when Review attaches, corrects, or ignores a capture. */
export async function reconcileCaptureRequests(
  tx,
  { userId, captureId, requestId = null, applicationId = null, envelope, ignore = false, now },
) {
  const requests = await tx.conversationRequest.findMany({
    where: { userId, originEventId: captureId, ...(requestId ? { id: requestId } : {}) },
    include: { tasks: true },
  });
  const candidate = envelope?.timing?.confirmed
    ? {
        ambiguous: false,
        resolvedInstant: envelope.timing.dueAt || null,
        resolvedDate: envelope.timing.dueDate || null,
      }
    : null;

  for (const request of requests) {
    const cancel = ignore || envelope?.fields?.requestManaged !== true;

    if (cancel) {
      if (request.state !== 'CANCELLED') {
        await tx.conversationRequest.update({
          where: { id: request.id },
          data: { state: 'CANCELLED', version: { increment: 1 } },
        });
      }

      for (const task of request.tasks.filter((item) => item.state === 'OPEN')) {
        await cancelTask(tx, userId, task);
      }

      continue;
    }

    await tx.conversationRequest.update({
      where: { id: request.id },
      data: {
        applicationId,
        actualDueAt: candidate?.resolvedInstant ? new Date(candidate.resolvedInstant) : null,
        dueDate: candidate?.resolvedDate ? new Date(`${candidate.resolvedDate}T00:00:00Z`) : null,
        timezone: envelope.timing?.timezone || request.timezone,
        version: { increment: 1 },
      },
    });

    for (const task of request.tasks) {
      const data = { applicationId };

      if (task.state === 'OPEN') {
        await assertNotSending(tx, userId, [task.id]);
        await tx.notificationOutbox.updateMany({
          where: { userId, taskId: task.id, state: { in: ['QUEUED', 'FAILED'] } },
          data: { state: 'CANCELLED' },
        });
        const type = resolveTaskTypeForRequest(request.requestKind, candidate);
        Object.assign(data, {
          type,
          dueAt:
            type !== 'CONFIRM_DETAILS' && candidate?.resolvedInstant
              ? new Date(candidate.resolvedInstant)
              : null,
          dueDate:
            type !== 'CONFIRM_DETAILS' && candidate?.resolvedDate
              ? new Date(`${candidate.resolvedDate}T00:00:00Z`)
              : null,
          timezone: envelope.timing?.timezone || request.timezone,
          generation: { increment: 1 },
        });
      }

      const updated = await tx.actionTask.update({ where: { id: task.id }, data });

      if (updated.state === 'OPEN') {
        await queueTaskReminder(tx, updated);
      }
    }
  }
}

/** Apply only approved/committed request resolutions and contact policies in the owner's transaction. */
export async function applyConversationEffects(
  tx,
  { userId, applicationId, captureId, effects, occurredAt, now },
) {
  if (!effects || !applicationId) {
    return;
  }

  if (effects.isSent && effects.resolvedKeys?.length) {
    await resolveRequestsFromOutbound(tx, {
      userId,
      applicationId,
      conversationId: effects.conversationId,
      resolvedKeys: effects.resolvedKeys,
      resolutionEventId: captureId,
      occurredAt,
      now,
    });
  }

  if (effects.noFollowUpRequested) {
    await applyNoFollowUpPolicy(tx, {
      userId,
      applicationId,
      senderEmail: effects.senderEmail,
      now,
    });
  }

  if (effects.promisedDate) {
    const tasks = await tx.actionTask.findMany({
      where: {
        userId,
        applicationId,
        state: 'OPEN',
        type: { in: ['COLD_FOLLOWUP', 'PORTAL_CHECKIN', 'POST_INTERVIEW_FOLLOWUP'] },
      },
    });

    for (const task of tasks) {
      const deferUntil = afterPromisedDate(effects.promisedDate, task.timezone);
      if (task.remindAt && task.remindAt >= deferUntil) {
        continue;
      }
      await assertNotSending(tx, userId, [task.id]);
      await tx.notificationOutbox.updateMany({
        where: { userId, taskId: task.id, state: { in: ['QUEUED', 'FAILED'] } },
        data: { state: 'CANCELLED' },
      });
      const updated = await tx.actionTask.update({
        where: { id: task.id },
        data: { remindAt: deferUntil, generation: { increment: 1 } },
      });
      await queueTaskReminder(tx, updated);
    }
  }
}
