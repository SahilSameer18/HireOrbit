import { createTelegramClient } from '../server/src/modules/integrations/telegram/telegram.client.js';

const WEBHOOK_PATH = '/api/v1/webhooks/telegram';
const SECRET_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;

/**
 * Validate the HTTPS webhook target URL cleanly without exposing credentials or query params.
 */
function parseWebhookTarget(rawUrl) {
  let parsed;

  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Provide a valid HTTPS URL via TELEGRAM_WEBHOOK_URL or --url=<https://...>.');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== WEBHOOK_PATH
  ) {
    throw new Error(
      `Webhook URL must use HTTPS with exact path ${WEBHOOK_PATH} and no credentials, query, or hash.`,
    );
  }

  return parsed.toString();
}

/**
 * Configure or remove the Telegram Bot API webhook without printing secrets or token-bearing URLs.
 */
async function main() {
  const args = process.argv.slice(2);
  const deleteMode = args.includes('--delete');
  const dropPending = args.includes('--drop-pending');
  const urlFlag = args.find((arg) => arg.startsWith('--url='));
  const targetUrl = urlFlag ? urlFlag.slice('--url='.length) : process.env.TELEGRAM_WEBHOOK_URL;
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  const client = createTelegramClient({ botToken });
  const bot = await client.getMe();

  if (deleteMode) {
    await client.deleteWebhook({ dropPendingUpdates: dropPending });
    const info = await client.getWebhookInfo();

    console.log(
      JSON.stringify({
        action: 'deleted',
        botUsername: bot.username || null,
        webhookConfigured: Boolean(info.url),
        pendingUpdateCount: info.pending_update_count || 0,
      }),
    );
    return;
  }

  if (!SECRET_PATTERN.test(webhookSecret || '')) {
    throw new Error('TELEGRAM_WEBHOOK_SECRET must be 32-256 characters matching [A-Za-z0-9_-].');
  }

  const normalizedUrl = parseWebhookTarget(targetUrl);

  await client.setWebhook({
    url: normalizedUrl,
    secretToken: webhookSecret,
    allowedUpdates: ['message', 'callback_query'],
    dropPendingUpdates: dropPending,
  });

  const info = await client.getWebhookInfo();

  console.log(
    JSON.stringify({
      action: 'configured',
      botUsername: bot.username || null,
      webhookConfigured: Boolean(info.url),
      webhookPath: WEBHOOK_PATH,
      pendingUpdateCount: info.pending_update_count || 0,
      allowedUpdates: info.allowed_updates || ['message', 'callback_query'],
    }),
  );
}

main().catch((error) => {
  console.error(error?.message || 'Telegram webhook configuration failed.');
  process.exitCode = 1;
});
