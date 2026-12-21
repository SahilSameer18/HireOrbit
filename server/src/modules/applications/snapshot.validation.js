import { z } from 'zod';

// Normalize line endings only; markup remains inert plain text, never executable HTML.
export const snapshotTextSchema = z
  .string()
  .max(50000)
  .transform((text) => text.replace(/\r\n?/g, '\n').trim())
  .pipe(
    z
      .string()
      .min(1)
      .max(25000)
      .refine((text) => !text.includes('\0'), 'Invalid text'),
  );

export const snapshotSaveSchema = z
  .object({
    text: snapshotTextSchema,
    expectedRevision: z.number().int().min(0).max(2147483646),
    replace: z.boolean().default(false),
  })
  .strict();
