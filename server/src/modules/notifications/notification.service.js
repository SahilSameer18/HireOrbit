import { cursorCondition, pageResult } from '../../shared/pagination.js';
import { withOwnerTransaction } from '../../shared/transaction.js';
import { NotFoundError } from '../../utils/errors.js';

/** Format non-secret NotificationOutbox records for authenticated owner history reads. */
function publicNotification(row) {
  return {
    id: row.id,
    taskId: row.taskId,
    reviewItemId: row.reviewItemId,
    generation: row.generation,
    priority: row.priority,
    type: row.type,
    channel: row.channel,
    state: row.state,
    payload: row.payload,
    scheduledAt: row.scheduledAt.toISOString(),
    readAt: row.readAt?.toISOString() || null,
    lastErrorCode: row.lastErrorCode || null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Provide owner-scoped paginated notification history reads and mark-read state mutations.
 */
export function createNotificationService({ db }) {
  /** List paginated notification history for the authenticated owner without exposing internal fences. */
  async function list({ userId, query }) {
    const where = {
      AND: [
        {
          userId,
          ...(query.channel ? { channel: query.channel } : {}),
          ...(query.state ? { state: query.state } : {}),
          ...(query.unreadOnly ? { readAt: null } : {}),
        },
        cursorCondition(query.cursor),
      ],
    };

    const rows = await db.prisma.notificationOutbox.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    const page = pageResult(rows, query.limit);

    return {
      items: page.items.map(publicNotification),
      nextCursor: page.nextCursor,
    };
  }

  /** Atomically mark one owned notification read without modifying other owners or dispatch fences. */
  async function markRead({ userId, id }) {
    return withOwnerTransaction(db, userId, async (tx) => {
      const existing = await tx.notificationOutbox.findFirst({
        where: { id, userId },
      });

      if (!existing) {
        throw new NotFoundError('Notification not found');
      }

      if (existing.readAt) {
        return { notification: publicNotification(existing), alreadyRead: true };
      }

      const updated = await tx.notificationOutbox.update({
        where: { id },
        data: { readAt: new Date() },
      });

      return { notification: publicNotification(updated), alreadyRead: false };
    });
  }

  return { list, markRead };
}
