const TICK_PATH = '/api/v1/internal/jobs/tick';

/** Restrict signed requests to one configured HTTPS origin, with an explicit loopback-only local fallback. */
function tickUrl(apiOrigin, allowLocalHttp) {
  const url = new URL(apiOrigin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      (url.protocol !== 'https:' && !(allowLocalHttp && loopback && url.protocol === 'http:'))) {
    throw new Error('API_ORIGIN must be a plain HTTPS origin; --local permits HTTP only on loopback.');
  }

  return new URL(TICK_PATH, url).href;
}

/** Sign a fresh nonce for each bounded tick attempt, without sending or logging the shared secret. */
export async function triggerTick({
  apiOrigin,
  secret,
  allowLocalHttp = false,
  fetchImpl = fetch,
  nowFn = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const url = tickUrl(apiOrigin, allowLocalHttp);

  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('A SCHEDULER_SECRET of at least 32 characters is required.');
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const timestamp = String(Math.floor(nowFn() / 1000));
    const nonce = crypto.randomUUID().replaceAll('-', '');
    const signed = await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${nonce}.POST.${TICK_PATH}`));
    const signature = Array.from(new Uint8Array(signed), (byte) => byte.toString(16).padStart(2, '0')).join('');
    let response;

    try {
      response = await fetchImpl(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(90_000),
        headers: {
          'x-scheduler-timestamp': timestamp,
          'x-scheduler-nonce': nonce,
          'x-scheduler-signature': signature,
        },
      });
    } catch {
      if (attempt === 2) {
        throw new Error('Scheduler tick network request failed after three attempts.');
      }
    }

    if (response?.ok) {
      const result = await response.json();

      if (!['claimed', 'succeeded', 'failed'].every((key) => Number.isInteger(result[key]) && result[key] >= 0)) {
        throw new Error('Scheduler returned an invalid result.');
      }

      if (result.failed > 0 || Number(result.maintenanceFailed || 0) > 0) {
        throw new Error('Scheduler recorded failed jobs; inspect server health and retry state.');
      }

      return { claimed: result.claimed, succeeded: result.succeeded, failed: result.failed };
    }

    if (response && response.status < 500 && response.status !== 429) {
      throw new Error(`Scheduler tick rejected with HTTP ${response.status}; check the endpoint, signing secret, and SCHEDULER_ENABLED.`);
    }

    if (attempt === 2) {
      throw new Error('Scheduler tick remained unavailable after three attempts.');
    }

    await sleep(1000 * (attempt + 1));
  }
}
