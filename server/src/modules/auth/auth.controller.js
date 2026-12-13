import { asyncHandler } from '../../utils/asyncHandler.js';
import { clearSessionCookies, setSessionCookies } from './auth.cookies.js';

/** Build HTTP handlers with the auth service and environment-specific cookie settings. */
export function createAuthController({ authService, isProduction }) {
  return {
    /** Accept a validated invite and set the new session and CSRF cookies. */
    acceptInvite: asyncHandler(async (req, res) => {
      const result = await authService.acceptInvite(req.validatedBody);
      const csrfToken = setSessionCookies(res, {
        rawSessionToken: result.rawSessionToken,
        expiresAt: result.expiresAt,
        isProduction,
      });
      res.status(201).json({ user: result.user, csrfToken });
    }),

    /** Authenticate credentials and return the user with fresh browser cookies. */
    login: asyncHandler(async (req, res) => {
      const result = await authService.login(req.validatedBody);
      const csrfToken = setSessionCookies(res, {
        rawSessionToken: result.rawSessionToken,
        expiresAt: result.expiresAt,
        isProduction,
      });
      res.status(200).json({ user: result.user, csrfToken });
    }),

    /** Revoke the authenticated session and clear its browser cookies. */
    logout: asyncHandler(async (req, res) => {
      await authService.logout({ userId: req.user.id, sessionId: req.sessionId });
      clearSessionCookies(res, { isProduction });
      res.status(200).json({ ok: true });
    }),

    /** Return the account belonging to the authenticated session. */
    getMe: asyncHandler(async (req, res) => {
      const user = await authService.getMe({ userId: req.user.id });
      res.status(200).json({ user });
    }),

    /** Apply validated preference changes to the authenticated owner's account. */
    updatePreferences: asyncHandler(async (req, res) => {
      const user = await authService.updatePreferences({
        userId: req.user.id,
        timezone: req.validatedBody.timezone,
        settings: req.validatedBody.settings,
      });
      res.status(200).json({ user });
    }),
  };
}
