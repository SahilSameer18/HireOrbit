import crypto from 'node:crypto';

import { generateOpaqueToken, hashToken } from '../../../shared/crypto.js';
import { computeOAuthAttemptExpiry } from '../../../shared/retention.js';
import { withOwnerTransaction } from '../../../shared/transaction.js';
import { enqueueCoalescedSyncJob } from './gmail.queue.js';
import {
  assertOwned,
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
} from '../../../utils/errors.js';
import { buildPkceChallenge } from './gmail.client.js';

export const TESTING_MODE_EXPIRY_DAYS = 7;
export const EXPIRY_WARNING_HOURS = 48;
export const INITIAL_BACKFILL_DAYS = 14;
export const MANUAL_GOOGLE_REVOKE_URL = 'https://myaccount.google.com/permissions';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Return plain-language consent, retention, and Testing-mode disclosures for Gmail OAuth.
 */
export function buildConsentDisclosure() {
  return {
    scope: 'gmail.readonly',
    permissionsSummary:
      'Google gmail.readonly technically allows reading messages in the connected mailbox. Search queries narrow what HireOrbit fetches, not the underlying OAuth grant.',
    processingAndRetention:
      'HireOrbit extracts job-tracking fields transiently in memory, never stores raw email bodies or snippets, and keeps bounded dedup receipts (90 days) plus minimal event and thread metadata.',
    operatorAccess:
      'The server operator controls the application and its encryption keys and can technically access connected mail. Connect only an account you trust this deployment to process.',
    disconnectAndTestingMode:
      'Disconnect anytime in Settings to wipe stored credentials and stop sync. While this project runs in Google OAuth Testing mode, authorizations expire roughly every 7 days and require reconnecting inside HireOrbit.',
  };
}

/**
 * Derive expiry warning metadata for Testing-mode tokens approaching or past their expiration.
 */
function buildExpiryStatus(expiresAt, now) {
  if (!expiresAt) {
    return { expiryWarning: false, expired: false, hoursUntilExpiry: null };
  }

  const remainingMs = expiresAt.getTime() - now.getTime();
  const hoursUntilExpiry = Math.floor(remainingMs / HOUR_MS);

  return {
    expired: remainingMs <= 0,
    expiryWarning: remainingMs <= EXPIRY_WARNING_HOURS * HOUR_MS,
    hoursUntilExpiry,
  };
}

/**
 * Build owner-isolated Gmail OAuth connect, callback, status, sync, and disconnect operations.
 */
export function createGmailService({ db, env, gmailClient, secretBox, logger = null }) {
  /** Create a short-lived, session-bound PKCE OAuthAttempt and return the consent URL and disclosure. */
  async function initiateConnect({ userId, sessionId, connectionId = null }) {
    const now = new Date();
    const attemptId = crypto.randomUUID();
    const state = generateOpaqueToken(32);
    const stateHash = hashToken(state);
    const codeVerifier = generateOpaqueToken(48);
    const codeChallenge = buildPkceChallenge(codeVerifier);
    const encryptedPkceVerifier = secretBox.encrypt({
      plaintext: codeVerifier,
      purpose: 'oauth_pkce_verifier',
      context: { userId, attemptId },
    });

    await withOwnerTransaction(db, userId, async (tx) => {
      let connectionGeneration = null;

      if (connectionId) {
        const existing = await tx.integrationConnection.findFirst({
          where: { id: connectionId, userId, kind: 'GMAIL' },
          select: { id: true, generation: true },
        });

        assertOwned(existing, 'Gmail connection not found');
        connectionGeneration = existing.generation;
      }

      await tx.oAuthAttempt.create({
        data: {
          id: attemptId,
          userId,
          sessionId,
          kind: 'GMAIL',
          stateHash,
          encryptedPkceVerifier,
          keyVersion: secretBox.keyVersion,
          redirectUri: env.GOOGLE_REDIRECT_URI,
          targetConnectionId: connectionId,
          connectionGeneration,
          expiresAt: computeOAuthAttemptExpiry({ now }),
        },
      });
    });

    const authUrl = gmailClient.buildAuthorizationUrl({
      clientId: env.GOOGLE_CLIENT_ID,
      redirectUri: env.GOOGLE_REDIRECT_URI,
      state,
      codeChallenge,
    });

    return {
      attemptId,
      authUrl,
      disclosure: buildConsentDisclosure(),
    };
  }

  /** Atomically consume an OAuth attempt before executing Google HTTP calls; stale/wrong-owner attempts fail. */
  async function consumeAttempt({ userId, sessionId, state }) {
    if (!state) {
      throw new DomainError('Missing OAuth state parameter', 'OAUTH_STATE_MISSING');
    }

    const stateHash = hashToken(state);
    const now = new Date();

    return db.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw`
        SELECT
          "id", "userId", "sessionId", "kind", "encryptedPkceVerifier",
          "redirectUri", "targetConnectionId", "connectionGeneration", "expiresAt", "consumedAt", "createdAt"
        FROM "OAuthAttempt"
        WHERE "stateHash" = ${stateHash}
        FOR UPDATE
      `;
      const attempt = rows[0];

      if (!attempt) {
        throw new DomainError('Invalid OAuth attempt', 'OAUTH_STATE_INVALID');
      }

      if (attempt.userId !== userId || attempt.sessionId !== sessionId) {
        throw new ForbiddenError(
          'OAuth callback does not match the active session',
          'OAUTH_SESSION_MISMATCH',
        );
      }

      if (attempt.consumedAt) {
        throw new ConflictError('OAuth state was already consumed', 'OAUTH_STATE_REPLAYED');
      }

      // Mark consumed and purge encrypted PKCE verifier before any external provider HTTP request.
      await tx.oAuthAttempt.update({
        where: { id: attempt.id },
        data: { consumedAt: now, encryptedPkceVerifier: null },
      });

      if (new Date(attempt.expiresAt) <= now) {
        throw new DomainError(
          'OAuth attempt expired; start connecting again',
          'OAUTH_STATE_EXPIRED',
        );
      }

      if (attempt.redirectUri !== env.GOOGLE_REDIRECT_URI) {
        throw new DomainError('OAuth redirect URI mismatch', 'OAUTH_REDIRECT_MISMATCH');
      }

      if (!attempt.encryptedPkceVerifier) {
        throw new DomainError('PKCE verifier missing for OAuth attempt', 'OAUTH_PKCE_MISSING');
      }

      return {
        ...attempt,
        codeVerifier: secretBox.decrypt({
          ciphertext: attempt.encryptedPkceVerifier,
          purpose: 'oauth_pkce_verifier',
          context: { userId, attemptId: attempt.id },
        }),
      };
    });
  }

  /** Complete Google OAuth callback: atomic attempt consumption, external token exchange, and fenced persistence. */
  async function handleCallback({ userId, sessionId, query }) {
    const attempt = await consumeAttempt({ userId, sessionId, state: query.state });

    if (query.error) {
      return {
        connected: false,
        errorCode: query.error === 'access_denied' ? 'OAUTH_ACCESS_DENIED' : 'OAUTH_PROVIDER_ERROR',
      };
    }

    if (!query.code) {
      throw new DomainError('Missing authorization code from Google OAuth', 'OAUTH_CODE_MISSING');
    }

    // Execute Google token exchange and profile lookup outside any PostgreSQL lock.
    const tokens = await gmailClient.exchangeCode({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GOOGLE_REDIRECT_URI,
      code: query.code,
      codeVerifier: attempt.codeVerifier,
    });

    if (!tokens.refreshToken) {
      return {
        connected: false,
        errorCode: 'MISSING_REFRESH_TOKEN',
      };
    }

    const profile = await gmailClient.fetchProfile({ accessToken: tokens.accessToken });
    const now = new Date();
    const expiresAt = new Date(now.getTime() + TESTING_MODE_EXPIRY_DAYS * DAY_MS);

    return withOwnerTransaction(db, userId, async (tx) => {
      // Prevent another workspace user from claiming an active mailbox identity.
      const claimedByOther = await tx.integrationConnection.findFirst({
        where: {
          kind: 'GMAIL',
          externalAccountKey: profile.emailAddress,
          userId: { not: userId },
          status: { not: 'DISCONNECTED' },
        },
        select: { id: true },
      });

      if (claimedByOther) {
        throw new ConflictError(
          'This Gmail account is already connected to another workspace',
          'GMAIL_ACCOUNT_IN_USE',
        );
      }

      let existing = null;

      if (attempt.targetConnectionId) {
        existing = await tx.integrationConnection.findFirst({
          where: { id: attempt.targetConnectionId, userId, kind: 'GMAIL' },
          include: { gmailConnection: true },
        });

        if (!existing) {
          throw new NotFoundError('Target Gmail connection not found');
        }

        if (existing.externalAccountKey !== profile.emailAddress) {
          throw new ConflictError(
            'Reconnect must authorize the same Gmail account',
            'GMAIL_ACCOUNT_MISMATCH',
          );
        }

        if (existing.generation !== attempt.connectionGeneration) {
          throw new ConflictError(
            'Connection state changed before authorization finished',
            'STALE_CONNECTION_GENERATION',
          );
        }
      } else {
        existing = await tx.integrationConnection.findUnique({
          where: {
            userId_kind_externalAccountKey: {
              userId,
              kind: 'GMAIL',
              externalAccountKey: profile.emailAddress,
            },
          },
          include: { gmailConnection: true },
        });

        // An untargeted account chooser must not undo a disconnect that happened while Google was open.
        if (existing?.disconnectedAt && existing.disconnectedAt >= new Date(attempt.createdAt)) {
          throw new ConflictError(
            'Connection was disconnected during authorization; start connecting again',
            'STALE_CONNECTION_GENERATION',
          );
        }
      }

      const connectionId = existing?.id || crypto.randomUUID();
      const nextGeneration = existing ? existing.generation + 1 : 1;
      const nextSyncGeneration = existing?.gmailConnection
        ? existing.gmailConnection.syncGeneration + 1
        : 1;
      const nextRequestedGen = (existing?.gmailConnection?.requestedGeneration || 0) + 1;
      const coverageStart =
        existing?.coverageStart || new Date(now.getTime() - INITIAL_BACKFILL_DAYS * DAY_MS);

      const encryptedRefreshToken = secretBox.encrypt({
        plaintext: tokens.refreshToken,
        purpose: 'gmail_refresh_token',
        context: { userId, connectionId },
      });

      await tx.integrationConnection.upsert({
        where: { id: connectionId },
        create: {
          id: connectionId,
          userId,
          kind: 'GMAIL',
          externalAccountKey: profile.emailAddress,
          status: 'CONNECTED',
          generation: nextGeneration,
          lastAttemptAt: now,
          lastErrorCode: null,
          coverageStart,
          expiresAt,
          remoteRevokeStatus: 'NOT_APPLICABLE',
        },
        update: {
          status: 'CONNECTED',
          generation: nextGeneration,
          lastAttemptAt: now,
          lastErrorCode: null,
          disconnectedAt: null,
          remoteRevokeStatus: 'NOT_APPLICABLE',
          remoteRevokedAt: null,
          coverageStart,
          expiresAt,
        },
      });

      await tx.gmailConnection.upsert({
        where: { connectionId },
        create: {
          connectionId,
          userId,
          encryptedRefreshToken,
          keyVersion: secretBox.keyVersion,
          historyId: profile.historyId,
          syncGeneration: nextSyncGeneration,
          requestedGeneration: nextRequestedGen,
          processedGeneration: 0,
        },
        update: {
          encryptedRefreshToken,
          keyVersion: secretBox.keyVersion,
          historyId: existing?.gmailConnection?.historyId || profile.historyId,
          syncGeneration: nextSyncGeneration,
          requestedGeneration: nextRequestedGen,
        },
      });

      // Coalesce an initial sync job so background/manual sync can start without dropping wake-ups.
      await enqueueCoalescedSyncJob(tx, {
        userId,
        connectionId,
        syncGeneration: nextSyncGeneration,
        now,
      });

      return {
        connected: true,
        connectionId,
        externalAccountKey: profile.emailAddress,
        generation: nextGeneration,
        expiresAt,
      };
    });
  }

  /** Return owner-scoped Gmail connection health, Testing-mode expiry warnings, and open gaps without tokens. */
  async function getStatus({ userId, now = new Date() }) {
    const connections = await db.prisma.integrationConnection.findMany({
      where: { userId, kind: 'GMAIL' },
      orderBy: [{ createdAt: 'asc' }],
      select: {
        id: true,
        externalAccountKey: true,
        status: true,
        generation: true,
        lastAttemptAt: true,
        lastSuccessAt: true,
        lastErrorCode: true,
        coverageStart: true,
        expiresAt: true,
        disconnectedAt: true,
        remoteRevokeStatus: true,
        remoteRevokedAt: true,
        gmailConnection: {
          select: {
            historyId: true,
            watchExpiresAt: true,
            syncGeneration: true,
            requestedGeneration: true,
            processedGeneration: true,
          },
        },
      },
    });

    const gaps = await db.prisma.coverageGap.findMany({
      where: { userId, sourceKey: 'GMAIL', state: 'OPEN' },
      orderBy: [{ observedFrom: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        connectionId: true,
        capability: true,
        reason: true,
        state: true,
        observedFrom: true,
        observedUntil: true,
      },
    });

    return {
      enabled: env.GMAIL_ENABLED,
      connections: connections.map((conn) => ({
        ...conn,
        ...buildExpiryStatus(conn.expiresAt, now),
      })),
      gaps,
      manualRevokeUrl: MANUAL_GOOGLE_REVOKE_URL,
      disclosure: buildConsentDisclosure(),
      manualRevokeUrl: MANUAL_GOOGLE_REVOKE_URL,
    };
  }

  /** Persist a coalesced bounded sync request and increment requestedGeneration before returning 202. */
  async function requestSync({ userId, connectionId }) {
    const now = new Date();

    return withOwnerTransaction(db, userId, async (tx) => {
      const connection = await tx.integrationConnection.findFirst({
        where: { id: connectionId, userId, kind: 'GMAIL' },
        include: {
          gmailConnection: {
            select: {
              connectionId: true,
              syncGeneration: true,
              requestedGeneration: true,
            },
          },
        },
      });

      assertOwned(connection, 'Gmail connection not found');

      if (connection.status !== 'CONNECTED' || !connection.gmailConnection) {
        throw new ConflictError(
          'Gmail connection is not active; reconnect required',
          'GMAIL_NOT_CONNECTED',
        );
      }

      const updated = await tx.gmailConnection.update({
        where: { connectionId },
        data: { requestedGeneration: { increment: 1 } },
        select: { syncGeneration: true, requestedGeneration: true },
      });

      await tx.integrationConnection.update({
        where: { id: connectionId },
        data: { lastAttemptAt: now },
      });

      await enqueueCoalescedSyncJob(tx, {
        userId,
        connectionId,
        syncGeneration: updated.syncGeneration,
        now,
      });

      return {
        accepted: true,
        connectionId,
        syncGeneration: updated.syncGeneration,
        requestedGeneration: updated.requestedGeneration,
      };
    });
  }

  /** Locally disconnect, wipe tokens, fence stale jobs, then attempt Google revocation outside DB locks. */
  async function disconnect({ userId, connectionId }) {
    const now = new Date();

    const { disconnectedGeneration, encryptedRefreshToken } = await withOwnerTransaction(
      db,
      userId,
      async (tx) => {
        const connection = await tx.integrationConnection.findFirst({
          where: { id: connectionId, userId, kind: 'GMAIL' },
          include: {
            gmailConnection: {
              select: {
                connectionId: true,
                encryptedRefreshToken: true,
                syncGeneration: true,
              },
            },
          },
        });

        assertOwned(connection, 'Gmail connection not found');

        const nextGeneration = connection.generation + 1;
        const encryptedTokenCopy = connection.gmailConnection?.encryptedRefreshToken || null;

        // Fence attempts still awaiting a callback. Consumed attempts are checked again at persistence.
        await tx.oAuthAttempt.updateMany({
          where: {
            userId,
            kind: 'GMAIL',
            consumedAt: null,
            OR: [{ targetConnectionId: connectionId }, { targetConnectionId: null }],
          },
          data: { consumedAt: now, encryptedPkceVerifier: null },
        });

        await tx.integrationConnection.update({
          where: { id: connectionId },
          data: {
            status: 'DISCONNECTED',
            generation: nextGeneration,
            disconnectedAt: now,
            remoteRevokeStatus: encryptedTokenCopy
              ? 'NOT_APPLICABLE'
              : connection.remoteRevokeStatus,
            lastErrorCode: null,
          },
        });

        if (connection.gmailConnection) {
          await tx.gmailConnection.update({
            where: { connectionId },
            data: {
              encryptedRefreshToken: null,
              syncGeneration: { increment: 1 },
            },
          });
        }

        // Remove non-leased sync jobs so stale queued runs never wake up after disconnect.
        await tx.job.deleteMany({
          where: {
            userId,
            connectionId,
            type: 'GMAIL_SYNC',
            state: { in: ['PENDING', 'FAILED', 'DEAD_LETTER'] },
          },
        });

        return {
          disconnectedGeneration: nextGeneration,
          encryptedRefreshToken: encryptedTokenCopy,
        };
      },
    );

    if (!encryptedRefreshToken) {
      return {
        disconnected: true,
        connectionId,
        remoteRevoked: false,
        remoteRevokeStatus: 'NOT_APPLICABLE',
        manualRevokeUrl: MANUAL_GOOGLE_REVOKE_URL,
      };
    }

    const revokeResult = await revokeEncryptedTokenSafely({
      userId,
      connectionId,
      encryptedRefreshToken,
      secretBox,
      gmailClient,
      logger,
    });

    // Only stamp remote revocation outcome if this disconnect generation is still current.
    await db.prisma.integrationConnection.updateMany({
      where: { id: connectionId, userId, generation: disconnectedGeneration },
      data: {
        remoteRevokeStatus: revokeResult.revoked ? 'REVOKED' : 'FAILED',
        remoteRevokedAt: revokeResult.revoked ? new Date() : null,
        lastErrorCode: revokeResult.revoked ? null : revokeResult.errorCode,
      },
    });

    return {
      disconnected: true,
      connectionId,
      remoteRevoked: revokeResult.revoked,
      remoteRevokeStatus: revokeResult.revoked ? 'REVOKED' : 'FAILED',
      ...(revokeResult.revoked
        ? {}
        : {
            remoteRevokeError: revokeResult.errorCode,
            warning:
              'Disconnected locally, but Google remote token revocation failed. Revoke access directly in your Google Account settings.',
          }),
      manualRevokeUrl: MANUAL_GOOGLE_REVOKE_URL,
    };
  }

  /** Revoke an encrypted Gmail token captured prior to account deletion without writing local state. */
  async function revokeEncryptedTokenForDeletion(target) {
    return revokeEncryptedTokenSafely({
      userId: target.userId,
      connectionId: target.connectionId,
      encryptedRefreshToken: target.encryptedRefreshToken,
      secretBox,
      gmailClient,
      logger,
    });
  }

  return {
    initiateConnect,
    handleCallback,
    getStatus,
    requestSync,
    disconnect,
    revokeEncryptedTokenForDeletion,
  };
}

/** Decrypt and call Google's revoke endpoint safely without throwing unhandled errors or logging tokens. */
async function revokeEncryptedTokenSafely({
  userId,
  connectionId,
  encryptedRefreshToken,
  secretBox,
  gmailClient,
  logger,
}) {
  let rawToken;

  try {
    rawToken = secretBox.decrypt({
      ciphertext: encryptedRefreshToken,
      purpose: 'gmail_refresh_token',
      context: { userId, connectionId },
    });
  } catch {
    logger?.warn(
      { userId, connectionId },
      'Gmail refresh token decryption failed during revocation',
    );
    return { revoked: false, errorCode: 'TOKEN_DECRYPT_FAILED' };
  }

  const outcome = await gmailClient.revokeToken({ token: rawToken });

  if (!outcome.revoked) {
    logger?.warn(
      { userId, connectionId, errorCode: outcome.errorCode },
      'Remote Gmail revocation did not succeed',
    );
  }

  return outcome;
}
