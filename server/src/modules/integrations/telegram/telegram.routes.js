import { Router } from 'express';

import { validateBody } from '../../../middleware/validate.js';
import {
  disconnectTelegramSchema,
  pairTelegramSchema,
  telegramWebhookSchema,
} from './telegram.validation.js';

/**
 * Register owner-scoped Telegram pairing/status/disconnect routes and secret-protected webhook ingress.
 */
export function createTelegramRouter({
  controller,
  sessionGuard,
  csrfGuard,
  authLimiter,
  webhookSecretGuard,
  webhookLimiter,
}) {
  const router = Router();

  // Mint one short-lived pairing code bound to the current authenticated browser session.
  router.post(
    '/integrations/telegram/pair',
    sessionGuard,
    csrfGuard,
    authLimiter,
    validateBody(pairTelegramSchema),
    controller.pair,
  );

  // Disconnect Telegram cleanly, increment binding generation, and cancel pending remote alerts.
  router.post(
    '/integrations/telegram/disconnect',
    sessionGuard,
    csrfGuard,
    validateBody(disconnectTelegramSchema),
    controller.disconnect,
  );

  // Return owner-scoped redacted Telegram pairing status, privacy mode, and gap info.
  router.get('/integrations/telegram/status', sessionGuard, controller.status);

  // Receive private Telegram Bot API webhook updates after constant-time secret verification.
  router.post(
    '/webhooks/telegram',
    webhookSecretGuard,
    webhookLimiter,
    validateBody(telegramWebhookSchema),
    controller.webhook,
  );

  return router;
}
