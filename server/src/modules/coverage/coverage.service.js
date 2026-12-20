const EXPIRY_WARNING_WINDOW_MS = 48 * 60 * 60 * 1000;
const SYNC_STALE_AFTER_MS = 40 * 60 * 1000;
const HEARTBEAT_STALE_AFTER_MS = 10 * 60 * 1000;

/** Derive truthful Gmail source capability, health, and reason from the latest owner connection. */
export function describeGmailSource(
  connection,
  {
    gmailEnabled,
    schedulerEnabled = true,
    heartbeat = null,
    hasGaps = false,
    hasJobFailure = false,
    now,
  },
) {
  if (!gmailEnabled || !connection) {
    return {
      capability: 'DISABLED',
      health: 'DISCONNECTED',
      lastSuccessfulSyncAt: null,
      reason: gmailEnabled ? 'No Gmail account is connected' : 'Gmail adapter is disabled',
    };
  }

  if (connection.status === 'DISCONNECTED') {
    return {
      capability: 'DISABLED',
      health: 'DISCONNECTED',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason:
        connection.remoteRevokeStatus === 'FAILED'
          ? 'Disconnected locally; remote Google revocation failed'
          : 'Gmail connection disconnected',
    };
  }

  if (['EXPIRED', 'REVOKED', 'ERROR'].includes(connection.status)) {
    return {
      capability: 'ASSISTED',
      health: 'DEGRADED',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: connection.lastErrorCode || 'Gmail authorization needs reconnection',
    };
  }

  if (connection.expiresAt && connection.expiresAt.getTime() <= now.getTime()) {
    return {
      capability: 'ASSISTED',
      health: 'DEGRADED',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: 'Testing-mode Gmail authorization expired; reconnect required',
    };
  }

  if (
    connection.expiresAt &&
    connection.expiresAt.getTime() - now.getTime() <= EXPIRY_WARNING_WINDOW_MS
  ) {
    return {
      capability: 'ASSISTED',
      health: 'STALE',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: 'Testing-mode Gmail authorization expires soon; reconnect in Settings',
    };
  }

  let staleReason = null;

  if (connection.lastErrorCode || hasGaps || hasJobFailure) {
    return {
      capability: 'ASSISTED',
      health: 'DEGRADED',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: hasGaps
        ? 'Gmail has an unresolved coverage gap'
        : 'The latest Gmail operation failed; check connection details',
    };
  }

  if (!schedulerEnabled) {
    staleReason = 'Background sync is disabled; queued sync requests need an enabled runner';
  } else if (!connection.lastSuccessAt) {
    staleReason = 'Gmail connected; no successful sync has completed yet';
  } else if (
    connection.gmailConnection?.requestedGeneration >
    connection.gmailConnection?.processedGeneration
  ) {
    staleReason = 'Gmail sync is pending; coverage has not caught up yet';
  } else if (now.getTime() - connection.lastSuccessAt.getTime() > SYNC_STALE_AFTER_MS) {
    staleReason = 'Gmail sync is overdue; inbox coverage may be incomplete';
  } else if (
    !heartbeat?.lastTickAt ||
    now.getTime() - heartbeat.lastTickAt.getTime() > HEARTBEAT_STALE_AFTER_MS
  ) {
    staleReason = 'Background runner heartbeat is missing or overdue';
  } else if (heartbeat.lastErrorCode) {
    staleReason = 'The background runner reported a failure';
  }

  if (staleReason) {
    return {
      capability: 'ASSISTED',
      health: 'STALE',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: staleReason,
    };
  }

  return {
    capability: 'ASSISTED',
    health: 'HEALTHY',
    lastSuccessfulSyncAt: connection.lastSuccessAt || null,
    reason: connection.lastSuccessAt ? 'Gmail connected' : 'Gmail connected; waiting for sync run',
  };
}

/** Derive truthful Telegram source capability and delivery health from owner binding/gap/heartbeat. */
export function describeTelegramSource(
  connection,
  { telegramEnabled, schedulerEnabled = true, heartbeat = null, hasGaps = false, now },
) {
  if (!telegramEnabled) {
    return {
      capability: 'DISABLED',
      health: 'DISCONNECTED',
      lastSuccessfulSyncAt: null,
      reason: 'Telegram adapter is disabled',
    };
  }

  if (!connection || connection.status === 'DISCONNECTED') {
    return {
      capability: 'DISABLED',
      health: 'DISCONNECTED',
      lastSuccessfulSyncAt: connection?.lastSuccessAt || null,
      reason: 'No Telegram chat is paired',
    };
  }

  if (
    connection.telegramBinding?.blockedAt ||
    ['REVOKED', 'ERROR', 'EXPIRED'].includes(connection.status)
  ) {
    return {
      capability: 'ASSISTED',
      health: 'DEGRADED',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: connection.lastErrorCode || 'Telegram delivery blocked or revoked; re-pair required',
    };
  }

  if (!connection.telegramBinding?.isActive) {
    return {
      capability: 'DISABLED',
      health: 'DISCONNECTED',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: 'No Telegram chat is paired',
    };
  }

  if (hasGaps) {
    return {
      capability: 'ASSISTED',
      health: 'DEGRADED',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: 'Telegram has an unresolved delivery gap',
    };
  }

  if (
    !schedulerEnabled ||
    !heartbeat?.lastTickAt ||
    now.getTime() - heartbeat.lastTickAt.getTime() > HEARTBEAT_STALE_AFTER_MS
  ) {
    return {
      capability: 'ASSISTED',
      health: 'STALE',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: schedulerEnabled
        ? 'Background runner heartbeat is missing or overdue'
        : 'Background runner is disabled; remote Telegram delivery is paused',
    };
  }

  return {
    capability: 'ASSISTED',
    health: 'HEALTHY',
    lastSuccessfulSyncAt: connection.lastSuccessAt || null,
    reason: 'Telegram paired',
  };
}

/** Report implemented capture capability separately from source health and historical capture counts. */
export function createCoverageService({ db, env = null }) {
  const gmailEnabled = Boolean(env?.GMAIL_ENABLED);
  const telegramEnabled = Boolean(env?.TELEGRAM_ENABLED);

  /** Read this owner's gaps, connection health, and capture timestamps without confusing flags with coverage. */
  async function get({ userId }, tx = db.prisma) {
    const now = new Date();
    const captures = await tx.captureEvent.groupBy({
      by: ['captureSource'],
      where: { userId, state: 'COMMITTED' },
      _max: { receivedAt: true },
    });
    const gaps = await tx.coverageGap.findMany({
      where: { userId, state: 'OPEN' },
      orderBy: [{ observedFrom: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        sourceKey: true,
        capability: true,
        reason: true,
        state: true,
        observedFrom: true,
        observedUntil: true,
      },
    });
    let gmailConnections = await tx.integrationConnection.findMany({
      where: { userId, kind: 'GMAIL', status: { not: 'DISCONNECTED' } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 101,
      select: {
        status: true,
        lastSuccessAt: true,
        lastErrorCode: true,
        coverageStart: true,
        expiresAt: true,
        remoteRevokeStatus: true,
        gmailConnection: { select: { requestedGeneration: true, processedGeneration: true } },
      },
    });
    const heartbeat = await tx.schedulerHeartbeat.findUnique({ where: { key: 'primary' } });
    const telegramConnection = await tx.integrationConnection.findFirst({
      where: { userId, kind: 'TELEGRAM' },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: {
        status: true,
        lastSuccessAt: true,
        lastErrorCode: true,
        telegramBinding: { select: { id: true, isActive: true, blockedAt: true } },
      },
    });
    const [queuedCount, failedCount, deadLetterCount, oldestPendingNotification] = await Promise.all([
      tx.notificationOutbox.count({ where: { userId, state: 'QUEUED' } }),
      tx.notificationOutbox.count({ where: { userId, state: 'FAILED' } }),
      tx.notificationOutbox.count({ where: { userId, state: 'DEAD_LETTER' } }),
      tx.notificationOutbox.findFirst({
        where: {
          userId,
          OR: [
            { state: 'QUEUED', scheduledAt: { lte: now } },
            { state: 'FAILED', nextAttemptAt: { lte: now } },
          ],
        },
        orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
        select: { scheduledAt: true },
      }),
    ]);
    const failedJob = await tx.job.findFirst({
      where: { userId, type: 'GMAIL_SYNC', state: { in: ['FAILED', 'DEAD_LETTER'] } },
      select: { id: true },
    });

    if (!gmailConnections.length) {
      const latest = await tx.integrationConnection.findFirst({
        where: { userId, kind: 'GMAIL' },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      });
      gmailConnections = latest ? [latest] : [];
    }

    const lastCapture = new Map(
      captures.map((capture) => [capture.captureSource, capture._max.receivedAt]),
    );
    const sources = [];

    for (const source of [
      'MANUAL',
      'QUICK_CAPTURE',
      'GMAIL',
      'EXTENSION',
      'TELEGRAM',
      'PWA_SHARE',
      'CSV',
      'CALENDAR',
      'FORWARD',
    ]) {
      const assisted = ['MANUAL', 'QUICK_CAPTURE'].includes(source);
      let capability = 'UNSUPPORTED';
      let health = 'UNKNOWN';
      let lastSuccessfulSyncAt = null;
      let reason = 'No validated adapter is connected';

      if (assisted) {
        capability = 'ASSISTED';
        health = 'HEALTHY';
        reason = 'Manual capture API is available';
      } else if (source === 'GMAIL') {
        const summaries = (gmailConnections.length ? gmailConnections : [null]).map((connection) =>
          describeGmailSource(connection, {
            gmailEnabled,
            schedulerEnabled: Boolean(env?.SCHEDULER_ENABLED),
            heartbeat,
            hasGaps: gaps.some((gap) => gap.sourceKey === 'GMAIL'),
            hasJobFailure: Boolean(failedJob),
            now,
          }),
        );
        const rank = ['DEGRADED', 'STALE', 'DISCONNECTED', 'HEALTHY'];
        const summary = summaries.sort(
          (a, b) => rank.indexOf(a.health) - rank.indexOf(b.health),
        )[0];
        if (gmailConnections.length > 100) {
          summary.health = 'DEGRADED';
          summary.reason = 'Connection inventory exceeds the health-check batch limit';
        }
        capability = summary.capability;
        health = summary.health;
        lastSuccessfulSyncAt = summary.lastSuccessfulSyncAt;
        reason = summary.reason;
      } else if (source === 'TELEGRAM') {
        const tgSummary = describeTelegramSource(telegramConnection, {
          telegramEnabled,
          schedulerEnabled: Boolean(env?.SCHEDULER_ENABLED),
          heartbeat,
          hasGaps: gaps.some((gap) => gap.sourceKey === 'TELEGRAM'),
          now,
        });
        capability = tgSummary.capability;
        health = tgSummary.health;
        lastSuccessfulSyncAt = tgSummary.lastSuccessfulSyncAt;
        reason = tgSummary.reason;
      } else if (source === 'EXTENSION') {
        capability = 'ASSISTED';
        health = 'UNKNOWN';
        reason = 'User-confirmed browser capture is available; browser availability and automatic portal coverage are not verified';
      }

      sources.push({
        source,
        capability,
        health,
        lastCaptureAt: lastCapture.get(source) || null,
        lastSuccessfulSyncAt,
        reason,
      });
    }

    return {
      sources,
      gaps,
      notificationBacklog: {
        queuedCount,
        failedCount,
        deadLetterCount,
        oldestPendingAgeSec: oldestPendingNotification
          ? Math.max(
              0,
              Math.floor((now.getTime() - oldestPendingNotification.scheduledAt.getTime()) / 1000),
            )
          : null,
        lastHeartbeatAt: heartbeat?.lastTickAt || null,
        lastSuccessAt: heartbeat?.lastSuccessAt || null,
        notificationsSentLastTick: heartbeat?.notificationsSent ?? 0,
        notificationsFailedLastTick: heartbeat?.notificationsFailed ?? 0,
      },
    };
  }

  return { get };
}
