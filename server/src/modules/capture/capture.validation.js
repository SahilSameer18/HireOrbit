import { z } from "zod";

import {
  ApplicationStage,
  CaptureSource,
  EvidenceClass,
  InteractionChannel,
  TouchpointDirection,
  TouchpointPurpose,
} from "../../generated/prisma/enums.ts";
import { isValidTimeZone } from "../../utils/timezone.js";
import { EVENT_KINDS } from "../lifecycle/lifecycle.reducer.js";

const identifier = z.string().trim().min(1).max(256);
const dateTime = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

/** Accept only real calendar dates; regex shape alone would accept dates such as February 31. */
function isCalendarDate(value) {
  const date = new Date(`${value}T00:00:00Z`);

  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export const captureFieldsSchema = z
  .object({
    company: z.string().trim().min(1).max(200).optional(),
    roleTitle: z.string().trim().min(1).max(200).optional(),
    jobUrl: z.string().trim().min(1).max(2048).optional(),
    externalJobId: identifier.optional(),
    externalJobNamespace: identifier.optional(),
    location: z.string().trim().min(1).max(200).optional(),
    salaryText: z.string().trim().min(1).max(200).optional(),
    requiresReply: z.boolean().optional(),
    requestManaged: z.boolean().optional(),
    stage: z.enum(ApplicationStage).optional(),
  })
  .strict()
  .refine(
    (fields) =>
      Boolean(fields.externalJobId) === Boolean(fields.externalJobNamespace),
    "A job ID and its namespace must be supplied together",
  );

export const timingSchema = z
  .object({
    dueAt: dateTime.optional(),
    dueDate: z.iso
      .date()
      .refine(isCalendarDate, "Invalid calendar date")
      .optional(),
    remindAt: dateTime.optional(),
    timezone: z
      .string()
      .max(100)
      .refine(isValidTimeZone, "Invalid IANA timezone"),
    confirmed: z.boolean().default(false),
  })
  .strict()
  .refine(
    (timing) => !(timing.dueAt && timing.dueDate),
    "Use either an exact dueAt instant or a date-only dueDate",
  );

const baseCaptureFields = {
  schemaVersion: z.literal(1),
  captureId: z.uuid(),
  captureSource: z.enum(CaptureSource),
  channel: z.enum(InteractionChannel),
  connectionId: identifier.optional(),
  externalEventId: identifier.optional(),
  externalThreadId: identifier.optional(),
  kind: z.enum(EVENT_KINDS),
  occurredAt: dateTime,
  fields: captureFieldsSchema,
  evidence: z.object({ type: z.enum(EvidenceClass) }).strict(),
  timing: timingSchema.optional(),
  targetTaskId: identifier.optional(),
  expectedTaskGeneration: z.number().int().positive().optional(),
  touchpoint: z
    .object({
      direction: z.enum(TouchpointDirection),
      purpose: z.enum(TouchpointPurpose),
      contactId: identifier.optional(),
    })
    .strict()
    .optional(),
};

/** Applies cross-field invariants shared by public and internal capture envelopes. */
function withCaptureRefinements(schema) {
  return schema.superRefine((capture, context) => {
    if (Boolean(capture.externalEventId) !== Boolean(capture.connectionId)) {
      context.addIssue({
        code: "custom",
        message: "Provider event identity requires a connection and event ID",
      });
    }

    if (
      ["INTERVIEW_RESCHEDULED", "INTERVIEW_CANCELLED"].includes(capture.kind) &&
      (!capture.targetTaskId || !capture.expectedTaskGeneration)
    ) {
      context.addIssue({
        code: "custom",
        message: "Interview changes require a task ID and expected generation",
      });
    }

    if (capture.kind === "USER_CORRECTED" && !capture.fields.stage) {
      context.addIssue({
        code: "custom",
        message: "A correction requires a stage",
      });
    }

    if (Boolean(capture.touchpoint) !== (capture.kind === "TOUCHPOINT_RECORDED")) {
      context.addIssue({
        code: "custom",
        message: "Manual touchpoint events require touchpoint details",
      });
    }
  });
}

export const captureEnvelopeSchema = withCaptureRefinements(
  z.object(baseCaptureFields).strict(),
);

// Internal ingestion schema extends evidence cleanly with server-derived rule metadata only.
export const internalCaptureEnvelopeSchema = withCaptureRefinements(
  z
    .object({
      ...baseCaptureFields,
      evidence: z
        .object({
          type: z.enum(EvidenceClass),
          ruleKey: z.string().trim().min(1).max(128).optional(),
          ruleVersion: z.number().int().positive().optional(),
          ruleState: z.enum(["DRAFT", "SHADOW", "ACTIVE", "DISABLED"]).optional(),
        })
        .strict(),
    })
    .strict(),
);

// Future Gmail/extension adapters call ingestion with server-resolved source identity.
// The current session API accepts explicit manual input only, not spoofed integration credentials.
export const manualCaptureSchema = captureEnvelopeSchema.superRefine(
  (capture, context) => {
    if (
      !["MANUAL", "QUICK_CAPTURE"].includes(capture.captureSource) ||
      capture.connectionId ||
      capture.externalEventId ||
      capture.externalThreadId ||
      capture.fields?.requestManaged !== undefined
    ) {
      context.addIssue({
        code: "custom",
        message:
          "This endpoint accepts manual or quick captures without provider identity",
      });
    }
  },
);
