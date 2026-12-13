import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { captureEnvelopeSchema, manualCaptureSchema } from '../src/modules/capture/capture.validation.js';
import { resolveReviewSchema } from '../src/modules/review/review.validation.js';

const capture = {
  schemaVersion: 1,
  captureId: randomUUID(),
  captureSource: 'MANUAL',
  channel: 'CAREERS_PAGE',
  kind: 'APPLICATION_CONFIRMED',
  occurredAt: '2026-12-13T12:00:00Z',
  fields: { company: 'Example', roleTitle: 'Engineer' },
  evidence: { type: 'USER_CONFIRMED' },
};

test('capture boundaries reject ownership overrides, raw mail, unknown events, and unbound provider identity', () => {
  assert.equal(manualCaptureSchema.safeParse(capture).success, true);

  for (const extra of [
    { userId: 'other' },
    { body: 'raw email' },
    { kind: 'MADE_UP' },
    { connectionId: 'unbound' },
    { captureSource: 'GMAIL', connectionId: 'mailbox', externalEventId: 'message' },
  ]) {
    assert.equal(manualCaptureSchema.safeParse({ ...capture, ...extra }).success, false);
  }

  assert.equal(captureEnvelopeSchema.safeParse({
    ...capture, fields: { ...capture.fields, externalJobId: 'id-without-namespace' },
  }).success, false);
});

test('timing preserves date-only values and rejects impossible dates, ambiguous timestamps, and timezones', () => {
  const timing = { dueDate: '2026-12-15', timezone: 'Asia/Kolkata', confirmed: true };

  assert.equal(manualCaptureSchema.parse({ ...capture, timing }).timing.dueDate, '2026-12-15');

  for (const invalid of [
    { dueDate: '2026-02-31' },
    { dueAt: '2026-12-13T12:00:00' },
    { timezone: 'Mars/Olympus' },
    { dueAt: '2026-12-15T12:00:00Z' }, // An instant and a date-only value cannot both be authoritative.
  ]) {
    assert.equal(manualCaptureSchema.safeParse({ ...capture, timing: { ...timing, ...invalid } }).success, false);
  }
});

test('review attachments and interview changes require explicit version/generation context', () => {
  assert.equal(resolveReviewSchema.safeParse({ expectedVersion: 1, decision: 'ATTACH' }).success, false);
  assert.equal(resolveReviewSchema.safeParse({
    expectedVersion: 1, decision: 'ATTACH', applicationId: 'app', expectedApplicationVersion: 2,
  }).success, true);
  assert.equal(manualCaptureSchema.safeParse({ ...capture, kind: 'INTERVIEW_RESCHEDULED' }).success, false);
});
