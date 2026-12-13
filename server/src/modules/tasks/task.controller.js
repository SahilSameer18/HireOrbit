import { asyncHandler } from '../../utils/asyncHandler.js';
import { taskListSchema, taskParamsSchema } from './task.validation.js';

/** Build task read/action handlers around the authenticated owner and validated generations. */
export function createTaskController({ taskService }) {
  /** Bind one allowed action; request bodies cannot choose an arbitrary operation. */
  function actionHandler(action) {
    return asyncHandler(async (req, res) => {
      const { id } = taskParamsSchema.parse(req.params);
      const result = await taskService.act({ userId: req.user.id, id, action, ...req.validatedBody });

      res.status(200).json(result);
    });
  }

  return {
    /** Read one stable owner-scoped task page with optional state/type/application filters. */
    list: asyncHandler(async (req, res) => {
      const query = taskListSchema.parse(req.query);
      const page = await taskService.list({ userId: req.user.id, query });

      res.status(200).json(page);
    }),

    /** Group open tasks by actual deadlines and include review/coverage context for Today. */
    today: asyncHandler(async (req, res) => {
      const result = await taskService.today({ userId: req.user.id });

      res.status(200).json(result);
    }),

    /** Mark an open task done and invalidate its outstanding reminders. */
    done: actionHandler('done'),

    /** Move a reminder while keeping the actual deadline unchanged. */
    snooze: actionHandler('snooze'),

    /** Cancel an open task and its unsent notifications. */
    cancel: actionHandler('cancel'),
  };
}
