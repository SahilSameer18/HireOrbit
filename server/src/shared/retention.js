export const SOURCE_RECEIPT_RETENTION_DAYS = 90;
export const REVIEW_AUDIT_RETENTION_DAYS = 30;
export const OAUTH_ATTEMPT_TTL_MINUTES = 10;
export const TELEGRAM_PAIRING_TTL_MINUTES = 10;
export const TELEGRAM_RECEIPT_RETENTION_DAYS = 7;
export const BOT_ACTION_MAX_TTL_HOURS = 48;
export const BOT_ACTION_RECEIPT_RETENTION_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;

/**
 * Compute bounded retention expiry for durable dedup receipts covering the backfill/recovery horizon.
 */
export function computeReceiptExpiry({
  now = new Date(),
  retentionDays = SOURCE_RECEIPT_RETENTION_DAYS,
} = {}) {
  return new Date(now.getTime() + retentionDays * MS_PER_DAY);
}

/**
 * Compute short-lived expiration timestamp for pending OAuth state/PKCE attempts.
 */
export function computeOAuthAttemptExpiry({
  now = new Date(),
  ttlMinutes = OAUTH_ATTEMPT_TTL_MINUTES,
} = {}) {
  return new Date(now.getTime() + ttlMinutes * MS_PER_MINUTE);
}

/**
 * Compute short-lived expiration timestamp for single-use Telegram pairing codes.
 */
export function computeTelegramPairingExpiry({
  now = new Date(),
  ttlMinutes = TELEGRAM_PAIRING_TTL_MINUTES,
} = {}) {
  return new Date(now.getTime() + ttlMinutes * MS_PER_MINUTE);
}

/**
 * Compute 7-day bounded retention expiry for Telegram webhook update dedup receipts.
 */
export function computeTelegramReceiptExpiry({
  now = new Date(),
  retentionDays = TELEGRAM_RECEIPT_RETENTION_DAYS,
} = {}) {
  return new Date(now.getTime() + retentionDays * MS_PER_DAY);
}

/**
 * Purge expired temporary auth/audit/receipt rows without expiring open requests, open tasks, or active receipts.
 */
export async function purgeExpiredOperationalState(
  dbOrTx,
  { now = new Date(), userId = null } = {},
) {
  const client = dbOrTx.prisma || dbOrTx;
  const ownerFilter = userId ? { userId } : {};

  /** Delete a bounded page of expired rows while retaining the same ownership/expiry predicates. */
  async function purge(model, where) {
    const rows = await model.findMany({ where, select: { id: true }, take: 1000 });

    return model.deleteMany({ where: { ...where, id: { in: rows.map((row) => row.id) } } });
  }

  // Delete consumed or expired OAuth attempts so PKCE ciphertexts and state hashes do not linger.
  const oauthDeleted = await purge(client.oAuthAttempt, {
    ...ownerFilter,
    OR: [{ expiresAt: { lte: now } }, { consumedAt: { not: null } }],
  });

  // Delete expired audit entries while preserving non-expired operational history.
  const auditDeleted = await purge(client.auditLog, {
    ...ownerFilter,
    expiresAt: { lte: now },
  });

  // Delete only bounded receipts past their backfill/recovery retention expiry.
  const receiptDeleted = await purge(client.sourceReceipt, {
    ...ownerFilter,
    expiryAt: { lte: now },
  });

  // Delete consumed, superseded, or expired Telegram pairing attempts.
  const pairingDeleted = client.telegramPairingAttempt
    ? await purge(client.telegramPairingAttempt, {
        ...ownerFilter,
        OR: [{ expiresAt: { lte: now } }, { consumedAt: { not: null } }, { supersededAt: { not: null } }],
      })
    : { count: 0 };

  // Installation pairing capabilities have no historical retention requirement.
  if (client.extensionPairing) {
    await purge(client.extensionPairing, {
      ...ownerFilter,
      OR: [{ expiresAt: { lte: now } }, { consumedAt: { not: null } }],
    });
  }

  // Delete expired Telegram webhook update dedup receipts.
  const telegramReceiptsDeleted = client.telegramUpdateReceipt
    ? await purge(client.telegramUpdateReceipt, {
        ...(userId ? { userId } : {}),
        expiresAt: { lte: now },
      })
    : { count: 0 };

  // Delete expired BotAction capability receipts past their 7-day idempotency retention horizon.
  const botActionCutoff = new Date(now.getTime() - BOT_ACTION_RECEIPT_RETENTION_DAYS * MS_PER_DAY);
  const botActionsDeleted = client.botAction
    ? await purge(client.botAction, {
        ...ownerFilter,
        expiresAt: { lte: botActionCutoff },
      })
    : { count: 0 };

  return {
    oauthAttemptsDeleted: oauthDeleted.count,
    auditsDeleted: auditDeleted.count,
    receiptsDeleted: receiptDeleted.count,
    telegramPairingAttemptsDeleted: pairingDeleted.count,
    telegramUpdateReceiptsDeleted: telegramReceiptsDeleted.count,
    botActionsDeleted: botActionsDeleted.count,
  };
}
