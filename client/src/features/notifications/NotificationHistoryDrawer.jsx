import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { request } from '../../api/http';
import { Modal } from '../../components/Modal';
import { Badge, Button, EmptyState, ErrorNotice } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useResource } from '../../hooks/useResource';
import { useWorkspace } from '../../hooks/useWorkspace';
import { dateLabel, label } from '../shared/format';
import {
  mergeNotificationPages,
  notificationStateLabel,
  notificationTargetLink,
  notificationTypeLabel,
} from './notificationFormat';

/**
 * Render cursor-paginated notification history inside an accessible modal drawer.
 * Keeps notification read state strictly separate from task completion.
 */
export function NotificationHistoryDrawer({ onClose }) {
  const { user } = useAuth();
  const { revision } = useWorkspace();
  const requestGeneration = useRef(0);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [appended, setAppended] = useState({ items: [], nextCursor: undefined });
  const [updatedById, setUpdatedById] = useState({});
  const [loadingMore, setLoadingMore] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [busyReadId, setBusyReadId] = useState('');
  const [readFeedback, setReadFeedback] = useState('');

  const queryPath = `/notifications?limit=15${unreadOnly ? '&unreadOnly=true' : ''}`;
  const resource = useResource(queryPath, revision);

  const baseItems = resource.data?.items || [];
  const items = mergeNotificationPages(baseItems, appended.items)
    .map((item) => updatedById[item.id] || item)
    .filter((item) => !(unreadOnly && item.readAt));
  const nextCursor =
    appended.nextCursor !== undefined ? appended.nextCursor : resource.data?.nextCursor || null;

  function switchFilter(nextUnread) {
    setUnreadOnly(nextUnread);
    requestGeneration.current += 1;
    setLoadingMore(false);
    setAppended({ items: [], nextCursor: undefined });
    setActionError(null);
    setReadFeedback('');
  }

  function refresh() {
    requestGeneration.current += 1;
    setLoadingMore(false);
    setAppended({ items: [], nextCursor: undefined });
    setActionError(null);
    setReadFeedback('');
    resource.reload();
  }

  async function loadMore() {
    if (!nextCursor) {
      return;
    }

    const generation = requestGeneration.current;
    setLoadingMore(true);
    setActionError(null);

    try {
      const params = new URLSearchParams({ limit: '15', cursor: nextCursor });

      if (unreadOnly) {
        params.set('unreadOnly', 'true');
      }

      const data = await request(`/notifications?${params.toString()}`);
      if (generation !== requestGeneration.current) {
        return;
      }
      setAppended((prev) => ({
        items: mergeNotificationPages(prev.items, data.items),
        nextCursor: data.nextCursor || null,
      }));
    } catch (err) {
      if (generation === requestGeneration.current) {
        setActionError(err);
      }
    } finally {
      if (generation === requestGeneration.current) {
        setLoadingMore(false);
      }
    }
  }

  async function markRead(item) {
    setBusyReadId(item.id);
    setActionError(null);
    setReadFeedback('');

    try {
      const result = await request(`/notifications/${encodeURIComponent(item.id)}/read`, {
        method: 'POST',
        body: {},
      });
      setUpdatedById((prev) => ({ ...prev, [item.id]: result.notification }));
      setReadFeedback('Notification marked read.');
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyReadId('');
    }
  }

  return (
    <Modal
      title="Notifications"
      description="In-app alerts and Telegram dispatch receipts. Marking an alert read does not complete its task."
      onClose={onClose}
    >
      <div className="stack">
        <div className="actions">
          <Button
            variant={unreadOnly ? 'secondary' : 'primary'}
            onClick={() => switchFilter(false)}
          >
            All
          </Button>
          <Button variant={unreadOnly ? 'primary' : 'secondary'} onClick={() => switchFilter(true)}>
            Unread only
          </Button>
          <Button variant="secondary" disabled={resource.loading} onClick={refresh}>
            Refresh
          </Button>
        </div>

        <ErrorNotice error={resource.error || actionError} />
        {readFeedback && (
          <p className="muted" role="status">
            {readFeedback}
          </p>
        )}

        {resource.loading && <p className="muted">Loading notifications…</p>}

        {!resource.loading && !resource.error && items.length === 0 && (
          <EmptyState title="No notifications">
            {unreadOnly
              ? 'All caught up on unread alerts.'
              : 'Scheduled reminders, briefings, and receipts will appear here.'}
          </EmptyState>
        )}

        {items.length > 0 && (
          <div className="stack-sm">
            {items.map((item) => (
              <article key={item.id} className="request-card">
                <div className="stack-sm">
                  <div className="actions">
                    <strong>{notificationTypeLabel(item.type)}</strong>
                    <Badge value={item.channel} />
                  </div>
                  <p className="muted">
                    {notificationStateLabel(item.state, item.channel)}
                    {item.lastErrorCode ? ` · ${label(item.lastErrorCode)}` : ''}
                  </p>
                  <small className="tabular-nums">
                    Scheduled {dateLabel(item.scheduledAt, user.timezone, true)}
                    {item.readAt ? ` · Read ${dateLabel(item.readAt, user.timezone, true)}` : ''}
                  </small>
                </div>
                <div className="actions">
                  <Link
                    className="button button-secondary"
                    to={notificationTargetLink(item)}
                    onClick={onClose}
                  >
                    Open
                  </Link>
                  {!item.readAt && (
                    <Button
                      variant="secondary"
                      busy={busyReadId === item.id}
                      disabled={Boolean(busyReadId)}
                      onClick={() => markRead(item)}
                    >
                      Mark read
                    </Button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}

        {nextCursor && (
          <div>
            <Button variant="secondary" busy={loadingMore} onClick={loadMore}>
              Load more
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
