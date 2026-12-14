import { Router } from 'express';

import { validateBody, validateParams } from '../../middleware/validate.js';
import { disableRuleBodySchema, ruleKeyParamsSchema } from './recognition.validation.js';

/** Register authenticated recognition-rule inspection and kill-switch endpoints. */
export function createRecognitionRouter({ controller, sessionGuard, csrfGuard }) {
  const router = Router();

  // Read merged versioned recognition rules and owner disable flags without exposing raw mail samples.
  router.get('/recognition/rules', sessionGuard, controller.list);

  // Immediately disable auto-commit for a rule key in this owner's scope with CSRF and optional version check.
  router.post(
    '/recognition/rules/:id/disable',
    sessionGuard,
    csrfGuard,
    validateParams(ruleKeyParamsSchema),
    validateBody(disableRuleBodySchema),
    controller.disable,
  );

  return router;
}
