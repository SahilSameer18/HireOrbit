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
import { Icon } from '../../components/Icon';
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
      <PageHeader title="Review" />
      <ResourceState resource={resource}>
        {selected ? (
          <div className="review-grid">
            <aside className="review-queue" aria-label="Pending reviews">
              <h2>
                Pending ({items.length}
                {resource.data.nextCursor ? '+' : ''})
              </h2>
              {items.map((item) => (
                <button
                  key={item.id}
                  aria-pressed={item.id === selected.id}
                  onClick={() => setSelectedId(item.id)}
                >
                  <strong>{item.proposedChanges?.fields?.company || 'Company to confirm'}</strong>
                  <small>{item.proposedChanges?.fields?.roleTitle || 'Role to confirm'}</small>
                  <small>
                    {label(item.proposedChanges?.kind || 'Update')} · {dateLabel(item.createdAt)}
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
              <EmptyState title="No pending reviews">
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
  const [searched, setSearched] = useState(false);
  const [targetId, setTargetId] = useState(item.candidates?.[0]?.applicationId || '');
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [timingMode, setTimingMode] = useState(
    proposal.dateCandidate?.ambiguous ? 'exact' : 'keep',
  );
  const candidates = [
    ...(item.candidates || []),
    ...matches.filter(
      (match) => !item.candidates?.some((candidate) => candidate.applicationId === match.id),
    ),
  ];
  const target = candidates.find(
    (candidate) => (candidate.applicationId || candidate.id) === targetId,
  );
  const proposedDate = proposal.timing?.confirmed
    ? dateLabel(proposal.timing.dueDate || proposal.timing.dueAt, proposal.timing.timezone, true)
    : 'Not confirmed';

  async function searchApplications() {
    setBusy(true);
    setError(null);

    try {
      const result = await request(
        `/applications?limit=100${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`,
      );
      setMatches(result.items);
      setSearched(true);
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
    <section className="panel review-decision">
      <div className="panel-header">
        <h2>
          {proposal.fields?.company || 'Company to confirm'} /{' '}
          {proposal.fields?.roleTitle || 'Role to confirm'}
        </h2>
        <Badge value={item.priority} />
      </div>
      <p className="muted">Check the captured event and choose how to save it.</p>
      <div className="review-comparison">
        <section>
          <h3>Captured event</h3>
          <dl>
            <div>
              <dt>Source</dt>
              <dd>{label(proposal.captureSource || 'MANUAL')}</dd>
            </div>
            <div>
              <dt>Evidence</dt>
              <dd>
                {label(proposal.evidence?.type || 'USER_CONFIRMED')}
                {proposal.evidence?.ruleState ? ` · ${label(proposal.evidence.ruleState)}` : ''}
              </dd>
            </div>
            <div>
              <dt>Company</dt>
              <dd>{proposal.fields?.company || 'Not supplied'}</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>{proposal.fields?.roleTitle || 'Not supplied'}</dd>
            </div>
            <div>
              <dt>Event</dt>
              <dd>{label(proposal.kind)}</dd>
            </div>
            <div>
              <dt>Date</dt>
              <dd>{proposedDate}</dd>
            </div>
          </dl>
        </section>
        <Icon name="arrow" />
        <section>
          <h3>Proposed change</h3>
          <dl>
            <div>
              <dt>Application</dt>
              <dd>
                {decision === 'ATTACH'
                  ? target?.company || 'Choose an application'
                  : proposal.fields?.company || 'Not supplied'}
              </dd>
            </div>
            <div>
              <dt>Action</dt>
              <dd>
                {decision === 'ATTACH'
                  ? 'Add event'
                  : decision === 'NEW'
                    ? 'Create separate application'
                    : 'Ignore capture'}
              </dd>
            </div>
            <div>
              <dt>Update</dt>
              <dd>{decision === 'IGNORE' ? 'No changes' : label(kind)}</dd>
            </div>
            <div>
              <dt>Date</dt>
              <dd>
                {decision === 'IGNORE' ? '—' : timingMode === 'keep' ? proposedDate : 'Enter below'}
              </dd>
            </div>
          </dl>
        </section>
      </div>
      {proposal.dateCandidate?.ambiguous && (
        <p className="notice notice-warning mb-4">
          The date or timezone needs confirmation. Enter a deadline below, or explicitly keep it
          unconfirmed.
        </p>
      )}
      {proposal.requestEffects?.noFollowUpRequested && (
        <p className="notice notice-warning mb-4">
          Approving this update will stop ordinary follow-ups for this contact. Their opt-out
          remains respected if the update is undone.
        </p>
      )}
      {Boolean(proposal.requestEffects?.resolvedKeys?.length) && (
        <p className="muted mb-4">
          An approved matching reply can resolve:{' '}
          {proposal.requestEffects.resolvedKeys
            .map((key) => label(key.split(':').at(-1)))
            .join(', ')}
          . Ambiguous or newer requests stay open.
        </p>
      )}
      {(item.reason.includes('MULTI_ROLE_THREAD_AMBIGUOUS') ||
        item.reason.includes('THREAD_ROLE_MISMATCH')) && (
        <div className="notice notice-warning mb-4">
          <span>
            This thread touches multiple active roles. Choose the matching application below before
            attaching so events never land on the wrong application.
          </span>
        </div>
      )}
      {decision === 'ATTACH' && target && (
        <div className="notice mb-4">
          <Icon name="check" />
          <span>
            Suggested match:{' '}
            <strong>
              {target.company} / {target.roleTitle}
            </strong>
          </span>
        </div>
      )}
      <form
        className="stack"
        onSubmit={submit}
        onInvalidCapture={(event) => {
          const details = event.target.closest('details');
          if (details) {
            details.open = true;
          }
        }}
      >
        <ErrorNotice error={error} onRetry={error?.status === 409 ? onRefresh : undefined} />
        <fieldset className="review-choices">
          <legend className="sr-only">Decision</legend>
          {[
            ['ATTACH', 'Add to application'],
            ['NEW', 'Create separate application'],
            ['IGNORE', 'Ignore'],
          ].map(([value, title]) => (
            <label key={value}>
              <input
                type="radio"
                name="decision"
                value={value}
                checked={decision === value}
                onChange={() => setDecision(value)}
              />
              {title}
            </label>
          ))}
        </fieldset>
        {decision !== 'IGNORE' && (
          <details
            className="review-corrections"
            open={
              !proposal.fields?.company ||
              !proposal.fields?.roleTitle ||
              proposal.dateCandidate?.ambiguous ||
              (decision === 'ATTACH' && !targetId)
            }
          >
            <summary>Correct details or choose another application</summary>
            <div className="stack">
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
                  <Field
                    label="Event"
                    value={kind}
                    onChange={(event) => setKind(event.target.value)}
                  >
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
                          timingMode === 'exact'
                            ? 'Exact time uses this device’s timezone.'
                            : undefined
                        }
                      />
                      <Field
                        label="Timezone"
                        name="timezone"
                        defaultValue={
                          proposal.timing?.timezone ||
                          Intl.DateTimeFormat().resolvedOptions().timeZone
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
                  {searched && !matches.length && (
                    <p className="muted" role="status">
                      No applications match this search.
                    </p>
                  )}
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
                    Reopen this application if it is closed or archived
                  </label>
                </>
              )}
            </div>
          </details>
        )}
        <details>
          <summary>Why this needs a decision</summary>
          <p className="muted">{item.reason.split(', ').map(label).join(' · ')}</p>
          <small>Received {dateLabel(item.createdAt)}</small>
        </details>
        <div className="form-footer">
          <Button
            type="submit"
            variant={decision === 'IGNORE' ? 'secondary' : 'primary'}
            busy={busy}
          >
            {decision === 'ATTACH'
              ? 'Add to application'
              : decision === 'NEW'
                ? 'Create separate application'
                : 'Ignore item'}
          </Button>
        </div>
      </form>
    </section>
  );
}
