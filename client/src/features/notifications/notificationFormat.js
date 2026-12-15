import { label } from '../shared/format.js';

const TYPE_LABELS = {
  TASK_REMINDER: 'Task reminder',
  TASK_OVERDUE_SUMMARY: 'Overdue deadline summary',
  TASK_CORRECTION: 'Task update notice',
  DAILY_BRIEFING: 'Daily briefing',
  REVIEW_REQUIRED: 'Review needed',
  TELEGRAM_WEBHOOK_RESULT: 'Telegram command fallback',
  REPLY_REQUIRED_INITIAL: 'Reply needed',
  REPLY_REQUIRED_NUDGE: 'Reply nudge',
  INTERVIEW_WARNING_24H: 'Interview (24h warning)',
  INTERVIEW_WARNING_1H: 'Interview (1h warning)',
  ASSESSMENT_DEADLINE_WARNING_24H: 'Assessment (24h warning)',
  ASSESSMENT_DEADLINE_WARNING_2H: 'Assessment (2h warning)',
  OFFER_DEADLINE_WARNING_24H: 'Offer deadline (24h warning)',
  OFFER_DEADLINE_WARNING_2H: 'Offer deadline (2h warning)',
  OFFER_DECISION_WARNING_24H: 'Offer deadline (24h warning)',
  OFFER_DECISION_WARNING_2H: 'Offer deadline (2h warning)',
};

/** Map internal notification types into readable workspace labels. */
export function notificationTypeLabel(type = '') {
  return TYPE_LABELS[type] || label(type);
}

/**
 * Translate internal outbox states cleanly; never equate Telegram acceptance with delivery or human reading.
 */
export function notificationStateLabel(state = '', channel = 'IN_APP') {
  if (state === 'ACCEPTED') {
    return channel === 'TELEGRAM' ? 'Accepted by Telegram' : 'Available in-app';
  }

  if (state === 'QUEUED') {
    return 'Scheduled';
  }

  if (state === 'SENDING') {
    return 'Sending';
  }

  if (state === 'FAILED') {
    return 'Retrying';
  }

  if (state === 'DEAD_LETTER') {
    return 'Delivery failed';
  }

  if (state === 'CANCELLED') {
    return 'Cancelled';
  }

  return label(state);
}

/** Resolve a safe internal workspace route for a notification without using untrusted URLs. */
export function notificationTargetLink(item) {
  if (item?.reviewItemId) {
    return '/review';
  }

  if (item?.payload?.applicationId && typeof item.payload.applicationId === 'string') {
    return `/applications/${encodeURIComponent(item.payload.applicationId)}`;
  }

  return '/today';
}

/** Merge paginated notification results while deduplicating items across refreshes. */
export function mergeNotificationPages(existing = [], incoming = []) {
  const seen = new Set();
  const merged = [];

  for (const item of [...existing, ...incoming]) {
    if (!item?.id || seen.has(item.id)) {
      continue;
    }

    seen.add(item.id);
    merged.push(item);
  }

  return merged;
}

/**
 * Summarize actionable notification or coverage health problems for Today without duplicating Coverage.
 * Keeps manual-task reminders clearly distinct from Gmail sync gaps.
 */
export function describeTodayHealthNotice(coverageData) {
  if (!coverageData) {
    return null;
  }

  const sources = coverageData.sources || [];
  const telegram = sources.find((source) => source.source === 'TELEGRAM');
  const gmail = sources.find((source) => source.source === 'GMAIL');
  const backlog = coverageData.notificationBacklog || {};

  if (telegram?.health === 'DEGRADED') {
    return {
      tone: 'warning',
      title: 'Telegram delivery needs attention',
      detail:
        'Telegram rejected alerts or has an open delivery gap. In-app notifications and native calendar reminders remain available.',
    };
  }

  if (backlog.deadLetterCount > 0 || backlog.failedCount > 0) {
    return {
      tone: 'warning',
      title: 'Some notification deliveries had errors',
      detail: `${backlog.failedCount || 0} retrying, ${backlog.deadLetterCount || 0} failed. Open Alerts to inspect history.`,
    };
  }

  if (gmail && ['DEGRADED', 'STALE', 'DISCONNECTED'].includes(gmail.health)) {
    return {
      tone: 'neutral',
      title: `Gmail sync is ${gmail.health.toLowerCase()}`,
      detail: 'Valid manual-task reminders remain active, though inbox updates may be delayed.',
    };
  }

  return null;
}
