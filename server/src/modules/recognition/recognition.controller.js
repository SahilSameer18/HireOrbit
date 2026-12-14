import { asyncHandler } from '../../utils/asyncHandler.js';

/** Build owner-scoped HTTP handlers for inspecting and disabling recognition rules. */
export function createRecognitionController({ recognitionService }) {
  return {
    /** Return merged recognition rule versions and owner kill-switch state. */
    list: asyncHandler(async (req, res) => {
      const rules = await recognitionService.listRules({ userId: req.user.id });

      res.status(200).json({ rules });
    }),

    /** Disable auto-commit for one rule key via the owner's AutomationPreference override. */
    disable: asyncHandler(async (req, res) => {
      const rule = await recognitionService.disableRule({
        userId: req.user.id,
        ruleKey: req.validatedParams.id,
        expectedVersion: req.validatedBody?.expectedVersion ?? null,
      });

      res.status(200).json({ rule });
    }),
  };
}
