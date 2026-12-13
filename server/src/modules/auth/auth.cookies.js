import { generateOpaqueToken } from '../../shared/crypto.js';

export const SESSION_COOKIE_NAME = 'hireorbit_session';
export const CSRF_COOKIE_NAME = 'hireorbit_csrf';

export function setSessionCookies(res, { rawSessionToken, expiresAt, isProduction }) {
  const csrfToken = generateOpaqueToken(24);

  const baseOptions = {
    sameSite: 'lax',
    secure: isProduction,
    path: '/',
    expires: expiresAt,
  };

  // JavaScript cannot read the session credential, even though browsers send it.
  res.cookie(SESSION_COOKIE_NAME, rawSessionToken, {
    ...baseOptions,
    httpOnly: true,
  });
  // The client reads this separate token and echoes it in the CSRF request header.
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    ...baseOptions,
    httpOnly: false,
  });

  return csrfToken;
}

export function clearSessionCookies(res, { isProduction }) {
  const clearOpts = {
    sameSite: 'lax',
    secure: isProduction,
    path: '/',
  };

  // Match the original cookie scope so logout clears the same browser cookies.
  res.clearCookie(SESSION_COOKIE_NAME, { ...clearOpts, httpOnly: true });
  res.clearCookie(CSRF_COOKIE_NAME, { ...clearOpts, httpOnly: false });
}
