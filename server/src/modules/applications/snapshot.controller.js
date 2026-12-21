import { applicationParamsSchema } from './application.validation.js';

/** Adapt authenticated workspace requests without exposing snapshot text in generic responses. */
export function createSnapshotController({ service }) {
  /** Return an owner-scoped snapshot with caching disabled. */
  async function read(req, res) {
    const { id } = applicationParamsSchema.parse(req.params);
    res.set('Cache-Control', 'no-store').json(await service.read({ userId: req.user.id, id }));
  }

  /** Save validated text and the explicitly expected snapshot revision. */
  async function save(req, res) {
    const { id } = applicationParamsSchema.parse(req.params);
    res
      .set('Cache-Control', 'no-store')
      .json(await service.save({ userId: req.user.id, id, ...req.validatedBody }));
  }

  return { read, save };
}
