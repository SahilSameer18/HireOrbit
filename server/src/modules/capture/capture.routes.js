import { Router } from 'express';

import { validateBody } from '../../middleware/validate.js';
import { manualCaptureSchema } from './capture.validation.js';

/** Register session-authenticated capture with CSRF protection and strict boundary validation. */
export function createCaptureRouter({ controller, sessionGuard, csrfGuard }) {
  const router = Router();

  // Automatic integration ingestion will use separate authenticated adapter boundaries later.
  router.post(
    '/capture',
    sessionGuard,
    csrfGuard,
    validateBody(manualCaptureSchema),
    controller.ingest,
  );

  return router;
}
