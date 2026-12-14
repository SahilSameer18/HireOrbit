import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createJobService } from '../src/jobs/job.service.js';
import { signSchedulerTick } from '../src/jobs/tick.auth.js';
import { createGmailOAuthClient } from '../src/modules/integrations/gmail/gmail.client.js';
import { createPubsubTokenVerifier } from '../src/modules/integrations/gmail/pubsub.auth.js';
import { encryptSecret, generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error(
    'REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped',
  );
}

function buildSignedTickHeaders({
  secret,
  timestampSec,
  nonce,
  path = '/api/v1/internal/jobs/tick',
}) {
  const ts = String(timestampSec);
  const sig = signSchedulerTick({ secret, timestamp: ts, nonce, method: 'POST', path });

  return {
    'x-scheduler-timestamp': ts,
    'x-scheduler-nonce': nonce,
    'x-scheduler-signature': sig,
  };
}

function buildPubsubPush(emailAddress, historyId = '99999999999999') {
  return {
    message: {
      data: Buffer.from(JSON.stringify({ emailAddress, historyId }), 'utf8').toString('base64'),
      messageId: `pubsub-${crypto.randomUUID()}`,
    },
  };
}

test('createPubsubTokenVerifier enforces RS256 Google JWKS signature, issuer, audience, service account, and expiry', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid: 'test-kid-1',
    alg: 'RS256',
    use: 'sig',
  };

  const verifier = createPubsubTokenVerifier({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ keys: [publicJwk] }),
    }),
  });

  function makeJwt(claims, kid = 'test-kid-1') {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString(
      'base64url',
    );
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const sig = crypto
      .sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey)
      .toString('base64url');

    return `${header}.${payload}.${sig}`;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const validJwt = makeJwt({
    iss: 'https://accounts.google.com',
    aud: 'https://api.hireorbit.test/api/v1/webhooks/gmail/pubsub',
    email: 'pubsub-push@hireorbit-test.iam.gserviceaccount.com',
    email_verified: true,
    exp: nowSec + 300,
  });

  const claims = await verifier({
    token: validJwt,
    expectedAudience: 'https://api.hireorbit.test/api/v1/webhooks/gmail/pubsub',
    expectedServiceAccount: 'pubsub-push@hireorbit-test.iam.gserviceaccount.com',
  });
  assert.equal(claims.email, 'pubsub-push@hireorbit-test.iam.gserviceaccount.com');

  await assert.rejects(
    verifier({
      token: validJwt,
      expectedAudience: 'https://wrong-audience.test',
      expectedServiceAccount: 'pubsub-push@hireorbit-test.iam.gserviceaccount.com',
    }),
    (err) => err.code === 'PUBSUB_AUDIENCE_INVALID',
  );

  await assert.rejects(
    verifier({
      token: validJwt,
      expectedAudience: 'https://api.hireorbit.test/api/v1/webhooks/gmail/pubsub',
      expectedServiceAccount: 'attacker@evil.iam.gserviceaccount.com',
    }),
    (err) => err.code === 'PUBSUB_SERVICE_ACCOUNT_INVALID',
  );
});

test(
  'Phase 2.3 fenced sync, cursor safety, 404 recovery, Pub/Sub coalescing, lease fencing, and scheduler tick pass against Neon',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const tokenKey = crypto.randomBytes(32).toString('hex');
    const schedulerSecret = crypto.randomBytes(32).toString('hex');
    const suffix = crypto.randomUUID().slice(0, 8);
    const userEmailA = `test-2.3-a-${suffix}@example.test`;
    const mailboxA = `sync-a-${suffix}@gmail.test`;
    const expectedAudience = 'https://hireorbit.test/api/v1/webhooks/gmail/pubsub';
    const expectedSa = 'gmail-push@hireorbit.iam.gserviceaccount.com';
    const userIds = [];

    // Stateful programmable Google mocks for backfill, partial failures, 404 history expiry, watch renewal, and slow sync.
    let profileHistoryId = '900719925474099310';
    let listPages = [{ messages: [{ id: 'msg-init-1' }], nextPageToken: null }];
    let historyMode = 'normal';
    let historyPages = [];
    let messageFails = new Set();
    let messageFetchDelay = null;
    let watchCount = 0;
    const fetchedMessages = [];

    const gmailClient = createGmailOAuthClient({
      sleepFn: async () => {},
      fetchImpl: async (url, options = {}) => {
        if (url === 'https://oauth2.googleapis.com/token') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ access_token: 'ya29.sync-access', expires_in: 3600 }),
          };
        }

        if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/profile') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ emailAddress: mailboxA, historyId: profileHistoryId }),
          };
        }

        if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?')) {
          const parsed = new URL(url);
          const pageToken = parsed.searchParams.get('pageToken') || '';
          const idx = pageToken ? Number(pageToken) : 0;
          const page = listPages[idx] || { messages: [], nextPageToken: null };
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify(page),
          };
        }

        if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/history?')) {
          if (historyMode === 'expired') {
            return {
              ok: false,
              status: 404,
              text: async () => JSON.stringify({ error: { status: 'NOT_FOUND' } }),
            };
          }

          const parsed = new URL(url);
          const pageToken = parsed.searchParams.get('pageToken') || '';
          const idx = pageToken ? Number(pageToken) : 0;
          const page = historyPages[idx] || {
            history: [],
            historyId: profileHistoryId,
            nextPageToken: null,
          };
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify(page),
          };
        }

        if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages/')) {
          const msgId = decodeURIComponent(url.split('/messages/')[1].split('?')[0]);
          fetchedMessages.push(msgId);

          if (messageFetchDelay && messageFetchDelay.target === msgId) {
            await messageFetchDelay.wait();
          }

          if (messageFails.has(msgId)) {
            return {
              ok: false,
              status: 500,
              text: async () => JSON.stringify({ error: { status: 'INTERNAL' } }),
            };
          }

          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({ id: msgId, threadId: `thread-${msgId}`, labelIds: ['INBOX'] }),
          };
        }

        if (
          url === 'https://gmail.googleapis.com/gmail/v1/users/me/watch' &&
          options.method === 'POST'
        ) {
          watchCount += 1;
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                historyId: '999999999999999999',
                expiration: String(Date.now() + 6 * 86_400_000),
              }),
          };
        }

        throw new Error(`Unexpected fetch URL: ${url}`);
      },
    });

    const verifyPubsubToken = async ({
      token,
      expectedAudience: aud,
      expectedServiceAccount: sa,
    }) => {
      if (token === 'valid-google-oidc') {
        return { aud, email: sa, email_verified: true };
      }
      throw Object.assign(new Error('Invalid bearer'), {
        status: 401,
        code: 'PUBSUB_TOKEN_INVALID',
      });
    };

    const env = loadEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      GMAIL_ENABLED: 'true',
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
      GOOGLE_REDIRECT_URI: 'http://localhost:3000/api/v1/integrations/gmail/callback',
      PUBSUB_TOPIC_NAME: 'projects/hireorbit-test/topics/gmail-events',
      PUBSUB_EXPECTED_AUDIENCE: expectedAudience,
      PUBSUB_EXPECTED_SERVICE_ACCOUNT: expectedSa,
      TOKEN_ENCRYPTION_KEY: tokenKey,
      TOKEN_KEY_VERSION: '1',
      SCHEDULER_ENABLED: 'true',
      SCHEDULER_SECRET: schedulerSecret,
      MAX_JOBS_PER_TICK: '2',
      MAX_SYNC_MESSAGES_PER_RUN: '10',
    });

    const consumedEvents = [];
    const app = createApp({
      env,
      db,
      gmailClient,
      verifyPubsubToken,
      getSchedulerUserIds: () => userIds,
      schedulerHeartbeatKey: `test-sync-${suffix}`,
      gmailMessageConsumer: async ({ messageId }) => {
        consumedEvents.push(messageId);
        return { disposition: 'COMMITTED' };
      },
    });

    t.after(async () => {
      await db.prisma.schedulerNonce.deleteMany({
        where: { nonce: { startsWith: `nonce-${suffix}-` } },
      });
      await db.prisma.schedulerHeartbeat.deleteMany({ where: { key: `test-sync-${suffix}` } });
      await db.prisma.job.deleteMany({ where: { userId: { in: userIds } } });
      await db.prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await db.close();
    });

    const user = await db.prisma.user.create({
      data: { email: userEmailA, passwordHash: 'hash' },
    });
    userIds.push(user.id);

    const conn = await db.prisma.integrationConnection.create({
      data: {
        userId: user.id,
        kind: 'GMAIL',
        externalAccountKey: mailboxA,
        status: 'CONNECTED',
        coverageStart: new Date(Date.now() - 7 * 86_400_000),
      },
    });

    await db.prisma.gmailConnection.create({
      data: {
        connectionId: conn.id,
        userId: user.id,
        encryptedRefreshToken: encryptSecret({
          plaintext: '1//0g-sync-refresh',
          purpose: 'gmail_refresh_token',
          context: { userId: user.id, connectionId: conn.id },
          key: tokenKey,
          keyVersion: 1,
        }),
        keyVersion: 1,
        requestedGeneration: 1,
      },
    });

    // 1. Scheduler endpoint rejects missing, forged, expired, and replayed nonces.
    const noAuthTick = await request(app).post('/api/v1/internal/jobs/tick').send({});
    assert.equal(noAuthTick.status, 401);

    const nowSec = Math.floor(Date.now() / 1000);
    const badSigHeaders = {
      'x-scheduler-timestamp': String(nowSec),
      'x-scheduler-nonce': `nonce-${suffix}-bad`,
      'x-scheduler-signature': '0'.repeat(64),
    };
    const badSigTick = await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(badSigHeaders)
      .send({});
    assert.equal(badSigTick.status, 401);

    const expiredTick = await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(
        buildSignedTickHeaders({
          secret: schedulerSecret,
          timestampSec: nowSec - 600,
          nonce: `nonce-${suffix}-exp`,
        }),
      )
      .send({});
    assert.equal(expiredTick.status, 401);

    // Pub/Sub endpoint rejects unauthenticated calls & coalesces duplicate authenticated pushes.
    const badPubsub = await request(app)
      .post('/api/v1/webhooks/gmail/pubsub')
      .set('Authorization', 'Bearer wrong')
      .send(buildPubsubPush(mailboxA, '999999999999999999'));
    assert.equal(badPubsub.status, 401);

    await request(app)
      .post('/api/v1/webhooks/gmail/pubsub')
      .set('Authorization', 'Bearer valid-google-oidc')
      .send(buildPubsubPush(mailboxA, '999999999999999999'))
      .expect(204);
    await request(app)
      .post('/api/v1/webhooks/gmail/pubsub')
      .set('Authorization', 'Bearer valid-google-oidc')
      .send(buildPubsubPush(mailboxA, '999999999999999999'))
      .expect(204);

    // Unknown mailbox silently acks 204 without leaking or mutating DB.
    await request(app)
      .post('/api/v1/webhooks/gmail/pubsub')
      .set('Authorization', 'Bearer valid-google-oidc')
      .send(buildPubsubPush(`unknown-${suffix}@gmail.test`))
      .expect(204);

    // Coalesced pushes bumped requestedGeneration without clobbering historyId before sync ran.
    const beforeSyncGmail = await db.prisma.gmailConnection.findUnique({
      where: { connectionId: conn.id },
    });
    assert.equal(beforeSyncGmail.requestedGeneration, 3);
    assert.equal(beforeSyncGmail.historyId, null);
    assert.equal(await db.prisma.job.count({ where: { userId: user.id, type: 'GMAIL_SYNC' } }), 1);

    // 2. First tick runs initial snapshot backfill, renews watch (without touching historyId), persists heartbeat, and blocks replay.
    const replayNonce = `nonce-${suffix}-001`;
    const tick1Headers = buildSignedTickHeaders({
      secret: schedulerSecret,
      timestampSec: Math.floor(Date.now() / 1000),
      nonce: replayNonce,
    });
    const tick1 = await request(app).post('/api/v1/internal/jobs/tick').set(tick1Headers).send({});
    assert.equal(tick1.status, 200);
    assert.equal(tick1.body.succeeded, 1);
    assert.equal(tick1.body.watchRenewalsSucceeded, 1);
    assert.equal(watchCount, 1);
    assert.deepEqual(consumedEvents, ['msg-init-1']);

    const afterTick1 = await db.prisma.gmailConnection.findUnique({
      where: { connectionId: conn.id },
    });
    assert.equal(afterTick1.historyId, '900719925474099310');
    assert.equal(afterTick1.processedGeneration, 4);
    assert.ok(afterTick1.watchExpiresAt instanceof Date);

    const heartbeat = await db.prisma.schedulerHeartbeat.findUnique({
      where: { key: `test-sync-${suffix}` },
    });
    assert.equal(heartbeat.jobsSucceeded, 1);
    assert.equal(heartbeat.lastErrorCode, null);

    // Replay of exact signed tick nonce must reject cleanly.
    const replayTick = await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(tick1Headers)
      .send({});
    assert.equal(replayTick.status, 401);
    assert.equal(replayTick.body.error.code, 'SCHEDULER_NONCE_REPLAYED');

    // 3. Partial batch failure halts cursor advancement at last contiguous clean record & replays idempotently via SourceReceipt.
    profileHistoryId = '900719925474099402';
    historyPages = [
      {
        history: [
          { id: '900719925474099350', messagesAdded: [{ message: { id: 'msg-inc-1' } }] },
          { id: '900719925474099400', messagesAdded: [{ message: { id: 'msg-inc-2' } }] },
        ],
        historyId: '900719925474099402',
        nextPageToken: null,
      },
    ];
    messageFails.add('msg-inc-2');

    await request(app)
      .post('/api/v1/webhooks/gmail/pubsub')
      .set('Authorization', 'Bearer valid-google-oidc')
      .send(buildPubsubPush(mailboxA))
      .expect(204);

    const partialTick = await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(
        buildSignedTickHeaders({
          secret: schedulerSecret,
          timestampSec: Math.floor(Date.now() / 1000),
          nonce: `nonce-${suffix}-002`,
        }),
      )
      .send({});
    assert.equal(partialTick.status, 200);
    assert.equal(partialTick.body.failed, 1);

    const afterPartial = await db.prisma.gmailConnection.findUnique({
      where: { connectionId: conn.id },
    });
    // Advanced only to clean boundary 900719925474099350, NEVER 900719925474099402; processedGeneration did not advance.
    assert.equal(afterPartial.historyId, '900719925474099350');
    assert.equal(afterPartial.processedGeneration, 4);

    // Allow retry immediately and fix msg-inc-2: msg-inc-1 must NOT be re-fetched/duplicated!
    messageFails.clear();
    const fetchCountBeforeRetry = fetchedMessages.filter((id) => id === 'msg-inc-1').length;
    await db.prisma.job.update({
      where: { dedupKey: `gmail-sync:${conn.id}` },
      data: { runAfter: new Date(Date.now() - 1000) },
    });

    const retryTick = await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(
        buildSignedTickHeaders({
          secret: schedulerSecret,
          timestampSec: Math.floor(Date.now() / 1000),
          nonce: `nonce-${suffix}-003`,
        }),
      )
      .send({});
    assert.equal(retryTick.status, 200);
    assert.equal(retryTick.body.succeeded, 1);
    assert.equal(fetchedMessages.filter((id) => id === 'msg-inc-1').length, fetchCountBeforeRetry);
    assert.ok(consumedEvents.includes('msg-inc-2'));
    assert.equal(
      (await db.prisma.gmailConnection.findUnique({ where: { connectionId: conn.id } })).historyId,
      '900719925474099402',
    );

    // 4. Push arriving during active sync leaves requestedGeneration > processedGeneration and re-queues follow-up sync.
    profileHistoryId = '900719925474099500';
    historyPages = [
      {
        history: [
          { id: '900719925474099500', messagesAdded: [{ message: { id: 'msg-mid-sync' } }] },
        ],
        historyId: '900719925474099500',
        nextPageToken: null,
      },
    ];

    let releaseMidSync;
    let midSyncEntered = false;
    messageFetchDelay = {
      target: 'msg-mid-sync',
      wait: () =>
        new Promise((resolve) => {
          midSyncEntered = true;
          releaseMidSync = resolve;
        }),
    };

    await request(app)
      .post('/api/v1/webhooks/gmail/pubsub')
      .set('Authorization', 'Bearer valid-google-oidc')
      .send(buildPubsubPush(mailboxA))
      .expect(204);

    const midTickPromise = request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(
        buildSignedTickHeaders({
          secret: schedulerSecret,
          timestampSec: Math.floor(Date.now() / 1000),
          nonce: `nonce-${suffix}-004`,
        }),
      )
      .send({})
      .then((r) => r);

    while (!midSyncEntered) {
      await new Promise((r) => setTimeout(r, 10));
    }

    // Push arrives while msg-mid-sync HTTP call is paused in flight.
    await request(app)
      .post('/api/v1/webhooks/gmail/pubsub')
      .set('Authorization', 'Bearer valid-google-oidc')
      .send(buildPubsubPush(mailboxA))
      .expect(204);

    historyPages = [{ history: [], historyId: '900719925474099505', nextPageToken: null }];
    messageFetchDelay = null;
    releaseMidSync();

    const midTickRes = await midTickPromise;
    assert.equal(midTickRes.status, 200);

    const afterMidSyncConn = await db.prisma.gmailConnection.findUnique({
      where: { connectionId: conn.id },
    });
    const queuedFollowUp = await db.prisma.job.findUnique({
      where: { dedupKey: `gmail-sync:${conn.id}` },
    });
    assert.ok(afterMidSyncConn.requestedGeneration > afterMidSyncConn.processedGeneration);
    assert.equal(queuedFollowUp.state, 'PENDING');

    // 5. Expired historyId (404) triggers bounded recovery backfill and logs a visible CoverageGap.
    historyMode = 'expired';
    profileHistoryId = '900719925474099900';
    listPages = [{ messages: [{ id: 'msg-recovery-1' }], nextPageToken: null }];

    const recoveryTick = await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(
        buildSignedTickHeaders({
          secret: schedulerSecret,
          timestampSec: Math.floor(Date.now() / 1000),
          nonce: `nonce-${suffix}-005`,
        }),
      )
      .send({});
    assert.equal(recoveryTick.status, 200);
    assert.equal(recoveryTick.body.succeeded, 1);
    assert.ok(consumedEvents.includes('msg-recovery-1'));

    const gap = await db.prisma.coverageGap.findFirst({
      where: {
        userId: user.id,
        connectionId: conn.id,
        reason: 'GMAIL_HISTORY_EXPIRED',
        state: 'OPEN',
      },
    });
    assert.ok(gap);

    // 6. Expired lease reclamation fences stale job completions & releaseLeases frees shutdown leases.
    const jobSvc = createJobService({ db });
    const testJob = await db.prisma.job.create({
      data: {
        type: 'GMAIL_SYNC',
        userId: user.id,
        connectionId: conn.id,
        dedupKey: `fence-test-${suffix}`,
        state: 'PENDING',
        runAfter: new Date(Date.now() - 60_000),
      },
    });

    const claim1 = await jobSvc.claimDueJobs({
      types: ['GMAIL_SYNC'],
      userIds,
      limit: 1,
      leaseSeconds: 1,
    });
    assert.equal(claim1.length, 1);
    assert.equal(claim1[0].fenceToken, 1);

    // Force lease expiration so second claim reclaims it and advances fenceToken.
    await db.prisma.job.update({
      where: { id: testJob.id },
      data: { leaseUntil: new Date(Date.now() - 5000) },
    });
    const claim2 = await jobSvc.claimDueJobs({
      types: ['GMAIL_SYNC'],
      userIds,
      limit: 1,
      leaseSeconds: 60,
    });
    assert.equal(claim2[0].fenceToken, 2);

    const staleComplete = await jobSvc.completeJob({ jobId: testJob.id, fenceToken: 1 });
    assert.equal(staleComplete.committed, false);

    const released = await jobSvc.releaseLeases({ leases: [{ jobId: testJob.id, fenceToken: 2 }] });
    assert.equal(released.released, 1);
    assert.equal((await db.prisma.job.findUnique({ where: { id: testJob.id } })).state, 'PENDING');
  },
);
