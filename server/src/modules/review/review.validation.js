import { z } from 'zod';

import { EVENT_KINDS } from '../lifecycle/lifecycle.reducer.js';
import { captureFieldsSchema, timingSchema } from '../capture/capture.validation.js';

export const resourceParamsSchema = z.object({ id: z.string().min(1).max(256) }).strict();

export const reviewListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(256).optional(),
}).strict();

export const resolveReviewSchema = z.object({
  expectedVersion: z.number().int().positive(),
  decision: z.enum(['ATTACH', 'NEW', 'IGNORE']),
  applicationId: z.string().min(1).max(256).optional(),
  expectedApplicationVersion: z.number().int().positive().optional(),
  confirmReopen: z.boolean().default(false),
  kind: z.enum(EVENT_KINDS).optional(),
  fields: captureFieldsSchema.optional(),
  timing: timingSchema.optional(),
}).strict().superRefine((resolution, context) => {
  if (resolution.decision === 'ATTACH' &&
      (!resolution.applicationId || !resolution.expectedApplicationVersion)) {
    context.addIssue({ code: 'custom', message: 'Attaching requires an application and its expected version' });
  }

  if (resolution.decision !== 'ATTACH' &&
      (resolution.applicationId || resolution.expectedApplicationVersion || resolution.confirmReopen)) {
    context.addIssue({ code: 'custom', message: 'Only an attach decision may identify an existing application' });
  }
});
