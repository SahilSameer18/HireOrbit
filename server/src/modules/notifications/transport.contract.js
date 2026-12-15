export const TELEGRAM_DELIVERY_STATUSES = [
  'ACCEPTED',
  'RATE_LIMITED',
  'PERMANENT_BLOCKED',
  'TRANSIENT_ERROR',
  'UNCERTAIN',
];

/**
 * Normalize and validate an injectable Telegram transport delivery result so 3.2 dispatch
 * never stores unverified provider acknowledgments or raw secret details.
 */
export function normalizeTelegramTransportResult(result) {
  if (!result || typeof result !== 'object') {
    return { status: 'UNCERTAIN', errorCode: 'TELEGRAM_EMPTY_RESPONSE', retryAfterSec: null };
  }

  if (result.status === 'ACCEPTED') {
    const msgId = result.providerMessageId ? String(result.providerMessageId).trim() : '';

    if (!msgId) {
      return {
        status: 'UNCERTAIN',
        errorCode: 'TELEGRAM_MISSING_MESSAGE_ID',
        retryAfterSec: null,
      };
    }

    return { status: 'ACCEPTED', providerMessageId: msgId };
  }

  if (result.status === 'RATE_LIMITED') {
    const retryAfterSec =
      Number.isInteger(result.retryAfterSec) && result.retryAfterSec > 0
        ? Math.min(result.retryAfterSec, 3600)
        : 30;

    return {
      status: 'RATE_LIMITED',
      errorCode: 'TELEGRAM_RATE_LIMITED',
      retryAfterSec,
    };
  }

  if (result.status === 'PERMANENT_BLOCKED') {
    return {
      status: 'PERMANENT_BLOCKED',
      errorCode: String(result.errorCode || 'TELEGRAM_BOT_BLOCKED').slice(0, 64),
      retryAfterSec: null,
    };
  }

  if (result.status === 'TRANSIENT_ERROR') {
    return {
      status: 'TRANSIENT_ERROR',
      errorCode: String(result.errorCode || 'TELEGRAM_TRANSIENT_ERROR').slice(0, 64),
      retryAfterSec: null,
    };
  }

  return {
    status: 'UNCERTAIN',
    errorCode: String(result.errorCode || 'TELEGRAM_DELIVERY_UNCERTAIN').slice(0, 64),
    retryAfterSec: null,
  };
}
