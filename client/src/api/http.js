/** Preserve HTTP details so forms can distinguish stale edits from validation failures. */
export class ApiError extends Error {
  constructor(status, error = {}) {
    super(error.message || 'The request could not be completed. Please try again.');
    this.status = status;
    this.code = error.code;
    this.details = error.details;
  }
}

/** Read the separate CSRF cookie; session credentials remain inaccessible to JavaScript. */
export function csrfToken(cookie = document.cookie) {
  const entry = cookie.split('; ').find((part) => part.startsWith('hireorbit_csrf='));
  return entry ? decodeURIComponent(entry.slice('hireorbit_csrf='.length)) : '';
}

/** Send same-origin JSON, echo CSRF on writes, and notify auth when a session expires. */
export async function request(path, { method = 'GET', body, signal, publicRequest = false } = {}) {
  const headers = { Accept: 'application/json' };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (!['GET', 'HEAD'].includes(method) && !publicRequest) {
    headers['x-csrf-token'] = csrfToken();
  }

  let response;

  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      signal,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw error;
    }

    throw new ApiError(0, {
      message: 'Cannot reach HireOrbit. Check your connection and try again.',
    });
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 401 && !publicRequest && data.error?.code !== 'INVALID_CREDENTIALS') {
      window.dispatchEvent(new Event('hireorbit:session-expired'));
    }

    throw new ApiError(response.status, data.error);
  }

  return data;
}

/** Omit empty filters rather than sending values rejected by strict schemas. */
export function queryString(values) {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(values)) {
    if (value !== '' && value !== null && value !== undefined) {
      params.set(key, value);
    }
  }

  return params.toString();
}
