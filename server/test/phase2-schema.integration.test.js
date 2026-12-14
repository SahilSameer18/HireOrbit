import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createAccountService } from '../src/modules/auth/account.service.js';
import { encryptSecret, generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';
import { computeOAuthAttemptExpiry, computeReceiptExpiry, purgeExpiredOperationalState } from '../src/shared/retention.js';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('REQUIRE_DB_TESTS=1 requires DATABASE_URL; integration tests must not be skipped');
}

function extractCookies(setCookieHeaders = []) {
  const map = new Map();

  for (const raw of setCookieHeaders) {
    const [pair] = raw.split(';');
    const eqIdx = pair.indexOf('=');

    if (eqIdx > 0) {
      map.set(pair.slice(0, eqIdx), pair.slice(eqIdx + 1));
    }
  }

  return map;
}

test('Phase 2.1 schema, retention, causal keys, token-free exports, and fenced account deletion pass against Neon', { skip: !hasDb && 'DATABASE_URL not set' }, async (t) => {
  const db = createDb({ connectionString: process.env.DATABASE_URL });
  const env = loadEnv({ ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  const app = createApp({ env, db });
  const key = crypto.randomBytes(32).toString('hex');
  const suffix = crypto.randomUUID().slice(0, 8);
  const emailA = `test-2.1-a-${suffix}@example.test`;
  const emailB = `test-2.1-b-${suffix}@example.test`;
  const password = 'StrongTestPassword!123';
  const inviteIds = [];
  const userIds = [];

  t.after(async () => {
    await db.prisma.job.deleteMany({ where: { userId: { in: userIds } } });
    await db.prisma.recognitionRule.deleteMany({ where: { ownerScope: { in: userIds } } });
    await db.prisma.invite.deleteMany({ where: { id: { in: inviteIds } } });
    await db.prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await db.close();
  });

  async function acceptInvite(email) {
    const token = generateOpaqueToken(24);
    const invite = await db.prisma.invite.create({
      data: {
        tokenHash: hashToken(token),
        allowedEmail: email,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    inviteIds.push(invite.id);

    const res = await request(app)
      .post('/api/v1/auth/invite/accept')
      .send({ token, email, password });

    assert.equal(res.status, 201);
    userIds.push(res.body.user.id);
    const cookies = extractCookies(res.headers['set-cookie']);
    const sessionRow = await db.prisma.session.findFirst({
      where: { userId: res.body.user.id, revokedAt: null },
      select: { id: true },
    });

    return {
      user: res.body.user,
      sessionId: sessionRow.id,
      cookieHeader: `hireorbit_session=${cookies.get('hireorbit_session')}; hireorbit_csrf=${cookies.get('hireorbit_csrf')}`,
      csrf: cookies.get('hireorbit_csrf'),
    };
  }

  const ownerA = await acceptInvite(emailA);
  const ownerB = await acceptInvite(emailB);

  const connA = await db.prisma.integrationConnection.create({
    data: {
      userId: ownerA.user.id,
      kind: 'GMAIL',
      externalAccountKey: `mailbox-a-${suffix}@gmail.test`,
      status: 'CONNECTED',
      coverageStart: new Date(Date.now() - 14 * 86_400_000),
    },
  });

  const encryptedRefreshTokenA = encryptSecret({
    plaintext: '1//0g-secret-refresh-a',
    purpose: 'gmail_refresh_token',
    context: { userId: ownerA.user.id, connectionId: connA.id },
    key,
    keyVersion: 1,
  });

  await db.prisma.gmailConnection.create({
    data: {
      connectionId: connA.id,
      userId: ownerA.user.id,
      encryptedRefreshToken: encryptedRefreshTokenA,
      keyVersion: 1,
      historyId: '987654321098765',
    },
  });

  const connB = await db.prisma.integrationConnection.create({
    data: {
      userId: ownerB.user.id,
      kind: 'GMAIL',
      externalAccountKey: `mailbox-b-${suffix}@gmail.test`,
      status: 'CONNECTED',
    },
  });

  // Cross-user unique claim guard prevents two non-disconnected owners from sharing one mailbox.
  await assert.rejects(
    db.prisma.integrationConnection.create({
      data: {
        userId: ownerB.user.id,
        kind: 'GMAIL',
        externalAccountKey: connA.externalAccountKey,
        status: 'CONNECTED',
      },
    }),
    /Unique constraint|23505/,
  );

  // OAuthAttempt requires session ownership and keeps encrypted PKCE ciphertext opaque.
  const attemptA = await db.prisma.oAuthAttempt.create({
    data: {
      id: `att_${suffix}`,
      userId: ownerA.user.id,
      sessionId: ownerA.sessionId,
      stateHash: hashToken(`state-${suffix}`),
      encryptedPkceVerifier: encryptSecret({
        plaintext: 'verifier-secret-value',
        purpose: 'oauth_pkce_verifier',
        context: { userId: ownerA.user.id, attemptId: `att_${suffix}` },
        key,
        keyVersion: 1,
      }),
      redirectUri: 'http://localhost:3000/api/v1/integrations/gmail/callback',
      expiresAt: computeOAuthAttemptExpiry(),
    },
  });

  await assert.rejects(
    db.prisma.oAuthAttempt.create({
      data: {
        userId: ownerB.user.id,
        sessionId: ownerA.sessionId,
        stateHash: hashToken(`wrong-session-${suffix}`),
        redirectUri: 'http://localhost:3000/api/v1/integrations/gmail/callback',
        expiresAt: computeOAuthAttemptExpiry(),
      },
    }),
    /Foreign key|23503/,
  );

  // Conversations, multi-role threads, nullable-application requests, causal uniqueness, and ActionTask linkage.
  const appA = await db.prisma.application.create({
    data: {
      userId: ownerA.user.id,
      company: 'Acme Corp',
      companyKey: 'acme',
      roleTitle: 'Backend Engineer',
      roleKey: 'backend engineer',
    },
  });

  const convA = await db.prisma.conversation.create({
    data: {
      userId: ownerA.user.id,
      connectionId: connA.id,
      externalThreadId: `thread-a-${suffix}`,
      lastMessageAt: new Date(),
    },
  });

  await db.prisma.applicationThread.create({
    data: {
      userId: ownerA.user.id,
      applicationId: appA.id,
      conversationId: convA.id,
      associationState: 'CONFIRMED',
    },
  });

  // Same category (REPLY_REQUIRED) twice in one message stays distinct via requestKey; nullable applicationId allowed.
  const reqReplyAvailability = await db.prisma.conversationRequest.create({
    data: {
      userId: ownerA.user.id,
      conversationId: convA.id,
      applicationId: null,
      requestKind: 'REPLY_REQUIRED',
      originEventId: `msg-${suffix}-1`,
      requestKey: 'reply:availability',
      dueDate: new Date('2026-12-20T00:00:00Z'),
    },
  });

  const reqReplySalary = await db.prisma.conversationRequest.create({
    data: {
      userId: ownerA.user.id,
      conversationId: convA.id,
      applicationId: appA.id,
      requestKind: 'REPLY_REQUIRED',
      originEventId: `msg-${suffix}-1`,
      requestKey: 'reply:compensation',
    },
  });

  assert.equal(reqReplyAvailability.applicationId, null);
  assert.notEqual(reqReplyAvailability.id, reqReplySalary.id);

  await assert.rejects(
    db.prisma.conversationRequest.create({
      data: {
        userId: ownerA.user.id,
        conversationId: convA.id,
        requestKind: 'REPLY_REQUIRED',
        originEventId: `msg-${suffix}-1`,
        requestKey: 'reply:availability',
      },
    }),
    /Unique constraint|23505/,
  );

  // ActionTask links cleanly to owner's ConversationRequest and blocks cross-owner linking.
  const linkedTaskA = await db.prisma.actionTask.create({
    data: {
      userId: ownerA.user.id,
      applicationId: null,
      conversationRequestId: reqReplyAvailability.id,
      type: 'REPLY_REQUIRED',
      logicalKey: `req:${reqReplyAvailability.id}`,
      title: 'Confirm interview availability',
      policyKey: 'CONVERSATION_REQUEST',
    },
  });

  await assert.rejects(
    db.prisma.actionTask.create({
      data: {
        userId: ownerB.user.id,
        conversationRequestId: reqReplyAvailability.id,
        type: 'REPLY_REQUIRED',
        logicalKey: `req:cross-${reqReplyAvailability.id}`,
        title: 'Cross owner link',
        policyKey: 'CONVERSATION_REQUEST',
      },
    }),
    /Foreign key|23503/,
  );

  await db.prisma.automationPreference.create({
    data: {
      userId: ownerA.user.id,
      ruleKey: 'confirmation-v1',
      enabled: false,
    },
  });

  // Retention purge removes expired OAuth/audit rows and expired receipts while keeping active tombstones and open requests/tasks.
  await db.prisma.oAuthAttempt.update({
    where: { id: attemptA.id },
    data: { consumedAt: new Date(Date.now() - 1000) },
  });
  await db.prisma.auditLog.create({
    data: {
      userId: ownerA.user.id,
      entityType: 'Application',
      entityId: appA.id,
      action: 'UPDATE',
      expectedVersion: 1,
      expiresAt: new Date(Date.now() - 1000),
    },
  });
  await db.prisma.sourceReceipt.createMany({
    data: [
      {
        userId: ownerA.user.id,
        sourceKey: `GMAIL:${connA.id}`,
        externalEventKey: 'msg-active',
        disposition: 'COMMITTED',
        expiryAt: computeReceiptExpiry(),
      },
      {
        userId: ownerA.user.id,
        sourceKey: `GMAIL:${connA.id}`,
        externalEventKey: 'msg-expired',
        disposition: 'IGNORED',
        expiryAt: new Date(Date.now() - 1000),
      },
    ],
  });

  const purgeSummary = await purgeExpiredOperationalState(db, { userId: ownerA.user.id });
  assert.equal(purgeSummary.oauthAttemptsDeleted, 1);
  assert.equal(purgeSummary.auditsDeleted, 1);
  assert.equal(purgeSummary.receiptsDeleted, 1);

  assert.ok(await db.prisma.sourceReceipt.findFirst({ where: { userId: ownerA.user.id, externalEventKey: 'msg-active' } }));
  assert.ok(await db.prisma.conversationRequest.findUnique({ where: { id: reqReplyAvailability.id } }));
  assert.ok(await db.prisma.actionTask.findUnique({ where: { id: linkedTaskA.id } }));

  // Re-insert an unconsumed OAuthAttempt so export exclusion of active attempts is verified too.
  await db.prisma.oAuthAttempt.create({
    data: {
      id: `att_active_${suffix}`,
      userId: ownerA.user.id,
      sessionId: ownerA.sessionId,
      stateHash: hashToken(`state-active-${suffix}`),
      encryptedPkceVerifier: 'v1:placeholder:cipher:tag',
      redirectUri: 'http://localhost:3000/api/v1/integrations/gmail/callback',
      expiresAt: computeOAuthAttemptExpiry(),
    },
  });

  // Export includes allowlisted Phase 2 metadata and excludes all tokens, PKCE secrets, and state hashes.
  const exported = await request(app)
    .get('/api/v1/account/export')
    .set('Cookie', ownerA.cookieHeader);

  assert.equal(exported.status, 200);
  const exportedJson = JSON.stringify(exported.body);
  assert.ok(!exportedJson.includes(encryptedRefreshTokenA));
  assert.ok(!exportedJson.includes('v1:placeholder:cipher:tag'));
  assert.equal(exported.body.oAuthAttempt, undefined);
  assert.equal(exported.body.integrationConnection.length, 1);
  assert.equal(exported.body.gmailConnection.length, 1);
  assert.equal(exported.body.gmailConnection[0].encryptedRefreshToken, undefined);
  assert.equal(exported.body.conversationRequest.length, 2);
  assert.equal(exported.body.automationPreference.length, 1);

  // Account deletion rejects when an active sync lease is in flight, then cascades and discloses remote revocation failure cleanly.
  const leasedJob = await db.prisma.job.create({
    data: {
      type: 'GMAIL_SYNC',
      userId: ownerA.user.id,
      connectionId: connA.id,
      state: 'LEASED',
      leaseUntil: new Date(Date.now() + 60_000),
    },
  });

  let revokeCalls = 0;
  const accountSvcWithRevokeFailure = createAccountService({
    db,
    revokeProviderTokens: async (target) => {
      revokeCalls += 1;
      assert.equal(target.encryptedRefreshToken, encryptedRefreshTokenA);
      // Verify the user row is already committed/gone before external revocation executes.
      const userStillExists = await db.prisma.user.findUnique({ where: { id: ownerA.user.id } });
      assert.equal(userStillExists, null);
      throw new Error('provider network timeout');
    },
  });

  await assert.rejects(
    accountSvcWithRevokeFailure.deleteAccount({
      userId: ownerA.user.id,
      sessionId: ownerA.sessionId,
      password,
    }),
    (err) => err.status === 409,
  );

  await db.prisma.job.update({
    where: { id: leasedJob.id },
    data: { state: 'SUCCEEDED', leaseUntil: new Date(Date.now() - 1000) },
  });

  const deleteResult = await accountSvcWithRevokeFailure.deleteAccount({
    userId: ownerA.user.id,
    sessionId: ownerA.sessionId,
    password,
  });

  assert.equal(deleteResult.deleted, true);
  assert.equal(revokeCalls, 1);
  assert.equal(deleteResult.providerRevocation.attempted, 1);
  assert.equal(deleteResult.providerRevocation.revoked, 0);
  assert.equal(deleteResult.providerRevocation.failed, 1);
  assert.match(deleteResult.providerRevocation.warning, /remote provider revocation/);

  assert.equal(await db.prisma.user.findUnique({ where: { id: ownerA.user.id } }), null);
  assert.equal(await db.prisma.integrationConnection.count({ where: { userId: ownerA.user.id } }), 0);
  assert.equal(await db.prisma.gmailConnection.count({ where: { userId: ownerA.user.id } }), 0);
  assert.equal(await db.prisma.oAuthAttempt.count({ where: { userId: ownerA.user.id } }), 0);
  assert.equal(await db.prisma.conversation.count({ where: { userId: ownerA.user.id } }), 0);
  assert.equal(await db.prisma.conversationRequest.count({ where: { userId: ownerA.user.id } }), 0);
  assert.equal(await db.prisma.actionTask.count({ where: { userId: ownerA.user.id } }), 0);

  // Owner B stays untouched.
  assert.ok(await db.prisma.integrationConnection.findUnique({ where: { id: connB.id } }));
});
