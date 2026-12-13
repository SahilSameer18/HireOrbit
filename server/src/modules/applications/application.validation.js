import { z } from 'zod';

import {
  ApplicationStage, InteractionChannel, TouchpointDirection, TouchpointPurpose,
} from '../../generated/prisma/enums.ts';
import { pageQueryFields } from '../../shared/pagination.js';
import { captureFieldsSchema, manualCaptureSchema, timingSchema } from '../capture/capture.validation.js';
import { EVENT_KINDS } from '../lifecycle/lifecycle.reducer.js';

export const applicationParamsSchema = z.object({ id: z.string().min(1).max(256) }).strict();

export const applicationListSchema = z.object({
  ...pageQueryFields,
  search: z.string().trim().min(1).max(200).optional(),
  stage: z.enum(ApplicationStage).optional(),
  channel: z.enum(InteractionChannel).optional(),
  archived: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
}).strict();

export const applicationCreateSchema = manualCaptureSchema.refine(
  (capture) => Boolean(capture.fields.company && capture.fields.roleTitle),
  'Company and role are required',
);

export const applicationPatchSchema = z.object({
  expectedVersion: z.number().int().positive(),
  company: z.string().trim().min(1).max(200).optional(),
  roleTitle: z.string().trim().min(1).max(200).optional(),
  jobUrl: z.string().trim().min(1).max(2048).nullable().optional(),
  externalJobId: z.string().trim().min(1).max(256).nullable().optional(),
  externalJobNamespace: z.string().trim().min(1).max(256).nullable().optional(),
  location: z.string().trim().min(1).max(200).nullable().optional(),
  salaryText: z.string().trim().min(1).max(200).nullable().optional(),
}).strict().refine(
  (value) => Object.keys(value).some((key) => key !== 'expectedVersion'),
  'Provide at least one editable field',
).refine(
  (value) => (value.externalJobId === undefined) === (value.externalJobNamespace === undefined) &&
    Boolean(value.externalJobId) === Boolean(value.externalJobNamespace),
  'Edit or clear a job ID and its namespace together',
);

export const applicationVersionSchema = z.object({ expectedVersion: z.number().int().positive() }).strict();

export const applicationEventSchema = z.object({
  expectedVersion: z.number().int().positive(),
  captureId: z.uuid(),
  kind: z.enum(EVENT_KINDS),
  channel: z.enum(InteractionChannel),
  occurredAt: z.iso.datetime({ offset: true }),
  fields: captureFieldsSchema.default({}),
  timing: timingSchema.optional(),
  targetTaskId: z.string().min(1).max(256).optional(),
  expectedTaskGeneration: z.number().int().positive().optional(),
}).strict().refine((event) => event.kind !== 'TOUCHPOINT_RECORDED', 'Use the touchpoints endpoint for manual touchpoints');

export const touchpointCreateSchema = z.object({
  expectedVersion: z.number().int().positive(),
  captureId: z.uuid(),
  channel: z.enum(InteractionChannel),
  direction: z.enum(TouchpointDirection),
  purpose: z.enum(TouchpointPurpose),
  occurredAt: z.iso.datetime({ offset: true }),
  contactId: z.string().min(1).max(256).optional(),
}).strict();

export const contactLinkSchema = z.object({
  expectedVersion: z.number().int().positive(),
  contactId: z.string().min(1).max(256),
}).strict();
