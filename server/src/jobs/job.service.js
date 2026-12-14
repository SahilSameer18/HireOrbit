import { Prisma } from '../generated/prisma/client.ts';
import { withOwnerTransaction } from '../shared/transaction.js';

export const DEFAULT_LEASE_SECONDS = 60;
export const MAX_JOB_ATTEMPTS = 5;
export const BASE_BACKOFF_MS = 15_000;
export const MAX_BACKOFF_MS = 15 * 60 * 1000;

/**
 * Compute bounded exponential backoff with jitter for retryable durable jobs.
 */
export function computeRetryRunAfter(attempt, { now = new Date(), randomFn = Math.random } = {}) {
  const exponent = Math.max(0, Number(attempt || 1) - 1);
  const exponentialMs = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** exponent);
  const jitterMs = Math.floor(randomFn() * 5000);

  return new Date(now.getTime() + exponentialMs + jitterMs);
}

/**
 * Build Postgres-backed durable job leasing, fencing, retry/dead-letter, and shutdown release helpers.
 */
export function createJobService({ db, randomFn = Math.random }) {
  /** Atomically claim due pending/retryable or expired-lease jobs using SKIP LOCKED and bump fenceToken. */
  async function claimDueJobs({
    types = null,
    userIds = null,
    excludeIds = [],
    limit = 10,
    leaseSeconds = DEFAULT_LEASE_SECONDS,
    now = new Date(),
  } = {}) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 10));
    const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000);
    const resolvedUserIds = Array.isArray(userIds) && userIds.length > 0 ? userIds : null;
    const typeFilter =
      Array.isArray(types) && types.length > 0
        ? Prisma.sql`AND "type" = ANY(${types}::text[])`
        : Prisma.empty;
    const userFilter = resolvedUserIds
      ? Prisma.sql`AND "userId" = ANY(${resolvedUserIds}::text[])`
      : Prisma.empty;
    const exclusionFilter = excludeIds.length
      ? Prisma.sql`AND "id" <> ALL(${excludeIds}::text[])`
      : Prisma.empty;

    return db.prisma.$transaction(async (tx) => {
      return tx.$queryRaw`
        WITH due AS (
          SELECT "id"
          FROM "Job"
          WHERE (
            ("state" IN ('PENDING', 'FAILED') AND "runAfter" <= ${now})
            OR ("state" = 'LEASED' AND "leaseUntil" IS NOT NULL AND "leaseUntil" <= ${now})
          )
          ${typeFilter}
          ${userFilter}
          ${exclusionFilter}
          ORDER BY "runAfter" ASC, "createdAt" ASC
          LIMIT ${safeLimit}
          FOR UPDATE SKIP LOCKED
        )
        UPDATE "Job" AS job
        SET
          "state" = 'LEASED',
          "leaseUntil" = ${leaseUntil},
          "attempts" = job."attempts" + 1,
          "fenceToken" = job."fenceToken" + 1,
          "updatedAt" = ${now}
        FROM due
        WHERE job."id" = due."id"
        RETURNING
          job."id",
          job."type",
          job."userId",
          job."connectionId",
          job."payloadIds",
          job."dedupKey",
          job."state",
          job."attempts",
          job."runAfter",
          job."leaseUntil",
          job."fenceToken",
          job."lastErrorCode"
      `;
    });
  }

  /** Commit job completion only if this worker's lease and fenceToken are still authoritative. */
  async function completeJob({ jobId, fenceToken, now = new Date() }) {
    const job = await db.prisma.job.findFirst({
      where: { id: jobId, state: 'LEASED', fenceToken, leaseUntil: { gt: now } },
    });

    if (!job) {
      return { committed: false };
    }

    /** Serialize Gmail completion with wake-ups so new generations always retain a pending job. */
    async function completeInTransaction(tx) {
      const commitNow = new Date(Math.max(now.getTime(), Date.now()));
      let requeue = false;
      let syncGeneration;

      if (job.type === 'GMAIL_SYNC' && job.connectionId && job.userId) {
        const connection = await tx.integrationConnection.findFirst({
          where: { id: job.connectionId, userId: job.userId, status: 'CONNECTED' },
          include: { gmailConnection: true },
        });
        const gmail = connection?.gmailConnection;
        requeue = Boolean(gmail && gmail.requestedGeneration > gmail.processedGeneration);
        syncGeneration = gmail?.syncGeneration;
      }

      const updated = await tx.job.updateMany({
        where: { id: jobId, state: 'LEASED', fenceToken, leaseUntil: { gt: commitNow } },
        data: {
          state: requeue ? 'PENDING' : 'SUCCEEDED',
          leaseUntil: null,
          lastErrorCode: null,
          ...(requeue ? { runAfter: now, attempts: 0, payloadIds: { syncGeneration } } : {}),
          updatedAt: now,
        },
      });

      return { committed: updated.count === 1, requeued: requeue && updated.count === 1 };
    }

    if (job.userId) {
      return withOwnerTransaction(db, job.userId, completeInTransaction);
    }

    return db.prisma.$transaction(completeInTransaction);
  }

  /** Extend only a still-valid lease; expired or reclaimed workers cannot restore authority. */
  async function renewLease({ jobId, fenceToken, now = new Date() }) {
    const result = await db.prisma.job.updateMany({
      where: { id: jobId, state: 'LEASED', fenceToken, leaseUntil: { gt: now } },
      data: { leaseUntil: new Date(now.getTime() + DEFAULT_LEASE_SECONDS * 1000) },
    });

    return result.count === 1;
  }

  /** Transition a fenced leased job back to PENDING when follow-up work arrived during execution. */
  async function requeueJob({ jobId, fenceToken, runAfter = new Date(), now = new Date() }) {
    const updated = await db.prisma.job.updateMany({
      where: { id: jobId, state: 'LEASED', fenceToken, leaseUntil: { gt: now } },
      data: {
        state: 'PENDING',
        leaseUntil: null,
        attempts: 0,
        lastErrorCode: null,
        runAfter,
        updatedAt: now,
      },
    });

    return { committed: updated.count === 1 };
  }

  /** Transition a fenced leased job to retryable FAILED backoff or terminal DEAD_LETTER. */
  async function failOrRetryJob({
    jobId,
    fenceToken,
    errorCode = 'JOB_FAILED',
    maxAttempts = MAX_JOB_ATTEMPTS,
    nonRetryable = false,
    now = new Date(),
  }) {
    return db.prisma.$transaction(async (tx) => {
      const current = await tx.job.findFirst({
        where: { id: jobId, state: 'LEASED', fenceToken, leaseUntil: { gt: now } },
        select: { id: true, attempts: true },
      });

      if (!current) {
        return { committed: false, deadLettered: false };
      }

      const deadLettered = nonRetryable || current.attempts >= maxAttempts;
      const updated = await tx.job.updateMany({
        where: { id: jobId, state: 'LEASED', fenceToken, leaseUntil: { gt: now } },
        data: {
          state: deadLettered ? 'DEAD_LETTER' : 'FAILED',
          leaseUntil: null,
          lastErrorCode: String(errorCode).slice(0, 64),
          runAfter: deadLettered ? now : computeRetryRunAfter(current.attempts, { now, randomFn }),
          updatedAt: now,
        },
      });

      return {
        committed: updated.count === 1,
        deadLettered: updated.count === 1 && deadLettered,
      };
    });
  }

  /** Release still-held worker leases cleanly during graceful process shutdown. */
  async function releaseLeases({ leases = [], now = new Date() } = {}) {
    if (!leases.length) {
      return { released: 0 };
    }

    let released = 0;

    for (const lease of leases) {
      const updated = await db.prisma.job.updateMany({
        where: {
          id: lease.jobId,
          state: 'LEASED',
          fenceToken: lease.fenceToken,
          leaseUntil: { gt: now },
        },
        data: {
          state: 'PENDING',
          leaseUntil: null,
          runAfter: now,
          updatedAt: now,
        },
      });

      released += updated.count;
    }

    return { released };
  }

  /** Return age in seconds of the oldest actionable due job for operational heartbeat monitoring. */
  async function getOldestDueAgeSeconds({ userIds = null, now = new Date() } = {}) {
    const resolvedUserIds = Array.isArray(userIds) && userIds.length > 0 ? userIds : null;
    const oldest = await db.prisma.job.findFirst({
      where: {
        state: { in: ['PENDING', 'FAILED'] },
        runAfter: { lte: now },
        ...(resolvedUserIds ? { userId: { in: resolvedUserIds } } : {}),
      },
      orderBy: { runAfter: 'asc' },
      select: { runAfter: true },
    });

    if (!oldest) {
      return 0;
    }

    return Math.max(0, Math.floor((now.getTime() - oldest.runAfter.getTime()) / 1000));
  }

  return {
    claimDueJobs,
    completeJob,
    renewLease,
    requeueJob,
    failOrRetryJob,
    releaseLeases,
    getOldestDueAgeSeconds,
  };
}
