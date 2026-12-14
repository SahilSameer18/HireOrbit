import crypto from 'node:crypto';

import { cursorCondition, pageResult } from '../../shared/pagination.js';
import { computeReceiptExpiry } from '../../shared/retention.js';
import { withOwnerTransaction } from '../../shared/transaction.js';
import { assertOwned, ConflictError, NotFoundError } from '../../utils/errors.js';
import { prepareIdentity } from '../applications/application.service.js';
import { inspectCandidate } from '../matching/matching.policy.js';
import { resolveCompanyAlias } from '../matching/matching.service.js';
import { assertNotSending } from '../tasks/task.service.js';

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

/** Build the deterministic TaskType matching a typed ConversationRequest and parsed date precision. */
function resolveTaskTypeForRequest(requestKind, dateCandidate) {
  if (requestKind === 'ASSESSMENT_REQUIRED') {
    if (!dateCandidate || dateCandidate.ambiguous) {
      return 'CONFIRM_DETAILS';
    }

    return 'ASSESSMENT_DEADLINE';
  }

  if (requestKind === 'INTERVIEW_CONFIRMATION') {
    if (!dateCandidate || dateCandidate.ambiguous) {
      return 'CONFIRM_DETAILS';
    }

    return 'INTERVIEW';
  }

  return 'REPLY_REQUIRED';
}

/** Build conversation-thread coordination, open-request resolution, and Gmail-to-capture bridge. */
export function createConversationService({ db, captureService }) {
  /** Create causal open ConversationRequest entries and linked owner-scoped ActionTasks safely. */
  async function persistParsedRequests(tx, {
    userId,
    conversationId,
    applicationId,
    originEventId,
    parsed,
    ownerTimezone,
    now,
  }) {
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

      const actualDueAt = !dateCand?.ambiguous && dateCand?.resolvedInstant
        ? new Date(dateCand.resolvedInstant)
        : null;
      const dueDate = !actualDueAt && !dateCand?.ambiguous && dateCand?.resolvedDate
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

      const taskType = resolveTaskTypeForRequest(item.requestKind, dateCand);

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

    // Apply explicit promised update date deferral cleanly without altering actual due deadlines.
    if (promisedDate && applicationId) {
      const deferUntil = new Date(promisedDate.getTime() + 24 * 60 * 60 * 1000);
      await tx.actionTask.updateMany({
        where: {
          userId,
          applicationId,
          state: 'OPEN',
          type: { in: ['COLD_FOLLOWUP', 'PORTAL_CHECKIN'] },
          OR: [{ remindAt: null }, { remindAt: { lt: deferUntil } }],
        },
        data: {
          remindAt: deferUntil,
          updatedAt: now,
        },
      });
    }

    return created;
  }

  /** Resolve only open ConversationRequests supported by outbound reply topics without closing sibling requests. */
  async function resolveRequestsFromOutbound(tx, {
    userId,
    conversationId,
    resolvedKeys = [],
    resolutionEventId,
    now,
  }) {
    if (!resolvedKeys.length) {
      return 0;
    }

    const openRequests = await tx.conversationRequest.findMany({
      where: {
        userId,
        conversationId,
        state: 'OPEN',
        requestKey: { in: resolvedKeys },
      },
      select: { id: true },
    });

    if (!openRequests.length) {
      return 0;
    }

    const reqIds = openRequests.map((r) => r.id);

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
  async function applyNoFollowUpPolicy(tx, { userId, senderEmail, applicationId, now }) {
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
              lastMessageAt: existingConv.lastMessageAt > occurredAt ? existingConv.lastMessageAt : occurredAt,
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
          where: { userId_sourceKey_externalEventKey: { userId, sourceKey, externalEventKey: messageId } },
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

      if (parsed.dateCandidate?.ambiguous && ['INTERVIEW_INVITED', 'INTERVIEW_RESCHEDULED', 'ASSESSMENT_REQUESTED', 'OFFER_RECEIVED'].includes(coreKind)) {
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
      const incoming = { ...incomingIdentity, kind: coreKind, occurredAt: occurredAt.toISOString() };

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
        const inspectedAll = threadLinks.map((link) => inspectCandidate(incoming, link.application));
        const compatible = inspectedAll.filter((cand) => cand.reasons.length === 0);

        if (compatible.length === 1 && (incoming.roleKey || incoming.jobUrlKey || incoming.externalJobId)) {
          targetApplicationId = compatible[0].applicationId;
          const matchedApp = threadLinks.find((l) => l.applicationId === targetApplicationId)?.application;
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

      if (targetApplicationId && threadLinks.length === 1 && forceReviewReasons.length === 0 && parsed.ruleState === 'ACTIVE') {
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

      // Attach thread association when committed to a concrete application.
      if (captureRes.state === 'COMMITTED' && captureRes.applicationId) {
        const eventRow = await tx.applicationEvent.findFirst({
          where: { userId, captureEventId: captureRes.captureEventId, applicationId: captureRes.applicationId },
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
        applicationId: captureRes.applicationId || targetApplicationId || null,
        originEventId: captureRes.captureEventId,
        parsed,
        ownerTimezone: owner.timezone,
        now,
      });

      if (parsed.isSent && parsed.requestHints?.resolvedKeys?.length) {
        await resolveRequestsFromOutbound(tx, {
          userId,
          conversationId: conversation.id,
          resolvedKeys: parsed.requestHints.resolvedKeys,
          resolutionEventId: captureRes.captureEventId,
          now,
        });
      }

      if (parsed.requestHints?.noFollowUpRequested) {
        await applyNoFollowUpPolicy(tx, {
          userId,
          senderEmail: parsed.senderEmail,
          applicationId: captureRes.applicationId || targetApplicationId || null,
          now,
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
      ...(query.applicationId ? { applicationId: query.applicationId } : {}),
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

  /** Return owner-scoped thread associations and request metadata for one application. */
  async function listApplicationConversations({ userId, applicationId }) {
    const application = await db.prisma.application.findFirst({
      where: { id: applicationId, userId },
      select: { id: true },
    });

    assertOwned(application, 'Application not found');

    const links = await db.prisma.applicationThread.findMany({
      where: { userId, applicationId },
      include: {
        conversation: {
          select: {
            id: true,
            connectionId: true,
            externalThreadId: true,
            lastMessageAt: true,
            requests: {
              orderBy: [{ createdAt: 'desc' }],
            },
          },
        },
      },
    });

    return {
      conversations: links.map((link) => ({
        conversationId: link.conversation.id,
        connectionId: link.conversation.connectionId,
        externalThreadId: link.conversation.externalThreadId,
        associationState: link.associationState,
        lastMessageAt: link.conversation.lastMessageAt.toISOString(),
        requests: link.conversation.requests
          .filter((req) => req.applicationId === null || req.applicationId === applicationId)
          .map(publicRequest),
      })),
    };
  }

  return {
    ingestParsedGmailMessage,
    listRequests,
    resolveRequest,
    listApplicationConversations,
  };
}
