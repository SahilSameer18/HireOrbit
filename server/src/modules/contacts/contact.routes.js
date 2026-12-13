import { Router } from 'express';

import { validateBody } from '../../middleware/validate.js';
import { contactLinkSchema } from '../applications/application.validation.js';
import { contactCreateSchema } from './contact.validation.js';

/** Register contact reads, validated contact creation, and explicit same-owner links. */
export function createContactRouter({ controller, sessionGuard, csrfGuard }) {
  const router = Router();

  // Contacts remain private to their authenticated owner.
  router.get('/contacts', sessionGuard, controller.list);

  // Creation records contact preferences without sending any communication.
  router.post('/contacts', sessionGuard, csrfGuard, validateBody(contactCreateSchema), controller.create);

  // A link must satisfy ownership checks for both records and the application's expected version.
  router.post(
    '/applications/:id/contacts', sessionGuard, csrfGuard,
    validateBody(contactLinkSchema), controller.link,
  );

  return router;
}
