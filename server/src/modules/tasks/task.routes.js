import { Router } from 'express';

import { validateBody } from '../../middleware/validate.js';
import { taskActionSchema, taskSnoozeSchema } from './task.validation.js';

/** Register task reads and explicit generation-checked, CSRF-protected user actions. */
export function createTaskRouter({ controller, sessionGuard, csrfGuard }) {
  const router = Router();

  // Today uses real deadline semantics, including date-only values and coverage limitations.
  router.get('/today', sessionGuard, controller.today);
  router.get('/tasks', sessionGuard, controller.list);

  // Completion and cancellation are safe to retry without repeating their effects.
  router.post('/tasks/:id/done', sessionGuard, csrfGuard, validateBody(taskActionSchema), controller.done);
  router.post('/tasks/:id/cancel', sessionGuard, csrfGuard, validateBody(taskActionSchema), controller.cancel);

  // Snoozing changes remindAt, never dueAt or dueDate.
  router.post('/tasks/:id/snooze', sessionGuard, csrfGuard, validateBody(taskSnoozeSchema), controller.snooze);

  return router;
}
