import argon2 from 'argon2';

import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../../utils/errors.js';

const MANUAL_GOOGLE_REVOKE_URL = 'https://myaccount.google.com/permissions';

/** Attempt provider token revocation after account records are gone without retaining credentials locally. */
async function attemptExternalRevocations({ targets, revokeProviderTokens }) {
  if (!targets.length || typeof revokeProviderTokens !== 'function') {
    return {
      attempted: 0,
      revoked: 0,
      failed: 0,
      manualRevokeUrl: MANUAL_GOOGLE_REVOKE_URL,
    };
  }

  let revoked = 0;
  let failed = 0;

  for (const target of targets) {
    try {
      const outcome = await revokeProviderTokens(target);

      if (outcome?.revoked) {
        revoked += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }

  return {
    attempted: targets.length,
    revoked,
    failed,
    ...(failed > 0 ? { warning: 'Local account and tokens were deleted, but remote provider revocation could not be confirmed.' } : {}),
    manualRevokeUrl: MANUAL_GOOGLE_REVOKE_URL,
  };
}

/** Build private snapshot exports and password-confirmed account deletion for the current schema. */
export function createAccountService({ db, revokeProviderTokens = null }) {
  /** Export a consistent owner-only snapshot, deliberately excluding tokens, OAuth state/PKCE, and password hashes. */
  async function exportData({ userId }) {
    return db.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, timezone: true, settings: true, createdAt: true, updatedAt: true },
      });

      if (!user) {
        throw new NotFoundError();
      }

      const data = { schemaVersion: 1, exportedAt: new Date().toISOString(), user };

      // These models all have explicit user ownership and no encrypted token/secret columns.
      const models = [
        'applicationSnapshot',
        'application', 'contact', 'applicationContact', 'touchpoint', 'captureEvent',
        'sourceReceipt', 'applicationEvent', 'companyAlias', 'reviewItem', 'actionTask',
        'notificationOutbox', 'coverageGap', 'botAction', 'auditLog', 'job',
        'conversation', 'applicationThread', 'conversationRequest', 'automationPreference',
      ];

      for (const model of models) {
        data[model] = await tx[model].findMany({ where: { userId } });
      }

      // Installation export intentionally excludes credential hashes and pairing capabilities.
      data.extensionInstallation = await tx.extensionInstallation.findMany({
        where: { userId },
        select: { id: true, name: true, createdAt: true, expiresAt: true, revokedAt: true, lastSeenAt: true },
      });

      data.integrationConnection = await tx.integrationConnection.findMany({
        where: { userId },
        select: {
          id: true,
          userId: true,
          kind: true,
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
          createdAt: true,
          updatedAt: true,
        },
      });
      data.gmailConnection = await tx.gmailConnection.findMany({
        where: { userId },
        select: {
          connectionId: true,
          userId: true,
          keyVersion: true,
          historyId: true,
          watchExpiresAt: true,
          syncGeneration: true,
          requestedGeneration: true,
          processedGeneration: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      // Export Telegram binding lifecycle metadata without exposing pairing capability hashes or external chat tokens.
      data.telegramBinding = await tx.telegramBinding.findMany({
        where: { userId },
        select: {
          id: true,
          connectionId: true,
          userId: true,
          isActive: true,
          pairedAt: true,
          blockedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      data.session = await tx.session.findMany({
        where: { userId },
        select: { id: true, createdAt: true, expiresAt: true, revokedAt: true },
      });
      data.invite = await tx.invite.findMany({
        where: { OR: [{ createdByUserId: userId }, { allowedEmail: user.email }] },
        select: { id: true, allowedEmail: true, createdAt: true, expiresAt: true, usedAt: true },
      });
      data.recognitionRule = await tx.recognitionRule.findMany({
        where: { ownerScope: { in: [userId, `USER:${userId}`] } },
      });

      return data;
    }, { isolationLevel: 'RepeatableRead', timeout: 30_000 });
  }

  /** Reauthenticate, fence connection work, delete owned data atomically, then attempt remote revocation outside DB locks. */
  async function deleteAccount({ userId, sessionId, password }) {
    const user = await db.prisma.user.findUnique({ where: { id: userId } });

    if (!user || !await argon2.verify(user.passwordHash, password).catch(() => false)) {
      throw new UnauthorizedError('Invalid credentials', 'INVALID_CREDENTIALS');
    }

    const { revocationTargets } = await withOwnerTransaction(db, userId, async (tx) => {
      // Lock against preference updates and verify that reauthentication has not become stale.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;

      const current = await tx.user.findUnique({ where: { id: userId } });
      const session = await tx.session.findFirst({
        where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
      });

      if (!current || current.passwordHash !== user.passwordHash || !session) {
        throw new UnauthorizedError();
      }

      const now = new Date();
      const sending = await tx.notificationOutbox.findFirst({
        where: {
          userId,
          state: 'SENDING',
          OR: [{ leaseUntil: null }, { leaseUntil: { gt: now } }],
        },
        select: { id: true },
      });
      const running = await tx.job.findFirst({
        where: { userId, state: 'LEASED', leaseUntil: { gt: now } },
        select: { id: true },
      });

      if (sending || running) {
        throw new ConflictError('Account work is in flight; retry deletion after it settles');
      }

      // Fence integration work and capture revocable encrypted tokens before cascading deletion.
      const connections = await tx.gmailConnection.findMany({
        where: { userId, encryptedRefreshToken: { not: null } },
        select: {
          connectionId: true,
          userId: true,
          encryptedRefreshToken: true,
          keyVersion: true,
        },
      });

      await tx.gmailConnection.updateMany({
        where: { userId },
        data: { syncGeneration: { increment: 1 } },
      });
      await tx.telegramBinding.updateMany({
        where: { userId, isActive: true },
        data: { isActive: false },
      });
      await tx.integrationConnection.updateMany({
        where: { userId },
        data: { status: 'DISCONNECTED', generation: { increment: 1 } },
      });

      // Jobs, rule scopes, and invitations do not cascade from User in the current schema.
      await tx.job.deleteMany({ where: { userId } });
      await tx.recognitionRule.deleteMany({ where: { ownerScope: { in: [userId, `USER:${userId}`] } } });
      await tx.invite.deleteMany({ where: { OR: [{ createdByUserId: userId }, { allowedEmail: current.email }] } });

      // The remaining owner-aware relationships cascade together, including every Phase 2 record and session.
      await tx.user.delete({ where: { id: userId } });

      return { revocationTargets: connections };
    });

    const providerRevocation = await attemptExternalRevocations({
      targets: revocationTargets,
      revokeProviderTokens,
    });

    return {
      deleted: true,
      providerRevocation,
    };
  }

  return { exportData, deleteAccount };
}
