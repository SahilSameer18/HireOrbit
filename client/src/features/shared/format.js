export const STAGES = [
  'SAVED',
  'OUTREACH_SENT',
  'APPLIED',
  'IN_CONTACT',
  'SCREENING',
  'ASSESSMENT',
  'INTERVIEW',
  'OFFER',
  'ACCEPTED',
  'JOINED',
  'REJECTED',
  'WITHDRAWN',
  'CLOSED',
];
export const CHANNELS = [
  'UNKNOWN',
  'LINKEDIN',
  'NAUKRI',
  'WELLFOUND',
  'INTERNSHALA',
  'INSTAHYRE',
  'CUTSHORT',
  'CAREERS_PAGE',
  'COLD_EMAIL',
  'WHATSAPP',
  'TELEGRAM',
  'REFERRAL',
  'PHONE',
  'OTHER',
];
export const EVENT_KINDS = [
  'LISTING_SAVED',
  'APPLICATION_CONFIRMED',
  'OUTREACH_SENT',
  'FOLLOWUP_SENT',
  'RECEIPT_RECEIVED',
  'RECRUITER_REPLIED',
  'SCREENING_REQUESTED',
  'DOCUMENTS_REQUESTED',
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
];

/** Turn API enums into readable interface labels. */
export function label(value = '') {
  return value
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/^./, (letter) => letter.toUpperCase());
}

/** Display calendar dates without shifting them into another timezone's day. */
export function dateLabel(value, timezone = 'UTC', withTime = false) {
  if (!value) {
    return 'Not scheduled';
  }

  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(dateOnly ? `${value}T12:00:00Z` : value);

  return new Intl.DateTimeFormat('en', {
    timeZone: dateOnly ? 'UTC' : timezone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(withTime && !dateOnly ? { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' } : {}),
  }).format(date);
}

/** Show a deadline's time only for an exact instant, never for a date-only deadline or reminder. */
export function taskTimeLabel(task) {
  if (task.dueDate) {
    return 'All day';
  }

  if (!task.dueAt) {
    return '—';
  }

  return new Intl.DateTimeFormat('en-GB', {
    timeZone: task.timezone || 'UTC',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(task.dueAt));
}

/** Datetime inputs use browser-local time; save their values as explicit ISO instants. */
export function localDateTime(value = new Date()) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

/** Preserve exact deadline times and keep promised updates distinct from actual deadlines. */
export function requestDeadlineLabel(item) {
  if (item.actualDueAt) {
    return `Due ${dateLabel(item.actualDueAt, item.timezone, true)}`;
  }

  if (item.dueDate) {
    return `Due ${dateLabel(item.dueDate, item.timezone)}`;
  }

  if (item.promisedDate) {
    return `Promised update ${dateLabel(item.promisedDate, item.timezone)}`;
  }

  return null;
}

/** Translate OAuth callback error codes into calm, plain explanations. */
export function gmailErrorMessage(reason) {
  const messages = {
    access_denied: 'Google sign-in was cancelled before granting read-only access.',
    invalid_state: 'Your sign-in state expired or did not match. Start Gmail connection again.',
    session_mismatch: 'The active browser session changed during Google sign-in.',
    missing_refresh_token:
      'Google did not issue a refresh token. Reconnect and confirm inbox consent.',
    account_mismatch:
      'You signed into a different Gmail address than the connection being repaired.',
    oauth_failed: 'Google sign-in could not be completed. Check your configuration and try again.',
  };

  return messages[reason] || 'Gmail connection could not be completed. Try again when ready.';
}

/** Defend external links even when data was previously validated on the server. */
export function safeUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
