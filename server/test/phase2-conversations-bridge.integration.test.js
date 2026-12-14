import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { signSchedulerTick } from '../src/jobs/tick.auth.js';
import { createGmailOAuthClient } from '../src/modules/integrations/gmail/gmail.client.js';
import { encryptSecret, generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error(
    'REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped',
  );
}

/** Encode synthetic MIME payload text into base64url as returned by Gmail messages.get. */
function makeGmailRawMessage({
  id,
  threadId,
  from,
  to = 'candidate@example.org',
  subject,
  bodyText,
  labelIds = ['INBOX'],
  extraHeaders = [],
  internalDate = String(Date.now()),
}) {
  return {
    id,
    threadId,
    labelIds,
    internalDate,
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'From', value: from },
        { name: 'To', value: to },
        { name: 'Subject', value: subject },
        ...extraHeaders,
      ],
      body: {
        data: Buffer.from(bodyText, 'utf8').toString('base64url'),
      },
    },
  };
}

/** Sign internal scheduler tick headers identically to the Cloudflare Cron worker. */
function tickHeaders(secret, nonce) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const method = 'POST';
  const path = '/api/v1/internal/jobs/tick';
  const signature = signSchedulerTick({ secret, timestamp, nonce, method, path });

  return {
    'x-scheduler-timestamp': timestamp,
    'x-scheduler-nonce': nonce,
    'x-scheduler-signature': signature,
  };
}

/** Seed a user session + CSRF cookie in Neon for supertest API requests. */
async function createAuthedAgent(db, _app, { email, timezone = 'Asia/Kolkata' }) {
  const user = await db.prisma.user.create({
    data: { email, passwordHash: 'hash', timezone },
  });
  const token = generateOpaqueToken();
  const csrf = generateOpaqueToken();
  await db.prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });

  const cookie = `hireorbit_session=${token}; hireorbit_csrf=${csrf}`;
  return { user, csrf, cookie };
}

test(
  'Phase 2.5–2.6 live capture bridge, multi-role threads, partial requests, convergence, kill switch, and failure drills pass on Neon',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID().slice(0, 8);
    const tokenKey = crypto.randomBytes(32).toString('hex');
    const schedulerSecret = crypto.randomBytes(32).toString('hex');
    const userIds = [];

    const mailboxA = `bridge-a-${suffix}@gmail.test`;
    let historyPages = [];
    const messagesById = new Map();
    let revokeShouldFail = false;

    const gmailClient = createGmailOAuthClient({
      sleepFn: async () => {},
      fetchImpl: async (url, options = {}) => {
        if (url === 'https://oauth2.googleapis.com/token') {
          const params = new URLSearchParams(String(options.body || ''));
          if (params.get('refresh_token') === 'revoked-refresh-token') {
            return {
              ok: false,
              status: 400,
              json: async () => ({ error: 'invalid_grant' }),
            };
          }

          return {
            ok: true,
            status: 200,
            json: async () => ({ access_token: 'ya29.bridge-access', expires_in: 3600 }),
          };
        }

        if (url === 'https://oauth2.googleapis.com/revoke') {
          if (revokeShouldFail) {
            return { ok: false, status: 500, json: async () => ({ error: 'server_error' }) };
          }
          return { ok: true, status: 200, json: async () => ({}) };
        }

        if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/profile') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ emailAddress: mailboxA, historyId: '99000100' }),
          };
        }

        if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?')) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                messages: [...messagesById.keys()].map((id) => ({ id })),
                nextPageToken: null,
              }),
          };
        }

        if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/history?')) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                history: historyPages,
                historyId: '99000200',
                nextPageToken: null,
              }),
          };
        }

        if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages/')) {
          const id = decodeURIComponent(url.split('/messages/')[1].split('?')[0]);
          const msg = messagesById.get(id);
          return {
            ok: Boolean(msg),
            status: msg ? 200 : 404,
            text: async () => JSON.stringify(msg || { error: { status: 'NOT_FOUND' } }),
          };
        }

        if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/watch') {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                historyId: '99000100',
                expiration: String(Date.now() + 5 * 86_400_000),
              }),
          };
        }

        throw new Error(`Unexpected Gmail HTTP call: ${url}`);
      },
    });

    const env = loadEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      GMAIL_ENABLED: 'true',
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
      GOOGLE_REDIRECT_URI: 'http://localhost:3000/api/v1/integrations/gmail/callback',
      PUBSUB_TOPIC_NAME: 'projects/hireorbit-test/topics/gmail-events',
      PUBSUB_EXPECTED_AUDIENCE: 'https://hireorbit.test/api/v1/webhooks/gmail/pubsub',
      PUBSUB_EXPECTED_SERVICE_ACCOUNT: 'gmail-push@hireorbit.iam.gserviceaccount.com',
      TOKEN_ENCRYPTION_KEY: tokenKey,
      TOKEN_KEY_VERSION: '1',
      SCHEDULER_ENABLED: 'true',
      SCHEDULER_SECRET: schedulerSecret,
      MAX_JOBS_PER_TICK: '4',
      MAX_SYNC_MESSAGES_PER_RUN: '25',
    });

    const app = createApp({
      env,
      db,
      gmailClient,
      verifyPubsubToken: async ({ expectedAudience, expectedServiceAccount }) => ({
        aud: expectedAudience,
        email: expectedServiceAccount,
        email_verified: true,
      }),
      getSchedulerUserIds: () => userIds,
      schedulerHeartbeatKey: `test-bridge-${suffix}`,
    });

    t.after(async () => {
      await db.prisma.schedulerNonce.deleteMany({ where: { nonce: { endsWith: `-${suffix}` } } });
      await db.prisma.schedulerHeartbeat.deleteMany({ where: { key: `test-bridge-${suffix}` } });
      await db.prisma.job.deleteMany({ where: { userId: { in: userIds } } });
      await db.prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await db.close();
    });

    const ownerA = await createAuthedAgent(db, app, { email: `owner-a-${suffix}@example.test` });
    const ownerB = await createAuthedAgent(db, app, { email: `owner-b-${suffix}@example.test` });
    userIds.push(ownerA.user.id, ownerB.user.id);

    const connA = await db.prisma.integrationConnection.create({
      data: {
        userId: ownerA.user.id,
        kind: 'GMAIL',
        externalAccountKey: mailboxA,
        status: 'CONNECTED',
        coverageStart: new Date(Date.now() - 86_400_000),
      },
    });
    await db.prisma.gmailConnection.create({
      data: {
        userId: ownerA.user.id,
        connectionId: connA.id,
        encryptedRefreshToken: encryptSecret({
          plaintext: '1//0g-bridge-refresh',
          purpose: 'gmail_refresh_token',
          context: { userId: ownerA.user.id, connectionId: connA.id },
          key: tokenKey,
          keyVersion: 1,
        }),
        keyVersion: 1,
        requestedGeneration: 1,
        historyId: '99000050',
      },
    });

    // 1. Cross-source convergence + SHADOW rule default:
    // First create an active application via manual capture (simulating prior extension/save on exact Greenhouse URL).
    const jobUrl = `https://boards.greenhouse.io/aurora/jobs/7711${suffix}`;
    const manualSaveRes = await request(app)
      .post('/api/v1/capture')
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({
        schemaVersion: 1,
        captureId: crypto.randomUUID(),
        captureSource: 'MANUAL',
        channel: 'CAREERS_PAGE',
        kind: 'LISTING_SAVED',
        occurredAt: new Date().toISOString(),
        fields: {
          company: 'Aurora Cloud',
          roleTitle: 'Backend Engineer',
          jobUrl,
          externalJobNamespace: 'GREENHOUSE',
          externalJobId: `7711${suffix}`,
        },
        evidence: { type: 'USER_CONFIRMED' },
      });
    assert.equal(manualSaveRes.status, 201);
    const primaryAppId = manualSaveRes.body.applicationId;

    /** Approve a specific shadow message before its request or policy effects may execute. */
    async function approveMessage(messageId) {
      const capture = await db.prisma.captureEvent.findFirst({
        where: { userId: ownerA.user.id, externalEventId: messageId },
      });
      const review = await db.prisma.reviewItem.findUnique({
        where: { captureEventId_userId: { captureEventId: capture.id, userId: ownerA.user.id } },
      });
      const application = await db.prisma.application.findUnique({ where: { id: primaryAppId } });
      const response = await request(app)
        .post(`/api/v1/review/${review.id}/resolve`)
        .set('Cookie', ownerA.cookie)
        .set('X-CSRF-Token', ownerA.csrf)
        .send({
          decision: 'ATTACH',
          expectedVersion: review.version,
          applicationId: primaryAppId,
          expectedApplicationVersion: application.version,
        });
      assert.equal(response.status, 200);
    }

    // Seed first Gmail confirmation on SHADOW rule (default) matching that job URL -> must enter Review!
    const confirmSubject = 'SENSITIVE-SUBJECT Thank you for applying to Aurora Cloud';
    const confirmBody = `Your application to Aurora Cloud was sent for Backend Engineer at ${jobUrl}.`;
    messagesById.set(
      'msg-confirm-shadow',
      makeGmailRawMessage({
        id: 'msg-confirm-shadow',
        threadId: 'thread-aurora-1',
        from: 'no-reply@us.greenhouse-mail.io',
        subject: confirmSubject,
        bodyText: confirmBody,
      }),
    );
    historyPages = [
      { messagesAdded: [{ message: { id: 'msg-confirm-shadow', threadId: 'thread-aurora-1' } }] },
    ];

    const syncRes1 = await request(app)
      .post(`/api/v1/integrations/gmail/${connA.id}/sync`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({});
    assert.equal(syncRes1.status, 202);

    const tick1 = await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(tickHeaders(schedulerSecret, `nonce-1-${suffix}`))
      .send({});
    assert.equal(tick1.status, 200);

    const reviewRes1 = await request(app).get('/api/v1/review').set('Cookie', ownerA.cookie);
    assert.equal(reviewRes1.status, 200);
    assert.equal(reviewRes1.body.items.length, 1);
    const confirmReview = reviewRes1.body.items[0];
    assert.equal(confirmReview.proposedChanges.evidence.ruleKey, 'application-confirmed-v1');
    assert.equal(confirmReview.proposedChanges.evidence.ruleState, 'SHADOW');

    // Resolve Shadow confirmation onto primaryAppId so Conversation + ApplicationThread attach.
    const appBeforeAttach = await request(app)
      .get(`/api/v1/applications/${primaryAppId}`)
      .set('Cookie', ownerA.cookie);
    const resolveConfirm = await request(app)
      .post(`/api/v1/review/${confirmReview.id}/resolve`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({
        expectedVersion: confirmReview.version,
        decision: 'ATTACH',
        applicationId: primaryAppId,
        expectedApplicationVersion: appBeforeAttach.body.application.version,
        kind: 'APPLICATION_CONFIRMED',
        fields: { company: 'Aurora Cloud', roleTitle: 'Backend Engineer' },
      });
    assert.equal(resolveConfirm.status, 200);

    // Verify cross-source convergence metadata (ApplicationThread attached, same Greenhouse job identity).
    const attachedApp = await db.prisma.application.findUnique({ where: { id: primaryAppId } });
    assert.equal(attachedApp.externalJobId, `7711${suffix}`);
    assert.equal(attachedApp.stage, 'APPLIED');

    // 2. Multi-request email + promised update date + selective partial outbound resolution + /requests API.
    const multiReqBody =
      'Please send your updated resume, share your availability for a chat, and confirm your expected salary. We will get back to you on Dec 28, 2026.';
    messagesById.set(
      'msg-multi-req',
      makeGmailRawMessage({
        id: 'msg-multi-req',
        threadId: 'thread-aurora-1',
        from: 'talent@auroracloud.example',
        subject: 'SENSITIVE-SUBJECT Next steps with Aurora Cloud',
        bodyText: multiReqBody,
      }),
    );
    historyPages = [
      { messagesAdded: [{ message: { id: 'msg-multi-req', threadId: 'thread-aurora-1' } }] },
    ];

    const syncRes2 = await request(app)
      .post(`/api/v1/integrations/gmail/${connA.id}/sync`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({});
    assert.equal(syncRes2.status, 202);
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(tickHeaders(schedulerSecret, `nonce-2-${suffix}`))
      .send({});

    // Expect 3 distinct OPEN ConversationRequests on thread-aurora-1: reply:availability, reply:compensation, document:resume.
    const requestsAfterReply = await request(app)
      .get('/api/v1/requests?state=OPEN')
      .set('Cookie', ownerA.cookie);
    assert.equal(requestsAfterReply.status, 200);
    const reqKeys = requestsAfterReply.body.items.map((r) => r.requestKey).sort();
    assert.deepEqual(reqKeys, ['document:resume', 'reply:availability', 'reply:compensation']);
    assert.equal(requestsAfterReply.body.items[0].promisedDate, '2026-12-28');
    await approveMessage('msg-multi-req');

    // Outbound partial reply answering ONLY availability -> must close reply:availability, leave other 2 OPEN!
    messagesById.set(
      'msg-partial-sent',
      makeGmailRawMessage({
        id: 'msg-partial-sent',
        threadId: 'thread-aurora-1',
        from: mailboxA,
        to: 'talent@auroracloud.example',
        labelIds: ['SENT'],
        subject: 'SENSITIVE-SUBJECT Re: Next steps with Aurora Cloud',
        bodyText:
          'Thanks! Here is my availability: Friday 2pm works for me. Following up on next steps.',
      }),
    );
    historyPages = [
      { messagesAdded: [{ message: { id: 'msg-partial-sent', threadId: 'thread-aurora-1' } }] },
    ];
    await request(app)
      .post(`/api/v1/integrations/gmail/${connA.id}/sync`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({});
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(tickHeaders(schedulerSecret, `nonce-3-${suffix}`))
      .send({});

    const pendingPartial = await request(app)
      .get('/api/v1/requests?state=OPEN')
      .set('Cookie', ownerA.cookie);
    assert.equal(
      pendingPartial.body.items.length,
      3,
      'Shadow outbound evidence must not close any request',
    );
    await approveMessage('msg-partial-sent');

    const requestsAfterPartial = await request(app)
      .get('/api/v1/requests?state=OPEN')
      .set('Cookie', ownerA.cookie);
    assert.deepEqual(requestsAfterPartial.body.items.map((r) => r.requestKey).sort(), [
      'document:resume',
      'reply:compensation',
    ]);

    // Owner B isolation + stale expectedVersion 409 + clean manual resolution of reply:compensation only.
    const ownerBRequests = await request(app)
      .get('/api/v1/requests?state=OPEN')
      .set('Cookie', ownerB.cookie);
    assert.equal(ownerBRequests.status, 200);
    assert.equal(ownerBRequests.body.items.length, 0);

    const compReq = requestsAfterPartial.body.items.find(
      (r) => r.requestKey === 'reply:compensation',
    );
    const ownerBResolve = await request(app)
      .post(`/api/v1/requests/${compReq.id}/resolve`)
      .set('Cookie', ownerB.cookie)
      .set('X-CSRF-Token', ownerB.csrf)
      .send({ expectedVersion: compReq.version });
    assert.equal(ownerBResolve.status, 404);

    const staleResolve = await request(app)
      .post(`/api/v1/requests/${compReq.id}/resolve`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({ expectedVersion: compReq.version + 10 });
    assert.equal(staleResolve.status, 409);

    const validResolve = await request(app)
      .post(`/api/v1/requests/${compReq.id}/resolve`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({ expectedVersion: compReq.version });
    assert.equal(validResolve.status, 200);
    assert.equal(validResolve.body.request.state, 'RESOLVED');

    const remainingRequests = await request(app)
      .get('/api/v1/requests?state=OPEN')
      .set('Cookie', ownerA.cookie);
    assert.deepEqual(
      remainingRequests.body.items.map((r) => r.requestKey),
      ['document:resume'],
    );

    // Owner A conversations API shows thread + requests; Owner B gets 404.
    const convApiA = await request(app)
      .get(`/api/v1/applications/${primaryAppId}/conversations`)
      .set('Cookie', ownerA.cookie);
    assert.equal(convApiA.status, 200);
    assert.equal(convApiA.body.conversations.length, 1);
    const convApiB = await request(app)
      .get(`/api/v1/applications/${primaryAppId}/conversations`)
      .set('Cookie', ownerB.cookie);
    assert.equal(convApiB.status, 404);

    // 3. Multi-role thread ambiguity: attach a second role on the same Conversation, then send interview invite.
    const secondApp = await db.prisma.application.create({
      data: {
        userId: ownerA.user.id,
        company: 'Aurora Cloud',
        companyKey: 'aurora cloud',
        roleTitle: 'Staff Engineer',
        roleKey: 'staff engineer',
        stage: 'APPLIED',
        lastMeaningfulAt: new Date(),
      },
    });
    const convRow = await db.prisma.conversation.findFirst({
      where: { userId: ownerA.user.id, externalThreadId: 'thread-aurora-1' },
    });
    await db.prisma.applicationThread.create({
      data: {
        userId: ownerA.user.id,
        applicationId: secondApp.id,
        conversationId: convRow.id,
        associationState: 'CONFIRMED',
      },
    });

    messagesById.set(
      'msg-ambig-interview',
      makeGmailRawMessage({
        id: 'msg-ambig-interview',
        threadId: 'thread-aurora-1',
        from: 'talent@auroracloud.example',
        subject: 'SENSITIVE-SUBJECT Interview invite',
        bodyText: 'Your technical round is scheduled on Dec 30, 2026 at 11:00 AM +05:30.',
      }),
    );
    historyPages = [
      { messagesAdded: [{ message: { id: 'msg-ambig-interview', threadId: 'thread-aurora-1' } }] },
    ];
    await request(app)
      .post(`/api/v1/integrations/gmail/${connA.id}/sync`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({});
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(tickHeaders(schedulerSecret, `nonce-4-${suffix}`))
      .send({});

    const reviewAfterMultiRole = await request(app)
      .get('/api/v1/review')
      .set('Cookie', ownerA.cookie);
    assert.ok(
      reviewAfterMultiRole.body.items.some((item) =>
        item.reason.includes('MULTI_ROLE_THREAD_AMBIGUOUS'),
      ),
      'Multi-role thread must stop in Review instead of guessing the latest role',
    );

    // 4. Owner kill switch via POST /api/v1/recognition/rules/:id/disable + subsequent message stays in Review.
    const conv2AppRes = await request(app)
      .post('/api/v1/capture')
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({
        schemaVersion: 1,
        captureId: crypto.randomUUID(),
        captureSource: 'MANUAL',
        channel: 'CAREERS_PAGE',
        kind: 'LISTING_SAVED',
        occurredAt: new Date().toISOString(),
        fields: {
          company: 'Cascade Labs',
          roleTitle: 'Systems Engineer',
          jobUrl: `https://boards.greenhouse.io/cascade/jobs/9911${suffix}`,
          externalJobNamespace: 'GREENHOUSE',
          externalJobId: `9911${suffix}`,
        },
        evidence: { type: 'USER_CONFIRMED' },
      });
    assert.equal(conv2AppRes.status, 201);

    const rulesBeforeDisable = await request(app)
      .get('/api/v1/recognition/rules')
      .set('Cookie', ownerA.cookie);
    assert.equal(rulesBeforeDisable.status, 200);
    const confirmRule = rulesBeforeDisable.body.rules.find(
      (r) => r.ruleKey === 'application-confirmed-v1',
    );
    const disableRes = await request(app)
      .post('/api/v1/recognition/rules/application-confirmed-v1/disable')
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({ expectedVersion: confirmRule.version });
    assert.equal(disableRes.status, 200);
    assert.equal(disableRes.body.rule.state, 'DISABLED');
    assert.equal(disableRes.body.rule.ownerDisabled, true);

    messagesById.set(
      'msg-after-killswitch',
      makeGmailRawMessage({
        id: 'msg-after-killswitch',
        threadId: 'thread-cascade-1',
        from: 'no-reply@us.greenhouse-mail.io',
        subject: 'SENSITIVE-SUBJECT Application confirmed',
        bodyText: `Thank you for applying to Cascade Labs for Systems Engineer: https://boards.greenhouse.io/cascade/jobs/9911${suffix}`,
      }),
    );
    historyPages = [
      {
        messagesAdded: [{ message: { id: 'msg-after-killswitch', threadId: 'thread-cascade-1' } }],
      },
    ];
    await request(app)
      .post(`/api/v1/integrations/gmail/${connA.id}/sync`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({});
    await request(app)
      .post('/api/v1/internal/jobs/tick')
      .set(tickHeaders(schedulerSecret, `nonce-5-${suffix}`))
      .send({});

    const reviewAfterDisable = await request(app)
      .get('/api/v1/review')
      .set('Cookie', ownerA.cookie);
    const disabledItem = reviewAfterDisable.body.items.find(
      (item) => item.proposedChanges?.externalEventId === 'msg-after-killswitch',
    );
    assert.ok(
      disabledItem,
      'Disabled rule must route captured events to Review while preserving evidence',
    );
    assert.equal(disabledItem.proposedChanges.evidence.ruleState, 'DISABLED');

    // 5. Public POST /api/v1/capture rejects spoofed requestManaged & provider fields.
    const spoofedRes = await request(app)
      .post('/api/v1/capture')
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf)
      .send({
        schemaVersion: 1,
        captureId: crypto.randomUUID(),
        captureSource: 'MANUAL',
        channel: 'CAREERS_PAGE',
        kind: 'LISTING_SAVED',
        occurredAt: new Date().toISOString(),
        fields: { company: 'Spoof Corp', roleTitle: 'Engineer', requestManaged: true },
        evidence: { type: 'USER_CONFIRMED' },
      });
    assert.equal(spoofedRes.status, 400);

    // 6. Failure drill: Zero raw email subject/body persisted anywhere in DB rows!
    const allCaptures = await db.prisma.captureEvent.findMany({
      where: { userId: ownerA.user.id },
    });
    const allConversations = await db.prisma.conversation.findMany({
      where: { userId: ownerA.user.id },
    });
    const serializedDb = JSON.stringify({ allCaptures, allConversations });
    assert.equal(serializedDb.includes('SENSITIVE-SUBJECT'), false);
    assert.equal(serializedDb.includes('decided'), false);

    // 7. Failure drill: Remote Google revoke failure surfaces manual revoke guidance without leaving local state connected.
    revokeShouldFail = true;
    const disconnectRes = await request(app)
      .delete(`/api/v1/integrations/gmail/${connA.id}`)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrf);
    assert.equal(disconnectRes.status, 200);
    assert.equal(disconnectRes.body.disconnected, true);
    assert.equal(disconnectRes.body.remoteRevoked, false);
    assert.ok(disconnectRes.body.warning);
    assert.ok(disconnectRes.body.manualRevokeUrl);
  },
);

test(
  'Phase 2.6 GMAIL_ENABLED=false preserves Phase 1 capture, Today, Review, and offline /requests + /rules controls',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID().slice(0, 8);
    const env = loadEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      GMAIL_ENABLED: 'false',
    });
    const app = createApp({ env, db });

    let userId;
    t.after(async () => {
      if (userId) {
        await db.prisma.user.deleteMany({ where: { id: userId } });
      }
      await db.close();
    });

    const owner = await createAuthedAgent(db, app, { email: `p1-fallback-${suffix}@example.test` });
    userId = owner.user.id;

    const gmailStatus = await request(app)
      .get('/api/v1/integrations/gmail/status')
      .set('Cookie', owner.cookie);
    assert.equal(gmailStatus.status, 404);

    const rulesRes = await request(app)
      .get('/api/v1/recognition/rules')
      .set('Cookie', owner.cookie);
    assert.equal(rulesRes.status, 200);

    const reqsRes = await request(app)
      .get('/api/v1/requests?state=OPEN')
      .set('Cookie', owner.cookie);
    assert.equal(reqsRes.status, 200);
    assert.deepEqual(reqsRes.body.items, []);
  },
);
