import { Router } from 'express';

import { validateBody, validateParams, validateQuery } from '../../middleware/validate.js';
import {
  applicationConversationsParamsSchema,
  applicationConversationsQuerySchema,
  listRequestsQuerySchema,
  requestIdParamsSchema,
  resolveRequestBodySchema,
  confirmRequestTimingBodySchema,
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

  // Confirm a deadline while leaving the interview, assessment, or reply request open.
  router.patch(
    '/requests/:id/timing',
    sessionGuard,
    csrfGuard,
    validateParams(requestIdParamsSchema),
    validateBody(confirmRequestTimingBodySchema),
    controller.confirmRequestTiming,
  );

  // Read a bounded page of Gmail associations and their initial requests.
  router.get(
    '/applications/:id/conversations',
    sessionGuard,
    validateParams(applicationConversationsParamsSchema),
    validateQuery(applicationConversationsQuerySchema),
    controller.listApplicationConversations,
  );

  return router;
}
