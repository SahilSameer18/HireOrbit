import { createQueueView } from './queue-view.js';

const element = (id) => document.getElementById(id);
let busy = false;
let targetPath = '/today';
let currentCaptureId = null;
let polling = false;
const queueView = createQueueView({
  send,
  perform,
  onOutcome: displayOutcome,
  refresh: refreshQueue,
});

/** Exchange typed messages with our trusted background; credentials never enter this document. */
async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || response.error) {
    throw new Error(response?.error || 'Could not reach HireOrbit Capture. Reopen the popup.');
  }
  return response.result;
}

/** Show one panel and preserve keyboard focus when a result replaces the form. */
function show(id) {
  for (const name of ['connect', 'capture', 'pending', 'result']) {
    element(name).hidden = name !== id;
  }
}

/** Disable duplicate submissions while retaining readable status/error feedback. */
async function perform(action) {
  if (busy) {
    return;
  }
  busy = true;
  element('error').hidden = true;
  element('status').textContent = 'Working…';
  document.querySelectorAll('button').forEach((button) => {
    button.disabled = true;
  });
  try {
    await action();
    element('status').textContent = '';
  } catch (error) {
    await refreshQueue().catch(() => {});
    element('error').textContent = error.message;
    element('error').hidden = false;
    element('status').textContent = '';
  } finally {
    busy = false;
    document.querySelectorAll('button').forEach((button) => {
      button.disabled = false;
    });
  }
}

/** Refresh only queue presentation; background retries must not overwrite a user's form. */
async function refreshQueue() {
  const state = await send({ type: 'STATE' });
  queueView.render(state);
  if (currentCaptureId && !element('pending').hidden) {
    const item = state.queue.items.find((entry) => entry.capture.captureId === currentCaptureId);
    if (item?.receipt) {
      resultView({ ...item.receipt, kind: item.capture.kind, identity: item.capture.fields });
    } else if (item) {
      displayOutcome({
        queued: true,
        captureId: currentCaptureId,
        state: state.needsReconnect ? 'RECONNECT' : item.state,
        errorCode: state.needsReconnect ? 'RECONNECT' : item.errorCode,
      });
    } else {
      element('pending-label').textContent =
        'This capture is no longer in the local queue. Check HireOrbit before capturing it again.';
      element('retry').hidden = true;
    }
  }
  return state;
}

/** Distinguish a browser-local save from a durable server acknowledgement. */
function displayOutcome(result) {
  currentCaptureId = result.captureId;
  if (result.snapshotStatus) {
    element('snapshot-status').hidden = false;
    element('snapshot-status').textContent =
      result.snapshotStatus === 'SAVED'
        ? 'Job description saved.'
        : 'Job description was not confirmed saved. Open the application to check or paste it there. It is not in the offline queue.';
  }
  if (!result.queued) {
    resultView(result);
    return;
  }
  show('pending');
  let message = 'Saved on this browser. It will retry when HireOrbit is available.';
  if (result.state === 'RECONNECT') {
    message = 'Reconnect through Connection settings below.';
  } else if (result.state === 'FAILED') {
    message = 'Saved on this browser. Automatic retries stopped; check the capture queue below.';
  }
  element('pending-label').textContent = message;
  element('retry').hidden = ['RECONNECT', 'INVALID_INPUT', 'CONFLICT'].includes(result.errorCode);
}

/** Restore pending receipt checks before offering a new capture. */
async function load() {
  currentCaptureId = null;
  element('snapshot-status').hidden = true;
  const state = await refreshQueue();
  if (!state.connected) {
    show('connect');
    return;
  }
  show('capture');
  const form = element('capture-form');
  element('page-note').textContent = 'Reading job details…';
  form.reset();
  form.classList.add('reading');
  form.setAttribute('aria-busy', 'true');
  form.querySelectorAll('input').forEach((input) => {
    input.disabled = true;
  });
  let page;
  try {
    page = await send({ type: 'READ' });
  } finally {
    form.classList.remove('reading');
    form.removeAttribute('aria-busy');
    form.querySelectorAll('input').forEach((input) => {
      input.disabled = false;
    });
  }
  let note = 'Check the detected details before saving.';
  if (page.unavailable) {
    note = page.reason || 'Page reading unavailable. Enter the job details below.';
    if (page.platform) {
      note = `${page.platform} · ${note}`;
    }
  } else if (page.multiple) {
    note = 'Multiple jobs found. Enter the one you want to capture.';
  }
  element('page-note').textContent = note;
  for (const name of ['company', 'roleTitle', 'jobUrl', 'location', 'salaryText']) {
    element(name).value = page.fields?.[name] || '';
  }
}

/** Render only server-acknowledged outcomes with safe internal links. */
function resultView(result) {
  show('result');
  const review = result.state === 'NEEDS_REVIEW';
  let title = result.kind === 'LISTING_SAVED' ? 'Opportunity saved' : 'Application recorded';
  if (review) {
    title = 'Saved for review';
  } else if (result.duplicate) {
    title = 'Already recorded';
  }
  element('result-title').textContent = title;
  let description = 'Your capture is safely stored in HireOrbit.';
  if (result.identity) {
    description = `${result.identity.company} · ${result.identity.roleTitle}`;
  }
  if (review) {
    description = 'Check the possible match in your Review queue.';
  }
  element('result-description').textContent = description;
  targetPath = '/today';
  if (review) {
    targetPath = '/review';
  } else if (result.applicationId) {
    targetPath = `/applications/${result.applicationId}`;
  }
  element('open-result').textContent = review ? 'Open Review' : 'Open application';
  // Buttons remain disabled during the request; the heading can receive focus immediately.
  element('result-title').focus();
}

element('pair-form').addEventListener('submit', (event) => {
  event.preventDefault();
  perform(async () => {
    await send({ type: 'PAIR', code: element('code').value.trim() });
    element('code').value = '';
    await load();
  });
});

element('capture-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const { jdText, ...fields } = Object.fromEntries(new FormData(event.currentTarget));
  perform(async () => {
    displayOutcome(
      await send({
        type: 'CAPTURE',
        kind: event.submitter.value,
        fields,
        ...(jdText.trim() ? { jdText } : {}),
      }),
    );
    element('jdText').value = '';
    await refreshQueue();
  });
});

element('retry').addEventListener('click', () =>
  perform(async () => {
    displayOutcome(await send({ type: 'RETRY', captureId: currentCaptureId }));
    await refreshQueue();
  }),
);

element('back').addEventListener('click', () => perform(load));

element('today').addEventListener('click', () =>
  perform(() => send({ type: 'OPEN', path: '/today' })),
);

element('home').addEventListener('click', (event) => {
  event.preventDefault();
  perform(() => send({ type: 'OPEN', path: '/today' }));
});

element('settings').addEventListener('click', () =>
  perform(() => send({ type: 'OPEN', path: '/settings/coverage' })),
);

element('open-result').addEventListener('click', () =>
  perform(() => send({ type: 'OPEN', path: targetPath })),
);

element('disconnect').addEventListener('click', () =>
  perform(async () => {
    await send({
      type: 'DISCONNECT',
      discardPending: element('discard-pending').checked,
    });
    element('discard-pending').checked = false;
    await load();
  }),
);

element('clear-description').addEventListener('click', () => {
  element('jdText').value = '';
  element('jdText').focus();
});

element('queued-back').addEventListener('click', () => perform(load));

element('export-queue').addEventListener('click', () =>
  perform(async () => {
    const data = await send({ type: 'EXPORT' });
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'hireorbit-captures.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }),
);
// This timer updates presentation only; durable scheduling belongs to worker alarms.
setInterval(async () => {
  if (busy || polling || document.hidden) {
    return;
  }
  polling = true;
  try {
    await refreshQueue();
  } catch {
    element('status').textContent = 'Queue status unavailable. Reopen the popup.';
  } finally {
    polling = false;
  }
}, 3000);
perform(load);
