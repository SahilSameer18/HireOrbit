import { normalizeCompany, normalizeUrl, roleKey } from '../../shared/normalizers.js';
import { ConflictError, DomainError, NotFoundError } from '../../utils/errors.js';
import { reduceApplication } from '../lifecycle/lifecycle.reducer.js';
import { applyTaskChanges } from '../tasks/task.service.js';

const PURPOSES = {
  LISTING_SAVED: 'DISCOVERED', OUTREACH_SENT: 'OUTREACH', FOLLOWUP_SENT: 'FOLLOWUP',
  APPLICATION_CONFIRMED: 'SUBMITTED', RECRUITER_REPLIED: 'REPLY', DOCUMENTS_REQUESTED: 'DOCUMENTS',
  SCREENING_REQUESTED: 'SCREENING', ASSESSMENT_REQUESTED: 'ASSESSMENT',
  INTERVIEW_INVITED: 'INTERVIEW', INTERVIEW_RESCHEDULED: 'INTERVIEW', INTERVIEW_CANCELLED: 'INTERVIEW',
  OFFER_RECEIVED: 'OFFER', REJECTED: 'REJECTION',
};

/** Describe the recruitment interaction itself rather than the app's internal act of recording it. */
function touchpointDirection(kind) {
  if (['OUTREACH_SENT', 'FOLLOWUP_SENT', 'APPLICATION_CONFIRMED'].includes(kind)) {
    return 'OUTBOUND';
  }

  if ([
    'RECEIPT_RECEIVED', 'RECRUITER_REPLIED', 'DOCUMENTS_REQUESTED',
    'SCREENING_REQUESTED', 'ASSESSMENT_REQUESTED',
    'INTERVIEW_INVITED', 'INTERVIEW_RESCHEDULED', 'INTERVIEW_CANCELLED', 'OFFER_RECEIVED', 'REJECTED',
  ].includes(kind)) {
    return 'INBOUND';
  }

  return 'INTERNAL';
}

/** Normalize structured identity fields without storing raw messages or replacing display text. */
export function prepareIdentity(fields) {
  return {
    ...fields,
    companyKey: normalizeCompany(fields.company),
    roleKey: roleKey(fields.roleTitle),
    jobUrlKey: normalizeUrl(fields.jobUrl),
  };
}

/** Capture only fields this operation may restore through version-aware undo. */
export function snapshotApplication(application) {
  if (!application) {
    return null;
  }

  return {
    company: application.company,
    companyKey: application.companyKey,
    roleTitle: application.roleTitle,
    roleKey: application.roleKey,
    stage: application.stage,
    jobUrl: application.jobUrl,
    jobUrlKey: application.jobUrlKey,
    externalJobId: application.externalJobId,
    externalJobNamespace: application.externalJobNamespace,
    location: application.location,
    salaryText: application.salaryText,
    appliedAt: application.appliedAt?.toISOString() || null,
    lastMeaningfulAt: application.lastMeaningfulAt?.toISOString() || null,
    archivedAt: application.archivedAt?.toISOString() || null,
  };
}

/** Build the pure reducer input using server-established confirmation and owner timezone. */
export function lifecycleEvent(capture, { timezone, userConfirmed, reviewed = false, envelope }) {
  return {
    ...envelope,
    id: capture.id,
    timezone,
    userConfirmed,
    reviewed,
  };
}

/** Persist an approved capture and all of its domain effects using the caller's transaction. */
export async function applyCapture(tx, {
  userId, capture, identity, applicationId = null, expectedVersion,
  userConfirmed, reviewed = false, envelope,
}) {
  const owner = await tx.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  const current = applicationId ? await tx.application.findFirst({
    where: { id: applicationId, userId },
  }) : null;

  if (!owner || (applicationId && !current)) {
    throw new NotFoundError();
  }

  if (current && expectedVersion !== undefined && current.version !== expectedVersion) {
    throw new ConflictError('Application has changed');
  }

  if (!current && (!identity.companyKey || !identity.roleKey)) {
    throw new DomainError('A new application requires company and role');
  }

  if (envelope.touchpoint?.contactId) {
    const linked = await tx.applicationContact.findFirst({
      where: { userId, applicationId: current?.id || '', contactId: envelope.touchpoint.contactId },
    });

    if (!linked) {
      throw new NotFoundError('Linked contact not found');
    }
  }

  const event = lifecycleEvent(capture, { timezone: owner.timezone, userConfirmed, reviewed, envelope });
  const reduction = reduceApplication(current, event);

  if (reduction.reviewReasons.length > 0) {
    throw new DomainError('This event requires an explicit review decision', 'REVIEW_REQUIRED');
  }

  const updates = {
    stage: reduction.nextState.stage,
    appliedAt: reduction.nextState.appliedAt ? new Date(reduction.nextState.appliedAt) : null,
    lastMeaningfulAt: reduction.nextState.lastMeaningfulAt ? new Date(reduction.nextState.lastMeaningfulAt) : null,
  };

  // Attach evidence without silently replacing previously recorded identity or user edits.
  for (const field of ['jobUrl', 'jobUrlKey', 'externalJobId', 'externalJobNamespace', 'location', 'salaryText']) {
    if (!current?.[field] && identity[field]) {
      updates[field] = identity[field];
    }
  }

  if (reviewed && current?.archivedAt) {
    updates.archivedAt = null;
  }

  let application;

  if (current) {
    application = await tx.application.update({
      where: { id_userId: { id: current.id, userId } },
      data: { ...updates, version: { increment: 1 } },
    });
  } else {
    application = await tx.application.create({
      data: {
        userId,
        company: identity.company,
        companyKey: identity.companyKey,
        roleTitle: identity.roleTitle,
        roleKey: identity.roleKey,
        ...updates,
      },
    });
  }

  const tasks = await applyTaskChanges(tx, {
    userId,
    applicationId: application.id,
    event,
    changes: reduction.taskChanges,
  });

  const audit = await tx.auditLog.create({
    data: {
      userId,
      entityType: 'APPLICATION',
      entityId: application.id,
      action: 'CAPTURE_APPLIED',
      beforeDiff: { application: snapshotApplication(current), tasks: tasks.before },
      afterDiff: {
        application: snapshotApplication(application),
        tasks: tasks.after,
        captureEventId: capture.id,
      },
      expectedVersion: application.version,
    },
  });

  await tx.applicationEvent.create({
    data: {
      userId,
      applicationId: application.id,
      captureEventId: capture.id,
      eventType: envelope.kind,
      causalKey: `capture:${capture.id}`,
      occurredAt: new Date(envelope.occurredAt),
      previousStage: current?.stage || null,
      newStage: application.stage,
      metadata: { auditId: audit.id, reasons: reduction.reasons },
    },
  });

  await tx.touchpoint.create({
    data: {
      userId,
      applicationId: application.id,
      captureEventId: capture.id,
      channel: envelope.channel,
      direction: envelope.touchpoint?.direction || touchpointDirection(envelope.kind),
      purpose: envelope.touchpoint?.purpose || PURPOSES[envelope.kind] || 'OTHER',
      contactId: envelope.touchpoint?.contactId,
      occurredAt: new Date(envelope.occurredAt),
    },
  });

  await tx.captureEvent.update({ where: { id: capture.id }, data: { state: 'COMMITTED' } });

  return { applicationId: application.id, applicationVersion: application.version, auditId: audit.id };
}
