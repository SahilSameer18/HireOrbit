import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { applyCapture, prepareIdentity } from '../applications/application.service.js';
import { internalCaptureEnvelopeSchema } from '../capture/capture.validation.js';
import { captureResult, setReceiptState } from '../capture/capture.service.js';
import { TERMINAL_STAGES } from '../lifecycle/lifecycle.reducer.js';
import { resolveCompanyAlias } from '../matching/matching.service.js';
import {
  reconcileCaptureRequests,
  applyConversationEffects,
} from '../conversations/conversation-request.service.js';
import {
  snapshotConversationState,
  recordConversationChanges,
} from '../conversations/conversation-audit.service.js';

/** Build owner-scoped review queries and transactional exception resolution. */
export function createReviewService({ db }) {
  /** List pending exceptions in stable urgency order without returning raw source envelopes. */
  async function list({ userId, limit = 50, cursor }) {
    if (cursor) {
      const item = await db.prisma.reviewItem.findFirst({ where: { id: cursor, userId } });

      if (!item) {
        throw new NotFoundError('Review cursor not found');
      }
    }

    const items = await db.prisma.reviewItem.findMany({
      where: { userId, state: 'PENDING' },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      include: { captureEvent: { select: { normalizedFields: true } } },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    return {
      items: items.slice(0, limit).map(({ captureEvent, ...item }) => ({
        ...item,
        proposedChanges: {
          ...item.proposedChanges,
          dateCandidate: captureEvent.normalizedFields.gmailDateCandidate || null,
          requestEffects: captureEvent.normalizedFields.gmailEffects || null,
        },
      })),
      nextCursor: items.length > limit ? items[limit - 1].id : null,
    };
  }

  /** Claim an expected review version and save its entire decision in one transaction. */
  async function resolve({ userId, id, resolution }) {
    return withOwnerTransaction(db, userId, async (tx) => {
      const review = await tx.reviewItem.findFirst({
        where: { id, userId },
        include: { captureEvent: true },
      });

      if (!review) {
        throw new NotFoundError();
      }

      if (review.state !== 'PENDING' || review.version !== resolution.expectedVersion) {
        throw new ConflictError('Review has already changed');
      }

      const now = new Date();
      const claim = await tx.reviewItem.updateMany({
        where: { id, userId, state: 'PENDING', version: resolution.expectedVersion },
        data: {
          state: resolution.decision === 'IGNORE' ? 'REJECTED' : 'APPROVED',
          version: { increment: 1 },
          resolvedAt: now,
        },
      });

      if (claim.count !== 1) {
        throw new ConflictError('Another request resolved this review');
      }

      const reviewNotifications = {
        userId,
        OR: [{ dedupKey: `review:${id}` }, { dedupKey: { startsWith: `review:${id}:` } }],
      };
      const sending = await tx.notificationOutbox.findFirst({
        where: {
          ...reviewNotifications,
          state: 'SENDING',
          OR: [{ leaseUntil: null }, { leaseUntil: { gt: now } }],
        },
      });

      if (sending) {
        throw new ConflictError('Review notification is being dispatched; retry shortly');
      }

      await tx.notificationOutbox.updateMany({
        where: {
          ...reviewNotifications,
          OR: [
            { state: { in: ['QUEUED', 'FAILED'] } },
            { state: 'SENDING', leaseUntil: { lte: now } },
          ],
        },
        data: { state: 'CANCELLED', leaseUntil: null },
      });

      const capture = review.captureEvent;
      const original = capture.normalizedFields.envelope;
      const conversationContext = {
        userId,
        captureId: capture.id,
        applicationId: resolution.applicationId || null,
        effects: capture.normalizedFields.gmailEffects,
        targetTaskId: original.targetTaskId,
      };
      const beforeConversation =
        capture.captureSource === 'GMAIL'
          ? await snapshotConversationState(tx, conversationContext)
          : null;

      if (resolution.decision === 'IGNORE') {
        await reconcileCaptureRequests(tx, { userId, captureId: capture.id, ignore: true, now });
        await tx.captureEvent.update({ where: { id: capture.id }, data: { state: 'IGNORED' } });
        await setReceiptState(tx, userId, original, 'IGNORED');

        const audit = await tx.auditLog.create({
          data: {
            userId,
            entityType: 'REVIEW',
            entityId: id,
            action: 'REVIEW_IGNORED',
            beforeDiff: { state: 'PENDING' },
            afterDiff: { state: 'REJECTED', captureEventId: capture.id },
            expectedVersion: review.version + 1,
          },
        });
        await recordConversationChanges(tx, {
          ...conversationContext,
          auditId: audit.id,
          before: beforeConversation,
        });

        const acknowledgement = await captureResult(tx, userId, { ...capture, state: 'IGNORED' });

        return { ...acknowledgement, auditId: audit.id };
      }

      const changedKind = resolution.kind && resolution.kind !== original.kind;
      const envelope = internalCaptureEnvelopeSchema.parse({
        ...original,
        kind: resolution.kind || original.kind,
        fields: {
          ...original.fields,
          ...resolution.fields,
          ...(changedKind ? { requestManaged: false } : {}),
        },
        timing: resolution.timing || original.timing,
      });
      const identity = await resolveCompanyAlias(tx, {
        userId,
        identity: prepareIdentity(envelope.fields),
      });

      if (resolution.decision === 'ATTACH') {
        const application = await tx.application.findFirst({
          where: { id: resolution.applicationId, userId },
        });

        if (!application) {
          throw new NotFoundError();
        }

        if (
          (TERMINAL_STAGES.has(application.stage) || application.archivedAt) &&
          !resolution.confirmReopen
        ) {
          throw new ConflictError(
            'Confirm reopening this application before attaching new activity',
          );
        }
      }

      const applied = await applyCapture(tx, {
        userId,
        capture,
        identity,
        applicationId: resolution.applicationId || null,
        expectedVersion: resolution.expectedApplicationVersion,
        envelope,
        userConfirmed: true,
        reviewed: true,
        now,
      });

      if (capture.connectionId && capture.externalThreadId) {
        const conversation = await tx.conversation.findUnique({
          where: {
            userId_connectionId_externalThreadId: {
              userId,
              connectionId: capture.connectionId,
              externalThreadId: capture.externalThreadId,
            },
          },
        });

        if (conversation) {
          const eventRow = await tx.applicationEvent.findFirst({
            where: { userId, captureEventId: capture.id, applicationId: applied.applicationId },
            select: { id: true },
          });

          await tx.applicationThread.upsert({
            where: {
              applicationId_conversationId: {
                applicationId: applied.applicationId,
                conversationId: conversation.id,
              },
            },
            create: {
              userId,
              applicationId: applied.applicationId,
              conversationId: conversation.id,
              associationState: 'CONFIRMED',
              evidenceEventId: eventRow?.id || null,
            },
            update: {
              associationState: 'CONFIRMED',
              evidenceEventId: eventRow?.id || null,
            },
          });
        }
      }

      await reconcileCaptureRequests(tx, {
        userId,
        captureId: capture.id,
        applicationId: applied.applicationId,
        envelope,
        now,
      });

      if (!changedKind) {
        await applyConversationEffects(tx, {
          userId,
          applicationId: applied.applicationId,
          captureId: capture.id,
          effects: capture.normalizedFields.gmailEffects,
          occurredAt: new Date(original.occurredAt),
          now,
        });
      }

      await tx.captureEvent.update({
        where: { id: capture.id },
        data: {
          normalizedFields: { ...capture.normalizedFields, resolution: { envelope, identity } },
        },
      });
      await recordConversationChanges(tx, {
        ...conversationContext,
        applicationId: applied.applicationId,
        auditId: applied.auditId,
        before: beforeConversation,
      });
      await setReceiptState(tx, userId, original, 'COMMITTED');

      return captureResult(tx, userId, { ...capture, state: 'COMMITTED' });
    });
  }

  return { list, resolve };
}
