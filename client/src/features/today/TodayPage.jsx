import { Link } from 'react-router-dom';
import { useResource } from '../../hooks/useResource';
import { Badge, EmptyState, PageHeader, ResourceState } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { useWorkspace } from '../../hooks/useWorkspace';
import { dateLabel, label } from '../shared/format';
import { TaskActions } from '../tasks/TaskActions';

/** Present actual deadlines in server-provided buckets, including unscheduled and ambiguous actions. */
export function TodayPage() {
  const { revision } = useWorkspace();
  const resource = useResource('/today', revision);
  const data = resource.data;
  const groups = data?.groups || {};
  const focus = [
    ...(groups.overdue || []),
    ...(groups.due || []),
    ...(groups.confirmDetails || []),
    ...(groups.upcoming || []),
    ...(groups.unscheduled || []),
  ][0];

  return (
    <>
      <PageHeader
        title="A clearer day ahead."
        description={
          data
            ? `${dateLabel(data.asOf, data.timezone)} · ${data.timezone}`
            : 'Your next actions, in one place.'
        }
      >
        <Link className="button button-secondary" to="/review">
          Review {data?.pendingReviewCount ?? '—'}
          <Icon name="arrow" />
        </Link>
      </PageHeader>
      <ResourceState resource={resource}>
        {data && (
          <>
            <div className="today-grid">
              <section className="focus-panel">
                {focus ? (
                  <>
                    <div>
                      <span className="inline-row muted">
                        <Icon name="clock" />
                        Next action
                      </span>
                      <h2>{label(focus.title || focus.type)}</h2>
                      <Link className="inline-row" to={`/applications/${focus.applicationId}`}>
                        <span className="company-avatar">
                          {focus.application?.company?.slice(0, 1) || '↗'}
                        </span>
                        <span>
                          <strong>{focus.application?.company}</strong>
                          <br />
                          <span className="muted">{focus.application?.roleTitle}</span>
                        </span>
                      </Link>
                    </div>
                    <div className="stack-sm">
                      <p>
                        {dateLabel(
                          focus.dueDate || focus.dueAt || focus.remindAt,
                          focus.timezone,
                          true,
                        )}
                      </p>
                      <TaskActions task={focus} />
                    </div>
                  </>
                ) : (
                  <EmptyState title="Room to focus.">
                    No open tasks. Save an opportunity with Quick capture when you’re ready.
                  </EmptyState>
                )}
              </section>
              <section className="panel">
                <div className="panel-header">
                  <h2>Today’s agenda</h2>
                  <Icon name="calendar" />
                </div>
                {[...(groups.overdue || []), ...(groups.due || [])].length ? (
                  [...(groups.overdue || []), ...(groups.due || [])].map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      overdue={groups.overdue.some((item) => item.id === task.id)}
                    />
                  ))
                ) : (
                  <p className="muted">
                    No deadlines today. Upcoming and unscheduled actions are listed below.
                  </p>
                )}
              </section>
            </div>
            <section className="dark-well summary-strip">
              <div>
                <h2>
                  {data.pendingReviewCount
                    ? `${data.pendingReviewCount} items need a decision`
                    : 'Your review queue is clear'}
                </h2>
                <p className="muted mt-2">
                  Manual tracking is available. Automatic sources are disconnected.
                </p>
              </div>
              <Link to="/settings/coverage" className="button button-inverse">
                View coverage
                <Icon name="arrow" />
              </Link>
            </section>
            <div className="today-grid mt-6">
              {['upcoming', 'confirmDetails', 'unscheduled'].map((bucket) => (
                <section className="panel" key={bucket}>
                  <h2>{bucket === 'confirmDetails' ? 'Confirm details' : label(bucket)}</h2>
                  {groups[bucket]?.length ? (
                    groups[bucket].map((task) => <TaskRow key={task.id} task={task} />)
                  ) : (
                    <p className="muted mt-4">Nothing here for now.</p>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
      </ResourceState>
    </>
  );
}

/** Keep a task connected to its application and preserve calendar-date display. */
function TaskRow({ task, overdue = false }) {
  return (
    <article className="task-row">
      <div className="inline-row">
        <Link className="text-link" to={`/applications/${task.applicationId}`}>
          {task.application?.company || 'Open application'}
        </Link>
        {overdue && <Badge value="OVERDUE" />}
      </div>
      <h3 className="mt-2">{label(task.title || task.type)}</h3>
      <p className="muted">
        {dateLabel(task.dueDate || task.dueAt || task.remindAt, task.timezone, true)}
      </p>
      <TaskActions task={task} />
    </article>
  );
}
