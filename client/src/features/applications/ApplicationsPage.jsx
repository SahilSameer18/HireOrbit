import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useResource } from '../../hooks/useResource';
import { queryString } from '../../api/http';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Options,
  PageHeader,
  ResourceState,
} from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useWorkspace } from '../../hooks/useWorkspace';
import { CHANNELS, dateLabel, STAGES } from '../shared/format';
import { ApplicationInspector } from './ApplicationInspector';

/** Keep filters in the URL and page by the server's opaque cursor without inventing totals. */
export function ApplicationsPage() {
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const { revision } = useWorkspace();
  const [selectedId, setSelectedId] = useState(null);
  const filters = {
    search: params.get('search') || '',
    stage: params.get('stage') || '',
    channel: params.get('channel') || '',
    archived: params.get('archived') === 'true' ? 'true' : 'false',
    cursor: params.get('cursor') || '',
    limit: 25,
  };
  const resource = useResource(`/applications?${queryString(filters)}`, revision);
  const data = resource.data;
  const selected = data?.items.find((item) => item.id === selectedId) || data?.items[0];

  function filter(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setParams(
      queryString({
        search: values.get('search').trim(),
        stage: values.get('stage'),
        channel: values.get('channel'),
        archived: values.get('archived') ? 'true' : '',
      }),
    );
  }

  return (
    <>
      <PageHeader title="Applications" />
      <form
        key={`${filters.search}:${filters.stage}:${filters.channel}:${filters.archived}`}
        className="filterbar"
        onSubmit={filter}
      >
        <Field
          label="Search"
          name="search"
          type="search"
          placeholder="Search companies or roles"
          maxLength={200}
          defaultValue={filters.search}
        />
        <Field label="Stage" name="stage" defaultValue={filters.stage}>
          <option value="">All stages</option>
          <Options values={STAGES} />
        </Field>
        <Field label="Channel" name="channel" defaultValue={filters.channel}>
          <option value="">All channels</option>
          <Options values={CHANNELS} />
        </Field>
        <Button type="submit">Apply filters</Button>
        <label className="checkbox-row">
          <input name="archived" type="checkbox" defaultChecked={filters.archived === 'true'} />
          Archived only
        </label>
      </form>
      <ResourceState resource={resource}>
        {data?.items.length ? (
          <div className="applications-workspace">
            <div className="table-well">
              <div
                className="table-scroll"
                tabIndex={0}
                role="region"
                aria-label="Applications table"
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Company / Role</th>
                      <th scope="col">Stage</th>
                      <th scope="col">Location</th>
                      <th scope="col">Last activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((application) => (
                      <tr
                        key={application.id}
                        className={selected?.id === application.id ? 'selected-row' : ''}
                      >
                        <td>
                          <button
                            className="application-select inline-row"
                            onClick={() => setSelectedId(application.id)}
                            aria-pressed={selected?.id === application.id}
                            aria-label={`View ${application.company}, ${application.roleTitle}`}
                          >
                            <span className="company-avatar">
                              {application.company.slice(0, 1)}
                            </span>
                            <span>
                              <strong>{application.company}</strong>
                              <br />
                              <span className="muted">{application.roleTitle}</span>
                            </span>
                          </button>
                        </td>
                        <td>
                          <Badge value={application.stage} />
                        </td>
                        <td className="muted">{application.location || '—'}</td>
                        <td>
                          {application.lastMeaningfulAt
                            ? dateLabel(application.lastMeaningfulAt, user.timezone)
                            : dateLabel(application.updatedAt, user.timezone)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <footer className="table-footer">
                <span>{data.items.length} applications on this page</span>
                <div className="actions">
                  {filters.cursor && (
                    <Button
                      onClick={() => {
                        const next = new URLSearchParams(params);
                        next.delete('cursor');
                        setParams(next);
                      }}
                    >
                      First page
                    </Button>
                  )}
                  <Button
                    disabled={!data.nextCursor}
                    onClick={() => {
                      const next = new URLSearchParams(params);
                      next.set('cursor', data.nextCursor);
                      setParams(next);
                    }}
                  >
                    Next page →
                  </Button>
                </div>
              </footer>
            </div>
            {selected && <ApplicationInspector key={selected.id} id={selected.id} />}
          </div>
        ) : (
          data && (
            <div className="panel">
              <EmptyState title="A fresh starting point.">
                {filters.search || filters.stage || filters.channel
                  ? 'No applications match these filters. Try a broader search.'
                  : 'Use Quick capture above to save your first opportunity.'}
              </EmptyState>
              {filters.cursor && (
                <Button
                  onClick={() => {
                    const next = new URLSearchParams(params);
                    next.delete('cursor');
                    setParams(next);
                  }}
                >
                  First page
                </Button>
              )}
            </div>
          )
        )}
      </ResourceState>
    </>
  );
}
