import argon2 from 'argon2';

import { generateOpaqueToken, hashToken } from '../../shared/crypto.js';
import { lockOwnerTransaction } from '../../shared/transaction.js';
import {
  ConflictError,
  DomainError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../utils/errors.js';
import { isValidTimeZone } from '../../utils/timezone.js';
import {
  DEFAULT_GUARDIAN_PREFERENCES,
  resolveGuardianPreferences,
} from '../notifications/guardian.policy.js';
import { reconcilePreferencesOutbox } from '../notifications/notification.intents.js';
import { normalizeEmail } from './auth.utils.js';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// Generate this once during startup so unknown accounts still incur verification cost.
// It belongs to no user, grants no access, and is discarded when the process exits.
const FAILED_LOGIN_HASH = await argon2.hash(generateOpaqueToken(32), {
  type: argon2.argon2id,
});

/** Select account fields safe to return; exclude password hashes and session credentials. */
export function toPublicUser(user) {
  return {
    id: user.id,
    email: user.email,
    timezone: user.timezone,
    settings: resolveGuardianPreferences(user.settings),
    createdAt: user.createdAt,
  };
}

/** Build authentication and account operations around the supplied database client. */
export function createAuthService({ db }) {
  if (!db?.prisma) {
    throw new Error('createAuthService requires a db instance');
  }

  /** Resolve an opaque session token and reject missing, expired, or revoked sessions. */
  async function authenticateSession(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') {
      throw new UnauthorizedError();
    }

    // Store and query only the token hash; the raw cookie stays outside the database.
    const session = await db.prisma.session.findUnique({
      where: { tokenHash: hashToken(rawToken) },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            timezone: true,
            settings: true,
            createdAt: true,
          },
        },
      },
    });

    if (!session || session.revokedAt !== null || session.expiresAt <= new Date()) {
      throw new UnauthorizedError();
    }

    return session;
  }

  /** Consume one valid invite and create its owner and initial session atomically. */
  async function acceptInvite({ token, email, password, timezone = 'Asia/Kolkata' }) {
    const normalizedEmail = normalizeEmail(email);

    if (!isValidTimeZone(timezone)) {
      throw new ValidationError('Invalid IANA timezone');
    }

    const tokenHash = hashToken(token);

    // Password hashing is expensive; finish it before opening a database transaction.
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

    const rawSessionToken = generateOpaqueToken(32);
    const sessionTokenHash = hashToken(rawSessionToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

    // Keep invite consumption, account creation, and the initial session in one transaction.
    return db.prisma.$transaction(async (tx) => {
      const invite = await tx.invite.findUnique({ where: { tokenHash } });

      if (
        !invite ||
        invite.usedAt !== null ||
        invite.expiresAt <= now ||
        invite.allowedEmail !== normalizedEmail
      ) {
        throw new DomainError('Invalid or expired invite', 'INVALID_INVITE');
      }

      // Claim the invite once. User/session creation rolls back with this claim on failure.
      const claimed = await tx.invite.updateMany({
        where: {
          id: invite.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (claimed.count !== 1) {
        throw new ConflictError('Invite has already been used', 'INVITE_ALREADY_USED');
      }

      const existingUser = await tx.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });

      if (existingUser) {
        throw new ConflictError('Account already exists', 'USER_EXISTS');
      }

      const user = await tx.user.create({
        data: {
          email: normalizedEmail,
          passwordHash,
          timezone,
          settings: { ...DEFAULT_GUARDIAN_PREFERENCES },
        },
      });

      await tx.session.create({
        data: {
          userId: user.id,
          tokenHash: sessionTokenHash,
          expiresAt,
        },
      });

      return { user: toPublicUser(user), rawSessionToken, expiresAt };
    });
  }

  /** Verify credentials and issue a new session while preserving other device sessions. */
  async function login({ email, password }) {
    const normalizedEmail = normalizeEmail(email);
    const user = await db.prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (!user) {
      await argon2.verify(FAILED_LOGIN_HASH, password).catch(() => false);
      throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const valid = await argon2.verify(user.passwordHash, password).catch(() => false);

    if (!valid) {
      throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    // Each login creates its own revocable session; other device sessions stay valid.
    const rawSessionToken = generateOpaqueToken(32);
    const sessionTokenHash = hashToken(rawSessionToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await db.prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: sessionTokenHash,
        expiresAt,
      },
    });

    return { user: toPublicUser(user), rawSessionToken, expiresAt };
  }

  /** Revoke only the specified session owned by the authenticated user. */
  async function logout({ userId, sessionId }) {
    await db.prisma.session.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Fetch public account details for the owner resolved by session authentication. */
  async function getMe({ userId }) {
    const user = await db.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        timezone: true,
        settings: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new NotFoundError('Account not found');
    }

    return toPublicUser(user);
  }

  /** Merge owner preferences under a row lock so simultaneous edits do not overwrite each other. */
  async function updatePreferences({ userId, timezone, settings }) {
    if (timezone !== undefined && !isValidTimeZone(timezone)) {
      throw new ValidationError('Invalid IANA timezone');
    }

    // Hold the owner advisory + row locks until preferences and outbox reconciliation commit.
    return db.prisma.$transaction(async (tx) => {
      await lockOwnerTransaction(tx, userId);
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;

      const current = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, timezone: true, settings: true },
      });

      if (!current) {
        throw new NotFoundError('Account not found');
      }

      // Preserve defaults for legacy users and keep omitted settings keys untouched.
      const baseSettings = resolveGuardianPreferences(current.settings);
      const mergedSettings = settings ? { ...baseSettings, ...settings } : baseSettings;

      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          ...(timezone !== undefined ? { timezone } : {}),
          ...(settings !== undefined ? { settings: mergedSettings } : {}),
        },
        select: {
          id: true,
          email: true,
          timezone: true,
          settings: true,
          createdAt: true,
        },
      });

      await reconcilePreferencesOutbox(tx, { user: updated });

      return toPublicUser(updated);
    });
  }

  return {
    authenticateSession,
    acceptInvite,
    login,
    logout,
    getMe,
    updatePreferences,
  };
}
