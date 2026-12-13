/** Report implemented capture capability separately from source health and historical capture counts. */
export function createCoverageService({ db }) {
  /** Read this owner's gaps and capture timestamps; configured flags alone never imply a working adapter. */
  async function get({ userId }, tx = db.prisma) {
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
    const lastCapture = new Map(captures.map((capture) => [capture.captureSource, capture._max.receivedAt]));
    const sources = [];

    for (const source of ['MANUAL', 'QUICK_CAPTURE', 'GMAIL', 'EXTENSION', 'TELEGRAM', 'PWA_SHARE', 'CSV', 'CALENDAR', 'FORWARD']) {
      const assisted = ['MANUAL', 'QUICK_CAPTURE'].includes(source);
      const plannedAdapter = ['GMAIL', 'EXTENSION', 'TELEGRAM'].includes(source);
      let capability = 'UNSUPPORTED';
      let health = 'UNKNOWN';

      if (assisted) {
        capability = 'ASSISTED';
        health = 'HEALTHY';
      } else if (plannedAdapter) {
        capability = 'DISABLED';
        health = 'DISCONNECTED';
      }

      sources.push({
        source,
        capability,
        health,
        lastCaptureAt: lastCapture.get(source) || null,
        lastSuccessfulSyncAt: null,
        reason: assisted ? 'Manual capture API is available' : 'No validated adapter is connected',
      });
    }

    return { sources, gaps };
  }

  return { get };
}
