import { timingSafeEqualText } from '../shared/crypto.js';
import { CSRF_COOKIE_NAME } from '../modules/auth/auth.cookies.js';
import { ForbiddenError } from '../utils/errors.js';

export const CSRF_HEADER_NAME = 'x-csrf-token';

function parseOrigin(urlValue) {
  if (!urlValue || typeof urlValue !== 'string') {
    return null;
  }

  try {
    return new URL(urlValue).origin;
  } catch {
    return null;
  }
}

export function isAllowedOrigin(req, env) {
  const originHeader = req.get('origin');
  const refererHeader = req.get('referer');

  if (!originHeader && !refererHeader) {
    // Allow non-browser requests without Origin/Referer only if explicit CSRF check still passes
    // on session-authenticated state-changing routes.
    return true;
  }

  const candidate = originHeader ? parseOrigin(originHeader) : parseOrigin(refererHeader);

  if (!candidate || candidate === 'null') {
    return false;
  }

  // Origin must be an origin value, not a URL with a path or malformed fallback.
  if (originHeader && candidate !== originHeader) {
    return false;
  }

  const configured = parseOrigin(env.APP_ORIGIN);

  return candidate === configured;
}

/**
 * Verify Origin/Referer on public session-creating endpoints (login, invite accept).
 */
export function requireAllowedOrigin({ env }) {
  return (req, _res, next) => {
    if (!isAllowedOrigin(req, env)) {
      next(new ForbiddenError('Origin mismatch', 'CSRF_ORIGIN_MISMATCH'));
      return;
    }

    next();
  };
}

/**
 * Validate Origin/Referer AND double-submit CSRF cookie/header for state-changing session routes (§14.1).
 */
export function requireCsrf({ env }) {
  return (req, _res, next) => {
    if (!isAllowedOrigin(req, env)) {
      next(new ForbiddenError('Origin mismatch', 'CSRF_ORIGIN_MISMATCH'));
      return;
    }

    const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = req.get(CSRF_HEADER_NAME);

    if (!cookieToken || !headerToken || !timingSafeEqualText(cookieToken, headerToken)) {
      next(new ForbiddenError('Invalid or missing CSRF token', 'CSRF_TOKEN_INVALID'));
      return;
    }

    next();
  };
}

