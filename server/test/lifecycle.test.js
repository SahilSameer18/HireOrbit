import assert from 'node:assert/strict';
import test from 'node:test';

import { reduceApplication, EVENT_KINDS } from '../src/modules/lifecycle/lifecycle.reducer.js';

const event = {
  id: 'capture-1', kind: 'APPLICATION_CONFIRMED', occurredAt: '2026-12-13T12:00:00Z',
  userConfirmed: true, fields: {}, timezone: 'Asia/Kolkata',
};

test('reducers are deterministic, preserve inputs, and advance without regressing later stages', () => {
  const previous = { stage: 'INTERVIEW', appliedAt: null, lastMeaningfulAt: '2026-12-12T12:00:00Z' };
  const snapshot = structuredClone(previous);
  const result = reduceApplication(previous, event);

  assert.equal(result.nextState.stage, 'INTERVIEW');
  assert.equal(result.taskChanges.create.length, 0);
  assert.deepEqual(result, reduceApplication(previous, event));
  assert.deepEqual(previous, snapshot);
});

test('late evidence never restarts tasks without review and terminal activity cannot reopen automatically', () => {
  const late = reduceApplication({ stage: 'INTERVIEW', lastMeaningfulAt: '2026-12-14T12:00:00Z' }, event);

  assert.equal(late.nextState.stage, 'INTERVIEW');
  assert.equal(late.taskChanges.create.length, 0);
  assert.ok(late.reviewReasons.includes('LATE_ACTION_REQUIRES_REVIEW'));
  assert.ok(reduceApplication({ stage: 'REJECTED' }, event).reviewReasons.includes('REOPENING_REQUIRES_REVIEW'));
});

test('offers and terminal changes need user confirmation; ambiguous dates create a confirmation task', () => {
  const offer = reduceApplication(null, { ...event, kind: 'OFFER_RECEIVED', userConfirmed: false });

  assert.deepEqual(offer.reviewReasons, ['USER_CONFIRMATION_REQUIRED']);
  assert.equal(offer.nextState.stage, 'SAVED');

  const interview = reduceApplication(null, { ...event, kind: 'INTERVIEW_INVITED' });

  assert.equal(interview.taskChanges.create[0].type, 'CONFIRM_DETAILS');
  assert.equal(interview.taskChanges.create[0].dueAt, null);
});

test('reschedules target a specific task and meaningful replies preserve unrelated requests', () => {
  const result = reduceApplication({ stage: 'INTERVIEW' }, {
    ...event, kind: 'INTERVIEW_RESCHEDULED', targetTaskId: 'task-1',
    timing: { confirmed: true, dueAt: '2026-12-15T12:00:00Z', timezone: 'Asia/Kolkata' },
  });

  assert.deepEqual(result.taskChanges.cancelIds, ['task-1']);
  assert.equal(result.taskChanges.create[0].type, 'INTERVIEW');

  const reply = reduceApplication({ stage: 'ASSESSMENT' }, {
    ...event, kind: 'RECRUITER_REPLIED', fields: { requiresReply: true },
  });

  assert.equal(reply.nextState.stage, 'ASSESSMENT');
  assert.equal(reply.taskChanges.cancelAll, false);
  assert.deepEqual(reply.taskChanges.cancelTypes, ['COLD_FOLLOWUP', 'PORTAL_CHECKIN']);
});

test('every existing stage supports an explicit correction and every event has defined behavior', () => {
  const stages = ['SAVED', 'OUTREACH_SENT', 'APPLIED', 'IN_CONTACT', 'SCREENING', 'ASSESSMENT',
    'INTERVIEW', 'OFFER', 'ACCEPTED', 'JOINED', 'REJECTED', 'WITHDRAWN', 'CLOSED'];

  for (const stage of stages) {
    assert.equal(reduceApplication(null, {
      ...event, kind: 'USER_CORRECTED', fields: { stage },
    }).nextState.stage, stage);
  }

  for (const kind of EVENT_KINDS) {
    assert.doesNotThrow(() => reduceApplication(null, {
      ...event, kind, targetTaskId: 'task', fields: { stage: 'APPLIED' },
    }));
  }

  assert.throws(() => reduceApplication(null, { ...event, kind: 'UNKNOWN' }), { code: 'DOMAIN_ERROR' });
});
