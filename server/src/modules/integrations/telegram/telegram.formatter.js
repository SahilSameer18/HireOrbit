import { localDateAt } from '../../../utils/timezone.js';

const MAX_TELEGRAM_TEXT_LENGTH = 900;
const MAX_FIELD_LENGTH = 80;
// eslint-disable-next-line no-control-regex -- Strip control characters from untrusted display fields.
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const URL_REGEX = /\bhttps?:\/\/[^\s<>()]+/gi;
const PHONE_REGEX = /(?:\+?\d[\d\s().-]{7,}\d)/g;

const TASK_TYPE_LABELS = {
  INTERVIEW: 'Interview',
  ASSESSMENT_DEADLINE: 'Assessment Deadline',
  OFFER_DECISION: 'Offer Decision',
  OFFER_DEADLINE: 'Offer Decision',
  CONFIRM_DETAILS: 'Confirm Details',
  REPLY_REQUIRED: 'Reply Needed',
  COLD_FOLLOWUP: 'Cold Follow-up',
  PORTAL_CHECKIN: 'Portal Check-in',
  POST_INTERVIEW_FOLLOWUP: 'Post-Interview Follow-up',
  MANUAL_TASK: 'Action Task',
};

/**
 * Normalize safe application origin so formatted links never leak credentials or non-http protocols.
 */
export function buildSafeAppUrl(appOrigin = 'http://localhost:5173', pathname = '/today') {
  try {
    const parsed = new URL(pathname, appOrigin);

    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      return null;
    }

    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Build an HTTPS inline keyboard URL button only when APP_ORIGIN uses HTTPS (Telegram rejects localhost/HTTP buttons).
 */
export function buildSafeDashboardButton(appOrigin, pathname = '/today', label = 'Open HireOrbit') {
  const url = buildSafeAppUrl(appOrigin, pathname);

  if (!url || !url.startsWith('https://')) {
    return null;
  }

  return { text: label, url };
}

/**
 * Strip URLs, emails, phone numbers, and control characters from text before sending to Telegram.
 */
export function sanitizeMinimalField(value, maxLength = MAX_FIELD_LENGTH) {
  if (typeof value !== 'string') {
    return '';
  }

  return value
    .replace(CONTROL_CHAR_REGEX, ' ')
    .replace(URL_REGEX, '[link removed]')
    .replace(EMAIL_REGEX, '[email removed]')
    .replace(PHONE_REGEX, '[phone removed]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Format a confirmed task timestamp or date safely in the user's configured IANA timezone.
 */
export function formatConfirmedSchedule(task, userTimezone = 'Asia/Kolkata') {
  const tz = task?.timezone || userTimezone || 'Asia/Kolkata';

  if (task?.dueAt) {
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(task.dueAt));

    return formatted;
  }

  if (task?.dueDate) {
    const dateIso =
      task.dueDate instanceof Date
        ? task.dueDate.toISOString().slice(0, 10)
        : String(task.dueDate).slice(0, 10);

    return `${dateIso} (${tz})`;
  }

  return null;
}

/**
 * Derive a neutral, non-identifying destination path for an outbox alert.
 */
function resolveDashboardPath({ outbox, task }) {
  if (outbox?.type === 'REVIEW_REQUIRED' || outbox?.reviewItemId) {
    return '/review';
  }

  if (task?.applicationId) {
    return `/applications/${task.applicationId}`;
  }

  return '/today';
}

/**
 * Clamp formatted Telegram notification text inside bounded safe length limits.
 */
function clampTelegramText(lines) {
  return lines.filter(Boolean).join('\n').slice(0, MAX_TELEGRAM_TEXT_LENGTH).trim();
}

/**
 * Format an outbox notification into safe Telegram text + optional HTTPS deep-link button
 * respecting GENERIC vs MINIMAL_DETAILS privacy mode and hard content bans.
 */
export function formatOutboxNotification({
  outbox,
  task = null,
  reviewItem = null,
  application = null,
  user = null,
  prefs = {},
  appOrigin = 'http://localhost:5173',
  replyMarkup = null,
}) {
  const privacyMode =
    prefs?.telegramPrivacyMode === 'MINIMAL_DETAILS' ? 'MINIMAL_DETAILS' : 'GENERIC';
  const dashboardPath = resolveDashboardPath({ outbox, task });
  const dashboardUrl = buildSafeAppUrl(appOrigin, dashboardPath);
  const httpsButton = buildSafeDashboardButton(appOrigin, dashboardPath);

  if (outbox?.type === 'TASK_CORRECTION') {
    return {
      text: clampTelegramText([
        'HireOrbit — A previously notified item changed. Check the dashboard for its current status.',
        dashboardUrl ? `Open: ${dashboardUrl}` : null,
      ]),
      replyMarkup: httpsButton ? { inline_keyboard: [[httpsButton]] } : null,
    };
  }

  if (outbox?.type === 'TELEGRAM_WEBHOOK_RESULT') {
    return {
      text: clampTelegramText([
        'HireOrbit — Your Telegram request was recorded. Open the dashboard to check its outcome.',
        dashboardUrl ? `Open: ${dashboardUrl}` : null,
      ]),
      replyMarkup: httpsButton ? { inline_keyboard: [[httpsButton]] } : null,
    };
  }

  if (privacyMode === 'GENERIC') {
    let headline = 'HireOrbit — Action needed on a tracked item.';

    if (outbox?.type === 'REVIEW_REQUIRED' || reviewItem) {
      headline = 'HireOrbit — A review item requires your confirmation.';
    } else if (outbox?.type === 'DAILY_BRIEFING') {
      headline = 'HireOrbit — Your daily briefing is ready.';
    } else if (outbox?.type === 'TASK_OVERDUE_SUMMARY' || outbox?.payload?.overdue) {
      headline = 'HireOrbit — An urgent deadline summary is waiting.';
    } else if (outbox?.priority === 'URGENT') {
      headline = 'HireOrbit — Urgent action needed on a tracked item.';
    }

    const lines = [headline];

    if (outbox?.payload?.coverageWarning) {
      lines.push('Coverage notice: Email sync currently has a gap.');
    }

    if (dashboardUrl) {
      lines.push(`Open dashboard: ${dashboardUrl}`);
    }

    return {
      text: clampTelegramText(lines),
      replyMarkup: httpsButton ? { inline_keyboard: [[httpsButton]] } : null,
    };
  }

  const lines = [];
  const label = TASK_TYPE_LABELS[task?.type] || (reviewItem ? 'Review Item' : 'Notification');
  const isOverdue = Boolean(outbox?.payload?.overdue || outbox?.type === 'TASK_OVERDUE_SUMMARY');
  const prefix = isOverdue ? '[Overdue] ' : outbox?.priority === 'URGENT' ? '[Urgent] ' : '';

  if (outbox?.type === 'DAILY_BRIEFING') {
    const todayDate = localDateAt(new Date(), user?.timezone || 'Asia/Kolkata');
    lines.push(`HireOrbit Daily Briefing (${todayDate})`);

    if (typeof outbox?.payload?.summaryText === 'string' && outbox.payload.summaryText.trim()) {
      lines.push(sanitizeMinimalField(outbox.payload.summaryText, 600));
    }
  } else {
    const company = sanitizeMinimalField(application?.company || '');
    const role = sanitizeMinimalField(application?.roleTitle || '');
    const subjectParts = [company, role].filter(Boolean);

    lines.push(
      `HireOrbit ${prefix}${label}${subjectParts.length ? ` — ${subjectParts.join(' · ')}` : ''}`,
    );

    const scheduleText = formatConfirmedSchedule(task, user?.timezone);

    if (scheduleText) {
      lines.push(`Confirmed due: ${scheduleText}`);
    } else if (task?.type === 'CONFIRM_DETAILS') {
      lines.push('Needs date/time confirmation in HireOrbit.');
    }
  }

  if (outbox?.payload?.coverageWarning) {
    lines.push('Coverage notice: Email sync has an active gap.');
  }

  if (dashboardUrl) {
    lines.push(`Open: ${dashboardUrl}`);
  }

  const finalMarkup = replyMarkup || (httpsButton ? { inline_keyboard: [[httpsButton]] } : null);

  return {
    text: clampTelegramText(lines),
    replyMarkup: finalMarkup,
  };
}

/**
 * Wrap the Bot API client into the dispatcher's normalized `sendNotification` transport contract.
 */
export function createTelegramTransport({
  telegramClient,
  appOrigin = 'http://localhost:5173',
  prepareReplyMarkup = null,
}) {
  return {
    async sendNotification({
      outbox,
      binding,
      user,
      task,
      reviewItem,
      application,
      prefs,
      beforeSend,
    }) {
      const preparedMarkup =
        typeof prepareReplyMarkup === 'function'
          ? await prepareReplyMarkup({ outbox, binding, user, task, reviewItem, prefs })
          : null;
      const formatted = formatOutboxNotification({
        outbox,
        task,
        reviewItem,
        application,
        user,
        prefs,
        appOrigin,
        replyMarkup: preparedMarkup,
      });

      if (beforeSend && !(await beforeSend())) {
        return { status: 'TRANSIENT_ERROR', errorCode: 'TELEGRAM_CONTEXT_CHANGED' };
      }

      return telegramClient.sendMessage({
        chatId: binding.chatId,
        text: formatted.text,
        replyMarkup: formatted.replyMarkup,
      });
    },
  };
}
