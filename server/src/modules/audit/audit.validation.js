import { z } from 'zod';

export const auditParamsSchema = z.object({ id: z.string().min(1).max(256) }).strict();
export const undoSchema = z.object({}).strict().default({});
