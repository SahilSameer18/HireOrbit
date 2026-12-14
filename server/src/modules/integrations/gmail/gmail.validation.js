import { z } from 'zod';

const optionalNonEmptyText = z.string().trim().min(1).max(2048).optional();

export const connectGmailSchema = z.object({
  connectionId: z.string().trim().min(1).max(64).optional(),
});

export const gmailCallbackQuerySchema = z.object({
  code: optionalNonEmptyText,
  state: optionalNonEmptyText,
  error: optionalNonEmptyText,
  scope: optionalNonEmptyText,
});

export const gmailConnectionParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const gmailPubsubPushSchema = z.object({
  message: z.object({
    data: z.string().trim().min(1).max(16_384),
    messageId: z.string().trim().min(1).max(256).optional(),
    publishTime: z.string().trim().min(1).max(128).optional(),
  }),
  subscription: z.string().trim().min(1).max(512).optional(),
});
