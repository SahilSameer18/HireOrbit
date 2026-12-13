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

export const preferencesSchema = z
  .object({
    timezone: z.string().trim().min(1).max(100).optional(),
    settings: z
      .object({
        quietHoursStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
        quietHoursEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
        dailyBriefingEnabled: z.boolean().optional(),
        telegramPrivacyMode: z.enum(['GENERIC', 'MINIMAL_DETAILS']).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
