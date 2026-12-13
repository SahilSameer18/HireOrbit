import { asyncHandler } from '../../utils/asyncHandler.js';
import { applicationListSchema, applicationParamsSchema } from './application.validation.js';

/** Return the capture acknowledgement status consistently for creates, events, and touchpoints. */
function captureResponse(res, result) {
  let status = 201;

  if (result.duplicate) {
    status = 200;
  } else if (result.state === 'NEEDS_REVIEW') {
    status = 202;
  }

  res.status(status).json(result);
}

/** Build application HTTP handlers with validated inputs and server-resolved ownership. */
export function createApplicationController({ applicationService }) {
  return {
    /** Return one validated page with optional stage, channel, and text filters. */
    list: asyncHandler(async (req, res) => {
      const query = applicationListSchema.parse(req.query);
      const page = await applicationService.list({ userId: req.user.id, query });

      res.status(200).json(page);
    }),

    /** Return the selected owner's application and its chronological history. */
    detail: asyncHandler(async (req, res) => {
      const { id } = applicationParamsSchema.parse(req.params);
      const application = await applicationService.detail({ userId: req.user.id, id });

      res.status(200).json({ application });
    }),

    /** Create via capture ingestion so retries and uncertain identity keep their existing semantics. */
    create: asyncHandler(async (req, res) => {
      const result = await applicationService.create({ userId: req.user.id, envelope: req.validatedBody });

      captureResponse(res, result);
    }),

    /** Apply a version-checked metadata correction and return its undo reference. */
    patch: asyncHandler(async (req, res) => {
      const { id } = applicationParamsSchema.parse(req.params);
      const result = await applicationService.patch({ userId: req.user.id, id, changes: req.validatedBody });

      res.status(200).json(result);
    }),

    /** Soft-archive a version-checked application without deleting its history. */
    archive: asyncHandler(async (req, res) => {
      const { id } = applicationParamsSchema.parse(req.params);
      const result = await applicationService.archive({ userId: req.user.id, id, ...req.validatedBody });

      res.status(200).json(result);
    }),

    /** Record a manual lifecycle event through authenticated, idempotent capture. */
    recordEvent: asyncHandler(async (req, res) => {
      const { id } = applicationParamsSchema.parse(req.params);
      const result = await applicationService.recordEvent({ userId: req.user.id, id, input: req.validatedBody });

      captureResponse(res, result);
    }),

    /** Read owner-verified touchpoint history without exposing stored source envelopes. */
    touchpoints: asyncHandler(async (req, res) => {
      const { id } = applicationParamsSchema.parse(req.params);
      const items = await applicationService.touchpoints({ userId: req.user.id, id });

      res.status(200).json({ items });
    }),

    /** Append a version-checked manual touchpoint, optionally referencing an already linked contact. */
    addTouchpoint: asyncHandler(async (req, res) => {
      const { id } = applicationParamsSchema.parse(req.params);
      const result = await applicationService.addTouchpoint({ userId: req.user.id, id, input: req.validatedBody });

      captureResponse(res, result);
    }),
  };
}
