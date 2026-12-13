import { asyncHandler } from '../../utils/asyncHandler.js';

/** Build HTTP capture handlers without trusting caller-supplied owner or integration identity. */
export function createCaptureController({ captureService }) {
  return {
    /** Accept validated manual input and return either a committed result or a review acknowledgement. */
    ingest: asyncHandler(async (req, res) => {
      const result = await captureService.ingest({
        userId: req.user.id,
        envelope: req.validatedBody,
      });
      let status = 201;

      if (result.duplicate) {
        status = 200;
      } else if (result.state === 'NEEDS_REVIEW') {
        status = 202;
      }

      res.status(status).json(result);
    }),
  };
}
