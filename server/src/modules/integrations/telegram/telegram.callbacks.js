import crypto from 'node:crypto';

import { generateOpaqueToken, hashToken } from '../../../shared/crypto.js';
import { BOT_ACTION_MAX_TTL_HOURS } from '../../../shared/retention.js';
import { AppError, ConflictError, NotFoundError } from '../../../utils/errors.js';
import { TERMINAL_STAGES } from '../../lifecycle/lifecycle.reducer.js';
import { buildSafeDashboardButton } from './telegram.formatter.js';

export const TELEGRAM_CALLBACK_PREFIX = 'hb1';

const TERMINAL_OR_COMPLEX_REVIEW_KINDS = new Set([
  'OFFER_RECEIVED',
  'REJECTED',
  'USER_ACCEPTED',
  'USER_JOINED',
  'USER_WITHDRAWN',
  'USER_CLOSED',
  'USER_CORRECTED',
]);

const CALLBACK_OUTCOME_LABELS = {
  MARK_TASK_DONE: 'Marked task done.',
  SKIP_TASK: 'Task skipped.',
  SNOZE_TASK_2H: 'Snoozed for 2 hours.',
  SNOZE_TASK_1D: 'Snoozed for 1 day.',
  SNOZE_PAST_DUE: 'Snoozed. Warning: reminder is now past the deadline.',
  MARK_SENT: 'Confirmed sent and logged follow-up.',
  CONFIRM_CAPTURE: 'Capture confirmed.',
  IGNORE_CAPTURE: 'Review item ignored.',
  STALE_TARGET: 'This item already changed on HireOrbit.',
  TERMINAL_BLOCKED: 'Terminal or opted-out items must be reviewed in the web app.',
};

/**
 * Compute bounded expiry for a BotAction capability (max 48h, clamped to target validity when earlier).
 */
export function computeBotActionExpiry({ now = new Date(), validUntil = null } = {}) {
  const maxExpiry = new Date(now.getTime() + BOT_ACTION_MAX_TTL_HOURS * 60 * 60 * 1000);

  if (validUntil) {
    const targetDate = new Date(validUntil);

    if (Number.isFinite(targetDate.getTime()) && targetDate < maxExpiry) {
      return targetDate;
    }
  }

  return maxExpiry;
}

/**
 * Derive a deterministic RFC-4122-shaped UUID from one BotAction ID for capture causal idempotency.
 */
function deriveCausalCaptureUuid(botActionId) {
  const digest = crypto.createHash('sha256').update(`bot-action:${botActionId}`).digest();
  digest[6] = (digest[6] & 0x0f) | 0x40;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Determine whether a pending ReviewItem is safe for a simple one-tap Telegram confirmation.
 * Offers, rejections, multi-candidate merges, and unconfirmed deadline events stay web-only.
 */
export function isSimpleNonTerminalReview(reviewItem) {
  if (!reviewItem || reviewItem.state !== 'PENDING') {
    return false;
  }

  const proposed = reviewItem.proposedChanges || {};

  if (TERMINAL_OR_COMPLEX_REVIEW_KINDS.has(proposed.kind)) {
    return false;
  }

  if (Array.isArray(reviewItem.candidates) && reviewItem.candidates.length > 1) {
    return false;
  }

  const fields = proposed.fields || {};

  if (!fields.company || !fields.roleTitle) {
    return false;
  }

  if (
    [
      'INTERVIEW_INVITED',
      'INTERVIEW_RESCHEDULED',
      'ASSESSMENT_REQUESTED',
      'SCREENING_REQUESTED',
    ].includes(proposed.kind) &&
    !proposed.timing?.confirmed
  ) {
    return false;
  }

  return true;
}

/**
 * Mint one cryptographically random callback capability row on BotAction
 * and return its bounded Telegram `callback_data` string (<= 64 bytes).
 */
export async function mintBotActionCapability(
  tx,
  {
    userId,
    bindingId,
    bindingGeneration,
    actionType,
    targetId,
    expectedVersion,
    arg = '',
    validUntil = null,
    now = new Date(),
  },
) {
  const token = generateOpaqueToken(18);
  // Bind the duration to the capability without storing its plaintext token.
  const tokenHash = hashToken(arg ? `${token}:${arg}` : token);
  const expiresAt = computeBotActionExpiry({ now, validUntil });

  await tx.botAction.create({
    data: {
      userId,
      bindingId,
      bindingGeneration,
      tokenHash,
      actionType,
      targetId,
      expectedVersion,
      expiresAt,
    },
  });

  return arg
    ? `${TELEGRAM_CALLBACK_PREFIX}:${token}:${arg}`
    : `${TELEGRAM_CALLBACK_PREFIX}:${token}`;
}

/**
 * Build safe inline keyboard rows for an OPEN ActionTask, minting capabilities only in MINIMAL_DETAILS mode.
 */
export async function buildTaskQuickActionKeyboard(
  tx,
  { userId, bindingId, bindingGeneration, task, prefs, appOrigin, now = new Date() },
) {
  const httpsButton = buildSafeDashboardButton(
    appOrigin,
    task?.applicationId ? `/applications/${task.applicationId}` : '/today',
    'Open in HireOrbit',
  );

  if (prefs?.telegramPrivacyMode !== 'MINIMAL_DETAILS' || !task || task.state !== 'OPEN') {
    return httpsButton ? { inline_keyboard: [[httpsButton]] } : null;
  }

  const validUntil = task.dueAt ? new Date(task.dueAt.getTime() + 24 * 3600_000) : null;
  const rows = [];

  if (['COLD_FOLLOWUP', 'POST_INTERVIEW_FOLLOWUP', 'REPLY_REQUIRED'].includes(task.type)) {
    const [markSentData, snoozeDayData, skipData] = await Promise.all([
      mintBotActionCapability(tx, {
        userId,
        bindingId,
        bindingGeneration,
        actionType: 'MARK_SENT',
        targetId: task.id,
        expectedVersion: task.generation,
        validUntil,
        now,
      }),
      mintBotActionCapability(tx, {
        userId,
        bindingId,
        bindingGeneration,
        actionType: 'SNOZE_TASK',
        targetId: task.id,
        expectedVersion: task.generation,
        arg: '1d',
        validUntil,
        now,
      }),
      mintBotActionCapability(tx, {
        userId,
        bindingId,
        bindingGeneration,
        actionType: 'SKIP_TASK',
        targetId: task.id,
        expectedVersion: task.generation,
        validUntil,
        now,
      }),
    ]);

    rows.push([
      { text: 'Mark Sent', callback_data: markSentData },
      { text: 'Snooze +1d', callback_data: snoozeDayData },
      { text: 'Skip', callback_data: skipData },
    ]);
  } else {
    const [doneData, snoozeHourData] = await Promise.all([
      mintBotActionCapability(tx, {
        userId,
        bindingId,
        bindingGeneration,
        actionType: 'MARK_TASK_DONE',
        targetId: task.id,
        expectedVersion: task.generation,
        validUntil,
        now,
      }),
      mintBotActionCapability(tx, {
        userId,
        bindingId,
        bindingGeneration,
        actionType: 'SNOZE_TASK',
        targetId: task.id,
        expectedVersion: task.generation,
        arg: '2h',
        validUntil,
        now,
      }),
    ]);

    rows.push([
      { text: 'Done', callback_data: doneData },
      { text: 'Snooze +2h', callback_data: snoozeHourData },
    ]);
  }

  if (httpsButton) {
    rows.push([httpsButton]);
  }

  return { inline_keyboard: rows };
}

/**
 * Build safe inline buttons for a pending ReviewItem; terminal/complex items remain web-only.
 */
export async function buildReviewQuickActionKeyboard(
  tx,
  { userId, bindingId, bindingGeneration, reviewItem, prefs, appOrigin, now = new Date() },
) {
  const httpsButton = buildSafeDashboardButton(appOrigin, '/review', 'Review in HireOrbit');

  if (prefs?.telegramPrivacyMode !== 'MINIMAL_DETAILS' || !isSimpleNonTerminalReview(reviewItem)) {
    return httpsButton ? { inline_keyboard: [[httpsButton]] } : null;
  }

  const [confirmData, ignoreData] = await Promise.all([
    mintBotActionCapability(tx, {
      userId,
      bindingId,
      bindingGeneration,
      actionType: 'CONFIRM_CAPTURE',
      targetId: reviewItem.id,
      expectedVersion: reviewItem.version,
      now,
    }),
    mintBotActionCapability(tx, {
      userId,
      bindingId,
      bindingGeneration,
      actionType: 'IGNORE_CAPTURE',
      targetId: reviewItem.id,
      expectedVersion: reviewItem.version,
      now,
    }),
  ]);

  const rows = [
    [
      { text: 'Confirm', callback_data: confirmData },
      { text: 'Ignore', callback_data: ignoreData },
    ],
  ];

  if (httpsButton) {
    rows.push([httpsButton]);
  }

  return { inline_keyboard: rows };
}

/** Parse bounded `hb1:<token>[:<arg>]` callback payloads safely. */
function parseCallbackCapability(rawData) {
  if (typeof rawData !== 'string') {
    return null;
  }

  const parts = rawData.split(':');

  if (parts.length < 2 || parts.length > 3 || parts[0] !== TELEGRAM_CALLBACK_PREFIX) {
    return null;
  }

  const [, token, arg = ''] = parts;

  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) {
    return null;
  }

  if (arg && !['2h', '1d'].includes(arg)) {
    return null;
  }

  return { token, arg };
}

/**
 * Construct the atomic, replay-safe inline callback handler executed inside TelegramService transactions.
 * Domain mutations commit cleanly before answerCallbackQuery / editMessageReplyMarkup run outside locks.
 */
export function createTelegramCallbackHandler({
  taskService,
  reviewService,
  captureService,
  maxInvalidPerWindow = 10,
  windowMs = 10 * 60 * 1000,
}) {
  const invalidCounters = new Map();

  /** Track repeated invalid capability submissions per binding to shed spoof/fuzz traffic. */
  function isRateLimitedInvalid(key, nowMs) {
    for (const [k, entry] of invalidCounters.entries()) {
      if (entry.resetAt <= nowMs) {
        invalidCounters.delete(k);
      }
    }

    const current = invalidCounters.get(key);

    if (!current || current.resetAt <= nowMs) {
      invalidCounters.set(key, { count: 1, resetAt: nowMs + windowMs });
      return false;
    }

    current.count += 1;
    return current.count > maxInvalidPerWindow;
  }

  /** Execute one validated callback capability inside the caller's PostgreSQL transaction. */
  return async function handleCallback(
    tx,
    { userId, binding, callback, chatId, now = new Date() },
  ) {
    const parsed = parseCallbackCapability(callback.data);
    const rateKey = `${binding.id}`;
    const nowMs = now.getTime();

    if (!parsed) {
      const throttled = isRateLimitedInvalid(rateKey, nowMs);
      return {
        disposition: throttled ? 'CALLBACK_RATE_LIMITED' : 'CALLBACK_INVALID',
        postCommitEffects: [
          {
            type: 'answerCallbackQuery',
            callbackQueryId: callback.id,
            text: throttled
              ? 'Too many invalid actions; retry later.'
              : 'Unrecognized or unsupported action.',
          },
        ],
      };
    }

    const tokenHash = hashToken(parsed.arg ? `${parsed.token}:${parsed.arg}` : parsed.token);
    const rows = await tx.$queryRaw`
      SELECT
        "id", "userId", "bindingId", "bindingGeneration", "actionType",
        "targetId", "expectedVersion", "outcomeCode", "outcomeVersion", "expiresAt", "consumedAt"
      FROM "BotAction"
      WHERE "tokenHash" = ${tokenHash}
      FOR UPDATE
    `;
    const action = rows[0];

    if (
      !action ||
      action.userId !== userId ||
      action.bindingId !== binding.id ||
      action.bindingGeneration !== binding.connection.generation
    ) {
      const throttled = isRateLimitedInvalid(rateKey, nowMs);
      return {
        disposition: throttled ? 'CALLBACK_RATE_LIMITED' : 'CALLBACK_FORBIDDEN_OR_MISSING',
        postCommitEffects: [
          {
            type: 'answerCallbackQuery',
            callbackQueryId: callback.id,
            text: throttled
              ? 'Too many invalid actions; retry later.'
              : 'Action token is invalid for this chat.',
          },
        ],
      };
    }

    if (action.consumedAt) {
      const message = CALLBACK_OUTCOME_LABELS[action.outcomeCode] || 'Action already processed.';

      return {
        disposition: 'CALLBACK_REPLAYED',
        postCommitEffects: [
          {
            type: 'answerCallbackQuery',
            callbackQueryId: callback.id,
            text: message,
          },
        ],
      };
    }

    if (action.expiresAt <= now) {
      return {
        disposition: 'CALLBACK_EXPIRED',
        postCommitEffects: [
          {
            type: 'answerCallbackQuery',
            callbackQueryId: callback.id,
            text: 'This action button has expired. Open HireOrbit dashboard.',
          },
        ],
      };
    }

    let outcomeCode = action.actionType;
    let outcomeVersion = action.expectedVersion;
    let clearButtons = true;

    // A rejected multi-step action must not commit earlier task or capture writes.
    await tx.$executeRawUnsafe('SAVEPOINT telegram_domain_action');

    try {
      if (action.actionType === 'MARK_TASK_DONE' || action.actionType === 'SKIP_TASK') {
        const res = await taskService.actWithTx(tx, {
          userId,
          id: action.targetId,
          action: action.actionType === 'MARK_TASK_DONE' ? 'done' : 'cancel',
          expectedGeneration: action.expectedVersion,
          now,
        });
        outcomeVersion = res.task.generation;
      } else if (action.actionType === 'SNOZE_TASK') {
        const hours = parsed.arg === '1d' ? 24 : 2;
        const remindAt = new Date(now.getTime() + hours * 3600_000).toISOString();
        const res = await taskService.actWithTx(tx, {
          userId,
          id: action.targetId,
          action: 'snooze',
          expectedGeneration: action.expectedVersion,
          remindAt,
          now,
        });
        outcomeCode = res.snoozedPastDue
          ? 'SNOZE_PAST_DUE'
          : hours === 24
            ? 'SNOZE_TASK_1D'
            : 'SNOZE_TASK_2H';
        outcomeVersion = res.task.generation;
      } else if (action.actionType === 'MARK_SENT') {
        const task = await tx.actionTask.findFirst({
          where: { id: action.targetId, userId },
          include: {
            application: {
              select: {
                id: true,
                company: true,
                roleTitle: true,
                stage: true,
                archivedAt: true,
                version: true,
              },
            },
            contact: { select: { noFollowUp: true } },
          },
        });

        if (!task) {
          throw new NotFoundError('Target task not found');
        }

        if (
          task.state !== 'OPEN' ||
          task.generation !== action.expectedVersion ||
          !['COLD_FOLLOWUP', 'POST_INTERVIEW_FOLLOWUP', 'REPLY_REQUIRED'].includes(task.type)
        ) {
          throw new ConflictError(
            'Follow-up task has changed or does not represent an outbound reply',
          );
        }

        if (
          task.contact?.noFollowUp ||
          task.application?.archivedAt ||
          (task.application && TERMINAL_STAGES.has(task.application.stage))
        ) {
          throw Object.assign(new ConflictError('Follow-up blocked by opt-out or terminal stage'), {
            code: 'TERMINAL_BLOCKED',
          });
        }

        const taskResult = await taskService.actWithTx(tx, {
          userId,
          id: task.id,
          action: 'done',
          expectedGeneration: action.expectedVersion,
          now,
        });

        if (task.application) {
          await captureService.ingestInternal({
            tx,
            userId,
            applicationId: task.application.id,
            expectedVersion: task.application.version,
            envelope: {
              schemaVersion: 1,
              captureId: deriveCausalCaptureUuid(action.id),
              captureSource: 'MANUAL',
              channel: 'COLD_EMAIL',
              kind: 'FOLLOWUP_SENT',
              occurredAt: now.toISOString(),
              fields: {
                company: task.application.company,
                roleTitle: task.application.roleTitle,
              },
              evidence: { type: 'USER_CONFIRMED' },
            },
          });
        }

        outcomeCode = 'MARK_SENT';
        outcomeVersion = taskResult.task.generation;
      } else if (
        action.actionType === 'CONFIRM_CAPTURE' ||
        action.actionType === 'IGNORE_CAPTURE'
      ) {
        const review = await tx.reviewItem.findFirst({
          where: { id: action.targetId, userId },
          include: { captureEvent: true },
        });

        if (!review) {
          throw new NotFoundError('Review item not found');
        }

        if (!isSimpleNonTerminalReview(review)) {
          throw Object.assign(
            new ConflictError(
              'Complex or terminal reviews require the authenticated web dashboard',
            ),
            { code: 'TERMINAL_BLOCKED' },
          );
        }

        if (action.actionType === 'IGNORE_CAPTURE') {
          await reviewService.resolveWithTx(tx, {
            userId,
            id: review.id,
            resolution: {
              decision: 'IGNORE',
              expectedVersion: action.expectedVersion,
            },
            now,
          });
        } else {
          const singleCandidate = review.candidates?.[0];
          const appId = singleCandidate?.applicationId || null;
          let expectedAppVersion;

          if (appId) {
            const app = await tx.application.findFirst({
              where: { id: appId, userId },
              select: { version: true, stage: true, archivedAt: true },
            });

            if (!app || app.archivedAt || TERMINAL_STAGES.has(app.stage)) {
              throw Object.assign(
                new ConflictError('Terminal or archived application must be reviewed in web UI'),
                { code: 'TERMINAL_BLOCKED' },
              );
            }

            expectedAppVersion = app.version;
          }

          await reviewService.resolveWithTx(tx, {
            userId,
            id: review.id,
            resolution: {
              decision: appId ? 'ATTACH' : 'CREATE',
              ...(appId
                ? { applicationId: appId, expectedApplicationVersion: expectedAppVersion }
                : {}),
              expectedVersion: action.expectedVersion,
            },
            now,
          });
        }

        outcomeVersion = action.expectedVersion + 1;
      } else {
        throw new ConflictError('Unsupported bot action type');
      }

      await tx.$executeRawUnsafe('RELEASE SAVEPOINT telegram_domain_action');
    } catch (err) {
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT telegram_domain_action');
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT telegram_domain_action');

      if (err instanceof AppError) {
        // SENDING dispatch conflicts stay unconsumed so the user can retry after outbox settles.
        if (err.message?.includes('being dispatched')) {
          return {
            disposition: 'CALLBACK_DEFERRED_SENDING',
            postCommitEffects: [
              {
                type: 'answerCallbackQuery',
                callbackQueryId: callback.id,
                text: 'Alert is currently sending; tap again in a few seconds.',
              },
            ],
          };
        }

        outcomeCode = err.code === 'TERMINAL_BLOCKED' ? 'TERMINAL_BLOCKED' : 'STALE_TARGET';
        outcomeVersion = action.expectedVersion;
        clearButtons = true;
      } else {
        throw err;
      }
    }

    await tx.botAction.update({
      where: { id: action.id },
      data: {
        consumedAt: now,
        outcomeCode,
        outcomeVersion,
      },
    });

    const effects = [
      {
        type: 'answerCallbackQuery',
        callbackQueryId: callback.id,
        text: CALLBACK_OUTCOME_LABELS[outcomeCode] || 'Updated.',
        showAlert: outcomeCode === 'SNOZE_PAST_DUE' || outcomeCode === 'TERMINAL_BLOCKED',
      },
    ];

    if (clearButtons && callback.message?.message_id) {
      effects.push({
        type: 'editMessageReplyMarkup',
        chatId,
        messageId: String(callback.message.message_id),
        replyMarkup: { inline_keyboard: [] },
      });
    }

    return {
      disposition: `CALLBACK_${outcomeCode}`,
      postCommitEffects: effects,
    };
  };
}
