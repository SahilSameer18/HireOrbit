import { asyncHandler } from '../utils/asyncHandler.js';

/** Build HTTP handler for internal scheduler tick triggers returning aggregate counts only. */
export function createSchedulerController({ schedulerService }) {
  return {
    /** Run one bounded tick and return non-personal processing counts. */
    tick: asyncHandler(async (req, res) => {
      const summary = await schedulerService.runTick({
        maxJobs: req.validatedBody?.maxJobs,
      });

      res.status(200).json(summary);
    }),
  };
}
