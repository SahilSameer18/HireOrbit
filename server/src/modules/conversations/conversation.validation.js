import { z } from 'zod';

import { ConversationRequestState } from '../../generated/prisma/enums.ts';
import { pageQueryFields } from '../../shared/pagination.js';

export const listRequestsQuerySchema = z.object({
  ...pageQueryFields,
  state: z.enum(ConversationRequestState).optional(),
  applicationId: z.string().trim().min(1).max(64).optional(),
  conversationId: z.string().trim().min(1).max(64).optional(),
}).strict();

export const requestIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const resolveRequestBodySchema = z.object({
  expectedVersion: z.number().int().positive(),
}).strict();

export const applicationConversationsParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});
