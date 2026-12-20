import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import 'dotenv/config';
import argon2 from 'argon2';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';

const hasDb = Boolean(process.env.DATABASE_URL);

if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped');
}

/** Generate isolated application input without touching a real job-search record. */
function capture(overrides = {}) {
  const id = randomUUID();

  return {
    schemaVersion: 1,
    captureId: id,
    captureSource: 'MANUAL',
    channel: 'CAREERS_PAGE',
    kind: 'APPLICATION_CONFIRMED',
    occurredAt: new Date().toISOString(),
    fields: { company: `Record Test ${id}`, roleTitle: 'Backend Engineer', jobUrl: `https://example.test/jobs/${id}` },
    evidence: { type: 'USER_CONFIRMED' },
    ...overrides,
  };
}

test('application, contact, task, coverage, export, and account deletion APIs enforce their contracts', {
  skip: !hasDb && 'DATABASE_URL not set',
}, async (t) => {
  const db = createDb({ connectionString: process.env.DATABASE_URL });
  const userIds = [];
  const inviteIds = [];
  const ruleIds = [];
  const password = generateOpaqueToken(32);
  const passwordHash = await argon2.hash(password);

  // Only this run's synthetic records are removed; global rules and other accounts are preserved.
  t.after(async () => {
    try {
      await db.prisma.job.deleteMany({ where: { userId: { in: userIds } } });
      await db.prisma.invite.deleteMany({ where: { id: { in: inviteIds } } });
      await db.prisma.recognitionRule.deleteMany({ where: { id: { in: ruleIds } } });
      await db.prisma.user.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await db.close();
    }
  });

  const accounts = [];

  for (const label of ['a', 'b']) {
    const user = await db.prisma.user.create({
      data: { email: `records-test-${label}-${randomUUID()}@example.test`, passwordHash },
    });
    const token = generateOpaqueToken(32);

    userIds.push(user.id);
    await db.prisma.session.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) },
    });
    accounts.push({ user, cookie: `hireorbit_session=${token}; hireorbit_csrf=records-csrf` });
  }

  const [owner, other] = accounts;
  const app = createApp({ env: loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }), db });

  /** Send one owner-authenticated mutation with the browser's CSRF headers. */
  function mutate(method, path, body, account = owner) {
    return request(app)[method](`/api/v1${path}`)
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', account.cookie)
      .set('X-CSRF-Token', 'records-csrf')
      .send(body);
  }

  /** Read private APIs with this fixture's session cookie. */
  function get(path, account = owner) {
    return request(app).get(`/api/v1${path}`).set('Cookie', account.cookie);
  }

  await t.test('new reads require authentication and mutations require CSRF and strict validation', async () => {
    for (const path of ['/applications', '/contacts', '/tasks', '/today', '/coverage', '/account/export']) {
      assert.equal((await request(app).get(`/api/v1${path}`)).status, 401);
    }

    assert.equal((await request(app).post('/api/v1/applications').set('Cookie', owner.cookie).send(capture())).status, 403);
    assert.equal((await mutate('post', '/contacts', { name: 'Recruiter', userId: other.user.id })).status, 400);
    assert.equal((await mutate('post', '/contacts', { name: 'Recruiter', profileUrl: 'javascript:alert(1)' })).status, 400);
    assert.equal((await get('/applications?limit=999')).status, 400);
    assert.equal((await get('/applications?cursor=invalid!')).status, 400);
  });

  await t.test('filtered application pagination remains stable after new inserts and never returns another owner', async () => {
    const prefix = `Paging ${randomUUID()}`;
    const ids = [];

    for (const label of ['first', 'second', 'third']) {
      const saved = await mutate('post', '/applications', capture({ fields: {
        company: `${prefix} ${label}`, roleTitle: 'Engineer', jobUrl: `https://example.test/${randomUUID()}`,
      } }));

      assert.equal(saved.status, 201);
      ids.push(saved.body.applicationId);
    }

    await mutate('post', '/applications', capture({ fields: { company: `${prefix} private`, roleTitle: 'Engineer' } }), other);

    const query = `search=${encodeURIComponent(prefix.toLowerCase())}&stage=APPLIED&channel=CAREERS_PAGE`;
    const first = await get(`/applications?${query}&limit=1`);

    assert.equal(first.status, 200);
    assert.equal(first.body.items.length, 1);
    assert.ok(first.body.nextCursor);
    assert.equal(first.body.items[0].events, undefined);

    const inserted = await mutate('post', '/applications', capture({ fields: { company: `${prefix} newest`, roleTitle: 'Engineer' } }));
    const rest = await get(`/applications?${query}&limit=100&cursor=${first.body.nextCursor}`);

    assert.equal(rest.status, 200);
    assert.equal(rest.body.items.length, 2);
    assert.ok(rest.body.items.every((item) => ids.includes(item.id)));
    assert.ok(rest.body.items.every((item) => item.id !== first.body.items[0].id && item.id !== inserted.body.applicationId));
  });

  await t.test('metadata edits, lifecycle events, and undo use versions and preserve idempotent event history', async () => {
    const saved = await mutate('post', '/applications', capture());
    const id = saved.body.applicationId;
    const edits = await Promise.all([
      mutate('patch', `/applications/${id}`, { expectedVersion: 1, company: 'Corrected Employer' }),
      mutate('patch', `/applications/${id}`, { expectedVersion: 1, company: 'Competing Employer' }),
    ]);

    assert.deepEqual(edits.map((result) => result.status).sort(), [200, 409]);

    const successful = edits.find((result) => result.status === 200);

    assert.equal((await mutate('post', `/audit/${successful.body.auditId}/undo`, {})).status, 200);
    assert.equal((await get(`/applications/${id}`)).body.application.version, 3);
    assert.equal((await mutate('patch', `/applications/${id}`, { expectedVersion: 3, stage: 'ACCEPTED' })).status, 400);

    const event = {
      expectedVersion: 3,
      captureId: randomUUID(),
      kind: 'INTERVIEW_INVITED',
      channel: 'COLD_EMAIL',
      occurredAt: new Date().toISOString(),
      timing: { dueAt: new Date(Date.now() + 86_400_000).toISOString(), timezone: 'UTC', confirmed: true },
    };
    const recorded = await mutate('post', `/applications/${id}/events`, event);
    const duplicate = await mutate('post', `/applications/${id}/events`, event);

    assert.equal(recorded.status, 201);
    assert.equal(recorded.body.applicationId, id);
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal((await mutate('post', `/applications/${id}/events`, { ...event, captureId: randomUUID() })).status, 409);

    const detail = await get(`/applications/${id}`);

    assert.equal(detail.body.application.stage, 'INTERVIEW');
    assert.equal(detail.body.application.tasks.filter((task) => task.type === 'INTERVIEW').length, 1);
    assert.equal(detail.body.application.tasks.filter((task) => task.type === 'PORTAL_CHECKIN' && task.state === 'OPEN').length, 0);
    assert.equal(detail.body.application.events.filter((item) => item.eventType === 'INTERVIEW_INVITED').length, 1);
    assert.equal(detail.body.application.touchpoints.find((item) => item.purpose === 'SUBMITTED').direction, 'OUTBOUND');
    assert.equal(detail.body.application.touchpoints.find((item) => item.purpose === 'INTERVIEW').direction, 'INBOUND');
    assert.equal((await get(`/applications/${id}`, other)).status, 404);
    assert.equal((await mutate('patch', `/applications/${id}`, { expectedVersion: 4, location: 'Remote' }, other)).status, 404);
  });

  await t.test('contacts link only within an owner and manual touchpoint retries do not duplicate records', async () => {
    const saved = await mutate('post', '/applications', capture());
    const id = saved.body.applicationId;
    const contact = await mutate('post', '/contacts', { name: 'Recruiter Test', email: 'RECRUITER@example.test', noFollowUp: true });
    const foreign = await mutate('post', '/contacts', { name: 'Other Recruiter' }, other);

    assert.equal(contact.status, 201);
    assert.equal(contact.body.contact.email, 'recruiter@example.test');
    assert.equal((await mutate('post', `/applications/${id}/contacts`, {
      expectedVersion: 1, contactId: foreign.body.contact.id,
    })).status, 404);

    const link = { expectedVersion: 1, contactId: contact.body.contact.id };

    assert.equal((await mutate('post', `/applications/${id}/contacts`, link)).status, 201);
    assert.equal((await mutate('post', `/applications/${id}/contacts`, link)).status, 200);

    const touchpoint = {
      expectedVersion: 2, captureId: randomUUID(), channel: 'PHONE',
      direction: 'INBOUND', purpose: 'OTHER', occurredAt: new Date().toISOString(),
      contactId: contact.body.contact.id,
    };

    assert.equal((await mutate('post', `/applications/${id}/touchpoints`, touchpoint)).status, 201);
    assert.equal((await mutate('post', `/applications/${id}/touchpoints`, touchpoint)).status, 200);

    const points = await get(`/applications/${id}/touchpoints`);

    assert.equal(points.body.items.filter((point) => point.contactId === contact.body.contact.id).length, 1);
    assert.equal((await get(`/applications/${id}/touchpoints`, other)).status, 404);
    assert.ok((await get('/contacts?search=Recruiter')).body.items.every((item) => item.id !== foreign.body.contact.id));
  });

  await t.test('snooze preserves deadlines, fences reminders, warns past due, and remains overdue on Today', async () => {
    const dueAt = new Date(Date.now() - 3_600_000).toISOString();
    const saved = await mutate('post', '/applications', capture({ timing: {
      dueAt, remindAt: new Date(Date.now() - 7_200_000).toISOString(), timezone: 'UTC', confirmed: true,
    } }));
    const task = await db.prisma.actionTask.findFirst({ where: { applicationId: saved.body.applicationId } });
    const snooze = { expectedGeneration: 1, remindAt: new Date(Date.now() + 7_200_000).toISOString() };
    const changed = await mutate('post', `/tasks/${task.id}/snooze`, snooze);

    assert.equal(changed.status, 200);
    assert.equal(changed.body.snoozedPastDue, true);
    assert.equal(changed.body.task.dueAt, dueAt);
    assert.equal(changed.body.task.generation, 2);
    assert.equal((await mutate('post', `/tasks/${task.id}/snooze`, snooze)).body.duplicate, true);
    assert.equal(await db.prisma.notificationOutbox.count({ where: { taskId: task.id, state: 'QUEUED' } }), 1);
    assert.equal(await db.prisma.notificationOutbox.count({ where: { taskId: task.id, state: 'CANCELLED' } }), 1);
    assert.equal((await mutate('post', `/tasks/${task.id}/snooze`, { ...snooze, remindAt: new Date(Date.now() + 8_000_000).toISOString() })).status, 409);

    const today = await get('/today');

    assert.equal(today.status, 200);
    assert.ok(today.body.groups.overdue.some((item) => item.id === task.id));
    assert.equal((await get(`/tasks?applicationId=${saved.body.applicationId}`)).body.items.length, 1);
    assert.equal((await get(`/tasks?applicationId=${saved.body.applicationId}`, other)).status, 404);

    assert.equal((await mutate('post', `/tasks/${task.id}/done`, { expectedGeneration: 2 })).status, 200);
    assert.equal((await mutate('post', `/tasks/${task.id}/done`, { expectedGeneration: 2 })).body.duplicate, true);
    assert.equal((await mutate('post', `/tasks/${task.id}/cancel`, { expectedGeneration: 3 })).status, 409);
    assert.equal((await mutate('post', `/tasks/${task.id}/done`, { expectedGeneration: 2 }, other)).status, 404);
  });

  await t.test('archive is idempotent, cancels open actions, and undo restores the active record', async () => {
    const saved = await mutate('post', '/applications', capture());
    const id = saved.body.applicationId;
    const archived = await mutate('post', `/applications/${id}/archive`, { expectedVersion: 1 });

    assert.equal(archived.status, 200);
    assert.equal((await mutate('post', `/applications/${id}/archive`, { expectedVersion: 1 })).body.duplicate, true);
    assert.equal(await db.prisma.actionTask.count({ where: { applicationId: id, state: 'OPEN' } }), 0);
    assert.ok((await get('/applications?archived=true')).body.items.some((item) => item.id === id));
    assert.equal((await mutate('post', `/audit/${archived.body.auditId}/undo`, {})).status, 200);
    assert.equal((await get(`/applications/${id}`)).body.application.archivedAt, null);
    assert.equal(await db.prisma.actionTask.count({ where: { applicationId: id, state: 'OPEN' } }), 1);
  });

  await t.test('date-only deadlines stay date-only in task reads and survive reminder changes', async () => {
    const dueDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const saved = await mutate('post', '/applications', capture({
      kind: 'INTERVIEW_INVITED',
      timing: { dueDate, timezone: 'Asia/Kolkata', confirmed: true },
    }));
    const tasks = await get(`/tasks?applicationId=${saved.body.applicationId}`);
    const task = tasks.body.items[0];

    assert.equal(task.dueDate, dueDate);
    assert.equal(task.dueAt, null);

    const snoozed = await mutate('post', `/tasks/${task.id}/snooze`, {
      expectedGeneration: task.generation,
      remindAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    });

    assert.equal(snoozed.status, 200);
    assert.equal(snoozed.body.task.dueDate, dueDate);
    assert.equal(snoozed.body.task.dueAt, null);
    assert.equal(snoozed.body.snoozedPastDue, true);
  });

  await t.test('coverage exposes only this owner and never claims a live Gmail or browser adapter', async () => {
    for (const account of accounts) {
      await db.prisma.coverageGap.create({ data: {
        userId: account.user.id, sourceKey: `test-${account.user.id}`, capability: 'UNSUPPORTED',
        observedFrom: new Date(), reason: `Private gap ${account.user.id}`,
      } });
    }

    const coverage = await get('/coverage');

    assert.equal(coverage.status, 200);
    assert.equal(coverage.body.sources.find((source) => source.source === 'MANUAL').capability, 'ASSISTED');
    assert.equal(coverage.body.sources.find((source) => source.source === 'GMAIL').health, 'DISCONNECTED');
    assert.equal(coverage.body.sources.find((source) => source.source === 'EXTENSION').capability, 'ASSISTED');
    assert.equal(coverage.body.sources.find((source) => source.source === 'EXTENSION').health, 'UNKNOWN');
    assert.equal(coverage.body.gaps.length, 1);
    assert.equal(coverage.body.gaps[0].sourceKey, `test-${owner.user.id}`);
  });

  await t.test('exports exclude credential hashes and deletion removes all owned data without touching another account', async () => {
    for (const account of accounts) {
      await db.prisma.job.create({ data: { userId: account.user.id, type: 'TEST_JOB' } });

      const invite = await db.prisma.invite.create({ data: {
        tokenHash: hashToken(generateOpaqueToken(32)), allowedEmail: `friend-${randomUUID()}@example.test`,
        createdByUserId: account.user.id, expiresAt: new Date(Date.now() + 86_400_000),
      } });
      const rule = await db.prisma.recognitionRule.create({ data: {
        ownerScope: `USER:${account.user.id}`, ruleKey: randomUUID(), version: 1,
        eventKind: 'APPLICATION_CONFIRMED', validatedConfig: { synthetic: true },
      } });

      inviteIds.push(invite.id);
      ruleIds.push(rule.id);
    }

    const exported = await get('/account/export');

    assert.equal(exported.status, 200);
    assert.equal(exported.headers['cache-control'], 'no-store');
    assert.match(exported.headers['content-disposition'], /attachment/);
    assert.equal(exported.body.user.id, owner.user.id);
    assert.ok(exported.body.application.length > 0);
    assert.ok(exported.body.application.every((item) => item.userId === owner.user.id));
    assert.ok(exported.body.job.every((item) => item.userId === owner.user.id));
    assert.equal(exported.body.recognitionRule.length, 1);
    assert.ok(!JSON.stringify(exported.body).includes('passwordHash'));
    assert.ok(!JSON.stringify(exported.body).includes('tokenHash'));
    assert.ok(!JSON.stringify(exported.body).includes(other.user.email));

    assert.equal((await mutate('delete', '/account', { password: generateOpaqueToken(32) })).status, 401);
    assert.ok(await db.prisma.user.findUnique({ where: { id: owner.user.id } }));

    await db.prisma.job.updateMany({
      where: { userId: owner.user.id },
      data: { state: 'LEASED', leaseUntil: new Date(Date.now() + 60_000) },
    });

    assert.equal((await mutate('delete', '/account', { password })).status, 409);
    assert.equal(await db.prisma.invite.count({ where: { createdByUserId: owner.user.id } }), 1);
    assert.equal(await db.prisma.recognitionRule.count({ where: { ownerScope: `USER:${owner.user.id}` } }), 1);

    await db.prisma.job.updateMany({ where: { userId: owner.user.id }, data: { state: 'PENDING', leaseUntil: null } });

    const deleted = await mutate('delete', '/account', { password });

    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.deleted, true);
    assert.ok(deleted.headers['set-cookie'].every((cookie) => cookie.includes('Expires=Thu, 01 Jan 1970')));

    for (const model of [
      'application', 'contact', 'applicationContact', 'touchpoint', 'captureEvent', 'sourceReceipt',
      'applicationEvent', 'companyAlias', 'reviewItem', 'actionTask', 'notificationOutbox',
      'coverageGap', 'botAction', 'auditLog', 'job', 'session',
    ]) {
      assert.equal(await db.prisma[model].count({ where: { userId: owner.user.id } }), 0, `${model} should be erased`);
    }

    assert.equal(await db.prisma.invite.count({ where: { createdByUserId: owner.user.id } }), 0);
    assert.equal(await db.prisma.recognitionRule.count({ where: { ownerScope: `USER:${owner.user.id}` } }), 0);
    assert.equal((await get('/me')).status, 401);
    assert.equal((await get('/me', other)).status, 200);
    assert.equal(await db.prisma.job.count({ where: { userId: other.user.id } }), 1);
  });
});
