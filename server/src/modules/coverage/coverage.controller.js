import { asyncHandler } from '../../utils/asyncHandler.js';

/** Build private source capability and integration-health responses. */
export function createCoverageController({ coverageService }) {
  return {
    /** Return only the authenticated owner's capture status and explicit coverage gaps. */
    get: asyncHandler(async (req, res) => {
      const coverage = await coverageService.get({ userId: req.user.id });

      res.status(200).json(coverage);
    }),
  };
}
