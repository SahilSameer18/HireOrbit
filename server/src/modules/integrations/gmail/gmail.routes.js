import { Router } from 'express';

import { validateBody, validateParams, validateQuery } from '../../../middleware/validate.js';
import {
  connectGmailSchema,
  gmailCallbackQuerySchema,
  gmailConnectionParamsSchema,
  gmailPubsubPushSchema,
} from './gmail.validation.js';

/** Register owner-scoped Gmail OAuth/sync/disconnect routes and Google-authenticated Pub/Sub webhook. */
export function createGmailRouter({ controller, sessionGuard, csrfGuard, pubsubGuard = null, authLimiter }) {
  const router = Router();

  // Start PKCE + state OAuth flow for connecting or reconnecting an owned Gmail mailbox.
  router.post(
    '/integrations/gmail/connect',
    sessionGuard,
    csrfGuard,
    authLimiter,
    validateBody(connectGmailSchema),
    controller.connect,
  );

  // Google redirects here via top-level GET with session cookies; validate query and session ownership.
  router.get(
    '/integrations/gmail/callback',
    sessionGuard,
    authLimiter,
    validateQuery(gmailCallbackQuerySchema),
    controller.callback,
  );

  // Return connection health, Testing-mode expiry warnings, open gaps, and disclosure text.
  router.get('/integrations/gmail/status', sessionGuard, controller.status);

  // Trigger coalesced bounded Gmail reconciliation for one owned connection.
  router.post(
    '/integrations/gmail/:id/sync',
    sessionGuard,
    csrfGuard,
    validateParams(gmailConnectionParamsSchema),
    controller.requestSync,
  );

  // Disconnect locally, wipe encrypted tokens, fence sync jobs, and attempt provider revocation.
  router.delete(
    '/integrations/gmail/:id',
    sessionGuard,
    csrfGuard,
    validateParams(gmailConnectionParamsSchema),
    controller.disconnect,
  );

  // Cloud Pub/Sub push uses Google OIDC bearer verification instead of user session cookies or CSRF.
  if (pubsubGuard && controller.pubsubWebhook) {
    router.post(
      '/webhooks/gmail/pubsub',
      pubsubGuard,
      validateBody(gmailPubsubPushSchema),
      controller.pubsubWebhook,
    );
  }

  return router;
}
