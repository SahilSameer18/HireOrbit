import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { request } from '../../api/http';
import { Modal } from '../../components/Modal';
import { Button, ErrorNotice, Field, Options } from '../../components/ui';
import { useWorkspace } from '../../hooks/useWorkspace';
import { CHANNELS } from '../shared/format';

/** Keep one capture identity and timestamp for identical retries after uncertain network outcomes. */
export function QuickCapture({ onClose }) {
  const { changed } = useWorkspace();
  const navigate = useNavigate();
  const intent = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = { company: data.get('company').trim(), roleTitle: data.get('roleTitle').trim() };

    for (const key of ['jobUrl', 'location', 'salaryText']) {
      if (data.get(key)?.trim()) {
        fields[key] = data.get(key).trim();
      }
    }

    const content = { fields, kind: data.get('kind'), channel: data.get('channel') };
    const signature = JSON.stringify(content);

    if (intent.current?.signature !== signature) {
      intent.current = {
        signature,
        captureId: crypto.randomUUID(),
        occurredAt: new Date().toISOString(),
      };
    }

    setBusy(true);
    setError(null);

    try {
      const result = await request('/applications', {
        method: 'POST',
        body: {
          schemaVersion: 1,
          captureId: intent.current.captureId,
          occurredAt: intent.current.occurredAt,
          captureSource: 'QUICK_CAPTURE',
          evidence: { type: 'USER_CONFIRMED' },
          ...content,
        },
      });

      if (result.state === 'NEEDS_REVIEW') {
        changed('Capture saved for review. Choose where it belongs.');
        navigate('/review');
      } else {
        changed('Application saved.', result.auditId);
        navigate(`/applications/${result.applicationId}`);
      }

      onClose();
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Quick capture"
      description="Save an opportunity or record an application."
      onClose={onClose}
      busy={busy}
    >
      <form className="stack" onSubmit={submit}>
        <ErrorNotice error={error} />
        <Field label="Company" name="company" required maxLength={200} autoFocus />
        <Field label="Role" name="roleTitle" required maxLength={200} />
        <Field label="Job URL (optional)" name="jobUrl" type="url" maxLength={2048} />
        <fieldset>
          <legend className="muted">Where are you with this opportunity?</legend>
          <div className="split-choices">
            <label>
              <input type="radio" name="kind" value="LISTING_SAVED" defaultChecked />
              Saved
            </label>
            <label>
              <input type="radio" name="kind" value="APPLICATION_CONFIRMED" />
              Applied
            </label>
          </div>
        </fieldset>
        <details>
          <summary>More details</summary>
          <div className="stack">
            <Field label="Channel" name="channel" defaultValue="UNKNOWN">
              <Options values={CHANNELS} />
            </Field>
            <Field label="Location" name="location" maxLength={200} />
            <Field label="Salary (optional)" name="salaryText" maxLength={200} />
          </div>
        </details>
        <div className="form-footer">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            Save application
          </Button>
        </div>
      </form>
    </Modal>
  );
}
