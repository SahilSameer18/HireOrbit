import { Link } from 'react-router-dom';
import { useResource } from '../../hooks/useResource';
import { EmptyState, PageHeader, ResourceState } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { useWorkspace } from '../../hooks/useWorkspace';
import { dateLabel, label, taskTimeLabel } from '../shared/format';
import { TaskActions } from '../tasks/TaskActions';

const BUCKETS = [
  ['overdue', 'Overdue'],
  ['due', 'Today'],
  ['confirmDetails', 'Confirm details'],
  ['upcoming', 'Upcoming'],
  ['unscheduled', 'Unscheduled'],
];

/** Present each real task once, with the server's urgency order and a separate review queue. */
export function TodayPage() {
  const { revision } = useWorkspace();
  const resource = useResource('/today', revision);
  const reviews = useResource('/review?limit=2', revision);
  const data = resource.data;
  const groups = data?.groups || {};
  const tasks = BUCKETS.flatMap(([key, title]) =>
    (groups[key] || []).map((task) => ({ task, bucket: key, title })),
  );

  return (
    <>
      <PageHeader
        title="Today"
        description={data ? `${dateLabel(data.asOf, data.timezone)} · ${data.timezone}` : undefined}
      >
        <Link className="tracking-status" to="/settings/coverage">
          <span aria-hidden="true" /> Manual tracking · You’re in control
        </Link>
      </PageHeader>
      <ResourceState resource={resource}>
        {data && (
          <div className="today-grid">
            <section className="panel agenda-panel" aria-label="Your next actions">
              {tasks.length ? (
                tasks.map(({ task, bucket, title }, index) => (
                  <AgendaRow
                    key={task.id}
                    task={task}
                    bucket={bucket}
                    title={title}
                    focus={index === 0}
                  />
                ))
              ) : (
                <EmptyState title="No open tasks">
                  Use Quick capture to save an opportunity or record an update.
                </EmptyState>
              )}
            </section>
            <aside className="panel review-preview">
              <h2>Needs your decision</h2>
              <p className="muted mt-2">
                {data.pendingReviewCount} pending{' '}
                {data.pendingReviewCount === 1 ? 'capture' : 'captures'}
              </p>
              <ResourceState resource={reviews}>
                <div className="stack-sm mt-6">
                  {reviews.data?.items.map((item) => (
                    <Link className="review-preview-item" key={item.id} to="/review">
                      <span className="company-avatar">
                        <Icon name="document" />
                      </span>
                      <span>
                        <strong>
                          {item.proposedChanges?.fields?.company || 'Company to confirm'}
                        </strong>
                        <small>
                          {label(item.proposedChanges?.kind || 'Update')} ·{' '}
                          {dateLabel(item.createdAt)}
                        </small>
                      </span>
                    </Link>
                  ))}
                </div>
                {reviews.data && !reviews.data.items.length && (
                  <p className="muted mt-6">No captures need a decision.</p>
                )}
              </ResourceState>
              <Link className="button button-secondary" to="/review">
                Open review <Icon name="arrow" />
              </Link>
            </aside>
          </div>
        )}
      </ResourceState>
    </>
  );
}

/** A highlighted first row shares the same actions as the rest, without duplicating the task. */
function AgendaRow({ task, bucket, title, focus }) {
  const date = task.dueDate || task.dueAt || task.remindAt;

  return (
    <article className={`agenda-row ${focus ? 'agenda-row-focus' : ''}`}>
      <div className="agenda-time">
        <strong>{taskTimeLabel(task)}</strong>
        <span className={bucket === 'overdue' ? 'overdue-label' : ''}>{title}</span>
        {date && <small>{dateLabel(date, task.timezone)}</small>}
      </div>
      <div className="agenda-task">
        <div className="agenda-task-copy">
          <h2>{label(task.title || task.type)}</h2>
          <Link to={`/applications/${task.applicationId}`}>
            {task.application?.company || 'Open application'}
            {task.application?.roleTitle && ` · ${task.application.roleTitle}`}
          </Link>
          {task.remindAt && (
            <small>Reminder: {dateLabel(task.remindAt, task.timezone, true)}</small>
          )}
        </div>
        <TaskActions task={task} compact />
      </div>
    </article>
  );
}
