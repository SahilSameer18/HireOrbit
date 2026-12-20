import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/shared/db.js';
import { hashToken, generateOpaqueToken } from '../src/shared/crypto.js';
import { createAccountService } from '../src/modules/auth/account.service.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('Database required');
}

test(
  'extension pairing, explicit capture, receipts, scopes, revocation and cascading deletion',
  { skip: !hasDb },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const ids = [];
    t.after(async () => {
      await db.prisma.user.deleteMany({ where: { id: { in: ids } } });
      await db.close();
    });
    const app = createApp({
      db,
      env: loadEnv({
        ...process.env,
        NODE_ENV: 'test',
        GMAIL_ENABLED: 'false',
        TELEGRAM_ENABLED: 'false',
        LOG_LEVEL: 'silent',
      }),
    });

    async function owner() {
      const user = await db.prisma.user.create({
        data: {
          email: `${crypto.randomUUID()}@extension.test`,
          passwordHash: 'synthetic',
        },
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
      return {
        user,
        session,
        csrf,
        cookie: `hireorbit_session=${token}; hireorbit_csrf=${csrf}`,
      };
    }
    const a = await owner();
    const b = await owner();
    const issue = () =>
      request(app)
        .post('/api/v1/integrations/extension/pairing')
        .set('Cookie', a.cookie)
        .set('x-csrf-token', a.csrf)
        .send({});
    await request(app)
      .post('/api/v1/integrations/extension/pairing')
      .set('Cookie', a.cookie)
      .send({})
      .expect(403);
    const superseded = (await issue().expect(201)).body.code;
    const code = (await issue().expect(201)).body.code;
    await request(app)
      .post('/api/v1/extension/pair')
      .send({ code: superseded, name: 'Old code' })
      .expect(401);
    const replies = await Promise.all(
      [0, 1].map(() =>
        request(app).post('/api/v1/extension/pair').send({ code, name: 'Test browser' }),
      ),
    );
    assert.deepEqual(replies.map((r) => r.status).sort(), [201, 401]);
    const paired = replies.find((r) => r.status === 201).body;
    const auth = `Bearer ${paired.token}`;
    assert.equal(paired.installation.tokenHash, undefined);
    const stored = await db.prisma.extensionInstallation.findUnique({
      where: { id: paired.installation.id },
    });
    assert.notEqual(stored.tokenHash, paired.token);
    const inventory = await request(app)
      .get('/api/v1/integrations/extension')
      .set('Cookie', a.cookie)
      .expect(200);
    assert.equal(inventory.body.platforms.length, 7);
    assert.ok(inventory.body.platforms.every((platform) => platform.mode === 'DISABLED'));
    const input = {
      captureId: crypto.randomUUID(),
      kind: 'LISTING_SAVED',
      occurredAt: new Date().toISOString(),
      fields: {
        company: 'Orbit',
        roleTitle: 'Engineer',
        jobUrl: 'https://jobs.example.test/?jobId=42',
      },
    };
    const submit = (body) =>
      request(app).post('/api/v1/extension/capture').set('Authorization', auth).send(body);
    await submit({
      ...input,
      fields: { ...input.fields, company: 'x'.repeat(201) },
    }).expect(400);
    await submit({ ...input, userId: b.user.id }).expect(400);
    await submit({
      ...input,
      evidence: { type: 'SUPPORTED_CONFIRMATION' },
    }).expect(400);
    await submit({
      ...input,
      fields: { ...input.fields, jobUrl: 'javascript:alert(1)' },
    }).expect(400);
    const saved = await submit(input).expect(200);
    const application = await db.prisma.application.findUnique({
      where: { id: saved.body.applicationId },
    });
    assert.equal(application.stage, 'SAVED');
    const retry = await submit(input).expect(200);
    assert.equal(retry.body.captureEventId, saved.body.captureEventId);
    assert.equal(retry.body.duplicate, true);
    await submit({ ...input, kind: 'APPLICATION_CONFIRMED' }).expect(409);
    const applied = await submit({
      ...input,
      captureId: crypto.randomUUID(),
      kind: 'APPLICATION_CONFIRMED',
    }).expect(200);
    assert.equal(applied.body.applicationId, application.id);
    assert.equal(
      (
        await db.prisma.application.findUnique({
          where: { id: application.id },
        })
      ).stage,
      'APPLIED',
    );
    const portalCapture = await submit({
      ...input,
      captureId: crypto.randomUUID(),
      fields: {
        company: 'Portal Company',
        roleTitle: 'Designer',
        jobUrl: 'https://www.linkedin.com/jobs/view/42',
      },
    }).expect(200);
    const portalEvent = await db.prisma.captureEvent.findUnique({
      where: { id: portalCapture.body.captureEventId },
    });
    assert.equal(portalEvent.channel, 'LINKEDIN');
    await db.prisma.extensionInstallation.update({
      where: { id: stored.id },
      data: { expiresAt: new Date(0) },
    });
    await request(app).get('/api/v1/extension/status').set('Authorization', auth).expect(401);
    await db.prisma.extensionInstallation.update({
      where: { id: stored.id },
      data: { expiresAt: stored.expiresAt },
    });
    await request(app).get('/api/v1/extension/status').set('Authorization', auth).expect(200);
    await request(app).get('/api/v1/applications').set('Authorization', auth).expect(401);
    await request(app)
      .delete(`/api/v1/integrations/extension/${stored.id}`)
      .set('Cookie', b.cookie)
      .set('x-csrf-token', b.csrf)
      .expect(404);
    const exported = await createAccountService({ db }).exportData({
      userId: a.user.id,
    });
    assert.equal(JSON.stringify(exported).includes(stored.tokenHash), false);
    assert.equal(JSON.stringify(exported).includes(paired.token), false);
    await request(app)
      .delete(`/api/v1/integrations/extension/${stored.id}`)
      .set('Cookie', a.cookie)
      .set('x-csrf-token', a.csrf)
      .expect(200);
    await submit({ ...input, captureId: crypto.randomUUID() }).expect(401);
    const expiredCode = (await issue().expect(201)).body.code;
    await db.prisma.extensionPairing.update({
      where: { codeHash: hashToken(expiredCode) },
      data: { expiresAt: new Date(0) },
    });
    await request(app)
      .post('/api/v1/extension/pair')
      .send({ code: expiredCode, name: 'Expired' })
      .expect(401);
    const revokedCode = (await issue().expect(201)).body.code;
    await db.prisma.session.update({
      where: { id: a.session.id },
      data: { revokedAt: new Date() },
    });
    await request(app)
      .post('/api/v1/extension/pair')
      .send({ code: revokedCode, name: 'Revoked session' })
      .expect(401);
    await db.prisma.user.delete({ where: { id: a.user.id } });
    assert.equal(
      await db.prisma.extensionInstallation.count({
        where: { userId: a.user.id },
      }),
      0,
    );
    assert.equal(await db.prisma.extensionPairing.count({ where: { userId: a.user.id } }), 0);
  },
);
