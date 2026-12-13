import { asyncHandler } from '../../utils/asyncHandler.js';
import { applicationParamsSchema } from '../applications/application.validation.js';
import { contactListSchema } from './contact.validation.js';

/** Build owner-scoped contact HTTP handlers with explicit application linking. */
export function createContactController({ contactService }) {
  return {
    /** Return one validated, searchable contact page. */
    list: asyncHandler(async (req, res) => {
      const query = contactListSchema.parse(req.query);
      const page = await contactService.list({ userId: req.user.id, query });

      res.status(200).json(page);
    }),

    /** Create a validated contact under the authenticated owner. */
    create: asyncHandler(async (req, res) => {
      const contact = await contactService.create({ userId: req.user.id, input: req.validatedBody });

      res.status(201).json({ contact });
    }),

    /** Link an owner-verified contact to an owner-verified application using its expected version. */
    link: asyncHandler(async (req, res) => {
      const { id } = applicationParamsSchema.parse(req.params);
      const result = await contactService.link({ userId: req.user.id, applicationId: id, ...req.validatedBody });

      res.status(result.duplicate ? 200 : 201).json(result);
    }),
  };
}
