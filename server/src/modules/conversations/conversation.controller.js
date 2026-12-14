import { asyncHandler } from '../../utils/asyncHandler.js';

/** Build HTTP handlers for owner-scoped open-request reads, versioned resolution, and application conversations. */
export function createConversationController({ conversationService }) {
  return {
    /** Return cursor-paginated open or resolved requests for this owner. */
    listRequests: asyncHandler(async (req, res) => {
      const page = await conversationService.listRequests({
        userId: req.user.id,
        query: req.validatedQuery,
      });

      res.status(200).json(page);
    }),

    /** Atomically resolve one owned ConversationRequest with optimistic version checking. */
    resolveRequest: asyncHandler(async (req, res) => {
      const result = await conversationService.resolveRequest({
        userId: req.user.id,
        id: req.validatedParams.id,
        expectedVersion: req.validatedBody.expectedVersion,
      });

      res.status(200).json(result);
    }),

    /** Confirm one version-checked request deadline and reconcile its existing task. */
    confirmRequestTiming: asyncHandler(async (req, res) => {
      const result = await conversationService.confirmRequestTiming({
        userId: req.user.id,
        id: req.validatedParams.id,
        ...req.validatedBody,
      });
      res.status(200).json(result);
    }),

    /** Return bounded thread associations and requests linked to one owned application. */
    listApplicationConversations: asyncHandler(async (req, res) => {
      const result = await conversationService.listApplicationConversations({
        userId: req.user.id,
        applicationId: req.validatedParams.id,
        query: req.validatedQuery,
      });

      res.status(200).json(result);
    }),
  };
}
