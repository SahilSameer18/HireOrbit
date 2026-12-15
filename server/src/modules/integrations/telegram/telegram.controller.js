/**
 * Build Express route handlers for Telegram pairing, status, disconnect, and webhook ingress.
 */
export function createTelegramController({ telegramService }) {
  /** Generate a 10-minute single-use Telegram pairing code for the authenticated session owner. */
  async function pair(req, res) {
    const result = await telegramService.initiatePair({
      userId: req.user.id,
      sessionId: req.sessionId,
    });

    res.status(201).json(result);
  }

  /** Disconnect the active Telegram binding, bump generation, and cancel queued alerts. */
  async function disconnect(req, res) {
    const result = await telegramService.disconnect({
      userId: req.user.id,
    });

    res.status(200).json(result);
  }

  /** Return redacted Telegram connection status, privacy mode, and open coverage gaps. */
  async function status(req, res) {
    const result = await telegramService.getStatus({
      userId: req.user.id,
    });

    res.status(200).json(result);
  }

  /** Ingest one secret-authenticated Telegram Bot API webhook update idempotently. */
  async function webhook(req, res) {
    const result = await telegramService.processWebhookUpdate({
      update: req.validatedBody,
    });

    res.status(200).json({ ok: true, ...result });
  }

  return {
    pair,
    disconnect,
    status,
    webhook,
  };
}
