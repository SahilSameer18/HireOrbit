import { z } from 'zod';
import { isIP } from 'node:net';
import { parseEncryptionKey } from '../shared/crypto.js';

const trustedProxyList = z
  .string()
  .trim()
  .default('')
  .transform((value) => (value === '' ? [] : value.split(',').map((entry) => entry.trim())))
  .refine(
    (entries) =>
      entries.every((entry) => {
        const [address, prefix, ...extra] = entry.split('/');
        const version = isIP(address);
        return (
          version !== 0 &&
          extra.length === 0 &&
          (prefix === undefined ||
            (/^\d+$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128)))
        );
      }),
    'TRUST_PROXY must be a comma-separated list of proxy IP addresses or CIDR ranges',
  );

const booleanFlag = (defaultValue = false) =>
  z
    .enum(['true', 'false'])
    .default(defaultValue ? 'true' : 'false')
    .transform((val) => val === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    APP_ORIGIN: z.string().trim().default('http://localhost:5173'),
    TRUST_PROXY: trustedProxyList,
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    DATABASE_URL: z.string().trim().optional().default(''),
    DIRECT_URL: z.string().trim().optional().default(''),

    SESSION_SECRET: z.string().trim().optional().default(''),
    TOKEN_ENCRYPTION_KEY: z.string().trim().optional().default(''),
    TOKEN_KEY_VERSION: z.coerce.number().int().min(1).default(1),
    INVITE_ONLY: booleanFlag(true),

    GMAIL_ENABLED: booleanFlag(false),
    GOOGLE_CLIENT_ID: z.string().trim().optional().default(''),
    GOOGLE_CLIENT_SECRET: z.string().trim().optional().default(''),
    GOOGLE_REDIRECT_URI: z.string().trim().optional().default(''),
    PUBSUB_TOPIC_NAME: z.string().trim().optional().default(''),
    PUBSUB_EXPECTED_AUDIENCE: z.string().trim().optional().default(''),
    PUBSUB_EXPECTED_SERVICE_ACCOUNT: z.string().trim().optional().default(''),

    TELEGRAM_ENABLED: booleanFlag(false),
    TELEGRAM_BOT_TOKEN: z.string().trim().optional().default(''),
    TELEGRAM_WEBHOOK_SECRET: z.string().trim().optional().default(''),

    SCHEDULER_ENABLED: booleanFlag(false),
    SCHEDULER_SECRET: z.string().trim().optional().default(''),

    WATCHDOG_ENABLED: booleanFlag(false),
    WATCHDOG_READ_SECRET: z.string().trim().optional().default(''),

    AI_ENABLED: booleanFlag(false),
    MAX_JOBS_PER_TICK: z.coerce.number().int().min(1).max(100).default(10),
    MAX_SYNC_MESSAGES_PER_RUN: z.coerce.number().int().min(1).max(500).default(100),
    MAX_NOTIFICATIONS_PER_TICK: z.coerce.number().int().min(1).max(200).default(25),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.TOKEN_ENCRYPTION_KEY) {
      try {
        parseEncryptionKey(cfg.TOKEN_ENCRYPTION_KEY);
      } catch (err) {
        ctx.addIssue({
          code: 'custom',
          path: ['TOKEN_ENCRYPTION_KEY'],
          message: err.message,
        });
      }
    }

    if (cfg.GOOGLE_REDIRECT_URI) {
      try {
        const redirectUrl = new URL(cfg.GOOGLE_REDIRECT_URI);

        if (
          !['http:', 'https:'].includes(redirectUrl.protocol) ||
          redirectUrl.hash ||
          redirectUrl.username ||
          redirectUrl.password
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['GOOGLE_REDIRECT_URI'],
            message:
              'GOOGLE_REDIRECT_URI must be an http/https URL without credentials or fragments',
          });
        }
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['GOOGLE_REDIRECT_URI'],
          message: 'GOOGLE_REDIRECT_URI must be a valid URL',
        });
      }
    }

    if (
      cfg.PUBSUB_TOPIC_NAME &&
      !/^projects\/[^/\s]+\/topics\/[^/\s]+$/.test(cfg.PUBSUB_TOPIC_NAME)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBSUB_TOPIC_NAME'],
        message: 'PUBSUB_TOPIC_NAME must match projects/<project>/topics/<topic>',
      });
    }

    // Fail fast if an optional module is explicitly enabled without its required secrets.
    if (cfg.GMAIL_ENABLED) {
      if (!cfg.GOOGLE_CLIENT_ID || !cfg.GOOGLE_CLIENT_SECRET || !cfg.GOOGLE_REDIRECT_URI) {
        ctx.addIssue({
          code: 'custom',
          path: ['GMAIL_ENABLED'],
          message:
            'GMAIL_ENABLED=true requires GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI',
        });
      }
      if (!cfg.TOKEN_ENCRYPTION_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['TOKEN_ENCRYPTION_KEY'],
          message: 'GMAIL_ENABLED=true requires TOKEN_ENCRYPTION_KEY',
        });
      }
    }

    if (cfg.TELEGRAM_ENABLED && (!cfg.TELEGRAM_BOT_TOKEN || !cfg.TELEGRAM_WEBHOOK_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['TELEGRAM_ENABLED'],
        message: 'TELEGRAM_ENABLED=true requires TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET',
      });
    }

    if (cfg.SCHEDULER_ENABLED && cfg.SCHEDULER_SECRET.length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['SCHEDULER_SECRET'],
        message: 'SCHEDULER_ENABLED=true requires SCHEDULER_SECRET with at least 32 characters',
      });
    }

    if (cfg.WATCHDOG_ENABLED && !cfg.WATCHDOG_READ_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['WATCHDOG_READ_SECRET'],
        message: 'WATCHDOG_ENABLED=true requires WATCHDOG_READ_SECRET',
      });
    }
  });

/**
 * Parse and validate process environment variables.
 * Throws a formatted error if required invariants fail.
 */
export function loadEnv(source = process.env) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}

export const env = loadEnv();
