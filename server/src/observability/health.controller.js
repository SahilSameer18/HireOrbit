/** Build public liveness/readiness handlers without exposing credentials or personal records. */
export function createHealthController({ env, db = null }) {
  return {
    /** Report process liveness independently of database or integration availability. */
    health: (_req, res) => {
      res.status(200).json({
        ok: true,
        service: 'hireorbit',
        status: 'healthy',
        environment: env.NODE_ENV,
        timestamp: new Date().toISOString(),
      });
    },

    /** Check the database when configured and report degraded readiness when it is unavailable. */
    ready: async (_req, res) => {
      let database = 'not_configured';
      let healthy = true;

      // A database outage affects readiness, while liveness remains independent.
      if (db) {
        const result = await db.checkHealth();
        database = result.ok ? 'connected' : 'unavailable';
        healthy = result.ok;
      }

      res.status(healthy ? 200 : 503).json({
        ok: healthy,
        service: 'hireorbit',
        status: healthy ? 'ready' : 'degraded',
        database,
        integrations: {
          gmailEnabled: env.GMAIL_ENABLED,
          telegramEnabled: env.TELEGRAM_ENABLED,
          schedulerEnabled: env.SCHEDULER_ENABLED,
          watchdogEnabled: env.WATCHDOG_ENABLED,
          aiEnabled: env.AI_ENABLED,
        },
        timestamp: new Date().toISOString(),
      });
    },
  };
}
