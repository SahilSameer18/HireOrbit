import { asyncHandler } from '../../utils/asyncHandler.js';
import { clearSessionCookies } from './auth.cookies.js';

/** Build private account export/deletion responses and clear credentials only after successful deletion. */
export function createAccountController({ accountService, isProduction }) {
  return {
    /** Download an uncached owner-only JSON snapshot without writing an export to disk. */
    exportData: asyncHandler(async (req, res) => {
      const data = await accountService.exportData({ userId: req.user.id });

      res.set('Cache-Control', 'no-store');
      res.attachment('hireorbit-export.json');
      res.status(200).json(data);
    }),

    /** Delete the password-confirmed account and expire both session and CSRF browser cookies. */
    deleteAccount: asyncHandler(async (req, res) => {
      const result = await accountService.deleteAccount({
        userId: req.user.id,
        sessionId: req.sessionId,
        password: req.validatedBody.password,
      });

      clearSessionCookies(res, { isProduction });
      res.set('Cache-Control', 'no-store');
      res.status(200).json(result);
    }),
  };
}
