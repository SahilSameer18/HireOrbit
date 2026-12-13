import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';

import { createErrorHandler } from './middleware/errorHandler.js';
import { requireAllowedOrigin, requireCsrf } from './middleware/csrf.js';
import { requireSession } from './middleware/requireSession.js';
import { createApiLimiter, createAuthLimiter } from './middleware/rateLimit.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createAuthController } from './modules/auth/auth.controller.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createCaptureService } from './modules/capture/capture.service.js';
import { createCaptureController } from './modules/capture/capture.controller.js';
import { createCaptureRouter } from './modules/capture/capture.routes.js';
import { createReviewService } from './modules/review/review.service.js';
import { createReviewController } from './modules/review/review.controller.js';
import { createReviewRouter } from './modules/review/review.routes.js';
import { createAuditService } from './modules/audit/audit.service.js';
import { createAuditController } from './modules/audit/audit.controller.js';
import { createAuditRouter } from './modules/audit/audit.routes.js';
import { createHealthController } from './observability/health.controller.js';
import { createHealthRouter } from './observability/health.routes.js';
import { createLogger } from './shared/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Create the configured Express application.
 * Keeps same-origin static SPA serving optional when client/dist exists.
 */
export function createApp({ env, logger, db = null } = {}) {
  if (!env) {
    throw new Error('createApp requires an env configuration object');
  }

  logger ??= createLogger(env.LOG_LEVEL);

  const app = express();
  app.disable('x-powered-by');

  // Only explicitly configured proxy addresses may supply the client IP.
  app.set('trust proxy', env.TRUST_PROXY?.length ? env.TRUST_PROXY : false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );

  app.use(requestIdMiddleware);
  app.use(express.json({ limit: '256kb' }));
  app.use(cookieParser());

  app.use('/api/v1', createApiLimiter());

  const healthController = createHealthController({ env, db });

  app.use('/api/v1', createHealthRouter({ controller: healthController }));

  // Keep health endpoints available when running the scaffold without a database.
  if (db?.prisma) {
    const authService = createAuthService({ db });
    const controller = createAuthController({
      authService,
      isProduction: env.NODE_ENV === 'production',
    });

    const authRouter = createAuthRouter({
      controller,
      authLimiter: createAuthLimiter(env.NODE_ENV === 'test' ? 100 : 20),
      originGuard: requireAllowedOrigin({ env }),
      csrfGuard: requireCsrf({ env }),
      sessionGuard: requireSession({ authService }),
    });

    app.use('/api/v1', authRouter);

    // All domain writes share the same session owner and browser CSRF requirements.
    const guards = {
      sessionGuard: requireSession({ authService }),
      csrfGuard: requireCsrf({ env }),
    };
    const captureService = createCaptureService({ db });
    const reviewService = createReviewService({ db });
    const auditService = createAuditService({ db });

    app.use('/api/v1', createCaptureRouter({
      ...guards,
      controller: createCaptureController({ captureService }),
    }));

    app.use('/api/v1', createReviewRouter({
      ...guards,
      controller: createReviewController({ reviewService }),
    }));

    app.use('/api/v1', createAuditRouter({
      ...guards,
      controller: createAuditController({ auditService }),
    }));
  }

  // Never let SPA fallback swallow unknown /api routes (§15.2).
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'API route not found',
        requestId: req.requestId,
      },
    });
  });

  const clientDistDir = path.resolve(__dirname, '../../client/dist');
  const clientIndexHtml = path.join(clientDistDir, 'index.html');

  if (env.NODE_ENV === 'production' && fs.existsSync(clientIndexHtml)) {
    app.use(express.static(clientDistDir));

    app.get('/{*splat}', (_req, res) => {
      res.sendFile(clientIndexHtml);
    });
  }

  app.use(createErrorHandler(logger));

  return app;
}
