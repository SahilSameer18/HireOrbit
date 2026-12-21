import platformRegistry from '../../../config/platform-capabilities.json' with { type: 'json' };
import { generateOpaqueToken, hashToken } from '../../../shared/crypto.js';
import { withOwnerTransaction } from '../../../shared/transaction.js';
import { NotFoundError, UnauthorizedError } from '../../../utils/errors.js';

const DAY = 86400000;

/** Expose installation metadata without its credential hash. */
function publicInstallation(row) {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    lastSeenAt: row.lastSeenAt,
  };
}

/** Attribute the browser-provided URL without trusting caller-supplied portal/evidence labels. */
function captureChannel(value) {
  const host = new URL(value).hostname;
  const portal = platformRegistry.platforms.find((entry) => entry.hosts.includes(host));
  if (!portal || portal.id === 'local-fixture') {
    return 'CAREERS_PAGE';
  }
  // Indeed currently uses the existing OTHER channel; its original URL remains on the application.
  const channel = portal.id.toUpperCase();
  return ['LINKEDIN', 'NAUKRI', 'WELLFOUND', 'INTERNSHALA', 'INSTAHYRE', 'CUTSHORT'].includes(
    channel,
  )
    ? channel
    : 'OTHER';
}

/** Own pairing, installation lifecycle and capture within existing owner transactions. */
export function createExtensionService({ db, captureService, snapshotService }) {
  /** Issue a ten-minute code for the current owner/session and supersede earlier unused codes. */
  async function issue({ userId, sessionId }) {
    const code = generateOpaqueToken(24);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 600000);
    await withOwnerTransaction(db, userId, async (tx) => {
      const session = await tx.session.findFirst({
        where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: now } },
      });
      if (!session) {
        throw new UnauthorizedError();
      }
      await tx.extensionPairing.updateMany({
        where: { userId, consumedAt: null },
        data: { consumedAt: now },
      });
      await tx.extensionPairing.create({
        data: { userId, sessionId, codeHash: hashToken(code), expiresAt },
      });
    });
    return { code, expiresAt };
  }

  /** Redeem a single-use code atomically; token is returned only on this successful exchange. */
  async function redeem({ code, name }) {
    const attempt = await db.prisma.extensionPairing.findUnique({
      where: { codeHash: hashToken(code) },
    });
    if (!attempt) {
      throw new UnauthorizedError('Invalid or expired pairing code');
    }
    return withOwnerTransaction(db, attempt.userId, async (tx) => {
      const now = new Date();
      const [session] =
        await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "id" = ${attempt.sessionId}
        AND "userId" = ${attempt.userId} AND "revokedAt" IS NULL AND "expiresAt" > ${now} FOR SHARE`;
      const claimed = await tx.extensionPairing.updateMany({
        where: { id: attempt.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (!session || claimed.count !== 1) {
        throw new UnauthorizedError('Invalid or expired pairing code');
      }
      const token = generateOpaqueToken();
      const installation = await tx.extensionInstallation.create({
        data: {
          userId: attempt.userId,
          name,
          tokenHash: hashToken(token),
          expiresAt: new Date(now.getTime() + 90 * DAY),
        },
      });
      return { token, installation: publicInstallation(installation) };
    });
  }

  /** Resolve a scoped installation credential; cookies and caller-supplied owners are ignored. */
  async function authenticate(token, tx = db.prisma) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new UnauthorizedError();
    }
    const row = await tx.extensionInstallation.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!row || row.revokedAt || row.expiresAt <= new Date()) {
      throw new UnauthorizedError('Reconnect this browser');
    }
    return row;
  }

  /** Recheck credential revocation inside the same owner transaction as durable ingestion. */
  async function capture({ token, input }) {
    const installation = await authenticate(token);
    const { jdText, ...captureInput } = input;
    const receipt = await withOwnerTransaction(db, installation.userId, async (tx) => {
      const current = await authenticate(token, tx);
      const result = await captureService.ingestInternal({
        tx,
        confirmedByUser: true,
        userId: current.userId,
        envelope: {
          schemaVersion: 1,
          ...captureInput,
          captureSource: 'EXTENSION',
          channel: captureChannel(input.fields.jobUrl),
          connectionId: current.id,
          externalEventId: input.captureId,
          evidence: { type: 'USER_CONFIRMED' },
        },
      });
      await tx.extensionInstallation.update({
        where: { id: current.id },
        data: { lastSeenAt: new Date() },
      });
      return { captureId: input.captureId, ...result };
    });
    if (!jdText) {
      return receipt;
    }
    let snapshotStatus = 'NOT_SAVED';
    if (receipt.state === 'COMMITTED' && receipt.applicationId) {
      try {
        // A snapshot failure must never roll back the already durable application capture.
        await withOwnerTransaction(db, installation.userId, async (tx) => {
          const current = await authenticate(token, tx);
          await snapshotService.saveInTransaction(tx, {
            userId: current.userId,
            id: receipt.applicationId,
            text: jdText,
            expectedRevision: 0,
            replace: false,
          });
        });
        snapshotStatus = 'SAVED';
      } catch {
        // Never echo JD text/database errors; the workspace supports explicit saving later.
        snapshotStatus = 'NOT_SAVED';
      }
    }
    return { ...receipt, snapshotStatus };
  }

  /** Return bounded installation metadata for the authenticated workspace owner. */
  async function list({ userId }) {
    const rows = await db.prisma.extensionInstallation.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return {
      installations: rows.map(publicInstallation),
      platforms: platformRegistry.platforms.filter((entry) => entry.id !== 'local-fixture'),
    };
  }

  /** Revoke one owned installation under the same lock used by captures. */
  async function revoke({ userId, id }) {
    return withOwnerTransaction(db, userId, async (tx) => {
      const row = await tx.extensionInstallation.findFirst({ where: { id, userId } });
      if (!row) {
        throw new NotFoundError();
      }
      await tx.extensionInstallation.update({
        where: { id },
        data: { revokedAt: row.revokedAt || new Date() },
      });
      return { revoked: true };
    });
  }

  return { issue, redeem, capture, list, revoke, authenticate };
}
