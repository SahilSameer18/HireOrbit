import { Router } from 'express';
import { validateParams, validateQuery } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import {
  listNotificationsQuerySchema,
  notificationIdParamSchema,
} from './notification.validation.js';

/**
 * Register owner-scoped notification read and mark-read endpoints with strict auth/CSRF guards.
 */
export function createNotificationRouter({ sessionGuard, csrfGuard, controller }) {
  const router = Router();

  // List paginated notification history for the current authenticated user.
  router.get(
    '/notifications',
    sessionGuard,
    validateQuery(listNotificationsQuerySchema),
    asyncHandler(controller.list),
  );

  // Mark one owned notification row as read atomically.
  router.post(
    '/notifications/:id/read',
    sessionGuard,
    csrfGuard,
    validateParams(notificationIdParamSchema),
    asyncHandler(controller.markRead),
  );

  return router;
}
