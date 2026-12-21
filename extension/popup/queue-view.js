const element = (id) => document.getElementById(id);

/** Keep queue presentation separate from editable capture form state. */
export function createQueueView({ send, perform, onOutcome, refresh }) {
  let queueSignature = '';

  /** Render metadata with text nodes; queued data is never treated as markup. */
  function actionButton(label, action, id) {
    const button = document.createElement('button');
    button.type = 'button';
    if (id) {
      button.id = id;
    }
    button.textContent = label;
    button.addEventListener('click', () => perform(action));
    return button;
  }

  /** Present the durable queue independently from the editable capture form. */
  function renderQueue(state) {
    const signature = JSON.stringify(state);
    if (signature === queueSignature) {
      return;
    }
    queueSignature = signature;
    const items = state.queue.items;
    const pending = items.filter((item) => !['SYNCED', 'NEEDS_REVIEW'].includes(item.state));
    element('queue-panel').hidden =
      !state.connected && items.length === 0 && !state.queue.expiredCount;
    element('connection-controls').hidden = !state.connected && items.length === 0;
    element('queue-summary').textContent = `Captures · ${pending.length} pending`;
    let notice = 'Pending captures stay on this browser until HireOrbit confirms them.';
    if (state.needsReconnect) {
      notice =
        'Connection needs attention. Export or resolve pending captures before reconnecting.';
    }
    if (state.queue.expiredCount) {
      notice += ` ${state.queue.expiredCount} expired local capture(s) were removed. Check HireOrbit before recapturing: their server status may be unknown.`;
    }
    element('queue-notice').textContent = notice;
    const list = element('queue-list');
    const focusedId = list.contains(document.activeElement) ? document.activeElement.id : null;
    const checkedIds = new Set(
      Array.from(list.querySelectorAll('input:checked'), (input) => input.id),
    );
    list.replaceChildren();
    const labels = {
      PENDING: 'Waiting to sync',
      UPLOADING: 'Syncing',
      FAILED: 'Needs attention',
      RECONNECT: 'Reconnect required',
      SYNCED: 'Synced',
      NEEDS_REVIEW: 'Saved for review',
    };
    for (const item of [...items].reverse()) {
      const row = document.createElement('article');
      row.className = 'queue-row';
      const title = document.createElement('strong');
      title.textContent = item.capture.fields.company;
      const role = document.createElement('p');
      role.textContent = item.capture.fields.roleTitle;
      const status = document.createElement('p');
      status.className = 'queue-status';
      status.textContent = labels[item.state] || 'Needs attention';
      const causes = {
        RATE_LIMITED: 'HireOrbit asked this browser to wait before retrying.',
        INVALID_INPUT:
          'Check the details, then export/remove this entry and create a corrected capture.',
        NETWORK: 'Connection interrupted. The original capture remains on this browser.',
        SERVER: 'HireOrbit was unavailable. The original capture remains on this browser.',
        RECEIPT_UNKNOWN:
          'Server status is uncertain. Retry this original capture before replacing it.',
        CONFLICT: 'Check HireOrbit for the original capture before replacing this entry.',
        RETRY_LIMIT: 'Automatic retries stopped. Check the connection and retry when ready.',
        RECONNECT: 'Export pending work before disconnecting and pairing again.',
      };
      if (causes[item.errorCode]) {
        status.textContent += ` · ${causes[item.errorCode]}`;
      }
      if (item.state === 'PENDING' && item.attempts) {
        status.textContent += ` · Retry after ${new Date(item.nextAttemptAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      }
      const actions = document.createElement('div');
      actions.className = 'queue-actions';
      if (item.receipt) {
        actions.append(
          actionButton(
            item.state === 'NEEDS_REVIEW' ? 'Open Review' : 'Open application',
            () =>
              send({
                type: 'OPEN',
                path:
                  item.state === 'NEEDS_REVIEW'
                    ? '/review'
                    : `/applications/${item.receipt.applicationId}`,
              }),
            `queue-open-${item.capture.captureId}`,
          ),
        );
      } else if (!state.needsReconnect && !['INVALID_INPUT', 'CONFLICT'].includes(item.errorCode)) {
        actions.append(
          actionButton(
            'Retry',
            async () => {
              onOutcome(await send({ type: 'RETRY', captureId: item.capture.captureId }));
              await refresh();
            },
            `queue-retry-${item.capture.captureId}`,
          ),
        );
      }
      const confirmation = document.createElement('input');
      confirmation.type = 'checkbox';
      confirmation.id = `queue-confirm-${item.capture.captureId}`;
      confirmation.checked = checkedIds.has(confirmation.id);
      confirmation.setAttribute(
        'aria-label',
        `Confirm removal of ${item.capture.fields.company} ${item.capture.fields.roleTitle}`,
      );
      const discardLabel = document.createElement('label');
      discardLabel.append(
        confirmation,
        document.createTextNode(' Confirm removal (check HireOrbit first)'),
      );
      actions.append(
        actionButton(
          'Remove',
          async () => {
            await send({
              type: 'DISCARD',
              captureId: item.capture.captureId,
              confirmed: confirmation.checked,
            });
            await refresh();
          },
          `queue-remove-${item.capture.captureId}`,
        ),
      );
      if (!item.receipt) {
        row.append(title, role, status, discardLabel, actions);
      } else {
        row.append(title, role, status, actions);
      }
      list.append(row);
    }
    if (focusedId) {
      document.getElementById(focusedId)?.focus();
    }
    if (!items.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No captures on this browser.';
      list.append(empty);
    }
  }

  return { render: renderQueue };
}
