import { Router } from 'express';
import { validateBody } from '../../middleware/validate.js';
import { snapshotSaveSchema } from './snapshot.validation.js';

/** Register private snapshot reads and CSRF-protected, version-checked writes. */
export function createSnapshotRouter({ controller, sessionGuard, csrfGuard }) {
  const router = Router();
  // Snapshot text is available through this dedicated owner-only endpoint.
  router.get('/applications/:id/snapshot', sessionGuard, controller.read);
  // Replacing a saved description requires validated explicit consent and its revision.
  router.put(
    '/applications/:id/snapshot',
    sessionGuard,
    csrfGuard,
    validateBody(snapshotSaveSchema),
    controller.save,
  );
  return router;
}
