import { z } from 'zod';

import { ValidationError } from '../utils/errors.js';

export const pageQueryFields = {
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(1024).optional(),
};

const cursorSchema = z.object({
  at: z.iso.datetime({ offset: true }),
  id: z.string().min(1).max(256),
}).strict();

/** Decode a position, not an authorization token; every caller must still scope its query by owner. */
export function cursorCondition(cursor) {
  if (!cursor) {
    return {};
  }

  try {
    if (!/^[\w-]+$/.test(cursor)) {
      throw new Error('Invalid cursor encoding');
    }

    const position = cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    const createdAt = new Date(position.at);

    return {
      OR: [
        { createdAt: { lt: createdAt } },
        { createdAt, id: { lt: position.id } },
      ],
    };
  } catch {
    throw new ValidationError('Invalid pagination cursor');
  }
}

/** Return one stable page, using immutable creation time plus ID as the next position. */
export function pageResult(rows, limit) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  let nextCursor = null;

  if (rows.length > limit) {
    nextCursor = Buffer.from(JSON.stringify({ at: last.createdAt.toISOString(), id: last.id })).toString('base64url');
  }

  return { items, nextCursor };
}
