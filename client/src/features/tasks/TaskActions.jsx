import { useState } from 'react';
import { request } from '../../api/http';
import { Modal } from '../../components/Modal';
import { Button, ErrorNotice, Field } from '../../components/ui';
import { useWorkspace } from '../../hooks/useWorkspace';
import { localDateTime } from '../shared/format';

/** Fence task actions with their generation; snoozing never alters the actual deadline. */
export function TaskActions({ task, compact = false }) {
  const { changed } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [snoozeDefault, setSnoozeDefault] = useState('');
  const [snoozeMin, setSnoozeMin] = useState('');

  async function act(action, remindAt) {
    setBusy(true);
    setError(null);

    try {
      const result = await request(`/tasks/${task.id}/${action}`, {
        method: 'POST',
        body: { expectedGeneration: task.generation, ...(remindAt ? { remindAt } : {}) },
      });
      let message = action === 'done' ? 'Task completed.' : 'Task cancelled.';

      if (action === 'snooze') {
        message = result.snoozedPastDue
          ? 'Reminder snoozed past the deadline. The deadline has not changed.'
          : 'Reminder snoozed. The deadline has not changed.';
      }

      changed(message);
      setSnoozeOpen(false);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`stack-sm ${compact ? 'task-actions-compact' : ''}`}>
      <div className="actions">
        <Button busy={busy} onClick={() => act('done')}>
          Done
        </Button>
        <Button
          disabled={busy}
          onClick={() => {
            setSnoozeMin(localDateTime());
            setSnoozeDefault(localDateTime(Date.now() + 3_600_000));
            setSnoozeOpen(true);
          }}
        >
          Snooze
        </Button>
        {compact ? (
          <details className="task-more">
            <summary aria-label="More task actions">···</summary>
            <Button variant="ghost" disabled={busy} onClick={() => act('cancel')}>
              Cancel task
            </Button>
          </details>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={() => act('cancel')}>
            Cancel task
          </Button>
        )}
      </div>
      {!snoozeOpen && (
        <ErrorNotice
          error={error}
          onRetry={
            error?.status === 409
              ? () => changed('Tasks refreshed. Please check the latest details.')
              : undefined
          }
        />
      )}
      {snoozeOpen && (
        <Modal
          title="Snooze reminder"
          description="This moves the reminder, not the deadline."
          onClose={() => setSnoozeOpen(false)}
          busy={busy}
        >
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              act(
                'snooze',
                new Date(new FormData(event.currentTarget).get('remindAt')).toISOString(),
              );
            }}
          >
            <ErrorNotice error={error} />
            <Field
              label="Remind me at"
              name="remindAt"
              type="datetime-local"
              step="1"
              required
              min={snoozeMin}
              defaultValue={snoozeDefault}
              hint={`Times use this device’s timezone (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`}
            />
            <Button type="submit" variant="primary" busy={busy}>
              Snooze reminder
            </Button>
          </form>
        </Modal>
      )}
    </div>
  );
}
