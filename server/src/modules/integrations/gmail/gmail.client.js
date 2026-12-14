import crypto from 'node:crypto';

export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GMAIL_PROFILE_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/profile';
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Derive a PKCE S256 code challenge from a high-entropy verifier string.
 */
export function buildPkceChallenge(codeVerifier) {
  return crypto.createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');
}

/**
 * Build Google OAuth client helpers; injectable fetch implementation keeps HTTP boundaries unit-testable.
 */
export function createGmailOAuthClient({ fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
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
  async function exchangeCode({ clientId, clientSecret, redirectUri, code, codeVerifier }) {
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
      signal: AbortSignal.timeout(timeoutMs),
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok || !payload.access_token) {
      const error = new Error('Google OAuth token exchange failed');
      error.code = payload.error === 'invalid_grant' ? 'OAUTH_CODE_INVALID' : 'OAUTH_EXCHANGE_FAILED';
      error.providerStatus = response.status;
      throw error;
    }

    return {
      accessToken: payload.access_token,
      refreshToken: typeof payload.refresh_token === 'string' && payload.refresh_token ? payload.refresh_token : null,
      expiresIn: Number.isFinite(Number(payload.expires_in)) ? Number(payload.expires_in) : null,
      scope: typeof payload.scope === 'string' ? payload.scope : '',
    };
  }

  /** Fetch the authenticated Gmail mailbox address and initial history baseline using gmail.readonly. */
  async function fetchProfile({ accessToken }) {
    const response = await fetchImpl(GMAIL_PROFILE_ENDPOINT, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(timeoutMs),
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

  /** Attempt remote Google OAuth token revocation and return explicit status instead of masking failures. */
  async function revokeToken({ token }) {
    if (!token) {
      return { revoked: false, errorCode: 'MISSING_TOKEN' };
    }

    try {
      const body = new URLSearchParams({ token });
      const response = await fetchImpl(GOOGLE_REVOKE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(timeoutMs),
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
    fetchProfile,
    revokeToken,
  };
}
