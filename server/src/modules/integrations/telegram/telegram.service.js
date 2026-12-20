import { generateOpaqueToken, hashToken } from '../../../shared/crypto.js';
import {
  computeTelegramPairingExpiry,
  computeTelegramReceiptExpiry,
} from '../../../shared/retention.js';
import { lockOwnerTransaction, withOwnerTransaction } from '../../../shared/transaction.js';
import { UnauthorizedError } from '../../../utils/errors.js';
import { resolveGuardianPreferences } from '../../notifications/guardian.policy.js';
import { deriveTelegramBotKey } from './telegram.client.js';

const START_COMMAND_REGEX = /^\/start(?:\s+([A-Za-z0-9_-]{8,128}))?(?:\s+.*)?$/i;
const SAFE_USERNAME_REGEX = /^[A-Za-z0-9_]{3,64}$/;

/**
 * Build owner-scoped Telegram pairing, disconnect, status, and authenticated webhook ingestion.
 */
export function createTelegramService({
  db,
  env,
  telegramClient = null,
  commandHandler = null,
  callbackHandler = null,
  lookupBotUsername = false,
  logger = null,
}) {
  let cachedBotUsername = null;

  /** Resolve bot username once if an explicit client or live lookup is enabled; fails open cleanly offline. */
  async function resolveBotUsername() {
    if (cachedBotUsername) {
      return cachedBotUsername;
    }

    if (!telegramClient?.getMe || (!lookupBotUsername && env.NODE_ENV === 'test')) {
      return null;
    }

    try {
      const me = await telegramClient.getMe();

      if (SAFE_USERNAME_REGEX.test(me?.username || '')) {
        cachedBotUsername = me.username;
        return cachedBotUsername;
      }
    } catch {
      logger?.warn(
        { errorCode: 'TELEGRAM_BOT_LOOKUP_FAILED' },
        'Unable to resolve Telegram bot username for pairing deep link',
      );
    }

    return null;
  }

  /** Record one deduplicated webhook update receipt inside the caller's database transaction. */
  async function recordUpdateReceipt(tx, { botKey, updateId, userId = null, disposition, now }) {
    return tx.telegramUpdateReceipt.create({
      data: {
        botKey,
        updateId,
        userId,
        disposition,
        expiresAt: computeTelegramReceiptExpiry({ now }),
      },
    });
  }

  /**
   * Atomically claim an unexpired, single-use Telegram pairing code for an active session
   * and create or rotate the owner's TelegramBinding without allowing cross-account takeover.
   */
  async function redeemPairingCode(tx, { code, chatId, telegramUserId, now }) {
    const codeHash = hashToken(code);
    const owner = await tx.telegramPairingAttempt.findUnique({
      where: { codeHash },
      select: { userId: true },
    });

    if (owner) {
      // Match initiation/disconnect lock order before locking the single-use attempt.
      await lockOwnerTransaction(tx, owner.userId);
    }

    const attemptRows = await tx.$queryRaw`
      SELECT "id", "userId", "sessionId", "expiresAt", "consumedAt", "supersededAt"
      FROM "TelegramPairingAttempt"
      WHERE "codeHash" = ${codeHash}
      FOR UPDATE
    `;
    const attempt = attemptRows[0];

    if (!attempt || attempt.consumedAt || attempt.supersededAt || attempt.expiresAt <= now) {
      return {
        ok: false,
        disposition: 'PAIR_REJECTED',
        userId: attempt?.userId || null,
        replyText:
          'This pairing code is invalid or expired. Generate a fresh code inside HireOrbit Coverage.',
      };
    }

    const [session] = await tx.$queryRaw`
      SELECT "id" FROM "Session"
      WHERE "id" = ${attempt.sessionId} AND "userId" = ${attempt.userId}
        AND "revokedAt" IS NULL AND "expiresAt" > ${now}
      FOR SHARE
    `;

    if (!session) {
      return {
        ok: false,
        disposition: 'PAIR_SESSION_INVALID',
        userId: attempt.userId,
        replyText:
          'Your HireOrbit browser session is no longer active. Sign in and generate a new code.',
      };
    }

    const activeConflict = await tx.telegramBinding.findFirst({
      where: {
        isActive: true,
        userId: { not: attempt.userId },
        OR: [{ chatId }, { telegramUserId }],
      },
      select: { id: true },
    });

    if (activeConflict) {
      return {
        ok: false,
        disposition: 'PAIR_CONFLICT',
        userId: attempt.userId,
        replyText:
          'Unable to pair this Telegram account because it is already linked elsewhere. Disconnect the other binding first.',
      };
    }

    await tx.telegramPairingAttempt.update({
      where: { id: attempt.id },
      data: { consumedAt: now },
    });

    const userConnections = await tx.integrationConnection.findMany({
      where: { userId: attempt.userId, kind: 'TELEGRAM' },
      select: { id: true, externalAccountKey: true, status: true },
    });

    const staleConnectionIds = userConnections
      .filter((conn) => conn.externalAccountKey !== chatId && conn.status !== 'DISCONNECTED')
      .map((conn) => conn.id);

    if (staleConnectionIds.length > 0) {
      await tx.integrationConnection.updateMany({
        where: { id: { in: staleConnectionIds }, userId: attempt.userId },
        data: {
          status: 'DISCONNECTED',
          disconnectedAt: now,
          generation: { increment: 1 },
        },
      });
    }

    await tx.telegramBinding.updateMany({
      where: { userId: attempt.userId, isActive: true },
      data: { isActive: false },
    });

    const matchingConn = userConnections.find((conn) => conn.externalAccountKey === chatId);
    const connection = matchingConn
      ? await tx.integrationConnection.update({
          where: { id: matchingConn.id },
          data: {
            status: 'CONNECTED',
            disconnectedAt: null,
            lastErrorCode: null,
            lastSuccessAt: now,
            generation: { increment: 1 },
          },
        })
      : await tx.integrationConnection.create({
          data: {
            userId: attempt.userId,
            kind: 'TELEGRAM',
            externalAccountKey: chatId,
            status: 'CONNECTED',
            generation: 1,
            lastSuccessAt: now,
          },
        });

    await tx.telegramBinding.upsert({
      where: { connectionId: connection.id },
      create: {
        connectionId: connection.id,
        userId: attempt.userId,
        telegramUserId,
        chatId,
        isActive: true,
        pairedAt: now,
        blockedAt: null,
      },
      update: {
        telegramUserId,
        chatId,
        isActive: true,
        pairedAt: now,
        blockedAt: null,
      },
    });

    await tx.notificationOutbox.updateMany({
      where: {
        userId: attempt.userId,
        channel: 'TELEGRAM',
        OR: [
          { state: { in: ['QUEUED', 'FAILED'] } },
          { state: 'SENDING', leaseUntil: { lte: now } },
        ],
      },
      data: {
        state: 'CANCELLED',
        leaseUntil: null,
        lastErrorCode: 'TELEGRAM_REPAIRED',
      },
    });

    await tx.coverageGap.updateMany({
      where: {
        userId: attempt.userId,
        sourceKey: 'TELEGRAM',
        state: 'OPEN',
      },
      data: {
        state: 'RESOLVED',
        observedUntil: now,
      },
    });

    return {
      ok: true,
      disposition: 'PAIRED',
      userId: attempt.userId,
      replyText: 'HireOrbit is paired with this private chat. Use /help for available commands.',
    };
  }

  /**
   * Mint a single-use 10-minute pairing code tied to the authenticated user session.
   * Supersedes any earlier unused pairing attempts for the owner.
   */
  async function initiatePair({ userId, sessionId }) {
    const now = new Date();
    const code = generateOpaqueToken(24);
    const codeHash = hashToken(code);
    const expiresAt = computeTelegramPairingExpiry({ now });

    await withOwnerTransaction(db, userId, async (tx) => {
      const session = await tx.session.findFirst({
        where: {
          id: sessionId,
          userId,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        select: { id: true },
      });

      if (!session) {
        throw new UnauthorizedError('Active session required to generate Telegram pairing code');
      }

      await tx.telegramPairingAttempt.updateMany({
        where: {
          userId,
          consumedAt: null,
          supersededAt: null,
        },
        data: { supersededAt: now },
      });

      await tx.telegramPairingAttempt.create({
        data: {
          userId,
          sessionId,
          codeHash,
          expiresAt,
        },
      });
    });

    const botUsername = await resolveBotUsername();

    return {
      code,
      startCommand: `/start ${code}`,
      deepLink: botUsername ? `https://t.me/${botUsername}?start=${code}` : null,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /**
   * Disconnect the owner's active Telegram binding, bump connection generation,
   * supersede open pairing attempts, and cancel queued Telegram alerts atomically.
   */
  async function disconnect({ userId }) {
    const now = new Date();

    const result = await withOwnerTransaction(db, userId, async (tx) => {
      await tx.telegramPairingAttempt.updateMany({
        where: {
          userId,
          consumedAt: null,
          supersededAt: null,
        },
        data: { supersededAt: now },
      });

      const connections = await tx.integrationConnection.findMany({
        where: {
          userId,
          kind: 'TELEGRAM',
          status: { not: 'DISCONNECTED' },
        },
        select: { id: true },
      });

      await tx.integrationConnection.updateMany({
        where: {
          userId,
          kind: 'TELEGRAM',
          status: { not: 'DISCONNECTED' },
        },
        data: {
          status: 'DISCONNECTED',
          disconnectedAt: now,
          generation: { increment: 1 },
        },
      });

      await tx.telegramBinding.updateMany({
        where: { userId, isActive: true },
        data: { isActive: false },
      });

      await tx.notificationOutbox.updateMany({
        where: {
          userId,
          channel: 'TELEGRAM',
          OR: [
            { state: { in: ['QUEUED', 'FAILED'] } },
            { state: 'SENDING', leaseUntil: { lte: now } },
          ],
        },
        data: {
          state: 'CANCELLED',
          leaseUntil: null,
          lastErrorCode: 'TELEGRAM_DISCONNECTED',
        },
      });

      await tx.coverageGap.updateMany({
        where: {
          userId,
          sourceKey: 'TELEGRAM',
          state: 'OPEN',
        },
        data: {
          state: 'RESOLVED',
          observedUntil: now,
        },
      });

      return { disconnected: connections.length > 0 };
    });

    return result;
  }

  /**
   * Return redacted Telegram integration health and detail mode for the authenticated owner.
   * Never discloses numeric chatId, telegramUserId, or pairing code hashes.
   */
  async function getStatus({ userId }) {
    const [user, connections, openGap, lastAccepted] = await Promise.all([
      db.prisma.user.findUnique({
        where: { id: userId },
        select: { settings: true },
      }),
      db.prisma.integrationConnection.findMany({
        where: { userId, kind: 'TELEGRAM' },
        orderBy: [{ updatedAt: 'desc' }],
        take: 1,
        include: {
          telegramBinding: {
            select: {
              isActive: true,
              pairedAt: true,
              blockedAt: true,
            },
          },
        },
      }),
      db.prisma.coverageGap.findFirst({
        where: {
          userId,
          sourceKey: 'TELEGRAM',
          state: 'OPEN',
        },
        orderBy: { observedFrom: 'desc' },
        select: {
          id: true,
          reason: true,
          observedFrom: true,
        },
      }),
      db.prisma.notificationOutbox.findFirst({
        where: {
          userId,
          channel: 'TELEGRAM',
          state: 'ACCEPTED',
        },
        orderBy: { acceptedAt: { sort: 'desc', nulls: 'last' } },
        select: { acceptedAt: true },
      }),
    ]);

    const prefs = resolveGuardianPreferences(user?.settings);
    const connection = connections[0] || null;
    const binding = connection?.telegramBinding || null;

    if (!connection) {
      return {
        status: 'NOT_CONNECTED',
        isPaired: false,
        detailMode: prefs.telegramPrivacyMode,
        pairedAt: null,
        blockedAt: null,
        lastAcceptedAt: lastAccepted?.acceptedAt?.toISOString() || null,
        lastErrorCode: null,
        openGap: null,
      };
    }

    const effectiveStatus =
      binding?.blockedAt || connection.status === 'REVOKED' ? 'REVOKED' : connection.status;

    return {
      status: effectiveStatus,
      isPaired: effectiveStatus === 'CONNECTED' && Boolean(binding?.isActive),
      detailMode: prefs.telegramPrivacyMode,
      pairedAt: binding?.pairedAt?.toISOString() || null,
      blockedAt: binding?.blockedAt?.toISOString() || null,
      lastAcceptedAt: lastAccepted?.acceptedAt?.toISOString() || null,
      lastErrorCode: connection.lastErrorCode || null,
      openGap: openGap
        ? {
            id: openGap.id,
            reason: openGap.reason,
            observedFrom: openGap.observedFrom.toISOString(),
          }
        : null,
    };
  }

  /**
   * Process one authenticated Telegram webhook update idempotently inside PostgreSQL,
   * executing provider replies strictly after the database transaction commits.
   */
  async function processWebhookUpdate({ update, now = new Date() }) {
    const botKey = deriveTelegramBotKey(env.TELEGRAM_BOT_TOKEN);
    const updateId = String(update.update_id);

    let postCommitEffects = [];
    let outcome;

    try {
      outcome = await db.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`telegram-update:${botKey}:${updateId}`}, 0))`;

          const result = await (async () => {
            const existingReceipt = await tx.telegramUpdateReceipt.findUnique({
              where: { botKey_updateId: { botKey, updateId } },
              select: { id: true, disposition: true },
            });

            if (existingReceipt) {
              return { duplicate: true, disposition: existingReceipt.disposition };
            }

            if (update.message) {
              const message = update.message;

              if (message.chat?.type !== 'private') {
                await recordUpdateReceipt(tx, {
                  botKey,
                  updateId,
                  disposition: 'IGNORED_NON_PRIVATE',
                  now,
                });
                return { duplicate: false, disposition: 'IGNORED_NON_PRIVATE' };
              }

              if (
                !message.from ||
                message.from.is_bot ||
                String(message.from.id) !== String(message.chat.id)
              ) {
                await recordUpdateReceipt(tx, {
                  botKey,
                  updateId,
                  disposition: 'IGNORED_BOT',
                  now,
                });
                return { duplicate: false, disposition: 'IGNORED_BOT' };
              }

              const chatId = String(message.chat.id);
              const telegramUserId = String(message.from.id);
              const text = typeof message.text === 'string' ? message.text.trim() : '';
              const startMatch = text.match(START_COMMAND_REGEX);

              if (startMatch && startMatch[1]) {
                const pairOutcome = await redeemPairingCode(tx, {
                  code: startMatch[1],
                  chatId,
                  telegramUserId,
                  now,
                });

                await recordUpdateReceipt(tx, {
                  botKey,
                  updateId,
                  userId: pairOutcome.userId,
                  disposition: pairOutcome.disposition,
                  now,
                });

                postCommitEffects.push({
                  type: 'sendMessage',
                  chatId,
                  text: pairOutcome.replyText,
                });

                return { duplicate: false, disposition: pairOutcome.disposition };
              }

              let binding = await tx.telegramBinding.findFirst({
                where: {
                  chatId,
                  telegramUserId,
                  isActive: true,
                  blockedAt: null,
                  connection: { status: 'CONNECTED' },
                },
                include: {
                  connection: { select: { id: true, generation: true, status: true } },
                },
              });

              if (binding) {
                await lockOwnerTransaction(tx, binding.userId);
                binding = await tx.telegramBinding.findFirst({
                  where: {
                    id: binding.id,
                    isActive: true,
                    blockedAt: null,
                    connection: { status: 'CONNECTED', generation: binding.connection.generation },
                  },
                  include: { connection: { select: { id: true, generation: true, status: true } } },
                });
              }

              if (!binding) {
                await recordUpdateReceipt(tx, {
                  botKey,
                  updateId,
                  disposition: 'IGNORED_UNPAIRED',
                  now,
                });

                postCommitEffects.push({
                  type: 'sendMessage',
                  chatId,
                  text: 'This chat is not paired with HireOrbit. Generate a pairing code in HireOrbit Coverage.',
                });

                return { duplicate: false, disposition: 'IGNORED_UNPAIRED' };
              }

              if (typeof commandHandler === 'function') {
                const cmdResult = await commandHandler(tx, {
                  userId: binding.userId,
                  binding,
                  chatId,
                  text,
                  now,
                });

                await recordUpdateReceipt(tx, {
                  botKey,
                  updateId,
                  userId: binding.userId,
                  disposition: cmdResult?.disposition || 'COMMAND_HANDLED',
                  now,
                });

                if (cmdResult?.replyText) {
                  postCommitEffects.push({
                    type: 'sendMessage',
                    chatId,
                    text: cmdResult.replyText,
                    replyMarkup: cmdResult.replyMarkup || null,
                  });
                }

                return {
                  duplicate: false,
                  disposition: cmdResult?.disposition || 'COMMAND_HANDLED',
                };
              }

              await recordUpdateReceipt(tx, {
                botKey,
                updateId,
                userId: binding.userId,
                disposition: 'COMMAND_UNWIRED',
                now,
              });

              postCommitEffects.push({
                type: 'sendMessage',
                chatId,
                text: 'HireOrbit private chat is paired.',
              });

              return { duplicate: false, disposition: 'COMMAND_UNWIRED' };
            }

            if (update.callback_query) {
              const callback = update.callback_query;

              if (
                callback.from?.is_bot ||
                (callback.message && callback.message.chat?.type !== 'private')
              ) {
                await recordUpdateReceipt(tx, {
                  botKey,
                  updateId,
                  disposition: 'CALLBACK_IGNORED_CONTEXT',
                  now,
                });
                return { duplicate: false, disposition: 'CALLBACK_IGNORED_CONTEXT' };
              }

              if (!callback.message?.chat?.id) {
                await recordUpdateReceipt(tx, {
                  botKey,
                  updateId,
                  disposition: 'CALLBACK_UNSUPPORTED',
                  now,
                });
                return { duplicate: false, disposition: 'CALLBACK_UNSUPPORTED' };
              }

              const chatId = String(callback.message.chat.id);
              const telegramUserId = String(callback.from.id);
              let binding = await tx.telegramBinding.findFirst({
                where: {
                  chatId,
                  telegramUserId,
                  isActive: true,
                  blockedAt: null,
                  connection: { status: 'CONNECTED' },
                },
                include: {
                  connection: { select: { id: true, generation: true, status: true } },
                },
              });

              if (binding) {
                await lockOwnerTransaction(tx, binding.userId);
                binding = await tx.telegramBinding.findFirst({
                  where: {
                    id: binding.id,
                    isActive: true,
                    blockedAt: null,
                    connection: { status: 'CONNECTED', generation: binding.connection.generation },
                  },
                  include: { connection: { select: { id: true, generation: true, status: true } } },
                });
              }

              if (!binding) {
                await recordUpdateReceipt(tx, {
                  botKey,
                  updateId,
                  disposition: 'CALLBACK_UNPAIRED',
                  now,
                });

                postCommitEffects.push({
                  type: 'answerCallbackQuery',
                  callbackQueryId: callback.id,
                  text: 'Chat is not paired.',
                });

                return { duplicate: false, disposition: 'CALLBACK_UNPAIRED' };
              }

              if (typeof callbackHandler === 'function') {
                const cbResult = await callbackHandler(tx, {
                  userId: binding.userId,
                  binding,
                  callback,
                  chatId,
                  now,
                });

                await recordUpdateReceipt(tx, {
                  botKey,
                  updateId,
                  userId: binding.userId,
                  disposition: cbResult?.disposition || 'CALLBACK_HANDLED',
                  now,
                });

                if (Array.isArray(cbResult?.postCommitEffects)) {
                  postCommitEffects.push(...cbResult.postCommitEffects);
                }

                return {
                  duplicate: false,
                  disposition: cbResult?.disposition || 'CALLBACK_HANDLED',
                };
              }

              await recordUpdateReceipt(tx, {
                botKey,
                updateId,
                userId: binding.userId,
                disposition: 'CALLBACK_UNWIRED',
                now,
              });

              postCommitEffects.push({
                type: 'answerCallbackQuery',
                callbackQueryId: callback.id,
                text: 'Action unavailable right now.',
              });

              return { duplicate: false, disposition: 'CALLBACK_UNWIRED' };
            }

            await recordUpdateReceipt(tx, {
              botKey,
              updateId,
              disposition: 'IGNORED_UNSUPPORTED',
              now,
            });

            return { duplicate: false, disposition: 'IGNORED_UNSUPPORTED' };
          })();

          if (!result.duplicate && postCommitEffects.length) {
            const receipt = await tx.telegramUpdateReceipt.findUnique({
              where: { botKey_updateId: { botKey, updateId } },
              select: { userId: true },
            });
            const chatId = String(
              update.message?.chat?.id || update.callback_query?.message?.chat?.id || '',
            );
            const binding = receipt?.userId
              ? await tx.telegramBinding.findFirst({
                  where: {
                    userId: receipt.userId,
                    chatId,
                    isActive: true,
                    blockedAt: null,
                    connection: { status: 'CONNECTED' },
                  },
                  include: { connection: { select: { generation: true } } },
                })
              : null;

            if (binding) {
              // Persist only a safe outcome code, never raw messages, updates, or callback capabilities.
              // If the immediate reply fails or the process crashes, dispatch a neutral dashboard receipt.
              const fallback = await tx.notificationOutbox.create({
                data: {
                  userId: binding.userId,
                  bindingId: binding.id,
                  bindingGeneration: binding.connection.generation,
                  type: 'TELEGRAM_WEBHOOK_RESULT',
                  channel: 'TELEGRAM',
                  dedupKey: `telegram-result:${botKey}:${updateId}`,
                  payload: { disposition: result.disposition },
                  scheduledAt: now,
                },
              });
              result.replyReceipt = fallback;
              const user = await tx.user.findUnique({
                where: { id: binding.userId },
                select: { settings: true },
              });
              result.replyPrivacyMode = resolveGuardianPreferences(
                user?.settings,
              ).telegramPrivacyMode;
            }
          }

          return result;
        },
        { maxWait: 10_000, timeout: 20_000 },
      );
    } catch (err) {
      if (err?.code === 'P2002') {
        const receipt = await db.prisma.telegramUpdateReceipt.findUnique({
          where: { botKey_updateId: { botKey, updateId } },
          select: { disposition: true },
        });

        if (receipt) {
          return { duplicate: true, disposition: receipt.disposition };
        }
      }

      throw err;
    }

    let replyAccepted = false;
    let canReply = true;

    if (outcome.replyReceipt) {
      const receipt = outcome.replyReceipt;
      const [binding, user] = await Promise.all([
        db.prisma.telegramBinding.findFirst({
          where: {
            id: receipt.bindingId,
            userId: receipt.userId,
            isActive: true,
            blockedAt: null,
            connection: { status: 'CONNECTED', generation: receipt.bindingGeneration },
          },
          select: { id: true },
        }),
        db.prisma.user.findUnique({ where: { id: receipt.userId }, select: { settings: true } }),
      ]);
      // Changed privacy falls back to the neutral durable receipt, never the old detailed text.
      canReply = Boolean(
        binding &&
        user &&
        resolveGuardianPreferences(user.settings).telegramPrivacyMode === outcome.replyPrivacyMode,
      );
    }

    if (telegramClient && !outcome.duplicate && canReply) {
      for (const effect of postCommitEffects) {
        try {
          if (effect.type === 'sendMessage' && telegramClient.sendMessage) {
            const sent = await telegramClient.sendMessage({
              chatId: effect.chatId,
              text: effect.text,
              replyMarkup: effect.replyMarkup || null,
            });
            replyAccepted ||= sent?.status === 'ACCEPTED';
          } else if (effect.type === 'answerCallbackQuery' && telegramClient.answerCallbackQuery) {
            const answered = await telegramClient.answerCallbackQuery({
              callbackQueryId: effect.callbackQueryId,
              text: effect.text || '',
              showAlert: Boolean(effect.showAlert),
            });
            replyAccepted ||= answered?.ok === true;
          } else if (
            effect.type === 'editMessageReplyMarkup' &&
            telegramClient.editMessageReplyMarkup
          ) {
            await telegramClient.editMessageReplyMarkup({
              chatId: effect.chatId,
              messageId: effect.messageId,
              replyMarkup: effect.replyMarkup || { inline_keyboard: [] },
            });
          }
        } catch {
          logger?.warn(
            { effectType: effect.type, botKey, errorCode: 'TELEGRAM_POST_COMMIT_REPLY_FAILED' },
            'Post-commit Telegram reply call failed',
          );
        }
      }
    }

    if (replyAccepted && outcome.replyReceipt) {
      const receipt = outcome.replyReceipt;
      await withOwnerTransaction(db, receipt.userId, async (tx) => {
        const current = await tx.telegramBinding.findFirst({
          where: {
            id: receipt.bindingId,
            userId: receipt.userId,
            isActive: true,
            blockedAt: null,
            connection: { status: 'CONNECTED', generation: receipt.bindingGeneration },
          },
          select: { id: true },
        });

        await tx.notificationOutbox.updateMany({
          where: { id: receipt.id, state: 'QUEUED', fenceToken: 0 },
          data: current
            ? { state: 'ACCEPTED', acceptedAt: new Date() }
            : { state: 'CANCELLED', lastErrorCode: 'DELIVERY_CONTEXT_CHANGED' },
        });
      });
    }

    return { duplicate: outcome.duplicate, disposition: outcome.disposition };
  }

  return {
    initiatePair,
    disconnect,
    getStatus,
    processWebhookUpdate,
  };
}
