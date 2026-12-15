import { z } from 'zod';

export const acceptInviteSchema = z.object({
  token: z.string().trim().min(16).max(256),
  email: z.string().trim().email().max(320),
  password: z.string().min(10).max(200),
  timezone: z.string().trim().min(1).max(100).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(200),
});

const CLOCK_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export const preferencesSchema = z
  .object({
    timezone: z.string().trim().min(1).max(100).optional(),
    settings: z
      .object({
        quietHoursStart: z.string().regex(CLOCK_REGEX).optional(),
        quietHoursEnd: z.string().regex(CLOCK_REGEX).optional(),
        allowUrgentDuringQuietHours: z.boolean().optional(),
        dailyBriefingEnabled: z.boolean().optional(),
        dailyBriefingTime: z.string().regex(CLOCK_REGEX).optional(),
        telegramPrivacyMode: z.enum(['GENERIC', 'MINIMAL_DETAILS']).optional(),
        followUpInitialDays: z.number().int().min(1).max(30).optional(),
        followUpRepeatDays: z.number().int().min(1).max(30).optional(),
        maxUnansweredFollowUps: z.number().int().min(0).max(2).optional(),
        portalCheckinDays: z.number().int().min(1).max(30).optional(),
        postInterviewBusinessDays: z.number().int().min(1).max(14).optional(),
        replyNudgeHours: z.number().int().min(1).max(168).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
