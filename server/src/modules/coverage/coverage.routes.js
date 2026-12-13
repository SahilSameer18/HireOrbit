import { Router } from 'express';

/** Register the read-only, owner-authenticated source coverage endpoint. */
export function createCoverageRouter({ controller, sessionGuard }) {
  const router = Router();

  // A configured feature flag alone never reports connected or fully covered sources.
  router.get('/coverage', sessionGuard, controller.get);

  return router;
}
