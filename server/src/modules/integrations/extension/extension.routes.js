import { Router } from 'express';
import { validateBody, validateParams } from '../../../middleware/validate.js';
import {
  issuePairingSchema,
  redeemPairingSchema,
  extensionCaptureSchema,
  installationIdSchema,
} from './extension.validation.js';

/** Register owner controls and separately authenticated installation operations. */
export function createExtensionRouter({ controller, sessionGuard, csrfGuard, pairingLimiter }) {
  const router = Router();
  // Issue pairing capability from the authenticated workspace.
  router.post(
    '/integrations/extension/pairing',
    sessionGuard,
    csrfGuard,
    pairingLimiter,
    validateBody(issuePairingSchema),
    controller.issue,
  );
  // Redeem the capability without sharing browser session cookies.
  router.post(
    '/extension/pair',
    pairingLimiter,
    validateBody(redeemPairingSchema),
    controller.redeem,
  );
  // Installation tokens grant only capture and self-status access.
  router.post('/extension/capture', validateBody(extensionCaptureSchema), controller.capture);
  router.get('/extension/status', controller.status);
  // Owner inspection and revocation use session authentication.
  router.get('/integrations/extension', sessionGuard, controller.list);
  router.delete(
    '/integrations/extension/:id',
    sessionGuard,
    csrfGuard,
    validateParams(installationIdSchema),
    controller.revoke,
  );
  return router;
}
