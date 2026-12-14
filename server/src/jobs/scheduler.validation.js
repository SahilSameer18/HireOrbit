import { z } from 'zod';

export const schedulerTickSchema = z.object({
  maxJobs: z.coerce.number().int().min(1).max(100).optional(),
}).optional().default({});
