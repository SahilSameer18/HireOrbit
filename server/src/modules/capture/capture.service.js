import { hashToken } from '../../shared/crypto.js';
import { computeReceiptExpiry } from '../../shared/retention.js';
import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { applyCapture, lifecycleEvent, prepareIdentity } from '../applications/application.service.js';
import { reduceApplication } from '../lifecycle/lifecycle.reducer.js';
import { createMatchingService } from '../matching/matching.service.js';
import { inspectCandidate } from '../matching/matching.policy.js';
import { captureEnvelopeSchema } from './capture.validation.js';

/** Build the source receipt identity from server-scoped provider identity or a manual capture UUID. */
export function receiptIdentity(userId, envelope) {
  return {
    userId,
    sourceKey: `${envelope.captureSource}:${envelope.connectionId || 'manual'}`,
    externalEventKey: envelope.externalEventId || envelope.captureId,
  };
}

/** Update a durable receipt without consuming another event during review or undo. */
export async function setReceiptState(tx, userId, envelope, state) {
  await tx.sourceReceipt.update({
    where: { userId_sourceKey_externalEventKey: receiptIdentity(userId, envelope) },
    data: { disposition: state },
  });
}

/** Return stable acknowledgement IDs without exposing the stored source envelope. */
export async function captureResult(tx, userId, capture, duplicate = false) {
  const event = await tx.applicationEvent.findFirst({
    where: { userId, captureEventId: capture.id },
    select: { applicationId: true, metadata: true },
  });
  const review = await tx.reviewItem.findUnique({
    where: { captureEventId_userId: { captureEventId: capture.id, userId } },
    select: { id: true, state: true, version: true },
  });

  return {
    captureEventId: capture.id,
    state: capture.state,
    duplicate,
    applicationId: event?.applicationId || null,
    auditId: event?.metadata?.auditId || null,
    review,
  };
}

/** Construct durable capture ingestion; integrations must supply their own authenticated owner context. */
export function createCaptureService({ db }) {
  const matching = createMatchingService();

  /** Commit a confirmed unambiguous capture or persist one review item, with retry-safe receipts. */
  async function ingest({ userId, envelope: input, applicationId, expectedVersion }) {
    const envelope = captureEnvelopeSchema.parse(input);
    let identity = prepareIdentity(envelope.fields);
    const requestHash = hashToken(JSON.stringify({
      ...envelope,
      captureId: undefined,
      applicationId,
      expectedVersion,
    }));

    return withOwnerTransaction(db, userId, async (tx) => {
      const receiptKey = receiptIdentity(userId, envelope);
      const byCaptureId = await tx.captureEvent.findUnique({
        where: { userId_captureId: { userId, captureId: envelope.captureId } },
      });
      const receipt = await tx.sourceReceipt.findUnique({
        where: { userId_sourceKey_externalEventKey: receiptKey },
      });
      const byProvider = envelope.externalEventId ? await tx.captureEvent.findFirst({
        where: { userId, connectionId: envelope.connectionId, externalEventId: envelope.externalEventId },
      }) : null;
      const existing = byCaptureId || byProvider;

      if (existing) {
        if (existing.normalizedFields.requestHash !== requestHash) {
          throw new ConflictError('Capture identity was already used for different data', 'CAPTURE_ID_CONFLICT');
        }

        return captureResult(tx, userId, existing, true);
      }

      if (receipt) {
        throw new ConflictError('This source event was already processed', 'SOURCE_ALREADY_PROCESSED');
      }

      const owner = await tx.user.findUnique({ where: { id: userId }, select: { timezone: true } });

      if (!owner) {
        throw new NotFoundError();
      }

      let target = null;

      if (applicationId) {
        target = await tx.application.findFirst({ where: { id: applicationId, userId } });

        if (!target) {
          throw new NotFoundError();
        }

        if (target.version !== expectedVersion || target.archivedAt) {
          throw new ConflictError('Application changed or was archived');
        }

        // Bind manual events to the selected record while retaining idempotency over the original request.
        const knownFields = {};

        for (const key of ['company', 'roleTitle', 'jobUrl', 'externalJobId', 'externalJobNamespace', 'location', 'salaryText']) {
          if (target[key]) {
            knownFields[key] = target[key];
          }
        }

        envelope.fields = { ...knownFields, ...envelope.fields };
        identity = prepareIdentity(envelope.fields);
      }

      const now = new Date();
      const capture = await tx.captureEvent.create({
        data: {
          userId,
          captureId: envelope.captureId,
          captureSource: envelope.captureSource,
          channel: envelope.channel,
          connectionId: envelope.connectionId,
          externalEventId: envelope.externalEventId,
          externalThreadId: envelope.externalThreadId,
          kind: envelope.kind,
          normalizedFields: { envelope, identity, requestHash },
          evidenceClass: envelope.evidence.type,
          occurredAt: new Date(envelope.occurredAt),
        },
      });

      await tx.sourceReceipt.create({
        data: {
          ...receiptKey,
          disposition: 'RECEIVED',
          expiryAt: computeReceiptExpiry({ now }),
        },
      });

      const incoming = { ...identity, kind: envelope.kind, occurredAt: envelope.occurredAt };
      let match;

      if (target) {
        const candidate = inspectCandidate(incoming, target);

        match = {
          decision: candidate.reasons.length ? 'NEEDS_REVIEW' : 'MATCH',
          applicationId: target.id,
          identity,
          candidates: [candidate],
          reasons: candidate.reasons,
        };
      } else {
        match = await matching.findMatch(tx, { userId, incoming });
      }
      const current = match.applicationId ? await tx.application.findFirst({
        where: { id: match.applicationId, userId },
      }) : null;
      const userConfirmed = ['MANUAL', 'QUICK_CAPTURE'].includes(envelope.captureSource) &&
        envelope.evidence.type === 'USER_CONFIRMED';
      const event = lifecycleEvent(capture, { timezone: owner.timezone, userConfirmed, envelope });
      const reduction = reduceApplication(current, event);
      const reasons = [...reduction.reviewReasons];

      if (!userConfirmed) {
        reasons.push('UNVALIDATED_SOURCE_REQUIRES_REVIEW');
      }

      if (match.decision === 'NEEDS_REVIEW') {
        reasons.push(...match.reasons);
      }

      if (!identity.companyKey || !identity.roleKey) {
        reasons.push('INCOMPLETE_APPLICATION_IDENTITY');
      }

      if (reasons.length > 0) {
        const urgent = ['SCREENING_REQUESTED', 'ASSESSMENT_REQUESTED', 'INTERVIEW_INVITED',
          'INTERVIEW_RESCHEDULED', 'OFFER_RECEIVED', 'REJECTED'].includes(envelope.kind);
        const review = await tx.reviewItem.create({
          data: {
            userId,
            captureEventId: capture.id,
            candidates: match.candidates,
            proposedChanges: { kind: envelope.kind, fields: envelope.fields, timing: envelope.timing || null },
            reason: [...new Set(reasons)].join(', '),
            priority: urgent ? 'URGENT' : 'NORMAL',
          },
        });

        if (urgent) {
          await tx.notificationOutbox.create({
            data: {
              userId,
              type: 'REVIEW_REQUIRED',
              channel: 'IN_APP',
              dedupKey: `review:${review.id}`,
              payload: { reviewId: review.id },
              scheduledAt: now,
            },
          });
        }

        await tx.captureEvent.update({ where: { id: capture.id }, data: { state: 'NEEDS_REVIEW' } });
        await setReceiptState(tx, userId, envelope, 'NEEDS_REVIEW');

        return captureResult(tx, userId, { ...capture, state: 'NEEDS_REVIEW' });
      }

      await applyCapture(tx, {
        userId,
        capture,
        identity: match.identity,
        applicationId: match.applicationId,
        envelope,
        userConfirmed,
        expectedVersion,
        now,
      });
      await setReceiptState(tx, userId, envelope, 'COMMITTED');

      return captureResult(tx, userId, { ...capture, state: 'COMMITTED' });
    });
  }

  return { ingest };
}
