import { isDeepStrictEqual } from 'node:util';

import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, DomainError, NotFoundError } from '../../utils/errors.js';
import { setReceiptState } from '../capture/capture.service.js';
import { cancelTask, createTask, snapshotTask } from '../tasks/task.service.js';
import { restoreConversationChanges } from '../conversations/conversation-audit.service.js';

/** Restore only application fields recorded by the capture writer, never arbitrary audit JSON keys. */
function applicationRestoration(snapshot, now) {
  if (!snapshot) {
    // Undoing creation archives the application; its provenance remains available.
    return { archivedAt: now };
  }

  return {
    // Older capture snapshots predate editable company/role fields; leave those fields untouched.
    ...(snapshot.company !== undefined
      ? {
          company: snapshot.company,
          companyKey: snapshot.companyKey,
          roleTitle: snapshot.roleTitle,
          roleKey: snapshot.roleKey,
        }
      : {}),
    stage: snapshot.stage,
    jobUrl: snapshot.jobUrl,
    jobUrlKey: snapshot.jobUrlKey,
    externalJobId: snapshot.externalJobId,
    externalJobNamespace: snapshot.externalJobNamespace,
    location: snapshot.location,
    salaryText: snapshot.salaryText,
    appliedAt: snapshot.appliedAt ? new Date(snapshot.appliedAt) : null,
    lastMeaningfulAt: snapshot.lastMeaningfulAt ? new Date(snapshot.lastMeaningfulAt) : null,
    archivedAt: snapshot.archivedAt ? new Date(snapshot.archivedAt) : null,
  };
}

/** Restore affected tasks as fresh generations while keeping sent notifications and history intact. */
async function restoreTasks(tx, { userId, applicationId, audit }) {
  const affectedIds = audit.afterDiff.tasks.map((task) => task.id);

  for (const expected of audit.afterDiff.tasks) {
    const task = await tx.actionTask.findFirst({
      where: { id: expected.id, userId, applicationId },
    });
    const newer = await tx.actionTask.findFirst({
      where: {
        userId,
        logicalKey: expected.logicalKey,
        generation: { gt: expected.generation },
        id: { notIn: affectedIds },
      },
      select: { id: true },
    });

    if (!task || newer || !isDeepStrictEqual(snapshotTask(task), expected)) {
      throw new ConflictError('An affected task changed after this capture');
    }

    if (task.state === 'OPEN') {
      await cancelTask(tx, userId, task);
    }
  }

  for (const previous of audit.beforeDiff.tasks) {
    const latest = await tx.actionTask.findFirst({
      where: { userId, logicalKey: previous.logicalKey },
      orderBy: { generation: 'desc' },
    });

    await createTask(tx, {
      userId,
      applicationId,
      originEventId: previous.originEventId,
      intent: previous,
      generation: latest.generation + 1,
    });
  }
}

/** Build owner-scoped, version-aware compensating actions for capture and ignore decisions. */
export function createAuditService({ db }) {
  /** Undo one eligible audit entry exactly once without overwriting newer application or task edits. */
  async function undo({ userId, id }) {
    return withOwnerTransaction(db, userId, async (tx) => {
      const audit = await tx.auditLog.findFirst({ where: { id, userId } });

      if (!audit) {
        throw new NotFoundError();
      }

      if (audit.revertedAt) {
        return { auditId: id, undone: true, alreadyUndone: true };
      }

      if (
        ![
          'CAPTURE_APPLIED',
          'REVIEW_IGNORED',
          'APPLICATION_EDITED',
          'APPLICATION_ARCHIVED',
        ].includes(audit.action)
      ) {
        throw new DomainError('This audit operation cannot be undone');
      }

      const now = new Date();

      if (audit.expiresAt && audit.expiresAt <= now) {
        throw new ConflictError('The undo window has expired');
      }

      const claim = await tx.auditLog.updateMany({
        where: { id, userId, revertedAt: null },
        data: { revertedAt: now },
      });

      if (claim.count !== 1) {
        throw new ConflictError('Another request already claimed this undo');
      }

      const capture = audit.afterDiff.captureEventId
        ? await tx.captureEvent.findFirst({
            where: { id: audit.afterDiff.captureEventId, userId },
          })
        : null;

      if (['CAPTURE_APPLIED', 'REVIEW_IGNORED'].includes(audit.action) && !capture) {
        throw new NotFoundError();
      }

      if (audit.action === 'REVIEW_IGNORED') {
        const review = await tx.reviewItem.findFirst({ where: { id: audit.entityId, userId } });

        if (!review || review.version !== audit.expectedVersion || review.state !== 'REJECTED') {
          throw new ConflictError('Review changed after the ignore decision');
        }

        await restoreConversationChanges(tx, { userId, audit, capture, ignoreCapture: false, now });

        await tx.reviewItem.update({
          where: { id: review.id },
          data: { state: 'PENDING', version: { increment: 1 }, resolvedAt: null },
        });
        await tx.captureEvent.update({
          where: { id: capture.id },
          data: { state: 'NEEDS_REVIEW' },
        });
        await setReceiptState(tx, userId, capture.normalizedFields.envelope, 'NEEDS_REVIEW');

        if (review.priority === 'URGENT') {
          await tx.notificationOutbox.create({
            data: {
              userId,
              channel: 'IN_APP',
              type: 'REVIEW_REQUIRED',
              dedupKey: `review:${review.id}:undo:${review.version + 1}`,
              payload: { reviewId: review.id },
              scheduledAt: now,
            },
          });
        }
      } else {
        const application = await tx.application.findFirst({
          where: { id: audit.entityId, userId },
        });

        if (!application || application.version !== audit.expectedVersion) {
          throw new ConflictError('Application changed after this capture');
        }

        await restoreTasks(tx, { userId, applicationId: application.id, audit });
        await restoreConversationChanges(tx, { userId, audit, capture, ignoreCapture: true, now });

        const restored = await tx.application.update({
          where: { id_userId: { id: application.id, userId } },
          data: {
            ...applicationRestoration(audit.beforeDiff.application, now),
            version: { increment: 1 },
          },
        });

        await tx.applicationEvent.create({
          data: {
            userId,
            applicationId: application.id,
            eventType: 'UNDO',
            causalKey: `undo:${audit.id}`,
            occurredAt: now,
            previousStage: application.stage,
            newStage: restored.stage,
            metadata: { undoOf: audit.id },
          },
        });

        if (capture) {
          await tx.captureEvent.update({ where: { id: capture.id }, data: { state: 'IGNORED' } });

          if (capture.connectionId && capture.externalThreadId) {
            const links = await tx.applicationThread.findMany({
              where: {
                userId,
                applicationId: application.id,
                conversation: {
                  connectionId: capture.connectionId,
                  externalThreadId: capture.externalThreadId,
                },
              },
              select: { conversationId: true },
            });
            const remainingEvidence = await tx.applicationEvent.findFirst({
              where: {
                userId,
                applicationId: application.id,
                captureEvent: {
                  connectionId: capture.connectionId,
                  externalThreadId: capture.externalThreadId,
                  state: 'COMMITTED',
                },
              },
              orderBy: { occurredAt: 'desc' },
              select: { id: true },
            });

            // Retain an association only when another committed capture still supports it.
            for (const link of links) {
              const where = {
                applicationId_conversationId: {
                  applicationId: application.id,
                  conversationId: link.conversationId,
                },
              };

              if (remainingEvidence) {
                await tx.applicationThread.update({
                  where,
                  data: { evidenceEventId: remainingEvidence.id },
                });
              } else {
                await tx.applicationThread.delete({ where });
              }
            }
          }
          await tx.reviewItem.updateMany({
            where: { userId, captureEventId: capture.id, state: 'APPROVED' },
            data: { state: 'SUPERSEDED', version: { increment: 1 } },
          });
          await setReceiptState(tx, userId, capture.normalizedFields.envelope, 'IGNORED');
        }
      }

      await tx.auditLog.create({
        data: {
          userId,
          entityType: audit.entityType,
          entityId: audit.entityId,
          action: 'UNDO',
          beforeDiff: audit.afterDiff,
          afterDiff: { undoOf: audit.id, application: audit.beforeDiff.application || null },
          expectedVersion: audit.expectedVersion + 1,
        },
      });

      return { auditId: id, undone: true, alreadyUndone: false };
    });
  }

  return { undo };
}
