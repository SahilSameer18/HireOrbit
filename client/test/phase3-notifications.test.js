import assert from 'node:assert/strict';
import test from 'node:test';
import { describeTelegramPanelState } from '../src/features/coverage/telegramStatus.js';
import {
  describeTodayHealthNotice,
  mergeNotificationPages,
  notificationStateLabel,
  notificationTargetLink,
  notificationTypeLabel,
} from '../src/features/notifications/notificationFormat.js';
import {
  buildPreferencesPayload,
  resolvePreferenceDefaults,
} from '../src/features/settings/preferences.js';

test('preference helpers resolve defaults and build numeric/boolean payloads cleanly', () => {
  const defaults = resolvePreferenceDefaults({ timezone: 'Europe/London', settings: {} });
  assert.equal(defaults.timezone, 'Europe/London');
  assert.equal(defaults.quietHoursStart, '22:00');
  assert.equal(defaults.dailyBriefingTime, '08:00');
  assert.equal(defaults.followUpInitialDays, 5);
  assert.equal(defaults.maxUnansweredFollowUps, 2);

  const form = new Map([
    ['timezone', 'America/New_York'],
    ['quietHoursStart', '23:00'],
    ['quietHoursEnd', '07:00'],
    ['allowUrgentDuringQuietHours', 'on'],
    ['dailyBriefingEnabled', 'on'],
    ['dailyBriefingTime', '08:30'],
    ['telegramPrivacyMode', 'MINIMAL_DETAILS'],
    ['followUpInitialDays', '4'],
    ['followUpRepeatDays', '7'],
    ['maxUnansweredFollowUps', '1'],
    ['portalCheckinDays', '10'],
    ['postInterviewBusinessDays', '2'],
    ['replyNudgeHours', '12'],
  ]);

  const payload = buildPreferencesPayload({ get: (key) => form.get(key) ?? null });
  assert.equal(payload.timezone, 'America/New_York');
  assert.equal(payload.settings.allowUrgentDuringQuietHours, true);
  assert.equal(payload.settings.dailyBriefingEnabled, true);
  assert.equal(payload.settings.followUpInitialDays, 4);
  assert.equal(payload.settings.maxUnansweredFollowUps, 1);
  assert.equal(payload.settings.replyNudgeHours, 12);
});

test('Telegram status classifier distinguishes disabled 404, local disconnect, revoked bot, and errors', () => {
  assert.equal(
    describeTelegramPanelState({ loading: false, disabled: true, data: null, error: null }).kind,
    'disabled',
  );
  assert.equal(
    describeTelegramPanelState({
      loading: false,
      disabled: false,
      data: null,
      error: new Error('Forbidden'),
    }).kind,
    'error',
  );
  assert.equal(
    describeTelegramPanelState({
      loading: false,
      disabled: false,
      data: { status: 'REVOKED', blockedAt: '2026-12-15T00:00:00Z' },
      error: null,
    }).kind,
    'revoked',
  );
  assert.equal(
    describeTelegramPanelState({
      loading: false,
      disabled: false,
      data: { status: 'DISCONNECTED', isPaired: false },
      error: null,
    }).kind,
    'disconnected',
  );
  assert.equal(
    describeTelegramPanelState({
      loading: false,
      disabled: false,
      data: { status: 'CONNECTED', isPaired: true },
      error: null,
    }).kind,
    'connected',
  );
});

test('notification formatting never equates Telegram acceptance with delivery/read and deduplicates pages', () => {
  assert.equal(notificationStateLabel('ACCEPTED', 'TELEGRAM'), 'Accepted by Telegram');
  assert.equal(notificationStateLabel('ACCEPTED', 'IN_APP'), 'Available in-app');
  assert.equal(notificationTypeLabel('TASK_CORRECTION'), 'Task update notice');
  assert.equal(notificationTypeLabel('TELEGRAM_WEBHOOK_RESULT'), 'Telegram command fallback');
  assert.equal(notificationTargetLink({ reviewItemId: 'rev-1' }), '/review');
  assert.equal(
    notificationTargetLink({ payload: { applicationId: 'app-1' } }),
    '/applications/app-1',
  );

  const merged = mergeNotificationPages(
    [
      { id: 'n1', type: 'DAILY_BRIEFING' },
      { id: 'n2', type: 'TASK_REMINDER' },
    ],
    [
      { id: 'n2', type: 'TASK_REMINDER' },
      { id: 'n3', type: 'TASK_CORRECTION' },
    ],
  );
  assert.deepEqual(
    merged.map((m) => m.id),
    ['n1', 'n2', 'n3'],
  );
});

test('Today health notice keeps manual reminders distinct from Gmail sync gaps', () => {
  const gmailStale = describeTodayHealthNotice({
    sources: [
      { source: 'GMAIL', health: 'STALE' },
      { source: 'TELEGRAM', health: 'HEALTHY' },
    ],
    notificationBacklog: { failedCount: 0, deadLetterCount: 0 },
  });
  assert.match(gmailStale.detail, /manual-task reminders remain active/i);

  const tgDegraded = describeTodayHealthNotice({
    sources: [{ source: 'TELEGRAM', health: 'DEGRADED' }],
    notificationBacklog: {},
  });
  assert.equal(tgDegraded.tone, 'warning');
  assert.match(tgDegraded.title, /Telegram/i);
});
