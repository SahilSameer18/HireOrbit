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
import { createApplicationService } from './modules/applications/application-management.service.js';
import { createApplicationController } from './modules/applications/application.controller.js';
import { createApplicationRouter } from './modules/applications/application.routes.js';
import { createSnapshotService } from './modules/applications/snapshot.service.js';
import { createSnapshotController } from './modules/applications/snapshot.controller.js';
import { createSnapshotRouter } from './modules/applications/snapshot.routes.js';
import { createContactService } from './modules/contacts/contact.service.js';
import { createContactController } from './modules/contacts/contact.controller.js';
import { createContactRouter } from './modules/contacts/contact.routes.js';
import { createCoverageService } from './modules/coverage/coverage.service.js';
import { createCoverageController } from './modules/coverage/coverage.controller.js';
import { createCoverageRouter } from './modules/coverage/coverage.routes.js';
import { createTaskService } from './modules/tasks/task-management.service.js';
import { createTaskController } from './modules/tasks/task.controller.js';
import { createTaskRouter } from './modules/tasks/task.routes.js';
import { createNotificationService } from './modules/notifications/notification.service.js';
import { createNotificationDispatcher } from './modules/notifications/notification.dispatcher.js';
import { scheduleDailyBriefings } from './modules/notifications/notification.intents.js';
import { createNotificationController } from './modules/notifications/notification.controller.js';
import { createNotificationRouter } from './modules/notifications/notification.routes.js';
import { createConversationService } from './modules/conversations/conversation.service.js';
import { createConversationController } from './modules/conversations/conversation.controller.js';
import { createConversationRouter } from './modules/conversations/conversation.routes.js';
import { createRecognitionService } from './modules/recognition/recognition.service.js';
import { createRecognitionController } from './modules/recognition/recognition.controller.js';
import { createRecognitionRouter } from './modules/recognition/recognition.routes.js';
import { createAccountService } from './modules/auth/account.service.js';
import { createAccountController } from './modules/auth/account.controller.js';
import { createAccountRouter } from './modules/auth/account.routes.js';
import { createExtensionService } from './modules/integrations/extension/extension.service.js';
import { createExtensionController } from './modules/integrations/extension/extension.controller.js';
import { createExtensionRouter } from './modules/integrations/extension/extension.routes.js';
import { createGmailOAuthClient } from './modules/integrations/gmail/gmail.client.js';
import { createGmailCaptureConsumer } from './modules/integrations/gmail/gmail.consumer.js';
import { createGmailService } from './modules/integrations/gmail/gmail.service.js';
import { createGmailSyncService } from './modules/integrations/gmail/gmail.sync.js';
import {
  createPubsubTokenVerifier,
  requirePubsubAuth,
} from './modules/integrations/gmail/pubsub.auth.js';
import { createGmailController } from './modules/integrations/gmail/gmail.controller.js';
import { createGmailRouter } from './modules/integrations/gmail/gmail.routes.js';
import { createTelegramClient } from './modules/integrations/telegram/telegram.client.js';
import { createTelegramTransport } from './modules/integrations/telegram/telegram.formatter.js';
import { requireTelegramWebhookSecret } from './modules/integrations/telegram/telegram.auth.js';
import {
  buildReviewQuickActionKeyboard,
  buildTaskQuickActionKeyboard,
  createTelegramCallbackHandler,
} from './modules/integrations/telegram/telegram.callbacks.js';
import { createTelegramCommandHandler } from './modules/integrations/telegram/telegram.commands.js';
import { createTelegramService } from './modules/integrations/telegram/telegram.service.js';
import { createTelegramController } from './modules/integrations/telegram/telegram.controller.js';
import { createTelegramRouter } from './modules/integrations/telegram/telegram.routes.js';
import { createJobService } from './jobs/job.service.js';
import { createSchedulerService } from './jobs/scheduler.service.js';
import { createSchedulerController } from './jobs/scheduler.controller.js';
import { createSchedulerRouter } from './jobs/scheduler.routes.js';
import { requireSchedulerSignature } from './jobs/tick.auth.js';
import { createHealthController } from './observability/health.controller.js';
import { createHealthRouter } from './observability/health.routes.js';
import { createSecretBox } from './shared/crypto.js';
import { purgeExpiredOperationalState } from './shared/retention.js';
import { createLogger } from './shared/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Create the configured Express application.
 * Keeps same-origin static SPA serving optional when client/dist exists.
 */
export function createApp({
  env,
  logger,
  db = null,
  gmailClient = null,
  telegramClient = null,
  telegramTransport = null,
  verifyPubsubToken = null,
  gmailMessageConsumer = undefined,
  getSchedulerUserIds = null,
  schedulerHeartbeatKey = 'primary',
} = {}) {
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
    const snapshotService = createSnapshotService({ db });
    const extensionService = createExtensionService({ db, captureService, snapshotService });
    app.use('/api/v1', createSnapshotRouter({
      ...guards,
      controller: createSnapshotController({ service: snapshotService }),
    }));
    app.use('/api/v1', createExtensionRouter({
      ...guards,
      controller: createExtensionController({ service: extensionService }),
      pairingLimiter: createAuthLimiter(env.NODE_ENV === 'test' ? 100 : 10),
    }));

    const reviewService = createReviewService({ db });
    const auditService = createAuditService({ db });
    const applicationService = createApplicationService({ db, captureService });
    const contactService = createContactService({ db });
    const coverageService = createCoverageService({ db, env });
    const taskService = createTaskService({ db, coverageService });
    const notificationService = createNotificationService({ db });
    const prepareReplyMarkup = env.TELEGRAM_ENABLED
      ? async ({ outbox, binding, task, reviewItem, prefs }) => {
          if (prefs?.telegramPrivacyMode !== 'MINIMAL_DETAILS') {
            return null;
          }

          if (task) {
            return db.prisma.$transaction((tx) =>
              buildTaskQuickActionKeyboard(tx, {
                userId: outbox.userId,
                bindingId: binding.id,
                bindingGeneration: binding.connection.generation,
                task,
                prefs,
                appOrigin: env.APP_ORIGIN,
              }),
            );
          }

          if (reviewItem) {
            return db.prisma.$transaction((tx) =>
              buildReviewQuickActionKeyboard(tx, {
                userId: outbox.userId,
                bindingId: binding.id,
                bindingGeneration: binding.connection.generation,
                reviewItem,
                prefs,
                appOrigin: env.APP_ORIGIN,
              }),
            );
          }

          return null;
        }
      : null;

    const resolvedTelegramClient = env.TELEGRAM_ENABLED
      ? telegramClient || createTelegramClient({ botToken: env.TELEGRAM_BOT_TOKEN, logger })
      : null;
    const resolvedTelegramTransport =
      telegramTransport ||
      (resolvedTelegramClient
        ? createTelegramTransport({
            telegramClient: resolvedTelegramClient,
            appOrigin: env.APP_ORIGIN,
            prepareReplyMarkup,
          })
        : null);
    const notificationDispatcher = createNotificationDispatcher({
      db,
      env,
      telegramTransport: resolvedTelegramTransport,
      logger,
    });
    const recognitionService = createRecognitionService({ db });
    const conversationService = createConversationService({ db, captureService });
    const authLimiter = createAuthLimiter(env.NODE_ENV === 'test' ? 100 : 20);
    const jobService = createJobService({ db });
    const jobHandlers = {};
    const preTickHooks = [];

    // Runtime retention also runs when Gmail is disabled; test ticks remain scoped to their fixture owners.
    preTickHooks.push(async ({ now, userIds }) => {
      if (Array.isArray(userIds)) {
        for (const userId of userIds) {
          await purgeExpiredOperationalState(db, { now, userId });
        }
      } else {
        await purgeExpiredOperationalState(db, { now });
      }

      return {};
    });

    let gmailService = null;
    let gmailSyncService = null;

    if (env.GMAIL_ENABLED) {
      const secretBox = createSecretBox({
        key: env.TOKEN_ENCRYPTION_KEY,
        keyVersion: env.TOKEN_KEY_VERSION,
      });
      const resolvedGmailClient = gmailClient || createGmailOAuthClient();
      const messageConsumer =
        gmailMessageConsumer ||
        createGmailCaptureConsumer({
          db,
          recognitionService,
          conversationService,
        });

      gmailService = createGmailService({
        db,
        env,
        gmailClient: resolvedGmailClient,
        secretBox,
        logger,
      });
      gmailSyncService = createGmailSyncService({
        db,
        env,
        gmailClient: resolvedGmailClient,
        secretBox,
        messageConsumer,
        logger,
      });
      jobHandlers.GMAIL_SYNC = gmailSyncService.runSyncJob;
      preTickHooks.push(gmailSyncService.schedulePeriodicWork);
    }

    const schedulerService = createSchedulerService({
      db,
      env,
      jobService,
      notificationDispatcher,
      handlers: jobHandlers,
      preNotificationHooks: [
        ({ now, userIds, deadlineAt }) => scheduleDailyBriefings(db, { userIds, now, deadlineAt }),
      ],
      preTickHooks,
      getScopeUserIds: getSchedulerUserIds,
      heartbeatKey: schedulerHeartbeatKey,
      logger,
    });
    app.locals.releaseSchedulerLeases = schedulerService.releaseActiveLeases;

    const accountService = createAccountService({
      db,
      revokeProviderTokens: gmailService ? gmailService.revokeEncryptedTokenForDeletion : null,
    });

    app.use(
      '/api/v1',
      createCaptureRouter({
        ...guards,
        controller: createCaptureController({ captureService }),
      }),
    );

    app.use(
      '/api/v1',
      createReviewRouter({
        ...guards,
        controller: createReviewController({ reviewService }),
      }),
    );

    app.use(
      '/api/v1',
      createAuditRouter({
        ...guards,
        controller: createAuditController({ auditService }),
      }),
    );

    app.use(
      '/api/v1',
      createApplicationRouter({
        ...guards,
        controller: createApplicationController({ applicationService }),
      }),
    );

    app.use(
      '/api/v1',
      createContactRouter({
        ...guards,
        controller: createContactController({ contactService }),
      }),
    );

    app.use(
      '/api/v1',
      createCoverageRouter({
        ...guards,
        controller: createCoverageController({ coverageService }),
      }),
    );

    app.use(
      '/api/v1',
      createTaskRouter({
        ...guards,
        controller: createTaskController({ taskService }),
      }),
    );

    app.use(
      '/api/v1',
      createNotificationRouter({
        ...guards,
        controller: createNotificationController({ notificationService }),
      }),
    );

    app.use(
      '/api/v1',
      createConversationRouter({
        ...guards,
        controller: createConversationController({ conversationService }),
      }),
    );

    app.use(
      '/api/v1',
      createRecognitionRouter({
        ...guards,
        controller: createRecognitionController({ recognitionService }),
      }),
    );

    app.use(
      '/api/v1',
      createAccountRouter({
        ...guards,
        reauthLimiter: createAuthLimiter(env.NODE_ENV === 'test' ? 100 : 5),
        controller: createAccountController({
          accountService,
          isProduction: env.NODE_ENV === 'production',
        }),
      }),
    );

    if (gmailService) {
      app.use(
        '/api/v1',
        createGmailRouter({
          ...guards,
          authLimiter,
          pubsubGuard: requirePubsubAuth({
            env,
            verifyPubsubToken: verifyPubsubToken || createPubsubTokenVerifier(),
          }),
          controller: createGmailController({
            gmailService,
            gmailSyncService,
            appOrigin: env.APP_ORIGIN,
          }),
        }),
      );
    }

    if (env.TELEGRAM_ENABLED) {
      const commandHandler = createTelegramCommandHandler({
        env,
        appOrigin: env.APP_ORIGIN,
      });
      const callbackHandler = createTelegramCallbackHandler({
        taskService,
        reviewService,
        captureService,
      });
      const telegramService = createTelegramService({
        db,
        env,
        telegramClient: resolvedTelegramClient,
        commandHandler,
        callbackHandler,
        logger,
      });

      app.use(
        '/api/v1',
        createTelegramRouter({
          ...guards,
          authLimiter,
          webhookSecretGuard: requireTelegramWebhookSecret({ env }),
          webhookLimiter: createAuthLimiter(env.NODE_ENV === 'test' ? 200 : 120),
          controller: createTelegramController({ telegramService }),
        }),
      );
    }

    if (env.SCHEDULER_ENABLED) {
      app.use(
        '/api/v1',
        createSchedulerRouter({
          tickLimiter: createAuthLimiter(env.NODE_ENV === 'test' ? 100 : 30),
          schedulerAuthGuard: requireSchedulerSignature({ db, env }),
          controller: createSchedulerController({ schedulerService }),
        }),
      );
    }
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
