/**
 * Upsert one coalesced GMAIL_SYNC job without disrupting a currently valid leased job in flight.
 */
export async function enqueueCoalescedSyncJob(tx, { userId, connectionId, syncGeneration, now = new Date() }) {
  const dedupKey = `gmail-sync:${connectionId}`;
  const existing = await tx.job.findUnique({ where: { dedupKey } });

  if (existing?.state === 'LEASED' && existing.leaseUntil && existing.leaseUntil > now) {
    return existing;
  }

  return tx.job.upsert({
    where: { dedupKey },
    create: {
      type: 'GMAIL_SYNC',
      userId,
      connectionId,
      dedupKey,
      state: 'PENDING',
      payloadIds: { syncGeneration },
      runAfter: now,
    },
    update: {
      userId,
      connectionId,
      state: 'PENDING',
      attempts: 0,
      lastErrorCode: null,
      payloadIds: { syncGeneration },
      runAfter: now,
    },
  });
}
