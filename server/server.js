import 'dotenv/config';
import { createApp } from './src/app.js';
import { env } from './src/config/env.js';
import { createDb } from './src/shared/db.js';
import { createLogger } from './src/shared/logger.js';

const logger = createLogger(env.LOG_LEVEL);
const db = env.DATABASE_URL ? createDb({ connectionString: env.DATABASE_URL }) : null;
const app = createApp({ env, logger, db });

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV, dbConfigured: Boolean(db) }, 'HireOrbit server listening');
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down HireOrbit server');

  server.close(async (err) => {
    if (err) {
      logger.error({ errMessage: err.message }, 'Error closing HTTP server');
      process.exit(1);
    }
    try {
      await app.locals.releaseSchedulerLeases?.();
    } catch (leaseErr) {
      logger.warn({ errMessage: leaseErr.message }, 'Error releasing scheduler leases on shutdown');
    }
    try {
      await db?.close();
    } catch (dbErr) {
      logger.error({ errMessage: dbErr.message }, 'Error closing database pool');
      process.exit(1);
    }
    process.exit(0);
  });

  setTimeout(() => {
    logger.warn('Forced exit after shutdown timeout');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
