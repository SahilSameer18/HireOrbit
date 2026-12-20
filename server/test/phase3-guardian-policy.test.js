import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addBusinessDaysInTimeZone,
  computeDailyBriefingSchedule,
  computeTaskNotificationPlan,
  evaluateOutboxBeforeDispatch,
  isApplicationStale,
  isInQuietHours,
  nextQuietHoursExit,
  resolveGuardianPreferences,
} from '../src/modules/notifications/guardian.policy.js';
import { normalizeTelegramTransportResult } from '../src/modules/notifications/transport.contract.js';

test('resolveGuardianPreferences preserves legacy defaults without dropping overrides', () => {
  const legacy = resolveGuardianPreferences({
    quietHoursStart: '23:00',
    dailyBriefingEnabled: true,
  });

  assert.equal(legacy.quietHoursStart, '23:00');
  assert.equal(legacy.quietHoursEnd, '08:00');
  assert.equal(legacy.allowUrgentDuringQuietHours, false);
  assert.equal(legacy.telegramPrivacyMode, 'GENERIC');
  assert.equal(legacy.dailyBriefingEnabled, true);
  assert.equal(legacy.followUpInitialDays, 5);
  assert.equal(legacy.followUpRepeatDays, 6);
  assert.equal(legacy.maxUnansweredFollowUps, 2);
});

test('quiet hours handle cross-midnight defaults, equal disabled bounds, and DST spring-forward transitions', () => {
  const prefs = resolveGuardianPreferences();

  // 23:30 IST = 18:00 UTC -> quiet hours end at 08:00 IST (02:30 UTC next day).
  assert.equal(isInQuietHours('2026-12-15T18:00:00Z', 'Asia/Kolkata', prefs), true);
  assert.equal(isInQuietHours('2026-12-16T03:00:00Z', 'Asia/Kolkata', prefs), false);

  const exitIst = nextQuietHoursExit('2026-12-15T18:00:00Z', 'Asia/Kolkata', prefs);
  assert.equal(exitIst.toISOString(), '2026-12-16T02:30:00.000Z');

  // Equal bounds disable quiet hours.
  assert.equal(
    isInQuietHours('2026-12-15T18:00:00Z', 'Asia/Kolkata', {
      quietHoursStart: '00:00',
      quietHoursEnd: '00:00',
    }),
    false,
  );

  // America/New_York spring forward on 2026-03-08 skips 02:00-02:59 local wall time.
  const nyPrefs = { quietHoursStart: '01:00', quietHoursEnd: '02:30' };
  const dstExit = nextQuietHoursExit('2026-03-08T06:30:00Z', 'America/New_York', nyPrefs);
  assert.ok(dstExit.getTime() > Date.parse('2026-03-08T06:30:00Z'));
  assert.equal(isInQuietHours(dstExit, 'America/New_York', nyPrefs), false);
});

test('Guardian policy rules respect stop conditions, confirmed completions, promised dates, and obsolete warnings', () => {
  const now = new Date('2026-12-15T06:00:00Z');

  // Cold outreach stops at opt-out, meaningful reply, or terminal/archived stage.
  const optedOut = computeTaskNotificationPlan({
    task: { type: 'COLD_FOLLOWUP', state: 'OPEN', timezone: 'Asia/Kolkata' },
    contact: { noFollowUp: true },
    now,
  });
  assert.equal(optedOut.suppressed, true);
  assert.equal(optedOut.reason, 'FOLLOW_UP_SUPPRESSED');

  const exceededCap = computeTaskNotificationPlan({
    task: { type: 'COLD_FOLLOWUP', state: 'OPEN', timezone: 'Asia/Kolkata' },
    confirmedOutreachCount: 3,
    now,
  });
  assert.equal(exceededCap.suppressed, true);

  // Post-interview follow-up must NEVER infer completion just from passing appointment time.
  const unconfirmedInterview = computeTaskNotificationPlan({
    task: { type: 'POST_INTERVIEW_FOLLOWUP', state: 'OPEN', timezone: 'Asia/Kolkata' },
    interviewCompletedConfirmed: false,
    now,
  });
  assert.equal(unconfirmedInterview.suppressed, true);
  assert.equal(unconfirmedInterview.reason, 'INTERVIEW_COMPLETION_UNCONFIRMED');

  // Recruiter promised date takes precedence over default 3-business-day cadence.
  const promised = computeTaskNotificationPlan({
    task: { type: 'POST_INTERVIEW_FOLLOWUP', state: 'OPEN', timezone: 'Asia/Kolkata' },
    interviewCompletedConfirmed: true,
    promisedDate: '2026-12-28',
    now,
  });
  assert.equal(promised.alerts.length, 1);
  assert.equal(promised.alerts[0].scheduledAt.toISOString(), '2026-12-28T03:30:00.000Z');

  // Weekend skipping: Friday + 3 business days = Wednesday.
  const friThreeBiz = addBusinessDaysInTimeZone('2026-12-18T10:00:00Z', 3, 'UTC', 9, 0);
  assert.equal(friThreeBiz.toISOString(), '2026-12-23T09:00:00.000Z');

  // Quiet-hours deferral crossing an actual deadline suppresses obsolete pre-deadline warnings.
  const nearDeadlinePlan = computeTaskNotificationPlan({
    task: {
      type: 'INTERVIEW',
      state: 'OPEN',
      dueAt: '2026-12-15T20:00:00Z',
      timezone: 'Asia/Kolkata',
    },
    prefs: { quietHoursStart: '22:00', quietHoursEnd: '08:00', allowUrgentDuringQuietHours: false },
    now: new Date('2026-12-15T18:00:00Z'),
  });
  assert.equal(nearDeadlinePlan.alerts.length, 0);

  // Stale detection is derived after 21 inactive days on non-terminal applications.
  assert.equal(
    isApplicationStale({
      application: { stage: 'APPLIED', appliedAt: new Date('2026-11-20T00:00:00Z') },
      now,
    }),
    true,
  );
  assert.equal(
    isApplicationStale({
      application: { stage: 'REJECTED', appliedAt: new Date('2026-11-01T00:00:00Z') },
      now,
    }),
    false,
  );
});

test('evaluateOutboxBeforeDispatch cancels stale generations/inactive bindings and converts missed deadlines to overdue', () => {
  const staleGen = evaluateOutboxBeforeDispatch({
    outbox: {
      taskId: 't1',
      generation: 1,
      type: 'INTERVIEW_WARNING_1H',
      channel: 'TELEGRAM',
      priority: 'URGENT',
      bindingId: 'b1',
    },
    task: { id: 't1', state: 'OPEN', generation: 2, timezone: 'Asia/Kolkata' },
    bindingActive: true,
    now: new Date('2026-12-15T06:00:00Z'),
  });
  assert.equal(staleGen.action, 'CANCEL');

  const inactiveBinding = evaluateOutboxBeforeDispatch({
    outbox: {
      taskId: 't1',
      generation: 1,
      type: 'INTERVIEW_INITIAL',
      channel: 'TELEGRAM',
      priority: 'URGENT',
      bindingId: 'b1',
    },
    task: { id: 't1', state: 'OPEN', generation: 1, timezone: 'Asia/Kolkata' },
    bindingActive: false,
    now: new Date('2026-12-15T06:00:00Z'),
  });
  assert.equal(inactiveBinding.action, 'CANCEL');

  const passedDeadline = evaluateOutboxBeforeDispatch({
    outbox: {
      taskId: 't1',
      generation: 1,
      type: 'ASSESSMENT_DEADLINE_WARNING_2H',
      channel: 'IN_APP',
      priority: 'URGENT',
    },
    task: {
      id: 't1',
      state: 'OPEN',
      generation: 1,
      dueAt: '2026-12-15T05:00:00Z',
      timezone: 'Asia/Kolkata',
    },
    now: new Date('2026-12-15T06:00:00Z'),
  });
  assert.equal(passedDeadline.action, 'CONVERT_OVERDUE');
});

test('normalizeTelegramTransportResult handles accepted, rate-limited, blocked, transient, and uncertain results safely', () => {
  assert.deepEqual(
    normalizeTelegramTransportResult({ status: 'ACCEPTED', providerMessageId: 'msg-42' }),
    { status: 'ACCEPTED', providerMessageId: 'msg-42' },
  );
  assert.equal(normalizeTelegramTransportResult({ status: 'ACCEPTED' }).status, 'UNCERTAIN');
  assert.equal(
    normalizeTelegramTransportResult({ status: 'RATE_LIMITED', retryAfterSec: 45 }).retryAfterSec,
    45,
  );
  assert.equal(
    normalizeTelegramTransportResult({ status: 'PERMANENT_BLOCKED' }).status,
    'PERMANENT_BLOCKED',
  );
});

test('computeDailyBriefingSchedule and dispatch checks handle opt-in, DST spring-forward, and stale dates', () => {
  const disabled = computeDailyBriefingSchedule({
    userTimezone: 'America/New_York',
    prefs: { dailyBriefingEnabled: false },
    now: new Date('2026-03-08T12:00:00Z'),
  });
  assert.equal(disabled.eligible, false);

  // Spring-forward nonexistent 02:30 in America/New_York shifts safely forward.
  const dstGap = computeDailyBriefingSchedule({
    userTimezone: 'America/New_York',
    prefs: {
      dailyBriefingEnabled: true,
      dailyBriefingTime: '02:30',
      quietHoursStart: '00:00',
      quietHoursEnd: '00:00',
    },
    now: new Date('2026-03-08T06:00:00Z'),
  });
  assert.equal(dstGap.eligible, true);
  assert.equal(dstGap.dateKey, '2026-03-08');
  assert.ok(dstGap.scheduledAt >= new Date('2026-03-08T07:00:00Z'));

  // Stale date outbox (deferral or outage crossed local midnight) is cancelled before dispatch.
  const staleBriefing = evaluateOutboxBeforeDispatch({
    outbox: {
      type: 'DAILY_BRIEFING',
      channel: 'TELEGRAM',
      priority: 'LOW',
      payload: { briefingDate: '2026-12-14' },
    },
    userTimezone: 'UTC',
    prefs: { dailyBriefingEnabled: true, quietHoursStart: '00:00', quietHoursEnd: '00:00' },
    bindingActive: true,
    now: new Date('2026-12-15T08:00:00Z'),
  });
  assert.equal(staleBriefing.action, 'CANCEL');
  assert.equal(staleBriefing.reason, 'DAILY_BRIEFING_STALE_DATE');
});

test('promised dates resolve to the next local morning across extreme timezones', async () => {
  const { afterPromisedDate } = await import('../src/modules/notifications/guardian.policy.js');
  assert.equal(
    afterPromisedDate('2026-12-15', 'Pacific/Kiritimati').toISOString(),
    '2026-12-15T19:00:00.000Z',
  );
  assert.equal(
    afterPromisedDate('2026-12-15', 'Etc/GMT+12').toISOString(),
    '2026-12-16T21:00:00.000Z',
  );
});
