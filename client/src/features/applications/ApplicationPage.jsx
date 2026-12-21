import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useResource } from '../../hooks/useResource';
import { Badge, Button, EmptyState, PageHeader, ResourceState } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { useAuth } from '../../hooks/useAuth';
import { useWorkspace } from '../../hooks/useWorkspace';
import { dateLabel, label, safeUrl } from '../shared/format';
import { TaskActions } from '../tasks/TaskActions';
import { ApplicationDialog } from './ApplicationDialog';
import { ApplicationConversations } from './ApplicationConversations';
import { ApplicationSnapshot } from './ApplicationSnapshot';

/** Compose the application's history and related actions without embedding mutation logic. */
export function ApplicationPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { revision } = useWorkspace();
  const resource = useResource(`/applications/${encodeURIComponent(id)}`, revision);
  const application = resource.data?.application;
  const [dialog, setDialog] = useState(null);
  const [tab, setTab] = useState('history');
  const [descriptionOpened, setDescriptionOpened] = useState(false);
  const url = safeUrl(application?.jobUrl);

  /** Mount the description on demand and retain an unsaved draft when switching tabs. */
  function selectTab(value) {
    setTab(value);
    if (value === 'description') {
      setDescriptionOpened(true);
    }
  }

  /** Follow the standard horizontal tab keyboard pattern with roving focus. */
  function handleTabKeys(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    let next = tab === 'history' ? 'description' : 'history';
    if (event.key === 'Home') {
      next = 'history';
    } else if (event.key === 'End') {
      next = 'description';
    }
    selectTab(next);
    document.getElementById(`application-tab-${next}`).focus();
  }

  return (
    <>
      <Link className="back-link" to="/applications">
        <Icon name="back" />
        Applications
      </Link>
      <ResourceState resource={resource}>
        {application && (
          <>
            <PageHeader title={application.company} description={application.roleTitle}>
              <Badge value={application.stage} />
              {!application.archivedAt && (
                <>
                  <Button onClick={() => setDialog('edit')}>Edit details</Button>
                  <Button variant="primary" onClick={() => setDialog('event')}>
                    <Icon name="plus" />
                    Add event
                  </Button>
                </>
              )}
            </PageHeader>
            {application.archivedAt && (
              <div className="notice mb-6">
                This application is archived. Its history remains available.
              </div>
            )}
            <dl className="detail-facts">
              <div>
                <dt>Location</dt>
                <dd>{application.location || 'Not added'}</dd>
              </div>
              <div>
                <dt>Salary</dt>
                <dd>{application.salaryText || 'Not added'}</dd>
              </div>
              <div>
                <dt>Job posting</dt>
                <dd>
                  {url ? (
                    <a href={url} className="text-link" target="_blank" rel="noreferrer">
                      Open posting
                      <Icon name="external" />
                    </a>
                  ) : (
                    'Not added'
                  )}
                </dd>
              </div>
            </dl>
            <div
              className="application-tabs"
              role="tablist"
              aria-label="Application details"
              onKeyDown={handleTabKeys}
            >
              {['history', 'description'].map((value) => (
                <button
                  key={value}
                  id={`application-tab-${value}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === value}
                  aria-controls={`application-panel-${value}`}
                  tabIndex={tab === value ? 0 : -1}
                  onClick={() => selectTab(value)}
                >
                  {value === 'history' ? 'History & actions' : 'Job description'}
                </button>
              ))}
            </div>
            <div
              id="application-panel-description"
              role="tabpanel"
              aria-labelledby="application-tab-description"
              hidden={tab !== 'description'}
              tabIndex={0}
            >
              {descriptionOpened && <ApplicationSnapshot key={id} applicationId={id} />}
            </div>
            <div
              id="application-panel-history"
              role="tabpanel"
              aria-labelledby="application-tab-history"
              hidden={tab !== 'history'}
              tabIndex={0}
            >
              <div className="detail-grid">
                <section className="panel">
                  <div className="panel-header">
                    <h2>Your journey</h2>
                    <span className="muted">{application.events.length} events</span>
                  </div>
                  {application.events.length ? (
                    <ol className="timeline">
                      {application.events.map((event) => (
                        <li key={event.id}>
                          <h3>{label(event.eventType)}</h3>
                          <p className="muted">
                            {dateLabel(event.occurredAt, user.timezone, true)}
                          </p>
                          <p>
                            {label(event.previousStage || 'SAVED')} →{' '}
                            {label(event.newStage || application.stage)}
                          </p>
                          {event.captureEvent && (
                            <small>
                              {label(event.captureEvent.captureSource)} ·{' '}
                              {label(event.captureEvent.evidenceClass)}
                            </small>
                          )}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <EmptyState title="The story starts here.">
                      Record an event when something changes.
                    </EmptyState>
                  )}
                </section>
                <aside className="stack">
                  <section className="panel">
                    <h2>Next actions</h2>
                    {application.tasks
                      .filter((task) => task.state === 'OPEN')
                      .map((task) => (
                        <article key={task.id} className="task-row">
                          <h3>{label(task.title || task.type)}</h3>
                          <p className="muted">
                            {dateLabel(
                              task.dueDate || task.dueAt || task.remindAt,
                              task.timezone,
                              true,
                            )}
                          </p>
                          <TaskActions task={task} />
                        </article>
                      ))}
                    {!application.tasks.some((task) => task.state === 'OPEN') && (
                      <p className="muted mt-4">No open tasks.</p>
                    )}
                  </section>
                  <section className="panel">
                    <div className="panel-header">
                      <h2>Contacts</h2>
                      {!application.archivedAt && (
                        <Button onClick={() => setDialog('contact')}>Add</Button>
                      )}
                    </div>
                    {application.contacts.map(({ contact }) => (
                      <div key={contact.id} className="stack-sm mb-4">
                        <strong>{contact.name}</strong>
                        <span className="muted break-word">
                          {contact.email || contact.role || label(contact.kind)}
                        </span>
                        {safeUrl(contact.profileUrl) && (
                          <a
                            className="text-link"
                            href={safeUrl(contact.profileUrl)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open profile
                            <Icon name="external" />
                          </a>
                        )}
                        {contact.noFollowUp && <Badge value="NO_FOLLOW_UP" />}
                      </div>
                    ))}
                    {!application.contacts.length && (
                      <p className="muted">No contacts linked yet.</p>
                    )}
                  </section>
                </aside>
              </div>
              <section className="panel mt-6">
                <div className="panel-header">
                  <h2>Touchpoints</h2>
                  {!application.archivedAt && (
                    <Button onClick={() => setDialog('touchpoint')}>Record touchpoint</Button>
                  )}
                </div>
                {application.touchpoints.length ? (
                  application.touchpoints.map((touchpoint) => (
                    <div className="task-row" key={touchpoint.id}>
                      <strong>
                        {label(touchpoint.purpose)} · {label(touchpoint.channel)}
                      </strong>
                      <p className="muted">
                        {label(touchpoint.direction)} ·{' '}
                        {dateLabel(touchpoint.occurredAt, user.timezone, true)}
                      </p>
                    </div>
                  ))
                ) : (
                  <p className="muted">
                    Record a conversation or follow-up without changing the application stage.
                  </p>
                )}
              </section>
              <ApplicationConversations key={id} applicationId={id} />
            </div>
            {!application.archivedAt && (
              <div className="mt-6">
                <Button variant="ghost" onClick={() => setDialog('archive')}>
                  Archive application
                </Button>
              </div>
            )}
            {dialog && (
              <ApplicationDialog
                mode={dialog}
                application={application}
                onClose={() => setDialog(null)}
                onRefresh={resource.reload}
              />
            )}
          </>
        )}
      </ResourceState>
    </>
  );
}
