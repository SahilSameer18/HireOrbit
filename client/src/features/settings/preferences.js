/**
 * Resolve persisted user preferences with Phase 3 Guardian defaults for Settings controls.
 */
export function resolvePreferenceDefaults(user) {
  const settings = user?.settings || {};

  return {
    timezone: user?.timezone || 'Asia/Kolkata',
    quietHoursStart: settings.quietHoursStart || '22:00',
    quietHoursEnd: settings.quietHoursEnd || '08:00',
    allowUrgentDuringQuietHours: Boolean(settings.allowUrgentDuringQuietHours),
    dailyBriefingEnabled: Boolean(settings.dailyBriefingEnabled),
    dailyBriefingTime: settings.dailyBriefingTime || '08:00',
    telegramPrivacyMode: settings.telegramPrivacyMode || 'GENERIC',
    followUpInitialDays: settings.followUpInitialDays ?? 5,
    followUpRepeatDays: settings.followUpRepeatDays ?? 6,
    maxUnansweredFollowUps: settings.maxUnansweredFollowUps ?? 2,
    portalCheckinDays: settings.portalCheckinDays ?? 7,
    postInterviewBusinessDays: settings.postInterviewBusinessDays ?? 3,
    replyNudgeHours: settings.replyNudgeHours ?? 24,
  };
}

/**
 * Build a validated PATCH /api/v1/me/preferences payload from Settings form data.
 */
export function buildPreferencesPayload(formData) {
  return {
    timezone: String(formData.get('timezone') || '').trim(),
    settings: {
      quietHoursStart: String(formData.get('quietHoursStart') || '22:00'),
      quietHoursEnd: String(formData.get('quietHoursEnd') || '08:00'),
      allowUrgentDuringQuietHours: formData.get('allowUrgentDuringQuietHours') === 'on',
      dailyBriefingEnabled: formData.get('dailyBriefingEnabled') === 'on',
      dailyBriefingTime: String(formData.get('dailyBriefingTime') || '08:00'),
      telegramPrivacyMode: String(formData.get('telegramPrivacyMode') || 'GENERIC'),
      followUpInitialDays: Number(formData.get('followUpInitialDays')),
      followUpRepeatDays: Number(formData.get('followUpRepeatDays')),
      maxUnansweredFollowUps: Number(formData.get('maxUnansweredFollowUps')),
      portalCheckinDays: Number(formData.get('portalCheckinDays')),
      postInterviewBusinessDays: Number(formData.get('postInterviewBusinessDays')),
      replyNudgeHours: Number(formData.get('replyNudgeHours')),
    },
  };
}
