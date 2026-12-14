import { ApplicationStage } from '../../generated/prisma/enums.ts';
import { DomainError } from '../../utils/errors.js';

export const EVENT_KINDS = [
  'LISTING_SAVED',
  'OUTREACH_SENT',
  'FOLLOWUP_SENT',
  'APPLICATION_CONFIRMED',
  'RECEIPT_RECEIVED',
  'RECRUITER_REPLIED',
  'DOCUMENTS_REQUESTED',
  'SCREENING_REQUESTED',
  'ASSESSMENT_REQUESTED',
  'INTERVIEW_INVITED',
  'INTERVIEW_RESCHEDULED',
  'INTERVIEW_CANCELLED',
  'OFFER_RECEIVED',
  'REJECTED',
  'USER_ACCEPTED',
  'USER_JOINED',
  'USER_WITHDRAWN',
  'USER_CLOSED',
  'USER_CORRECTED',
  'TOUCHPOINT_RECORDED',
];

const STAGE_FOR_EVENT = {
  LISTING_SAVED: 'SAVED',
  OUTREACH_SENT: 'OUTREACH_SENT',
  APPLICATION_CONFIRMED: 'APPLIED',
  RECRUITER_REPLIED: 'IN_CONTACT',
  DOCUMENTS_REQUESTED: 'IN_CONTACT',
  SCREENING_REQUESTED: 'SCREENING',
  ASSESSMENT_REQUESTED: 'ASSESSMENT',
  INTERVIEW_INVITED: 'INTERVIEW',
  OFFER_RECEIVED: 'OFFER',
  REJECTED: 'REJECTED',
  USER_ACCEPTED: 'ACCEPTED',
  USER_JOINED: 'JOINED',
  USER_WITHDRAWN: 'WITHDRAWN',
  USER_CLOSED: 'CLOSED',
};

const ACTIVE_STAGE_ORDER = [
  'SAVED',
  'OUTREACH_SENT',
  'APPLIED',
  'IN_CONTACT',
  'SCREENING',
  'ASSESSMENT',
  'INTERVIEW',
  'OFFER',
];

const CONSEQUENTIAL_EVENTS = new Set([
  'OFFER_RECEIVED',
  'REJECTED',
  'USER_ACCEPTED',
  'USER_JOINED',
  'USER_WITHDRAWN',
  'USER_CLOSED',
  'USER_CORRECTED',
]);

export const TERMINAL_STAGES = new Set(['ACCEPTED', 'JOINED', 'REJECTED', 'WITHDRAWN', 'CLOSED']);

const TASK_FOR_EVENT = {
  OUTREACH_SENT: 'COLD_FOLLOWUP',
  APPLICATION_CONFIRMED: 'PORTAL_CHECKIN',
  SCREENING_REQUESTED: 'INTERVIEW',
  ASSESSMENT_REQUESTED: 'ASSESSMENT_DEADLINE',
  INTERVIEW_INVITED: 'INTERVIEW',
  INTERVIEW_RESCHEDULED: 'INTERVIEW',
  OFFER_RECEIVED: 'OFFER_DEADLINE',
};

/** Build a task proposal using only confirmed timing supplied by the caller. */
function taskIntent(event, type, customTitle = null) {
  const timing = event.timing || {};
  const needsTiming = ['INTERVIEW', 'ASSESSMENT_DEADLINE', 'OFFER_DEADLINE'].includes(type);
  const hasConfirmedDate = timing.confirmed && (timing.dueAt || timing.dueDate);
  const taskType = needsTiming && !hasConfirmedDate ? 'CONFIRM_DETAILS' : type;

  return {
    type: taskType,
    title:
      customTitle && taskType === type ? customTitle : taskType.replaceAll('_', ' ').toLowerCase(),
    logicalKey: `${type}:${event.id}`,
    dueAt: hasConfirmedDate ? timing.dueAt || null : null,
    dueDate: hasConfirmedDate ? timing.dueDate || null : null,
    remindAt: timing.confirmed ? timing.remindAt || null : null,
    timezone: timing.timezone || event.timezone,
  };
}

/** Reduce a validated event into stage/task proposals without I/O, clock reads, or input mutation. */
export function reduceApplication(previousState, event) {
  if (
    !EVENT_KINDS.includes(event.kind) ||
    !event.id ||
    !Number.isFinite(Date.parse(event.occurredAt))
  ) {
    throw new DomainError('Invalid lifecycle event');
  }

  const currentStage = previousState?.stage || 'SAVED';

  if (!Object.values(ApplicationStage).includes(currentStage)) {
    throw new DomainError('Invalid current application stage');
  }

  const nextState = {
    stage: currentStage,
    appliedAt: previousState?.appliedAt || null,
    lastMeaningfulAt: previousState?.lastMeaningfulAt || null,
  };
  const taskChanges = { create: [], cancelIds: [], cancelTypes: [], cancelAll: false };
  const result = { nextState, taskChanges, reviewReasons: [], reasons: [] };

  if (CONSEQUENTIAL_EVENTS.has(event.kind) && !event.userConfirmed) {
    result.reviewReasons.push('USER_CONFIRMATION_REQUIRED');

    return result;
  }

  if (
    TERMINAL_STAGES.has(currentStage) &&
    !event.reviewed &&
    !['USER_CORRECTED', 'USER_JOINED', 'USER_CLOSED'].includes(event.kind)
  ) {
    result.reviewReasons.push('REOPENING_REQUIRES_REVIEW');

    return result;
  }

  const late =
    nextState.lastMeaningfulAt && new Date(event.occurredAt) < new Date(nextState.lastMeaningfulAt);

  if (late && !event.reviewed && event.kind !== 'USER_CORRECTED') {
    result.reasons.push('LATE_EVENT_PRESERVES_STATE');

    if (
      TASK_FOR_EVENT[event.kind] ||
      ['INTERVIEW_CANCELLED', 'RECRUITER_REPLIED'].includes(event.kind)
    ) {
      result.reviewReasons.push('LATE_ACTION_REQUIRES_REVIEW');
    }

    return result;
  }

  let proposedStage = STAGE_FOR_EVENT[event.kind];

  if (event.kind === 'USER_CORRECTED') {
    proposedStage = event.fields.stage;

    if (!Object.values(ApplicationStage).includes(proposedStage)) {
      throw new DomainError('A correction requires a valid stage');
    }
  }

  // Ordinary evidence advances summaries, while explicit corrections can move them backwards.
  if (proposedStage && (!late || event.kind === 'USER_CORRECTED')) {
    const currentRank = ACTIVE_STAGE_ORDER.indexOf(currentStage);
    const proposedRank = ACTIVE_STAGE_ORDER.indexOf(proposedStage);

    if (event.kind === 'USER_CORRECTED' || proposedRank === -1 || proposedRank >= currentRank) {
      nextState.stage = proposedStage;
    }
  }

  if (event.kind === 'APPLICATION_CONFIRMED' && !nextState.appliedAt) {
    nextState.appliedAt = event.occurredAt;
  }

  if (!late && !['LISTING_SAVED', 'RECEIPT_RECEIVED', 'TOUCHPOINT_RECORDED'].includes(event.kind)) {
    nextState.lastMeaningfulAt = event.occurredAt;
  }

  if (
    [
      'RECRUITER_REPLIED',
      'DOCUMENTS_REQUESTED',
      'SCREENING_REQUESTED',
      'ASSESSMENT_REQUESTED',
      'INTERVIEW_INVITED',
      'INTERVIEW_RESCHEDULED',
      'OFFER_RECEIVED',
    ].includes(event.kind)
  ) {
    taskChanges.cancelTypes.push('COLD_FOLLOWUP', 'PORTAL_CHECKIN');
  }

  if (event.kind === 'FOLLOWUP_SENT') {
    taskChanges.cancelTypes.push('COLD_FOLLOWUP', 'PORTAL_CHECKIN', 'POST_INTERVIEW_FOLLOWUP');
  }

  if (
    event.kind === 'RECRUITER_REPLIED' &&
    event.fields.requiresReply &&
    !event.fields.requestManaged
  ) {
    taskChanges.create.push(taskIntent(event, 'REPLY_REQUIRED'));
  }

  if (event.kind === 'DOCUMENTS_REQUESTED' && !event.fields.requestManaged) {
    taskChanges.create.push(taskIntent(event, 'REPLY_REQUIRED', 'Submit requested documents'));
  }

  if (['INTERVIEW_RESCHEDULED', 'INTERVIEW_CANCELLED'].includes(event.kind)) {
    if (!event.targetTaskId) {
      throw new DomainError('Interview changes require a target task');
    }

    taskChanges.cancelIds.push(event.targetTaskId);
  }

  const routineFollowup = ['OUTREACH_SENT', 'APPLICATION_CONFIRMED'].includes(event.kind);
  const alreadyAdvanced =
    ACTIVE_STAGE_ORDER.indexOf(currentStage) > ACTIVE_STAGE_ORDER.indexOf(proposedStage);

  if (
    TASK_FOR_EVENT[event.kind] &&
    !event.fields.requestManaged &&
    !(routineFollowup && alreadyAdvanced)
  ) {
    taskChanges.create.push(taskIntent(event, TASK_FOR_EVENT[event.kind]));
  }

  if (
    ['REJECTED', 'USER_JOINED', 'USER_WITHDRAWN', 'USER_CLOSED'].includes(event.kind) ||
    (event.kind === 'USER_CORRECTED' && TERMINAL_STAGES.has(proposedStage))
  ) {
    taskChanges.cancelAll = true;
  }

  if (event.kind === 'USER_ACCEPTED') {
    taskChanges.cancelTypes.push('COLD_FOLLOWUP', 'PORTAL_CHECKIN', 'OFFER_DEADLINE');
  }

  return result;
}
