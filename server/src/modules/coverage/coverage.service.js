const EXPIRY_WARNING_WINDOW_MS = 48 * 60 * 60 * 1000;

/** Derive truthful Gmail source capability, health, and reason from the latest owner connection. */
function describeGmailSource(connection, { gmailEnabled, now }) {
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

  if (connection.expiresAt && connection.expiresAt.getTime() - now.getTime() <= EXPIRY_WARNING_WINDOW_MS) {
    return {
      capability: 'ASSISTED',
      health: 'STALE',
      lastSuccessfulSyncAt: connection.lastSuccessAt || null,
      reason: 'Testing-mode Gmail authorization expires soon; reconnect in Settings',
    };
  }

  return {
    capability: 'ASSISTED',
    health: 'HEALTHY',
    lastSuccessfulSyncAt: connection.lastSuccessAt || null,
    reason: connection.lastSuccessAt ? 'Gmail connected' : 'Gmail connected; waiting for sync run',
  };
}

/** Report implemented capture capability separately from source health and historical capture counts. */
export function createCoverageService({ db, env = null }) {
  const gmailEnabled = Boolean(env?.GMAIL_ENABLED);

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
        id: true, sourceKey: true, capability: true, reason: true,
        state: true, observedFrom: true, observedUntil: true,
      },
    });
    const gmailConnection = await tx.integrationConnection.findFirst({
      where: { userId, kind: 'GMAIL' },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: {
        status: true,
        lastSuccessAt: true,
        lastErrorCode: true,
        coverageStart: true,
        expiresAt: true,
        remoteRevokeStatus: true,
      },
    });

    const lastCapture = new Map(captures.map((capture) => [capture.captureSource, capture._max.receivedAt]));
    const sources = [];

    for (const source of ['MANUAL', 'QUICK_CAPTURE', 'GMAIL', 'EXTENSION', 'TELEGRAM', 'PWA_SHARE', 'CSV', 'CALENDAR', 'FORWARD']) {
      const assisted = ['MANUAL', 'QUICK_CAPTURE'].includes(source);
      const plannedAdapter = ['EXTENSION', 'TELEGRAM'].includes(source);
      let capability = 'UNSUPPORTED';
      let health = 'UNKNOWN';
      let lastSuccessfulSyncAt = null;
      let reason = 'No validated adapter is connected';

      if (assisted) {
        capability = 'ASSISTED';
        health = 'HEALTHY';
        reason = 'Manual capture API is available';
      } else if (source === 'GMAIL') {
        const summary = describeGmailSource(gmailConnection, { gmailEnabled, now });
        capability = summary.capability;
        health = summary.health;
        lastSuccessfulSyncAt = summary.lastSuccessfulSyncAt;
        reason = summary.reason;
      } else if (plannedAdapter) {
        capability = 'DISABLED';
        health = 'DISCONNECTED';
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

    return { sources, gaps };
  }

  return { get };
}
