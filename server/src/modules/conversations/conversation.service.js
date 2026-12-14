import crypto from 'node:crypto';

import { cursorCondition, pageResult } from '../../shared/pagination.js';
import { computeReceiptExpiry } from '../../shared/retention.js';
import { withOwnerTransaction } from '../../shared/transaction.js';
import { assertOwned, ConflictError, NotFoundError } from '../../utils/errors.js';
import { prepareIdentity } from '../applications/application.service.js';
import { inspectCandidate } from '../matching/matching.policy.js';
import { resolveCompanyAlias } from '../matching/matching.service.js';
import { assertNotSending } from '../tasks/task.service.js';
import {
  persistParsedRequests,
  applyConversationEffects,
  reconcileCaptureRequests,
} from './conversation-request.service.js';
import {
  snapshotConversationState,
  recordConversationChanges,
} from './conversation-audit.service.js';

const PARSER_KIND_TO_CORE = {
  APPLICATION_CONFIRMED: 'APPLICATION_CONFIRMED',
  OUTREACH_SENT: 'OUTREACH_SENT',
  FOLLOWUP_SENT: 'FOLLOWUP_SENT',
  RECRUITER_REPLY: 'RECRUITER_REPLIED',
  ACKNOWLEDGMENT: 'RECEIPT_RECEIVED',
  DOCUMENTS_REQUESTED: 'DOCUMENTS_REQUESTED',
  ASSESSMENT_REQUESTED: 'ASSESSMENT_REQUESTED',
  INTERVIEW_INVITED: 'INTERVIEW_INVITED',
  INTERVIEW_RESCHEDULED: 'INTERVIEW_RESCHEDULED',
  INTERVIEW_CANCELLED: 'INTERVIEW_CANCELLED',
  REJECTED: 'REJECTED',
  OFFER_RECEIVED: 'OFFER_RECEIVED',
  UNKNOWN_RELEVANT: 'RECRUITER_REPLIED',
};

const NON_ADVANCING_KINDS = new Set(['BOUNCE', 'OUT_OF_OFFICE']);

/** Format public ConversationRequest dates without inventing UTC instants on date-only columns. */
function publicRequest(reqRow) {
  return {
    id: reqRow.id,
    conversationId: reqRow.conversationId,
    applicationId: reqRow.applicationId,
    contactId: reqRow.contactId,
    requestKind: reqRow.requestKind,
    requestKey: reqRow.requestKey,
    originEventId: reqRow.originEventId,
    state: reqRow.state,
    actualDueAt: reqRow.actualDueAt?.toISOString() || null,
    dueDate: reqRow.dueDate?.toISOString().slice(0, 10) || null,
    promisedDate: reqRow.promisedDate?.toISOString().slice(0, 10) || null,
    timezone: reqRow.timezone,
    resolutionEventId: reqRow.resolutionEventId,
    version: reqRow.version,
    createdAt: reqRow.createdAt.toISOString(),
    updatedAt: reqRow.updatedAt.toISOString(),
    ...(reqRow.application ? { application: reqRow.application } : {}),
  };
}

/** Determine whether a parsed rule + evidence pair qualifies for trusted non-user-confirmed execution. */
function buildEvidenceEnvelope(parsed, coreKind) {
  if (parsed.eventKind === 'UNKNOWN_RELEVANT') {
    return {
      type: 'UNKNOWN',
      ruleKey: parsed.ruleKey,
      ruleVersion: parsed.ruleVersion || 1,
      ruleState: parsed.ruleState || 'SHADOW',
    };
  }

  let type = 'RULE_EXTRACTED';

  if (coreKind === 'APPLICATION_CONFIRMED') {
    type = 'SUPPORTED_CONFIRMATION';
  }

  return {
    type,
    ruleKey: parsed.ruleKey,
    ruleVersion: parsed.ruleVersion || 1,
    ruleState: parsed.ruleState || 'SHADOW',
  };
}

/** Map parser date extraction cleanly into capture timing fields, leaving ambiguous dates unconfirmed. */
function buildTimingFromDateCandidate(dateCandidate, ownerTimezone) {
  if (!dateCandidate) {
    return undefined;
  }

  const timezone = dateCandidate.timezone || ownerTimezone || 'Asia/Kolkata';

  if (!dateCandidate.ambiguous && dateCandidate.resolvedInstant) {
    return {
      dueAt: dateCandidate.resolvedInstant,
      timezone,
      confirmed: true,
    };
  }

  if (!dateCandidate.ambiguous && dateCandidate.resolvedDate) {
    return {
      dueDate: dateCandidate.resolvedDate,
      timezone,
      confirmed: true,
    };
  }

  return {
    timezone,
    confirmed: false,
  };
}

/** Build conversation-thread coordination, open-request resolution, and Gmail-to-capture bridge. */
export function createConversationService({ db, captureService }) {
  /** Atomically bridge one parsed Gmail event through thread matching, capture ingestion, and request creation. */
  async function ingestParsedGmailMessage({
    userId,
    connectionId,
    messageId,
    threadId,
    parsed,
    verifyFence = null,
    now = new Date(),
  }) {
    if (parsed.disposition === 'IGNORE') {
      return { disposition: 'IGNORED', captured: false };
    }

    const externalThreadId = threadId || messageId;

    return withOwnerTransaction(db, userId, async (tx) => {
      if (typeof verifyFence === 'function') {
        await verifyFence(tx);
      }

      const owner = await tx.user.findUnique({ where: { id: userId }, select: { timezone: true } });

      assertOwned(owner, 'Workspace owner not found');

      const occurredAt = new Date(parsed.occurredAt || now);
      const existingConv = await tx.conversation.findUnique({
        where: {
          userId_connectionId_externalThreadId: { userId, connectionId, externalThreadId },
        },
      });

      const conversation = existingConv
        ? await tx.conversation.update({
            where: { id: existingConv.id },
            data: {
              lastMessageAt:
                existingConv.lastMessageAt > occurredAt ? existingConv.lastMessageAt : occurredAt,
              version: { increment: 1 },
            },
          })
        : await tx.conversation.create({
            data: {
              userId,
              connectionId,
              externalThreadId,
              lastMessageAt: occurredAt,
            },
          });

      // Bounces and out-of-office messages stay channel evidence only without moving stages or review queues.
      if (NON_ADVANCING_KINDS.has(parsed.eventKind)) {
        const sourceKey = `GMAIL:${connectionId}`;
        const existingReceipt = await tx.sourceReceipt.findUnique({
          where: {
            userId_sourceKey_externalEventKey: { userId, sourceKey, externalEventKey: messageId },
          },
          select: { id: true },
        });

        if (!existingReceipt) {
          await tx.sourceReceipt.create({
            data: {
              userId,
              sourceKey,
              externalEventKey: messageId,
              disposition: parsed.eventKind,
              expiryAt: computeReceiptExpiry({ now }),
            },
          });
        }

        return {
          disposition: parsed.eventKind,
          conversationId: conversation.id,
          captured: false,
        };
      }

      let coreKind = PARSER_KIND_TO_CORE[parsed.eventKind] || 'RECRUITER_REPLIED';
      const forceReviewReasons = [];
      const extraCandidates = [];

      if (parsed.eventKind === 'UNKNOWN_RELEVANT') {
        forceReviewReasons.push('UNKNOWN_RELEVANT_SIGNAL');
      }

      if (
        parsed.dateCandidate?.ambiguous &&
        [
          'INTERVIEW_INVITED',
          'INTERVIEW_RESCHEDULED',
          'ASSESSMENT_REQUESTED',
          'OFFER_RECEIVED',
        ].includes(coreKind)
      ) {
        forceReviewReasons.push('AMBIGUOUS_DEADLINE_REQUIRES_CONFIRMATION');
      }

      // Inspect existing confirmed ApplicationThread associations without collapsing distinct roles blindly.
      const threadLinks = await tx.applicationThread.findMany({
        where: { userId, conversationId: conversation.id, associationState: 'CONFIRMED' },
        include: { application: true },
      });

      const incomingIdentity = await resolveCompanyAlias(tx, {
        userId,
        identity: prepareIdentity(parsed.fields || {}),
      });
      const incoming = {
        ...incomingIdentity,
        kind: coreKind,
        occurredAt: occurredAt.toISOString(),
      };

      let targetApplicationId = null;
      let targetApplicationVersion;

      if (threadLinks.length === 1) {
        const app = threadLinks[0].application;
        const inspected = inspectCandidate(incoming, app);
        const conflictReasons = inspected.reasons.filter((reason) => reason !== 'MISSING_ROLE');

        if (conflictReasons.length === 0) {
          targetApplicationId = app.id;
          targetApplicationVersion = app.version;
        } else {
          extraCandidates.push(inspected);
          forceReviewReasons.push('THREAD_ROLE_MISMATCH');
        }
      } else if (threadLinks.length > 1) {
        const inspectedAll = threadLinks.map((link) =>
          inspectCandidate(incoming, link.application),
        );
        const compatible = inspectedAll.filter((cand) => cand.reasons.length === 0);

        if (
          compatible.length === 1 &&
          (incoming.roleKey || incoming.jobUrlKey || incoming.externalJobId)
        ) {
          targetApplicationId = compatible[0].applicationId;
          const matchedApp = threadLinks.find(
            (l) => l.applicationId === targetApplicationId,
          )?.application;
          targetApplicationVersion = matchedApp?.version;
        } else {
          extraCandidates.push(...inspectedAll);
          forceReviewReasons.push('MULTI_ROLE_THREAD_AMBIGUOUS');
        }
      }

      const envelopeFields = {
        ...(parsed.fields || {}),
        ...(parsed.requestHints?.requests?.length ? { requestManaged: true } : {}),
      };

      // If an interview reschedule/cancel lacks a single unambiguous open interview task target, route cleanly to Review.
      let targetTaskId;
      let expectedTaskGeneration;

      if (['INTERVIEW_RESCHEDULED', 'INTERVIEW_CANCELLED'].includes(coreKind)) {
        if (targetApplicationId) {
          const openInterviewTasks = await tx.actionTask.findMany({
            where: {
              userId,
              applicationId: targetApplicationId,
              state: 'OPEN',
              OR: [{ type: 'INTERVIEW' }, { logicalKey: { contains: ':INTERVIEW:' } }],
            },
            select: { id: true, generation: true },
          });

          if (openInterviewTasks.length === 1) {
            targetTaskId = openInterviewTasks[0].id;
            expectedTaskGeneration = openInterviewTasks[0].generation;
          }
        }

        if (!targetTaskId) {
          coreKind = 'RECRUITER_REPLIED';
          forceReviewReasons.push('INTERVIEW_TASK_TARGET_REQUIRED');
        }
      }

      const evidence = buildEvidenceEnvelope(parsed, coreKind);

      if (
        targetApplicationId &&
        threadLinks.length === 1 &&
        forceReviewReasons.length === 0 &&
        parsed.ruleState === 'ACTIVE'
      ) {
        evidence.type = 'KNOWN_THREAD';
      }

      const timing = buildTimingFromDateCandidate(parsed.dateCandidate, owner.timezone);
      const envelope = {
        schemaVersion: 1,
        captureId: crypto.randomUUID(),
        captureSource: 'GMAIL',
        channel: parsed.channel || 'OTHER',
        connectionId,
        externalEventId: messageId,
        externalThreadId,
        kind: coreKind,
        occurredAt: occurredAt.toISOString(),
        fields: envelopeFields,
        evidence,
        ...(timing ? { timing } : {}),
        ...(targetTaskId ? { targetTaskId, expectedTaskGeneration } : {}),
      };

      const effects = {
        conversationId: conversation.id,
        isSent: Boolean(parsed.isSent),
        resolvedKeys: parsed.requestHints?.resolvedKeys || [],
        noFollowUpRequested: Boolean(parsed.requestHints?.noFollowUpRequested),
        senderEmail: parsed.senderEmail || null,
        promisedDate: parsed.requestHints?.promisedDate || null,
      };
      let beforeConversation = await snapshotConversationState(tx, {
        userId,
        applicationId: targetApplicationId,
        effects,
        targetTaskId,
      });
      const captureRes = await captureService.ingestInternal({
        userId,
        envelope,
        applicationId: targetApplicationId,
        expectedVersion: targetApplicationVersion,
        trustedRule: true,
        extraCandidates,
        forceReviewReasons,
        tx,
      });

      if (captureRes.duplicate) {
        return {
          disposition: captureRes.state,
          conversationId: conversation.id,
          captureResult: captureRes,
          captured: false,
        };
      }

      if (captureRes.state === 'COMMITTED' && !targetApplicationId) {
        beforeConversation = await snapshotConversationState(tx, {
          userId,
          captureId: captureRes.captureEventId,
          applicationId: captureRes.applicationId,
          effects,
        });
      }

      // Attach thread association when committed to a concrete application.
      if (captureRes.state === 'COMMITTED' && captureRes.applicationId) {
        const eventRow = await tx.applicationEvent.findFirst({
          where: {
            userId,
            captureEventId: captureRes.captureEventId,
            applicationId: captureRes.applicationId,
          },
          select: { id: true },
        });

        await tx.applicationThread.upsert({
          where: {
            applicationId_conversationId: {
              applicationId: captureRes.applicationId,
              conversationId: conversation.id,
            },
          },
          create: {
            userId,
            applicationId: captureRes.applicationId,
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

      await persistParsedRequests(tx, {
        userId,
        conversationId: conversation.id,
        applicationId: captureRes.applicationId || null,
        originEventId: captureRes.captureEventId,
        parsed,
        ownerTimezone: owner.timezone,
        now,
        confirmed: captureRes.state === 'COMMITTED',
      });

      const capture = await tx.captureEvent.findFirst({
        where: { id: captureRes.captureEventId, userId },
      });
      await tx.captureEvent.update({
        where: { id: capture.id },
        data: {
          normalizedFields: {
            ...capture.normalizedFields,
            gmailEffects: effects,
            gmailDateCandidate: parsed.dateCandidate || null,
          },
        },
      });

      if (captureRes.state === 'COMMITTED') {
        await applyConversationEffects(tx, {
          userId,
          applicationId: captureRes.applicationId,
          captureId: capture.id,
          effects,
          occurredAt,
          now,
        });
        await recordConversationChanges(tx, {
          userId,
          auditId: captureRes.auditId,
          before: beforeConversation,
          captureId: capture.id,
          applicationId: captureRes.applicationId,
          effects,
          targetTaskId,
        });
      }

      return {
        disposition: captureRes.state,
        conversationId: conversation.id,
        captureResult: captureRes,
        captured: true,
      };
    });
  }

  /** List bounded owner-scoped open or resolved ConversationRequests without exposing raw mail text. */
  async function listRequests({ userId, query }) {
    const where = {
      userId,
      ...(query.state ? { state: query.state } : {}),
      ...(query.applicationId
        ? {
            AND: [
              {
                OR: [
                  { applicationId: query.applicationId },
                  ...(query.conversationId ? [{ applicationId: null }] : []),
                ],
              },
            ],
          }
        : {}),
      ...(query.conversationId ? { conversationId: query.conversationId } : {}),
      ...cursorCondition(query.cursor),
    };

    const rows = await db.prisma.conversationRequest.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: {
        application: {
          select: { id: true, company: true, roleTitle: true, stage: true },
        },
      },
    });

    const page = pageResult(rows, query.limit);

    return {
      items: page.items.map(publicRequest),
      nextCursor: page.nextCursor,
    };
  }

  /** Resolve one specific ConversationRequest atomically with version guard without closing unrelated requests. */
  async function resolveRequest({ userId, id, expectedVersion }) {
    const now = new Date();

    return withOwnerTransaction(db, userId, async (tx) => {
      const current = await tx.conversationRequest.findFirst({
        where: { id, userId },
      });

      assertOwned(current, 'Conversation request not found');

      if (current.state !== 'OPEN' || current.version !== expectedVersion) {
        throw new ConflictError('Conversation request has changed or is already resolved');
      }

      const claimed = await tx.conversationRequest.updateMany({
        where: { id, userId, state: 'OPEN', version: expectedVersion },
        data: {
          state: 'RESOLVED',
          version: { increment: 1 },
          updatedAt: now,
        },
      });

      if (claimed.count !== 1) {
        throw new ConflictError('Conversation request was modified concurrently');
      }

      const linkedTasks = await tx.actionTask.findMany({
        where: { userId, conversationRequestId: id, state: 'OPEN' },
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

      const updated = await tx.conversationRequest.findUnique({ where: { id } });

      await tx.auditLog.create({
        data: {
          userId,
          entityType: 'CONVERSATION_REQUEST',
          entityId: id,
          action: 'REQUEST_RESOLVED',
          beforeDiff: { state: current.state, version: current.version },
          afterDiff: { state: updated.state, version: updated.version },
          expectedVersion,
        },
      });

      return { request: publicRequest(updated) };
    });
  }

  /** Confirm one owned request deadline without resolving it or changing its application stage. */
  async function confirmRequestTiming({ userId, id, expectedVersion, timing }) {
    return withOwnerTransaction(db, userId, async (tx) => {
      const current = await tx.conversationRequest.findFirst({ where: { id, userId } });
      assertOwned(current, 'Conversation request not found');

      if (current.state !== 'OPEN' || current.version !== expectedVersion) {
        throw new ConflictError('Conversation request has changed');
      }

      const capture = await tx.captureEvent.findFirst({
        where: { id: current.originEventId, userId, state: 'COMMITTED' },
      });

      if (!capture || !current.applicationId) {
        throw new ConflictError('Confirm this request in Review before changing its deadline');
      }

      const now = new Date();
      await reconcileCaptureRequests(tx, {
        userId,
        captureId: capture.id,
        requestId: id,
        applicationId: current.applicationId,
        envelope: { fields: { requestManaged: true }, timing },
        now,
      });
      const updated = await tx.conversationRequest.findUnique({ where: { id } });
      await tx.auditLog.create({
        data: {
          userId,
          entityType: 'CONVERSATION_REQUEST',
          entityId: id,
          action: 'REQUEST_TIMING_CONFIRMED',
          beforeDiff: publicRequest(current),
          afterDiff: publicRequest(updated),
          expectedVersion: updated.version,
        },
      });

      return { request: publicRequest(updated) };
    });
  }

  /** Page the conversations and their bounded initial request previews for one owned application. */
  async function listApplicationConversations({ userId, applicationId, query = { limit: 25 } }) {
    const application = await db.prisma.application.findFirst({
      where: { id: applicationId, userId },
      select: { id: true },
    });

    assertOwned(application, 'Application not found');

    const rows = await db.prisma.conversation.findMany({
      where: {
        userId,
        applicationThreads: { some: { userId, applicationId } },
        ...cursorCondition(query.cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: {
        applicationThreads: {
          where: { userId, applicationId },
          select: { associationState: true },
        },
        requests: {
          where: { userId, OR: [{ applicationId }, { applicationId: null }] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 26,
        },
      },
    });
    const page = pageResult(rows, query.limit);

    return {
      conversations: page.items.map((conversation) => {
        const requests = pageResult(conversation.requests, 25);

        return {
          conversationId: conversation.id,
          connectionId: conversation.connectionId,
          externalThreadId: conversation.externalThreadId,
          associationState: conversation.applicationThreads[0].associationState,
          lastMessageAt: conversation.lastMessageAt.toISOString(),
          requests: requests.items.map(publicRequest),
          requestsNextCursor: requests.nextCursor,
        };
      }),
      nextCursor: page.nextCursor,
    };
  }

  return {
    ingestParsedGmailMessage,
    listRequests,
    resolveRequest,
    confirmRequestTiming,
    listApplicationConversations,
  };
}
