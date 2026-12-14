import { asyncHandler } from '../../../utils/asyncHandler.js';

/** Build HTTP handlers for Gmail OAuth, status reads, sync, disconnect, and Pub/Sub webhooks. */
export function createGmailController({ gmailService, gmailSyncService = null, appOrigin }) {
  return {
    /** Start an OAuth authorization attempt and return the consent URL plus upfront disclosure. */
    connect: asyncHandler(async (req, res) => {
      const result = await gmailService.initiateConnect({
        userId: req.user.id,
        sessionId: req.sessionId,
        connectionId: req.validatedBody?.connectionId || null,
      });

      res.status(200).json(result);
    }),

    /** Process Google's OAuth callback redirect and send the browser back without tokens or state in the URL. */
    callback: asyncHandler(async (req, res) => {
      const result = await gmailService.handleCallback({
        userId: req.user.id,
        sessionId: req.sessionId,
        query: req.validatedQuery,
      });

      const target = new URL('/settings/coverage', appOrigin);

      if (result.connected) {
        target.searchParams.set('gmail', 'connected');
      } else {
        target.searchParams.set('gmail', 'error');
        target.searchParams.set('reason', result.errorCode || 'OAUTH_ERROR');
      }

      res.redirect(302, target.toString());
    }),

    /** Return owner-only Gmail connection status, expiry warnings, and open gaps. */
    status: asyncHandler(async (req, res) => {
      const result = await gmailService.getStatus({ userId: req.user.id });

      res.status(200).json(result);
    }),

    /** Enqueue a durable sync request for an owned Gmail connection before returning 202. */
    requestSync: asyncHandler(async (req, res) => {
      const result = await gmailService.requestSync({
        userId: req.user.id,
        connectionId: req.validatedParams.id,
      });

      res.status(202).json(result);
    }),

    /** Disconnect an owned Gmail connection locally and report remote revocation outcome cleanly. */
    disconnect: asyncHandler(async (req, res) => {
      const result = await gmailService.disconnect({
        userId: req.user.id,
        connectionId: req.validatedParams.id,
      });

      res.status(200).json(result);
    }),

    /** Coalesce a verified Cloud Pub/Sub push notification into durable sync state before 204. */
    pubsubWebhook: asyncHandler(async (req, res) => {
      await gmailSyncService.receivePubsubPush(req.validatedBody);

      res.status(204).end();
    }),
  };
}
