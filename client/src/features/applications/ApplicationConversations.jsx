import { useState } from 'react';
import { Link } from 'react-router-dom';
import { request } from '../../api/http';
import { Badge, Button, ErrorNotice, ResourceState } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useResource } from '../../hooks/useResource';
import { useWorkspace } from '../../hooks/useWorkspace';
import { dateLabel, label, requestDeadlineLabel } from '../shared/format';
import { RequestTimingDialog } from '../requests/RequestTimingDialog';

/** Page an application's email conversations without fetching its entire mailbox history. */
export function ApplicationConversations({ applicationId }) {
  const { revision } = useWorkspace();
  const { user } = useAuth();
  const [cursor, setCursor] = useState('');
  const query = new URLSearchParams({ limit: '10' });

  if (cursor) {
    query.set('cursor', cursor);
  }

  const resource = useResource(
    `/applications/${encodeURIComponent(applicationId)}/conversations?${query}`,
    revision,
  );

  return (
    <section className="panel mt-6">
      <div className="panel-header">
        <h2>Email conversations &amp; requests</h2>
      </div>
      <ResourceState resource={resource}>
        {resource.data?.conversations.map((conversation) => (
          <article key={conversation.conversationId} className="task-row">
            <div className="actions">
              <h3>Email conversation</h3>
              <Badge value={conversation.associationState} />
            </div>
            <p className="muted mt-2">
              Last activity: {dateLabel(conversation.lastMessageAt, user.timezone, true)}
            </p>
            <ConversationRequests conversation={conversation} applicationId={applicationId} />
          </article>
        ))}
        {resource.data && !resource.data.conversations.length && (
          <p className="muted">
            No Gmail conversations attached. Confirm matching email activity in Review to link it
            here.
          </p>
        )}
        {resource.data && (cursor || resource.data.nextCursor) && (
          <div className="actions mt-4">
            {cursor && <Button onClick={() => setCursor('')}>Latest conversations</Button>}
            {resource.data.nextCursor && (
              <Button onClick={() => setCursor(resource.data.nextCursor)}>
                Older conversations
              </Button>
            )}
          </div>
        )}
      </ResourceState>
    </section>
  );
}

/** Resolve individual requests and load older request pages only when requested. */
function ConversationRequests({ conversation, applicationId }) {
  const { changed, revision } = useWorkspace();
  const [cursor, setCursor] = useState('');
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState(null);
  const [timingRequest, setTimingRequest] = useState(null);
  const query = new URLSearchParams({
    conversationId: conversation.conversationId,
    applicationId,
    limit: '25',
    cursor,
  });
  const resource = useResource(cursor ? `/requests?${query}` : null, revision);
  const page = cursor
    ? resource.data
    : { items: conversation.requests, nextCursor: conversation.requestsNextCursor };

  async function resolve(item) {
    setBusyId(item.id);
    setError(null);

    try {
      await request(`/requests/${encodeURIComponent(item.id)}/resolve`, {
        method: 'POST',
        body: { expectedVersion: item.version },
      });
      changed('Request resolved.');
    } catch (failure) {
      setError(failure);
    } finally {
      setBusyId('');
    }
  }

  return (
    <div className="mt-4">
      <ErrorNotice error={error} />
      <ResourceState resource={resource}>
        {page?.items.map((item) => (
          <div key={item.id} className="request-card">
            <div className="stack-sm">
              <strong>{label(item.requestKind)}</strong>
              <Badge value={item.state} />
              {requestDeadlineLabel(item) && <small>{requestDeadlineLabel(item)}</small>}
              {!item.applicationId && (
                <Link className="text-link" to="/review">
                  Confirm application in Review
                </Link>
              )}
            </div>
            {item.state === 'OPEN' && (
              <div className="actions">
                {item.applicationId && (
                  <Button onClick={() => setTimingRequest(item)} disabled={Boolean(busyId)}>
                    Set deadline
                  </Button>
                )}
                <Button
                  busy={busyId === item.id}
                  disabled={Boolean(busyId)}
                  onClick={() => resolve(item)}
                >
                  Resolve
                </Button>
              </div>
            )}
          </div>
        ))}
        {page && !page.items.length && <p className="muted">No requests on this page.</p>}
        {page && (cursor || page.nextCursor) && (
          <div className="actions mt-4">
            {cursor && <Button onClick={() => setCursor('')}>Latest requests</Button>}
            {page.nextCursor && (
              <Button onClick={() => setCursor(page.nextCursor)}>Older requests</Button>
            )}
          </div>
        )}
      </ResourceState>
      {timingRequest && (
        <RequestTimingDialog item={timingRequest} onClose={() => setTimingRequest(null)} />
      )}
    </div>
  );
}
