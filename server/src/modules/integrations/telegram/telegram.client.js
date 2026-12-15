import { hashToken } from '../../../shared/crypto.js';

const TELEGRAM_API_ORIGIN = 'https://api.telegram.org';
const DEFAULT_TIMEOUT_MS = 10_000;
const ALLOWED_METHODS = new Set([
  'getMe',
  'getWebhookInfo',
  'setWebhook',
  'deleteWebhook',
  'sendMessage',
  'answerCallbackQuery',
  'editMessageReplyMarkup',
]);

/**
 * Derive a deterministic non-secret storage key identifying one configured Telegram bot.
 * Avoids storing the raw bot token in TelegramUpdateReceipt rows or logs.
 */
export function deriveTelegramBotKey(botToken) {
  if (!botToken || typeof botToken !== 'string') {
    throw new Error('deriveTelegramBotKey requires a non-empty bot token');
  }

  return hashToken(botToken).slice(0, 24);
}

/**
 * Extract a bounded positive integer retry_after value from a Telegram 429 error payload.
 */
function parseRetryAfterSec(parsedBody) {
  const value = Number(parsedBody?.parameters?.retry_after);

  if (Number.isInteger(value) && value > 0) {
    return Math.min(value, 3600);
  }

  return 30;
}

/**
 * Classify a rejected HTTP response from the Telegram Bot API without retaining raw response text.
 */
function classifyRejectedResponse(status, parsedBody) {
  if (status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      errorCode: 'TELEGRAM_RATE_LIMITED',
      retryAfterSec: parseRetryAfterSec(parsedBody),
    };
  }

  const description =
    typeof parsedBody?.description === 'string' ? parsedBody.description.toLowerCase() : '';

  if (
    status === 403 ||
    (status === 400 &&
      (description.includes('bot was blocked') ||
        description.includes('user is deactivated') ||
        description.includes('chat not found')))
  ) {
    return {
      ok: false,
      status: 'PERMANENT_BLOCKED',
      errorCode: 'TELEGRAM_BOT_BLOCKED',
    };
  }

  if (status === 401 || status === 404) {
    return {
      ok: false,
      status: 'TRANSIENT_ERROR',
      errorCode: 'TELEGRAM_BOT_AUTH_ERROR',
    };
  }

  if (status >= 500) {
    return {
      ok: false,
      status: 'TRANSIENT_ERROR',
      errorCode: `TELEGRAM_HTTP_${status}`,
    };
  }

  return {
    ok: false,
    status: 'TRANSIENT_ERROR',
    errorCode: `TELEGRAM_HTTP_${status}`,
  };
}

/**
 * Create a sanitized, injectable Telegram Bot API client.
 * Never logs token-bearing URLs, chat identifiers, or raw provider payloads.
 */
export function createTelegramClient({
  botToken,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  apiOrigin = TELEGRAM_API_ORIGIN,
  logger = null,
} = {}) {
  if (!botToken || typeof botToken !== 'string' || /[\s/?#]/.test(botToken)) {
    throw new Error('TELEGRAM_BOT_TOKEN must be a non-empty token without whitespace or path characters');
  }

  const normalizedOrigin = apiOrigin.replace(/\/+$/, '');
  const botKey = deriveTelegramBotKey(botToken);

  /** Execute one bounded POST request against the Telegram Bot API without retrying unsafe writes. */
  async function call(method, payload = {}) {
    if (!ALLOWED_METHODS.has(method)) {
      throw new Error(`Unsupported Telegram Bot API method: ${method}`);
    }

    let response;
    let parsedBody = null;

    try {
      response = await fetchImpl(`${normalizedOrigin}/bot${botToken}/${method}`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      logger?.warn(
        { method, botKey, errorCode: err?.name === 'TimeoutError' ? 'TELEGRAM_TIMEOUT' : 'TELEGRAM_NETWORK_ERROR' },
        'Telegram Bot API request failed before response',
      );

      return {
        ok: false,
        status: 'UNCERTAIN',
        errorCode: err?.name === 'TimeoutError' ? 'TELEGRAM_TIMEOUT' : 'TELEGRAM_NETWORK_ERROR',
      };
    }

    try {
      parsedBody = await response.json();
    } catch {
      logger?.warn(
        { method, botKey, httpStatus: response.status, errorCode: 'TELEGRAM_INVALID_JSON' },
        'Telegram Bot API returned unreadable JSON',
      );

      return {
        ok: false,
        status: response.ok ? 'UNCERTAIN' : response.status >= 500 ? 'TRANSIENT_ERROR' : 'UNCERTAIN',
        errorCode: 'TELEGRAM_INVALID_JSON',
      };
    }

    if (!response.ok || parsedBody?.ok !== true || parsedBody.result === undefined) {
      const classified = classifyRejectedResponse(response.status, parsedBody);

      logger?.warn(
        { method, botKey, httpStatus: response.status, errorCode: classified.errorCode },
        'Telegram Bot API rejected request',
      );

      return classified;
    }

    return { ok: true, result: parsedBody.result };
  }

  /** Fetch verified bot identity metadata without exposing the bot token. */
  async function getMe() {
    const res = await call('getMe');

    if (!res.ok) {
      throw Object.assign(new Error(`Telegram getMe failed: ${res.errorCode}`), {
        code: res.errorCode,
      });
    }

    return res.result;
  }

  /** Read current Bot API webhook registration status. */
  async function getWebhookInfo() {
    const res = await call('getWebhookInfo');

    if (!res.ok) {
      throw Object.assign(new Error(`Telegram getWebhookInfo failed: ${res.errorCode}`), {
        code: res.errorCode,
      });
    }

    return res.result;
  }

  /** Register an HTTPS Telegram webhook endpoint with a verified secret header and allowed updates. */
  async function setWebhook({
    url,
    secretToken,
    allowedUpdates = ['message', 'callback_query'],
    dropPendingUpdates = false,
  }) {
    const res = await call('setWebhook', {
      url,
      secret_token: secretToken,
      allowed_updates: allowedUpdates,
      drop_pending_updates: dropPendingUpdates,
    });

    if (!res.ok) {
      throw Object.assign(new Error(`Telegram setWebhook failed: ${res.errorCode}`), {
        code: res.errorCode,
      });
    }

    return res.result;
  }

  /** Remove any active Bot API webhook registration cleanly. */
  async function deleteWebhook({ dropPendingUpdates = false } = {}) {
    const res = await call('deleteWebhook', {
      drop_pending_updates: dropPendingUpdates,
    });

    if (!res.ok) {
      throw Object.assign(new Error(`Telegram deleteWebhook failed: ${res.errorCode}`), {
        code: res.errorCode,
      });
    }

    return res.result;
  }

  /** Send a private chat text message and return normalized transport delivery status. */
  async function sendMessage({ chatId, text, replyMarkup = null, disableWebPagePreview = true }) {
    const res = await call('sendMessage', {
      chat_id: chatId,
      text,
      link_preview_options: { is_disabled: disableWebPagePreview },
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });

    if (!res.ok) {
      return res;
    }

    const messageId = res.result?.message_id;

    if (!Number.isSafeInteger(messageId) || messageId <= 0) {
      return {
        status: 'UNCERTAIN',
        errorCode: 'TELEGRAM_MISSING_MESSAGE_ID',
      };
    }

    return {
      status: 'ACCEPTED',
      providerMessageId: String(messageId),
    };
  }

  /** Acknowledge an inline callback button query post-commit without leaking secrets. */
  async function answerCallbackQuery({ callbackQueryId, text = '', showAlert = false }) {
    return call('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      ...(text ? { text: String(text).slice(0, 180) } : {}),
      show_alert: Boolean(showAlert),
    });
  }

  /** Clear or update an inline keyboard on a previously sent Telegram message post-commit. */
  async function editMessageReplyMarkup({
    chatId,
    messageId,
    replyMarkup = { inline_keyboard: [] },
  }) {
    const numericMessageId = Number(messageId);

    if (!Number.isSafeInteger(numericMessageId) || numericMessageId <= 0) {
      return { ok: false, status: 'TRANSIENT_ERROR', errorCode: 'TELEGRAM_INVALID_MESSAGE_ID' };
    }

    return call('editMessageReplyMarkup', {
      chat_id: chatId,
      message_id: numericMessageId,
      reply_markup: replyMarkup,
    });
  }

  return {
    botKey,
    call,
    getMe,
    getWebhookInfo,
    setWebhook,
    deleteWebhook,
    sendMessage,
    answerCallbackQuery,
    editMessageReplyMarkup,
  };
}
