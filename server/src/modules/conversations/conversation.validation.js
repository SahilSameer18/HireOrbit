import { z } from 'zod';

import { ConversationRequestState } from '../../generated/prisma/enums.ts';
import { pageQueryFields } from '../../shared/pagination.js';
import { timingSchema } from '../capture/capture.validation.js';

export const listRequestsQuerySchema = z
  .object({
    ...pageQueryFields,
    state: z.enum(ConversationRequestState).optional(),
    applicationId: z.string().trim().min(1).max(64).optional(),
    conversationId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const requestIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const resolveRequestBodySchema = z
  .object({
    expectedVersion: z.number().int().positive(),
  })
  .strict();

export const applicationConversationsParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const applicationConversationsQuerySchema = z.object(pageQueryFields).strict();

export const confirmRequestTimingBodySchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    timing: timingSchema.refine(
      (timing) => timing.confirmed && Boolean(timing.dueAt || timing.dueDate),
      'Confirm an exact instant or calendar date',
    ),
  })
  .strict();
