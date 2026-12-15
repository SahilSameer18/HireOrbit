import { z } from 'zod';
import { NotificationChannel, OutboxState } from '../../generated/prisma/enums.ts';
import { pageQueryFields } from '../../shared/pagination.js';

export const listNotificationsQuerySchema = z
  .object({
    ...pageQueryFields,
    channel: z.enum(NotificationChannel).optional(),
    state: z.enum(OutboxState).optional(),
    unreadOnly: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
  })
  .strict();

export const notificationIdParamSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
  })
  .strict();
