/** Read a strict bearer credential without exposing it in response data. */
function bearer(req) {
  return /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization || '')?.[1];
}

/** Adapt validated browser/session input to installation services. */
export function createExtensionController({ service }) {
  /** Mint an owner/session-bound code. */
  async function issue(req, res) {
    res
      .set('Cache-Control', 'no-store')
      .status(201)
      .json(await service.issue({ userId: req.user.id, sessionId: req.sessionId }));
  }
  /** Exchange a one-time code for an installation token. */
  async function redeem(req, res) {
    res
      .set('Cache-Control', 'no-store')
      .status(201)
      .json(await service.redeem(req.validatedBody));
  }
  /** Commit one explicit installation capture and return its durable disposition. */
  async function capture(req, res) {
    const result = await service.capture({ token: bearer(req), input: req.validatedBody });
    res
      .set('Cache-Control', 'no-store')
      .status(result.state === 'NEEDS_REVIEW' ? 202 : 200)
      .json(result);
  }
  /** Inspect only the current installation credential. */
  async function status(req, res) {
    const row = await service.authenticate(bearer(req));
    res
      .set('Cache-Control', 'no-store')
      .json({ installation: { id: row.id, name: row.name, expiresAt: row.expiresAt } });
  }
  /** List the signed-in owner's installations. */
  async function list(req, res) {
    res.json(await service.list({ userId: req.user.id }));
  }
  /** Revoke an owned installation with browser CSRF checks applied by its route. */
  async function revoke(req, res) {
    res.json(await service.revoke({ userId: req.user.id, id: req.params.id }));
  }
  return { issue, redeem, capture, status, list, revoke };
}
