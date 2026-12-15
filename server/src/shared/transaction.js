/** Acquire the same owner lock when a caller already owns the database transaction. */
export async function lockOwnerTransaction(tx, userId) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`capture:${userId}`}, 0))`;
}

/** Serialize this owner's capture, review, and undo writes within one PostgreSQL transaction. */
export function withOwnerTransaction(db, userId, operation) {
  return db.prisma.$transaction(
    async (tx) => {
      // Owner-level locking also covers captures whose URL and provider identities differ.
      // At personal-project scale this is simpler and safer than several competing identity locks.
      await lockOwnerTransaction(tx, userId);

      return operation(tx);
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}
