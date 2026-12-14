import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GMAIL_PROFILE_ENDPOINT = `${GMAIL_API_BASE}/profile`;
const DEFAULT_TIMEOUT_MS = 10_000;
const QUOTA_ERROR_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'quotaExceeded',
]);

/**
 * Derive a PKCE S256 code challenge from a high-entropy verifier string.
 */
export function buildPkceChallenge(codeVerifier) {
  return crypto.createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');
}

/**
 * Parse Google JSON error reason strings without retaining sensitive payload bodies.
 */
export function parseGoogleApiError(rawText = '') {
  try {
    const parsed = JSON.parse(rawText);
    const reason =
      parsed?.error?.errors?.[0]?.reason || parsed?.error?.status || parsed?.error || 'unknown';
    return { reason: String(reason) };
  } catch {
    return { reason: 'unknown' };
  }
}

/**
 * Compute bounded exponential backoff with jitter for transient Google rate limits and 5xx errors.
 */
export function computeGoogleBackoffMs(attempt, isQuota, randomFn = Math.random) {
  const base = isQuota ? 4000 : 1000;
  const exponential = Math.min(32_000, base * 2 ** attempt);
  const jitter = Math.floor(randomFn() * 1000);

  return exponential + jitter;
}

/**
 * Build Google OAuth and gmail.readonly sync client helpers; injectable fetch/sleep keep tests deterministic.
 */
export function createGmailOAuthClient({
  fetchImpl = fetch,
  sleepFn = (ms, signal) => sleep(ms, undefined, { signal }),
  randomFn = Math.random,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxRetries = 3,
} = {}) {
  let sharedCooldownUntil = 0;

  /** Execute an authenticated gmail.readonly GET/POST request with shared cooldown backoff. */
  async function gmailRequest({
    accessToken,
    pathAndQuery,
    method = 'GET',
    body = null,
    attempt = 0,
    signal,
  }) {
    signal?.throwIfAborted();
    const now = Date.now();

    if (sharedCooldownUntil > now) {
      await sleepFn(sharedCooldownUntil - now, signal);
    }

    const headers = { Authorization: `Bearer ${accessToken}` };
    const options = {
      method,
      headers,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    };

    if (body !== null) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    const response = await fetchImpl(`${GMAIL_API_BASE}/${pathAndQuery}`, options);
    const rawText =
      typeof response.text === 'function'
        ? await response.text()
        : JSON.stringify(await response.json().catch(() => ({})));

    if (response.ok) {
      return rawText ? JSON.parse(rawText) : {};
    }

    const { reason } = parseGoogleApiError(rawText);

    if (response.status === 404 && pathAndQuery.startsWith('history')) {
      const expiredErr = new Error('Gmail history cursor expired');
      expiredErr.code = 'GMAIL_HISTORY_EXPIRED';
      expiredErr.providerStatus = 404;
      throw expiredErr;
    }

    const isQuota403 = response.status === 403 && QUOTA_ERROR_REASONS.has(reason);
    const retryable = response.status === 429 || response.status >= 500 || isQuota403;

    if (retryable && attempt < maxRetries) {
      const waitMs = computeGoogleBackoffMs(
        attempt,
        isQuota403 || response.status === 429,
        randomFn,
      );
      sharedCooldownUntil = Math.max(sharedCooldownUntil, Date.now() + waitMs);
      await sleepFn(waitMs, signal);
      return gmailRequest({
        accessToken,
        pathAndQuery,
        method,
        body,
        attempt: attempt + 1,
        signal,
      });
    }

    const apiError = new Error(`Gmail API request failed (${response.status})`);
    apiError.code =
      isQuota403 || response.status === 429 ? 'GMAIL_RATE_LIMITED' : 'GMAIL_API_ERROR';
    apiError.providerStatus = response.status;
    apiError.reason = reason;
    throw apiError;
  }

  /** Build a least-privilege PKCE authorization URL requesting only gmail.readonly offline access. */
  function buildAuthorizationUrl({ clientId, redirectUri, state, codeChallenge }) {
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: GMAIL_READONLY_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'false',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
  }

  /** Exchange a single-use authorization code and PKCE verifier for OAuth tokens outside DB locks. */
  async function exchangeCode({ clientId, clientSecret, redirectUri, code, codeVerifier, signal }) {
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code,
      code_verifier: codeVerifier,
    });

    const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok || !payload.access_token) {
      const error = new Error('Google OAuth token exchange failed');
      error.code =
        payload.error === 'invalid_grant' ? 'OAUTH_CODE_INVALID' : 'OAUTH_EXCHANGE_FAILED';
      error.providerStatus = response.status;
      throw error;
    }

    return {
      accessToken: payload.access_token,
      refreshToken:
        typeof payload.refresh_token === 'string' && payload.refresh_token
          ? payload.refresh_token
          : null,
      expiresIn: Number.isFinite(Number(payload.expires_in)) ? Number(payload.expires_in) : null,
      scope: typeof payload.scope === 'string' ? payload.scope : '',
    };
  }

  /** Refresh a short-lived Gmail access token using a decrypted refresh token outside DB locks. */
  async function refreshAccessToken({ clientId, clientSecret, refreshToken, signal }) {
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });

    const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok || !payload.access_token) {
      const error = new Error('Google OAuth token refresh failed');
      error.code =
        payload.error === 'invalid_grant'
          ? 'GMAIL_TOKEN_REVOKED_OR_EXPIRED'
          : 'GMAIL_TOKEN_REFRESH_FAILED';
      error.providerStatus = response.status;
      throw error;
    }

    return {
      accessToken: payload.access_token,
      expiresIn: Number.isFinite(Number(payload.expires_in)) ? Number(payload.expires_in) : null,
    };
  }

  /** Fetch the authenticated Gmail mailbox address and initial history baseline using gmail.readonly. */
  async function fetchProfile({ accessToken, signal }) {
    const response = await fetchImpl(GMAIL_PROFILE_ENDPOINT, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok || typeof payload.emailAddress !== 'string' || !payload.emailAddress.trim()) {
      const error = new Error('Failed to verify Gmail account identity');
      error.code = 'GMAIL_PROFILE_FAILED';
      error.providerStatus = response.status;
      throw error;
    }

    return {
      emailAddress: payload.emailAddress.trim().toLowerCase(),
      historyId: payload.historyId ? String(payload.historyId) : null,
    };
  }

  /** List bounded candidate message IDs for initial snapshot or expired-cursor recovery syncs. */
  async function listMessages({ accessToken, q = '', maxResults = 100, pageToken = '', signal }) {
    const params = new URLSearchParams({
      maxResults: String(Math.max(1, Math.min(500, Number(maxResults) || 100))),
      includeSpamTrash: 'false',
    });

    if (q) {
      params.set('q', q);
    }

    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const payload = await gmailRequest({
      accessToken,
      signal,
      pathAndQuery: `messages?${params.toString()}`,
    });

    return {
      messages: Array.isArray(payload.messages) ? payload.messages : [],
      nextPageToken: payload.nextPageToken || null,
    };
  }

  /** List incremental mailbox history records starting from an opaque numeric historyId string. */
  async function listHistory({
    accessToken,
    startHistoryId,
    pageToken = '',
    maxResults = 100,
    signal,
  }) {
    const params = new URLSearchParams({
      startHistoryId: String(startHistoryId),
      maxResults: String(Math.max(1, Math.min(500, Number(maxResults) || 100))),
    });
    params.append('historyTypes', 'messageAdded');

    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const payload = await gmailRequest({
      accessToken,
      signal,
      pathAndQuery: `history?${params.toString()}`,
    });

    return {
      history: Array.isArray(payload.history) ? payload.history : [],
      historyId: payload.historyId ? String(payload.historyId) : null,
      nextPageToken: payload.nextPageToken || null,
    };
  }

  /** Fetch one Gmail message payload strictly for transient in-memory extraction. */
  async function getMessage({ accessToken, messageId, signal }) {
    return gmailRequest({
      accessToken,
      signal,
      pathAndQuery: `messages/${encodeURIComponent(messageId)}?format=full`,
    });
  }

  /** Renew or register a Gmail Cloud Pub/Sub watch without altering committed history cursors. */
  async function watchMailbox({ accessToken, topicName, labelIds = ['INBOX', 'SENT'], signal }) {
    const payload = await gmailRequest({
      accessToken,
      signal,
      pathAndQuery: 'watch',
      method: 'POST',
      body: { topicName, labelIds },
    });

    return {
      historyId: payload.historyId ? String(payload.historyId) : null,
      watchExpiresAt: payload.expiration ? new Date(Number(payload.expiration)) : null,
    };
  }

  /** Attempt remote Google OAuth token revocation and return explicit status instead of masking failures. */
  async function revokeToken({ token, signal }) {
    if (!token) {
      return { revoked: false, errorCode: 'MISSING_TOKEN' };
    }

    try {
      const body = new URLSearchParams({ token });
      const response = await fetchImpl(GOOGLE_REVOKE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs),
      });

      if (response.ok) {
        return { revoked: true, errorCode: null };
      }

      return {
        revoked: false,
        errorCode: `PROVIDER_REVOKE_HTTP_${response.status}`,
      };
    } catch {
      return {
        revoked: false,
        errorCode: 'PROVIDER_REVOKE_NETWORK_ERROR',
      };
    }
  }

  return {
    buildAuthorizationUrl,
    exchangeCode,
    refreshAccessToken,
    fetchProfile,
    listMessages,
    listHistory,
    getMessage,
    watchMailbox,
    revokeToken,
  };
}
