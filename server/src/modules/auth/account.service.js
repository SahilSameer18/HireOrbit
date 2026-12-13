import argon2 from 'argon2';

import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../../utils/errors.js';

/** Build private snapshot exports and password-confirmed account deletion for the current schema. */
export function createAccountService({ db }) {
  /** Export a consistent owner-only snapshot, deliberately excluding authentication credential hashes. */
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

      // These models all have explicit user ownership. No global/system records enter the export.
      const models = [
        'application', 'contact', 'applicationContact', 'touchpoint', 'captureEvent',
        'sourceReceipt', 'applicationEvent', 'companyAlias', 'reviewItem', 'actionTask',
        'notificationOutbox', 'coverageGap', 'botAction', 'auditLog', 'job',
      ];

      for (const model of models) {
        data[model] = await tx[model].findMany({ where: { userId } });
      }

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

  /** Reauthenticate and atomically erase this account, including owned records without user foreign keys. */
  async function deleteAccount({ userId, sessionId, password }) {
    const user = await db.prisma.user.findUnique({ where: { id: userId } });

    if (!user || !await argon2.verify(user.passwordHash, password).catch(() => false)) {
      throw new UnauthorizedError('Invalid credentials', 'INVALID_CREDENTIALS');
    }

    return withOwnerTransaction(db, userId, async (tx) => {
      // Lock against preference updates and verify that reauthentication has not become stale.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;

      const current = await tx.user.findUnique({ where: { id: userId } });
      const session = await tx.session.findFirst({
        where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
      });

      if (!current || current.passwordHash !== user.passwordHash || !session) {
        throw new UnauthorizedError();
      }

      const sending = await tx.notificationOutbox.findFirst({
        where: { userId, state: 'SENDING' },
        select: { id: true },
      });
      const running = await tx.job.findFirst({
        where: { userId, state: 'LEASED', leaseUntil: { gt: new Date() } },
        select: { id: true },
      });

      if (sending || running) {
        throw new ConflictError('Account work is in flight; retry deletion after it settles');
      }

      // Jobs, rule scopes, and invitations do not cascade from User in the current schema.
      await tx.job.deleteMany({ where: { userId } });
      await tx.recognitionRule.deleteMany({ where: { ownerScope: { in: [userId, `USER:${userId}`] } } });
      await tx.invite.deleteMany({ where: { OR: [{ createdByUserId: userId }, { allowedEmail: current.email }] } });

      // The remaining owner-aware relationships cascade together, including every session.
      await tx.user.delete({ where: { id: userId } });

      return { deleted: true };
    });
  }

  return { exportData, deleteAccount };
}
