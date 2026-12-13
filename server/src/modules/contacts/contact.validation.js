import { z } from 'zod';

import { ContactKind } from '../../generated/prisma/enums.ts';
import { pageQueryFields } from '../../shared/pagination.js';

export const contactListSchema = z.object({
  ...pageQueryFields,
  search: z.string().trim().min(1).max(200).optional(),
}).strict();

export const contactCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  company: z.string().trim().min(1).max(200).optional(),
  role: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().email().max(320).optional(),
  profileUrl: z.string().trim().min(1).max(2048).optional(),
  kind: z.enum(ContactKind).default('RECRUITER'),
  noFollowUp: z.boolean().default(false),
}).strict();
