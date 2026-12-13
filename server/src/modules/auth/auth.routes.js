import { Router } from 'express';

import { validateBody } from '../../middleware/validate.js';
import { acceptInviteSchema, loginSchema, preferencesSchema } from './auth.validation.js';

/** Register auth and account endpoints using the supplied controllers and security guards. */
export function createAuthRouter({
  controller,
  authLimiter,
  originGuard,
  csrfGuard,
  sessionGuard,
}) {
  const router = Router();

  // Invite acceptance is public but requires origin checks, validation, and rate limiting.
  router.post(
    '/auth/invite/accept',
    authLimiter,
    originGuard,
    validateBody(acceptInviteSchema),
    controller.acceptInvite,
  );

  // Login verifies credentials without requiring an existing session.
  router.post(
    '/auth/login',
    authLimiter,
    originGuard,
    validateBody(loginSchema),
    controller.login,
  );

  // Logout changes session state, so both authentication and CSRF checks apply.
  router.post('/auth/logout', sessionGuard, csrfGuard, controller.logout);

  // Account reads use the session owner and do not require a mutation token.
  router.get('/me', sessionGuard, controller.getMe);

  // Preference changes require an authenticated owner and a validated CSRF token.
  router.patch(
    '/me/preferences',
    sessionGuard,
    csrfGuard,
    validateBody(preferencesSchema),
    controller.updatePreferences,
  );

  return router;
}
