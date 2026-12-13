import { asyncHandler } from '../../utils/asyncHandler.js';
import { auditParamsSchema } from './audit.validation.js';

/** Build authenticated HTTP access to version-aware audit compensation. */
export function createAuditController({ auditService }) {
  return {
    /** Undo an owner-scoped audit operation while preserving newer edits and event history. */
    undo: asyncHandler(async (req, res) => {
      const { id } = auditParamsSchema.parse(req.params);
      const result = await auditService.undo({ userId: req.user.id, id });

      res.status(200).json(result);
    }),
  };
}
