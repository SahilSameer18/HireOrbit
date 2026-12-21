import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import argon2 from 'argon2';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/shared/db.js';
import { hashToken, generateOpaqueToken } from '../src/shared/crypto.js';
import { createAccountService } from '../src/modules/auth/account.service.js';
import { createExtensionService } from '../src/modules/integrations/extension/extension.service.js';
import { createCaptureService } from '../src/modules/capture/capture.service.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('Database required');
}

test(
  'snapshot ownership, revision fencing, inert text, independent capture and export/deletion',
  { skip: !hasDb },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const ids = [];
    t.after(async () => {
      await db.prisma.user.deleteMany({ where: { id: { in: ids } } });
      await db.close();
    });
    const env = loadEnv({
      ...process.env,
      NODE_ENV: 'test',
      GMAIL_ENABLED: 'false',
      TELEGRAM_ENABLED: 'false',
      LOG_LEVEL: 'silent',
    });
    const app = createApp({ db, env });
    const password = 'SyntheticSnapshot!2026';
    const passwordHash = await argon2.hash(password);

    // Accounts, session capabilities and descriptions are synthetic and deleted by exact owner ID.
    async function owner() {
      const user = await db.prisma.user.create({
        data: { email: `${crypto.randomUUID()}@snapshot.test`, passwordHash },
      });
      ids.push(user.id);
      const token = generateOpaqueToken();
      const csrf = generateOpaqueToken();
      const session = await db.prisma.session.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      return { user, session, csrf, cookie: `hireorbit_session=${token}; hireorbit_csrf=${csrf}` };
    }
    const a = await owner();
    const b = await owner();
    const application = await db.prisma.application.create({
      data: {
        userId: a.user.id,
        company: 'Snapshot Studio',
        companyKey: 'snapshot studio',
        roleTitle: 'Engineer',
        roleKey: 'engineer',
        jobUrl: 'https://example.test/job/description',
        stage: 'SAVED',
      },
    });
    const path = `/api/v1/applications/${application.id}/snapshot`;
    const put = (body, who = a) =>
      request(app).put(path).set('Cookie', who.cookie).set('x-csrf-token', who.csrf).send(body);
    const text = '<script>synthetic_snapshot_marker()</script>\nRequirements stay inert.';
    await request(app).get(path).expect(401);
    await request(app)
      .put(path)
      .set('Cookie', a.cookie)
      .send({ text, expectedRevision: 0 })
      .expect(403);
    assert.equal(
      (await request(app).get(path).set('Cookie', a.cookie).expect(200)).body.snapshot,
      null,
    );
    await put({ text, expectedRevision: 0 }, b).expect(404);
    await request(app).get(path).set('Cookie', b.cookie).expect(404);
    await put({ text: 'x'.repeat(25001), expectedRevision: 0 }).expect(400);
    await put({ text: '   ', expectedRevision: 0 }).expect(400);
    await put({ text, expectedRevision: 0, userId: b.user.id }).expect(400);
    const initial = (await put({ text, expectedRevision: 0 }).expect(200)).body.snapshot;
    assert.equal(initial.text, text);
    assert.equal(initial.revision, 1);
    const identical = (await put({ text, expectedRevision: 0 }).expect(200)).body;
    assert.equal(identical.unchanged, true);
    assert.equal(identical.snapshot.capturedAt, initial.capturedAt);
    await put({ text: 'Different', expectedRevision: 1 }).expect(409);
    await put({ text: 'Different', expectedRevision: 0, replace: true }).expect(409);
    const outcomes = await Promise.all(
      ['First replacement', 'Second replacement'].map((value) =>
        put({ text: value, expectedRevision: 1, replace: true }),
      ),
    );
    assert.deepEqual(outcomes.map((response) => response.status).sort(), [200, 409]);
    const latest = (await request(app).get(path).set('Cookie', a.cookie).expect(200)).body.snapshot;
    assert.equal(latest.revision, 2);
    assert.equal(
      (await db.prisma.application.findUnique({ where: { id: application.id } })).version,
      application.version,
    );
    assert.equal(
      await db.prisma.applicationSnapshot.count({ where: { applicationId: application.id } }),
      1,
    );
    const listing = await request(app)
      .get('/api/v1/applications')
      .set('Cookie', a.cookie)
      .expect(200);
    const detail = await request(app)
      .get(`/api/v1/applications/${application.id}`)
      .set('Cookie', a.cookie)
      .expect(200);
    assert.equal(JSON.stringify([listing.body, detail.body]).includes(latest.text), false);

    const code = (
      await request(app)
        .post('/api/v1/integrations/extension/pairing')
        .set('Cookie', a.cookie)
        .set('x-csrf-token', a.csrf)
        .send({})
        .expect(201)
    ).body.code;
    const paired = (
      await request(app)
        .post('/api/v1/extension/pair')
        .send({ code, name: 'Snapshot browser' })
        .expect(201)
    ).body;
    const input = {
      captureId: crypto.randomUUID(),
      kind: 'LISTING_SAVED',
      occurredAt: new Date().toISOString(),
      fields: {
        company: 'Description Orbit',
        roleTitle: 'Designer',
        jobUrl: 'https://example.test/jobs/snapshot-extension',
      },
      jdText: 'extension_snapshot_unique_marker',
    };
    const capture = () =>
      request(app)
        .post('/api/v1/extension/capture')
        .set('Authorization', `Bearer ${paired.token}`)
        .send(input);
    const receipt = (await capture().expect(200)).body;
    assert.equal(receipt.snapshotStatus, 'SAVED');
    assert.equal((await capture().expect(200)).body.duplicate, true);
    assert.equal(
      await db.prisma.applicationSnapshot.count({
        where: { applicationId: receipt.applicationId },
      }),
      1,
    );
    input.jdText = 'do_not_silently_replace_marker';
    assert.equal((await capture().expect(200)).body.snapshotStatus, 'NOT_SAVED');
    assert.equal(
      (
        await db.prisma.applicationSnapshot.findUnique({
          where: { applicationId: receipt.applicationId },
        })
      ).text,
      'extension_snapshot_unique_marker',
    );

    // A failing optional snapshot write leaves the core capture committed and independently retryable.
    const failureService = createExtensionService({
      db,
      captureService: createCaptureService({ db }),
      snapshotService: {
        saveInTransaction: async () => {
          throw new Error('Synthetic snapshot storage outage');
        },
      },
    });
    const failed = await failureService.capture({
      token: paired.token,
      input: {
        ...input,
        captureId: crypto.randomUUID(),
        fields: {
          ...input.fields,
          jobUrl: 'https://example.test/jobs/separate-description',
          company: 'Separate Capture',
        },
      },
    });
    assert.equal(failed.state, 'COMMITTED');
    assert.equal(failed.snapshotStatus, 'NOT_SAVED');
    assert.ok(await db.prisma.application.findUnique({ where: { id: failed.applicationId } }));
    assert.equal(
      await db.prisma.applicationSnapshot.count({ where: { applicationId: failed.applicationId } }),
      0,
    );
    const genericData = await Promise.all(
      ['captureEvent', 'sourceReceipt', 'auditLog', 'job'].map((model) =>
        db.prisma[model].findMany({ where: { userId: a.user.id } }),
      ),
    );
    assert.equal(JSON.stringify(genericData).includes('extension_snapshot_unique_marker'), false);
    assert.equal(JSON.stringify(genericData).includes('synthetic_snapshot_marker'), false);
    const account = createAccountService({ db });
    const exported = await account.exportData({ userId: a.user.id });
    assert.equal(exported.applicationSnapshot.length, 2);
    assert.ok(
      exported.applicationSnapshot.some(
        (snapshot) => snapshot.text === 'extension_snapshot_unique_marker',
      ),
    );
    assert.equal((await account.exportData({ userId: b.user.id })).applicationSnapshot.length, 0);
    await account.deleteAccount({ userId: a.user.id, sessionId: a.session.id, password });
    assert.equal(await db.prisma.applicationSnapshot.count({ where: { userId: a.user.id } }), 0);
    await capture().expect(401);
    assert.ok(await db.prisma.user.findUnique({ where: { id: b.user.id } }));
  },
);
