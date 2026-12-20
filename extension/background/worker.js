import { API_ORIGIN, APP_ORIGIN, READABLE_ORIGINS } from '../config.js';
import { readOpportunity, buildCapture, safeJobUrl } from '../capture/reader.js';

// Serialize local credential and in-flight capture transitions across popup messages.
let operations = Promise.resolve();
const storageReady = chrome.storage.local.setAccessLevel({
  accessLevel: 'TRUSTED_CONTEXTS',
});

/** Call only the configured API without cookies, redirects, or sensitive error output. */
async function api(path, body, token) {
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
    throw new Error(
      path === '/extension/pair'
        ? 'Could not connect. Check HireOrbit is running and try again.'
        : 'Connection interrupted. Retry this capture to check its receipt.',
    );
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error(
        path === '/extension/pair'
          ? 'Enter a new pairing code from HireOrbit Settings.'
          : 'Reconnect this browser in HireOrbit Settings.',
      );
    }
    if (response.status === 429) {
      throw new Error('Too many requests. Wait before trying again.');
    }
    throw new Error(
      response.status === 409
        ? 'This capture changed. Check HireOrbit before trying again.'
        : 'Could not complete the request. Check the details and try again.',
    );
  }
  if (!result) {
    throw new Error('The server response was incomplete. Retry to check the receipt.');
  }
  return result;
}

/** Route messages exclusively from our popup, never from web pages or content scripts. */
async function handle(message) {
  await storageReady;
  const state = await chrome.storage.local.get(['credential', 'pending']);
  if (message.type === 'STATE') {
    return {
      connected: Boolean(state.credential),
      pending: state.pending || null,
    };
  }
  if (message.type === 'DISCONNECT') {
    if (state.pending && message.discardPending !== true) {
      throw new Error('Resolve the pending capture before disconnecting.');
    }
    await chrome.storage.local.remove(['credential', 'pending']);
    return {};
  }
  if (message.type === 'PAIR') {
    if (state.pending) {
      throw new Error('Resolve the pending capture before pairing another account.');
    }
    if (!/^[A-Za-z0-9_-]{32}$/.test(message.code || '')) {
      throw new Error('Enter the pairing code from Settings.');
    }
    const result = await api('/extension/pair', {
      code: message.code,
      name: 'Desktop browser',
    });
    if (!result.token || !result.installation?.id) {
      throw new Error('Pairing response was incomplete.');
    }
    await chrome.storage.local.set({
      credential: { token: result.token, id: result.installation.id },
    });
    return { connected: true };
  }
  if (message.type === 'OPEN') {
    const path =
      typeof message.path === 'string' &&
      /^\/(today|settings\/coverage|review|applications\/[A-Za-z0-9_-]+)$/.test(message.path)
        ? message.path
        : '/today';
    await chrome.tabs.create({ url: `${APP_ORIGIN}${path}` });
    return {};
  }
  if (message.type === 'READ') {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    let origin;
    try {
      origin = new URL(tab?.url).origin;
    } catch {
      return { unavailable: true };
    }
    if (!READABLE_ORIGINS.includes(origin)) {
      return { unavailable: true, fields: { jobUrl: safeJobUrl(tab.url) || '' } };
    }
    let result;
    let current;
    let active;
    try {
      [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: readOpportunity,
      });
      current = await chrome.tabs.get(tab.id);
      [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    } catch {
      return { unavailable: true };
    }
    if (active?.id !== tab.id || current.url !== tab.url || result?.result?.pageUrl !== tab.url) {
      throw new Error('The page changed. Open the popup again to read the current job.');
    }
    return result.result;
  }
  if (message.type === 'CAPTURE' || message.type === 'RETRY') {
    if (!state.credential) {
      throw new Error('Connect this browser first.');
    }
    if (message.type === 'RETRY' && !state.pending) {
      throw new Error('No pending capture. Reopen the popup to capture this job.');
    }
    const pending = state.pending || {
      installationId: state.credential.id,
      capture: buildCapture(message.fields, message.kind),
    };
    if (pending.installationId !== state.credential.id) {
      throw new Error('This pending capture belongs to another installation.');
    }
    if (state.pending && message.type !== 'RETRY') {
      throw new Error('Retry the pending capture before adding another.');
    }
    await chrome.storage.local.set({ pending });
    const result = await api('/extension/capture', pending.capture, state.credential.token);
    if (
      result.captureId !== pending.capture.captureId ||
      !['COMMITTED', 'NEEDS_REVIEW'].includes(result.state)
    ) {
      throw new Error('No durable receipt confirmed. Retry to check its status.');
    }
    await chrome.storage.local.remove('pending');
    return {
      ...result,
      kind: pending.capture.kind,
      identity: {
        company: pending.capture.fields.company,
        roleTitle: pending.capture.fields.roleTitle,
      },
    };
  }
  throw new Error('Unsupported extension action.');
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.tab ||
    sender.url !== chrome.runtime.getURL('popup/popup.html')
  ) {
    sendResponse({ error: 'Untrusted extension context.' });
    return false;
  }
  const operation = operations.then(() => handle(message));
  operations = operation.catch(() => {});
  operation.then(
    (result) => sendResponse({ result }),
    (error) => {
      const safe = [
        'Connect',
        'Reconnect',
        'Enter',
        'Choose',
        'Keep',
        'Retry',
        'This pending',
        'Resolve',
        'The page',
        'Too many',
        'Could not',
        'Connection interrupted',
        'No durable',
        'No pending',
        'This capture',
        'Pairing response',
        'The server',
      ];
      const message = safe.some((prefix) => error.message?.startsWith(prefix))
        ? error.message
        : 'The action could not finish. Reopen the popup and retry.';
      sendResponse({ error: message });
    },
  );
  return true;
});
