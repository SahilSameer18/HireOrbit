import { Router } from 'express';

/** Register public health endpoints using the supplied observability handlers. */
export function createHealthRouter({ controller }) {
  const router = Router();

  // Liveness lets monitoring confirm that the HTTP process is responding.
  router.get('/health', controller.health);

  // Readiness also checks database availability when a database is configured.
  router.get('/ready', controller.ready);

  return router;
}
