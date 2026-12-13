import { z } from 'zod';

import { ActionTaskState, ActionTaskType } from '../../generated/prisma/enums.ts';
import { pageQueryFields } from '../../shared/pagination.js';

export const taskParamsSchema = z.object({ id: z.string().min(1).max(256) }).strict();

export const taskListSchema = z.object({
  ...pageQueryFields,
  state: z.enum(ActionTaskState).default('OPEN'),
  type: z.enum(ActionTaskType).optional(),
  applicationId: z.string().min(1).max(256).optional(),
}).strict();

export const taskActionSchema = z.object({ expectedGeneration: z.number().int().positive() }).strict();

export const taskSnoozeSchema = taskActionSchema.extend({
  remindAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString()),
});
