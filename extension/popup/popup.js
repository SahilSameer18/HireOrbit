const element = (id) => document.getElementById(id);
let busy = false;
let targetPath = '/today';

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
    // An interrupted upload retains its receipt identity; surface Retry immediately.
    const state = await send({ type: 'STATE' }).catch(() => null);
    if (state?.pending) {
      pendingView(state.pending);
    }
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

// Pending fields never change during transport retries.
function pendingView(pending) {
  show('pending');
  element('pending-label').textContent =
    `${pending.capture.fields.company} · ${pending.capture.fields.roleTitle}`;
}

/** Restore pending receipt checks before offering a new capture. */
async function load() {
  const state = await send({ type: 'STATE' });
  element('connection-controls').hidden = !state.connected && !state.pending;
  if (state.pending) {
    pendingView(state.pending);
    return;
  }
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
    note = 'Page reading unavailable. Enter the job details below.';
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
  const fields = Object.fromEntries(new FormData(event.currentTarget));
  perform(async () =>
    resultView(await send({ type: 'CAPTURE', kind: event.submitter.value, fields })),
  );
});
element('retry').addEventListener('click', () =>
  perform(async () => resultView(await send({ type: 'RETRY' }))),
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
perform(load);
