import { Router } from 'express';

import { validateBody } from '../../middleware/validate.js';
import { deleteAccountSchema } from './account.validation.js';

/** Register owner-only export and rate-limited, password-confirmed account removal. */
export function createAccountRouter({ controller, sessionGuard, csrfGuard, reauthLimiter }) {
  const router = Router();

  // Export is private but read-only; credentials and raw mail are not part of the download.
  router.get('/account/export', sessionGuard, controller.exportData);

  // Deletion requires an active session, browser CSRF checks, and fresh password verification.
  router.delete(
    '/account',
    sessionGuard,
    csrfGuard,
    reauthLimiter,
    validateBody(deleteAccountSchema),
    controller.deleteAccount,
  );

  return router;
}
