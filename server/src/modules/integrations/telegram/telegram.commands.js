import { enqueueCoalescedSyncJob } from '../gmail/gmail.queue.js';
import { resolveGuardianPreferences } from '../../notifications/guardian.policy.js';
import { taskBucket } from '../../tasks/task.policy.js';
import { summarizeOpenTasks } from '../../tasks/task.service.js';
import {
  buildReviewQuickActionKeyboard,
  buildTaskQuickActionKeyboard,
  isSimpleNonTerminalReview,
} from './telegram.callbacks.js';
import {
  buildSafeAppUrl,
  buildSafeDashboardButton,
  formatConfirmedSchedule,
  sanitizeMinimalField,
} from './telegram.formatter.js';

const SYNC_COOLDOWN_MS = 5 * 60 * 1000;
const FOLLOWUP_TASK_TYPES = [
  'COLD_FOLLOWUP',
  'PORTAL_CHECKIN',
  'POST_INTERVIEW_FOLLOWUP',
  'REPLY_REQUIRED',
];

/** Parse normalized slash command name without @BotUsername mention suffix. */
function parseCommandName(rawText) {
  if (typeof rawText !== 'string') {
    return null;
  }

  const trimmed = rawText.trim();
  const match = /^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s|$)/i.exec(trimmed);

  return match ? match[1].toLowerCase() : null;
}

/** Describe Gmail sync health and latest open coverage gap honestly for bot summaries. */
async function readGmailCoverageContext(tx, { userId, env }) {
  if (!env?.GMAIL_ENABLED) {
    return {
      status: 'DISABLED',
      lastSuccessAt: null,
      hasGap: false,
      note: 'Gmail sync is disabled in this workspace.',
    };
  }

  const [conn, openGap] = await Promise.all([
    tx.integrationConnection.findFirst({
      where: { userId, kind: 'GMAIL', status: { not: 'DISCONNECTED' } },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, status: true, lastSuccessAt: true, lastErrorCode: true },
    }),
    tx.coverageGap.findFirst({
      where: { userId, sourceKey: 'GMAIL', state: 'OPEN' },
      orderBy: { observedFrom: 'desc' },
      select: { reason: true },
    }),
  ]);

  if (!conn) {
    return {
      status: 'DISCONNECTED',
      lastSuccessAt: null,
      hasGap: true,
      note: 'Gmail is disconnected; verify inbox replies manually.',
    };
  }

  if (conn.status !== 'CONNECTED' || openGap) {
    const asOf = conn.lastSuccessAt ? conn.lastSuccessAt.toISOString() : 'never';
    return {
      status: conn.status,
      lastSuccessAt: conn.lastSuccessAt,
      hasGap: true,
      note: `Gmail coverage gap (${conn.status}); no reply detected as of last successful sync (${asOf}). Verify inbox manually.`,
    };
  }

  const asOf = conn.lastSuccessAt ? conn.lastSuccessAt.toISOString() : 'pending first sync';
  return {
    status: 'CONNECTED',
    lastSuccessAt: conn.lastSuccessAt,
    hasGap: false,
    note: `No reply detected as of last successful sync (${asOf}).`,
  };
}

/** Format a concise single-line task item respecting GENERIC vs MINIMAL_DETAILS mode. */
function formatTaskLine(task, { timezone, minimal }) {
  if (!minimal) {
    return `- Tracked ${task.type.toLowerCase().replaceAll('_', ' ')}`;
  }

  const company = sanitizeMinimalField(task.application?.company || 'Application');
  const role = sanitizeMinimalField(task.application?.roleTitle || '');
  const title = sanitizeMinimalField(task.title || task.type);
  const due = formatConfirmedSchedule(task, timezone);

  return `- ${company}${role ? ` (${role})` : ''}: ${title}${due ? ` — ${due}` : ''}`;
}

/**
 * Create the private-chat Telegram command handler executed inside TelegramService transactions.
 */
export function createTelegramCommandHandler({ env, appOrigin = 'http://localhost:5173' }) {
  /** Execute one paired private-chat slash command inside the caller's PostgreSQL transaction. */
  return async function handleCommand(tx, { userId, binding, text, now = new Date() }) {
    const command = parseCommandName(text);
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { timezone: true, settings: true },
    });
    const timezone = user?.timezone || 'Asia/Kolkata';
    const prefs = resolveGuardianPreferences(user?.settings);
    const minimal = prefs.telegramPrivacyMode === 'MINIMAL_DETAILS';
    const todayUrl = buildSafeAppUrl(appOrigin, '/today');
    const reviewUrl = buildSafeAppUrl(appOrigin, '/review');

    if (!command || command === 'help' || command === 'start') {
      const lines = [
        'HireOrbit Commands:',
        '/today — Overdue & today tasks',
        '/followups — Pending follow-ups & check-ins',
        '/interviews — Upcoming confirmed interviews',
        '/review — Top pending review exceptions',
        '/status — Gmail, Telegram & scheduler health',
        '/sync — Trigger bounded Gmail sync (5m cooldown)',
        '/help — Command list & privacy reminder',
        '',
        `Privacy mode: ${prefs.telegramPrivacyMode}. HireOrbit never sends outbound emails automatically.`,
      ];

      return {
        disposition: 'COMMAND_HELP',
        replyText: lines.join('\n'),
      };
    }

    if (command === 'today') {
      const summary = await summarizeOpenTasks(tx, { userId, now });
      const openTasks = await tx.actionTask.findMany({
        where: { userId, state: 'OPEN' },
        orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
        include: { application: { select: { id: true, company: true, roleTitle: true } } },
        take: 30,
      });
      const pendingReviewCount = await tx.reviewItem.count({
        where: { userId, state: 'PENDING' },
      });

      const overdue = [];
      const due = [];
      const confirmDetails = [];

      for (const t of openTasks) {
        if (t.type === 'CONFIRM_DETAILS') {
          confirmDetails.push(t);
        } else {
          const b = taskBucket(t, now);
          if (b === 'overdue') overdue.push(t);
          else if (b === 'due') due.push(t);
        }
      }

      if (!minimal) {
        const lines = [
          `HireOrbit Today Summary: ${summary.overdue} overdue, ${summary.due} due today, ${summary.confirmDetails} needing confirmation, ${pendingReviewCount} pending reviews.`,
          todayUrl ? `Open: ${todayUrl}` : null,
        ].filter(Boolean);
        const btn = buildSafeDashboardButton(appOrigin, '/today', 'Open Today');
        return {
          disposition: 'COMMAND_TODAY',
          replyText: lines.join('\n'),
          replyMarkup: btn ? { inline_keyboard: [[btn]] } : null,
        };
      }

      const prioritized = [...overdue, ...due, ...confirmDetails];
      const lines = [
        `Today (${timezone}): ${summary.overdue} overdue, ${summary.due} due today, ${summary.confirmDetails} confirm details, ${pendingReviewCount} pending reviews.`,
        ...prioritized.slice(0, 5).map((t) => formatTaskLine(t, { timezone, minimal: true })),
        todayUrl ? `Dashboard: ${todayUrl}` : null,
      ].filter(Boolean);

      const firstActionable = prioritized[0] || null;
      const replyMarkup = firstActionable
        ? await buildTaskQuickActionKeyboard(tx, {
            userId,
            bindingId: binding.id,
            bindingGeneration: binding.connection.generation,
            task: firstActionable,
            prefs,
            appOrigin,
            now,
          })
        : null;

      return {
        disposition: 'COMMAND_TODAY',
        replyText: lines.join('\n').slice(0, 900),
        replyMarkup,
      };
    }

    if (command === 'followups') {
      const total = await tx.actionTask.count({
        where: { userId, state: 'OPEN', type: { in: FOLLOWUP_TASK_TYPES } },
      });
      const [tasks, gmail] = await Promise.all([
        tx.actionTask.findMany({
          where: { userId, state: 'OPEN', type: { in: FOLLOWUP_TASK_TYPES } },
          orderBy: [{ remindAt: 'asc' }, { createdAt: 'asc' }],
          include: { application: { select: { id: true, company: true, roleTitle: true } } },
          take: 5,
        }),
        readGmailCoverageContext(tx, { userId, env }),
      ]);

      if (!minimal) {
        return {
          disposition: 'COMMAND_FOLLOWUPS',
          replyText: [
            `Open follow-ups/replies: ${total}.`,
            gmail.note,
            todayUrl ? `Open: ${todayUrl}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
        };
      }

      const lines = [
        `Follow-ups & Replies (${total}; showing ${tasks.length}):`,
        ...(tasks.length
          ? tasks.map((t) => formatTaskLine(t, { timezone, minimal: true }))
          : ['No open follow-up tasks.']),
        gmail.note,
        todayUrl ? `Open: ${todayUrl}` : null,
      ].filter(Boolean);

      return {
        disposition: 'COMMAND_FOLLOWUPS',
        replyText: lines.join('\n').slice(0, 900),
      };
    }

    if (command === 'interviews') {
      const interviews = await tx.actionTask.findMany({
        where: { userId, state: 'OPEN', type: 'INTERVIEW' },
        orderBy: [{ dueAt: 'asc' }, { dueDate: 'asc' }, { createdAt: 'asc' }],
        include: { application: { select: { id: true, company: true, roleTitle: true } } },
        take: 5,
      });

      if (!minimal) {
        return {
          disposition: 'COMMAND_INTERVIEWS',
          replyText: [
            `Upcoming confirmed interviews: ${interviews.length}.`,
            todayUrl ? `Open: ${todayUrl}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
        };
      }

      const lines = [
        `Upcoming Interviews (${interviews.length}):`,
        ...(interviews.length
          ? interviews.map((t) => formatTaskLine(t, { timezone, minimal: true }))
          : ['No open interviews scheduled.']),
        todayUrl ? `Open: ${todayUrl}` : null,
      ].filter(Boolean);

      return {
        disposition: 'COMMAND_INTERVIEWS',
        replyText: lines.join('\n').slice(0, 900),
      };
    }

    if (command === 'review') {
      const items = await tx.reviewItem.findMany({
        where: { userId, state: 'PENDING' },
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
        take: 2,
      });

      if (items.length === 0) {
        return {
          disposition: 'COMMAND_REVIEW',
          replyText: 'No pending review exceptions.',
        };
      }

      if (!minimal) {
        const btn = buildSafeDashboardButton(appOrigin, '/review', 'Open Review Queue');
        return {
          disposition: 'COMMAND_REVIEW',
          replyText: [
            `Pending review exceptions: ${items.length}+ waiting for confirmation.`,
            reviewUrl ? `Open: ${reviewUrl}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
          replyMarkup: btn ? { inline_keyboard: [[btn]] } : null,
        };
      }

      const top = items[0];
      const summaryLines = items.map((item) => {
        const p = item.proposedChanges || {};
        const company = sanitizeMinimalField(p.fields?.company || 'Unknown company');
        const role = sanitizeMinimalField(p.fields?.roleTitle || 'Unknown role');
        const label = sanitizeMinimalField(p.kind || 'EVENT');
        const simple = isSimpleNonTerminalReview(item);

        return `- ${label}: ${company} (${role})${simple ? '' : ' [Web review required]'}`;
      });

      if (reviewUrl) {
        summaryLines.push(`Review queue: ${reviewUrl}`);
      }

      const replyMarkup = await buildReviewQuickActionKeyboard(tx, {
        userId,
        bindingId: binding.id,
        bindingGeneration: binding.connection.generation,
        reviewItem: top,
        prefs,
        appOrigin,
        now,
      });

      return {
        disposition: 'COMMAND_REVIEW',
        replyText: [`Top pending reviews:`, ...summaryLines].join('\n').slice(0, 900),
        replyMarkup,
      };
    }

    if (command === 'status') {
      const [gmail, heartbeat, openGaps] = await Promise.all([
        readGmailCoverageContext(tx, { userId, env }),
        tx.schedulerHeartbeat.findFirst({ orderBy: { updatedAt: 'desc' } }),
        tx.coverageGap.findMany({
          where: { userId, state: 'OPEN' },
          select: { sourceKey: true, reason: true },
          take: 5,
        }),
      ]);

      const lines = [
        `Telegram: CONNECTED (mode: ${prefs.telegramPrivacyMode})`,
        `Gmail: ${gmail.status}${gmail.lastSuccessAt ? ` (last sync: ${gmail.lastSuccessAt.toISOString()})` : ''}`,
        `Scheduler heartbeat: ${heartbeat?.lastTickAt ? heartbeat.lastTickAt.toISOString() : 'none recorded'}`,
        openGaps.length
          ? `Open gaps: ${openGaps.map((g) => `${g.sourceKey}:${g.reason}`).join(', ')}`
          : 'Open gaps: none',
      ];

      return {
        disposition: 'COMMAND_STATUS',
        replyText: lines.join('\n').slice(0, 900),
      };
    }

    if (command === 'sync') {
      if (!env?.GMAIL_ENABLED) {
        return {
          disposition: 'COMMAND_SYNC_DISABLED',
          replyText: 'Gmail sync is disabled in this workspace.',
        };
      }

      const gmailConnection = await tx.integrationConnection.findFirst({
        where: { userId, kind: 'GMAIL', status: 'CONNECTED' },
        include: { gmailConnection: true },
      });

      if (!gmailConnection?.gmailConnection) {
        return {
          disposition: 'COMMAND_SYNC_DISCONNECTED',
          replyText: 'No connected Gmail mailbox found. Connect Gmail in HireOrbit Coverage.',
        };
      }

      const dedupKey = `gmail-sync:${gmailConnection.id}`;
      const existingJob = await tx.job.findUnique({
        where: { dedupKey },
        select: { state: true, updatedAt: true, leaseUntil: true },
      });

      if (
        existingJob &&
        now.getTime() - existingJob.updatedAt.getTime() < SYNC_COOLDOWN_MS &&
        existingJob.state !== 'FAILED'
      ) {
        return {
          disposition: 'COMMAND_SYNC_COOLDOWN',
          replyText:
            'Gmail sync was queued recently. Wait a few minutes before requesting another sync.',
        };
      }

      const updatedGmail = await tx.gmailConnection.update({
        where: { connectionId: gmailConnection.id },
        data: { requestedGeneration: { increment: 1 } },
      });

      await enqueueCoalescedSyncJob(tx, {
        userId,
        connectionId: gmailConnection.id,
        syncGeneration: updatedGmail.syncGeneration,
        now,
      });

      return {
        disposition: 'COMMAND_SYNC_QUEUED',
        replyText: 'Gmail sync queued. Coverage and notifications will update on completion.',
      };
    }

    return {
      disposition: 'COMMAND_UNKNOWN',
      replyText: 'Unknown command. Send /help to list available commands.',
    };
  };
}
