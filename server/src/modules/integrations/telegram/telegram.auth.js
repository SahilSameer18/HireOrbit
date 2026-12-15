import { timingSafeEqualText } from '../../../shared/crypto.js';
import { ForbiddenError, UnauthorizedError } from '../../../utils/errors.js';

/**
 * Verify Telegram's `X-Telegram-Bot-Api-Secret-Token` header in constant time
 * before inspecting webhook payloads or writing update receipts.
 */
export function requireTelegramWebhookSecret({ env }) {
  return function telegramWebhookSecretGuard(req, _res, next) {
    const supplied = req.get('x-telegram-bot-api-secret-token');

    if (!supplied) {
      next(new UnauthorizedError('Missing Telegram webhook secret', 'TELEGRAM_WEBHOOK_SECRET_MISSING'));
      return;
    }

    if (!env?.TELEGRAM_WEBHOOK_SECRET || !timingSafeEqualText(supplied, env.TELEGRAM_WEBHOOK_SECRET)) {
      next(new ForbiddenError('Invalid Telegram webhook secret', 'TELEGRAM_WEBHOOK_SECRET_INVALID'));
      return;
    }

    next();
  };
}
