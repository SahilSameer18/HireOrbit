import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { parseGmailMessage } from '../src/modules/recognition/recognition.parser.js';
import { extractTransientMail } from '../src/modules/integrations/gmail/gmail.extractor.js';
import { evaluateHoldoutFixtures } from '../../scripts/parser-report.mjs';
import { createGmailSyncService } from '../src/modules/integrations/gmail/gmail.sync.js';
import { createRecognitionService } from '../src/modules/recognition/recognition.service.js';
import { extractDateCandidate } from '../src/modules/recognition/date-parser.js';
import { describeGmailSource } from '../src/modules/coverage/coverage.service.js';

/** Model durable cursor/receipt writes without a network or a database. */
function syncHarness(history, cap = 2) {
  const receipts = new Map();
  const fetched = [];
  const gmail = {
    encryptedRefreshToken: 'test-only',
    syncGeneration: 1,
    requestedGeneration: 1,
    processedGeneration: 0,
    historyId: '10',
    syncCursorMeta: { backfillDone: true },
  };
  const connection = {
    id: 'connection',
    userId: 'owner',
    status: 'CONNECTED',
    gmailConnection: gmail,
  };
  const job = { id: 'job', userId: 'owner', connectionId: connection.id, fenceToken: 1 };
  const prisma = {
    $executeRaw: async () => 0,
    integrationConnection: { findFirst: async () => connection, update: async () => connection },
    gmailConnection: { update: async ({ data }) => Object.assign(gmail, data) },
    job: { findFirst: async () => ({ id: job.id }) },
    sourceReceipt: {
      findUnique: async ({ where }) =>
        receipts.get(where.userId_sourceKey_externalEventKey.externalEventKey) || null,
      create: async ({ data }) => {
        receipts.set(data.externalEventKey, { id: data.externalEventKey });
      },
    },
  };
  prisma.$transaction = async (operation) => operation(prisma);
  const service = createGmailSyncService({
    db: { prisma },
    env: { MAX_SYNC_MESSAGES_PER_RUN: cap },
    secretBox: { decrypt: () => 'test-token' },
    gmailClient: {
      refreshAccessToken: async () => ({ accessToken: 'test-access' }),
      listHistory: history,
      getMessage: async ({ messageId }) => {
        fetched.push(messageId);
        return {};
      },
    },
  });

  return { service, job, gmail, fetched };
}

test('an exact page-boundary cap retains unread history and requests a follow-up', async () => {
  let pages = 0;
  const harness = syncHarness(async () => {
    pages += 1;
    return {
      historyId: '100',
      nextPageToken: 'unread-page',
      history: [{ id: '20', messages: [{ id: 'one' }, { id: 'two' }] }],
    };
  });
  const outcome = await harness.service.runSyncJob(harness.job);
  assert.equal(pages, 1);
  assert.equal(outcome.requeue, true);
  assert.equal(harness.gmail.historyId, '20');
  assert.equal(harness.gmail.processedGeneration, 0);
});

test('a history record larger than the cap resumes past existing receipts instead of starving', async () => {
  const harness = syncHarness(async () => ({
    historyId: '100',
    history: [{ id: '20', messages: [{ id: 'one' }, { id: 'two' }, { id: 'three' }] }],
  }));
  assert.equal((await harness.service.runSyncJob(harness.job)).requeue, true);
  assert.equal(harness.gmail.historyId, '10');
  assert.equal((await harness.service.runSyncJob(harness.job)).synced, true);
  assert.deepEqual(harness.fetched, ['one', 'two', 'three']);
  assert.equal(harness.gmail.historyId, '100');
});

test('invalid, competing, unrelated, and DST-ambiguous times cannot become confirmed deadlines', () => {
  for (const text of [
    'Interview on 2026-02-30T11:00:00Z',
    'Interview on Feb 30, 2026 at 11 AM UTC',
    'Interview on Dec 20, 2026 at 13 PM UTC',
    'Interview on Dec 20, 2026 at 0 AM UTC',
    'Interview on Dec 20, 2026 at 11 AM GMT+99:90',
    'Applied on Dec 1, 2026. Interview on Dec 20, 2026 at 11 AM UTC.',
    'Applied on Dec 1, 2026. Interview at 11 AM UTC.',
    'Interview on Dec 20, 2026 at 10 AM or 11 AM UTC.',
    'Interview on March 8, 2026 at 2:30 AM America/New_York',
    'Interview on November 1, 2026 at 1:30 AM America/New_York',
  ]) {
    const result = extractDateCandidate(text);
    assert.equal(result.ambiguous, true, text);
    assert.equal(result.resolvedInstant, null, text);
  }
  assert.equal(
    extractDateCandidate('Interview on November 1, 2026 at 3 AM America/New_York').resolvedInstant,
    '2026-11-01T08:00:00.000Z',
  );
});

test('rule selection keeps the newest version, prefers owner state only at equal versions, and requires gate evidence', async () => {
  const key = 'application-confirmed-v1';
  let rows = [];
  const service = createRecognitionService({
    db: {
      prisma: {
        recognitionRule: { findMany: async () => rows },
        automationPreference: { findMany: async () => [] },
      },
    },
  });
  const rule = async () =>
    (await service.listRules({ userId: 'owner' })).find((item) => item.ruleKey === key);
  rows = [
    {
      ruleKey: key,
      version: 2,
      eventKind: 'APPLICATION_CONFIRMED',
      ownerScope: 'owner',
      state: 'SHADOW',
    },
    {
      ruleKey: key,
      version: 1,
      eventKind: 'APPLICATION_CONFIRMED',
      ownerScope: 'owner',
      state: 'ACTIVE',
      qualityGateRef: 'test-gate',
    },
  ];
  assert.equal((await rule()).version, 2);
  assert.equal((await rule()).state, 'SHADOW');
  rows = [{ ...rows[0], ownerScope: 'SYSTEM' }, rows[1]];
  assert.equal((await rule()).version, 2);
  rows = [{ ...rows[1], qualityGateRef: null }];
  assert.equal((await rule()).state, 'SHADOW');
  rows = [{ ...rows[0], version: 1, qualityGateRef: 'test-gate' }];
  assert.equal((await rule()).state, 'ACTIVE');
  rows.push({ ...rows[0], ownerScope: 'SYSTEM', state: 'DISABLED' });
  assert.equal((await rule()).state, 'ACTIVE');
});

test('coverage requires a successful fresh sync, a live runner, and no known failure or gap', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  const connection = {
    status: 'CONNECTED',
    expiresAt: new Date('2026-12-20T10:00:00Z'),
    lastSuccessAt: now,
  };
  const options = {
    now,
    gmailEnabled: true,
    schedulerEnabled: true,
    heartbeat: { lastTickAt: now },
  };
  assert.equal(describeGmailSource(connection, options).health, 'HEALTHY');
  assert.equal(
    describeGmailSource({ ...connection, lastSuccessAt: null }, options).health,
    'STALE',
  );
  assert.equal(
    describeGmailSource({ ...connection, lastSuccessAt: new Date('2026-12-13T10:00:00Z') }, options)
      .health,
    'STALE',
  );
  assert.equal(describeGmailSource(connection, { ...options, heartbeat: null }).health, 'STALE');
  assert.equal(
    describeGmailSource(connection, { ...options, schedulerEnabled: false }).health,
    'STALE',
  );
  assert.equal(describeGmailSource(connection, { ...options, hasGaps: true }).health, 'DEGRADED');
});

test('a recruiter promise is separate from an applicant deadline and exact scoring rejects a wrong instant', () => {
  /** Parse synthetic recruiter text through the production extractor and parser. */
  function parse(body) {
    return parseGmailMessage({
      context: { knownThread: true },
      mail: extractTransientMail({
        id: 'synthetic-promise',
        threadId: 'synthetic-thread',
        labelIds: ['INBOX'],
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: 'recruiter@example.test' },
            { name: 'Subject', value: 'Next steps' },
          ],
          body: { data: Buffer.from(body).toString('base64url') },
        },
      }),
    });
  }

  const both = parse(
    'Please share your availability by Dec 20, 2026. We will get back to you on Dec 28, 2026.',
  );
  assert.equal(both.dateCandidate.resolvedDate, '2026-12-20');
  assert.equal(both.requestHints.promisedDate, '2026-12-28');
  assert.equal(
    parse('Please share your availability. We will get back to you on Dec 28, 2026.').dateCandidate,
    null,
  );
  const fixtures = JSON.parse(
    fs.readFileSync(
      new URL('../../tests/fixtures/emails/gmail-holdout.json', import.meta.url),
      'utf8',
    ),
  );
  const exact = fixtures.find((item) => item.id === 'holdout-11-interview-exact');
  const report = evaluateHoldoutFixtures([
    { ...exact, expectedResolvedInstant: '2026-12-18T06:00:00.000Z' },
  ]);
  assert.equal(report.dateAccuracy, 0);
  assert.ok(report.failures.some((failure) => failure.includes('date mismatch')));
});
