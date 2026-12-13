import { DomainError } from '../../utils/errors.js';

const TERMINAL_STAGES = new Set(['ACCEPTED', 'JOINED', 'REJECTED', 'WITHDRAWN', 'CLOSED']);
const REAPPLICATION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** Identify role distinctions that must not disappear inside a broad company match. */
function employmentKind(title) {
  if (/\bintern(?:ship)?\b/i.test(title || '')) {
    return 'INTERNSHIP';
  }

  if (/\bfull[ -]?time\b/i.test(title || '')) {
    return 'FULL_TIME';
  }

  return null;
}

/** Explain strong identity, conflicts, and possible new attempts for one candidate. */
export function inspectCandidate(incoming, application) {
  const reasons = [];
  const sameUrl = incoming.jobUrlKey && incoming.jobUrlKey === application.jobUrlKey;
  const sameNamespace = incoming.externalJobNamespace &&
    incoming.externalJobNamespace === application.externalJobNamespace;
  const sameId = sameNamespace && incoming.externalJobId &&
    incoming.externalJobId === application.externalJobId;

  if (sameNamespace && incoming.externalJobId && application.externalJobId && !sameId) {
    reasons.push('CONFLICTING_JOB_ID');
  }

  if (incoming.companyKey && incoming.companyKey !== application.companyKey) {
    reasons.push('CONFLICTING_COMPANY');
  }

  if (incoming.roleKey && application.roleKey && incoming.roleKey !== application.roleKey) {
    reasons.push('CONFLICTING_ROLE');
  }

  if (incoming.location && application.location &&
      incoming.location.toLowerCase().trim() !== application.location.toLowerCase().trim()) {
    reasons.push('CONFLICTING_LOCATION');
  }

  const incomingKind = employmentKind(incoming.roleTitle);
  const existingKind = employmentKind(application.roleTitle);

  if (incomingKind && existingKind && incomingKind !== existingKind) {
    reasons.push('CONFLICTING_EMPLOYMENT_TYPE');
  }

  if (TERMINAL_STAGES.has(application.stage) || application.archivedAt) {
    reasons.push('PREVIOUS_ATTEMPT_CLOSED');
  }

  const earlierAttempt = application.appliedAt || application.createdAt;
  const age = new Date(incoming.occurredAt) - new Date(earlierAttempt);

  if (['APPLICATION_CONFIRMED', 'OUTREACH_SENT'].includes(incoming.kind) &&
      age >= REAPPLICATION_WINDOW_MS) {
    reasons.push('POSSIBLE_REAPPLICATION');
  }

  if (!incoming.roleKey) {
    reasons.push('MISSING_ROLE');
  }

  return {
    applicationId: application.id,
    version: application.version,
    company: application.company,
    roleTitle: application.roleTitle,
    location: application.location || null,
    stage: application.stage,
    strong: Boolean(sameUrl || (sameId && incoming.companyKey)),
    reasons,
  };
}

/** Recommend one owner-compatible attempt or review; this policy never authorizes a write. */
export function matchCandidates({ userId, incoming, candidates, overflow = false }) {
  if (candidates.some((application) => application.userId !== userId)) {
    throw new DomainError('Matching candidates must belong to the authenticated owner');
  }

  const plausible = candidates.filter((application) => {
    const sameUrl = incoming.jobUrlKey && incoming.jobUrlKey === application.jobUrlKey;
    const sameJobId = incoming.externalJobId && incoming.externalJobId === application.externalJobId &&
      incoming.externalJobNamespace === application.externalJobNamespace;
    const compatibleRole = !incoming.roleKey || incoming.roleKey === application.roleKey;

    return sameUrl || sameJobId || (incoming.companyKey === application.companyKey && compatibleRole);
  });
  const inspected = plausible.map((application) => inspectCandidate(incoming, application));

  if (overflow) {
    return {
      decision: 'NEEDS_REVIEW',
      applicationId: null,
      candidates: inspected,
      reasons: ['CANDIDATE_LIMIT'],
    };
  }

  if (inspected.length === 0) {
    return {
      decision: 'NEW_CANDIDATE',
      applicationId: null,
      candidates: [],
      reasons: ['NO_EXISTING_CANDIDATE'],
    };
  }

  if (inspected.length === 1 && inspected[0].strong && inspected[0].reasons.length === 0) {
    return {
      decision: 'MATCH',
      applicationId: inspected[0].applicationId,
      candidates: inspected,
      reasons: ['STRONG_COMPATIBLE_IDENTITY'],
    };
  }

  return {
    decision: 'NEEDS_REVIEW',
    applicationId: null,
    candidates: inspected,
    reasons: inspected.length > 1 ? ['MULTIPLE_CANDIDATES'] : ['IDENTITY_REQUIRES_CONFIRMATION'],
  };
}

