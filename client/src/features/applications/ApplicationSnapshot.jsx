import { useState } from 'react';
import { request } from '../../api/http';
import { Button, ErrorNotice, ResourceState } from '../../components/ui';
import { useResource } from '../../hooks/useResource';
import { useAuth } from '../../hooks/useAuth';
import { dateLabel, safeUrl } from '../shared/format';

/** Keep description drafts and revision-aware saving separate from application lifecycle controls. */
export function ApplicationSnapshot({ applicationId }) {
  const path = `/applications/${encodeURIComponent(applicationId)}/snapshot`;
  const resource = useResource(path);
  const { user } = useAuth();
  const snapshot = resource.data?.snapshot;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [baseRevision, setBaseRevision] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const latestRevision = snapshot?.revision || 0;
  const sourceUrl = safeUrl(snapshot?.sourceUrl);

  /** Seed a draft only after an explicit edit, never from background refreshes. */
  function edit() {
    setDraft(snapshot?.text || '');
    setBaseRevision(latestRevision);
    setConfirmed(false);
    setError(null);
    setSaved(false);
    setEditing(true);
  }

  /** Preserve rejected drafts and require a fresh decision after a revision conflict. */
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await request(path, {
        method: 'PUT',
        body: { text: draft, expectedRevision: baseRevision, replace: confirmed },
      });
      setEditing(false);
      setSaved(true);
      resource.reload();
    } catch (failure) {
      setError(failure);
      if (failure.status === 409) {
        setConfirmed(false);
        resource.reload();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel snapshot-panel">
      <div className="panel-header">
        <div>
          <h2>Job description</h2>
          <p className="muted">One saved copy for this application.</p>
        </div>
        {!editing && resource.data && (
          <Button onClick={edit}>{snapshot ? 'Replace description' : 'Paste description'}</Button>
        )}
      </div>
      {saved && (
        <p role="status" className="notice mb-4">
          Job description saved.
        </p>
      )}
      <ResourceState resource={resource}>
        {snapshot ? (
          <>
            <p className="muted mb-4">
              User-pasted · Saved {dateLabel(snapshot.capturedAt, user.timezone, true)}
              {sourceUrl && (
                <>
                  {' '}
                  ·{' '}
                  <a href={sourceUrl} target="_blank" rel="noreferrer">
                    Original posting
                  </a>
                </>
              )}
            </p>
            <div className="snapshot-text">{snapshot.text}</div>
          </>
        ) : (
          <p className="muted">Keep a copy of the requirements before the posting disappears.</p>
        )}
      </ResourceState>
      {editing && (
        <form className="snapshot-editor mt-6" onSubmit={save}>
          <ErrorNotice error={error} />
          <label htmlFor="snapshot-draft">Paste the job description</label>
          <textarea
            id="snapshot-draft"
            rows="12"
            maxLength={25000}
            required
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            disabled={busy}
            aria-describedby="snapshot-hint"
            autoFocus
          />
          <small id="snapshot-hint" className="muted">
            {draft.length.toLocaleString()} / 25,000 characters. Saved as plain text. Previous
            copies are not retained.
          </small>
          {resource.data && baseRevision !== latestRevision && (
            <div className="notice">
              <p>
                The saved copy changed. Your draft is preserved. Review the latest copy above before
                replacing it.
              </p>
              <Button
                onClick={() => {
                  setBaseRevision(latestRevision);
                  setConfirmed(false);
                }}
              >
                Use this revision
              </Button>
            </div>
          )}
          {baseRevision > 0 && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                disabled={busy}
              />{' '}
              Replace the saved copy with this text.
            </label>
          )}
          <div className="actions">
            <Button
              type="submit"
              variant="primary"
              busy={busy}
              disabled={
                !draft.trim() ||
                resource.loading ||
                Boolean(resource.error) ||
                baseRevision !== latestRevision ||
                (baseRevision > 0 && !confirmed)
              }
            >
              Save description
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
