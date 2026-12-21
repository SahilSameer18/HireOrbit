import { APP_ORIGIN } from '../config.js';
import { readOpportunity, buildCapture, safeJobUrl } from '../capture/reader.js';
import { canReadPage, assistedOpportunity } from '../adapters/capabilities.js';
import { createCaptureQueue } from './queue.js';
import { requestApi, TransportError } from './transport.js';

const queue = createCaptureQueue({ storage: chrome.storage.local });
const ALARM = 'hireorbit-capture-recovery';
const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
let processing = null;
let controls = Promise.resolve();

/** Ensure pending work has a future wake-up even if the current worker is terminated. */
async function schedule() {
  const state = await queue.snapshot();
  const times = state.items
    .filter(
      (item) =>
        ['PENDING', 'UPLOADING'].includes(item.state) &&
        item.installationId !== state.blockedInstallationId,
    )
    .map((item) => (item.state === 'UPLOADING' ? item.leaseUntil : item.nextAttemptAt));
  // Maintenance also enforces retention for paused work and acknowledged receipts.
  const next = times.length
    ? Math.max(state.throttleUntil, Math.min(...times))
    : Date.now() + 3600000;
  await chrome.alarms.create(ALARM, { when: Math.max(Date.now() + 60000, next) });
}

/** Run bounded uploads outside queue mutation locks; claims fence every result commit. */
function drain(limit = 3, description = null) {
  if (processing) {
    return processing;
  }
  processing = (async () => {
    await storageReady;
    let snapshotOutcome = null;
    for (let count = 0; count < limit; count++) {
      const { credential } = await chrome.storage.local.get('credential');
      if (!credential) {
        break;
      }
      const item = await queue.claim(credential.id);
      if (!item) {
        break;
      }
      // Persist a recovery alarm before I/O, including a server-commit/client-shutdown gap.
      await schedule();
      try {
        // JD text is transient, sent once only for its matching claim, never queued for recovery.
        const withDescription = description?.captureId === item.capture.captureId;
        const body = withDescription
          ? { ...item.capture, jdText: description.jdText }
          : item.capture;
        const receipt = await requestApi('/extension/capture', body, credential.token);
        if (
          receipt.captureId !== item.capture.captureId ||
          !['COMMITTED', 'NEEDS_REVIEW'].includes(receipt.state)
        ) {
          throw new TransportError('No durable receipt confirmed.', 'RECEIPT_UNKNOWN', true);
        }
        await queue.settle(item.capture.captureId, item.claim, { receipt });
        if (withDescription) {
          snapshotOutcome = {
            captureId: item.capture.captureId,
            snapshotStatus: receipt.snapshotStatus || 'NOT_SAVED',
          };
        }
      } catch (error) {
        if (!(error instanceof TransportError)) {
          throw error;
        }
        await queue.settle(item.capture.captureId, item.claim, error);
        if (error.retryable || error.code === 'RECONNECT') {
          break;
        }
      }
    }
    return snapshotOutcome;
  })().finally(async () => {
    processing = null;
    await schedule();
  });
  return processing;
}

/** Reveal only queue metadata/receipts to the popup, never installation tokens. */
async function publicState() {
  const state = await queue.snapshot();
  const { credential } = await chrome.storage.local.get('credential');
  return {
    connected: Boolean(credential),
    needsReconnect: Boolean(credential && state.blockedInstallationId === credential.id),
    queue: state,
  };
}

/** Serialize credential transitions without holding a queue lock during network requests. */
function control(operation) {
  const next = controls.then(operation);
  controls = next.catch(() => {});
  return next;
}

/** Read only an allowed active page; navigation cannot combine different opportunities. */
async function readPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  try {
    if (!safeJobUrl(tab?.url)) {
      return { unavailable: true };
    }
  } catch {
    return { unavailable: true };
  }
  if (!canReadPage(tab.url)) {
    return assistedOpportunity(safeJobUrl(tab.url) || '');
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
    throw new Error('The page changed. Reopen the popup to read the current job.');
  }
  return result.result;
}

/** Handle only explicit popup commands; pages cannot invoke capture or read credentials. */
async function handle(message) {
  await storageReady;
  if (!message || typeof message.type !== 'string') {
    throw new Error('Unsupported extension action.');
  }
  if (message.type === 'STATE' || message.type === 'EXPORT') {
    const state = await publicState();
    if (message.type === 'EXPORT') {
      return {
        version: 1,
        exportedAt: new Date().toISOString(),
        items: state.queue.items,
        expiredCount: state.queue.expiredCount,
      };
    }
    return state;
  }
  if (message.type === 'PAIR' || message.type === 'DISCONNECT') {
    return control(async () => {
      const state = await queue.snapshot();
      if (message.type === 'DISCONNECT') {
        await queue.clear(message.discardPending);
        await chrome.storage.local.remove('credential');
        return {};
      }
      if (state.items.some((item) => !['SYNCED', 'NEEDS_REVIEW'].includes(item.state))) {
        throw new Error(
          'Resolve or export and discard pending captures before pairing another account.',
        );
      }
      if (!/^[A-Za-z0-9_-]{32}$/.test(message.code || '')) {
        throw new Error('Enter the pairing code from Settings.');
      }
      const paired = await requestApi('/extension/pair', {
        code: message.code,
        name: 'Desktop browser',
      });
      if (typeof paired.token !== 'string' || !paired.installation?.id) {
        throw new Error('Pairing response was incomplete.');
      }
      await queue.clear(false);
      await chrome.storage.local.set({
        credential: { token: paired.token, id: paired.installation.id },
      });
      await schedule();
      return { connected: true };
    });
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
    return readPage();
  }
  if (message.type === 'DISCARD') {
    await queue.discard(message.captureId, message.confirmed);
    await schedule();
    return publicState();
  }
  if (message.type === 'CAPTURE' || message.type === 'RETRY') {
    let jdText = null;
    if (message.type === 'CAPTURE' && message.jdText !== undefined) {
      if (
        typeof message.jdText !== 'string' ||
        message.jdText.length > 25000 ||
        message.jdText.includes('\0')
      ) {
        throw new Error('Keep the description under 25,000 characters.');
      }
      jdText = message.jdText.replace(/\r\n?/g, '\n').trim() || null;
    }
    const id = await control(async () => {
      const { credential } = await chrome.storage.local.get('credential');
      if (!credential) {
        throw new Error('Connect this browser first.');
      }
      if (message.type === 'RETRY') {
        await queue.retry(message.captureId, credential.id);
        return message.captureId;
      }
      const capture = buildCapture(message.fields || {}, message.kind);
      const item = await queue.enqueue(capture, credential.id);
      await schedule();
      return item.capture.captureId;
    });
    const snapshotOutcome = await drain(1, jdText ? { captureId: id, jdText } : null);
    const snapshot = jdText
      ? {
          snapshotStatus:
            snapshotOutcome?.captureId === id ? snapshotOutcome.snapshotStatus : 'NOT_SAVED',
        }
      : {};
    const state = await publicState();
    const item = state.queue.items.find((entry) => entry.capture.captureId === id);
    if (!item) {
      return { queued: true, captureId: id, ...snapshot };
    }
    if (item.receipt) {
      return {
        ...item.receipt,
        kind: item.capture.kind,
        identity: item.capture.fields,
        ...snapshot,
      };
    }
    return {
      queued: true,
      captureId: id,
      state: item.state,
      errorCode: item.errorCode,
      ...snapshot,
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
  handle(message).then(
    (result) => sendResponse({ result }),
    (error) => {
      const prefixes = [
        'Connect',
        'Reconnect',
        'Enter',
        'Choose',
        'Keep',
        'Queue',
        'Resolve',
        'Confirm',
        'This capture',
        'No pending',
        'The page',
        'Too many',
        'Could not',
        'Connection interrupted',
        'No durable',
        'Pairing response',
        'HireOrbit',
      ];
      const safe = prefixes.some((prefix) => error.message?.startsWith(prefix));
      sendResponse({
        error: safe
          ? error.message
          : 'The action could not finish. Reopen the popup and check the queue.',
      });
    },
  );
  return true;
});

// Register listeners synchronously. Worker globals are disposable; persisted claims are authoritative.
const wake = () => drain().catch(() => {});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) {
    return wake();
  }
});
chrome.runtime.onStartup.addListener(wake);
chrome.runtime.onInstalled.addListener(wake);
wake();
