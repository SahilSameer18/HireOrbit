import { Router } from 'express';

import { validateBody } from '../middleware/validate.js';
import { schedulerTickSchema } from './scheduler.validation.js';

/** Register protected internal scheduler endpoints authenticated with signed timestamps and nonces. */
export function createSchedulerRouter({ controller, schedulerAuthGuard, tickLimiter }) {
  const router = Router();

  // Execute bounded due jobs and watch renewals using dedicated scheduler credentials, never user cookies.
  router.post(
    '/internal/jobs/tick',
    tickLimiter,
    schedulerAuthGuard,
    validateBody(schedulerTickSchema),
    controller.tick,
  );

  return router;
}
