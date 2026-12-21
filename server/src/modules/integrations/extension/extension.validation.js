import { snapshotTextSchema } from '../../applications/snapshot.validation.js';
import { z } from 'zod';
import { normalizeUrl } from '../../../shared/normalizers.js';

const safeUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        Boolean(normalizeUrl(value))
      );
    } catch {
      return false;
    }
  }, 'Enter an HTTP or HTTPS job URL without credentials');

export const issuePairingSchema = z.object({}).strict();
export const redeemPairingSchema = z
  .object({
    code: z.string().regex(/^[A-Za-z0-9_-]{32}$/),
    name: z.string().trim().min(1).max(80),
  })
  .strict();
export const installationIdSchema = z.object({ id: z.string().min(1).max(64) }).strict();
export const extensionCaptureSchema = z
  .object({
    jdText: snapshotTextSchema.optional(),
    captureId: z.uuid(),
    kind: z.enum(['LISTING_SAVED', 'APPLICATION_CONFIRMED']),
    occurredAt: z.iso.datetime({ offset: true }),
    fields: z
      .object({
        company: z.string().trim().min(1).max(200),
        roleTitle: z.string().trim().min(1).max(200),
        jobUrl: safeUrl,
        location: z.string().trim().min(1).max(200).optional(),
        salaryText: z.string().trim().min(1).max(200).optional(),
      })
      .strict(),
  })
  .strict();
