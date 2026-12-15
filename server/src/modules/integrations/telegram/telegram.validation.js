import { z } from 'zod';

const chatSchema = z
  .object({
    id: z.union([
      z.number().int().refine(Number.isSafeInteger),
      z
        .string()
        .regex(/^-?[1-9]\d{0,15}$/)
        .refine((value) => Number.isSafeInteger(Number(value))),
    ]),
    type: z.enum(['private', 'group', 'supergroup', 'channel']),
  })
  .passthrough();

const fromUserSchema = z
  .object({
    id: z.number().int().positive().refine(Number.isSafeInteger),
    is_bot: z.boolean().optional().default(false),
    username: z.string().max(64).optional(),
  })
  .passthrough();

const messageSchema = z
  .object({
    message_id: z.number().int().positive(),
    date: z.number().int().nonnegative().optional(),
    from: fromUserSchema.optional(),
    chat: chatSchema,
    text: z.string().max(4096).optional(),
  })
  .passthrough();

const callbackQuerySchema = z
  .object({
    id: z.string().min(1).max(256),
    from: fromUserSchema,
    data: z
      .string()
      .refine((value) => Buffer.byteLength(value, 'utf8') <= 64, 'Callback data exceeds 64 bytes')
      .optional(),
    message: z
      .object({
        message_id: z.number().int().positive(),
        chat: chatSchema,
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const pairTelegramSchema = z.object({}).strict().default({});

export const disconnectTelegramSchema = z.object({}).strict().default({});

export const telegramWebhookSchema = z
  .object({
    update_id: z.number().int().nonnegative().refine(Number.isSafeInteger),
    message: messageSchema.optional(),
    callback_query: callbackQuerySchema.optional(),
  })
  .passthrough()
  .refine(
    (update) => !(update.message && update.callback_query),
    'Only one update kind is allowed',
  );
