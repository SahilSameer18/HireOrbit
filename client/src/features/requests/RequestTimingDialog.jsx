import { useState } from 'react';
import { request } from '../../api/http';
import { Modal } from '../../components/Modal';
import { Button, ErrorNotice, Field } from '../../components/ui';
import { useWorkspace } from '../../hooks/useWorkspace';
import { localDateTime } from '../shared/format';

/** Confirm one request deadline without completing the underlying interview, assessment, or reply. */
export function RequestTimingDialog({ item, onClose }) {
  const { changed } = useWorkspace();
  const [mode, setMode] = useState(
    item.requestKind === 'INTERVIEW_CONFIRMATION' ? 'exact' : 'date',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);

    try {
      const timing = { confirmed: true, timezone: form.get('timezone') };

      if (mode === 'exact') {
        timing.dueAt = new Date(form.get('deadline')).toISOString();
      } else {
        timing.dueDate = form.get('deadline');
      }

      await request(`/requests/${encodeURIComponent(item.id)}/timing`, {
        method: 'PATCH',
        body: { expectedVersion: item.version, timing },
      });
      changed('Deadline confirmed. The request remains open.');
      onClose();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Confirm deadline"
      description="Set the actual deadline. This does not mark the request as done."
      onClose={onClose}
      busy={busy}
    >
      <form className="stack" onSubmit={submit}>
        <ErrorNotice error={error} />
        <Field
          label="Deadline precision"
          value={mode}
          onChange={(event) => setMode(event.target.value)}
        >
          <option value="exact">Exact date and time</option>
          <option value="date">Calendar date only</option>
        </Field>
        <Field
          key={mode}
          label={mode === 'exact' ? 'Date and time on this device' : 'Deadline date'}
          name="deadline"
          type={mode === 'exact' ? 'datetime-local' : 'date'}
          defaultValue={
            mode === 'exact' && item.actualDueAt
              ? localDateTime(item.actualDueAt)
              : item.dueDate || ''
          }
          required
          hint={mode === 'exact' ? 'Enter the time in this device’s timezone.' : undefined}
        />
        <Field
          label={mode === 'exact' ? 'Display timezone' : 'Timezone'}
          name="timezone"
          defaultValue={item.timezone}
          required
        />
        <div className="form-footer">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            Confirm deadline
          </Button>
        </div>
      </form>
    </Modal>
  );
}
