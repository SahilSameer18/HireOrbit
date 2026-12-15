/**
 * Build thin HTTP handlers for owner-scoped notification history and read acknowledgments.
 */
export function createNotificationController({ notificationService }) {
  /** Handle GET /api/v1/notifications returning bounded owner-scoped alert history. */
  async function list(req, res) {
    const result = await notificationService.list({
      userId: req.user.id,
      query: req.validatedQuery,
    });

    return res.status(200).json(result);
  }

  /** Handle POST /api/v1/notifications/:id/read marking an owned notification read. */
  async function markRead(req, res) {
    const result = await notificationService.markRead({
      userId: req.user.id,
      id: req.validatedParams.id,
    });

    return res.status(200).json(result);
  }

  return { list, markRead };
}
