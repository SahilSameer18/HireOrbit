import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const ENV_FILE = fileURLToPath(new URL('../../server/.env', import.meta.url));
const MAX_BODY_BYTES = 32_768;

/** Keep provider URLs, credentials, personal payloads, and transport errors out of output. */
export function createTelegramClient(token, fetchImpl = fetch) {
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token || '')) {
    throw new Error('Configure TELEGRAM_BOT_TOKEN in server/.env.');
  }

  return async function call(method, body = {}) {
    if (!['getMe', 'getWebhookInfo', 'getUpdates', 'sendMessage', 'answerCallbackQuery', 'setWebhook', 'deleteWebhook'].includes(method)) {
      throw new Error('Unsupported spike method.');
    }

    let response;
    let result;

    try {
      response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(method === 'getUpdates' ? 20_000 : 15_000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      result = await response.json();
    } catch {
      throw new Error(`Telegram ${method}: network or response failure; request not retried.`);
    }

    if (!response.ok || result?.ok !== true || result.result === undefined) {
      const retry = Number.isSafeInteger(result?.parameters?.retry_after)
        ? ` Retry after ${result.parameters.retry_after}s.`
        : '';
      throw new Error(`Telegram ${method}: rejected (HTTP ${response.status}).${retry}`);
    }

    return result.result;
  };
}

/** Bind one synthetic session to the private user who redeems its random start code. */
export function createSession({ now = Date.now, ttlMs = 600_000 } = {}) {
  const code = randomBytes(24).toString('base64url');
  const action = randomBytes(24).toString('base64url');
  const expiresAt = now() + ttlMs;
  const seen = new Set();
  let identity;
  let messageId;
  let consumed = false;

  return {
    code,
    action,
    setMessageId(value) {
      if (!Number.isSafeInteger(value) || value <= 0) {
        throw new Error('Telegram sendMessage returned no valid message ID.');
      }
      messageId = value;
    },
    accept(update) {
      if (now() >= expiresAt || !Number.isSafeInteger(update?.update_id) || update.update_id < 0) {
        return { kind: 'ignored' };
      }
      if (seen.has(update.update_id)) {
        return { kind: 'duplicate' };
      }
      if (seen.size >= 1000) {
        throw new Error('Spike update limit reached; restart the experiment.');
      }
      seen.add(update.update_id);

      const message = update.message;
      if (!identity && message?.text === `/start ${code}` && message.chat?.type === 'private' &&
          Number.isSafeInteger(message.from?.id) && message.from.id > 0 &&
          message.chat.id === message.from.id && message.from.is_bot === false) {
        identity = { chatId: message.chat.id, userId: message.from.id };
        return { kind: 'paired', ...identity };
      }

      const callback = update.callback_query;
      if (identity && messageId && !consumed && callback?.data === action &&
          typeof callback.id === 'string' && callback.id.length > 0 && callback.id.length <= 256 &&
          callback.from?.id === identity.userId && callback.from.is_bot === false &&
          callback.message?.chat?.type === 'private' &&
          callback.message.chat.id === identity.chatId && callback.message.message_id === messageId) {
        consumed = true;
        return { kind: 'confirmed', callbackId: callback.id };
      }

      return { kind: 'ignored' };
    },
  };
}

/** Exercise secret-header and bounded JSON handling without any application or provider side effects. */
export function createWebhookHandler(secret, { onAccepted = () => {} } = {}) {
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret || '')) {
    throw new Error('Configure a 32–256 character TELEGRAM_WEBHOOK_SECRET.');
  }

  return async function webhook(req, res) {
    const finish = (status) => {
      res.writeHead(status);
      res.end();
    };

    if (req.method !== 'POST' || req.url !== '/telegram-spike') {
      finish(404);
      return;
    }

    const supplied = req.headers['x-telegram-bot-api-secret-token'];
    if (typeof supplied !== 'string' || Buffer.byteLength(supplied) !== Buffer.byteLength(secret) ||
        !timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) {
      finish(403);
      return;
    }

    let size = 0;
    const chunks = [];

    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          finish(413);
          return;
        }
        chunks.push(chunk);
      }

      const update = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) {
        finish(400);
        return;
      }
      await onAccepted(update);
    } catch {
      finish(400);
      return;
    }

    finish(200);
  };
}

/** Poll only an unregistered test bot; send once after explicit private-chat start consent. */
export async function exercise(call, { log = console.log, durationMs = 180_000 } = {}) {
  const bot = await call('getMe');
  const webhook = await call('getWebhookInfo');
  if (webhook.url) {
    throw new Error('A webhook is configured. Polling refused; existing webhook was left unchanged.');
  }
  if (!/^[A-Za-z0-9_]+$/.test(bot.username || '') || bot.is_bot !== true) {
    throw new Error('Unexpected bot identity.');
  }

  const session = createSession();
  log(`Open this one-time link and press Start: https://t.me/${bot.username}?start=${session.code}`);
  const until = Date.now() + durationMs;
  let offset;
  let paired = false;

  while (Date.now() < until) {
    const updates = await call('getUpdates', { timeout: 10, limit: 50, ...(offset === undefined ? {} : { offset }) });
    if (!Array.isArray(updates)) {
      throw new Error('Unexpected getUpdates response.');
    }

    for (const update of updates) {
      if (Number.isSafeInteger(update?.update_id) && update.update_id >= 0) {
        offset = Math.max(offset || 0, update.update_id + 1);
      }
      const event = session.accept(update);

      if (event.kind === 'paired') {
        paired = true;
        const sent = await call('sendMessage', {
          chat_id: event.chatId,
          text: 'HireOrbit feasibility test. No real application or task is changed. Tap Confirm test.',
          reply_markup: { inline_keyboard: [[{ text: 'Confirm test', callback_data: session.action }]] },
        });
        session.setMessageId(sent?.message_id);
        log('Synthetic notification accepted by Telegram. Tap Confirm test on your phone.');
      }

      if (event.kind === 'confirmed') {
        await call('answerCallbackQuery', { callback_query_id: event.callbackId, text: 'Test confirmed.' });
        log('Private-chat button callback verified. No task was modified.');
        return { confirmed: true };
      }
    }
  }

  log(paired ? 'Message accepted; button confirmation not observed before timeout.' : 'No matching private-chat Start observed before timeout.');
  return { confirmed: false };
}

/** Temporarily register only this spike endpoint, verify HTTPS rejection, and clean up our registration. */
export async function exerciseWebhook(call, {
  url,
  secret,
  log = console.log,
  durationMs = 180_000,
  fetchImpl = fetch,
}) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search ||
      endpoint.hash || endpoint.pathname !== '/telegram-spike') {
    throw new Error('Webhook URL must be HTTPS with path /telegram-spike and no credentials/query.');
  }

  const existing = await call('getWebhookInfo');
  if (existing.url) {
    throw new Error('A webhook already exists; temporary registration refused.');
  }

  const bot = await call('getMe');
  if (bot.is_bot !== true || !/^[A-Za-z0-9_]+$/.test(bot.username || '')) {
    throw new Error('Unexpected bot identity.');
  }
  const session = createSession();
  let complete;
  const confirmed = new Promise((resolve) => { complete = resolve; });
  const handler = createWebhookHandler(secret, {
    onAccepted: async (update) => {
      const event = session.accept(update);
      if (event.kind === 'paired') {
        const sent = await call('sendMessage', {
          chat_id: event.chatId,
          text: 'HireOrbit HTTPS webhook test. Tap Confirm webhook. No real task is changed.',
          reply_markup: { inline_keyboard: [[{ text: 'Confirm webhook', callback_data: session.action }]] },
        });
        session.setMessageId(sent?.message_id);
        log('Telegram Start received over HTTPS; synthetic notification accepted. Tap Confirm webhook.');
      }
      if (event.kind === 'confirmed') {
        await call('answerCallbackQuery', { callback_query_id: event.callbackId, text: 'Webhook test confirmed.' });
        complete(true);
      }
    },
  });
  const server = createServer(handler);
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  let attempted = false;
  let timer;

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(8788, '127.0.0.1', resolve);
    });

    for (const supplied of [undefined, 'incorrect-secret']) {
      const response = await fetchImpl(endpoint.href, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body: '{"update_id":0}',
        headers: supplied ? { 'x-telegram-bot-api-secret-token': supplied } : {},
      });
      if (response.status !== 403) {
        throw new Error('Public HTTPS endpoint did not reject an invalid secret.');
      }
      await response.arrayBuffer();
    }
    const response = await fetchImpl(endpoint.href, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body: '{"update_id":0}',
      headers: { 'x-telegram-bot-api-secret-token': secret },
    });
    if (response.status !== 200) {
      throw new Error('Public HTTPS endpoint did not accept the configured secret.');
    }
    await response.arrayBuffer();
    log('Public HTTPS probe passed: missing/wrong secret rejected; configured secret accepted.');

    attempted = true;
    if (await call('setWebhook', {
      url: endpoint.href, secret_token: secret, allowed_updates: ['message', 'callback_query'],
    }) !== true) {
      throw new Error('Telegram did not confirm webhook registration.');
    }
    if ((await call('getWebhookInfo')).url !== endpoint.href) {
      throw new Error('Registered webhook URL did not match the experiment endpoint.');
    }
    log(`Open this one-time webhook link and press Start: https://t.me/${bot.username}?start=${session.code}`);

    const success = await Promise.race([
      confirmed,
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), durationMs); }),
    ]);
    log(success ? 'Telegram HTTPS Start and button callback verified.' : 'Webhook registered, but interactive confirmation timed out.');
    return { confirmed: success };
  } finally {
    clearTimeout(timer);
    try {
      if (attempted && (await call('getWebhookInfo')).url === endpoint.href) {
        if (await call('deleteWebhook', { drop_pending_updates: false }) !== true) {
          throw new Error('Temporary webhook removal was not confirmed.');
        }
        if ((await call('getWebhookInfo')).url) {
          throw new Error('Webhook remains configured; inspect bot registration.');
        }
        log('Temporary webhook removed; pending updates were not discarded.');
      }
    } finally {
      await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    }
  }
}

/** Load backend-only settings without enabling the application Telegram integration. */
async function main() {
  let local = {};
  try {
    local = parseEnv(readFileSync(ENV_FILE, 'utf8'));
  } catch {
    throw new Error('Could not read server/.env.');
  }
  const env = { ...local, ...process.env };
  const mode = process.argv[2] || 'check';

  if (mode === 'serve') {
    const handler = createWebhookHandler(env.TELEGRAM_WEBHOOK_SECRET);
    const server = createServer(handler);
    server.requestTimeout = 15_000;
    server.headersTimeout = 10_000;
    server.listen(8788, '127.0.0.1', () => {
      console.log('Local secret-header probe listening at http://127.0.0.1:8788/telegram-spike. No webhook is registered.');
    });
    return;
  }

  const call = createTelegramClient(env.TELEGRAM_BOT_TOKEN);
  if (mode === 'webhook') {
    try {
      const result = await exerciseWebhook(call, {
        url: process.argv[3], secret: env.TELEGRAM_WEBHOOK_SECRET,
      });
      if (!result.confirmed) {
        process.exitCode = 1;
      }
    } catch {
      throw new Error('Webhook experiment failed. Check tunnel availability and rerun the read-only check to verify registration cleanup.');
    }
    return;
  }
  if (mode === 'exercise') {
    const result = await exercise(call);
    if (!result.confirmed) {
      process.exitCode = 1;
    }
    return;
  }
  if (mode !== 'check') {
    throw new Error('Usage: node spikes/telegram/check-telegram.mjs [check|exercise|serve|webhook HTTPS_URL]');
  }

  const bot = await call('getMe');
  if (bot.is_bot !== true || !Number.isSafeInteger(bot.id)) {
    throw new Error('Unexpected bot identity.');
  }
  const webhook = await call('getWebhookInfo');
  console.log(JSON.stringify({ botVerified: true, webhookConfigured: Boolean(webhook.url), pendingUpdates: webhook.pending_update_count }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
