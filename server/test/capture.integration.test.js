import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import 'dotenv/config';
import argon2 from 'argon2';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createCaptureService } from '../src/modules/capture/capture.service.js';
import { createMatchingService } from '../src/modules/matching/matching.service.js';
import { createReviewService } from '../src/modules/review/review.service.js';
import { generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';

const hasDb = Boolean(process.env.DATABASE_URL);

if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped');
}

/** Build synthetic, uniquely identified input so no test touches a real application. */
function envelope(overrides = {}) {
  const id = randomUUID();

  return {
    schemaVersion: 1,
    captureId: id,
    captureSource: 'MANUAL',
    channel: 'CAREERS_PAGE',
    kind: 'APPLICATION_CONFIRMED',
    occurredAt: '2026-12-13T12:00:00Z',
    fields: { company: `Test Employer ${id}`, roleTitle: 'Engineer', jobUrl: `https://example.test/jobs/${id}` },
    evidence: { type: 'USER_CONFIRMED' },
    ...overrides,
  };
}

/** Fail after domain writes using a real transaction, without adding production failpoints. */
function databaseWithAuditFailure(db) {
  return {
    prisma: {
      $transaction: (operation, options) => db.prisma.$transaction((tx) => {
        const failingTransaction = new Proxy(tx, {
          get(target, property) {
            if (property === 'auditLog') {
              return {
                create: async () => {
                  throw new Error('Simulated transaction failure');
                },
              };
            }

            return Reflect.get(target, property);
          },
        });

        return operation(failingTransaction);
      }, options),
    },
  };
}

test('capture, matching, review, and undo preserve PostgreSQL transactional invariants', {
  skip: !hasDb && 'DATABASE_URL not set',
}, async (t) => {
  const db = createDb({ connectionString: process.env.DATABASE_URL });
  const userIds = [];

  // Cleanup is restricted to accounts created by this test, including cascade-owned fixtures.
  t.after(async () => {
    try {
      await db.prisma.user.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await db.close();
    }
  });

  const passwordHash = await argon2.hash(generateOpaqueToken(32));
  const owners = [];

  for (const label of ['a', 'b']) {
    const user = await db.prisma.user.create({
      data: { email: `capture-test-${label}-${randomUUID()}@example.test`, passwordHash },
    });
    const token = generateOpaqueToken(32);

    userIds.push(user.id);
    await db.prisma.session.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) },
    });
    owners.push({ user, cookie: `hireorbit_session=${token}; hireorbit_csrf=test-csrf` });
  }

  const [owner, other] = owners;
  const app = createApp({ env: loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }), db });
  const captureService = createCaptureService({ db });

  /** Send a browser-style mutation using only this fixture owner's authenticated cookies. */
  function post(path, body, account = owner) {
    return request(app).post(`/api/v1${path}`)
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', account.cookie)
      .set('X-CSRF-Token', 'test-csrf')
      .send(body);
  }

  await t.test('HTTP boundaries enforce session, CSRF, field validation, and provider restrictions', async () => {
    assert.equal((await request(app).post('/api/v1/capture').send(envelope())).status, 401);
    assert.equal((await request(app).post('/api/v1/capture').set('Cookie', owner.cookie).send(envelope())).status, 403);
    assert.equal((await post('/capture', envelope({ userId: other.user.id }))).status, 400);
    assert.equal((await post('/capture', envelope({ captureSource: 'GMAIL' }))).status, 400);
  });

  await t.test('concurrent duplicate requests commit one application, receipt, task, event, and audit', async () => {
    const input = envelope();
    const results = await Promise.all([post('/capture', input), post('/capture', input)]);

    assert.deepEqual(results.map((response) => response.status).sort(), [200, 201]);
    assert.equal(results[0].body.applicationId, results[1].body.applicationId);
    assert.equal(await db.prisma.application.count({ where: { id: results[0].body.applicationId } }), 1);
    assert.equal(await db.prisma.sourceReceipt.count({ where: { userId: owner.user.id, externalEventKey: input.captureId } }), 1);
    assert.equal(await db.prisma.actionTask.count({ where: { applicationId: results[0].body.applicationId } }), 1);
    assert.equal(await db.prisma.applicationEvent.count({ where: { applicationId: results[0].body.applicationId } }), 1);
    assert.equal(await db.prisma.auditLog.count({ where: { entityId: results[0].body.applicationId } }), 1);

    const conflict = await post('/capture', { ...input, fields: { ...input.fields, roleTitle: 'Changed role' } });

    assert.equal(conflict.status, 409);
  });

  await t.test('different event IDs with the same strong opening serialize onto one application', async () => {
    const input = envelope();
    const results = await Promise.all([
      post('/capture', input),
      post('/capture', { ...input, captureId: randomUUID() }),
    ]);

    for (const response of results) {
      assert.equal(response.status, 201);
    }

    assert.equal(results[0].body.applicationId, results[1].body.applicationId);
    assert.equal(await db.prisma.applicationEvent.count({ where: { applicationId: results[0].body.applicationId } }), 2);
    assert.equal(await db.prisma.actionTask.count({ where: { applicationId: results[0].body.applicationId } }), 1);
  });

  await t.test('provider retries deduplicate by source identity while automated evidence stays in review', async () => {
    const input = envelope({ captureSource: 'GMAIL', connectionId: 'test-connection', externalEventId: randomUUID() });
    const first = await captureService.ingest({ userId: owner.user.id, envelope: input });
    const second = await captureService.ingest({ userId: owner.user.id, envelope: { ...input, captureId: randomUUID() } });

    assert.equal(first.state, 'NEEDS_REVIEW');
    assert.equal(second.duplicate, true);
    assert.equal(first.captureEventId, second.captureEventId);
    assert.equal(await db.prisma.sourceReceipt.count({
      where: { userId: owner.user.id, externalEventKey: input.externalEventId },
    }), 1);
  });

  await t.test('a failed capture rolls back its receipt, application, tasks, and capture row', async () => {
    const input = envelope();
    const failingService = createCaptureService({ db: databaseWithAuditFailure(db) });

    await assert.rejects(() => failingService.ingest({
      userId: owner.user.id,
      envelope: input,
    }), /Simulated transaction failure/);

    assert.equal(await db.prisma.captureEvent.count({ where: { userId: owner.user.id, captureId: input.captureId } }), 0);
    assert.equal(await db.prisma.sourceReceipt.count({ where: { userId: owner.user.id, externalEventKey: input.captureId } }), 0);
    assert.equal(await db.prisma.application.count({ where: { userId: owner.user.id, company: input.fields.company } }), 0);
  });

  await t.test('owner-scoped aliases find compatible applications and other owners see no candidate', async () => {
    const input = envelope();
    const saved = await post('/capture', input);
    const application = await db.prisma.application.findUnique({ where: { id: saved.body.applicationId } });
    const aliasKey = `confirmed alias ${randomUUID()}`;

    await db.prisma.companyAlias.create({
      data: { userId: owner.user.id, aliasKey, confirmedCompanyKey: application.companyKey },
    });

    const matching = createMatchingService();
    const incoming = {
      companyKey: aliasKey, roleKey: application.roleKey, roleTitle: application.roleTitle,
      externalJobId: 'alias-requisition', externalJobNamespace: 'test-employer',
      kind: 'APPLICATION_CONFIRMED', occurredAt: input.occurredAt,
    };

    await db.prisma.application.update({
      where: { id: application.id },
      data: { externalJobId: incoming.externalJobId, externalJobNamespace: incoming.externalJobNamespace },
    });

    const result = await matching.findMatch(db.prisma, { userId: owner.user.id, incoming });
    const isolated = await matching.findMatch(db.prisma, { userId: other.user.id, incoming });

    assert.equal(result.applicationId, application.id);
    assert.equal(isolated.decision, 'NEW_CANDIDATE');
  });

  await t.test('one concurrent review decision wins and failed mid-transaction decisions leave no partial effects', async () => {
    const pending = await post('/capture', envelope({ evidence: { type: 'UNKNOWN' } }));
    const reviewId = pending.body.review.id;
    const body = { expectedVersion: 1, decision: 'NEW' };

    const failingDb = databaseWithAuditFailure(db);
    const applicationCount = await db.prisma.application.count({ where: { userId: owner.user.id } });

    await assert.rejects(() => createReviewService({ db: failingDb }).resolve({
      userId: owner.user.id, id: reviewId, resolution: body,
    }), /Simulated transaction failure/);

    const unchanged = await db.prisma.reviewItem.findUnique({ where: { id: reviewId } });

    assert.equal(unchanged.state, 'PENDING');
    assert.equal(unchanged.version, 1);
    assert.equal(await db.prisma.application.count({ where: { userId: owner.user.id } }), applicationCount);
    assert.equal(await db.prisma.applicationEvent.count({ where: { captureEventId: pending.body.captureEventId } }), 0);
    assert.equal(await db.prisma.actionTask.count({ where: { originEventId: pending.body.captureEventId } }), 0);

    const results = await Promise.all([post(`/review/${reviewId}/resolve`, body), post(`/review/${reviewId}/resolve`, body)]);

    assert.deepEqual(results.map((response) => response.status).sort(), [200, 409]);
  });

  await t.test('review correction fills missing identity and pending pages put urgent exceptions first', async () => {
    const pending = await post('/capture', envelope({
      kind: 'INTERVIEW_INVITED',
      fields: { company: `Missing Role ${randomUUID()}` },
    }));

    assert.equal(pending.status, 202);

    const page = await request(app).get('/api/v1/review?limit=1').set('Cookie', owner.cookie);

    assert.equal(page.status, 200);
    assert.equal(page.body.items[0].priority, 'URGENT');
    assert.ok(page.body.nextCursor);

    const invalid = await post(`/review/${pending.body.review.id}/resolve`, { expectedVersion: 1, decision: 'NEW' });

    assert.equal(invalid.status, 422);

    const corrected = await post(`/review/${pending.body.review.id}/resolve`, {
      expectedVersion: 1,
      decision: 'NEW',
      fields: { roleTitle: 'Backend Engineer' },
    });

    assert.equal(corrected.status, 200);
    assert.equal((await db.prisma.application.findUnique({ where: { id: corrected.body.applicationId } })).roleTitle, 'Backend Engineer');
  });

  await t.test('review reads, attachment decisions, and undo reject cross-owner records', async () => {
    const pending = await post('/capture', envelope({ evidence: { type: 'UNKNOWN' } }));
    const saved = await post('/capture', envelope());

    assert.equal((await post(`/review/${pending.body.review.id}/resolve`, { expectedVersion: 1, decision: 'NEW' }, other)).status, 404);
    assert.equal((await post(`/audit/${saved.body.auditId}/undo`, {}, other)).status, 404);

    const list = await request(app).get('/api/v1/review').set('Cookie', other.cookie);

    assert.equal(list.status, 200);
    assert.equal(list.body.items.length, 0);
    assert.equal((await post(`/review/${pending.body.review.id}/resolve`, {
      expectedVersion: 1, decision: 'ATTACH', applicationId: saved.body.applicationId, expectedApplicationVersion: 1,
    }, other)).status, 404);
  });

  await t.test('undo restores task generations and queued reminders while retaining evidence and sent notifications', async () => {
    const input = envelope({
      timing: {
        confirmed: true, timezone: 'Asia/Kolkata',
        dueAt: '2026-12-20T12:00:00Z', remindAt: '2026-12-19T12:00:00Z',
      },
    });
    const first = await post('/capture', input);
    await db.prisma.notificationOutbox.updateMany({
      where: { userId: owner.user.id, payload: { path: ['applicationId'], equals: first.body.applicationId } },
      data: { state: 'ACCEPTED' },
    });

    const reply = await post('/capture', {
      ...input, captureId: randomUUID(), kind: 'RECRUITER_REPLIED', timing: undefined,
      fields: { ...input.fields, requiresReply: true },
    });

    assert.equal(reply.status, 201);
    assert.equal((await post(`/audit/${reply.body.auditId}/undo`, {})).status, 200);

    const tasks = await db.prisma.actionTask.findMany({ where: { applicationId: first.body.applicationId } });

    assert.equal(tasks.filter((task) => task.type === 'PORTAL_CHECKIN' && task.state === 'OPEN').length, 1);
    assert.equal(tasks.find((task) => task.type === 'PORTAL_CHECKIN' && task.state === 'OPEN').generation, 3);
    assert.equal(tasks.find((task) => task.type === 'REPLY_REQUIRED').state, 'CANCELLED');
    assert.equal(await db.prisma.notificationOutbox.count({
      where: { userId: owner.user.id, taskId: { in: tasks.map((task) => task.id) }, state: 'QUEUED' },
    }), 1);
    assert.equal(await db.prisma.applicationEvent.count({ where: { applicationId: first.body.applicationId } }), 3);
    assert.equal(await db.prisma.notificationOutbox.count({
      where: { userId: owner.user.id, taskId: { in: tasks.map((task) => task.id) }, state: 'ACCEPTED' },
    }), 1);

    const repeated = await post(`/audit/${reply.body.auditId}/undo`, {});

    assert.equal(repeated.body.alreadyUndone, true);
  });

  await t.test('undo creation archives instead of deleting and stale undo does not consume its audit entry', async () => {
    const first = await post('/capture', envelope());

    assert.equal((await post(`/audit/${first.body.auditId}/undo`, {})).status, 200);
    assert.ok((await db.prisma.application.findUnique({ where: { id: first.body.applicationId } })).archivedAt);

    const input = envelope();
    const old = await post('/capture', input);
    const newer = await post('/capture', { ...input, captureId: randomUUID(), kind: 'RECRUITER_REPLIED' });

    assert.equal(newer.status, 201);
    assert.equal((await post(`/audit/${old.body.auditId}/undo`, {})).status, 409);
    assert.equal((await db.prisma.auditLog.findUnique({ where: { id: old.body.auditId } })).revertedAt, null);
  });

  await t.test('interview reschedules replace only the target generation and undo restores its confirmed time', async () => {
    const input = envelope({
      kind: 'INTERVIEW_INVITED',
      timing: { dueAt: '2026-12-20T12:00:00Z', timezone: 'Asia/Kolkata', confirmed: true },
    });
    const original = await post('/capture', input);
    const task = await db.prisma.actionTask.findFirst({ where: { applicationId: original.body.applicationId } });
    const changed = await post('/capture', {
      ...input,
      captureId: randomUUID(),
      kind: 'INTERVIEW_RESCHEDULED',
      targetTaskId: task.id,
      expectedTaskGeneration: task.generation,
      timing: { ...input.timing, dueAt: '2026-12-21T12:00:00Z' },
    });

    assert.equal(changed.status, 201);

    const replacement = await db.prisma.actionTask.findFirst({
      where: { applicationId: original.body.applicationId, state: 'OPEN' },
    });

    assert.equal(replacement.logicalKey, task.logicalKey);
    assert.equal(replacement.generation, 3);
    assert.equal(replacement.dueAt.toISOString(), '2026-12-21T12:00:00.000Z');
    assert.equal((await post(`/audit/${changed.body.auditId}/undo`, {})).status, 200);

    const restored = await db.prisma.actionTask.findFirst({
      where: { applicationId: original.body.applicationId, state: 'OPEN' },
    });

    assert.equal(restored.generation, 5);
    assert.equal(restored.dueAt.toISOString(), '2026-12-20T12:00:00.000Z');
  });

  await t.test('undo rejects later task edits and in-flight notifications without consuming its audit entry', async () => {
    const input = envelope({
      timing: { timezone: 'Asia/Kolkata', confirmed: true, remindAt: '2026-12-19T12:00:00Z' },
    });
    const saved = await post('/capture', input);
    const task = await db.prisma.actionTask.findFirst({ where: { applicationId: saved.body.applicationId } });

    await db.prisma.notificationOutbox.updateMany({ where: { taskId: task.id }, data: { state: 'SENDING' } });
    assert.equal((await post(`/audit/${saved.body.auditId}/undo`, {})).status, 409);

    await db.prisma.notificationOutbox.updateMany({ where: { taskId: task.id }, data: { state: 'ACCEPTED' } });
    await db.prisma.actionTask.update({ where: { id: task.id }, data: { state: 'DONE' } });
    assert.equal((await post(`/audit/${saved.body.auditId}/undo`, {})).status, 409);
    assert.equal((await db.prisma.auditLog.findUnique({ where: { id: saved.body.auditId } })).revertedAt, null);
  });

  await t.test('ignored urgent reviews can be undone and resolved without leaving stale review notifications', async () => {
    const pending = await post('/capture', envelope({ kind: 'INTERVIEW_INVITED', evidence: { type: 'UNKNOWN' } }));
    const id = pending.body.review.id;
    const ignored = await post(`/review/${id}/resolve`, { expectedVersion: 1, decision: 'IGNORE' });

    assert.equal(ignored.status, 200);
    assert.equal((await post(`/audit/${ignored.body.auditId}/undo`, {})).status, 200);

    const resolved = await post(`/review/${id}/resolve`, { expectedVersion: 3, decision: 'NEW' });

    assert.equal(resolved.status, 200);
    assert.equal(await db.prisma.notificationOutbox.count({
      where: { userId: owner.user.id, type: 'REVIEW_REQUIRED', state: 'QUEUED', payload: { path: ['reviewId'], equals: id } },
    }), 0);
  });

  await t.test('terminal applications require explicit reopening and attachment keeps existing identity fields', async () => {
    const input = envelope({ fields: {
      company: `Terminal Test ${randomUUID()}`,
      roleTitle: 'Engineer',
      jobUrl: `https://example.test/jobs/${randomUUID()}`,
      location: 'Remote',
    } });
    const original = await post('/capture', input);
    const rejection = await post('/capture', { ...input, captureId: randomUUID(), kind: 'REJECTED' });

    assert.equal(rejection.status, 201);

    const pending = await post('/capture', {
      ...input,
      captureId: randomUUID(),
      kind: 'RECRUITER_REPLIED',
      fields: { ...input.fields, location: 'Onsite' },
    });

    assert.equal(pending.status, 202);

    const decision = {
      expectedVersion: 1,
      decision: 'ATTACH',
      applicationId: original.body.applicationId,
      expectedApplicationVersion: 2,
    };

    assert.equal((await post(`/review/${pending.body.review.id}/resolve`, decision)).status, 409);
    assert.equal((await post(`/review/${pending.body.review.id}/resolve`, {
      ...decision,
      confirmReopen: true,
    })).status, 200);

    const reopened = await db.prisma.application.findUnique({ where: { id: original.body.applicationId } });

    assert.equal(reopened.stage, 'IN_CONTACT');
    assert.equal(reopened.location, 'Remote');
  });
});
