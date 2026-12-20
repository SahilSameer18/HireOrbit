import { hashToken } from '../../shared/crypto.js';
import { computeReceiptExpiry } from '../../shared/retention.js';
import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { applyCapture, lifecycleEvent, prepareIdentity } from '../applications/application.service.js';
import { reduceApplication } from '../lifecycle/lifecycle.reducer.js';
import { createMatchingService } from '../matching/matching.service.js';
import { inspectCandidate } from '../matching/matching.policy.js';
import { enqueueReviewNotifications } from '../notifications/notification.intents.js';
import { captureEnvelopeSchema, internalCaptureEnvelopeSchema } from './capture.validation.js';

const TRUSTED_AUTOMATED_EVIDENCE = new Set(['SUPPORTED_CONFIRMATION', 'KNOWN_THREAD', 'RULE_EXTRACTED']);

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

/** Deduplicate candidate lists shown in Review by applicationId without losing match reasons. */
function mergeCandidates(base = [], extra = []) {
  const byAppId = new Map();

  for (const item of [...base, ...extra]) {
    if (!item?.applicationId) {
      continue;
    }

    const existing = byAppId.get(item.applicationId);

    if (!existing) {
      byAppId.set(item.applicationId, item);
    } else {
      byAppId.set(item.applicationId, {
        ...existing,
        reasons: [...new Set([...(existing.reasons || []), ...(item.reasons || [])])],
      });
    }
  }

  return Array.from(byAppId.values());
}

/** Construct durable capture ingestion; integrations must use ingestInternal with server-verified identity. */
export function createCaptureService({ db }) {
  const matching = createMatchingService();

  /** Execute validated capture ingestion inside an existing owner transaction. */
  async function executeCaptureInTx(tx, {
    userId,
    envelope,
    applicationId = null,
    expectedVersion = undefined,
    trustedRule = false,
    extraCandidates = [],
    forceReviewReasons = [],
    confirmedByUser = false,
  }) {
    let identity = prepareIdentity(envelope.fields);
    const requestHash = hashToken(JSON.stringify({
      ...envelope,
      captureId: undefined,
      applicationId,
      expectedVersion,
    }));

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

      if (expectedVersion !== undefined && target.version !== expectedVersion || target.archivedAt) {
        throw new ConflictError('Application changed or was archived');
      }

      // Bind targeted events to the selected record while retaining idempotency over the original request.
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
    const ruleVersionTag = envelope.evidence.ruleKey
      ? `${envelope.evidence.ruleKey}:v${envelope.evidence.ruleVersion || 1}`
      : null;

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
        ruleVersion: ruleVersionTag,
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
        candidates: mergeCandidates([candidate], extraCandidates),
        reasons: candidate.reasons,
      };
    } else if (forceReviewReasons.length > 0 && extraCandidates.length > 0) {
      match = {
        decision: 'NEEDS_REVIEW',
        applicationId: null,
        identity,
        candidates: mergeCandidates([], extraCandidates),
        reasons: [],
      };
    } else {
      match = await matching.findMatch(tx, { userId, incoming });
      match.candidates = mergeCandidates(match.candidates, extraCandidates);
    }

    const current = match.applicationId ? await tx.application.findFirst({
      where: { id: match.applicationId, userId },
    }) : null;

    // Only server-authenticated adapters may supply the explicit confirmation flag.
    const userConfirmed = (confirmedByUser || ['MANUAL', 'QUICK_CAPTURE'].includes(envelope.captureSource)) &&
      envelope.evidence.type === 'USER_CONFIRMED';
    const automatedTrusted = trustedRule &&
      envelope.evidence.ruleState === 'ACTIVE' &&
      TRUSTED_AUTOMATED_EVIDENCE.has(envelope.evidence.type);

    const event = lifecycleEvent(capture, {
      timezone: owner.timezone,
      userConfirmed,
      envelope,
    });
    const reduction = reduceApplication(current, event);
    const reasons = [...reduction.reviewReasons, ...forceReviewReasons];

    if (!userConfirmed && !automatedTrusted) {
      reasons.push(
        trustedRule && envelope.evidence.ruleState !== 'ACTIVE'
          ? 'RULE_IN_SHADOW_OR_DISABLED'
          : 'UNVALIDATED_SOURCE_REQUIRES_REVIEW',
      );
    }

    if (match.decision === 'NEEDS_REVIEW') {
      reasons.push(...match.reasons);
    }

    if (!identity.companyKey || !identity.roleKey) {
      reasons.push('INCOMPLETE_APPLICATION_IDENTITY');
    }

    if (reasons.length > 0) {
      const urgent = ['SCREENING_REQUESTED', 'ASSESSMENT_REQUESTED', 'INTERVIEW_INVITED',
        'INTERVIEW_RESCHEDULED', 'OFFER_RECEIVED', 'REJECTED', 'DOCUMENTS_REQUESTED'].includes(envelope.kind);
      const review = await tx.reviewItem.create({
        data: {
          userId,
          captureEventId: capture.id,
          candidates: match.candidates,
          proposedChanges: {
            kind: envelope.kind,
            fields: envelope.fields,
            timing: envelope.timing || null,
            captureSource: envelope.captureSource,
            evidence: envelope.evidence,
            ...(envelope.externalEventId ? { externalEventId: envelope.externalEventId } : {}),
          },
          reason: [...new Set(reasons)].join(', '),
          priority: urgent ? 'URGENT' : 'NORMAL',
        },
      });

      if (urgent) {
        await enqueueReviewNotifications(tx, { ...review, userId }, { now });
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
      userConfirmed: userConfirmed || automatedTrusted,
      expectedVersion,
      now,
    });
    await setReceiptState(tx, userId, envelope, 'COMMITTED');

    return captureResult(tx, userId, { ...capture, state: 'COMMITTED' });
  }

  /** Commit a manual/Quick Capture event or persist one review item, with retry-safe receipts. */
  async function ingest({ userId, envelope: input, applicationId, expectedVersion }) {
    const envelope = captureEnvelopeSchema.parse(input);

    return withOwnerTransaction(db, userId, async (tx) => executeCaptureInTx(tx, {
      userId,
      envelope,
      applicationId,
      expectedVersion,
      trustedRule: false,
    }));
  }

  /** Commit or review a server-verified adapter event using an optional caller owner transaction. */
  async function ingestInternal({
    userId,
    envelope: input,
    applicationId = null,
    expectedVersion = undefined,
    trustedRule = false,
    extraCandidates = [],
    forceReviewReasons = [],
    confirmedByUser = false,
    tx = null,
  }) {
    const envelope = internalCaptureEnvelopeSchema.parse(input);

    if (tx) {
      return executeCaptureInTx(tx, {
        userId,
        envelope,
        applicationId,
        expectedVersion,
        trustedRule,
        extraCandidates,
        forceReviewReasons,
        confirmedByUser,
      });
    }

    return withOwnerTransaction(db, userId, async (innerTx) => executeCaptureInTx(innerTx, {
      userId,
      envelope,
      applicationId,
      expectedVersion,
      trustedRule,
      extraCandidates,
      forceReviewReasons,
      confirmedByUser,
    }));
  }

  return { ingest, ingestInternal };
}
