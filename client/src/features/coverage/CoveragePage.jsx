import { ExtensionIntegrationPanel } from './ExtensionIntegrationPanel';
import { Badge, ResourceState } from '../../components/ui';
import { useWorkspace } from '../../hooks/useWorkspace';
import { useAuth } from '../../hooks/useAuth';
import { dateLabel, label } from '../shared/format';
import { GmailIntegrationPanel } from './GmailIntegrationPanel';
import { TelegramIntegrationPanel } from './TelegramIntegrationPanel';

/** Render capability and health independently; configuration alone never implies working capture. */
export function CoveragePage() {
  const { coverage } = useWorkspace();
  const { user } = useAuth();
  const gmailHealthy = coverage.data?.sources?.some(
    (source) => source.source === 'GMAIL' && source.health === 'HEALTHY',
  );

  return (
    <div className="coverage-content stack">
      <GmailIntegrationPanel />
      <TelegramIntegrationPanel />
      <ExtensionIntegrationPanel />
      <section className="panel">
        <div className="panel-header">
          <h2>Source coverage</h2>
        </div>
        {!gmailHealthy && (
          <div className="notice mb-6">
            <div>
              <strong>Automatic inbox coverage is not active yet.</strong>
              <p>
                You can track applications manually or connect Gmail read-only above. Disconnected
                sources may contain activity HireOrbit cannot see.
              </p>
            </div>
          </div>
        )}
        <ResourceState resource={coverage}>
          {coverage.data?.sources
            .filter((source) =>
              ['MANUAL', 'QUICK_CAPTURE', 'GMAIL', 'TELEGRAM'].includes(source.source),
            )
            .map((source) => (
              <article key={source.source} className="source-row coverage-source">
                <div>
                  <h3>{label(source.source)}</h3>
                  <p className="muted">{source.reason}</p>
                  <small>
                    Last capture:{' '}
                    {source.lastCaptureAt
                      ? dateLabel(source.lastCaptureAt, user.timezone, true)
                      : 'No capture recorded'}
                  </small>
                  {source.source === 'GMAIL' && (
                    <>
                      <br />
                      <small>
                        Last successful sync:{' '}
                        {source.lastSuccessfulSyncAt
                          ? dateLabel(source.lastSuccessfulSyncAt, user.timezone, true)
                          : 'Not available'}
                      </small>
                    </>
                  )}
                </div>
                <div className="actions">
                  <Badge value={source.capability} />
                  <Badge value={source.health} />
                </div>
              </article>
            ))}
          {coverage.data && (
            <details className="integration-details mt-6">
              <summary>
                Other sources <span className="muted">Availability and limitations</span>
              </summary>
              {coverage.data.sources
                .filter(
                  (source) =>
                    !['MANUAL', 'QUICK_CAPTURE', 'GMAIL', 'TELEGRAM'].includes(source.source),
                )
                .map((source) => (
                  <article key={source.source} className="source-row coverage-source">
                    <div>
                      <h3>{label(source.source)}</h3>
                      <p className="muted">{source.reason}</p>
                    </div>
                    <Badge value={source.capability} />
                  </article>
                ))}
            </details>
          )}
          {coverage.data && (
            <section className="mt-6">
              <h2>Known gaps</h2>
              {coverage.data.gaps.length ? (
                coverage.data.gaps.map((gap) => (
                  <div className="notice notice-warning mt-4" key={gap.id}>
                    <div>
                      <strong>{label(gap.sourceKey)}</strong>
                      <p>{gap.reason}</p>
                      <small>Since {dateLabel(gap.observedFrom, user.timezone, true)}</small>
                    </div>
                  </div>
                ))
              ) : (
                <p className="muted mt-3">
                  No explicit gaps recorded. This does not mean disconnected sources are covered.
                </p>
              )}
            </section>
          )}
        </ResourceState>
      </section>
    </div>
  );
}
