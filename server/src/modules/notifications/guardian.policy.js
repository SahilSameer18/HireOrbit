import { localDateAt } from '../../utils/timezone.js';
import { TERMINAL_STAGES } from '../lifecycle/lifecycle.reducer.js';

export const DEFAULT_GUARDIAN_PREFERENCES = Object.freeze({
  quietHoursStart: '22:00',
  quietHoursEnd: '08:00',
  allowUrgentDuringQuietHours: false,
  dailyBriefingEnabled: false,
  dailyBriefingTime: '08:00',
  telegramPrivacyMode: 'GENERIC',
  followUpInitialDays: 5,
  followUpRepeatDays: 6,
  maxUnansweredFollowUps: 2,
  portalCheckinDays: 7,
  postInterviewBusinessDays: 3,
  replyNudgeHours: 24,
});

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

/**
 * Merge partial or legacy user settings JSON with canonical Phase 3 Guardian defaults.
 */
export function resolveGuardianPreferences(settings = {}) {
  const safe = settings && typeof settings === 'object' ? settings : {};

  return {
    ...DEFAULT_GUARDIAN_PREFERENCES,
    ...safe,
  };
}

/**
 * Parse HH:mm 24-hour clock strings into minutes since midnight.
 */
export function parseClockMinutes(clock = '00:00') {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(clock || ''));

  if (!match) {
    return null;
  }

  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Extract numeric wall-clock components for an instant inside a validated IANA timezone.
 */
export function wallClockInTimeZone(instant, timeZone = 'Asia/Kolkata') {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(instant)).map((part) => [part.type, part.value]),
  );

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: parts.hour === '24' ? 0 : Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: parts.weekday,
  };
}

/**
 * Convert a target local wall-clock timestamp to UTC, safely skipping forward across DST gaps.
 */
export function resolveLocalWallTimeToUtc({
  year,
  month,
  day,
  hour,
  minute,
  timeZone = 'Asia/Kolkata',
}) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const firstWall = wallClockInTimeZone(guess, timeZone);
  const firstAsUtc = Date.UTC(
    firstWall.year,
    firstWall.month - 1,
    firstWall.day,
    firstWall.hour,
    firstWall.minute,
    0,
    0,
  );
  const initialOffsetMs = firstAsUtc - guess;
  let candidate = new Date(guess - initialOffsetMs);

  // Refine once for DST transitions and ensure spring-forward gaps move forward to the next valid local time.
  const check = wallClockInTimeZone(candidate, timeZone);
  const checkAsUtc = Date.UTC(
    check.year,
    check.month - 1,
    check.day,
    check.hour,
    check.minute,
    0,
    0,
  );
  const desiredAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

  if (checkAsUtc !== desiredAsUtc) {
    const secondOffsetMs = checkAsUtc - candidate.getTime();
    const adjusted = new Date(guess - secondOffsetMs);
    const recheck = wallClockInTimeZone(adjusted, timeZone);
    const recheckAsUtc = Date.UTC(
      recheck.year,
      recheck.month - 1,
      recheck.day,
      recheck.hour,
      recheck.minute,
      0,
      0,
    );

    if (recheckAsUtc >= desiredAsUtc) {
      candidate = adjusted;
    } else {
      // Wall time fell inside a spring-forward gap; advance 60m to land cleanly on valid post-DST clock.
      candidate = new Date(candidate.getTime() + MS_PER_HOUR);
    }
  }

  return candidate;
}

/**
 * Check whether an instant falls inside the owner's configured local quiet-hours window.
 * Equal start and end times disable quiet hours cleanly.
 */
export function isInQuietHours(instant, timeZone = 'Asia/Kolkata', prefsInput = {}) {
  const prefs = resolveGuardianPreferences(prefsInput);
  const startMin = parseClockMinutes(prefs.quietHoursStart);
  const endMin = parseClockMinutes(prefs.quietHoursEnd);

  if (startMin === null || endMin === null || startMin === endMin) {
    return false;
  }

  const local = wallClockInTimeZone(instant, timeZone);
  const currentMin = local.hour * 60 + local.minute;

  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }

  return currentMin >= startMin || currentMin < endMin;
}

/**
 * Compute the next UTC instant when the owner's quiet hours end, preserving DST correctness.
 */
export function nextQuietHoursExit(instant, timeZone = 'Asia/Kolkata', prefsInput = {}) {
  const date = new Date(instant);
  const prefs = resolveGuardianPreferences(prefsInput);

  if (!isInQuietHours(date, timeZone, prefs)) {
    return date;
  }

  const startMin = parseClockMinutes(prefs.quietHoursStart);
  const endMin = parseClockMinutes(prefs.quietHoursEnd);
  const local = wallClockInTimeZone(date, timeZone);
  const currentMin = local.hour * 60 + local.minute;
  const crossesMidnight = startMin > endMin;
  const addDays = crossesMidnight && currentMin >= startMin ? 1 : 0;

  const calendarBase = new Date(Date.UTC(local.year, local.month - 1, local.day + addDays));
  const exitInstant = resolveLocalWallTimeToUtc({
    year: calendarBase.getUTCFullYear(),
    month: calendarBase.getUTCMonth() + 1,
    day: calendarBase.getUTCDate(),
    hour: Math.floor(endMin / 60),
    minute: endMin % 60,
    timeZone,
  });

  return exitInstant.getTime() > date.getTime()
    ? exitInstant
    : new Date(date.getTime() + MS_PER_MINUTE);
}

/**
 * Add calendar days anchored at a local morning wall clock (09:00 default) in the owner's timezone.
 */
export function addCalendarDaysInTimeZone(
  instant,
  days,
  timeZone = 'Asia/Kolkata',
  wallHour = 9,
  wallMinute = 0,
) {
  const local = wallClockInTimeZone(instant, timeZone);
  const shifted = new Date(Date.UTC(local.year, local.month - 1, local.day + days));

  return resolveLocalWallTimeToUtc({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: wallHour,
    minute: wallMinute,
    timeZone,
  });
}

/**
 * Add business days (skipping Saturday and Sunday; no hardcoded regional public holidays).
 */
export function addBusinessDaysInTimeZone(
  instant,
  businessDays,
  timeZone = 'Asia/Kolkata',
  wallHour = 9,
  wallMinute = 0,
) {
  const local = wallClockInTimeZone(instant, timeZone);
  const cursor = new Date(Date.UTC(local.year, local.month - 1, local.day));
  let remaining = Math.max(0, Math.trunc(businessDays));

  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dayOfWeek = cursor.getUTCDay();

    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      remaining -= 1;
    }
  }

  return resolveLocalWallTimeToUtc({
    year: cursor.getUTCFullYear(),
    month: cursor.getUTCMonth() + 1,
    day: cursor.getUTCDate(),
    hour: wallHour,
    minute: wallMinute,
    timeZone,
  });
}

/**
 * Derive stale-application status after 21 days without meaningful activity (never mutates stage).
 */
export function isApplicationStale({ application, now = new Date(), staleDays = 21 } = {}) {
  if (!application || application.archivedAt || TERMINAL_STAGES.has(application.stage)) {
    return false;
  }

  const baseline = application.lastMeaningfulAt || application.appliedAt || application.createdAt;

  if (!baseline) {
    return false;
  }

  return new Date(now).getTime() - new Date(baseline).getTime() >= staleDays * MS_PER_DAY;
}

/**
 * Apply quiet-hours deferral to one planned alert while suppressing pre-deadline warnings crossed by deferral.
 */
function scheduleAlertWithQuietHours({
  plannedAt,
  actualDueAt = null,
  isUrgent = false,
  kind,
  timezone,
  prefs,
  now,
}) {
  const baseAt = plannedAt.getTime() < now.getTime() ? now : plannedAt;
  let scheduledAt = baseAt;

  if (
    (!isUrgent || !prefs.allowUrgentDuringQuietHours) &&
    isInQuietHours(baseAt, timezone, prefs)
  ) {
    scheduledAt = nextQuietHoursExit(baseAt, timezone, prefs);
  }

  if (actualDueAt && scheduledAt.getTime() >= actualDueAt.getTime()) {
    return {
      suppressed: true,
      reason: 'OBSOLETE_WARNING_AFTER_DEADLINE',
      kind,
      scheduledAt,
    };
  }

  return {
    suppressed: false,
    kind,
    priority: isUrgent ? 'URGENT' : 'NORMAL',
    scheduledAt,
  };
}

/**
 * Compute pure Guardian follow-up and deadline notification schedules without performing I/O.
 */
export function computeTaskNotificationPlan({
  task,
  application = null,
  contact = null,
  confirmedOutreachCount = 0,
  promisedDate = null,
  interviewCompletedConfirmed = false,
  meaningfulReplyReceived = false,
  prefs: prefsInput = {},
  timezone = 'Asia/Kolkata',
  now = new Date(),
} = {}) {
  const prefs = resolveGuardianPreferences(prefsInput);
  const current = new Date(now);
  const tz = task?.timezone || timezone || 'Asia/Kolkata';

  if (!task || task.state !== 'OPEN') {
    return { suppressed: true, reason: 'TASK_NOT_OPEN', alerts: [] };
  }

  if (application?.archivedAt || (application && TERMINAL_STAGES.has(application.stage))) {
    return { suppressed: true, reason: 'APPLICATION_TERMINAL_OR_ARCHIVED', alerts: [] };
  }

  if (
    ['COLD_FOLLOWUP', 'PORTAL_CHECKIN', 'POST_INTERVIEW_FOLLOWUP'].includes(task.type) &&
    (contact?.noFollowUp || meaningfulReplyReceived)
  ) {
    return { suppressed: true, reason: 'FOLLOW_UP_SUPPRESSED', alerts: [] };
  }

  if (task.type === 'COLD_FOLLOWUP') {
    if (confirmedOutreachCount >= prefs.maxUnansweredFollowUps) {
      return { suppressed: true, reason: 'MAX_UNANSWERED_FOLLOW_UPS_REACHED', alerts: [] };
    }

    const days = confirmedOutreachCount >= 1 ? prefs.followUpRepeatDays : prefs.followUpInitialDays;
    const dueBase = task.remindAt
      ? new Date(task.remindAt)
      : addCalendarDaysInTimeZone(current, days, tz, 9);

    return {
      suppressed: false,
      actionMode: contact ? 'FOLLOW_UP_CONTACT' : 'INSPECT_CHANNEL',
      alerts: [
        scheduleAlertWithQuietHours({
          plannedAt: dueBase,
          isUrgent: false,
          kind: 'COLD_FOLLOWUP_DUE',
          timezone: tz,
          prefs,
          now: current,
        }),
      ].filter((a) => !a.suppressed),
    };
  }

  if (task.type === 'PORTAL_CHECKIN') {
    const dueBase = task.remindAt
      ? new Date(task.remindAt)
      : addCalendarDaysInTimeZone(current, prefs.portalCheckinDays, tz, 9);

    return {
      suppressed: false,
      actionMode: contact ? 'FOLLOW_UP_CONTACT' : 'INSPECT_PORTAL',
      alerts: [
        scheduleAlertWithQuietHours({
          plannedAt: dueBase,
          isUrgent: false,
          kind: 'PORTAL_CHECKIN_DUE',
          timezone: tz,
          prefs,
          now: current,
        }),
      ].filter((a) => !a.suppressed),
    };
  }

  if (task.type === 'POST_INTERVIEW_FOLLOWUP') {
    if (!interviewCompletedConfirmed && !promisedDate) {
      return { suppressed: true, reason: 'INTERVIEW_COMPLETION_UNCONFIRMED', alerts: [] };
    }

    const dueBase = promisedDate
      ? resolveLocalWallTimeToUtc({
          ...wallClockInTimeZone(`${promisedDate}T09:00:00Z`, 'UTC'),
          hour: 9,
          minute: 0,
          timeZone: tz,
        })
      : addBusinessDaysInTimeZone(current, prefs.postInterviewBusinessDays, tz, 9);

    return {
      suppressed: false,
      actionMode: 'FOLLOW_UP_CONTACT',
      alerts: [
        scheduleAlertWithQuietHours({
          plannedAt: dueBase,
          isUrgent: false,
          kind: 'POST_INTERVIEW_FOLLOWUP_DUE',
          timezone: tz,
          prefs,
          now: current,
        }),
      ].filter((a) => !a.suppressed),
    };
  }

  if (task.type === 'REPLY_REQUIRED') {
    const nudgeAt = new Date(current.getTime() + prefs.replyNudgeHours * MS_PER_HOUR);

    return {
      suppressed: false,
      alerts: [
        scheduleAlertWithQuietHours({
          plannedAt: current,
          isUrgent: true,
          kind: 'REPLY_REQUIRED_INITIAL',
          timezone: tz,
          prefs,
          now: current,
        }),
        scheduleAlertWithQuietHours({
          plannedAt: nudgeAt,
          isUrgent: false,
          kind: 'REPLY_REQUIRED_NUDGE',
          timezone: tz,
          prefs,
          now: current,
        }),
      ].filter((a) => !a.suppressed),
    };
  }

  if (task.type === 'CONFIRM_DETAILS') {
    return {
      suppressed: false,
      alerts: [
        scheduleAlertWithQuietHours({
          plannedAt: current,
          isUrgent: true,
          kind: 'CONFIRM_DETAILS_REQUIRED',
          timezone: tz,
          prefs,
          now: current,
        }),
      ].filter((a) => !a.suppressed),
    };
  }

  if (
    ['INTERVIEW', 'ASSESSMENT_DEADLINE', 'OFFER_DEADLINE', 'OFFER_DECISION'].includes(task.type)
  ) {
    const dueAt = task.dueAt ? new Date(task.dueAt) : null;

    if (!dueAt) {
      // Date-only or missing exact time: emit initial actionable alert without fabricating hourly warnings.
      return {
        suppressed: false,
        alerts: [
          scheduleAlertWithQuietHours({
            plannedAt: current,
            isUrgent: true,
            kind: `${task.type}_INITIAL`,
            timezone: tz,
            prefs,
            now: current,
          }),
        ].filter((a) => !a.suppressed),
      };
    }

    const candidates = [
      { kind: `${task.type}_INITIAL`, plannedAt: current, isUrgent: true },
      {
        kind: `${task.type}_WARNING_24H`,
        plannedAt: new Date(dueAt.getTime() - 24 * MS_PER_HOUR),
        isUrgent: true,
      },
      {
        kind: task.type === 'INTERVIEW' ? 'INTERVIEW_WARNING_1H' : `${task.type}_WARNING_2H`,
        plannedAt: new Date(dueAt.getTime() - (task.type === 'INTERVIEW' ? 1 : 2) * MS_PER_HOUR),
        isUrgent: true,
      },
    ];

    const alerts = candidates
      .filter(
        (c) =>
          c.plannedAt.getTime() >= current.getTime() && c.plannedAt.getTime() < dueAt.getTime(),
      )
      .map((c) =>
        scheduleAlertWithQuietHours({
          plannedAt: c.plannedAt,
          actualDueAt: dueAt,
          isUrgent: c.isUrgent,
          kind: c.kind,
          timezone: tz,
          prefs,
          now: current,
        }),
      )
      .filter((a) => !a.suppressed);

    return { suppressed: false, alerts };
  }

  return { suppressed: false, alerts: [] };
}

/**
 * Evaluate whether a claimed outbox row is still eligible to send right before external delivery.
 */
export function evaluateOutboxBeforeDispatch({
  outbox,
  task = null,
  reviewItem = null,
  application = null,
  contact = null,
  userTimezone = 'Asia/Kolkata',
  prefs: prefsInput = {},
  bindingActive = true,
  now = new Date(),
}) {
  const current = new Date(now);
  const prefs = resolveGuardianPreferences(prefsInput);
  const timezone = task?.timezone || userTimezone || 'Asia/Kolkata';

  if (outbox.channel === 'TELEGRAM' && !bindingActive) {
    return { eligible: false, action: 'CANCEL', reason: 'BINDING_INACTIVE' };
  }

  if (outbox.bindingId && !bindingActive) {
    return { eligible: false, action: 'CANCEL', reason: 'BINDING_INACTIVE' };
  }

  if (outbox.reviewItemId) {
    if (
      !reviewItem ||
      reviewItem.state !== 'PENDING' ||
      reviewItem.version !== outbox.reviewVersion
    ) {
      return { eligible: false, action: 'CANCEL', reason: 'REVIEW_STALE_OR_RESOLVED' };
    }
  }

  if (outbox.taskId) {
    if (!task || task.state !== 'OPEN' || task.generation !== outbox.generation) {
      return { eligible: false, action: 'CANCEL', reason: 'TASK_STALE_OR_CLOSED' };
    }

    if (application?.archivedAt || (application && TERMINAL_STAGES.has(application.stage))) {
      return { eligible: false, action: 'CANCEL', reason: 'APPLICATION_TERMINAL' };
    }

    if (
      contact?.noFollowUp &&
      ['COLD_FOLLOWUP', 'PORTAL_CHECKIN', 'POST_INTERVIEW_FOLLOWUP'].includes(task.type)
    ) {
      return { eligible: false, action: 'CANCEL', reason: 'NO_FOLLOW_UP' };
    }

    if (task.dueAt && current.getTime() > new Date(task.dueAt).getTime()) {
      const isPreDeadlineWarning =
        outbox.type.includes('_WARNING_') || outbox.type.endsWith('_INITIAL');

      if (isPreDeadlineWarning) {
        return { eligible: false, action: 'CONVERT_OVERDUE', reason: 'DEADLINE_PASSED' };
      }
    }
  }

  const isUrgent = outbox.priority === 'URGENT';

  if (outbox.type === 'DAILY_BRIEFING') {
    if (!prefs.dailyBriefingEnabled) {
      return { eligible: false, action: 'CANCEL', reason: 'DAILY_BRIEFING_DISABLED' };
    }

    const expectedDate = outbox.payload?.briefingDate;

    if (expectedDate && localDateAt(current, timezone) !== expectedDate) {
      return { eligible: false, action: 'CANCEL', reason: 'DAILY_BRIEFING_STALE_DATE' };
    }
  }

  if (
    (!isUrgent || !prefs.allowUrgentDuringQuietHours) &&
    isInQuietHours(current, timezone, prefs)
  ) {
    const deferUntil = nextQuietHoursExit(current, timezone, prefs);

    if (
      outbox.type === 'DAILY_BRIEFING' &&
      outbox.payload?.briefingDate &&
      localDateAt(deferUntil, timezone) !== outbox.payload.briefingDate
    ) {
      return { eligible: false, action: 'CANCEL', reason: 'DAILY_BRIEFING_DAY_ELAPSED' };
    }

    return {
      eligible: false,
      action: 'DEFER',
      reason: 'QUIET_HOURS',
      deferUntil,
    };
  }

  return { eligible: true, action: 'DISPATCH' };
}

/**
 * Compute today's local daily briefing schedule for an opted-in owner, accounting for quiet hours and DST.
 */
export function computeDailyBriefingSchedule({
  userTimezone = 'Asia/Kolkata',
  prefs: prefsInput = {},
  now = new Date(),
}) {
  const current = new Date(now);
  const prefs = resolveGuardianPreferences(prefsInput);

  if (!prefs.dailyBriefingEnabled) {
    return { eligible: false, reason: 'DAILY_BRIEFING_DISABLED' };
  }

  const clockMin = parseClockMinutes(prefs.dailyBriefingTime);
  const targetMin = clockMin === null ? 8 * 60 : clockMin;
  const local = wallClockInTimeZone(current, userTimezone);
  const dateKey = localDateAt(current, userTimezone);

  let scheduledAt = resolveLocalWallTimeToUtc({
    year: local.year,
    month: local.month,
    day: local.day,
    hour: Math.floor(targetMin / 60),
    minute: targetMin % 60,
    timeZone: userTimezone,
  });

  if (isInQuietHours(scheduledAt, userTimezone, prefs)) {
    scheduledAt = nextQuietHoursExit(scheduledAt, userTimezone, prefs);
  }

  const nextMidnight = addCalendarDaysInTimeZone(current, 1, userTimezone, 0, 0);

  if (localDateAt(scheduledAt, userTimezone) !== dateKey || scheduledAt >= nextMidnight) {
    return { eligible: false, reason: 'BRIEFING_DAY_ELAPSED', dateKey };
  }

  return {
    eligible: true,
    dateKey,
    scheduledAt,
    expiresAt: nextMidnight,
  };
}

/** Schedule the morning after a promised calendar date in the recipient's timezone. */
export function afterPromisedDate(date, timezone) {
  const day = new Date(
    `${String(date instanceof Date ? date.toISOString() : date).slice(0, 10)}T00:00:00Z`,
  );
  day.setUTCDate(day.getUTCDate() + 1);
  return resolveLocalWallTimeToUtc({
    year: day.getUTCFullYear(),
    month: day.getUTCMonth() + 1,
    day: day.getUTCDate(),
    hour: 9,
    minute: 0,
    timeZone: timezone,
  });
}
