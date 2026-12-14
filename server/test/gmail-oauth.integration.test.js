import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createSecretBox, generateOpaqueToken, hashToken } from '../src/shared/crypto.js';
import { createDb } from '../src/shared/db.js';
import { createGmailOAuthClient } from '../src/modules/integrations/gmail/gmail.client.js';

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

test('Phase 2.2 Gmail OAuth connect, callback, status, sync, disconnect, and revocation isolation pass against Neon', { skip: !hasDb && 'DATABASE_URL not set' }, async (t) => {
  const db = createDb({ connectionString: process.env.DATABASE_URL });
  const tokenKey = crypto.randomBytes(32).toString('hex');
  const suffix = crypto.randomUUID().slice(0, 8);
  const emailA = `test-2.2-a-${suffix}@example.test`;
  const emailB = `test-2.2-b-${suffix}@example.test`;
  const mailboxA = `gmail-a-${suffix}@gmail.test`;
  const mailboxOther = `gmail-other-${suffix}@gmail.test`;
  const password = 'StrongTestPassword!123';
  const inviteIds = [];
  const userIds = [];

  // Mock Google OAuth/Gmail endpoints cleanly via createGmailOAuthClient({ fetchImpl }).
  let mockExchange = () => ({
    status: 200,
    body: { access_token: 'ya29.mock-access', refresh_token: '1//0g-mock-refresh-1', expires_in: 3600 },
  });
  let mockProfile = () => ({
    status: 200,
    body: { emailAddress: mailboxA, historyId: '1234567890123' },
  });
  let mockRevoke = async () => ({ status: 200, body: {} });
  const revokedTokens = [];
  const exchangeRequests = [];

  const gmailClient = createGmailOAuthClient({
    fetchImpl: async (url, options = {}) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        const params = new URLSearchParams(options.body);
        exchangeRequests.push({
          code: params.get('code'),
          codeVerifier: params.get('code_verifier'),
          redirectUri: params.get('redirect_uri'),
        });
        const res = mockExchange(params);
        return {
          ok: res.status >= 200 && res.status < 300,
          status: res.status,
          json: async () => res.body,
        };
      }

      if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/profile') {
        const res = mockProfile();
        return {
          ok: res.status >= 200 && res.status < 300,
          status: res.status,
          json: async () => res.body,
        };
      }

      if (url === 'https://oauth2.googleapis.com/revoke') {
        const params = new URLSearchParams(options.body);
        revokedTokens.push(params.get('token'));
        const res = await mockRevoke(params.get('token'));
        return {
          ok: res.status >= 200 && res.status < 300,
          status: res.status,
          json: async () => res.body,
        };
      }

      throw new Error(`Unexpected external fetch call: ${url}`);
    },
  });

  const baseEnv = {
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    APP_ORIGIN: 'http://localhost:5173',
  };
  const disabledApp = createApp({
    env: loadEnv({ ...baseEnv, GMAIL_ENABLED: 'false' }),
    db,
  });
  const env = loadEnv({
    ...baseEnv,
    GMAIL_ENABLED: 'true',
    GOOGLE_CLIENT_ID: 'mock-google-client-id',
    GOOGLE_CLIENT_SECRET: 'mock-google-client-secret',
    GOOGLE_REDIRECT_URI: 'http://localhost:3000/api/v1/integrations/gmail/callback',
    TOKEN_ENCRYPTION_KEY: tokenKey,
    TOKEN_KEY_VERSION: '1',
  });
  const app = createApp({ env, db, gmailClient });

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

    return {
      user: res.body.user,
      cookieHeader: `hireorbit_session=${cookies.get('hireorbit_session')}; hireorbit_csrf=${cookies.get('hireorbit_csrf')}`,
      csrf: cookies.get('hireorbit_csrf'),
    };
  }

  const ownerA = await acceptInvite(emailA);
  const ownerB = await acceptInvite(emailB);

  // 1. GMAIL_ENABLED=false disables Gmail endpoints while keeping Phase 1 and coverage intact.
  const disabledStatus = await request(disabledApp)
    .get('/api/v1/integrations/gmail/status')
    .set('Cookie', ownerA.cookieHeader);
  assert.equal(disabledStatus.status, 404);

  const disabledCoverage = await request(disabledApp)
    .get('/api/v1/coverage')
    .set('Cookie', ownerA.cookieHeader);
  assert.equal(disabledCoverage.status, 200);
  assert.equal(disabledCoverage.body.sources.find((s) => s.source === 'GMAIL').capability, 'DISABLED');

  // 2. Connect initiates PKCE + state + plain consent disclosure.
  const startConnect = async (owner, body = {}) => {
    const res = await request(app)
      .post('/api/v1/integrations/gmail/connect')
      .set('Cookie', owner.cookieHeader)
      .set('X-CSRF-Token', owner.csrf)
      .send(body);

    assert.equal(res.status, 200);
    const authUrl = new URL(res.body.authUrl);
    assert.equal(authUrl.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly');
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authUrl.searchParams.get('access_type'), 'offline');
    assert.match(res.body.disclosure.permissionsSummary, /gmail\.readonly/);
    assert.match(res.body.disclosure.disconnectAndTestingMode, /7 days/);

    return {
      attemptId: res.body.attemptId,
      state: authUrl.searchParams.get('state'),
      authUrl,
    };
  };

  const firstAttempt = await startConnect(ownerA);

  // Cross-user callback rejects without consuming ownerA's valid attempt.
  const crossUserCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerB.cookieHeader)
    .query({ state: firstAttempt.state, code: 'auth-code-1' });
  assert.equal(crossUserCb.status, 403);
  assert.equal(crossUserCb.body.error.code, 'OAUTH_SESSION_MISMATCH');

  // Happy path callback succeeds, redirects without tokens/state, and encrypts refresh token.
  const okCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: firstAttempt.state, code: 'auth-code-1' });
  assert.equal(okCb.status, 302);
  assert.equal(okCb.headers.location, 'http://localhost:5173/settings/coverage?gmail=connected');
  assert.equal(exchangeRequests.length, 1);
  assert.ok(exchangeRequests[0].codeVerifier.length >= 40);

  // Replay of already-consumed state fails cleanly.
  const replayCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: firstAttempt.state, code: 'auth-code-1' });
  assert.equal(replayCb.status, 409);
  assert.equal(replayCb.body.error.code, 'OAUTH_STATE_REPLAYED');

  // Status & Coverage expose connection health without tokens, plus Testing-mode expiry warning near 7 days.
  const statusRes = await request(app)
    .get('/api/v1/integrations/gmail/status')
    .set('Cookie', ownerA.cookieHeader);
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.body.connections.length, 1);
  const conn = statusRes.body.connections[0];
  assert.equal(conn.externalAccountKey, mailboxA);
  assert.equal(conn.status, 'CONNECTED');
  assert.equal(conn.expiryWarning, false);
  assert.equal(conn.gmailConnection.encryptedRefreshToken, undefined);

  const storedGmail = await db.prisma.gmailConnection.findUnique({ where: { connectionId: conn.id } });
  const secretBox = createSecretBox({ key: tokenKey, keyVersion: 1 });
  assert.equal(
    secretBox.decrypt({
      ciphertext: storedGmail.encryptedRefreshToken,
      purpose: 'gmail_refresh_token',
      context: { userId: ownerA.user.id, connectionId: conn.id },
    }),
    '1//0g-mock-refresh-1',
  );

  // Cross-user claim on mailboxA is rejected even after valid OAuth exchange.
  const otherOwnerAttempt = await startConnect(ownerB);
  const overlapCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerB.cookieHeader)
    .query({ state: otherOwnerAttempt.state, code: 'auth-code-overlap' });
  assert.equal(overlapCb.status, 409);
  assert.equal(overlapCb.body.error.code, 'GMAIL_ACCOUNT_IN_USE');

  // Expired, mismatched redirect, denied consent, and missing refresh token fail cleanly & require fresh connect.
  const expiredAttempt = await startConnect(ownerA);
  await db.prisma.oAuthAttempt.update({
    where: { id: expiredAttempt.attemptId },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  const expiredCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: expiredAttempt.state, code: 'auth-code-exp' });
  assert.equal(expiredCb.status, 422);
  assert.equal(expiredCb.body.error.code, 'OAUTH_STATE_EXPIRED');

  const deniedAttempt = await startConnect(ownerA);
  const deniedCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: deniedAttempt.state, error: 'access_denied' });
  assert.equal(deniedCb.status, 302);
  assert.equal(deniedCb.headers.location, 'http://localhost:5173/settings/coverage?gmail=error&reason=OAUTH_ACCESS_DENIED');

  const noRefreshAttempt = await startConnect(ownerA);
  mockExchange = () => ({ status: 200, body: { access_token: 'ya29.only-access', expires_in: 3600 } });
  const noRefreshCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: noRefreshAttempt.state, code: 'auth-code-norefresh' });
  assert.equal(noRefreshCb.status, 302);
  assert.equal(noRefreshCb.headers.location, 'http://localhost:5173/settings/coverage?gmail=error&reason=MISSING_REFRESH_TOKEN');
  // Consumed failed attempt cannot be replayed.
  const retryAfterFail = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: noRefreshAttempt.state, code: 'auth-code-norefresh' });
  assert.equal(retryAfterFail.status, 409);

  // Near-expiry Testing-mode warning shows in status and coverage.
  await db.prisma.integrationConnection.update({
    where: { id: conn.id },
    data: { expiresAt: new Date(Date.now() + 12 * 3600_000) },
  });
  const nearExpiryStatus = await request(app)
    .get('/api/v1/integrations/gmail/status')
    .set('Cookie', ownerA.cookieHeader);
  assert.equal(nearExpiryStatus.body.connections[0].expiryWarning, true);
  const staleCoverage = await request(app)
    .get('/api/v1/coverage')
    .set('Cookie', ownerA.cookieHeader);
  assert.equal(staleCoverage.body.sources.find((s) => s.source === 'GMAIL').health, 'STALE');

  // Manual sync endpoint increments requestedGeneration and rejects other owner.
  const syncOther = await request(app)
    .post(`/api/v1/integrations/gmail/${conn.id}/sync`)
    .set('Cookie', ownerB.cookieHeader)
    .set('X-CSRF-Token', ownerB.csrf)
    .send({});
  assert.equal(syncOther.status, 404);

  const syncOk = await request(app)
    .post(`/api/v1/integrations/gmail/${conn.id}/sync`)
    .set('Cookie', ownerA.cookieHeader)
    .set('X-CSRF-Token', ownerA.csrf)
    .send({});
  assert.equal(syncOk.status, 202);
  assert.equal(syncOk.body.requestedGeneration, 2);

  // Disconnect handles provider revocation failure while wiping local credentials + fencing stale reconnects.
  mockRevoke = async () => ({ status: 500, body: {} });
  const disconnectFail = await request(app)
    .delete(`/api/v1/integrations/gmail/${conn.id}`)
    .set('Cookie', ownerA.cookieHeader)
    .set('X-CSRF-Token', ownerA.csrf);
  assert.equal(disconnectFail.status, 200);
  assert.equal(disconnectFail.body.disconnected, true);
  assert.equal(disconnectFail.body.remoteRevoked, false);
  assert.equal(disconnectFail.body.remoteRevokeStatus, 'FAILED');
  assert.match(disconnectFail.body.warning, /remote token revocation failed/);

  const wipedRow = await db.prisma.gmailConnection.findUnique({ where: { connectionId: conn.id } });
  assert.equal(wipedRow.encryptedRefreshToken, null);
  assert.equal(wipedRow.syncGeneration, 2);

  // Targeted reconnect rejects account reassignment and stale disconnect generation races.
  mockExchange = () => ({
    status: 200,
    body: { access_token: 'ya29.mock-access-2', refresh_token: '1//0g-mock-refresh-2', expires_in: 3600 },
  });
  const staleTargetAttempt = await startConnect(ownerA, { connectionId: conn.id });
  await db.prisma.integrationConnection.update({
    where: { id: conn.id },
    data: { generation: { increment: 1 } },
  });
  const staleReconnectCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: staleTargetAttempt.state, code: 'auth-code-stale' });
  assert.equal(staleReconnectCb.status, 409);
  assert.equal(staleReconnectCb.body.error.code, 'STALE_CONNECTION_GENERATION');

  const wrongMailboxAttempt = await startConnect(ownerA, { connectionId: conn.id });
  mockProfile = () => ({ status: 200, body: { emailAddress: mailboxOther, historyId: '5555' } });
  const mismatchCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: wrongMailboxAttempt.state, code: 'auth-code-mismatch' });
  assert.equal(mismatchCb.status, 409);
  assert.equal(mismatchCb.body.error.code, 'GMAIL_ACCOUNT_MISMATCH');

  // Reconnect with matching account succeeds; disconnect with remote revoke 200 clears error and revokes token.
  mockProfile = () => ({ status: 200, body: { emailAddress: mailboxA, historyId: '1234567890123' } });
  const reconnectAttempt = await startConnect(ownerA, { connectionId: conn.id });
  const reconnectCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: reconnectAttempt.state, code: 'auth-code-reconnect' });
  assert.equal(reconnectCb.status, 302);
  assert.equal(reconnectCb.headers.location, 'http://localhost:5173/settings/coverage?gmail=connected');

  // Simulate concurrent reconnect landing while a slow remote revocation is still awaiting Google HTTP.
  let releaseSlowRevoke;
  let disconnectSettled = false;
  mockRevoke = () =>
    new Promise((resolve) => {
      releaseSlowRevoke = () => resolve({ status: 500, body: {} });
    });

  const slowDisconnectPromise = request(app)
    .delete(`/api/v1/integrations/gmail/${conn.id}`)
    .set('Cookie', ownerA.cookieHeader)
    .set('X-CSRF-Token', ownerA.csrf)
    .then((res) => {
      disconnectSettled = true;
      return res;
    });

  const waitDeadline = Date.now() + 10_000;
  while (!releaseSlowRevoke && !disconnectSettled && Date.now() < waitDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(releaseSlowRevoke, 'Expected slow revoke hook to be entered before disconnect settled');

  // While revoke is in flight, reconnect again with a fresh valid connect attempt.
  const raceAttempt = await startConnect(ownerA, { connectionId: conn.id });
  mockExchange = () => ({
    status: 200,
    body: { access_token: 'ya29.mock-access-3', refresh_token: '1//0g-mock-refresh-3', expires_in: 3600 },
  });
  const raceReconnectCb = await request(app)
    .get('/api/v1/integrations/gmail/callback')
    .set('Cookie', ownerA.cookieHeader)
    .query({ state: raceAttempt.state, code: 'auth-code-race' });
  assert.equal(raceReconnectCb.status, 302);

  releaseSlowRevoke();
  const slowDisconnectRes = await slowDisconnectPromise;
  assert.equal(slowDisconnectRes.status, 200);

  // Stale remote revocation result must NOT overwrite the newly reconnected active connection.
  const afterRaceConn = await db.prisma.integrationConnection.findUnique({ where: { id: conn.id } });
  assert.equal(afterRaceConn.status, 'CONNECTED');
  assert.equal(afterRaceConn.remoteRevokeStatus, 'NOT_APPLICABLE');

  // Account deletion while connected also revokes token remotely via injected hook and wipes user cleanly.
  mockRevoke = async () => ({ status: 200, body: {} });
  const revokeCountBeforeDelete = revokedTokens.length;
  const deleteAccountRes = await request(app)
    .delete('/api/v1/account')
    .set('Cookie', ownerA.cookieHeader)
    .set('X-CSRF-Token', ownerA.csrf)
    .send({ password });
  assert.equal(deleteAccountRes.status, 200);
  assert.equal(deleteAccountRes.body.deleted, true);
  assert.equal(deleteAccountRes.body.providerRevocation.revoked, 1);
  assert.equal(revokedTokens.length, revokeCountBeforeDelete + 1);
  assert.equal(revokedTokens[revokedTokens.length - 1], '1//0g-mock-refresh-3');
});
