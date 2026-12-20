import { cursorCondition, pageResult } from '../../shared/pagination.js';
import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { TERMINAL_STAGES } from '../lifecycle/lifecycle.reducer.js';
import {
  addBusinessDaysInTimeZone,
  afterPromisedDate,
  resolveGuardianPreferences,
} from '../notifications/guardian.policy.js';
import { snoozesPastDue, taskBucket } from './task.policy.js';
import {
  assertNotSending,
  createTask,
  publicTask,
  queueTaskReminder,
  snapshotTask,
} from './task.service.js';
import {
  cancelPendingTaskNotifications,
  enqueueTaskCorrection,
} from '../notifications/notification.intents.js';

/** Build task reads and user actions around generation-fenced, owner-serialized mutations. */
export function createTaskService({ db, coverageService }) {
  /** Page task history using immutable creation positions and owner-checked application filters. */
  async function list({ userId, query }) {
    if (query.applicationId) {
      const application = await db.prisma.application.findFirst({
        where: { id: query.applicationId, userId },
        select: { id: true },
      });

      if (!application) {
        throw new NotFoundError();
      }
    }

    const rows = await db.prisma.actionTask.findMany({
      where: {
        AND: [
          { userId, state: query.state, type: query.type, applicationId: query.applicationId },
          cursorCondition(query.cursor),
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    const page = pageResult(rows, query.limit);

    return { ...page, items: page.items.map(publicTask) };
  }

  /** Read all open actions in a consistent snapshot so snoozing cannot hide an actual overdue deadline. */
  async function today({ userId }) {
    const now = new Date();

    return db.prisma.$transaction(
      async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { timezone: true },
        });

        if (!user) {
          throw new NotFoundError();
        }

        const tasks = await tx.actionTask.findMany({
          where: { userId, state: 'OPEN' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            application: { select: { id: true, company: true, roleTitle: true, stage: true } },
          },
        });
        const groups = { overdue: [], due: [], upcoming: [], confirmDetails: [], unscheduled: [] };

        for (const task of tasks) {
          const bucket = taskBucket(task, now);

          if (task.type === 'CONFIRM_DETAILS') {
            groups.confirmDetails.push(publicTask(task));
          } else {
            groups[bucket].push(publicTask(task));
          }
        }

        const pendingReviewCount = await tx.reviewItem.count({
          where: { userId, state: 'PENDING' },
        });
        const coverage = await coverageService.get({ userId }, tx);

        return { asOf: now, timezone: user.timezone, groups, pendingReviewCount, coverage };
      },
      { isolationLevel: 'RepeatableRead', timeout: 20_000 },
    );
  }

  /** Apply a done/cancel/snooze action inside an existing owner transaction without nesting locks. */
  async function actWithTx(
    tx,
    { userId, id, action, expectedGeneration, remindAt, now = new Date() },
  ) {
    const task = await tx.actionTask.findFirst({ where: { id, userId } });

    if (!task) {
      throw new NotFoundError();
    }

    const targetState = action === 'done' ? 'DONE' : 'CANCELLED';
    const repeatedSnooze =
      action === 'snooze' &&
      task.state === 'OPEN' &&
      task.remindAt?.toISOString() === remindAt &&
      task.generation === expectedGeneration + 1;

    if ((action !== 'snooze' && task.state === targetState) || repeatedSnooze) {
      return {
        task: publicTask(task),
        duplicate: true,
        snoozedPastDue: action === 'snooze' && snoozesPastDue(task, remindAt),
      };
    }

    if (task.state !== 'OPEN' || task.generation !== expectedGeneration) {
      throw new ConflictError('Task state or generation has changed');
    }

    if (action === 'snooze' && new Date(remindAt) <= now) {
      throw new ValidationError('Snooze time must be in the future');
    }

    await assertNotSending(tx, userId, [task.id], { now });
    await cancelPendingTaskNotifications(tx, userId, [task.id], { now });

    const updates = { generation: { increment: 1 } };

    if (action === 'snooze') {
      updates.remindAt = new Date(remindAt);
    } else {
      updates.state = targetState;
      updates.completedAt = action === 'done' ? now : null;
    }

    const updated = await tx.actionTask.update({
      where: { id_userId: { id, userId } },
      data: updates,
    });

    if (task.conversationRequestId && action !== 'snooze') {
      await tx.conversationRequest.updateMany({
        where: { id: task.conversationRequestId, userId, state: 'OPEN' },
        data: {
          state: action === 'done' ? 'RESOLVED' : 'CANCELLED',
          version: { increment: 1 },
        },
      });
    }

    if (action === 'snooze') {
      await queueTaskReminder(tx, updated);
    } else {
      await enqueueTaskCorrection(tx, updated);
    }

    // Explicit interview completion schedules post-interview follow-up (promised date takes precedence).
    if (action === 'done' && task.type === 'INTERVIEW' && task.applicationId) {
      const sourceRequest = task.conversationRequestId
        ? await tx.conversationRequest.findFirst({
            where: { id: task.conversationRequestId, userId },
            select: { conversationId: true },
          })
        : null;
      const [application, contact, user, latestPromise, existingFollowUp] = await Promise.all([
        tx.application.findFirst({
          where: { id: task.applicationId, userId },
          select: { id: true, stage: true, archivedAt: true },
        }),
        task.contactId
          ? tx.contact.findFirst({
              where: { id: task.contactId, userId },
              select: { noFollowUp: true },
            })
          : null,
        tx.user.findUnique({ where: { id: userId }, select: { timezone: true, settings: true } }),
        tx.conversationRequest.findFirst({
          where: {
            userId,
            applicationId: task.applicationId,
            promisedDate: { not: null },
            state: { not: 'CANCELLED' },
            createdAt: { gte: task.createdAt, lte: now },
            ...(sourceRequest
              ? { conversationId: sourceRequest.conversationId }
              : {
                  originEventId: task.originEventId || '__no_origin__',
                }),
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { promisedDate: true },
        }),
        tx.actionTask.findFirst({
          where: {
            userId,
            applicationId: task.applicationId,
            state: 'OPEN',
            type: 'POST_INTERVIEW_FOLLOWUP',
          },
          select: { id: true },
        }),
      ]);

      if (
        application &&
        !application.archivedAt &&
        !TERMINAL_STAGES.has(application.stage) &&
        !contact?.noFollowUp &&
        !existingFollowUp
      ) {
        const tz = task.timezone || user?.timezone || 'Asia/Kolkata';
        const prefs = resolveGuardianPreferences(user?.settings);
        const remindAt = latestPromise?.promisedDate
          ? afterPromisedDate(latestPromise.promisedDate, tz)
          : addBusinessDaysInTimeZone(now, prefs.postInterviewBusinessDays, tz, 9, 0);

        await createTask(tx, {
          userId,
          applicationId: task.applicationId,
          originEventId: task.originEventId,
          occurredAt: now,
          intent: {
            type: 'POST_INTERVIEW_FOLLOWUP',
            title: 'Follow up after interview',
            logicalKey: `${task.applicationId}:POST_INTERVIEW_FOLLOWUP:${task.id}`,
            remindAt: remindAt.toISOString(),
            timezone: tz,
            policyKey: 'GUARDIAN_POST_INTERVIEW_V1',
          },
        });
      }
    }

    await tx.auditLog.create({
      data: {
        userId,
        entityType: 'TASK',
        entityId: id,
        action: `TASK_${action.toUpperCase()}`,
        expectedVersion: updated.generation,
        beforeDiff: snapshotTask(task),
        afterDiff: snapshotTask(updated),
      },
    });

    return {
      task: publicTask(updated),
      duplicate: false,
      snoozedPastDue: action === 'snooze' && snoozesPastDue(task, remindAt),
    };
  }

  /** Apply a done/cancel/snooze action once, cancel stale reminder generations, and retain actual deadlines. */
  async function act({ userId, id, action, expectedGeneration, remindAt }) {
    return withOwnerTransaction(db, userId, async (tx) =>
      actWithTx(tx, { userId, id, action, expectedGeneration, remindAt }),
    );
  }

  return { list, today, act, actWithTx };
}
