import assert from 'node:assert/strict';
import test from 'node:test';

import { matchCandidates } from '../src/modules/matching/matching.policy.js';

const incoming = {
  companyKey: 'acme', roleKey: 'engineer', roleTitle: 'Engineer',
  jobUrlKey: 'https://example.com/job/1', kind: 'APPLICATION_CONFIRMED',
  occurredAt: '2026-12-13T12:00:00Z',
};

const candidate = {
  id: 'a', userId: 'u', companyKey: 'acme', roleKey: 'engineer', roleTitle: 'Engineer',
  jobUrlKey: incoming.jobUrlKey, stage: 'APPLIED', createdAt: '2026-12-12T12:00:00Z',
};

test('one strong compatible opening matches; weak, multiple, missing-role, or closed attempts require review', () => {
  assert.equal(matchCandidates({ userId: 'u', incoming, candidates: [candidate] }).decision, 'MATCH');
  assert.equal(matchCandidates({ userId: 'u', incoming, candidates: [] }).decision, 'NEW_CANDIDATE');

  for (const candidates of [
    [{ ...candidate, jobUrlKey: null }],
    [candidate, { ...candidate, id: 'b' }],
    [{ ...candidate, stage: 'REJECTED' }],
    [{ ...candidate, createdAt: '2026-10-01T00:00:00Z' }],
    [{ ...candidate, location: 'Remote' }],
  ]) {
    const fields = candidates[0].location ? { ...incoming, location: 'Onsite' } : incoming;
    assert.equal(matchCandidates({ userId: 'u', incoming: fields, candidates }).decision, 'NEEDS_REVIEW');
  }

  assert.equal(matchCandidates({ userId: 'u', incoming: { ...incoming, roleKey: null }, candidates: [candidate] }).decision, 'NEEDS_REVIEW');
  assert.equal(matchCandidates({ userId: 'u', incoming, candidates: [candidate], overflow: true }).decision, 'NEEDS_REVIEW');
});

test('conflicting requisition IDs override URL equality and owner mismatch is rejected', () => {
  const fields = { ...incoming, externalJobId: '1', externalJobNamespace: 'example' };
  const existing = { ...candidate, externalJobId: '2', externalJobNamespace: 'example' };
  const result = matchCandidates({ userId: 'u', incoming: fields, candidates: [existing] });

  assert.equal(result.decision, 'NEEDS_REVIEW');
  assert.ok(result.candidates[0].reasons.includes('CONFLICTING_JOB_ID'));
  assert.throws(() => matchCandidates({ userId: 'other', incoming, candidates: [candidate] }), { code: 'DOMAIN_ERROR' });
});

test('thirty-day reapplications require review and a different role is a different opening', () => {
  const atBoundary = { ...candidate, appliedAt: '2026-11-13T12:00:00Z' };
  const recent = { ...candidate, appliedAt: '2026-11-14T12:00:00Z' };

  assert.equal(matchCandidates({ userId: 'u', incoming, candidates: [atBoundary] }).decision, 'NEEDS_REVIEW');
  assert.equal(matchCandidates({ userId: 'u', incoming, candidates: [recent] }).decision, 'MATCH');
  assert.equal(matchCandidates({
    userId: 'u',
    incoming: { ...incoming, roleKey: 'designer', jobUrlKey: null },
    candidates: [candidate],
  }).decision, 'NEW_CANDIDATE');
});
