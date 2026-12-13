import { Router } from 'express';

import { validateBody } from '../../middleware/validate.js';
import { resolveReviewSchema } from './review.validation.js';

/** Register owner-authenticated review reads and version-checked, CSRF-protected decisions. */
export function createReviewRouter({ controller, sessionGuard, csrfGuard }) {
  const router = Router();

  // Reading the exception queue does not mutate application state.
  router.get('/review', sessionGuard, controller.list);

  // Resolution claims a review and commits its domain effects in one service transaction.
  router.post(
    '/review/:id/resolve',
    sessionGuard,
    csrfGuard,
    validateBody(resolveReviewSchema),
    controller.resolve,
  );

  return router;
}
