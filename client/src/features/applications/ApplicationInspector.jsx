import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useResource } from '../../hooks/useResource';
import { useWorkspace } from '../../hooks/useWorkspace';
import { useAuth } from '../../hooks/useAuth';
import { Badge, Button, ResourceState } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { dateLabel, label } from '../shared/format';
import { TaskActions } from '../tasks/TaskActions';
import { ApplicationDialog } from './ApplicationDialog';

/** Read details for only the selected application; all actions retain server version checks. */
export function ApplicationInspector({ id }) {
  const { revision } = useWorkspace();
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const resource = useResource(`/applications/${encodeURIComponent(id)}`, revision);
  const application = resource.data?.application;
  const tasks = application?.tasks.filter((task) => task.state === 'OPEN') || [];

  return (
    <aside className="application-inspector" aria-label="Selected application">
      <ResourceState resource={resource}>
        {application && (
          <>
            <div className="inspector-identity inline-row">
              <span className="company-avatar">{application.company.slice(0, 1)}</span>
              <div>
                <h2>{application.company}</h2>
                <p className="muted">{application.roleTitle}</p>
              </div>
            </div>
            <div className="inspector-stage">
              <span className="muted">Stage</span>
              <Button
                aria-label="Record a stage update"
                onClick={() => setEditing(true)}
                disabled={Boolean(application.archivedAt)}
              >
                <Badge value={application.stage} /> <Icon name="chevron" size={14} />
              </Button>
            </div>
            <section className="inspector-section">
              <h3>Next actions</h3>
              {tasks.length ? (
                tasks.map((task) => (
                  <article className="task-row" key={task.id}>
                    <strong>{label(task.title || task.type)}</strong>
                    <p className="muted">
                      {dateLabel(task.dueDate || task.dueAt, task.timezone, true)}
                    </p>
                    <TaskActions task={task} compact />
                  </article>
                ))
              ) : (
                <p className="muted mt-2">No open tasks.</p>
              )}
              <Link
                className="button button-secondary inspector-history"
                to={`/applications/${id}`}
              >
                Open full history <Icon name="arrow" size={15} />
              </Link>
            </section>
            <section className="inspector-section">
              <h3>Timeline</h3>
              {application.events.length ? (
                <ol className="timeline mt-4">
                  {application.events.slice(0, 5).map((event) => (
                    <li key={event.id}>
                      <strong>{label(event.eventType)}</strong>
                      <small>{dateLabel(event.occurredAt, user.timezone)}</small>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="muted mt-2">No events recorded.</p>
              )}
            </section>
            {editing && (
              <ApplicationDialog
                mode="event"
                application={application}
                onClose={() => setEditing(false)}
                onRefresh={resource.reload}
              />
            )}
          </>
        )}
      </ResourceState>
    </aside>
  );
}
