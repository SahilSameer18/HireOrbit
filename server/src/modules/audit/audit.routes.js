import { Router } from 'express';

import { validateBody } from '../../middleware/validate.js';
import { undoSchema } from './audit.validation.js';

/** Register explicit owner-authenticated undo requests with CSRF protection. */
export function createAuditRouter({ controller, sessionGuard, csrfGuard }) {
  const router = Router();

  // Undo creates compensating changes; it never deletes the original event history.
  router.post(
    '/audit/:id/undo',
    sessionGuard,
    csrfGuard,
    validateBody(undoSchema),
    controller.undo,
  );

  return router;
}
