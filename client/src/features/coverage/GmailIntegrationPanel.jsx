import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { request } from '../../api/http';
import { Badge, Button, ErrorNotice } from '../../components/ui';
import { Modal } from '../../components/Modal';
import { useAuth } from '../../hooks/useAuth';
import { useWorkspace } from '../../hooks/useWorkspace';
import { dateLabel, gmailErrorMessage, label, safeUrl } from '../shared/format';

/**
 * Manage Gmail read-only OAuth status, pre-consent disclosure, sync triggers, disconnect, and rule kill switches.
 */
export function GmailIntegrationPanel() {
  const { user } = useAuth();
  const { changed, revision } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const [gmailState, setGmailState] = useState({ loading: true, data: null, error: null });
  const [rulesState, setRulesState] = useState({ loading: true, data: null, error: null });
  const [consentTarget, setConsentTarget] = useState(null);
  const [busyKey, setBusyKey] = useState('');
  const [actionError, setActionError] = useState(null);
  const [disconnectWarning, setDisconnectWarning] = useState(null);

  const callbackOutcome = searchParams.get('gmail');
  const callbackReason = searchParams.get('reason');

  useEffect(() => {
    let active = true;

    async function load() {
      setGmailState((prev) => ({ ...prev, loading: true, error: null }));
      setRulesState((prev) => ({ ...prev, loading: true, error: null }));

      const [gmailResult, rulesResult] = await Promise.allSettled([
        request('/integrations/gmail/status'),
        request('/recognition/rules'),
      ]);

      if (!active) {
        return;
      }

      if (gmailResult.status === 'fulfilled') {
        setGmailState({ loading: false, data: gmailResult.value, error: null });
      } else if (gmailResult.reason?.status === 404) {
        setGmailState({ loading: false, data: { enabled: false, connections: [] }, error: null });
      } else {
        setGmailState({ loading: false, data: null, error: gmailResult.reason });
      }

      if (rulesResult.status === 'fulfilled') {
        setRulesState({ loading: false, data: rulesResult.value, error: null });
      } else {
        setRulesState({ loading: false, data: null, error: rulesResult.reason });
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [revision]);

  function clearCallbackBanner() {
    const next = new URLSearchParams(searchParams);
    next.delete('gmail');
    next.delete('reason');
    setSearchParams(next, { replace: true });
  }

  async function confirmConnect() {
    if (!consentTarget) {
      return;
    }

    setBusyKey('connect');
    setActionError(null);

    try {
      const body = consentTarget.connectionId ? { connectionId: consentTarget.connectionId } : {};
      const result = await request('/integrations/gmail/connect', { method: 'POST', body });
      setConsentTarget(null);
      window.location.assign(result.authUrl);
    } catch (error) {
      setActionError(error);
      setBusyKey('');
    }
  }

  async function triggerSync(connectionId) {
    setBusyKey(`sync:${connectionId}`);
    setActionError(null);

    try {
      await request(`/integrations/gmail/${encodeURIComponent(connectionId)}/sync`, {
        method: 'POST',
        body: {},
      });
      changed('Sync requested. Coverage updates after the background worker completes it.');
    } catch (error) {
      setActionError(error);
    } finally {
      setBusyKey('');
    }
  }

  async function disconnect(connectionId) {
    setBusyKey(`disconnect:${connectionId}`);
    setActionError(null);
    setDisconnectWarning(null);

    try {
      const result = await request(`/integrations/gmail/${encodeURIComponent(connectionId)}`, {
        method: 'DELETE',
      });

      if (result.warning) {
        setDisconnectWarning({
          message: result.warning,
          manualRevokeUrl: safeUrl(result.manualRevokeUrl),
        });
      }

      changed('Gmail disconnected.');
    } catch (error) {
      setActionError(error);
    } finally {
      setBusyKey('');
    }
  }

  async function disableRule(rule) {
    setBusyKey(`rule:${rule.ruleKey}`);
    setActionError(null);

    try {
      await request(`/recognition/rules/${encodeURIComponent(rule.ruleKey)}/disable`, {
        method: 'POST',
        body: { expectedVersion: rule.version },
      });
      changed(`${label(rule.eventKind)} automation disabled. Future matches route to Review.`);
    } catch (error) {
      setActionError(error);
    } finally {
      setBusyKey('');
    }
  }

  const gmail = gmailState.data;
  const connections = gmail?.connections || [];
  const rules = rulesState.data?.rules || [];

  return (
    <div className="stack">
      <section className="panel">
        <div className="panel-header integration-heading">
          <div>
            <h2>Gmail</h2>
            <p className="muted">Read-only inbox capture, without storing raw email text.</p>
          </div>
          {gmail?.enabled && (
            <Button
              variant="primary"
              onClick={() => setConsentTarget({ connectionId: null })}
              disabled={Boolean(busyKey)}
            >
              {connections.length ? 'Connect another inbox' : 'Connect Gmail'}
            </Button>
          )}
        </div>

        {callbackOutcome === 'connected' && (
          <div className="notice mb-4" role="status">
            <div>
              <strong>Gmail connected</strong>
              <p>
                Read-only access is connected. Check the coverage start and last completed sync
                below.
              </p>
            </div>
            <Button onClick={clearCallbackBanner}>Dismiss</Button>
          </div>
        )}

        {callbackOutcome === 'error' && (
          <div className="notice notice-warning mb-4" role="alert">
            <div>
              <strong>Gmail connection cancelled or failed</strong>
              <p>{gmailErrorMessage(callbackReason)}</p>
            </div>
            <Button onClick={clearCallbackBanner}>Dismiss</Button>
          </div>
        )}

        {disconnectWarning && (
          <div className="notice notice-warning mb-4" role="alert">
            <div>
              <strong>Disconnected locally — remote Google revoke needs manual check</strong>
              <p>{disconnectWarning.message}</p>
              {disconnectWarning.manualRevokeUrl && (
                <a
                  className="text-link"
                  href={disconnectWarning.manualRevokeUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open Google account permissions
                </a>
              )}
            </div>
          </div>
        )}

        <ErrorNotice error={actionError || gmailState.error} />

        {gmailState.loading && (
          <div className="loading-state" role="status">
            <span className="spinner" /> Checking Gmail status
          </div>
        )}

        {!gmailState.loading && gmail && !gmail.enabled && (
          <p className="muted">
            Gmail integration is disabled on this server. Manual and Quick capture remain active.
          </p>
        )}

        {!gmailState.loading && gmail?.enabled && !connections.length && (
          <p className="muted">
            No Gmail account connected yet. New rules remain in shadow review until verified.
          </p>
        )}

        {connections.map((connection) => {
          const needsReconnect =
            connection.expired ||
            connection.expiryWarning ||
            connection.status === 'REVOKED' ||
            connection.status === 'ERROR' ||
            connection.status === 'EXPIRED';

          return (
            <article key={connection.id} className="integration-connection">
              <div className="integration-account">
                <h3>{connection.externalAccountKey || 'Connected Gmail account'}</h3>
                <p className="muted">
                  Coverage start:{' '}
                  {connection.coverageStart
                    ? dateLabel(connection.coverageStart, user.timezone, true)
                    : 'On initial sync'}
                </p>
                <small>
                  Last successful sync:{' '}
                  {connection.lastSuccessAt
                    ? dateLabel(connection.lastSuccessAt, user.timezone, true)
                    : 'Not synced yet'}
                </small>
                {connection.lastErrorCode && (
                  <>
                    <br />
                    <small className="overdue-label">Last error: {connection.lastErrorCode}</small>
                  </>
                )}
                {connection.remoteRevokeStatus === 'FAILED' && (
                  <p className="overdue-label mt-2">
                    Disconnected locally. Google access still needs a manual check.{' '}
                    {safeUrl(gmail.manualRevokeUrl) && (
                      <a
                        className="text-link"
                        href={safeUrl(gmail.manualRevokeUrl)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Review Google account permissions
                      </a>
                    )}
                  </p>
                )}
                {(connection.expired || connection.expiryWarning) && (
                  <p className="overdue-label mt-2">
                    {connection.expired
                      ? 'Testing-mode Google access expired after 7 days. Reconnect to resume inbox coverage.'
                      : `Testing-mode access expires in about ${connection.hoursUntilExpiry ?? '< 24'} hours. Reconnect to avoid interruption.`}
                  </p>
                )}
              </div>
              <Badge value={connection.expired ? 'EXPIRED' : connection.status} />
              <div className="actions">
                {connection.status === 'CONNECTED' && !connection.expired && (
                  <Button
                    busy={busyKey === `sync:${connection.id}`}
                    disabled={Boolean(busyKey)}
                    onClick={() => triggerSync(connection.id)}
                  >
                    Sync now
                  </Button>
                )}
                {needsReconnect && (
                  <Button
                    variant="primary"
                    disabled={Boolean(busyKey)}
                    onClick={() => setConsentTarget({ connectionId: connection.id })}
                  >
                    Reconnect
                  </Button>
                )}
                {connection.status !== 'DISCONNECTED' && (
                  <Button
                    variant="ghost"
                    busy={busyKey === `disconnect:${connection.id}`}
                    disabled={Boolean(busyKey)}
                    onClick={() => disconnect(connection.id)}
                  >
                    Disconnect
                  </Button>
                )}
              </div>
            </article>
          );
        })}
      </section>

      <details className="panel integration-details">
        <summary>
          Recognition controls <span className="muted">Review and automation settings</span>
        </summary>
        <p className="muted mt-4">
          Shadow rules send matches to Review. You can disable automation for each event type.
        </p>
        <ErrorNotice error={rulesState.error} />
        {rulesState.loading ? (
          <div className="loading-state" role="status">
            <span className="spinner" /> Loading rule controls
          </div>
        ) : rules.length ? (
          rules.map((rule) => (
            <article key={rule.ruleKey} className="recognition-rule">
              <div>
                <h3>{label(rule.eventKind)}</h3>
                <small className="muted">Version {rule.version}</small>
                {rule.activationBlocked && (
                  <p className="muted">Validation is required for the deployed rule version.</p>
                )}
              </div>
              <Badge value={rule.state} />
              <div>
                {rule.state !== 'DISABLED' && !rule.ownerDisabled && (
                  <Button
                    variant="ghost"
                    busy={busyKey === `rule:${rule.ruleKey}`}
                    disabled={Boolean(busyKey)}
                    onClick={() => disableRule(rule)}
                  >
                    Disable rule
                  </Button>
                )}
              </div>
            </article>
          ))
        ) : (
          <p className="muted">No recognition rules configured.</p>
        )}
      </details>

      {consentTarget && (
        <Modal
          title="Before connecting Gmail"
          description="Review what HireOrbit reads, stores, and retains."
          onClose={() => setConsentTarget(null)}
          busy={busyKey === 'connect'}
        >
          <div className="stack">
            <div className="notice">
              <div>
                <strong>Read-only permission only (`gmail.readonly`)</strong>
                <p>
                  {gmail?.disclosure?.permissionsSummary ||
                    'HireOrbit never requests permission to send, reply, compose, or delete email.'}
                </p>
              </div>
            </div>
            <p className="muted">
              {gmail?.disclosure?.processingAndRetention ||
                'Messages are inspected in memory only to extract structured hiring events. Raw email bodies, snippets, and subjects are never written to the database.'}
            </p>
            <p className="muted">
              {gmail?.disclosure?.disconnectAndTestingMode ||
                'While the OAuth consent screen is in Google Testing mode, refresh tokens expire every 7 days and require reconnecting. You can disconnect anytime.'}
            </p>
            {gmail?.disclosure?.operatorAccess && (
              <p className="muted">{gmail.disclosure.operatorAccess}</p>
            )}
            <ErrorNotice error={actionError} />
            <div className="form-footer">
              <Button onClick={() => setConsentTarget(null)} disabled={busyKey === 'connect'}>
                Cancel
              </Button>
              <Button variant="primary" busy={busyKey === 'connect'} onClick={confirmConnect}>
                Continue to Google
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
