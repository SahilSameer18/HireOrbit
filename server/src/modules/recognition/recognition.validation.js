import { z } from 'zod';

export const ruleKeyParamsSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

export const disableRuleBodySchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
}).strict().optional().default({});
