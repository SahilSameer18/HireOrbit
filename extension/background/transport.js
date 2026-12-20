import { API_ORIGIN } from '../config.js';

/** Retain only safe classification and bounded retry guidance from external responses. */
export class TransportError extends Error {
  constructor(message, code, retryable = false, retryAfterMs = 0) {
    super(message);
    Object.assign(this, { code, retryable, retryAfterMs });
  }
}

/** Use the configured API only; never forward session cookies, redirects or raw server errors. */
export async function requestApi(path, body, token) {
  let response;
  try {
    response = await fetch(`${API_ORIGIN}/api/v1${path}`, {
      method: body ? 'POST' : 'GET',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new TransportError(
      'Connection interrupted. Your capture stays on this browser.',
      'NETWORK',
      true,
    );
  }
  if (!response.ok) {
    if ([401, 403].includes(response.status)) {
      const message =
        path === '/extension/pair'
          ? 'Enter a new pairing code from HireOrbit Settings.'
          : 'Reconnect this browser in HireOrbit Settings.';
      throw new TransportError(message, 'RECONNECT');
    }
    if (response.status === 429) {
      const header = response.headers.get('Retry-After');
      let delay = Number(header) * 1000;
      if (header && !Number.isFinite(Number(header))) {
        delay = Date.parse(header) - Date.now();
      }
      delay = Math.max(60000, Math.min(86400000, delay || 60000));
      throw new TransportError(
        'Too many requests. The queue will retry later.',
        'RATE_LIMITED',
        true,
        delay,
      );
    }
    if (response.status >= 500 || [408, 425].includes(response.status)) {
      throw new TransportError(
        'HireOrbit is temporarily unavailable. Your capture stays queued.',
        'SERVER',
        true,
      );
    }
    if (response.status === 409) {
      throw new TransportError(
        'This capture changed. Check HireOrbit before correcting it.',
        'CONFLICT',
      );
    }
    throw new TransportError(
      'Could not accept this capture. Check its details before creating a corrected capture.',
      'INVALID_INPUT',
    );
  }
  const result = await response.json().catch(() => null);
  if (!result) {
    throw new TransportError(
      'No durable receipt confirmed. The original capture will be retried.',
      'RECEIPT_UNKNOWN',
      true,
    );
  }
  return result;
}
