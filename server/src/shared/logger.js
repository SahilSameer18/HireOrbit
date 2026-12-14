import pino from 'pino';

/**
 * Structured logger with mandatory secret and raw-mail field redaction (§14.1).
 */
export function createLogger(level = 'info', destination) {
  return pino({
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-scheduler-secret"]',
        'req.headers["x-telegram-bot-api-secret-token"]',
        'req.headers["x-watchdog-secret"]',
        'password',
        'passwordHash',
        'token',
        'refreshToken',
        'accessToken',
        'encryptedRefreshToken',
        'encryptedPkceVerifier',
        'pkceVerifier',
        'codeVerifier',
        'stateHash',
        'oauthState',
        'emailBody',
        'rawBody',
        'snippet',
        'subject',
        '*.password',
        '*.passwordHash',
        '*.token',
        '*.refreshToken',
        '*.accessToken',
        '*.encryptedRefreshToken',
        '*.encryptedPkceVerifier',
        '*.pkceVerifier',
        '*.codeVerifier',
        '*.stateHash',
        '*.oauthState',
        '*.emailBody',
        '*.rawBody',
        '*.snippet',
        '*.subject',
      ],
      censor: '[REDACTED]',
    },
  }, destination);
}
