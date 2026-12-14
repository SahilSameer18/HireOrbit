import { computeReceiptExpiry } from '../../../shared/retention.js';
import { withOwnerTransaction } from '../../../shared/transaction.js';
import { ValidationError } from '../../../utils/errors.js';
import { enqueueCoalescedSyncJob } from './gmail.queue.js';

const WATCH_RENEWAL_BUFFER_MS = 24 * 60 * 60 * 1000;
const PERIODIC_RECONCILE_INTERVAL_MS = 20 * 60 * 1000;
const GMAIL_TOKEN_EXPIRED_CODES = new Set(['GMAIL_TOKEN_REVOKED_OR_EXPIRED']);

/**
 * Compare two opaque numeric historyId strings safely without JS Number precision loss.
 */
export function compareHistoryIds(a, b) {
  if (!a && !b) {
    return 0;
  }

  if (!a) {
    return -1;
  }

  if (!b) {
    return 1;
  }

  const bigA = BigInt(a);
  const bigB = BigInt(b);

  if (bigA > bigB) {
    return 1;
  }

  if (bigA < bigB) {
    return -1;
  }

  return 0;
}

/**
 * Default Subphase 2.3 message consumer recording only non-content receipt disposition.
 */
export async function defaultReceiptOnlyConsumer({ messageId }) {
  return {
    disposition: 'IGNORED',
    messageId,
  };
}

/**
 * Format Gmail `after:` Unix timestamp query safely for bounded initial or recovery scans.
 */
function buildAfterQuery(sinceDate) {
  if (!sinceDate) {
    return '';
  }

  const epochSec = Math.max(0, Math.floor(sinceDate.getTime() / 1000));
  return `after:${epochSec}`;
}

/**
 * Decode and validate a Cloud Pub/Sub Gmail push JSON payload without persisting mail text.
 */
function decodePubsubPushPayload(body) {
  const encoded = body?.message?.data;

  if (typeof encoded !== 'string' || !encoded.trim()) {
    throw new ValidationError('Pub/Sub push requires message.data');
  }

  let parsed;

  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  } catch {
    throw new ValidationError('Pub/Sub message.data must decode to valid JSON');
  }

  const emailAddress =
    typeof parsed?.emailAddress === 'string' ? parsed.emailAddress.trim().toLowerCase() : '';

  if (!emailAddress || !emailAddress.includes('@')) {
    throw new ValidationError('Pub/Sub payload requires a valid emailAddress');
  }

  return {
    emailAddress,
    historyId: parsed?.historyId ? String(parsed.historyId) : null,
  };
}

/**
 * Build fenced Gmail sync, Cloud Pub/Sub wake-up, watch renewal, and periodic catch-up operations.
 */
export function createGmailSyncService({
  db,
  env,
  gmailClient,
  secretBox,
  messageConsumer = defaultReceiptOnlyConsumer,
  logger = null,
}) {
  /** Coalesce an authenticated Cloud Pub/Sub notification into a durable wake-up before responding 2xx. */
  async function receivePubsubPush(body, { now = new Date() } = {}) {
    const payload = decodePubsubPushPayload(body);

    const connection = await db.prisma.integrationConnection.findFirst({
      where: {
        kind: 'GMAIL',
        externalAccountKey: payload.emailAddress,
        status: 'CONNECTED',
      },
      include: {
        gmailConnection: {
          select: { syncGeneration: true },
        },
      },
    });

    if (!connection || !connection.gmailConnection) {
      return { accepted: true, matched: false };
    }

    await withOwnerTransaction(db, connection.userId, async (tx) => {
      const current = await tx.integrationConnection.findFirst({
        where: { id: connection.id, userId: connection.userId, status: 'CONNECTED' },
        include: { gmailConnection: { select: { syncGeneration: true } } },
      });

      if (!current || !current.gmailConnection) {
        return;
      }

      // Bump requestedGeneration durably; never overwrite historyId directly from push payload.
      await tx.gmailConnection.update({
        where: { connectionId: current.id },
        data: { requestedGeneration: { increment: 1 } },
      });

      await enqueueCoalescedSyncJob(tx, {
        userId: current.userId,
        connectionId: current.id,
        syncGeneration: current.gmailConnection.syncGeneration,
        now,
      });
    });

    return { accepted: true, matched: true };
  }

  /** Record a durable CoverageGap once for an owner connection window when gaps or caps occur. */
  async function recordGapIfFenced(
    tx,
    { userId, connectionId, observedFrom, observedUntil, reason },
  ) {
    const existing = await tx.coverageGap.findFirst({
      where: {
        userId,
        sourceKey: 'GMAIL',
        connectionId,
        reason,
        state: 'OPEN',
      },
      select: { id: true },
    });

    if (existing) {
      return existing;
    }

    return tx.coverageGap.create({
      data: {
        userId,
        sourceKey: 'GMAIL',
        connectionId,
        capability: 'ASSISTED',
        observedFrom,
        observedUntil,
        reason,
        state: 'OPEN',
      },
    });
  }

  /** Execute fenced commit check: abort silently if connection disconnected, syncGeneration bumped, or lease expired. */
  async function verifySyncFence(tx, { job, userId, connectionId, snapSyncGeneration }) {
    const conn = await tx.integrationConnection.findFirst({
      where: { id: connectionId, userId, kind: 'GMAIL' },
      include: {
        gmailConnection: {
          select: {
            syncGeneration: true,
            requestedGeneration: true,
            processedGeneration: true,
            historyId: true,
            syncCursorMeta: true,
          },
        },
      },
    });

    if (!conn || conn.status !== 'CONNECTED' || !conn.gmailConnection) {
      return { valid: false, reason: 'CONNECTION_NOT_ACTIVE' };
    }

    if (conn.gmailConnection.syncGeneration !== snapSyncGeneration) {
      return { valid: false, reason: 'SYNC_GENERATION_MOVED' };
    }

    if (job?.id) {
      const leasedJob = await tx.job.findFirst({
        where: {
          id: job.id,
          state: 'LEASED',
          fenceToken: job.fenceToken,
          leaseUntil: { gt: new Date() },
        },
        select: { id: true },
      });

      if (!leasedJob) {
        return { valid: false, reason: 'JOB_LEASE_LOST' };
      }
    }

    return { valid: true, conn };
  }

  /** Process one Gmail message idempotently via SourceReceipt so retries never duplicate work. */
  async function consumeSingleMessage({
    userId,
    connectionId,
    syncGeneration,
    job,
    accessToken,
    messageId,
    now,
    signal,
  }) {
    const sourceKey = `GMAIL:${connectionId}`;
    const existingReceipt = await db.prisma.sourceReceipt.findUnique({
      where: {
        userId_sourceKey_externalEventKey: {
          userId,
          sourceKey,
          externalEventKey: messageId,
        },
      },
      select: { id: true, disposition: true },
    });

    if (existingReceipt) {
      return { skipped: true, disposition: existingReceipt.disposition };
    }

    const rawMessage = await gmailClient.getMessage({ accessToken, messageId, signal });
    const outcome = await messageConsumer({
      userId,
      connectionId,
      messageId,
      rawMessage,
      now,
      verifyFenceInTx: async (tx) => {
        const fence = await verifySyncFence(tx, {
          job,
          userId,
          connectionId,
          snapSyncGeneration: syncGeneration,
        });

        if (!fence.valid) {
          const fencedErr = new Error('Sync commit aborted because fence invalidated');
          fencedErr.code = 'SYNC_FENCED';
          throw fencedErr;
        }
      },
    });
    const disposition = outcome?.disposition || 'IGNORED';

    await withOwnerTransaction(db, userId, async (tx) => {
      const fence = await verifySyncFence(tx, {
        job,
        userId,
        connectionId,
        snapSyncGeneration: syncGeneration,
      });

      if (!fence.valid) {
        const fencedErr = new Error('Sync commit aborted because fence invalidated');
        fencedErr.code = 'SYNC_FENCED';
        throw fencedErr;
      }

      // Guard race with another insert safely inside owner transaction.
      const dup = await tx.sourceReceipt.findUnique({
        where: {
          userId_sourceKey_externalEventKey: { userId, sourceKey, externalEventKey: messageId },
        },
        select: { id: true },
      });

      if (!dup) {
        await tx.sourceReceipt.create({
          data: {
            userId,
            sourceKey,
            externalEventKey: messageId,
            disposition,
            expiryAt: computeReceiptExpiry({ now }),
          },
        });
      }
    });

    return { skipped: false, disposition };
  }

  /** Collect bounded message list starting from a coverage timestamp up to MAX_SYNC_MESSAGES_PER_RUN. */
  async function runBoundedMessageScan({
    userId,
    connectionId,
    syncGeneration,
    job,
    accessToken,
    sinceDate,
    now,
    signal,
  }) {
    const maxMessages = env.MAX_SYNC_MESSAGES_PER_RUN;
    const seen = new Set();
    const collected = [];
    let pageToken = '';
    let truncated = false;
    const query = buildAfterQuery(sinceDate);

    while (collected.length < maxMessages) {
      const remaining = maxMessages - collected.length;
      const page = await gmailClient.listMessages({
        accessToken,
        q: query,
        maxResults: Math.min(100, remaining),
        pageToken,
        signal,
      });

      for (const item of page.messages) {
        if (item?.id && !seen.has(item.id)) {
          seen.add(item.id);
          collected.push(item.id);

          if (collected.length >= maxMessages) {
            break;
          }
        }
      }

      if (!page.nextPageToken) {
        break;
      }

      if (collected.length >= maxMessages) {
        truncated = true;
        break;
      }

      pageToken = page.nextPageToken;
    }

    for (const messageId of collected) {
      await consumeSingleMessage({
        userId,
        connectionId,
        syncGeneration,
        job,
        accessToken,
        messageId,
        now,
        signal,
      });
    }

    return { processedCount: collected.length, truncated };
  }

  /** Execute one fenced Gmail sync job: bounded initial backfill, incremental history, or 404 recovery. */
  async function runSyncJob(job, { now = new Date(), deadlineAt = Date.now() + 40_000 } = {}) {
    const signal = AbortSignal.timeout(Math.max(1, Math.min(40_000, deadlineAt - Date.now())));
    const connection = await db.prisma.integrationConnection.findFirst({
      where: { id: job.connectionId, userId: job.userId, kind: 'GMAIL' },
      include: { gmailConnection: true },
    });

    if (
      !connection ||
      connection.status !== 'CONNECTED' ||
      !connection.gmailConnection?.encryptedRefreshToken
    ) {
      return { skipped: true, reason: 'CONNECTION_NOT_ACTIVE' };
    }

    const gmail = connection.gmailConnection;

    if (job.payloadIds?.syncGeneration && job.payloadIds.syncGeneration !== gmail.syncGeneration) {
      return { fenced: true };
    }

    const snapSyncGeneration = gmail.syncGeneration;
    const snapRequestedGeneration = gmail.requestedGeneration;
    const snapHistoryId = gmail.historyId;
    const cursorMeta =
      gmail.syncCursorMeta && typeof gmail.syncCursorMeta === 'object' ? gmail.syncCursorMeta : {};

    const refreshToken = secretBox.decrypt({
      ciphertext: gmail.encryptedRefreshToken,
      purpose: 'gmail_refresh_token',
      context: { userId: connection.userId, connectionId: connection.id },
    });

    let accessToken;

    try {
      const refreshed = await gmailClient.refreshAccessToken({
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        refreshToken,
        signal,
      });
      accessToken = refreshed.accessToken;
    } catch (err) {
      if (GMAIL_TOKEN_EXPIRED_CODES.has(err.code)) {
        await withOwnerTransaction(db, connection.userId, async (tx) => {
          const fence = await verifySyncFence(tx, {
            job,
            userId: connection.userId,
            connectionId: connection.id,
            snapSyncGeneration,
          });

          if (!fence.valid) {
            return;
          }

          await tx.integrationConnection.update({
            where: { id: connection.id },
            data: { status: 'REVOKED', lastErrorCode: err.code },
          });
          await recordGapIfFenced(tx, {
            userId: connection.userId,
            connectionId: connection.id,
            observedFrom: connection.lastSuccessAt || connection.coverageStart || now,
            observedUntil: now,
            reason: err.code,
          });
        });

        err.nonRetryable = true;
      }

      throw err;
    }

    let nextHistoryId = snapHistoryId;
    let nextCursorMeta = { ...cursorMeta };
    let completedFullBatch = true;
    let partialFailure = null;
    const pendingGaps = [];
    let backfillProcessed = 0;

    // Phase A: Initial bounded backfill ensuring no gap between snapshot and live history boundary.
    if (!cursorMeta.backfillDone || !snapHistoryId) {
      const boundaryProfile = cursorMeta.snapshotBoundaryHistoryId
        ? { historyId: cursorMeta.snapshotBoundaryHistoryId }
        : await gmailClient.fetchProfile({ accessToken, signal });
      const boundaryHistoryId = boundaryProfile.historyId || snapHistoryId;

      if (boundaryHistoryId && !cursorMeta.snapshotBoundaryHistoryId) {
        nextCursorMeta.snapshotBoundaryHistoryId = boundaryHistoryId;
        await withOwnerTransaction(db, connection.userId, async (tx) => {
          const fence = await verifySyncFence(tx, {
            job,
            userId: connection.userId,
            connectionId: connection.id,
            snapSyncGeneration,
          });

          if (!fence.valid) {
            throw Object.assign(new Error('Initial snapshot fence was lost'), {
              code: 'SYNC_FENCED',
            });
          }

          await tx.gmailConnection.update({
            where: { connectionId: connection.id },
            data: { syncCursorMeta: nextCursorMeta },
          });
        });
      }

      const scan = await runBoundedMessageScan({
        userId: connection.userId,
        connectionId: connection.id,
        syncGeneration: snapSyncGeneration,
        job,
        accessToken,
        sinceDate: connection.coverageStart,
        now,
        signal,
      });

      backfillProcessed = scan.processedCount;

      if (scan.truncated) {
        pendingGaps.push({
          observedFrom: connection.coverageStart || now,
          observedUntil: now,
          reason: 'GMAIL_BACKFILL_CAPPED',
        });
      }

      nextCursorMeta.backfillDone = true;
      nextHistoryId = boundaryHistoryId || nextHistoryId;
    }

    // Phase B: Incremental history.list replay from committed opaque historyId boundary.
    if (nextHistoryId) {
      let pageToken = '';
      let processedMessages = backfillProcessed;

      if (processedMessages >= env.MAX_SYNC_MESSAGES_PER_RUN) {
        completedFullBatch = false;
      }
      let latestListHistoryId = nextHistoryId;
      let safeBoundary = nextHistoryId;
      const seenMessages = new Set();
      let pagesRead = 0;

      try {
        while (processedMessages < env.MAX_SYNC_MESSAGES_PER_RUN) {
          const page = await gmailClient.listHistory({
            accessToken,
            startHistoryId: nextHistoryId,
            pageToken,
            signal,
          });
          pagesRead += 1;

          if (page.historyId && compareHistoryIds(page.historyId, latestListHistoryId) > 0) {
            latestListHistoryId = page.historyId;
          }

          for (const record of page.history) {
            const recordId = record?.id ? String(record.id) : null;
            const addedItems = [
              ...(Array.isArray(record?.messagesAdded)
                ? record.messagesAdded.map((entry) => entry.message?.id)
                : []),
              ...(Array.isArray(record?.messages) ? record.messages.map((msg) => msg?.id) : []),
            ].filter(Boolean);

            for (const messageId of addedItems) {
              if (seenMessages.has(messageId)) {
                continue;
              }

              // Receipted messages cannot exhaust the budget while replaying a partially processed record.
              const receipt = await db.prisma.sourceReceipt.findUnique({
                where: {
                  userId_sourceKey_externalEventKey: {
                    userId: connection.userId,
                    sourceKey: `GMAIL:${connection.id}`,
                    externalEventKey: messageId,
                  },
                },
                select: { id: true },
              });

              if (receipt) {
                seenMessages.add(messageId);
                continue;
              }

              if (processedMessages >= env.MAX_SYNC_MESSAGES_PER_RUN) {
                completedFullBatch = false;
                break;
              }

              seenMessages.add(messageId);
              processedMessages += 1;

              await consumeSingleMessage({
                userId: connection.userId,
                connectionId: connection.id,
                syncGeneration: snapSyncGeneration,
                job,
                accessToken,
                messageId,
                now,
                signal,
              });
            }

            if (!completedFullBatch) {
              break;
            }

            if (recordId && compareHistoryIds(recordId, safeBoundary) > 0) {
              safeBoundary = recordId;
            }
          }

          if (!completedFullBatch || !page.nextPageToken) {
            break;
          }

          // Hitting the cap at a page boundary still leaves unread history pages.
          if (processedMessages >= env.MAX_SYNC_MESSAGES_PER_RUN || pagesRead >= 10) {
            completedFullBatch = false;
            break;
          }

          pageToken = page.nextPageToken;
        }

        if (completedFullBatch && compareHistoryIds(latestListHistoryId, safeBoundary) > 0) {
          safeBoundary = latestListHistoryId;
        }

        nextHistoryId = safeBoundary;
      } catch (err) {
        if (err.code === 'GMAIL_HISTORY_EXPIRED') {
          // Capture fresh profile boundary BEFORE running bounded recovery backfill.
          const recoveryProfile = await gmailClient.fetchProfile({ accessToken, signal });
          const recoveryScan = await runBoundedMessageScan({
            userId: connection.userId,
            connectionId: connection.id,
            syncGeneration: snapSyncGeneration,
            job,
            accessToken,
            sinceDate: connection.lastSuccessAt || connection.coverageStart,
            now,
            signal,
          });

          pendingGaps.push({
            observedFrom: connection.lastSuccessAt || connection.coverageStart || now,
            observedUntil: now,
            reason: recoveryScan.truncated ? 'GMAIL_RECOVERY_CAPPED' : 'GMAIL_HISTORY_EXPIRED',
          });

          nextHistoryId = recoveryProfile.historyId || nextHistoryId;
        } else if (err.code === 'SYNC_FENCED') {
          return { fenced: true };
        } else {
          // Hold cursor strictly at safeBoundary (last 100% processed history record) and rethrow for retry.
          nextHistoryId = safeBoundary;
          partialFailure = err;
          completedFullBatch = false;
        }
      }
    }

    let needsFollowUp = false;
    let committed = false;

    await withOwnerTransaction(db, connection.userId, async (tx) => {
      const fence = await verifySyncFence(tx, {
        job,
        userId: connection.userId,
        connectionId: connection.id,
        snapSyncGeneration,
      });

      if (!fence.valid) {
        return;
      }

      const currentGmail = fence.conn.gmailConnection;

      for (const gap of pendingGaps) {
        await recordGapIfFenced(tx, {
          userId: connection.userId,
          connectionId: connection.id,
          ...gap,
        });
      }

      // Advance historyId only up to the safe contiguous boundary; never advance processedGeneration on partial failure.
      const shouldCommitHistory =
        nextHistoryId && compareHistoryIds(nextHistoryId, currentGmail.historyId) >= 0;

      await tx.gmailConnection.update({
        where: { connectionId: connection.id },
        data: {
          ...(shouldCommitHistory ? { historyId: nextHistoryId } : {}),
          syncCursorMeta: nextCursorMeta,
          ...(completedFullBatch && !partialFailure
            ? {
                processedGeneration: Math.max(
                  currentGmail.processedGeneration,
                  snapRequestedGeneration,
                ),
              }
            : {}),
        },
      });

      if (!partialFailure) {
        await tx.integrationConnection.update({
          where: { id: connection.id },
          data: {
            lastSuccessAt: now,
            lastErrorCode: null,
          },
        });
      }

      needsFollowUp =
        !partialFailure &&
        (currentGmail.requestedGeneration > snapRequestedGeneration || !completedFullBatch);
      committed = true;
    });

    if (!committed) {
      return { fenced: true };
    }

    if (partialFailure) {
      throw partialFailure;
    }

    if (needsFollowUp) {
      return { requeue: true, runAfter: now };
    }

    return { synced: true, historyId: nextHistoryId };
  }

  /** Renew expiring watches (daily / <24h) and enqueue periodic fallback syncs during scheduler ticks. */
  async function schedulePeriodicWork({
    now = new Date(),
    userIds = null,
    deadlineAt = Date.now() + 10_000,
  } = {}) {
    const signal = AbortSignal.timeout(Math.max(1, Math.min(10_000, deadlineAt - Date.now())));
    const resolvedUserIds = Array.isArray(userIds) && userIds.length > 0 ? userIds : null;
    const active = await db.prisma.integrationConnection.findMany({
      where: {
        kind: 'GMAIL',
        status: 'CONNECTED',
        ...(resolvedUserIds ? { userId: { in: resolvedUserIds } } : {}),
      },
      include: { gmailConnection: true },
      orderBy: [{ lastAttemptAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      take: env.MAX_JOBS_PER_TICK,
    });

    let reconciliationsQueued = 0;
    let watchRenewalsSucceeded = 0;
    let watchRenewalsFailed = 0;

    for (const conn of active) {
      if (signal.aborted) {
        break;
      }

      await db.prisma.integrationConnection.update({
        where: { id: conn.id },
        data: { lastAttemptAt: now },
      });
      const gmail = conn.gmailConnection;

      if (!gmail || !gmail.encryptedRefreshToken) {
        continue;
      }

      const watchDue =
        Boolean(env.PUBSUB_TOPIC_NAME) &&
        (!gmail.watchExpiresAt ||
          gmail.watchExpiresAt.getTime() <= now.getTime() + WATCH_RENEWAL_BUFFER_MS);

      if (watchDue) {
        try {
          const refreshToken = secretBox.decrypt({
            ciphertext: gmail.encryptedRefreshToken,
            purpose: 'gmail_refresh_token',
            context: { userId: conn.userId, connectionId: conn.id },
          });
          const { accessToken } = await gmailClient.refreshAccessToken({
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
            refreshToken,
            signal,
          });
          const watchResult = await gmailClient.watchMailbox({
            accessToken,
            topicName: env.PUBSUB_TOPIC_NAME,
            signal,
          });

          if (watchResult.watchExpiresAt) {
            // Update watchExpiresAt only if syncGeneration has not moved; never overwrite historyId here.
            await db.prisma.gmailConnection.updateMany({
              where: {
                connectionId: conn.id,
                userId: conn.userId,
                syncGeneration: gmail.syncGeneration,
              },
              data: { watchExpiresAt: watchResult.watchExpiresAt },
            });
            watchRenewalsSucceeded += 1;
          }
        } catch (err) {
          watchRenewalsFailed += 1;
          logger?.warn(
            { connectionId: conn.id, errorCode: err?.code || 'WATCH_RENEW_FAILED' },
            'Gmail watch renewal failed',
          );
        }
      }

      const staleSync =
        !conn.lastSuccessAt ||
        now.getTime() - conn.lastSuccessAt.getTime() >= PERIODIC_RECONCILE_INTERVAL_MS;

      if (staleSync) {
        await withOwnerTransaction(db, conn.userId, async (tx) => {
          const current = await tx.integrationConnection.findFirst({
            where: { id: conn.id, userId: conn.userId, status: 'CONNECTED' },
            include: { gmailConnection: { select: { syncGeneration: true } } },
          });

          if (!current || !current.gmailConnection) {
            return;
          }

          await tx.gmailConnection.update({
            where: { connectionId: current.id },
            data: { requestedGeneration: { increment: 1 } },
          });

          await enqueueCoalescedSyncJob(tx, {
            userId: current.userId,
            connectionId: current.id,
            syncGeneration: current.gmailConnection.syncGeneration,
            now,
          });

          reconciliationsQueued += 1;
        });
      }
    }

    return {
      reconciliationsQueued,
      watchRenewalsSucceeded,
      watchRenewalsFailed,
    };
  }

  return {
    receivePubsubPush,
    runSyncJob,
    schedulePeriodicWork,
  };
}
