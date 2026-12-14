import { Router } from 'express';

import { validateBody, validateParams, validateQuery } from '../../middleware/validate.js';
import {
  applicationConversationsParamsSchema,
  listRequestsQuerySchema,
  requestIdParamsSchema,
  resolveRequestBodySchema,
} from './conversation.validation.js';

/** Register owner-scoped request and application-conversation routes. */
export function createConversationRouter({ controller, sessionGuard, csrfGuard }) {
  const router = Router();

  // Read paginated open/resolved requests for this owner without exposing mail bodies.
  router.get(
    '/requests',
    sessionGuard,
    validateQuery(listRequestsQuerySchema),
    controller.listRequests,
  );

  // Explicitly resolve one specific request and its linked reminder task generation.
  router.post(
    '/requests/:id/resolve',
    sessionGuard,
    csrfGuard,
    validateParams(requestIdParamsSchema),
    validateBody(resolveRequestBodySchema),
    controller.resolveRequest,
  );

  // Read Gmail thread associations and requests attached to one owned application.
  router.get(
    '/applications/:id/conversations',
    sessionGuard,
    validateParams(applicationConversationsParamsSchema),
    controller.listApplicationConversations,
  );

  return router;
}
