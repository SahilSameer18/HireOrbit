import { createHash } from 'node:crypto';
import { withOwnerTransaction } from '../../shared/transaction.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';

/** Own one current plain-text description without changing application lifecycle or identity. */
export function createSnapshotService({ db }) {
  /** Read only the requested owner's snapshot, including an explicit empty state. */
  async function read({ userId, id }) {
    const application = await db.prisma.application.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!application) {
      throw new NotFoundError();
    }
    return {
      snapshot: await db.prisma.applicationSnapshot.findFirst({
        where: { applicationId: id, userId },
      }),
    };
  }

  /** Save under an existing owner lock; callers must validate text and authorize the owner first. */
  async function saveInTransaction(tx, { userId, id, text, expectedRevision, replace = false }) {
    const application = await tx.application.findFirst({
      where: { id, userId },
      select: { id: true, jobUrl: true },
    });
    if (!application) {
      throw new NotFoundError();
    }
    const current = await tx.applicationSnapshot.findFirst({
      where: { applicationId: id, userId },
    });
    const contentHash = createHash('sha256').update(text).digest('hex');
    if (current?.text === text) {
      return { snapshot: current, unchanged: true };
    }
    if ((current?.revision || 0) !== expectedRevision || (current && !replace)) {
      throw new ConflictError(
        'The saved description changed. Read the latest copy before explicitly replacing it.',
      );
    }
    const data = {
      text,
      contentHash,
      source: 'USER_PASTE',
      sourceUrl: application.jobUrl,
      capturedAt: new Date(),
    };
    const snapshot = current
      ? await tx.applicationSnapshot.update({
          where: { id: current.id },
          data: { ...data, revision: { increment: 1 } },
        })
      : await tx.applicationSnapshot.create({ data: { ...data, userId, applicationId: id } });

    // No prior/current description text is retained in audit history or undo payloads.
    await tx.auditLog.create({
      data: {
        userId,
        entityType: 'APPLICATION_SNAPSHOT',
        entityId: id,
        action: current ? 'SNAPSHOT_REPLACED' : 'SNAPSHOT_SAVED',
        expectedVersion: snapshot.revision,
        beforeDiff: { revision: current?.revision || 0 },
        afterDiff: { revision: snapshot.revision, source: snapshot.source },
      },
    });
    return { snapshot, unchanged: false };
  }

  /** Serialize workspace saves against capture, account deletion and competing replacements. */
  async function save(input) {
    return withOwnerTransaction(db, input.userId, (tx) => saveInTransaction(tx, input));
  }

  return { read, save, saveInTransaction };
}
