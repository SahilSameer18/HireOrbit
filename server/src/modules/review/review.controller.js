import { asyncHandler } from '../../utils/asyncHandler.js';
import { resourceParamsSchema, reviewListSchema } from './review.validation.js';

/** Build review HTTP handlers around owner-scoped review operations. */
export function createReviewController({ reviewService }) {
  return {
    /** Return a validated page of the authenticated owner's pending exceptions. */
    list: asyncHandler(async (req, res) => {
      const query = reviewListSchema.parse(req.query);
      const result = await reviewService.list({ userId: req.user.id, ...query });

      res.status(200).json(result);
    }),

    /** Resolve one expected review version using an explicit user decision. */
    resolve: asyncHandler(async (req, res) => {
      const { id } = resourceParamsSchema.parse(req.params);
      const result = await reviewService.resolve({
        userId: req.user.id,
        id,
        resolution: req.validatedBody,
      });

      res.status(200).json(result);
    }),
  };
}
