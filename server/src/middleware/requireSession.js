import { SESSION_COOKIE_NAME } from '../modules/auth/auth.cookies.js';

export function requireSession({ authService }) {
  return async (req, _res, next) => {
    try {
      const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
      const session = await authService.authenticateSession(rawToken);

      // Downstream handlers use the authenticated owner, never a request-supplied ID.
      req.user = session.user;
      req.sessionId = session.id;

      next();
    } catch (err) {
      next(err);
    }
  };
}
