import { Router } from 'express';

import { validateBody } from '../../middleware/validate.js';
import {
  applicationCreateSchema,
  applicationEventSchema,
  applicationPatchSchema,
  applicationVersionSchema,
  touchpointCreateSchema,
} from './application.validation.js';

/** Register owner-authenticated reads and validated application mutations. */
export function createApplicationRouter({ controller, sessionGuard, csrfGuard }) {
  const router = Router();

  // Lists and details expose the owner's records and chronological history only.
  router.get('/applications', sessionGuard, controller.list);
  router.get('/applications/:id', sessionGuard, controller.detail);
  router.get('/applications/:id/touchpoints', sessionGuard, controller.touchpoints);

  // Creation reuses the manual capture contract and its idempotency key.
  router.post(
    '/applications', sessionGuard, csrfGuard,
    validateBody(applicationCreateSchema), controller.create,
  );

  // Metadata changes require a version; stage changes go through the event endpoint.
  router.patch(
    '/applications/:id', sessionGuard, csrfGuard,
    validateBody(applicationPatchSchema), controller.patch,
  );

  // Archiving cancels outstanding actions and remains eligible for safe undo.
  router.post(
    '/applications/:id/archive', sessionGuard, csrfGuard,
    validateBody(applicationVersionSchema), controller.archive,
  );

  // Lifecycle events retain capture receipts, domain rules, and audit history.
  router.post(
    '/applications/:id/events', sessionGuard, csrfGuard,
    validateBody(applicationEventSchema), controller.recordEvent,
  );

  // A plain touchpoint records evidence without guessing a stage transition.
  router.post(
    '/applications/:id/touchpoints', sessionGuard, csrfGuard,
    validateBody(touchpointCreateSchema), controller.addTouchpoint,
  );

  return router;
}
