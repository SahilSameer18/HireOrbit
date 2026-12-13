import { useState } from 'react';
import { request } from '../../api/http';
import { useResource } from '../../hooks/useResource';
import {
  Badge,
  Button,
  EmptyState,
  ErrorNotice,
  Field,
  Options,
  PageHeader,
  ResourceState,
} from '../../components/ui';
import { useWorkspace } from '../../hooks/useWorkspace';
import { dateLabel, EVENT_KINDS, label, STAGES } from '../shared/format';

/** Page only unresolved exceptions and keep decision forms keyed to their review version. */
export function ReviewPage() {
  const { revision } = useWorkspace();
  const [cursor, setCursor] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const resource = useResource(
    `/review?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    revision,
  );
  const items = resource.data?.items || [];
  const selected = items.find((item) => item.id === selectedId) || items[0];

  return (
    <>
      <PageHeader
        title="A second look."
        description="A small decision now. A more reliable history later."
      />
      <ResourceState resource={resource}>
        {selected ? (
          <div className="review-grid">
            <aside className="review-queue" aria-label="Pending reviews">
              {items.map((item) => (
                <button
                  key={item.id}
                  aria-pressed={item.id === selected.id}
                  onClick={() => setSelectedId(item.id)}
                >
                  <strong>{item.proposedChanges?.fields?.company || 'Company to confirm'}</strong>
                  <small>{item.proposedChanges?.fields?.roleTitle || 'Role to confirm'}</small>
                  <small>
                    {label(item.proposedChanges?.kind || 'UNKNOWN')} · {label(item.priority)}
                  </small>
                </button>
              ))}
            </aside>
            <ReviewDecision
              key={`${selected.id}:${selected.version}`}
              item={selected}
              onRefresh={resource.reload}
            />
          </div>
        ) : (
          resource.data && (
            <div className="panel">
              <EmptyState title="All clear here.">
                No pending items on this page. Confirmed activity stays in your application history.
              </EmptyState>
            </div>
          )
        )}
        {resource.data && (
          <div className="actions mt-6">
            {cursor && <Button onClick={() => setCursor('')}>First page</Button>}
            {resource.data.nextCursor && (
              <Button onClick={() => setCursor(resource.data.nextCursor)}>Next page →</Button>
            )}
          </div>
        )}
      </ResourceState>
    </>
  );
}

/** Fetch the current attach target before resolving; the backend still verifies both versions atomically. */
function ReviewDecision({ item, onRefresh }) {
  const { changed } = useWorkspace();
  const proposal = item.proposedChanges || {};
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [decision, setDecision] = useState(item.candidates?.length ? 'ATTACH' : 'NEW');
  const [kind, setKind] = useState(proposal.kind || 'APPLICATION_CONFIRMED');
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState([]);
  const [targetId, setTargetId] = useState(item.candidates?.[0]?.applicationId || '');
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [timingMode, setTimingMode] = useState('keep');
  const candidates = [
    ...(item.candidates || []),
    ...matches.filter(
      (match) => !item.candidates?.some((candidate) => candidate.applicationId === match.id),
    ),
  ];

  async function searchApplications() {
    setBusy(true);
    setError(null);

    try {
      const result = await request(
        `/applications?limit=100${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`,
      );
      setMatches(result.items);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = { expectedVersion: item.version, decision };
    setBusy(true);
    setError(null);

    try {
      if (decision !== 'IGNORE') {
        body.kind = kind;
        body.fields = {
          company: data.get('company').trim(),
          roleTitle: data.get('roleTitle').trim(),
        };

        if (kind === 'USER_CORRECTED') {
          body.fields.stage = data.get('stage');
        }

        if (timingMode === 'date') {
          body.timing = {
            dueDate: data.get('dueDate'),
            timezone: data.get('timezone'),
            confirmed: true,
          };
        } else if (timingMode === 'exact') {
          body.timing = {
            dueAt: new Date(data.get('dueAt')).toISOString(),
            timezone: data.get('timezone'),
            confirmed: true,
          };
        }
      }

      if (decision === 'ATTACH') {
        const { application } = await request(`/applications/${encodeURIComponent(targetId)}`);
        body.applicationId = application.id;
        body.expectedApplicationVersion = application.version;
        body.confirmReopen = confirmReopen;
      }

      const result = await request(`/review/${item.id}/resolve`, { method: 'POST', body });
      changed(decision === 'IGNORE' ? 'Item ignored.' : 'Review resolved.', result.auditId);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Review application event</h2>
        <Badge value={item.priority} />
      </div>
      <div className="notice mb-6">
        <div>
          <strong>Why this needs a decision</strong>
          <p>{item.reason.split(', ').map(label).join(' · ')}</p>
        </div>
      </div>
      <dl className="detail-facts">
        <div>
          <dt>Event</dt>
          <dd>{label(proposal.kind)}</dd>
        </div>
        <div>
          <dt>Received</dt>
          <dd>{dateLabel(item.createdAt)}</dd>
        </div>
        <div>
          <dt>Proposed date</dt>
          <dd>
            {proposal.timing
              ? dateLabel(
                  proposal.timing.dueDate || proposal.timing.dueAt,
                  proposal.timing.timezone,
                  true,
                )
              : 'Not confirmed'}
          </dd>
        </div>
      </dl>
      <form className="stack" onSubmit={submit}>
        <ErrorNotice error={error} onRetry={error?.status === 409 ? onRefresh : undefined} />
        <Field
          label="Decision"
          value={decision}
          onChange={(event) => setDecision(event.target.value)}
        >
          <option value="ATTACH">Attach to an existing application</option>
          <option value="NEW">Create a new attempt</option>
          <option value="IGNORE">Ignore this item</option>
        </Field>
        {decision !== 'IGNORE' && (
          <>
            <div className="form-grid">
              <Field
                label="Company"
                name="company"
                defaultValue={proposal.fields?.company || ''}
                required
                maxLength={200}
              />
              <Field
                label="Role"
                name="roleTitle"
                defaultValue={proposal.fields?.roleTitle || ''}
                required
                maxLength={200}
              />
            </div>
            <Field label="Event" value={kind} onChange={(event) => setKind(event.target.value)}>
              <Options values={EVENT_KINDS} />
            </Field>
            {kind === 'USER_CORRECTED' && (
              <Field
                label="Correct stage"
                name="stage"
                defaultValue={proposal.fields?.stage || 'SAVED'}
              >
                <Options values={STAGES} />
              </Field>
            )}
            <Field
              label="Timing"
              value={timingMode}
              onChange={(event) => setTimingMode(event.target.value)}
            >
              <option value="keep">Keep proposed timing</option>
              <option value="date">Confirm a date</option>
              <option value="exact">Confirm an exact time</option>
            </Field>
            {timingMode !== 'keep' && (
              <div className="form-grid">
                <Field
                  label={timingMode === 'date' ? 'Deadline date' : 'Deadline / appointment'}
                  name={timingMode === 'date' ? 'dueDate' : 'dueAt'}
                  type={timingMode === 'date' ? 'date' : 'datetime-local'}
                  required
                  hint={
                    timingMode === 'exact' ? 'Exact time uses this device’s timezone.' : undefined
                  }
                />
                <Field
                  label="Timezone"
                  name="timezone"
                  defaultValue={
                    proposal.timing?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
                  }
                  required
                />
              </div>
            )}
          </>
        )}
        {decision === 'ATTACH' && (
          <>
            <div className="form-grid">
              <Field
                label="Find another application"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                maxLength={200}
              />
              <Button disabled={busy} onClick={searchApplications}>
                Search applications
              </Button>
            </div>
            <Field
              label="Application"
              value={targetId}
              onChange={(event) => setTargetId(event.target.value)}
              required
            >
              <option value="">Choose an application</option>
              {candidates.map((candidate) => (
                <option
                  key={candidate.applicationId || candidate.id}
                  value={candidate.applicationId || candidate.id}
                >
                  {candidate.company} / {candidate.roleTitle} · {label(candidate.stage)}
                </option>
              ))}
            </Field>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={confirmReopen}
                onChange={(event) => setConfirmReopen(event.target.checked)}
              />
              Reopen this application if it is terminal or archived
            </label>
          </>
        )}
        <div className="form-footer">
          <Button
            type="submit"
            variant={decision === 'IGNORE' ? 'secondary' : 'primary'}
            busy={busy}
          >
            {decision === 'ATTACH'
              ? 'Attach to application'
              : decision === 'NEW'
                ? 'Create new attempt'
                : 'Ignore item'}
          </Button>
        </div>
      </form>
    </section>
  );
}
